// His rule (23 Oct): bills made yesterday and paid today are NOT today's sales — shown apart, in cash in hand,
// in the Profit tab — and yesterday's tea profit/loss goes up when its cups are paid.
import fs from 'fs';
const c = JSON.parse(fs.readFileSync('.dev-test-logins.json'));
const B = 'http://127.0.0.1:8787';
const call = async (tok, m, p, b) => { const r = await fetch(B + p, { method: m, headers: { 'content-type': 'application/json', ...(tok ? { authorization: 'Bearer ' + tok } : {}) }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
const A = (await call(null, 'POST', '/api/login', c.admin)).j.token, K = (await call(null, 'POST', '/api/login', c.snooker)).j.token;
let pass = 0, fails = 0; const ok = (x, m) => { x ? pass++ : fails++; console.log((x ? 'PASS ' : 'FAIL ') + m); };
const day = (await call(A, 'GET', '/api/day')).j;
const today = day.calendar;
const yday = new Date(Date.parse(`${today}T12:00:00Z`) - 86400000).toISOString().slice(0, 10);
const home = async () => (await call(A, 'GET', '/api/admin/dashboard')).j;
const tea = async () => (await call(A, 'GET', '/api/tea/dash')).j;
const profit = async () => (await call(A, 'GET', `/api/admin/profit?month=${today.slice(0, 7)}`)).j.all.profit;
const row = (t, d) => t.last30.find((r) => r.day === d) || { collected: 0, unpaid: 0, profit: 0 };

// yesterday: 3 tea cups on a pending bill + a snooker pending bill of Rs 300
if (day.open) await call(A, 'POST', '/api/day/close');
await call(A, 'POST', '/api/day/open', { date: yday });
const tab = (await call(A, 'POST', '/api/tea/pending', { name: 'Split Tea', qty: 3 })).j.id;
const pend = (await call(K, 'POST', '/api/owed/add', { kind: 'pending', name: 'Split Snooker', amount: 300, client_key: 'k-split-0001' })).j.id;
const dola = (await call(A, 'POST', '/api/tea/pending', { name: 'Dola wala', qty: 3 })).j.id;   // 3 cups made yesterday
let t = await tea();
const y0 = row(t, yday);
await call(A, 'POST', '/api/day/close');

// today
await call(A, 'POST', '/api/day/open', { date: today });
const h0 = await home(); const t0 = await tea(); const p0 = await profit();
ok(row(t0, yday).unpaid >= 240, 'before paying: yesterday shows Rs 240+ of tea not paid yet');
await call(A, 'POST', `/api/tea/pending/${tab}/receive`, { payment: 'cash', client_key: 'k-split-0002' });
await call(K, 'POST', '/api/owed/receive', { ids: [pend], amount: 300, payment: 'cash', client_key: 'k-split-0003' });
await call(A, 'POST', '/api/tea/cups', { qty: 1, payment: 'cash', client_key: 'k-split-0004' });   // a normal sale today
const h1 = await home(); const t1 = await tea(); const p1 = await profit();

ok(h1.sales_today.all.total === h0.sales_today.all.total + 80, "today's sales +80 only (the new cup)");
ok(h1.older.all.total === h0.older.all.total + 540 && h1.older.bills.some((b) => b.name === 'Split Snooker' && b.made_day === yday)
  && h1.older.bills.some((b) => b.name === 'Split Tea' && b.cups === 3), 'older bills paid today +540, listed with yesterday as made day');
ok(h1.in_hand.cash === h0.in_hand.cash + 620, 'cash in hand +620 (everything received today)');
ok(h1.sales_today.snooker.total === h0.sales_today.snooker.total && h1.older.snooker.total === h0.older.snooker.total + 300, 'snooker: old pending not in today\'s sales');
ok(t1.today.sale_today === t0.today.sale_today + 80 && t1.today.earlier_paid.total === t0.today.earlier_paid.total + 240, 'tea tab: today\'s sale +80, older +240');
ok(t1.today.sale_today === t1.today.collected, "tea: today's sale = collected for today's tea");
ok(row(t1, yday).collected === row(t0, yday).collected + 240 && row(t1, yday).unpaid === row(t0, yday).unpaid - 240
  && row(t1, yday).profit === row(t0, yday).profit + 240, "yesterday's tea: collected +240, unpaid −240, P/L +240");
ok(t1.today.profit === t0.today.profit + 80, "today's tea P/L +80 only");
ok(p1 === p0 + 620, 'Profit tab month +620 (all money received)');

// a tea payment whose receipt is deleted goes back to unpaid on its made day
const r = await call(A, 'POST', `/api/tea/pending`, { name: 'Split Del', qty: 2 });
const pay = await call(A, 'POST', `/api/tea/pending/${r.j.id}/receive`, { payment: 'cash', client_key: 'k-split-0005' });
const t2 = await tea();
await call(A, 'POST', `/api/admin/sales/${pay.j.id}/delete`, { reason: 'test' });
const t3 = await tea();
ok(row(t3, today).collected === row(t2, today).collected - 160 && row(t3, today).unpaid === row(t2, today).unpaid + 160, 'deleted payment: today collected −160, unpaid +160');
// Dola wala: 3 cups yesterday + 2 more today on the same bill, all 5 paid today in one go
const hA = await home(); const tA = await tea();
await call(A, 'PUT', `/api/tea/pending/${dola}`, { qty: 5 });
const tB = await tea();
ok(tB.today.made.pending === tA.today.made.pending + 2, 'Dola wala: the 2 new cups count as made TODAY');
await call(A, 'POST', `/api/tea/pending/${dola}/receive`, { payment: 'cash', client_key: 'k-split-0006' });
const hC = await home(); const tC = await tea();
ok(tC.today.sale_today === tB.today.sale_today + 160, "Dola wala paid: today's tea sale +160 (today's 2 cups)");
ok(tC.today.earlier_paid.bills.some((b) => b.name === 'Dola wala' && b.cups === 3 && b.made_day === yday) && tC.today.earlier_paid.total === tB.today.earlier_paid.total + 240,
  "Dola wala paid: yesterday's 3 cups (Rs 240) shown apart as an older bill");
ok(row(tC, yday).collected === row(tB, yday).collected + 240 && row(tC, today).collected === row(tB, today).collected + 160, 'money split: yesterday Got +240, today Got +160');
ok(row(tC, yday).unpaid === row(tB, yday).unpaid - 240 && row(tC, today).unpaid === row(tB, today).unpaid - 160, 'unpaid: yesterday −240, today −160');
ok(hC.sales_today.tea.total === hA.sales_today.tea.total + 160 && hC.older.tea.total === hA.older.tea.total + 240 && hC.in_hand.cash === hA.in_hand.cash + 400,
  "Home: today's sales +160, older bills +240, cash in hand +400");
console.log(`\n${pass} pass, ${fails} fail`);
