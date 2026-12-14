/** Browser script: Excel export of the tables on screen, and import of expenses and income. */
export const EXCEL_COLUMNS = ['التاريخ', 'النوع', 'البند', 'المبلغ', 'الحساب', 'البيان']

export const EXCEL_SCRIPT = `
const COLUMNS = ${JSON.stringify(EXCEL_COLUMNS)}
const clean = (s) => s.replace(/[\\u200e\\u200f]/g, '').replace(/\\s+/g, ' ').trim()
const rtlBook = () => Object.assign(XLSX.utils.book_new(), { Workbook: { Views: [{ RTL: true }] } })

function cellValue(cell) {
  const select = cell.querySelector('select')
  if (select) return select.selectedOptions[0]?.textContent ?? ''
  const copy = cell.cloneNode(true)
  copy.querySelectorAll('form, button').forEach((el) => el.remove())
  const text = clean(copy.textContent)
  return /^-?\\d[\\d,]*(\\.\\d+)?$/.test(text) ? Number(text.replace(/,/g, '')) : text
}

const dataCells = (row) => [...row.cells].filter((c) => !c.classList.contains('act'))

function exportExcel(name) {
  const book = rtlBook(), used = new Set()
  document.querySelectorAll('.acc main table').forEach((table, i) => {
    const title = clean(table.closest('section')?.querySelector('h2')?.textContent || name).replace(/[\\[\\]:*?\\/\\\\]/g, ' ').slice(0, 28)
    const sheet = XLSX.utils.aoa_to_sheet([...table.rows].map((row) => dataCells(row).map(cellValue)))
    sheet['!cols'] = dataCells(table.rows[0]).map(() => ({ wch: 18 }))
    XLSX.utils.book_append_sheet(book, sheet, used.has(title) ? title + ' ' + i : title)
    used.add(title)
  })
  if (used.size) XLSX.writeFile(book, name + '.xlsx')
}

function downloadTemplate() {
  const book = rtlBook()
  const sheet = XLSX.utils.aoa_to_sheet([COLUMNS])
  sheet['!cols'] = COLUMNS.map(() => ({ wch: 18 }))
  XLSX.utils.book_append_sheet(book, sheet, 'استيراد')
  XLSX.writeFile(book, 'قالب المصروفات والإيرادات.xlsx')
}

const latinDigits = (v) => String(v ?? '').replace(/[٠-٩]/g, (d) => d.charCodeAt(0) - 1632).replace(/٫/g, '.').trim()

/** YYYY-MM-DD from an Excel date cell, or from text written as year-month-day or day/month/year. */
function isoDate(v) {
  const pad = (n) => String(n).padStart(2, '0')
  if (typeof v === 'number') {
    const d = XLSX.SSF.parse_date_code(v)
    return d ? d.y + '-' + pad(d.m) + '-' + pad(d.d) : ''
  }
  const s = latinDigits(v)
  let m = s.match(/^(\\d{4})[-\\/](\\d{1,2})[-\\/](\\d{1,2})$/)
  if (m) return m[1] + '-' + pad(m[2]) + '-' + pad(m[3])
  m = s.match(/^(\\d{1,2})[-\\/](\\d{1,2})[-\\/](\\d{4})$/)
  return m ? m[3] + '-' + pad(m[2]) + '-' + pad(m[1]) : s
}

async function readImport(file) {
  // CSV is read as text so Arabic stays intact and dates are not guessed as month/day.
  const book = /\\.csv$/i.test(file.name)
    ? XLSX.read((await file.text()).replace(/^\\uFEFF/, ''), { type: 'string', raw: true })
    : XLSX.read(await file.arrayBuffer())
  const [head = [], ...lines] = XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]], { header: 1, defval: '' })
  const at = COLUMNS.map((c) => head.findIndex((h) => clean(String(h)) === c))
  const missing = COLUMNS.filter((c, i) => at[i] < 0 && c !== 'البيان')
  if (missing.length) throw new Error('أعمدة ناقصة: ' + missing.join('، '))
  return lines.map((line, i) => {
    const [date, kind, category, amount, account, description] = at.map((j) => (j < 0 ? '' : line[j]))
    return { line: i + 2, date: isoDate(date), kind: clean(String(kind)), category: clean(String(category)),
      amount: latinDigits(amount).replace(/,/g, ''), account: clean(String(account)), description: clean(String(description)) }
  }).filter((r) => r.date || r.kind || r.category || r.amount || r.account)
}
`
