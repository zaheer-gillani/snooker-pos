// Snooker & Tea Club — server (Cloudflare Worker + D1)
// Roles: admin = everything · tea = tea counter, today only · snooker = tables + counter, today only

const PKT = 5 * 3600 * 1000;                 // Pakistan is UTC+5, no daylight saving
const SESSION_DAYS = 30;
const MAX_FAILS = 5;
const LOCK_MS = 10 * 60 * 1000;

const dayOf = (ms) => new Date(ms + PKT).toISOString().slice(0, 10);
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const fail = (status, message) => { throw new HttpError(status, message); };

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store',
      // Same safety headers as web/_headers gives the app pages.
      'strict-transport-security': 'max-age=31536000', 'x-content-type-options': 'nosniff',
      'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
    },
  });

// ── Input helpers ───────────────────────────────────────────────────────
function str(v, max = 120) { return String(v ?? '').trim().slice(0, max); }
function num(v, { min = -1e12, max = 1e12, name = 'Value' } = {}) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < min || n > max) fail(400, `${name} is not a valid number.`);
  return n;
}
function int(v, opts) { return Math.round(num(v, opts)); }
function oneOf(v, list, name) {
  if (!list.includes(v)) fail(400, `${name} must be one of: ${list.join(', ')}.`);
  return v;
}
function isDay(s) { return /^\d{4}-\d{2}-\d{2}$/.test(s || ''); }
function isMonth(s) { return /^\d{4}-\d{2}$/.test(s || ''); }

