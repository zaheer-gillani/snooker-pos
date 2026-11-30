-- Snooker & Tea Club — database
-- Safe to run more than once: every table uses IF NOT EXISTS and seed rows use
-- INSERT OR IGNORE, so an update never wipes data.

-- ── People ──────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  username    TEXT NOT NULL UNIQUE COLLATE NOCASE,
  role        TEXT NOT NULL CHECK (role IN ('admin','tea','snooker')),
  pin_hash    TEXT NOT NULL,
  pin_salt    TEXT NOT NULL,
  active      INTEGER NOT NULL DEFAULT 1,
  fails       INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- ── What we sell ────────────────────────────────────────────────────────
-- kind 'sale'  = shows on a counter (tea counter or snooker counter)
-- kind 'stock' = raw stock only (milk, sugar, tea leaves) — never sold directly
-- cost = what ONE unit costs you (e.g. cost of one cup) — used for profit
CREATE TABLE IF NOT EXISTS items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  side        TEXT NOT NULL CHECK (side IN ('tea','snooker')),
  kind        TEXT NOT NULL DEFAULT 'sale' CHECK (kind IN ('sale','stock')),
  price       REAL NOT NULL DEFAULT 0,
  cost        REAL NOT NULL DEFAULT 0,
  unit        TEXT NOT NULL DEFAULT 'pc',
  track_stock INTEGER NOT NULL DEFAULT 0,
  stock       REAL NOT NULL DEFAULT 0,
  low_alert   REAL NOT NULL DEFAULT 0,
  active      INTEGER NOT NULL DEFAULT 1,
  sort        INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL DEFAULT 0
);

