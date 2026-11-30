import fs from 'fs';
const c = JSON.parse(fs.readFileSync('.dev-test-logins.json'));
const B = 'http://127.0.0.1:8787';
const call = async (tok, m, p, b) => { const r = await fetch(B + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
const A = (await call(null, 'POST', '/api/login', c.admin)).j.token, K = (await call(null, 'POST', '/api/login', c.snooker)).j.token;
let pass = 0, fails = 0; const ok = (x, m) => { x ? pass++ : fails++; console.log((x ? 'PASS ' : 'FAIL ') + m); };
if (!(await call(A, 'GET', '/api/day')).j.open) await call(A, 'POST', '/api/day/open', {});
const D = (await call(A, 'GET', '/api/day')).j.open.day;
const sales = async () => (await call(A, 'GET', `/api/admin/report?from=${D}&to=${D}`)).j.totals.all.total;
const list = async () => (await call(K, 'GET', '/api/udhaar')).j;
const gt = (await call(K, 'GET', '/api/snooker/board')).j.game_types.find((g) => g.name === 'Basic game').id;
const bill = async (name, games, how) => {
  const g = (await call(K, 'POST', '/api/snooker/start', { table_id: 2, game_type_id: gt, customer: name, players: 4 })).j.id;
  for (let i = 1; i < games; i++) await call(K, 'POST', `/api/snooker/games/${g}/add-game`, { game_type_id: gt, players: 4 });
  return (await call(K, 'POST', `/api/snooker/games/${g}/checkout`, { payment: how, customer: name, client_key: `k-rm-${name}-${games}` })).j;
};
const b1 = await bill('Kashif', 5, 'udhaar'); ok(b1.total === 1000, 'udhaar bill Rs 1,000');
const s0 = await sales();
await call(K, 'POST', '/api/owed/receive', { ids: [b1.id], amount: 800, payment: 'cash', client_key: 'k-rm-recv' });
ok(await sales() === s0 + 800, 'received 800 → sales +800');
ok((await call(K, 'POST', '/api/owed/remove', { ids: [b1.id], amount: 200, client_key: 'k-rm-staff' })).s === 403, 'staff cannot remove udhaar');
ok((await call(A, 'POST', '/api/owed/remove', { ids: [b1.id], amount: 250, client_key: 'k-rm-big' })).s === 400, 'cannot remove more than owed (200 left)');
let r = await call(A, 'POST', '/api/owed/remove', { ids: [b1.id], amount: 200, reason: 'Discount for regular', client_key: 'k-remove-0001' });
ok(r.j.removed === 200, 'admin removes Rs 200 as discount');
ok(await sales() === s0 + 800, 'discount does NOT go into sales');
let L = await list(); ok(!L.pending.find((b) => b.id === b1.id), 'Kashif cleared from udhaar');
const rc = (await call(A, 'GET', `/api/sales/${b1.id}`)).j; ok(rc.paid_amount === 800 && rc.removed_amount === 200, 'bill shows 800 paid + 200 discount');
// part remove
const b2 = await bill('Zubair', 2, 'udhaar'); ok(b2.total === 400, 'udhaar bill Rs 400');
const s1 = await sales();
await call(A, 'POST', '/api/owed/remove', { ids: [b2.id], amount: 100, client_key: 'k-remove-0002' });
r = await call(A, 'POST', '/api/owed/remove', { ids: [b2.id], amount: 100, client_key: 'k-remove-0002' });
L = await list(); const z = L.pending.find((b) => b.id === b2.id);
ok(z && z.left_amount === 300 && z.removed_amount === 100, 'remove 100 of 400 → 300 left (retry did not remove twice)');
ok(await sales() === s1, 'sales unchanged by discount');
const dash = (await call(A, 'GET', '/api/admin/dashboard')).j; ok(dash.udhaar.total === L.total, `Home udhaar total matches list (${dash.udhaar.total})`);
ok((await call(A, 'PUT', `/api/admin/sales/${b2.id}`, { lines: [] })).s === 409, 'bill with a discount cannot be edited');
// receive after a discount: 300 left → receive 300
r = await call(K, 'POST', '/api/owed/receive', { ids: [b2.id], amount: 300, payment: 'online', client_key: 'k-rm-recv2' });
ok(r.j.received === 300 && await sales() === s1 + 300, 'receive the rest 300 → sales +300 only');
L = await list(); ok(!L.pending.find((b) => b.id === b2.id), 'Zubair cleared');
// pending discount works too
const b3 = await bill('Nadeem', 1, 'pending');
await call(A, 'POST', '/api/owed/remove', { ids: [b3.id], client_key: 'k-remove-0003' });
L = await list(); ok(!L.running.find((b) => b.id === b3.id), 'pending bill fully removed (discount)');
const log = (await call(A, 'GET', '/api/admin/audit')).j.audit.map((x) => x.action);
ok(log.includes('udhaar_remove') && log.includes('pending_remove'), 'discounts are in the activity log');
console.log(`\n${pass} pass, ${fails} fail`);
