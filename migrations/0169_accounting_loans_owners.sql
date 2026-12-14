-- Loans given out (repaid in cash), and the owners who share the profit.
CREATE TABLE IF NOT EXISTS acc_loans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL,
  party_type TEXT NOT NULL CHECK (party_type IN ('customer','employee','other')),
  party TEXT NOT NULL,
  -- NULL for a balance carried over from before: no cash leaves an account.
  account_id INTEGER,
  amount REAL NOT NULL CHECK (amount > 0),
  issue_date TEXT NOT NULL,
  due_date TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_by INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS acc_loan_repayments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL,
  loan_id INTEGER NOT NULL,
  account_id INTEGER NOT NULL,
  amount REAL NOT NULL CHECK (amount > 0),
  paid_date TEXT NOT NULL,
  created_by INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS acc_owners (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL,
  name TEXT NOT NULL,
  pct REAL NOT NULL,
  UNIQUE (tenant_id, name)
);
