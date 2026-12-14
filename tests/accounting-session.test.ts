import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createSqliteD1, createTestDb } from './helpers/sqlite-d1.ts'
import { issueSession, resolveUserInfoFromAuthToken } from '../src/shared/auth-user.ts'
import { authRoutes } from '../src/routes/auth.ts'
import { accountingRoutes } from '../src/routes/accounting.ts'

/** A page that must render, as text. */
const ok = (res: Response) => {
  assert.equal(res.status, 200)
  return res.text()
}

function fixture() {
  const db = createTestDb()
  db.exec(`
    ALTER TABLE users ADD COLUMN username TEXT;
    ALTER TABLE users ADD COLUMN password TEXT;
    ALTER TABLE users ADD COLUMN updated_at TEXT;
    ALTER TABLE users ADD COLUMN last_login TEXT;
    CREATE TABLE password_change_notifications (
      id INTEGER PRIMARY KEY, user_id INTEGER, verification_code TEXT,
      expires_at TEXT, is_used INTEGER DEFAULT 0
    );
    CREATE TABLE roles (id INTEGER PRIMARY KEY, role_name TEXT, role_name_ar TEXT, description TEXT, is_system_role INTEGER);
    CREATE TABLE tenants (id INTEGER PRIMARY KEY, company_name TEXT);
    ALTER TABLE customers ADD COLUMN assigned_to INTEGER;
    ALTER TABLE customers ADD COLUMN location_id INTEGER;
    ALTER TABLE customers ADD COLUMN completed_at TEXT;
    ALTER TABLE users ADD COLUMN phone TEXT;
    CREATE TABLE hr_employees (id INTEGER PRIMARY KEY, tenant_id INTEGER, full_name_ar TEXT, full_name TEXT, full_name_en TEXT, email TEXT);
    CREATE TABLE hr_salaries (
      id INTEGER PRIMARY KEY, tenant_id INTEGER, employee_id INTEGER, salary_month TEXT, basic_salary REAL,
      housing_allowance REAL, transportation_allowance REAL, other_allowances REAL, bonuses REAL, overtime_amount REAL,
      other_deductions REAL, gross_salary REAL, total_deductions REAL, net_salary REAL, payment_date TEXT, payment_status TEXT
    );
    CREATE TABLE contracts (id INTEGER PRIMARY KEY, tenant_id INTEGER, contract_number TEXT, party_two_name TEXT,
      customer_id INTEGER, finance_amount REAL, commission_amount REAL, status TEXT, is_archived INTEGER, date_gregorian TEXT);
    CREATE TABLE payments (id INTEGER PRIMARY KEY, tenant_id INTEGER, customer_id INTEGER, amount REAL,
      payment_date TEXT, receipt_number TEXT);
    INSERT INTO tenants (id) VALUES (2),(3);
    INSERT INTO users (id,username,role_id,tenant_id) VALUES (1,'accountant',8,2),(2,'admin',2,2),(3,'other',8,3);
  `)
  for (const migration of ['0163_accounting_module','0164_auth_sessions','0166_accounting_ledger','0167_accounting_employee_accounts','0168_accounting_distribution','0169_accounting_loans_owners','0170_accounting_contract_rates','0171_accounting_sales']) {
    db.exec(readFileSync(new URL('../migrations/' + migration + '.sql', import.meta.url), 'utf8'))
  }
  const DB = createSqliteD1(db)
  const env = { DB }
  const resolve = (token: string) => resolveUserInfoFromAuthToken({ env }, token)
  const post = (path: string, body: object, token = '') => authRoutes.request('/api/auth/' + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: 'authToken=' + token },
    body: JSON.stringify(body),
  }, env)
  const data = (token: string) => accountingRoutes.request('/api/accounting/lock', {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ month: '' }),
  }, env)
  return { db, DB, resolve, post, data }
}

test('accounting requires an active session, role 8 and an enabled tenant', async () => {
  const { db, DB, resolve, post, data } = fixture()
  assert.equal((await data(btoa('1:2:8:' + Date.now()))).status, 403)
  for (const id of [2,3]) assert.equal((await data(await issueSession(DB,id))).status, 403)
  const old = await issueSession(DB,1)
  assert.equal((await data(old)).status, 200)
  const token = await issueSession(DB,1)
  assert.equal(await resolve(old), null)
  await post('logout', {}, token)
  assert.equal(await resolve(token), null)
  const expired = await issueSession(DB,1)
  db.exec('UPDATE auth_sessions SET expires_at = 0')
  assert.equal(await resolve(expired), null)
  const moved = await issueSession(DB,1)
  db.exec('UPDATE users SET tenant_id=3 WHERE id=1')
  assert.equal(await resolve(moved), null)
  db.close()
})

