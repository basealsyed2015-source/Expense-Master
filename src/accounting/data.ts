/**
 * Reads and calculations for the accounting module. Customers, contracts, employees and salaries are
 * read from the system tables; sales entries, cash movements and links live in acc_* tables.
 */

export const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

/** Today in Riyadh. */
export const today = () => new Date(Date.now() + 3 * 3600_000).toISOString().slice(0, 10)

export type Settings = {
  employee_pct: number
  officer_pct: number
  officer_employee_id: number | null
  vat_pct: number
  start_date: string
  locked_through: string
  collab_pct: number
  supervision_pct: number
}

async function all<T = any>(db: D1Database, sql: string, ...args: unknown[]): Promise<T[]> {
  const { results } = await db.prepare(sql).bind(...args).all<T>()
  return results || []
}

export async function getSettings(db: D1Database, tenantId: number): Promise<Settings> {
  await db
    .prepare('INSERT OR IGNORE INTO acc_settings (tenant_id, start_date) VALUES (?, ?)')
    .bind(tenantId, today().slice(0, 7) + '-01')
    .run()
  return (await db.prepare('SELECT * FROM acc_settings WHERE tenant_id = ?').bind(tenantId).first<Settings>())!
}

export const isLocked = (s: Settings, date: string) => date.slice(0, 7) <= s.locked_through

export type Employee = { id: number; name: string; email: string }

export const listEmployees = (db: D1Database, tenantId: number) =>
  all<Employee>(
    db,
    `SELECT id, COALESCE(NULLIF(full_name_ar,''), NULLIF(full_name,''), full_name_en, '') AS name, COALESCE(email,'') AS email
     FROM hr_employees WHERE tenant_id = ? ORDER BY name`,
    tenantId
  )

/** The account each employee is usually paid from. */
export async function defaultAccounts(db: D1Database, tenantId: number): Promise<Map<number, number>> {
  const rows = await all<{ employee_id: number; account_id: number }>(
    db, 'SELECT employee_id, account_id FROM acc_employee_accounts WHERE tenant_id = ?', tenantId
  )
  return new Map(rows.map((r) => [r.employee_id, r.account_id]))
}

export type Account = { id: number; name: string; opening_balance: number; balance: number }

/**
 * Every cash movement, signed. ?1 = tenant. Two groups, because D1 allows at most five SELECTs in one
 * compound statement (plain SQLite, used by the tests, does not).
 */
const MOVEMENTS = `
  SELECT * FROM (
  SELECT e.account_id, e.entry_date AS date, e.kind, e.id AS ref, e.description, e.category, e.transfer_ref,
         CASE WHEN e.kind IN ('income','transfer_in') THEN e.amount ELSE -e.amount END AS amount
    FROM acc_entries e WHERE e.tenant_id = ?1
  UNION ALL
  SELECT r.account_id, r.entry_date, 'receipt', r.payment_id,
         COALESCE((SELECT COALESCE(p.receipt_number,'') || ' ' || COALESCE(c.full_name,'')
                     FROM payments p LEFT JOIN customers c ON c.id = p.customer_id WHERE p.id = r.payment_id), ''),
         '', NULL, r.amount
    FROM acc_receipts r WHERE r.tenant_id = ?1
  UNION ALL
  SELECT v.account_id, v.entry_date, 'sale', v.id,
         COALESCE((SELECT full_name FROM customers c WHERE c.id = v.customer_id), ''), '', NULL, v.amount
    FROM acc_sales v WHERE v.tenant_id = ?1 AND v.status = 'accepted'
  UNION ALL
  SELECT s.account_id, s.paid_date, 'salary', s.salary_id,
         COALESCE((SELECT COALESCE(NULLIF(full_name_ar,''), full_name) FROM hr_employees h WHERE h.id = s.employee_id), ''),
         '', NULL, -s.amount
    FROM acc_salary_payments s WHERE s.tenant_id = ?1)
  UNION ALL
  SELECT * FROM (
  SELECT l.account_id, l.issue_date, 'loan', l.id, l.party, '', NULL, -l.amount
    FROM acc_loans l WHERE l.tenant_id = ?1 AND l.account_id IS NOT NULL
  UNION ALL
  SELECT r.account_id, r.paid_date AS date, 'repayment', r.id,
         COALESCE((SELECT party FROM acc_loans l WHERE l.id = r.loan_id), ''), '', NULL, r.amount
    FROM acc_loan_repayments r WHERE r.tenant_id = ?1)`

