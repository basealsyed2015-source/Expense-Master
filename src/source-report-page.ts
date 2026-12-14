/**
 * Source report pages. Ads (follow-ups) and customers are joined on the normalized source label
 * (see normalizeSourceKey in index.tsx).
 *  - renderSourceReportPage: one row per source; each row links to that source's own page.
 *  - renderSourceDetailPage: one source, with its ads and customers side by side and its own filters.
 * Data comes from /api/source-report, /api/source-report/source and /api/source-report/items.
 */

export type SourceReportPageOptions = {
  tenantId: string
  isSuper: boolean
}

export type SourceDetailPageOptions = {
  tenantId: string
  sourceKey: string
}

const HEAD = (title: string) => `<!doctype html>
<html lang="ar" dir="rtl"><head>
  <meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${title}</title>
  <script src="https://cdn.tailwindcss.com"></script>
  <link href="https://cdn.jsdelivr.net/npm/@fortawesome/fontawesome-free@6.4.0/css/all.min.css" rel="stylesheet">
</head>`

const COMMON_JS = `
    function esc(v) {
      return String(v == null ? '' : v).replace(/[&<>"']/g, function (ch) {
        return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
      });
    }
    function fmt(n) { return Number(n || 0).toLocaleString('en-US'); }
    function dateOnly(s) { return String(s || '').slice(0, 10); }
    function paintGroup(sel, attr, current) {
      document.querySelectorAll(sel + ' button').forEach(function (b) {
        var on = b.getAttribute(attr) === current;
        b.className = 'px-3 py-1.5 rounded-md text-sm font-semibold ' + (on ? 'bg-white text-orange-700 shadow' : 'text-gray-600 hover:text-gray-900');
      });
    }
`

