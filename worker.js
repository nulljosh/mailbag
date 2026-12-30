import { connect } from "cloudflare:sockets";

const RUNS_KEY = "history";
const MAX_RUNS = 50;

const GOOGLE_AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";
const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";
const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.modify";
const GOOGLE_REDIRECT = "https://hagaki.jaybulb.com/auth/callback"; // registered in GCP console (Web client 1), pare/siftbox/sieve stay registered too

const MS_AUTH = "https://login.microsoftonline.com/common/oauth2/v2.0/authorize";
const MS_TOKEN = "https://login.microsoftonline.com/common/oauth2/v2.0/token";
const GRAPH = "https://graph.microsoft.com/v1.0/me";
const MS_SCOPE = "offline_access Mail.ReadWrite";
const MS_REDIRECT = "https://mailbag.jaybulb.com/auth/callback/outlook"; // registered in the Entra app registration

const IMAP_HOST = "imap.mail.me.com";
const IMAP_PORT = 993;

// ponytail: JSON blob in KV per session id, no schema migrations needed for a single-user-per-row store.
// Mail tokens and app passwords are encrypted before they reach KV.
async function sealKey(env) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(env.SESSION_KEY));
  return crypto.subtle.importKey("raw", hash, "AES-GCM", false, ["encrypt", "decrypt"]);
}

// The provider returns to the redirect host, so the state cookie has to be set there.
function startOAuth(request, url, redirect) {
  const here = new URL(request.url);
  const home = new URL(redirect);
  if (here.hostname !== home.hostname) return Response.redirect(`${home.origin}${here.pathname}`, 302);
  const state = crypto.randomUUID();
  url.searchParams.set("state", state);
  return new Response(null, { status: 302, headers: { Location: url.toString(), "Set-Cookie": `oauth_state=${state}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600` } });
}

async function getSession(env, id) {
  if (!id) return null;
  const stored = await env.SESSIONS.get(`sess:${id}`, "json");
  if (!stored?.sealed) return stored || null; // saved before sealing, or no SESSION_KEY
  const raw = Uint8Array.from(atob(stored.sealed), (c) => c.charCodeAt(0));
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: raw.subarray(0, 12) }, await sealKey(env), raw.subarray(12));
  return JSON.parse(new TextDecoder().decode(plain));
}
async function putSession(env, id, data) {
  let stored = data;
  if (env.SESSION_KEY) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const body = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await sealKey(env), new TextEncoder().encode(JSON.stringify(data))));
    stored = { sealed: btoa(String.fromCharCode(...iv, ...body)) };
  }
  await env.SESSIONS.put(`sess:${id}`, JSON.stringify(stored), { expirationTtl: 60 * 60 * 24 * 30 });
}

function cookie(req, name) {
  const raw = req.headers.get("Cookie") || "";
  const m = raw.match(new RegExp(`${name}=([^;]+)`));
  return m ? m[1] : null;
}

function sessionIdFromRequest(req) {
  const auth = req.headers.get("Authorization") || "";
  if (auth.startsWith("Bearer ")) return auth.slice(7);
  return cookie(req, "sieve_session");
}

