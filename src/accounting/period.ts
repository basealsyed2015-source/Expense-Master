/** The module-wide period filter. It lives in the URL, so refresh and shared links keep it. */
export const MONTHS = ['يناير','فبراير','مارس','أبريل','مايو','يونيو','يوليو','أغسطس','سبتمبر','أكتوبر','نوفمبر','ديسمبر']
const QUARTERS: Record<string, [string, number, number]> = {
  q1: ['الربع الأول', 1, 3], q2: ['الربع الثاني', 4, 6], q3: ['الربع الثالث', 7, 9], q4: ['الربع الرابع', 10, 12],
}

export type Period = {
  year: string // 'YYYY', 'all', or '' for a custom range
  part: string // '', 'q1'..'q4' or '01'..'12'
  from: string // inclusive
  to: string // inclusive
  label: string
  /** Query string that reproduces this period; empty for the default (the current year). */
  qs: string
}

const isDate = (v?: string) => !!v && /^\d{4}-\d{2}-\d{2}$/.test(v)
const lastDay = (year: string, month: number) => new Date(Date.UTC(Number(year), month, 0)).toISOString().slice(0, 10)
const pad = (n: number) => String(n).padStart(2, '0')

export function parsePeriod(query: (name: string) => string | undefined, today: string): Period {
  const from = query('from'), to = query('to')
  if (isDate(from) || isDate(to)) {
    const a = isDate(from) ? from! : '', b = isDate(to) ? to! : ''
    return {
      year: '', part: '', from: a || '0000-01-01', to: b || '9999-12-31',
      label: a && b ? `${a} — ${b}` : a ? `من ${a}` : `حتى ${b}`,
      qs: new URLSearchParams({ ...(a && { from: a }), ...(b && { to: b }) }).toString(),
    }
  }
  const current = today.slice(0, 4)
  const y = query('y')
  if (y === 'all') return { year: 'all', part: '', from: '0000-01-01', to: '9999-12-31', label: 'كل السنوات', qs: 'y=all' }

  const year = y && /^\d{4}$/.test(y) ? y : current
  const p = query('p') ?? ''
  const month = /^(0[1-9]|1[0-2])$/.test(p) ? Number(p) : 0
  const part = QUARTERS[p] || month ? p : ''
  const [first, last] = QUARTERS[part] ? [QUARTERS[part][1], QUARTERS[part][2]] : month ? [month, month] : [1, 12]
  const name = QUARTERS[part]?.[0] ?? (month ? MONTHS[month - 1] : '')
  return {
    year, part, from: `${year}-${pad(first)}-01`, to: lastDay(year, last),
    label: name ? `${name} ${year}` : `سنة ${year}`,
    qs: year === current && !part ? '' : new URLSearchParams({ y: year, ...(part && { p: part }) }).toString(),
  }
}

export const inPeriod = (period: Period, date: string) => date >= period.from && date <= period.to

/** The step before or after: a month, a quarter or a year, matching what is selected. */
function step(period: Period, by: 1 | -1): Record<string, string> | null {
  if (!/^\d{4}$/.test(period.year)) return null
  let year = Number(period.year)
  if (!period.part) return { y: String(year + by) }
  const quarter = period.part.startsWith('q')
  const size = quarter ? 4 : 12
  let n = Number(quarter ? period.part.slice(1) : period.part) + by
  if (n < 1) { n = size; year-- }
  if (n > size) { n = 1; year++ }
  return { y: String(year), p: quarter ? `q${n}` : pad(n) }
}

