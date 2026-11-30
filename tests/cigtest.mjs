import fs from 'fs';
const c = JSON.parse(fs.readFileSync('.dev-test-logins.json'));
const B = 'http://127.0.0.1:8787';
const call = async (tok, m, p, b) => { const r = await fetch(B + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
const A = (await call(null, 'POST', '/api/login', c.admin)).j.token, K = (await call(null, 'POST', '/api/login', c.snooker)).j.token;
let pass = 0, fails = 0; const ok = (x, m) => { x ? pass++ : fails++; console.log((x ? 'PASS ' : 'FAIL ') + m); };
// same setup as live: pack items with 10 packs, singles linked 20 per pack
const brands = [['Dunhill', 600, 40, 5400], ['Gold Leaf', 500, 30, 4500], ['Captain', 250, 20, 2250]];
const id = {};
for (const [n, pack, single, paid] of brands) {
  id[n] = (await call(A, 'POST', '/api/admin/items', { name: `${n} pack`, side: 'snooker', price: pack, cost: paid / 10, unit: 'pack', track_stock: true, stock: 10, low_alert: 2 })).j.id;
  id[n + '1'] = (await call(A, 'POST', '/api/admin/items', { name: `${n} (1 cigarette)`, side: 'snooker', price: single, cost: paid / 10 / 20, unit: 'pc', stock_from: id[n], per_pack: 20 })).j.id;
}
const stock = async () => Object.fromEntries((await call(A, 'GET', '/api/admin/items')).j.items.map((i) => [i.name, i]));
let st = await stock();
ok(st['Dunhill (1 cigarette)'].stock_from === id.Dunhill && st['Dunhill (1 cigarette)'].per_pack === 20, 'single linked to its pack (20 per pack)');
ok(st['Dunhill pack'].stock === 10, 'Dunhill starts at 10 packs');
// counter sale: 3 single Dunhill
let r = await call(K, 'POST', '/api/sales', { side: 'snooker', payment: 'cash', lines: [{ item_id: id.Dunhill1, qty: 3 }] });
ok(r.j.total === 120 && r.j.cost_total === 81, '3 singles: Rs 120, cost Rs 81 (3 × 27)');
st = await stock(); ok(st['Dunhill pack'].stock === 9.85, '10 packs − 3 cigarettes = 9.85 packs (9 packs + 17)');
const s1 = r.j.id;
// pack sale
r = await call(K, 'POST', '/api/sales', { side: 'snooker', payment: 'cash', lines: [{ item_id: id.Dunhill, qty: 1 }, { item_id: id['Gold Leaf1'], qty: 20 }] });
ok(r.j.total === 600 + 600, '1 Dunhill pack + 20 Gold Leaf singles = Rs 1,200');
st = await stock(); ok(st['Dunhill pack'].stock === 8.85 && st['Gold Leaf pack'].stock === 9, 'Dunhill 8.85, Gold Leaf exactly 9 packs (20 singles = 1 pack)');
// table account with singles
const b = (await call(K, 'GET', '/api/snooker/board')).j;
const g = (await call(K, 'POST', '/api/snooker/start', { table_id: 1, game_type_id: b.game_types[0].id, customer: 'Test', players: 2 })).j.id;
await call(K, 'PUT', `/api/snooker/games/${g}/items`, { items: [{ item_id: id.Captain1, qty: 5 }, { item_id: id.Captain, qty: 1 }] });
r = await call(K, 'POST', `/api/snooker/games/${g}/checkout`, { payment: 'cash', client_key: 'k-cig-table-1' });
ok(r.j.total === 100 + 100 + 250, 'table bill: game 100 + 5 Captain singles 100 + 1 pack 250 = 450');
st = await stock(); ok(st['Captain pack'].stock === 8.75, 'Captain 10 − 1 pack − 5 singles = 8.75 (8 packs + 15)');
// admin edits receipt: 3 singles → 1
const rc = (await call(A, 'GET', `/api/sales/${s1}`)).j;
r = await call(A, 'PUT', `/api/admin/sales/${s1}`, { lines: [{ line_id: rc.lines[0].id, qty: 1 }] });
st = await stock(); ok(r.j.total === 40 && st['Dunhill pack'].stock === 8.95, 'edit 3 → 1 single puts 2 back: 8.95');
// delete receipt puts the last one back
await call(A, 'POST', `/api/admin/sales/${s1}/delete`, { reason: 'test' });
st = await stock(); ok(st['Dunhill pack'].stock === 9, 'delete puts it back: Dunhill exactly 9');
// many singles: precision
for (let i = 0; i < 7; i++) await call(K, 'POST', '/api/sales', { side: 'snooker', payment: 'cash', lines: [{ item_id: id.Dunhill1, qty: 3 }] });
st = await stock(); ok(st['Dunhill pack'].stock === 7.95, '21 more singles: 9 − 1.05 = 7.95, no rounding drift');
// profit uses each item's own cost
const m = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 7);
const p = (await call(A, 'GET', `/api/admin/profit?month=${m}`)).j;
const goods = 540 + 20 * 22.5 + 5 * 11.25 + 225 + 21 * 27;
ok(Math.abs(p.snooker.goods_cost - goods) < 0.01, `cost of goods = ${goods} → ${p.snooker.goods_cost}`);
// unlink: single stops touching the pack
await call(A, 'PUT', `/api/admin/items/${id.Captain1}`, { stock_from: 0 });
await call(K, 'POST', '/api/sales', { side: 'snooker', payment: 'cash', lines: [{ item_id: id.Captain1, qty: 2 }] });
st = await stock(); ok(st['Captain pack'].stock === 8.75, 'unlinked single no longer changes the pack');
ok((await call(A, 'PUT', `/api/admin/items/${id.Captain1}`, { stock_from: id.Dunhill1 })).s === 400, 'cannot link a single to another single');
console.log(`\n${pass} pass, ${fails} fail`);
