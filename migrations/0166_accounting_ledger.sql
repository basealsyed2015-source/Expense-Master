-- Accounting tables. Customers, contracts, receipts, employees and salaries stay where the system
-- already keeps them; these tables only hold what the system does not record.
CREATE TABLE IF NOT EXISTS acc_settings (
  tenant_id INTEGER PRIMARY KEY,
  employee_pct REAL NOT NULL DEFAULT 10,
  officer_pct REAL NOT NULL DEFAULT 1,
  officer_employee_id INTEGER,
  vat_pct REAL NOT NULL DEFAULT 15,
  -- Commissions accrue on money received from this date, so old receipts are not paid out again.
  start_date TEXT NOT NULL,
  -- 'YYYY-MM': nothing dated in this month or earlier may change.
  locked_through TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS acc_accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  opening_balance REAL NOT NULL DEFAULT 0,
  UNIQUE (tenant_id, name)
);

CREATE TABLE IF NOT EXISTS acc_entries (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL,
  account_id INTEGER NOT NULL,
  entry_date TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('expense','income','advance','transfer_in','transfer_out')),
  amount REAL NOT NULL CHECK (amount > 0),
  category TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  contract_id INTEGER,
  employee_id INTEGER,
  instalment REAL,
  transfer_ref TEXT,
  created_by INTEGER NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS acc_entries_tenant_date ON acc_entries (tenant_id, entry_date);

-- Which account a system receipt (payments) went into, with its amount and date as posted.
CREATE TABLE IF NOT EXISTS acc_receipts (
  payment_id INTEGER PRIMARY KEY,
  tenant_id INTEGER NOT NULL,
  account_id INTEGER NOT NULL,
  contract_id INTEGER,
  amount REAL NOT NULL,
  entry_date TEXT NOT NULL,
  created_by INTEGER NOT NULL
);

-- Cash paid out for an hr_salaries row. The primary key stops a salary being paid twice.
CREATE TABLE IF NOT EXISTS acc_salary_payments (
  salary_id INTEGER PRIMARY KEY,
  tenant_id INTEGER NOT NULL,
  account_id INTEGER NOT NULL,
  employee_id INTEGER NOT NULL,
  paid_date TEXT NOT NULL,
  amount REAL NOT NULL,
  commission REAL NOT NULL DEFAULT 0,
  advance REAL NOT NULL DEFAULT 0,
  created_by INTEGER NOT NULL
);

-- Commission already paid, per contract and role, so reassigning a customer never pays it twice.
CREATE TABLE IF NOT EXISTS acc_commission_payouts (
  salary_id INTEGER NOT NULL,
  tenant_id INTEGER NOT NULL,
  contract_id INTEGER NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('employee','officer')),
  employee_id INTEGER NOT NULL,
  amount REAL NOT NULL,
  PRIMARY KEY (salary_id, contract_id, role)
);

-- A user account (customers are assigned to these) to its HR employee record (salaries use those).
CREATE TABLE IF NOT EXISTS acc_staff_links (
  tenant_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  employee_id INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, user_id)
);
