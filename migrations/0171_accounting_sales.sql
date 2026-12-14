-- Sales entries the accountant reviews. A completed customer gets a draft; nothing counts until accepted.
CREATE TABLE IF NOT EXISTS acc_sales (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL,
  customer_id INTEGER NOT NULL,
  contract_id INTEGER,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','accepted','declined')),
  entry_date TEXT NOT NULL,
  -- Money received, VAT included.
  amount REAL NOT NULL DEFAULT 0,
  account_id INTEGER,
  -- Who shares the commission, with the rates kept on the entry.
  employee_id INTEGER,
  pct REAL NOT NULL DEFAULT 0,
  supervisor_id INTEGER,
  supervision_pct REAL NOT NULL DEFAULT 0,
  officer_id INTEGER,
  officer_pct REAL,
  collab_id INTEGER,
  collab_pct REAL,
  notes TEXT NOT NULL DEFAULT '',
  -- 1 when created from a customer's completion.
  auto INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER
);
CREATE INDEX IF NOT EXISTS idx_acc_sales_tenant ON acc_sales(tenant_id, status, entry_date);
CREATE UNIQUE INDEX IF NOT EXISTS idx_acc_sales_auto ON acc_sales(tenant_id, customer_id) WHERE auto = 1;

-- A refund is an expense tied to its entry.
ALTER TABLE acc_entries ADD COLUMN sale_id INTEGER;

CREATE TABLE IF NOT EXISTS acc_sale_payouts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL,
  sale_id INTEGER NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('employee','supervisor','officer','collab')),
  employee_id INTEGER NOT NULL,
  amount REAL NOT NULL,
  paid_date TEXT NOT NULL,
  salary_id INTEGER NOT NULL,
  -- What had been paid on this share before. Unique, so two requests cannot pay the same money.
  previous REAL NOT NULL,
  UNIQUE (tenant_id, sale_id, role, previous)
);
