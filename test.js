import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

// Load the real Worker without Cloudflare's socket import; no network calls.
const source = readFileSync(new URL('./worker.js', import.meta.url), 'utf8')
  .replace('import { connect } from "cloudflare:sockets";', '')
  .replace('export default', 'const worker =');
let archiveOk = false;
const { scoreMessage, gmailAction, demoList, performAction } = runInNewContext(
  source + '\n;({ scoreMessage, gmailAction, demoList, performAction });',
  { fetch: async () => ({ ok: archiveOk }) },
);
const message = domain => ({
  from: `Apple <alerts@${domain}>`, replyTo: '', subject: 'Act now',
  snippet: 'Dear customer', listUnsubscribe: '',
});
for (const domain of ['github.com.evil.example', 'fakeapple.com', 'evilstripe.com', 'itunesconnect.evil.example']) {
  assert.equal(scoreMessage(message(domain)).isJunk, true, domain);
}
for (const domain of ['apple.com', 'appleid.apple.com', 'notifications.github.com', 'STRIPE.COM', 'supabase.io']) {
  assert.equal(scoreMessage(message(domain)).isJunk, false, domain);
}
for (archiveOk of [false, true]) {
  const result = await gmailAction({ access_token: 'test' }, { messageId: 'test', action: 'unsubscribe' });
  assert.equal(result.archived, archiveOk);
  assert.equal(result.unsubscribed, false);
}
// Junk means scam signs. Bulk mail with an unsubscribe link and no impersonation is never junk, however pushy.
{
  const collector = { from: 'NCA Recovery <phone@collections.ncarecovery.example>', replyTo: 'help@ncarecovery.example', subject: 'SAM - Helpful options to resolve your phone account with NCA!', snippet: 'Act now to avoid further action.', listUnsubscribe: '<https://x>' };
  assert.equal(scoreMessage(collector).isJunk, false, 'a collections notice is not junk');
  assert.equal(scoreMessage({ ...collector, from: 'PayPal <pay@ncarecovery.example>' }).isJunk, true, 'impersonation is junk even with an unsubscribe link');
  assert.equal(scoreMessage({ from: 'Shop <deals@shop.example>', replyTo: '', subject: 'Limited time', snippet: 'Dear customer', listUnsubscribe: '<https://x>' }).isJunk, false, 'a pushy promo is not junk');
}
console.log('sender scoring and archive results: ok');

// signing in with an app password: forgive how people paste it, never send on what looks like their real password
{
  const seen = [];
  let fail = null;
  const ctx = runInNewContext(source + `
    ;imapLogin = async (login) => { seen.push(login); if (fail()) throw new Error(fail()); return { quit() {} }; }; putSession = async () => {}; worker;`,
    { seen, fail: () => fail, Response, Request, URL, crypto, TextEncoder, TextDecoder });
  const signIn = async (body) => {
    const r = await ctx.fetch(new Request('https://mailbag.example/auth/icloud', { method: 'POST', body: JSON.stringify(body) }), {}, {});
    return { status: r.status, text: await r.text() };
  };
  assert.equal((await signIn({ email: ' you@icloud.com ', appPassword: 'abcdefghijklmnop\n' })).status, 200);
  assert.deepEqual({ ...seen.pop() }, { email: 'you@icloud.com', appPassword: 'abcd-efgh-ijkl-mnop', gmail: false });
  await signIn({ email: 'you', appPassword: 'abcd efgh ijkl mnop', provider: 'gmail' });
  assert.deepEqual({ ...seen.pop() }, { email: 'you@gmail.com', appPassword: 'abcdefghijklmnop', gmail: true });
  const real = await signIn({ email: 'you@icloud.com', appPassword: 'Hunter2!Hunter2!' });
  assert.equal(real.status, 400); assert.equal(seen.length, 0, 'a real password never leaves for Apple');
  assert.ok(real.text.includes('16 letters') && !real.text.includes('Hunter2'));
  assert.equal((await signIn({ email: '', appPassword: '' })).status, 400);
  fail = 'imap LOGIN failed: a1 NO [AUTHENTICATIONFAILED]';
  const refused = await signIn({ email: 'you@icloud.com', appPassword: 'abcdefghijklmnop' });
  assert.equal(refused.status, 401); assert.ok(!refused.text.includes('imap'), 'no server talk in what people read');
  fail = 'imap: connection closed';
  assert.equal((await signIn({ email: 'you@icloud.com', appPassword: 'abcdefghijklmnop' })).status, 502);
}
console.log('app password sign-in: ok');

for (const archived of [false, true]) {
  let closed = false;
  const client = {
    async cmd(command) {
      if (command.startsWith('UID MOVE') && !archived) throw new Error('move rejected');
    },
    async quit() { closed = true; },
  };
  const action = runInNewContext(
    source + '\n;imapLogin = async () => client; icloudAction;',
    { client },
  );
  const result = await action({}, { messageId: '1', action: 'unsubscribe' });
  assert.equal(result.archived, archived);
  assert.equal(result.unsubscribed, false);
  assert.equal(closed, true);
}
console.log('iCloud archive results and connection cleanup: ok');

// demo inbox: real scorer over sample mail, and actions never leave the worker
{
  const demo = demoList();
  assert.ok(demo.filter(m => m.isJunk).length >= 2, 'demo has junk');
  assert.ok(demo.filter(m => !m.isJunk).length >= 3, 'demo has legit mail');
  assert.equal(demo.filter(m => m.category === 'Promotions' && m.listUnsubscribe && m.from.includes('dealdrop')).length, 2, 'repeat sender for the rollup');
  assert.equal(JSON.stringify(performAction({ provider: 'demo' }, { action: 'archive', messageId: 'd1' })), JSON.stringify({ demo: true, archived: true }));
}

