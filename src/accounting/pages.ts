/**
 * Server-rendered accounting pages. Each tab is its own URL, so refresh and back keep the place.
 * The system sidebar is added by the /admin middleware.
 */
import {
  getSettings, isLocked, listAccounts, listCompleted, listSales, listEmployees, listMovements, listPayroll,
  defaultAccounts, defaultSplit, listLoans, listOwners, listYears, netBefore, ROLES, round2, shareAmounts, staffMap, staffRules,
  syncDrafts, today, type Account, type Movement, type Role, type Sale, type Settings,
} from './data.ts'
import { EXCEL_COLUMNS, EXCEL_SCRIPT } from './excel.ts'
import { inPeriod, parsePeriod, PERIOD_CSS, PERIOD_SCRIPT, periodPicker, type Period } from './period.ts'

export const TABS = {
  overview: 'نظرة عامة', sales: 'المبيعات', cash: 'النقد والبنوك', loans: 'السلف',
  salaries: 'الرواتب', expenses: 'المصروفات', reports: 'التقارير', rules: 'قواعد التوزيع',
} as const
export type Tab = keyof typeof TABS

export const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const money = (n: number) => '\u200e' + n.toLocaleString('en-US', { maximumFractionDigits: 2 })
const url = (tab: Tab) => (tab === 'overview' ? '/admin/accounting' : `/admin/accounting/${tab}`)

const chip = (text: string, color = 'gray') => `<span class="chip ${color}">${esc(text)}</span>`
const kpis = (items: [string, number, string][]) =>
  `<div class="kpis">${items.map(([label, value, note]) =>
    `<div class="card"><div class="muted">${label}</div><div class="big">${money(value)}</div><div class="muted small">${note}</div></div>`).join('')}</div>`

/** Cells are HTML; escape data before passing it in. */
const table = (title: string, head: string[], rows: string[][], foot?: string[], note = '') => {
  const actions = head.indexOf('إجراءات')
  const row = (cells: string[], tag = 'td') =>
    `<tr>${cells.map((c, i) => `<${tag}${i === actions ? ' class="act"' : ''}>${c}</${tag}>`).join('')}</tr>`
  return `<section class="card"><h2>${title}</h2><div class="scroll"><table><thead>${row(head, 'th')}</thead>
   <tbody>${rows.length ? rows.map((r) => row(r)).join('')
    : `<tr><td colspan="${head.length}" class="empty">لا توجد بيانات</td></tr>`}</tbody>
   ${foot && rows.length ? `<tfoot>${row(foot)}</tfoot>` : ''}</table></div>
   ${note ? `<p class="muted small">${note}</p>` : ''}</section>`
}

const menu = (items: string) =>
  `<details class="menu"><summary>إجراءات <i class="fas fa-chevron-down"></i></summary><div class="items">${items}</div></details>`

const hidden = (values: Record<string, unknown>) =>
  Object.entries(values).map(([k, v]) => `<input type="hidden" name="${k}" value="${esc(v)}">`).join('')

/** A form posted as JSON to /api/accounting/<action>. */
const form = (action: string, fields: string, submit: string, confirm = '', style = 'btn primary', attrs = '') =>
  `<form ${attrs} data-action="${action}"${confirm ? ` data-confirm="${esc(confirm)}"` : ''}>${fields}<button class="${style}">${submit}</button></form>`

const field = (label: string, control: string) => `<label><span>${label}</span>${control}</label>`
const input = (name: string, type: string, value: unknown = '', extra = 'required') =>
  `<input name="${name}" type="${type}" value="${esc(value)}" ${type === 'number' ? 'step="0.01"' : ''} ${extra}>`
