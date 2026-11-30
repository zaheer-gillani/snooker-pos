'use strict';
/* Snooker & Tea Club — phone app (Android + iPhone, installs from the browser) */

// deploy.sh raises this number on every update. Phones compare it with /version.json
// and load the new app by themselves.
const APP_VERSION = 36;

// ── Small helpers ───────────────────────────────────────────────────────
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PKT = 5 * 3600 * 1000;
const dayOf = (ms) => new Date(ms + PKT).toISOString().slice(0, 10);
const todayPK = () => dayOf(Date.now());
// The business day the screens show: the open day, else the last one closed.
const bizDay = () => S.day?.open?.day || S.day?.last?.day || todayPK();
const fmt = (n) => {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  return v.toLocaleString('en-PK', { maximumFractionDigits: Number.isInteger(v) ? 0 : 2 });
};
const rs = (n) => `Rs ${fmt(n)}`;
const timeOf = (ms) => new Date(ms).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Karachi' });
const dayLabel = (d, opts = { weekday: 'short', day: 'numeric', month: 'short' }) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { ...opts, timeZone: 'UTC' });
const monthLabel = (m) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const addDays = (d, n) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
const addMonths = (m, n) => { const d = new Date(`${m}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() + n); return d.toISOString().slice(0, 7); };
const lastDay = (m) => addDays(`${addMonths(m, 1)}-01`, -1);
const hm = (mins) => { const h = Math.floor(mins / 60); const m = mins % 60; return h ? `${h}h ${m}m` : `${m}m`; };
const clock = (ms) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join(''));
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch { /* private mode */ } },
};

const S = {
  token: store.get('sc_token'),
  user: null,
  status: null,
  timers: [],
  carts: { tea: new Map(), snooker: new Map() },
  rep: { period: 'day', anchor: null, side: 'all' },
  day: null,          // { open, last, calendar } from /api/day
  dayAt: 0,
  month: todayPK().slice(0, 7),
  salesQ: null,
  flagged: 0,
};

// ── Icons ───────────────────────────────────────────────────────────────
const svg = (d) => `<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const I = {
  cup: svg('<path d="M4 8h13v5a6 6 0 0 1-6 6h-1a6 6 0 0 1-6-6V8z"/><path d="M17 10h1.5a2.5 2.5 0 0 1 0 5H17"/><path d="M8 2v3M12 2v3"/>'),
  list: svg('<path d="M9 6h11M9 12h11M9 18h11"/><circle cx="4.5" cy="6" r="1"/><circle cx="4.5" cy="12" r="1"/><circle cx="4.5" cy="18" r="1"/>'),
  user: svg('<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'),
  table: svg('<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="3.5" cy="6.5" r=".5"/><circle cx="20.5" cy="6.5" r=".5"/><circle cx="3.5" cy="17.5" r=".5"/><circle cx="20.5" cy="17.5" r=".5"/><circle cx="14" cy="12" r="1.6"/>'),
  bag: svg('<path d="M5 8h14l-1 13H6L5 8z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>'),
  home: svg('<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/>'),
  chart: svg('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'),
  coins: svg('<ellipse cx="9" cy="7" rx="6" ry="3"/><path d="M3 7v5c0 1.7 2.7 3 6 3s6-1.3 6-3V7"/><path d="M9 15v2c0 1.7 2.7 3 6 3s6-1.3 6-3v-5c0-1.6-2.4-2.9-5.5-3"/>'),
  box: svg('<path d="M3 7l9-4 9 4-9 4-9-4z"/><path d="M3 7v10l9 4 9-4V7"/><path d="M12 11v10"/>'),
  menu: svg('<path d="M4 6h16M4 12h16M4 18h16"/>'),
  flag: svg('<path d="M5 21V4h11l-2 4 2 4H5"/>'),
  tag: svg('<path d="M3 12V3h9l9 9-9 9-9-9z"/><circle cx="7.5" cy="7.5" r="1.5"/>'),
  key: svg('<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M17 6l3 3"/>'),
  people: svg('<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><path d="M16 4.5a3.5 3.5 0 0 1 0 7M18 14a6.5 6.5 0 0 1 3.5 6"/>'),
  clock: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  gear: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  home2: svg('<path d="M3 21h18M5 21V8l7-5 7 5v13"/><path d="M10 21v-6h4v6"/>'),
  out: svg('<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5M21 12H9"/>'),
  order: svg('<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1"/><path d="M9 10h6M9 14h6M9 18h3"/>'),
  receipt: svg('<path d="M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2V3z"/><path d="M9 8h6M9 12h6"/>'),
  share: svg('<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/>'),
  chev: svg('<path d="M9 6l6 6-6 6"/>'),
  left: svg('<path d="M15 6l-6 6 6 6"/>'),
  eye: svg('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  eyeOff: svg('<path d="M3 3l18 18"/><path d="M10.6 5.1A10.9 10.9 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4.2M6.6 6.6A17.4 17.4 0 0 0 2 12s3.5 7 10 7a10.6 10.6 0 0 0 5.4-1.5"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>'),
};

// ── Server calls ────────────────────────────────────────────────────────
async function api(method, path, body) {
  let res;
  try {
    res = await fetch(path, {
      method,
      headers: { 'content-type': 'application/json', ...(S.token ? { authorization: `Bearer ${S.token}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('No internet. Check the connection and try again.');
  }
  let data = {};
  try { data = await res.json(); } catch { /* empty body */ }
  if (res.status === 401 && S.token && !path.startsWith('/api/login')) {
    signOutLocal();
    render();
    throw new Error(data.error || 'Please sign in again.');
  }
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Try again.');
  return data;
}

function signOutLocal() {
  S.token = null; S.user = null;
  store.set('sc_token', null);
}

// ── UI plumbing ─────────────────────────────────────────────────────────
function toast(msg, bad = false) {
  $('.toast')?.remove();
  const t = document.createElement('div');
  t.className = `toast${bad ? ' bad' : ''}`;
  t.setAttribute('role', 'status');
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), bad ? 4200 : 2400);
}

async function busy(btn, fn) {
  if (btn.disabled) return;
  btn.disabled = true;
  try { await fn(); } catch (e) { toast(e.message, true); } finally { if (btn.isConnected) btn.disabled = false; }
}

function sheet(html) {
  closeSheet();
  const back = document.createElement('div');
  back.className = 'sheet-back';
  back.innerHTML = `<div class="sheet" role="dialog" aria-modal="true"><div class="grab"></div>${html}</div>`;
  back.addEventListener('click', (e) => { if (e.target === back) closeSheet(); });
  document.body.appendChild(back);
  document.body.style.overflow = 'hidden';
  return back.firstElementChild;
}
function closeSheet() {
  $$('.sheet-back').forEach((b) => b.remove());
  document.body.style.overflow = '';
}
const sheetOpen = () => !!$('.sheet-back');

// Screen refresh timers run only while the app is on screen (phone unlocked, app in front):
// a phone in a pocket must not keep reading the database (free plan: 5 million rows a day).
const onScreen = () => document.visibilityState === 'visible';
function every(ms, fn) { S.timers.push(setInterval(() => { if (onScreen()) fn(); }, ms)); }
function clearTimers() { S.timers.forEach(clearInterval); S.timers = []; }

const stepper = (name, value, min = 0, max = 999) =>
  `<div class="stepper" data-stepper="${esc(name)}" data-min="${min}" data-max="${max}">
     <button type="button" data-d="-1" aria-label="Less">−</button><output>${value}</output><button type="button" data-d="1" aria-label="More">+</button>
   </div>`;
function wireSteppers(root, onChange) {
  $$('[data-stepper]', root).forEach((el) => {
    el.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-d]');
      if (!b) return;
      const out = $('output', el);
      const v = Math.min(Number(el.dataset.max), Math.max(Number(el.dataset.min), Number(out.textContent) + Number(b.dataset.d)));
      out.textContent = v;
      onChange?.(el.dataset.stepper, v);
    });
  });
}
const stepVal = (root, name) => Number($(`[data-stepper="${name}"] output`, root)?.textContent || 0);

function segWire(root, sel, onPick) {
  $$(sel, root).forEach((seg) => seg.addEventListener('click', (e) => {
    const b = e.target.closest('button[data-v]');
    if (!b) return;
    $$('button', seg).forEach((x) => x.classList.toggle('on', x === b));
    onPick?.(b.dataset.v, seg);
  }));
}
const segVal = (root, sel) => $(`${sel} button.on`, root)?.dataset.v;

const errBox = (root, msg) => {
  let b = $('.error-box', root);
  if (!msg) { b?.remove(); return; }
  if (!b) { b = document.createElement('div'); b.className = 'error-box'; $('.actions', root)?.before(b) ?? root.appendChild(b); }
  b.textContent = msg;
};

// ── Frame ───────────────────────────────────────────────────────────────
const NAV = {
  tea: [['/tea', 'Sell', I.cup], ['/tea/today', 'Today', I.list], ['/account', 'Account', I.user]],
  snooker: [['/snooker', 'Tables', I.table], ['/snooker/counter', 'Counter', I.bag], ['/snooker/today', 'Today', I.list], ['/udhaar', 'Pending', I.coins], ['/account', 'Account', I.user]],
  admin: [['/admin', 'Home', I.home], ['/admin/order', 'Order', I.order], ['/admin/tea', 'Tea', I.cup], ['/admin/money', 'Profit', I.coins], ['/admin/stock', 'Stock', I.box], ['/admin/more', 'More', I.menu]],
};
const ROLE_LABEL = { admin: 'Admin', tea: 'Tea counter', snooker: 'Snooker' };

function frame({ title, sub = '', wide = false, back = '' }) {
  const path = location.hash.slice(1) || '/';
  const role = S.user.role;
  const nav = navHtml(role);
  $('#root').innerHTML = `
    <div class="app${wide ? ' wide' : ''}">
      <header class="top">
        <div class="row" style="gap:6px">
          ${back ? `<a href="#${back}" class="link" aria-label="Back" style="display:inline-flex;width:28px;margin-left:-6px">${I.left}</a>` : ''}
          <div><h1>${esc(title)}</h1>${sub ? `<div class="sub">${sub}</div>` : ''}</div>
        </div>
        <div class="top-right">
          ${dayButton()}
          <a class="who" href="#/account" style="text-decoration:none;color:inherit">
            <span class="ball ${role}">${esc(S.user.name.slice(0, 1).toUpperCase())}</span><span class="nm">${esc(S.user.name.split(' ')[0])}</span>
          </a>
        </div>
      </header>
      ${S.day && !S.day.open ? `<div class="day-closed"><span><strong>Day is closed.</strong> Open it to start selling.</span><button class="btn small primary" data-day="open">Open day</button></div>` : ''}
      <main id="main"><div class="empty">Loading…</div></main>
    </div>
    <nav class="nav" aria-label="Main"><div class="nav-in">${nav}</div></nav>`;
  $$('[data-day]').forEach((b) => b.onclick = () => (b.dataset.day === 'open' ? openDaySheet() : closeDaySheet()));
  return $('#main');
}

// ── Open day / Close day ────────────────────────────────────────────────
function dayButton() {
  if (!S.day) return '';
  if (S.day.open) {
    return `<button class="daybtn is-open" data-day="close" aria-label="Day open — tap to close the day"><i></i>${dayLabel(S.day.open.day, { day: 'numeric', month: 'short' })}<small>Close</small></button>`;
  }
  return '<button class="daybtn is-closed" data-day="open">Open day</button>';
}
async function loadDay(force = false) {
  if (!force && S.day && Date.now() - S.dayAt < 20000) return;
  try { S.day = await api('GET', '/api/day'); S.dayAt = Date.now(); } catch { /* keep the last known */ }
}
function openDaySheet() {
  const today = S.day?.calendar || todayPK();
  const yesterday = addDays(today, -1);
  const sh = sheet(`
    <h2>Open the day</h2>
    <p class="muted" style="margin:0">Every sale until you close goes to this date, even after midnight.</p>
    <div class="seg" id="which" style="margin-top:16px">
      <button type="button" data-v="${today}" class="on">Today · ${dayLabel(today, { day: 'numeric', month: 'short' })}</button>
      <button type="button" data-v="${yesterday}">Yesterday · ${dayLabel(yesterday, { day: 'numeric', month: 'short' })}</button>
    </div>
    <div class="actions"><button class="btn primary big block" id="go">Open day</button></div>`);
  segWire(sh, '#which');
  $('#go', sh).onclick = (e) => busy(e.currentTarget, async () => {
    try {
      S.day = await api('POST', '/api/day/open', { date: segVal(sh, '#which') }); S.dayAt = Date.now();
      closeSheet(); toast(`${dayLabel(S.day.open.day, { day: 'numeric', month: 'long' })} is open.`); render();
    } catch (err) { errBox(sh, err.message); }
  });
}
async function closeDaySheet() {
  let sum;
  try { sum = await api('GET', '/api/day/summary'); } catch (e) { return toast(e.message, true); }
  const money = sum.total != null;
  const sh = sheet(`
    <h2>Close ${dayLabel(sum.day, { day: 'numeric', month: 'short' })}?</h2>
    <p class="muted" style="margin:0">Opened ${timeOf(S.day.open.opened_at)}${S.day.open.opened_by_name ? ` by ${esc(S.day.open.opened_by_name)}` : ''}. After closing, no more sales go to this day.</p>
    <table class="ledger" style="margin-top:12px">
      <tr><td>Snooker<span class="detail">${sum.snooker.receipts} receipts</span></td><td>${money ? rs(sum.snooker.total) : ''}</td></tr>
      <tr><td>Tea<span class="detail">${sum.tea.receipts} receipts</span></td><td>${money ? rs(sum.tea.total) : ''}</td></tr>
      ${money ? `<tr class="total"><td>Total</td><td>${rs(sum.total)}</td></tr>` : ''}
    </table>
    ${sum.udhaar_given.n || sum.udhaar_received.n ? `<p class="muted" style="font-size:14px;margin:10px 0 0">
      ${sum.pending_given?.n ? `Pending today: ${sum.pending_given.n} bill${sum.pending_given.n > 1 ? 's' : ''}${money ? ` · ${rs(sum.pending_given.total)} (not in the total)` : ''}<br>` : ''}
      ${sum.udhaar_given.n ? `Udhaar given today: ${sum.udhaar_given.n} bill${sum.udhaar_given.n > 1 ? 's' : ''}${money ? ` · ${rs(sum.udhaar_given.total)} (not in the total)` : ''}` : ''}
      ${sum.udhaar_received.n ? `<br>Udhaar received today: ${sum.udhaar_received.n}${money ? ` · ${rs(sum.udhaar_received.total)} (in the total)` : ''}` : ''}</p>` : ''}
    ${sum.playing ? `<div class="error-box">${sum.playing} table${sum.playing > 1 ? 's are' : ' is'} still playing. Bill or cancel ${sum.playing > 1 ? 'them' : 'it'} before closing.</div>` : ''}
    <div class="actions">
      <button class="btn red big block" id="go" ${sum.playing ? 'disabled' : ''}>Close the day</button>
      <button class="btn block" id="no">Keep it open</button>
    </div>`);
  $('#no', sh).onclick = closeSheet;
  $('#go', sh).onclick = (e) => busy(e.currentTarget, async () => {
    try {
      S.day = await api('POST', '/api/day/close'); S.dayAt = Date.now();
      closeSheet(); toast(`${dayLabel(sum.day, { day: 'numeric', month: 'long' })} is closed.`); render();
    } catch (err) { errBox(sh, err.message); }
  });
}

function fail(main, e) {
  main.innerHTML = `<div class="empty"><strong>Couldn't load this.</strong>${esc(e.message)}<br><br><button class="btn small" id="retry">Try again</button></div>`;
  $('#retry', main).onclick = render;
}

// ── Router ──────────────────────────────────────────────────────────────
const ANYROLE = ['admin', 'tea', 'snooker'];
const ROUTES = {
  '/tea': { roles: ['admin', 'tea'], view: () => viewCounter('tea') },
  '/tea/today': { roles: ['admin', 'tea'], view: () => viewToday('tea') },
  '/snooker': { roles: ['admin', 'snooker'], view: viewBoard },
  '/snooker/counter': { roles: ['admin', 'snooker'], view: () => viewCounter('snooker') },
  '/snooker/today': { roles: ['admin', 'snooker'], view: () => viewToday('snooker') },
  '/account': { roles: ANYROLE, view: viewAccount },
  '/admin': { roles: ['admin'], view: viewDashboard },
  '/admin/tea': { roles: ['admin'], view: viewTeaDash },
  '/admin/money': { roles: ['admin'], view: viewMoney },
  '/admin/stock': { roles: ['admin'], view: viewStock },
  '/admin/more': { roles: ['admin'], view: viewMore },
  '/admin/order': { roles: ['admin'], view: viewOrder },
  '/admin/sales': { roles: ['admin'], view: viewSales },
  '/admin/items': { roles: ['admin'], view: viewItems },
  '/admin/games': { roles: ['admin'], view: viewGames },
  '/admin/staff': { roles: ['admin'], view: viewStaff },
  '/admin/activity': { roles: ['admin'], view: viewActivity },
  '/admin/settings': { roles: ['admin'], view: viewSettings },
  '/udhaar': { roles: ['admin', 'snooker'], view: viewUdhaar },
  '/admin/defaulters': { roles: ['admin'], view: viewDefaulters },
};
const HOME = { admin: '/admin', tea: '/tea', snooker: '/snooker' };

async function render() {
  clearTimers();
  closeSheet();
  try {
    if (!S.status) S.status = await api('GET', '/api/status');
  } catch (e) {
    $('#root').innerHTML = `<div class="gate"><h1>No connection</h1><p class="place">${esc(e.message)}</p><button class="btn primary big" id="retry">Try again</button></div>`;
    $('#retry').onclick = render;
    return;
  }
  document.title = S.status.business_name;
  if (S.status.setup_needed) return viewSetup();
  if (!S.user && S.token) {
    try { S.user = (await api('GET', '/api/me')).user; } catch { /* token expired */ }
  }
  if (!S.user) return viewLogin();
  await loadDay();
  const path = location.hash.slice(1) || '/';
  const r = ROUTES[path];
  if (!r || !r.roles.includes(S.user.role)) { location.replace(`#${HOME[S.user.role]}`); return; }
  r.view();
}
window.addEventListener('hashchange', render);

// ── Setup & sign in ─────────────────────────────────────────────────────
function gate(title, inner) {
  $('#root').innerHTML = `
    <div class="gate">
      <div class="rack" aria-hidden="true"><i></i><i></i><i></i><i class="cue"></i></div>
      <h1>${title}</h1>
      <div class="place">${esc(S.status.business_place || '')}</div>
      ${inner}
    </div>`;
}

function viewSetup() {
  gate(esc(S.status.business_name), `
    <form id="f" class="card" autocomplete="off">
      <strong>Create the admin login</strong>
      <div class="hint">This screen only appears once. You'll add the tea and snooker staff logins after this.</div>
      <label class="field"><span>Your name</span><input class="input" name="name" required maxlength="60"></label>
      <label class="field"><span>Username</span><input class="input" name="username" required autocapitalize="none" autocomplete="username" placeholder="e.g. zaheer"></label>
      <label class="field"><span>Password (at least 6 characters)</span><input class="input" name="pin" type="password" required minlength="6" autocomplete="new-password"></label>
      <label class="field"><span>Type the password again</span><input class="input" name="pin2" type="password" required autocomplete="new-password"></label>
      <div class="actions"><button class="btn primary big block">Create admin login</button></div>
    </form>`);
  const f = $('#f');
  f.onsubmit = (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(f));
    if (d.pin !== d.pin2) return errBox(f, 'The two passwords are different.');
    busy($('button', f), async () => {
      try {
        const r = await api('POST', '/api/setup', d);
        S.token = r.token; S.user = r.user; store.set('sc_token', r.token);
        S.status.setup_needed = false;
        location.hash = '#/admin/items';
        toast('Admin login created. Now add your items.');
        render();
      } catch (err) { errBox(f, err.message); }
    });
  };
}

function viewLogin() {
  gate(esc(S.status.business_name), `
    <form id="f" class="card">
      <label class="field" style="margin-top:0"><span>Username</span><input class="input" name="username" required autocapitalize="none" autocomplete="username"></label>
      <label class="field"><span>Password</span><input class="input" name="pin" type="password" required autocomplete="current-password"></label>
      <div class="actions"><button class="btn primary big block">Sign in</button></div>
    </form>`);
  const f = $('#f');
  f.onsubmit = (e) => {
    e.preventDefault();
    busy($('button', f), async () => {
      try {
        const r = await api('POST', '/api/login', Object.fromEntries(new FormData(f)));
        S.token = r.token; S.user = r.user; store.set('sc_token', r.token);
        location.hash = `#${HOME[r.user.role]}`;
        render();
      } catch (err) { errBox(f, err.message); }
    });
  };
}

function viewAccount() {
  const main = frame({ title: 'Account', sub: ROLE_LABEL[S.user.role], wide: S.user.role === 'admin' });
  main.innerHTML = `
    <div class="card">
      <div class="figure"><div class="label">Signed in as</div><div class="value ivory" style="font-size:32px">${esc(S.user.name)}</div>
      <div class="small">${esc(S.user.username)} · ${ROLE_LABEL[S.user.role]}</div></div>
    </div>
    <div class="section-title">Change my password</div>
    <form id="pw" class="card">
      <label class="field" style="margin-top:0"><span>Current password</span><input class="input" type="password" name="old" required autocomplete="current-password"></label>
      <label class="field"><span>New password</span><input class="input" type="password" name="pin" required autocomplete="new-password"></label>
      <div class="actions"><button class="btn block">Change password</button></div>
    </form>
    <div class="actions" style="margin-top:22px"><button class="btn red block" id="out">${I.out} Sign out</button></div>`;
  const f = $('#pw', main);
  f.onsubmit = (e) => {
    e.preventDefault();
    busy($('button', f), async () => {
      try { await api('POST', '/api/me/password', Object.fromEntries(new FormData(f))); f.reset(); errBox(f); toast('Password changed.'); } catch (err) { errBox(f, err.message); }
    });
  };
  $('#out', main).onclick = async () => {
    try { await api('POST', '/api/logout'); } catch { /* signing out anyway */ }
    signOutLocal(); location.hash = '#/'; render();
  };
}

// ── Payment: Cash / Online / Udhaar ─────────────────────────────────────
const paySeg = (current = 'cash', udhaar = true, pending = false) => `<div class="seg pay3" id="pay">
  <button type="button" data-v="cash" class="${current === 'cash' ? 'on' : ''}">Cash</button>
  <button type="button" data-v="online" class="${current === 'online' ? 'on' : ''}">Online</button>
  ${pending ? `<button type="button" data-v="pending" class="pend ${current === 'pending' ? 'on' : ''}">Pending</button>` : ''}
  ${udhaar ? `<button type="button" data-v="udhaar" class="udhaar ${current === 'udhaar' ? 'on' : ''}">Udhaar</button>` : ''}
</div>`;
const isOwed = (v) => v === 'udhaar' || v === 'pending';
// Button text + colour for the chosen payment.
function owedButton(btn, v, amount, normal) {
  btn.textContent = isOwed(v) ? `Put on ${v} · ${rs(amount)}` : normal;
  btn.classList.toggle('udhaar-btn', v === 'udhaar');
  btn.classList.toggle('pend-btn', v === 'pending');
}

// A yes / no box shown on top of the open sheet. Resolves true only on "yes".
function askConfirm({ title, text, yes, danger = false }) {
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 'confirm-back';
    back.innerHTML = `<div class="confirm" role="alertdialog" aria-modal="true">
      <h3>${title}</h3><p>${text}</p>
      <div class="row" style="margin-top:18px"><button class="btn grow" data-a="no">Go back</button>
      <button class="btn grow ${danger ? 'red-fill' : 'primary'}" data-a="yes">${yes}</button></div></div>`;
    back.addEventListener('click', (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (!a && e.target !== back) return;
      back.remove(); resolve(a === 'yes');
    });
    document.body.appendChild(back);
    $('[data-a="yes"]', back).focus();
  });
}

// Udhaar is money not received, so it always needs a name and a second "yes".
async function confirmUdhaar(sh, name, amount, kind = 'udhaar') {
  if (!name.trim()) { errBox(sh, `Write the customer's name for ${kind}.`); $('#cust', sh)?.focus(); return false; }
  return askConfirm({
    title: `Put on ${kind}?`,
    text: `<strong>${esc(name.trim())}</strong> owes <strong>${rs(amount)}</strong>${kind === 'pending' ? ' on their pending bill' : ''}.<br>This money is <strong>not received</strong>. It is not counted in sales until it is paid.`,
    yes: `Yes, ${kind} ${rs(amount)}`, danger: kind === 'udhaar',
  });
}

// ── Receipts ────────────────────────────────────────────────────────────
function payWords(r) {
  if (r.status === 'udhaar') {
    const word = r.udhaar === 2 ? 'PENDING' : 'UDHAAR';
    const left = r.total - r.paid_amount - (r.removed_amount || 0);
    if (left <= 0.004) return `${word.toLowerCase()} — cleared${r.paid_amount ? ` · ${rs(r.paid_amount)} paid` : ''}${r.removed_amount ? ` · ${rs(r.removed_amount)} discount` : ''}`;
    return r.paid_amount > 0 || r.removed_amount > 0
      ? `<span class="danger" style="font-weight:800">${word} — ${r.paid_amount ? `${rs(r.paid_amount)} paid · ` : ''}${r.removed_amount ? `${rs(r.removed_amount)} discount · ` : ''}${rs(left)} left</span>`
      : `<span class="danger" style="font-weight:800">${word} — NOT PAID</span>`;
  }
  const how = r.payment === 'cash' ? 'in cash' : 'online';
  return r.udhaar ? `Udhaar · paid ${how} on ${dayLabel(r.day, { day: 'numeric', month: 'short' })}` : `Paid ${how}`;
}
function receiptHtml(r) {
  const lines = r.lines.map((l) => `
    <tr><td>${esc(l.name)}${l.kind === 'item' ? ` × ${fmt(l.qty)}` : ''}<span class="detail">${esc(l.detail || (l.kind === 'item' ? `${rs(l.price)} each` : ''))}</span></td><td>${fmt(l.amount)}</td></tr>`).join('');
  return `
    <div class="receipt">
      <div class="head">
        <div class="biz">${esc(r.business_name)}</div>
        <div class="meta">${esc(r.business_place || '')}</div>
        <div class="meta">Receipt ${esc(r.receipt_no)} · ${dayLabel(r.day)} · ${timeOf(r.created_at)}</div>
        ${r.customer ? `<div class="meta">Customer: ${esc(r.customer)}</div>` : ''}
      </div>
      <table class="ledger">${lines}<tr class="total"><td>Total</td><td>${rs(r.total)}</td></tr></table>
      <div class="paid">${payWords(r)} · Served by ${esc(r.staff_name || '')}${r.status === 'deleted' ? ' · <span class="danger">DELETED</span>' : ''}${r.edited ? ' · edited by admin' : ''}</div>
    </div>`;
}

function receiptText(r) {
  const lines = r.lines.map((l) => `${l.name}${l.kind === 'item' ? ` x${fmt(l.qty)}` : ` (${l.detail})`} — Rs ${fmt(l.amount)}`);
  return [`*${r.business_name}*`, r.business_place, `Receipt ${r.receipt_no} · ${dayLabel(r.day)} ${timeOf(r.created_at)}`,
    r.customer ? `Customer: ${r.customer}` : '', '', ...lines, '', `*Total: Rs ${fmt(r.total)}*`, r.status === 'udhaar' ? 'UDHAAR — not paid yet' : `Paid ${r.payment}`]
    .filter((x, i) => x !== '' || i > 3).join('\n');
}

function receiptImage(r) {
  const W = 640; const pad = 40; const lh = 44;
  const c = document.createElement('canvas');
  c.width = W; c.height = 300 + r.lines.length * (lh + 20) + 120;
  const g = c.getContext('2d');
  g.fillStyle = '#0F3020'; g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = '#F0E8D4'; g.textAlign = 'center';
  g.font = '800 40px "Big Shoulders Display", sans-serif'; g.fillText(r.business_name.toUpperCase(), W / 2, 70);
  g.font = '500 22px Manrope, sans-serif'; g.fillStyle = '#B9C4B3';
  g.fillText(r.business_place || '', W / 2, 104);
  g.fillText(`Receipt ${r.receipt_no} · ${dayLabel(r.day)} · ${timeOf(r.created_at)}`, W / 2, 138);
  if (r.customer) g.fillText(`Customer: ${r.customer}`, W / 2, 170);
  let y = 220;
  g.textAlign = 'left';
  for (const l of r.lines) {
    g.fillStyle = '#F0E8D4'; g.font = '700 26px Manrope, sans-serif';
    g.fillText(`${l.name}${l.kind === 'item' ? ` × ${fmt(l.qty)}` : ''}`, pad, y);
    g.textAlign = 'right'; g.font = '800 30px "Big Shoulders Display", sans-serif'; g.fillText(fmt(l.amount), W - pad, y); g.textAlign = 'left';
    g.fillStyle = '#7F9183'; g.font = '500 20px Manrope, sans-serif';
    g.fillText(l.detail || (l.kind === 'item' ? `Rs ${fmt(l.price)} each` : ''), pad, y + 26);
    y += lh + 20;
  }
  g.strokeStyle = '#B9C4B3'; g.lineWidth = 3; g.beginPath(); g.moveTo(pad, y - 10); g.lineTo(W - pad, y - 10); g.stroke();
  g.fillStyle = '#F0E8D4'; g.font = '800 30px Manrope, sans-serif'; g.fillText('Total', pad, y + 36);
  g.textAlign = 'right'; g.fillStyle = '#E3B34F'; g.font = '800 48px "Big Shoulders Display", sans-serif'; g.fillText(`Rs ${fmt(r.total)}`, W - pad, y + 40);
  g.textAlign = 'center'; g.fillStyle = '#B9C4B3'; g.font = '500 20px Manrope, sans-serif';
  g.fillText(r.status === 'udhaar' ? 'UDHAAR — not paid yet' : `Paid ${r.payment === 'cash' ? 'in cash' : 'online'} · Thank you`, W / 2, y + 90);
  return new Promise((res) => c.toBlob(res, 'image/png'));
}

async function shareReceipt(r) {
  try {
    const blob = await receiptImage(r);
    const file = new File([blob], `receipt-${r.receipt_no}.png`, { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file], title: `Receipt ${r.receipt_no}` });
      return;
    }
  } catch (e) {
    if (e?.name === 'AbortError') return;
  }
  window.open(`https://wa.me/?text=${encodeURIComponent(receiptText(r))}`, '_blank', 'noopener');
}

function showReceipt(r, { title = 'Receipt', onDone, extra = '' } = {}) {
  const sh = sheet(`
    <h2>${esc(title)}</h2>
    ${receiptHtml(r)}
    ${r.also ? `<div class="section-title" style="margin-top:16px">Tea counter bill <small>same payment</small></div>${receiptHtml(r.also)}
      <table class="ledger" style="margin-top:10px"><tr class="total"><td>Paid together</td><td>${rs(r.total + r.also.total)}</td></tr></table>` : ''}
    ${extra}
    <div class="actions">
      <button class="btn block" id="share">${I.share} Share receipt</button>
      <button class="btn primary big block" id="done">Done</button>
    </div>`);
  $('#share', sh).onclick = () => shareReceipt(r);
  $('#done', sh).onclick = () => { closeSheet(); onDone?.(); };
  return sh;
}

// Admin: change a name. Only the name changes — money, items and days stay the same.
function renameSheet({ current, what, id, ids, note, after }) {
  const sh = sheet(`
    <h2>Change name</h2>
    <p class="muted" style="margin:0">${esc(note || '')}</p>
    <label class="field"><span>New name</span><input class="input" id="nm" maxlength="60" value="${esc(current || '')}"></label>
    <div class="hint">Only the name changes. The money, items and days stay the same. It is written in the activity log.</div>
    <div class="actions"><button class="btn primary big block" id="save">Save name</button></div>`);
  const inp = $('#nm', sh);
  inp.focus(); inp.select();
  $('#save', sh).onclick = (e) => busy(e.currentTarget, async () => {
    const name = inp.value.trim();
    if (!name) { errBox(sh, 'Write the new name.'); return; }
    try {
      await api('POST', '/api/rename', { what, id, ids, name });
      closeSheet(); toast(`Name changed to ${name}.`); after?.(name);
    } catch (err) { errBox(sh, err.message); }
  });
}

function flagSheet(sale, after) {
  const sh = sheet(`
    <h2>Report a mistake</h2>
    <p class="muted" style="margin:0">Receipt ${esc(sale.receipt_no)}${sale.summary ? ` · ${esc(sale.summary)}` : ''}</p>
    <label class="field"><span>What is wrong?</span><textarea class="input" id="note" maxlength="300" placeholder="e.g. Customer took 2 teas, not 3"></textarea></label>
    <div class="hint">The admin will see this and fix the receipt.</div>
    <div class="actions"><button class="btn primary big block" id="send">Send to admin</button></div>`);
  $('#send', sh).onclick = (e) => busy(e.currentTarget, async () => {
    try {
      await api('POST', `/api/sales/${sale.id}/flag`, { note: $('#note', sh).value });
      closeSheet(); toast('Sent to admin.'); after?.();
    } catch (err) { errBox(sh, err.message); }
  });
  $('#note', sh).focus();
}

// One row per item: name and price, with a big + button. A − shows once it is added.
// New items added in Items & prices appear here by themselves.
function plusList(items, qty) {
  return `<ul class="plus-list">${items.map((it) => {
    const q = qty.get(it.id) || 0;
    return `<li class="${q ? 'in' : ''}" data-id="${it.id}">
      <div class="grow"><div class="nm">${esc(it.name)}</div>
        <div class="pr">${rs(it.price)}${q ? ` <span class="faint">× ${q} = ${rs(it.price * q)}</span>` : ''}</div></div>
      ${q ? `<button type="button" class="minus" data-d="-1" aria-label="Remove one ${esc(it.name)}">−</button><output class="q">${q}</output>` : ''}
      <button type="button" class="plus" data-d="1" aria-label="Add one ${esc(it.name)}">+</button>
    </li>`;
  }).join('')}</ul>`;
}
function wirePlusList(root, qty, onChange) {
  $$('.plus-list button', root).forEach((b) => b.onclick = () => {
    const id = Number(b.closest('li').dataset.id);
    const v = Math.max(0, Math.min(99, (qty.get(id) || 0) + Number(b.dataset.d)));
    if (v) qty.set(id, v); else qty.delete(id);
    onChange();
  });
}

// Admin can create a missing item right where the order is being taken.
const ITEM_IDEAS = {
  tea: ['Tea', 'Doodh patti', 'Green tea', 'Paratha', 'Biscuit', 'Water bottle'],
  snooker: ['Cigarette pack', 'Lays', 'Coke 500ml', 'Sprite 500ml', 'Water bottle', 'Velo'],
};
function newItemForm(side, open) {
  return `<div class="new-item">
    <button type="button" class="btn block new-toggle${open ? ' hidden' : ''}">+ New item (not in the list)</button>
    <div class="new-form card${open ? '' : ' hidden'}">
      <strong>New ${side === 'tea' ? 'tea' : 'snooker counter'} item</strong>
      <div class="chips" style="margin-top:10px">${ITEM_IDEAS[side].map((n) => `<button type="button" class="chip" data-name="${esc(n)}">${esc(n)}</button>`).join('')}</div>
      <label class="field"><span>Name</span><input class="input ni-name" maxlength="60" placeholder="Tap a name above or type one"></label>
      <div class="grid2">
        <label class="field"><span>Selling price (Rs)</span><input class="input ni-price" type="number" inputmode="decimal"></label>
        <label class="field"><span>Your cost (optional)</span><input class="input ni-cost" type="number" inputmode="decimal"></label>
      </div>
      <div class="ni-err"></div>
      <button type="button" class="btn primary block ni-save" style="margin-top:14px">Save item & add 1</button>
    </div>
  </div>`;
}
function wireNewItem(root, side, onAdded) {
  const box = $('.new-item', root);
  if (!box) return;
  const err = (m) => { $('.ni-err', box).innerHTML = m ? `<div class="error-box">${esc(m)}</div>` : ''; };
  $('.new-toggle', box).onclick = () => {
    $('.new-toggle', box).classList.add('hidden');
    $('.new-form', box).classList.remove('hidden');
    $('.ni-name', box).focus();
  };
  $$('[data-name]', box).forEach((c) => c.onclick = () => { $('.ni-name', box).value = c.dataset.name; $('.ni-price', box).focus(); });
  $('.ni-save', box).onclick = (e) => busy(e.currentTarget, async () => {
    const name = $('.ni-name', box).value.trim();
    const price = Number($('.ni-price', box).value);
    if (!name) return err('Write the item name.');
    if (!(price > 0)) return err('Write the selling price.');
    try {
      const r = await api('POST', '/api/admin/items', { name, side, kind: 'sale', price, cost: Number($('.ni-cost', box).value) || 0, unit: 'pc' });
      toast(`${name} added.`);
      $$('input', box).forEach((i) => { i.value = ''; });
      err('');
      onAdded({ id: r.id, name, price, unit: 'pc' });
    } catch (x) { err(x.message); }
  });
}

// ── Counter (tea counter, and the snooker counter for cigarettes / drinks) ──
async function viewCounter(side) {
  const main = frame({
    title: side === 'tea' ? 'Tea counter' : 'Counter',
    back: S.user.role === 'admin' ? '/admin/order' : '',
    sub: side === 'tea' ? 'Tap + to add' : 'No table — tap + to add',
    wide: S.user.role === 'admin',
  });
  let items;
  try { items = (await api('GET', `/api/menu?side=${side}`)).items; } catch (e) { return fail(main, e); }
  const cart = S.carts[side];
  for (const id of cart.keys()) if (!items.some((i) => i.id === id)) cart.delete(id);
  let key = newKey();

  const draw = () => {
    const isAdmin = S.user.role === 'admin';
    if (!items.length && !isAdmin) {
      main.innerHTML = '<div class="empty"><strong>No items on this counter yet.</strong>Ask the admin to add the items and prices.</div>';
      return;
    }
    main.innerHTML = (items.length ? plusList(items, cart) : '<div class="empty" style="margin-bottom:12px"><strong>No items yet.</strong>Add your first item below.</div>')
      + (isAdmin ? newItemForm(side, !items.length) : '') + '<div style="height:90px"></div>';
    wirePlusList(main, cart, () => { key = newKey(); draw(); });
    wireNewItem(main, side, (it) => { items.push(it); cart.set(it.id, (cart.get(it.id) || 0) + 1); key = newKey(); draw(); });
    $('.cartbar')?.remove();
    const n = [...cart.values()].reduce((s, q) => s + q, 0);
    if (n) {
      const total = [...cart].reduce((s, [id, q]) => s + q * (items.find((i) => i.id === id)?.price || 0), 0);
      const bar = document.createElement('div');
      bar.className = 'cartbar';
      bar.innerHTML = `<button class="btn primary big"><span>${n} item${n > 1 ? 's' : ''} · ${rs(total)}</span><span>Review ›</span></button>`;
      $('#root').appendChild(bar);
      $('button', bar).onclick = review;
    }
  };

  const review = () => {
    const sh = sheet(`
      <h2>Review sale</h2>
      <ul class="list" id="lines"></ul>
      <label class="field"><span id="custL">Customer name (optional)</span><input class="input" id="cust" maxlength="60"></label>
      <label class="field"><span>Payment</span></label>
      ${paySeg('cash', true, side === 'snooker')}
      <div class="actions">
        <button class="btn primary big block" id="ok"></button>
        <button class="btn block" id="more">Add more items</button>
        <button class="link" id="clear" style="color:var(--red)">Clear all</button>
      </div>`);
    const drawLines = () => {
      const rows = [...cart].map(([id, q]) => ({ it: items.find((i) => i.id === id), q })).filter((x) => x.it);
      if (!rows.length) { closeSheet(); draw(); return; }
      $('#lines', sh).innerHTML = rows.map(({ it, q }) => `
        <li><div class="grow"><strong>${esc(it.name)}</strong><div class="faint" style="font-size:13px">${rs(it.price)} each</div></div>
        ${stepper(String(it.id), q, 0, 99)}<span class="num money" style="width:70px;text-align:right;font-size:20px">${fmt(it.price * q)}</span></li>`).join('');
      wireSteppers($('#lines', sh), (id, v) => {
        if (v) cart.set(Number(id), v); else cart.delete(Number(id));
        key = newKey();
        drawLines(); draw();
      });
      const total = rows.reduce((s, { it, q }) => s + it.price * q, 0);
      sh.dataset.total = total;
      const v = segVal(sh, '#pay');
      owedButton($('#ok', sh), v, total, `Confirm sale · ${rs(total)}`);
      $('#custL', sh).textContent = isOwed(v) ? `Customer name (needed for ${v})` : 'Customer name (optional)';
    };
    drawLines();
    segWire(sh, '#pay', drawLines);
    $('#more', sh).onclick = closeSheet;
    $('#clear', sh).onclick = () => { cart.clear(); closeSheet(); draw(); };
    $('#ok', sh).onclick = (e) => busy(e.currentTarget, async () => {
      const v = segVal(sh, '#pay');
      if (isOwed(v) && !(await confirmUdhaar(sh, $('#cust', sh).value, Number(sh.dataset.total), v))) return;
      try {
        const r = await api('POST', '/api/sales', {
          side, payment: segVal(sh, '#pay'), customer: $('#cust', sh).value,
          lines: [...cart].map(([item_id, qty]) => ({ item_id, qty })), client_key: key,
        });
        cart.clear(); key = newKey();
        draw();
        showReceipt(r, { title: r.status === 'udhaar' ? `Saved as ${r.udhaar === 2 ? 'pending' : 'udhaar'}` : 'Sale saved', onDone: draw });
      } catch (err) { errBox(sh, err.message); }
    });
  };

  draw();
}

// ── Today (staff) ───────────────────────────────────────────────────────
async function viewToday(side) {
  const main = frame({ title: 'Today', sub: dayLabel(bizDay(), { weekday: 'long', day: 'numeric', month: 'long' }), wide: S.user.role === 'admin' });
  let d;
  try { d = await api('GET', `/api/today?side=${side}`); } catch (e) { return fail(main, e); }
  const showMoney = d.total != null;
  const itemsList = d.items.length
    ? `<ul class="list">${d.items.map((i) => `<li><span class="grow" style="font-weight:700">${esc(i.name)}</span><span class="num" style="font-size:28px;font-weight:800">${fmt(i.qty)}</span></li>`).join('')}</ul>`
    : '<div class="empty">Nothing sold yet today.</div>';
  const receipts = d.receipts.length
    ? `<ul class="list">${d.receipts.map((s) => `
        <li><div class="grow">
            <div class="row" style="gap:8px"><strong>${esc(s.receipt_no)}</strong><span class="faint" style="font-size:13px">${timeOf(s.created_at)}</span>${s.flagged ? '<span class="pill flag">Sent to admin</span>' : ''}</div>
            <div class="muted" style="font-size:14px">${esc(s.summary || '')}${s.customer ? ` · ${esc(s.customer)}` : ''}</div>
          </div>
          ${showMoney ? `<span class="num money" style="font-size:20px">${fmt(s.total)}</span>` : ''}
          ${s.flagged ? '' : `<button class="btn small" data-flag="${s.id}" aria-label="Report a mistake">${I.flag}</button>`}
        </li>`).join('')}</ul>`
    : '<div class="empty">No receipts yet today.</div>';

  main.innerHTML = `
    ${showMoney ? `
      <div class="card figure hero">
        <div class="label">Collected today</div>
        <div class="value">${rs(d.total)}</div>
        <div class="split"><span>Cash <b>${rs(d.cash)}</b></span><span>Online <b>${rs(d.online)}</b></span></div>
      </div>` : ''}
    ${side === 'snooker' && showMoney ? `
      <div class="card figure" style="margin-top:12px"><div class="label">Games played today</div><div class="value ivory">${d.games}</div></div>
      ${d.by_table.length ? `<div class="section-title">Tables</div><div class="card"><table class="data">
        <tr><th>Table</th><th class="r">Games</th><th class="r">Rs</th></tr>
        ${d.by_table.map((t) => `<tr><td>${esc(t.table_name)}</td><td class="r">${t.games}</td><td class="r">${fmt(t.amount)}</td></tr>`).join('')}
      </table></div>` : ''}` : ''}
    ${d.udhaar?.n ? `<a ${S.user.role !== 'tea' ? 'href="#/udhaar"' : ''} class="card row" style="margin-top:12px;text-decoration:none;color:inherit;border-color:rgba(224,80,63,.45)">
      <span class="grow"><strong>Udhaar given today: ${d.udhaar.n} bill${d.udhaar.n > 1 ? 's' : ''}</strong><br><span class="muted" style="font-size:14px">${d.udhaar.total != null ? `${rs(d.udhaar.total)} · ` : ''}not counted until paid</span></span>
      ${S.user.role !== 'tea' ? I.chev : ''}</a>` : ''}
    <div class="section-title">${side === 'tea' ? 'Sold today' : 'Counter items sold'} <small>${d.receipts.length} receipt${d.receipts.length === 1 ? '' : 's'}</small></div>
    <div class="card">${itemsList}</div>
    <div class="section-title">Receipts <small>Tap ${I.flag.replace('<svg', '<svg style="width:14px;height:14px;vertical-align:-2px"')} to report a mistake</small></div>
    <div class="card">${receipts}</div>`;
  $$('[data-flag]', main).forEach((b) => b.onclick = () => {
    const s = d.receipts.find((x) => x.id === Number(b.dataset.flag));
    flagSheet(s, () => viewToday(side));
  });
}

// ── Snooker tables ──────────────────────────────────────────────────────
// Each playing table is one account: every game they play and everything they buy.
// No clock — staff add games as they are played and bill once at the end.
const MODE_LABEL = { fixed: 'per table', per_person: 'per player' };
const rateLabel = (g) => `${rs(g.price ?? g.rate)} ${MODE_LABEL[g.mode] || ''}`;
const defaultFree = (players) => (players >= 5 ? 1 : 0);      // relief: from 5 players one plays free
function chargeOf(gt, players, free) {
  if (gt.mode !== 'per_person') return { paying: 1, amount: gt.price };
  const paying = Math.max(0, players - free);
  return { paying, amount: gt.price * paying };
}
const gameDetail = (a) => (a.mode === 'per_person'
  ? `${a.players} player${a.players > 1 ? 's' : ''}${a.free_players ? ` · ${a.free_players} free` : ''} · ${a.paying} × ${rs(a.rate)}`
  : 'One price for the table');
const tabText = (g) => (g.items || []).map((x) => `${x.name} ×${x.qty}`).join(', ');
const gamesText = (g) => (!g.games?.length ? 'No games yet' : g.games.length === 1 ? g.games[0].name : `${g.games.length} games`);

async function viewBoard() {
  const main = frame({ title: 'Tables', sub: 'Tap a table · add games and items · bill at the end', wide: S.user.role === 'admin', back: S.user.role === 'admin' ? '/admin/order' : '' });
  let data;
  const load = async () => {
    data = await api('GET', '/api/snooker/board');
    // Tea ordered on a table comes from the tea counter — label it so it is never confused.
    data.counter_items = data.counter_items.map((i) => (i.side === 'tea' ? { ...i, name: `${i.name} (tea counter)` } : i));
  };
  try { await load(); } catch (e) { return fail(main, e); }
  const tableById = (id) => data.tables.find((x) => x.id === id);

  const draw = () => {
    const banner = S.carry ? `<div class="card row" style="margin-bottom:12px;border-color:var(--brass)">
      <span class="grow"><strong>Back to a table: ${esc(S.carry.name)}</strong><br><span class="muted" style="font-size:14px">Pending ${rs(S.carry.left)} joins the table. Tap a free table.</span></span>
      <button class="btn small" id="noCarry">Cancel</button></div>` : '';
    main.innerHTML = banner + `<div class="tables">${data.tables.map((t) => {
      const g = t.game;
      return `
        <div class="tbl ${g ? 'live' : 'free'}" data-t="${t.id}" role="button" tabindex="0">
          <div class="felt">
            <i class="pocket p1"></i><i class="pocket p2"></i><i class="pocket p3"></i><i class="pocket p4"></i><i class="pocket p5"></i><i class="pocket p6"></i>
            <div class="row between"><span class="tname">${esc(t.name)}</span><span class="state"><span class="dot"></span>${g ? 'Playing' : 'Free'}</span></div>
            ${g ? `
              <div class="meta" style="align-items:center;margin-top:8px">
                <div><div class="who-plays" style="font-size:20px">${esc(g.customer)}</div>
                  <div class="muted">${esc(gamesText(g))}${g.items?.length ? ` · ${esc(tabText(g))}` : ''}${g.carried_total ? ` · old pending ${fmt(g.carried_total)}` : ''}</div></div>
                <div class="clock amount">${rs(g.total)}</div>
              </div>
              <div class="tab">
                <button type="button" class="add-btn" data-act="game">+ Game</button>
                <button type="button" class="add-btn" data-act="items">+ Items</button>
                <button type="button" class="add-btn pay" data-act="bill">Bill</button>
              </div>` : `
              <div class="clock">Free</div>
              <div class="meta"><span class="muted">Tap to start</span></div>`}
          </div>
        </div>`;
    }).join('')}</div>`;
    $('#noCarry', main)?.addEventListener('click', () => { S.carry = null; draw(); });
    $$('.tbl', main).forEach((b) => {
      const open = (e) => {
        const t = tableById(Number(b.dataset.t));
        const act = e.target.closest('[data-act]')?.dataset.act;
        if (!t.game && S.day && !S.day.open) openDaySheet();
        else if (!t.game) gameSheet(t, 'start');
        else if (act === 'game') gameSheet(t, 'add');
        else if (act === 'items') itemsSheet(t);
        else if (act === 'bill') billSheet(t);
        else accountSheet(t);
      };
      b.onclick = open;
      b.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(e); } };
    });
  };

  const refresh = async () => { try { await load(); if (!sheetOpen()) draw(); } catch { /* keep the last view */ } };
  every(15000, refresh);
  // After a change: reload, then go back to that table's account (or the board).
  const after = async (t, msg, reopen = true) => {
    await load(); draw(); toast(msg);
    const fresh = tableById(t.id);
    if (reopen && fresh?.game) accountSheet(fresh); else closeSheet();
  };

  // Start a table, or add one more game to it.
  function gameSheet(t, mode) {
    if (!data.game_types.length) return toast('No games set up yet. The admin adds them under More → Games & tables.', true);
    const g = t.game;
    const lastPlayers = g?.games?.length ? g.games[g.games.length - 1].players : 2;
    let gt = data.game_types[0];
    let players = lastPlayers;
    let free = defaultFree(players);
    let freeTouched = false;
    const sh = sheet(`
      <h2>${esc(t.name)}</h2>
      <p class="muted" style="margin:0">${mode === 'start' ? 'Start the table' : `${esc(g.customer)} · add another game`}</p>
      ${mode === 'start' ? `<label class="field"><span>Customer name</span><input class="input" id="cust" maxlength="60" placeholder="Who is paying?" value="${esc(S.carry?.name || '')}"></label>` : ''}
      ${mode === 'start' && S.carry ? `<div class="hint" style="color:var(--brass)">Old pending ${rs(S.carry.left)} of ${esc(S.carry.name)} joins this table — one bill at the end.</div>` : ''}
      <label class="field"><span>Game</span></label>
      <div class="game-pick" id="gt">${data.game_types.map((x, i) => `
        <button type="button" data-v="${x.id}" class="${i ? '' : 'on'}"><span>${esc(x.name)}</span><small>${rateLabel(x)}</small></button>`).join('')}</div>
      <div id="pp">
        <div class="row between" style="margin-top:16px"><strong>Players</strong>${stepper('players', players, 1, 20)}</div>
        <div class="row between" style="margin-top:12px"><span><strong>Free (relief)</strong><br><span class="faint" style="font-size:13px">From 5 players, 1 plays free</span></span>${stepper('free', free, 0, 19)}</div>
      </div>
      <div class="card" style="margin-top:16px;background:var(--hall)"><div class="row between"><span id="calc" class="muted"></span><span id="amt" class="num money" style="font-size:30px"></span></div></div>
      <div class="actions"><button class="btn primary big block" id="go"></button></div>`);
    const sync = () => {
      const per = gt.mode === 'per_person';
      $('#pp', sh).classList.toggle('hidden', !per);
      if (!freeTouched) free = defaultFree(players);
      free = Math.min(free, players - 1);
      $('[data-stepper="free"] output', sh).textContent = free;
      $('[data-stepper="free"]', sh).dataset.max = String(players - 1);
      const c = chargeOf(gt, players, free);
      $('#calc', sh).textContent = per ? `${c.paying} pay × ${rs(gt.price)}` : 'One price for the table';
      $('#amt', sh).textContent = rs(c.amount);
      $('#go', sh).textContent = `${mode === 'start' ? 'Start' : 'Add game'} · ${rs(c.amount)}`;
    };
    segWire(sh, '#gt', (v) => { gt = data.game_types.find((x) => x.id === Number(v)); sync(); });
    wireSteppers(sh, (name, v) => {
      if (name === 'players') players = v;
      if (name === 'free') { free = v; freeTouched = true; }
      sync();
    });
    sync();
    $('#go', sh).onclick = (e) => busy(e.currentTarget, async () => {
      const body = { game_type_id: gt.id, players, free };
      try {
        if (mode === 'start') {
          await api('POST', '/api/snooker/start', { ...body, table_id: t.id, customer: $('#cust', sh).value, carry_ids: S.carry?.ids || [] });
          const brought = S.carry; S.carry = null;
          await after(t, brought ? `${t.name} started · ${brought.name}'s pending ${rs(brought.left)} added.` : `${t.name} started.`, false);
        } else {
          await api('POST', `/api/snooker/games/${g.id}/add-game`, body);
          await after(t, `Game added to ${t.name}.`);
        }
      } catch (err) { errBox(sh, err.message); }
    });
    $('#cust', sh)?.focus();
  }

  // Everything on one table: games, items, total, and the way to pay.
  function accountSheet(t) {
    const g = t.game;
    const sh = sheet(`
      <h2>${esc(t.name)}</h2>
      <div class="row between"><p class="muted" style="margin:0;font-size:17px"><strong style="color:var(--ivory)">${esc(g.customer)}</strong></p>
        <button class="link" id="rename">Change name</button></div>
      <div class="section-title" style="margin-top:14px">Games <small>${g.games.length}</small></div>
      <ul class="list">${g.games.map((a) => `
        <li><div class="grow"><strong>${esc(a.name)}</strong><div class="faint" style="font-size:13px">${esc(gameDetail(a))}</div></div>
          <span class="num money" style="font-size:21px">${fmt(a.amount)}</span>
          <button class="btn small red" data-remove="${a.id}" aria-label="Remove ${esc(a.name)}">✕</button></li>`).join('') || '<li class="faint">No games yet</li>'}</ul>
      <button class="btn block" id="addGame" style="margin-top:6px">+ Add another game</button>
      <div class="section-title">Items <small>${g.items.length ? rs(g.items_total) : ''}</small></div>
      ${g.items.length ? `<ul class="list">${g.items.map((x) => `<li><span class="grow">${esc(x.name)} × ${x.qty}${x.side === 'tea' ? ' <span class="pill tea">tea counter</span>' : ''}</span><span class="num" style="font-size:19px">${fmt(x.qty * x.price)}</span></li>`).join('')}</ul>` : ''}
      ${g.carried?.length ? `<div class="section-title">Old pending brought back <small>${rs(g.carried_total)}</small></div>
        <ul class="list">${g.carried.map((x) => `<li><span class="grow"><strong>${esc(x.receipt_no)}</strong> <span class="faint" style="font-size:13px">${dayLabel(x.sale_day, { day: 'numeric', month: 'short' })}</span><div class="muted" style="font-size:13px">${esc(x.summary || '')}</div></span><span class="num money" style="font-size:19px">${fmt(x.left_amount)}</span></li>`).join('')}</ul>` : ''}
      <button class="btn block" id="addItems" style="margin-top:6px">+ Add cigarettes, drinks, snacks</button>
      <table class="ledger" style="margin-top:18px"><tr class="total"><td>Total</td><td>${rs(g.total)}</td></tr></table>
      <div class="actions">
        <button class="btn primary big block" id="bill">Bill & pay · ${rs(g.total)}</button>
        <button class="link" id="cancel" style="color:var(--red)">Cancel table (no charge)</button>
      </div>`);
    $('#addGame', sh).onclick = () => gameSheet(t, 'add');
    $('#addItems', sh).onclick = () => itemsSheet(t);
    $('#bill', sh).onclick = () => billSheet(t);
    $$('[data-remove]', sh).forEach((b) => b.onclick = () => busy(b, async () => {
      const a = g.games.find((x) => x.id === Number(b.dataset.remove));
      if (!confirm(`Remove ${a.name} (${rs(a.amount)}) from ${t.name}?`)) return;
      await api('POST', `/api/snooker/games/${g.id}/remove-game`, { line_id: a.id });
      await after(t, 'Game removed.');
    }));
    $('#rename', sh).onclick = () => {
      const s2 = sheet(`
        <h2>${esc(t.name)}</h2>
        <label class="field"><span>Customer name</span><input class="input" id="cust" maxlength="60" value="${esc(g.customer)}"></label>
        <div class="actions"><button class="btn primary big block" id="save">Save</button></div>`);
      $('#save', s2).onclick = (e) => busy(e.currentTarget, async () => {
        try { await api('POST', `/api/snooker/games/${g.id}/update`, { customer: $('#cust', s2).value }); await after(t, 'Saved.'); } catch (err) { errBox(s2, err.message); }
      });
    };
    $('#cancel', sh).onclick = () => {
      const s2 = sheet(`
        <h2>Cancel ${esc(t.name)}?</h2>
        <p class="muted" style="margin:0">${esc(g.customer)} · ${esc(gamesText(g))}. No money is charged. The admin sees every cancelled table.</p>
        <label class="field"><span>Why?</span><input class="input" id="why" maxlength="200" placeholder="e.g. Started on the wrong table"></label>
        <div class="actions"><button class="btn red big block" id="yes">Cancel table</button><button class="btn block" id="no">Keep playing</button></div>`);
      $('#no', s2).onclick = () => accountSheet(t);
      $('#yes', s2).onclick = (e) => busy(e.currentTarget, async () => {
        try { await api('POST', `/api/snooker/games/${g.id}/cancel`, { reason: $('#why', s2).value }); await after(t, 'Table cancelled.', false); } catch (err) { errBox(s2, err.message); }
      });
    };
  }

  // Tap + to put cigarettes, drinks and snacks on this table's account.
  function itemsSheet(t) {
    const g = t.game;
    const isAdmin = S.user.role === 'admin';
    if (!data.counter_items.length && !isAdmin) {
      return toast('No cigarettes, drinks or snacks set up yet. Ask the admin to add them.', true);
    }
    const tab = new Map((g.items || []).map((x) => [x.item_id, x.qty]));
    const sh = sheet(`
      <h2>${esc(t.name)} · Items</h2>
      <p class="muted" style="margin:0 0 12px">${esc(g.customer)} — tap + to add</p>
      <div id="pl"></div>
      ${isAdmin ? newItemForm('snooker', !data.counter_items.length) : ''}
      <div class="actions"><button class="btn primary big block" id="save"></button></div>`);
    const draw2 = () => {
      $('#pl', sh).innerHTML = data.counter_items.length ? plusList(data.counter_items, tab)
        : '<div class="empty" style="margin-bottom:12px"><strong>No items yet.</strong>Add your first item below.</div>';
      wirePlusList($('#pl', sh), tab, draw2);
      const rows = data.counter_items.filter((it) => tab.get(it.id));
      const sum = rows.reduce((s, it) => s + it.price * tab.get(it.id), 0);
      $('#save', sh).textContent = rows.length ? `Save on ${t.name} · ${rs(sum)}` : `Save — no items on ${t.name}`;
    };
    draw2();
    wireNewItem(sh, 'snooker', (it) => {
      data.counter_items.push(it);
      tab.set(it.id, (tab.get(it.id) || 0) + 1);
      $('.new-form', sh).classList.add('hidden');
      $('.new-toggle', sh).classList.remove('hidden');
      draw2();
    });
    $('#save', sh).onclick = (e) => busy(e.currentTarget, async () => {
      try {
        await api('PUT', `/api/snooker/games/${g.id}/items`, { items: [...tab].map(([item_id, qty]) => ({ item_id, qty })) });
        await after(t, `Saved on ${t.name}.`);
      } catch (err) { errBox(sh, err.message); }
    });
  }

  // One bill for every game and item on the table.
  function billSheet(t) {
    const g = t.game;
    if (!g.games.length && !g.items.length) return toast('Nothing to bill yet. Add a game first.', true);
    const key = newKey();
    const sh = sheet(`
      <h2>Bill · ${esc(t.name)}</h2>
      <table class="ledger">
        ${g.games.map((a) => `<tr><td>${esc(a.name)}<span class="detail">${esc(gameDetail(a))}</span></td><td>${fmt(a.amount)}</td></tr>`).join('')}
        ${g.items.map((x) => `<tr><td>${esc(x.name)} × ${x.qty}${x.side === 'tea' ? ' <span class="pill tea">tea counter</span>' : ''}</td><td>${fmt(x.qty * x.price)}</td></tr>`).join('')}
        ${(g.carried || []).map((x) => `<tr><td>Old pending · ${esc(x.receipt_no)}<span class="detail">${esc(x.summary || '')}</span></td><td>${fmt(x.left_amount)}</td></tr>`).join('')}
        <tr class="total"><td>Total</td><td>${rs(g.total)}</td></tr>
      </table>
      <label class="field"><span>Customer name</span><input class="input" id="cust" maxlength="60" value="${esc(g.customer)}"></label>
      <label class="field"><span>Payment</span></label>
      ${paySeg('cash', true, true)}
      ${g.carried_total ? `<div class="hint">Cash / Online pays the old pending ${rs(g.carried_total)} too. Pending / Udhaar keeps it pending under the same name.</div>` : ''}
      <div class="actions">
        <button class="btn primary big block" id="ok">Confirm & make receipt · ${rs(g.total)}</button>
        <button class="btn block" id="back">Back — add more</button>
      </div>`);
    segWire(sh, '#pay', (v) => owedButton($('#ok', sh), v, g.total, `Confirm & make receipt · ${rs(g.total)}`));
    $('#back', sh).onclick = () => accountSheet(t);
    $('#ok', sh).onclick = (e) => busy(e.currentTarget, async () => {
      const v = segVal(sh, '#pay');
      if (isOwed(v) && !(await confirmUdhaar(sh, $('#cust', sh).value, g.total, v))) return;
      try {
        const r = await api('POST', `/api/snooker/games/${g.id}/checkout`, { payment: segVal(sh, '#pay'), customer: $('#cust', sh).value, client_key: key });
        await load(); draw();
        const c = r.carried;
        const extra = c ? `<div class="section-title" style="margin-top:16px">Old pending ${c.paid ? 'paid now' : 'still pending'} <small>${rs(c.total)}</small></div>
          <table class="ledger">${c.bills.map((b) => `<tr><td>${esc(b.receipt_no)}</td><td>${fmt(b.left_amount)}</td></tr>`).join('')}
          ${c.paid ? `<tr class="total"><td>Paid together</td><td>${rs(r.total + (r.also?.total || 0) + c.total)}</td></tr>` : ''}</table>
          ${c.error ? `<div class="error-box">Old pending not cleared: ${esc(c.error)} — receive it on the Pending page.</div>` : ''}` : '';
        showReceipt(r, { title: r.status === 'udhaar' ? `Saved as ${r.udhaar === 2 ? 'pending' : 'udhaar'}` : 'Paid', extra });
      } catch (err) { errBox(sh, err.message); }
    });
  }

  draw();
}

// ── Admin: home ─────────────────────────────────────────────────────────
async function refreshFlagCount() {
  try { S.flagged = (await api('GET', '/api/admin/sales?flagged=1')).sales.length; } catch { /* ignore */ }
}

const HIDDEN = '••••';
function sideBlock(t, label, hide = false) {
  return `<div class="card figure"><div class="label">${label}</div><div class="value">${hide ? HIDDEN : rs(t.total)}</div>
    <div class="small">${t.receipts} receipt${t.receipts === 1 ? '' : 's'} · cash ${hide ? HIDDEN : fmt(t.cash)} · online ${hide ? HIDDEN : fmt(t.online)}</div></div>`;
}

function saleRow(s, withSide = true, hide = false) {
  return `<li class="tap" data-sale="${s.id}">
    <div class="grow">
      <div class="row" style="gap:8px;flex-wrap:wrap"><strong>${esc(s.receipt_no)}</strong>${withSide ? `<span class="pill ${s.side}">${s.side === 'tea' ? 'Tea' : 'Snooker'}</span>` : ''}
        <span class="faint" style="font-size:13px">${s.day && s.day !== bizDay() ? `${dayLabel(s.day)} · ` : ''}${timeOf(s.created_at)} · ${esc(s.staff_name || '')}</span>
        ${s.flagged ? '<span class="pill flag">Mistake reported</span>' : ''}${s.edited ? '<span class="pill">Edited</span>' : ''}</div>
      <div class="muted" style="font-size:14px">${esc(s.summary || '')}${s.customer ? ` · ${esc(s.customer)}` : ''}</div>
      ${s.flagged && s.flag_note ? `<div style="font-size:14px;color:#F2A79D;margin-top:2px">“${esc(s.flag_note)}”</div>` : ''}
    </div>
    <span class="num money" style="font-size:21px">${hide ? HIDDEN : fmt(s.total)}</span>
  </li>`;
}

async function viewDashboard({ light = false } = {}) {
  const main = frame({ title: 'Today', sub: dayLabel(bizDay(), { weekday: 'long', day: 'numeric', month: 'long' }), wide: true });
  let d;
  // The 30 s refresh skips the month totals (they barely move) and keeps the ones already shown.
  try { d = await api('GET', `/api/admin/dashboard${light && S.homeMonth ? '?light=1' : ''}`); } catch (e) { return fail(main, e); }
  if (d.month) S.homeMonth = d.month; else d.month = S.homeMonth;
  S.flagged = d.flagged;
  $('.nav-in').innerHTML = frameNavOnly();
  const now = Date.now();
  const offset = d.board.now - now;
  // Eye button: hide the sales amounts on this screen only (remembered on this phone).
  const hide = store.get('sc_hide_sales') === '1';
  const sm = (n) => (hide ? HIDDEN : rs(n));
  main.innerHTML = `
    <div class="grid-auto">
      <div>
        <div class="card figure hero">
          <div class="row between"><div class="label">Today's sales · snooker + tea</div>
            <button class="eye" id="eye" aria-label="${hide ? 'Show sales' : 'Hide sales'}" title="${hide ? 'Show sales' : 'Hide sales'}">${hide ? I.eyeOff : I.eye}<span>${hide ? 'Show' : 'Hide'}</span></button></div>
          <div class="value">${sm(d.sales_today.all.total)}</div>
          <div class="split"><span>Cash in hand <b>${sm(d.in_hand.cash)}</b></span><span>Online <b>${sm(d.in_hand.online)}</b></span></div>
          ${d.older.all.total || d.in_hand.defaulter ? `<div class="small" style="margin-top:6px">Cash in hand / online = all money received today${d.older.all.total ? `, incl. ${sm(d.older.all.total)} for older bills` : ''}${d.in_hand.defaulter ? ` and ${sm(d.in_hand.defaulter)} from defaulters` : ''}.</div>` : ''}
        </div>
        <div class="grid2" style="margin-top:12px">${sideBlock(d.sales_today.snooker, 'Snooker', hide)}${sideBlock(d.sales_today.tea, 'Tea', hide)}</div>
        ${d.older.bills.length ? `<div class="card" style="margin-top:12px">
          <div class="row between"><strong>Older bills paid today</strong><span class="num" style="font-size:20px">${sm(d.older.all.total)}</span></div>
          <ul class="list" style="margin-top:4px">${d.older.bills.map((b) => `<li${b.id ? ` class="tap" data-sale="${b.id}"` : ''}><span class="grow">${esc(b.name)} <span class="pill ${b.side}">${b.side}</span><br>
            <span class="muted" style="font-size:13px">${b.cups ? `${b.cups} cup${b.cups > 1 ? 's' : ''} · ` : ''}made ${dayLabel(b.made_day, { day: 'numeric', month: 'short' })} · ${b.payment}</span></span>
            <span class="num" style="font-size:18px">${hide ? HIDDEN : fmt(b.amount)}</span></li>`).join('')}</ul>
          <div class="hint">Not in today's sales. Counted in the Profit tab, and tea goes back to the day it was made.</div></div>` : ''}
        <div class="section-title">Snooker pending <small>${d.pending.length ? rs(d.pending.reduce((a, b) => a + b.left_amount, 0)) : ''}</small></div>
        <div class="card" id="pendHome">${groupOwed(d.pending).length ? `<ul class="list">${groupOwed(d.pending).map((p, i) => `
          <li class="tap" data-pp="${i}"><span class="grow"><strong style="font-size:17px">${esc(p.name)}</strong><br>
            <span class="muted" style="font-size:14px">${p.bills.length} bill${p.bills.length > 1 ? 's' : ''}${p.paid ? ` · ${rs(p.paid)} paid` : ''}</span></span>
            <span class="num money" style="font-size:22px">${fmt(p.left)}</span>${I.chev.replace('<svg', '<svg style="width:18px;color:var(--ivory-3)"')}</li>`).join('')}</ul>`
          : '<div class="empty">No snooker pending bills. Choose "Pending" as the payment on a bill.</div>'}</div>
        ${d.udhaar?.n ? `<a href="#/udhaar" class="card row" style="margin-top:12px;text-decoration:none;color:inherit">
          <span class="grow"><strong>Udhaar to collect</strong><br><span class="muted" style="font-size:14px">${d.udhaar.n} bill${d.udhaar.n > 1 ? 's' : ''} not fully paid</span></span>
          <span class="num money" style="font-size:24px">${rs(d.udhaar.total)}</span>${I.chev}</a>` : ''}
        <a href="#/admin/defaulters" class="card row" style="margin-top:12px;padding:12px 16px;text-decoration:none;color:inherit${d.defaulters?.n ? ';border-color:rgba(224,80,63,.45)' : ''}">
          <span class="grow"><strong>Club defaulters</strong><br><span class="muted" style="font-size:13px">${d.defaulters?.n ? `${d.defaulters.n} ${d.defaulters.n > 1 ? 'people' : 'person'} · banned from playing` : 'Nobody on the list'}</span></span>
          ${d.defaulters?.n ? `<span class="num" style="font-size:22px;color:var(--red)">${hide ? HIDDEN : rs(d.defaulters.total)}</span>` : ''}${I.chev}</a>
        ${d.flagged ? `<a href="#/admin/sales" class="card row" style="margin-top:12px;text-decoration:none;color:inherit;border-color:rgba(224,80,63,.5)">
          <span class="badge">${d.flagged}</span><span class="grow"><strong>Mistake${d.flagged > 1 ? 's' : ''} reported by staff</strong><br><span class="muted" style="font-size:14px">Tap to fix or keep</span></span>${I.chev}</a>` : ''}
        <div class="section-title">Tables now <small>${d.games_today} game${d.games_today === 1 ? '' : 's'} today</small></div>
        <div class="card"><ul class="list">${d.board.tables.map((t) => `
          <li><span class="grow"><strong>${esc(t.name)}</strong><br><span class="muted" style="font-size:14px">${t.game
            ? `${esc(t.game.customer)} · ${esc(gamesText(t.game))}` : 'Free'}</span></span>
            ${t.game ? `<span class="num money" style="font-size:24px;font-weight:800">${rs(t.game.total)}</span>` : '<span class="pill off">Free</span>'}
          </li>`).join('')}</ul>
          <div class="row" style="margin-top:10px"><a class="btn small" href="#/snooker">${I.table} Open tables</a><a class="btn small" href="#/tea">${I.cup} Open tea counter</a></div>
        </div>
      </div>
      <div>
        <div class="section-title" style="margin-top:0">This month <small>${monthLabel(d.day.slice(0, 7))}</small></div>
        <div class="card"><table class="ledger">
          <tr><td>Snooker</td><td>${sm(d.month.snooker.total)}</td></tr>
          <tr><td>Tea</td><td>${sm(d.month.tea.total)}</td></tr>
          <tr class="total"><td>Total sales</td><td>${sm(d.month.all.total)}</td></tr>
        </table><a class="link" href="#/admin/money">See profit ›</a></div>
        ${d.low_stock.length ? `<div class="section-title">Running low</div><div class="card"><ul class="list">${d.low_stock.map((i) => `
          <li><span class="grow"><strong>${esc(i.name)}</strong> <span class="pill ${i.side}">${i.side}</span></span><span class="num danger" style="font-size:22px">${fmt(i.stock)} ${esc(i.unit)}</span></li>`).join('')}</ul></div>` : ''}
        <div class="section-title">Latest receipts <a class="link" href="#/admin/sales">All ›</a></div>
        <div class="card">${d.recent.length ? `<ul class="list">${d.recent.map((s) => saleRow(s, true, hide)).join('')}</ul>` : '<div class="empty">No sales yet today.</div>'}</div>
      </div>
    </div>`;
  // ONE refresh timer for Home. viewDashboard runs again on every refresh (and after the eye / a payment),
  // so adding a timer each time made them double every 30 s and flood the server (found 23 Oct).
  if (!S.timers.includes(S.homeTimer)) {
    S.homeTimer = setInterval(() => { if (onScreen() && !sheetOpen() && location.hash === '#/admin') viewDashboard({ light: true }); }, 30000);
    S.timers.push(S.homeTimer);
  }
  $('#eye', main).onclick = () => { store.set('sc_hide_sales', hide ? null : '1'); viewDashboard(); };
  $$('[data-pp]', main).forEach((li) => li.onclick = () => owedPersonSheet(groupOwed(d.pending)[Number(li.dataset.pp)], 'pending', viewDashboard));
  wireSaleRows(main, viewDashboard);
}

const ORDER_PATHS = ['/tea', '/tea/today', '/snooker', '/snooker/counter', '/snooker/today'];

function navHtml(role) {
  const path = location.hash.slice(1) || '/';
  return NAV[role].map(([p, label, icon]) => {
    const ordering = ORDER_PATHS.includes(path);
    const on = p === path || (role === 'admin' && p === '/admin/order' && ordering)
      || (role === 'admin' && p === '/admin/more' && !ordering && !NAV.admin.some(([q]) => q === path));
    const badge = p === '/admin/more' && S.flagged ? `<span class="badge" style="position:absolute;top:6px;left:calc(50% + 6px)">${S.flagged}</span>` : '';
    return `<a href="#${p}" class="${on ? 'on' : ''}" style="position:relative">${icon}<span>${label}</span>${badge}</a>`;
  }).join('');
}
const frameNavOnly = () => navHtml('admin');

// ── Admin: one receipt, edit, delete ───────────────────────────────────
function wireSaleRows(root, after) {
  $$('[data-sale]', root).forEach((li) => li.onclick = () => adminReceipt(Number(li.dataset.sale), after));
}

async function adminReceipt(id, after) {
  let r;
  try { r = await api('GET', `/api/sales/${id}`); } catch (e) { return toast(e.message, true); }
  const extra = `
    ${r.flagged ? `<div class="error-box" style="margin-top:14px">Staff reported: “${esc(r.flag_note)}”</div>` : ''}
    ${r.status !== 'deleted' ? `<button class="btn block" id="rename" style="margin-top:16px">Change name</button>
      <div class="grid2" style="margin-top:10px">
      <button class="btn" id="edit">Edit receipt</button><button class="btn red" id="del">Delete</button></div>
      ${r.flagged ? '<button class="btn block" id="keep" style="margin-top:10px">Nothing wrong — keep as is</button>' : ''}` : ''}`;
  const sh = showReceipt(r, { title: r.flagged ? 'Mistake reported' : 'Receipt', extra });
  $('#edit', sh)?.addEventListener('click', () => editSaleSheet(r, after));
  $('#rename', sh)?.addEventListener('click', () => renameSheet({
    current: r.customer, what: 'sale', id: r.id, note: `Receipt ${r.receipt_no}`,
    after: () => { after?.(); adminReceipt(id, after); },
  }));
  $('#keep', sh)?.addEventListener('click', (e) => busy(e.currentTarget, async () => {
    await api('POST', `/api/admin/sales/${r.id}/clear-flag`); closeSheet(); toast('Kept as is.'); await refreshFlagCount(); after?.();
  }));
  $('#del', sh)?.addEventListener('click', () => {
    const s2 = sheet(`
      <h2>Delete ${esc(r.receipt_no)}?</h2>
      <p class="muted" style="margin:0">${rs(r.total)} is taken out of the sales. Stock is put back. This is written in the activity log.</p>
      ${r.pay_for && r.status === 'ok' ? '<div class="error-box" style="margin-top:10px">This is a <strong>payment</strong>. Deleting it means the money was not paid: the bill it paid <strong>owes this amount again</strong>. To write the debt off instead, use Remove (discount) on the Pending page.</div>' : ''}
      ${!r.pay_for && r.status === 'ok' && r.udhaar >= 1 ? `<div class="error-box" style="margin-top:10px">This ${r.udhaar === 2 ? 'pending' : 'udhaar'} bill is <strong>paid</strong>. Deleting it removes the bill and its ${rs(r.total)} completely — it will <strong>not</strong> go back to ${r.udhaar === 2 ? 'pending' : 'udhaar'}.</div>` : ''}
      ${r.side === 'tea' && r.status === 'ok' && r.lines.some((l) => /^Pending bill/.test(l.detail || '')) ? '<div class="error-box" style="margin-top:10px">This paid a <strong>tea pending bill</strong>. Deleting it puts the cups <strong>back on that pending bill</strong>.</div>' : ''}
      <label class="field"><span>Why?</span><input class="input" id="why" maxlength="200" value="${esc(r.flag_note || '')}"></label>
      <div class="actions"><button class="btn red big block" id="yes">Delete receipt</button><button class="btn block" id="no">Keep it</button></div>`);
    $('#no', s2).onclick = () => adminReceipt(id, after);
    $('#yes', s2).onclick = (e) => busy(e.currentTarget, async () => {
      try { await api('POST', `/api/admin/sales/${r.id}/delete`, { reason: $('#why', s2).value }); closeSheet(); toast('Receipt deleted.'); await refreshFlagCount(); after?.(); } catch (err) { errBox(s2, err.message); }
    });
  });
}

async function editSaleSheet(r, after) {
  let items = [];
  try { items = (await api('GET', `/api/menu?side=${r.side}`)).items; } catch { /* edit existing lines only */ }
  const lines = r.lines.map((l) => ({ line_id: l.id, name: l.name, kind: l.kind, qty: l.qty, price: l.price, detail: l.detail }));
  const sh = sheet(`
    <h2>Edit ${esc(r.receipt_no)}</h2>
    ${r.flagged ? `<div class="error-box" style="margin:6px 0 0">Staff reported: “${esc(r.flag_note)}”</div>` : ''}
    <ul class="list" id="lines"></ul>
    ${items.length ? `<label class="field"><span>Add an item</span><select class="input" id="add"><option value="">Choose…</option>${items.map((i) => `<option value="${i.id}">${esc(i.name)} · ${rs(i.price)}</option>`).join('')}</select></label>` : ''}
    <label class="field"><span>Customer name</span><input class="input" id="cust" maxlength="60" value="${esc(r.customer)}"></label>
    <label class="field"><span>Payment</span></label>
    ${r.status === 'udhaar' ? `<div class="error-box" style="margin-top:0">On ${r.udhaar === 2 ? 'pending' : 'udhaar'}. When money comes, receive it on the Pending page.</div>` : paySeg(r.payment, true, r.side === 'snooker')}
    <div class="actions"><button class="btn primary big block" id="save"></button></div>`);
  const draw = () => {
    $('#lines', sh).innerHTML = lines.map((l, i) => `
      <li style="flex-wrap:wrap"><div class="grow"><strong>${esc(l.name)}</strong><div class="faint" style="font-size:13px">${esc(l.detail || '')}</div></div>
        ${l.kind === 'game'
          ? `<label style="width:120px"><span class="faint" style="font-size:12px">Amount (Rs)</span><input class="input" type="number" inputmode="decimal" min="0" data-amt="${i}" value="${l.qty * l.price}"></label>`
          : `${stepper(String(i), l.qty, 0, 999)}<span class="num money" style="width:64px;text-align:right;font-size:19px">${fmt(l.qty * l.price)}</span>`}
      </li>`).join('');
    wireSteppers($('#lines', sh), (i, v) => { lines[Number(i)].qty = v; draw(); });
    $$('[data-amt]', sh).forEach((inp) => inp.oninput = () => {
      const l = lines[Number(inp.dataset.amt)];
      l.qty = 1; l.price = Number(inp.value) || 0; total();
    });
    total();
  };
  const total = () => { $('#save', sh).textContent = `Save · ${rs(lines.reduce((s, l) => s + l.qty * l.price, 0))}`; };
  $('#add', sh)?.addEventListener('change', (e) => {
    const it = items.find((x) => x.id === Number(e.target.value));
    if (it) lines.push({ item_id: it.id, name: it.name, kind: 'item', qty: 1, price: it.price, detail: 'Added by admin' });
    e.target.value = '';
    draw();
  });
  segWire(sh, '#pay');
  draw();
  $('#save', sh).onclick = (e) => busy(e.currentTarget, async () => {
    const pay = r.status === 'udhaar' ? 'udhaar' : segVal(sh, '#pay');
    const amount = lines.reduce((s2, l) => s2 + l.qty * l.price, 0);
    if (r.status === 'ok' && isOwed(pay) && !(await confirmUdhaar(sh, $('#cust', sh).value, amount, pay))) return;
    try {
      const out = await api('PUT', `/api/admin/sales/${r.id}`, {
        customer: $('#cust', sh).value, payment: pay,
        lines: lines.map((l) => (l.line_id ? { line_id: l.line_id, qty: l.qty, ...(l.kind === 'game' ? { price: l.price } : {}) } : { item_id: l.item_id, qty: l.qty })),
      });
      await refreshFlagCount();
      after?.();
      showReceipt(out, { title: 'Receipt saved' });
    } catch (err) { errBox(sh, err.message); }
  });
}

// ── Admin: reports ──────────────────────────────────────────────────────
function rangeFor(period, anchor) {
  if (period === 'day') return { from: anchor, to: anchor, label: dayLabel(anchor, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) };
  if (period === 'week') {
    const dow = (new Date(`${anchor}T00:00:00Z`).getUTCDay() + 6) % 7;     // Monday = 0
    const from = addDays(anchor, -dow); const to = addDays(from, 6);
    return { from, to, label: `${dayLabel(from, { day: 'numeric', month: 'short' })} – ${dayLabel(to, { day: 'numeric', month: 'short', year: 'numeric' })}` };
  }
  const m = anchor.slice(0, 7);
  return { from: `${m}-01`, to: lastDay(m), label: monthLabel(m) };
}

function barChart(byDay, from, to, side) {
  const days = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  const val = (d, s) => byDay.filter((x) => x.day === d && (s ? x.side === s : true)).reduce((a, x) => a + x.total, 0);
  const max = Math.max(1, ...days.map((d) => val(d)));
  const showS = side !== 'tea'; const showT = side !== 'snooker';
  const maxShown = Math.max(1, ...days.map((d) => (showS ? val(d, 'snooker') : 0) + (showT ? val(d, 'tea') : 0)));
  return `
    <div class="bars">${days.map((d) => `<div class="bar" title="${dayLabel(d)}: ${rs(val(d))}">
      ${showS ? `<i class="s" style="height:${(val(d, 'snooker') / maxShown) * 100}%"></i>` : ''}
      ${showT ? `<i class="t" style="height:${(val(d, 'tea') / maxShown) * 100}%"></i>` : ''}</div>`).join('')}</div>
    <div class="bars-x">${days.map((d, i) => `<span>${days.length > 10 ? (i % 5 === 0 ? Number(d.slice(8)) : '') : dayLabel(d, { weekday: 'narrow' })}</span>`).join('')}</div>
    <div class="legend">${showS ? '<span><i style="background:var(--red)"></i>Snooker</span>' : ''}${showT ? '<span><i style="background:var(--brass)"></i>Tea</span>' : ''}<span class="faint">Best day ${rs(max)}</span></div>`;
}

async function viewReports() {
  const main = frame({ title: 'Reports', wide: true });
  const st = S.rep;
  if (!st.anchor) st.anchor = bizDay();
  const { from, to, label } = rangeFor(st.period, st.anchor);
  main.innerHTML = `
    <div class="seg" id="period">${['day', 'week', 'month'].map((p) => `<button data-v="${p}" class="${st.period === p ? 'on' : ''}">${p[0].toUpperCase() + p.slice(1)}</button>`).join('')}</div>
    <div class="row between" style="margin:14px 0 6px">
      <button class="btn small" id="prev" aria-label="Earlier">${I.left}</button>
      <strong style="text-align:center">${label}</strong>
      <button class="btn small" id="next" aria-label="Later" ${to >= todayPK() ? 'disabled' : ''}>${I.chev}</button>
    </div>
    <div class="chips" id="side" style="justify-content:center">${[['all', 'All'], ['snooker', 'Snooker'], ['tea', 'Tea']].map(([v, l]) => `<button class="chip${st.side === v ? ' on' : ''}" data-v="${v}">${l}</button>`).join('')}</div>
    <div id="body" style="margin-top:16px"><div class="empty">Loading…</div></div>`;
  segWire(main, '#period', (v) => { st.period = v; viewReports(); });
  segWire(main, '#side', (v) => { st.side = v; viewReports(); });
  const shift = (n) => {
    st.anchor = st.period === 'day' ? addDays(st.anchor, n) : st.period === 'week' ? addDays(st.anchor, 7 * n) : `${addMonths(st.anchor.slice(0, 7), n)}-01`;
    if (st.anchor > todayPK()) st.anchor = todayPK();
    viewReports();
  };
  $('#prev', main).onclick = () => shift(-1);
  $('#next', main).onclick = () => shift(1);

  let d;
  try { d = await api('GET', `/api/admin/report?from=${from}&to=${to}`); } catch (e) { return fail($('#body', main), e); }
  const side = st.side;
  const t = d.totals[side];
  const items = d.items.filter((i) => side === 'all' || i.side === side);
  const body = $('#body', main);
  body.innerHTML = `
    <div class="grid-auto">
      <div>
        <div class="card figure hero">
          <div class="label">${side === 'all' ? 'Total sales' : side === 'tea' ? 'Tea sales' : 'Snooker sales'}</div>
          <div class="value">${rs(t.total)}</div>
          <div class="split"><span>Cash <b>${rs(t.cash)}</b></span><span>Online <b>${rs(t.online)}</b></span><span><b>${t.receipts}</b> receipts</span></div>
        </div>
        ${side === 'all' ? `<div class="grid2" style="margin-top:12px">${sideBlock(d.totals.snooker, 'Snooker')}${sideBlock(d.totals.tea, 'Tea')}</div>` : ''}
        <div class="card" style="margin-top:12px"><table class="ledger">
          <tr><td>Sales</td><td>${rs(t.total)}</td></tr>
          <tr class="minus"><td>Cost of items sold<span class="detail">Cups, drinks, cigarettes at your cost</span></td><td>− ${fmt(t.cost)}</td></tr>
          <tr class="total"><td>Gross profit</td><td>${rs(t.total - t.cost)}</td></tr>
        </table><div class="hint">Before rent and bills. <a href="#/admin/money">See full profit ›</a></div></div>
        ${st.period !== 'day' ? `<div class="section-title">Day by day</div><div class="card">${barChart(d.by_day, from, to, side)}</div>` : ''}
        ${side !== 'tea' ? `
          <div class="section-title">Snooker games</div>
          <div class="card">${d.games.length ? `<table class="data"><tr><th>Game</th><th class="r">Games</th><th class="r">Rs</th></tr>
            ${d.games.map((g) => `<tr><td>${esc(g.name)}</td><td class="r">${g.games}</td><td class="r">${fmt(g.amount)}</td></tr>`).join('')}</table>` : '<div class="empty">No games.</div>'}
            ${d.tables.length ? `<table class="data" style="margin-top:14px"><tr><th>Table</th><th class="r">Games</th><th class="r">Rs</th></tr>
            ${d.tables.map((x) => `<tr><td>${esc(x.table_name)}</td><td class="r">${x.games}</td><td class="r">${fmt(x.amount)}</td></tr>`).join('')}</table>` : ''}
          </div>` : ''}
      </div>
      <div>
        <div class="section-title" ${st.period === 'day' ? 'style="margin-top:0"' : ''}>Items sold</div>
        <div class="card">${items.length ? `<table class="data"><tr><th>Item</th><th class="r">Qty</th><th class="r">Sales</th><th class="r">Profit</th></tr>
          ${items.map((i) => `<tr><td>${esc(i.name)}${side === 'all' ? ` <span class="pill ${i.side}">${i.side}</span>` : ''}</td><td class="r">${fmt(i.qty)}</td><td class="r">${fmt(i.amount)}</td><td class="r">${fmt(i.amount - i.cost)}</td></tr>`).join('')}</table>` : '<div class="empty">No items sold.</div>'}</div>
        <div class="section-title">By staff</div>
        <div class="card">${d.staff.filter((s) => side === 'all' || s.side === side).length ? `<table class="data"><tr><th>Name</th><th>Counter</th><th class="r">Receipts</th><th class="r">Rs</th></tr>
          ${d.staff.filter((s) => side === 'all' || s.side === side).map((s) => `<tr><td>${esc(s.name)}</td><td><span class="pill ${s.side}">${s.side}</span></td><td class="r">${s.receipts}</td><td class="r">${fmt(s.total)}</td></tr>`).join('')}</table>` : '<div class="empty">No sales.</div>'}</div>
        ${side !== 'tea' && d.cancelled.length ? `<div class="section-title">Cancelled games <small>no money taken</small></div>
          <div class="card"><ul class="list">${d.cancelled.map((c) => `<li><span class="grow"><strong>${esc(c.table_name)}</strong> · ${esc(c.game_name)} · ${esc(c.customer)}<br>
            <span class="muted" style="font-size:14px">${timeOf(c.started_at)} · by ${esc(c.staff_name || '')}</span></span></li>`).join('')}</ul>
            <a class="link" href="#/admin/activity">Reasons are in the activity log ›</a></div>` : ''}
        <a class="btn block" style="margin-top:18px" href="#/admin/sales" id="seeAll">${I.receipt} See every receipt in this period</a>
        ${d.deleted ? `<div class="hint" style="text-align:center">${d.deleted} deleted receipt${d.deleted > 1 ? 's' : ''} in this period (not counted).</div>` : ''}
      </div>
    </div>`;
  $('#seeAll', body).onclick = () => { S.salesQ = { mode: 'all', from, to, side: side === 'all' ? '' : side }; };
}

// ── Admin: profit & expenses ───────────────────────────────────────────
const EXP_CATS = ['Rent', 'Electricity', 'Gas', 'Salary', 'Water', 'Internet', 'Repairs', 'Cleaning', 'Table cloth & cues', 'Other'];

async function viewMoney() {
  const main = frame({ title: 'Profit', wide: true });
  const m = S.month;
  main.innerHTML = `
    <div class="row between" style="margin-bottom:12px">
      <button class="btn small" id="prev" aria-label="Earlier month">${I.left}</button>
      <strong style="font-size:18px">${monthLabel(m)}</strong>
      <button class="btn small" id="next" aria-label="Later month" ${m >= todayPK().slice(0, 7) ? 'disabled' : ''}>${I.chev}</button>
    </div><div id="body"><div class="empty">Loading…</div></div>`;
  $('#prev', main).onclick = () => { S.month = addMonths(m, -1); viewMoney(); };
  $('#next', main).onclick = () => { S.month = addMonths(m, 1); viewMoney(); };
  let p, ex, yr;
  try {
    [p, ex, yr] = await Promise.all([
      api('GET', `/api/admin/profit?month=${m}`), api('GET', `/api/admin/expenses?month=${m}`), api('GET', `/api/admin/profit/year?year=${m.slice(0, 4)}`),
    ]);
  } catch (e) { return fail($('#body', main), e); }
  const val = (n) => `<div class="value${n < 0 ? ' neg' : ''}">${n < 0 ? '− ' : ''}${rs(Math.abs(n))}</div>`;
  const ledger = (s, name) => `
    <div class="card"><div class="row between"><strong style="font-family:var(--display);font-size:22px;text-transform:uppercase;letter-spacing:.04em">${name}</strong><span class="pill">${s.receipts} receipts</span></div>
    <table class="ledger" style="margin-top:6px">
      <tr><td>Sales<span class="detail">Cash ${fmt(s.cash)} · Online ${fmt(s.online)}</span></td><td>${fmt(s.sales)}</td></tr>
      <tr class="minus"><td>Cost of items sold<span class="detail">Your cost per cup / item × what was sold</span></td><td>− ${fmt(s.goods_cost)}</td></tr>
      ${s.expense_list.map((e) => `<tr class="minus"><td>${esc(e.category)}</td><td>− ${fmt(e.amount)}</td></tr>`).join('')}
      <tr class="total"><td>Profit</td><td style="${s.profit < 0 ? 'color:var(--red)' : ''}">${s.profit < 0 ? '− ' : ''}${rs(Math.abs(s.profit))}</td></tr>
    </table>
    ${s.stock_bought ? `<div class="hint">Stock bought this month: ${rs(s.stock_bought)}. Shown for your record; profit already counts the cost of each item sold.</div>` : ''}</div>`;
  const maxY = Math.max(1, ...yr.months.map((x) => Math.abs(x.all)));
  $('#body', main).innerHTML = `
    <div class="card figure hero"><div class="label">Total profit · snooker + tea</div>${val(p.all.profit)}
      <div class="split"><span>Sales <b>${rs(p.all.sales)}</b></span><span>Costs <b>${rs(p.all.goods_cost + p.all.expenses)}</b></span>${p.all.defaulter_received ? `<span>Defaulter money <b>+ ${rs(p.all.defaulter_received)}</b></span>` : ''}</div>
      ${p.all.defaulter_received ? `<div class="hint" style="margin-top:6px">Includes ${rs(p.all.defaulter_received)} received from club defaulters (${p.all.defaulter_payments} payment${p.all.defaulter_payments > 1 ? 's' : ''}). Not in sales or daily sales.</div>` : ''}</div>
    <div class="grid2" style="margin-top:12px">
      <div class="card figure"><div class="label">Snooker profit</div>${val(p.snooker.profit)}</div>
      <div class="card figure"><div class="label">Tea profit</div>${val(p.tea.profit)}</div>
    </div>
    <div class="grid-auto" style="margin-top:12px">${ledger(p.snooker, 'Snooker')}${ledger(p.tea, 'Tea')}</div>
    <div class="section-title">Bills & expenses <button class="btn small primary" id="addExp">+ Add expense</button></div>
    <div class="card">${ex.expenses.length ? `<ul class="list">${ex.expenses.map((e) => `
      <li class="tap" data-exp="${e.id}"><div class="grow"><div class="row" style="gap:8px"><strong>${esc(e.category)}</strong><span class="pill ${e.side}">${e.side}</span>${e.fixed_id ? '<span class="pill chalk">Every month</span>' : ''}</div>
        <div class="muted" style="font-size:14px">${esc(e.note || '')}${e.fixed_id ? '' : ` · paid ${dayLabel(e.day, { day: 'numeric', month: 'short' })}`}</div></div>
        <span class="num" style="font-size:21px">${fmt(e.amount)}</span></li>`).join('')}</ul>` : '<div class="empty">No bills added for this month.</div>'}</div>
    ${yr.months.length > 1 ? `<div class="section-title">${m.slice(0, 4)} month by month</div>
      <div class="card"><table class="data"><tr><th>Month</th><th class="r">Snooker</th><th class="r">Tea</th><th class="r">Profit</th></tr>
      ${yr.months.map((x) => `<tr><td>${monthLabel(x.month).split(' ')[0]}</td><td class="r">${fmt(x.snooker)}</td><td class="r">${fmt(x.tea)}</td>
        <td class="r" style="${x.all < 0 ? 'color:var(--red)' : 'color:var(--brass)'}">${fmt(x.all)}<div style="height:4px;margin-top:3px;border-radius:2px;background:${x.all < 0 ? 'var(--red)' : 'var(--brass)'};width:${(Math.abs(x.all) / maxY) * 100}%;margin-left:auto"></div></td></tr>`).join('')}
      </table></div>` : ''}
    <div class="hint" style="margin-top:14px">Rent is not added by itself. When you pay it, tap + Add expense → Rent.</div>`;
  $('#addExp', main).onclick = () => expenseSheet(null, ex.categories, m);
  $$('[data-exp]', main).forEach((li) => li.onclick = () => expenseSheet(ex.expenses.find((e) => e.id === Number(li.dataset.exp)), ex.categories, m));
}

function expenseSheet(e, known, month) {
  const cats = [...new Set([...EXP_CATS, ...known])];
  if (e?.fixed_id) {
    const sh = sheet(`
      <h2>${esc(e.note)}</h2><p class="muted" style="margin:0">${monthLabel(e.month)} · added automatically every month</p>
      <label class="field"><span>Amount for this month (Rs)</span><input class="input" type="number" inputmode="decimal" id="amt" value="${e.amount}"></label>
      <div class="actions"><button class="btn primary big block" id="save">Save</button></div>`);
    $('#save', sh).onclick = (ev) => busy(ev.currentTarget, async () => {
      try { await api('PUT', `/api/admin/expenses/${e.id}`, { amount: $('#amt', sh).value, note: e.note }); closeSheet(); toast('Saved.'); viewMoney(); } catch (err) { errBox(sh, err.message); }
    });
    return;
  }
  const sh = sheet(`
    <h2>${e ? 'Edit expense' : 'Add expense'}</h2>
    <label class="field"><span>Which side pays?</span></label>
    <div class="seg" id="side"><button type="button" data-v="snooker" class="${e?.side !== 'tea' ? 'on' : ''}">Snooker</button><button type="button" data-v="tea" class="${e?.side === 'tea' ? 'on' : ''}">Tea</button></div>
    <label class="field"><span>What for?</span></label>
    <div class="chips" id="cat">${cats.map((c) => `<button type="button" class="chip${e?.category === c ? ' on' : ''}" data-v="${esc(c)}">${esc(c)}</button>`).join('')}</div>
    <label class="field"><span>Amount (Rs)</span><input class="input" type="number" inputmode="decimal" id="amt" value="${e?.amount ?? ''}"></label>
    <div class="grid2">
      <label class="field"><span>Bill for month</span><input class="input" type="month" id="month" value="${e?.month ?? month}"></label>
      <label class="field"><span>Date paid</span><input class="input" type="date" id="day" value="${e?.day ?? todayPK()}"></label>
    </div>
    <label class="field"><span>Note (optional)</span><input class="input" id="note" maxlength="200" value="${esc(e?.note ?? '')}" placeholder="e.g. WAPDA bill September"></label>
    <div class="actions"><button class="btn primary big block" id="save">${e ? 'Save changes' : 'Add expense'}</button>${e ? '<button class="btn red block" id="del">Delete expense</button>' : ''}</div>`);
  segWire(sh, '#side'); segWire(sh, '#cat');
  $('#save', sh).onclick = (ev) => busy(ev.currentTarget, async () => {
    const body = { side: segVal(sh, '#side'), category: segVal(sh, '#cat'), amount: $('#amt', sh).value, month: $('#month', sh).value, day: $('#day', sh).value, note: $('#note', sh).value };
    try {
      await api(e ? 'PUT' : 'POST', e ? `/api/admin/expenses/${e.id}` : '/api/admin/expenses', body);
      closeSheet(); toast(e ? 'Saved.' : 'Expense added.'); viewMoney();
    } catch (err) { errBox(sh, err.message); }
  });
  $('#del', sh)?.addEventListener('click', (ev) => busy(ev.currentTarget, async () => {
    if (!confirm('Delete this expense?')) return;
    await api('DELETE', `/api/admin/expenses/${e.id}`); closeSheet(); toast('Expense deleted.'); viewMoney();
  }));
}

// ── Admin: stock ────────────────────────────────────────────────────────
// Stock of a pack whose singles are also sold, e.g. "9 packs + 17 cigarettes".
function packsText(qty, unit, per, looseName) {
  const units = Math.round(Math.abs(qty) * per);
  const packs = Math.floor(units / per);
  const loose = units % per;
  const sign = qty < 0 ? '−' : '';
  const parts = [];
  if (packs || !loose) parts.push(`${packs} ${unit}${packs === 1 ? '' : 's'}`);
  if (loose) parts.push(`${loose} ${looseName}`);
  return sign + parts.join(' + ');
}
function linkInfo(item, all) {
  const child = all.find((c) => c.stock_from === item.id && c.active);
  if (!child) return null;
  return { per: child.per_pack, child, loose: /cigarette/i.test(child.name) ? 'cigarettes' : 'loose' };
}
const stockText = (i, all) => {
  const l = linkInfo(i, all);
  return l ? packsText(i.stock, i.unit, l.per, l.loose) : `${fmt(i.stock)} ${i.unit}`;
};

async function viewStock() {
  const main = frame({ title: 'Stock', sub: 'What you have, what you bought, what was used', wide: true });
  let items;
  try { items = (await api('GET', '/api/admin/items')).items.filter((i) => i.active); } catch (e) { return fail(main, e); }
  S.itemsCache = items;
  const counted = items.filter((i) => i.track_stock);
  const notCounted = items.filter((i) => !i.track_stock && !i.stock_from);
  const group = (side) => counted.filter((i) => i.side === side);
  const rows = (list) => list.length ? `<ul class="list">${list.map((i) => `
    <li class="tap" data-item="${i.id}"><div class="grow"><strong>${esc(i.name)}</strong> ${i.kind === 'stock' ? '<span class="pill off">raw</span>' : ''}
      <div class="faint" style="font-size:13px">${i.cost ? `Cost ${rs(i.cost)} / ${esc(i.unit)}` : 'No cost set'}${i.low_alert ? ` · alert at ${fmt(i.low_alert)}` : ''}${linkInfo(i, items) ? ` · singles: ${esc(linkInfo(i, items).child.name)}, ${linkInfo(i, items).per} in one` : ''}</div></div>
      <span class="num ${i.stock <= i.low_alert ? 'danger' : ''}" style="font-size:22px;font-weight:800;text-align:right">${esc(stockText(i, items))}</span></li>`).join('')}</ul>`
    : '<div class="empty">Nothing counted here yet.</div>';
  main.innerHTML = `
    <div class="row" style="gap:10px;flex-wrap:wrap"><button class="btn primary" id="add">+ Add stock item</button><a class="btn" href="#/admin/items">${I.tag} Items & prices</a></div>
    <div class="grid-auto" style="margin-top:6px">
      <div><div class="section-title">Snooker side</div><div class="card">${rows(group('snooker'))}</div></div>
      <div><div class="section-title">Tea side</div><div class="card">${rows(group('tea'))}</div></div>
    </div>
    ${notCounted.length ? `<div class="hint" style="margin-top:14px">Not counting stock for: ${notCounted.map((i) => esc(i.name)).join(', ')}. Turn on "Count stock" in Items & prices to track them.</div>` : ''}
    <div class="section-title">Recent stock changes</div><div class="card" id="moves"><div class="empty">Loading…</div></div>`;
  $('#add', main).onclick = () => itemSheet(null, viewStock, { kind: 'stock' });
  $$('[data-item]', main).forEach((li) => li.onclick = () => stockSheet(items.find((i) => i.id === Number(li.dataset.item))));
  try {
    const { moves } = await api('GET', '/api/admin/stock/moves?hide_sales=1');
    $('#moves', main).innerHTML = moves.length ? movesList(moves, true) : '<div class="empty">No purchases or changes yet.</div>';
  } catch (e) { fail($('#moves', main), e); }
}

const MOVE_LABEL = { purchase: 'Bought', used: 'Used', sale: 'Sold', adjust: 'Adjusted' };
const movesList = (moves, withName, all = S.itemsCache || []) => `<ul class="list">${moves.map((m) => `
  <li><div class="grow"><strong>${withName ? `${esc(m.item_name)} · ` : ''}${MOVE_LABEL[m.kind]}</strong>
    <div class="faint" style="font-size:13px">${dayLabel(m.day, { day: 'numeric', month: 'short' })} ${timeOf(m.created_at)} · ${esc(m.user_name || '')}${m.note ? ` · ${esc(m.note)}` : ''}</div></div>
    ${m.total_cost ? `<span class="num money" style="font-size:18px">${rs(m.total_cost)}</span>` : ''}
    <span class="num" style="font-size:20px;font-weight:800;min-width:56px;text-align:right">${m.qty > 0 ? '+' : ''}${moveQty(m, all)}</span></li>`).join('')}</ul>`;
function moveQty(m, all) {
  const l = linkInfo({ id: m.item_id }, all);
  return l && !Number.isInteger(m.qty) ? packsText(m.qty, m.unit, l.per, l.loose) : fmt(m.qty);
}

function stockSheet(item) {
  const sh = sheet(`
    <h2>${esc(item.name)}</h2>
    <p class="muted" style="margin:0">In stock now: <strong class="num" style="font-size:22px;color:var(--ivory)">${esc(stockText(item, S.itemsCache || []))}</strong></p>
    <div class="seg" id="kind" style="margin-top:14px"><button data-v="purchase" class="on">Bought</button><button data-v="used">Used</button><button data-v="count">Count</button></div>
    <label class="field"><span id="qtyLabel">How much did you buy? (${esc(item.unit)})</span><input class="input" type="number" inputmode="decimal" id="qty"></label>
    <label class="field" id="costF"><span>Total paid (Rs)</span><input class="input" type="number" inputmode="decimal" id="cost"></label>
    ${item.kind === 'sale' ? `<label class="check" id="unitF"><input type="checkbox" id="unit" checked> Update my cost per ${esc(item.unit)} from this purchase</label>` : ''}
    <label class="field"><span>Note (optional)</span><input class="input" id="note" maxlength="200" placeholder="e.g. From Gujrat wholesale"></label>
    <div class="actions"><button class="btn primary big block" id="save">Save</button><button class="btn block" id="edit">Edit item, price & cost</button></div>
    <div class="section-title">History</div><div id="hist"><div class="empty">Loading…</div></div>`);
  const labels = { purchase: `How much did you buy? (${item.unit})`, used: `How much was used or wasted? (${item.unit})`, count: `How much is there now? Count it (${item.unit})` };
  segWire(sh, '#kind', (v) => {
    $('#qtyLabel', sh).textContent = labels[v];
    $('#costF', sh).classList.toggle('hidden', v !== 'purchase');
    $('#unitF', sh)?.classList.toggle('hidden', v !== 'purchase');
  });
  $('#edit', sh).onclick = () => itemSheet(item, viewStock);
  $('#save', sh).onclick = (e) => busy(e.currentTarget, async () => {
    try {
      await api('POST', '/api/admin/stock', {
        item_id: item.id, kind: segVal(sh, '#kind'), qty: $('#qty', sh).value, total_cost: $('#cost', sh).value || 0,
        note: $('#note', sh).value, set_unit_cost: $('#unit', sh)?.checked,
      });
      closeSheet(); toast('Stock saved.'); viewStock();
    } catch (err) { errBox(sh, err.message); }
  });
  api('GET', `/api/admin/stock/moves?item_id=${item.id}`).then(({ moves }) => {
    $('#hist', sh).innerHTML = moves.length ? movesList(moves, false) : '<div class="empty">No history yet.</div>';
  }).catch(() => { $('#hist', sh).innerHTML = ''; });
}

// ── Admin: items & prices ──────────────────────────────────────────────
async function viewItems() {
  const main = frame({ title: 'Items & prices', back: '/admin/more', wide: true });
  let items;
  try { items = (await api('GET', '/api/admin/items')).items; } catch (e) { return fail(main, e); }
  S.itemsCache = items;
  const groups = [['Tea counter', (i) => i.side === 'tea' && i.kind === 'sale'], ['Snooker counter', (i) => i.side === 'snooker' && i.kind === 'sale'], ['Raw stock (not sold)', (i) => i.kind === 'stock']];
  main.innerHTML = `
    <button class="btn primary" id="add">+ Add item</button>
    <div class="grid-auto">${groups.map(([name, fn]) => {
      const list = items.filter(fn);
      return `<div><div class="section-title">${name}</div><div class="card">${list.length ? `<ul class="list">${list.map((i) => `
        <li class="tap" data-item="${i.id}" style="${i.active ? '' : 'opacity:.5'}"><div class="grow"><strong>${esc(i.name)}</strong>${i.active ? '' : ' <span class="pill off">hidden</span>'}${i.kind === 'stock' ? ` <span class="pill ${i.side}">${i.side}</span>` : ''}
          <div class="faint" style="font-size:13px">${i.kind === 'sale' ? `Cost ${i.cost ? rs(i.cost) : '— not set'}${i.cost ? ` · profit ${rs(i.price - i.cost)} each` : ''}` : `Cost ${rs(i.cost)} / ${esc(i.unit)}`}${i.track_stock ? ` · ${esc(stockText(i, items))} in stock` : ''}${i.stock_from ? ` · stock from ${esc(items.find((p) => p.id === i.stock_from)?.name || '')}` : ''}</div></div>
          ${i.kind === 'sale' ? `<span class="num money" style="font-size:22px">${fmt(i.price)}</span>` : ''}</li>`).join('')}</ul>`
        : `<div class="empty">${name === 'Tea counter' ? 'Add tea, doodh patti, paratha…' : name === 'Snooker counter' ? 'Add cigarette packs, Velo, cold drinks…' : 'Milk, sugar, tea leaves — anything you buy but don\'t sell directly.'}</div>`}</div></div>`;
    }).join('')}</div>`;
  $('#add', main).onclick = () => itemSheet(null, viewItems);
  $$('[data-item]', main).forEach((li) => li.onclick = () => itemSheet(items.find((i) => i.id === Number(li.dataset.item)), viewItems));
}

function itemSheet(item, after, preset = {}) {
  const it = item || { side: 'tea', kind: preset.kind || 'sale', unit: preset.kind === 'stock' ? 'kg' : 'cup', price: '', cost: '', track_stock: 0, low_alert: 0, sort: 0, active: 1 };
  const units = ['cup', 'pc', 'pack', 'bottle', 'can', 'kg', 'litre', 'packet', 'dozen'];
  const sh = sheet(`
    <h2>${item ? 'Edit item' : 'New item'}</h2>
    <label class="field"><span>Name</span><input class="input" id="name" maxlength="60" value="${esc(it.name || '')}" placeholder="e.g. Doodh patti"></label>
    <label class="field"><span>Counter</span></label>
    <div class="seg" id="side"><button type="button" data-v="tea" class="${it.side === 'tea' ? 'on' : ''}">Tea</button><button type="button" data-v="snooker" class="${it.side === 'snooker' ? 'on' : ''}">Snooker</button></div>
    <label class="field"><span>Type</span></label>
    <div class="seg" id="kind"><button type="button" data-v="sale" class="${it.kind === 'sale' ? 'on' : ''}">Sold on counter</button><button type="button" data-v="stock" class="${it.kind === 'stock' ? 'on' : ''}">Raw stock only</button></div>
    <div class="grid2">
      <label class="field" id="priceF"><span>Selling price (Rs)</span><input class="input" type="number" inputmode="decimal" id="price" value="${it.price}"></label>
      <label class="field"><span id="costL">Your cost for one (Rs)</span><input class="input" type="number" inputmode="decimal" id="cost" value="${it.cost}"></label>
    </div>
    <div class="hint" id="costHint">e.g. the cost of making one cup — milk, sugar, tea, gas. Used to work out profit.</div>
    <label class="field"><span>Unit</span></label>
    <div class="chips" id="unit">${[...new Set([...units, it.unit])].map((u) => `<button type="button" class="chip${u === it.unit ? ' on' : ''}" data-v="${esc(u)}">${esc(u)}</button>`).join('')}</div>
    <div id="linkF">
      <label class="field"><span>Stock comes from</span><select class="input" id="from">
        <option value="0">Its own stock</option>
        ${(S.itemsCache || []).filter((p) => p.id !== it.id && !p.stock_from && p.kind === 'sale' && p.active).map((p) => `<option value="${p.id}" ${it.stock_from === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
      </select></label>
      <label class="field" id="perF"><span>How many in one pack</span><input class="input" type="number" inputmode="numeric" id="per" value="${it.per_pack || 20}"></label>
      <div class="hint" id="perHint">For single cigarettes: selling 1 takes 1 out of the pack's 20.</div>
    </div>
    <label class="check" id="trackF"><input type="checkbox" id="track" ${it.track_stock || it.kind === 'stock' ? 'checked' : ''}> Count stock for this item</label>
    <div class="grid2" id="stockF">
      ${item ? '' : '<label class="field"><span>Stock now</span><input class="input" type="number" inputmode="decimal" id="stock" value="0"></label>'}
      <label class="field"><span>Warn me when below</span><input class="input" type="number" inputmode="decimal" id="low" value="${it.low_alert || 0}"></label>
    </div>
    <label class="field"><span>Order on screen (small numbers first)</span><input class="input" type="number" id="sort" value="${it.sort || 0}"></label>
    ${item ? `<label class="check"><input type="checkbox" id="active" ${it.active ? 'checked' : ''}> Show this item (untick to hide it)</label>` : ''}
    <div class="actions"><button class="btn primary big block" id="save">${item ? 'Save changes' : 'Add item'}</button></div>`);
  const sync = () => {
    const sale = segVal(sh, '#kind') === 'sale';
    $('#priceF', sh).classList.toggle('hidden', !sale);
    $('#costL', sh).textContent = sale ? 'Your cost for one (Rs)' : 'Cost per unit (Rs)';
    $('#costHint', sh).classList.toggle('hidden', !sale);
    if (!sale) { $('#track', sh).checked = true; $('#from', sh).value = '0'; }
    $('#track', sh).disabled = !sale;
    const linked = sale && $('#from', sh).value !== '0';
    $('#linkF', sh).classList.toggle('hidden', !sale);
    $('#perF', sh).classList.toggle('hidden', !linked);
    $('#perHint', sh).classList.toggle('hidden', !linked);
    $('#trackF', sh).classList.toggle('hidden', linked);
    $('#stockF', sh).classList.toggle('hidden', linked || !$('#track', sh).checked);
  };
  segWire(sh, '#side'); segWire(sh, '#kind', sync); segWire(sh, '#unit');
  $('#track', sh).onchange = sync;
  $('#from', sh).onchange = sync;
  sync();
  $('#save', sh).onclick = (e) => busy(e.currentTarget, async () => {
    const body = {
      name: $('#name', sh).value, side: segVal(sh, '#side'), kind: segVal(sh, '#kind'), price: $('#price', sh).value || 0,
      cost: $('#cost', sh).value || 0, unit: segVal(sh, '#unit'), track_stock: $('#track', sh).checked, low_alert: $('#low', sh).value || 0,
      sort: $('#sort', sh).value || 0,
    };
    if (!item) body.stock = $('#stock', sh)?.value || 0;
    if (item) body.active = $('#active', sh).checked;
    body.stock_from = body.kind === 'sale' ? Number($('#from', sh).value) : 0;
    body.per_pack = Number($('#per', sh).value) || 20;
    if (body.stock_from) { body.track_stock = false; body.stock = 0; }
    try {
      await api(item ? 'PUT' : 'POST', item ? `/api/admin/items/${item.id}` : '/api/admin/items', body);
      closeSheet(); toast(item ? 'Saved.' : 'Item added.'); after();
    } catch (err) { errBox(sh, err.message); }
  });
}

// ── Admin: games & tables ──────────────────────────────────────────────
async function viewGames() {
  const main = frame({ title: 'Games & tables', back: '/admin/more', wide: true });
  let d;
  try { d = await api('GET', '/api/admin/games'); } catch (e) { return fail(main, e); }
  main.innerHTML = `
    <div class="grid-auto">
      <div><div class="section-title">Game prices <button class="btn small primary" id="addG">+ Add</button></div>
        <div class="card"><ul class="list">${d.game_types.map((g) => `
          <li class="tap" data-g="${g.id}" style="${g.active ? '' : 'opacity:.5'}"><span class="grow"><strong>${esc(g.name)}</strong>${g.active ? '' : ' <span class="pill off">hidden</span>'}<br><span class="muted" style="font-size:14px">${MODE_LABEL[g.mode] || 'time game (switched off)'}</span></span>
            <span class="num money" style="font-size:24px">${fmt(g.price)}</span></li>`).join('')}</ul></div></div>
      <div><div class="section-title">Tables <button class="btn small" id="addT">+ Add table</button></div>
        <div class="card"><ul class="list">${d.tables.map((t) => `
          <li class="tap" data-t="${t.id}" style="${t.active ? '' : 'opacity:.5'}"><span class="grow"><strong>${esc(t.name)}</strong></span>${t.active ? '' : '<span class="pill off">hidden</span>'}${I.chev.replace('<svg', '<svg style="width:18px;color:var(--ivory-3)"')}</li>`).join('')}</ul></div></div>
    </div>`;
  const gameSheet = (g) => {
    const sh = sheet(`
      <h2>${g ? 'Edit game' : 'New game'}</h2>
      <label class="field"><span>Name</span><input class="input" id="name" maxlength="60" value="${esc(g?.name || '')}"></label>
      <label class="field"><span>How it is charged</span></label>
      <div class="seg" id="mode">${Object.entries(MODE_LABEL).map(([k, l]) => `<button type="button" data-v="${k}" class="${(g?.mode || 'fixed') === k ? 'on' : ''}">${l[0].toUpperCase() + l.slice(1)}</button>`).join('')}</div>
      <label class="field"><span>Price (Rs)</span><input class="input" type="number" inputmode="decimal" id="price" value="${g?.price ?? ''}"></label>
      <label class="field"><span>Order on screen</span><input class="input" type="number" id="sort" value="${g?.sort ?? 0}"></label>
      ${g ? `<label class="check"><input type="checkbox" id="active" ${g.active ? 'checked' : ''}> Show this game</label>` : ''}
      <div class="hint">Games already running keep the price they started with.</div>
      <div class="actions"><button class="btn primary big block" id="save">Save</button></div>`);
    segWire(sh, '#mode');
    $('#save', sh).onclick = (e) => busy(e.currentTarget, async () => {
      try {
        await api(g ? 'PUT' : 'POST', g ? `/api/admin/games/${g.id}` : '/api/admin/games', {
          name: $('#name', sh).value, mode: segVal(sh, '#mode'), price: $('#price', sh).value, sort: $('#sort', sh).value, active: g ? $('#active', sh).checked : true,
        });
        closeSheet(); toast('Saved.'); viewGames();
      } catch (err) { errBox(sh, err.message); }
    });
  };
  const tableSheet = (t) => {
    const sh = sheet(`
      <h2>${t ? 'Edit table' : 'New table'}</h2>
      <label class="field"><span>Name</span><input class="input" id="name" maxlength="30" value="${esc(t?.name || `Table ${d.tables.length + 1}`)}"></label>
      ${t ? `<label class="check"><input type="checkbox" id="active" ${t.active ? 'checked' : ''}> Show this table</label>` : ''}
      <div class="actions"><button class="btn primary big block" id="save">Save</button></div>`);
    $('#save', sh).onclick = (e) => busy(e.currentTarget, async () => {
      try {
        await api(t ? 'PUT' : 'POST', t ? `/api/admin/tables/${t.id}` : '/api/admin/tables', { name: $('#name', sh).value, active: t ? $('#active', sh).checked : true });
        closeSheet(); toast('Saved.'); viewGames();
      } catch (err) { errBox(sh, err.message); }
    });
  };
  $('#addG', main).onclick = () => gameSheet(null);
  $('#addT', main).onclick = () => tableSheet(null);
  $$('[data-g]', main).forEach((li) => li.onclick = () => gameSheet(d.game_types.find((g) => g.id === Number(li.dataset.g))));
  $$('[data-t]', main).forEach((li) => li.onclick = () => tableSheet(d.tables.find((t) => t.id === Number(li.dataset.t))));
}

// ── Admin: rent ─────────────────────────────────────────────────────────
async function viewSales() {
  const main = frame({ title: 'Receipts', back: '/admin/more', wide: true });
  await refreshFlagCount();
  if (!S.salesQ) S.salesQ = { mode: S.flagged ? 'flagged' : 'all', from: bizDay(), to: bizDay(), side: '' };
  const q = S.salesQ;
  main.innerHTML = `
    <div class="seg" id="mode">
      <button data-v="flagged" class="${q.mode === 'flagged' ? 'on' : ''}">Mistakes${S.flagged ? ` (${S.flagged})` : ''}</button>
      <button data-v="all" class="${q.mode === 'all' ? 'on' : ''}">All receipts</button>
      <button data-v="deleted" class="${q.mode === 'deleted' ? 'on' : ''}">Deleted</button>
    </div>
    ${q.mode !== 'flagged' ? `<div class="grid2"><label class="field"><span>From</span><input class="input" type="date" id="from" value="${q.from}" max="${todayPK()}"></label>
      <label class="field"><span>To</span><input class="input" type="date" id="to" value="${q.to}" max="${todayPK()}"></label></div>` : ''}
    <div class="chips" id="side" style="margin-top:12px">${[['', 'Both'], ['snooker', 'Snooker'], ['tea', 'Tea']].map(([v, l]) => `<button class="chip${q.side === v ? ' on' : ''}" data-v="${v}">${l}</button>`).join('')}</div>
    <div class="card" id="list" style="margin-top:14px"><div class="empty">Loading…</div></div>`;
  segWire(main, '#mode', (v) => { q.mode = v; viewSales(); });
  segWire(main, '#side', (v) => { q.side = v; viewSales(); });
  $('#from', main)?.addEventListener('change', (e) => { q.from = e.target.value; if (q.to < q.from) q.to = q.from; viewSales(); });
  $('#to', main)?.addEventListener('change', (e) => { q.to = e.target.value; if (q.from > q.to) q.from = q.to; viewSales(); });
  const params = new URLSearchParams(q.mode === 'flagged' ? { flagged: '1' } : { from: q.from, to: q.to, ...(q.mode === 'deleted' ? { deleted: '1' } : {}) });
  if (q.side) params.set('side', q.side);
  let sales;
  try { sales = (await api('GET', `/api/admin/sales?${params}`)).sales; } catch (e) { return fail($('#list', main), e); }
  const total = sales.reduce((s, x) => s + x.total, 0);
  $('#list', main).innerHTML = sales.length
    ? `<div class="row between faint" style="font-size:14px;margin-bottom:4px"><span>${sales.length} receipt${sales.length > 1 ? 's' : ''}</span><span>${rs(total)}</span></div><ul class="list">${sales.map((s) => saleRow(s)).join('')}</ul>`
    : `<div class="empty">${q.mode === 'flagged' ? '<strong>No mistakes reported.</strong>Staff can report one from their Today screen.' : 'No receipts for these dates.'}</div>`;
  wireSaleRows(main, viewSales);
}

// ── Admin: staff logins ─────────────────────────────────────────────────
async function viewStaff() {
  const main = frame({ title: 'Staff logins', back: '/admin/more', wide: true });
  let users;
  try { users = (await api('GET', '/api/admin/users')).users; } catch (e) { return fail(main, e); }
  main.innerHTML = `
    <p class="muted" style="margin-top:0">Tea staff sell tea and see today's quantities only. Snooker staff run the tables and see today's money and hours. Only admin sees reports, profit and stock.</p>
    <button class="btn primary" id="add">+ Add staff login</button>
    <div class="card" style="margin-top:14px"><ul class="list">${users.map((u) => `
      <li class="tap" data-u="${u.id}" style="${u.active ? '' : 'opacity:.5'}"><span class="grow"><strong>${esc(u.name)}</strong> ${u.id === S.user.id ? '<span class="pill chalk">you</span>' : ''}<br>
        <span class="muted" style="font-size:14px">${esc(u.username)}${u.active ? '' : ' · login off'}${u.locked_until > Date.now() ? ' · locked after wrong tries' : ''}</span></span>
        <span class="pill ${u.role === 'admin' ? 'chalk' : u.role}">${ROLE_LABEL[u.role]}</span></li>`).join('')}</ul></div>`;
  const userSheet = (u) => {
    const sh = sheet(`
      <h2>${u ? esc(u.name) : 'New login'}</h2>
      <label class="field"><span>Name</span><input class="input" id="name" maxlength="60" value="${esc(u?.name || '')}"></label>
      ${u ? `<p class="muted">Username: <strong>${esc(u.username)}</strong></p>` : '<label class="field"><span>Username (they type this to sign in)</span><input class="input" id="username" autocapitalize="none" maxlength="30" placeholder="e.g. ali"></label>'}
      <label class="field"><span>Login type</span></label>
      <div class="seg" id="role">${['tea', 'snooker', 'admin'].map((r) => `<button type="button" data-v="${r}" class="${(u?.role || 'tea') === r ? 'on' : ''}">${ROLE_LABEL[r]}</button>`).join('')}</div>
      <label class="field"><span>${u ? 'New password (leave empty to keep)' : 'Password'}</span><input class="input" type="password" id="pin" autocomplete="new-password"></label>
      <div class="hint">At least 4 characters for staff, 6 for admin. You choose it and tell the employee.</div>
      ${u && u.id !== S.user.id ? `<label class="check"><input type="checkbox" id="active" ${u.active ? 'checked' : ''}> Login is on (untick when someone leaves)</label>` : ''}
      <div class="actions"><button class="btn primary big block" id="save">${u ? 'Save changes' : 'Create login'}</button></div>`);
    segWire(sh, '#role');
    $('#save', sh).onclick = (e) => busy(e.currentTarget, async () => {
      const body = { name: $('#name', sh).value, role: segVal(sh, '#role') };
      const pin = $('#pin', sh).value;
      if (pin || !u) body.pin = pin;
      if (!u) body.username = $('#username', sh).value;
      if ($('#active', sh)) body.active = $('#active', sh).checked;
      try {
        await api(u ? 'PUT' : 'POST', u ? `/api/admin/users/${u.id}` : '/api/admin/users', body);
        closeSheet(); toast(u ? 'Saved.' : 'Login created.'); viewStaff();
      } catch (err) { errBox(sh, err.message); }
    });
  };
  $('#add', main).onclick = () => userSheet(null);
  $$('[data-u]', main).forEach((li) => li.onclick = () => userSheet(users.find((u) => u.id === Number(li.dataset.u))));
}

// ── Admin: activity log, settings, more ────────────────────────────────
const AUDIT_LABEL = {
  flag: 'Reported a mistake', edit_sale: 'Edited a receipt', delete_sale: 'Deleted a receipt', clear_flag: 'Kept a reported receipt',
  cancel_game: 'Cancelled a game', add_item: 'Added an item', edit_item: 'Changed an item', add_game: 'Added a game', edit_game: 'Changed a game price',
  add_table: 'Added a table', edit_table: 'Changed a table', stock_purchase: 'Bought stock', stock_used: 'Used stock', stock_count: 'Counted stock',
  add_expense: 'Added an expense', edit_expense: 'Changed an expense', delete_expense: 'Deleted an expense', add_fixed: 'Added a monthly cost',
  edit_fixed: 'Changed monthly rent', add_user: 'Added a login', edit_user: 'Changed a login', change_password: 'Changed own password', settings: 'Changed settings', reset: 'Reset everything to 0', tea_free: 'Gave free tea', tea_pending: 'Tea pending bill', tea_received: 'Tea pending bill paid', tea_cancel: 'Cancelled a tea pending bill', tea_costs: 'Changed tea daily cost', tea_adjust: 'Corrected tea made', pending_to_udhaar: 'Moved pending to udhaar', udhaar_give: 'Gave udhaar', udhaar_pay: 'Udhaar received', pending_give: 'Put a bill on pending', pending_pay: 'Pending received', udhaar_remove: 'Removed udhaar (discount)', pending_remove: 'Removed pending (discount)', open_day: 'Opened the day', close_day: 'Closed the day', reopen_day: 'Opened a closed day again', remove_game: 'Removed a game from a table',
};

async function viewActivity() {
  const main = frame({ title: 'Activity log', back: '/admin/more', wide: true });
  let a;
  try { a = (await api('GET', '/api/admin/audit')).audit; } catch (e) { return fail(main, e); }
  main.innerHTML = `<p class="muted" style="margin-top:0">Every change to money, stock, prices and logins — who did it and when.</p>
    <div class="card">${a.length ? `<ul class="list">${a.map((x) => `
      <li><div class="grow"><div class="row" style="gap:8px;flex-wrap:wrap"><strong>${AUDIT_LABEL[x.action] || esc(x.action)}</strong><span class="faint" style="font-size:13px">${dayLabel(dayOf(x.created_at), { day: 'numeric', month: 'short' })} ${timeOf(x.created_at)} · ${esc(x.user_name || 'System')}</span></div>
        <div class="muted" style="font-size:14px;word-break:break-word">${esc(x.detail)}</div></div></li>`).join('')}</ul>` : '<div class="empty">Nothing yet.</div>'}</div>`;
}

async function viewSettings() {
  const main = frame({ title: 'Settings', back: '/admin/more', wide: true });
  main.innerHTML = `
    <form class="card" id="f">
      <label class="field" style="margin-top:0"><span>Business name (shows on receipts)</span><input class="input" name="business_name" maxlength="60" value="${esc(S.status.business_name)}"></label>
      <label class="field"><span>Place</span><input class="input" name="business_place" maxlength="60" value="${esc(S.status.business_place)}"></label>
      <div class="actions"><button class="btn primary block">Save</button></div>
    </form>
    <div class="section-title">Install on a phone</div>
    <div class="card muted" style="font-size:15px">
      <p style="margin-top:0"><strong style="color:var(--ivory)">Android (Chrome):</strong> open this link, tap ⋮ → <em>Add to Home screen</em> → Install.</p>
      <p style="margin-bottom:0"><strong style="color:var(--ivory)">iPhone (Safari):</strong> open this link, tap the Share button → <em>Add to Home Screen</em>.</p>
    </div>
    <div class="section-title">Start fresh</div>
    <div class="card" style="border-color:rgba(224,80,63,.45)">
      <p style="margin-top:0">Finished testing? This sets everything back to <strong>0</strong>: all sales, receipts, games, expenses and stock counts.</p>
      <p class="muted" style="font-size:14px">Kept: your items and prices, game prices, tables, staff logins.</p>
      <button class="btn red block" id="reset">Reset all sales to 0</button>
    </div>`;
  $('#reset', main).onclick = () => {
    const sh = sheet(`
      <h2>Reset everything to 0?</h2>
      <p class="muted" style="margin:0">All sales, receipts, games, expenses and stock counts are deleted for good. Receipt numbers start again from 1. This cannot be undone.</p>
      <label class="field"><span>Type RESET to confirm</span><input class="input" id="word" autocapitalize="characters" autocomplete="off"></label>
      <label class="field"><span>Your admin password</span><input class="input" type="password" id="pw" autocomplete="current-password"></label>
      <div class="actions"><button class="btn red big block" id="yes">Reset to 0</button><button class="btn block" id="no">Keep my data</button></div>`);
    $('#no', sh).onclick = closeSheet;
    $('#yes', sh).onclick = (e) => busy(e.currentTarget, async () => {
      try {
        await api('POST', '/api/admin/reset', { confirm: $('#word', sh).value.trim(), pin: $('#pw', sh).value });
        S.carts.tea.clear(); S.carts.snooker.clear(); S.flagged = 0;
        closeSheet(); toast('Everything is back to 0.'); location.hash = '#/admin';
      } catch (err) { errBox(sh, err.message); }
    });
  };
  const f = $('#f', main);
  f.onsubmit = (e) => {
    e.preventDefault();
    busy($('button', f), async () => {
      const body = Object.fromEntries(new FormData(f));
      try { await api('PUT', '/api/admin/settings', body); Object.assign(S.status, body); toast('Saved.'); } catch (err) { errBox(f, err.message); }
    });
  };
}

async function viewMore() {
  const main = frame({ title: 'More', wide: true });
  const link = (href, icon, label, extra = '') => `<a href="#${href}">${icon}<span>${label}</span>${extra}<span class="chev">${I.chev.replace('<svg', '<svg style="width:18px"')}</span></a>`;
  const draw = () => {
    main.innerHTML = `
      <div class="grid-auto">
        <div class="card menu-list" style="padding-top:0;padding-bottom:0">
          ${link('/admin/sales', I.receipt, 'Receipts & mistakes', S.flagged ? `<span class="badge">${S.flagged}</span>` : '')}
          ${link('/udhaar', I.coins, 'Pending & udhaar (money to collect)')}
          ${link('/admin/items', I.tag, 'Items & prices')}
          ${link('/admin/games', I.table, 'Games & tables')}
          ${link('/admin/staff', I.people, 'Staff logins')}
          ${link('/admin/activity', I.clock, 'Activity log')}
        </div>
        <div class="card menu-list" style="padding-top:0;padding-bottom:0">
          ${link('/snooker', I.table, 'Snooker tables')}
          ${link('/snooker/counter', I.bag, 'Snooker counter')}
          ${link('/tea', I.cup, 'Tea counter')}
          ${link('/admin/settings', I.gear, 'Settings')}
          ${link('/account', I.key, 'My password & sign out')}
        </div>
      </div>`;
  };
  draw();
  await refreshFlagCount();
  if (location.hash === '#/admin/more') { draw(); $('.nav-in').innerHTML = frameNavOnly(); }
}

// ── Tea counter dashboard (admin) ───────────────────────────────────────
async function viewTeaDash() {
  const main = frame({ title: 'Tea', sub: `Tea counter · ${dayLabel(bizDay(), { weekday: 'short', day: 'numeric', month: 'short' })}`, wide: true });
  let d;
  try { d = await api('GET', '/api/tea/dash'); } catch (e) { return fail(main, e); }
  let cups = 1;
  const t = d.today;
  const mk = t.made;                       // tea MADE today (by the day it was made)
  const pct = t.cost ? Math.min(100, Math.round((mk.worth / t.cost) * 100)) : 100;
  const short = Math.max(0, t.cost - mk.worth);
  const cupsToGo = Math.ceil(short / d.cup.price);
  const milkPct = d.milk.expected ? Math.min(100, Math.round((mk.cups / d.milk.expected) * 100)) : 0;
  const gap = d.milk.expected - mk.cups;
  const pl = (n) => `<span style="color:${n < 0 ? 'var(--red)' : 'var(--brass)'}">${n < 0 ? '− ' : ''}${rs(Math.abs(n))}</span>`;
  main.innerHTML = `
    <div class="grid-auto">
      <div>
        <div class="card sell-tea">
          <div class="row between"><strong style="font-family:var(--display);font-size:22px;text-transform:uppercase;letter-spacing:.04em">Sell tea</strong>
            <button class="link" id="price">${rs(d.cup.price)} a cup ›</button></div>
          <div class="row between" style="margin-top:12px"><span class="muted">Cups</span>${stepper('cups', 1, 1, 200)}</div>
          <div class="grid2" style="margin-top:14px">
            <button class="btn primary big" data-pay="cash"></button>
            <button class="btn primary big" data-pay="online"></button>
          </div>
          <div class="grid2" style="margin-top:10px">
            <button class="btn" data-pay="free">Free</button>
            <button class="btn" data-pay="pending" style="border-color:var(--brass);color:var(--brass)">Pending</button>
          </div>
          <label class="field"><span>Name (needed for pending)</span><input class="input" id="who" maxlength="60" placeholder="e.g. Shop next door"></label>
        </div>

        <div class="card" style="margin-top:12px">
          <div class="row between"><span class="label muted" style="font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:.06em">Tea made today</span>
            <span class="num money" style="font-size:30px">${mk.cups} cups</span></div>
          <div class="progress" role="img" aria-label="${milkPct}% of what the milk makes"><i style="width:${milkPct}%"></i></div>
          <div class="muted" style="font-size:14px">${gap > 0 ? `<strong style="color:var(--ivory)">${gap} cups fewer</strong> than ${fmt(d.milk.kg)} kg milk makes (${d.milk.expected})` : `<strong style="color:var(--brass)">All ${d.milk.expected} cups</strong> the milk makes are recorded${gap < 0 ? ` (+${-gap})` : ''}`}
            · <button class="link" id="milk" style="font-size:14px;padding:0">${fmt(d.milk.kg)} kg × ${fmt(d.milk.cups_per_kg)} cups ›</button></div>
          <div class="split" style="flex-wrap:wrap"><span>Sold <b>${mk.sold}</b></span><span>Pending written <b>${mk.pending}</b></span><span>Free <b>${mk.free}</b></span>${mk.adjust ? `<span>Corrected <b>${mk.adjust > 0 ? '+' : ''}${mk.adjust}</b></span>` : ''}</div>
          <button class="btn small" id="adjust" style="margin-top:10px">− / + Correct tea made</button>
          <div class="split" style="flex-wrap:wrap"><span>Worth <b>${rs(mk.worth)}</b></span><span>${short > 0 ? `${cupsToGo} more cups to cover today's cost` : 'Today\'s cost is covered'}</span></div>
        </div>

        <div class="card" style="margin-top:12px">
          <div class="row between"><span class="label muted" style="font-size:13px;font-weight:700;text-transform:uppercase;letter-spacing:.06em">Today's tea sale</span>
            <span class="num money" style="font-size:26px">${rs(t.sale_today)}</span></div>
          <div class="split" style="flex-wrap:wrap"><span>Cash <b>${rs(t.sale_cash)}</b></span><span>Online <b>${rs(t.sale_online)}</b></span></div>
          <div class="muted" style="font-size:13px;margin-top:6px">Money for tea made today. Pending bills from earlier days are not added here.</div>
          ${t.earlier_paid.total ? `<div style="margin-top:12px;padding-top:10px;border-top:1px dashed var(--line-2)">
            <div class="row between"><span style="font-size:14px;font-weight:700">Older bills paid today</span><span class="num" style="font-size:20px">${rs(t.earlier_paid.total)}</span></div>
            <div class="muted" style="font-size:13px">${t.earlier_paid.bills.map((b) => `${esc(b.name)} ${b.cups ? `${b.cups} cup${b.cups > 1 ? 's' : ''}` : rs(b.amount)} (${dayLabel(b.made_day, { day: 'numeric', month: 'short' })})`).join(' · ')}</div>
            <div class="faint" style="font-size:12px;margin-top:4px">Not in today's tea sale or cups. Added back to the day the tea was made (Last 30 days) and to the Profit tab.</div></div>` : ''}
        </div>

        <div class="card" style="margin-top:12px"><table class="ledger">
          <tr><td>Collected for today's tea<span class="detail">${mk.cups} cups made, worth ${rs(mk.worth)}${t.unpaid ? ` · ${rs(t.unpaid)} not paid yet` : ''}</span></td><td>${fmt(t.collected)}</td></tr>
          ${d.costs.map((c) => `<tr class="minus"><td>${esc(c.name)}<span class="detail">${fmt(c.qty)} ${esc(c.unit)} × ${rs(c.price)} · daily</span></td><td>− ${fmt(c.qty * c.price)}</td></tr>`).join('')}
          ${d.manual_today.map((m) => `<tr class="minus"><td>${esc(m.category)}<span class="detail">${esc(m.note || 'added by hand')}</span></td><td>− ${fmt(m.amount)}</td></tr>`).join('')}
          <tr class="total"><td>${t.profit < 0 ? 'Loss today' : 'Profit today'}${t.unpaid ? '<span class="detail">so far — goes up when pending cups are paid</span>' : ''}</td><td>${pl(t.profit)}</td></tr>
        </table><button class="link" id="costs">Change daily cost ›</button></div>

        <div class="section-title">Tea costs <button class="btn small primary" id="addCost">+ Add cost</button></div>
        <div class="card">${d.manual_recent.length ? `<ul class="list">${d.manual_recent.map((m) => `
          <li class="tap" data-cost="${m.id}"><span class="grow"><strong>${esc(m.category)}</strong>${m.day === d.day ? ' <span class="pill chalk">today</span>' : ''}<br>
            <span class="muted" style="font-size:13px">${dayLabel(m.day, { weekday: 'short', day: 'numeric', month: 'short' })}${m.note ? ` · ${esc(m.note)}` : ''}</span></span>
            <span class="num" style="font-size:21px">${fmt(m.amount)}</span></li>`).join('')}</ul>`
          : '<div class="empty">No costs added yet. Tap "+ Add cost" for milk, sugar, gas, cups — anything you pay for the tea counter.</div>'}
          <div class="hint">These are added on top of the daily cost${d.daily_cost ? ` (${rs(d.daily_cost)})` : ''}. They also show in the Profit tab.</div></div>
      </div>

      <div>
        <div class="section-title order-2nd">Pending bills <small>${d.pending.length ? `${d.pending.reduce((a, x) => a + x.qty, 0)} cups · ${rs(d.pending.reduce((a, x) => a + x.amount, 0))}` : ''}</small></div>
        <div class="card">${d.pending.length ? `<ul class="list">${d.pending.map((p) => `
          <li class="tap" data-tab="${p.id}"><span class="grow"><strong style="font-size:17px">${esc(p.name)}</strong><br>
            <span class="muted" style="font-size:14px">${p.qty} cup${p.qty > 1 ? 's' : ''} · since ${dayLabel(p.day, { day: 'numeric', month: 'short' })} ${timeOf(p.created_at)}</span></span>
            <span class="num money" style="font-size:22px">${fmt(p.amount)}</span>${I.chev.replace('<svg', '<svg style="width:18px;color:var(--ivory-3)"')}</li>`).join('')}</ul>`
          : '<div class="empty">No pending bills. When tea goes out unpaid, write the name and tap Pending.</div>'}</div>

        <div class="section-title">Last 30 days <small>${d.total30.days} day${d.total30.days === 1 ? '' : 's'}</small></div>
        <div class="card">
          <table class="ledger">
            <tr><td>Collected for tea made<span class="detail">${d.total30.cups} cups made, worth ${rs(d.total30.sales)}${d.total30.unpaid ? ` · ${rs(d.total30.unpaid)} not paid yet` : ''}</span></td><td>${fmt(d.total30.collected)}</td></tr>
            <tr class="minus"><td>Daily cost × ${d.total30.days}</td><td>− ${fmt(d.total30.cost)}</td></tr>
            <tr class="total"><td>${d.total30.profit < 0 ? 'Loss' : 'Profit'} (30 days)</td><td>${pl(d.total30.profit)}</td></tr>
          </table>
          ${d.last30.length ? `<table class="data" style="margin-top:12px"><tr><th>Day</th><th class="r">Cups</th><th class="r">Got</th><th class="r">Unpaid</th><th class="r">P / L</th></tr>
            ${[...d.last30].reverse().map((x) => `<tr><td>${dayLabel(x.day, { day: 'numeric', month: 'short' })}</td><td class="r">${x.cups}</td><td class="r">${fmt(x.collected)}</td><td class="r faint">${x.unpaid ? fmt(x.unpaid) : '–'}</td><td class="r" style="color:${x.profit < 0 ? 'var(--red)' : 'var(--brass)'}">${x.profit < 0 ? '−' : ''}${fmt(Math.abs(x.profit))}</td></tr>`).join('')}
          </table>
          <div class="hint">Got = money in so far for the tea made that day (paid any day). When old pending cups are paid, that day's Got and P / L go up.</div>` : ''}
        </div>
      </div>
    </div>`;

  const label = () => {
    $('[data-pay="cash"]', main).textContent = `Cash · ${rs(cups * d.cup.price)}`;
    $('[data-pay="online"]', main).textContent = `Online · ${rs(cups * d.cup.price)}`;
  };
  wireSteppers(main, (n, v) => { if (n === 'cups') { cups = v; label(); } });
  label();
  $$('[data-pay]', main).forEach((b) => b.onclick = () => busy(b, async () => {
    const how = b.dataset.pay;
    const who = $('#who', main).value.trim();
    const n = cups;
    try {
      if (how === 'pending') {
        if (!who) { toast('Write the name first, then tap Pending.', true); $('#who', main).focus(); return; }
        const same = d.pending.find((p) => personKey(p.name) === personKey(who));
        if (same) {
          if (!(await askConfirm({ title: 'Add to pending?', text: `Add <strong>${n} cup${n > 1 ? 's' : ''}</strong> to <strong>${esc(same.name)}</strong>'s pending bill (now ${same.qty})?`, yes: `Add ${n}` }))) return;
          await api('PUT', `/api/tea/pending/${same.id}`, { qty: same.qty + n });
        } else {
          await api('POST', '/api/tea/pending', { name: who, qty: n });
        }
        toast(`${n} cup${n > 1 ? 's' : ''} pending for ${who}.`);
      } else if (how === 'free') {
        if (!(await askConfirm({ title: 'Free tea?', text: `Give <strong>${n} cup${n > 1 ? 's' : ''}</strong> free${who ? ` to <strong>${esc(who)}</strong>` : ''}? Counted as cups, no money.`, yes: 'Yes, free' }))) return;
        await api('POST', '/api/tea/cups', { qty: n, payment: 'free', customer: who, client_key: newKey() });
        toast(`${n} free cup${n > 1 ? 's' : ''} saved.`);
      } else {
        await api('POST', '/api/tea/cups', { qty: n, payment: how, customer: who, client_key: newKey() });
        toast(`${n} cup${n > 1 ? 's' : ''} · ${rs(n * d.cup.price)} ${how}.`);
      }
      viewTeaDash();
    } catch (err) { toast(err.message, true); }
  }));
  $$('[data-tab]', main).forEach((li) => li.onclick = () => pendingSheet(d.pending.find((p) => p.id === Number(li.dataset.tab))));
  $('#costs', main).onclick = () => costSheet();
  $('#adjust', main).onclick = () => adjustSheet();

  // Correct "tea made" by hand: cup count only (milk check). Money and pending bills stay the same.
  function adjustSheet() {
    let n = 1;
    const reasons = ['Staff tea', 'Wasted', 'Not written', 'Written by mistake'];
    const sh = sheet(`
      <h2>Correct tea made</h2>
      <p class="muted" style="margin:0">${dayLabel(d.day, { weekday: 'short', day: 'numeric', month: 'short' })} · now <strong>${mk.cups} cups</strong></p>
      <div class="seg" id="dir" style="margin-top:14px"><button type="button" data-v="add" class="on">+ Add cups</button><button type="button" data-v="sub">− Take off cups</button></div>
      <div class="row between" style="margin-top:14px"><strong>How many cups</strong>${stepper('n', 1, 1, 200)}</div>
      <label class="field"><span>Why?</span></label>
      <div class="chips" id="why">${reasons.map((r) => `<button type="button" class="chip" data-v="${esc(r)}">${esc(r)}</button>`).join('')}</div>
      <input class="input" id="reason" maxlength="120" placeholder="Or write the reason" style="margin-top:8px">
      <div class="hint">Changes the cup count only (milk check). No money, sales or pending bills change. Written in the activity log.</div>
      ${d.adjust_today.length ? `<div class="section-title" style="margin-top:14px">Corrected today</div><ul class="list">${d.adjust_today.map((a) => `
        <li><span class="grow">${a.qty > 0 ? '+' : ''}${a.qty} cup${Math.abs(a.qty) > 1 ? 's' : ''} · ${esc(a.reason)}<br><span class="faint" style="font-size:13px">${timeOf(a.created_at)}${a.by_name ? ` · ${esc(a.by_name)}` : ''}</span></span></li>`).join('')}</ul>` : ''}
      <div class="actions"><button class="btn primary big block" id="save"></button></div>`);
    let dir = 'add';
    const sync = () => { $('#save', sh).textContent = `${dir === 'add' ? 'Add' : 'Take off'} ${n} cup${n > 1 ? 's' : ''} → ${mk.cups + (dir === 'add' ? n : -n)} cups`; };
    segWire(sh, '#dir', (v) => { dir = v; sync(); });
    wireSteppers(sh, (_, v) => { n = v; sync(); });
    $$('#why .chip', sh).forEach((c) => c.onclick = () => { $$('#why .chip', sh).forEach((x) => x.classList.toggle('on', x === c)); $('#reason', sh).value = c.dataset.v; });
    sync();
    $('#save', sh).onclick = (e) => busy(e.currentTarget, async () => {
      const qty = dir === 'add' ? n : -n;
      if (!$('#reason', sh).value.trim()) { errBox(sh, 'Choose or write why.'); return; }
      try {
        await api('POST', '/api/tea/adjust', { qty, reason: $('#reason', sh).value });
        closeSheet(); toast(`Tea made corrected: ${qty > 0 ? '+' : ''}${qty} cup${Math.abs(qty) > 1 ? 's' : ''}.`); viewTeaDash();
      } catch (err) { errBox(sh, err.message); }
    });
  }
  $('#addCost', main).onclick = () => manualCostSheet(null);
  $$('[data-cost]', main).forEach((li) => li.onclick = () => manualCostSheet(d.manual_recent.find((m) => m.id === Number(li.dataset.cost))));

  // A tea cost entered by hand (saved as a tea expense, so the Profit tab shows it too).
  function manualCostSheet(m) {
    const names = ['Milk', 'Sugar', 'Tea leaves', 'Condensed milk', 'Gas', 'Cups', 'Water', 'Other'];
    const sh = sheet(`
      <h2>${m ? 'Edit cost' : 'Add tea cost'}</h2>
      <div class="chips" id="nm">${names.map((n) => `<button type="button" class="chip${m?.category === n ? ' on' : ''}" data-v="${n}">${n}</button>`).join('')}</div>
      <label class="field"><span>What for</span><input class="input" id="cat" maxlength="40" value="${esc(m?.category || '')}" placeholder="Tap a name above or type one"></label>
      <div class="grid2">
        <label class="field"><span>Amount (Rs)</span><input class="input" id="amt" type="number" inputmode="decimal" value="${m?.amount ?? ''}"></label>
        <label class="field"><span>Date</span><input class="input" id="day" type="date" value="${m?.day || d.day}" max="${todayPK()}"></label>
      </div>
      <label class="field"><span>Note (optional)</span><input class="input" id="note" maxlength="200" value="${esc(m?.note || '')}" placeholder="e.g. 5 kg sugar"></label>
      <div class="actions"><button class="btn primary big block" id="save">${m ? 'Save' : 'Add cost'}</button>${m ? '<button class="btn red block" id="del">Delete this cost</button>' : ''}</div>`);
    segWire(sh, '#nm', (v) => { $('#cat', sh).value = v; $('#amt', sh).focus(); });
    $('#save', sh).onclick = (e) => busy(e.currentTarget, async () => {
      const day = $('#day', sh).value || d.day;
      const body = { side: 'tea', category: $('#cat', sh).value.trim(), amount: $('#amt', sh).value, day, month: day.slice(0, 7), note: $('#note', sh).value };
      try {
        await api(m ? 'PUT' : 'POST', m ? `/api/admin/expenses/${m.id}` : '/api/admin/expenses', body);
        closeSheet(); toast(m ? 'Cost saved.' : `${rs(body.amount)} added to tea costs.`); viewTeaDash();
      } catch (err) { errBox(sh, err.message); }
    });
    $('#del', sh)?.addEventListener('click', (e) => busy(e.currentTarget, async () => {
      if (!(await askConfirm({ title: 'Delete this cost?', text: `${esc(m.category)} · ${rs(m.amount)} on ${dayLabel(m.day, { day: 'numeric', month: 'short' })}.`, yes: 'Delete', danger: true }))) return;
      try { await api('DELETE', `/api/admin/expenses/${m.id}`); closeSheet(); toast('Cost deleted.'); viewTeaDash(); } catch (err) { errBox(sh, err.message); }
    }));
  }
  $('#price', main).onclick = () => priceSheet();
  $('#milk', main).onclick = () => {
    const sh = sheet(`
      <h2>Milk check</h2>
      <p class="muted" style="margin:0">How many cups the milk should make in a day. Tea made is compared with this.</p>
      <div class="grid2">
        <label class="field"><span>Milk per day (kg)</span><input class="input" id="kg" type="number" inputmode="decimal" value="${d.milk.kg}"></label>
        <label class="field"><span>Cups from 1 kg</span><input class="input" id="cpk" type="number" inputmode="decimal" value="${d.milk.cups_per_kg}"></label>
      </div>
      <div class="actions"><button class="btn primary big block" id="save">Save</button></div>`);
    $('#save', sh).onclick = (e) => busy(e.currentTarget, async () => {
      try { await api('PUT', '/api/tea/milk', { kg: $('#kg', sh).value, cups_per_kg: $('#cpk', sh).value }); closeSheet(); toast('Milk check saved.'); viewTeaDash(); } catch (err) { errBox(sh, err.message); }
    });
  };

  // Tea pending bill. "On the bill" can't be lowered by accident any more: receiving part only
  // uses "Paying now", so unpaid cups always stay on the bill.
  function pendingSheet(p) {
    let pay = p.qty;          // cups being paid now
    let add = 1;              // cups to add
    const key = newKey();
    const sh = sheet(`
      <h2>${esc(p.name)}</h2>
      <p class="muted" style="margin:0">Pending since ${dayLabel(p.day, { day: 'numeric', month: 'short' })} ${timeOf(p.created_at)} · <button class="link" id="rename" style="font-size:14px">Change name</button></p>
      <div class="card" style="margin-top:14px;background:var(--hall)">
        <div class="row between"><strong>On the bill</strong><span class="num money" style="font-size:24px">${p.qty} cup${p.qty > 1 ? 's' : ''} · ${rs(p.qty * d.cup.price)}</span></div>
        <div class="row between" style="margin-top:12px"><span class="muted">Add more cups</span>
          <span class="row" style="gap:8px">${stepper('add', 1, 1, 50)}<button class="btn small" id="addBtn" style="white-space:nowrap">Add</button></span></div>
        <button class="link" id="fix" style="font-size:13px;color:var(--ivory-3)">Added one by mistake? Remove 1 cup</button>
      </div>
      <div class="card" style="margin-top:12px;background:var(--hall)">
        <div class="row between"><span><strong>Paying now</strong><br><span class="faint" style="font-size:13px" id="left"></span></span>${stepper('pay', pay, 1, p.qty)}</div>
        <label class="field"><span>Received by</span></label>
        ${paySeg('cash', false)}
        <button class="btn primary big block" id="recv" style="margin-top:14px"></button>
      </div>
      <div class="actions"><button class="link" id="cancel" style="color:var(--red)">Cancel this bill</button></div>`);
    const sync = () => {
      const rest = p.qty - pay;
      $('#left', sh).textContent = rest ? `${rest} cup${rest > 1 ? 's stay' : ' stays'} pending` : 'All paid — bill will close';
      $('#recv', sh).textContent = `Received for ${pay} cup${pay > 1 ? 's' : ''} · ${rs(pay * d.cup.price)}`;
      $('#addBtn', sh).textContent = `Add ${add}`;
    };
    segWire(sh, '#pay');
    wireSteppers(sh, (n, v) => { if (n === 'pay') pay = v; else add = v; sync(); });
    sync();
    $('#addBtn', sh).onclick = (e) => busy(e.currentTarget, async () => {
      try { await api('PUT', `/api/tea/pending/${p.id}`, { qty: p.qty + add }); closeSheet(); toast(`${add} cup${add > 1 ? 's' : ''} added for ${p.name}.`); viewTeaDash(); } catch (err) { errBox(sh, err.message); }
    });
    $('#rename', sh).onclick = () => renameSheet({ current: p.name, what: 'tea_tab', id: p.id, note: `Tea pending bill · ${p.qty} cup${p.qty > 1 ? 's' : ''}`, after: viewTeaDash });
    $('#fix', sh).onclick = (e) => busy(e.currentTarget, async () => {
      if (p.qty <= 1) return toast('Only 1 cup on the bill. Use "Cancel this bill" instead.', true);
      if (!(await askConfirm({ title: 'Remove 1 cup?', text: `Only if it was added by mistake. ${esc(p.name)}'s bill goes from ${p.qty} to ${p.qty - 1} cups. <strong>This is not a payment.</strong>`, yes: 'Remove 1 cup', danger: true }))) return;
      try { await api('PUT', `/api/tea/pending/${p.id}`, { qty: p.qty - 1 }); closeSheet(); toast('1 cup removed.'); viewTeaDash(); } catch (err) { errBox(sh, err.message); }
    });
    $('#recv', sh).onclick = (e) => busy(e.currentTarget, async () => {
      const how = segVal(sh, '#pay');
      const rest = p.qty - pay;
      if (!(await askConfirm({
        title: 'Payment received?',
        text: `<strong>${rs(pay * d.cup.price)}</strong> from <strong>${esc(p.name)}</strong> for ${pay} cup${pay > 1 ? 's' : ''}, in ${how}.<br>${rest ? `<strong>${rest} cup${rest > 1 ? 's stay' : ' stays'} pending.</strong>` : 'The bill is closed.'}`,
        yes: 'Yes, received',
      }))) return;
      try {
        const r = await api('POST', `/api/tea/pending/${p.id}/receive`, { payment: how, qty: pay, client_key: key });
        viewTeaDash();
        showReceipt(r, { title: rest ? `Received · ${rest} still pending` : 'Received' });
      } catch (err) { errBox(sh, err.message); }
    });
    $('#cancel', sh).onclick = (e) => busy(e.currentTarget, async () => {
      const reason = prompt('Why is this pending bill cancelled?');
      if (!reason) return;
      try { await api('POST', `/api/tea/pending/${p.id}/cancel`, { reason }); closeSheet(); toast('Cancelled.'); viewTeaDash(); } catch (err) { errBox(sh, err.message); }
    });
  }

  function costSheet() {
    const rows = d.costs.map((c) => ({ ...c }));
    const sh = sheet(`
      <h2>Daily cost</h2>
      <p class="muted" style="margin:0">What the tea counter costs every day it is open. Used for today's and the 30-day profit.</p>
      <div id="rows"></div>
      <button class="btn block" id="add" style="margin-top:10px">+ Add a cost</button>
      <table class="ledger" style="margin-top:12px"><tr class="total"><td>Per day</td><td id="sum"></td></tr></table>
      <div class="actions"><button class="btn primary big block" id="save">Save daily cost</button></div>`);
    const draw = () => {
      $('#rows', sh).innerHTML = rows.map((c, i) => `
        <div class="cost-row">
          <input class="input" data-i="${i}" data-k="name" value="${esc(c.name)}" placeholder="Name">
          <input class="input" data-i="${i}" data-k="qty" type="number" inputmode="decimal" value="${c.qty}" placeholder="Qty">
          <input class="input" data-i="${i}" data-k="unit" value="${esc(c.unit)}" placeholder="kg">
          <input class="input" data-i="${i}" data-k="price" type="number" inputmode="decimal" value="${c.price}" placeholder="Rs">
          <button class="btn small red" data-del="${i}" aria-label="Remove">✕</button>
        </div>`).join('');
      $$('[data-k]', sh).forEach((inp) => inp.oninput = () => { rows[Number(inp.dataset.i)][inp.dataset.k] = inp.value; sum(); });
      $$('[data-del]', sh).forEach((b) => b.onclick = () => { rows.splice(Number(b.dataset.del), 1); draw(); });
      sum();
    };
    const sum = () => { $('#sum', sh).textContent = rs(rows.reduce((a, c) => a + (Number(c.qty) || 0) * (Number(c.price) || 0), 0)); };
    $('#add', sh).onclick = () => { rows.push({ name: '', qty: 1, unit: '', price: 0 }); draw(); };
    draw();
    $('#save', sh).onclick = (e) => busy(e.currentTarget, async () => {
      try { await api('PUT', '/api/tea/costs', { costs: rows }); closeSheet(); toast('Daily cost saved.'); viewTeaDash(); } catch (err) { errBox(sh, err.message); }
    });
  }

  function priceSheet() {
    const sh = sheet(`
      <h2>Tea price</h2>
      <label class="field"><span>Price of one cup (Rs)</span><input class="input" id="p" type="number" inputmode="decimal" value="${d.cup.price}"></label>
      <div class="actions"><button class="btn primary big block" id="save">Save price</button></div>`);
    $('#save', sh).onclick = (e) => busy(e.currentTarget, async () => {
      try { await api('PUT', '/api/tea/price', { price: $('#p', sh).value }); closeSheet(); toast('Price saved.'); viewTeaDash(); } catch (err) { errBox(sh, err.message); }
    });
  }
}

