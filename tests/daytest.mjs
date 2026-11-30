import fs from 'fs';
const c = JSON.parse(fs.readFileSync('.dev-test-logins.json'));
const B = 'http://127.0.0.1:8787';
const call = async (tok, m, p, b) => { const r = await fetch(B + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
const A = (await call(null, 'POST', '/api/login', c.admin)).j.token, K = (await call(null, 'POST', '/api/login', c.snooker)).j.token, T = (await call(null, 'POST', '/api/login', c.tea)).j.token;
let pass = 0, fails = 0; const ok = (x, m) => { x ? pass++ : fails++; console.log((x ? 'PASS ' : 'FAIL ') + m); };
const today = new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
const yesterday = new Date(Date.now() + 5 * 3600e3 - 86400e3).toISOString().slice(0, 10);
const tomorrow = new Date(Date.now() + 5 * 3600e3 + 86400e3).toISOString().slice(0, 10);
const item = (await call(A, 'GET', '/api/admin/items')).j.items.find((i) => i.side === 'tea' && i.kind === 'sale' && i.active);
const sell = (tok) => call(tok, 'POST', '/api/sales', { side: 'tea', payment: 'cash', lines: [{ item_id: item.id, qty: 1 }] });
let d = (await call(K, 'GET', '/api/day')).j;
ok(d.open?.day === today, 'a day is open (from the main test)');
ok((await call(A, 'POST', '/api/day/open', {})).s === 409, 'cannot open a second day while one is open');
// table running blocks closing
const gt = (await call(K, 'GET', '/api/snooker/board')).j.game_types[0].id;
const g = (await call(K, 'POST', '/api/snooker/start', { table_id: 1, game_type_id: gt, customer: 'Night', players: 2 })).j.id;
let r = await call(K, 'POST', '/api/day/close'); ok(r.s === 409 && /still playing/.test(r.j.error), 'cannot close while a table is playing');
r = await call(T, 'GET', '/api/day/summary'); ok(r.j.total === undefined && r.j.tea.total === undefined, 'tea staff close summary has no money');
r = await call(K, 'GET', '/api/day/summary'); ok(typeof r.j.total === 'number' && r.j.playing === 1, 'snooker staff see money + playing tables');
await call(K, 'POST', `/api/snooker/games/${g}/checkout`, { payment: 'cash', client_key: 'k-day-1' });
r = await call(K, 'POST', '/api/day/close'); ok(r.s === 200 && !r.j.open && r.j.last.day === today, 'close the day');
ok((await sell(T)).s === 409, 'no sales while the day is closed');
ok((await call(K, 'POST', '/api/snooker/start', { table_id: 1, game_type_id: gt, customer: 'X', players: 2 })).s === 409, 'no new table while closed');
r = await call(T, 'GET', '/api/today'); ok(r.s === 200 && r.j.day === today, 'staff Today still shows the last day after closing');
// after-midnight case: the night session is opened as "yesterday" — sales go to that date whatever the clock says
ok((await call(A, 'POST', '/api/day/open', { date: tomorrow })).s === 400, 'cannot open a future day');
r = await call(A, 'POST', '/api/day/open', { date: yesterday }); ok(r.s === 200 && r.j.open.day === yesterday, 'open yesterday (late night session)');
r = await sell(T); ok(r.j.day === yesterday, `sale counts for the open day (${yesterday}), not the clock (${today})`);
const late = r.j.id;
r = await call(T, 'GET', '/api/today'); ok(r.j.day === yesterday && r.j.receipts.some((x) => x.id === late), 'Today screen follows the open day');
await call(K, 'POST', '/api/day/close');
// reopen a closed day
r = await call(A, 'POST', '/api/day/open', { date: today }); ok(r.s === 200 && r.j.open.day === today, 'open a closed day again');
r = await sell(T); ok(r.j.day === today, 'sale goes to the reopened day');
r = await call(A, 'GET', '/api/admin/audit'); const acts = r.j.audit.map((x) => x.action);
ok(acts.includes('open_day') && acts.includes('close_day') && acts.includes('reopen_day'), 'open / close / reopen are in the activity log');
r = await call(A, 'GET', `/api/admin/report?from=${yesterday}&to=${yesterday}`); ok(r.j.totals.tea.receipts === 1, 'reports put the late sale on the open day');
console.log(`\n${pass} pass, ${fails} fail`);
