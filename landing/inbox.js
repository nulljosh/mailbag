// The inbox, on the landing page and on /app: real triage behind a sign-in (a cookie for Gmail, a saved token for the rest).
import { body, params, token, ALL_FOLDERS, FOLDERS, esc, call, post, renderBoxes, AUTO_FILE, connectPicker, showAccount, showKey } from './signin.js?v=1';

// the last <...> is the real address, the same as the server reads it
const addressOf = (from) => (String(from || '').match(/<([^<>]*)>[^<>]*$/) || [, String(from || '')])[1].trim().toLowerCase();
const domainOf = (from) => addressOf(from).split('@').pop() || 'unknown';

function renderRollup(messages) {
  const junk = messages.filter(m => m.listUnsubscribe && ['Junk', 'Promotions', 'Newsletters'].includes(m.category));
  const groups = {};
  for (const m of junk) (groups[domainOf(m.from)] ||= []).push(m);
  const senders = Object.entries(groups).filter(([, list]) => list.length > 1).sort((a, b) => b[1].length - a[1].length);
  if (!senders.length) return '';
  return `<div style="margin-bottom:16px;padding-bottom:12px;border-bottom:1px solid var(--border);">
    <div style="font-size:13px;font-weight:600;margin-bottom:8px;">Unsubscribe from repeat senders</div>
    ${senders.map(([domain, list]) => `
      <div data-rollup="${esc(domain)}" style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:6px 0;">
        <div style="font-size:13px;color:var(--text);">${esc(domain)} <span style="color:var(--muted);">(${list.length})</span></div>
        <button class="mini" data-rollup-act="${esc(domain)}" style="color:var(--accent);">Unsubscribe all</button>
      </div>`).join('')}
  </div>`;
}

// Standing consent to press File everything on each visit. Off until ticked, kept in this browser, dropped when signed out.
const autoFileOn = () => localStorage.getItem(AUTO_FILE) === '1';
const autoFileBox = () => `<label style="display:flex;align-items:center;gap:8px;margin:8px 0;font-size:13px;color:var(--muted);cursor:pointer;">
    <input type="checkbox" id="autoFile" style="width:16px;height:16px;padding:0;margin:0;flex-shrink:0;" ${autoFileOn() ? 'checked' : ''}>
    From my next visit, file machine mail for me when I open this page</label>`;
body.addEventListener('change', (e) => {
  if (e.target.id !== 'autoFile') return;
  if (e.target.checked) localStorage.setItem(AUTO_FILE, '1'); else localStorage.removeItem(AUTO_FILE);
});

const loadMessages = () => call('/api/messages');

// The user's own sender rules: an address always stays in the inbox, or always goes to one folder. Kept in this browser only.
const KEEP = 'mailbag_keep_senders', RULES = 'mailbag_sender_folders';
// a damaged saved value reads as empty instead of stopping the page; a copy is kept so the next save cannot destroy it
const stored = (k, d) => { let raw = null; try { raw = localStorage.getItem(k); return JSON.parse(raw) ?? d; } catch { try { if (raw) localStorage.setItem(k + '.unreadable', raw); } catch {} return d; } };
const senderFolders = () => stored(RULES, {});
const keptSenders = () => stored(KEEP, []);
const gone = new Set(); // already filed, archived or deleted, so redrawing after a rule change leaves them out

