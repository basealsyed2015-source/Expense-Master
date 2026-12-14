import { Hono } from 'hono'
import { isAccountingEnabled } from '../accounting-access.ts'
import {
  getSettings, isLocked, listPayroll, listSales, round2, today, type Settings,
} from '../accounting/data.ts'
import { renderDisabledPage, renderTab, TABS, type Tab } from '../accounting/pages.ts'
import { getUserInfo } from '../shared/auth-user.ts'
import type { AppEnv } from '../shared/context.ts'

export const accountingRoutes = new Hono<AppEnv>()

/** Returns the tenant the caller may do accounting for, or null. */
async function accountingTenant(c: any): Promise<{ tenantId: number; userId: number } | null> {
  const info = await getUserInfo(c)
  if (!info.userId || !info.tenantId || !info.isAccountant) return null
  if (!(await isAccountingEnabled(c.env.DB, info.tenantId))) return null
  return { tenantId: info.tenantId, userId: info.userId }
}

const page = async (c: any) => {
  const tab = (c.req.param('tab') ?? 'overview') as Tab
  if (!Object.hasOwn(TABS, tab)) return c.notFound()
  const info = await getUserInfo(c)
  if (!info.isAccountant) return c.redirect('/admin/panel')
  const who = await accountingTenant(c)
  if (!who) return c.html(renderDisabledPage(), 403)
  const tenant = (await c.env.DB.prepare('SELECT company_name FROM tenants WHERE id = ?')
    .bind(who.tenantId)
    .first()) as { company_name?: string } | null
  c.header('Cache-Control', 'no-store')
  return c.html(await renderTab(tab, {
    db: c.env.DB, tenantId: who.tenantId, company: tenant?.company_name ?? '',
    query: (name) => c.req.query(name),
  }))
}
accountingRoutes.get('/admin/accounting', page)
accountingRoutes.get('/admin/accounting/:tab', page)

/** A rejected action; the message is shown to the accountant as is. */
class Refused extends Error {}
const refuse = (message: string): never => {
  throw new Refused(message)
}

type Ctx = {
  db: D1Database
  tenantId: number
  userId: number
  settings: Settings
  body: Record<string, unknown>
}

const text = (v: unknown, label: string, required = true) => {
  const s = String(v ?? '').trim().slice(0, 200)
  if (required && !s) refuse(`${label} مطلوب`)
  return s
}
const amount = (v: unknown, label = 'المبلغ') => {
  const n = round2(Number(v))
  if (!Number.isFinite(n) || n <= 0 || n > 1e12) refuse(`${label} غير صالح`)
  return n
}
const openDate = (ctx: Ctx, v: unknown) => {
  const d = String(v ?? '').slice(0, 10)
  if (!/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(d)) refuse('التاريخ غير صالح')
  if (isLocked(ctx.settings, d)) refuse('هذا الشهر مقفل')
  return d
}

/** Returns the id if the row belongs to the tenant; the table name is always a literal. */
async function owned(ctx: Ctx, table: 'acc_accounts' | 'acc_loans' | 'acc_owners' | 'acc_sales' | 'hr_employees' | 'users', v: unknown, label: string) {
  const id = Number(v)
  const row = Number.isInteger(id) && id > 0 &&
    (await ctx.db.prepare(`SELECT 1 FROM ${table} WHERE id = ? AND tenant_id = ?`).bind(id, ctx.tenantId).first())
  if (!row) refuse(`${label} غير موجود`)
  return id
}

const pct = (v: unknown) => {
  const n = Number(v)
  if (String(v ?? '').trim() === '' || !Number.isFinite(n) || n < 0 || n > 100) refuse('النسبة غير صالحة')
  return n
}

const optionalEmployee = async (ctx: Ctx, v: unknown) => (v ? owned(ctx, 'hr_employees', v, 'الموظف') : null)

function entry(ctx: Ctx, values: {
  account: number; date: string; kind: string; amount: number; category?: string; description?: string
  sale?: number | null; employee?: number | null; instalment?: number | null; transfer?: string | null
}) {
  return ctx.db.prepare(
    `INSERT INTO acc_entries (tenant_id, account_id, entry_date, kind, amount, category, description,
       sale_id, employee_id, instalment, transfer_ref, created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`
  ).bind(
    ctx.tenantId, values.account, values.date, values.kind, values.amount, values.category ?? '',
    values.description ?? '', values.sale ?? null, values.employee ?? null, values.instalment ?? null,
    values.transfer ?? null, ctx.userId
  )
}