async function refreshIfNeeded(env, id, session) {
  if (session.provider === "icloud" || session.provider === "demo") return session; // app-password login, re-authenticates every call
  if (session.expires_at > Date.now() + 30_000) return session;
  const tokenUrl = session.provider === "outlook" ? MS_TOKEN : GOOGLE_TOKEN;
  const body = new URLSearchParams({
    client_id: session.client_id,
    refresh_token: session.refresh_token,
    grant_type: "refresh_token",
  });
  if (session.client_secret) body.set("client_secret", session.client_secret);
  if (session.provider === "outlook") body.set("scope", MS_SCOPE);
  const r = await fetch(tokenUrl, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
  if (!r.ok) return null;
  const tok = await r.json();
  session.access_token = tok.access_token;
  if (tok.refresh_token) session.refresh_token = tok.refresh_token;
  session.expires_at = Date.now() + tok.expires_in * 1000;
  await putSession(env, id, session);
  return session;
}

// --- spam scoring, ported from SKILL.md's rules ---
const URGENCY = /\b(act now|expires? today|verify your account|suspend|limited time|click here|claim now|final notice)\b/i;
const KNOWN_SERVICES = /^(?:[a-z0-9-]+\.)*(?:apple\.com|vercel\.com|sentry\.io|github\.com|stripe\.com|supabase\.(?:io|com)|cloudflare\.com)$/i;

function domainOf(addr) {
  const m = addr.match(/@([^ >]+)/);
  return m ? m[1].toLowerCase() : "";
}

// The bare address, as the web page and the apps key their sender rules
const addressOf = (from) => (from.match(/<([^>]*)>/) || [, from])[1].trim().toLowerCase();

function scoreMessage({ from, replyTo, subject, snippet, listUnsubscribe }) {
  let score = 0;
  const reasons = [];
  const fromDomain = domainOf(from);
  const displayName = (from.match(/^"?([^"<]*)"?\s*</) || [, ""])[1].trim();

  const mismatch = !!displayName && !KNOWN_SERVICES.test(fromDomain) && /paypal|apple|amazon|bank|google|microsoft/i.test(displayName) && !fromDomain.includes(displayName.toLowerCase().split(" ")[0]);
  if (mismatch) { score += 2; reasons.push("sender name/domain mismatch"); }
  if (URGENCY.test(subject) || URGENCY.test(snippet)) { score += 1; reasons.push("urgency language"); }
  if (/dear (customer|user|member)/i.test(snippet)) { score += 1; reasons.push("generic bulk greeting"); }
  if (replyTo && domainOf(replyTo) && domainOf(replyTo) !== fromDomain) { score += 1; reasons.push("reply-to domain differs"); }

  // Junk means it looks like a scam, not that it is bulk. A sender that offers an unsubscribe link and is not
  // pretending to be someone else is a promotion or a newsletter, however pushy. Scams rarely offer one.
  const bulk = !!listUnsubscribe && !mismatch;
  // A contact form replies to the customer, who may well write "urgent". That alone does not make a lead a scam.
  const lead = isLead(subject) && !mismatch;
  return { score, reasons, isJunk: score >= 2 && !bulk && !lead && !KNOWN_SERVICES.test(fromDomain) && !BANKS.test(fromDomain) };
}

// --- smart folders: one per kind of machine mail ---
// Mail from real people has no folder and stays in the inbox. Everything else gets filed, never deleted.
const FOLDER_PARENT = "Mailbag";
const FOLDERS = ["Receipts", "Money", "Travel", "School", "Dev", "AI", "Accounts", "Newsletters", "Social", "Promotions", "Junk"];
// Only the user's own sender rules file here. Nothing in a message says who is a customer, so the rules and the model never pick these.
const RULE_FOLDERS = ["Customers", "Suppliers"];
// Apps up to 1.0.1 only know the first seven folders and would archive the rest, so without v=2 they get the nearest old one.
const OLD_FOLDER = { Money: "Receipts", AI: "Dev", Accounts: "Dev", School: "Inbox" };
// needsYou marks the mail Clear inbox leaves in place until the user has dealt with it.
const forClient = (items, v) => items.map((m) => ({ ...m, category: Number(v) >= 2 ? m.category : OLD_FOLDER[m.category] || m.category, needsYou: m.category === "Inbox" && asksForYou(m) }));
// These match the end of the domain, so rbc.com.evil.example is not a bank.
const site = (list) => new RegExp(`(?:^|\\.)(?:${list})$`, "i");
const BANKS = site("rbc\\.com|interac\\.ca|td\\.com|bmo\\.com|cibc\\.com|scotiabank\\.com|tangerine\\.ca|vancity\\.com|wealthsimple\\.com|questrade\\.com|interactivebrokers\\.com|alpaca\\.markets|coinbase\\.com|kraken\\.com|chase\\.com|wise\\.com");
const AI_SITES = site("anthropic\\.com|claude\\.(?:ai|com)|openai\\.com|ollama\\.com|elevenlabs\\.io|moonshot\\.ai|mistral\\.ai|perplexity\\.ai|groq\\.com?|huggingface\\.co|midjourney\\.com");
// Not a machine sign by itself: teachers and classmates write from these domains too.
const SCHOOLS = site("edu|edu\\.[a-z]{2}|ac\\.[a-z]{2}|sd\\d+\\.bc\\.ca|kpu\\.ca|ubc\\.ca|sfu\\.ca|bcit\\.ca|educationplannerbc\\.ca|registerbc\\.ca|schoolcashonline\\.com");
const ACCOUNT_WORDS = /\b(security alert|new (?:sign-?in|login|device)|(?:verification|security|login|sign-in) code|password (?:reset|changed|was changed)|reset your password|(?:verify|confirm) your e-?mail|2fa|two-factor|two-step|2-step verification|passkey|your \w+ password|password change|signed in to your|successful (?:social +)?log-?in|verify your identity|recovery token|google account data|posting ready to renew)\b/i;
// A bill from a dev or AI company is still a bill. "[owner/repo] ..." is code talk, whatever words are in it.
const BILL = /\b(your (?:receipt|invoice|bill)|receipt from|invoice is available|purchase confirmed|payment receipt|subscription is confirmed)\b/i;
const REPO = /\[[\w.-]+\/[\w.-]+\]/;
const DEV = /(?:github|gitlab|vercel|sentry|cloudflare|supabase|netlify|npmjs|circleci|atlassian|linear|appstoreconnect|itunesconnect|developer\.apple|testflight|twilio|kaggle|apify|getgitguardian|snaptrade|passiv|insideapple\.apple|plaid|oeis|producthunt)\./i;
const DEV_WORDS = /\b(build (?:failed|succeeded)|deploy(?:ment)?|pull request|workflow run|app store connect|testflight|your [^.]{1,60} submission|uploaded build|available to test|invited you to test|webhook|apple developer)\b/i;
const RECEIPT = /\b(receipts?|invoices?|your order|order confirmation|payment|statement|billing|renewal|charged|bill is ready|order$|order (?:has been )?(?:received|confirmed|shipped))\b/i;
const PAYMENTS = /(?:stripe|paypal|square|squareup|shopify|venmo)\./i;
const TRAVEL = /\b(flights?|boarding pass|itinerary|booking confirmation|reservation|hotel|check-in)\b/i;
const TRAVEL_SITES = /(?:airbnb|expedia|booking|aircanada|westjet|kayak|tripadvisor|airlines?)\./i;
const SOCIAL = /(?:^|\.)x\.com\.$|(?:linkedin|facebookmail|twitter|instagram|reddit|redditmail|discord|pinterest|tiktok|snapchat|nextdoor|twitch)\./i;
const PROMO_WORDS = /\b(sale|\d+% off|deals?|offers?|coupon|discount|free shipping|limited time)\b/i;
const LETTER_SITES = /(?:substack|medium|beehiiv|gumroad|mailchimp|convertkit|buttondown)\./i;
const LETTER_WORDS = /\b(newsletter|digest|weekly|monthly|issue #?\d+)\b/i;

// Debts, collections and legal notices need a human. They are never filed, whoever sends them.
// ponytail: a short word list, extend it when a miss shows up. A false hit only leaves mail in the inbox.
const NEEDS_YOU = /\bcollections?\b|\bdebt\b|\boverdue\b|\bpast[- ]due\b|\bcourt\b|\bsummons\b|\blegal notice\b|\bfinal demand\b/i;
// Government mail (student loans, benefits, tax) is never filed either: gc.ca, canada.ca, gov.bc.ca, irs.gov, gov.uk
const GOVERNMENT = /@(?:[\w-]+\.)*(?:gc\.ca|canada\.ca|gov(?:\.[a-z]{2}){0,2})\s*(?:>|$)/i;
// A customer writing through a website's contact form. The form is a machine, the lead is not, so it is never filed.
// ponytail: subject only, since Mail.app sends no body. Extend it when a form's wording is missed.
const LEAD = /\b(?:form (?:submission|entry)|contact form|new submission from|new (?:customer )?(?:enquiry|inquiry|lead|customer message)|(?:website|web) (?:enquiry|inquiry|lead)|(?:quote|estimate) request|request for (?:a )?(?:free )?(?:quote|estimate)|new message (?:from|via) your (?:web)?site)\b/i;
const isLead = (subject = "") => LEAD.test(subject) && !REPO.test(subject);

// Signs that a machine sent it: an unsubscribe header, a Gmail bulk label, a no-reply style address, or a
// domain the rules already know. Mail with none of these is treated as written by a person.
const AUTOMATED_LOCAL = /(?:^|[._+-])(?:info|hello|hi|news|updates?|support|help|team|orders?|receipts?|invoices?|statements?|sales|marketing|bounces?|admin|security|accounts?|service|contact|robot|automated|system|digest|feedback|alerts?|notify|welcome|rewards|membership|admissions|registrar|orientation)(?:$|[._+-])|no[._-]?reply|do[._-]?not[._-]?reply|notification|newsletter|billing|mailer/i;
function looksAutomated({ from, listUnsubscribe, labelIds = [] }) {
  if (listUnsubscribe) return true;
  if (labelIds.some((l) => /^CATEGORY_(?:PROMOTIONS|SOCIAL|UPDATES|FORUMS)$/.test(l))) return true;
  const address = ((from || "").match(/<([^>]+)>/) || [, from || ""])[1].trim();
  const d = domainOf(from || "");
  if (AUTOMATED_LOCAL.test(address.split("@")[0])) return true;
  // banks and AI companies: machines write from a subdomain (alerts.rbc.com), staff from the bare one
  return KNOWN_SERVICES.test(d) || ((BANKS.test(d) || AI_SITES.test(d)) && d.split(".").length > 2) || [DEV, PAYMENTS, TRAVEL_SITES, SOCIAL, LETTER_SITES].some((re) => re.test(d + "."));
}

function asksForYou(m) {
  return NEEDS_YOU.test(`${m.from || ""} ${m.subject || ""}`) || GOVERNMENT.test(m.from || "") || isLead(m.subject);
}

// Only machine mail that asks nothing urgent of the user may be put in a folder, by the rules or by the model.
function fileable(m) {
  return !asksForYou(m) && looksAutomated(m);
}

function categorize({ from, subject, snippet, listUnsubscribe, isJunk, labelIds = [] }) {
  if (isJunk) return "Junk";
  // People are never filed: no sign of a machine, no folder.
  if (!fileable({ from, subject, listUnsubscribe, labelIds })) return "Inbox";
  const d = domainOf(from) + ".";
  const text = `${subject || ""} ${snippet || ""}`;
  const host = domainOf(from), subj = subject || "", repo = REPO.test(subj);
  if (SCHOOLS.test(host)) return "School";
  if (!repo && ACCOUNT_WORDS.test(subj)) return "Accounts";
  if (!repo && BILL.test(subj)) return "Receipts";
  if (AI_SITES.test(host) || /google-gemini/i.test(from)) return "AI";
  if (DEV.test(d) || DEV_WORDS.test(subj)) return "Dev";
  if (BANKS.test(host)) return "Money";
  if (PAYMENTS.test(d) || RECEIPT.test(subject || "")) return "Receipts";
  if (TRAVEL_SITES.test(d) || TRAVEL.test(subject || "")) return "Travel";
  if (SOCIAL.test(d) || labelIds.includes("CATEGORY_SOCIAL")) return "Social";
  if (labelIds.includes("CATEGORY_PROMOTIONS") || (listUnsubscribe && PROMO_WORDS.test(text))) return "Promotions";
  if (LETTER_SITES.test(d) || LETTER_WORDS.test(text) || listUnsubscribe || labelIds.includes("CATEGORY_UPDATES") || labelIds.includes("CATEGORY_FORUMS")) return "Newsletters";
  return "Inbox";
}

// The newer folders use a label of the same name if the user already has one, so nobody ends up with two Schools.
const labelName = (folder, labels) => (OLD_FOLDER[folder] && labels[folder] ? folder : `${FOLDER_PARENT}/${folder}`);

// group [{ messageId, category }] by folder, dropping anything that is not one of ours
function groupByFolder(items) {
  const groups = {};
  for (const { messageId, category } of items || []) {
    if (messageId && (FOLDERS.includes(category) || RULE_FOLDERS.includes(category))) (groups[category] ||= []).push(String(messageId));
  }
  return groups;
}

function header(headers, name) {
  const h = headers.find((h) => h.name.toLowerCase() === name.toLowerCase());
  return h ? h.value : "";
}

async function unsubscribe(listUnsubscribe, oneClick) {
  const urlMatch = listUnsubscribe.match(/<(https?:[^>]+)>/);
  if (urlMatch && oneClick) {
    const r = await fetch(urlMatch[1], { method: "POST", body: "List-Unsubscribe=One-Click", headers: { "Content-Type": "application/x-www-form-urlencoded" } });
    return r.ok || r.status === 204;
  }
  if (urlMatch) {
    const r = await fetch(urlMatch[1]);
    return r.ok;
  }
  return false;
}

// ======================= Gmail =======================
async function gmailFetch(session, path, opts = {}) {
  return fetch(`${GMAIL}${path}`, { ...opts, headers: { ...(opts.headers || {}), Authorization: `Bearer ${session.access_token}` } });
}

async function gmailList(session) {
  const listRes = await gmailFetch(session, "/messages?maxResults=30&labelIds=INBOX");
  if (!listRes.ok) throw new Error(`gmail list failed: ${listRes.status}`);
  const { messages = [] } = await listRes.json();
  // Answered mail is off the to-do list: something was sent in its thread after it came in. Gmail ids grow with time.
  // ponytail: one look at the newest 500 sent ids, not a read of every thread (too many subrequests).
  const sentRes = await gmailFetch(session, "/messages?maxResults=500&labelIds=SENT");
  const sent = sentRes.ok ? (await sentRes.json()).messages || [] : [];
  const later = (a, b) => a.padStart(16, "0") > b.padStart(16, "0");
  const threads = Object.fromEntries(messages.map((m) => [m.id, m.threadId]));
  return (await gmailRead(session, messages)).map(({ labelIds, ...m }) => ({ ...m, replied: sent.some((s) => s.threadId === threads[m.id] && later(s.id, m.id)) }));
}

async function gmailRead(session, messages) {
  const out = [];
  for (const m of messages) {
    const r = await gmailFetch(session, `/messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Reply-To&metadataHeaders=List-Unsubscribe&metadataHeaders=List-Unsubscribe-Post`);
    if (!r.ok) continue;
    const msg = await r.json();
    const headers = msg.payload?.headers || [];
    const from = header(headers, "From");
    const subject = header(headers, "Subject");
    const replyTo = header(headers, "Reply-To");
    const listUnsubscribe = header(headers, "List-Unsubscribe");
    const oneClick = /one-click/i.test(header(headers, "List-Unsubscribe-Post"));
    const snippet = msg.snippet || "";
    const { score, reasons, isJunk } = scoreMessage({ from, replyTo, subject, snippet, listUnsubscribe });
    const category = categorize({ from, subject, snippet, listUnsubscribe, isJunk, labelIds: msg.labelIds || [] });
    out.push({ id: m.id, from, subject, snippet, score, reasons, isJunk, category, listUnsubscribe, oneClick, labelIds: msg.labelIds || [] });
  }
  return out;
}

async function gmailAction(session, { messageId, action, listUnsubscribe, oneClick }) {
  if (action === "unsubscribe") {
    const ok = listUnsubscribe ? await unsubscribe(listUnsubscribe, oneClick) : false;
    const r = await gmailFetch(session, `/messages/${messageId}/modify`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ removeLabelIds: ["INBOX"] }) });
    return { unsubscribed: ok, archived: r.ok };
  }
  if (action === "archive") {
    const r = await gmailFetch(session, `/messages/${messageId}/modify`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ removeLabelIds: ["INBOX"] }) });
    return { archived: r.ok };
  }
  if (action === "delete") {
    const r = await gmailFetch(session, `/messages/${messageId}/trash`, { method: "POST" });
    return { deleted: r.ok };
  }
  return { error: "unknown action" };
}

