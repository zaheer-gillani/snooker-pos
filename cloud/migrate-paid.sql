-- One-time: part payments for udhaar and pending bills.
-- paid_amount = how much of an owed bill has been paid so far.
-- pay_for     = on a payment receipt, the owed bill it pays towards.
ALTER TABLE sales ADD COLUMN paid_amount REAL NOT NULL DEFAULT 0;
ALTER TABLE sales ADD COLUMN pay_for INTEGER;