// smart folders: one box per kind, real people stay in the inbox, nothing is deleted
{
  const calls = [];
  const fetchMock = async (url, opts = {}) => {
    calls.push({ url, method: opts.method || 'GET', body: opts.body ? JSON.parse(opts.body) : null });
    if (url.endsWith('/labels') && !opts.method) return { ok: true, json: async () => ({ labels: [{ id: 'L1', name: 'Mailbag/Receipts' }] }) };
    if (url.endsWith('/labels')) return { ok: true, json: async () => ({ id: 'L2' }) };
    return { ok: true, json: async () => ({}) };
  };
  const ctx = runInNewContext(source + '\n;({ categorize, groupByFolder, gmailOrganize, FOLDERS, scoreMessage, forClient, resortTarget, labelName });', { fetch: fetchMock });
  const mail = (from, subject, extra = {}) => ctx.categorize({ from, subject, snippet: '', listUnsubscribe: '', isJunk: false, ...extra });
  assert.equal(ctx.FOLDERS.length, 11);
  for (const [from, subject, want] of [
    ['RBC <catch@payments.interac.ca>', 'Your transfer was deposited', 'Money'],
    ['Marthee <marthee.d@rbc.com>', 'Promotion update', 'Inbox'],
    ['Claude <no-reply-x@mail.anthropic.com>', 'Your secure link to Claude is here', 'AI'],
    ['Cloudflare <noreply@notify.cloudflare.com>', 'Your invoice is available', 'Receipts'],
    ['Bot <notifications@github.com>', '[me/app] fix your receipt and 2FA', 'Dev'],
    ['KPU <admissions.noreply@kpu.ca>', 'Next Steps', 'School'],
    ['Teacher <jane.doe@kpu.ca>', 'Your essay', 'Inbox'],
    ['craigslist <robot@craigslist.org>', '1 craigslist posting ready to renew', 'Accounts'],
  ]) assert.equal(mail(from, subject), want, subject);
  assert.notEqual(mail('RBC <alerts@rbc.com.evil.example>', 'Low balance'), 'Money', 'a lookalike is not a bank');
  assert.equal(ctx.scoreMessage({ from: 'RBC Royal Bank <catch@payments.interac.ca>', subject: 'x', snippet: '' }).isJunk, false);
  // apps up to 1.0.1 only know seven folders
  const cats = (v) => Array.from(ctx.forClient([{ category: 'Money' }, { category: 'School' }, { category: 'Dev' }], v), m => m.category).join();
  assert.equal(cats(undefined), 'Receipts,Inbox,Dev');
  assert.equal(cats('2'), 'Money,School,Dev');
  // debt, legal and government mail is marked, so Clear inbox can leave it; people, folders and scams are not
  const needs = (from, subject, category = 'Inbox') => ctx.forClient([{ from, subject, category }], '2')[0].needsYou;
  assert.equal(needs('NCA Recovery <phone@collections.ncarecovery.example>', 'Your account'), true);
  assert.equal(needs('NSLSC <info@mail.csnpe-nslsc.canada.ca>', 'Complete your agreement'), true);
  assert.equal(needs('Sam <sam@example.org>', 'Lunch Thursday?'), false);
  assert.equal(needs('GitHub <noreply@github.com>', 'Run failed', 'Dev'), false);
  assert.equal(needs('Bad <a@bad.example>', 'Your debt is overdue', 'Junk'), false);
  assert.equal(ctx.forClient([{ from: 'noreply@irs.gov', subject: 'x', category: 'Inbox' }])[0].needsYou, true, 'the web page sends no v');
  // that mail also gets a started reply, to an address somebody reads
  const reply = (m) => ctx.forClient([{ category: 'Inbox', ...m }], '2')[0].replyUrl;
  const lead = new URL(reply({ from: 'Website <noreply@shop.example>', replyTo: 'Pat <pat@example.org>', subject: 'Quote request & more' }));
  assert.equal(lead.pathname, 'pat@example.org');
  assert.equal(lead.searchParams.get('subject'), 'Re: Quote request & more');
  assert.match(lead.searchParams.get('body'), /getting in touch/);
  assert.match(new URL(reply({ from: 'NCA <phone@collections.example>', subject: 'Your debt' })).searchParams.get('body'), /in writing/);
  assert.equal(new URL(reply({ from: 'NCA <phone@collections.example>', subject: '=?UTF-8?B?eA==?=' })).searchParams.get('subject'), 'Re: Your message');
  assert.equal(reply({ from: 'noreply@irs.gov', subject: 'x' }), undefined, 'nobody reads a no-reply address');
  assert.equal(reply({ from: 'Sam <sam@example.org>', subject: 'Lunch Thursday?' }), undefined);
  // old mail: people leave machine folders, unplaced machine mail stays, archived mail never turns into Junk
  assert.equal(ctx.resortTarget({ from: 'Mom <m@shaw.example>', subject: 'x', category: 'Inbox' }, 'Receipts'), 'Archive');
  assert.equal(ctx.resortTarget({ from: 'A <hello@a.example>', subject: 'x', category: 'Inbox' }, 'Junk'), null);
  assert.equal(ctx.resortTarget({ category: 'Junk' }, undefined), null);
  assert.equal(ctx.resortTarget({ category: 'AI' }, 'Junk'), 'AI');
  // more made-up mail for Sort old mail: people and debts leave machine folders, receipts and leads are judged by the same rules
  assert.equal(ctx.resortTarget({ from: 'Dana <dana@example.org>', subject: 'Call me about Sunday', category: 'Inbox' }, 'Money'), 'Archive');
  assert.equal(ctx.resortTarget({ from: 'NCA Recovery <phone@collections.ncarecovery.example>', subject: 'Your account is overdue', category: 'Inbox', listUnsubscribe: '<https://x>' }, 'Receipts'), 'Archive');
  assert.equal(ctx.resortTarget({ from: 'Shop <orders@shop.example>', subject: 'Your Shop order has been received!', category: 'Inbox' }, 'Receipts'), null);
  assert.equal(ctx.resortTarget({ from: 'Website <noreply@shop.example>', subject: 'New form submission', category: 'Inbox' }, 'Receipts'), 'Archive');
  assert.equal(ctx.resortTarget({ from: 'Stripe <receipts@stripe.example>', subject: 'Your receipt', category: 'Receipts' }, 'Dev'), 'Receipts');
  assert.equal(ctx.resortTarget({ from: 'Mom <mom@shaw.example>', subject: 'Photos', category: 'Inbox' }, undefined), null);
  assert.equal(ctx.resortTarget({ from: 'Mom <mom@shaw.example>', subject: 'Photos', category: 'Junk' }, 'Junk'), null);
  assert.equal(ctx.labelName('School', { School: 'L9' }), 'School');
  assert.equal(ctx.labelName('Dev', { Dev: 'L9' }), 'Mailbag/Dev');
  assert.equal(mail('GitHub <noreply@github.com>', 'Run failed'), 'Dev');
  assert.equal(mail('Stripe <receipts@stripe.com>', 'Your receipt from Acme'), 'Receipts');
  assert.equal(mail('Air Canada <noreply@aircanada.com>', 'Your boarding pass'), 'Travel');
  assert.equal(mail('LinkedIn <n@linkedin.com>', 'You appeared in 4 searches'), 'Social');
  assert.equal(mail('Shop <a@shop.example>', '50% off today', { listUnsubscribe: '<https://x>' }), 'Promotions');
  assert.equal(mail('Letter <a@weekly.example>', 'Issue 42', { listUnsubscribe: '<https://x>' }), 'Newsletters');
  assert.equal(mail('Sam <sam@example.org>', 'Lunch Thursday?'), 'Inbox');
  // people are never filed, whatever the subject says
  assert.equal(mail('Mom <mom@shaw.example>', 'Fwd: Tutoring Invoice - September 2026'), 'Inbox');
  assert.equal(mail('k c <39f139f41f3b3456@reply.craigslist.org>', 'CanonPRINTER'), 'Inbox');
  assert.equal(mail('Jolene Bose <JBose@sd35.example>', 'Your flight itinerary and payment'), 'Inbox');
  // debts and legal notices are never filed, even from a bulk sender
  assert.equal(mail('NCA Recovery <phone@collections.ncarecovery.example>', 'Helpful options to resolve your account', { listUnsubscribe: '<https://x>' }), 'Inbox');
  assert.equal(mail('Billing <billing@utility.example>', 'Your account is past due', { listUnsubscribe: '<https://x>' }), 'Inbox');
  for (const from of ['NSLSC <info@mail.csnpe-nslsc.canada.ca>', 'StudentAid <do-not-reply-aest@notification.gov.bc.ca>', 'noreply@irs.gov'])
    assert.equal(mail(from, 'Action Required: Complete your agreement', { listUnsubscribe: '<https://x>' }), 'Inbox', `${from} is government mail`);
  assert.notEqual(mail('News <news@notcanada.ca>', 'This week', { listUnsubscribe: '<https://x>' }), 'Inbox', 'a lookalike domain is not government mail');
  // contact-form leads stay in the inbox through Clear inbox, however automatic they look
  for (const subject of ['New form submission', 'Form Submission - Contact Us', 'New submission from Contact', 'Quote request from your website']) {
    assert.equal(mail('Website <noreply@shop.example>', subject, { listUnsubscribe: '<https://x>' }), 'Inbox', subject);
    assert.equal(needs('Website <noreply@shop.example>', subject), true, subject);
  }
  assert.equal(ctx.scoreMessage({ from: 'Website <noreply@shop.example>', replyTo: 'pat@example.org', subject: 'New form submission', snippet: 'Limited time, need a fix' }).isJunk, false, 'an urgent lead is not junk');
  assert.equal(mail('GitHub <notifications@github.com>', '[me/app] fix the contact form'), 'Dev');
  // machine signs are what make mail fileable
  assert.equal(mail('TELUS <telusbilling@info.telus.example>', 'Your mobility e.Bill is ready'), 'Receipts');
  assert.equal(mail('Someone <someone@gmail.example>', 'Your receipt', { labelIds: ['CATEGORY_UPDATES'] }), 'Receipts');
  assert.equal(mail('App Store Connect <no_reply@email.apple.com>', 'Review of your Talli (macOS) submission is complete.'), 'Dev');
  assert.equal(mail('TestFlight <testflight_no_reply@email.apple.com>', 'Bookrank 1.1.0 for iOS is now available to test.'), 'Dev');
  assert.equal(mail('Stripe <notifications@stripe.com>', 'Stripe webhook delivery issues'), 'Dev');
  assert.equal(mail('Shop <orders@shop.example>', 'Your Shop order has been received!'), 'Receipts');
  assert.equal(mail('Jordi <a@creators.gumroad.com>', 'MacWhisper 15.2'), 'Newsletters');
  assert.equal(mail('Jeremy <sysadmin@myeducation.gov.bc.ca>', 'Online Fall Start-Up 2026'), 'Inbox');
  assert.equal(mail('Google <no-reply@accounts.google.com>', 'Security alert for you@gmail.com'), 'Accounts');
  assert.equal(mail('GitGuardian <security@getgitguardian.com>', 'Password exposed on GitHub'), 'Dev');
  assert.equal(mail('Bad <a@bad.example>', 'x', { isJunk: true }), 'Junk');
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.groupByFolder([{ messageId: 'a', category: 'Dev' }, { messageId: 'b', category: 'Inbox' }, { messageId: 'c', category: 'Dev' }]))), { Dev: ['a', 'c'] });
  const result = await ctx.gmailOrganize({ access_token: 't' }, [{ messageId: 'm1', category: 'Receipts' }, { messageId: 'm2', category: 'Travel' }, { messageId: 'm3', category: 'Inbox' }]);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { organized: { Receipts: 1, Travel: 1 }, failed: 0 });
  const batches = calls.filter(c => c.url.endsWith('/messages/batchModify'));
  assert.equal(batches.length, 2);
  assert.deepEqual(batches.map(b => b.body.removeLabelIds[0]), ['INBOX', 'INBOX']);
  assert.ok(!calls.some(c => /trash|DELETE/.test(c.url + c.method)), 'organizing never deletes');
  assert.equal(calls.filter(c => c.method === 'POST' && c.url.endsWith('/labels')).length, 1, 'only the missing label is created');
}
console.log('smart folders: ok');