// Files messages into Mailbag/<Folder> labels and takes them out of the inbox. Nothing is trashed.
async function gmailOrganize(session, items) {
  const groups = groupByFolder(items);
  const organized = {};
  let failed = 0;
  if (!Object.keys(groups).length) return { organized, failed };
  const json = { "Content-Type": "application/json" };
  const listRes = await gmailFetch(session, "/labels");
  if (!listRes.ok) throw new Error(`gmail labels failed: ${listRes.status}`);
  const labels = Object.fromEntries(((await listRes.json()).labels || []).map((l) => [l.name, l.id]));
  for (const [folder, ids] of Object.entries(groups)) {
    const name = labelName(folder, labels);
    if (!labels[name]) {
      const r = await gmailFetch(session, "/labels", { method: "POST", headers: json, body: JSON.stringify({ name, labelListVisibility: "labelShow", messageListVisibility: "show" }) });
      if (r.ok) labels[name] = (await r.json()).id;
    }
    if (!labels[name]) { failed += ids.length; continue; }
    const r = await gmailFetch(session, "/messages/batchModify", { method: "POST", headers: json, body: JSON.stringify({ ids, addLabelIds: [labels[name]], removeLabelIds: ["INBOX"] }) });
    if (r.ok) organized[folder] = ids.length; else failed += ids.length;
  }
  return { organized, failed };
}

// ======================= Outlook (Microsoft Graph) =======================
async function graphFetch(session, path, opts = {}) {
  return fetch(`${GRAPH}${path}`, { ...opts, headers: { ...(opts.headers || {}), Authorization: `Bearer ${session.access_token}` } });
}

function graphHeader(internetMessageHeaders, name) {
  const h = (internetMessageHeaders || []).find((h) => h.name.toLowerCase() === name.toLowerCase());
  return h ? h.value : "";
}

async function outlookList(session) {
  const r = await graphFetch(session, "/mailFolders/inbox/messages?$top=30&$select=subject,from,bodyPreview,internetMessageHeaders");
  if (!r.ok) throw new Error(`outlook list failed: ${r.status}`);
  const { value = [] } = await r.json();
  return value.map((m) => {
    const from = m.from?.emailAddress ? `${m.from.emailAddress.name || ""} <${m.from.emailAddress.address}>` : "";
    const subject = m.subject || "";
    const snippet = m.bodyPreview || "";
    const replyTo = graphHeader(m.internetMessageHeaders, "Reply-To");
    const listUnsubscribe = graphHeader(m.internetMessageHeaders, "List-Unsubscribe");
    const oneClick = /one-click/i.test(graphHeader(m.internetMessageHeaders, "List-Unsubscribe-Post"));
    const { score, reasons, isJunk } = scoreMessage({ from, replyTo, subject, snippet, listUnsubscribe });
    const category = categorize({ from, subject, snippet, listUnsubscribe, isJunk });
    return { id: m.id, from, subject, snippet, score, reasons, isJunk, category, listUnsubscribe, oneClick };
  });
}

// ponytail: untested until the Azure app registration exists. One folder per category, found by display name.
async function outlookOrganize(session, items) {
  const groups = groupByFolder(items);
  const organized = {};
  let failed = 0;
  const json = { "Content-Type": "application/json" };
  for (const [folder, ids] of Object.entries(groups)) {
    const displayName = `${FOLDER_PARENT} ${folder}`;
    const found = await graphFetch(session, `/mailFolders?$filter=${encodeURIComponent(`displayName eq '${displayName}'`)}`);
    let folderId = found.ok ? ((await found.json()).value || [])[0]?.id : null;
    if (!folderId) {
      const made = await graphFetch(session, "/mailFolders", { method: "POST", headers: json, body: JSON.stringify({ displayName }) });
      if (made.ok) folderId = (await made.json()).id;
    }
    if (!folderId) { failed += ids.length; continue; }
    let moved = 0;
    for (const id of ids) {
      const r = await graphFetch(session, `/messages/${encodeURIComponent(id)}/move`, { method: "POST", headers: json, body: JSON.stringify({ destinationId: folderId }) });
      if (r.ok) moved++; else failed++;
    }
    if (moved) organized[folder] = moved;
  }
  return { organized, failed };
}