-- mode: 'fixed' = price per game for the whole table
--       'per_person' = price per player per game
--       'per_minute' = price per minute for the whole table
CREATE TABLE IF NOT EXISTS game_types (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  name    TEXT NOT NULL,
  mode    TEXT NOT NULL CHECK (mode IN ('fixed','per_person','per_minute')),
  price   REAL NOT NULL,
  active  INTEGER NOT NULL DEFAULT 1,
  sort    INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS snooker_tables (
  id      INTEGER PRIMARY KEY,
  name    TEXT NOT NULL,
  active  INTEGER NOT NULL DEFAULT 1
);

-- One row per game started on a table.
CREATE TABLE IF NOT EXISTS table_games (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  table_id     INTEGER NOT NULL,
  game_type_id INTEGER NOT NULL,
  game_name    TEXT NOT NULL,
  mode         TEXT NOT NULL,
  rate         REAL NOT NULL,
  customer     TEXT NOT NULL DEFAULT '',
  players      INTEGER NOT NULL DEFAULT 2,
  started_at   INTEGER NOT NULL,
  ended_at     INTEGER,
  minutes      INTEGER NOT NULL DEFAULT 0,
  status       TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running','done','cancelled')),
  staff_id     INTEGER NOT NULL,
  sale_id      INTEGER,
  day          TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_games_status ON table_games(status);
CREATE INDEX IF NOT EXISTS idx_games_day ON table_games(day);

-- Cigarettes, drinks, snacks bought while a table is playing. They go on that
-- table's bill when it is paid.
CREATE TABLE IF NOT EXISTS game_items (
  game_id   INTEGER NOT NULL,
  item_id   INTEGER NOT NULL,
  qty       INTEGER NOT NULL,
  PRIMARY KEY (game_id, item_id)
);

-- Every game played on a table account. Per-player games charge (players − free).
CREATE TABLE IF NOT EXISTS account_games (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id       INTEGER NOT NULL,
  game_type_id  INTEGER NOT NULL,
  name          TEXT NOT NULL,
  mode          TEXT NOT NULL,
  rate          REAL NOT NULL,
  players       INTEGER NOT NULL,
  free_players  INTEGER NOT NULL DEFAULT 0,
  paying        INTEGER NOT NULL,
  amount        REAL NOT NULL,
  staff_id      INTEGER NOT NULL,
  added_at      INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_account_games ON account_games(game_id);

-- A single (e.g. one cigarette) whose stock comes out of a pack: selling one takes 1/per_parent of the pack.
CREATE TABLE IF NOT EXISTS item_links (
  item_id     INTEGER PRIMARY KEY,
  parent_id   INTEGER NOT NULL,
  per_parent  INTEGER NOT NULL
);

-- Open day / Close day. Every sale belongs to the open day's date, whatever the clock says.
CREATE TABLE IF NOT EXISTS business_days (
  day        TEXT PRIMARY KEY,     -- YYYY-MM-DD the day counts as
  opened_at  INTEGER NOT NULL,
  opened_by  INTEGER NOT NULL,
  closed_at  INTEGER,
  closed_by  INTEGER
);

-- Tea counter: pending tabs (cups sent to someone, paid later) and the daily cost list.
CREATE TABLE IF NOT EXISTS tea_tabs (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  qty         INTEGER NOT NULL DEFAULT 0,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','paid','cancelled')),
  day         TEXT NOT NULL,          -- the day it was opened
  created_at  INTEGER NOT NULL,
  created_by  INTEGER NOT NULL,
  sale_id     INTEGER,
  paid_at     INTEGER
);
CREATE INDEX IF NOT EXISTS idx_tea_tabs ON tea_tabs(status);
INSERT OR IGNORE INTO settings (key, value) VALUES ('tea_daily_costs',
  '[{"name":"Milk","qty":10,"unit":"kg","price":220},{"name":"Condensed milk","qty":4,"unit":"can","price":299},{"name":"Labour","qty":1,"unit":"day","price":1400}]');

-- Actions that write no receipt of their own (e.g. a discount) remember their key here,
-- so a phone that retries after a bad signal does not do them twice.
CREATE TABLE IF NOT EXISTS done_keys (
  key  TEXT PRIMARY KEY,
  at   INTEGER NOT NULL
);

-- Tea pending cups written, with the business day they were made (for the Tea tab's
-- "tea made today" and the milk check). Older days are read from the activity log.
CREATE TABLE IF NOT EXISTS tea_made_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  tab_id      INTEGER NOT NULL,
  day         TEXT NOT NULL,
  qty         INTEGER NOT NULL,          -- + cups written, − cups removed by mistake
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tea_made_day ON tea_made_log(day);

-- Corrections to "tea made" by hand (admin, 28 Oct): + cups made but not written, − cups written by mistake.
-- Cup count only (milk check) — no money, not sales.
CREATE TABLE IF NOT EXISTS tea_adjust (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  day         TEXT NOT NULL,
  qty         INTEGER NOT NULL,
  reason      TEXT NOT NULL DEFAULT '',
  created_by  INTEGER NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tea_adjust_day ON tea_adjust(day);

-- ── Money in ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS sales (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  receipt_no  TEXT NOT NULL,
  side        TEXT NOT NULL CHECK (side IN ('tea','snooker')),
  staff_id    INTEGER NOT NULL,
  customer    TEXT NOT NULL DEFAULT '',
  payment     TEXT NOT NULL CHECK (payment IN ('cash','online','udhaar')),
  total       REAL NOT NULL,
  cost_total  REAL NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL,
  day         TEXT NOT NULL,
  status      TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok','deleted','udhaar')),
  flagged     INTEGER NOT NULL DEFAULT 0,
  flag_note   TEXT NOT NULL DEFAULT '',
  flag_at     INTEGER,
  edited      INTEGER NOT NULL DEFAULT 0,
  client_key  TEXT UNIQUE,
  udhaar      INTEGER NOT NULL DEFAULT 0,   -- 1 = this bill was given on udhaar
  sale_day    TEXT,                         -- the day the bill was made (day = the day the money came in)
  paid_at     INTEGER,
  paid_by     INTEGER,
  paid_amount REAL NOT NULL DEFAULT 0,    -- part payments received so far on an owed bill
  pay_for     INTEGER,                    -- on a payment receipt: the owed bill it pays towards
  removed_amount REAL NOT NULL DEFAULT 0  -- forgiven on an owed bill (discount) — never counted as sales
);
CREATE INDEX IF NOT EXISTS idx_sales_day ON sales(day, side);
CREATE INDEX IF NOT EXISTS idx_sales_status ON sales(status);
CREATE INDEX IF NOT EXISTS idx_sales_flag ON sales(flagged);

-- kind 'item' = something from the counter, 'game' = a snooker game
CREATE TABLE IF NOT EXISTS sale_lines (
  id        INTEGER PRIMARY KEY AUTOINCREMENT,
  sale_id   INTEGER NOT NULL,
  kind      TEXT NOT NULL CHECK (kind IN ('item','game')),
  item_id   INTEGER,
  game_id   INTEGER,
  name      TEXT NOT NULL,
  detail    TEXT NOT NULL DEFAULT '',
  qty       REAL NOT NULL,
  price     REAL NOT NULL,
  cost      REAL NOT NULL DEFAULT 0,
  amount    REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lines_sale ON sale_lines(sale_id);

-- ── Money out ───────────────────────────────────────────────────────────
-- Monthly bills: electricity, gas, salaries, repairs …
CREATE TABLE IF NOT EXISTS expenses (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  side        TEXT NOT NULL CHECK (side IN ('tea','snooker')),
  category    TEXT NOT NULL,
  amount      REAL NOT NULL,
  note        TEXT NOT NULL DEFAULT '',
  month       TEXT NOT NULL,          -- YYYY-MM the bill belongs to
  day         TEXT NOT NULL,          -- date it was paid
  fixed_id    INTEGER,                -- set when the row is a monthly rent entry
  created_by  INTEGER NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_exp_month ON expenses(month);
CREATE UNIQUE INDEX IF NOT EXISTS idx_exp_fixed ON expenses(fixed_id, month) WHERE fixed_id IS NOT NULL;

-- Fixed every month (rent). Counted automatically in profit.
CREATE TABLE IF NOT EXISTS fixed_costs (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  side    TEXT NOT NULL CHECK (side IN ('tea','snooker')),
  name    TEXT NOT NULL,
  amount  REAL NOT NULL,
  active  INTEGER NOT NULL DEFAULT 1
);

-- Stock in / out. qty > 0 = bought or added, qty < 0 = used or sold.
CREATE TABLE IF NOT EXISTS stock_moves (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id     INTEGER NOT NULL,
  qty         REAL NOT NULL,
  total_cost  REAL NOT NULL DEFAULT 0,
  kind        TEXT NOT NULL CHECK (kind IN ('purchase','used','sale','adjust')),
  note        TEXT NOT NULL DEFAULT '',
  sale_id     INTEGER,
  user_id     INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  day         TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_moves_item ON stock_moves(item_id);
CREATE INDEX IF NOT EXISTS idx_moves_day ON stock_moves(day);

-- Every admin change and every staff cancel is written here.
-- A pending person back on a table: their old pending bills ride on that table's account
-- and are paid with it at the end ("same bill continues").
CREATE TABLE IF NOT EXISTS table_carry (
  game_id  INTEGER NOT NULL,
  sale_id  INTEGER NOT NULL,
  PRIMARY KEY (game_id, sale_id)
);

-- Club defaulters: a memory list, NOT sales. Banned from playing until cleared.
-- Money received from them counts in total profit (Profit tab), never in daily sales.
CREATE TABLE IF NOT EXISTS defaulters (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  amount      REAL NOT NULL,
  paid        REAL NOT NULL DEFAULT 0,
  note        TEXT NOT NULL DEFAULT '',
  status      TEXT NOT NULL DEFAULT 'open',      -- open · cleared · deleted
  created_at  INTEGER NOT NULL,
  created_by  INTEGER NOT NULL,
  cleared_at  INTEGER
);
CREATE TABLE IF NOT EXISTS defaulter_payments (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  defaulter_id INTEGER NOT NULL,
  amount       REAL NOT NULL,
  payment      TEXT NOT NULL,
  day          TEXT NOT NULL,
  client_key   TEXT UNIQUE,
  created_at   INTEGER NOT NULL,
  created_by   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_defaulter_pay_day ON defaulter_payments(day);

CREATE TABLE IF NOT EXISTS audit (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id     INTEGER NOT NULL,
  action      TEXT NOT NULL,
  entity      TEXT NOT NULL,
  entity_id   INTEGER,
  detail      TEXT NOT NULL DEFAULT '',
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_time ON audit(created_at);
-- Speed + free-plan reads (29 Oct): screens look these up by bill / day without reading everything.
CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit(entity, entity_id);
CREATE INDEX IF NOT EXISTS idx_sales_side_day ON sales(side, day);
CREATE INDEX IF NOT EXISTS idx_sales_side_saleday ON sales(side, sale_day);
CREATE INDEX IF NOT EXISTS idx_sales_saleday ON sales(sale_day);
CREATE INDEX IF NOT EXISTS idx_tea_made_tab ON tea_made_log(tab_id);
CREATE INDEX IF NOT EXISTS idx_tea_made_time ON tea_made_log(created_at);

-- ── Starting data ───────────────────────────────────────────────────────
INSERT OR IGNORE INTO settings (key, value) VALUES ('business_name', 'Snooker & Tea Club');
INSERT OR IGNORE INTO settings (key, value) VALUES ('business_place', 'Dullanwal');
INSERT OR IGNORE INTO settings (key, value) VALUES ('receipt_seq', '0');
INSERT OR IGNORE INTO settings (key, value) VALUES ('seeded', '0');

INSERT OR IGNORE INTO snooker_tables (id, name) VALUES (1, 'Table 1');
INSERT OR IGNORE INTO snooker_tables (id, name) VALUES (2, 'Table 2');
INSERT OR IGNORE INTO snooker_tables (id, name) VALUES (3, 'Table 3');