// ── Pending & Udhaar: money to collect ──────────────────────────────────
const personKey = (n) => String(n || '').trim().toLowerCase().replace(/\s+/g, ' ');
// Group owed bills by person: { name, bills, left, paid }
function groupOwed(bills) {
  const m = new Map();
  for (const b of bills || []) {
    const k = personKey(b.customer);
    if (!m.has(k)) m.set(k, { name: b.customer.trim(), bills: [], left: 0, paid: 0, removed: 0 });
    const p = m.get(k); p.bills.push(b); p.left += b.left_amount; p.paid += b.paid_amount; p.removed += b.removed_amount || 0;
  }
  return [...m.values()].sort((a, b) => b.left - a.left);
}

// One person's owed bills: receive all or part, and (pending) add more items.
function owedPersonSheet(p, kind, after) {
  const key = newKey();
  const word = kind === 'pending' ? 'pending' : 'udhaar';
  const admin = S.user.role === 'admin';
  let mode = 'recv';
  const sh = sheet(`
    <h2>${esc(p.name)}</h2>
    ${admin ? '<button class="link" id="rename" style="font-size:14px;margin:0 0 4px">Change name</button>' : ''}
    <p class="muted" style="margin:0">${word === 'pending' ? 'Pending' : 'Udhaar'} · owes <strong class="money">${rs(p.left)}</strong>${p.paid ? ` · ${rs(p.paid)} paid` : ''}${p.removed ? ` · ${rs(p.removed)} discount` : ''}</p>
    <ul class="list" style="margin-top:8px">${p.bills.map((b) => `
      <li><div class="grow"><strong>${esc(b.receipt_no)}</strong> <span class="faint" style="font-size:13px">${dayLabel(b.sale_day, { day: 'numeric', month: 'short' })} · ${timeOf(b.created_at)}</span>
        <div class="muted" style="font-size:13px">${esc(b.summary || '')}${b.paid_amount || b.removed_amount ? ` · bill ${rs(b.total)}${b.paid_amount ? `, ${rs(b.paid_amount)} paid` : ''}${b.removed_amount ? `, ${rs(b.removed_amount)} discount` : ''}` : ''}</div></div>
        <span class="num money" style="font-size:20px">${fmt(b.left_amount)}</span></li>`).join('')}</ul>
    ${kind === 'pending' ? '<button class="btn block" id="more" style="margin-top:8px">+ Add items to this pending bill</button>' : '<button class="btn block" id="addOwed" style="margin-top:8px">+ Add more udhaar</button>'}
    ${kind === 'pending' ? `<button class="btn block" id="toTable" style="margin-top:8px">${I.table} Back to a table — continue this bill</button>` : ''}
    ${kind === 'pending' ? '<button class="btn block" id="toUdhaar" style="margin-top:8px">Move to udhaar</button>' : ''}
    ${admin ? '<button class="link" id="toDef" style="color:var(--red);font-size:14px;margin-top:6px">Move to club defaulters (ban from playing)</button>' : ''}
    <div class="card" style="margin-top:14px;background:var(--hall)">
      ${admin ? `<div class="seg" id="mode" style="margin-bottom:12px"><button type="button" data-v="recv" class="on">Received</button><button type="button" data-v="remove">Remove (discount)</button></div>` : ''}
      <label class="field" style="margin-top:0"><span id="amtL">Amount received (Rs)</span><input class="input" id="amt" type="number" inputmode="decimal" value="${p.left}"></label>
      <div class="hint" id="leftHint"></div>
      <div id="payF"><label class="field"><span>Paid by</span></label>${paySeg('cash', false)}</div>
      <label class="field hidden" id="whyF"><span>Reason</span><input class="input" id="why" maxlength="200" value="Discount"></label>
      <button class="btn primary big block" id="go" style="margin-top:14px"></button>
    </div>
    <div class="hint" id="foot"></div>`);
  segWire(sh, '#pay');
  const amount = () => Math.round((Number($('#amt', sh).value) || 0) * 100) / 100;
  const sync = () => {
    const a = amount(); const rest = Math.round((p.left - a) * 100) / 100;
    const rm = mode === 'remove';
    $('#amtL', sh).textContent = rm ? 'Amount to remove (Rs)' : 'Amount received (Rs)';
    $('#payF', sh).classList.toggle('hidden', rm);
    $('#whyF', sh).classList.toggle('hidden', !rm);
    $('#leftHint', sh).textContent = a <= 0 ? 'Write the amount.' : a > p.left ? `More than owed (${rs(p.left)}).` : rest > 0 ? `${rs(rest)} stays ${word}.` : 'Everything is cleared.';
    $('#go', sh).textContent = rm ? `Remove ${rs(a)} (discount)` : `Received ${rs(a)}`;
    $('#go', sh).classList.toggle('udhaar-btn', rm);
    $('#go', sh).disabled = !(a > 0) || a > p.left;
    $('#foot', sh).textContent = rm
      ? 'Removed money is NOT received and NOT added to sales. It is only taken off what they owe.'
      : 'Money received goes into the sales of the day that is open now. Oldest bill is paid first.';
  };
  segWire(sh, '#mode', (v) => { mode = v; sync(); });
  $('#amt', sh).oninput = sync;
  sync();
  $('#go', sh).onclick = (e) => busy(e.currentTarget, async () => {
    const a = amount(); const rest = Math.round((p.left - a) * 100) / 100;
    const after2 = rest > 0 ? `<strong>${rs(rest)} stays ${word}.</strong>` : 'Everything is cleared.';
    if (mode === 'remove') {
      if (!(await askConfirm({
        title: 'Remove as discount?',
        text: `Take <strong>${rs(a)}</strong> off what <strong>${esc(p.name)}</strong> owes.<br>This money is <strong>not received</strong> and is <strong>not added to sales</strong>.<br>${after2}`,
        yes: `Yes, remove ${rs(a)}`, danger: true,
      }))) return;
      try {
        await api('POST', '/api/owed/remove', { ids: p.bills.map((b) => b.id), amount: a, reason: $('#why', sh).value, client_key: key });
        closeSheet(); toast(`${rs(a)} removed from ${p.name}'s ${word}.`); after?.();
      } catch (err) { errBox(sh, err.message); }
      return;
    }
    const how = segVal(sh, '#pay');
    if (!(await askConfirm({
      title: 'Money received?',
      text: `<strong>${rs(a)}</strong> from <strong>${esc(p.name)}</strong> in ${how}.<br>${after2}`,
      yes: `Yes, received ${rs(a)}`,
    }))) return;
    try {
      await api('POST', '/api/owed/receive', { ids: p.bills.map((b) => b.id), amount: a, payment: how, client_key: key });
      closeSheet(); toast(`${rs(a)} received from ${p.name}.`); after?.();
    } catch (err) { errBox(sh, err.message); }
  });
  $('#more', sh)?.addEventListener('click', () => addToPendingSheet(p.name, after));
  $('#addOwed', sh)?.addEventListener('click', () => addOwedSheet(p, after));
  $('#toUdhaar', sh)?.addEventListener('click', (e) => busy(e.currentTarget, async () => {
    if (!(await askConfirm({
      title: 'Move to udhaar?',
      text: `<strong>${esc(p.name)}</strong> owes <strong>${rs(p.left)}</strong>.<br>All ${p.bills.length} pending bill${p.bills.length > 1 ? 's' : ''} move to <strong>udhaar</strong>.<br>No money is received and nothing goes into sales.`,
      yes: `Yes, move ${rs(p.left)}`,
    }))) return;
    try {
      await api('POST', '/api/owed/to-udhaar', { ids: p.bills.map((b) => b.id) });
      closeSheet(); toast(`${p.name} moved to udhaar.`); after?.();
    } catch (err) { errBox(sh, err.message); }
  }));
  $('#toTable', sh)?.addEventListener('click', () => {
    S.carry = { name: p.name, ids: p.bills.map((b) => b.id), left: p.left };
    closeSheet();
    location.hash = '#/snooker';
  });
  $('#toDef', sh)?.addEventListener('click', (e) => busy(e.currentTarget, async () => {
    if (!(await askConfirm({
      title: 'Move to defaulters?',
      text: `<strong>${esc(p.name)}</strong> owes <strong>${rs(p.left)}</strong>.<br>Their ${word} is cleared and the ${rs(p.left)} goes on the <strong>club defaulter list</strong>.<br>This is <strong>not received</strong> and <strong>not in sales</strong>. They are <strong>banned from playing</strong> until they pay.`,
      yes: `Yes, move ${rs(p.left)}`, danger: true,
    }))) return;
    try {
      await api('POST', '/api/defaulters/from-owed', { ids: p.bills.map((b) => b.id), client_key: key });
      closeSheet(); toast(`${p.name} moved to club defaulters.`); after?.();
    } catch (err) { errBox(sh, err.message); }
  }));
  $('#rename', sh)?.addEventListener('click', () => renameSheet({
    current: p.name, what: 'owed', ids: p.bills.map((b) => b.id),
    note: `All ${p.bills.length} ${word} bill${p.bills.length > 1 ? 's' : ''} of ${p.name} (${p.bills.map((b) => b.receipt_no).join(', ')})`,
    after,
  }));
}