test('password reset exchanges a current code once and revokes the previous login', async () => {
  const { db, DB, resolve, post } = fixture()
  const session = await issueSession(DB,1)
  const email = 'accountant'
  const verify = (code = '123456') => post('verify-reset-code', {email,code})
  const reset = (token: string, login = email) => post('reset-password', {email:login,token,newPassword:'test-password'})
  const challenge = (offset: string) => db.prepare(`INSERT INTO password_change_notifications
    (user_id,verification_code,expires_at) VALUES (1,'123456',datetime('now',?))`).run(offset)
  assert.equal((await reset(crypto.randomUUID())).status, 400)
  challenge('-1 minute')
  assert.equal((await verify()).status, 400)
  challenge('+1 minute')
  for(let i=0;i<5;i++) assert.equal((await verify('000000')).status, 400)
  assert.equal((await verify()).status, 400)
  challenge('+1 minute')
  const { token } = await (await verify()).json()
  assert.ok(token)
  assert.equal((await verify()).status, 400)
  assert.equal((await reset(token,'admin')).status, 400)
  assert.ok(await resolve(session))
  assert.equal((await reset(token)).status, 200)
  assert.equal(await resolve(session), null)
  assert.equal((await reset(token)).status, 400)
  db.close()
})

test('commission is earned on money received, paid once through the HR salary, and months lock', async () => {
  const { db, DB } = fixture()
  db.exec(`
    INSERT INTO users (id,username,role_id,tenant_id,email) VALUES (5,'sales',4,2,'s@x.test');
    INSERT INTO hr_employees (id,tenant_id,full_name,email) VALUES (1,2,'Sales','S@x.test'), (2,3,'Foreign','f@x.test');
    INSERT INTO customers (id,tenant_id,full_name,assigned_to,is_completed,completed_at) VALUES (10,2,'Client',5,1,'2026-12-01 10:00:00');
    INSERT INTO contracts VALUES (100,2,'C-1','Client',10,500000,11500,'مكتمل',0,'2026-12-01'), (101,3,'X-1','Other',NULL,1,999,'مكتمل',0,'2026-12-01');
    INSERT INTO hr_salaries (id,tenant_id,employee_id,salary_month,basic_salary,gross_salary,total_deductions,net_salary,payment_status)
      VALUES (1,2,1,'2026-12',4000,4000,0,4000,'pending');
    INSERT INTO acc_settings (tenant_id, start_date) VALUES (2,'2026-12-01');
  `)
  const token = await issueSession(DB, 1)
  const call = (action: string, body: object, type = 'application/json') => accountingRoutes.request('/api/accounting/' + action, {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': type }, body: JSON.stringify(body),
  }, { DB })
  const status = async (action: string, body: object) => (await call(action, body)).status
  const one = (sql: string) => Object.values(db.prepare(sql).get() as object)[0]

  assert.equal((await call('add-account', { name: 'Bank' }, 'text/plain')).status, 415)
  assert.equal(await status('add-account', { name: 'Bank', opening_balance: '10000' }), 200)
  assert.equal(await status('add-account', { name: 'Bank' }), 409)
  // Opening a page turns the completed customer into a draft, which earns nothing until accepted.
  const open = () => accountingRoutes.request('/admin/accounting/sales', { headers: { Authorization: 'Bearer ' + token } }, { DB })
  await open(); await open()
  assert.deepEqual({ ...(db.prepare('SELECT status, amount, employee_id, pct FROM acc_sales').get() as object) },
    { status: 'draft', amount: 11500, employee_id: 1, pct: 10 })
  assert.equal(one('SELECT COUNT(*) FROM acc_sales'), 1)
  const sale = { customer_id: 10, date: '2026-12-05', amount: 5750, account_id: 1, employee_id: 1, pct: 10, accept: '1' }
  assert.equal(await status('save-sale', { ...sale, id: 1, account_id: '' }), 400)
  assert.equal(await status('save-sale', { ...sale, id: 1 }), 200)
  assert.equal(await status('add-advance', { employee_id: 2, account_id: 1, amount: 900, instalment: 300, date: '2026-12-06' }), 400)
  assert.equal(await status('add-advance', { employee_id: 1, account_id: 1, amount: 900, instalment: 300, date: '2026-12-06' }), 200)

  // Half of 11500 received: 5750 / 1.15 = 5000 before VAT, 10% = 500. Less the 300 instalment.
  const pay = { month: '2026-12', account_id: 1, date: '2026-12-13' }
  assert.equal(await status('pay-salaries', { ...pay, expected: 4000 }), 400)
  assert.equal(await status('pay-salaries', { ...pay, expected: 4200 }), 200)
  assert.equal(await status('pay-salaries', { ...pay, expected: 0 }), 400)
  assert.deepEqual(
    { ...(db.prepare('SELECT bonuses, other_deductions, net_salary, payment_status FROM hr_salaries').get() as object) },
    { bonuses: 500, other_deductions: 300, net_salary: 4200, payment_status: 'paid' })
  assert.equal(one('SELECT amount FROM acc_sale_payouts'), 500)

  // The rest arrives: only the unpaid half of the share is due next month.
  assert.equal(await status('save-sale', { ...sale, date: '2026-12-10' }), 200)
  db.exec(`INSERT INTO hr_salaries (id,tenant_id,employee_id,salary_month,net_salary,payment_status) VALUES (2,2,1,'2027-01',4000,'pending')`)
  assert.equal(await status('pay-salaries', { ...pay, month: '2027-01', expected: 4200 }), 200)
  assert.equal(one('SELECT SUM(amount) FROM acc_sale_payouts'), 1000)

  // A row's own account wins over the general one.
  assert.equal(await status('add-account', { name: 'Cash' }), 200)
  assert.equal(await status('employee-account', { employee_id: 1, account_id: 2 }), 200)
  assert.equal(await status('employee-account', { employee_id: 2, account_id: 2 }), 400)
  db.exec(`INSERT INTO hr_salaries (id,tenant_id,employee_id,salary_month,net_salary,payment_status) VALUES (3,2,1,'2027-02',1000,'pending')`)
  assert.equal(await status('pay-salaries', { ...pay, month: '2027-02', account_3: '2', expected: 700 }), 200)
  assert.equal(one('SELECT account_id FROM acc_salary_payments WHERE salary_id = 3'), 2)

  const row = { line: 2, date: '2026-12-08', kind: 'مصروف', category: 'power', amount: '250', account: 'Bank' }
  const count = () => one('SELECT COUNT(*) FROM acc_entries')
  const before = count()
  const bad = await call('import-entries', { rows: [row, { ...row, line: 3, account: 'Nope' }] })
  assert.equal(bad.status, 400)
  assert.match((await bad.json() as { error: string }).error, /3/)
  assert.equal(count(), before)
  assert.equal(await status('import-entries', { rows: [row] }), 200)
  assert.equal(await status('import-entries', { rows: [row] }), 400)
  assert.equal(await status('import-entries', { rows: [row], allow_duplicates: true }), 200)
  assert.equal(count(), Number(before) + 2)

  const expense = { kind: 'expense', account_id: 1, category: 'rent', amount: 100, date: '2026-12-07' }
  assert.equal(await status('add-entry', expense), 200)
  assert.equal(await status('lock', { month: '2026-12' }), 200)
  assert.equal(await status('add-entry', expense), 400)
  assert.equal(await status('delete-entry', { id: one("SELECT id FROM acc_entries WHERE kind='expense'") }), 400)

  for (const tab of ['', '/sales', '/sales?edit=1', '/sales?refund=1', '/sales?new=1', '/cash', '/loans', '/salaries?y=2026&p=12', '/expenses?from=2026-12-01&to=2026-12-31', '/reports', '/rules']) {
    const res = await accountingRoutes.request('/admin/accounting' + tab, { headers: { Authorization: 'Bearer ' + token } }, { DB })
    assert.equal(res.status, 200, tab)
    assert.ok(!(await res.text()).includes('Foreign'), tab)
  }
  db.close()
})

