-- One-time: amounts forgiven (discount) on udhaar / pending bills. Not money received.
ALTER TABLE sales ADD COLUMN removed_amount REAL NOT NULL DEFAULT 0;
