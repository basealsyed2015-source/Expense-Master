/**
 * Full-page ad (follow-up) form. Create mode posts to /api/follow-ups/manual (ad + first task);
 * edit mode (options.edit) patches an existing ad's name, phone and details via /api/follow-ups/:id/details.
 */

export type FollowupAddPageOptions = {
  backHref: string
  /** Ads clerk: no way back to the (inaccessible) follow-ups list. */
  hideBackLink?: boolean
  tenantId: string
  productTypes: readonly string[]
  propertyTypes: readonly string[]
  extraFields: { key: string; label: string; max: number }[]
  obligationFields: { key: string; label: string }[]
  edit?: {
    id: number
    name: string
    phone: string
    sourceLabel: string
    prefill: Record<string, string>
    extra: Record<string, string>
    obligations: Record<string, number>
  }
}

const RANKS = [
  'جندي', 'عريف', 'وكيل رقيب', 'رقيب', 'رقيب أول', 'رئيس رقباء', 'ملازم', 'ملازم أول',
  'نقيب', 'رائد', 'مقدم', 'عقيد', 'عميد', 'لواء', 'فريق', 'فريق أول',
]

function esc(s: unknown): string {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

export function renderFollowupAddPage(o: FollowupAddPageOptions): string {
  const input = 'fx w-full px-4 py-3 rounded-lg border border-gray-300 bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent'
  const field = (label: string, control: string, extra = '') =>
    `<div ${extra}><label class="block text-sm font-bold text-gray-700 mb-2">${label}</label>${control}</div>`
  const text = (attrs: string, label: string, max = 200, extra = '') =>
    field(label, `<input type="text" ${attrs} maxlength="${max}" class="${input}">`, extra)
  const money = (attrs: string, label: string) =>
    field(
      label,
      `<div class="relative"><input type="number" ${attrs} step="0.01" min="0" inputmode="decimal" class="${input} pl-14"><span class="absolute left-4 top-1/2 -translate-y-1/2 text-xs text-gray-400 pointer-events-none">ر.س</span></div>`
    )
  const select = (attrs: string, label: string, options: readonly string[]) =>
    field(
      label,
      `<select ${attrs} class="${input}"><option value="">—</option>${options
        .map((v) => `<option value="${esc(v)}">${esc(v)}</option>`)
        .join('')}</select>`
    )
  const hybrid = (id: string, label: string) => field(label, `<div data-hybrid="${id}"></div>`)
  const ex = (key: string) => o.extraFields.find((f) => f.key === key)!
  const exText = (key: string) => text(`data-ex="${key}"`, ex(key).label, ex(key).max)
  const exMoney = (key: string) => money(`data-ex="${key}"`, ex(key).label)
  const area = (key: string) =>
    field(
      ex(key).label,
      `<textarea data-ex="${key}" rows="4" maxlength="${ex(key).max}" class="${input} resize-y"></textarea>`
    )

  const card = (title: string, icon: string, body: string) => `
      <section class="bg-white rounded-xl shadow-lg p-8">
        <h2 class="flex items-center gap-2 text-lg font-bold text-gray-800 mb-5">
          <i class="fas ${icon} text-orange-500"></i>${title}
        </h2>
        ${body}
      </section>`

  const subhead = (title: string, icon: string) =>
    `<h3 class="sm:col-span-2 flex items-center gap-2 text-base font-bold text-gray-700 pt-2 pb-1 border-b border-gray-200"><i class="fas ${icon} text-orange-500"></i>${title}</h3>`

  const jobSection = [
    field(
      'مدني / عسكري',
      `<select id="fxJobType" data-pf="job_type" class="${input}"><option value="">—</option><option value="civilian">مدني</option><option value="military">عسكري</option><option value="retired">متقاعد</option></select>`
    ),
    field('الوظيفة', `<input type="text" data-pf="job_title" maxlength="200" class="${input}">`, 'id="fxJobTitleWrap"'),
    field(
      'الرتبة',
      `<select data-pf="military_rank" class="${input}"><option value="">—</option>${RANKS.map((r) => `<option value="${r}">${r}</option>`).join('')}</select>`,
      'id="fxRankWrap" style="display:none"'
    ),
    text('data-pf="employer_name"', 'جهة العمل'),
    hybrid('fxWork', 'تاريخ التعيين'),
    field('البنك', `<select id="fxBank" data-pf="salary_bank_id" class="${input}"><option value="">—</option></select>`),
    money('data-pf="basic_salary"', 'الراتب الأساسي'),
    money('data-pf="monthly_salary"', 'الراتب الصافي'),
  ].join('')

  const personalSection = [
    hybrid('fxDob', 'تاريخ الميلاد'),
    text('data-pf="national_id"', 'الرقم الوطني'),
    text('data-pf="city"', 'المدينة'),
    text('data-pf="email"', 'البريد الإلكتروني'),
  ].join('')

  const financingSection = [
    select('data-pf="product_type"', 'نوع المنتج', o.productTypes),
    exText('potential_transaction_type'),
    select('data-ex="support_status"', 'مدعوم / غير مدعوم', ['مدعوم', 'غير مدعوم']),
    exMoney('support_installment'),
    exText('military_support'),
    exText('client_category'),
  ].join('')

  const propertySection = [
    select('data-pf="property_type"', 'نوع العقار', o.propertyTypes),
    exMoney('property_price'),
    text('data-pf="property_owner"', 'رقم مالك العقار'),
    text('data-pf="real_estate_office"', 'رقم المكتب العقاري'),
    exText('early_settlement_real_estate'),
    exText('early_settlement_personal'),
  ].join('')

  const obligationsSection = o.obligationFields.map((f) => money(`data-ob="${f.key}"`, f.label)).join('')

  const notesSection = `<div class="sm:col-span-2">${area('client_requirements')}</div><div class="sm:col-span-2">${area('employee_report')}</div>`

  const taskCard = `
      <aside class="bg-white rounded-xl shadow-lg lg:sticky lg:top-6">
        <h2 class="flex items-center gap-2 px-5 py-4 border-b border-gray-100 text-base font-bold text-gray-800">
          <i class="fas fa-bullhorn text-orange-500"></i>بيانات المتابعة
        </h2>
        <div class="p-5 space-y-5">
          ${text('id="fxSource"', 'المصدر', 200, '').replace('<input type="text"', '<input type="text" value="يدوي"')}
          ${text('id="fxTitle"', 'عنوان المهمة', 500, '')}
          ${field('موعد المهمة', `<input id="fxSchedule" type="text" placeholder="الافتراضي: بعد 5 أيام" autocomplete="off" class="${input}">`)}
          ${field('الأولوية', `<select id="fxPriority" class="${input}"><option value="regular">عادية</option><option value="important">مهمة</option></select>`)}
          ${field('الموظف', `<select id="fxAssign" class="${input}"><option value="auto">تلقائي (التوزيع الدوري)</option><option value="none">بدون تعيين</option></select>`)}
          ${hybrid('fxAdded', 'تاريخ إضافة المتابعة')}
          <p class="text-xs text-gray-400 -mt-2">اتركه فارغاً لاستخدام تاريخ اليوم.</p>
        </div>
        <div class="px-5 pb-5 space-y-2">
          <p id="fxStatus" class="text-sm text-red-600 min-h-5"></p>
          <button type="button" id="fxSave" class="w-full py-3 rounded-lg bg-orange-500 hover:bg-orange-600 text-white font-bold transition-colors">حفظ المتابعة</button>
          <button type="button" id="fxSaveMore" class="w-full py-2.5 rounded-lg border border-gray-300 text-gray-700 hover:bg-gray-50 text-sm transition-colors">حفظ وإضافة أخرى</button>
          <a href="${esc(o.backHref)}" class="block text-center text-sm text-gray-500 hover:text-gray-800 pt-1">إلغاء</a>
        </div>
      </aside>`

  const editCard = `
      <aside class="bg-white rounded-xl shadow-lg lg:sticky lg:top-6">
        <h2 class="flex items-center gap-2 px-5 py-4 border-b border-gray-100 text-base font-bold text-gray-800">
          <i class="fas fa-bullhorn text-orange-500"></i>بيانات المتابعة
        </h2>
        <div class="p-5 space-y-2 text-sm">
          <div><span class="text-gray-500">المصدر:</span> <span class="font-semibold text-gray-800">${esc(o.edit?.sourceLabel || '—')}</span></div>
          <p class="text-xs text-gray-400">المصدر والمهام والتعيين تُدار من صفحة المتابعات.</p>
        </div>
        <div class="px-5 pb-5 space-y-2">
          <p id="fxStatus" class="text-sm text-red-600 min-h-5"></p>
          <button type="button" id="fxSave" class="w-full py-3 rounded-lg bg-orange-500 hover:bg-orange-600 text-white font-bold transition-colors">حفظ التعديلات</button>
          <a href="${esc(o.backHref)}" class="block text-center text-sm text-gray-500 hover:text-gray-800 pt-1">إلغاء</a>
        </div>
      </aside>`
  const sideCard = o.edit ? editCard : taskCard
  const editJson = JSON.stringify(o.edit ?? null).replace(/</g, '\\u003c')
  const pageTitle = o.edit ? 'تعديل متابعة' : 'إضافة متابعة'

  const script = `
  var EDIT = ${editJson};
  var TENANT_ID = ${JSON.stringify(o.tenantId)};
  var BACK_HREF = ${JSON.stringify(o.backHref)};
  var hybrids = {};

  function gregStr(d) { return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function hijriStr(d) {
    var ps = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura', { year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(d);
    function get(t) { return (ps.find(function (p) { return p.type === t; }) || {}).value; }
    return get('year') + '-' + get('month') + '-' + get('day');
  }

  // Gregorian + Hijri calendar pair. One value is kept (Gregorian YYYY-MM-DD); Hijri is display/input only.
  function buildHybridDate(host) {
    var id = host.getAttribute('data-hybrid');
    var cls = 'w-full px-4 py-3 border-0 bg-transparent focus:outline-none';
    host.innerHTML =
      '<div class="flex gap-2 items-center"><div class="fx-box flex flex-1 min-w-0 rounded-lg border border-gray-300 bg-white overflow-hidden">' +
      '<input type="text" id="' + id + '_g" placeholder="YYYY-MM-DD" autocomplete="off" class="flex-1 min-w-0 ' + cls + '">' +
      '<div id="' + id + '_hw" style="display:none" class="flex-1 min-w-0"><input type="text" id="' + id + '_h" placeholder="YYYY-MM-DD (هجري)" autocomplete="off" class="' + cls + '"></div>' +
      '</div><div class="flex rounded-lg border border-gray-300 overflow-hidden flex-shrink-0">' +
      '<button type="button" id="' + id + '_bg" class="w-11 h-12 text-sm font-medium" title="ميلادي">م</button>' +
      '<button type="button" id="' + id + '_bh" class="w-11 h-12 text-sm font-medium" title="هجري">هـ</button></div></div>';
    var g = document.getElementById(id + '_g'), h = document.getElementById(id + '_h'), hw = document.getElementById(id + '_hw');
    var bg = document.getElementById(id + '_bg'), bh = document.getElementById(id + '_bh');
    var st = { gp: null, hp: null, syncing: false };
    function apply(d, from) {
      st.syncing = true;
      if (from !== 'g' && st.gp) st.gp.setDate(d || null, false);
      if (from !== 'h' && st.hp) st.hp.setDate(d || null, false);
      g.value = d ? gregStr(d) : '';
      h.value = d ? hijriStr(d) : '';
      st.syncing = false;
      g.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (typeof flatpickr === 'function') {
      st.gp = flatpickr(g, { dateFormat: 'Y-m-d', maxDate: 'today', disableMobile: true,
        onChange: function (sd) { if (!st.syncing) apply(sd[0] || null, 'g'); } });
      if (typeof hijriCalendarPlugin === 'function' && window.luxon && window.luxon.DateTime) {
        st.hp = flatpickr(h, { locale: 'ar', dateFormat: 'Y-m-d', maxDate: 'today', disableMobile: true,
          plugins: [hijriCalendarPlugin(window.luxon.DateTime, { showHijriDates: true, showHijriToggle: false })],
          onChange: function (sd) { if (!st.syncing) apply(sd[0] || null, 'h'); } });
      }
    }
    if (!st.hp) bh.style.display = 'none';
    st.show = function (isG) {
      g.style.display = isG ? '' : 'none';
      hw.style.display = isG ? 'none' : '';
      bg.className = 'w-11 h-12 text-sm font-medium ' + (isG ? 'bg-blue-600 text-white' : 'bg-gray-50 text-gray-600 hover:bg-gray-100');
      bh.className = 'w-11 h-12 text-sm font-medium ' + (!isG ? 'bg-blue-600 text-white' : 'bg-gray-50 text-gray-600 hover:bg-gray-100');
    };
    st.value = function () { return (g.value || '').trim(); };
    st.set = function (v) {
      if (!v) return;
      var d = new Date(v + 'T12:00:00');
      if (!isNaN(d.getTime())) apply(d, 'x');
    };
    bg.onclick = function () { st.show(true); };
    bh.onclick = function () { st.show(false); };
    st.show(true);
    hybrids[id] = st;
  }

  function collect(attr) {
    var out = {};
    document.querySelectorAll('[data-' + attr + ']').forEach(function (el) {
      var v = String(el.value || '').trim();
      if (v) out[el.getAttribute('data-' + attr)] = v;
    });
    return out;
  }

  // Badge on each collapsible section: how many of its fields are filled.
  function updateCounts() {
    document.querySelectorAll('details.acc').forEach(function (d) {
      var n = 0;
      d.querySelectorAll('input, select, textarea').forEach(function (el) {
        if (el.closest('[data-hybrid]') && el.id.slice(-2) === '_h') return;
        if (String(el.value || '').trim()) n++;
      });
      var badge = d.querySelector('.acc-count');
      badge.textContent = n + ' مُدخل';
      badge.classList.toggle('hidden', n === 0);
    });
  }

  function fillAttr(attr, obj) {
    Object.keys(obj || {}).forEach(function (k) {
      var el = document.querySelector('[data-' + attr + '="' + k + '"]');
      if (el) el.value = obj[k];
    });
  }

  // Edit mode: load the ad's saved values into the form.
  function applyEdit() {
    if (!EDIT) return;
    document.getElementById('fxName').value = EDIT.name || '';
    document.getElementById('fxPhone').value = EDIT.phone || '';
    fillAttr('pf', EDIT.prefill);
    fillAttr('ex', EDIT.extra);
    fillAttr('ob', EDIT.obligations);
    if (hybrids.fxDob) hybrids.fxDob.set((EDIT.prefill || {}).date_of_birth);
    if (hybrids.fxWork) hybrids.fxWork.set((EDIT.prefill || {}).work_start_date);
  }

  function syncJobType() {
    var military = document.getElementById('fxJobType').value === 'military';
    document.getElementById('fxRankWrap').style.display = military ? '' : 'none';
    document.getElementById('fxJobTitleWrap').style.display = military ? 'none' : '';
  }

  async function loadOptions() {
    try {
      var url = '/api/follow-ups/import/assign-options' + (TENANT_ID ? '?tenant_id=' + encodeURIComponent(TENANT_ID) : '');
      var resp = await fetch(url, { credentials: 'same-origin' });
      var data = await resp.json();
      if (!data || !data.success) return;
      var sel = document.getElementById('fxAssign');
      if (sel) (data.available_staff || []).forEach(function (u) {
        var opt = document.createElement('option');
        opt.value = 'user:' + u.id; opt.textContent = u.full_name; sel.appendChild(opt);
      });
      var bankSel = document.getElementById('fxBank');
      (data.banks || []).forEach(function (b) {
        var opt = document.createElement('option');
        opt.value = String(b.id); opt.textContent = b.bank_name; bankSel.appendChild(opt);
      });
      if (EDIT && EDIT.prefill && EDIT.prefill.salary_bank_id) { bankSel.value = String(EDIT.prefill.salary_bank_id); updateCounts(); }
    } catch (_) { /* optional lists */ }
  }

  async function save(addAnother) {
    var status = document.getElementById('fxStatus');
    var phoneEl = document.getElementById('fxPhone');
    var buttons = [document.getElementById('fxSave'), document.getElementById('fxSaveMore')].filter(Boolean);
    status.textContent = '';
    phoneEl.parentNode.style.borderColor = '';
    if (!/^5[0-9]{8}$/.test(phoneEl.value.trim())) {
      status.textContent = 'أدخل رقم جوال صحيح: 9 أرقام تبدأ بـ 5';
      phoneEl.parentNode.style.borderColor = '#f87171';
      phoneEl.focus();
      return;
    }
    var prefill = collect('pf');
    if (hybrids.fxDob && hybrids.fxDob.value()) prefill.date_of_birth = hybrids.fxDob.value();
    if (hybrids.fxWork && hybrids.fxWork.value()) prefill.work_start_date = hybrids.fxWork.value();
    var url = '/api/follow-ups/manual', method = 'POST', body;
    if (EDIT) {
      url = '/api/follow-ups/' + EDIT.id + '/details';
      method = 'PATCH';
      body = {
        name: document.getElementById('fxName').value,
        phone: phoneEl.value,
        prefill: prefill,
        extra: collect('ex'),
        obligations: collect('ob')
      };
    } else {
      var assign = document.getElementById('fxAssign').value;
      body = {
        name: document.getElementById('fxName').value,
        phone: phoneEl.value,
        source_label: document.getElementById('fxSource').value,
        task_title: document.getElementById('fxTitle').value,
        scheduled_at: document.getElementById('fxSchedule').value,
        priority: document.getElementById('fxPriority').value,
        added_date: hybrids.fxAdded ? hybrids.fxAdded.value() : '',
        prefill: prefill,
        extra: collect('ex'),
        obligations: collect('ob'),
        assign_mode: assign.indexOf('user:') === 0 ? 'user' : assign
      };
      if (assign.indexOf('user:') === 0) body.assigned_user_id = assign.slice(5);
      if (TENANT_ID) body.tenant_id = TENANT_ID;
    }
    buttons.forEach(function (b) { b.disabled = true; b.classList.add('opacity-60'); });
    try {
      var resp = await fetch(url, {
        method: method, credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
      });
      var data = await resp.json().catch(function () { return {}; });
      if (!resp.ok || !data.success) { status.textContent = data.error || 'تعذر الحفظ'; return; }
      if (addAnother) { window.location.reload(); } else { window.location.href = BACK_HREF; }
    } catch (_) {
      status.textContent = 'حدث خطأ أثناء الحفظ';
    } finally {
      buttons.forEach(function (b) { b.disabled = false; b.classList.remove('opacity-60'); });
    }
  }

  document.addEventListener('DOMContentLoaded', function () {
    document.querySelectorAll('[data-hybrid]').forEach(buildHybridDate);
    if (typeof flatpickr === 'function' && document.getElementById('fxSchedule')) {
      flatpickr(document.getElementById('fxSchedule'), { enableTime: true, dateFormat: 'Y-m-d H:i', time_24hr: true, disableMobile: true });
    }
    document.getElementById('fxJobType').addEventListener('change', syncJobType);
    document.getElementById('fxPhone').addEventListener('input', function () {
      this.value = this.value.replace(/[^0-9]/g, '').slice(0, 9);
    });
    document.getElementById('fxSave').onclick = function () { save(false); };
    var more = document.getElementById('fxSaveMore');
    if (more) more.onclick = function () { save(true); };
    document.addEventListener('input', updateCounts);
    document.addEventListener('change', updateCounts);
    applyEdit();
    syncJobType();
    updateCounts();
    loadOptions();
  });`

  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${pageTitle}</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <link href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css" rel="stylesheet">
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/flatpickr@4.6.13/dist/flatpickr.min.css">
  <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/flatpickr-hijri-calendar@1.0.0/dist/flatpickr-hijri-calendar.min.css">
  <script src="https://cdn.jsdelivr.net/npm/flatpickr@4.6.13/dist/flatpickr.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/flatpickr@4.6.13/dist/l10n/ar.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/luxon@2.0.2/build/global/luxon.min.js"></script>
  <script src="https://cdn.jsdelivr.net/npm/flatpickr-hijri-calendar@1.0.0/dist/flatpickr-hijri-calendar.min.js"></script>
  <style>
    summary { list-style: none; }
    summary::-webkit-details-marker { display: none; }
    details[open] > summary .chev { transform: rotate(180deg); }
    details[open] > summary { border-bottom: 0; }
    .fx-box:focus-within { box-shadow: 0 0 0 2px #3b82f6; border-color: transparent; }
  </style>
</head>
<body class="bg-gray-50 min-h-screen">
  <div class="max-w-6xl mx-auto px-4 sm:px-6 py-6">
    <div class="flex items-center justify-between mb-6">
      <h1 class="text-2xl font-bold text-gray-900"><i class="fas ${o.edit ? 'fa-pen-to-square' : 'fa-plus-circle'} text-orange-500 ml-2"></i>${pageTitle}</h1>
      ${o.hideBackLink ? '' : `<a href="${esc(o.backHref)}" class="text-sm text-gray-600 hover:text-gray-900"><i class="fas fa-arrow-right ml-1"></i>العودة لقائمة المتابعات</a>`}
    </div>

    <div class="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
      <div class="lg:col-span-2 space-y-4">
        ${card(
          'بيانات العميل',
          'fa-user',
          `<div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
            ${text('id="fxName"', 'اسم العميل')}
            ${field('رقم الجوال <span class="text-red-500">*</span>', `<div class="flex items-center rounded-lg border border-gray-300 bg-white overflow-hidden fx-box"><span class="px-4 py-3 flex items-center bg-gray-100 text-gray-700 border-l border-gray-300 font-semibold" dir="ltr">+966</span><input id="fxPhone" type="tel" inputmode="numeric" maxlength="9" placeholder="5xxxxxxxx" class="w-full px-4 py-3 border-0 focus:outline-none text-right"></div>`)}
          </div>`
        )}
        <details class="acc bg-white rounded-xl shadow-lg" open>
          <summary class="flex items-center gap-3 px-8 py-5 cursor-pointer select-none">
            <span class="flex-1 min-w-0">
              <span class="block text-lg font-bold text-gray-800"><i class="fas fa-list-ul text-orange-500 ml-2"></i>بيانات إضافية (اختيارية)</span>
              <span class="block text-sm text-gray-500 mt-0.5">الوظيفة والراتب، العقار، التمويل، الالتزامات، الملاحظات</span>
            </span>
            <span class="acc-count hidden px-2.5 py-0.5 rounded-full bg-orange-100 text-orange-700 text-xs font-bold"></span>
            <i class="chev fas fa-chevron-down text-gray-400 transition-transform"></i>
          </summary>
          <div class="px-8 pb-8 pt-2 border-t border-gray-100">
            <div class="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-5 pt-4">
              ${subhead('الوظيفة والراتب', 'fa-briefcase')}${jobSection}
              ${subhead('البيانات الشخصية', 'fa-id-card')}${personalSection}
              ${subhead('التمويل والدعم', 'fa-hand-holding-dollar')}${financingSection}
              ${subhead('العقار', 'fa-house')}${propertySection}
              ${subhead('الالتزامات الشهرية', 'fa-credit-card')}${obligationsSection}
              ${subhead('ملاحظات', 'fa-pen-to-square')}${notesSection}
            </div>
          </div>
        </details>
      </div>
      <div>${sideCard}</div>
    </div>
  </div>
  <script>${script}
  </script>
</body>
</html>`
}