test('a contract split pays supervisor, officer and collaborator, after refunds', async () => {
  const { db, DB } = fixture()
  db.exec(`
    INSERT INTO hr_employees (id,tenant_id,full_name) VALUES (1,2,'Sales'), (2,2,'Boss'), (3,3,'Foreign');
    INSERT INTO customers (id,tenant_id,full_name,is_completed,completed_at) VALUES (10,2,'Client',1,'2026-11-01');
    INSERT INTO customers (id,tenant_id,full_name) VALUES (11,2,'Open');
    INSERT INTO contracts VALUES (100,2,'C-1','Client',10,500000,11500,'مكتمل',0,'2026-12-01');
    INSERT INTO acc_settings (tenant_id, start_date) VALUES (2,'2026-12-01');
  `)
  const token = await issueSession(DB, 1)
  const call = async (action: string, body: object) => (await accountingRoutes.request('/api/accounting/' + action, {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }, { DB })).status
  const page = async (path: string) => {
    const res = await accountingRoutes.request('/admin/accounting/' + path, { headers: { Authorization: 'Bearer ' + token } }, { DB })
    assert.equal(res.status, 200, path)
    return res.text()
  }
  const one = (sql: string) => Object.values(db.prepare(sql).get() as object)[0]

  db.exec(`INSERT INTO hr_employees (id,tenant_id,full_name) VALUES (4,2,'Officer'), (5,2,'Helper')`)
  assert.equal(await call('add-account', { name: 'Bank' }), 200)
  assert.equal(await call('staff-rule', { employee_id: 2, pct: 10, supervision_pct: 5 }), 200)
  assert.equal(await call('staff-rule', { employee_id: 1, pct: 20, supervisor_id: 2, supervision_pct: 1 }), 200)
  const split = { customer_id: 10, date: '2026-12-05', amount: 11500, account_id: 1, employee_id: 1, pct: 20,
    supervisor_id: 2, supervision_pct: 5, officer_id: 4, collab_id: 5, accept: '1' }
  assert.equal(await call('save-sale', { ...split, customer_id: 11 }), 400)
  assert.equal(await call('save-sale', { ...split, employee_id: 3 }), 400)
  assert.equal(await call('save-sale', { ...split, officer_id: 3 }), 400)
  assert.equal(await call('save-sale', { ...split, refund: 1000 }), 200)
  // Raising the general rates leaves the entry as it was, even when saved again.
  db.exec('UPDATE acc_settings SET officer_pct = 5, collab_pct = 50')
  assert.equal(await call('save-sale', { ...split, id: 1, refund: 1000 }), 200)
  assert.equal(one('SELECT officer_pct FROM acc_sales'), 1)
  // A rate typed on the entry wins.
  assert.equal(await call('save-sale', { ...split, id: 1, officer_pct: 2 }), 200)
  assert.equal(one('SELECT officer_pct FROM acc_sales'), 2)
  assert.equal(await call('save-sale', { ...split, id: 1, officer_pct: 200 }), 400)
  assert.equal(await call('save-sale', { ...split, id: 1, officer_pct: 1 }), 200)
  assert.equal(one('SELECT COUNT(*) FROM acc_entries'), 1)
  assert.equal(await call('refund', { sale_id: 1, account_id: 1, amount: 20000, date: '2026-12-06' }), 400)

  // 11500 / 1.15 = 10000, less 1000 returned = 9000: employee 1800, supervisor 90, officer 90, collaborator 900.
  const view = await page('sales')
  for (const figure of ['1,800', '\u200e90<', '900']) assert.ok(view.includes(figure), figure)
  db.exec(`INSERT INTO hr_salaries (id,tenant_id,employee_id,salary_month,net_salary,payment_status) VALUES
    (1,2,1,'2026-12',1000,'pending'), (2,2,2,'2026-12',1000,'pending'),
    (3,2,4,'2026-12',1000,'pending'), (4,2,5,'2026-12',1000,'pending')`)
  assert.equal(await call('pay-salaries', { month: '2026-12', account_id: 1, date: '2026-12-13', expected: 6880 }), 200)
  assert.equal(await call('unaccept-sale', { id: 1 }), 400)
  assert.equal(one('SELECT SUM(amount) FROM acc_sale_payouts'), 2880)
  const report = await page('reports?from=2026-12-01&to=2026-12-31')
  for (const name of ['Sales', 'Boss', 'Officer', 'Helper']) assert.ok(report.includes(name), name)
  await page('rules')
  db.close()
})