// Customers and Suppliers: a sender rule can file there, the model cannot, and Sort old mail leaves ruled senders alone
{
  const calls = [];
  const labels = [{ id: 'R', name: 'Mailbag/Receipts', type: 'user' }, { id: 'C', name: 'Mailbag/Customers', type: 'user' }];
  const senders = { 1: 'Pat <Pat@example.org>', 2: 'Sam <sam@example.org>', 3: 'Lee <lee@example.org>' };
  const fetchMock = async (url, opts = {}) => {
    if (opts.method) calls.push({ url, body: JSON.parse(opts.body) });
    const json = (o) => ({ ok: true, json: async () => o });
    if (url.endsWith('/labels')) return json(opts.method ? { id: 'NEW' } : { labels });
    if (url.includes('/messages?')) return json({ messages: Object.keys(senders).map(id => ({ id })) });
    const id = url.match(/messages\/(\w+)/)[1];
    return json({ id, labelIds: [id === '3' ? 'C' : 'R'], payload: { headers: [{ name: 'From', value: senders[id] }] } });
  };
  const ctx = runInNewContext(source + '\n;({ gmailOrganize, gmailResort, llmRefine });', { fetch: fetchMock });
  const result = await ctx.gmailOrganize({ access_token: 't' }, [{ messageId: '1', category: 'Customers' }, { messageId: '2', category: 'Suppliers' }]);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { organized: { Customers: 1, Suppliers: 1 }, failed: 0 });
  assert.deepEqual(calls.filter(c => c.url.endsWith('/labels')).map(c => c.body.name), ['Mailbag/Suppliers']);
  const left = await ctx.llmRefine({ AI: { run: async () => ({ response: [{ i: 0, c: 'Customers' }] }) } }, [{ category: 'Inbox', from: 'Shop <info@shop.example>', subject: 'x' }]);
  assert.equal(left[0].category, 'Inbox');
  calls.length = 0;
  assert.equal((await ctx.gmailResort({ access_token: 't' }, null, ['pat@example.org'])).moved, 1);
  assert.deepEqual(calls.map(c => c.url.match(/messages\/(\w+)/)[1]), ['2'], 'the ruled sender and the Customers folder stay put');
}
console.log('customers and suppliers: ok');