export function renderSourceReportPage(o: SourceReportPageOptions): string {
  const tenantJson = JSON.stringify(o.tenantId).replace(/</g, '\\u003c')
  return `${HEAD('تقرير المصادر')}
<body class="bg-gray-50 min-h-screen">
  <div class="border-b border-slate-200/90 bg-slate-50/90">
    <div class="max-w-7xl mx-auto px-4 sm:px-6 py-1.5">
      <a href="/admin/reports" class="text-sm font-medium text-blue-600 hover:text-blue-800 hover:underline underline-offset-2">← العودة للتقارير</a>
    </div>
  </div>
  <div class="bg-gradient-to-r from-amber-600 via-orange-600 to-rose-600 text-white shadow-2xl">
    <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4 flex items-center gap-3">
      <div class="bg-white/15 p-2.5 rounded-xl border border-white/20"><i class="fas fa-diagram-project text-2xl"></i></div>
      <div>
        <h1 class="text-2xl sm:text-3xl font-extrabold leading-tight">تقرير المصادر</h1>
        <p class="text-sm text-white/80">الإعلانات والعملاء مجمّعون حسب المصدر نفسه — اضغط على مصدر لفتح صفحته</p>
      </div>
    </div>
  </div>

  <div class="bg-white border-b border-gray-200 shadow-sm">
    <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 flex flex-wrap items-center gap-3">
      <div class="flex items-center gap-1 bg-gray-100 rounded-lg p-1" id="typeFilter">
        <button type="button" data-type="all" class="px-3 py-1.5 rounded-md text-sm font-semibold">الكل</button>
        <button type="button" data-type="ads" class="px-3 py-1.5 rounded-md text-sm font-semibold"><i class="fas fa-bullhorn ml-1"></i>إعلانات</button>
        <button type="button" data-type="customers" class="px-3 py-1.5 rounded-md text-sm font-semibold"><i class="fas fa-users ml-1"></i>عملاء</button>
      </div>
      <div class="flex items-center gap-1 bg-gray-100 rounded-lg p-1" id="linkFilter">
        <button type="button" data-link="all" class="px-3 py-1.5 rounded-md text-sm font-semibold">كل المصادر</button>
        <button type="button" data-link="both" class="px-3 py-1.5 rounded-md text-sm font-semibold">مشتركة</button>
        <button type="button" data-link="single" class="px-3 py-1.5 rounded-md text-sm font-semibold">غير مطابقة</button>
      </div>
      <div class="relative flex-1 min-w-[160px] max-w-xs">
        <i class="fas fa-search absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm pointer-events-none"></i>
        <input type="text" id="searchInput" placeholder="بحث باسم المصدر..." class="w-full pr-9 pl-3 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-orange-400 focus:border-transparent">
      </div>
      <div class="flex items-center gap-2 text-sm text-gray-600">
        <label>من</label><input type="date" id="fromDate" class="border border-gray-200 rounded-lg px-2 py-1.5 text-sm">
        <label>إلى</label><input type="date" id="toDate" class="border border-gray-200 rounded-lg px-2 py-1.5 text-sm">
        <button type="button" id="applyDates" class="px-3 py-1.5 bg-orange-500 hover:bg-orange-600 text-white rounded-lg text-sm font-semibold">تطبيق</button>
      </div>
    </div>
  </div>

  <main class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5">
    <div id="summary" class="grid grid-cols-2 md:grid-cols-5 gap-3 mb-5"></div>
    <div id="status" class="text-center text-gray-500 py-10">جارٍ التحميل...</div>
    <div id="list" class="space-y-3"></div>
  </main>

  <script>
    var TENANT_ID = ${tenantJson};
    var state = { type: 'all', link: 'all', q: '', sources: [] };
    ${COMMON_JS}
    function qs(extra) {
      var p = new URLSearchParams();
      if (TENANT_ID) p.set('tenant_id', TENANT_ID);
      var f = document.getElementById('fromDate').value, t = document.getElementById('toDate').value;
      if (f) p.set('from', f);
      if (t) p.set('to', t);
      Object.keys(extra || {}).forEach(function (k) { p.set(k, extra[k]); });
      return p.toString();
    }

    function visibleSources() {
      var q = state.q.trim().toLowerCase();
      return state.sources.filter(function (s) {
        if (state.type === 'ads' && !s.ads) return false;
        if (state.type === 'customers' && !s.customers) return false;
        var both = s.ads > 0 && s.customers > 0;
        if (state.link === 'both' && !both) return false;
        if (state.link === 'single' && both) return false;
        if (q && s.key.indexOf(q) === -1 && s.label.toLowerCase().indexOf(q) === -1) return false;
        return true;
      });
    }

    function badge(s) {
      if (s.ads > 0 && s.customers > 0) return '<span class="inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800"><i class="fas fa-link"></i>مصدر مشترك</span>';
      if (s.ads > 0) return '<span class="inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-full bg-amber-100 text-amber-800" title="لا يوجد عملاء بهذا المصدر"><i class="fas fa-bullhorn"></i>إعلانات فقط</span>';
      return '<span class="inline-flex items-center gap-1 text-xs font-bold px-2 py-0.5 rounded-full bg-sky-100 text-sky-800" title="لا توجد إعلانات بهذا المصدر"><i class="fas fa-users"></i>عملاء فقط</span>';
    }

    function renderSummary(list) {
      var ads = 0, cust = 0, both = 0;
      list.forEach(function (s) { ads += s.ads; cust += s.customers; if (s.ads && s.customers) both++; });
      var cards = [['المصادر', fmt(list.length), 'text-gray-900'], ['مصادر مشتركة', fmt(both), 'text-emerald-700']];
      if (state.type !== 'customers') cards.push(['الإعلانات', fmt(ads), 'text-orange-700']);
      if (state.type !== 'ads') cards.push(['العملاء', fmt(cust), 'text-sky-700']);
      if (state.type === 'all') cards.push(['الإجمالي', fmt(ads + cust), 'text-gray-900']);
      document.getElementById('summary').innerHTML = cards.map(function (c) {
        return '<div class="bg-white rounded-xl border border-gray-200 p-4"><div class="text-xs text-gray-500 mb-1">' + c[0] + '</div><div class="text-2xl font-extrabold ' + c[2] + '">' + c[1] + '</div></div>';
      }).join('');
    }

    function detailHref(s) {
      var p = new URLSearchParams();
      p.set('key', s.key);
      if (TENANT_ID) p.set('tenant_id', TENANT_ID);
      if (state.type !== 'all') p.set('type', state.type);
      var f = document.getElementById('fromDate').value, t = document.getElementById('toDate').value;
      if (f) p.set('from', f);
      if (t) p.set('to', t);
      return '/admin/reports/sources/view?' + p.toString();
    }

    function renderList() {
      var list = visibleSources();
      renderSummary(list);
      var status = document.getElementById('status');
      status.style.display = list.length ? 'none' : '';
      status.textContent = list.length ? '' : 'لا توجد مصادر مطابقة';
      var showAds = state.type !== 'customers', showCust = state.type !== 'ads';
      document.getElementById('list').innerHTML = list.map(function (s) {
        var variants = s.variants.length > 1
          ? '<div class="text-xs text-gray-500 mt-1">كُتب بصيغ مختلفة وتم دمجها: ' + s.variants.map(function (v) { return '«' + esc(v) + '»'; }).join('، ') + '</div>' : '';
        var ratio = s.ratio == null ? '—' : s.ratio + '%';
        return '<a href="' + esc(detailHref(s)) + '" class="block bg-white rounded-2xl border border-gray-200 shadow-sm hover:shadow-md hover:border-orange-300 transition px-4 py-3 flex flex-wrap items-center gap-3">' +
            '<div class="flex-1 min-w-[180px]"><div class="font-bold text-gray-900">' + esc(s.label) + '</div>' + variants + '</div>' +
            badge(s) +
            (showAds ? '<div class="text-center min-w-[70px]"><div class="text-xs text-gray-500">إعلانات</div><div class="font-extrabold text-orange-700">' + fmt(s.ads) + '</div></div>' : '') +
            (showCust ? '<div class="text-center min-w-[70px]"><div class="text-xs text-gray-500">عملاء</div><div class="font-extrabold text-sky-700">' + fmt(s.customers) + '</div></div>' : '') +
            (showAds && showCust ? '<div class="text-center min-w-[70px]" title="عملاء ÷ إعلانات"><div class="text-xs text-gray-500">التحويل</div><div class="font-extrabold text-gray-800">' + ratio + '</div></div>' : '') +
            '<i class="fas fa-chevron-left text-gray-400 text-xs"></i>' +
          '</a>';
      }).join('');
    }

    function load() {
      var status = document.getElementById('status');
      status.style.display = '';
      status.textContent = 'جارٍ التحميل...';
      fetch('/api/source-report?' + qs(), { credentials: 'same-origin' })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (!d.success) { status.textContent = d.error || 'فشل التحميل'; return; }
          state.sources = d.sources;
          renderList();
        })
        .catch(function () { status.textContent = 'فشل التحميل'; });
    }

    document.getElementById('typeFilter').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-type]'); if (!b) return;
      state.type = b.getAttribute('data-type'); paintGroup('#typeFilter', 'data-type', state.type); renderList();
    });
    document.getElementById('linkFilter').addEventListener('click', function (e) {
      var b = e.target.closest('button[data-link]'); if (!b) return;
      state.link = b.getAttribute('data-link'); paintGroup('#linkFilter', 'data-link', state.link); renderList();
    });
    document.getElementById('searchInput').addEventListener('input', function (e) { state.q = e.target.value; renderList(); });
    document.getElementById('applyDates').addEventListener('click', load);

    paintGroup('#typeFilter', 'data-type', state.type);
    paintGroup('#linkFilter', 'data-link', state.link);
    load();
  </script>
</body></html>`
}