test('loans move cash unless carried over, and owners split at most the whole profit', async () => {
  const { db, DB } = fixture()
  const token = await issueSession(DB, 1)
  const call = async (action: string, body: object) => (await accountingRoutes.request('/api/accounting/' + action, {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }, { DB })).status
  const page = async (path: string) => ok(await accountingRoutes.request('/admin/accounting/' + path,
    { headers: { Authorization: 'Bearer ' + token } }, { DB }))

  assert.equal(await call('add-account', { name: 'Bank', opening_balance: 1000 }), 200)
  const loan = { party_type: 'customer', party: 'Borrower', amount: 600, date: '2026-12-01', due_date: '2026-12-05', account_id: 1 }
  assert.equal(await call('add-loan', loan), 200)
  assert.equal(await call('add-loan', { ...loan, party: 'Old', account_id: '', carried: 'on' }), 200)
  assert.equal(await call('add-loan', { ...loan, party: 'NoAccount', account_id: '' }), 400)
  assert.equal(await call('repay-loan', { loan_id: 1, account_id: 1, amount: 700, date: '2026-12-02' }), 400)
  assert.equal(await call('repay-loan', { loan_id: 1, account_id: 1, amount: 200, date: '2026-11-30' }), 400)
  assert.equal(await call('repay-loan', { loan_id: 1, account_id: 1, amount: 200, date: '2026-12-02' }), 200)
  assert.equal(await call('delete-loan', { id: 1 }), 400)
  // 1000 - 600 lent + 200 repaid; the carried loan takes nothing out.
  assert.ok((await page('cash?y=all')).includes('\u200e600<'))
  assert.ok((await page('loans?y=all')).includes('Borrower'))

  assert.equal(await call('add-owner', { name: 'First', pct: 66.67 }), 200)
  assert.equal(await call('add-owner', { name: 'Second', pct: 40 }), 400)
  assert.equal(await call('add-owner', { name: 'Second', pct: 33.33 }), 200)
  assert.ok((await page('reports?y=2026&p=q4')).includes('Second'))
  db.close()
})

