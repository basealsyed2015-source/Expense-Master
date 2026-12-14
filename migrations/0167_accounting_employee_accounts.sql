-- The account an employee is usually paid from. Only pre-fills the pay screen.
CREATE TABLE IF NOT EXISTS acc_employee_accounts (
  tenant_id INTEGER NOT NULL,
  employee_id INTEGER NOT NULL,
  account_id INTEGER NOT NULL,
  PRIMARY KEY (tenant_id, employee_id)
);
