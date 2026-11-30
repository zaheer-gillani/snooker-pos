// Admin can change a name everywhere: a receipt, a pending/udhaar person, a tea pending bill, a playing table.
// Only the name changes — money stays exactly the same.
import fs from 'fs';
const c = JSON.parse(fs.readFileSync('.dev-test-logins.json'));
const B = 'http://127.0.0.1:8787';
const call = async (tok, m, p, b) => { const r = await fetch(B + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
const A = (await call(null, 'POST', '/api/login', c.admin)).j.token, K = (await call(null, 'POST', '/api/login', c.snooker)).j.token, T = (await call(null, 'POST', '/api/login', c.tea)).j.token;
let pass = 0, fails = 0; const ok = (x, m) => { x ? pass++ : fails++; console.log((x ? 'PASS ' : 'FAIL ') + m); };
if (!(await call(A, 'GET', '/api/day')).j.open) await call(A, 'POST', '/api/day/open', {});
const D = (await call(A, 'GET', '/api/day')).j.open.day;
const sales = async () => (await call(A, 'GET', `/api/admin/report?from=${D}&to=${D}`)).j.totals.all.total;
const owed = async () => (await call(K, 'GET', '/api/udhaar')).j;
const s0 = await sales(); const o0 = await owed();

// 1) one paid receipt
let r = await call(A, 'POST', '/api/tea/cups', { qty: 2, payment: 'cash', customer: 'Rehman', client_key: 'k-rename-0001' });
const sid = r.j.id;
ok((await call(K, 'POST', '/api/rename', { what: 'sale', id: sid, name: 'X' })).s === 403, 'snooker staff cannot change names');
ok((await call(T, 'POST', '/api/rename', { what: 'sale', id: sid, name: 'X' })).s === 403, 'tea staff cannot change names');
ok((await call(A, 'POST', '/api/rename', { what: 'sale', id: sid, name: '  ' })).s === 400, 'needs a new name');
r = await call(A, 'POST', '/api/rename', { what: 'sale', id: sid, name: 'Rehan' });
const rec = (await call(A, 'GET', `/api/sales/${sid}`)).j;
ok(r.s === 200 && rec.customer === 'Rehan' && rec.total === 160, 'receipt renamed Rehman → Rehan, total still 160');

// 2) a pending / udhaar person with a part payment
r = await call(K, 'POST', '/api/owed/add', { name: 'Talha umair', amount: 600, client_key: 'k-rename-0002' });
await call(K, 'POST', '/api/owed/add', { name: 'talha umair', amount: 400, client_key: 'k-rename-0003' });
let L = (await owed()).pending.filter((b) => b.customer.trim().toLowerCase() === 'talha umair');
await call(K, 'POST', '/api/owed/receive', { ids: L.map((b) => b.id), amount: 200, payment: 'cash', client_key: 'k-rename-0004' });
const before = await owed(); const sBefore = await sales();
r = await call(A, 'POST', '/api/rename', { what: 'owed', ids: L.map((b) => b.id), name: 'Talha' });
const after = await owed();
const now = after.pending.filter((b) => L.some((x) => x.id === b.id));
ok(r.s === 200 && now.length === 2 && now.every((b) => b.customer === 'Talha'), 'both udhaar bills now say Talha');
ok(after.total === before.total && await sales() === sBefore, 'udhaar total and sales unchanged by the rename');
ok(after.received.some((x) => x.customer === 'Talha' && x.total === 200), 'the Rs 200 part-payment receipt is renamed too');

// 3) a tea pending bill — renamed, and an earlier-day bill paid later still shows apart
r = await call(A, 'POST', '/api/tea/pending', { name: 'Shoaib', qty: 3 }); const tab = r.j.id;
r = await call(A, 'POST', '/api/rename', { what: 'tea_tab', id: tab, name: 'Shoiab dhobi' });
let dash = (await call(A, 'GET', '/api/tea/dash')).j;
ok(r.s === 200 && dash.pending.some((p) => p.id === tab && p.name === 'Shoiab dhobi' && p.qty === 3), 'tea pending bill renamed, still 3 cups');
r = await call(A, 'POST', `/api/tea/pending/${tab}/receive`, { payment: 'cash', qty: 1, client_key: 'k-rename-0005' });
const pr = r.j.id;
await call(A, 'POST', '/api/rename', { what: 'sale', id: pr, name: 'Shoaib D' });
const prr = (await call(A, 'GET', `/api/sales/${pr}`)).j;
ok(prr.customer === 'Shoaib D' && prr.lines[0].detail.startsWith('Pending bill · Shoaib D'), 'tea payment receipt renamed (line says the new name)');

// 4) a playing table
let b = (await call(K, 'GET', '/api/snooker/board')).j;
const gt = b.game_types[0]; const free = b.tables.find((t) => !t.game);
r = await call(K, 'POST', '/api/snooker/start', { table_id: free.id, game_type_id: gt.id, customer: 'Ahmed', players: 2 });
const gid = r.j.id;
r = await call(A, 'POST', '/api/rename', { what: 'table', id: gid, name: 'Ahmad / Bilal' });
b = (await call(K, 'GET', '/api/snooker/board')).j;
ok(r.s === 200 && b.tables.find((t) => t.id === free.id).game.customer === 'Ahmad / Bilal', 'playing table renamed');
await call(K, 'POST', `/api/snooker/games/${gid}/cancel`, { reason: 'test table' });

// activity log + nothing else moved
const log = (await call(A, 'GET', '/api/admin/audit')).j.audit.filter((x) => x.action === 'rename');
ok(log.some((x) => /Rehman → Rehan/.test(x.detail)) && log.some((x) => /talha umair → Talha/i.test(x.detail)), 'every rename is in the activity log');
ok((await call(A, 'POST', '/api/rename', { what: 'sale', id: 999999, name: 'Z' })).s === 404, 'unknown receipt → not found');
const o1 = await owed();
ok(o1.total === o0.total + 800 && await sales() === s0 + 160 + 200 + 80, 'money totals are exactly what was sold/received (renames add nothing)');
console.log(`\n${pass} pass, ${fails} fail`);