const select = (name: string, options: [unknown, string][], selected: unknown = '', extra = 'required') =>
  `<select name="${name}" ${extra}>${options.map(([v, t]) =>
    `<option value="${esc(v)}"${String(v) === String(selected) ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>`

const panel = (title: string, body: string) => `<details class="card"><summary>${title}</summary>${body}</details>`
const accountOptions = (accounts: Account[]): [unknown, string][] => accounts.map((a) => [a.id, a.name])
export type PageContext = {
  db: D1Database
  tenantId: number
  company: string
  query: (name: string) => string | undefined
  period: Period
}

type View = { subtitle: string; actions?: string; body: string }

/** Opening balance, money in and out, and closing balance of an account over the period. */
function balanceOver(account: Account, movements: Movement[], period: Period) {
  const own = movements.filter((m) => m.account_id === account.id)
  const before = account.opening_balance + own.reduce((t, m) => t + (m.date < period.from ? m.amount : 0), 0)
  const rows = own.filter((m) => inPeriod(period, m.date))
  const inn = rows.reduce((t, m) => t + Math.max(0, m.amount), 0)
  const out = rows.reduce((t, m) => t - Math.min(0, m.amount), 0)
  return { rows, before: round2(before), inn: round2(inn), out: round2(out), after: round2(before + inn - out) }
}
const months = (period: Period) => [period.from.slice(0, 7), period.to.slice(0, 7)] as const

/** Movement kind to its source label and chip colour. */
const KIND: Record<string, [string, string]> = {
  sale: ['المبيعات', 'blue'], receipt: ['سندات القبض', 'blue'], salary: ['الموارد البشرية', 'blue'], expense: ['مصروف', 'amber'],
  loan: ['سلفة صادرة', 'amber'], repayment: ['سداد سلفة', 'green'], income: ['إيراد', 'green'], advance: ['سلفة', 'amber'], transfer_in: ['تحويل', 'gray'], transfer_out: ['تحويل', 'gray'],
}

const NEEDS_ACCOUNT = 'أضف حساباً (صندوق أو بنك) من تبويب النقد والبنوك أولاً.'

const VIEWS: Record<Tab, (ctx: PageContext, settings: Settings) => Promise<View>> = {
  async overview({ db, tenantId, period }, settings) {
    const [sales, accounts, movements, loans] = await Promise.all([
      listSales(db, tenantId, settings), listAccounts(db, tenantId), listMovements(db, tenantId), listLoans(db, tenantId),
    ])
    const payroll = await listPayroll(db, tenantId, ...months(period), sales)
    const sold = round2(sales.reduce((t, x) => t + (x.status === 'accepted' && inPeriod(period, x.date) ? x.amount : 0), 0))
    const drafts = sales.filter((x) => x.status === 'draft')
    const drafted = round2(drafts.reduce((t, x) => t + x.amount, 0))
    const due = payroll.filter((p) => p.status === 'due')
    const dueTotal = round2(due.reduce((t, p) => t + p.net, 0))

    const todo: string[][] = []
    if (!accounts.length) todo.push(['لا توجد حسابات', 'أضف الصندوق والحسابات البنكية', '', `<a href="${url('cash')}">إضافة حساب</a>`])
    if (drafts.length) todo.push(['مسودات بانتظار المراجعة', `${drafts.length} مسودة`, money(drafted), `<a href="${url('sales')}">مراجعة</a>`])
    const late = loans.filter((l) => l.remaining > 0 && l.due_date && l.due_date < today())
    if (late.length) todo.push(['سلف متأخرة السداد', `${late.length} سلفة`, money(round2(late.reduce((t, l) => t + l.remaining, 0))), `<a href="${url('loans')}">متابعة</a>`])
    if (due.length) todo.push(['رواتب لم تدفع', `${due.length} راتب بانتظار الدفع`, money(dueTotal), `<a href="${url('salaries')}">مراجعة ودفع</a>`])

    const balances = accounts.map((a) => ({ a, ...balanceOver(a, movements, period) }))
    const sum = (k: 'before' | 'inn' | 'out' | 'after') => money(round2(balances.reduce((t, b) => t + b[k], 0)))

    return {
      subtitle: period.label,
      body: kpis([
        ['النقد والأرصدة', round2(balances.reduce((t, b) => t + b.after, 0)), 'في نهاية الفترة'],
        ['المبيعات المقبولة', sold, 'خلال الفترة'],
        ['مسودات بانتظارك', drafted, `${drafts.length} مسودة`], ['رواتب مستحقة', dueTotal, 'تشمل عمولات الموظفين'],
      ])
        + table('يحتاج إجراء', ['البند', 'التفاصيل', 'المبلغ', 'الإجراء'], todo)
        + table('الأرصدة', ['الحساب', 'رصيد أول الفترة', 'وارد', 'صادر', 'رصيد آخر الفترة'],
          balances.map((b) => [`<a href="${url('cash')}?account=${b.a.id}">${esc(b.a.name)}</a>`, money(b.before), money(b.inn), money(b.out), money(b.after)]),
          ['الإجمالي', sum('before'), sum('inn'), sum('out'), sum('after')]),
    }
  },

  async sales({ db, tenantId, query, period }, settings) {
    const [sales, accounts, employees, completed, rules, staff] = await Promise.all([
      listSales(db, tenantId, settings), listAccounts(db, tenantId), listEmployees(db, tenantId),
      listCompleted(db, tenantId), staffRules(db, tenantId), staffMap(db, tenantId),
    ])
    const here = `${url('sales')}?${period.qs}`
    const after = period.to + '~' // sorts after every date up to and including `to`
    const accountName = new Map(accounts.map((a) => [a.id, a.name]))
    const drafts = sales.filter((x) => x.status === 'draft')
    const declined = sales.filter((x) => x.status === 'declined' && inPeriod(period, x.date))
    // Figures are the period's: an entry shows if it is dated in it or had money returned in it.
    const rows = sales
      .filter((x) => x.status === 'accepted' && (inPeriod(period, x.date) || x.refunds.some((r) => inPeriod(period, r.date))))
      .map((x) => {
        const received = inPeriod(period, x.date) ? x.amount : 0
        const refunded = round2(x.refunds.reduce((t, r) => t + (inPeriod(period, r.date) ? r.amount : 0), 0))
        const net = round2(netBefore(x, settings, after) - netBefore(x, settings, period.from))
        const amounts = shareAmounts(net, x, settings)
        return { x, received, refunded, net, amounts, tax: round2((received * settings.vat_pct) / (100 + settings.vat_pct)),
          shares: round2(ROLES.reduce((t, role) => t + amounts[role], 0)) }
      })
    const total = (pick: (r: (typeof rows)[number]) => number) => round2(rows.reduce((t, r) => t + pick(r), 0))
    const due = round2(sales.reduce((t, x) => t + ROLES.reduce((n, role) => n + x.shares[role].due, 0), 0))

    const open = (id: number, text: string, what = 'edit') => `<a class="item" href="${url('sales')}?${what}=${id}">${text}</a>`
    const act = (action: string, id: number, text: string, confirm = '') => form(action, hidden({ id }), text, confirm, 'item')
    const customerCell = (x: Sale) => esc(x.customer) + (x.contract ? `<div class="muted small">عقد ${esc(x.contract)}</div>` : '')
    const share = (r: (typeof rows)[number], role: Role) => {
      const s = r.x.shares[role]
      return s.name ? `${money(r.amounts[role])}<div class="muted small">${esc(s.name)}</div>` : '—'
    }

    const draftTable = !drafts.length ? '' : table('مسودات بانتظار المراجعة',
      ['إجراءات', 'التاريخ', 'العميل', 'الموظف', 'المبلغ المتوقع', 'المصدر'],
      drafts.map((x) => [
        menu(open(x.id, 'مراجعة وقبول') + act('decline-sale', x.id, 'رفض', 'رفض هذه المسودة؟')
          + (x.auto ? '' : act('delete-sale', x.id, 'حذف', 'حذف هذه المسودة؟'))),
        x.date, customerCell(x), x.shares.employee.name ? esc(x.shares.employee.name) : chip('بلا موظف', 'amber'),
        x.amount ? money(x.amount) : chip('لم يحدد', 'amber'), chip(x.auto ? 'اكتمال العميل' : 'قيد يدوي', 'blue'),
      ]), undefined, 'لا تحتسب المسودة في النقد ولا العمولات حتى تقبلها.')

    const accepted = `<input type="search" data-filter="salesRows" placeholder="بحث: عميل / موظف / حساب" aria-label="بحث في العمليات">
      <div id="salesRows">${table('العمليات المقبولة',
      ['إجراءات', 'التاريخ', 'العميل', 'الحساب', 'المبلغ', 'الضريبة', 'استرجاع', 'الصافي', 'الموظف', 'الإشراف', 'مسؤول التمويل', 'المتعاون', 'الصافي بعد العمولات'],
      rows.map((r) => [
        menu(isLocked(settings, r.x.date) ? '<span class="item muted">الشهر مقفل</span>' + open(r.x.id, 'استرجاع للعميل', 'refund')
          : open(r.x.id, 'تعديل') + open(r.x.id, 'استرجاع للعميل', 'refund')
            + act('unaccept-sale', r.x.id, 'إعادة إلى مسودة', 'إعادة العملية إلى مسودة؟ يخرج مبلغها من الحساب.')),
        r.x.date, customerCell(r.x), esc(accountName.get(r.x.account_id!)), money(r.received), money(r.tax), money(r.refunded), money(r.net),
        share(r, 'employee'), share(r, 'supervisor'), share(r, 'officer'), share(r, 'collab'), money(round2(r.net - r.shares)),
      ]),
      ['', 'الإجمالي', '', '', money(total((r) => r.received)), money(total((r) => r.tax)), money(total((r) => r.refunded)),
        money(total((r) => r.net)), ...ROLES.map((role) => money(total((r) => r.amounts[role]))), money(total((r) => r.net - r.shares))])}</div>`

    const declinedTable = !declined.length ? '' : panel(`المرفوضة (${declined.length})`,
      table('المرفوضة', ['إجراءات', 'التاريخ', 'العميل', 'المبلغ'], declined.map((x) => [
        menu(act('restore-sale', x.id, 'استعادة كمسودة') + (x.auto ? '' : act('delete-sale', x.id, 'حذف', 'حذف هذه العملية؟'))),
        x.date, customerCell(x), money(x.amount),
      ])))

    // ---- the entry form and the refund form open as a dialog over the list.
    const editing = sales.find((x) => String(x.id) === query('edit') && x.status !== 'declined')
    const refunding = sales.find((x) => String(x.id) === query('refund') && x.status === 'accepted')
    const close = `<a class="btn" href="${url('sales')}">إلغاء</a>`
    const dialog = (title: string, body: string) => `<dialog id="accDialog"><div class="dhead"><h2>${title}</h2>
      <a href="${url('sales')}" aria-label="إغلاق"><i class="fas fa-times"></i></a></div>
      <div class="dbody"><div class="error" role="alert" hidden></div>${body}</div></dialog>`

    let modal = ''
    if (refunding) {
      modal = dialog(`استرجاع للعميل ${esc(refunding.customer)}`, !accounts.length ? `<p>${NEEDS_ACCOUNT}</p>` : form('refund',
        hidden({ sale_id: refunding.id }) + field('المبلغ', input('amount', 'number'))
        + field('من حساب', select('account_id', accountOptions(accounts), refunding.account_id))
        + field('التاريخ', input('date', 'date', today())), 'تسجيل الاسترجاع', '', 'btn primary', `data-next="${esc(here)}"`) + close)
    } else if (editing || query('new')) {
      const x = editing
      const supervisionOf = (id: number | null) => (id ? rules.get(id)?.supervision_pct : undefined) ?? settings.supervision_pct
      const option = (value: unknown, label: string, selected: unknown, fill?: object) =>
        `<option value="${esc(value)}"${String(value) === String(selected ?? '') ? ' selected' : ''}${fill ? ` data-fill="${esc(JSON.stringify(fill))}"` : ''}>${esc(label)}</option>`
      const people = (name: string, none: string, selected: number | null | undefined, fill?: (id: number) => object) =>
        `<select name="${name}">${option('', `— ${none} —`, selected)}${employees.map((e) => option(e.id, e.name, selected, fill?.(e.id))).join('')}</select>`
      const fillFor = (employeeId: number | null) => {
        const d = defaultSplit(employeeId, rules, settings)
        return { employee_id: d.employee_id ?? '', pct: d.pct, supervisor_id: d.supervisor_id ?? '', supervision_pct: d.supervision_pct }
      }
      const twice = (name: string) => completed.filter((c) => c.name === name).length > 1
      const customers = completed.map((c) => option(c.id, c.name + (twice(c.name) ? ` (#${c.id})` : '') + (c.contract ? ` · عقد ${c.contract}` : ''),
        x?.customer_id, { ...fillFor((c.userId && staff.get(c.userId)) || null), amount: c.commission || '' }))
      if (x && !completed.some((c) => c.id === x.customer_id)) customers.unshift(option(x.customer_id, x.customer, x.customer_id))

      const isAccepted = x?.status === 'accepted'
      const buttons = isAccepted
        ? '<button class="btn primary" name="accept" value="1">حفظ التعديل</button>'
        : `<button class="btn primary" name="accept" value="1">حفظ وقبول</button><button class="btn">حفظ كمسودة</button>`
      modal = dialog(x ? (isAccepted ? 'تعديل عملية' : 'مراجعة المسودة') : 'عملية جديدة',
        !completed.length && !x ? '<p>لا يوجد عملاء مكتملون. تسجل العمليات للعملاء المكتملين فقط.</p>' + close
          : `<form id="saleForm" data-action="save-sale" data-next="${esc(here)}" data-vat="${settings.vat_pct}">
            ${x ? hidden({ id: x.id }) : ''}<div class="grid">
            ${field('العميل (المكتملون فقط)', `<select name="customer_id" required>${x?.auto
              ? option(x.customer_id, x.customer + (x.contract ? ` · عقد ${x.contract}` : ''), x.customer_id)
              : (x ? '' : option('', 'اختر العميل', '')) + customers.join('')}</select>`)}
            ${field('تاريخ الاستلام', input('date', 'date', x?.date ?? today()))}
            ${field('المبلغ المستلم (شامل الضريبة)', input('amount', 'number', x?.amount || '', ''))}
            ${field('حساب التحويل', select('account_id', [['', '— لم يحدد —'], ...accountOptions(accounts)], x?.account_id ?? '', ''))}
            ${field('الموظف', people('employee_id', 'بدون موظف', x?.employee_id, (id) => { const { employee_id, ...rest } = fillFor(id); return rest }))}
            ${field('نسبة الموظف %', input('pct', 'number', x?.pct ?? settings.employee_pct, ''))}
            ${field('المشرف', people('supervisor_id', 'بدون مشرف', x?.supervisor_id, (id) => ({ supervision_pct: supervisionOf(id) })))}
            ${field('نسبة الإشراف % (من حصة الموظف)', input('supervision_pct', 'number', x?.supervision_pct ?? settings.supervision_pct, ''))}
            ${field('مسؤول التمويل', people('officer_id', 'بدون مسؤول تمويل', x?.officer_id))}
            ${field('نسبة مسؤول التمويل %', input('officer_pct', 'number', x?.officer_pct ?? settings.officer_pct, ''))}
            ${field('المتعاون', people('collab_id', 'بدون متعاون', x?.collab_id))}
            ${field('نسبة المتعاون %', input('collab_pct', 'number', x?.collab_pct ?? settings.collab_pct, ''))}
            ${isAccepted ? '' : field('استرجاع للعميل', input('refund', 'number', '', ''))}
            ${field('ملاحظات', input('notes', 'text', x?.notes ?? '', ''))}
            </div><div id="saleCalc" class="calc" aria-live="polite"></div>
            <div class="dfoot">${buttons}${close}</div></form>`)
    }

    return {
      subtitle: period.label,
      actions: `<a class="btn primary" href="${url('sales')}?new=1"><i class="fas fa-plus"></i>&nbsp;عملية جديدة</a><a class="btn" href="${url('rules')}">قواعد التوزيع</a>`,
      body: kpis([
        ['المبيعات المقبولة', total((r) => r.received), `${rows.length} عملية`], ['عمولات الفترة', total((r) => r.shares), 'على العمليات المقبولة'],
        ['حصص لم تدفع', due, 'من كل الفترات، تضاف إلى الرواتب'],
        ['مسودات بانتظارك', round2(drafts.reduce((t, x) => t + x.amount, 0)), `${drafts.length} مسودة`],
      ]) + draftTable + accepted + declinedTable + modal,
    }
  },

  async cash({ db, tenantId, query, period }) {
    const [accounts, movements] = await Promise.all([listAccounts(db, tenantId), listMovements(db, tenantId)])
    const account = accounts.find((a) => String(a.id) === query('account')) ?? accounts[0]
    const day = today()
    let statement = ''
    if (account) {
      const over = balanceOver(account, movements, period)
      let balance = over.before
      const rows = [['', 'رصيد أول المدة', chip('مرحّل'), '', '', money(balance)]]
      for (const m of over.rows) {
        balance = round2(balance + m.amount)
        rows.push([m.date, esc([m.category, m.description].filter(Boolean).join(' · ').trim()),
          chip(...(KIND[m.kind] ?? [m.kind, 'gray'])), m.amount > 0 ? money(m.amount) : '', m.amount < 0 ? money(-m.amount) : '', money(balance)])
      }
      statement = `<div class="tabs2">${accounts.map((a) =>
        `<a href="${url('cash')}?account=${a.id}"${a.id === account.id ? ' class="on"' : ''}>${esc(a.name)}</a>`).join('')}</div>`
        + table(`كشف حساب ${esc(account.name)}`, ['التاريخ', 'البيان', 'المصدر', 'وارد', 'صادر', 'الرصيد'], rows,
          ['', 'الإجمالي', '', money(over.inn), money(over.out), money(over.after)])
    }

    const add = panel('إضافة حساب', form('add-account',
      field('اسم الحساب', input('name', 'text')) + field('الرصيد الافتتاحي', input('opening_balance', 'number', 0)), 'إضافة'))
    const transfer = accounts.length > 1 ? panel('تحويل بين الحسابات', form('transfer',
      field('من', select('from_id', accountOptions(accounts))) + field('إلى', select('to_id', accountOptions(accounts), accounts[1].id))
      + field('المبلغ', input('amount', 'number')) + field('التاريخ', input('date', 'date', day)), 'تحويل')) : ''

    return {
      subtitle: 'كل حركة مرتبطة بمصدرها',
      body: kpis(accounts.map((a): [string, number, string] => [esc(a.name), balanceOver(a, movements, period).after, 'في نهاية الفترة']))
        + add + transfer + statement,
    }
  },

  async loans({ db, tenantId, period }, settings) {
    const [loans, accounts, movements, customers] = await Promise.all([
      listLoans(db, tenantId), listAccounts(db, tenantId), listMovements(db, tenantId),
      listCompleted(db, tenantId),
    ])
    const day = today()
    const name = (id: number | null) => (id ? esc(accounts.find((a) => a.id === id)?.name) : chip('رصيد سابق'))
    const TYPE = { customer: 'عميل', employee: 'موظف', other: 'أخرى' }
    const active = loans.filter((l) => l.remaining > 0)
    const late = active.filter((l) => l.due_date && l.due_date < day)
    const repayments = movements.filter((m) => m.kind === 'repayment' && inPeriod(period, m.date))
    const total = (rows: { remaining: number }[]) => round2(rows.reduce((t, l) => t + l.remaining, 0))
    const dueCell = (due: string) => !due ? '—' : due >= day ? due
      : `${due} ${chip(`متأخرة ${Math.round((Date.parse(day) - Date.parse(due)) / 86_400_000)} يوم`, 'amber')}`

    const rows = active.map((l) => [
      l.issue_date, esc(l.party) + (l.notes ? `<div class="muted small">${esc(l.notes)}</div>` : ''), TYPE[l.party_type],
      money(l.amount), money(l.repaid), money(l.remaining), dueCell(l.due_date), name(l.account_id),
      l.repaid || isLocked(settings, l.issue_date) ? '' : form('delete-loan', hidden({ id: l.id }), 'حذف', 'حذف هذه السلفة؟', 'btn'),
    ])

    const add = panel('سلفة جديدة', form('add-loan',
      field('الصفة', select('party_type', [['customer', 'عميل'], ['employee', 'موظف (سداد نقدي)'], ['other', 'أخرى']]))
      + field('المستفيد', input('party', 'text', '', 'required list="parties"'))
      + `<datalist id="parties">${[...new Set(customers.map((c) => c.name))].map((c) => `<option value="${esc(c)}">`).join('')}</datalist>`
      + field('المبلغ', input('amount', 'number')) + field('تاريخ الإصدار', input('date', 'date', day))
      + field('تاريخ الاستحقاق', input('due_date', 'date', '', ''))
      + field('من حساب', select('account_id', accountOptions(accounts), accounts[0]?.id, ''))
      + field('ملاحظات', input('notes', 'text', '', ''))
      + `<label><input type="checkbox" name="carried"> رصيد سابق (أدخل المتبقي، ولا يخرج من حساب)</label>`, 'تسجيل'))

    const repay = !active.length || !accounts.length ? '' : panel('تسجيل سداد', form('repay-loan',
      field('السلفة', select('loan_id', active.map((l) => [l.id, `${l.party} · المتبقي ${money(l.remaining)} · ${l.issue_date}`])))
      + field('المبلغ المسدد', input('amount', 'number')) + field('إلى حساب', select('account_id', accountOptions(accounts)))
      + field('التاريخ', input('date', 'date', day)), 'تسجيل السداد'))

    return {
      subtitle: 'السلف الصادرة وسدادها. سلف الموظفين المخصومة من الراتب تسجل من تبويب الرواتب.',
      body: kpis([
        ['المتبقي على المستفيدين', total(active), `${active.length} سلفة`], ['متأخرة السداد', total(late), `${late.length} سلفة`],
        ['المسدد في الفترة', round2(repayments.reduce((t, m) => t + m.amount, 0)), period.label],
      ]) + add + repay
        + table('السلف القائمة', ['التاريخ', 'المستفيد', 'الصفة', 'المبلغ', 'المسدد', 'المتبقي', 'الاستحقاق', 'من حساب', ''], rows)
        + table('دفعات السداد في الفترة', ['التاريخ', 'المستفيد', 'المبلغ', 'إلى حساب', ''], repayments.map((m) => [
          m.date, esc(m.description), money(m.amount), name(m.account_id),
          isLocked(settings, m.date) ? chip('مقفل') : form('delete-repayment', hidden({ id: m.ref }), 'حذف', 'حذف دفعة السداد؟', 'btn')]))
        + table('السلف المسددة', ['التاريخ', 'المستفيد', 'المبلغ'],
          loans.filter((l) => l.remaining <= 0 && inPeriod(period, l.issue_date)).map((l) => [l.issue_date, esc(l.party), money(l.amount)])),
    }
  },

  async salaries({ db, tenantId, period }, settings) {
    const [fromMonth, toMonth] = months(period)
    const [sales, accounts, employees] = await Promise.all([
      listSales(db, tenantId, settings), listAccounts(db, tenantId), listEmployees(db, tenantId),
    ])
    const [payroll, usual] = await Promise.all([listPayroll(db, tenantId, fromMonth, toMonth, sales), defaultAccounts(db, tenantId)])
    const day = today()
    const general: [unknown, string][] = [['', 'الحساب العام'], ...accountOptions(accounts)]
    const due = payroll.filter((p) => p.status === 'due')
    const sum = (pick: (p: (typeof payroll)[number]) => number) => round2(payroll.reduce((t, p) => t + pick(p), 0))
    const STATUS = { due: chip('بانتظار الدفع', 'amber'), paid: chip('مدفوع', 'green'), unposted: chip('مدفوع بلا حساب') }

    const dueMonths = [...new Set(due.map((p) => p.month))]
    const payMonth = dueMonths.length === 1 ? dueMonths[0] : ''
    const pay = !due.length ? '' : !accounts.length ? `<p class="card">${NEEDS_ACCOUNT}</p>`
      : !payMonth ? `<section class="card"><h2>دفع المستحق</h2><p class="muted">الدفع شهراً بشهر. اختر الشهر:</p><div class="tabs2">${dueMonths.map((m) =>
        `<a href="${url('salaries')}?y=${m.slice(0, 4)}&amp;p=${m.slice(5)}">${m}</a>`).join('')}</div></section>`
      : `<section class="card"><h2>دفع المستحق</h2>${form('pay-salaries', hidden({ month: payMonth, expected: round2(due.reduce((t, p) => t + p.net, 0)) })
        + field('الحساب العام', select('account_id', accountOptions(accounts))) + field('تاريخ الدفع', input('date', 'date', day)),
        `دفع ${money(round2(due.reduce((t, p) => t + p.net, 0)))}`, `سيتم دفع ${due.length} راتب لشهر ${payMonth} وتحديثها في الموارد البشرية. متابعة؟`, 'btn primary', 'id="payForm"')}
        <p class="muted small">يدفع كل راتب من الحساب المحدد في صفه، ومن لم يحدد له حساب فمن الحساب العام.</p></section>`

    const usualAccounts = !accounts.length || !employees.length ? '' : panel('الحساب المعتاد لكل موظف',
      table('', ['الموظف', 'الحساب'], employees.map((e) => [esc(e.name), form('employee-account',
        hidden({ employee_id: e.id }) + select('account_id', [['', '— لم يحدد —'], ...accountOptions(accounts)], usual.get(e.id) ?? '', ''), 'حفظ')])))

    const advance = accounts.length && employees.length ? panel('تسجيل سلفة موظف', form('add-advance',
      field('الموظف', select('employee_id', employees.map((e) => [e.id, e.name]))) + field('المبلغ', input('amount', 'number'))
      + field('القسط الشهري', input('instalment', 'number')) + field('من حساب', select('account_id', accountOptions(accounts)))
      + `<label><input type="checkbox" name="carried"> رصيد سلفة سابقة (أدخل المتبقي، ولا يخرج من حساب)</label>`
      + field('التاريخ', input('date', 'date', day)), 'تسجيل')) : ''

    return {
      subtitle: 'مسير الموارد البشرية نفسه، مع العمولات وأقساط السلف تلقائياً',
      actions: `<a class="btn" href="/admin/hr/salaries">إعداد المسير</a>`,
      body: kpis([
        ['صافي المسير', sum((p) => p.net), `${payroll.length} راتب`], ['منها عمولات', sum((p) => p.commission), 'من المحصّل'],
        ['أقساط سلف مخصومة', sum((p) => p.advance), 'تسدد سلف الموظفين'],
      ]) + table('المسير', ['الشهر', 'الموظف', 'الأساسي', 'البدلات', 'إضافي ومكافآت', 'العمولات', 'قسط السلفة', 'خصومات', 'الصافي', 'من حساب', 'الحالة'],
        payroll.map((p) => [p.month, esc(p.name), money(p.basic), money(p.allowances), money(p.extras), money(p.commission),
          money(p.advance), money(p.deductions), money(p.net),
          p.status === 'due' && payMonth && accounts.length
            ? select(`account_${p.salaryId}`, general, usual.get(p.employeeId) ?? '', 'form="payForm" aria-label="حساب الدفع"')
            : esc(accounts.find((a) => a.id === p.accountId)?.name),
          p.status === 'unposted' && accounts.length
            ? STATUS.unposted + form('post-salary', hidden({ salary_id: p.salaryId }) + select('account_id', accountOptions(accounts), usual.get(p.employeeId) ?? '')
              + input('date', 'date', day), 'ترحيل') : STATUS[p.status]]),
        ['الإجمالي', '', money(sum((p) => p.basic)), money(sum((p) => p.allowances)), money(sum((p) => p.extras)),
          money(sum((p) => p.commission)), money(sum((p) => p.advance)), money(sum((p) => p.deductions)), money(sum((p) => p.net)), '', ''],
        'الأساسي والبدلات والخصومات من الموارد البشرية. تنشأ الرواتب هناك، وتدفع من هنا.') + pay + usualAccounts + advance,
    }
  },

  async expenses({ db, tenantId, period }, settings) {
    const [accounts, movements] = await Promise.all([listAccounts(db, tenantId), listMovements(db, tenantId)])
    const day = today()
    const names = new Map(accounts.map((a) => [a.id, a.name]))
    const rows = movements.filter((m) => inPeriod(period, m.date) && !['sale', 'receipt', 'salary', 'loan', 'repayment'].includes(m.kind))
    const LABEL: Record<string, string> = { expense: 'مصروف', income: 'إيراد', advance: 'سلفة', transfer_in: 'تحويل وارد', transfer_out: 'تحويل صادر' }
    const add = !accounts.length ? `<p class="card">${NEEDS_ACCOUNT}</p>` : panel('مصروف أو إيراد جديد', form('add-entry',
      field('النوع', select('kind', [['expense', 'مصروف'], ['income', 'إيراد']]))
      + field('البند', input('category', 'text')) + field('المبلغ', input('amount', 'number'))
      + field('الحساب', select('account_id', accountOptions(accounts))) + field('التاريخ', input('date', 'date', day))
      + field('البيان', input('description', 'text', '', '')), 'حفظ'))
    return {
      subtitle: 'المصروفات والإيرادات الأخرى والسلف',
      body: add + (accounts.length ? panel('استيراد من Excel',
        `<p class="muted small">الأعمدة: ${EXCEL_COLUMNS.join('، ')}. النوع «مصروف» أو «إيراد»، والحساب باسمه كما هو في النظام.</p>
         <form id="importForm"><button type="button" class="btn" onclick="downloadTemplate()">تنزيل القالب</button>
         <input type="file" name="file" accept=".xlsx,.xls,.csv" required aria-label="ملف Excel">
         <label><input type="checkbox" name="allow_duplicates"> استيراد الصفوف المطابقة لحركات مسجلة</label>
         <button class="btn primary">استيراد</button></form>`) : '') + table('الحركات', ['التاريخ', 'النوع', 'البند', 'البيان', 'الحساب', 'المبلغ', ''],
        rows.map((m) => [m.date, LABEL[m.kind], esc(m.category), esc(m.description), m.account_id ? esc(names.get(m.account_id)) : chip('رصيد سابق'), money(Math.abs(m.amount)),
          isLocked(settings, m.date) ? chip('مقفل') : form('delete-entry', hidden({ id: m.ref }), 'حذف', 'حذف هذه الحركة؟', 'btn')])),
    }
  },

  async reports({ db, tenantId, period }, settings) {
    const [accounts, movements, sales, owners] = await Promise.all([
      listAccounts(db, tenantId), listMovements(db, tenantId), listSales(db, tenantId, settings),
      listOwners(db, tenantId),
    ])
    const { from, to } = period
    // Carried-over balances (account 0) are not cash.
    const rows = movements.filter((m) => m.account_id && inPeriod(period, m.date))
    const total = (kind: string) => round2(rows.filter((m) => m.kind === kind).reduce((t, m) => t + Math.abs(m.amount), 0))
    const received = round2(total('sale') + total('receipt')), income = total('income'), expenses = total('expense'), salaries = total('salary')
    const categories = new Map<string, number>()
    for (const m of rows.filter((m) => m.kind === 'expense')) categories.set(m.category, (categories.get(m.category) ?? 0) - m.amount)
    const drafts = sales.filter((x) => x.status === 'draft').length
    const vat = round2(((received + income) * settings.vat_pct) / (100 + settings.vat_pct))
    const net = round2(received + income - expenses - salaries)
    const profit = round2(net - vat)

    // Closing the period: what each account earned and spent, the profit, and each owner's share of it.
    const closing = accounts.map((a) => {
      const own = rows.filter((m) => m.account_id === a.id)
      const sum = (...kinds: string[]) => round2(own.reduce((t, m) => t + (kinds.includes(m.kind) ? Math.abs(m.amount) : 0), 0))
      return { name: a.name, inn: sum('sale', 'receipt', 'income'), out: sum('expense', 'salary') }
    })
    const taken = round2(owners.reduce((t, o) => t + o.pct, 0))
    const close = table('تقفيل الفترة حسب الحسابات', ['الحساب', 'المقبوضات والإيرادات', 'المصروفات والرواتب', 'الصافي'],
      closing.map((c) => [esc(c.name), money(c.inn), money(c.out), money(round2(c.inn - c.out))]),
      ['الإجمالي', money(round2(received + income)), money(round2(expenses + salaries)), money(net)],
      `الربح = الصافي (${money(net)}) ناقص الضريبة التقديرية (${money(vat)}) = <b>${money(profit)}</b>. السلف والتحويلات لا تدخل فيه.`)
      + table('توزيع الأرباح على الشركاء', ['الشريك', 'النسبة %', 'الحصة', ''], [
        ...owners.map((o) => [esc(o.name), money(o.pct), money(round2((profit * o.pct) / 100)),
          form('delete-owner', hidden({ id: o.id }), 'حذف', `حذف ${o.name}؟`, 'btn')]),
        ...(owners.length && taken < 99.99 ? [['غير موزع', money(round2(100 - taken)), money(round2((profit * (100 - taken)) / 100)), '']] : []),
      ])
      + (taken < 99.99 ? panel('إضافة شريك', form('add-owner',
        field('الاسم', input('name', 'text')) + field('النسبة %', input('pct', 'number')), 'إضافة')) : '')

    return {
      subtitle: period.label,
      actions: `<button class="btn" onclick="print()">طباعة</button>`,
      body: kpis([
        ['المقبوضات والإيرادات', round2(received + income), 'المرحّلة إلى الحسابات'], ['المصروفات', expenses, ''],
        ['الرواتب والعمولات', salaries, ''], ['صافي الربح', profit, 'بعد الضريبة التقديرية'],
      ])
        + (drafts ? `<p class="card">${drafts} مسودة لم تقبل بعد، وغير محتسبة هنا.</p>` : '')
        + close
        + table('المصروفات حسب البند', ['البند', 'المبلغ'], [...categories].sort((a, b) => b[1] - a[1]).map(([k, v]) => [esc(k), money(round2(v))]),
          ['الإجمالي', money(expenses)])
        + commissionReports(sales, settings, from, to)
        + table('الحركات', ['التاريخ', 'المصدر', 'البند', 'البيان', 'الحساب', 'وارد', 'صادر'], rows.map((m) => [
          m.date, KIND[m.kind]?.[0] ?? esc(m.kind), esc(m.category), esc(m.description), esc(accounts.find((a) => a.id === m.account_id)?.name),
          m.amount > 0 ? money(m.amount) : '', m.amount < 0 ? money(-m.amount) : '']))
        + `<p class="card muted">ضريبة القيمة المضافة التقديرية ضمن المقبوضات (${settings.vat_pct}%): <b>${money(vat)}</b>. تقدير للمتابعة وليس إقراراً ضريبياً.</p>`,
    }
  },

  async rules({ db, tenantId }, settings) {
    const [employees, staff, users, rules] = await Promise.all([
      listEmployees(db, tenantId), staffMap(db, tenantId),
      db.prepare(`SELECT DISTINCT u.id, u.full_name FROM customers c JOIN users u ON u.id = c.assigned_to AND u.tenant_id = c.tenant_id
                  WHERE c.tenant_id = ? ORDER BY u.full_name`).bind(tenantId).all<{ id: number; full_name: string }>(),
      staffRules(db, tenantId),
    ])
    const options: [unknown, string][] = [['', '— لم يحدد —'], ...employees.map((e): [unknown, string] => [e.id, e.name])]
    const lock = settings.locked_through


    return {
      subtitle: 'النسب وربط الموظفين وإقفال الأشهر',
      body: `<section class="card"><h2>النسب العامة</h2>${form('settings',
        field('حصة الموظف الافتراضية %', input('employee_pct', 'number', settings.employee_pct))
        + field('الإشراف الافتراضي % (من حصة الموظف)', input('supervision_pct', 'number', settings.supervision_pct))
        + field('مسؤول التمويل %', input('officer_pct', 'number', settings.officer_pct))
        + field('المتعاون %', input('collab_pct', 'number', settings.collab_pct))
        + field('الضريبة %', input('vat_pct', 'number', settings.vat_pct))
        + field('تنشأ مسودات للعملاء المكتملين ابتداءً من', input('start_date', 'date', settings.start_date)), 'حفظ')}</section>`
        + table('قواعد كل موظف', ['الموظف', 'نسبته ومشرفه ونسبة إشرافه على غيره'], employees.map((e) => {
          const rule = rules.get(e.id)
          return [esc(e.name), form('staff-rule', hidden({ employee_id: e.id })
            + field('نسبته %', input('pct', 'number', rule?.pct ?? settings.employee_pct))
            + field('مشرفه', select('supervisor_id', options.filter(([id]) => id !== e.id), rule?.supervisor_id ?? '', ''))
            + field('نسبة إشرافه %', input('supervision_pct', 'number', rule?.supervision_pct ?? settings.supervision_pct)), 'حفظ')]
        }))
        + table('ربط حسابات المستخدمين بملفات الموظفين', ['المستخدم المسند إليه العملاء', 'الموظف في الموارد البشرية'],
          (users.results || []).map((u) => [esc(u.full_name),
            form('link-staff', hidden({ user_id: u.id }) + select('employee_id', options, staff.get(u.id) ?? '', ''), 'حفظ')]))
        + `<section class="card"><h2>إقفال الأشهر</h2><p class="muted">${lock ? `مقفل حتى ${lock} وما قبله.` : 'لا يوجد شهر مقفل.'}</p>
          ${form('lock', field('أقفل حتى شهر', input('month', 'month', lock || today().slice(0, 7))), 'إقفال', 'لن تقبل أي حركة بتاريخ داخل الأشهر المقفلة. متابعة؟')}
          ${lock ? form('lock', hidden({ month: '' }), 'إلغاء الإقفال', 'إلغاء إقفال الأشهر؟') : ''}</section>`,
    }
  },
}

