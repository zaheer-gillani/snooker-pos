import fs from 'fs';
const c = JSON.parse(fs.readFileSync('.dev-test-logins.json'));
const B = 'http://127.0.0.1:8787';
const call = async (tok, m, p, b) => { const r = await fetch(B + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
const A = (await call(null, 'POST', '/api/login', c.admin)).j.token, K = (await call(null, 'POST', '/api/login', c.snooker)).j.token, T = (await call(null, 'POST', '/api/login', c.tea)).j.token;
let pass = 0, fails = 0; const ok = (x, m) => { x ? pass++ : fails++; console.log((x ? 'PASS ' : 'FAIL ') + m); };
let day = (await call(A, 'GET', '/api/day')).j;
if (!day.open) day = (await call(A, 'POST', '/api/day/open', {})).j;
const D = day.open.day;
const items = (await call(A, 'GET', '/api/admin/items')).j.items.filter((i) => i.active && i.kind === 'sale');
const tea = items.find((i) => i.side === 'tea'), snk = items.find((i) => i.side === 'snooker' && i.track_stock);
const totals = async () => (await call(A, 'GET', `/api/admin/report?from=${D}&to=${D}`)).j.totals;
const before = await totals();
// counter udhaar
ok((await call(K, 'POST', '/api/sales', { side: 'snooker', payment: 'udhaar', customer: '', lines: [{ item_id: snk.id, qty: 1 }] })).s === 400, 'udhaar needs a name');
const stock0 = (await call(A, 'GET', '/api/admin/items')).j.items.find((i) => i.id === snk.id).stock;
let r = await call(K, 'POST', '/api/sales', { side: 'snooker', payment: 'udhaar', customer: 'Badar', lines: [{ item_id: snk.id, qty: 1 }], client_key: 'k-udh-1' });
ok(r.s === 200 && r.j.status === 'udhaar' && r.j.payment === 'udhaar', 'counter bill saved as udhaar');
const u1 = r.j;
ok((await call(A, 'GET', '/api/admin/items')).j.items.find((i) => i.id === snk.id).stock === stock0 - 1, 'stock still goes down (item was taken)');
let after = await totals(); ok(after.all.total === before.all.total && after.all.receipts === before.all.receipts, 'udhaar NOT in sales');
// table udhaar
const gt = (await call(K, 'GET', '/api/snooker/board')).j.game_types[0].id;
const g = (await call(K, 'POST', '/api/snooker/start', { table_id: 2, game_type_id: gt, customer: 'Talha', players: 6 })).j.id;
r = await call(K, 'POST', `/api/snooker/games/${g}/checkout`, { payment: 'udhaar', customer: 'Talha', client_key: 'k-udh-2' });
ok(r.j.status === 'udhaar' && r.j.total === 250, 'table bill on udhaar (6 players, 1 free = Rs 250)');
const u2 = r.j;
ok(!(await call(K, 'GET', '/api/snooker/board')).j.tables[1].game, 'table is free after udhaar bill');
after = await totals(); ok(after.all.total === before.all.total, 'table udhaar NOT in sales');
// tea staff
r = await call(T, 'POST', '/api/sales', { payment: 'udhaar', customer: 'Talha', lines: [{ item_id: tea.id, qty: 2 }] });
ok(r.j.status === 'udhaar', 'tea staff can give udhaar');
const u3 = r.j;
ok((await call(T, 'GET', '/api/udhaar')).s === 403, 'tea staff cannot open the udhaar list');
let td = (await call(T, 'GET', '/api/today')).j; ok(td.udhaar.n === 1 && td.udhaar.total === undefined, 'tea Today: udhaar count, no money');
// list
let ul = (await call(K, 'GET', '/api/udhaar')).j;
ok(ul.pending.length === 3 && ul.total === u1.total + 250 + u3.total, `udhaar list: 3 bills, Rs ${ul.total}`);
let dash = (await call(A, 'GET', '/api/admin/dashboard')).j; ok(dash.udhaar.n === 3, 'home shows udhaar to collect');
let sum = (await call(K, 'GET', '/api/day/summary')).j; ok(sum.udhaar_given.n === 3, 'close-day summary: udhaar given today');
// pay needs open day
await call(A, 'POST', '/api/day/close');
ok((await call(K, 'POST', '/api/udhaar/pay', { ids: [u1.id], payment: 'cash' })).s === 409, 'cannot receive while the day is closed');
await call(A, 'POST', '/api/day/open', { date: D });
r = await call(K, 'POST', '/api/udhaar/pay', { ids: [u2.id, u3.id], payment: 'online' });
ok(r.s === 200 && r.j.received === 250 + u3.total, 'Talha pays all: both bills received');
ok((await call(K, 'POST', '/api/udhaar/pay', { ids: [u2.id], payment: 'cash' })).s === 409, 'cannot receive the same bill twice');
after = await totals(); ok(after.all.total === before.all.total + 250 + u3.total && after.all.online >= 250 + u3.total, 'received money is now in sales (online)');
const rc = (await call(A, 'GET', `/api/sales/${u2.id}`)).j; ok(rc.status === 'ok' && rc.udhaar === 1 && rc.payment === 'online' && rc.day === D, 'bill shows: udhaar, paid online');
sum = (await call(K, 'GET', '/api/day/summary')).j; ok(sum.udhaar_received.n === 2, 'summary: udhaar received today');
// admin moves an existing cash bill to udhaar (like Talha 300 / Badar 700)
r = await call(K, 'POST', '/api/sales', { side: 'snooker', payment: 'cash', customer: 'Badar', lines: [{ item_id: snk.id, qty: 1 }] });
const cashBill = r.j; const t1 = await totals();
r = await call(A, 'PUT', `/api/admin/sales/${cashBill.id}`, { payment: 'udhaar', customer: 'Badar', lines: cashBill.lines.map((l) => ({ line_id: l.id, qty: l.qty })) });
ok(r.j.status === 'udhaar', 'admin moves a cash bill to udhaar');
const t2 = await totals(); ok(t2.all.total === t1.all.total - cashBill.total, 'that bill leaves the sales');
ok((await call(K, 'PUT', `/api/admin/sales/${cashBill.id}`, { payment: 'cash' })).s === 403, 'staff cannot edit bills');
// write off
r = await call(A, 'POST', `/api/admin/sales/${u1.id}/delete`, { reason: 'will never pay' }); ok(r.s === 200, 'admin can write off an udhaar bill');
ul = (await call(K, 'GET', '/api/udhaar')).j; ok(ul.pending.length === 1 && ul.pending[0].id === cashBill.id, 'list now shows only Badar\'s moved bill');
const log = (await call(A, 'GET', '/api/admin/audit')).j.audit.map((x) => x.action);
ok(log.filter((x) => x === 'udhaar_give').length >= 4 && log.includes('udhaar_pay'), 'udhaar given / received are in the activity log');
console.log(`\n${pass} pass, ${fails} fail`);
