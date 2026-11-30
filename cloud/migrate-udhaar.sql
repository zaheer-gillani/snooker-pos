-- One-time change on the live database (run once, before deploying the udhaar version).
-- The old sales table only allowed payment cash/online. SQLite cannot change that rule in place,
-- so the table is rebuilt with the same rows and ids, plus the udhaar columns.
CREATE TABLE sales_new (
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
  udhaar      INTEGER NOT NULL DEFAULT 0,
  sale_day    TEXT,
  paid_at     INTEGER,
  paid_by     INTEGER
);
INSERT INTO sales_new (id, receipt_no, side, staff_id, customer, payment, total, cost_total, created_at, day, status,
                       flagged, flag_note, flag_at, edited, client_key, sale_day)
  SELECT id, receipt_no, side, staff_id, customer, payment, total, cost_total, created_at, day, status,
         flagged, flag_note, flag_at, edited, client_key, day FROM sales;
DROP TABLE sales;
ALTER TABLE sales_new RENAME TO sales;
CREATE INDEX IF NOT EXISTS idx_sales_day ON sales(day, side);
CREATE INDEX IF NOT EXISTS idx_sales_flag ON sales(flagged);
CREATE INDEX IF NOT EXISTS idx_sales_status ON sales(status);