// Sort old mail on the Mac, end to end over made-up mail: a Mail.app session has no token to refresh, and each item says where it sits
{
  const env = { SESSIONS: { get: async () => ({ provider: 'mac' }) } };
  const ctx = runInNewContext(source + '\n;worker;', { fetch: async () => ({ ok: false }), Response, Request, URL });
  // [folder it sits in (none means Archive), from, subject, where it should go (null means stay)]
  const mail = [
    ['Dev', 'Cloudflare <noreply@notify.cloudflare.com>', 'Your invoice is available', 'Receipts'],
    ['Dev', 'Claude <no-reply-x@mail.anthropic.com>', 'Your secure link to Claude is here', 'AI'],
    ['Dev', 'Ollama <hello@ollama.com>', 'New models this week', 'AI'],
    [undefined, 'craigslist <robot@craigslist.org>', '1 craigslist posting ready to renew', 'Accounts'],
    ['Dev', 'GitHub <noreply@github.com>', 'Run failed', null],
    ['Receipts', 'Stripe <receipts@stripe.com>', 'Your receipt from Acme', null],
    [undefined, 'Mom <mom@shaw.example>', 'Photos', null],
    ['Dev', 'Sam <sam@example.org>', 'Lunch Thursday?', 'Archive'],
    ['Newsletters', 'StudentAid <do-not-reply-aest@notification.gov.bc.ca>', 'Action Required: Complete your agreement', 'Archive'],
    ['Promotions', 'Website <noreply@shop.example>', 'Quote request from your website', 'Archive'],
    [undefined, 'PayPal <help@secure-login.example>', 'Verify your account', null],
  ];
  const items = mail.map(([folder, from, subject], i) => ({ id: String(i), from, subject, folder }));
  const r = await ctx.fetch(new Request('https://mailbag.example/api/resort', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify({ items, v: 2 }) }), env, {});
  assert.equal(r.status, 200);
  assert.deepEqual((await r.json()).map(m => [m.id, m.category]), mail.map((m, i) => [String(i), m[3]]));
}
console.log('sort old mail from Mail.app: ok');

// iCloud: folder is created, then the move uses it, and the connection closes
{
  const cmds = [];
  const client = { async cmd(c) { cmds.push(c); if (c.startsWith('CREATE')) throw new Error('exists'); }, async quit() { cmds.push('QUIT'); } };
  const organize = runInNewContext(source + '\n;imapLogin = async () => client; icloudOrganize;', { client });
  const result = await organize({}, [{ messageId: '7', category: 'Receipts' }, { messageId: '8', category: 'Receipts' }, { messageId: 'x', category: 'Dev' }]);
  assert.deepEqual(JSON.parse(JSON.stringify(result)), { organized: { Receipts: 2 }, failed: 1 });
  assert.ok(cmds.includes('UID MOVE 7,8 "Mailbag/Receipts"'));
  assert.equal(cmds.at(-1), 'QUIT');
}
console.log('iCloud smart folders: ok');

// Gmail over IMAP: archive goes to All Mail and delete to Trash, found by flag even when localized
{
  const cmds = [];
  const client = {
    async cmd(c) {
      cmds.push(c);
      if (c.startsWith('LIST')) return ['* LIST (\\HasNoChildren) "/" "INBOX"', '* LIST (\\All \\HasNoChildren) "/" "[Google Mail]/All Mail"', '* LIST (\\HasNoChildren \\Trash) "/" "[Google Mail]/Bin"', 'a1 OK'];
      return ['a1 OK'];
    },
    async quit() {},
  };
  const action = runInNewContext(source + '\n;imapLogin = async () => client; icloudAction;', { client });
  await action({ gmail: true }, { messageId: '5', action: 'archive' });
  await action({ gmail: true }, { messageId: '6', action: 'delete' });
  await action({}, { messageId: '7', action: 'archive' });
  assert.ok(cmds.includes('UID MOVE 5 "[Google Mail]/All Mail"'));
  assert.ok(cmds.includes('UID MOVE 6 "[Google Mail]/Bin"'));
  assert.ok(cmds.includes('UID MOVE 7 "Archive"'));
  assert.ok(!cmds.some((c) => c.includes('EXPUNGE')));
}
console.log('Gmail IMAP: ok');

// LLM pass: only machine mail the rules left over may move; people and bad output are left alone
{
  const ctx = runInNewContext(source + '\n;({ llmRefine });');
  const mk = () => [{ category: 'Inbox', from: 'Upvote <hello@upvote.example>', subject: 'x' }, { category: 'Dev', from: 'b', subject: 'y' }, { category: 'Inbox', from: 'News <info@shop.example>', subject: 'z' }, { category: 'Inbox', from: 'Sam <sam@example.org>', subject: 'lunch' }, { category: 'Inbox', from: 'Agency <notify@agency.example>', subject: 'Your debt is overdue' }];
  const cats = (items) => items.map(m => m.category);
  let seen = '';
  const ai = (response) => ({ AI: { run: async (_, { messages }) => { seen = messages[0].content; return { response }; } } });
  // the model is only shown items 0 and 2, so its indexes are 0 and 1
  assert.deepEqual(cats(await ctx.llmRefine(ai('sure: [{"i":0,"c":"Junk"},{"i":1,"c":"Bogus"},{"i":2,"c":"Junk"},{"i":3,"c":"Junk"}]'), mk())), ['Junk', 'Dev', 'Inbox', 'Inbox', 'Inbox']);
  assert.ok(seen.includes('upvote.example') && !seen.includes('sam@example.org') && !seen.includes('agency.example'), 'people and debt notices never reach the model');
  assert.deepEqual(cats(await ctx.llmRefine(ai([{ i: 1, c: 'Promotions' }]), mk())), ['Inbox', 'Dev', 'Promotions', 'Inbox', 'Inbox']);
  assert.deepEqual(cats(await ctx.llmRefine(ai('nonsense'), mk())), ['Inbox', 'Dev', 'Inbox', 'Inbox', 'Inbox']);
  assert.deepEqual(cats(await ctx.llmRefine({}, mk())), ['Inbox', 'Dev', 'Inbox', 'Inbox', 'Inbox']);
}
console.log('llm pass: ok');

// Mac Mail mode: sortItems scores and files client-side mail the same way
{
  const ctx = runInNewContext(source + '\n;({ sortItems });');
  const out = ctx.sortItems([{ id: 1, from: 'GitHub <n@github.com>', subject: 'Run failed' }, { id: 'b', from: 'Mom <m@shaw.ca>', subject: 'dinner' }]);
  assert.deepEqual(out.map(m => [m.id, m.category]), [['1', 'Dev'], ['b', 'Inbox']]);
}
console.log('mac sort: ok');