// Add a new amount to the same person's udhaar.
function addOwedSheet(p, after) {
  const key = newKey();
  const side0 = p.bills[p.bills.length - 1]?.side || 'snooker';
  const sh = sheet(`
    <h2>${esc(p.name)} · add udhaar</h2>
    <p class="muted" style="margin:0">Owes ${rs(p.left)} now</p>
    <label class="field"><span>Amount (Rs)</span><input class="input" id="amt" type="number" inputmode="decimal" placeholder="e.g. 500"></label>
    <label class="field"><span>What for (optional)</span><input class="input" id="note" maxlength="120" placeholder="e.g. 2 games + cigarettes"></label>
    <label class="field"><span>Counter</span></label>
    <div class="seg" id="side"><button type="button" data-v="snooker" class="${side0 === 'snooker' ? 'on' : ''}">Snooker</button><button type="button" data-v="tea" class="${side0 === 'tea' ? 'on' : ''}">Tea</button></div>
    <div class="actions"><button class="btn big block udhaar-btn" id="go">Add to udhaar</button></div>
    <div class="hint">Not counted in sales until it is paid. The day must be open.</div>`);
  segWire(sh, '#side');
  const amount = () => Math.round((Number($('#amt', sh).value) || 0) * 100) / 100;
  $('#amt', sh).oninput = () => { const a = amount(); $('#go', sh).textContent = a > 0 ? `Add ${rs(a)} to udhaar` : 'Add to udhaar'; };
  $('#go', sh).onclick = (e) => busy(e.currentTarget, async () => {
    const a = amount();
    if (!(a > 0)) return errBox(sh, 'Write the amount.');
    if (!(await askConfirm({
      title: 'Add to udhaar?',
      text: `<strong>${esc(p.name)}</strong> will owe <strong>${rs(p.left + a)}</strong> (now ${rs(p.left)} + ${rs(a)}).<br>This money is <strong>not received</strong>.`,
      yes: `Yes, add ${rs(a)}`, danger: true,
    }))) return;
    try {
      await api('POST', '/api/owed/add', { kind: 'udhaar', name: p.name, amount: a, note: $('#note', sh).value, side: segVal(sh, '#side'), client_key: key });
      closeSheet(); toast(`${rs(a)} added to ${p.name}'s udhaar.`); after?.();
    } catch (err) { errBox(sh, err.message); }
  });
  $('#amt', sh).focus();
}