async function outlookAction(session, { messageId, action, listUnsubscribe, oneClick }) {
  if (action === "unsubscribe") {
    const ok = listUnsubscribe ? await unsubscribe(listUnsubscribe, oneClick) : false;
    const r = await graphFetch(session, `/messages/${encodeURIComponent(messageId)}/move`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ destinationId: "archive" }) });
    return { unsubscribed: ok, archived: r.ok };
  }
  if (action === "archive") {
    const r = await graphFetch(session, `/messages/${encodeURIComponent(messageId)}/move`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ destinationId: "archive" }) });
    return { archived: r.ok };
  }
  if (action === "delete") {
    const r = await graphFetch(session, `/messages/${encodeURIComponent(messageId)}`, { method: "DELETE" });
    return { deleted: r.ok || r.status === 204 };
  }
  return { error: "unknown action" };
}

// ======================= iCloud (raw IMAP, no OAuth for Apple Mail) =======================
// ponytail: one connection per request, no pooling — Workers don't hold state between requests anyway.
class ImapClient {
  constructor(socket) {
    this.socket = socket;
    this.reader = socket.readable.getReader();
    this.writer = socket.writable.getWriter();
    this.buf = new Uint8Array(0);
    this.tag = 0;
  }
  async _fill() {
    const { value, done } = await this.reader.read();
    if (done) throw new Error("imap: connection closed");
    const merged = new Uint8Array(this.buf.length + value.length);
    merged.set(this.buf); merged.set(value, this.buf.length);
    this.buf = merged;
  }
  async readLine() {
    for (;;) {
      const nl = this.buf.indexOf(10);
      if (nl !== -1) {
        const line = this.buf.slice(0, nl);
        this.buf = this.buf.slice(nl + 1);
        return new TextDecoder().decode(line).replace(/\r$/, "");
      }
      await this._fill();
    }
  }
  async readBytes(n) {
    while (this.buf.length < n) await this._fill();
    const out = this.buf.slice(0, n);
    this.buf = this.buf.slice(n);
    return new TextDecoder().decode(out);
  }
  async cmd(text) {
    const tag = `a${++this.tag}`;
    await this.writer.write(new TextEncoder().encode(`${tag} ${text}\r\n`));
    const lines = [];
    for (;;) {
      const line = await this.readLine();
      const literal = line.match(/\{(\d+)\}\s*$/);
      if (literal) {
        lines.push(line);
        lines.push(await this.readBytes(Number(literal[1])));
        continue;
      }
      lines.push(line);
      if (line.startsWith(`${tag} `)) break;
    }
    const status = lines[lines.length - 1];
    if (!new RegExp(`^${tag} OK`, "i").test(status)) throw new Error(`imap ${text.split(" ")[0]} failed: ${status}`);
    return lines;
  }
  async quit() {
    try { await this.writer.write(new TextEncoder().encode("aq LOGOUT\r\n")); } catch {}
    await this.writer.close().catch(() => {});
  }
}

// What people really paste: spaces around it, the groups of four Google shows, a name with no domain.
// Both companies make app passwords of 16 letters. Anything else is most likely their real password, so it is never sent on.
function tidyLogin({ email, appPassword, provider }) {
  const gmail = provider === "gmail";
  const name = String(email || "").trim();
  const letters = String(appPassword || "").replace(/[\s-]+/g, "");
  if (!name || !letters) return { error: "Fill in your address and the app password." };
  if (!/^[a-z]{16}$/i.test(letters)) return { error: `That is not an app password. It is 16 letters that ${gmail ? "Google" : "Apple"} makes for you, not the password you sign in with.` };
  return { gmail, email: name.includes("@") ? name : `${name}@${gmail ? "gmail" : "icloud"}.com`, appPassword: gmail ? letters : letters.match(/.{4}/g).join("-") };
}

// Gmail also signs in here, with a Google app password, so the native apps never hit
// Google's "unverified app" OAuth screen. `gmail` is set by the sign-in form, so Workspace
// addresses on their own domains work too.
async function imapLogin({ email, appPassword, gmail }) {
  const hostname = gmail ? "imap.gmail.com" : IMAP_HOST;
  const socket = connect({ hostname, port: IMAP_PORT }, { secureTransport: "on" });
  const client = new ImapClient(socket);
  await client.readLine(); // server greeting
  await client.cmd(`LOGIN ${JSON.stringify(email)} ${JSON.stringify(appPassword)}`);
  return client;
}

function parseImapHeaders(text) {
  const headers = [];
  for (const raw of text.split(/\r\n(?=\S)/)) {
    const m = raw.match(/^([^:]+):\s*([\s\S]*)$/);
    if (m) headers.push({ name: m[1].trim(), value: m[2].replace(/\r\n\s+/g, " ").trim() });
  }
  return headers;
}

// The first words of a raw message, for the list. `raw` is only the start of it, so every part may be cut off.
function mimePreview(raw, depth = 0) {
  const at = raw.search(/\r?\n\r?\n/);
  if (at < 0) return "";
  const headers = parseImapHeaders(raw.slice(0, at));
  let text = raw.slice(at).replace(/^\r?\n\r?\n/, "");
  const type = header(headers, "Content-Type") || "text/plain";
  const boundary = type.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i);
  if (/^multipart\//i.test(type)) {
    if (!boundary || depth > 3) return "";
    for (const part of text.split(`--${boundary[1] || boundary[2]}`).slice(1)) {
      const found = mimePreview(part.replace(/^\r?\n/, ""), depth + 1);
      if (found) return found;
    }
    return "";
  }
  if (!/^text\/(plain|html)/i.test(type)) return "";
  let decoder = new TextDecoder();
  try { decoder = new TextDecoder((type.match(/charset="?([^";\s]+)/i) || [])[1] || "utf-8"); } catch { /* unknown charset: read it as UTF-8 */ }
  const encoding = header(headers, "Content-Transfer-Encoding").toLowerCase();
  if (encoding === "base64") {
    const b64 = text.replace(/[^A-Za-z0-9+/]/g, "");
    text = decoder.decode(Uint8Array.from(atob(b64.slice(0, b64.length - (b64.length % 4))), (c) => c.charCodeAt(0)));
  } else if (encoding === "quoted-printable") {
    text = text.replace(/=\r?\n/g, "").replace(/(?:=[0-9A-F]{2})+/gi, (run) => decoder.decode(Uint8Array.from(run.slice(1).split("="), (h) => parseInt(h, 16))));
  }
  if (/^text\/html/i.test(type)) {
    text = text.replace(/<!--[\s\S]*?(-->|$)/g, " ").replace(/<(style|script|head|title)\b[\s\S]*?(<\/\1>|$)/gi, " ").replace(/<[^>]*(>|$)/g, " ")
      .replace(/&nbsp;/gi, " ").replace(/&#(\d{1,6});/g, (_, n) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)))
      .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  }
  return text.replace(/https?:\/\/\S+/g, "").replace(/[\p{Cf}\u034F]/gu, "").replace(/\s+/g, " ").trim().slice(0, 400);
}

