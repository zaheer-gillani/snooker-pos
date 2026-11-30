// Tea tab counts tea by the day it was MADE; money received still counts on the day it comes in.
import fs from 'fs';
const c = JSON.parse(fs.readFileSync('.dev-test-logins.json'));
const B = 'http://127.0.0.1:8787';
const call = async (tok, m, p, b) => { const r = await fetch(B + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
const A = (await call(null, 'POST', '/api/login', c.admin)).j.token, T = (await call(null, 'POST', '/api/login', c.tea)).j.token;
let pass = 0, fails = 0; const ok = (x, m) => { x ? pass++ : fails++; console.log((x ? 'PASS ' : 'FAIL ') + m); };
const day = (await call(A, 'GET', '/api/day')).j;
const today = day.calendar;
const yday = new Date(Date.parse(`${today}T12:00:00Z`) - 86400000).toISOString().slice(0, 10);
const dash = async () => (await call(A, 'GET', '/api/tea/dash')).j;
const row = (d, x) => d.last30.find((r) => r.day === x) || { cups: 0, sales: 0, received: 0 };
// make sure a day is open, then switch to "yesterday" for the night session
if (day.open) await call(A, 'POST', '/api/day/close');
await call(A, 'POST', '/api/day/open', { date: yday });
let d = await dash(); const y0 = d.today.made;
const tab = (await call(A, 'POST', '/api/tea/pending', { name: 'Band baja', qty: 10 })).j.id;
await call(T, 'PUT', `/api/tea/pending/${tab}`, { qty: 16 });
await call(A, 'POST', '/api/tea/cups', { qty: 3, payment: 'cash', client_key: 'k-made-cups-01' });
d = await dash();
ok(d.today.made.pending === y0.pending + 16 && d.today.made.sold === y0.sold + 3, 'yesterday: 16 pending written + 3 sold');
ok(d.today.made.cups === y0.cups + 19 && d.today.made.worth === y0.worth + 19 * 80, 'yesterday made 19 more cups, worth 1,520');
const mix = (await call(A, 'POST', '/api/tea/pending', { name: 'Mix darzi', qty: 2 })).j.id;   // 2 cups made yesterday
const yRecv = d.today.sales;
await call(A, 'POST', '/api/day/close');
await call(A, 'POST', '/api/day/open', { date: today });
d = await dash(); const t0 = d.today;
const r = await call(A, 'POST', `/api/tea/pending/${tab}/receive`, { payment: 'cash', client_key: 'k-made-recv-01' });
ok(r.j.total === 1280, 'Band baja pays Rs 1,280 today');
d = await dash();
ok(d.today.sales === t0.sales + 1280 && d.today.pending_paid >= 1280, 'money received TODAY +1,280 (goes to total P/L)');
ok(d.today.made.cups === t0.made.cups && d.today.made.worth === t0.made.worth, 'tea made TODAY unchanged (made yesterday)');
ok(d.today.sale_today === t0.sale_today, 'today\'s tea sale does NOT include the 1,280 (bill made yesterday)');
ok(d.today.earlier_paid.total === t0.earlier_paid.total + 1280 && d.today.earlier_paid.bills.some((b) => b.name === 'Band baja' && b.cups === 16 && b.made_day === yday), 'shown apart as an earlier pending bill (16 cups, yesterday)');
ok(d.today.sale_cash === t0.sale_cash, 'today\'s tea cash unchanged too');
await call(A, 'POST', '/api/rename', { what: 'sale', id: r.j.id, name: 'Band baja party' });
const dr = await dash();
ok(dr.today.sale_today === d.today.sale_today && dr.today.earlier_paid.bills.some((b) => b.name === 'Band baja party' && b.cups === 16), 'renamed after paying: still shown apart, not in today\'s sale');
ok(row(d, yday).cups >= 19 && row(d, yday).received === yRecv, '30-day list: the 16 cups stay on yesterday');
// a bill with cups from yesterday AND today: payments take the oldest cups first
let d1 = await dash();
await call(A, 'PUT', `/api/tea/pending/${mix}`, { qty: 4 });                                    // +2 made today
await call(A, 'POST', `/api/tea/pending/${mix}/receive`, { payment: 'cash', qty: 2, client_key: 'k-mix-recv-01' });
let d2 = await dash();
ok(d2.today.sale_today === d1.today.sale_today && d2.today.earlier_paid.bills.some((b) => b.name === 'Mix darzi' && b.cups === 2 && b.made_day === yday), 'mixed bill: first 2 cups paid are yesterday\'s');
await call(A, 'PUT', `/api/tea/pending/${mix}`, { qty: 1 });                                    // 1 removed by mistake
await call(A, 'POST', `/api/tea/pending/${mix}/receive`, { payment: 'cash', client_key: 'k-mix-recv-02' });
let d3 = await dash();
ok(d3.today.sale_today === d2.today.sale_today + 80 && d3.today.earlier_paid.total === d2.today.earlier_paid.total, 'mixed bill: last cup was made today, so it IS in today\'s tea sale');
const m = (await call(A, 'GET', `/api/admin/report?from=${today}&to=${today}`)).j.totals.tea.total;
ok(m >= 1280, 'total sales today include the 1,280 received');
// milk check
ok(d.milk.kg === 12 && d.milk.cups_per_kg === 8 && d.milk.expected === 96, 'milk check default: 12 kg × 8 = 96 cups');
await call(A, 'PUT', '/api/tea/milk', { kg: 10, cups_per_kg: 9 });
d = await dash(); ok(d.milk.expected === 90, 'milk check can be changed (10 × 9 = 90)');
ok((await call(T, 'PUT', '/api/tea/milk', { kg: 1, cups_per_kg: 1 })).s === 403, 'only admin changes the milk check');
await call(A, 'PUT', '/api/tea/milk', { kg: 12, cups_per_kg: 8 });
console.log(`\n${pass} pass, ${fails} fail`);