// Put more snooker counter items on someone's pending bill.
async function addToPendingSheet(name, after) {
  let items;
  try { items = (await api('GET', '/api/menu?side=snooker')).items; } catch (e) { return toast(e.message, true); }
  if (!items.length) return toast('No snooker counter items yet.', true);
  const cart = new Map(); const key = newKey();
  const sh = sheet(`
    <h2>${esc(name)} · add</h2>
    <p class="muted" style="margin:0 0 12px">Tap + to put items on the pending bill</p>
    <div id="pl"></div>
    <div class="actions"><button class="btn primary big block" id="save"></button></div>`);
  const draw = () => {
    $('#pl', sh).innerHTML = plusList(items, cart);
    wirePlusList($('#pl', sh), cart, draw);
    const sum = [...cart].reduce((a, [id, q]) => a + q * items.find((i) => i.id === id).price, 0);
    $('#save', sh).textContent = sum ? `Add to pending · ${rs(sum)}` : 'Tap + to add items';
    $('#save', sh).disabled = !sum;
  };
  draw();
  $('#save', sh).onclick = (e) => busy(e.currentTarget, async () => {
    try {
      await api('POST', '/api/sales', { side: 'snooker', payment: 'pending', customer: name, lines: [...cart].map(([item_id, qty]) => ({ item_id, qty })), client_key: key });
      closeSheet(); toast(`Added to ${name}'s pending bill.`); after?.();
    } catch (err) { errBox(sh, err.message); }
  });
}