export type Movement = {
  account_id: number; date: string; kind: string; ref: number
  description: string; category: string; transfer_ref: string | null; amount: number
}

export const listMovements = (db: D1Database, tenantId: number) =>
  all<Movement>(db, `SELECT * FROM (${MOVEMENTS}) ORDER BY date, ref`, tenantId)

export async function listAccounts(db: D1Database, tenantId: number): Promise<Account[]> {
  const rows = await all<Account>(
    db,
    `SELECT a.id, a.name, a.opening_balance,
            a.opening_balance + COALESCE((SELECT SUM(m.amount) FROM (${MOVEMENTS}) m WHERE m.account_id = a.id), 0) AS balance
     FROM acc_accounts a WHERE a.tenant_id = ?1 ORDER BY a.id`,
    tenantId
  )
  return rows.map((a) => ({ ...a, balance: round2(a.balance) }))
}

/** Maps a user account to an HR employee: an explicit link wins, otherwise a matching email. */
export async function staffMap(db: D1Database, tenantId: number): Promise<Map<number, number>> {
  const byEmail = await all<{ user_id: number; employee_id: number }>(
    db,
    `SELECT u.id AS user_id, h.id AS employee_id FROM users u
     JOIN hr_employees h ON h.tenant_id = u.tenant_id AND lower(h.email) = lower(u.email)
     WHERE u.tenant_id = ? AND COALESCE(u.email,'') <> ''`,
    tenantId
  )
  const linked = await all<{ user_id: number; employee_id: number }>(
    db,
    'SELECT user_id, employee_id FROM acc_staff_links WHERE tenant_id = ?',
    tenantId
  )
  return new Map([...byEmail, ...linked].map((r) => [r.user_id, r.employee_id]))
}

export const ROLES = ['employee', 'supervisor', 'officer', 'collab'] as const
export type Role = (typeof ROLES)[number]

export type StaffRule = { employee_id: number; pct: number; supervisor_id: number | null; supervision_pct: number }

/** Who shares an entry's commission and at what rates. */
export type Split = {
  employee_id: number | null; pct: number; supervisor_id: number | null; supervision_pct: number
  officer_id: number | null; collab_id: number | null
  // Kept on the entry once chosen; otherwise the current general rates apply.
  officer_pct?: number | null; collab_pct?: number | null
}

export async function staffRules(db: D1Database, tenantId: number): Promise<Map<number, StaffRule>> {
  const rows = await all<StaffRule>(
    db, 'SELECT employee_id, pct, supervisor_id, supervision_pct FROM acc_staff_rules WHERE tenant_id = ?', tenantId
  )
  return new Map(rows.map((r) => [r.employee_id, r]))
}

/** The split a new entry starts with: the employee's own rules, or the general rates. */
export function defaultSplit(employeeId: number | null, rules: Map<number, StaffRule>, s: Settings): Split {
  const rule = employeeId ? rules.get(employeeId) : undefined
  const supervisor = rule?.supervisor_id ?? null
  return {
    employee_id: employeeId,
    pct: rule?.pct ?? s.employee_pct,
    supervisor_id: supervisor,
    supervision_pct: (supervisor ? rules.get(supervisor)?.supervision_pct : undefined) ?? s.supervision_pct,
    officer_id: null,
    collab_id: null,
  }
}

export type Share = {
  employeeId: number | null; name: string
  pct: number; earned: number; paid: number; due: number
}

type Dated = { date: string; amount: number }

export type SaleStatus = 'draft' | 'accepted' | 'declined'

export type Sale = Split & {
  id: number; customer_id: number; customer: string; contract_id: number | null; contract: string
  status: SaleStatus; date: string; amount: number; account_id: number | null; notes: string; auto: number
  refunded: number; net: number; shares: Record<Role, Share>; refunds: Dated[]
}

/**
 * The amount shares are worked out on, counting money up to `before` (exclusive): what was received,
 * less VAT, less what was returned. Only accepted entries count.
 */
