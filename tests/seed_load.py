# Builds LIVE-SIZED test data for measuring database reads (LOCAL copy only — never run on live).
# 28 past days at the real club's pace (late Oct 2026): ~60 snooker bills, ~25 tea counter sales,
# ~20 tea pending bills (written, sometimes more cups added, paid), some udhaar/pending, and the
# activity-log rows each of those writes. Output: SQL for `wrangler d1 execute --local --file`.
#   python3 tests/seed_load.py > /tmp/seed.sql
import datetime, random, sys
random.seed(7)
today = datetime.date.today()
DAYS = 28
out = []
q = lambda v: "'" + str(v).replace("'", "''") + "'"
TEA = "(SELECT id FROM items WHERE side = 'tea' AND lower(name) = 'tea' LIMIT 1)"
rid = 100000
for back in range(DAYS + 1, 1, -1):          # stop 2 days ago: the tests use today and yesterday
    d = today - datetime.timedelta(days=back)
    day = d.isoformat()
    t0 = int(datetime.datetime(d.year, d.month, d.day, 9, 0).timestamp() * 1000)   # 14:00 PKT
    out.append(f"INSERT OR IGNORE INTO business_days (day, opened_at, opened_by, closed_at, closed_by) VALUES ({q(day)}, {t0}, 1, {t0 + 11*3600000}, 1);")
    t = t0
    def sale(side, total, payment='cash', status='ok', udh=0, lines=(), cust=''):
        global rid, t
        rid += 1; t += random.randint(60000, 400000)
        out.append(f"INSERT INTO sales (receipt_no, side, staff_id, customer, payment, total, cost_total, created_at, day, status, udhaar, sale_day, client_key) "
                   f"VALUES ('L-{rid}', {q(side)}, 1, {q(cust)}, {q(payment)}, {total}, 0, {t}, {q(day)}, {q(status)}, {udh}, {q(day)}, 'seed-{rid}');")
        for (kind, item, name, detail, qty, price) in lines:
            out.append(f"INSERT INTO sale_lines (sale_id, kind, item_id, name, detail, qty, price, cost, amount) VALUES "
                       f"((SELECT id FROM sales WHERE client_key = 'seed-{rid}'), {q(kind)}, {item}, {q(name)}, {q(detail)}, {qty}, {price}, 0, {qty*price});")
        out.append(f"INSERT INTO audit (user_id, action, entity, entity_id, detail, created_at) VALUES (1, 'sale', 'sale', NULL, 'seed L-{rid}', {t});")
    for _ in range(60):                       # snooker bills: a game + an item
        sale('snooker', 150, random.choice(['cash'] * 9 + ['online']),
             lines=[('game', 'NULL', 'Basic game', 'Table 1 · 3 players', 3, 50)])
    for _ in range(6):                        # pending / udhaar snooker bills
        sale('snooker', 200, 'udhaar', 'udhaar', random.choice([1, 2]), [('game', 'NULL', '50 points', 'Table 2', 2, 100)], 'Seed Person')
    for _ in range(25):                       # tea counter
        n = random.randint(1, 3)
        sale('tea', 80 * n, 'cash', lines=[('item', TEA, 'Tea', '', n, 80)])
    for k in range(20):                       # tea pending bills: written, maybe +cups, paid
        t += 200000
        name = f'Seed Tab {back}-{k}'
        out.append(f"INSERT INTO tea_tabs (name, qty, status, day, created_at, created_by) VALUES ({q(name)}, 2, 'paid', {q(day)}, {t}, 1);")
        tab = f"(SELECT id FROM tea_tabs WHERE name = {q(name)})"
        out.append(f"INSERT INTO tea_made_log (tab_id, day, qty, created_at) VALUES ({tab}, {q(day)}, 2, {t});")
        out.append(f"INSERT INTO audit (user_id, action, entity, entity_id, detail, created_at) VALUES (1, 'tea_pending', 'tea_tab', {tab}, {q(name + ': 2 cups pending')}, {t});")
        if k % 3 == 0:
            t += 60000
            out.append(f"INSERT INTO tea_made_log (tab_id, day, qty, created_at) VALUES ({tab}, {q(day)}, 1, {t});")
            out.append(f"INSERT INTO audit (user_id, action, entity, entity_id, detail, created_at) VALUES (1, 'tea_pending', 'tea_tab', {tab}, {q(name + ': 2 → 3 cups')}, {t});")
        cups = 3 if k % 3 == 0 else 2
        sale('tea', 80 * cups, 'cash', lines=[('item', TEA, 'Tea', f'Pending bill · {name}', cups, 80)], cust=name)
        out.append(f"INSERT INTO audit (user_id, action, entity, entity_id, detail, created_at) VALUES (1, 'tea_received', 'tea_tab', {tab}, "
                   f"{q(f'{name}: {cups} of {cups} cups · Rs {80*cups} received cash · bill closed')}, {t + 5});")
    for _ in range(40):                       # other activity rows (open/close, edits, table moves …)
        t += 10000
        out.append(f"INSERT INTO audit (user_id, action, entity, entity_id, detail, created_at) VALUES (1, 'add_game', 'game', NULL, 'seed', {t});")
print('\n'.join(out))
