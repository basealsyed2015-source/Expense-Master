-- Accounting module. Off for every tenant by default; enabled here only for the test tenant (2).
-- Plain INSERT on purpose: if a role with id 8 already exists this must fail, not silently turn
-- that role's users into accountants.
INSERT INTO roles (id, role_name, role_name_ar, description, is_system_role)
VALUES (8, 'accountant', 'محاسب', 'محاسب', 1);

ALTER TABLE tenants ADD COLUMN accounting_enabled INTEGER NOT NULL DEFAULT 0;
UPDATE tenants SET accounting_enabled = 1 WHERE id = 2;