// ── Crypto ──────────────────────────────────────────────────────────────
const enc = new TextEncoder();
const toHex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const fromHex = (h) => new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16)));
function randomHex(bytes) { const a = new Uint8Array(bytes); crypto.getRandomValues(a); return toHex(a); }
async function sha256(s) { return toHex(await crypto.subtle.digest('SHA-256', enc.encode(s))); }
async function hashPin(pin, saltHex) {
  const key = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: fromHex(saltHex), iterations: 100000 }, key, 256);
  return toHex(bits);
}
function sameText(a, b) {
  if (a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
function checkPin(pin, role) {
  const p = String(pin ?? '');
  const min = role === 'admin' ? 6 : 4;
  if (p.length < min) fail(400, `Password must be at least ${min} characters.`);
  if (p.length > 64) fail(400, 'Password is too long.');
  return p;
}

// ── DB helpers ──────────────────────────────────────────────────────────
// Wraps the D1 binding so every statement adds the rows it read to `tally.read`.
// first() is answered from all() so its row count is known; the result is the same first row.
function countingDB(db, tally, debug) {
  const add = (r, sql) => {
    const n = r?.meta?.rows_read || 0;
    tally.read += n;
    if (debug && n >= 200) console.log(`[rows ${n}] ${String(sql).replace(/\s+/g, ' ').slice(0, 170)}`);   // local check only
    return r;
  };
  const wrap = (st, sql) => ({
    st,
    bind: (...b) => wrap(st.bind(...b), sql),
    all: async () => add(await st.all(), sql),
    first: async () => (add(await st.all(), sql).results[0] ?? null),
    run: async () => add(await st.run(), sql),
  });
  return {
    prepare: (sql) => wrap(db.prepare(sql), sql),
    batch: async (list) => { const rs = await db.batch(list.map((x) => x.st || x)); rs.forEach((r) => add(r, 'batch')); return rs; },
  };
}

const all = async (env, sql, ...b) => (await env.DB.prepare(sql).bind(...b).all()).results;
const first = (env, sql, ...b) => env.DB.prepare(sql).bind(...b).first();
const run = (env, sql, ...b) => env.DB.prepare(sql).bind(...b).run();
const stmt = (env, sql, ...b) => env.DB.prepare(sql).bind(...b);

async function audit(env, user, action, entity, entityId, detail) {
  await run(env, 'INSERT INTO audit (user_id, action, entity, entity_id, detail, created_at) VALUES (?,?,?,?,?,?)',
    user.id, action, entity, entityId ?? null, typeof detail === 'string' ? detail : JSON.stringify(detail ?? ''), Date.now());
}

async function getSetting(env, key, fallback = '') {
  const row = await first(env, 'SELECT value FROM settings WHERE key = ?', key);
  return row ? row.value : fallback;
}

async function nextReceiptNo(env, side) {
  const row = await first(env,
    "UPDATE settings SET value = CAST(value AS INTEGER) + 1 WHERE key = 'receipt_seq' RETURNING value");
  return `${side === 'tea' ? 'T' : 'S'}-${String(row.value).padStart(5, '0')}`;
}

// ── Sessions ────────────────────────────────────────────────────────────
async function newSession(env, userId) {
  const token = randomHex(32);
  const now = Date.now();
  await run(env, 'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?,?,?,?)',
    await sha256(token), userId, now, now + SESSION_DAYS * 86400000);
  return token;
}

async function currentUser(request, env) {
  const h = request.headers.get('authorization') || '';
  const token = h.startsWith('Bearer ') ? h.slice(7).trim() : '';
  if (!/^[0-9a-f]{64}$/.test(token)) return null;
  const tokenHash = await sha256(token);
  const row = await first(env,
    `SELECT u.id, u.name, u.username, u.role, s.expires_at FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token_hash = ? AND u.active = 1`, tokenHash);
  if (!row) return null;
  const now = Date.now();
  if (row.expires_at < now) {
    await run(env, 'DELETE FROM sessions WHERE token_hash = ?', tokenHash);
    return null;
  }
  // Keep a phone that is used every day signed in.
  if (row.expires_at - now < (SESSION_DAYS - 1) * 86400000) {
    await run(env, 'UPDATE sessions SET expires_at = ? WHERE token_hash = ?', now + SESSION_DAYS * 86400000, tokenHash);
  }
  return { id: row.id, name: row.name, username: row.username, role: row.role, tokenHash };
}

const publicUser = (u) => ({ id: u.id, name: u.name, username: u.username, role: u.role });

// Which counter a user may sell on.
function sideFor(user, requested) {
  if (user.role === 'admin') return oneOf(requested, ['tea', 'snooker'], 'Side');
  return user.role;
}

// ── Setup / login ───────────────────────────────────────────────────────
async function status(env) {
  const users = await first(env, 'SELECT COUNT(*) AS n FROM users');
  return {
    setup_needed: users.n === 0,
    business_name: await getSetting(env, 'business_name', 'Snooker & Tea Club'),
    business_place: await getSetting(env, 'business_place', ''),
    today: dayOf(Date.now()),
  };
}

async function setup(env, body) {
  const users = await first(env, 'SELECT COUNT(*) AS n FROM users');
  if (users.n > 0) fail(403, 'Setup is already done. Sign in instead.');
  const name = str(body.name, 60) || 'Admin';
  const username = str(body.username, 30).toLowerCase();
  if (!/^[a-z0-9._-]{3,30}$/.test(username)) fail(400, 'Username: 3–30 letters or numbers, no spaces.');
  const pin = checkPin(body.pin, 'admin');
  const salt = randomHex(16);
  const now = Date.now();
  const res = await run(env,
    "INSERT INTO users (name, username, role, pin_hash, pin_salt, created_at) VALUES (?,?,'admin',?,?,?)",
    name, username, await hashPin(pin, salt), salt, now);
  const userId = res.meta.last_row_id;

  if ((await getSetting(env, 'seeded', '0')) !== '1') {
    await env.DB.batch([
      stmt(env, "INSERT INTO game_types (name, mode, price, sort) VALUES ('Basic game', 'per_person', 50, 1)"),
      stmt(env, "INSERT INTO game_types (name, mode, price, sort) VALUES ('50 points', 'per_person', 50, 2)"),
      stmt(env, "INSERT INTO game_types (name, mode, price, sort) VALUES ('100 points', 'per_person', 100, 3)"),
      stmt(env, "INSERT INTO game_types (name, mode, price, sort) VALUES ('Double century (200 pts)', 'per_person', 300, 4)"),
      stmt(env, "INSERT OR REPLACE INTO settings (key, value) VALUES ('start_month', ?)", dayOf(now).slice(0, 7)),
      stmt(env, "UPDATE settings SET value = '1' WHERE key = 'seeded'"),
    ]);
  }
  const token = await newSession(env, userId);
  return { token, user: { id: userId, name, username, role: 'admin' } };
}

async function login(env, body) {
  const username = str(body.username, 30).toLowerCase();
  const pin = String(body.pin ?? '');
  const u = await first(env, 'SELECT * FROM users WHERE username = ?', username);
  const now = Date.now();
  if (!u || !u.active) {
    await hashPin(pin || 'x', '00'.repeat(16));   // same delay whether or not the user exists
    fail(401, 'Wrong username or password.');
  }
  if (u.locked_until > now) {
    const mins = Math.ceil((u.locked_until - now) / 60000);
    fail(429, `Too many wrong tries. Try again in ${mins} minute${mins === 1 ? '' : 's'}.`);
  }
  const ok = sameText(await hashPin(pin, u.pin_salt), u.pin_hash);
  if (!ok) {
    const fails = u.fails + 1;
    await run(env, 'UPDATE users SET fails = ?, locked_until = ? WHERE id = ?',
      fails >= MAX_FAILS ? 0 : fails, fails >= MAX_FAILS ? now + LOCK_MS : 0, u.id);
    fail(401, 'Wrong username or password.');
  }
  await run(env, 'UPDATE users SET fails = 0, locked_until = 0 WHERE id = ?', u.id);
  await run(env, 'DELETE FROM sessions WHERE expires_at < ?', now);
  return { token: await newSession(env, u.id), user: publicUser(u) };
}

async function changeOwnPin(env, user, body) {
  const u = await first(env, 'SELECT * FROM users WHERE id = ?', user.id);
  if (!sameText(await hashPin(String(body.old ?? ''), u.pin_salt), u.pin_hash)) fail(400, 'Current password is wrong.');
  const pin = checkPin(body.pin, u.role);
  const salt = randomHex(16);
  await run(env, 'UPDATE users SET pin_hash = ?, pin_salt = ? WHERE id = ?', await hashPin(pin, salt), salt, u.id);
  await run(env, 'DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', u.id, user.tokenHash);
  await audit(env, user, 'change_password', 'user', u.id, 'Own password changed');
  return { ok: true };
}

// ── Business day (Open day / Close day) ─────────────────────────────────
// Sales belong to the day that is open, not to the clock: a bill at 1 AM still
// counts for the day that was opened in the afternoon.
const openDay = (env) => first(env,
  `SELECT d.*, u.name AS opened_by_name FROM business_days d LEFT JOIN users u ON u.id = d.opened_by
   WHERE d.closed_at IS NULL ORDER BY d.opened_at DESC LIMIT 1`);
const lastDay = (env) => first(env,
  `SELECT d.*, u.name AS closed_by_name FROM business_days d LEFT JOIN users u ON u.id = d.closed_by
   ORDER BY d.day DESC LIMIT 1`);
// The day the screens show: the open day, or the last one, or the calendar day.
async function viewDay(env) {
  const [open, last] = await Promise.all([openDay(env), lastDay(env)]);   // asked together: one round trip
  return open?.day || last?.day || dayOf(Date.now());
}
async function saleDay(env) {
  const d = await openDay(env);
  if (!d) fail(409, 'The day is closed. Tap "Open day" at the top first.');
  return d.day;
}

async function dayInfo(env) {
  return { open: await openDay(env), last: await lastDay(env), calendar: dayOf(Date.now()) };
}

async function openTheDay(env, user, body) {
  const today = dayOf(Date.now());
  const date = isDay(body.date) ? body.date : today;
  if (date > today) fail(400, 'You can\'t open a day in the future.');
  if (date < dayOf(Date.now() - 7 * 86400000)) fail(400, 'Pick a date from the last 7 days.');
  const open = await openDay(env);
  if (open) fail(409, `${open.day} is already open. Close it first.`);
  const now = Date.now();
  const old = await first(env, 'SELECT * FROM business_days WHERE day = ?', date);
  if (old) {
    await run(env, 'UPDATE business_days SET closed_at = NULL, closed_by = NULL WHERE day = ?', date);
    await audit(env, user, 'reopen_day', 'day', null, `Opened ${date} again`);
  } else {
    await run(env, 'INSERT INTO business_days (day, opened_at, opened_by) VALUES (?,?,?)', date, now, user.id);
    await audit(env, user, 'open_day', 'day', null, `Opened ${date}`);
  }
  return dayInfo(env);
}

async function daySummary(env, user, day) {
  const rows = await all(env,
    "SELECT side, COUNT(*) AS receipts, SUM(total) AS total FROM sales WHERE +status = 'ok' AND day = ? GROUP BY side", day);
  const pick = (side) => rows.find((r) => r.side === side) || { receipts: 0, total: 0 };
  const playing = (await first(env, "SELECT COUNT(*) AS n FROM table_games WHERE status = 'running'")).n;
  const showMoney = user.role !== 'tea';
  const side = (k) => ({ receipts: pick(k).receipts, ...(showMoney ? { total: r2(pick(k).total) } : {}) });
  const given = await first(env,
    "SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS total FROM sales WHERE udhaar = 1 AND pay_for IS NULL AND sale_day = ? AND status != 'deleted'", day);
  const pend = await first(env,
    "SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS total FROM sales WHERE udhaar = 2 AND pay_for IS NULL AND sale_day = ? AND status != 'deleted'", day);
  const received = await first(env,
    "SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS total FROM sales WHERE udhaar >= 1 AND +status = 'ok' AND day = ?", day);
  return {
    day, playing, snooker: side('snooker'), tea: side('tea'),
    ...(showMoney ? { total: r2(pick('snooker').total + pick('tea').total) } : {}),
    udhaar_given: { n: given.n, ...(showMoney ? { total: r2(given.total) } : {}) },
    pending_given: { n: pend.n, ...(showMoney ? { total: r2(pend.total) } : {}) },
    udhaar_received: { n: received.n, ...(showMoney ? { total: r2(received.total) } : {}) },
  };
}

// ── Tea counter dashboard ───────────────────────────────────────────────
// One tea cup item, quick cash / online / free sales, pending tabs, and a fixed daily cost list.
async function teaCup(env) {
  let cup = await first(env, "SELECT * FROM items WHERE side = 'tea' AND kind = 'sale' AND active = 1 AND lower(name) IN ('tea', 'tea cup') ORDER BY id LIMIT 1");
  if (!cup) {
    const res = await run(env, "INSERT INTO items (name, side, kind, price, cost, unit, sort, created_at) VALUES ('Tea', 'tea', 'sale', 80, 0, 'cup', 1, ?)", Date.now());
    cup = await first(env, 'SELECT * FROM items WHERE id = ?', res.meta.last_row_id);
  }
  return cup;
}
async function teaCosts(env) {
  try { return JSON.parse(await getSetting(env, 'tea_daily_costs', '[]')); } catch { return []; }
}
const costTotal = (list) => r2(list.reduce((a, c) => a + (Number(c.qty) || 0) * (Number(c.price) || 0), 0));

async function teaDayNumbers(env, cupId, from, to) {
  return all(env,
    `SELECT s.day,
       SUM(CASE WHEN l.item_id = ? AND l.price > 0 THEN l.qty ELSE 0 END) AS cups_paid,
       SUM(CASE WHEN l.item_id = ? AND l.price = 0 THEN l.qty ELSE 0 END) AS cups_free,
       SUM(l.amount) AS sales,
       SUM(CASE WHEN s.payment = 'cash' THEN l.amount ELSE 0 END) AS cash,
       SUM(CASE WHEN s.payment = 'online' THEN l.amount ELSE 0 END) AS online
     FROM sales s JOIN sale_lines l ON l.sale_id = s.id
     WHERE s.side = 'tea' AND +s.status = 'ok' AND s.day BETWEEN ? AND ? GROUP BY s.day ORDER BY s.day`,
    cupId, cupId, from, to);
}

// The business day a moment belongs to (the day that was open then), else the calendar day.
// `days` = all business days, newest first — loaded once instead of one lookup per log row.
const businessDays = (env) => all(env, 'SELECT day, opened_at, closed_at FROM business_days ORDER BY opened_at DESC');
function dayAt(days, ts) {
  const b = days.find((x) => x.opened_at <= ts && (x.closed_at == null || x.closed_at >= ts));
  return b ? b.day : dayOf(ts);
}

// Tea MADE per day (the Tea tab counts by the day the tea was made, to match the milk):
//   cups sold that day (counter, free, tables, udhaar — by the bill's own day)
// + pending cups written that day (from the log rows the pending screens write).
// Money RECEIVED is still counted on the day it comes in, for the total profit/loss.
const PEND_NEW = /: (\d+) cups? pending$/;        // teaPendingNew writes "Name: 3 cups pending"
const PEND_CHANGE = /: (\d+) → (\d+) cups$/;      // teaPendingSet writes "Name: 3 → 4 cups"
async function teaMadeByDay(env, cupId, from, to) {
  const made = new Map();
  const get = (d) => {
    if (!made.has(d)) made.set(d, { day: d, sold: 0, free: 0, pending: 0, adjust: 0, value: 0 });
    return made.get(d);
  };
  const [direct, madeRows, sinceRow, adjustRows] = await Promise.all([all(env,
    `SELECT s.sale_day AS d,
       SUM(CASE WHEN l.item_id = ? AND l.price > 0 THEN l.qty ELSE 0 END) AS sold,
       SUM(CASE WHEN l.item_id = ? AND l.price = 0 THEN l.qty ELSE 0 END) AS free,
       SUM(l.amount) AS value
     FROM sales s JOIN sale_lines l ON l.sale_id = s.id
     WHERE s.side = 'tea' AND s.status != 'deleted' AND s.pay_for IS NULL
       AND l.detail NOT LIKE 'Pending bill%' AND s.sale_day BETWEEN ? AND ?
     GROUP BY s.sale_day`, cupId, cupId, from, to),
  all(env, 'SELECT day, SUM(qty) AS qty FROM tea_made_log WHERE day BETWEEN ? AND ? GROUP BY day', from, to),
  first(env, 'SELECT MIN(created_at) AS t FROM tea_made_log'),
  all(env, 'SELECT day, SUM(qty) AS qty FROM tea_adjust WHERE day BETWEEN ? AND ? GROUP BY day', from, to)]);
  for (const r of adjustRows) get(r.day).adjust += r.qty;   // corrections by hand: cups only, no money
  for (const r of direct) Object.assign(get(r.d), { sold: r.sold, free: r.free, value: r2(r.value) });
  for (const r of madeRows) get(r.day).pending += r.qty;
  // Before tea_made_log existed (17 Oct), the day comes from the activity log + the open/close times.
  const since = sinceRow?.t || Date.now() + 86400000;
  const [logs, bdays] = await Promise.all([all(env,
    `SELECT a.detail, a.created_at
     FROM audit a WHERE a.action = 'tea_pending' AND a.created_at >= ? AND a.created_at < ?`,
    Date.parse(`${from}T00:00:00Z`) - PKT - 86400000, since), businessDays(env)]);
  for (const a of logs) {
    const d = dayAt(bdays, a.created_at);
    if (d < from || d > to) continue;
    const n = a.detail.match(PEND_NEW);
    const c = a.detail.match(PEND_CHANGE);
    if (n) get(d).pending += Number(n[1]);
    else if (c) get(d).pending += Number(c[2]) - Number(c[1]);
  }
  return made;
}
// Pending bills paid TODAY for tea made on an EARLIER day: shown apart, not in today's tea sale.
// Each bill is replayed from its log: cups added go in by the day they were made, a payment
// takes the oldest cups first, and cups taken off by mistake come off the newest.
const PEND_PAID = /: (\d+) of \d+ cups · Rs/;
const PEND_UNDONE = /payment log #(\d+) undone/;     // teaPaymentUndo writes "… (payment log #123 undone)"      // teaPendingReceive writes "Name: 2 of 4 cups · Rs 160 …"
async function earlierPendingPaid(env, day) {
  const paid = await all(env,
    `SELECT s.id, s.customer, s.payment, SUM(l.amount) AS amount, SUM(l.qty) AS cups,
       COALESCE(
         (SELECT a.id FROM audit a WHERE +a.action = 'tea_received' AND +a.entity = 'tea_tab'
            AND a.created_at BETWEEN s.created_at AND s.created_at + 60000
            AND substr(a.detail, 1, length(s.customer) + 1) = s.customer || ':' ORDER BY a.created_at LIMIT 1),
         -- receipt renamed since: match the payment log row by the cups paid instead
         (SELECT a.id FROM audit a WHERE +a.action = 'tea_received' AND +a.entity = 'tea_tab'
            AND a.created_at BETWEEN s.created_at AND s.created_at + 60000
            AND a.detail LIKE '%: ' || (SELECT CAST(SUM(x.qty) AS INTEGER) FROM sale_lines x WHERE x.sale_id = s.id) || ' of %'
            ORDER BY a.created_at LIMIT 1)) AS audit_id
     FROM sales s JOIN sale_lines l ON l.sale_id = s.id
     WHERE s.side = 'tea' AND +s.status = 'ok' AND s.day = ? AND l.detail LIKE 'Pending bill%' GROUP BY s.id`, day);
  const wanted = new Map(paid.filter((p) => p.audit_id).map((p) => [p.audit_id, p]));
  if (!wanted.size) return [];
  const ids = JSON.stringify([...wanted.keys()]);
  const [sinceRow, logs, made, bdays] = await Promise.all([first(env, 'SELECT MIN(created_at) AS t FROM tea_made_log'), all(env,
    `SELECT a.id, a.action, a.entity_id AS tab, a.detail, a.created_at
     FROM audit a WHERE a.entity = 'tea_tab' AND a.action IN ('tea_pending', 'tea_received', 'tea_unpaid')
       AND a.entity_id IN (SELECT entity_id FROM audit WHERE id IN (SELECT value FROM json_each(?)))`, ids),
  all(env,
    `SELECT tab_id AS tab, day, qty, created_at FROM tea_made_log
     WHERE tab_id IN (SELECT entity_id FROM audit WHERE id IN (SELECT value FROM json_each(?)))`, ids), businessDays(env)]);
  const since = sinceRow?.t || Date.now() + 86400000;
  // Payments whose receipt was deleted never happened: skip them in the replay.
  const undone = new Set(logs.filter((a) => a.action === 'tea_unpaid').map((a) => Number((a.detail.match(PEND_UNDONE) || [])[1])));
  const events = [
    ...made.map((m) => ({ tab: m.tab, at: m.created_at, day: m.day, add: m.qty })),
    ...logs.map((a) => {
      const d = dayAt(bdays, a.created_at);
      if (a.action === 'tea_unpaid' || undone.has(a.id)) return null;
      if (a.action === 'tea_received') {
        const p = a.detail.match(PEND_PAID);
        return p && { tab: a.tab, at: a.created_at, pay: Number(p[1]), audit: a.id };
      }
      if (a.created_at >= since) return null;        // tea_made_log has these from here on
      const n = a.detail.match(PEND_NEW);
      const c = a.detail.match(PEND_CHANGE);
      return { tab: a.tab, at: a.created_at, day: d, add: n ? Number(n[1]) : c ? Number(c[2]) - Number(c[1]) : 0 };
    }),
  ].filter(Boolean).sort((x, y) => x.at - y.at);
  const tabs = new Map();                            // tab → { first, lots: [{day, qty}] oldest first }
  const out = [];
  for (const e of events) {
    if (!tabs.has(e.tab)) tabs.set(e.tab, { first: e.day || day, lots: [] });
    const t = tabs.get(e.tab);
    if (e.add > 0) {
      const last = t.lots[t.lots.length - 1];
      if (last && last.day === e.day) last.qty += e.add; else t.lots.push({ day: e.day, qty: e.add });
    } else if (e.add < 0) {
      let left = -e.add;
      while (left > 0 && t.lots.length) {
        const last = t.lots[t.lots.length - 1];
        const k = Math.min(left, last.qty);
        last.qty -= k; left -= k;
        if (!last.qty) t.lots.pop();
      }
    } else if (e.pay) {
      let left = e.pay, cups = 0, from = null;
      while (left > 0) {
        const lot = t.lots[0] || { day: t.first, qty: left };   // log short: count it from the bill's first day
        const k = Math.min(left, lot.qty);
        if (lot.day < day) { cups += k; from = from && from < lot.day ? from : lot.day; }
        left -= k;
        if (t.lots[0]) { lot.qty -= k; if (!lot.qty) t.lots.shift(); }
      }
      const p = wanted.get(e.audit);
      if (p && cups) {
        const n = Math.min(cups, p.cups);
        out.push({ ...p, cups: n, amount: r2(p.amount * n / p.cups), made_day: from });
      }
    }
  }
  return out;
}
// Money received on `day` for bills made on an EARLIER day (his rule, 23 Oct): not today's sales,
// shown apart, still in the Profit tab. A paid older bill keeps the day it was made in sale_day
// (whole bill paid, or a part-payment receipt), and tea pending bills are split by the cups' made day.
async function olderPaid(env, day) {
  const [rows, teaPending] = await Promise.all([
    all(env,
      `SELECT s.id, s.receipt_no, s.side, s.customer, s.payment, s.total, s.sale_day FROM sales s
       WHERE +s.status = 'ok' AND s.day = ? AND s.sale_day < s.day ORDER BY s.id`, day),
    earlierPendingPaid(env, day),
  ]);
  const bills = [
    ...rows.map((r) => ({ id: r.id, side: r.side, name: r.customer, receipt_no: r.receipt_no, amount: r2(r.total), payment: r.payment, made_day: r.sale_day })),
    ...teaPending.map((p) => ({ id: p.id, side: 'tea', name: p.customer, cups: p.cups, amount: r2(p.amount), payment: p.payment, made_day: p.made_day })),
  ];
  const sum = (side, pay) => r2(bills.filter((b) => (!side || b.side === side) && (!pay || b.payment === pay)).reduce((a, b) => a + b.amount, 0));
  const part = (side) => ({ total: sum(side), cash: sum(side, 'cash'), online: sum(side, 'online'), n: bills.filter((b) => !side || b.side === side).length });
  return { bills, tea: part('tea'), snooker: part('snooker'), all: part(null) };
}

// Every tea pending bill replayed from its log, to know for each day the tea was MADE how much
// money has come in for it so far (whenever paid) and how many of its cups are still unpaid.
// Payments take the oldest cups first; cups removed by mistake come off the newest; a cancelled
// bill's cups are neither paid nor owed; a payment whose receipt is no longer paid (deleted without
// the v27 undo, or edited into udhaar) took the cups off the bill with no money — an udhaar receipt
// counts as collected only through its own payments.
const PEND_PAID_RS = /: (\d+)(?: of \d+)? cups? · Rs ([\d.]+) received/;
async function teaTabLedger(env, from) {
  const [tabs, sinceRow] = await Promise.all([
    all(env, `SELECT id, status FROM tea_tabs WHERE status = 'open' OR day >= ?
      OR id IN (SELECT tab_id FROM tea_made_log WHERE day >= ?)`, from, from),
    first(env, 'SELECT MIN(created_at) AS t FROM tea_made_log'),
  ]);
  const paid = new Map();
  const unpaid = new Map();
  if (!tabs.length) return { paid, unpaid };
  const ids = JSON.stringify(tabs.map((t) => t.id));
  const since = sinceRow?.t || Date.now() + 86400000;
  const [logs, made, dead, bdays] = await Promise.all([
    all(env,
      `SELECT a.id, a.action, a.entity_id AS tab, a.detail, a.created_at
       FROM audit a WHERE a.entity = 'tea_tab' AND a.action IN ('tea_pending', 'tea_received', 'tea_unpaid', 'tea_cancel')
         AND a.entity_id IN (SELECT value FROM json_each(?))`, ids),
    all(env, 'SELECT tab_id AS tab, day, qty, created_at FROM tea_made_log WHERE tab_id IN (SELECT value FROM json_each(?))', ids),
    all(env,
      `SELECT s.created_at, s.customer, s.receipt_no, CAST(SUM(l.qty) AS INTEGER) AS cups FROM sales s JOIN sale_lines l ON l.sale_id = s.id
       WHERE s.status IN ('deleted', 'udhaar') AND s.side = 'tea' AND l.detail LIKE 'Pending bill%' GROUP BY s.id`),
    businessDays(env),
  ]);
  const undone = new Set(logs.filter((a) => a.action === 'tea_unpaid').map((a) => Number((a.detail.match(PEND_UNDONE) || [])[1])));
  const noMoney = new Set();
  // Each unpaid receipt → its own payment log row: written just after it, same cups; same name first, then nearest.
  const undoneReceipts = logs.filter((a) => a.action === 'tea_unpaid').map((a) => a.detail);
  for (const d of dead) {
    if (undoneReceipts.some((t) => t.includes(`receipt ${d.receipt_no} deleted`))) continue;   // v27 undo already put it right
    const a = logs.filter((x) => x.action === 'tea_received' && !undone.has(x.id) && !noMoney.has(x.id)
      && x.created_at >= d.created_at && x.created_at <= d.created_at + 60000 && Number((x.detail.match(PEND_PAID_RS) || [])[1]) === d.cups)
      .sort((x, y) => (y.detail.startsWith(`${d.customer}:`) - x.detail.startsWith(`${d.customer}:`)) || (x.created_at - y.created_at))[0];
    if (a) noMoney.add(a.id);
  }
  const events = [
    ...made.map((m) => ({ tab: m.tab, at: m.created_at, day: m.day, add: m.qty })),
    ...logs.map((a) => {
      if (a.action === 'tea_unpaid' || undone.has(a.id)) return null;
      if (a.action === 'tea_cancel') return { tab: a.tab, at: a.created_at, cancel: true };
      if (a.action === 'tea_received') {
        const p = a.detail.match(PEND_PAID_RS);
        return p && { tab: a.tab, at: a.created_at, pay: Number(p[1]), money: noMoney.has(a.id) ? 0 : Number(p[2]) };
      }
      if (a.created_at >= since) return null;        // tea_made_log has these from here on
      const n = a.detail.match(PEND_NEW);
      const c = a.detail.match(PEND_CHANGE);
      return { tab: a.tab, at: a.created_at, day: dayAt(bdays, a.created_at), add: n ? Number(n[1]) : c ? Number(c[2]) - Number(c[1]) : 0 };
    }),
  ].filter(Boolean).sort((x, y) => x.at - y.at);
  const state = new Map();                            // tab → { first, lots: [{day, qty}] oldest first }
  const addTo = (m, d, v) => m.set(d, r2((m.get(d) || 0) + v));
  for (const e of events) {
    if (!state.has(e.tab)) state.set(e.tab, { first: null, lots: [] });
    const t = state.get(e.tab);
    if (!t.first && e.day) t.first = e.day;
    if (e.cancel) { t.lots = []; continue; }
    if (e.add > 0) {
      const last = t.lots[t.lots.length - 1];
      if (last && last.day === e.day) last.qty += e.add; else t.lots.push({ day: e.day, qty: e.add });
    } else if (e.add < 0) {
      let left = -e.add;
      while (left > 0 && t.lots.length) {
        const last = t.lots[t.lots.length - 1];
        const k = Math.min(left, last.qty);
        last.qty -= k; left -= k;
        if (!last.qty) t.lots.pop();
      }
    } else if (e.pay) {
      const per = e.money / e.pay;
      let left = e.pay;
      while (left > 0) {
        const lot = t.lots[0] || { day: t.first || dayOf(e.at), qty: left };   // log short: count it from the bill's first day
        const k = Math.min(left, lot.qty);
        addTo(paid, lot.day, per * k);
        left -= k;
        if (t.lots[0]) { lot.qty -= k; if (!lot.qty) t.lots.shift(); }
      }
    }
  }
  const open = new Set(tabs.filter((t) => t.status === 'open').map((t) => t.id));
  for (const [id, t] of state) {
    if (!open.has(id)) continue;
    for (const lot of t.lots) unpaid.set(lot.day, (unpaid.get(lot.day) || 0) + lot.qty);
  }
  return { paid, unpaid };
}

// Correct "tea made" for the day on screen by hand: + cups made but not written, − cups written by
// mistake. Cup count only (for the milk check); money, sales and pending bills do not change.
async function teaAdjust(env, user, body) {
  const qty = int(body.qty, { min: -200, max: 200, name: 'Cups' });
  if (!qty) fail(400, 'Choose how many cups to add or take off.');
  const reason = str(body.reason, 120);
  if (!reason) fail(400, 'Write why (e.g. staff tea, wasted, not written).');
  const day = await viewDay(env);
  const cup = await teaCup(env);
  const now = (await teaMadeByDay(env, cup.id, day, day)).get(day) || { sold: 0, free: 0, pending: 0, adjust: 0 };
  const cups = now.sold + now.free + now.pending + now.adjust;
  if (cups + qty < 0) fail(400, `Only ${cups} cups are counted for ${day}.`);
  await run(env, 'INSERT INTO tea_adjust (day, qty, reason, created_by, created_at) VALUES (?,?,?,?,?)', day, qty, reason, user.id, Date.now());
  await audit(env, user, 'tea_adjust', 'tea', null,
    `Tea made ${day}: ${qty > 0 ? '+' : ''}${qty} cup${Math.abs(qty) > 1 ? 's' : ''} (${reason}) · ${cups} → ${cups + qty} cups · count only, no money`);
  return { ok: true, day, cups: cups + qty };
}

async function teaMilk(env) {
  try { return { kg: 12, cups_per_kg: 8, ...JSON.parse(await getSetting(env, 'tea_milk', '{}')) }; } catch { return { kg: 12, cups_per_kg: 8 }; }
}
async function teaSetMilk(env, user, body) {
  const milk = { kg: num(body.kg, { min: 0, max: 1000, name: 'Milk kg' }), cups_per_kg: num(body.cups_per_kg, { min: 1, max: 100, name: 'Cups per kg' }) };
  await run(env, "INSERT OR REPLACE INTO settings (key, value) VALUES ('tea_milk', ?)", JSON.stringify(milk));
  await audit(env, user, 'tea_costs', 'settings', null, `Milk check: ${milk.kg} kg a day × ${milk.cups_per_kg} cups per kg = ${milk.kg * milk.cups_per_kg} cups`);
  return { ok: true };
}

async function teaDash(env) {
  // Speed (23 Oct): questions that don't depend on each other are sent together (Promise.all),
  // so the screen needs ~4 round trips to the database instead of ~34. The answers are the same.
  const [cup, day, costs, pending, milk, open] = await Promise.all([
    teaCup(env), viewDay(env), teaCosts(env),
    all(env, "SELECT * FROM tea_tabs WHERE status = 'open' ORDER BY id"), teaMilk(env), openDay(env),
  ]);
  const dailyCost = costTotal(costs);
  const blank = { cups_paid: 0, cups_free: 0, sales: 0, cash: 0, online: 0 };
  // Last 30 days: only days the tea counter actually worked (tea sold or a pending bill opened),
  // so the daily cost is not charged on days the tea counter was shut.
  const from = dayOf(Date.parse(`${day}T12:00:00Z`) - 29 * 86400000);
  const [rows, manual, tabDayRows, madeMap, paidRow, older, direct, owedRows, ledger] = await Promise.all([
    teaDayNumbers(env, cup.id, from, day),
    // Costs added by hand on the Tea tab (tea expenses that are not the monthly rent).
    all(env,
      "SELECT id, category, amount, note, day, month FROM expenses WHERE side = 'tea' AND fixed_id IS NULL AND day BETWEEN ? AND ? ORDER BY day, id",
      from, day),
    all(env, 'SELECT DISTINCT day FROM tea_tabs WHERE day BETWEEN ? AND ?', from, day),
    teaMadeByDay(env, cup.id, from, day),
    first(env,
      `SELECT COALESCE(SUM(l.amount), 0) AS v FROM sales s JOIN sale_lines l ON l.sale_id = s.id
       WHERE s.side = 'tea' AND +s.status = 'ok' AND s.day = ? AND l.detail LIKE 'Pending bill%'`, day),
    olderPaid(env, day),
    // Money in so far for tea MADE on each day (whenever it was paid): counter, tables, paid udhaar
    // and part payments (all keep the made day in sale_day). Pending-bill payments come from the ledger.
    all(env,
      `SELECT s.sale_day AS d, SUM(l.amount) AS v FROM sales s JOIN sale_lines l ON l.sale_id = s.id
       WHERE s.side = 'tea' AND s.status = 'ok' AND l.detail NOT LIKE 'Pending bill%' AND s.sale_day BETWEEN ? AND ?
       GROUP BY s.sale_day`, from, day),
    all(env,
      `SELECT sale_day AS d, SUM(total - paid_amount - removed_amount) AS v FROM sales
       WHERE side = 'tea' AND status = 'udhaar' AND pay_for IS NULL AND sale_day BETWEEN ? AND ? GROUP BY sale_day`, from, day),
    teaTabLedger(env, from),
  ]);
  const earlier = older.tea.total ? older.bills.filter((b) => b.side === 'tea') : [];
  const today = rows.find((r) => r.day === day) || { day, ...blank };   // same numbers as asking for today alone
  const directOn = (d) => r2(direct.find((r) => r.d === d)?.v || 0);
  const owedOn = (d) => r2(owedRows.find((r) => r.d === d)?.v || 0);
  // His rule (23 Oct): a day's profit/loss counts money actually collected for that day's tea.
  // When yesterday's cups are paid today, the money goes back to yesterday.
  const collectedOn = (d) => r2(directOn(d) + (ledger.paid.get(d) || 0));
  const unpaidOn = (d) => r2(owedOn(d) + (ledger.unpaid.get(d) || 0) * cup.price);
  const manualOn = (d) => r2(manual.filter((m) => m.day === d).reduce((a, m) => a + m.amount, 0));
  const tabDays = tabDayRows.map((r) => r.day);
  const days = [...new Set([...rows.map((r) => r.day), ...tabDays, ...manual.map((m) => m.day), day])].sort();
  const last30 = days.map((d) => {
    const r = rows.find((x) => x.day === d) || blank;
    const sales = r2(r.sales || 0);
    const cost = r2(dailyCost + manualOn(d));
    return { day: d, cups: (r.cups_paid || 0) + (r.cups_free || 0), sales, cost, profit: r2(sales - cost) };
  });
  const madeOf = (d) => {
    const m = madeMap.get(d) || { sold: 0, free: 0, pending: 0, adjust: 0, value: 0 };
    return { ...m, cups: m.sold + m.free + m.pending + m.adjust, worth: r2(m.value + m.pending * cup.price) };
  };
  for (const row of last30) {
    const m = madeOf(row.day);
    const got = collectedOn(row.day);
    Object.assign(row, { received: row.sales, cups: m.cups, sales: m.worth, collected: got, unpaid: unpaidOn(row.day), profit: r2(got - row.cost) });
  }
  const sum = (k) => r2(last30.reduce((a, x) => a + x[k], 0));
  const madeToday = madeOf(day);
  const pendingPaidToday = paidRow.v;
  const earlierSum = (k) => r2(earlier.filter((p) => !k || p.payment === k).reduce((a, p) => a + p.amount, 0));
  return {
    day, open: !!open, cup: { id: cup.id, name: cup.name, price: cup.price },
    today: { ...today, sales: r2(today.sales || 0), cash: r2(today.cash || 0), online: r2(today.online || 0),
      cups_pending: pending.reduce((a, t) => a + t.qty, 0), manual_cost: manualOn(day),
      cost: r2(dailyCost + manualOn(day)), profit: r2(collectedOn(day) - dailyCost - manualOn(day)),
      collected: collectedOn(day), unpaid: unpaidOn(day),
      made: madeToday, pending_paid: r2(pendingPaidToday),
      sale_today: r2((today.sales || 0) - earlierSum()), sale_cash: r2((today.cash || 0) - earlierSum('cash')),
      sale_online: r2((today.online || 0) - earlierSum('online')),
      earlier_paid: { total: earlierSum(), cups: earlier.reduce((a, p) => a + (p.cups || 0), 0),
        bills: earlier.map((p) => ({ name: p.name, cups: p.cups || 0, amount: r2(p.amount), made_day: p.made_day, payment: p.payment })) } },
    milk: { ...milk, expected: Math.round(milk.kg * milk.cups_per_kg) },
    adjust_today: await all(env,
      'SELECT a.qty, a.reason, a.created_at, u.name AS by_name FROM tea_adjust a LEFT JOIN users u ON u.id = a.created_by WHERE a.day = ? ORDER BY a.id', day),
    manual_today: manual.filter((m) => m.day === day), manual_recent: [...manual].reverse().slice(0, 20),
    costs, daily_cost: dailyCost,
    pending: pending.map((t) => ({ ...t, amount: r2(t.qty * cup.price) })),
    last30, total30: { days: last30.length, cups: sum('cups'), sales: sum('sales'), received: sum('received'), collected: sum('collected'), unpaid: sum('unpaid'), cost: sum('cost'), profit: sum('profit') },
  };
}

// Sell cups now: cash, online, or free (counted as cups, no money).
async function teaCups(env, user, body) {
  const cup = await teaCup(env);
  const qty = int(body.qty, { min: 1, max: 200, name: 'Cups' });
  const how = oneOf(body.payment, ['cash', 'online', 'free'], 'Payment');
  const free = how === 'free';
  const lines = [{
    kind: 'item', item_id: cup.id, game_id: null, name: cup.name, detail: free ? 'Free' : '', qty,
    price: free ? 0 : cup.price, cost: r2(cup.cost * qty), amount: free ? 0 : r2(cup.price * qty), track: cup.track_stock,
  }];
  const id = await writeSale(env, user, {
    side: 'tea', customer: str(body.customer, 60), payment: free ? 'cash' : how, lines, clientKey: clientKeyOf(body),
  });
  if (free) await audit(env, user, 'tea_free', 'sale', id, `${qty} free cup${qty > 1 ? 's' : ''}${body.customer ? ` · ${str(body.customer, 60)}` : ''}`);
  return receipt(env, id);
}

async function openTab(env, id) {
  const t = await first(env, 'SELECT * FROM tea_tabs WHERE id = ?', id);
  if (!t || t.status !== 'open') fail(404, 'This pending bill is already closed.');
  return t;
}
async function teaPendingNew(env, user, body) {
  const name = str(body.name, 60);
  if (!name) fail(400, 'Write the name.');
  const qty = int(body.qty, { min: 1, max: 200, name: 'Cups' });
  const day = await saleDay(env);
  const res = await run(env, 'INSERT INTO tea_tabs (name, qty, day, created_at, created_by) VALUES (?,?,?,?,?)', name, qty, day, Date.now(), user.id);
  await run(env, 'INSERT INTO tea_made_log (tab_id, day, qty, created_at) VALUES (?,?,?,?)', res.meta.last_row_id, day, qty, Date.now());
  await audit(env, user, 'tea_pending', 'tea_tab', res.meta.last_row_id, `${name}: ${qty} cup${qty > 1 ? 's' : ''} pending`);
  return { id: res.meta.last_row_id };
}
async function teaPendingSet(env, user, id, body) {
  const t = await openTab(env, id);
  const qty = int(body.qty, { min: 1, max: 500, name: 'Cups' });
  await run(env, 'UPDATE tea_tabs SET qty = ? WHERE id = ?', qty, id);
  if (qty !== t.qty) {
    await run(env, 'INSERT INTO tea_made_log (tab_id, day, qty, created_at) VALUES (?,?,?,?)', id, await viewDay(env), qty - t.qty, Date.now());
  }
  await audit(env, user, 'tea_pending', 'tea_tab', id, `${t.name}: ${t.qty} → ${qty} cups`);
  return { ok: true };
}
// Receive payment for some or all cups. Cups not paid now stay on the pending bill.
async function teaPendingReceive(env, user, id, body) {
  const key = clientKeyOf(body);
  const done = await first(env, 'SELECT id FROM sales WHERE client_key = ?', key);
  if (done) return receipt(env, done.id);            // phone retried — do not take the cups off twice
  const t = await openTab(env, id);
  const payment = oneOf(body.payment, ['cash', 'online'], 'Payment');
  const qty = int(body.qty ?? t.qty, { min: 1, max: t.qty, name: 'Cups paid' });
  const rest = t.qty - qty;
  const cup = await teaCup(env);
  const lines = [{
    kind: 'item', item_id: cup.id, game_id: null, name: cup.name,
    detail: `Pending bill · ${t.name}${rest ? ` · ${rest} still pending` : ''}`, qty,
    price: cup.price, cost: r2(cup.cost * qty), amount: r2(cup.price * qty), track: cup.track_stock,
  }];
  const saleId = await writeSale(env, user, { side: 'tea', customer: t.name, payment, lines, clientKey: key });
  if (rest) {
    await run(env, 'UPDATE tea_tabs SET qty = ? WHERE id = ? AND status = ?', rest, id, 'open');
  } else {
    await run(env, "UPDATE tea_tabs SET status = 'paid', sale_id = ?, paid_at = ? WHERE id = ? AND status = 'open'", saleId, Date.now(), id);
  }
  await audit(env, user, 'tea_received', 'tea_tab', id,
    `${t.name}: ${qty} of ${t.qty} cups · Rs ${r2(cup.price * qty)} received ${payment}${rest ? ` · ${rest} still pending` : ' · bill closed'}`);
  return receipt(env, saleId);
}
async function teaPendingCancel(env, user, id, body) {
  const t = await openTab(env, id);
  const reason = str(body.reason, 200);
  if (!reason) fail(400, 'Write why this pending bill is cancelled.');
  await run(env, "UPDATE tea_tabs SET status = 'cancelled' WHERE id = ?", id);
  await audit(env, user, 'tea_cancel', 'tea_tab', id, `${t.name}: ${t.qty} cups — ${reason}`);
  return { ok: true };
}
async function teaSetCosts(env, user, body) {
  const list = (Array.isArray(body.costs) ? body.costs : []).map((c) => ({
    name: str(c.name, 40), qty: num(c.qty, { min: 0, max: 100000, name: 'Quantity' }),
    unit: str(c.unit, 12), price: num(c.price, { min: 0, max: 1e7, name: 'Price' }),
  })).filter((c) => c.name);
  await run(env, "INSERT OR REPLACE INTO settings (key, value) VALUES ('tea_daily_costs', ?)", JSON.stringify(list));
  await audit(env, user, 'tea_costs', 'settings', null, `Tea daily cost: ${list.map((c) => `${c.name} ${c.qty}×${c.price}`).join(', ')} = Rs ${costTotal(list)}`);
  return { ok: true, daily_cost: costTotal(list) };
}
async function teaSetPrice(env, user, body) {
  const cup = await teaCup(env);
  const price = num(body.price, { min: 1, max: 100000, name: 'Price' });
  await run(env, 'UPDATE items SET price = ? WHERE id = ?', price, cup.id);
  await audit(env, user, 'edit_item', 'item', cup.id, `${cup.name}: price ${cup.price} → ${price}`);
  return { ok: true };
}

// ── Udhaar list ─────────────────────────────────────────────────────────
const OWED_COLS = `s.id, s.receipt_no, s.side, s.customer, s.total, s.paid_amount, s.removed_amount,
  ROUND(s.total - s.paid_amount - s.removed_amount, 2) AS left_amount,
  s.sale_day, s.created_at, s.udhaar, u.name AS staff_name,
  (SELECT GROUP_CONCAT(l.name || ' ×' || CAST(l.qty AS INTEGER), ', ') FROM sale_lines l WHERE l.sale_id = s.id) AS summary`;

async function owedBills(env, flag) {
  return all(env, `SELECT ${OWED_COLS} FROM sales s LEFT JOIN users u ON u.id = s.staff_id
    WHERE s.status = 'udhaar' AND s.udhaar = ? AND s.total - s.paid_amount - s.removed_amount > 0.004 ORDER BY s.id`, flag);
}

async function udhaarList(env) {
  const udhaar = await owedBills(env, 1);
  const pending = await owedBills(env, 2);
  const received = await all(env,
    `SELECT s.id, s.receipt_no, s.customer, s.total, s.payment, s.day, s.sale_day, s.paid_at, s.created_at, s.udhaar,
       (SELECT b.receipt_no FROM sales b WHERE b.id = s.pay_for) AS pays_for, u.name AS paid_by_name
     FROM sales s LEFT JOIN users u ON u.id = COALESCE(s.paid_by, s.staff_id)
     WHERE s.day >= ? AND s.udhaar >= 1 AND +s.status = 'ok' ORDER BY COALESCE(s.paid_at, s.created_at) DESC LIMIT 30`,
    dayOf(Date.now() - 30 * 86400000));   // received in the last 30 days (reads those days only)
  const left = (list) => r2(list.reduce((a, x) => a + x.left_amount, 0));
  return { pending: udhaar, total: left(udhaar), running: pending, running_total: left(pending), received };
}

// Money received for owed bills (oldest first). A whole unpaid bill becomes a normal sale for today;
// otherwise a payment receipt is written for the part paid and the rest stays owed.
async function receiveOwed(env, user, body) {
  const key = clientKeyOf(body);
  const done = await first(env, 'SELECT id FROM sales WHERE client_key = ?', key);
  if (done) return { ok: true, repeated: true };
  const payment = oneOf(body.payment, ['cash', 'online'], 'Payment');
  const ids = (Array.isArray(body.ids) ? body.ids : []).map((x) => int(x, { min: 1, name: 'Bill' }));
  if (!ids.length) fail(400, 'Nothing to receive.');
  const day = await saleDay(env);
  const bills = await all(env,
    `SELECT * FROM sales WHERE id IN (${ids.map(() => '?').join(',')}) AND status = 'udhaar' AND total - paid_amount - removed_amount > 0.004 ORDER BY id`, ...ids);
  if (bills.length !== ids.length) fail(409, 'Some of these bills were already paid. Refresh and try again.');
  const owed = r2(bills.reduce((a, b) => a + b.total - b.paid_amount - b.removed_amount, 0));
  let amount = r2(body.amount ?? owed);
  if (!(amount > 0)) fail(400, 'Write the amount received.');
  if (amount > owed + 0.004) fail(400, `Only ${owed} is owed on these bills.`);
  const now = Date.now();
  const notes = [];
  let n = 0;
  for (const b of bills) {
    if (amount <= 0.004) break;
    const left = r2(b.total - b.paid_amount - b.removed_amount);
    if (b.paid_amount === 0 && b.removed_amount === 0 && amount >= left - 0.004) {
      // Whole bill paid at once: it simply becomes a sale of today, items and all.
      await run(env, "UPDATE sales SET status = 'ok', payment = ?, day = ?, paid_at = ?, paid_by = ?, paid_amount = total WHERE id = ? AND status = 'udhaar'",
        payment, day, now, user.id, b.id);
      amount = r2(amount - left);
      notes.push(`${b.receipt_no} Rs ${left} (full)`);
      continue;
    }
    const pay = r2(Math.min(amount, left));
    const word = OWED_WORD[b.udhaar] || 'udhaar';
    const payKey = n++ ? `${key}-${n}` : key;
    const pid = await writeSale(env, user, {
      side: b.side, customer: b.customer, payment, clientKey: payKey,
      lines: [{ kind: 'item', item_id: null, game_id: null, name: `${word[0].toUpperCase()}${word.slice(1)} payment · ${b.receipt_no}`,
        detail: `${pay} of ${b.total}${left - pay > 0.004 ? ` · ${r2(left - pay)} still owed` : ' · bill cleared'}`,
        qty: 1, price: pay, cost: r2(b.total ? (b.cost_total * pay) / b.total : 0), amount: pay, track: 0 }],
    });
    await run(env, 'UPDATE sales SET udhaar = ?, sale_day = ?, pay_for = ?, paid_at = ?, paid_by = ? WHERE id = ?', b.udhaar, b.sale_day, b.id, now, user.id, pid);
    await run(env, 'UPDATE sales SET paid_amount = ROUND(paid_amount + ?, 2) WHERE id = ?', pay, b.id);
    amount = r2(amount - pay);
    notes.push(`${b.receipt_no} Rs ${pay} of ${b.total}${left - pay > 0.004 ? ` (${r2(left - pay)} left)` : ' (cleared)'}`);
  }
  const received = r2(r2(body.amount ?? owed) - amount);
  await audit(env, user, bills[0].udhaar === 2 ? 'pending_pay' : 'udhaar_pay', 'sale', bills[0].id,
    `${bills[0].customer}: Rs ${received} received ${payment} — ${notes.join(', ')} · counted in ${day} sales`);
  return { ok: true, received, day };
}

// Remove part or all of what someone owes (a discount). No money is received and nothing goes
// into sales; the amount is just taken off the bills, oldest first.
async function removeOwed(env, user, body) {
  const key = clientKeyOf(body);
  const fresh = await run(env, 'INSERT OR IGNORE INTO done_keys (key, at) VALUES (?, ?)', `remove:${key}`, Date.now());
  if (!fresh.meta.changes) return { ok: true, repeated: true };
  try {
    const ids = (Array.isArray(body.ids) ? body.ids : []).map((x) => int(x, { min: 1, name: 'Bill' }));
    if (!ids.length) fail(400, 'Nothing to remove.');
    const bills = await all(env,
      `SELECT * FROM sales WHERE id IN (${ids.map(() => '?').join(',')}) AND status = 'udhaar' AND total - paid_amount - removed_amount > 0.004 ORDER BY id`, ...ids);
    if (bills.length !== ids.length) fail(409, 'Some of these bills were already cleared. Refresh and try again.');
    const owed = r2(bills.reduce((a, b) => a + b.total - b.paid_amount - b.removed_amount, 0));
    let amount = r2(body.amount ?? owed);
    if (!(amount > 0)) fail(400, 'Write the amount to remove.');
    if (amount > owed + 0.004) fail(400, `Only ${owed} is owed on these bills.`);
    const reason = str(body.reason, 200) || 'Discount';
    const removed = amount;
    const notes = [];
    for (const b of bills) {
      if (amount <= 0.004) break;
      const left = r2(b.total - b.paid_amount - b.removed_amount);
      const cut = r2(Math.min(amount, left));
      await run(env, 'UPDATE sales SET removed_amount = ROUND(removed_amount + ?, 2) WHERE id = ?', cut, b.id);
      amount = r2(amount - cut);
      notes.push(`${b.receipt_no} Rs ${cut}${left - cut > 0.004 ? ` (${r2(left - cut)} left)` : ' (cleared)'}`);
    }
    await audit(env, user, bills[0].udhaar === 2 ? 'pending_remove' : 'udhaar_remove', 'sale', bills[0].id,
      `${bills[0].customer}: Rs ${removed} removed — ${reason} (not received, not in sales) — ${notes.join(', ')}`);
    return { ok: true, removed };
  } catch (e) {
    await run(env, 'DELETE FROM done_keys WHERE key = ?', `remove:${key}`);   // let them try again
    throw e;
  }
}

// Add more to someone's udhaar (or pending) straight from the Udhaar page: a new owed bill for
// that name, one line with the amount. Like all udhaar it is not a sale until it is paid.
// Move a person's pending bills to udhaar (long term). No money moves and nothing goes into sales:
// the bills, their days and any part payments stay the same, only the type changes. Pressing it twice
// is harmless (bills already moved are simply not found). A bill riding on a playing table stays put.
async function pendingToUdhaar(env, user, body) {
  const ids = (Array.isArray(body.ids) ? body.ids : []).map((x) => int(x, { min: 1, name: 'Bill' })).slice(0, 200);
  if (!ids.length) fail(400, 'No bills chosen.');
  const list = JSON.stringify(ids);
  const onTable = await first(env,
    `SELECT t.name FROM table_carry c JOIN table_games g ON g.id = c.game_id JOIN snooker_tables t ON t.id = g.table_id
     WHERE g.status = 'running' AND c.sale_id IN (SELECT value FROM json_each(?)) LIMIT 1`, list);
  if (onTable) fail(409, `This pending bill is on ${onTable.name} now. Bill the table first, then move it to udhaar.`);
  const bills = await all(env,
    `SELECT id, receipt_no, customer, ROUND(total - paid_amount - removed_amount, 2) AS left_amount FROM sales
     WHERE id IN (SELECT value FROM json_each(?)) AND status = 'udhaar' AND udhaar = 2`, list);
  if (!bills.length) return { ok: true, moved: 0, amount: 0 };      // already moved (double tap / retry)
  await run(env, `UPDATE sales SET udhaar = 1 WHERE id IN (SELECT value FROM json_each(?)) AND status = 'udhaar' AND udhaar = 2`, list);
  const amount = r2(bills.reduce((a, b) => a + b.left_amount, 0));
  await audit(env, user, 'pending_to_udhaar', 'sale', bills[0].id,
    `${bills[0].customer}: Rs ${amount} moved from pending to udhaar — ${bills.map((b) => `${b.receipt_no} Rs ${b.left_amount}`).join(', ')} · not in sales`);
  return { ok: true, moved: bills.length, amount };
}

// ── Club defaulters (admin) ─────────────────────────────────────────────
// A memory list kept apart from sales. Someone on it is banned from playing until it is cleared.
// Money received from them goes into the TOTAL profit (Profit tab) — never into daily sales.
const DEF_COLS = 'id, name, amount, paid, ROUND(amount - paid, 2) AS left_amount, note, status, created_at, cleared_at';
const namesIn = (name) => String(name || '').split(/\/|,|&|\+|\band\b/i).map((x) => x.trim().toLowerCase()).filter(Boolean);
// Throws if any name on a table is an open defaulter.
async function notBanned(env, name) {
  const parts = namesIn(name);
  if (!parts.length) return;
  const hit = await first(env,
    `SELECT name, ROUND(amount - paid, 2) AS left_amount FROM defaulters WHERE status = 'open'
     AND lower(trim(name)) IN (SELECT value FROM json_each(?)) LIMIT 1`, JSON.stringify([...parts, String(name).trim().toLowerCase()]));
  if (hit) fail(409, `${hit.name} is on the club defaulter list (owes Rs ${hit.left_amount}) — banned from playing until it is paid. If this is a different person, write a fuller name.`);
}
async function defaulterList(env) {
  const open = await all(env, `SELECT ${DEF_COLS} FROM defaulters WHERE status = 'open' ORDER BY id`);
  const cleared = await all(env, `SELECT ${DEF_COLS} FROM defaulters WHERE status = 'cleared' ORDER BY cleared_at DESC LIMIT 20`);
  const payments = await all(env,
    `SELECT p.id, p.defaulter_id, p.amount, p.payment, p.day, p.created_at, d.name FROM defaulter_payments p
     JOIN defaulters d ON d.id = p.defaulter_id ORDER BY p.id DESC LIMIT 30`);
  return { open, cleared, payments, total: r2(open.reduce((a, d) => a + d.left_amount, 0)) };
}
async function addDefaulter(env, user, body) {
  const name = str(body.name, 60);
  if (!name) fail(400, 'Write the name.');
  const amount = r2(num(body.amount, { min: 1, max: 10000000, name: 'Amount' }));
  const note = str(body.note, 200);
  const d = await first(env, "SELECT id, amount FROM defaulters WHERE status = 'open' AND lower(trim(name)) = lower(trim(?))", name);
  if (d) {                                   // same person already on the list: add to what they owe
    await run(env, 'UPDATE defaulters SET amount = ROUND(amount + ?, 2) WHERE id = ?', amount, d.id);
    await audit(env, user, 'defaulter_add', 'defaulter', d.id, `${name}: Rs ${amount} more added${note ? ` — ${note}` : ''} (now Rs ${r2(d.amount + amount)}) · not in sales`);
    return { id: d.id };
  }
  const res = await run(env, 'INSERT INTO defaulters (name, amount, note, created_at, created_by) VALUES (?,?,?,?,?)', name, amount, note, Date.now(), user.id);
  await audit(env, user, 'defaulter_add', 'defaulter', res.meta.last_row_id, `${name}: Rs ${amount} put on the defaulter list${note ? ` — ${note}` : ''} · banned from playing · not in sales`);
  return { id: res.meta.last_row_id };
}
// Move a pending / udhaar person to the defaulter list: their bills are cleared (not received,
// not in sales — like a discount) and what they owed goes on the list.
async function defaulterFromOwed(env, user, body) {
  const ids = (Array.isArray(body.ids) ? body.ids : []).map((x) => int(x, { min: 1, name: 'Bill' }));
  if (!ids.length) fail(400, 'No bills chosen.');
  const bills = await all(env,
    `SELECT id, receipt_no, customer, ROUND(total - paid_amount - removed_amount, 2) AS left_amount FROM sales
     WHERE id IN (SELECT value FROM json_each(?)) AND status = 'udhaar' AND total - paid_amount - removed_amount > 0.004 ORDER BY id`, JSON.stringify(ids));
  const out = await removeOwed(env, user, { ids, reason: 'Moved to club defaulters', client_key: body.client_key });
  if (out.repeated) return { ok: true, repeated: true };
  const name = bills[0].customer.trim();
  const r = await addDefaulter(env, user, { name, amount: out.removed, note: `From ${bills.map((b) => b.receipt_no).join(', ')}` });
  return { ok: true, id: r.id, amount: out.removed };
}
async function receiveDefaulter(env, user, id, body) {
  const key = clientKeyOf(body);
  if (await first(env, 'SELECT id FROM defaulter_payments WHERE client_key = ?', key)) return { ok: true, repeated: true };
  const d = await first(env, `SELECT ${DEF_COLS} FROM defaulters WHERE id = ? AND status = 'open'`, id);
  if (!d) fail(404, 'This defaulter is already cleared or gone.');
  const amount = r2(num(body.amount, { min: 1, max: 10000000, name: 'Amount' }));
  if (amount > d.left_amount + 0.004) fail(400, `Only Rs ${d.left_amount} is owed.`);
  const payment = oneOf(body.payment, ['cash', 'online'], 'Payment');
  const day = await viewDay(env);
  const now = Date.now();
  const left = r2(d.left_amount - amount);
  await env.DB.batch([
    stmt(env, 'INSERT INTO defaulter_payments (defaulter_id, amount, payment, day, client_key, created_at, created_by) VALUES (?,?,?,?,?,?,?)',
      id, amount, payment, day, key, now, user.id),
    stmt(env, `UPDATE defaulters SET paid = ROUND(paid + ?, 2), status = CASE WHEN ? THEN 'cleared' ELSE status END,
      cleared_at = CASE WHEN ? THEN ? ELSE cleared_at END WHERE id = ?`, amount, left <= 0.004 ? 1 : 0, left <= 0.004 ? 1 : 0, now, id),
  ]);
  await audit(env, user, 'defaulter_paid', 'defaulter', id,
    `${d.name}: Rs ${amount} received ${payment} · ${left > 0.004 ? `Rs ${left} still owed, still banned` : 'cleared — can play again'} · total profit only, not daily sales`);
  return { ok: true, left, cleared: left <= 0.004 };
}
// Add more money to a defaulter already on the list (not a sale).
async function addMoreDefaulter(env, user, id, body) {
  const key = clientKeyOf(body);
  const fresh = await run(env, 'INSERT OR IGNORE INTO done_keys (key, at) VALUES (?, ?)', `defadd:${key}`, Date.now());
  if (!fresh.meta.changes) return { ok: true, repeated: true };
  try {
    const d = await first(env, `SELECT ${DEF_COLS} FROM defaulters WHERE id = ? AND status = 'open'`, id);
    if (!d) fail(404, 'This defaulter is already cleared or gone.');
    const amount = r2(num(body.amount, { min: 1, max: 10000000, name: 'Amount' }));
    const note = str(body.note, 200);
    await run(env, 'UPDATE defaulters SET amount = ROUND(amount + ?, 2) WHERE id = ?', amount, id);
    await audit(env, user, 'defaulter_add', 'defaulter', id,
      `${d.name}: Rs ${amount} more added${note ? ` — ${note}` : ''} (now owes Rs ${r2(d.left_amount + amount)}) · not in sales`);
    return { ok: true, left: r2(d.left_amount + amount) };
  } catch (e) {
    await run(env, 'DELETE FROM done_keys WHERE key = ?', `defadd:${key}`);   // let them try again
    throw e;
  }
}
async function deleteDefaulter(env, user, id, body) {
  const d = await first(env, `SELECT ${DEF_COLS} FROM defaulters WHERE id = ? AND status = 'open'`, id);
  if (!d) fail(404, 'Not found.');
  if (d.paid > 0) fail(409, 'Money was already received from this person, so it cannot be deleted.');
  await run(env, "UPDATE defaulters SET status = 'deleted' WHERE id = ?", id);
  await audit(env, user, 'defaulter_delete', 'defaulter', id, `${d.name}: Rs ${d.amount} taken off the defaulter list — ${str(body.reason, 200) || 'added by mistake'}`);
  return { ok: true };
}

// ── Change a name (admin) ───────────────────────────────────────────────
// Only the name changes. Money, items, days and stock stay exactly as they are.
//   sale    — one receipt (paid, pending or udhaar)
//   owed    — a pending / udhaar person: all their open bills + the part-payment receipts for them
//   tea_tab — a tea pending bill
//   table   — a table that is playing
async function renameName(env, user, body) {
  const name = str(body.name, 60);
  if (!name) fail(400, 'Write the new name.');
  const what = oneOf(body.what, ['sale', 'owed', 'tea_tab', 'table', 'defaulter'], 'What');
  let old, label;
  if (what === 'sale') {
    const sale = await first(env, "SELECT id, receipt_no, customer FROM sales WHERE id = ? AND status != 'deleted'", int(body.id, { min: 1, name: 'Receipt' }));
    if (!sale) fail(404, 'Receipt not found.');
    old = sale.customer; label = sale.receipt_no;
    await env.DB.batch([
      stmt(env, 'UPDATE sales SET customer = ? WHERE id = ?', name, sale.id),
      stmt(env, "UPDATE sale_lines SET detail = 'Pending bill · ' || ? || substr(detail, length('Pending bill · ' || ?) + 1) WHERE sale_id = ? AND detail LIKE 'Pending bill · %' AND substr(detail, 1, length('Pending bill · ' || ?)) = 'Pending bill · ' || ?",
        name, old, sale.id, old, old),
    ]);
  } else if (what === 'owed') {
    const ids = (Array.isArray(body.ids) ? body.ids : []).map((x) => int(x, { min: 1, name: 'Bill' })).slice(0, 200);
    if (!ids.length) fail(400, 'No bills chosen.');
    const list = JSON.stringify(ids);
    const bills = await all(env, "SELECT id, receipt_no, customer FROM sales WHERE status = 'udhaar' AND id IN (SELECT value FROM json_each(?))", list);
    if (!bills.length) fail(404, 'These bills are already paid or gone.');
    old = bills[0].customer; label = bills.map((b) => b.receipt_no).join(', ');
    await env.DB.batch([
      stmt(env, "UPDATE sales SET customer = ? WHERE status = 'udhaar' AND id IN (SELECT value FROM json_each(?))", name, list),
      stmt(env, "UPDATE sales SET customer = ? WHERE pay_for IN (SELECT value FROM json_each(?)) AND status != 'deleted'", name, list),
    ]);
  } else if (what === 'defaulter') {
    const d = await first(env, "SELECT id, name FROM defaulters WHERE id = ? AND status = 'open'", int(body.id, { min: 1, name: 'Defaulter' }));
    if (!d) fail(404, 'This defaulter is already cleared or gone.');
    if (await first(env, "SELECT id FROM defaulters WHERE status = 'open' AND id != ? AND lower(trim(name)) = lower(trim(?))", d.id, name)) {
      fail(409, `${name} is already on the defaulter list. Add the money to that name instead.`);
    }
    old = d.name; label = 'club defaulter';
    await run(env, 'UPDATE defaulters SET name = ? WHERE id = ?', name, d.id);
  } else if (what === 'tea_tab') {
    const t = await openTab(env, int(body.id, { min: 1, name: 'Bill' }));
    old = t.name; label = 'tea pending bill';
    await run(env, 'UPDATE tea_tabs SET name = ? WHERE id = ?', name, t.id);
  } else {
    const g = await runningGame(env, int(body.id, { min: 1, name: 'Table' }));
    old = g.customer; label = g.table_name;
    await notBanned(env, name);
    await run(env, 'UPDATE table_games SET customer = ? WHERE id = ?', name, g.id);
  }
  if (old !== name) await audit(env, user, 'rename', what, body.id ?? null, `Name changed: ${old || '(no name)'} → ${name} · ${label}`);
  return { ok: true, name };
}

async function addOwed(env, user, body) {
  const kind = oneOf(body.kind ?? 'udhaar', ['udhaar', 'pending'], 'Type');
  const name = str(body.name, 60);
  if (!name) fail(400, 'Write the name.');
  const amount = r2(num(body.amount, { min: 1, max: 1000000, name: 'Amount' }));
  const side = oneOf(body.side ?? 'snooker', ['snooker', 'tea'], 'Side');
  const note = str(body.note, 120);
  const word = kind === 'pending' ? 'Pending' : 'Udhaar';
  const id = await writeSale(env, user, {
    side, customer: name, payment: kind, clientKey: clientKeyOf(body),
    lines: [{ kind: 'item', item_id: null, game_id: null, name: `${word} added`, detail: note || `Added on the ${kind} page`,
      qty: 1, price: amount, cost: 0, amount, track: 0 }],
  });
  await audit(env, user, owedAction(kind), 'sale', id, `${await udhaarNote(env, id)} (added by hand${note ? `: ${note}` : ''})`);
  return receipt(env, id);
}

// Kept for phones still on the old version: pays whole bills.
async function payUdhaar(env, user, ids, method) {
  return receiveOwed(env, user, { ids, payment: method });
}

async function closeTheDay(env, user) {
  const open = await openDay(env);
  if (!open) fail(409, 'No day is open.');
  const sum = await daySummary(env, { role: 'admin' }, open.day);
  if (sum.playing) fail(409, `${sum.playing} table${sum.playing > 1 ? 's are' : ' is'} still playing. Bill or cancel ${sum.playing > 1 ? 'them' : 'it'} first.`);
  await run(env, 'UPDATE business_days SET closed_at = ?, closed_by = ? WHERE day = ?', Date.now(), user.id, open.day);
  await audit(env, user, 'close_day', 'day', null,
    `Closed ${open.day} · snooker Rs ${sum.snooker.total} (${sum.snooker.receipts}) · tea Rs ${sum.tea.total} (${sum.tea.receipts}) · total Rs ${sum.total}`);
  return dayInfo(env);
}

// ── Sales ───────────────────────────────────────────────────────────────
// Turn [{item_id, qty}] into priced lines, checking every item belongs to this counter.
async function itemLines(env, side, raw) {
  const sides = Array.isArray(side) ? side : [side];
  if (!Array.isArray(raw)) return [];
  const wanted = new Map();
  for (const l of raw) {
    const id = int(l.item_id, { min: 1, name: 'Item' });
    const qty = int(l.qty, { min: 0, max: 999, name: 'Quantity' });
    if (qty > 0) wanted.set(id, (wanted.get(id) || 0) + qty);
  }
  if (!wanted.size) return [];
  const ids = [...wanted.keys()];
  const rows = await all(env,
    `SELECT * FROM items WHERE id IN (${ids.map(() => '?').join(',')}) AND kind = 'sale' AND active = 1`, ...ids);
  const byId = new Map(rows.map((r) => [r.id, r]));
  return ids.map((id) => {
    const it = byId.get(id);
    if (!it) fail(400, 'One of the items is no longer on sale. Refresh and try again.');
    if (!sides.includes(it.side)) fail(400, `${it.name} is not sold on this counter.`);
    const qty = wanted.get(id);
    return {
      kind: 'item', item_id: id, game_id: null, name: it.name, detail: '', qty, price: it.price,
      cost: r2(it.cost * qty), amount: r2(it.price * qty), track: it.track_stock, side: it.side,
    };
  });
}
// A snooker table can also order from the tea counter; that tea is billed as tea sales.
const TABLE_SIDES = ['snooker', 'tea'];

// Where an item's stock is kept: its own count, or — for a single cigarette — its pack.
// Returns Map(itemId → { stockId, factor }): selling 1 takes `factor` from item `stockId`.
const r4 = (n) => Math.round((Number(n) || 0) * 10000) / 10000;
async function stockTargets(env, itemIds) {
  const ids = [...new Set(itemIds.filter(Boolean))];
  const out = new Map();
  if (!ids.length) return out;
  const marks = ids.map(() => '?').join(',');
  const own = await all(env, `SELECT id, track_stock FROM items WHERE id IN (${marks})`, ...ids);
  const links = await all(env,
    `SELECT l.item_id, l.parent_id, l.per_parent, p.name AS parent_name FROM item_links l JOIN items p ON p.id = l.parent_id
     WHERE l.item_id IN (${marks})`, ...ids);
  for (const r of own) {
    const link = links.find((x) => x.item_id === r.id);
    if (link) out.set(r.id, { stockId: link.parent_id, factor: 1 / link.per_parent, linked: true });
    else if (r.track_stock) out.set(r.id, { stockId: r.id, factor: 1, linked: false });
  }
  return out;
}

// Write a sale and everything it touches in one transaction.
async function writeSale(env, user, { side, customer, payment, lines, clientKey, gameId }) {
  const existing = await first(env, 'SELECT id FROM sales WHERE client_key = ?', clientKey);
  if (existing) return existing.id;                 // phone retried after a bad signal

  const now = Date.now();
  const day = await saleDay(env);
  const receiptNo = await nextReceiptNo(env, side);
  const total = r2(lines.reduce((s, l) => s + l.amount, 0));
  const cost = r2(lines.reduce((s, l) => s + l.cost, 0));
  const saleId = '(SELECT id FROM sales WHERE client_key = ?)';
  const targets = await stockTargets(env, lines.filter((l) => l.kind === 'item').map((l) => l.item_id));

  const batch = [
    stmt(env, `INSERT INTO sales (receipt_no, side, staff_id, customer, payment, total, cost_total, created_at, day, client_key,
                 status, udhaar, sale_day)
               VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      receiptNo, side, user.id, customer, OWED[payment] ? 'udhaar' : payment, total, cost, now, day, clientKey,
      OWED[payment] ? 'udhaar' : 'ok', OWED[payment] || 0, day),
  ];
  for (const l of lines) {
    batch.push(stmt(env,
      `INSERT INTO sale_lines (sale_id, kind, item_id, game_id, name, detail, qty, price, cost, amount)
       VALUES (${saleId},?,?,?,?,?,?,?,?,?)`,
      clientKey, l.kind, l.item_id, l.game_id, l.name, l.detail, l.qty, l.price, l.cost, l.amount));
    const t = l.kind === 'item' && targets.get(l.item_id);
    if (t) {
      const q = r4(l.qty * t.factor);
      batch.push(stmt(env, 'UPDATE items SET stock = ROUND(stock - ?, 4) WHERE id = ?', q, t.stockId));
      batch.push(stmt(env,
        `INSERT INTO stock_moves (item_id, qty, kind, note, sale_id, user_id, created_at, day)
         VALUES (?, ?, 'sale', ?, ${saleId}, ?, ?, ?)`,
        t.stockId, -q, t.linked ? `${receiptNo} · ${l.qty} × ${l.name}` : receiptNo, clientKey, user.id, now, day));
    }
  }
  if (gameId) {
    batch.push(stmt(env,
      `UPDATE table_games SET status = 'done', sale_id = ${saleId}, day = ? WHERE id = ?`, clientKey, day, gameId));
  }
  await env.DB.batch(batch);
  return (await first(env, 'SELECT id FROM sales WHERE client_key = ?', clientKey)).id;
}

function clientKeyOf(body) {
  const k = str(body.client_key, 64);
  return /^[A-Za-z0-9-]{8,64}$/.test(k) ? k : randomHex(16);
}

// Udhaar: the bill is made but no money came in. It stays out of sales until it is paid.
// Owed bills: udhaar (flag 1, long term) and pending (flag 2, a running bill). Both stay out of
// sales until money comes in; part payments are allowed.
const OWED = { udhaar: 1, pending: 2 };
const OWED_WORD = { 1: 'udhaar', 2: 'pending' };
const readPayment = (body) => oneOf(body.payment, ['cash', 'online', 'udhaar', 'pending'], 'Payment');
async function udhaarNote(env, id) {
  const s = await first(env, 'SELECT receipt_no, customer, total, udhaar FROM sales WHERE id = ?', id);
  return `${s.receipt_no} · ${s.customer} · Rs ${s.total} on ${OWED_WORD[s.udhaar] || 'udhaar'}`;
}
const owedAction = (payment) => (payment === 'pending' ? 'pending_give' : 'udhaar_give');

async function createCounterSale(env, user, body) {
  const side = sideFor(user, body.side);
  const payment = readPayment(body);
  const lines = await itemLines(env, side, body.lines);
  if (!lines.length) fail(400, 'Add at least one item.');
  const customer = str(body.customer, 60);
  if (OWED[payment] && !customer) fail(400, `Write the customer's name for ${payment}.`);
  const id = await writeSale(env, user, { side, customer, payment, lines, clientKey: clientKeyOf(body) });
  if (OWED[payment]) await audit(env, user, owedAction(payment), 'sale', id, await udhaarNote(env, id));
  return receipt(env, id);
}

async function receipt(env, id) {
  const sale = await first(env,
    `SELECT s.*, u.name AS staff_name FROM sales s LEFT JOIN users u ON u.id = s.staff_id WHERE s.id = ?`, id);
  if (!sale) fail(404, 'Receipt not found.');
  const lines = await all(env, 'SELECT * FROM sale_lines WHERE sale_id = ? ORDER BY id', id);
  delete sale.client_key;
  return {
    ...sale, lines,
    business_name: await getSetting(env, 'business_name'),
    business_place: await getSetting(env, 'business_place'),
  };
}

async function staffReceipt(env, user, id) {
  const sale = await first(env, 'SELECT side, day, staff_id, created_at FROM sales WHERE id = ?', id);
  if (!sale) fail(404, 'Receipt not found.');
  if (user.role !== 'admin') {
    if (sale.side !== user.role || sale.day !== await viewDay(env)) fail(403, 'You can only open today\'s receipts.');
    // Tea staff never see money totals — only the receipt they just made, for a short while.
    if (user.role === 'tea' && (sale.staff_id !== user.id || Date.now() - sale.created_at > 15 * 60000)) {
      fail(403, 'This receipt can only be reopened by the admin.');
    }
  }
  return receipt(env, id);
}

async function flagSale(env, user, id, body) {
  const sale = await first(env, 'SELECT * FROM sales WHERE id = ?', id);
  if (!sale || sale.status !== 'ok') fail(404, 'Receipt not found.');
  if (user.role !== 'admin' && (sale.side !== user.role || sale.day !== await viewDay(env))) {
    fail(403, 'You can only flag today\'s receipts from your counter.');
  }
  const note = str(body.note, 300);
  if (!note) fail(400, 'Write what is wrong so the admin can fix it.');
  await run(env, 'UPDATE sales SET flagged = 1, flag_note = ?, flag_at = ? WHERE id = ?', note, Date.now(), id);
  await audit(env, user, 'flag', 'sale', id, `${sale.receipt_no}: ${note}`);
  return { ok: true };
}

// ── Today (staff view) ──────────────────────────────────────────────────
async function today(env, user, url) {
  const side = sideFor(user, url.searchParams.get('side') || user.role);
  const day = await viewDay(env);
  const items = await all(env,
    `SELECT l.name, SUM(l.qty) AS qty, SUM(l.amount) AS amount FROM sale_lines l
     JOIN sales s ON s.id = l.sale_id
     WHERE s.day = ? AND s.side = ? AND +s.status = 'ok' AND l.kind = 'item'
     GROUP BY l.name ORDER BY qty DESC`, day, side);
  const sales = await all(env,
    `SELECT s.id, s.receipt_no, s.customer, s.payment, s.total, s.created_at, s.flagged, s.flag_note, u.name AS staff_name,
       (SELECT GROUP_CONCAT(l.name || ' ×' || CAST(l.qty AS INTEGER), ', ') FROM sale_lines l WHERE l.sale_id = s.id) AS summary
     FROM sales s LEFT JOIN users u ON u.id = s.staff_id
     WHERE s.day = ? AND s.side = ? AND +s.status = 'ok' ORDER BY s.id DESC`, day, side);

  const udhaar = await first(env,
    "SELECT COUNT(*) AS n, COALESCE(SUM(total), 0) AS total FROM sales WHERE udhaar = 1 AND pay_for IS NULL AND sale_day = ? AND side = ? AND status != 'deleted'", day, side);
  if (side === 'tea' && user.role !== 'admin') {
    // Tea staff: quantities only, no money anywhere.
    return {
      day, side,
      items: items.map((i) => ({ name: i.name, qty: i.qty })),
      receipts: sales.map(({ total, payment, ...s }) => s),
      udhaar: { n: udhaar.n },
    };
  }

  const games = await gamesByTable(env, day, day);
  const sum = (k) => r2(sales.reduce((s, x) => s + (k ? (x.payment === k ? x.total : 0) : x.total), 0));
  return {
    day, side, items, receipts: sales,
    total: sum(), cash: sum('cash'), online: sum('online'), udhaar: { n: udhaar.n, total: r2(udhaar.total) },
    by_table: side === 'snooker' ? games : [],
    games: side === 'snooker' ? games.reduce((s, g) => s + g.games, 0) : 0,
  };
}

// ── Snooker tables ──────────────────────────────────────────────────────
// A table is one account: the customer, every game they play on it, and the
// cigarettes / drinks they buy. Paid once at the end. No clock.

// Per-player games charge every player except the free ones (relief).
// From 5 players one plays free unless staff change it.
const defaultFree = (players) => (players >= 5 ? 1 : 0);

function gameCharge(gt, players, free) {
  if (gt.mode !== 'per_person') return { paying: 1, free: 0, amount: r2(gt.price) };   // one price for the table
  const paying = Math.max(0, players - free);
  return { paying, free, amount: r2(gt.price * paying) };
}

async function gamesByTable(env, from, to) {
  return all(env,
    `SELECT t.name AS table_name, COUNT(*) AS games, SUM(l.amount) AS amount
     FROM sale_lines l JOIN sales s ON s.id = l.sale_id
     JOIN table_games g ON g.id = l.game_id JOIN snooker_tables t ON t.id = g.table_id
     WHERE +s.status = 'ok' AND s.day BETWEEN ? AND ? AND l.kind = 'game'
     GROUP BY g.table_id ORDER BY g.table_id`, from, to);
}

async function board(env) {
  // Independent questions go together (speed, 23 Oct).
  const [tables, running, gameTypes, counterItems] = await Promise.all([
    all(env, 'SELECT * FROM snooker_tables WHERE active = 1 ORDER BY id'),
    all(env,
      `SELECT g.*, u.name AS staff_name FROM table_games g LEFT JOIN users u ON u.id = g.staff_id
       WHERE g.status = 'running'`),
    all(env, "SELECT * FROM game_types WHERE active = 1 AND mode != 'per_minute' ORDER BY sort, id"),
    all(env,
      "SELECT id, name, price, unit, side FROM items WHERE side IN ('snooker', 'tea') AND kind = 'sale' AND active = 1 ORDER BY side = 'tea', sort, name"),
  ]);
  const ids = running.map((g) => g.id);
  const marks = ids.map(() => '?').join(',');
  const [tabs, played, carried] = ids.length ? await Promise.all([all(env,
    `SELECT gi.game_id, gi.item_id, gi.qty, i.name, i.price, i.side FROM game_items gi JOIN items i ON i.id = gi.item_id
     WHERE gi.game_id IN (${marks}) ORDER BY i.name`, ...ids),
  all(env, `SELECT * FROM account_games WHERE game_id IN (${marks}) ORDER BY id`, ...ids),
  all(env,
    `SELECT c.game_id, s.id, s.receipt_no, s.sale_day, ROUND(s.total - s.paid_amount - s.removed_amount, 2) AS left_amount,
       (SELECT GROUP_CONCAT(l.name || ' ×' || CAST(l.qty AS INTEGER), ', ') FROM sale_lines l WHERE l.sale_id = s.id) AS summary
     FROM table_carry c JOIN sales s ON s.id = c.sale_id
     WHERE c.game_id IN (${marks}) AND s.status = 'udhaar' AND s.total - s.paid_amount - s.removed_amount > 0.004 ORDER BY s.id`, ...ids)]) : [[], [], []];
  for (const g of running) {
    g.items = tabs.filter((x) => x.game_id === g.id).map(({ game_id, ...x }) => x);
    g.items_total = r2(g.items.reduce((s, x) => s + x.qty * x.price, 0));
    g.games = played.filter((x) => x.game_id === g.id);
    g.games_total = r2(g.games.reduce((s, x) => s + x.amount, 0));
    g.carried = carried.filter((x) => x.game_id === g.id).map(({ game_id, ...x }) => x);
    g.carried_total = r2(g.carried.reduce((s, x) => s + x.left_amount, 0));
    g.total = r2(g.games_total + g.items_total + g.carried_total);
  }
  const byTable = new Map(running.map((g) => [g.table_id, g]));
  return {
    now: Date.now(),
    tables: tables.map((t) => ({ ...t, game: byTable.get(t.id) || null })),
    game_types: gameTypes,
    counter_items: counterItems,
  };
}

async function gameType(env, id) {
  const gt = await first(env, 'SELECT * FROM game_types WHERE id = ? AND active = 1', int(id, { min: 1, name: 'Game' }));
  if (!gt) fail(400, 'Pick a game.');
  if (gt.mode === 'per_minute') fail(400, 'Time games are switched off.');
  return gt;
}

async function addAccountGame(env, user, gameId, body) {
  const gt = await gameType(env, body.game_type_id);
  const players = int(body.players ?? 2, { min: 1, max: 20, name: 'Players' });
  const free = int(body.free ?? defaultFree(players), { min: 0, max: players - 1, name: 'Free players' });
  const c = gameCharge(gt, players, free);
  await run(env,
    `INSERT INTO account_games (game_id, game_type_id, name, mode, rate, players, free_players, paying, amount, staff_id, added_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    gameId, gt.id, gt.name, gt.mode, gt.price, players, c.free, c.paying, c.amount, user.id, Date.now());
  return { gt, players, ...c };
}

// Pending bills a person brings back to a table. They must still be pending and not already on a table.
async function carriable(env, raw) {
  const ids = (Array.isArray(raw) ? raw : []).map((x) => int(x, { min: 1, name: 'Bill' })).slice(0, 50);
  if (!ids.length) return [];
  const bills = await all(env,
    `SELECT s.id, s.receipt_no, ROUND(s.total - s.paid_amount - s.removed_amount, 2) AS left_amount FROM sales s
     WHERE s.id IN (SELECT value FROM json_each(?)) AND s.status = 'udhaar' AND s.udhaar = 2
       AND s.total - s.paid_amount - s.removed_amount > 0.004 ORDER BY s.id`, JSON.stringify(ids));
  if (bills.length !== ids.length) fail(409, 'Some of these pending bills were already paid. Refresh and try again.');
  const busy = await first(env,
    `SELECT t.name FROM table_carry c JOIN table_games g ON g.id = c.game_id JOIN snooker_tables t ON t.id = g.table_id
     WHERE g.status = 'running' AND c.sale_id IN (SELECT value FROM json_each(?)) LIMIT 1`, JSON.stringify(ids));
  if (busy) fail(409, `This pending bill is already on ${busy.name}.`);
  return bills;
}
async function startGame(env, user, body) {
  const tableId = int(body.table_id, { min: 1, name: 'Table' });
  const table = await first(env, 'SELECT * FROM snooker_tables WHERE id = ? AND active = 1', tableId);
  if (!table) fail(400, 'Table not found.');
  if (await first(env, "SELECT id FROM table_games WHERE table_id = ? AND status = 'running'", tableId)) {
    fail(409, `${table.name} is already playing.`);
  }
  const gt = await gameType(env, body.game_type_id);
  const customer = str(body.customer, 60);
  if (!customer) fail(400, 'Write the customer\'s name.');
  const players = int(body.players ?? 2, { min: 1, max: 20, name: 'Players' });
  await notBanned(env, customer);
  const carry = await carriable(env, body.carry_ids);
  const now = Date.now();
  const day = await saleDay(env);
  const res = await run(env,
    `INSERT INTO table_games (table_id, game_type_id, game_name, mode, rate, customer, players, started_at, staff_id, day)
     VALUES (?,?,?,?,?,?,?,?,?,?)`,
    tableId, gt.id, gt.name, gt.mode, gt.price, customer, players, now, user.id, day);
  const id = res.meta.last_row_id;
  await addAccountGame(env, user, id, body);
  if (carry.length) {
    await env.DB.batch(carry.map((b) => stmt(env, 'INSERT OR IGNORE INTO table_carry (game_id, sale_id) VALUES (?, ?)', id, b.id)));
    await audit(env, user, 'back_to_table', 'game', id,
      `${table.name} · ${customer}: pending brought back to the table — ${carry.map((b) => `${b.receipt_no} Rs ${b.left_amount}`).join(', ')}`);
  }
  return { id };
}

async function runningGame(env, id) {
  const g = await first(env,
    `SELECT g.*, t.name AS table_name FROM table_games g JOIN snooker_tables t ON t.id = g.table_id WHERE g.id = ?`, id);
  if (!g) fail(404, 'Table account not found.');
  if (g.status !== 'running') fail(409, 'This table is already paid or closed.');
  return g;
}

async function addGame(env, user, id, body) {
  await runningGame(env, id);
  const a = await addAccountGame(env, user, id, body);
  return { ok: true, amount: a.amount };
}

async function removeGame(env, user, id, body) {
  const g = await runningGame(env, id);
  const line = await first(env, 'SELECT * FROM account_games WHERE id = ? AND game_id = ?', int(body.line_id, { min: 1, name: 'Game' }), id);
  if (!line) fail(404, 'That game is not on this table.');
  await run(env, 'DELETE FROM account_games WHERE id = ?', line.id);
  await audit(env, user, 'remove_game', 'game', id,
    `${g.table_name} · ${g.customer}: removed ${line.name} · ${line.players} players · Rs ${line.amount}`);
  return { ok: true };
}

async function updateGame(env, user, id, body) {
  const g = await runningGame(env, id);
  const customer = str(body.customer, 60) || g.customer;
  if (customer !== g.customer) await notBanned(env, customer);
  await run(env, 'UPDATE table_games SET customer = ? WHERE id = ?', customer, id);
  return { ok: true };
}

// Replace the list of items on a table's account.
async function setGameItems(env, user, id, body) {
  await runningGame(env, id);
  const lines = await itemLines(env, TABLE_SIDES, body.items);
  await env.DB.batch([
    stmt(env, 'DELETE FROM game_items WHERE game_id = ?', id),
    ...lines.map((l) => stmt(env, 'INSERT INTO game_items (game_id, item_id, qty) VALUES (?,?,?)', id, l.item_id, l.qty)),
  ]);
  return { ok: true, items_total: r2(lines.reduce((s, l) => s + l.amount, 0)) };
}

const minutesBetween = (a, b) => Math.max(1, Math.round((b - a) / 60000));

async function cancelGame(env, user, id, body) {
  const g = await runningGame(env, id);
  const reason = str(body.reason, 200);
  if (!reason) fail(400, 'Write why the table is being cancelled.');
  const played = await all(env, 'SELECT name, players, amount FROM account_games WHERE game_id = ?', id);
  const now = Date.now();
  await run(env, "UPDATE table_games SET status = 'cancelled', ended_at = ?, minutes = ? WHERE id = ?",
    now, minutesBetween(g.started_at, now), id);
  await run(env, 'DELETE FROM table_carry WHERE game_id = ?', id);   // old pending stays pending
  await audit(env, user, 'cancel_game', 'game', id,
    `${g.table_name} · ${g.customer} · ${played.map((x) => `${x.name} (${x.players}p, Rs ${x.amount})`).join(', ') || 'no games'} — ${reason}`);
  return { ok: true };
}

function gameLineDetail(table, a) {
  if (a.mode !== 'per_person') return `${table} · one price for the table`;
  const free = a.free_players ? ` · ${a.free_players} free` : '';
  return `${table} · ${a.players} player${a.players > 1 ? 's' : ''}${free} · ${a.paying} × Rs ${a.rate}`;
}

// One payment for the table. Games and snooker items make the snooker bill; tea ordered from
// the tea counter makes a tea bill (so the Tea tab counts the cups). Both get the same payment.
async function tableReceipts(env, mainId, teaId) {
  const main = await receipt(env, mainId);
  if (teaId && teaId !== mainId) main.also = await receipt(env, teaId);
  return main;
}
async function checkoutGame(env, user, id, body) {
  const key = clientKeyOf(body);
  const teaKey = `${key}-tea`;
  const done = await first(env, 'SELECT id FROM sales WHERE client_key = ?', key);
  const doneTea = await first(env, 'SELECT id FROM sales WHERE client_key = ?', teaKey);
  if (done || doneTea) return tableReceipts(env, (done || doneTea).id, doneTea?.id);   // phone retried
  const g = await runningGame(env, id);
  const payment = readPayment(body);
  const customer = str(body.customer, 60) || g.customer;
  const played = await all(env, 'SELECT * FROM account_games WHERE game_id = ? ORDER BY id', id);
  const items = await itemLines(env, TABLE_SIDES, Array.isArray(body.items) ? body.items
    : await all(env, 'SELECT item_id, qty FROM game_items WHERE game_id = ?', g.id));
  const snookerLines = [
    ...played.map((a) => ({
      kind: 'game', item_id: null, game_id: g.id, name: a.name, detail: gameLineDetail(g.table_name, a),
      qty: a.mode === 'per_person' ? a.paying : 1, price: a.rate, cost: 0, amount: a.amount, track: 0,
    })),
    ...items.filter((l) => l.side !== 'tea'),
  ];
  const teaLines = items.filter((l) => l.side === 'tea').map((l) => ({ ...l, detail: `${g.table_name} · from the tea counter` }));
  if (!snookerLines.length && !teaLines.length) fail(400, 'Nothing to bill yet. Add a game or items first.');
  if (OWED[payment] && !customer) fail(400, `Write the customer's name for ${payment}.`);
  const now = Date.now();
  await run(env, 'UPDATE table_games SET customer = ?, ended_at = ?, minutes = ? WHERE id = ?',
    customer, now, minutesBetween(g.started_at, now), id);
  let mainId = null; let teaId = null;
  if (snookerLines.length) {
    mainId = await writeSale(env, user, { side: 'snooker', customer, payment, lines: snookerLines, clientKey: key, gameId: g.id });
  }
  if (teaLines.length) {
    teaId = await writeSale(env, user, { side: 'tea', customer, payment, lines: teaLines, clientKey: teaKey, gameId: mainId ? null : g.id });
  }
  if (OWED[payment]) {
    for (const sid of [mainId, teaId].filter(Boolean)) await audit(env, user, owedAction(payment), 'sale', sid, await udhaarNote(env, sid));
  }
  // Old pending brought back to this table: paid now with the table (cash/online), or left pending.
  const carried = await all(env,
    `SELECT s.id, s.receipt_no, ROUND(s.total - s.paid_amount - s.removed_amount, 2) AS left_amount FROM table_carry c JOIN sales s ON s.id = c.sale_id
     WHERE c.game_id = ? AND s.status = 'udhaar' AND s.total - s.paid_amount - s.removed_amount > 0.004 ORDER BY s.id`, id);
  await run(env, 'DELETE FROM table_carry WHERE game_id = ?', id);
  const out = await tableReceipts(env, mainId || teaId, teaId);
  if (carried.length) {
    const total = r2(carried.reduce((a2, b) => a2 + b.left_amount, 0));
    out.carried = { bills: carried, total, paid: !OWED[payment] };
    if (!OWED[payment]) {
      try { await receiveOwed(env, user, { ids: carried.map((b) => b.id), payment, client_key: `${key}-carry` }); }
      catch (e) { out.carried.paid = false; out.carried.error = e.message; }
    }
  }
  return out;
}

// ── Admin: dashboard & reports ──────────────────────────────────────────
async function sideTotals(env, from, to) {
  const rows = await all(env,
    `SELECT side, COUNT(*) AS receipts, SUM(total) AS total, SUM(cost_total) AS cost,
       SUM(CASE WHEN payment = 'cash' THEN total ELSE 0 END) AS cash,
       SUM(CASE WHEN payment = 'online' THEN total ELSE 0 END) AS online
     FROM sales WHERE +status = 'ok' AND day BETWEEN ? AND ? GROUP BY side`, from, to);
  const blank = { receipts: 0, total: 0, cost: 0, cash: 0, online: 0 };
  const out = { tea: { ...blank }, snooker: { ...blank } };
  for (const r of rows) out[r.side] = { receipts: r.receipts, total: r2(r.total), cost: r2(r.cost), cash: r2(r.cash), online: r2(r.online) };
  out.all = Object.fromEntries(Object.keys(blank).map((k) => [k, r2(out.tea[k] + out.snooker[k])]));
  return out;
}

async function dashboard(env, light = false) {
  const day = await viewDay(env);
  const month = day.slice(0, 7);
  // Every part of Home is independent: ask them all together (speed, 23 Oct).
  const [today, monthTotals, boardData, flagged, udhaar, pending, defaulters, lowStock, recent, games, older, defToday] = await Promise.all([
    sideTotals(env, day, day),
    light ? null : sideTotals(env, `${month}-01`, `${month}-31`),   // the 30 s refresh skips the month
    board(env),
    first(env, "SELECT COUNT(*) AS n FROM sales WHERE flagged = 1 AND status = 'ok'"),
    first(env, "SELECT COUNT(*) AS n, COALESCE(ROUND(SUM(total - paid_amount - removed_amount), 2), 0) AS total FROM sales WHERE status = 'udhaar' AND udhaar = 1 AND total - paid_amount - removed_amount > 0.004"),
    owedBills(env, 2),
    first(env, "SELECT COUNT(*) AS n, COALESCE(ROUND(SUM(amount - paid), 2), 0) AS total FROM defaulters WHERE status = 'open'"),
    all(env,
      'SELECT id, name, side, stock, unit, low_alert FROM items WHERE track_stock = 1 AND active = 1 AND stock <= low_alert ORDER BY name'),
    all(env,
      `SELECT s.id, s.receipt_no, s.side, s.customer, s.payment, s.total, s.created_at, s.flagged, u.name AS staff_name
       FROM sales s LEFT JOIN users u ON u.id = s.staff_id WHERE s.status = 'ok' ORDER BY s.id DESC LIMIT 8`),
    gamesByTable(env, day, day),
    olderPaid(env, day),
    first(env,
      `SELECT COALESCE(SUM(amount), 0) AS total, COALESCE(SUM(CASE WHEN payment = 'cash' THEN amount ELSE 0 END), 0) AS cash,
         COALESCE(SUM(CASE WHEN payment = 'online' THEN amount ELSE 0 END), 0) AS online FROM defaulter_payments WHERE day = ?`, day),
  ]);
  // His rule (23 Oct): today's sales = bills made today; older bills paid today are shown apart;
  // cash in hand = every rupee received today (today's sales + older bills + defaulter money).
  const minus = (a, b) => ({ total: r2(a.total - b.total), cash: r2(a.cash - b.cash), online: r2(a.online - b.online), receipts: a.receipts - b.n });
  const salesToday = { snooker: minus(today.snooker, older.snooker), tea: minus(today.tea, older.tea), all: minus(today.all, older.all) };
  const inHand = { cash: r2(today.all.cash + defToday.cash), online: r2(today.all.online + defToday.online), defaulter: r2(defToday.total) };
  return {
    day, today, sales_today: salesToday, older, in_hand: inHand,
    month: monthTotals, board: boardData, flagged: flagged.n, udhaar, pending, defaulters,
    low_stock: lowStock, recent, games_today: games.reduce((s, t) => s + t.games, 0),
  };
}

function rangeOf(url) {
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  if (!isDay(from) || !isDay(to) || from > to) fail(400, 'Pick a valid date range.');
  return { from, to };
}

async function report(env, url) {
  const { from, to } = rangeOf(url);
  return {
    from, to,
    totals: await sideTotals(env, from, to),
    by_day: await all(env,
      `SELECT day, side, COUNT(*) AS receipts, SUM(total) AS total, SUM(cost_total) AS cost FROM sales
       WHERE +status = 'ok' AND day BETWEEN ? AND ? GROUP BY day, side ORDER BY day`, from, to),
    items: await all(env,
      `SELECT s.side, l.name, SUM(l.qty) AS qty, SUM(l.amount) AS amount, SUM(l.cost) AS cost FROM sale_lines l
       JOIN sales s ON s.id = l.sale_id
       WHERE +s.status = 'ok' AND s.day BETWEEN ? AND ? AND l.kind = 'item'
       GROUP BY s.side, l.name ORDER BY s.side, qty DESC`, from, to),
    games: await all(env,
      `SELECT l.name, COUNT(*) AS games, SUM(l.amount) AS amount FROM sale_lines l
       JOIN sales s ON s.id = l.sale_id
       WHERE +s.status = 'ok' AND s.day BETWEEN ? AND ? AND l.kind = 'game'
       GROUP BY l.name ORDER BY amount DESC`, from, to),
    tables: await gamesByTable(env, from, to),
    staff: await all(env,
      `SELECT u.name, s.side, COUNT(*) AS receipts, SUM(s.total) AS total FROM sales s
       LEFT JOIN users u ON u.id = s.staff_id
       WHERE +s.status = 'ok' AND s.day BETWEEN ? AND ? GROUP BY s.staff_id, s.side ORDER BY total DESC`, from, to),
    cancelled: await all(env,
      `SELECT g.id, t.name AS table_name, g.game_name, g.customer, g.minutes, g.started_at, u.name AS staff_name
       FROM table_games g JOIN snooker_tables t ON t.id = g.table_id LEFT JOIN users u ON u.id = g.staff_id
       WHERE g.status = 'cancelled' AND g.day BETWEEN ? AND ? ORDER BY g.id DESC`, from, to),
    deleted: (await first(env,
      "SELECT COUNT(*) AS n FROM sales WHERE status = 'deleted' AND day BETWEEN ? AND ?", from, to)).n,
  };
}

// Rent is NOT added by itself any more (his request, 23 Oct): he adds it as an expense
// (category Rent) on the day he pays it.
async function monthProfit(env, month) {
  const sales = await sideTotals(env, `${month}-01`, `${month}-31`);
  const exp = await all(env,
    'SELECT side, category, SUM(amount) AS amount FROM expenses WHERE month = ? GROUP BY side, category ORDER BY amount DESC', month);
  const stock = await all(env,
    `SELECT i.side, SUM(m.total_cost) AS amount FROM stock_moves m JOIN items i ON i.id = m.item_id
     WHERE m.kind = 'purchase' AND m.day BETWEEN ? AND ? GROUP BY i.side`, `${month}-01`, `${month}-31`);
  const out = { month };
  for (const side of ['tea', 'snooker']) {
    const e = exp.filter((x) => x.side === side).map((x) => ({ category: x.category, amount: r2(x.amount) }));
    const expenses = r2(e.reduce((s, x) => s + x.amount, 0));
    const s = sales[side];
    out[side] = {
      sales: s.total, cash: s.cash, online: s.online, receipts: s.receipts,
      goods_cost: s.cost, expenses, expense_list: e,
      profit: r2(s.total - s.cost - expenses),
      stock_bought: r2(stock.find((x) => x.side === side)?.amount || 0),
    };
  }
  const keys = ['sales', 'cash', 'online', 'receipts', 'goods_cost', 'expenses', 'profit', 'stock_bought'];
  out.all = Object.fromEntries(keys.map((k) => [k, r2(out.tea[k] + out.snooker[k])]));
  // Money received from club defaulters: counted in the total profit, not in sales.
  const dp = await first(env, 'SELECT COALESCE(SUM(amount), 0) AS v, COUNT(*) AS n FROM defaulter_payments WHERE day BETWEEN ? AND ?', `${month}-01`, `${month}-31`);
  out.all.defaulter_received = r2(dp.v);
  out.all.defaulter_payments = dp.n;
  out.all.profit = r2(out.all.profit + dp.v);
  return out;
}

async function yearProfit(env, year) {
  const current = dayOf(Date.now()).slice(0, 7);
  const start = await getSetting(env, 'start_month', current);
  const months = [];
  for (let m = 1; m <= 12; m++) {
    const month = `${year}-${String(m).padStart(2, '0')}`;
    if (month > current) break;
    if (month < start) continue;
    const p = await monthProfit(env, month);
    months.push({ month, tea: p.tea.profit, snooker: p.snooker.profit, all: p.all.profit, sales: p.all.sales });
  }
  return { year, months };
}

// ── Admin: sales list, edit, delete ─────────────────────────────────────
async function salesList(env, url) {
  const p = url.searchParams;
  const where = ['1 = 1'];
  const binds = [];
  if (p.get('flagged') === '1') where.push("s.flagged = 1 AND s.status = 'ok'");
  else {
    const { from, to } = rangeOf(url);
    where.push('s.day BETWEEN ? AND ?'); binds.push(from, to);
    if (p.get('deleted') === '1') where.push("s.status = 'deleted'");
    else where.push("s.status = 'ok'");
  }
  if (['tea', 'snooker'].includes(p.get('side'))) { where.push('s.side = ?'); binds.push(p.get('side')); }
  return {
    sales: await all(env,
      `SELECT s.id, s.receipt_no, s.side, s.customer, s.payment, s.total, s.created_at, s.day, s.flagged, s.flag_note,
         s.edited, s.status, u.name AS staff_name,
         (SELECT GROUP_CONCAT(l.name || ' ×' || CAST(l.qty AS INTEGER), ', ') FROM sale_lines l WHERE l.sale_id = s.id) AS summary
       FROM sales s LEFT JOIN users u ON u.id = s.staff_id
       WHERE ${where.join(' AND ')} ORDER BY s.id DESC LIMIT 500`, ...binds),
  };
}

const describeLines = (lines) => lines.map((l) => `${l.name} ×${l.qty} @${l.price}`).join(', ');

async function editSale(env, user, id, body) {
  const sale = await first(env, 'SELECT * FROM sales WHERE id = ?', id);
  if (!sale || sale.status === 'deleted') fail(404, 'Receipt not found.');
  const old = await all(env, 'SELECT * FROM sale_lines WHERE sale_id = ? ORDER BY id', id);
  const oldById = new Map(old.map((l) => [l.id, l]));
  if (sale.paid_amount > 0 || sale.removed_amount > 0) fail(409, 'Part of this bill is already paid or removed, so it can\'t be edited.');
  if (sale.pay_for) fail(409, 'This is a payment receipt. Edit the bill it pays for instead.');
  const payment = sale.status === 'udhaar' ? 'udhaar' : readPayment({ payment: body.payment ?? sale.payment });
  const customer = body.customer != null ? str(body.customer, 60) : sale.customer;
  if (OWED[payment] && !customer) fail(400, `Write the customer's name for ${payment}.`);
  const toUdhaar = OWED[payment] && sale.status === 'ok' ? OWED[payment] : 0;

  const next = [];
  const added = [];
  for (const l of Array.isArray(body.lines) ? body.lines : []) {
    const qty = num(l.qty, { min: 0, max: 9999, name: 'Quantity' });
    if (qty === 0) continue;
    if (l.line_id) {
      const o = oldById.get(Number(l.line_id));
      if (!o) fail(400, 'A line on this receipt has changed. Reload and try again.');
      const price = l.price != null ? num(l.price, { min: 0, max: 1e7, name: 'Price' }) : o.price;
      const unitCost = o.qty ? o.cost / o.qty : 0;
      next.push({ ...o, qty, price, cost: r2(unitCost * qty), amount: r2(price * qty) });
    } else if (l.item_id) {
      added.push({ item_id: l.item_id, qty });
    }
  }
  next.push(...(await itemLines(env, sale.side, added)));
  if (!next.length) fail(400, 'A receipt needs at least one line. Delete it instead.');

  // Stock: put back what the old receipt took, take what the new one takes.
  const targets = await stockTargets(env, [...old, ...next].filter((l) => l.kind === 'item').map((l) => l.item_id));
  const delta = new Map();
  const move = (l, sign) => {
    const t = l.kind === 'item' && targets.get(l.item_id);
    if (t) delta.set(t.stockId, r4((delta.get(t.stockId) || 0) + sign * l.qty * t.factor));
  };
  old.forEach((l) => move(l, -1));
  next.forEach((l) => move(l, 1));

  const now = Date.now();
  const total = r2(next.reduce((s, l) => s + l.amount, 0));
  const cost = r2(next.reduce((s, l) => s + l.cost, 0));
  const batch = [stmt(env, 'DELETE FROM sale_lines WHERE sale_id = ?', id)];
  for (const l of next) {
    batch.push(stmt(env,
      `INSERT INTO sale_lines (sale_id, kind, item_id, game_id, name, detail, qty, price, cost, amount)
       VALUES (?,?,?,?,?,?,?,?,?,?)`,
      id, l.kind, l.item_id ?? null, l.game_id ?? null, l.name, l.detail ?? '', l.qty, l.price, l.cost, l.amount));
  }
  for (const [itemId, d] of delta) {
    if (!d) continue;
    batch.push(stmt(env, 'UPDATE items SET stock = ROUND(stock - ?, 4) WHERE id = ?', d, itemId));
    batch.push(stmt(env,
      `INSERT INTO stock_moves (item_id, qty, kind, note, sale_id, user_id, created_at, day) VALUES (?,?, 'adjust', ?, ?, ?, ?, ?)`,
      itemId, -d, `Receipt ${sale.receipt_no} edited`, id, user.id, now, dayOf(now)));
  }
  batch.push(stmt(env,
    'UPDATE sales SET customer = ?, payment = ?, total = ?, cost_total = ?, edited = 1, flagged = 0 WHERE id = ?',
    customer, OWED[payment] ? 'udhaar' : payment, total, cost, id));
  if (toUdhaar) {
    batch.push(stmt(env, "UPDATE sales SET status = 'udhaar', payment = 'udhaar', udhaar = ?, sale_day = day WHERE id = ?", toUdhaar, id));
  }
  await env.DB.batch(batch);
  await audit(env, user, 'edit_sale', 'sale', id,
    `${sale.receipt_no}: Rs ${sale.total} → Rs ${total} · was [${describeLines(old)}] now [${describeLines(next)}]`
    + (sale.flag_note ? ` · flag: ${sale.flag_note}` : ''));
  if (toUdhaar) await audit(env, user, toUdhaar === 2 ? 'pending_give' : 'udhaar_give', 'sale', id, `${await udhaarNote(env, id)} (moved out of ${sale.day} sales)`);
  return receipt(env, id);
}

async function deleteSale(env, user, id, body) {
  const sale = await first(env, 'SELECT * FROM sales WHERE id = ?', id);
  if (!sale || sale.status === 'deleted') fail(404, 'Receipt not found.');
  const reason = str(body.reason, 200);
  if (!reason) fail(400, 'Write why this receipt is being deleted.');
  const lines = await all(env, "SELECT * FROM sale_lines WHERE sale_id = ? AND kind = 'item'", id);
  const targets = await stockTargets(env, lines.map((l) => l.item_id));
  const back = new Map();
  for (const l of lines) {
    const t = targets.get(l.item_id);
    if (t) back.set(t.stockId, r4((back.get(t.stockId) || 0) + l.qty * t.factor));
  }
  const now = Date.now();
  const batch = [stmt(env, "UPDATE sales SET status = 'deleted', flagged = 0 WHERE id = ?", id)];
  for (const [stockId, q] of back) {
    batch.push(stmt(env, 'UPDATE items SET stock = ROUND(stock + ?, 4) WHERE id = ?', q, stockId));
    batch.push(stmt(env,
      `INSERT INTO stock_moves (item_id, qty, kind, note, sale_id, user_id, created_at, day) VALUES (?,?, 'adjust', ?, ?, ?, ?, ?)`,
      stockId, q, `Receipt ${sale.receipt_no} deleted`, id, user.id, now, dayOf(now)));
  }
  // A deleted PAYMENT receipt means that money was not paid: the bill owes it again.
  if (sale.pay_for && sale.status === 'ok') {
    batch.push(stmt(env, "UPDATE sales SET paid_amount = MAX(0, ROUND(paid_amount - ?, 2)) WHERE id = ? AND status = 'udhaar'", sale.total, sale.pay_for));
  }
  await env.DB.batch(batch);
  let note = '';
  if (sale.pay_for && sale.status === 'ok') {
    const bill = await first(env, 'SELECT receipt_no, ROUND(total - paid_amount - removed_amount, 2) AS left_amount FROM sales WHERE id = ?', sale.pay_for);
    if (bill) note = ` · payment undone: ${bill.receipt_no} owes Rs ${bill.left_amount} again`;
  }
  if (sale.status === 'ok') note += await teaPaymentUndo(env, user, sale);
  await audit(env, user, 'delete_sale', 'sale', id, `${sale.receipt_no} · Rs ${sale.total} — ${reason}${note}`);
  return { ok: true };
}

// A deleted tea pending-bill payment: the cups go back on that pending bill (they were never paid).
// The payment's log row is marked undone, so the Tea tab replays the bill as if it never happened.
async function teaPaymentUndo(env, user, sale) {
  if (sale.side !== 'tea') return '';
  const line = await first(env, "SELECT CAST(SUM(qty) AS INTEGER) AS cups FROM sale_lines WHERE sale_id = ? AND detail LIKE 'Pending bill%'", sale.id);
  if (!line?.cups) return '';
  const pay = await first(env,
    `SELECT a.id, a.entity_id AS tab FROM audit a WHERE +a.action = 'tea_received' AND +a.entity = 'tea_tab'
       AND a.created_at BETWEEN ? AND ? AND a.detail LIKE '%: ' || ? || ' of %'
     ORDER BY substr(a.detail, 1, length(?) + 1) = ? || ':' DESC, a.created_at LIMIT 1`,
    sale.created_at, sale.created_at + 60000, String(line.cups), sale.customer, sale.customer);   // as text: a bound number reads as 1.0
  if (!pay) return ' · tea cups not put back (payment log not found)';
  const t = await first(env, 'SELECT id, name, qty, status FROM tea_tabs WHERE id = ?', pay.tab);
  if (!t || t.status === 'cancelled') return ' · tea bill was cancelled, cups not put back';
  if (t.status === 'open') await run(env, 'UPDATE tea_tabs SET qty = qty + ? WHERE id = ?', line.cups, t.id);
  else await run(env, "UPDATE tea_tabs SET status = 'open', qty = ?, sale_id = NULL, paid_at = NULL WHERE id = ?", line.cups, t.id);
  await audit(env, user, 'tea_unpaid', 'tea_tab', t.id,
    `${t.name}: ${line.cups} cup${line.cups > 1 ? 's' : ''} back on the pending bill — receipt ${sale.receipt_no} deleted (payment log #${pay.id} undone)`);
  return ` · ${line.cups} tea cup${line.cups > 1 ? 's' : ''} back on ${t.name}'s pending bill`;
}

async function clearFlag(env, user, id) {
  const sale = await first(env, 'SELECT * FROM sales WHERE id = ?', id);
  if (!sale) fail(404, 'Receipt not found.');
  await run(env, 'UPDATE sales SET flagged = 0 WHERE id = ?', id);
  await audit(env, user, 'clear_flag', 'sale', id, `${sale.receipt_no}: kept as is · flag: ${sale.flag_note}`);
  return { ok: true };
}

// ── Admin: items, games, tables ─────────────────────────────────────────
function itemFields(body, partial) {
  const f = {};
  if (!partial || body.name != null) { f.name = str(body.name, 60); if (!f.name) fail(400, 'Write the item name.'); }
  if (!partial || body.side != null) f.side = oneOf(body.side, ['tea', 'snooker'], 'Side');
  if (!partial || body.kind != null) f.kind = oneOf(body.kind ?? 'sale', ['sale', 'stock'], 'Type');
  if (!partial || body.price != null) f.price = num(body.price ?? 0, { min: 0, max: 1e7, name: 'Price' });
  if (!partial || body.cost != null) f.cost = num(body.cost ?? 0, { min: 0, max: 1e7, name: 'Cost' });
  if (!partial || body.unit != null) f.unit = str(body.unit ?? 'pc', 20) || 'pc';
  if (!partial || body.track_stock != null) f.track_stock = body.track_stock ? 1 : 0;
  if (!partial || body.low_alert != null) f.low_alert = num(body.low_alert ?? 0, { min: 0, max: 1e7, name: 'Low stock alert' });
  if (!partial || body.sort != null) f.sort = int(body.sort ?? 0, { min: -9999, max: 9999, name: 'Order' });
  if (body.active != null) f.active = body.active ? 1 : 0;
  if (f.kind === 'stock') { f.track_stock = 1; f.price = 0; }
  return f;
}

// Link a single (e.g. one cigarette) to the pack its stock comes from.
async function saveStockLink(env, user, id, body) {
  if (body.stock_from === undefined) return;
  const parentId = Number(body.stock_from) || 0;
  if (!parentId) { await run(env, 'DELETE FROM item_links WHERE item_id = ?', id); return; }
  const item = await first(env, 'SELECT * FROM items WHERE id = ?', id);
  const parent = await first(env, 'SELECT * FROM items WHERE id = ?', parentId);
  if (!parent || parent.id === id) fail(400, 'Pick the pack this item comes from.');
  if (parent.side !== item.side) fail(400, 'The pack must be on the same counter.');
  if (await first(env, 'SELECT item_id FROM item_links WHERE item_id = ?', parent.id)) fail(400, `${parent.name} itself comes from another pack. Pick the pack.`);
  const per = int(body.per_pack ?? 20, { min: 1, max: 1000, name: 'How many in one pack' });
  await env.DB.batch([
    stmt(env, 'INSERT OR REPLACE INTO item_links (item_id, parent_id, per_parent) VALUES (?,?,?)', id, parent.id, per),
    stmt(env, 'UPDATE items SET track_stock = 0, stock = 0 WHERE id = ?', id),
    stmt(env, 'UPDATE items SET track_stock = 1 WHERE id = ?', parent.id),
  ]);
  await audit(env, user, 'edit_item', 'item', id, `${item.name}: stock comes from ${parent.name} (${per} in one)`);
}

async function createItem(env, user, body) {
  const f = itemFields(body, false);
  const stock = num(body.stock ?? 0, { min: -1e7, max: 1e7, name: 'Stock' });
  const now = Date.now();
  const res = await run(env,
    `INSERT INTO items (name, side, kind, price, cost, unit, track_stock, stock, low_alert, sort, created_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
    f.name, f.side, f.kind, f.price, f.cost, f.unit, f.track_stock, stock, f.low_alert, f.sort, now);
  const id = res.meta.last_row_id;
  if (stock) {
    await run(env, `INSERT INTO stock_moves (item_id, qty, kind, note, user_id, created_at, day) VALUES (?,?, 'adjust', 'Opening stock', ?, ?, ?)`,
      id, stock, user.id, now, dayOf(now));
  }
  await audit(env, user, 'add_item', 'item', id, `${f.name} (${f.side}) price ${f.price} cost ${f.cost}`);
  await saveStockLink(env, user, id, body);
  return { id };
}

async function updateItem(env, user, id, body) {
  const old = await first(env, 'SELECT * FROM items WHERE id = ?', id);
  if (!old) fail(404, 'Item not found.');
  const f = itemFields({ ...body, kind: body.kind ?? old.kind }, true);
  const keys = Object.keys(f);
  if (keys.length) await run(env, `UPDATE items SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, ...keys.map((k) => f[k]), id);
  await saveStockLink(env, user, id, body);   // after the update, so a linked single never counts its own stock
  if (!keys.length) return { ok: true };
  const changes = keys.filter((k) => String(old[k]) !== String(f[k])).map((k) => `${k}: ${old[k]} → ${f[k]}`);
  if (changes.length) await audit(env, user, 'edit_item', 'item', id, `${old.name}: ${changes.join(', ')}`);
  return { ok: true };
}

async function saveGameType(env, user, id, body) {
  const name = str(body.name, 60);
  if (!name) fail(400, 'Write the game name.');
  const mode = oneOf(body.mode, ['fixed', 'per_person'], 'Charge type');
  const price = num(body.price, { min: 0, max: 1e6, name: 'Price' });
  const sort = int(body.sort ?? 0, { min: -999, max: 999, name: 'Order' });
  const active = body.active === false || body.active === 0 ? 0 : 1;
  if (id) {
    const old = await first(env, 'SELECT * FROM game_types WHERE id = ?', id);
    if (!old) fail(404, 'Game not found.');
    await run(env, 'UPDATE game_types SET name = ?, mode = ?, price = ?, sort = ?, active = ? WHERE id = ?', name, mode, price, sort, active, id);
    await audit(env, user, 'edit_game', 'game_type', id, `${old.name}: ${old.mode} ${old.price} → ${name} ${mode} ${price}${active ? '' : ' (hidden)'}`);
    return { id };
  }
  const res = await run(env, 'INSERT INTO game_types (name, mode, price, sort, active) VALUES (?,?,?,?,?)', name, mode, price, sort, active);
  await audit(env, user, 'add_game', 'game_type', res.meta.last_row_id, `${name} ${mode} ${price}`);
  return { id: res.meta.last_row_id };
}

async function saveTable(env, user, id, body) {
  const name = str(body.name, 30);
  if (!name) fail(400, 'Write the table name.');
  const active = body.active === false || body.active === 0 ? 0 : 1;
  if (id) {
    if (!active && await first(env, "SELECT id FROM table_games WHERE table_id = ? AND status = 'running'", id)) {
      fail(409, 'Finish the game on this table first.');
    }
    await run(env, 'UPDATE snooker_tables SET name = ?, active = ? WHERE id = ?', name, active, id);
    await audit(env, user, 'edit_table', 'table', id, `${name}${active ? '' : ' (hidden)'}`);
    return { id };
  }
  const next = (await first(env, 'SELECT COALESCE(MAX(id), 0) + 1 AS n FROM snooker_tables')).n;
  await run(env, 'INSERT INTO snooker_tables (id, name, active) VALUES (?,?,1)', next, name);
  await audit(env, user, 'add_table', 'table', next, name);
  return { id: next };
}

// ── Admin: stock ────────────────────────────────────────────────────────
async function stockMove(env, user, body) {
  const item = await first(env, 'SELECT * FROM items WHERE id = ?', int(body.item_id, { min: 1, name: 'Item' }));
  if (!item) fail(404, 'Item not found.');
  const kind = oneOf(body.kind, ['purchase', 'used', 'count'], 'Type');
  const qty = num(body.qty, { min: 0, max: 1e7, name: 'Quantity' });
  const note = str(body.note, 200);
  const now = Date.now();
  let delta, totalCost = 0, moveKind = kind;
  if (kind === 'purchase') {
    if (!qty) fail(400, 'Write how much you bought.');
    delta = qty;
    totalCost = num(body.total_cost ?? 0, { min: 0, max: 1e8, name: 'Amount paid' });
  } else if (kind === 'used') {
    if (!qty) fail(400, 'Write how much was used.');
    delta = -qty;
  } else {
    delta = r2(qty - item.stock);
    moveKind = 'adjust';
  }
  const batch = [
    stmt(env, 'UPDATE items SET stock = stock + ?, track_stock = 1 WHERE id = ?', delta, item.id),
    stmt(env, `INSERT INTO stock_moves (item_id, qty, total_cost, kind, note, user_id, created_at, day) VALUES (?,?,?,?,?,?,?,?)`,
      item.id, delta, totalCost, moveKind, note || (kind === 'count' ? `Counted: ${qty}` : ''), user.id, now, dayOf(now)),
  ];
  if (kind === 'purchase' && body.set_unit_cost && item.kind === 'sale' && totalCost > 0) {
    batch.push(stmt(env, 'UPDATE items SET cost = ? WHERE id = ?', r2(totalCost / qty), item.id));
  }
  await env.DB.batch(batch);
  await audit(env, user, `stock_${kind}`, 'item', item.id, `${item.name}: ${delta > 0 ? '+' : ''}${delta} ${item.unit}${totalCost ? ` for Rs ${totalCost}` : ''}`);
  return { ok: true };
}

async function stockMoves(env, url) {
  const p = url.searchParams;
  const where = ['1 = 1'];
  const binds = [];
  if (p.get('item_id')) { where.push('m.item_id = ?'); binds.push(Number(p.get('item_id'))); }
  if (isMonth(p.get('month'))) { where.push('m.day BETWEEN ? AND ?'); binds.push(`${p.get('month')}-01`, `${p.get('month')}-31`); }
  if (p.get('hide_sales') === '1') where.push("m.kind != 'sale'");
  return {
    moves: await all(env,
      `SELECT m.*, i.name AS item_name, i.unit, i.side, u.name AS user_name FROM stock_moves m
       JOIN items i ON i.id = m.item_id LEFT JOIN users u ON u.id = m.user_id
       WHERE ${where.join(' AND ')} ORDER BY m.id DESC LIMIT 300`, ...binds),
  };
}

// ── Admin: expenses ──────────────────────────────────────────────
async function expenseList(env, url) {
  const month = url.searchParams.get('month');
  if (!isMonth(month)) fail(400, 'Pick a month.');
  return {
    month,
    expenses: await all(env,
      `SELECT e.*, u.name AS user_name FROM expenses e LEFT JOIN users u ON u.id = e.created_by
       WHERE e.month = ? ORDER BY e.fixed_id IS NULL, e.day DESC, e.id DESC`, month),
    categories: (await all(env, 'SELECT DISTINCT category FROM expenses ORDER BY category')).map((r) => r.category),
  };
}

function expenseFields(body) {
  const side = oneOf(body.side, ['tea', 'snooker'], 'Side');
  const category = str(body.category, 40);
  if (!category) fail(400, 'Pick what the money was for.');
  const amount = num(body.amount, { min: 1, max: 1e8, name: 'Amount' });
  const day = isDay(body.day) ? body.day : dayOf(Date.now());
  const month = isMonth(body.month) ? body.month : day.slice(0, 7);
  return { side, category, amount, note: str(body.note, 200), day, month };
}

async function createExpense(env, user, body) {
  const f = expenseFields(body);
  const res = await run(env,
    'INSERT INTO expenses (side, category, amount, note, month, day, created_by, created_at) VALUES (?,?,?,?,?,?,?,?)',
    f.side, f.category, f.amount, f.note, f.month, f.day, user.id, Date.now());
  await audit(env, user, 'add_expense', 'expense', res.meta.last_row_id, `${f.side} · ${f.category} · Rs ${f.amount} · ${f.month}`);
  return { id: res.meta.last_row_id };
}

async function updateExpense(env, user, id, body) {
  const old = await first(env, 'SELECT * FROM expenses WHERE id = ?', id);
  if (!old) fail(404, 'Expense not found.');
  if (old.fixed_id) {
    const amount = num(body.amount, { min: 0, max: 1e8, name: 'Amount' });
    await run(env, 'UPDATE expenses SET amount = ?, note = ? WHERE id = ?', amount, str(body.note ?? old.note, 200), id);
    await audit(env, user, 'edit_expense', 'expense', id, `${old.note} ${old.month}: Rs ${old.amount} → Rs ${amount}`);
    return { ok: true };
  }
  const f = expenseFields(body);
  await run(env, 'UPDATE expenses SET side = ?, category = ?, amount = ?, note = ?, month = ?, day = ? WHERE id = ?',
    f.side, f.category, f.amount, f.note, f.month, f.day, id);
  await audit(env, user, 'edit_expense', 'expense', id,
    `${old.side} · ${old.category} · Rs ${old.amount} → ${f.side} · ${f.category} · Rs ${f.amount}`);
  return { ok: true };
}

async function deleteExpense(env, user, id) {
  const old = await first(env, 'SELECT * FROM expenses WHERE id = ?', id);
  if (!old) fail(404, 'Expense not found.');
  await run(env, 'DELETE FROM expenses WHERE id = ?', id);
  await audit(env, user, 'delete_expense', 'expense', id, `${old.side} · ${old.category} · Rs ${old.amount} · ${old.month}`);
  return { ok: true };
}

// ── Admin: staff ────────────────────────────────────────────────────────
async function createUser(env, user, body) {
  const name = str(body.name, 60);
  if (!name) fail(400, 'Write the employee\'s name.');
  const username = str(body.username, 30).toLowerCase();
  if (!/^[a-z0-9._-]{3,30}$/.test(username)) fail(400, 'Username: 3–30 letters or numbers, no spaces.');
  const role = oneOf(body.role, ['admin', 'tea', 'snooker'], 'Login type');
  const pin = checkPin(body.pin, role);
  if (await first(env, 'SELECT id FROM users WHERE username = ?', username)) fail(409, 'That username is taken.');
  const salt = randomHex(16);
  const res = await run(env,
    'INSERT INTO users (name, username, role, pin_hash, pin_salt, created_at) VALUES (?,?,?,?,?,?)',
    name, username, role, await hashPin(pin, salt), salt, Date.now());
  await audit(env, user, 'add_user', 'user', res.meta.last_row_id, `${name} (${username}) · ${role}`);
  return { id: res.meta.last_row_id };
}

async function updateUser(env, user, id, body) {
  const u = await first(env, 'SELECT * FROM users WHERE id = ?', id);
  if (!u) fail(404, 'Employee not found.');
  const name = body.name != null ? str(body.name, 60) || u.name : u.name;
  const role = body.role != null ? oneOf(body.role, ['admin', 'tea', 'snooker'], 'Login type') : u.role;
  const active = body.active != null ? (body.active ? 1 : 0) : u.active;
  if (u.role === 'admin' && (role !== 'admin' || !active)) {
    const admins = await first(env, "SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1 AND id != ?", id);
    if (!admins.n) fail(400, 'You need at least one admin login.');
  }
  await run(env, 'UPDATE users SET name = ?, role = ?, active = ?, fails = 0, locked_until = 0 WHERE id = ?', name, role, active, id);
  const notes = [];
  if (body.pin) {
    const pin = checkPin(body.pin, role);
    const salt = randomHex(16);
    await run(env, 'UPDATE users SET pin_hash = ?, pin_salt = ? WHERE id = ?', await hashPin(pin, salt), salt, id);
    notes.push('password changed');
  }
  if (body.pin || !active || role !== u.role) {
    await run(env, 'DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', id, user.tokenHash);
  }
  if (role !== u.role) notes.push(`${u.role} → ${role}`);
  if (active !== u.active) notes.push(active ? 'login turned on' : 'login turned off');
  if (name !== u.name) notes.push(`name ${u.name} → ${name}`);
  if (notes.length) await audit(env, user, 'edit_user', 'user', id, `${u.username}: ${notes.join(', ')}`);
  return { ok: true };
}

async function saveSettings(env, user, body) {
  const name = str(body.business_name, 60);
  if (!name) fail(400, 'Write the business name.');
  await env.DB.batch([
    stmt(env, "INSERT OR REPLACE INTO settings (key, value) VALUES ('business_name', ?)", name),
    stmt(env, "INSERT OR REPLACE INTO settings (key, value) VALUES ('business_place', ?)", str(body.business_place, 60)),
  ]);
  await audit(env, user, 'settings', 'settings', null, `${name} · ${str(body.business_place, 60)}`);
  return { ok: true };
}

// Wipe all money and stock history back to 0. Items, prices, games, tables, logins and rent stay.
async function resetAll(env, user, body) {
  if (String(body.confirm || '').toUpperCase() !== 'RESET') fail(400, 'Type RESET to confirm.');
  const u = await first(env, 'SELECT * FROM users WHERE id = ?', user.id);
  if (!sameText(await hashPin(String(body.pin ?? ''), u.pin_salt), u.pin_hash)) fail(400, 'Admin password is wrong.');
  if (await first(env, "SELECT id FROM table_games WHERE status = 'running'")) {
    fail(409, 'A table is still playing. Bill or cancel it first.');
  }
  const now = Date.now();
  await env.DB.batch([
    stmt(env, 'DELETE FROM sale_lines'),
    stmt(env, 'DELETE FROM sales'),
    stmt(env, 'DELETE FROM game_items'),
    stmt(env, 'DELETE FROM account_games'),
    stmt(env, 'DELETE FROM tea_tabs'),
    stmt(env, 'DELETE FROM tea_made_log'),
    stmt(env, 'DELETE FROM tea_adjust'),
    stmt(env, 'DELETE FROM defaulters'),
    stmt(env, 'DELETE FROM defaulter_payments'),
    stmt(env, 'DELETE FROM table_carry'),
    stmt(env, 'DELETE FROM table_games'),
    stmt(env, 'DELETE FROM expenses'),
    stmt(env, 'DELETE FROM stock_moves'),
    stmt(env, 'DELETE FROM audit'),
    stmt(env, 'UPDATE items SET stock = 0'),
    stmt(env, "UPDATE settings SET value = '0' WHERE key = 'receipt_seq'"),
    stmt(env, "INSERT OR REPLACE INTO settings (key, value) VALUES ('start_month', ?)", dayOf(now).slice(0, 7)),
  ]);
  await audit(env, user, 'reset', 'settings', null, 'All sales, games, expenses and stock reset to 0');
  return { ok: true };
}

// ── Router ──────────────────────────────────────────────────────────────
const ANY = ['admin', 'tea', 'snooker'];
const SNOOKER = ['admin', 'snooker'];
const ADMIN = ['admin'];

const routes = [
  ['GET', '/api/me', ANY, (c) => ({ user: publicUser(c.user) })],
  ['POST', '/api/logout', ANY, async (c) => { await run(c.env, 'DELETE FROM sessions WHERE token_hash = ?', c.user.tokenHash); return { ok: true }; }],
  ['POST', '/api/me/password', ANY, (c) => changeOwnPin(c.env, c.user, c.body)],

  ['GET', '/api/day', ANY, (c) => dayInfo(c.env)],
  ['GET', '/api/day/summary', ANY, async (c) => daySummary(c.env, c.user, await viewDay(c.env))],
  ['POST', '/api/day/open', ANY, (c) => openTheDay(c.env, c.user, c.body)],
  ['POST', '/api/day/close', ANY, (c) => closeTheDay(c.env, c.user)],
  ['GET', '/api/tea/dash', ADMIN, (c) => teaDash(c.env)],
  ['POST', '/api/tea/cups', ['admin', 'tea'], (c) => teaCups(c.env, c.user, c.body)],
  ['POST', '/api/tea/pending', ['admin', 'tea'], (c) => teaPendingNew(c.env, c.user, c.body)],
  ['PUT', '/api/tea/pending/:id', ['admin', 'tea'], (c) => teaPendingSet(c.env, c.user, c.id, c.body)],
  ['POST', '/api/tea/pending/:id/receive', ['admin', 'tea'], (c) => teaPendingReceive(c.env, c.user, c.id, c.body)],
  ['POST', '/api/tea/pending/:id/cancel', ADMIN, (c) => teaPendingCancel(c.env, c.user, c.id, c.body)],
  ['PUT', '/api/tea/costs', ADMIN, (c) => teaSetCosts(c.env, c.user, c.body)],
  ['PUT', '/api/tea/milk', ADMIN, (c) => teaSetMilk(c.env, c.user, c.body)],
  ['POST', '/api/tea/adjust', ADMIN, (c) => teaAdjust(c.env, c.user, c.body)],
  ['PUT', '/api/tea/price', ADMIN, (c) => teaSetPrice(c.env, c.user, c.body)],
  ['GET', '/api/udhaar', SNOOKER, (c) => udhaarList(c.env)],
  ['POST', '/api/owed/receive', SNOOKER, (c) => receiveOwed(c.env, c.user, c.body)],
  ['POST', '/api/owed/remove', ADMIN, (c) => removeOwed(c.env, c.user, c.body)],
  ['POST', '/api/owed/add', SNOOKER, (c) => addOwed(c.env, c.user, c.body)],
  ['POST', '/api/owed/to-udhaar', SNOOKER, (c) => pendingToUdhaar(c.env, c.user, c.body)],
  ['POST', '/api/rename', ADMIN, (c) => renameName(c.env, c.user, c.body)],
  ['GET', '/api/defaulters', ADMIN, (c) => defaulterList(c.env)],
  ['POST', '/api/defaulters', ADMIN, (c) => addDefaulter(c.env, c.user, c.body)],
  ['POST', '/api/defaulters/from-owed', ADMIN, (c) => defaulterFromOwed(c.env, c.user, c.body)],
  ['POST', '/api/defaulters/:id/receive', ADMIN, (c) => receiveDefaulter(c.env, c.user, c.id, c.body)],
  ['POST', '/api/defaulters/:id/delete', ADMIN, (c) => deleteDefaulter(c.env, c.user, c.id, c.body)],
  ['POST', '/api/defaulters/:id/add', ADMIN, (c) => addMoreDefaulter(c.env, c.user, c.id, c.body)],
  ['POST', '/api/udhaar/pay', SNOOKER, (c) => payUdhaar(c.env, c.user,
    (Array.isArray(c.body.ids) ? c.body.ids : []).map((x) => int(x, { min: 1, name: 'Bill' })), c.body.payment)],
  ['GET', '/api/menu', ANY, async (c) => {
    const side = sideFor(c.user, c.url.searchParams.get('side') || c.user.role);
    return { items: await all(c.env, "SELECT id, name, price, unit FROM items WHERE side = ? AND kind = 'sale' AND active = 1 ORDER BY sort, name", side) };
  }],
  ['POST', '/api/sales', ANY, (c) => createCounterSale(c.env, c.user, c.body)],
  ['GET', '/api/sales/:id', ANY, (c) => staffReceipt(c.env, c.user, c.id)],
  ['POST', '/api/sales/:id/flag', ANY, (c) => flagSale(c.env, c.user, c.id, c.body)],
  ['GET', '/api/today', ANY, (c) => today(c.env, c.user, c.url)],

  ['GET', '/api/snooker/board', SNOOKER, (c) => board(c.env)],
  ['POST', '/api/snooker/start', SNOOKER, (c) => startGame(c.env, c.user, c.body)],
  ['POST', '/api/snooker/games/:id/update', SNOOKER, (c) => updateGame(c.env, c.user, c.id, c.body)],
  ['POST', '/api/snooker/games/:id/add-game', SNOOKER, (c) => addGame(c.env, c.user, c.id, c.body)],
  ['POST', '/api/snooker/games/:id/remove-game', SNOOKER, (c) => removeGame(c.env, c.user, c.id, c.body)],
  ['POST', '/api/snooker/games/:id/cancel', SNOOKER, (c) => cancelGame(c.env, c.user, c.id, c.body)],
  ['PUT', '/api/snooker/games/:id/items', SNOOKER, (c) => setGameItems(c.env, c.user, c.id, c.body)],
  ['POST', '/api/snooker/games/:id/checkout', SNOOKER, (c) => checkoutGame(c.env, c.user, c.id, c.body)],

  ['GET', '/api/admin/dashboard', ADMIN, (c) => dashboard(c.env, c.url.searchParams.get('light') === '1')],
  ['GET', '/api/admin/report', ADMIN, (c) => report(c.env, c.url)],
  ['GET', '/api/admin/profit', ADMIN, (c) => {
    const m = c.url.searchParams.get('month');
    if (!isMonth(m)) fail(400, 'Pick a month.');
    return monthProfit(c.env, m);
  }],
  ['GET', '/api/admin/profit/year', ADMIN, (c) => {
    const y = c.url.searchParams.get('year');
    if (!/^\d{4}$/.test(y || '')) fail(400, 'Pick a year.');
    return yearProfit(c.env, y);
  }],
  ['GET', '/api/admin/sales', ADMIN, (c) => salesList(c.env, c.url)],
  ['PUT', '/api/admin/sales/:id', ADMIN, (c) => editSale(c.env, c.user, c.id, c.body)],
  ['POST', '/api/admin/sales/:id/delete', ADMIN, (c) => deleteSale(c.env, c.user, c.id, c.body)],
  ['POST', '/api/admin/sales/:id/clear-flag', ADMIN, (c) => clearFlag(c.env, c.user, c.id)],

  ['GET', '/api/admin/items', ADMIN, async (c) => ({ items: await all(c.env, `SELECT i.*, l.parent_id AS stock_from, l.per_parent AS per_pack FROM items i
    LEFT JOIN item_links l ON l.item_id = i.id ORDER BY i.active DESC, i.side, i.kind, i.sort, i.name`) })],
  ['POST', '/api/admin/items', ADMIN, (c) => createItem(c.env, c.user, c.body)],
  ['PUT', '/api/admin/items/:id', ADMIN, (c) => updateItem(c.env, c.user, c.id, c.body)],
  ['GET', '/api/admin/games', ADMIN, async (c) => ({
    game_types: await all(c.env, 'SELECT * FROM game_types ORDER BY active DESC, sort, id'),
    tables: await all(c.env, 'SELECT * FROM snooker_tables ORDER BY id'),
  })],
  ['POST', '/api/admin/games', ADMIN, (c) => saveGameType(c.env, c.user, null, c.body)],
  ['PUT', '/api/admin/games/:id', ADMIN, (c) => saveGameType(c.env, c.user, c.id, c.body)],
  ['POST', '/api/admin/tables', ADMIN, (c) => saveTable(c.env, c.user, null, c.body)],
  ['PUT', '/api/admin/tables/:id', ADMIN, (c) => saveTable(c.env, c.user, c.id, c.body)],

  ['POST', '/api/admin/stock', ADMIN, (c) => stockMove(c.env, c.user, c.body)],
  ['GET', '/api/admin/stock/moves', ADMIN, (c) => stockMoves(c.env, c.url)],

  ['GET', '/api/admin/expenses', ADMIN, (c) => expenseList(c.env, c.url)],
  ['POST', '/api/admin/expenses', ADMIN, (c) => createExpense(c.env, c.user, c.body)],
  ['PUT', '/api/admin/expenses/:id', ADMIN, (c) => updateExpense(c.env, c.user, c.id, c.body)],
  ['DELETE', '/api/admin/expenses/:id', ADMIN, (c) => deleteExpense(c.env, c.user, c.id)],

  ['GET', '/api/admin/users', ADMIN, async (c) => ({
    users: await all(c.env, 'SELECT id, name, username, role, active, locked_until, created_at FROM users ORDER BY active DESC, role, name'),
  })],
  ['POST', '/api/admin/users', ADMIN, (c) => createUser(c.env, c.user, c.body)],
  ['PUT', '/api/admin/users/:id', ADMIN, (c) => updateUser(c.env, c.user, c.id, c.body)],
  ['POST', '/api/admin/reset', ADMIN, (c) => resetAll(c.env, c.user, c.body)],
  ['PUT', '/api/admin/settings', ADMIN, (c) => saveSettings(c.env, c.user, c.body)],
  ['GET', '/api/admin/audit', ADMIN, async (c) => ({
    audit: await all(c.env,
      `SELECT a.*, u.name AS user_name FROM audit a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 300`),
  })],
];

const compiled = routes.map(([method, path, roles, fn]) => ({
  method, roles, fn, re: new RegExp(`^${path.replace(':id', '(\\d+)')}$`),
}));

async function handleApi(request, env, url) {
  let body = {};
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const text = await request.text();
    if (text.length > 100000) fail(413, 'Request is too large.');
    if (text) { try { body = JSON.parse(text); } catch { fail(400, 'Bad request.'); } }
    if (!body || typeof body !== 'object') body = {};
  }
  // HEAD is answered exactly like GET (servers must support both); the body is dropped below.
  const method = request.method === 'HEAD' ? 'GET' : request.method;
  if (url.pathname === '/api/status' && method === 'GET') return status(env);
  if (url.pathname === '/api/setup' && request.method === 'POST') return setup(env, body);
  if (url.pathname === '/api/login' && request.method === 'POST') return login(env, body);

  let pathMatched = false;
  for (const r of compiled) {
    const m = url.pathname.match(r.re);
    if (!m) continue;
    pathMatched = true;
    if (r.method !== method) continue;
    const user = await currentUser(request, env);
    if (!user) fail(401, 'Please sign in again.');
    if (!r.roles.includes(user.role)) fail(403, 'Your login can\'t open this.');
    return r.fn({ env, user, url, body, id: m[1] ? Number(m[1]) : null });
  }
  fail(pathMatched ? 405 : 404, 'Not found.');
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    // Count the database rows this request reads (free plan: 5 million a day) and send it back
    // as x-rows-read, so heavy screens can be found and watched (29 Oct).
    const tally = { read: 0 };
    env = { ...env, DB: countingDB(env.DB, tally, env.DEBUG_ROWS === '1') };
    // HEAD gets the same status and headers as GET, with no body.
    const send = (res) => {
      res.headers.set('x-rows-read', String(tally.read));
      return request.method === 'HEAD' ? new Response(null, { status: res.status, headers: res.headers }) : res;
    };
    try {
      return send(json(await handleApi(request, env, url)));
    } catch (err) {
      if (err instanceof HttpError) return send(json({ error: err.message }, err.status));
      console.error(err);
      return send(json({ error: 'Something went wrong on the server. Try again.' }, 500));
    }
  },
};