async function viewUdhaar() {
  const main = frame({ title: 'Pending', sub: 'Pending & udhaar · money not received yet', wide: S.user.role === 'admin', back: S.user.role === 'admin' ? '/admin/more' : '' });
  let d;
  try { d = await api('GET', '/api/udhaar'); } catch (e) { return fail(main, e); }
  const pend = groupOwed(d.running);
  const udh = groupOwed(d.pending);
  const people = (list, tag) => (list.length ? `<ul class="list">${list.map((p, i) => `
    <li class="tap" data-${tag}="${i}"><span class="grow"><strong style="font-size:17px">${esc(p.name)}</strong><br>
      <span class="muted" style="font-size:14px">${p.bills.length} bill${p.bills.length > 1 ? 's' : ''} · since ${dayLabel(p.bills[0].sale_day, { day: 'numeric', month: 'short' })}${p.paid ? ` · ${rs(p.paid)} paid` : ''}</span></span>
      <span class="num money" style="font-size:24px">${fmt(p.left)}</span>${I.chev.replace('<svg', '<svg style="width:18px;color:var(--ivory-3)"')}</li>`).join('')}</ul>` : '');
  main.innerHTML = `
    <div class="grid2">
      <div class="card figure"><div class="label">Pending</div><div class="value">${rs(d.running_total)}</div><div class="small">${pend.length} ${pend.length === 1 ? 'person' : 'people'}</div></div>
      <div class="card figure"><div class="label">Udhaar</div><div class="value">${rs(d.total)}</div><div class="small">${udh.length} ${udh.length === 1 ? 'person' : 'people'}</div></div>
    </div>
    <div class="section-title">Pending (running bills)</div>
    <div class="card">${people(pend, 'pp') || '<div class="empty">No pending bills. Choose "Pending" as the payment on a snooker bill.</div>'}</div>
    <div class="section-title">Udhaar</div>
    <div class="card">${people(udh, 'up') || '<div class="empty">Nobody owes udhaar.</div>'}</div>
    ${d.received.length ? `<div class="section-title">Received recently</div><div class="card"><ul class="list">${d.received.map((r) => `
      <li${S.user.role === 'admin' ? ` class="tap" data-sale="${r.id}"` : ''}><span class="grow"><strong>${esc(r.customer)}</strong> <span class="faint" style="font-size:13px">${esc(r.receipt_no)}${r.pays_for ? ` · part of ${esc(r.pays_for)}` : ''}</span><br>
        <span class="muted" style="font-size:13px">${r.udhaar === 2 ? 'Pending' : 'Udhaar'} · paid ${r.payment} ${dayLabel(r.day, { day: 'numeric', month: 'short' })}${r.paid_by_name ? ` · ${esc(r.paid_by_name)}` : ''}</span></span>
        <span class="num" style="font-size:20px">${fmt(r.total)}</span></li>`).join('')}</ul></div>` : ''}`;
  $$('[data-pp]', main).forEach((li) => li.onclick = () => owedPersonSheet(pend[Number(li.dataset.pp)], 'pending', viewUdhaar));
  $$('[data-up]', main).forEach((li) => li.onclick = () => owedPersonSheet(udh[Number(li.dataset.up)], 'udhaar', viewUdhaar));
  if (S.user.role === 'admin') wireSaleRows(main, viewUdhaar);   // paid bills open the receipt (delete / edit there)
}