/** Records the cash for a salary. The primary key on salary_id makes a second payment fail the batch. */
const salaryPayment = (ctx: Ctx, salaryId: number, account: number, employee: number, date: string,
  net: number, commission = 0, advance = 0) =>
  ctx.db.prepare(
    `INSERT INTO acc_salary_payments (salary_id, tenant_id, account_id, employee_id, paid_date, amount, commission, advance, created_by)
     VALUES (?,?,?,?,?,?,?,?,?)`
  ).bind(salaryId, ctx.tenantId, account, employee, date, net, commission, advance, ctx.userId)

const saleRow = async (ctx: Ctx, id: number) =>
  (await ctx.db.prepare('SELECT * FROM acc_sales WHERE id = ?').bind(id).first<{
    customer_id: number; contract_id: number | null; status: string; entry_date: string; auto: number
    officer_pct: number | null; collab_pct: number | null
  }>())!

async function moveSale(ctx: Ctx, from: string, to: string) {
  const id = await owned(ctx, 'acc_sales', ctx.body.id, 'العملية')
  const result = await ctx.db.prepare('UPDATE acc_sales SET status = ? WHERE id = ? AND status = ?').bind(to, id, from).run()
  if (!result.meta.changes) refuse('تغيرت العملية. حدّث الصفحة')
}