// replied mail is marked so the to-do list can leave it out: only a send newer than the message counts
{
  const fetchMock = async (url) => ({ ok: true, json: async () => {
    if (url.includes('labelIds=INBOX')) return { messages: [{ id: 'b0', threadId: 'answered' }, { id: 'c0', threadId: 'wrote-back' }, { id: 'd0', threadId: 'new' }] };
    if (url.includes('labelIds=SENT')) return { messages: [{ id: 'b1', threadId: 'answered' }, { id: 'a0', threadId: 'wrote-back' }] };
    return { id: url.match(/messages\/(\w+)/)[1], payload: { headers: [] } };
  } });
  const ctx = runInNewContext(source + '\n;({ gmailList, sortItems });', { fetch: fetchMock });
  assert.deepEqual(Array.from(await ctx.gmailList({ access_token: 't' }), m => m.replied), [true, false, false]);
  assert.deepEqual(Array.from(ctx.sortItems([{ id: 1, replied: true }, { id: 2 }]), m => m.replied), [true, false]);
}
console.log('replied: ok');

// merging: only the user's own labels that plainly match a folder, every page moves, nothing is deleted
{
  const calls = [];
  const labels = [
    { id: 'INBOX', name: 'INBOX', type: 'system' }, { id: 'M', name: 'Mailbag/Receipts', type: 'user' },
    { id: 'A', name: 'Invoices', type: 'user' }, { id: 'B', name: 'Old/Trips', type: 'user' }, { id: 'C', name: 'Clients', type: 'user' },
    { id: 'D', name: 'Social', type: 'user' }, { id: 'E', name: 'Social/Friends', type: 'user' }, { id: 'F', name: 'Deals', type: 'user' },
  ];
  let batchOk = true;
  const fetchMock = async (url, opts = {}) => {
    const method = opts.method || 'GET', body = opts.body ? JSON.parse(opts.body) : null;
    calls.push({ url, method, body });
    const json = (o) => ({ ok: true, json: async () => o });
    if (url.endsWith('/batchModify')) return { ok: batchOk, json: async () => ({}) };
    if (url.endsWith('/labels')) return json(method === 'GET' ? { labels } : { id: 'NEW' });
    if (url.includes('/labels/')) return json({ messagesTotal: url.endsWith('/F') ? 0 : 3 });
    return json(url.includes('pageToken=p2') ? { messages: [{ id: '3' }] } : { messages: [{ id: '1' }, { id: '2' }], nextPageToken: 'p2' });
  };
  const ctx = runInNewContext(source + '\n;({ gmailMergeList, gmailMerge });', { fetch: fetchMock });
  const plain = (o) => JSON.parse(JSON.stringify(o));
  const session = { access_token: 't' };
  assert.deepEqual(plain(await ctx.gmailMergeList(session)), [
    { id: 'A', name: 'Invoices', folder: 'Receipts', count: 3 }, { id: 'B', name: 'Old/Trips', folder: 'Travel', count: 3 },
  ]);
  assert.ok(calls.every(c => c.method === 'GET'), 'looking changes nothing');
  assert.deepEqual(plain(await ctx.gmailMerge(session, 'A')), { moved: 3, failed: 0, more: false });
  assert.deepEqual(calls.filter(c => c.url.endsWith('/batchModify')).map(c => c.body), [
    { ids: ['1', '2'], addLabelIds: ['M'], removeLabelIds: ['A'] }, { ids: ['3'], addLabelIds: ['M'], removeLabelIds: ['A'] },
  ]);
  assert.deepEqual(calls.filter(c => c.method === 'PATCH').map(c => c.body), [{ labelListVisibility: 'labelShowIfUnread' }]);
  await ctx.gmailMerge(session, 'B');
  assert.equal(calls.filter(c => c.url.endsWith('/batchModify')).at(-1).body.addLabelIds[0], 'NEW', 'a missing folder is made first');
  const patches = calls.filter(c => c.method === 'PATCH').length;
  batchOk = false;
  assert.deepEqual(plain(await ctx.gmailMerge(session, 'A')), { moved: 0, failed: 3, more: false });
  assert.equal(calls.filter(c => c.method === 'PATCH').length, patches, 'a label that still holds mail stays in the list');
  for (const id of ['C', 'D', 'M', 'INBOX']) await assert.rejects(ctx.gmailMerge(session, id), /cannot be merged/);
  assert.ok(!calls.some(c => /trash|DELETE/.test(c.url + c.method)), 'merging never deletes');
}
console.log('merge labels: ok');

// merging iCloud folders: same names, never the provider's own folders, nothing is deleted
{
  const cmds = [];
  let moveOk = true;
  const client = {
    async cmd(c) {
      cmds.push(c);
      if (c.startsWith('LIST')) return [
        '* LIST (\\HasNoChildren) "/" INBOX', '* LIST (\\HasNoChildren) "/" "Junk"', '* LIST (\\HasNoChildren \\Junk) "/" "Spam"',
        '* LIST (\\HasNoChildren) "/" "Mailbag/Receipts"', '* LIST (\\HasNoChildren) "/" Invoices', '* LIST (\\HasNoChildren) "/" "Old Mail/Trips"',
        '* LIST (\\HasNoChildren) "/" "Clients"', '* LIST (\\HasChildren) "/" "Social"', '* LIST (\\HasNoChildren) "/" "Social/Friends"',
        '* LIST (\\HasNoChildren) "/" "Deals"', 'a1 OK',
      ];
      if (c.startsWith('STATUS')) return [`* STATUS "x" (MESSAGES ${c.includes('Deals') ? 0 : 3})`, 'a1 OK'];
      if (c.startsWith('CREATE')) throw new Error('exists');
      if (c.startsWith('SELECT')) return ['* 3 EXISTS', 'a1 OK'];
      if (c.startsWith('UID MOVE') && !moveOk) throw new Error('move rejected');
      return ['a1 OK'];
    },
    async quit() { cmds.push('QUIT'); },
  };
  const ctx = runInNewContext(source + '\n;imapLogin = async () => client; ({ icloudMergeList, icloudMerge });', { client });
  const plain = (o) => JSON.parse(JSON.stringify(o));
  assert.deepEqual(plain(await ctx.icloudMergeList({})), [
    { id: 'Invoices', name: 'Invoices', folder: 'Receipts', count: 3 }, { id: 'Old Mail/Trips', name: 'Old Mail/Trips', folder: 'Travel', count: 3 },
  ]);
  assert.ok(cmds.every(c => /^(LIST|STATUS|QUIT)/.test(c)), 'looking changes nothing');
  assert.deepEqual(plain(await ctx.icloudMerge({}, 'Old Mail/Trips')), { moved: 3, failed: 0, more: false });
  assert.deepEqual(cmds.slice(-4), ['CREATE "Mailbag/Travel"', 'SELECT "Old Mail/Trips"', 'UID MOVE 1:* "Mailbag/Travel"', 'QUIT']);
  moveOk = false;
  assert.deepEqual(plain(await ctx.icloudMerge({}, 'Invoices')), { moved: 0, failed: 3, more: false });
  for (const id of ['INBOX', 'Junk', 'Spam', 'Clients', 'Social', 'Mailbag/Receipts']) await assert.rejects(ctx.icloudMerge({}, id), /cannot be merged/);
  assert.equal(cmds.at(-1), 'QUIT', 'a refused merge still closes the connection');
  assert.ok(!cmds.some(c => /DELETE|EXPUNGE|STORE/.test(c)), 'merging never deletes');
}
console.log('merge iCloud folders: ok');