// ── Admin: club defaulters ──────────────────────────────────────────────
// A memory list, not sales. On the list = banned from playing until it is paid.
// Money received from them goes into the total profit only.
async function viewDefaulters() {
  const main = frame({ title: 'Defaulters', sub: 'Club defaulters · banned from playing', back: '/admin' });
  let d;
  try { d = await api('GET', '/api/defaulters'); } catch (e) { return fail(main, e); }
  main.innerHTML = `
    <div class="card figure"><div class="label">Owed by defaulters</div><div class="value" style="color:var(--red)">${rs(d.total)}</div>
      <div class="small">${d.open.length} ${d.open.length === 1 ? 'person' : 'people'} · not in sales · money received goes to total profit</div></div>
    <button class="btn primary block" id="add" style="margin-top:12px">+ Add defaulter</button>
    <div class="section-title">Banned from playing</div>
    <div class="card">${d.open.length ? `<ul class="list">${d.open.map((x, i) => `
      <li class="tap" data-d="${i}"><span class="grow"><strong style="font-size:17px">${esc(x.name)}</strong> <span class="pill" style="background:rgba(224,80,63,.18);color:var(--red)">Banned</span><br>
        <span class="muted" style="font-size:13px">Since ${dayLabel(dayOf(x.created_at), { day: 'numeric', month: 'short' })}${x.paid ? ` · ${rs(x.paid)} paid` : ''}${x.note ? ` · ${esc(x.note)}` : ''}</span></span>
        <span class="num" style="font-size:22px;color:var(--red)">${fmt(x.left_amount)}</span>${I.chev.replace('<svg', '<svg style="width:18px;color:var(--ivory-3)"')}</li>`).join('')}</ul>`
      : '<div class="empty">Nobody on the list.</div>'}</div>
    ${d.cleared.length ? `<div class="section-title">Cleared · can play again</div><div class="card"><ul class="list">${d.cleared.map((x) => `
      <li><span class="grow"><strong>${esc(x.name)}</strong><br><span class="muted" style="font-size:13px">Paid ${rs(x.paid)} · cleared ${dayLabel(dayOf(x.cleared_at), { day: 'numeric', month: 'short' })}</span></span></li>`).join('')}</ul></div>` : ''}
    ${d.payments.length ? `<div class="section-title">Money received</div><div class="card"><ul class="list">${d.payments.map((x) => `
      <li><span class="grow"><strong>${esc(x.name)}</strong><br><span class="muted" style="font-size:13px">${x.payment} · ${dayLabel(x.day, { day: 'numeric', month: 'short' })} ${timeOf(x.created_at)}</span></span>
        <span class="num" style="font-size:20px">${fmt(x.amount)}</span></li>`).join('')}</ul></div>` : ''}`;
  $('#add', main).onclick = () => addDefaulterSheet();
  $$('[data-d]', main).forEach((li) => li.onclick = () => defaulterSheet(d.open[Number(li.dataset.d)]));
}
function addDefaulterSheet() {
  const sh = sheet(`
    <h2>Add defaulter</h2>
    <label class="field"><span>Name</span><input class="input" id="nm" maxlength="60"></label>
    <label class="field"><span>Money owed (Rs)</span><input class="input" id="amt" type="number" inputmode="decimal"></label>
    <label class="field"><span>Note (optional)</span><input class="input" id="note" maxlength="200" placeholder="e.g. old udhaar from September"></label>
    <div class="hint">For memory only — not a sale. They are banned from playing until it is paid. Same name again adds to what they owe.</div>
    <div class="actions"><button class="btn primary big block" id="save">Add to defaulters</button></div>`);
  $('#nm', sh).focus();
  $('#save', sh).onclick = (e) => busy(e.currentTarget, async () => {
    try {
      await api('POST', '/api/defaulters', { name: $('#nm', sh).value, amount: $('#amt', sh).value, note: $('#note', sh).value });
      closeSheet(); toast('Added to defaulters.'); viewDefaulters();
    } catch (err) { errBox(sh, err.message); }
  });
}
function addMoreDefaulterSheet(x) {
  const key = newKey();
  const sh = sheet(`
    <h2>Add more · ${esc(x.name)}</h2>
    <p class="muted" style="margin:0">Owes ${rs(x.left_amount)} now.</p>
    <label class="field"><span>More money owed (Rs)</span><input class="input" id="amt" type="number" inputmode="decimal"></label>
    <label class="field"><span>Note (optional)</span><input class="input" id="note" maxlength="200" placeholder="e.g. 2 games not paid"></label>
    <div class="hint" id="hint">For memory only — not a sale. Still banned until everything is paid.</div>
    <div class="actions"><button class="btn primary big block" id="save">Add</button></div>`);
  const inp = $('#amt', sh);
  inp.focus();
  inp.oninput = () => { const a = Number(inp.value) || 0; $('#save', sh).textContent = a > 0 ? `Add ${rs(a)} · owes ${rs(x.left_amount + a)}` : 'Add'; };
  $('#save', sh).onclick = (e) => busy(e.currentTarget, async () => {
    try {
      await api('POST', `/api/defaulters/${x.id}/add`, { amount: inp.value, note: $('#note', sh).value, client_key: key });
      closeSheet(); toast(`Added to ${x.name}.`); viewDefaulters();
    } catch (err) { errBox(sh, err.message); }
  });
}
function defaulterSheet(x) {
  const key = newKey();
  const sh = sheet(`
    <h2>${esc(x.name)}</h2>
    <button class="link" id="rename" style="font-size:14px;margin:0 0 4px">Change name</button>
    <p class="muted" style="margin:0">Owes <strong style="color:var(--red)">${rs(x.left_amount)}</strong>${x.paid ? ` · ${rs(x.paid)} paid of ${rs(x.amount)}` : ''} · <strong>banned from playing</strong></p>
    ${x.note ? `<p class="faint" style="margin:6px 0 0;font-size:13px">${esc(x.note)}</p>` : ''}
    <button class="btn block" id="more" style="margin-top:12px">+ Add more money</button>
    <div class="card" style="margin-top:14px;background:var(--hall)">
      <label class="field" style="margin-top:0"><span>Amount received (Rs)</span><input class="input" id="amt" type="number" inputmode="decimal" value="${x.left_amount}"></label>
      <div class="hint" id="hint"></div>
      <label class="field"><span>Paid by</span></label>${paySeg('cash', false)}
      <button class="btn primary big block" id="go" style="margin-top:14px"></button>
    </div>
    <div class="hint">Goes into the total profit (Profit tab). Not in daily sales.</div>
    ${x.paid ? '' : '<div class="actions"><button class="link" id="del" style="color:var(--red)">Added by mistake? Take off the list</button></div>'}`);
  segWire(sh, '#pay');
  const amount = () => Math.round((Number($('#amt', sh).value) || 0) * 100) / 100;
  const sync = () => {
    const a = amount(); const rest = Math.round((x.left_amount - a) * 100) / 100;
    $('#hint', sh).textContent = a <= 0 ? 'Write the amount.' : a > x.left_amount ? `More than owed (${rs(x.left_amount)}).` : rest > 0 ? `${rs(rest)} still owed — still banned.` : 'All paid — can play again.';
    $('#go', sh).textContent = `Received ${rs(a)}`;
    $('#go', sh).disabled = !(a > 0) || a > x.left_amount;
  };
  $('#amt', sh).oninput = sync;
  sync();
  $('#go', sh).onclick = (e) => busy(e.currentTarget, async () => {
    const a = amount(); const how = segVal(sh, '#pay'); const rest = Math.round((x.left_amount - a) * 100) / 100;
    if (!(await askConfirm({
      title: 'Money received?',
      text: `<strong>${rs(a)}</strong> from <strong>${esc(x.name)}</strong> in ${how}.<br>${rest > 0 ? `<strong>${rs(rest)}</strong> still owed — still banned.` : 'All paid — <strong>can play again</strong>.'}`,
      yes: `Yes, received ${rs(a)}`,
    }))) return;
    try {
      await api('POST', `/api/defaulters/${x.id}/receive`, { amount: a, payment: how, client_key: key });
      closeSheet(); toast(rest > 0 ? `${rs(a)} received from ${x.name}.` : `${x.name} cleared — can play again.`); viewDefaulters();
    } catch (err) { errBox(sh, err.message); }
  });
  $('#rename', sh).onclick = () => renameSheet({ current: x.name, what: 'defaulter', id: x.id, note: `Club defaulter · owes ${rs(x.left_amount)}`, after: viewDefaulters });
  $('#more', sh).onclick = () => addMoreDefaulterSheet(x);
  $('#del', sh)?.addEventListener('click', (e) => busy(e.currentTarget, async () => {
    if (!(await askConfirm({ title: 'Take off the list?', text: `Only if <strong>${esc(x.name)}</strong> was added by mistake. ${rs(x.amount)} is removed from the defaulter list.`, yes: 'Take off the list', danger: true }))) return;
    try { await api('POST', `/api/defaulters/${x.id}/delete`, { reason: 'Added by mistake' }); closeSheet(); toast('Taken off the list.'); viewDefaulters(); } catch (err) { errBox(sh, err.message); }
  }));
}