const ACTIONS: Record<string, (ctx: Ctx) => Promise<unknown>> = {
  async 'add-account'(ctx) {
    const name = text(ctx.body.name, 'اسم الحساب')
    const opening = round2(Number(ctx.body.opening_balance || 0))
    if (!Number.isFinite(opening)) refuse('الرصيد الافتتاحي غير صالح')
    if (opening && ctx.settings.locked_through) refuse('لا يمكن إضافة رصيد افتتاحي بعد إقفال الأشهر')
    await ctx.db.prepare('INSERT INTO acc_accounts (tenant_id, name, opening_balance) VALUES (?,?,?)')
      .bind(ctx.tenantId, name, opening).run()
  },

  async 'add-entry'(ctx) {
    const kind = ctx.body.kind === 'income' ? 'income' : ctx.body.kind === 'expense' ? 'expense' : refuse('النوع غير صالح')
    await entry(ctx, {
      kind,
      account: await owned(ctx, 'acc_accounts', ctx.body.account_id, 'الحساب'),
      date: openDate(ctx, ctx.body.date),
      amount: amount(ctx.body.amount),
      category: text(ctx.body.category, 'البند'),
      description: text(ctx.body.description, 'البيان', false),
    }).run()
  },

  async transfer(ctx) {
    const from = await owned(ctx, 'acc_accounts', ctx.body.from_id, 'الحساب')
    const to = await owned(ctx, 'acc_accounts', ctx.body.to_id, 'الحساب')
    if (from === to) refuse('اختر حسابين مختلفين')
    const values = { date: openDate(ctx, ctx.body.date), amount: amount(ctx.body.amount), category: 'تحويل', transfer: crypto.randomUUID() }
    await ctx.db.batch([
      entry(ctx, { ...values, account: from, kind: 'transfer_out' }),
      entry(ctx, { ...values, account: to, kind: 'transfer_in' }),
    ])
  },

  async 'add-advance'(ctx) {
    const value = amount(ctx.body.amount)
    // A balance carried over from before has no cash movement: account 0.
    const carried = !!ctx.body.carried
    const instalment = amount(ctx.body.instalment, 'القسط')
    if (instalment > value) refuse('القسط أكبر من السلفة')
    await entry(ctx, {
      kind: 'advance', category: 'سلفة', amount: value, instalment,
      account: carried ? 0 : await owned(ctx, 'acc_accounts', ctx.body.account_id, 'الحساب'),
      employee: await owned(ctx, 'hr_employees', ctx.body.employee_id, 'الموظف'),
      date: openDate(ctx, ctx.body.date),
    }).run()
  },

  async 'delete-entry'(ctx) {
    const row = await ctx.db.prepare('SELECT * FROM acc_entries WHERE id = ? AND tenant_id = ?')
      .bind(Number(ctx.body.id), ctx.tenantId)
      .first<{ id: number; entry_date: string; kind: string; amount: number; employee_id: number | null; transfer_ref: string | null }>()
    if (!row) return refuse('الحركة غير موجودة')
    openDate(ctx, row.entry_date)
    if (row.kind === 'advance') {
      const left = await ctx.db.prepare(
        `SELECT COALESCE((SELECT SUM(amount) FROM acc_entries WHERE tenant_id = ?1 AND employee_id = ?2 AND kind = 'advance'), 0)
              - COALESCE((SELECT SUM(advance) FROM acc_salary_payments WHERE tenant_id = ?1 AND employee_id = ?2), 0) AS n`
      ).bind(ctx.tenantId, row.employee_id).first<{ n: number }>()
      if (round2(left!.n - row.amount) < 0) refuse('لا يمكن حذف سلفة خصمت منها أقساط')
    }
    await ctx.db.prepare('DELETE FROM acc_entries WHERE tenant_id = ?1 AND (id = ?2 OR transfer_ref = ?3)')
      .bind(ctx.tenantId, row.id, row.transfer_ref).run()
  },

  async 'pay-salaries'(ctx) {
    // One month per payment, however wide the period on screen is.
    const month = String(ctx.body.month ?? '')
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) refuse('الشهر غير صالح')
    const date = openDate(ctx, ctx.body.date)
    const sales = await listSales(ctx.db, ctx.tenantId, ctx.settings)
    const due = (await listPayroll(ctx.db, ctx.tenantId, month, month, sales)).filter((p) => p.status === 'due')
    if (!due.length) refuse('لا توجد رواتب مستحقة')
    if (due.some((p) => p.net < 0)) refuse('صافي أحد الرواتب سالب. راجع الخصومات في الموارد البشرية')
    // The accountant approved a total on screen; do not pay a different one.
    if (round2(due.reduce((t, p) => t + p.net, 0)) !== Number(ctx.body.expected)) refuse('تغير المسير. حدّث الصفحة وراجع المبلغ')

    // Each row may name its own account; otherwise the general one applies.
    const accounts = new Map<number, number>()
    for (const p of due) {
      const chosen = ctx.body[`account_${p.salaryId}`] || ctx.body.account_id
      accounts.set(p.salaryId, await owned(ctx, 'acc_accounts', chosen, 'الحساب'))
    }

    await ctx.db.batch(due.flatMap((p) => [
      salaryPayment(ctx, p.salaryId, accounts.get(p.salaryId)!, p.employeeId, date, p.net, p.commission, p.advance),
      // Write the commission and instalment back so the HR module shows what was paid.
      ctx.db.prepare(
        `UPDATE hr_salaries SET
           bonuses = COALESCE(bonuses,0) + ?1, gross_salary = COALESCE(gross_salary,0) + ?1,
           other_deductions = COALESCE(other_deductions,0) + ?2, total_deductions = COALESCE(total_deductions,0) + ?2,
           net_salary = ?3, payment_status = 'paid', payment_date = ?4
         WHERE id = ?5 AND tenant_id = ?6`
      ).bind(p.commission, p.advance, p.net, date, p.salaryId, ctx.tenantId),
      ...p.shares.map((s) => ctx.db.prepare(
        `INSERT INTO acc_sale_payouts (salary_id, tenant_id, sale_id, role, employee_id, amount, paid_date, previous)
         VALUES (?,?,?,?,?,?,?,?)`
      ).bind(p.salaryId, ctx.tenantId, s.saleId, s.role, p.employeeId, s.amount, date, s.previous)),
    ]))
  },

  async 'employee-account'(ctx) {
    const employee = await owned(ctx, 'hr_employees', ctx.body.employee_id, 'الموظف')
    if (!ctx.body.account_id) {
      await ctx.db.prepare('DELETE FROM acc_employee_accounts WHERE tenant_id = ? AND employee_id = ?').bind(ctx.tenantId, employee).run()
      return
    }
    await ctx.db.prepare(
      `INSERT INTO acc_employee_accounts (tenant_id, employee_id, account_id) VALUES (?,?,?)
       ON CONFLICT (tenant_id, employee_id) DO UPDATE SET account_id = excluded.account_id`
    ).bind(ctx.tenantId, employee, await owned(ctx, 'acc_accounts', ctx.body.account_id, 'الحساب')).run()
  },

  /** Expenses and income from a spreadsheet. All rows are saved, or none. */
  async 'import-entries'(ctx) {
    const rows = ctx.body.rows
    if (!Array.isArray(rows) || !rows.length) refuse('الملف لا يحتوي على صفوف')
    if ((rows as unknown[]).length > 500) refuse('الحد الأقصى 500 صف في المرة الواحدة')

    const [accounts, existing] = await Promise.all([
      ctx.db.prepare('SELECT id, name FROM acc_accounts WHERE tenant_id = ?').bind(ctx.tenantId).all<{ id: number; name: string }>(),
      ctx.db.prepare('SELECT entry_date, kind, amount, account_id, category, description FROM acc_entries WHERE tenant_id = ?')
        .bind(ctx.tenantId).all<Record<string, unknown>>(),
    ])
    const byName = new Map((accounts.results || []).map((a) => [a.name.trim(), a.id]))
    const key = (...parts: unknown[]) => JSON.stringify(parts)
    const known = new Set((existing.results || []).map((e) =>
      key(e.entry_date, e.kind, e.amount, e.account_id, e.category, e.description)))

    const statements = (rows as Record<string, unknown>[]).map((r, i) => {
      try {
        const kind = r?.kind === 'مصروف' ? 'expense' : r?.kind === 'إيراد' ? 'income' : refuse('النوع يجب أن يكون مصروف أو إيراد')
        const values = {
          kind, date: openDate(ctx, r.date), amount: amount(r.amount),
          account: byName.get(String(r.account ?? '').trim()) ?? refuse(`الحساب «${text(r.account, 'الحساب')}» غير موجود`),
          category: text(r.category, 'البند'), description: text(r.description, 'البيان', false),
        }
        if (ctx.body.allow_duplicates !== true &&
            known.has(key(values.date, kind, values.amount, values.account, values.category, values.description))) {
          refuse('مسجل من قبل. إن كانت حركة أخرى، فعّل «استيراد الصفوف المطابقة»')
        }
        return entry(ctx, values)
      } catch (error) {
        if (error instanceof Refused) refuse(`الصف ${Number(r?.line) || i + 2}: ${error.message}`)
        throw error
      }
    })
    await ctx.db.batch(statements)
  },

  async 'post-salary'(ctx) {
    const row = await ctx.db.prepare(
      `SELECT id, employee_id, net_salary FROM hr_salaries WHERE id = ? AND tenant_id = ? AND payment_status = 'paid'`
    ).bind(Number(ctx.body.salary_id), ctx.tenantId).first<{ id: number; employee_id: number; net_salary: number }>()
    if (!row) return refuse('الراتب غير موجود')
    await salaryPayment(
      ctx, row.id, await owned(ctx, 'acc_accounts', ctx.body.account_id, 'الحساب'), row.employee_id,
      openDate(ctx, ctx.body.date), round2(row.net_salary)
    ).run()
  },

  async settings(ctx) {
    const start = String(ctx.body.start_date ?? '')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(start)) refuse('التاريخ غير صالح')
    await ctx.db.prepare(
      `UPDATE acc_settings SET employee_pct = ?, officer_pct = ?, collab_pct = ?, supervision_pct = ?, vat_pct = ?, start_date = ?
       WHERE tenant_id = ?`
    ).bind(
      pct(ctx.body.employee_pct), pct(ctx.body.officer_pct), pct(ctx.body.collab_pct), pct(ctx.body.supervision_pct),
      pct(ctx.body.vat_pct), start, ctx.tenantId
    ).run()
  },

  async 'staff-rule'(ctx) {
    const employee = await owned(ctx, 'hr_employees', ctx.body.employee_id, 'الموظف')
    const supervisor = await optionalEmployee(ctx, ctx.body.supervisor_id)
    if (supervisor === employee) refuse('لا يشرف الموظف على نفسه')
    await ctx.db.prepare(
      `INSERT OR REPLACE INTO acc_staff_rules (tenant_id, employee_id, pct, supervisor_id, supervision_pct) VALUES (?,?,?,?,?)`
    ).bind(ctx.tenantId, employee, pct(ctx.body.pct), supervisor, pct(ctx.body.supervision_pct)).run()
  },

  /** Creates or edits a sales entry. With `accept`, a draft becomes money in an account and earns commission. */
  async 'save-sale'(ctx) {
    const id = ctx.body.id ? await owned(ctx, 'acc_sales', ctx.body.id, 'العملية') : 0
    const old = id ? await saleRow(ctx, id) : null
    if (old?.status === 'declined') refuse('العملية مرفوضة. استعدها أولاً')
    if (old?.status === 'accepted') openDate(ctx, old.entry_date)
    const accepted = old?.status === 'accepted' || !!ctx.body.accept

    const customer = Number(ctx.body.customer_id)
    // An entry keeps its customer even if they are reopened later.
    const found = customer !== old?.customer_id
      ? await ctx.db.prepare('SELECT 1 FROM customers WHERE id = ? AND tenant_id = ? AND is_completed = 1').bind(customer, ctx.tenantId).first()
      : true
    if (!found) refuse('اختر عميلاً مكتملاً')
    // Such an entry stands for that customer's completion; moving it would bring their draft back.
    if (old?.auto && customer !== old.customer_id) refuse('لا يتغير عميل العملية المنشأة من اكتماله')

    const date = openDate(ctx, ctx.body.date)
    const value = accepted || ctx.body.amount ? amount(ctx.body.amount) : 0
    const account = ctx.body.account_id ? await owned(ctx, 'acc_accounts', ctx.body.account_id, 'الحساب') : null
    if (accepted && !account) refuse('حدد الحساب الذي استلم المبلغ')

    const employee = await optionalEmployee(ctx, ctx.body.employee_id)
    const supervisor = await optionalEmployee(ctx, ctx.body.supervisor_id)
    if (supervisor && supervisor === employee) refuse('لا يشرف الموظف على نفسه')
    const officer = await optionalEmployee(ctx, ctx.body.officer_id)
    const collab = await optionalEmployee(ctx, ctx.body.collab_id)

    const contract = customer === old?.customer_id ? old.contract_id : (
      await ctx.db.prepare(
        `SELECT MAX(id) AS id FROM contracts WHERE tenant_id = ? AND customer_id = ? AND commission_amount > 0
           AND COALESCE(is_archived,0) = 0 AND COALESCE(status,'') <> 'ملغي'`
      ).bind(ctx.tenantId, customer).first<{ id: number | null }>())?.id ?? null

    const values = [
      customer, contract, accepted ? 'accepted' : 'draft', date, value, account,
      employee, pct(ctx.body.pct || 0), supervisor, pct(ctx.body.supervision_pct || 0),
      // The form's rate; otherwise the one kept on the entry, otherwise today's.
      officer, officer ? pct(ctx.body.officer_pct || (old?.officer_pct ?? ctx.settings.officer_pct)) : null,
      collab, collab ? pct(ctx.body.collab_pct || (old?.collab_pct ?? ctx.settings.collab_pct)) : null,
      text(ctx.body.notes, 'ملاحظات', false),
    ]
    const COLUMNS = ['customer_id', 'contract_id', 'status', 'entry_date', 'amount', 'account_id', 'employee_id', 'pct',
      'supervisor_id', 'supervision_pct', 'officer_id', 'officer_pct', 'collab_id', 'collab_pct', 'notes']

    // Money handed back to the client at the time of accepting.
    const refund = accepted && old?.status !== 'accepted' && ctx.body.refund ? amount(ctx.body.refund, 'الاسترجاع') : 0
    if (refund > value) refuse('الاسترجاع أكبر من المبلغ')

    let saleId = id
    if (old) {
      // The status check stops a second request from accepting, and refunding, twice.
      const result = await ctx.db.prepare(
        `UPDATE acc_sales SET ${COLUMNS.map((column) => column + ' = ?').join(', ')} WHERE id = ? AND tenant_id = ? AND status = ?`
      ).bind(...values, id, ctx.tenantId, old.status).run()
      if (!result.meta.changes) refuse('تغيرت العملية. حدّث الصفحة')
    } else {
      const result = await ctx.db.prepare(
        `INSERT INTO acc_sales (${COLUMNS.join(', ')}, tenant_id, created_by) VALUES (${COLUMNS.map(() => '?').join(',')},?,?)`
      ).bind(...values, ctx.tenantId, ctx.userId).run()
      saleId = Number(result.meta.last_row_id)
    }
    if (refund) {
      await entry(ctx, { kind: 'expense', category: 'استرجاع للعميل', sale: saleId, account: account!, date, amount: refund }).run()
    }
  },

  async 'decline-sale'(ctx) {
    await moveSale(ctx, 'draft', 'declined')
  },

  async 'restore-sale'(ctx) {
    await moveSale(ctx, 'declined', 'draft')
  },

  /** Takes an accepted entry back to draft, while nothing depends on it. */
  async 'unaccept-sale'(ctx) {
    const id = await owned(ctx, 'acc_sales', ctx.body.id, 'العملية')
    openDate(ctx, (await saleRow(ctx, id)).entry_date)
    if (await ctx.db.prepare('SELECT 1 FROM acc_sale_payouts WHERE tenant_id = ? AND sale_id = ?').bind(ctx.tenantId, id).first()) {
      refuse('دفعت عمولات من هذه العملية')
    }
    if (await ctx.db.prepare('SELECT 1 FROM acc_entries WHERE tenant_id = ? AND sale_id = ?').bind(ctx.tenantId, id).first()) {
      refuse('على العملية استرجاع. احذفه من تبويب المصروفات أولاً')
    }
    await moveSale(ctx, 'accepted', 'draft')
  },

  async 'delete-sale'(ctx) {
    const id = await owned(ctx, 'acc_sales', ctx.body.id, 'العملية')
    // Entries created from a completion are declined instead, or they would come back.
    const result = await ctx.db.prepare(`DELETE FROM acc_sales WHERE id = ? AND auto = 0 AND status <> 'accepted'`).bind(id).run()
    if (!result.meta.changes) refuse('لا يمكن حذف هذه العملية')
  },

  /** Money returned to the client: leaves an account and comes off the amount the shares are worked on. */
  async refund(ctx) {
    const id = await owned(ctx, 'acc_sales', ctx.body.sale_id, 'العملية')
    const account = await owned(ctx, 'acc_accounts', ctx.body.account_id, 'الحساب')
    const date = openDate(ctx, ctx.body.date)
    const value = amount(ctx.body.amount)
    const result = await ctx.db.prepare(
      `INSERT INTO acc_entries (tenant_id, account_id, entry_date, kind, amount, category, sale_id, created_by)
       SELECT ?1, ?3, ?4, 'expense', ?5, 'استرجاع للعميل', s.id, ?6 FROM acc_sales s
       WHERE s.id = ?2 AND s.tenant_id = ?1 AND s.status = 'accepted'
         AND ?5 <= s.amount - COALESCE((SELECT SUM(e.amount) FROM acc_entries e WHERE e.sale_id = s.id), 0) + 0.001`
    ).bind(ctx.tenantId, id, account, date, value, ctx.userId).run()
    if (!result.meta.changes) refuse('الاسترجاع أكبر من المتبقي من العملية، أو العملية غير مقبولة')
  },

  async 'add-loan'(ctx) {
    const type = ['customer', 'employee', 'other'].includes(String(ctx.body.party_type)) ? String(ctx.body.party_type) : refuse('الصفة غير صالحة')
    const date = openDate(ctx, ctx.body.date)
    const due = String(ctx.body.due_date ?? '')
    if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) refuse('تاريخ الاستحقاق غير صالح')
    await ctx.db.prepare(
      `INSERT INTO acc_loans (tenant_id, party_type, party, account_id, amount, issue_date, due_date, notes, created_by)
       VALUES (?,?,?,?,?,?,?,?,?)`
    ).bind(
      ctx.tenantId, type, text(ctx.body.party, 'المستفيد'),
      ctx.body.carried ? null : await owned(ctx, 'acc_accounts', ctx.body.account_id, 'الحساب'),
      amount(ctx.body.amount), date, due, text(ctx.body.notes, 'ملاحظات', false), ctx.userId
    ).run()
  },

  async 'repay-loan'(ctx) {
    const loan = await owned(ctx, 'acc_loans', ctx.body.loan_id, 'السلفة')
    const account = await owned(ctx, 'acc_accounts', ctx.body.account_id, 'الحساب')
    const date = openDate(ctx, ctx.body.date)
    const value = amount(ctx.body.amount)
    // One statement checks what is left and records, so two requests cannot over-collect.
    const result = await ctx.db.prepare(
      `INSERT INTO acc_loan_repayments (tenant_id, loan_id, account_id, amount, paid_date, created_by)
       SELECT ?1, l.id, ?3, ?4, ?5, ?6 FROM acc_loans l
       WHERE l.id = ?2 AND l.tenant_id = ?1 AND ?5 >= l.issue_date
         AND ?4 <= l.amount - COALESCE((SELECT SUM(amount) FROM acc_loan_repayments r WHERE r.loan_id = l.id), 0) + 0.001`
    ).bind(ctx.tenantId, loan, account, value, date, ctx.userId).run()
    if (!result.meta.changes) refuse('المبلغ أكبر من المتبقي، أو التاريخ قبل تاريخ السلفة')
  },

  async 'delete-loan'(ctx) {
    const id = await owned(ctx, 'acc_loans', ctx.body.id, 'السلفة')
    const loan = await ctx.db.prepare('SELECT issue_date FROM acc_loans WHERE id = ?').bind(id).first<{ issue_date: string }>()
    openDate(ctx, loan!.issue_date)
    if (await ctx.db.prepare('SELECT 1 FROM acc_loan_repayments WHERE loan_id = ?').bind(id).first()) {
      refuse('احذف دفعات السداد أولاً')
    }
    await ctx.db.prepare('DELETE FROM acc_loans WHERE id = ?').bind(id).run()
  },

  async 'delete-repayment'(ctx) {
    const row = await ctx.db.prepare('SELECT id, paid_date FROM acc_loan_repayments WHERE id = ? AND tenant_id = ?')
      .bind(Number(ctx.body.id), ctx.tenantId).first<{ id: number; paid_date: string }>()
    if (!row) return refuse('الدفعة غير موجودة')
    openDate(ctx, row.paid_date)
    await ctx.db.prepare('DELETE FROM acc_loan_repayments WHERE id = ?').bind(row.id).run()
  },

  async 'add-owner'(ctx) {
    const share = pct(ctx.body.pct)
    const name = text(ctx.body.name, 'اسم الشريك')
    const taken = await ctx.db.prepare('SELECT COALESCE(SUM(pct),0) AS n FROM acc_owners WHERE tenant_id = ?')
      .bind(ctx.tenantId).first<{ n: number }>()
    if (share <= 0 || taken!.n + share > 100.001) refuse('مجموع نسب الشركاء لا يتجاوز 100%')
    await ctx.db.prepare('INSERT INTO acc_owners (tenant_id, name, pct) VALUES (?,?,?)').bind(ctx.tenantId, name, share).run()
  },

  async 'delete-owner'(ctx) {
    const id = await owned(ctx, 'acc_owners', ctx.body.id, 'الشريك')
    await ctx.db.prepare('DELETE FROM acc_owners WHERE id = ?').bind(id).run()
  },

  async 'link-staff'(ctx) {
    const user = await owned(ctx, 'users', ctx.body.user_id, 'المستخدم')
    if (!ctx.body.employee_id) {
      await ctx.db.prepare('DELETE FROM acc_staff_links WHERE tenant_id = ? AND user_id = ?').bind(ctx.tenantId, user).run()
      return
    }
    await ctx.db.prepare(
      `INSERT INTO acc_staff_links (tenant_id, user_id, employee_id) VALUES (?,?,?)
       ON CONFLICT (tenant_id, user_id) DO UPDATE SET employee_id = excluded.employee_id`
    ).bind(ctx.tenantId, user, await owned(ctx, 'hr_employees', ctx.body.employee_id, 'الموظف')).run()
  },

  async lock(ctx) {
    const month = String(ctx.body.month ?? '')
    if (month && !/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) refuse('الشهر غير صالح')
    if (month > today().slice(0, 7)) refuse('لا يمكن إقفال شهر قادم')
    await ctx.db.prepare('UPDATE acc_settings SET locked_through = ? WHERE tenant_id = ?').bind(month, ctx.tenantId).run()
  },
}

accountingRoutes.post('/api/accounting/:action', async (c) => {
  const who = await accountingTenant(c)
  if (!who) return c.json({ success: false, error: 'Forbidden' }, 403)
  const name = c.req.param('action')
  if (!Object.hasOwn(ACTIONS, name)) return c.json({ success: false, error: 'Not found' }, 404)
  // Requiring JSON forces a CORS preflight, so another site cannot post with the login cookie.
  if (!c.req.header('Content-Type')?.startsWith('application/json')) return c.json({ success: false }, 415)
  const body = await c.req.json().catch(() => null)
  if (!body || typeof body !== 'object') return c.json({ success: false, error: 'بيانات غير صالحة' }, 400)

  try {
    const settings = await getSettings(c.env.DB, who.tenantId)
    await ACTIONS[name]({ db: c.env.DB, ...who, settings, body })
  } catch (error) {
    if (error instanceof Refused) return c.json({ success: false, error: error.message }, 400)
    if (String(error).includes('UNIQUE constraint failed')) {
      return c.json({ success: false, error: 'مسجل من قبل' }, 409)
    }
    throw error
  }
  return c.json({ success: true })
})