export function netBefore(c: Pick<Sale, 'status' | 'date' | 'amount' | 'refunds'>, s: Settings, before = '9999') {
  if (c.status !== 'accepted') return 0
  const refunded = c.refunds.reduce((t, r) => t + (r.date < before ? r.amount : 0), 0)
  return Math.max(0, (c.date < before ? c.amount : 0) / (1 + s.vat_pct / 100) - refunded)
}

/** Each role's amount on a net figure. Supervision is a percentage of the employee's share. */
export function shareAmounts(net: number, split: Split, s: Settings): Record<Role, number> {
  const employee = (net * split.pct) / 100
  return {
    employee: round2(employee),
    supervisor: split.supervisor_id ? round2((employee * split.supervision_pct) / 100) : 0,
    officer: split.officer_id ? round2((net * (split.officer_pct ?? s.officer_pct)) / 100) : 0,
    collab: split.collab_id ? round2((net * (split.collab_pct ?? s.collab_pct)) / 100) : 0,
  }
}

/** A customer's latest contract that carries a commission. */
const LATEST_CONTRACT = `SELECT MAX(x.id) FROM contracts x WHERE x.tenant_id = c.tenant_id AND x.customer_id = c.id
  AND x.commission_amount > 0 AND COALESCE(x.is_archived,0) = 0 AND COALESCE(x.status,'') <> 'ملغي'`

export type Completed = {
  id: number; name: string; userId: number | null; date: string
  contractId: number | null; contract: string; commission: number
}

export const listCompleted = (db: D1Database, tenantId: number) =>
  all<Completed>(
    db,
    `SELECT c.id, COALESCE(c.full_name,'') AS name, c.assigned_to AS userId,
            substr(COALESCE(c.completed_at,''),1,10) AS date,
            co.id AS contractId, COALESCE(co.contract_number, co.id, '') AS contract, COALESCE(co.commission_amount,0) AS commission
     FROM customers c LEFT JOIN contracts co ON co.id = (${LATEST_CONTRACT})
     WHERE c.tenant_id = ? AND c.is_completed = 1 ORDER BY name, c.id`,
    tenantId
  )

/**
 * Brings the drafts in line with the customers: one for each customer completed since the start date
 * who has no entry yet. An untouched draft goes away if the customer is reopened.
 */
export async function syncDrafts(db: D1Database, tenantId: number, settings: Settings) {
  await db.prepare(
    `DELETE FROM acc_sales WHERE tenant_id = ?1 AND auto = 1 AND status = 'draft'
       AND NOT EXISTS (SELECT 1 FROM customers c WHERE c.id = acc_sales.customer_id AND c.tenant_id = ?1 AND c.is_completed = 1)`
  ).bind(tenantId).run()

  const [completed, existing] = await Promise.all([
    listCompleted(db, tenantId),
    all<{ customer_id: number }>(db, 'SELECT DISTINCT customer_id FROM acc_sales WHERE tenant_id = ?', tenantId),
  ])
  const known = new Set(existing.map((r) => r.customer_id))
  const missing = completed.filter((c) => c.date >= settings.start_date && !known.has(c.id))
  if (!missing.length) return

  const [staff, rules] = await Promise.all([staffMap(db, tenantId), staffRules(db, tenantId)])
  await db.batch(missing.map((c) => {
    const x = defaultSplit((c.userId && staff.get(c.userId)) || null, rules, settings)
    return db.prepare(
      `INSERT OR IGNORE INTO acc_sales (tenant_id, customer_id, contract_id, entry_date, amount, employee_id, pct,
         supervisor_id, supervision_pct, auto) VALUES (?,?,?,?,?,?,?,?,?,1)`
    ).bind(tenantId, c.id, c.contractId, c.date, c.commission, x.employee_id, x.pct, x.supervisor_id, x.supervision_pct)
  }))
}