// ── Admin: take an order ────────────────────────────────────────────────
async function viewOrder() {
  const main = frame({ title: 'Order', sub: 'Take an order yourself', wide: true });
  const go = (href, icon, label, sub) => `<a href="#${href}" class="btn big block" style="justify-content:flex-start;gap:14px;text-align:left;min-height:76px;padding:12px 18px;line-height:1.3">
    ${icon.replace('width="20" height="20"', 'width="28" height="28"')}<span class="grow"><span style="display:block">${label}</span><span class="muted" style="font-size:14px;font-weight:600">${sub}</span></span>${I.chev}</a>`;
  main.innerHTML = `
    <div class="stack" style="max-width:560px">
      ${go('/tea', I.cup, 'Tea order', 'Tea, doodh patti, paratha…')}
      ${go('/snooker', I.table, 'Snooker tables', 'Games, items on the table, bill')}
      ${go('/snooker/counter', I.bag, 'Counter only', 'No table — just cigarettes, Lays or a drink')}
    </div>`;
}

// ── Start ───────────────────────────────────────────────────────────────
function offlineBanner() {
  $('.offline')?.remove();
  if (navigator.onLine) return;
  const b = document.createElement('div');
  b.className = 'offline';
  b.textContent = 'No internet — sales can\'t be saved until it comes back.';
  document.body.appendChild(b);
}
window.addEventListener('online', () => { offlineBanner(); render(); });
window.addEventListener('offline', offlineBanner);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && S.user && !sheetOpen() && /^#\/(snooker|admin)?$/.test(location.hash)) render();
});