// uid -> preview. The list still works without them, so a failure here only leaves the previews out.
async function imapPreviews(client, uids) {
  const found = new Map();
  try {
    const lines = await client.cmd(`UID FETCH ${uids.join(",")} (BODY.PEEK[]<0.12000>)`);
    lines.forEach((line, i) => {
      const m = line.match(/^\* \d+ FETCH \(UID (\d+)/);
      if (!m) return;
      try { found.set(m[1], mimePreview(lines[i + 1] || "")); } catch { /* one odd message */ }
    });
  } catch (e) { console.log("previews failed", String(e)); }
  return found;
}

async function icloudList(session) {
  const client = await imapLogin(session);
  try {
    const selectLines = await client.cmd("SELECT INBOX");
    const exists = Number((selectLines.find((l) => / EXISTS$/.test(l)) || "0 0").split(" ")[1]) || 0;
    if (!exists) return [];
    const searchLines = await client.cmd("UID SEARCH ALL");
    const searchLine = searchLines.find((l) => l.startsWith("* SEARCH"));
    const uids = searchLine ? searchLine.replace("* SEARCH", "").trim().split(/\s+/).filter(Boolean) : [];
    const wanted = uids.slice(-30);
    if (!wanted.length) return [];
    const fetchLines = await client.cmd(`UID FETCH ${wanted.join(",")} (BODY.PEEK[HEADER.FIELDS (FROM SUBJECT REPLY-TO LIST-UNSUBSCRIBE LIST-UNSUBSCRIBE-POST)])`);
    const answered = new Set(((await client.cmd("UID SEARCH ANSWERED")).find((l) => l.startsWith("* SEARCH")) || "").split(/\s+/));
    const previews = await imapPreviews(client, wanted);
    const out = [];
    for (let i = 0; i < fetchLines.length; i++) {
      const m = fetchLines[i].match(/^\* \d+ FETCH \(UID (\d+)/);
      if (!m) continue;
      const headerText = fetchLines[i + 1] || "";
      const headers = parseImapHeaders(headerText);
      const from = header(headers, "From");
      const subject = header(headers, "Subject");
      const replyTo = header(headers, "Reply-To");
      const listUnsubscribe = header(headers, "List-Unsubscribe");
      const oneClick = /one-click/i.test(header(headers, "List-Unsubscribe-Post"));
      const { score, reasons, isJunk } = scoreMessage({ from, replyTo, subject, snippet: "", listUnsubscribe });
      const category = categorize({ from, subject, snippet: "", listUnsubscribe, isJunk });
      out.push({ id: m[1], from, subject, snippet: previews.get(m[1]) || "", score, reasons, isJunk, category, listUnsubscribe, oneClick, replied: answered.has(m[1]) });
    }
    return out.reverse();
  } finally {
    await client.quit();
  }
}

// Gmail has no "Archive" folder: archiving is a move to All Mail, and Trash is its own folder.
// Their names are localized ("[Google Mail]/..."), so look them up by SPECIAL-USE flag.
async function specialBox(client, flag, fallback) {
  const lines = await client.cmd('LIST "" "*"');
  const line = lines.find((l) => l.startsWith("* LIST") && l.includes(`\\${flag}`));
  const m = line && line.match(/"([^"]+)"\s*$/);
  return m ? m[1] : fallback;
}
const archiveBox = (session, client) => session.gmail ? specialBox(client, "All", "[Gmail]/All Mail") : "Archive";

async function icloudAction(session, { messageId, action, listUnsubscribe, oneClick }) {
  const client = await imapLogin(session);
  try {
    await client.cmd("SELECT INBOX");
    if (action === "unsubscribe") {
      const ok = listUnsubscribe ? await unsubscribe(listUnsubscribe, oneClick) : false;
      const box = JSON.stringify(await archiveBox(session, client));
      const archived = await client.cmd(`UID MOVE ${messageId} ${box}`).then(() => true, () => false);
      return { unsubscribed: ok, archived };
    }
    if (action === "archive") {
      await client.cmd(`UID MOVE ${messageId} ${JSON.stringify(await archiveBox(session, client))}`);
      return { archived: true };
    }
    if (action === "delete") {
      // Delete means Trash, so it can be undone. Never EXPUNGE: that loses iCloud mail for good, and in Gmail only drops the Inbox label.
      await client.cmd(`UID MOVE ${messageId} ${JSON.stringify(await specialBox(client, "Trash", session.gmail ? "[Gmail]/Trash" : "Deleted Messages"))}`);
      return { deleted: true };
    }
    return { error: "unknown action" };
  } finally {
    await client.quit();
  }
}

async function icloudOrganize(session, items) {
  const groups = groupByFolder(items);
  const organized = {};
  let failed = 0;
  if (!Object.keys(groups).length) return { organized, failed };
  const client = await imapLogin(session);
  try {
    await client.cmd("SELECT INBOX");
    for (const [folder, ids] of Object.entries(groups)) {
      const uids = ids.filter((id) => /^\d+$/.test(id));
      failed += ids.length - uids.length;
      if (!uids.length) continue;
      const mailbox = JSON.stringify(`${FOLDER_PARENT}/${folder}`);
      await client.cmd(`CREATE ${mailbox}`).catch(() => {}); // already there is fine
      const moved = await client.cmd(`UID MOVE ${uids.join(",")} ${mailbox}`).then(() => true, () => false);
      if (moved) organized[folder] = uids.length; else failed += uids.length;
    }
    return { organized, failed };
  } finally {
    await client.quit();
  }
}

// Where already-cleared mail should go: a folder, "Archive" (a person sitting in a machine folder), or null to leave it.
// Rules only. Mail the rules cannot place stays put, and nothing that was archived gets called Junk after the fact.
function resortTarget(m, current) {
  if (m.category === "Inbox") return current && !fileable(m) ? "Archive" : null;
  if (m.category === current || (m.category === "Junk" && !current)) return null;
  return m.category;
}

// 15 a page keeps reads plus moves under the 50 subrequest limit.
// Sorts one page of Gmail that is out of the inbox. Only labels change. Mail under the user's own labels is left alone,
// and so is mail from the addresses in skip: the user has a rule for those senders.
async function gmailResort(session, pageToken, skip = []) {
  const q = encodeURIComponent("-in:inbox -in:sent -in:drafts -in:chats");
  const listRes = await gmailFetch(session, `/messages?maxResults=15&q=${q}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}`);
  const labelRes = await gmailFetch(session, "/labels");
  if (!listRes.ok || !labelRes.ok) throw new Error(`gmail resort failed: ${listRes.status} ${labelRes.status}`);
  const { messages = [], nextPageToken = null } = await listRes.json();
  const all = (await labelRes.json()).labels || [];
  const labels = Object.fromEntries(all.map((l) => [l.name, l.id]));
  const ours = Object.fromEntries(FOLDERS.filter((f) => labels[`${FOLDER_PARENT}/${f}`]).map((f) => [labels[`${FOLDER_PARENT}/${f}`], f]));
  const theirs = new Set(all.filter((l) => l.type === "user" && !ours[l.id] && l.name !== FOLDER_PARENT).map((l) => l.id));
  const json = { "Content-Type": "application/json" };
  let moved = 0, failed = 0;
  for (const m of await gmailRead(session, messages)) {
    if (m.labelIds.some((l) => theirs.has(l)) || skip.includes(addressOf(m.from))) continue;
    const had = m.labelIds.filter((l) => ours[l]);
    // two of our labels on one message: pass the one that is wrong, so it gets fixed
    const target = resortTarget(m, had.map((l) => ours[l]).find((f) => f !== m.category) || ours[had[0]]);
    if (!target) continue;
    let add = [];
    if (target !== "Archive") {
      const name = labelName(target, labels);
      if (!labels[name]) {
        const r = await gmailFetch(session, "/labels", { method: "POST", headers: json, body: JSON.stringify({ name, labelListVisibility: "labelShow", messageListVisibility: "show" }) });
        if (!r.ok) { failed++; continue; }
        labels[name] = (await r.json()).id;
      }
      add = [labels[name]];
    }
    const r = await gmailFetch(session, `/messages/${m.id}/modify`, { method: "POST", headers: json, body: JSON.stringify({ addLabelIds: add, removeLabelIds: had.filter((l) => !add.includes(l)) }) });
    if (r.ok) moved++; else failed++;
  }
  return { moved, failed, next: nextPageToken };
}

// --- merging the user's own labels into ours ---
// Only names that plainly mean one of the seven folders the web page knows. Anything else is the user's own system.
const SAME_AS = {
  Receipts: /^(?:receipts?|invoices?|bills?|purchases)$/i,
  Travel: /^(?:travel|trips?|flights?|hotels?)$/i,
  Dev: /^(?:dev|developer|github|gitlab)$/i,
  Newsletters: /^(?:newsletters?|mailing lists?|digests?)$/i,
  Social: /^(?:social|social media|social networks?)$/i,
  Promotions: /^(?:promotions?|promos?|deals|coupons?)$/i,
  Junk: /^(?:junk|junk mail|spam)$/i,
};

// [{ id, name, folder }] for labels that can be merged. A label with labels under it is left alone.
function mergeable(labels) {
  return labels.filter((l) => l.type === "user" && !l.name.startsWith(`${FOLDER_PARENT}/`) && !labels.some((o) => o.name.startsWith(`${l.name}/`))).flatMap(({ id, name }) => {
    const folder = Object.keys(SAME_AS).find((f) => SAME_AS[f].test(name.split("/").pop().trim()));
    return folder ? [{ id, name, folder }] : [];
  });
}

async function gmailLabels(session) {
  const r = await gmailFetch(session, "/labels");
  if (!r.ok) throw new Error(`gmail labels failed: ${r.status}`);
  return (await r.json()).labels || [];
}

// What a merge would do. Reads label names and sizes only, and changes nothing.
async function gmailMergeList(session) {
  // ponytail: one read per label, so 40 stays under the 50 subrequest limit
  const found = await Promise.all(mergeable(await gmailLabels(session)).slice(0, 40).map(async (l) => {
    const r = await gmailFetch(session, `/labels/${encodeURIComponent(l.id)}`);
    return { ...l, count: r.ok ? (await r.json()).messagesTotal || 0 : 0 };
  }));
  return found.filter((l) => l.count);
}

// Moves everything under one old label to our label. The inbox is not touched and no mail or label is deleted:
// the emptied label drops out of Gmail's list and comes back if unread mail lands in it.
async function gmailMerge(session, labelId) {
  const all = await gmailLabels(session);
  const old = mergeable(all).find((l) => l.id === labelId);
  if (!old) throw new Error("that label cannot be merged");
  // read every page before changing anything, since taking the label off would shift the pages
  const pages = [];
  let next = "";
  do {
    const r = await gmailFetch(session, `/messages?maxResults=500&labelIds=${encodeURIComponent(old.id)}${next ? `&pageToken=${encodeURIComponent(next)}` : ""}`);
    if (!r.ok) throw new Error(`gmail list failed: ${r.status}`);
    const page = await r.json();
    if (page.messages?.length) pages.push(page.messages.map((m) => m.id));
    next = page.nextPageToken || "";
  } while (next && pages.length < 10);
  const json = { "Content-Type": "application/json" };
  const name = `${FOLDER_PARENT}/${old.folder}`;
  let target = all.find((l) => l.name === name)?.id;
  if (!target) {
    const r = await gmailFetch(session, "/labels", { method: "POST", headers: json, body: JSON.stringify({ name, labelListVisibility: "labelShow", messageListVisibility: "show" }) });
    if (!r.ok) throw new Error(`gmail label failed: ${r.status}`);
    target = (await r.json()).id;
  }
  let moved = 0, failed = 0;
  for (const ids of pages) {
    const r = await gmailFetch(session, "/messages/batchModify", { method: "POST", headers: json, body: JSON.stringify({ ids, addLabelIds: [target], removeLabelIds: [old.id] }) });
    if (r.ok) moved += ids.length; else failed += ids.length;
  }
  if (!failed && !next) await gmailFetch(session, `/labels/${encodeURIComponent(old.id)}`, { method: "PATCH", headers: json, body: JSON.stringify({ labelListVisibility: "labelShowIfUnread" }) });
  return { moved, failed, more: !!next };
}

// iCloud folders in the shape mergeable() takes. A folder has no id over IMAP, so its name is the id.
// The mail provider's own folders count as system ones. iCloud's spam folder is called Junk, so that name is never merged.
async function icloudFolders(client) {
  return (await client.cmd('LIST "" "*"')).flatMap((line) => {
    const m = line.match(/^\* LIST \(([^)]*)\) "\/" (?:"((?:[^"\\]|\\.)*)"|([^\s"{]+))\s*$/i);
    if (!m) return [];
    const name = m[3] || m[2].replace(/\\(.)/g, "$1");
    const system = /\\(?:Noselect|NonExistent|All|Archive|Drafts|Flagged|Junk|Sent|Trash)\b/i.test(m[1]) || /^(?:inbox|junk)$/i.test(name);
    return [{ id: name, name, type: system ? "system" : "user" }];
  });
}

