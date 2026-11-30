// His request (14 Nov): paid pending / udhaar bills and receipts can be deleted too.
// The paid lists (Pending → Received recently, Home → Older bills paid today) carry the receipt id
// so the app can open them; deleting a whole paid bill takes it out of sales and it does NOT owe again.
import fs from 'fs';
const c = JSON.parse(fs.readFileSync('.dev-test-logins.json'));
const B = 'http://127.0.0.1:8787';
const call = async (tok, m, p, b) => { const r = await fetch(B + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
const A = (await call(null, 'POST', '/api/login', c.admin)).j.token, K = (await call(null, 'POST', '/api/login', c.snooker)).j.token;
let pass = 0, fails = 0; const ok = (x, m) => { x ? pass++ : fails++; console.log((x ? 'PASS ' : 'FAIL ') + m); };
let day = (await call(A, 'GET', '/api/day')).j;
const today = day.calendar;
const yday = new Date(Date.parse(`${today}T12:00:00Z`) - 86400000).toISOString().slice(0, 10);
const sales = async (d) => (await call(A, 'GET', `/api/admin/report?from=${d}&to=${d}`)).j.totals.all.total;
const owedOf = async (n) => { const u = (await call(K, 'GET', '/api/udhaar')).j; return [...u.pending, ...u.running].filter((b) => b.customer === n).reduce((a, b) => a + b.left_amount, 0); };

// 1) pending bill made yesterday, paid in full today
if (day.open) await call(A, 'POST', '/api/day/close');
await call(A, 'POST', '/api/day/open', { date: yday });
await call(K, 'POST', '/api/owed/add', { kind: 'pending', name: 'PaidDel Old', amount: 500, client_key: 'k-pdel-0001' });
const bill = (await call(K, 'GET', '/api/udhaar')).j.running.find((b) => b.customer === 'PaidDel Old');
await call(A, 'POST', '/api/day/close');
await call(A, 'POST', '/api/day/open', { date: today });
const s0 = await sales(today);
await call(K, 'POST', '/api/owed/receive', { ids: [bill.id], amount: 500, payment: 'cash', client_key: 'k-pdel-0002' });
ok(await sales(today) === s0 + 500 && await owedOf('PaidDel Old') === 0, 'paid Rs 500 today: sales +500, owes 0');

let u = (await call(K, 'GET', '/api/udhaar')).j;
const rec = u.received.find((r) => r.customer === 'PaidDel Old');
ok(rec && rec.id, 'Pending → Received recently shows it with its receipt id');
const home = (await call(A, 'GET', '/api/admin/dashboard')).j;
const old = home.older.bills.find((b) => b.name === 'PaidDel Old');
ok(old && old.id === rec.id, 'Home → Older bills paid today carries the same receipt id');

const r = await call(A, 'POST', `/api/admin/sales/${rec.id}/delete`, { reason: 'test: bill entered by mistake' });
ok(r.s === 200, 'admin can delete the paid bill');
u = (await call(K, 'GET', '/api/udhaar')).j;
ok(!u.received.some((x) => x.customer === 'PaidDel Old'), 'gone from Received recently');
ok(await owedOf('PaidDel Old') === 0, 'not back on pending or udhaar');
ok(await sales(today) === s0, 'Rs 500 taken out of today\'s sales');
const h2 = (await call(A, 'GET', '/api/admin/dashboard')).j;
ok(!h2.older.bills.some((b) => b.name === 'PaidDel Old'), 'gone from Older bills paid today');

// 2) staff still can't delete
await call(K, 'POST', '/api/owed/add', { kind: 'pending', name: 'PaidDel Staff', amount: 200, client_key: 'k-pdel-0003' });
const b2 = (await call(K, 'GET', '/api/udhaar')).j.running.find((b) => b.customer === 'PaidDel Staff');
await call(K, 'POST', '/api/owed/receive', { ids: [b2.id], amount: 200, payment: 'cash', client_key: 'k-pdel-0004' });
const rec2 = (await call(K, 'GET', '/api/udhaar')).j.received.find((x) => x.customer === 'PaidDel Staff');
ok((await call(K, 'POST', `/api/admin/sales/${rec2.id}/delete`, { reason: 'x' })).s === 403, 'snooker staff cannot delete (admin only)');
console.log(`\n${pass} pass, ${fails} fail`);