/** Commission statements for a period: what each person earned in it, and what is still owed to them. */
function commissionReports(sales: Sale[], settings: Settings, from: string, to: string) {
  const after = new Date(Date.parse(to) + 86_400_000).toISOString().slice(0, 10)
  type Line = { name: string; employee: string; count: number; net: number; earned: number; base: number; due: number }
  const groups = Object.fromEntries(ROLES.map((role) => [role, new Map<string, Line>()])) as Record<Role, Map<string, Line>>
  for (const c of sales) {
    const net = netBefore(c, settings, after) - netBefore(c, settings, from)
    const amounts = shareAmounts(net, c, settings)
    for (const role of ROLES) {
      const x = c.shares[role]
      if (!x.name || (!net && !x.due)) continue
      // Supervision is listed per supervised employee.
      const employee = role === 'supervisor' ? c.shares.employee.name : ''
      const line = groups[role].get(x.name + '|' + employee)
        ?? { name: x.name, employee, count: 0, net: 0, earned: 0, base: 0, due: 0 }
      if (net) line.count++
      line.net += net
      line.earned += amounts[role]
      line.base += amounts.employee
      line.due += x.due
      groups[role].set(x.name + '|' + employee, line)
    }
  }
  const lines = (role: Role) => [...groups[role].values()].sort((a, b) => b.earned - a.earned)
  const sum = (rows: Line[], k: 'count' | 'net' | 'earned' | 'base' | 'due') => money(round2(rows.reduce((t, r) => t + r[k], 0)))
  const statement = (role: Role, title: string) => {
    const rows = lines(role)
    return table(title, ['الاسم', 'عدد العمليات', 'الصافي', 'العمولة في الفترة', 'المتبقي دون دفع'],
      rows.map((r) => [esc(r.name), money(r.count), money(round2(r.net)), money(round2(r.earned)), money(round2(r.due))]),
      ['الإجمالي', sum(rows, 'count'), sum(rows, 'net'), sum(rows, 'earned'), sum(rows, 'due')])
  }
  const supervision = lines('supervisor')
  const ranked = [...lines('employee')].sort((a, b) => b.net - a.net)
  return statement('employee', 'عمولات الموظفين')
    + table('عمولات الإشراف', ['المشرف', 'الموظف', 'عدد العمليات', 'عمولة الموظف', 'عمولة الإشراف', 'المتبقي دون دفع'],
      supervision.map((r) => [esc(r.name), esc(r.employee) || '—', money(r.count), money(round2(r.base)), money(round2(r.earned)), money(round2(r.due))]),
      ['الإجمالي', '', sum(supervision, 'count'), sum(supervision, 'base'), sum(supervision, 'earned'), sum(supervision, 'due')])
    + statement('officer', 'عمولات مسؤولي التمويل') + statement('collab', 'عمولات المتعاونين')
    + table('ترتيب الموظفين', ['الترتيب', 'الموظف', 'عدد العمليات', 'الصافي', 'العمولة'],
      ranked.map((r, i) => [money(i + 1), esc(r.name), money(r.count), money(round2(r.net)), money(round2(r.earned))]))
}