// mail that needs the user links to the message in their own mail, and nothing else gets a link
{
  const fetchMock = async () => ({ ok: true, json: async () => ({ emailAddress: 'me@gmail.example' }) });
  const ctx = runInNewContext(source + '\n;({ addOpenLinks });', { fetch: fetchMock });
  const links = async (session) => (await ctx.addOpenLinks(session, [{ id: '1', needsYou: true }, { id: '2', needsYou: false }])).map(m => m.openUrl);
  assert.deepEqual(await links({ provider: 'gmail', access_token: 't' }), ['https://mail.google.com/mail/?authuser=me%40gmail.example#all/1', undefined]);
  assert.deepEqual(await links({ provider: 'icloud', email: 'me@gmail.example', gmail: true }), ['https://mail.google.com/mail/?authuser=me%40gmail.example#inbox', undefined]);
  assert.deepEqual(await links({ provider: 'icloud', email: 'me@icloud.example' }), ['https://www.icloud.com/mail/', undefined]);
  assert.deepEqual(await links({ provider: 'demo' }), [undefined, undefined]);
}
console.log('open links: ok');

// whoami: each provider answers with its own address, demo and Mail.app sessions with none
{
  const fetchMock = async (url) => ({ ok: true, json: async () => (url.includes('gmail') ? { emailAddress: 'me@gmail.example' } : { mail: '', userPrincipalName: 'me@outlook.example' }) });
  const ctx = runInNewContext(source + '\n;({ whoami });', { fetch: fetchMock });
  assert.equal(await ctx.whoami({ provider: 'gmail', access_token: 't' }), 'me@gmail.example');
  assert.equal(await ctx.whoami({ provider: 'outlook', access_token: 't' }), 'me@outlook.example');
  assert.equal(await ctx.whoami({ provider: 'icloud', email: 'me@icloud.example' }), 'me@icloud.example');
  assert.equal(await ctx.whoami({ provider: 'demo' }), '');
  assert.equal(await ctx.whoami({ provider: 'mac' }), '');
}
console.log('whoami: ok');

// The first words of iCloud and app-password mail, however the sender wrapped them.
{
  const { mimePreview } = runInNewContext(source + '\n;({ mimePreview });', { TextDecoder, atob, Uint8Array });
  const raw = (h, b) => `${h}\r\n\r\n${b}`;
  assert.equal(mimePreview(raw('Subject: x', 'Hi  there\r\nSam')), 'Hi there Sam');
  assert.equal(mimePreview(raw('Content-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: quoted-printable', 'Caf=C3=A9 at =\r\nnoon')), 'Café at noon');
  assert.equal(mimePreview(raw('Content-Type: text/plain; charset="utf-8"\r\nContent-Transfer-Encoding: base64', Buffer.from('Your order shipped').toString('base64'))), 'Your order shipped');
  assert.equal(mimePreview(raw('Content-Type: text/html', '<head><style>p{}</style></head><p>Pay &amp; go</p><a href="x')), 'Pay & go');
  assert.equal(mimePreview(raw('Content-Type: multipart/mixed; boundary="b1"', '--b1\r\nContent-Type: multipart/alternative;\r\n boundary=b2\r\n\r\n--b2\r\nContent-Type: text/plain\r\n\r\nInner text\r\n--b2--\r\n--b1--')), 'Inner text');
  assert.equal(mimePreview(raw('Content-Type: image/png', 'xxxx')), '');
  assert.equal(mimePreview('cut off'), '');
  console.log('mime previews: ok');
}

// ---------- the whole Worker against a pretend mail server ----------
// Speaks real IMAP over a pretend socket, so sign-in, listing and moving run exactly as they do live.
function mailServer({ caps = 'IMAP4rev1 MOVE UIDPLUS', namespace = '(("" "/")) NIL NIL', password = 'secret "quoted" \\ pass', boxes = [], uidLast = false, silent = false } = {}) {
  const state = { cmds: [], logins: 0, hosts: [], inbox: new Map(), moved: {} };
  const headers = (m) => `From: ${m.from}\r\nSubject: ${m.subject}\r\n${m.extra || ''}\r\n`;
  const connect = ({ hostname }) => {
    state.hosts.push(hostname);
    let push;
    const readable = new ReadableStream({ start(c) { push = (t) => c.enqueue(new TextEncoder().encode(t)); if (!silent) push('* OK ready\r\n'); } });
    const writable = new WritableStream({ write(chunk) {
      const line = new TextDecoder().decode(chunk).trimEnd(), [, tag, cmd] = line.match(/^(\S+) ([\s\S]*)$/);
      state.cmds.push(cmd);
      const ok = (extra = '') => push(`${extra}${tag} OK done\r\n`), no = (why) => push(`${tag} NO ${why}\r\n`);
      const uids = (cmd.match(/^UID \w+ ([\d,]+)/) || [, ''])[1].split(',');
      if (cmd.startsWith('LOGIN')) { state.logins++; return cmd.endsWith(` "${password.replace(/[\\"]/g, '\\$&')}"`) ? ok() : no('[AUTHENTICATIONFAILED] no'); }
      if (cmd === 'CAPABILITY') return ok(`* CAPABILITY ${caps}\r\n`);
      if (cmd === 'NAMESPACE') return ok(`* NAMESPACE ${namespace}\r\n`);
      if (cmd === 'SELECT INBOX') return ok(`* ${state.inbox.size} EXISTS\r\n`);
      if (cmd.startsWith('LIST')) return ok(boxes.map(b => `* LIST ${b}\r\n`).join(''));
      if (cmd === 'UID SEARCH UNDELETED') return ok(`* SEARCH ${[...state.inbox].filter(([, m]) => !m.deleted).map(([u]) => u).join(' ')}\r\n`);
      if (cmd === 'UID SEARCH ANSWERED') return ok('* SEARCH\r\n');
      if (cmd.startsWith('UID FETCH')) return ok(uids.filter(u => state.inbox.has(u)).map((u, i) => {
        const what = cmd.includes('HEADER.FIELDS') ? headers(state.inbox.get(u)) : `Content-Type: text/plain\r\n\r\n${state.inbox.get(u).body || ''}`;
        const size = new TextEncoder().encode(what).length;
        return uidLast ? `* ${i + 1} FETCH (BODY[] {${size}}\r\n${what} UID ${u})\r\n` : `* ${i + 1} FETCH (UID ${u} BODY[] {${size}}\r\n${what})\r\n`;
      }).join(''));
      if (/^UID (MOVE|COPY)/.test(cmd)) {
        if (cmd.startsWith('UID MOVE') && !caps.includes('MOVE')) return push(`${tag} BAD unknown command\r\n`);
        const box = cmd.match(/"(.*)"$/)[1];
        for (const u of uids) { (state.moved[box] ||= []).push(u); if (cmd.startsWith('UID MOVE')) state.inbox.delete(u); }
        return ok();
      }
      if (cmd.startsWith('UID STORE')) { for (const u of uids) state.inbox.get(u).deleted = true; return ok(); }
      if (cmd.startsWith('UID EXPUNGE')) { for (const u of uids) state.inbox.delete(u); return ok(); }
      return ok();
    } });
    return { readable, writable, close: async () => {} };
  };
  return { state, connect };
}
function app(connect, { mx = [], timers } = {}) {
  const kv = new Map(), asked = [];
  const env = {
    SESSION_KEY: 'test', RUN_TOKEN: 'r',
    SESSIONS: { get: async (k) => (kv.has(k) ? JSON.parse(kv.get(k)) : null), put: async (k, v) => { kv.set(k, v); }, delete: async (k) => { kv.delete(k); } },
    ASSETS: { fetch: async () => new Response('page', { status: 404 }) },
  };
  const fetchMock = async (url) => { asked.push(url); return Response.json({ Answer: mx.map(data => ({ data: `10 ${data}.` })) }); };
  const worker = runInNewContext(source + '\n;worker;', {
    connect, fetch: fetchMock, Response, Request, URL, URLSearchParams, crypto, TextEncoder, TextDecoder, atob, btoa, Uint8Array, clearTimeout,
    setTimeout: timers || setTimeout, console: { log() {} },
  });
  const call = async (method, path, body, token, headers = {}) => {
    const r = await worker.fetch(new Request(`https://mailbag.example${path}`, { method, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) }), env);
    const text = await r.text();
    let json; try { json = JSON.parse(text); } catch { /* plain words */ }
    return { status: r.status, text, json, headers: r.headers };
  };
  return { call, kv, asked };
}
const PASSWORD = 'secret "quoted" \\ pass';
const inboxOf = (state, mail) => mail.forEach((m, i) => state.inbox.set(String(i + 1), m));

