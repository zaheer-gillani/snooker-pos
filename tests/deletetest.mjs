// Deleting a PAYMENT receipt undoes the payment: the bill owes again, tea cups go back on the pending bill.
import fs from 'fs';
const c = JSON.parse(fs.readFileSync('.dev-test-logins.json'));
const B = 'http://127.0.0.1:8787';
const call = async (tok, m, p, b) => { const r = await fetch(B + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})), h: r.headers }; };
const A = (await call(null, 'POST', '/api/login', c.admin)).j.token, K = (await call(null, 'POST', '/api/login', c.snooker)).j.token;
let pass = 0, fails = 0; const ok = (x, m) => { x ? pass++ : fails++; console.log((x ? 'PASS ' : 'FAIL ') + m); };
let day = (await call(A, 'GET', '/api/day')).j;
const today = day.calendar;
const yday = new Date(Date.parse(`${today}T12:00:00Z`) - 86400000).toISOString().slice(0, 10);
const sales = async (d) => (await call(A, 'GET', `/api/admin/report?from=${d}&to=${d}`)).j.totals.all.total;
const owedOf = async (n) => (await call(K, 'GET', '/api/udhaar')).j.pending.filter((b) => b.customer === n).reduce((a, b) => a + b.left_amount, 0);
const dash = async () => (await call(A, 'GET', '/api/tea/dash')).j;
const tabOf = (d, n) => d.pending.find((p) => p.name === n);

// 1) udhaar part payment deleted → owes again
if (day.open) await call(A, 'POST', '/api/day/close');
await call(A, 'POST', '/api/day/open', { date: today });
await call(K, 'POST', '/api/owed/add', { name: 'Del Udhaar', amount: 1000, client_key: 'k-del-0001' });
const L = (await call(K, 'GET', '/api/udhaar')).j.pending.filter((b) => b.customer === 'Del Udhaar');
const s0 = await sales(today);
await call(K, 'POST', '/api/owed/receive', { ids: L.map((b) => b.id), amount: 400, payment: 'cash', client_key: 'k-del-0002' });
ok(await owedOf('Del Udhaar') === 600 && await sales(today) === s0 + 400, 'Rs 400 received: owes 600, sales +400');
const recv = (await call(K, 'GET', '/api/udhaar')).j.received.find((r) => r.customer === 'Del Udhaar' && r.total === 400);
let r = await call(A, 'POST', `/api/admin/sales/${recv.id}/delete`, { reason: 'test: payment entered by mistake' });
ok(r.s === 200 && await owedOf('Del Udhaar') === 1000, 'payment receipt deleted → owes Rs 1,000 again');
ok(await sales(today) === s0, 'and the Rs 400 is out of sales');
const log = (await call(A, 'GET', '/api/admin/audit')).j.audit.find((x) => x.action === 'delete_sale' && /owes Rs 1000 again/.test(x.detail));
ok(!!log, 'activity log says the bill owes again');

// 2) tea pending payment deleted → cups back on the bill (same day)
r = await call(A, 'POST', '/api/tea/pending', { name: 'Del Tea', qty: 3 }); const tab = r.j.id;
r = await call(A, 'POST', `/api/tea/pending/${tab}/receive`, { payment: 'cash', qty: 1, client_key: 'k-del-0003' });
ok(tabOf(await dash(), 'Del Tea').qty === 2, 'paid 1 of 3 cups → 2 left');
await call(A, 'POST', `/api/admin/sales/${r.j.id}/delete`, { reason: 'test' });
ok(tabOf(await dash(), 'Del Tea').qty === 3, 'receipt deleted → 3 cups on the bill again');
r = await call(A, 'POST', `/api/tea/pending/${tab}/receive`, { payment: 'cash', client_key: 'k-del-0004' });
await call(A, 'POST', `/api/admin/sales/${r.j.id}/delete`, { reason: 'test' });
const back = tabOf(await dash(), 'Del Tea');
ok(back && back.qty === 3, 'whole bill paid then receipt deleted → bill open again with 3 cups');

// 3) earlier-day bill: pay today, delete, pay again → shown once as earlier, not today's sale
await call(A, 'POST', '/api/day/close');
await call(A, 'POST', '/api/day/open', { date: yday });
r = await call(A, 'POST', '/api/tea/pending', { name: 'Del Old', qty: 2 }); const old = r.j.id;
await call(A, 'POST', '/api/day/close');
await call(A, 'POST', '/api/day/open', { date: today });
let d0 = await dash();
r = await call(A, 'POST', `/api/tea/pending/${old}/receive`, { payment: 'cash', client_key: 'k-del-0005' });
await call(A, 'POST', `/api/admin/sales/${r.j.id}/delete`, { reason: 'test' });
let d1 = await dash();
ok(tabOf(d1, 'Del Old')?.qty === 2 && d1.today.earlier_paid.total === d0.today.earlier_paid.total, 'deleted → back on the bill, not in earlier paid');
await call(A, 'POST', `/api/tea/pending/${old}/receive`, { payment: 'cash', client_key: 'k-del-0006' });
let d2 = await dash();
ok(d2.today.earlier_paid.bills.filter((b) => b.name === 'Del Old').length === 1 && d2.today.earlier_paid.total === d0.today.earlier_paid.total + 160
  && d2.today.sale_today === d0.today.sale_today, 'paid again → once as yesterday\'s 2 cups, not today\'s sale');
ok(d2.today.made.cups === d0.today.made.cups, 'tea made today unchanged (cups were made yesterday)');

// 4) safety headers
r = await call(A, 'GET', '/api/me');
ok(r.h.get('x-content-type-options') === 'nosniff' && /max-age/.test(r.h.get('strict-transport-security') || '') && r.h.get('x-frame-options') === 'DENY', 'API answers carry the safety headers');
console.log(`\n${pass} pass, ${fails} fail`);