/** Every entry with its refunds and each role's share. */
export async function listSales(db: D1Database, tenantId: number, settings: Settings): Promise<Sale[]> {
  const [rows, refunds, payouts, employees] = await Promise.all([
    all(
      db,
      `SELECT s.*, s.entry_date AS date, COALESCE(c.full_name,'') AS customer,
              COALESCE(co.contract_number, co.id, '') AS contract
       FROM acc_sales s
       LEFT JOIN customers c ON c.id = s.customer_id AND c.tenant_id = s.tenant_id
       LEFT JOIN contracts co ON co.id = s.contract_id AND co.tenant_id = s.tenant_id
       WHERE s.tenant_id = ? ORDER BY s.entry_date DESC, s.id DESC`,
      tenantId
    ),
    all<{ sale_id: number; date: string; amount: number }>(
      db,
      `SELECT sale_id, entry_date AS date, amount FROM acc_entries
       WHERE tenant_id = ? AND kind = 'expense' AND sale_id IS NOT NULL`,
      tenantId
    ),
    all<{ sale_id: number; role: Role; amount: number }>(
      db, 'SELECT sale_id, role, SUM(amount) AS amount FROM acc_sale_payouts WHERE tenant_id = ? GROUP BY 1, 2', tenantId
    ),
    listEmployees(db, tenantId),
  ])

  const paid = new Map(payouts.map((p) => [p.sale_id + ':' + p.role, p.amount]))
  const names = new Map(employees.map((e) => [e.id, e.name]))

  return rows.map((r): Sale => {
    const own = refunds.filter((x) => x.sale_id === r.id)
    const net = netBefore({ ...r, refunds: own }, settings)
    const amounts = shareAmounts(net, r, settings)
    const person = (role: Role, employeeId: number | null, pct: number): Share => {
      const done = paid.get(r.id + ':' + role) ?? 0
      const name = (employeeId ? names.get(employeeId) : '') ?? ''
      return { employeeId, name, pct, earned: amounts[role], paid: done, due: round2(Math.max(0, amounts[role] - done)) }
    }
    return {
      ...r, contract: String(r.contract), refunds: own, refunded: round2(own.reduce((t, x) => t + x.amount, 0)), net: round2(net),
      shares: {
        employee: person('employee', r.employee_id, r.pct),
        supervisor: person('supervisor', r.supervisor_id, r.supervision_pct),
        officer: person('officer', r.officer_id, r.officer_pct ?? settings.officer_pct),
        collab: person('collab', r.collab_id, r.collab_pct ?? settings.collab_pct),
      },
    }
  })
}

export type PayrollRow = {
  salaryId: number; month: string; employeeId: number; name: string; basic: number; allowances: number
  extras: number; deductions: number; commission: number; advance: number; net: number
  status: 'due' | 'paid' | 'unposted'
  accountId?: number
  shares: { saleId: number; role: Role; amount: number; previous: number }[]
}

/**
 * The HR salaries of a span of months. Unpaid rows get the commission due and an advance instalment each.
 * 'unposted' rows were marked paid in HR and have no account yet.
 */
