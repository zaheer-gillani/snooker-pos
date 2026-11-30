// A pending person comes back to play: their old pending joins the new table, one bill at the end.
import fs from 'fs';
const c = JSON.parse(fs.readFileSync('.dev-test-logins.json'));
const B = 'http://127.0.0.1:8787';
const call = async (tok, m, p, b) => { const r = await fetch(B + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
const A = (await call(null, 'POST', '/api/login', c.admin)).j.token, K = (await call(null, 'POST', '/api/login', c.snooker)).j.token;
let pass = 0, fails = 0; const ok = (x, m) => { x ? pass++ : fails++; console.log((x ? 'PASS ' : 'FAIL ') + m); };
if (!(await call(A, 'GET', '/api/day')).j.open) await call(A, 'POST', '/api/day/open', {});
const D = (await call(A, 'GET', '/api/day')).j.open.day;
const sales = async () => (await call(A, 'GET', `/api/admin/report?from=${D}&to=${D}`)).j.totals.all.total;
const pendingOf = async (n) => (await call(K, 'GET', '/api/udhaar')).j.running.filter((b) => b.customer === n);
const board = async () => (await call(K, 'GET', '/api/snooker/board')).j;
let b = await board(); const gt = b.game_types.find((g) => g.mode === 'per_person') || b.game_types[0];
const freeTable = (bd) => bd.tables.find((t) => !t.game);

// Asif plays, bill goes to pending (Rs X)
let t = freeTable(b);
let r = await call(K, 'POST', '/api/snooker/start', { table_id: t.id, game_type_id: gt.id, customer: 'Asif Carry', players: 2 });
let g1 = r.j.id;
await call(K, 'POST', `/api/snooker/games/${g1}/checkout`, { payment: 'pending', customer: 'Asif Carry', client_key: 'k-carry-0001' });
const P = await pendingOf('Asif Carry');
const old = P.reduce((a, x) => a + x.left_amount, 0);
ok(P.length === 1 && old > 0, `Asif Carry has a pending bill (Rs ${old})`);

// back to a table with that pending
const s0 = await sales();
b = await board(); t = freeTable(b);
r = await call(K, 'POST', '/api/snooker/start', { table_id: t.id, game_type_id: gt.id, customer: 'Asif Carry', players: 2, carry_ids: P.map((x) => x.id) });
const g2 = r.j.id;
ok(r.s === 200, 'staff start a table with the old pending brought back');
b = await board(); let acc = b.tables.find((x) => x.id === t.id).game;
ok(acc.carried.length === 1 && acc.carried_total === old && acc.total === acc.games_total + old, 'table total = new game + old pending');
ok((await call(K, 'POST', '/api/snooker/start', { table_id: freeTable(b).id, game_type_id: gt.id, customer: 'Asif Carry', players: 2, carry_ids: P.map((x) => x.id) })).s === 409, 'the same pending cannot go on two tables');
ok(await sales() === s0, 'bringing it back is not a sale yet');

// pay cash at the end → new games + old pending both paid
r = await call(K, 'POST', `/api/snooker/games/${g2}/checkout`, { payment: 'cash', client_key: 'k-carry-0002' });
ok(r.s === 200 && r.j.carried?.paid === true && r.j.carried.total === old, 'Bill & pay cash: old pending paid too');
ok(await sales() === s0 + acc.games_total + old, 'sales today = new game + old pending');
ok((await pendingOf('Asif Carry')).length === 0, 'Asif Carry has no pending left');
const again = await call(K, 'POST', `/api/snooker/games/${g2}/checkout`, { payment: 'cash', client_key: 'k-carry-0002' });
ok(await sales() === s0 + acc.games_total + old, 'retry of the same bill is not counted twice');

// second round: back to table, then pending again → all stays pending, nothing lost
b = await board(); t = freeTable(b);
r = await call(K, 'POST', '/api/snooker/start', { table_id: t.id, game_type_id: gt.id, customer: 'Bilal Carry', players: 2 });
await call(K, 'POST', `/api/snooker/games/${r.j.id}/checkout`, { payment: 'pending', client_key: 'k-carry-0003' });
const Q = await pendingOf('Bilal Carry'); const q0 = Q.reduce((a, x) => a + x.left_amount, 0);
b = await board(); t = freeTable(b);
r = await call(K, 'POST', '/api/snooker/start', { table_id: t.id, game_type_id: gt.id, customer: 'Bilal Carry', players: 2, carry_ids: Q.map((x) => x.id) });
const g3 = r.j.id;
b = await board(); acc = b.tables.find((x) => x.id === t.id).game;
const s1 = await sales();
r = await call(K, 'POST', `/api/snooker/games/${g3}/checkout`, { payment: 'pending', client_key: 'k-carry-0004' });
const Q2 = await pendingOf('Bilal Carry');
ok(r.j.carried?.paid === false && Q2.reduce((a, x) => a + x.left_amount, 0) === q0 + acc.games_total, 'pending again: old + new both stay pending, same name');
ok(await sales() === s1, 'nothing counted as a sale');

// cancel a table with brought-back pending → pending stays pending
b = await board(); t = freeTable(b);
r = await call(K, 'POST', '/api/snooker/start', { table_id: t.id, game_type_id: gt.id, customer: 'Bilal Carry', players: 2, carry_ids: Q2.map((x) => x.id) });
await call(K, 'POST', `/api/snooker/games/${r.j.id}/cancel`, { reason: 'test' });
ok((await pendingOf('Bilal Carry')).reduce((a, x) => a + x.left_amount, 0) === q0 + acc.games_total, 'cancelled table: old pending is still pending');

// paid on the Pending page meanwhile → table drops it, no double charge
b = await board(); t = freeTable(b);
r = await call(K, 'POST', '/api/snooker/start', { table_id: t.id, game_type_id: gt.id, customer: 'Bilal Carry', players: 2, carry_ids: Q2.map((x) => x.id) });
const g5 = r.j.id;
await call(K, 'POST', '/api/owed/receive', { ids: Q2.map((x) => x.id), payment: 'cash', client_key: 'k-carry-0005' });
b = await board(); acc = b.tables.find((x) => x.id === t.id).game;
ok(acc.carried.length === 0 && acc.total === acc.games_total, 'paid on the Pending page → no longer on the table total');
const s2 = await sales();
r = await call(K, 'POST', `/api/snooker/games/${g5}/checkout`, { payment: 'cash', client_key: 'k-carry-0006' });
ok(r.s === 200 && !r.j.carried && await sales() === s2 + acc.games_total, 'bill charges only the new games');
const log = (await call(A, 'GET', '/api/admin/audit')).j.audit;
ok(log.some((x) => x.action === 'back_to_table'), 'bringing pending back is in the activity log');
console.log(`\n${pass} pass, ${fails} fail`);