// ── Updates ─────────────────────────────────────────────────────────────
// Reload straight away when nothing is in progress. If a sale or bill is half done,
// show a bar instead so nothing typed is lost.
async function checkForUpdate() {
  let live;
  try {
    live = (await (await fetch(`version.json?t=${Date.now()}`, { cache: 'no-store' })).json()).v;
  } catch { return; }
  if (!(live > APP_VERSION)) return;
  navigator.serviceWorker?.getRegistration().then((r) => r?.update()).catch(() => {});
  const busyNow = sheetOpen() || S.carts.tea.size || S.carts.snooker.size;
  let tried = null;
  try { tried = sessionStorage.getItem('sc_reloaded_for'); } catch { /* private mode */ }
  if (!busyNow && tried !== String(live)) {
    try { sessionStorage.setItem('sc_reloaded_for', String(live)); } catch { /* private mode */ }
    location.reload();
    return;
  }
  if ($('.update-bar')) return;
  const bar = document.createElement('div');
  bar.className = 'update-bar';
  bar.innerHTML = '<span>New update ready</span><button class="btn small primary">Update now</button>';
  $('button', bar).onclick = () => location.reload();
  document.body.appendChild(bar);
}
document.addEventListener('visibilitychange', () => {
  if (!onScreen()) return;
  checkForUpdate();
  // Back on screen after a pause: catch up once (timers were resting while hidden). Only the
  // look-only screens are redrawn, so a half-built order on the Counter is never wiped.
  const redraw = ['#/admin', '#/snooker'].includes(location.hash);
  if (S.user && !sheetOpen()) loadDay(true).then(() => { if (redraw && !sheetOpen()) render(); }).catch(() => {});
});
setInterval(checkForUpdate, 60000);
setInterval(async () => {          // another phone may open or close the day
  if (!S.user || !onScreen()) return;
  const was = JSON.stringify(S.day?.open?.day ?? null);
  await loadDay(true);
  if (JSON.stringify(S.day?.open?.day ?? null) !== was && !sheetOpen()) render();
}, 30000);

// No zoom (asked 23 Oct). iPhone Safari ignores user-scalable=no, so block pinch here too.
['gesturestart', 'gesturechange', 'gestureend'].forEach((ev) => document.addEventListener(ev, (e) => e.preventDefault()));
document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('sw.js').catch(() => { /* app still works without it */ });
}
offlineBanner();
render();
checkForUpdate();
