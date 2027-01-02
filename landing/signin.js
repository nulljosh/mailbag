// Signing in and out, the sample inbox, the API key, and what the list in inbox.js shares with them.
export const body = document.getElementById('inboxBody');
export const params = new URLSearchParams(location.search);
export const token = localStorage.getItem('sieve_token');
const authHeaders = token ? { Authorization: `Bearer ${token}` } : {};
export const FOLDERS = ['Receipts', 'Travel', 'Dev', 'Newsletters', 'Social', 'Promotions', 'Junk'];
export const ALL_FOLDERS = [...FOLDERS, 'Customers', 'Suppliers']; // the last two only fill through the user's own sender rules
export const esc = (t) => String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// a lost connection answers like a refusal, so no button is ever left hanging
export const call = (path, options = {}) => fetch(path, { credentials: 'include', ...options, headers: { ...authHeaders, ...options.headers } }).catch(() => new Response('No connection. Try again.', { status: 503 }));
export const post = (path, payload) => call(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });


export function renderBoxes(messages) {
  const counts = Object.fromEntries(ALL_FOLDERS.map(f => [f, 0]));
  for (const m of messages) if (counts[m.category] !== undefined) counts[m.category]++;
  return `<ol class="boxes" aria-label="Smart folders">${ALL_FOLDERS.filter(f => FOLDERS.includes(f) || counts[f]).map(f => `<li><b data-box="${f}">${counts[f]}</b><span>${f}</span></li>`).join('')}</ol>`;
}

export const AUTO_FILE = 'mailbag_auto_file';
// Signed out: sample mail and the one button, the same shape as the Mac app. Press it and it clears.
const SAMPLE = [
  { from: 'Air Canada', subject: 'Your boarding pass: YVR to SFO', category: 'Travel' },
  { from: 'Mom', subject: 'Dinner Sunday?', category: null },
  { from: 'GitHub', subject: '[mailbag] CI passed on main', category: 'Dev' },
  { from: 'Apple', subject: 'Your receipt from Apple', category: 'Receipts' },
  { from: 'Substack', subject: 'This week in design', category: 'Newsletters' },
  { from: 'Prize Center', subject: 'You won a $500 gift card!!', category: 'Junk' },
  { from: 'Sam', subject: 'Notes from today', category: null },
  { from: 'Best Buy', subject: '48 hour sale starts now', category: 'Promotions' },
];
function playDemo(el) {
  const wait = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 260;
  const people = SAMPLE.filter(m => !m.category).length;
  el.innerHTML = `<div class="demo-top"><p class="demo-count"><b id="demoCount">${SAMPLE.length}</b> <span id="demoSummary" role="status">in your inbox</span></p>
      <button class="btn primary" id="demoClear">Clear inbox</button></div>` + renderBoxes([]) +
    `<ul class="demo-list">${SAMPLE.map(m => `<li><b>${esc(m.from)}</b><span>${esc(m.subject)}</span><i class="chip">${m.category || 'Archive'}</i></li>`).join('')}</ul>`;
  const btn = el.querySelector('#demoClear'), count = el.querySelector('#demoCount'), summary = el.querySelector('#demoSummary');
  const rows = [...el.querySelectorAll('.demo-list li')];
  btn.addEventListener('click', async () => {
    if (!+count.textContent) { playDemo(el); el.querySelector('#demoClear').focus({ preventScroll: true }); return; }
    btn.setAttribute('aria-disabled', 'true'); if (btn.dataset.busy) return; btn.dataset.busy = 1;
    for (const [i, m] of SAMPLE.entries()) {
      rows[i].classList.add('filed');
      count.textContent = SAMPLE.length - i - 1;
      const box = el.querySelector(`[data-box="${m.category}"]`);
      if (box) { box.textContent = +box.textContent + 1; box.parentNode.classList.add('bump'); }
      if (wait) await new Promise(done => setTimeout(done, wait));
    }
    summary.textContent = `Inbox zero. Filed ${SAMPLE.length - people}, archived ${people}, deleted none.`;
    btn.removeAttribute('aria-disabled'); delete btn.dataset.busy; btn.textContent = 'Start over';
  });
}