const CSS = `

.acc .module{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;padding:16px 24px;background:linear-gradient(90deg,#2563eb,#1e40af);color:#fff}
.acc .module strong{display:block;font-size:20px}.acc .module strong i{margin-left:10px}
.acc .module small{font-size:12px;opacity:.85}
.acc .backbar{background:rgba(248,250,252,.9);border-bottom:1px solid rgba(226,232,240,.9)}
.acc .backbar>div{max-width:1300px;margin:0 auto;padding:6px 24px}
.acc .backbar a{font-size:14px;font-weight:500;color:#2563eb;text-decoration:none}
.acc .backbar a:hover{color:#1e40af;text-decoration:underline;text-underline-offset:2px}
.acc a{color:#1d4ed8}
.acc nav.tabs{display:flex;overflow-x:auto;overflow-y:hidden;background:#fff;border-bottom:1px solid #e5e7eb;padding:0 12px}
.acc nav.tabs a{display:flex;align-items:center;min-height:48px;padding:0 18px;white-space:nowrap;text-decoration:none;color:#374151;border-bottom:3px solid transparent;flex:none}
.acc nav.tabs a.on{color:#1d4ed8;border-color:#1d4ed8;font-weight:700}
.acc main{padding:24px;display:flex;flex-direction:column;gap:18px;max-width:1300px;margin:0 auto}
.acc header{display:flex;flex-wrap:wrap;gap:12px;justify-content:space-between;align-items:center}
.acc h1{font-size:20px;font-weight:700;margin:0}.acc h2{font-size:16px;font-weight:700;margin:0 0 12px}
.acc .card{background:#fff;border:1px solid #e5e7eb;border-radius:12px;padding:18px;margin:0}
.acc .kpis{display:flex;flex-wrap:wrap;gap:16px}.acc .kpis>div{flex:1 1 180px}
.acc .big{font-size:28px;font-weight:700;margin-top:6px}
.acc .muted{color:#4b5563}.acc .small{font-size:12px;margin-top:6px}
.acc .scroll{overflow-x:auto}
.acc table{width:100%;border-collapse:collapse;font-size:13px}
.acc th{text-align:right;font-size:12px;color:#4b5563;background:#f9fafb;padding:10px;border-bottom:1px solid #e5e7eb}
.acc td{padding:11px 10px;border-bottom:1px solid #f3f4f6;vertical-align:middle}
.acc tfoot td{font-weight:700;background:#f9fafb}.acc td.empty{text-align:center;color:#4b5563}
.acc td form{display:flex;flex-wrap:wrap;gap:6px}
.acc .chip{display:inline-block;padding:3px 10px;border-radius:999px;font-size:12px;background:#f3f4f6;color:#374151;white-space:nowrap}
.acc .chip.blue{background:#eff6ff;color:#1e40af}.acc .chip.green{background:#ecfdf5;color:#065f46}.acc .chip.amber{background:#fffbeb;color:#92400e}
.acc summary{cursor:pointer;font-weight:700}.acc details form,.acc section>form{display:flex;flex-wrap:wrap;gap:12px;align-items:end;margin-top:12px}
.acc label span{display:block;font-size:12px;color:#4b5563;margin-bottom:4px}
.acc input,.acc select{border:1px solid #d1d5db;border-radius:8px;padding:8px 10px;min-height:40px;font:inherit;font-size:13px;background:#fff}
.acc .btn{display:inline-flex;align-items:center;border:1px solid #d1d5db;background:#fff;color:#1f2937;border-radius:8px;padding:8px 16px;min-height:40px;font:inherit;font-size:13px;font-weight:600;cursor:pointer;text-decoration:none}
.acc .btn.primary{background:#1d4ed8;border-color:#1d4ed8;color:#fff}.acc .btn:disabled{opacity:.5}
.acc .inline{display:flex;gap:8px;align-items:center}.acc .actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.acc .tabs2{display:flex;flex-wrap:wrap;gap:8px}.acc .tabs2 a{padding:8px 14px;border-radius:8px;background:#fff;border:1px solid #e5e7eb;text-decoration:none}
.acc .tabs2 a.on{background:#1d4ed8;color:#fff}
.acc th.act,.acc td.act{width:1%;white-space:nowrap}
.acc .menu summary{display:inline-flex;align-items:center;gap:8px;list-style:none;border:1px solid #d1d5db;border-radius:8px;padding:6px 12px;font-size:12.5px;font-weight:600;background:#fff}
.acc .menu summary::-webkit-details-marker{display:none}.acc .menu summary i{font-size:10px}
.acc .menu .items{position:fixed;z-index:80;min-width:180px;background:#fff;border:1px solid #e5e7eb;border-radius:10px;box-shadow:0 12px 30px rgba(15,23,42,.18);padding:6px}
.acc .menu .items form{display:block;margin:0}
.acc .menu .item{display:block;width:100%;text-align:right;border:0;background:none;padding:9px 12px;border-radius:7px;font:inherit;font-size:13px;color:#1f2937;text-decoration:none;cursor:pointer}
.acc .menu a.item:hover,.acc .menu button.item:hover{background:#f3f4f6}
.acc input[type=search]{max-width:320px}
.acc dialog{border:0;border-radius:14px;padding:0;width:min(720px,94vw);max-height:90vh;box-shadow:0 24px 60px rgba(15,23,42,.35)}
.acc dialog::backdrop{background:rgba(15,23,42,.5)}
.acc .dhead{display:flex;justify-content:space-between;align-items:center;padding:16px 20px;border-bottom:1px solid #e5e7eb}
.acc .dhead h2{margin:0}.acc .dhead a{color:#6b7280;padding:6px}
.acc .dbody{padding:18px 20px;display:flex;flex-direction:column;gap:12px}
.acc .grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(240px,1fr));gap:12px}
.acc .grid input,.acc .grid select{width:100%}
.acc .calc{display:flex;flex-wrap:wrap;gap:8px 22px;margin-top:14px;padding:12px 14px;background:#f8fafc;border:1px solid #e5e7eb;border-radius:10px;font-size:12px;color:#4b5563}
.acc .calc b{display:block;font-size:16px;color:#111827}
.acc .dfoot{display:flex;flex-wrap:wrap;gap:8px;margin-top:16px}
.acc .error{background:#fef2f2;border:1px solid #fecaca;color:#991b1b;border-radius:8px;padding:12px}
@media print{#global-persistent-sidebar,.acc .backbar,.acc nav.tabs,.acc .period,.acc .actions{display:none!important}body{margin:0!important}}
`

