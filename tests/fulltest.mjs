// Full check of the server on a clean local database. Test logins are generated and saved
// to cloud/.dev-test-logins.json (local only, never deployed).
import { randomBytes } from 'crypto';
import fs from 'fs';
const B = 'http://127.0.0.1:8787';
const pw = () => randomBytes(9).toString('base64url');
const creds = { admin: { username: 'testadmin', pin: pw() }, tea: { username: 'testtea', pin: pw() }, snooker: { username: 'testsnooker', pin: pw() } };
fs.writeFileSync('.dev-test-logins.json', JSON.stringify({ note: 'LOCAL TEST ONLY — never deployed', ...creds }, null, 2));
const call = async (tok, m, p, b) => { const r = await fetch(B + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
let pass = 0, failN = 0;
const ok = (c, m) => { if (c) pass++; else failN++; console.log((c ? 'PASS ' : 'FAIL ') + m); };
const month = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 7);

let r = await call(null, 'POST', '/api/setup', { name: 'Test Admin', ...creds.admin }); const A = r.j.token; ok(!!A, 'setup admin');
ok((await call(null, 'POST', '/api/setup', { name: 'x', username: 'xx1', pin: 'aaaaaaaa' })).s === 403, 'second setup blocked');
await call(A, 'POST', '/api/admin/users', { name: 'Tea Boy', role: 'tea', ...creds.tea });
await call(A, 'POST', '/api/admin/users', { name: 'Snooker Guy', role: 'snooker', ...creds.snooker });
const T = (await call(null, 'POST', '/api/login', creds.tea)).j.token, K = (await call(null, 'POST', '/api/login', creds.snooker)).j.token;
ok((await call(K, 'POST', '/api/sales', { side: 'snooker', payment: 'cash', lines: [] })).s !== 200, 'nothing sells before a day is open');
ok((await call(A, 'POST', '/api/day/open', {})).s === 200, 'open the day');
ok(T && K, 'staff logins work');

// game prices
let b = (await call(K, 'GET', '/api/snooker/board')).j;
const gt = Object.fromEntries(b.game_types.map((g) => [g.name, g]));
ok(gt['Basic game']?.mode === 'per_person' && gt['Basic game'].price === 50, 'basic game = Rs 50 per player');
ok(!b.game_types.some((g) => g.mode === 'per_minute'), 'no time game');
ok(b.tables.length === 3, '3 tables');

// items
const mk = async (x) => (await call(A, 'POST', '/api/admin/items', x)).j.id;
const tea = await mk({ name: 'Doodh patti', side: 'tea', price: 50, cost: 22, unit: 'cup' });
const lays = await mk({ name: 'Lays', side: 'snooker', price: 70, cost: 55, track_stock: true, stock: 20 });
const cig = await mk({ name: 'Gold Leaf pack', side: 'snooker', price: 500, cost: 460, track_stock: true, stock: 10 });

// table account: start with basic game 2 players = 100
r = await call(K, 'POST', '/api/snooker/start', { table_id: 1, game_type_id: gt['Basic game'].id, customer: 'Ali', players: 2 }); const g1 = r.j.id;
b = (await call(K, 'GET', '/api/snooker/board')).j; let acc = b.tables[0].game;
ok(acc.games.length === 1 && acc.games[0].amount === 100, 'basic game 2 players = Rs 100');
ok(!('clock' in acc) , 'no clock data needed');
// add more games on same table
await call(K, 'POST', `/api/snooker/games/${g1}/add-game`, { game_type_id: gt['Basic game'].id, players: 4 });
await call(K, 'POST', `/api/snooker/games/${g1}/add-game`, { game_type_id: gt['Basic game'].id, players: 5 });          // relief auto
await call(K, 'POST', `/api/snooker/games/${g1}/add-game`, { game_type_id: gt['50 points'].id, players: 3 });
await call(K, 'POST', `/api/snooker/games/${g1}/add-game`, { game_type_id: gt['100 points'].id, players: 5 });          // relief auto
await call(K, 'POST', `/api/snooker/games/${g1}/add-game`, { game_type_id: gt['100 points'].id, players: 6, free: 2 }); // staff set 2 free
b = (await call(K, 'GET', '/api/snooker/board')).j; acc = b.tables[0].game;
const amts = acc.games.map((x) => x.amount);
ok(amts[1] === 200, 'basic 4 players = Rs 200');
ok(amts[2] === 200 && acc.games[2].free_players === 1, 'basic 5 players: 1 free, 4 pay = Rs 200');
ok(amts[3] === 150, '50 points 3 players = Rs 150');
ok(amts[4] === 400 && acc.games[4].free_players === 1, '100 points 5 players: 1 free = Rs 400');
ok(amts[5] === 400, '100 points 6 players, 2 free set by staff = Rs 400');
ok((await call(K, 'POST', `/api/snooker/games/${g1}/add-game`, { game_type_id: gt['Basic game'].id, players: 2, free: 2 })).s === 400, 'cannot make everyone free');
// remove one game
r = await call(K, 'POST', `/api/snooker/games/${g1}/remove-game`, { line_id: acc.games[5].id }); ok(r.s === 200, 'remove a game added by mistake');
// items on account
await call(K, 'PUT', `/api/snooker/games/${g1}/items`, { items: [{ item_id: lays, qty: 2 }, { item_id: cig, qty: 1 }] });
b = (await call(K, 'GET', '/api/snooker/board')).j; acc = b.tables[0].game;
const expected = 100 + 200 + 200 + 150 + 400 + 640;
ok(acc.total === expected, `account total games + items = ${expected} → ${acc.total}`);
ok((await call(T, 'POST', `/api/snooker/games/${g1}/add-game`, { game_type_id: gt['Basic game'].id, players: 2 })).s === 403, 'tea staff cannot add games');
// bill
r = await call(K, 'POST', `/api/snooker/games/${g1}/checkout`, { payment: 'cash', client_key: 'k-acc-0001' });
ok(r.s === 200 && r.j.total === expected && r.j.lines.length === 7, `one bill for 5 games + 2 items = ${r.j.total}`);
const saleId = r.j.id;
ok((await call(K, 'POST', `/api/snooker/games/${g1}/checkout`, { payment: 'cash', client_key: 'k-acc-0001' })).j.id === saleId, 'retry does not double charge');
ok(!(await call(K, 'GET', '/api/snooker/board')).j.tables[0].game, 'table free after bill');
ok((await call(A, 'GET', '/api/admin/items')).j.items.find((i) => i.id === lays).stock === 18, 'stock down after bill');
// empty account bill refused; cancel
r = await call(K, 'POST', '/api/snooker/start', { table_id: 2, game_type_id: gt['Basic game'].id, customer: 'Zain', players: 2 }); const g2 = r.j.id;
b = (await call(K, 'GET', '/api/snooker/board')).j;
await call(K, 'POST', `/api/snooker/games/${g2}/remove-game`, { line_id: b.tables[1].game.games[0].id });
ok((await call(K, 'POST', `/api/snooker/games/${g2}/checkout`, { payment: 'cash' })).s === 400, 'cannot bill an empty table');
ok((await call(K, 'POST', `/api/snooker/games/${g2}/cancel`, { reason: 'test' })).s === 200, 'cancel table');
// tea
r = await call(T, 'POST', '/api/sales', { payment: 'online', lines: [{ item_id: tea, qty: 3 }] }); ok(r.j.total === 150, 'tea sale 3 × 50');
r = await call(T, 'GET', '/api/today'); ok(r.j.total === undefined && r.j.items[0].qty === 3, 'tea staff see quantity only');
// staff today / reports
r = await call(K, 'GET', '/api/today'); ok(r.j.total === expected && r.j.games === 5 && !('minutes' in r.j), 'snooker today: money + 5 games, no hours');
r = await call(A, 'GET', `/api/admin/report?from=${month}-01&to=${month}-31`); ok(r.s === 200 && r.j.tables[0].games === 5 && r.j.cancelled.length === 1, 'report: games per table + cancelled');
r = await call(A, 'GET', '/api/admin/dashboard'); ok(r.s === 200 && r.j.games_today === 5, 'dashboard games today');
// mistake flow
ok((await call(K, 'POST', `/api/sales/${saleId}/flag`, { note: 'one game too many' })).s === 200, 'staff flags receipt');
const rc = (await call(A, 'GET', `/api/sales/${saleId}`)).j;
r = await call(A, 'PUT', `/api/admin/sales/${saleId}`, { lines: rc.lines.filter((l) => l.name !== '50 points').map((l) => ({ line_id: l.id, qty: l.qty, ...(l.kind === 'game' ? { price: l.price } : {}) })) });
ok(r.j.total === expected - 150 && !r.j.flagged, 'admin removes a game line from receipt');
// profit
r = await call(A, 'GET', `/api/admin/profit?month=${month}`);
ok(r.j.snooker.expenses === 0 && r.j.tea.expenses === 0, 'no rent added by itself');
await call(A, 'POST', '/api/admin/expenses', { side: 'snooker', category: 'Rent', amount: 14400, month, day: `${month}-05`, note: 'Hall rent paid' });
r = await call(A, 'GET', `/api/admin/profit?month=${month}`);
ok(r.j.snooker.expenses === 14400 && r.j.snooker.expense_list.some((e) => e.category === 'Rent'), 'rent added by hand counts in profit');
ok(r.j.snooker.sales === expected - 150, 'snooker sales in profit');
// security
ok((await call(null, 'GET', '/api/admin/dashboard')).s === 401, 'no login refused');
ok((await call(K, 'GET', '/api/admin/dashboard')).s === 403, 'staff blocked from admin');
ok((await call(K, 'POST', '/api/admin/items', { name: 'x', side: 'snooker', price: 1 })).s === 403, 'staff cannot create items');
// reset
r = await call(A, 'POST', '/api/admin/reset', { confirm: 'RESET', pin: creds.admin.pin }); ok(r.s === 200, 'reset to 0');
r = await call(A, 'GET', '/api/admin/dashboard'); ok(r.j.month.all.total === 0 && r.j.games_today === 0, 'all 0 after reset');
ok((await call(A, 'GET', '/api/admin/items')).j.items.length === 3, 'items kept');
r = await call(T, 'POST', '/api/sales', { payment: 'cash', lines: [{ item_id: tea, qty: 1 }] }); ok(r.j.receipt_no === 'T-00001', 'receipt numbers restart at 1');
console.log(`\n${pass} pass, ${failN} fail`);
