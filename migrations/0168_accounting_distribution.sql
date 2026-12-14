-- Commission distribution: per-employee rates, a saved split per contract, and payouts for every role.
-- Everyone sharing a commission is an HR employee, paid with salary.
ALTER TABLE acc_settings ADD COLUMN collab_pct REAL NOT NULL DEFAULT 10;
ALTER TABLE acc_settings ADD COLUMN supervision_pct REAL NOT NULL DEFAULT 1;

CREATE TABLE IF NOT EXISTS acc_staff_rules (
  tenant_id INTEGER NOT NULL,
  employee_id INTEGER NOT NULL,
  pct REAL NOT NULL,
  supervisor_id INTEGER,
  -- The rate this employee earns when supervising someone else.
  supervision_pct REAL NOT NULL,
  PRIMARY KEY (tenant_id, employee_id)
);

-- A contract's split once fixed. Without a row it follows the rules and the customer's assignment.
CREATE TABLE IF NOT EXISTS acc_contract_shares (
  tenant_id INTEGER NOT NULL,
  contract_id INTEGER NOT NULL,
  employee_id INTEGER,
  pct REAL NOT NULL,
  supervisor_id INTEGER,
  supervision_pct REAL NOT NULL,
  officer_id INTEGER,
  collab_id INTEGER,
  PRIMARY KEY (tenant_id, contract_id)
);

CREATE TABLE IF NOT EXISTS acc_payouts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tenant_id INTEGER NOT NULL,
  contract_id INTEGER NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('employee','supervisor','officer','collab')),
  employee_id INTEGER NOT NULL,
  amount REAL NOT NULL,
  paid_date TEXT NOT NULL,
  salary_id INTEGER NOT NULL,
  -- What had been paid on this share before. Unique, so two requests cannot pay the same money.
  previous REAL NOT NULL,
  UNIQUE (tenant_id, contract_id, role, previous)
);

INSERT INTO acc_payouts (tenant_id, contract_id, role, employee_id, amount, paid_date, salary_id, previous)
SELECT c.tenant_id, c.contract_id, c.role, c.employee_id, c.amount, s.paid_date, c.salary_id,
       COALESCE((SELECT SUM(o.amount) FROM acc_commission_payouts o
                 WHERE o.tenant_id = c.tenant_id AND o.contract_id = c.contract_id AND o.role = c.role
                   AND o.salary_id < c.salary_id), 0)
FROM acc_commission_payouts c JOIN acc_salary_payments s ON s.salary_id = c.salary_id;