// Everything that signs in with an address and a password. The server works out where "other" mail lives.
const FORMS = {
  icloud: { path: '/auth/icloud', address: 'Your iCloud address', hint: 'you@icloud.com', secret: 'The password from Apple',
    why: 'Apple has no Connect button for mail, so it makes a password just for Mailbag. It takes a minute, and you can cancel it at Apple whenever you like.',
    make: ['Make one at Apple', 'https://account.apple.com/account/manage'], how: 'There: Sign-In and Security, App-Specific Passwords, then the plus. Copy what it shows you and paste it here.' },
  yahoo: { path: '/auth/imap', address: 'Your Yahoo address', hint: 'you@yahoo.com', secret: 'The password from Yahoo',
    why: 'Yahoo makes a password just for Mailbag. You can cancel it at Yahoo whenever you like.',
    make: ['Make one at Yahoo', 'https://login.yahoo.com/account/security'], how: 'There: Generate app password. Copy what it shows you and paste it here.' },
  other: { path: '/auth/imap', address: 'Your address', hint: 'you@example.com', secret: 'App password', server: true,
    why: 'Works with AOL, Fastmail, Zoho, GMX, Bell, Shaw, your own domain, and most other mail. If your provider makes app passwords, use one of those and not your real password.' },
};
function openForm(kind) {
  const f = FORMS[kind], box = document.getElementById('signForm');
  box.innerHTML = `<form class="sign">
      <p>${f.why}</p>
      ${f.make ? `<a class="btn" href="${f.make[1]}" target="_blank" rel="noopener">${f.make[0]}</a><p>${f.how}</p>` : ''}
      <label>${f.address}<input name="email" type="text" inputmode="email" autocapitalize="none" autocorrect="off" spellcheck="false" autocomplete="username" placeholder="${f.hint}" required></label>
      <label>${f.secret}<input name="appPassword" type="password" autocomplete="off" required></label>
      ${f.server ? '<label>Mail server <span>only if we ask for it</span><input name="server" type="text" autocapitalize="none" autocorrect="off" spellcheck="false" autocomplete="off" placeholder="imap.example.com"></label>' : ''}
      <button type="submit" class="btn primary">Connect</button>
      <p role="alert" class="wrong"></p>
    </form>`;
  const form = box.firstElementChild, wrong = form.querySelector('.wrong'), go = form.querySelector('[type=submit]');
  form.email.focus({ preventScroll: true });
  form.scrollIntoView({ block: 'nearest' });
  // Pasting a whole 16 letter password with the address filled in is the last step, so it connects by itself
  if (f.make) form.appPassword.addEventListener('paste', () => setTimeout(() => {
    if (/^[a-z]{16}$/i.test(form.appPassword.value.replace(/[\s-]+/g, '')) && form.email.value.trim()) form.requestSubmit();
  }));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (go.disabled) return;
    go.disabled = true; go.textContent = 'Connecting…'; wrong.textContent = '';
    const r = await post(f.path, Object.fromEntries(new FormData(form)));
    if (r.ok) { localStorage.setItem('sieve_token', (await r.json()).token); location.href = '/app'; return; }
    go.disabled = false; go.textContent = 'Connect';
    wrong.textContent = r.status < 500 || r.status > 501 ? await r.text() : 'Something went wrong. Try again.';
  });
}

export function connectPicker(note) {
  localStorage.removeItem(AUTO_FILE); // the next account to sign in here has not agreed to anything
  localStorage.removeItem('sieve_token'); // it no longer works, and it would hide a Gmail sign-in
  const onApp = !!document.getElementById('account'); // the landing shows off with sample mail, /app gets to the point
  body.innerHTML = `
    ${onApp ? '' : '<div id="autoDemo"></div>'}
    <p class="connect-title">${onApp ? 'Connect your mail' : 'Now do yours'}</p>
    ${note ? `<p role="status" class="note">${esc(note)}</p>` : ''}
    <div class="ways">
      <a class="btn" href="/auth/start">Gmail</a>
      <a class="btn" id="outlookBtn" href="/auth/start/outlook" hidden>Outlook</a>
      <button class="btn" data-form="icloud">iCloud</button>
      <button class="btn" data-form="yahoo">Yahoo</button>
      <button class="btn" data-form="other">Other email</button>
    </div>
    <div id="signForm"></div>
    ${onApp ? '<p class="note sample"><button class="mini" id="sample">Look around with sample mail</button></p>' : ''}`;
  if (onApp) document.getElementById('sample').addEventListener('click', async () => {
    const r = await call('/auth/demo', { method: 'POST' });
    if (r.ok) { localStorage.setItem('sieve_token', (await r.json()).token); location.href = '/app'; }
  });
  else playDemo(document.getElementById('autoDemo'));
  // Outlook only shows once the server says its sign-in is switched on
  fetch('/api/providers').then(r => r.json()).then(p => { if (p.outlook) document.getElementById('outlookBtn').hidden = false; }).catch(() => {});
  body.querySelectorAll('[data-form]').forEach(btn => btn.addEventListener('click', () => {
    body.querySelectorAll('[data-form]').forEach(b => b.setAttribute('aria-pressed', b === btn));
    openForm(btn.dataset.form);
  }));
}

// Who is signed in, and the way out.
export async function showAccount() {
  const bar = document.getElementById('account') || body.parentNode.insertBefore(Object.assign(document.createElement('div'), { id: 'accountBar' }), body);
  bar.className = 'account';
  bar.innerHTML = '<span id="who"></span><button class="mini" id="again">Check for new mail</button><button class="mini" id="out">Sign out</button>';
  bar.querySelector('#again').addEventListener('click', () => location.reload());
  bar.querySelector('#out').addEventListener('click', async () => {
    await call('/auth/logout', { redirect: 'manual' });
    localStorage.removeItem('sieve_token'); localStorage.removeItem(AUTO_FILE);
    location.href = '/app';
  });
  const r = await call('/api/whoami');
  if (r.ok) document.getElementById('who').textContent = (await r.json()).email || 'Sample mail';
}

// The API key, on /app only.
export async function showKey() {
  const box = document.getElementById('key');
  if (!box) return;
  const draw = async (method) => {
    const r = await call('/api/key', { method });
    if (!r.ok) { box.textContent = 'Could not reach the key. Reload to try again.'; return; }
    const { active, key } = await r.json();
    box.innerHTML = key
      ? `<p>Copy it now. It is shown once and works for 30 days.</p><code>${esc(key)}</code><p>In Claude Code:</p><code>claude mcp add --transport http mailbag ${location.origin}/mcp --header "Authorization: Bearer ${esc(key)}"</code><button class="btn" data-key="DELETE">Turn it off</button>`
      : active ? '<p>You have a key. A new one replaces it.</p><button class="btn" data-key="POST">Make a new key</button> <button class="btn" data-key="DELETE">Turn it off</button>'
        : '<p>Anyone with the key can read this inbox and move its mail, so keep it to yourself.</p><button class="btn" data-key="POST">Make a key</button>';
    box.querySelectorAll('[data-key]').forEach(b => b.addEventListener('click', () => { b.disabled = true; draw(b.dataset.key); }));
  };
  draw('GET');
}