async function icloudMergeList(session) {
  const client = await imapLogin(session);
  try {
    const found = [];
    for (const f of mergeable(await icloudFolders(client))) {
      const lines = await client.cmd(`STATUS ${JSON.stringify(f.id)} (MESSAGES)`).catch(() => []);
      const count = Number(lines.join(" ").match(/\(MESSAGES (\d+)\)/i)?.[1]) || 0;
      if (count) found.push({ ...f, count });
    }
    return found;
  } finally {
    await client.quit();
  }
}

// Same promise as gmailMerge: all the mail moves and nothing is deleted. The empty folder stays where it was.
async function icloudMerge(session, labelId) {
  const client = await imapLogin(session);
  try {
    const old = mergeable(await icloudFolders(client)).find((f) => f.id === labelId);
    if (!old) throw new Error("that folder cannot be merged");
    const mailbox = JSON.stringify(`${FOLDER_PARENT}/${old.folder}`);
    await client.cmd(`CREATE ${mailbox}`).catch(() => {}); // already there is fine
    const selectLines = await client.cmd(`SELECT ${JSON.stringify(old.id)}`);
    const exists = Number((selectLines.find((l) => / EXISTS$/.test(l)) || "0 0").split(" ")[1]) || 0;
    if (!exists) return { moved: 0, failed: 0, more: false };
    const ok = await client.cmd(`UID MOVE 1:* ${mailbox}`).then(() => true, () => false);
    return { moved: ok ? exists : 0, failed: ok ? 0 : exists, more: false };
  } finally {
    await client.quit();
  }
}

// ======================= demo inbox =======================
// Sample mail for App Review and curious visitors: no Google or Apple account, no network calls.
// It goes through the same scoreMessage as a real inbox, so the triage you see is the real triage.
const DEMO_MAIL = [
  { id: "d1", from: "Apple <alerts@fakeapple-support.example>", replyTo: "help@mailer.example", subject: "Act now: verify your account", snippet: "Dear customer, your Apple ID will be suspended.", listUnsubscribe: "" },
  { id: "d2", from: "PayPal <service@paypa1-secure.example>", replyTo: "", subject: "Final notice: confirm your payment", snippet: "Dear member, click here to claim now.", listUnsubscribe: "" },
  { id: "d3", from: "DealDrop <hello@dealdrop.example>", replyTo: "", subject: "Limited time: 60% off everything", snippet: "Dear customer, shop the sale.", listUnsubscribe: "<https://dealdrop.example/u/1>", oneClick: true },
  { id: "d4", from: "DealDrop <hello@dealdrop.example>", replyTo: "", subject: "Last chance, sale ends today", snippet: "Dear customer, do not miss out.", listUnsubscribe: "<https://dealdrop.example/u/2>", oneClick: true },
  { id: "d5", from: "GitHub <noreply@github.com>", replyTo: "", subject: "[mailbag] Pull request merged", snippet: "Your pull request was merged into main.", listUnsubscribe: "" },
  { id: "d6", from: "Stripe <receipts@stripe.com>", replyTo: "", subject: "Your receipt from Acme", snippet: "Thanks for your payment.", listUnsubscribe: "" },
  { id: "d7", from: "Sam Rivera <sam@example.org>", replyTo: "", subject: "Lunch Thursday?", snippet: "Are you free around noon?", listUnsubscribe: "" },
  { id: "d8", from: "Air Canada <noreply@aircanada.com>", replyTo: "", subject: "Your boarding pass for YVR to NRT", snippet: "Check-in is open.", listUnsubscribe: "" },
  { id: "d9", from: "The Weekly Letter <hello@weekly.example>", replyTo: "", subject: "Issue 42: small tools", snippet: "This week: three small tools worth knowing.", listUnsubscribe: "<https://weekly.example/u>", oneClick: true },
  { id: "d10", from: "LinkedIn <notifications@linkedin.com>", replyTo: "", subject: "You appeared in 4 searches", snippet: "See who is looking.", listUnsubscribe: "" },
];

function demoList() {
  return DEMO_MAIL.map((m) => {
    const scored = scoreMessage(m);
    return { ...m, ...scored, category: categorize({ ...m, isJunk: scored.isJunk }), oneClick: !!m.oneClick };
  });
}

// --- LLM pass: whatever the rules left in the inbox gets one batched Workers AI call ---
// ponytail: one call, first 30 leftovers, fails open (rules result stands). Add paging if inboxes outgrow it.
const LLM_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
async function llmRefine(env, items) {
  // People and anything that needs a human never reach the model. It only gets machine mail the rules could not place.
  const left = items.filter((m) => m.category === "Inbox" && fileable(m)).slice(0, 30);
  if (!env.AI || !left.length) return items;
  const list = left.map((m, i) => `${i}. from: ${m.from} | subject: ${m.subject} | ${(m.snippet || "").slice(0, 120)}`).join("\n");
  const prompt = `Sort each email into exactly one of: ${FOLDERS.join(", ")}, Inbox.
Every email below was sent by a machine or a company address. Cold sales outreach, growth-hack pitches, "saw your app" spam = Junk. Promo from a store = Promotions. Product or service system notices (support tickets, badges, 2FA) = Dev. School, government, bank, debt or account notices that need the user to act: Inbox. When unsure: Inbox. Reply with only a JSON array like [{"i":0,"c":"Junk"}].
${list}`;
  try {
    const r = await env.AI.run(LLM_MODEL, { messages: [{ role: "user", content: prompt }], max_tokens: 800 });
    // newer models hand back parsed JSON, older ones a string with the array somewhere in it
    const picks = Array.isArray(r.response) ? r.response : JSON.parse((String(r.response).match(/\[[\s\S]*\]/) || ["[]"])[0]);
    for (const { i, c } of picks) if (left[i] && FOLDERS.includes(c)) { left[i].category = c; left[i].llm = true; }
  } catch (e) { console.log("llm failed", String(e)); /* rules result stands */ }
  return items;
}