// result is what the last Clear inbox did, shown above whatever is left. redraw is true after a rule change.
function render(all, result, redraw) {
  const kept = keptSenders(), rules = senderFolders();
  let messages = all.filter(m => !gone.has(m.id)).map(m => {
    const address = addressOf(m.from), folder = rules[address];
    if (kept.includes(address)) return { ...m, category: 'Inbox', kept: true };
    // a folder rule never files mail that needs the user
    return ALL_FOLDERS.includes(folder) && !m.needsYou ? { ...m, category: folder, ruled: true } : m;
  });
  if (!messages.length) { body.innerHTML = `<p style="margin:0;color:var(--muted);font-size:14px;">${result ? `${result} ` : ''}Inbox is clean. Nothing to file.</p>` + autoFileBox(); return; }
  // debt, legal and government mail comes first, and Clear inbox leaves it until it is archived by hand
  const needing = messages.filter(m => m.needsYou);
  messages = [...needing, ...messages.filter(m => !m.needsYou)];
  const filable = messages.filter(m => ALL_FOLDERS.includes(m.category));
  const staying = messages.length - filable.length;
  // the to-do list leaves out mail already replied to, the same as the apps. The buttons above it still cover that mail.
  const todo = messages.filter(m => m.needsYou || !m.replied);
  body.innerHTML = renderBoxes(messages) +
    `<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap;margin-bottom:8px;">
      <div id="summary" style="font-size:13px;color:var(--muted);">${result || `${filable.length} to file. ${staying} stay${staying === 1 ? 's' : ''} in your inbox.`}</div>
      <span style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn" id="fileAll" style="margin:0;" ${filable.length ? '' : 'disabled'}>File everything</button>
        <button class="btn primary" id="clearAll" style="margin:0;" ${messages.some(m => !m.needsYou && !m.kept) ? '' : 'disabled'}>Clear inbox</button>
      </span>
    </div>` +
    autoFileBox() + renderRollup(messages) + (todo.length ? '' : '<p style="margin:8px 0;color:var(--muted);font-size:14px;">You have replied to everything here.</p>') + todo.map(m => {
      const folder = ALL_FOLDERS.includes(m.category) ? m.category : null;
      const canUnsub = m.listUnsubscribe && ['Junk', 'Promotions', 'Newsletters'].includes(m.category);
      return `
    <div class="row" data-id="${esc(m.id)}">
      <div class="text">
        <div style="font-size:13px;font-weight:600;">${esc(m.from)}</div>
        <div style="font-size:13px;color:var(--text);">${esc(m.subject || '(no subject)')}</div>
        ${m.snippet ? `<div class="says">${esc(m.snippet)}</div>` : ''}
        <div style="font-size:12px;color:var(--muted);margin-top:3px;">${folder ? `<span class="chip">${folder}</span>` : '<span class="chip" style="border-color:var(--border);color:var(--muted);">Inbox</span>'}${m.needsYou ? 'needs you, stays until you archive it' : m.kept ? 'your rule, stays put' : m.ruled ? 'your rule' : m.isJunk ? esc(`${m.score} signals: ${m.reasons.join(', ')}`) : (folder ? '' : 'a person, stays put')}</div>
      </div>
      <div class="acts">
        ${folder ? `<button class="mini" data-act="organize" data-cat="${folder}">File to ${folder}</button>` : ''}
        ${m.needsYou && m.openUrl ? `<a class="mini" style="display:inline-flex;align-items:center;text-decoration:none;" href="${esc(m.openUrl)}" target="_blank" rel="noopener">Open in your mail</a>` : ''}
        ${m.needsYou && m.replyUrl ? `<a class="mini" style="display:inline-flex;align-items:center;text-decoration:none;" href="${esc(m.replyUrl)}">Write a reply</a>` : ''}
        <button class="mini" data-act="archive">Archive</button>
        <button class="mini" data-act="delete">Trash</button>
        <details class="more"><summary class="mini">More</summary><div>
        ${canUnsub ? `<button class="mini" data-act="unsubscribe">Unsubscribe</button>` : ''}
        <button class="mini" data-keep="${esc(addressOf(m.from))}">${m.kept ? 'Stop keeping sender' : 'Always keep sender'}</button>
        <select class="mini" data-rule="${esc(addressOf(m.from))}" aria-label="Always file this sender to a folder">
          <option value="">No folder rule</option>
          ${ALL_FOLDERS.map(f => `<option value="${f}" ${rules[addressOf(m.from)] === f ? 'selected' : ''}>Always file to ${f}</option>`).join('')}
        </select>
        </div></details>
      </div>
    </div>`; }).join('');

  // by id, since replied mail has no row and still has to count as gone
  const fade = (id) => {
    gone.add(id);
    const row = body.querySelector(`[data-id="${CSS.escape(id)}"]`);
    if (row) { row.style.opacity = '0.35'; row.style.pointerEvents = 'none'; }
  };
  // no rule changes while mail is moving
  const lockKeep = (on) => body.querySelectorAll('[data-keep], [data-rule]').forEach(b => { b.disabled = on; });

  // files every message that has a folder; resolves to null if the server refused
  async function fileAll() {
    if (!filable.length) return { total: 0, names: [], failed: 0 };
    const r = await post('/api/organize', { items: filable.map(m => ({ messageId: m.id, category: m.category })) });
    if (!r.ok) return null;
    const { organized = {}, failed = 0 } = await r.json();
    // a folder that only took some of its mail stays on screen, since the server does not say which ones moved
    for (const m of filable) if (organized[m.category] === filable.filter(o => o.category === m.category).length) fade(m.id);
    return { total: Object.values(organized).reduce((a, b) => a + b, 0), names: Object.keys(organized), failed };
  }
  const fileBtn = document.getElementById('fileAll'), clearBtn = document.getElementById('clearAll'), summary = document.getElementById('summary');

  fileBtn.addEventListener('click', async () => {
    fileBtn.disabled = true; fileBtn.textContent = 'Filing…';
    lockKeep(true);
    const done = await fileAll();
    lockKeep(false);
    if (!done) { fileBtn.disabled = false; fileBtn.textContent = 'File everything'; summary.textContent = 'Could not file. Try again.'; return; }
    fileBtn.textContent = 'Filed';
    summary.textContent = `Filed ${done.total} into ${done.names.length} ${done.names.length === 1 ? 'folder' : 'folders'}${done.failed ? `, ${done.failed} failed` : ''}. ${staying} stay${staying === 1 ? 's' : ''} in your inbox. Nothing was deleted.`;
  });

  // inbox zero: file what has a folder, archive the people, leave what needs the user. Nothing is deleted.
  clearBtn.addEventListener('click', async () => {
    clearBtn.disabled = fileBtn.disabled = true; clearBtn.textContent = 'Clearing…';
    lockKeep(true);
    const done = await fileAll();
    if (!done) { lockKeep(false); clearBtn.disabled = false; fileBtn.disabled = !filable.length; clearBtn.textContent = 'Clear inbox'; summary.textContent = 'Could not clear. Try again.'; return; }
    const people = messages.filter(m => !ALL_FOLDERS.includes(m.category) && !m.needsYou && !m.kept);
    const held = messages.filter(m => m.kept && !m.needsYou).length;
    // one request for all of them: mail servers cut off an account that signs in thirty times at once
    const put = people.length ? await post('/api/archive', { messageIds: people.map(m => m.id) }).then(r => r.ok ? r.json() : null) : { archived: 0, failed: 0 };
    const { archived, failed: stuck } = put || { archived: 0, failed: people.length };
    if (!stuck) for (const m of people) fade(m.id);
    lockKeep(false);
    const failed = done.failed + stuck;
    const result = `Filed ${done.total}, archived ${archived}${failed ? `, ${failed} failed` : ''}${needing.length ? `, left ${needing.length} for you` : ''}${held ? `, kept ${held} by your rules` : ''}. Nothing was deleted.`;
    // the server hands over 30 at a time, so show what is still there and let the user look before the next press
    const next = await loadMessages().then(r => r.ok ? r.json() : null).catch(() => null);
    if (next) {
      const rules = keptSenders(), more = next.filter(m => !gone.has(m.id) && !m.needsYou && !rules.includes(addressOf(m.from))).length;
      render(next, more ? `${result} ${more} more to clear. Look them over, then press Clear inbox again.` : result);
      offerMerge();
      return;
    }
    clearBtn.textContent = failed ? 'Clear inbox' : 'Cleared'; clearBtn.disabled = !failed;
    summary.textContent = `${result} Reload the page to check for more.`;
  });

  const redrawList = () => {
    const merge = document.getElementById('mergeBox'); // not part of the list, so it survives a redraw
    render(all, '', true);
    if (merge) body.append(merge);
  };
  // one rule per sender: setting either kind drops the other
  body.querySelectorAll('[data-keep]').forEach(btn => btn.addEventListener('click', () => {
    const sender = btn.dataset.keep, list = keptSenders(), folders = senderFolders();
    delete folders[sender];
    localStorage.setItem(RULES, JSON.stringify(folders));
    localStorage.setItem(KEEP, JSON.stringify(list.includes(sender) ? list.filter(s => s !== sender) : [...list, sender]));
    redrawList();
  }));
  body.querySelectorAll('[data-rule]').forEach(select => select.addEventListener('change', () => {
    const sender = select.dataset.rule, folders = senderFolders();
    if (select.value) folders[sender] = select.value; else delete folders[sender];
    localStorage.setItem(RULES, JSON.stringify(folders));
    localStorage.setItem(KEEP, JSON.stringify(keptSenders().filter(s => s !== sender)));
    redrawList();
  }));
  body.querySelectorAll('.row button[data-act]').forEach(btn => btn.addEventListener('click', async () => {
    const row = btn.closest('[data-id]');
    const id = row.dataset.id;
    const msg = messages.find(m => m.id === id);
    const label = btn.textContent;
    btn.disabled = true; btn.textContent = '…';
    const r = await post('/api/action', { messageId: id, action: btn.dataset.act, category: btn.dataset.cat, listUnsubscribe: msg.listUnsubscribe, oneClick: msg.oneClick });
    const done = r.ok ? await r.json().catch(() => ({})) : {};
    if (done.archived || done.deleted || (done.organized && !done.failed)) { fade(id); if (btn.dataset.act !== 'unsubscribe' || done.unsubscribed) return; summary.textContent = 'Archived, but the sender did not confirm the unsubscribe.'; return; }
    btn.disabled = false; btn.textContent = label;
    summary.textContent = r.ok ? 'That one did not move. Try again.' : await r.text();
  }));
  body.querySelectorAll('[data-rollup-act]').forEach(btn => btn.addEventListener('click', async () => {
    const domain = btn.dataset.rollupAct;
    const group = messages.filter(m => m.listUnsubscribe && ['Junk', 'Promotions', 'Newsletters'].includes(m.category) && domainOf(m.from) === domain);
    btn.disabled = true; btn.textContent = '…';
    let failed = 0;
    for (const m of group) { // one at a time, for the same reason
      const r = await post('/api/action', { messageId: m.id, action: 'unsubscribe', listUnsubscribe: m.listUnsubscribe, oneClick: m.oneClick });
      const done = r.ok ? await r.json().catch(() => ({})) : {};
      if (done.archived) fade(m.id);
      if (!done.archived || !done.unsubscribed) failed++;
    }
    btn.textContent = failed ? 'Done' : 'Unsubscribed';
    if (failed) summary.textContent = `${domain}: ${failed} of ${group.length} did not confirm.`;
  }));

  // same button, same rules: people and mail that needs the user stay in the inbox
  // only on a visit, not on the list shown after Clear inbox or after a rule change
  if (!result && !redraw && autoFileOn() && filable.length) fileBtn.click();
}