// any provider: a server that only knows COPY, keeps folders under INBOX, uses dots, and names the uid last
{
  const { state, connect } = mailServer({ caps: 'IMAP4rev1 UIDPLUS', namespace: '(("INBOX." ".")) NIL NIL', uidLast: true, boxes: ['(\\HasNoChildren) "." INBOX', '(\\Trash) "." INBOX.Trash'] });
  inboxOf(state, [
    { from: '=?UTF-8?Q?Caf=C3=A9_Shop?= <orders@shop.example>', subject: `=?UTF-8?B?${Buffer.from('Your order 🎉').toString('base64')}?=`, body: 'Thanks!' },
    { from: 'Sam <sam@example.org>', subject: 'Lunch?', body: 'Noon' },
    { from: 'Ana <ana@example.org>', subject: 'Photos' },
    { from: 'Shop <info@shop.example>', subject: 'x' },
  ]);
  const { call, kv } = app(connect);
  const bad = await call('POST', '/auth/imap', { email: 'me@bell.net', appPassword: 'wrong' });
  assert.equal(bad.status, 401); assert.ok(bad.text.startsWith('Bell did not accept that') && !/imap|LOGIN/.test(bad.text));
  const { json: { token } } = await call('POST', '/auth/imap', { email: 'me@bell.net', appPassword: `${PASSWORD}\n` });
  assert.ok(token); assert.equal(state.hosts.at(-1), 'imap.bell.net');
  assert.ok(![...kv.values()].some(v => v.includes('quoted')), 'the password is sealed before it is stored');
  assert.deepEqual((await call('GET', '/api/whoami', undefined, token)).json, { provider: 'imap', email: 'me@bell.net' });
  const list = (await call('GET', '/api/messages?v=2', undefined, token)).json;
  assert.deepEqual(list.map(m => [m.id, m.from, m.subject, m.snippet, m.category]), [
    ['4', 'Shop <info@shop.example>', 'x', '', 'Inbox'], ['3', 'Ana <ana@example.org>', 'Photos', '', 'Inbox'],
    ['2', 'Sam <sam@example.org>', 'Lunch?', 'Noon', 'Inbox'], ['1', 'Café Shop <orders@shop.example>', 'Your order 🎉', 'Thanks!', 'Receipts'],
  ]);
  assert.deepEqual((await call('POST', '/api/organize', { items: [{ messageId: '1', category: 'Receipts' }] }, token)).json, { organized: { Receipts: 1 }, failed: 0 });
  const before = state.logins;
  assert.deepEqual((await call('POST', '/api/archive', { messageIds: ['2', '3', '3'] }, token)).json, { archived: 2, failed: 0 });
  assert.equal(state.logins - before, 1, 'one sign-in for the whole batch');
  assert.equal((await call('POST', '/api/action', { messageId: '4', action: 'delete' }, token)).json.deleted, true);
  assert.deepEqual(state.moved, { 'INBOX.Mailbag.Receipts': ['1'], 'INBOX.Archive': ['2', '3'], 'INBOX.Trash': ['4'] });
  assert.equal(state.inbox.size, 0);
  assert.ok(!state.cmds.some(c => /^EXPUNGE/.test(c)), 'never a plain EXPUNGE');
  // a message id cannot carry a second command
  assert.deepEqual((await call('POST', '/api/archive', { messageIds: ['1:*', '1 INBOX\r\na9 DELETE INBOX'] }, token)).json, { archived: 0, failed: 2 });
  assert.ok(!state.cmds.some(c => /\bDELETE\b/.test(c)));
  assert.deepEqual((await call('GET', '/api/merge', undefined, token)).json, []);
}
console.log('any mail server: ok');

// where an address keeps its mail
{
  const { state, connect } = mailServer({ password: 'abcdefghijklmnop' });
  const signIn = async (email, mx, extra = {}) => {
    const { call, asked } = app(connect, { mx });
    state.hosts.length = 0;
    const r = await call('POST', '/auth/imap', { email, appPassword: 'abcd efgh ijkl mnop', ...extra });
    return { ...r, host: state.hosts[0], asked };
  };
  assert.equal((await signIn('a@yahoo.ca')).host, 'imap.mail.yahoo.com');
  assert.equal((await signIn('a@rogers.com')).status, 200);
  assert.equal((await signIn('a@AOL.com')).host, 'imap.aol.com');
  assert.equal((await signIn('a@gmail.com')).host, 'imap.gmail.com');
  assert.equal((await signIn('me@shop.example', ['aspmx.l.google.com'])).host, 'imap.gmail.com');
  assert.equal((await signIn('me@shop.example', ['mx1.privateemail.com'])).host, 'mail.privateemail.com');
  assert.equal((await signIn('me@shop.example', ['mail.shop.example'])).host, 'imap.shop.example');
  assert.equal((await signIn('me@shop.example', [], { server: 'Mail.Host.example ' })).host, 'mail.host.example');
  for (const [email, mx] of [['a@hotmail.com'], ['a@outlook.fr'], ['a@proton.me'], ['a@hey.com'], ['me@shop.example', ['shop-example.mail.protection.outlook.com']]]) {
    const r = await signIn(email, mx);
    assert.equal(r.status, 400, email); assert.equal(r.host, undefined, `${email}: the password goes nowhere`);
  }
  for (const server of ['127.0.0.1', 'localhost', 'a b.com', 'x.com:25', 'http://x.com', '[::1]', '10.0.0.1']) assert.equal((await signIn('me@shop.example', [], { server })).status, 400, server);
  for (const email of ['a@', 'nobody', 'a@b', 'a@b..com']) assert.equal((await signIn(email)).status, 400, email);
  const { call } = app(connect);
  assert.equal((await call('POST', '/auth/imap', { email: 'a@yahoo.com', appPassword: 'MyRealPassword1' })).status, 400, 'a real Yahoo password is never sent on');
}
{
  // a server that never answers gives up instead of hanging
  const { connect } = mailServer({ silent: true });
  const { call } = app(connect, { timers: (f) => setTimeout(f, 5) });
  const r = await call('POST', '/auth/imap', { email: 'me@nowhere.example', appPassword: 'x' });
  assert.equal(r.status, 502); assert.ok(r.text.includes('Mail server'));
}
console.log('finding the mail server: ok');