// ponytail: capped at 200 per call, page on the client if an inbox is bigger
function sortItems(items) {
  return items.slice(0, 200).map(({ id, from = "", subject = "", snippet = "", replied = false }) => {
    const scored = scoreMessage({ from, replyTo: "", subject, snippet, listUnsubscribe: "" });
    return { id: String(id), from, subject, snippet, ...scored, category: categorize({ from, subject, snippet, listUnsubscribe: "", isJunk: scored.isJunk }), listUnsubscribe: "", oneClick: false, replied };
  });
}

// The address a session belongs to, so a Mac with several accounts can tell its sign-ins apart.
async function whoami(session) {
  if (session.provider === "icloud") return session.email || "";
  if (session.provider === "outlook") {
    const r = await graphFetch(session, "?$select=mail,userPrincipalName");
    if (!r.ok) throw new Error(`outlook profile failed: ${r.status}`);
    const me = await r.json();
    return me.mail || me.userPrincipalName || "";
  }
  if (session.provider === "gmail") {
    const r = await gmailFetch(session, "/profile");
    if (!r.ok) throw new Error(`gmail profile failed: ${r.status}`);
    return (await r.json()).emailAddress || "";
  }
  return ""; // demo and Mail.app sessions have no mailbox of their own
}

// Mail that needs the user gets a link to it in their own mail, so they can read it, answer it, then archive it here.
async function addOpenLinks(session, items) {
  const needing = items.filter((m) => m.needsYou && !m.openUrl);
  if (!needing.length) return items;
  if (session.provider === "gmail" || session.gmail) {
    const email = await whoami(session).catch(() => "");
    const base = `https://mail.google.com/mail/${email ? `?authuser=${encodeURIComponent(email)}` : "u/0/"}`;
    // an IMAP id means nothing to Gmail's site, so those sign-ins open the inbox
    for (const m of needing) m.openUrl = `${base}#${session.gmail ? "inbox" : `all/${m.id}`}`;
  } else if (session.provider === "icloud") {
    // iCloud has no link to a single message
    for (const m of needing) m.openUrl = "https://www.icloud.com/mail/";
  }
  return items;
}

// ======================= dispatch =======================
function listMessages(session) {
  if (session.provider === "demo") return demoList();
  if (session.provider === "mac") return [];
  if (session.provider === "outlook") return outlookList(session);
  if (session.provider === "icloud") return icloudList(session);
  return gmailList(session);
}
function organizeMessages(session, items) {
  if (session.provider === "demo") {
    const organized = {};
    for (const [folder, ids] of Object.entries(groupByFolder(items))) organized[folder] = ids.length;
    return { demo: true, organized, failed: 0 };
  }
  if (session.provider === "outlook") return outlookOrganize(session, items);
  if (session.provider === "icloud") return icloudOrganize(session, items);
  return gmailOrganize(session, items);
}
function performAction(session, body) {
  if (body.action === "organize") return organizeMessages(session, [{ messageId: body.messageId, category: body.category }]);
  if (session.provider === "demo") return { demo: true, [body.action === "unsubscribe" ? "unsubscribed" : body.action === "delete" ? "deleted" : "archived"]: true };
  if (session.provider === "outlook") return outlookAction(session, body);
  if (session.provider === "icloud") return icloudAction(session, body);
  return gmailAction(session, body);
}