export function renderSourceDetailPage(o: SourceDetailPageOptions): string {
  const tenantJson = JSON.stringify(o.tenantId).replace(/</g, '\\u003c')
  const keyJson = JSON.stringify(o.sourceKey).replace(/</g, '\\u003c')
  const filterBtn = 'px-3 py-1.5 rounded-md text-sm font-semibold'
  return `${HEAD('صفحة المصدر')}
<body class="bg-gray-50 min-h-screen">
  <div class="border-b border-slate-200/90 bg-slate-50/90">
    <div class="max-w-7xl mx-auto px-4 sm:px-6 py-1.5 flex items-center gap-4">
      <a href="/admin/reports/sources" id="backLink" class="text-sm font-medium text-blue-600 hover:text-blue-800 hover:underline underline-offset-2">← كل المصادر</a>
    </div>
  </div>
  <div class="bg-gradient-to-r from-amber-600 via-orange-600 to-rose-600 text-white shadow-2xl">
    <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-4">
      <div class="flex flex-wrap items-center gap-3">
        <div class="bg-white/15 p-2.5 rounded-xl border border-white/20"><i class="fas fa-tag text-2xl"></i></div>
        <div class="min-w-0 flex-1">
          <h1 id="srcTitle" class="text-2xl sm:text-3xl font-extrabold leading-tight">...</h1>
          <p id="srcVariants" class="text-sm text-white/80"></p>
        </div>
        <div id="srcBadge"></div>
      </div>
      <div id="srcCounts" class="mt-3 flex flex-wrap gap-3"></div>
    </div>
  </div>

  <div class="bg-white border-b border-gray-200 shadow-sm">
    <div class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 flex flex-wrap items-center gap-3">
      <div class="flex items-center gap-1 bg-gray-100 rounded-lg p-1" id="typeFilter">
        <button type="button" data-type="all" class="${filterBtn}">الكل</button>
        <button type="button" data-type="ads" class="${filterBtn}"><i class="fas fa-bullhorn ml-1"></i>إعلانات</button>
        <button type="button" data-type="customers" class="${filterBtn}"><i class="fas fa-users ml-1"></i>عملاء</button>
      </div>
      <div class="flex items-center gap-1 bg-gray-100 rounded-lg p-1" id="statusFilter">
        <button type="button" data-status="" class="${filterBtn}">كل الحالات</button>
        <button type="button" data-status="active" class="${filterBtn}">نشط</button>
        <button type="button" data-status="archived" class="${filterBtn}">مؤرشف</button>
      </div>
      <div class="flex items-center gap-1 bg-gray-100 rounded-lg p-1" id="enrolledFilter" title="ينطبق على الإعلانات فقط">
        <button type="button" data-enrolled="" class="${filterBtn}">التسجيل: الكل</button>
        <button type="button" data-enrolled="yes" class="${filterBtn}">تم التسجيل</button>
        <button type="button" data-enrolled="no" class="${filterBtn}">لم يسجّل</button>
      </div>
      <div class="relative flex-1 min-w-[160px] max-w-xs">
        <i class="fas fa-search absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 text-sm pointer-events-none"></i>
        <input type="text" id="searchInput" placeholder="بحث بالاسم أو الهاتف..." class="w-full pr-9 pl-3 py-2 border border-gray-200 rounded-lg text-sm focus:ring-2 focus:ring-orange-400 focus:border-transparent">
      </div>
      <div class="flex items-center gap-2 text-sm text-gray-600">
        <label>من</label><input type="date" id="fromDate" class="border border-gray-200 rounded-lg px-2 py-1.5 text-sm">
        <label>إلى</label><input type="date" id="toDate" class="border border-gray-200 rounded-lg px-2 py-1.5 text-sm">
        <button type="button" id="applyBtn" class="px-3 py-1.5 bg-orange-500 hover:bg-orange-600 text-white rounded-lg text-sm font-semibold">تطبيق</button>
      </div>
    </div>
  </div>

  <main class="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-5">
    <div id="error" class="hidden text-center text-red-600 py-10"></div>
    <div id="panels" class="grid gap-4"></div>
  </main>

  <script>
    var TENANT_ID = ${tenantJson};
    var SOURCE_KEY = ${keyJson};
    var PAGE_SIZE = 50;
    var urlParams = new URLSearchParams(location.search);
    var state = { type: ['ads', 'customers'].indexOf(urlParams.get('type')) >= 0 ? urlParams.get('type') : 'all', status: '', enrolled: '', q: '', source: null };
    ${COMMON_JS}
    document.getElementById('fromDate').value = urlParams.get('from') || '';
    document.getElementById('toDate').value = urlParams.get('to') || '';

    function baseParams(extra) {
      var p = new URLSearchParams();
      if (TENANT_ID) p.set('tenant_id', TENANT_ID);
      p.set('key', SOURCE_KEY);
      Object.keys(extra || {}).forEach(function (k) { p.set(k, extra[k]); });
      return p;
    }
    function itemParams(type, offset) {
      var p = baseParams({ type: type, offset: offset, limit: PAGE_SIZE });
      var f = document.getElementById('fromDate').value, t = document.getElementById('toDate').value;
      if (f) p.set('from', f);
      if (t) p.set('to', t);
      if (state.q.trim()) p.set('q', state.q.trim());
      if (state.status) p.set('status', state.status);
      if (type === 'ads' && state.enrolled) p.set('enrolled', state.enrolled);
      return p.toString();
    }

    function showError(msg) {
      var el = document.getElementById('error');
      el.textContent = msg; el.classList.remove('hidden');
      document.getElementById('panels').innerHTML = '';
    }

    function renderHeader(s) {
      document.getElementById('srcTitle').textContent = s.label;
      document.title = s.label + ' - تقرير المصادر';
      document.getElementById('srcVariants').textContent = s.variants.length > 1
        ? 'كُتب بصيغ مختلفة وتم دمجها: ' + s.variants.map(function (v) { return '«' + v + '»'; }).join('، ') : '';
      var both = s.ads > 0 && s.customers > 0;
      document.getElementById('srcBadge').innerHTML = both
        ? '<span class="inline-flex items-center gap-1 text-sm font-bold px-3 py-1 rounded-full bg-emerald-100 text-emerald-800"><i class="fas fa-link"></i>مصدر مشترك بين الإعلانات والعملاء</span>'
        : s.ads > 0
          ? '<span class="inline-flex items-center gap-1 text-sm font-bold px-3 py-1 rounded-full bg-amber-100 text-amber-800"><i class="fas fa-bullhorn"></i>إعلانات فقط — لا يوجد عملاء بهذا المصدر</span>'
          : '<span class="inline-flex items-center gap-1 text-sm font-bold px-3 py-1 rounded-full bg-sky-100 text-sky-800"><i class="fas fa-users"></i>عملاء فقط — لا توجد إعلانات بهذا المصدر</span>';
      var ratio = s.ads ? Math.round((s.customers / s.ads) * 1000) / 10 + '%' : '—';
      document.getElementById('srcCounts').innerHTML =
        [['الإجمالي', fmt(s.ads + s.customers)], ['إعلانات', fmt(s.ads)], ['عملاء', fmt(s.customers)], ['التحويل', ratio]].map(function (c) {
          return '<div class="bg-white/15 border border-white/20 rounded-xl px-4 py-2"><div class="text-xs text-white/80">' + c[0] + '</div><div class="text-xl font-extrabold">' + c[1] + '</div></div>';
        }).join('');
    }

    function panelHtml(type) {
      var isAds = type === 'ads';
      var color = isAds ? 'orange' : 'sky';
      return '<div class="border border-' + color + '-200 rounded-xl overflow-hidden bg-white" data-panel="' + type + '">' +
        '<div class="px-4 py-2 bg-' + color + '-50 text-' + color + '-800 font-bold text-sm flex items-center justify-between">' +
          '<span><i class="fas ' + (isAds ? 'fa-bullhorn' : 'fa-users') + ' ml-1"></i>' + (isAds ? 'الإعلانات' : 'العملاء') + ' تحت «' + esc(state.source.label) + '»</span>' +
          '<span data-total></span></div>' +
        '<div class="divide-y divide-gray-100" data-rows></div>' +
        '<div class="p-2 text-center text-sm text-gray-500" data-more></div></div>';
    }

    function renderPanels() {
      if (!state.source) return;
      var types = state.type === 'all' ? ['ads', 'customers'] : [state.type];
      var grid = document.getElementById('panels');
      grid.className = 'grid gap-4 ' + (types.length > 1 ? 'lg:grid-cols-2' : '');
      grid.innerHTML = types.map(panelHtml).join('');
      types.forEach(function (type) {
        var card = grid.querySelector('[data-panel="' + type + '"]');
        card.dataset.offset = '0';
        loadMore(type, card);
      });
    }

    function loadMore(type, card) {
      var offset = parseInt(card.dataset.offset || '0', 10);
      var more = card.querySelector('[data-more]');
      more.textContent = 'جارٍ التحميل...';
      fetch('/api/source-report/items?' + itemParams(type, offset), { credentials: 'same-origin' })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (!d.success) { more.textContent = d.error || 'فشل التحميل'; return; }
          card.querySelector('[data-total]').textContent = fmt(d.total);
          var rows = card.querySelector('[data-rows]');
          rows.insertAdjacentHTML('beforeend', d.items.map(function (it) {
            var tags = '';
            if (it.is_archived) tags += '<span class="text-xs px-1.5 py-0.5 rounded bg-gray-100 text-gray-600">مؤرشف</span>';
            if (type === 'ads' && it.enrolled) tags += '<span class="text-xs px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-700">تم التسجيل</span>';
            var href = type === 'customers' ? '/admin/customers/' + it.id : '/admin/follow-ups?followupId=' + it.id;
            return '<a href="' + href + '" target="_blank" class="flex flex-wrap items-center gap-2 px-4 py-2 text-sm hover:bg-gray-50">' +
              '<span class="font-semibold text-gray-900 flex-1 min-w-[120px]">' + esc(it.name || '-') + '</span>' +
              '<span class="text-gray-600" dir="ltr">' + esc(it.phone || '') + '</span>' +
              '<span class="text-xs text-gray-400">' + esc(dateOnly(it.created_at)) + '</span>' + tags + '</a>';
          }).join(''));
          offset += d.items.length;
          card.dataset.offset = String(offset);
          if (!d.total) {
            more.textContent = 'لا توجد نتائج مطابقة';
          } else if (offset < d.total) {
            more.innerHTML = '<button type="button" class="font-semibold text-orange-700 hover:underline">عرض المزيد (' + fmt(d.total - offset) + ')</button>';
            more.querySelector('button').onclick = function () { loadMore(type, card); };
          } else {
            more.textContent = '';
          }
        })
        .catch(function () { more.textContent = 'فشل التحميل'; });
    }

    function paintAll() {
      paintGroup('#typeFilter', 'data-type', state.type);
      paintGroup('#statusFilter', 'data-status', state.status);
      paintGroup('#enrolledFilter', 'data-enrolled', state.enrolled);
    }

    function bindGroup(sel, attr, key) {
      document.querySelector(sel).addEventListener('click', function (e) {
        var b = e.target.closest('button[' + attr + ']'); if (!b) return;
        state[key] = b.getAttribute(attr); paintAll(); renderPanels();
      });
    }
    bindGroup('#typeFilter', 'data-type', 'type');
    bindGroup('#statusFilter', 'data-status', 'status');
    bindGroup('#enrolledFilter', 'data-enrolled', 'enrolled');
    var searchTimer = null;
    document.getElementById('searchInput').addEventListener('input', function (e) {
      state.q = e.target.value;
      clearTimeout(searchTimer);
      searchTimer = setTimeout(renderPanels, 300);
    });
    document.getElementById('applyBtn').addEventListener('click', renderPanels);

    (function backLink() {
      var p = new URLSearchParams();
      if (TENANT_ID) p.set('tenant_id', TENANT_ID);
      document.getElementById('backLink').href = '/admin/reports/sources' + (p.toString() ? '?' + p.toString() : '');
    })();

    paintAll();
    if (!SOURCE_KEY) {
      showError('المصدر غير محدد');
    } else {
      fetch('/api/source-report/source?' + baseParams().toString(), { credentials: 'same-origin' })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          if (!d.success) { showError(d.error || 'فشل التحميل'); return; }
          state.source = d.source;
          renderHeader(d.source);
          renderPanels();
        })
        .catch(function () { showError('فشل التحميل'); });
    }
  </script>
</body></html>`
}