// Gmail labels or iCloud folders the user already had that mean the same as one of our folders. Each merges only when its button is pressed.
async function offerMerge() {
  const r = await call('/api/merge');
  const labels = r && r.ok ? await r.json() : [];
  if (!labels.length) return;
  const box = document.createElement('div');
  box.id = 'mergeBox';
  box.style.cssText = 'margin-top:16px;padding-top:12px;border-top:1px solid var(--border);';
  box.innerHTML = `<div style="font-size:13px;font-weight:600;margin-bottom:4px;">Merge your old folders</div>
    <div style="font-size:12px;color:var(--muted);margin-bottom:8px;">Every message in the old folder moves, including mail from people. No mail is deleted. Gmail hides the empty label until new mail lands in it. iCloud keeps the empty folder.</div>` +
    labels.map(l => `<div style="display:flex;justify-content:space-between;align-items:center;gap:12px;padding:6px 0;">
      <div style="font-size:13px;color:var(--text);min-width:0;">${esc(l.name)} <span style="color:var(--muted);" role="status">(${l.count}) goes into ${esc(l.folder)}</span></div>
      <button class="mini" data-merge="${esc(l.id)}">Merge</button>
    </div>`).join('');
  body.append(box);
  box.querySelectorAll('[data-merge]').forEach(btn => btn.addEventListener('click', async () => {
    const status = btn.parentNode.querySelector('[role=status]'), { folder } = labels.find(l => l.id === btn.dataset.merge);
    btn.disabled = true; btn.textContent = 'Merging…';
    let moved = 0, more = true, ok = true;
    // a very big label takes more than one round
    while (more && ok) {
      const res = await post('/api/merge', { labelId: btn.dataset.merge }).catch(() => null);
      const done = res && res.ok ? await res.json() : null;
      if (done) moved += done.moved;
      ok = !!done && !done.failed; more = ok && done.more;
    }
    btn.textContent = ok ? 'Merged' : 'Merge'; btn.disabled = ok;
    status.textContent = ok ? `${moved} moved into ${folder}` : `${moved} moved, some could not. Try again.`;
  }));
}

// a phone has no use for the Mac link
if (/iPhone|iPad/.test(navigator.userAgent)) document.querySelectorAll('a[href$="?mt=12"]').forEach(a => {
  a.href = 'https://apps.apple.com/app/id6811141466';
  a.textContent = a.classList.contains('get') ? 'Get the app' : 'Download for iPhone';
});

body.innerHTML = '<p class="note">Opening your inbox…</p>';
call('/api/session').then(r => r.ok ? r.json() : { in: false }).then(async s => {
  if (!s.in) { connectPicker(params.get('signin') === 'cancelled' ? 'Sign-in was cancelled. Nothing was connected.' : token ? 'Your sign-in ran out. Connect again.' : ''); return; }
  const r = await loadMessages();
  if (r.status === 401) { connectPicker('Your sign-in ran out. Connect again.'); return; }
  showAccount();
  if (!r.ok) { body.innerHTML = `<p class="note" role="alert">${esc(await r.text())}</p>`; return; }
  render(await r.json());
  showKey();
  offerMerge();
});