/** The control in the module header. `path` is the current tab; `keep` are its own query parameters. */
export function periodPicker(period: Period, path: string, years: string[], keep: Record<string, string>): string {
  const href = (params: Record<string, string>) => `${path}?${new URLSearchParams({ ...keep, ...params })}`.replace(/&/g, '&amp;')
  const link = (text: string, params: Record<string, string>, on: boolean) =>
    `<a href="${href(params)}"${on ? ' class="on"' : ''}>${text}</a>`
  const year = /^\d{4}$/.test(period.year) ? period.year : years[years.length - 1]
  const arrow = (by: 1 | -1) => {
    const to = step(period, by)
    return to ? `<a class="step" href="${href(to)}" aria-label="${by < 0 ? 'الفترة السابقة' : 'الفترة التالية'}"><i class="fas fa-chevron-${by < 0 ? 'right' : 'left'}"></i></a>` : ''
  }
  const custom = period.year === ''
  return `<div class="period">${arrow(-1)}<details>
  <summary><i class="fas fa-calendar-alt"></i><span>${period.label}</span><i class="fas fa-chevron-down small"></i></summary>
  <div class="pop">
    <div class="group">السنة</div>
    <div class="chips">${years.map((y) => link(y, { y, ...(period.part && { p: period.part }) }, period.year === y)).join('')}${link('كل السنوات', { y: 'all' }, period.year === 'all')}</div>
    <div class="group">الربع</div>
    <div class="chips">${link('السنة كاملة', { y: year }, period.year === year && !period.part)}${Object.keys(QUARTERS).map((q) => link(QUARTERS[q][0], { y: year, p: q }, period.year === year && period.part === q)).join('')}</div>
    <div class="group">الشهر</div>
    <div class="months">${MONTHS.map((m, i) => link(m, { y: year, p: pad(i + 1) }, period.year === year && period.part === pad(i + 1))).join('')}</div>
    <div class="group">من تاريخ إلى تاريخ</div>
    <form method="get" action="${path}" class="range">${Object.entries(keep).map(([k, v]) => `<input type="hidden" name="${k}" value="${v.replace(/["<>&]/g, '')}">`).join('')}
      <input type="date" name="from" value="${custom && period.from > '0000-01-01' ? period.from : ''}" aria-label="من">
      <input type="date" name="to" value="${custom && period.to < '9999' ? period.to : ''}" aria-label="إلى">
      <button>تطبيق</button></form>
  </div>
</details>${arrow(1)}</div>`
}

export const PERIOD_CSS = `
.acc .period{display:flex;align-items:center;gap:4px;position:relative}
.acc .period .step,.acc .period summary{display:flex;align-items:center;justify-content:center;gap:10px;height:40px;border-radius:10px;background:rgba(255,255,255,.14);color:#fff;border:1px solid rgba(255,255,255,.28);cursor:pointer;list-style:none;padding:0;text-decoration:none}
.acc .period .step{width:36px}
.acc .period summary{min-width:210px;padding:0 14px;font-size:14px;font-weight:700}
.acc .period summary::-webkit-details-marker{display:none}
.acc .period summary .small{font-size:10px;margin:0;opacity:.8}
.acc .period .pop{position:absolute;top:48px;left:0;width:340px;max-width:92vw;background:#fff;color:#111827;border-radius:14px;box-shadow:0 18px 50px rgba(15,23,42,.25);padding:14px;z-index:70}
.acc .period .group{font-size:11px;color:#6b7280;margin:10px 0 6px}.acc .period .group:first-child{margin-top:0}
.acc .period .chips{display:flex;flex-wrap:wrap;gap:6px}
.acc .period .months{display:grid;grid-template-columns:repeat(4,1fr);gap:6px}
.acc .period .pop a{display:block;text-align:center;padding:7px 10px;border-radius:8px;background:#f3f4f6;color:#1f2937;text-decoration:none;font-size:12.5px;border:0}
.acc .period .pop a:hover{background:#dbeafe}
.acc .period .pop a.on{background:#1d4ed8;color:#fff;font-weight:700}
.acc .period .range{display:grid;grid-template-columns:1fr 1fr;gap:6px}
.acc .period .range input{min-width:0;width:100%;min-height:36px;padding:4px 8px}
.acc .period .range button{grid-column:1/-1;min-height:36px;border:0;border-radius:8px;background:#1d4ed8;color:#fff;padding:0 12px;font:inherit;font-size:12.5px;cursor:pointer}
@media (max-width:700px){.acc .period .pop{position:fixed;top:70px;left:4%}}
`

export const PERIOD_SCRIPT = `
document.addEventListener('click', (e) => {
  document.querySelectorAll('.period details[open]').forEach((d) => { if (!d.contains(e.target)) d.open = false })
})
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') document.querySelectorAll('.period details[open]').forEach((d) => { d.open = false })
})
`
