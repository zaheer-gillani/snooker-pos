// Club defaulters: a memory list, not sales. Banned from playing until paid.
// Money received from them goes into the TOTAL profit only — never daily sales.
import fs from 'fs';
const c = JSON.parse(fs.readFileSync('.dev-test-logins.json'));
const B = 'http://127.0.0.1:8787';
const call = async (tok, m, p, b) => { const r = await fetch(B + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
const A = (await call(null, 'POST', '/api/login', c.admin)).j.token, K = (await call(null, 'POST', '/api/login', c.snooker)).j.token;
let pass = 0, fails = 0; const ok = (x, m) => { x ? pass++ : fails++; console.log((x ? 'PASS ' : 'FAIL ') + m); };
if (!(await call(A, 'GET', '/api/day')).j.open) await call(A, 'POST', '/api/day/open', {});
const D = (await call(A, 'GET', '/api/day')).j.open.day;
const sales = async () => (await call(A, 'GET', `/api/admin/report?from=${D}&to=${D}`)).j.totals.all.total;
const profit = async () => (await call(A, 'GET', `/api/admin/profit?month=${D.slice(0, 7)}`)).j.all;
const dash = async () => (await call(A, 'GET', '/api/admin/dashboard')).j;
const list = async () => (await call(A, 'GET', '/api/defaulters')).j;
const s0 = await sales(); const p0 = await profit(); const today0 = (await dash()).today.all?.total ?? (await dash()).today.snooker.total;

// add by hand
ok((await call(K, 'POST', '/api/defaulters', { name: 'Nadeem', amount: 900 })).s === 403, 'only admin can add a defaulter');
let r = await call(A, 'POST', '/api/defaulters', { name: 'Nadeem', amount: 900, note: 'old udhaar' });
ok(r.s === 200, 'admin adds Nadeem Rs 900');
await call(A, 'POST', '/api/defaulters', { name: 'nadeem ', amount: 100 });
let L = await list(); let nd = L.open.find((x) => x.name === 'Nadeem');
ok(nd && nd.left_amount === 1000 && L.open.filter((x) => /nadeem/i.test(x.name)).length === 1, 'same name again adds to it (Rs 1,000), one person');
ok(await sales() === s0, 'adding a defaulter is NOT a sale');
let d = await dash(); ok(d.defaulters.n >= 1 && d.defaulters.total >= 1000, 'Home shows the defaulter card (count + money)');

// banned from playing
const b = (await call(K, 'GET', '/api/snooker/board')).j;
const free = b.tables.find((t) => !t.game); const gt = b.game_types[0];
r = await call(K, 'POST', '/api/snooker/start', { table_id: free.id, game_type_id: gt.id, customer: 'Nadeem', players: 2 });
ok(r.s === 409 && /defaulter/.test(r.j.error), 'Nadeem cannot start a table (banned)');
r = await call(K, 'POST', '/api/snooker/start', { table_id: free.id, game_type_id: gt.id, customer: 'Ali / nadeem', players: 2 });
ok(r.s === 409, 'banned inside a group name too ("Ali / nadeem")');
r = await call(K, 'POST', '/api/snooker/start', { table_id: free.id, game_type_id: gt.id, customer: 'Nadeem Shah', players: 2 });
ok(r.s === 200, 'a different person "Nadeem Shah" can play');
const gid = r.j.id;
ok((await call(K, 'POST', `/api/snooker/games/${gid}/update`, { customer: 'Nadeem' })).s === 409, 'cannot rename a playing table to a banned name');
await call(K, 'POST', `/api/snooker/games/${gid}/cancel`, { reason: 'test' });

// receive part, then the rest
r = await call(A, 'POST', `/api/defaulters/${nd.id}/receive`, { amount: 400, payment: 'cash', client_key: 'k-def-recv-01' });
ok(r.s === 200 && r.j.left === 600 && !r.j.cleared, 'Rs 400 received, Rs 600 still owed');
await call(A, 'POST', `/api/defaulters/${nd.id}/receive`, { amount: 400, payment: 'cash', client_key: 'k-def-recv-01' });
ok((await list()).open.find((x) => x.id === nd.id).left_amount === 600, 'same payment sent twice is not counted twice');
ok(await sales() === s0, 'defaulter money is NOT in daily sales');
let p1 = await profit();
ok(p1.profit === p0.profit + 400 && p1.defaulter_received === p0.defaulter_received + 400 && p1.sales === p0.sales, 'Rs 400 goes into TOTAL profit (sales unchanged)');
ok((await call(K, 'POST', '/api/snooker/start', { table_id: free.id, game_type_id: gt.id, customer: 'Nadeem', players: 2 })).s === 409, 'still banned while Rs 600 is owed');
ok((await call(A, 'POST', `/api/defaulters/${nd.id}/receive`, { amount: 700, payment: 'cash', client_key: 'k-def-recv-02' })).s === 400, 'cannot receive more than owed');
r = await call(A, 'POST', `/api/defaulters/${nd.id}/receive`, { amount: 600, payment: 'online', client_key: 'k-def-recv-03' });
ok(r.j.cleared === true && (await list()).cleared.some((x) => x.id === nd.id), 'Rs 600 more → cleared');
r = await call(K, 'POST', '/api/snooker/start', { table_id: free.id, game_type_id: gt.id, customer: 'Nadeem', players: 2 });
ok(r.s === 200, 'after paying, Nadeem can play again');
await call(K, 'POST', `/api/snooker/games/${r.j.id}/cancel`, { reason: 'test' });
ok((await profit()).profit === p0.profit + 1000, 'all Rs 1,000 in total profit');

// move a udhaar person to defaulters
await call(K, 'POST', '/api/owed/add', { name: 'Waqas', amount: 700, client_key: 'k-def-owed-01' });
const W = (await call(K, 'GET', '/api/udhaar')).j.pending.filter((x) => x.customer === 'Waqas');
const owed0 = (await call(K, 'GET', '/api/udhaar')).j.total;
r = await call(A, 'POST', '/api/defaulters/from-owed', { ids: W.map((x) => x.id), client_key: 'k-def-move-01' });
ok(r.s === 200 && r.j.amount === 700, 'Waqas udhaar Rs 700 moved to defaulters');
await call(A, 'POST', '/api/defaulters/from-owed', { ids: W.map((x) => x.id), client_key: 'k-def-move-01' });
const u1 = (await call(K, 'GET', '/api/udhaar')).j;
ok(u1.total === owed0 - 700 && !u1.pending.some((x) => x.customer === 'Waqas'), 'Waqas udhaar is cleared (moved once only)');
L = await list();
ok(L.open.filter((x) => x.name === 'Waqas').length === 1 && L.open.find((x) => x.name === 'Waqas').left_amount === 700, 'Waqas on the defaulter list with Rs 700');
ok(await sales() === s0 && (await profit()).profit === p0.profit + 1000, 'moving is not a sale and not profit');

// delete only if added by mistake (nothing paid)
const wq = L.open.find((x) => x.name === 'Waqas');
await call(A, 'POST', '/api/defaulters', { name: 'Mistake Name', amount: 50 });
const mk = (await list()).open.find((x) => x.name === 'Mistake Name');
ok((await call(A, 'POST', `/api/defaulters/${mk.id}/delete`, { reason: 'typo' })).s === 200 && !(await list()).open.some((x) => x.id === mk.id), 'added by mistake → taken off the list');
await call(A, 'POST', `/api/defaulters/${wq.id}/receive`, { amount: 100, payment: 'cash', client_key: 'k-def-recv-04' });
ok((await call(A, 'POST', `/api/defaulters/${wq.id}/delete`, {})).s === 409, 'cannot delete once money was received');
// rename + add more money
ok((await call(K, 'POST', `/api/defaulters/${wq.id}/add`, { amount: 100, client_key: 'k-def-add-01' })).s === 403, 'only admin can add more money');
r = await call(A, 'POST', `/api/defaulters/${wq.id}/add`, { amount: 250, note: '2 games', client_key: 'k-def-add-02' });
await call(A, 'POST', `/api/defaulters/${wq.id}/add`, { amount: 250, note: '2 games', client_key: 'k-def-add-02' });
ok(r.s === 200 && (await list()).open.find((x) => x.id === wq.id).left_amount === 850, 'add Rs 250 more → owes 850 (retry not counted twice)');
ok(await sales() === s0, 'added money is not a sale');
r = await call(A, 'POST', '/api/rename', { what: 'defaulter', id: wq.id, name: 'Waqas Butt' });
ok(r.s === 200 && (await list()).open.find((x) => x.id === wq.id).name === 'Waqas Butt', 'defaulter renamed to Waqas Butt');
ok((await call(K, 'POST', '/api/snooker/start', { table_id: free.id, game_type_id: gt.id, customer: 'Waqas Butt', players: 2 })).s === 409, 'new name is banned too');
await call(A, 'POST', '/api/defaulters', { name: 'Imran', amount: 100 });
ok((await call(A, 'POST', '/api/rename', { what: 'defaulter', id: wq.id, name: 'imran' })).s === 409, 'cannot rename to a name already on the list');
const log = (await call(A, 'GET', '/api/admin/audit')).j.audit;
ok(log.some((x) => x.action === 'defaulter_paid') && log.some((x) => x.action === 'defaulter_add'), 'everything is in the activity log');
console.log(`\n${pass} pass, ${fails} fail`);