const SCRIPT = `
document.addEventListener('submit', async (e) => {
  const f = e.target.closest('form[data-action]')
  if (!f) return
  e.preventDefault()
  if (f.dataset.confirm && !confirm(f.dataset.confirm)) return
  await send(f.dataset.action, Object.fromEntries(new FormData(f, e.submitter)), e.submitter || f.querySelector('button'), f.dataset.next)
})

document.addEventListener('change', (e) => {
  const fill = e.target.selectedOptions?.[0]?.dataset.fill
  if (!fill) return
  for (const [name, value] of Object.entries(JSON.parse(fill))) {
    const control = e.target.form.elements[name]
    if (control) control.value = value
  }
})

document.getElementById('importForm')?.addEventListener('submit', async (e) => {
  e.preventDefault()
  const f = e.target, button = f.querySelector('.primary')
  try {
    const rows = await readImport(f.elements.file.files[0])
    if (!rows.length) throw new Error('الملف لا يحتوي على صفوف')
    const sum = (kind) => rows.filter((r) => r.kind === kind).reduce((t, r) => t + (Number(r.amount) || 0), 0).toLocaleString('en-US')
    if (!confirm('استيراد ' + rows.length + ' حركة: مصروفات ' + sum('مصروف') + ' وإيرادات ' + sum('إيراد') + '. متابعة؟')) return
    await send('import-entries', { rows, allow_duplicates: f.elements.allow_duplicates.checked }, button)
  } catch (error) {
    fail(error.message || 'تعذرت قراءة الملف')
  }
})

// The entry and refund forms: opened as a modal, closed back to the list.
const dialog = document.getElementById('accDialog')
if (dialog) {
  dialog.showModal()
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); location.assign(dialog.querySelector('.dhead a').href) })
}

const saleForm = document.getElementById('saleForm')
function calc() {
  const f = saleForm.elements, n = (name) => Number(f[name]?.value) || 0, d = saleForm.dataset
  const amount = n('amount'), tax = amount * Number(d.vat) / (100 + Number(d.vat))
  const net = Math.max(0, amount - tax - n('refund'))
  const employee = net * n('pct') / 100
  const parts = [['الضريبة', tax], ['الصافي', net], ['عمولة الموظف', employee],
    ['الإشراف', f.supervisor_id.value ? employee * n('supervision_pct') / 100 : 0],
    ['مسؤول التمويل', f.officer_id.value ? net * n('officer_pct') / 100 : 0],
    ['المتعاون', f.collab_id.value ? net * n('collab_pct') / 100 : 0]]
  const left = net - parts.slice(2).reduce((t, p) => t + p[1], 0)
  document.getElementById('saleCalc').replaceChildren(...[...parts, ['الصافي بعد العمولات', left]].map(([label, value]) => {
    const box = document.createElement('div'), figure = document.createElement('b')
    figure.textContent = value.toLocaleString('en-US', { maximumFractionDigits: 2 })
    box.append(label, figure)
    return box
  }))
}
if (saleForm) {
  calc()
  saleForm.addEventListener('input', calc)
  saleForm.addEventListener('change', () => setTimeout(calc))
}

document.querySelectorAll('input[data-filter]').forEach((box) => box.addEventListener('input', () => {
  document.querySelectorAll('#' + box.dataset.filter + ' tbody tr').forEach((row) => {
    row.hidden = !row.textContent.includes(box.value.trim())
  })
}))

// Row menus float above the table, so the scrolling area does not clip them.
document.addEventListener('toggle', (e) => {
  const menu = e.target
  if (!menu.classList?.contains('menu') || !menu.open) return
  document.querySelectorAll('.menu[open]').forEach((other) => { if (other !== menu) other.open = false })
  const at = menu.querySelector('summary').getBoundingClientRect(), items = menu.querySelector('.items')
  items.style.top = Math.min(at.bottom + 4, innerHeight - items.offsetHeight - 8) + 'px'
  items.style.left = Math.max(8, at.right - items.offsetWidth) + 'px'
}, true)
const closeMenus = (e) => document.querySelectorAll('.menu[open]').forEach((m) => { if (!m.contains(e.target)) m.open = false })
document.addEventListener('click', closeMenus)
window.addEventListener('scroll', closeMenus, true)

function fail(message) {
  const box = document.querySelector('#accDialog .error') || document.getElementById('accError')
  box.textContent = message
  box.hidden = false
  box.scrollIntoView({ block: 'center' })
}

async function send(action, payload, button, next) {
  button.disabled = true
  document.querySelectorAll('.acc .error').forEach((box) => { box.hidden = true })
  const res = await fetch('/api/accounting/' + action, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  }).catch(() => null)
  if (res && res.ok) return next ? location.assign(next) : location.reload()
  const body = res ? await res.json().catch(() => ({})) : {}
  fail(body.error || 'تعذر الحفظ. حاول مرة أخرى.')
  button.disabled = false
}
`