export async function listPayroll(
  db: D1Database, tenantId: number, fromMonth: string, toMonth: string, sales: Sale[]
): Promise<PayrollRow[]> {
  const [rows, advances] = await Promise.all([
    all(
      db,
      `SELECT s.id, substr(s.salary_month,1,7) AS month, s.employee_id, s.payment_status, COALESCE(NULLIF(h.full_name_ar,''), h.full_name, '') AS name,
              COALESCE(s.basic_salary,0) AS basic,
              COALESCE(s.housing_allowance,0) + COALESCE(s.transportation_allowance,0) + COALESCE(s.other_allowances,0) AS allowances,
              COALESCE(s.bonuses,0) + COALESCE(s.overtime_amount,0) AS extras,
              COALESCE(s.total_deductions,0) AS deductions, COALESCE(s.net_salary,0) AS net,
              p.salary_id AS posted, p.commission, p.advance, p.amount AS posted_amount, p.account_id
       FROM hr_salaries s
       JOIN hr_employees h ON h.id = s.employee_id AND h.tenant_id = s.tenant_id
       LEFT JOIN acc_salary_payments p ON p.salary_id = s.id
       WHERE s.tenant_id = ? AND substr(s.salary_month,1,7) BETWEEN ? AND ? ORDER BY month, name, s.id`,
      tenantId, fromMonth, toMonth
    ),
    all<{ employee_id: number; outstanding: number; instalment: number }>(
      db,
      `SELECT e.employee_id, SUM(e.amount) - COALESCE((SELECT SUM(p.advance) FROM acc_salary_payments p
              WHERE p.tenant_id = e.tenant_id AND p.employee_id = e.employee_id), 0) AS outstanding,
              SUM(e.instalment) AS instalment
       FROM acc_entries e WHERE e.tenant_id = ? AND e.kind = 'advance' GROUP BY e.employee_id`,
      tenantId
    ),
  ])

  const seen = new Set<number>()
  const owed = new Map(advances.map((a) => [a.employee_id, a.outstanding]))
  return rows.map((r): PayrollRow => {
    const base = {
      salaryId: r.id, month: r.month, employeeId: r.employee_id, name: r.name, basic: r.basic, allowances: r.allowances,
      extras: r.extras, deductions: r.deductions, shares: [] as PayrollRow['shares'],
    }
    if (r.posted) {
      // The HR row already includes the commission and instalment; show them in their own columns.
      return { ...base, extras: round2(r.extras - r.commission), deductions: round2(r.deductions - r.advance),
        commission: r.commission, advance: r.advance, net: r.posted_amount, status: 'paid', accountId: r.account_id }
    }
    if (r.payment_status === 'paid') return { ...base, commission: 0, advance: 0, net: r.net, status: 'unposted' }

    // An employee's first unpaid salary carries the commission due; each carries an instalment.
    const first = !seen.has(r.employee_id)
    seen.add(r.employee_id)
    const shares: PayrollRow['shares'] = []
    if (first) {
      for (const c of sales) {
        for (const role of ROLES) {
          const share = c.shares[role]
          if (share.employeeId === r.employee_id && share.due > 0) {
            shares.push({ saleId: c.id, role, amount: share.due, previous: share.paid })
          }
        }
      }
    }
    const commission = round2(shares.reduce((t, s) => t + s.amount, 0))
    const a = advances.find((x) => x.employee_id === r.employee_id)
    const left = owed.get(r.employee_id) ?? 0
    const advance = a ? round2(Math.max(0, Math.min(left, a.instalment, r.net + commission))) : 0
    owed.set(r.employee_id, round2(left - advance))
    return { ...base, shares, commission, advance, net: round2(r.net + commission - advance), status: 'due' }
  })
}

export type Loan = {
  id: number; party_type: 'customer' | 'employee' | 'other'; party: string; account_id: number | null
  amount: number; issue_date: string; due_date: string; notes: string; repaid: number; remaining: number
}

export async function listLoans(db: D1Database, tenantId: number): Promise<Loan[]> {
  const rows = await all<Loan>(
    db,
    `SELECT l.*, COALESCE((SELECT SUM(amount) FROM acc_loan_repayments r WHERE r.loan_id = l.id), 0) AS repaid
     FROM acc_loans l WHERE l.tenant_id = ? ORDER BY l.issue_date DESC, l.id DESC`,
    tenantId
  )
  return rows.map((l) => ({ ...l, repaid: round2(l.repaid), remaining: round2(l.amount - l.repaid) }))
}

export type Owner = { id: number; name: string; pct: number }

export const listOwners = (db: D1Database, tenantId: number) =>
  all<Owner>(db, 'SELECT id, name, pct FROM acc_owners WHERE tenant_id = ? ORDER BY pct DESC, id', tenantId)

/** Years that hold any money or salaries, plus the current one. */
export async function listYears(db: D1Database, tenantId: number): Promise<string[]> {
  const rows = await all<{ y: string }>(
    db,
    `SELECT DISTINCT substr(d,1,4) AS y FROM (
       SELECT entry_date AS d FROM acc_sales WHERE tenant_id = ?1
       UNION ALL SELECT entry_date FROM acc_entries WHERE tenant_id = ?1
       UNION ALL SELECT salary_month FROM hr_salaries WHERE tenant_id = ?1
       UNION ALL SELECT issue_date FROM acc_loans WHERE tenant_id = ?1)`,
    tenantId
  )
  return [...new Set([...rows.map((r) => r.y), today().slice(0, 4)])].filter((y) => /^\d{4}$/.test(y)).sort()
}