export default {
  async fetch(request, env) {
    const { pathname, searchParams } = new URL(request.url);

    // --- OAuth: Gmail web flow (confidential client, redirect to /auth/callback/google with a session cookie) ---
    if (pathname === "/auth/start") {
      const url = new URL(GOOGLE_AUTH);
      url.searchParams.set("client_id", env.GOOGLE_OAUTH_CLIENT_ID);
      url.searchParams.set("redirect_uri", GOOGLE_REDIRECT);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("scope", GMAIL_SCOPE);
      url.searchParams.set("access_type", "offline");
      url.searchParams.set("prompt", "consent");
      return startOAuth(request, url, GOOGLE_REDIRECT);
    }

    // which sign-ins are switched on, so the page never offers a dead button
    if (pathname === "/api/providers") return Response.json({ gmail: true, icloud: true, outlook: !!(env.MS_OAUTH_CLIENT_ID && env.MS_CLIENT_SECRET) });

    // --- OAuth: Outlook web flow ---
    if (pathname === "/auth/start/outlook") {
      if (!env.MS_OAUTH_CLIENT_ID || !env.MS_CLIENT_SECRET) return new Response("Outlook sign-in is not set up yet", { status: 503 });
      const url = new URL(MS_AUTH);
      url.searchParams.set("client_id", env.MS_OAUTH_CLIENT_ID);
      url.searchParams.set("redirect_uri", MS_REDIRECT);
      url.searchParams.set("response_type", "code");
      url.searchParams.set("response_mode", "query");
      url.searchParams.set("scope", MS_SCOPE);
      return startOAuth(request, url, MS_REDIRECT);
    }

    if (pathname === "/auth/callback" && !searchParams.has("native")) {
      const code = searchParams.get("code");
      if (!code) return new Response("missing code", { status: 400 });
      if (!searchParams.get("state") || searchParams.get("state") !== cookie(request, "oauth_state")) return new Response("Sign-in expired. Go back and try again.", { status: 400 });
      const body = new URLSearchParams({
        code, client_id: env.GOOGLE_OAUTH_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
        redirect_uri: GOOGLE_REDIRECT, grant_type: "authorization_code",
      });
      const tokRes = await fetch(GOOGLE_TOKEN, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
      if (!tokRes.ok) return new Response("token exchange failed", { status: 502 });
      const tok = await tokRes.json();
      const id = crypto.randomUUID();
      await putSession(env, id, {
        provider: "gmail",
        access_token: tok.access_token, refresh_token: tok.refresh_token,
        expires_at: Date.now() + tok.expires_in * 1000,
        client_id: env.GOOGLE_OAUTH_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET,
      });
      return new Response(null, {
        status: 302,
        headers: { Location: "/?connected=1", "Set-Cookie": `sieve_session=${id}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000` },
      });
    }

    if (pathname === "/auth/callback/outlook" && !searchParams.has("native")) {
      const code = searchParams.get("code");
      if (!code) return new Response("missing code", { status: 400 });
      if (!searchParams.get("state") || searchParams.get("state") !== cookie(request, "oauth_state")) return new Response("Sign-in expired. Go back and try again.", { status: 400 });
      const body = new URLSearchParams({
        code, client_id: env.MS_OAUTH_CLIENT_ID, client_secret: env.MS_CLIENT_SECRET,
        redirect_uri: MS_REDIRECT, grant_type: "authorization_code", scope: MS_SCOPE,
      });
      const tokRes = await fetch(MS_TOKEN, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body });
      if (!tokRes.ok) return new Response("token exchange failed", { status: 502 });
      const tok = await tokRes.json();
      const id = crypto.randomUUID();
      await putSession(env, id, {
        provider: "outlook",
        access_token: tok.access_token, refresh_token: tok.refresh_token,
        expires_at: Date.now() + tok.expires_in * 1000,
        client_id: env.MS_OAUTH_CLIENT_ID, client_secret: env.MS_CLIENT_SECRET,
      });
      return new Response(null, {
        status: 302,
        headers: { Location: "/?connected=1", "Set-Cookie": `sieve_session=${id}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=2592000` },
      });
    }

    // Native (iOS/macOS) PKCE flow: app exchanges the code itself against Google/Microsoft (public client,
    // no secret needed), then hands sieve the resulting tokens to mint a session it can hand back
    // as a bearer token — same session store, same /api/* routes as the web app.
    if (pathname === "/auth/native" && request.method === "POST") {
      const { access_token, refresh_token, expires_in, client_id, provider } = await request.json();
      if (!access_token || !refresh_token) return new Response("missing tokens", { status: 400 });
      const id = crypto.randomUUID();
      await putSession(env, id, { provider: provider === "outlook" ? "outlook" : "gmail", access_token, refresh_token, expires_at: Date.now() + expires_in * 1000, client_id });
      return Response.json({ token: id });
    }

    // iCloud (and any IMAP+app-password provider): no OAuth exists, so the form posts the
    // email + app-specific password directly. We verify by logging in once before storing.
    if (pathname === "/auth/icloud" && request.method === "POST") {
      const { email, appPassword, gmail, error } = tidyLogin(await request.json());
      if (error) return new Response(error, { status: 400 });
      try {
        const client = await imapLogin({ email, appPassword, gmail });
        await client.quit();
      } catch (e) {
        const who = gmail ? "Gmail" : "iCloud";
        const refused = /LOGIN failed/.test(String(e));
        return new Response(refused ? `${who} did not accept that. Check the address${gmail ? "" : ", it has to be the one ending in icloud.com, me.com or mac.com"}, or make a new app password.` : `Could not reach ${who}. Try again in a minute.`, { status: refused ? 401 : 502 });
      }
      const id = crypto.randomUUID();
      await putSession(env, id, { provider: "icloud", email, appPassword, gmail });
      return Response.json({ token: id });
    }

    // Demo inbox: a session that never touches Google or Apple. Nothing real can be changed.
    // Mac app reading Mail.app: the mail never leaves the Mac, only sender/subject come here to be sorted.
    if ((pathname === "/auth/demo" || pathname === "/auth/mac") && request.method === "POST") {
      const id = crypto.randomUUID();
      await putSession(env, id, { provider: pathname === "/auth/mac" ? "mac" : "demo" });
      return Response.json({ token: id });
    }

    if (pathname === "/auth/logout") {
      const id = sessionIdFromRequest(request);
      if (id) await env.SESSIONS.delete(`sess:${id}`);
      return new Response(null, { status: 302, headers: { Location: "/", "Set-Cookie": "sieve_session=; Path=/; Max-Age=0" } });
    }

    // --- mail API, session-gated ---
    if (pathname === "/api/whoami" && request.method === "GET") {
      const id = sessionIdFromRequest(request);
      let session = await getSession(env, id);
      if (!session) return new Response("not connected", { status: 401 });
      session = await refreshIfNeeded(env, id, session);
      if (!session) return new Response("session expired", { status: 401 });
      try {
        return Response.json({ provider: session.provider, email: await whoami(session) });
      } catch (e) {
        return new Response(String(e), { status: 502 });
      }
    }

    // the landing asks this first, so a signed-out visit never logs a 401
    if (pathname === "/api/session" && request.method === "GET") {
      return Response.json({ in: !!(await getSession(env, sessionIdFromRequest(request))) });
    }

    if (pathname === "/api/messages" && request.method === "GET") {
      const id = sessionIdFromRequest(request);
      let session = await getSession(env, id);
      if (!session) return new Response("not connected", { status: 401 });
      session = await refreshIfNeeded(env, id, session);
      if (!session) return new Response("session expired", { status: 401 });
      try {
        // ?ai=0 is the user turning smart sorting off: rules only, nothing goes to the model
        const listed = await listMessages(session);
        const items = forClient(searchParams.get("ai") === "0" ? listed : await llmRefine(env, listed), searchParams.get("v"));
        return Response.json(await addOpenLinks(session, items));
      } catch (e) {
        return new Response(String(e), { status: 502 });
      }
    }

    if (pathname === "/api/action" && request.method === "POST") {
      const id = sessionIdFromRequest(request);
      let session = await getSession(env, id);
      if (!session) return new Response("not connected", { status: 401 });
      session = await refreshIfNeeded(env, id, session);
      if (!session) return new Response("session expired", { status: 401 });
      const body = await request.json();
      try {
        return Response.json(await performAction(session, body));
      } catch (e) {
        return new Response(String(e), { status: 502 });
      }
    }

    // bulk: file every message into its smart folder in one pass
    // sort mail the client already has (Mac Mail mode): same rules + LLM pass, nothing is stored
    if (pathname === "/api/sort" && request.method === "POST") {
      if (!(await getSession(env, sessionIdFromRequest(request)))) return new Response("not connected", { status: 401 });
      const { items = [], ai = true, v } = await request.json();
      return Response.json(forClient(ai === false ? sortItems(items) : await llmRefine(env, sortItems(items)), v));
    }

    if (pathname === "/api/resort" && request.method === "POST") {
      const id = sessionIdFromRequest(request);
      let session = await getSession(env, id);
      // a Mail.app session holds no mail token, so there is nothing to refresh
      if (session && session.provider !== "mac") session = await refreshIfNeeded(env, id, session);
      if (!session) return new Response("session expired", { status: 401 });
      const { pageToken, items, skip } = await request.json();
      // Mail.app sends its own cleared mail, each item with the folder it sits in, and gets back where it should go.
      // Its own endpoint, not a flag on /api/sort: a server that does not know it must fail, not sort by inbox rules.
      if (items) return Response.json(sortItems(items).map((m, i) => ({ ...m, category: resortTarget(m, items[i].folder) })));
      if (session.provider !== "gmail") return new Response("Sorting old mail works with Gmail only", { status: 400 });
      try { return Response.json(await gmailResort(session, pageToken, skip)); } catch (e) { return new Response(String(e), { status: 502 }); }
    }

    // GET lists the user's own Gmail labels or iCloud folders that match one of ours, POST { labelId } merges one of them
    if (pathname === "/api/merge" && (request.method === "GET" || request.method === "POST")) {
      const id = sessionIdFromRequest(request);
      let session = await getSession(env, id);
      if (!session) return new Response("not connected", { status: 401 });
      session = await refreshIfNeeded(env, id, session);
      if (!session) return new Response("session expired", { status: 401 });
      // Gmail signed in with an app password is left out: only the apps use it, and they have no merge button
      const icloud = session.provider === "icloud" && !session.gmail;
      if (session.provider !== "gmail" && !icloud) return request.method === "GET" ? Response.json([]) : new Response("Merging works with Gmail and iCloud only", { status: 400 });
      const [list, merge] = icloud ? [icloudMergeList, icloudMerge] : [gmailMergeList, gmailMerge];
      try {
        return Response.json(request.method === "GET" ? await list(session) : await merge(session, (await request.json()).labelId));
      } catch (e) {
        return new Response(String(e), { status: 502 });
      }
    }

    if (pathname === "/api/organize" && request.method === "POST") {
      const id = sessionIdFromRequest(request);
      let session = await getSession(env, id);
      if (!session) return new Response("not connected", { status: 401 });
      session = await refreshIfNeeded(env, id, session);
      if (!session) return new Response("session expired", { status: 401 });
      const { items } = await request.json();
      try {
        return Response.json(await organizeMessages(session, items));
      } catch (e) {
        return new Response(String(e), { status: 502 });
      }
    }

    // --- run history (skill-reported dry-run/apply summaries) ---
    if (pathname === "/api/runs" && request.method === "GET") {
      return Response.json((await env.RUNS.get(RUNS_KEY, "json")) || []);
    }
    if (pathname === "/api/runs" && request.method === "POST") {
      if (request.headers.get("Authorization") !== `Bearer ${env.RUN_TOKEN}`) return new Response("unauthorized", { status: 401 });
      const body = await request.json();
      const run = {
        at: new Date().toISOString(),
        mode: body.mode === "apply" ? "apply" : "dry-run",
        filed: body.filed | 0, fixed: body.fixed | 0, unsubscribed: body.unsubscribed | 0, archived: body.archived | 0,
      };
      const runs = [run, ...((await env.RUNS.get(RUNS_KEY, "json")) || [])].slice(0, MAX_RUNS);
      await env.RUNS.put(RUNS_KEY, JSON.stringify(runs));
      return Response.json(run, { status: 201 });
    }

    return env.ASSETS.fetch(request);
  },
};