const shell = (title: string, body: string) => `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${esc(title)}</title>
<link href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css" rel="stylesheet">
<style>body{margin:0;background:#f3f4f6;font-family:system-ui,'Segoe UI',Tahoma,sans-serif;color:#111827}*{box-sizing:border-box}${CSS}${PERIOD_CSS}</style></head>
<body><div class="acc">${body}</div><script src="https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js"></script><script>${EXCEL_SCRIPT}${SCRIPT}${PERIOD_SCRIPT}</script></body>
</html>`

/** Tabs where the period does not apply. */
const NO_PERIOD: Tab[] = ['rules']

/** Keeps the chosen period on every link inside the module. */
const keepPeriod = (html: string, qs: string) => !qs ? html : html.replace(
  /href="(\/admin\/accounting[^"?]*)(?:\?([^"]*))?"/g,
  (link, path, query = '') => /(^|&|;)(y|from|to)=/.test(query) ? link
    : `href="${path}?${query ? query + '&amp;' : ''}${qs.replace(/&/g, '&amp;')}"`
)

export async function renderTab(tab: Tab, context: Omit<PageContext, 'period'>): Promise<string> {
  const ctx: PageContext = { ...context, period: parsePeriod(context.query, today()) }
  const settings = await getSettings(ctx.db, ctx.tenantId)
  await syncDrafts(ctx.db, ctx.tenantId, settings)
  const [view, years] = await Promise.all([VIEWS[tab](ctx, settings), listYears(ctx.db, ctx.tenantId)])
  const tabs = (Object.keys(TABS) as Tab[]).filter((t) => !NO_PERIOD.includes(t)).map((t) =>
    `<a href="${url(t)}"${t === tab || (t === 'sales' && tab === 'rules') ? ' class="on" aria-current="page"' : ''}>${TABS[t]}</a>`).join('')
  const account = ctx.query('account')
  const picker = NO_PERIOD.includes(tab) ? '' : periodPicker(ctx.period, url(tab), years, account ? { account: String(Number(account)) } : {})
  const excel = NO_PERIOD.includes(tab) ? ''
    : `<button class="btn" onclick="exportExcel('${TABS[tab]} ${ctx.period.label.replace(/[^\p{L}\p{N} -]/gu, '')}')"><i class="fas fa-file-excel"></i>&nbsp;تصدير Excel</button>`
  return shell(`${TABS[tab]} — ${ctx.company}`, keepPeriod(`<div class="backbar"><div><a href="/admin/panel">← العودة للوحة الرئيسية</a></div></div>
<div class="module">
<div><strong><i class="fas fa-sack-dollar"></i>النظام المالي</strong><small>${esc(ctx.company)}</small></div>
${picker}
</div>
<nav class="tabs" aria-label="أقسام النظام المالي">${tabs}</nav>
<main>
<header><div><h1>${TABS[tab]}</h1><div class="muted small">${view.subtitle}</div></div>
<div class="actions">${settings.locked_through ? chip('مقفل حتى ' + settings.locked_through) : ''}${view.actions ?? ''}${excel}</div></header>
<div id="accError" class="error" role="alert" hidden></div>
${view.body}
</main>`, ctx.period.qs))
}

export const renderDisabledPage = () =>
  shell('النظام المالي', '<main><p class="card">النظام المالي غير مفعّل لهذه الشركة.</p></main>')