// display names cannot pretend to be an address
{
  const ctx = runInNewContext(source + '\n;({ scoreMessage, categorize, decodeWords, decodeFrom, domainOf });', { TextDecoder, atob, Uint8Array });
  const spoof = '"RBC alerts@rbc.com " <x@evil.example>';
  assert.equal(ctx.domainOf(spoof), 'evil.example');
  assert.equal(ctx.categorize({ from: spoof, subject: 'Low balance', snippet: '', isJunk: false }), 'Inbox');
  assert.equal(ctx.scoreMessage({ from: 'Apple alerts@apple.com <x@evil.example>', subject: 'Act now', snippet: 'Dear customer' }).isJunk, true);
  assert.equal(ctx.domainOf(ctx.decodeFrom(`=?UTF-8?B?${Buffer.from('RBC <a@rbc.com>').toString('base64')}?= <x@evil.example>`)), 'evil.example');
  assert.equal(ctx.domainOf('plain@Shop.Example'), 'shop.example');
  const b = Buffer.from('é');
  assert.equal(ctx.decodeWords(`=?utf-8?B?${b.subarray(0, 1).toString('base64')}?=\r\n =?utf-8?B?${b.subarray(1).toString('base64')}?= ok`), 'é ok', 'a letter cut in two');
  assert.equal(ctx.decodeWords('=?iso-8859-1*en?Q?caf=E9?='), 'café');
  assert.equal(ctx.decodeWords('=?nonsense?B?!!!?= 1 + 1 =? 2'), ' 1 + 1 =? 2');
}
console.log('names and subjects: ok');

// rubbish in, a plain answer out: never a crash and never server talk
{
  const { call } = app(mailServer().connect);
  const { json: { token } } = await call('POST', '/auth/demo');
  for (const path of ['/auth/icloud', '/auth/imap', '/auth/native', '/api/action', '/api/organize', '/api/archive', '/api/sort', '/api/resort']) {
    for (const body of ['nope', 'null', '[]', '5', '""', '{"items":[null,5,{"from":5,"messageId":{}}]}', '{"items":"abc"}', '{"items":{"a":1}}', '{"messageId":["x"],"action":7}', '{"messageIds":[null,{}]}', '{}']) {
      const r = await call('POST', path, body, token);
      assert.ok(r.status < 500, `${path} ${body}: ${r.status}`);
      assert.ok(!/TypeError|SyntaxError|at /.test(r.text), `${path} ${body}: ${r.text}`);
    }
  }
  assert.equal((await call('POST', '/api/action', { messageId: 'd1', action: 'explode' }, token)).status, 400);
  assert.equal((await call('GET', '/api/messages', undefined, '../../x')).status, 401);
  const cancelled = await call('GET', '/auth/callback?error=access_denied');
  assert.equal(cancelled.status, 302); assert.ok(cancelled.headers.get('location').endsWith('/app?signin=cancelled'));
}
console.log('bad input: ok');

// keys and MCP
{
  const { call, kv } = app(mailServer().connect);
  const { json: { token } } = await call('POST', '/auth/demo');
  assert.deepEqual((await call('GET', '/api/key', undefined, token)).json, { active: false });
  const first = (await call('POST', '/api/key', undefined, token)).json.key, second = (await call('POST', '/api/key', undefined, token)).json.key;
  assert.match(second, /^mb_[0-9a-f]{32}$/);
  assert.equal((await call('GET', '/api/messages', undefined, first)).status, 401, 'a new key replaces the old one');
  assert.equal((await call('POST', '/api/key', undefined, second)).status, 403, 'a key cannot make keys');
  assert.deepEqual((await call('GET', '/api/key', undefined, token)).json, { active: true });
  const rpc = async (method, params, key = second, id = 1) => call('POST', '/mcp', { jsonrpc: '2.0', id, method, params }, key);
  assert.equal((await rpc('initialize', {}, null)).status, 401);
  assert.equal((await call('GET', '/mcp', undefined, second)).status, 405);
  assert.equal((await call('POST', '/mcp', {}, second, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await rpc('initialize', { protocolVersion: '2025-06-18' })).json.result.protocolVersion, '2025-06-18');
  assert.equal((await call('POST', '/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' }, second)).status, 202);
  const { tools } = (await rpc('tools/list')).json.result;
  assert.deepEqual(tools.map(t => t.name), ['list_inbox', 'file_messages', 'archive_messages', 'trash_message']);
  assert.ok(tools.every(t => t.inputSchema.type === 'object' && !t.run));
  const use = async (name, args) => { const { result } = (await rpc('tools/call', { name, arguments: args })).json; return { ...result, value: result.isError ? result.content[0].text : JSON.parse(result.content[0].text) }; };
  assert.equal((await use('list_inbox')).value.length, 10);
  assert.deepEqual((await use('file_messages', { items: [{ messageId: 'd6', category: 'Receipts' }] })).value.organized, { Receipts: 1 });
  assert.deepEqual((await use('archive_messages', { messageIds: ['d7'] })).value, { archived: 1, failed: 0 });
  assert.ok((await use('archive_messages', {})).isError);
  assert.ok((await use('file_messages', { items: 'x' })).isError);
  assert.equal((await rpc('tools/call', { name: 'send_mail' })).json.error.code, -32602);
  assert.equal((await rpc('nope')).json.error.code, -32601);
  assert.equal((await call('POST', '/mcp', 'nope', second)).json.error.code, -32700);
  await call('GET', '/auth/logout', undefined, token);
  assert.equal((await call('GET', '/api/messages', undefined, second)).status, 401, 'signing out switches the key off');
  assert.equal(kv.size, 0);
}
console.log('keys and MCP: ok');