test('drafts come from completed customers and count only when accepted', async () => {
  const { db, DB } = fixture()
  db.exec(`
    INSERT INTO customers (id,tenant_id,full_name,is_completed,completed_at) VALUES
      (10,2,'Done',1,'2026-12-02'), (11,2,'Reopened',1,'2026-12-02'), (12,2,'Before',1,'2026-10-01'), (13,3,'Foreign',1,'2026-12-02');
    INSERT INTO acc_settings (tenant_id, start_date) VALUES (2,'2026-12-01');
  `)
  const token = await issueSession(DB, 1)
  const call = async (action: string, body: object) => (await accountingRoutes.request('/api/accounting/' + action, {
    method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }, { DB })).status
  const page = async (more = '') => ok(await accountingRoutes.request('/admin/accounting/sales?y=all' + more,
    { headers: { Authorization: 'Bearer ' + token } }, { DB }))
  const count = () => Object.values(db.prepare('SELECT COUNT(*) FROM acc_sales').get() as object)[0]
  const idOf = (customer: number) => (db.prepare('SELECT id FROM acc_sales WHERE customer_id = ?').get(customer) as { id: number }).id

  await page()
  assert.equal(count(), 2)
  db.exec('UPDATE customers SET is_completed = 0 WHERE id = 11')
  assert.ok(!(await page()).includes('Reopened'))
  assert.equal(count(), 1)

  const id = idOf(10)
  // A draft made from a completion cannot be moved to another customer.
  assert.equal(await call('save-sale', { id, customer_id: 12, date: '2026-12-02', amount: 100 }), 400)
  // Every variant of the screen renders: drafts, the new and review dialogs.
  assert.ok((await page('&new=1')).includes('saleForm'))
  assert.ok((await page('&edit=' + id)).includes('مراجعة المسودة'))
  assert.equal(await call('delete-sale', { id }), 400)
  assert.equal(await call('decline-sale', { id }), 200)
  assert.equal(await call('decline-sale', { id }), 400)
  assert.ok((await page()).includes('المرفوضة'))
  assert.equal(count(), 1)
  assert.equal(await call('save-sale', { id, customer_id: 10, date: '2026-12-02', amount: 100 }), 400)
  assert.equal(await call('restore-sale', { id }), 200)

  // A customer completed before the start date gets no draft, but can be entered by hand.
  assert.equal(await call('add-account', { name: 'Bank' }), 200)
  const manual = { customer_id: 12, date: '2026-12-03', amount: 500, account_id: 1 }
  assert.equal(await call('save-sale', manual), 200)
  const balance = () => Object.values(db.prepare(
    "SELECT COALESCE(SUM(amount),0) FROM acc_sales WHERE status = 'accepted'").get() as object)[0]
  assert.equal(balance(), 0)
  assert.equal(await call('save-sale', { ...manual, id: idOf(12), accept: '1' }), 200)
  assert.equal(balance(), 500)
  assert.ok((await page('&edit=' + idOf(12))).includes('تعديل عملية'))
  assert.ok((await page('&refund=' + idOf(12))).includes('تسجيل الاسترجاع'))
  assert.equal(await call('delete-sale', { id: idOf(12) }), 400)
  assert.equal(await call('unaccept-sale', { id: idOf(12) }), 200)
  assert.equal(await call('delete-sale', { id: idOf(12) }), 200)
  db.close()
})
