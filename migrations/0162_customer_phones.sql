-- Additional phone numbers for a customer (primary number stays in customers.phone).
CREATE TABLE IF NOT EXISTS customer_phones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id INTEGER NOT NULL,
  tenant_id INTEGER,
  phone TEXT NOT NULL,
  label TEXT,
  created_by INTEGER,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (customer_id) REFERENCES customers(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_customer_phones_unique ON customer_phones(customer_id, phone);
CREATE INDEX IF NOT EXISTS idx_customer_phones_phone ON customer_phones(phone);
