(() => {
  const REPORT_API = 'http://localhost:3000/api/reports/scans';

  const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June',
                       'July', 'August', 'September', 'October', 'November', 'December'];
  const KNOWN_CLASSES = ['Healthy', 'Leaf Spot', 'Leaf Blight'];
  const RECORD_PREVIEW_LIMIT = 50;

  let allScans = [];
  let mode = 'monthly';           
  let currentView = null;         

  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const pad = (n) => String(n).padStart(2, '0');
  const toast = (msg, type) => { if (typeof showToast === 'function') showToast(msg, type); };
  const icons = () => {
    if (typeof refreshIcons === 'function') refreshIcons();
    else if (window.lucide) window.lucide.createIcons();
  };


  function normalizeScan(s) {
    const date = new Date(s.scan_timestamp);
    return {
      id: s.id,
      date,
      valid: !Number.isNaN(date.getTime()),
      disease: s.detected_class || 'Unknown',
      confidence: Number(s.confidence_pct) || 0,
      risk: s.risk_level || '',
      orchard: s.orchard_name || 'Unknown orchard',
    };
  }

  function showStatus(text, kind) {
    const box = $('reportStatus');
    if (!text) { box.classList.add('hidden'); return; }
    box.textContent = text;
    box.className = 'text-sm rounded-2xl px-4 py-3 ' + (kind === 'error'
      ? 'bg-rose-50 text-alertRed border border-rose-200'
      : 'bg-slate-100 text-slate-600 border border-slate-200');
  }

  async function loadData() {
    showStatus('Loading scan data...', 'info');
    try {
      if (typeof authFetch !== 'function') throw new Error('Login session helper (shared-state.js) did not load.');
      const res = await authFetch(REPORT_API);
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || `HTTP ${res.status}`);
      }
      const data = await res.json();
      allScans = (Array.isArray(data) ? data : []).map(normalizeScan).filter((s) => s.valid);
      fillYearOptions();
      fillOrchardOptions();
      showStatus('');
      render();
    } catch (err) {
      console.error('Reports: failed to load scans', err);
      allScans = [];
      showStatus(`Could not load scan data (${err.message}). Make sure the Node server is running.`, 'error');
      render();
    }
  }


  function fillMonthOptions() {
    const sel = $('monthSelect');
    sel.innerHTML = MONTH_NAMES.map((m, i) => `<option value="${i}">${m}</option>`).join('');
    sel.value = String(new Date().getMonth());
  }

  function fillYearOptions() {
    const sel = $('yearSelect');
    const keep = sel.value;
    const years = new Set(allScans.map((s) => s.date.getFullYear()));
    years.add(new Date().getFullYear());
    const sorted = [...years].sort((a, b) => b - a);
    sel.innerHTML = sorted.map((y) => `<option value="${y}">${y}</option>`).join('');
    sel.value = keep && sorted.includes(Number(keep)) ? keep : String(new Date().getFullYear());
  }

  function fillOrchardOptions() {
    const sel = $('orchardSelect');
    const keep = sel.value;
    const orchards = [...new Set(allScans.map((s) => s.orchard))].sort((a, b) => a.localeCompare(b));
    sel.innerHTML = '<option value="ALL">All orchards</option>' +
      orchards.map((o) => `<option value="${esc(o)}">${esc(o)}</option>`).join('');
    sel.value = orchards.includes(keep) ? keep : 'ALL';
  }

  function setMode(next) {
    mode = next;
    const on = 'bg-white text-slate-900 shadow-sm';
    const off = 'text-slate-500 hover:text-slate-800';
    $('modeMonthly').className = `px-4 py-2 rounded-lg text-xs sm:text-sm font-bold transition-all ${mode === 'monthly' ? on : off}`;
    $('modeYearly').className = `px-4 py-2 rounded-lg text-xs sm:text-sm font-bold transition-all ${mode === 'yearly' ? on : off}`;
    $('monthWrap').classList.toggle('hidden', mode === 'yearly');
    render();
  }


  function emptyBucket() {
    return { total: 0, healthy: 0, spot: 0, blight: 0, other: 0, confSum: 0 };
  }

  function addToBucket(b, scan) {
    b.total += 1;
    b.confSum += scan.confidence;
    if (scan.disease === 'Healthy') b.healthy += 1;
    else if (scan.disease === 'Leaf Spot') b.spot += 1;
    else if (scan.disease === 'Leaf Blight') b.blight += 1;
    else b.other += 1;
  }

  const avgConf = (b) => (b.total ? b.confSum / b.total : null);
  const fmtConf = (b) => (b.total ? `${avgConf(b).toFixed(1)}%` : '-');

  function buildView() {
    const year = Number($('yearSelect').value);
    const month = Number($('monthSelect').value);
    const orchard = $('orchardSelect').value;

    const scans = allScans
      .filter((s) => s.date.getFullYear() === year)
      .filter((s) => mode === 'yearly' || s.date.getMonth() === month)
      .filter((s) => orchard === 'ALL' || s.orchard === orchard)
      .sort((a, b) => b.date - a.date);

    const totals = emptyBucket();
    const periods = new Map();     
    const orchards = new Map();

    if (mode === 'yearly') for (let m = 0; m < 12; m++) periods.set(m, emptyBucket());

    scans.forEach((s) => {
      addToBucket(totals, s);
      const key = mode === 'yearly' ? s.date.getMonth() : s.date.getDate();
      if (!periods.has(key)) periods.set(key, emptyBucket());
      addToBucket(periods.get(key), s);
      if (!orchards.has(s.orchard)) orchards.set(s.orchard, emptyBucket());
      addToBucket(orchards.get(s.orchard), s);
    });

    const periodRows = [...periods.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([key, b]) => ({
        label: mode === 'yearly' ? MONTH_NAMES[key] : `${MONTH_NAMES[month]} ${key}, ${year}`,
        bucket: b,
      }));

    const orchardRows = [...orchards.entries()]
      .sort((a, b) => b[1].total - a[1].total || a[0].localeCompare(b[0]))
      .map(([name, b]) => ({ label: name, bucket: b }));

    const periodLabel = mode === 'yearly' ? `${year}` : `${MONTH_NAMES[month]} ${year}`;
    const fileStamp = mode === 'yearly' ? `${year}` : `${year}-${pad(month + 1)}`;

    return { year, month, orchard, scans, totals, periodRows, orchardRows, periodLabel, fileStamp };
  }


  function rowHtml(label, b, { dim = false } = {}) {
    const cell = (n) => `<td class="py-3 px-4 text-right ${dim && !n ? 'text-slate-300' : ''}">${n}</td>`;
    return `
      <tr class="hover:bg-slate-50 transition-colors">
        <td class="py-3 px-4 font-bold text-slate-800">${esc(label)}</td>
        ${cell(b.total)}${cell(b.healthy)}${cell(b.spot)}${cell(b.blight)}${cell(b.other)}
        <td class="py-3 px-4 text-right font-mono">${fmtConf(b)}</td>
      </tr>`;
  }

  function emptyRow(cols, text) {
    return `<tr><td colspan="${cols}" class="py-8 text-center text-slate-400">${esc(text)}</td></tr>`;
  }

  function render() {
    const v = buildView();
    currentView = v;

    const orchardNote = v.orchard === 'ALL' ? 'all orchards' : v.orchard;
    $('reportTitle').textContent = `${mode === 'yearly' ? 'Yearly' : 'Monthly'} report: ${v.periodLabel} (${orchardNote})`;
    $('periodHeading').textContent = mode === 'yearly' ? 'Breakdown by month' : 'Breakdown by day';
    $('periodColHead').textContent = mode === 'yearly' ? 'Month' : 'Day';

    $('kpiTotal').textContent = v.totals.total;
    $('kpiHealthy').textContent = v.totals.healthy;
    $('kpiSpot').textContent = v.totals.spot;
    $('kpiBlight').textContent = v.totals.blight;
    $('kpiConf').textContent = fmtConf(v.totals);

    $('periodBody').innerHTML = v.totals.total
      ? v.periodRows.map((r) => rowHtml(r.label, r.bucket, { dim: mode === 'yearly' })).join('')
      : emptyRow(7, 'No scans in this period.');

    $('orchardBody').innerHTML = v.orchardRows.length
      ? v.orchardRows.map((r) => rowHtml(r.label, r.bucket)).join('')
      : emptyRow(7, 'No scans in this period.');

    const preview = v.scans.slice(0, RECORD_PREVIEW_LIMIT);
    $('recordsBody').innerHTML = preview.length
      ? preview.map((s) => `
          <tr class="hover:bg-slate-50 transition-colors">
            <td class="py-3 px-4 font-mono text-slate-800">${esc(String(s.id).slice(0, 8))}</td>
            <td class="py-3 px-4 text-slate-500">${esc(fmtDate(s.date))} ${esc(fmtTime(s.date))}</td>
            <td class="py-3 px-4">${esc(s.orchard)}</td>
            <td class="py-3 px-4">${esc(s.disease)}</td>
            <td class="py-3 px-4 text-right font-mono">${s.confidence.toFixed(1)}%</td>
          </tr>`).join('')
      : emptyRow(5, 'No scans in this period.');

    $('recordsNote').textContent = v.scans.length > RECORD_PREVIEW_LIMIT
      ? `Showing the latest ${RECORD_PREVIEW_LIMIT} of ${v.scans.length}. The CSV has all of them.`
      : v.scans.length ? `${v.scans.length} record${v.scans.length === 1 ? '' : 's'}` : '';

    const none = v.scans.length === 0;
    $('downloadRecordsBtn').disabled = none;
    $('downloadSummaryBtn').disabled = none;
  }


  const fmtDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const fmtTime = (d) => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

  function csvCell(v) {
    if (v === null || v === undefined) return '';
    let s = String(v);
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  function downloadCsv(filename, rows) {
    const csv = '\ufeff' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  const fileName = (kind, v) =>
    `kings-sentry-${kind}-${v.fileStamp}${v.orchard === 'ALL' ? '' : '-' + slug(v.orchard)}.csv`;

  function downloadRecords() {
    const v = currentView;
    if (!v || !v.scans.length) return;
    const rows = [['Scan ID', 'Date', 'Time', 'Orchard', 'Disease', 'Confidence (%)', 'Risk Level']];
    v.scans.forEach((s) => rows.push([
      s.id, fmtDate(s.date), fmtTime(s.date), s.orchard, s.disease,
      Number(s.confidence.toFixed(1)), s.risk,
    ]));
    downloadCsv(fileName('scans', v), rows);
    toast(`Downloaded ${v.scans.length} scan records`, 'Healthy');
  }

  function downloadSummary() {
    const v = currentView;
    if (!v || !v.scans.length) return;
    const header = ['', 'Total', 'Healthy', 'Leaf Spot', 'Leaf Blight', 'Other', 'Avg. Confidence (%)'];
    const line = (label, b) => [label, b.total, b.healthy, b.spot, b.blight, b.other,
      b.total ? Number(avgConf(b).toFixed(1)) : ''];

    const rows = [
      ["King's Sentry Report"],
      ['Report type', mode === 'yearly' ? 'Yearly' : 'Monthly'],
      ['Period', v.periodLabel],
      ['Orchard', v.orchard === 'ALL' ? 'All orchards' : v.orchard],
      ['Generated', `${fmtDate(new Date())} ${fmtTime(new Date())}`],
      [],
      ['Overall'],
      header,
      line('All scans', v.totals),
      [],
      [mode === 'yearly' ? 'By month' : 'By day'],
      [mode === 'yearly' ? 'Month' : 'Day', ...header.slice(1)],
      ...v.periodRows.map((r) => line(r.label, r.bucket)),
      [],
      ['By orchard'],
      ['Orchard', ...header.slice(1)],
      ...v.orchardRows.map((r) => line(r.label, r.bucket)),
    ];
    downloadCsv(fileName('summary', v), rows);
    toast('Downloaded report summary', 'Healthy');
  }


  document.addEventListener('DOMContentLoaded', () => {
    fillMonthOptions();
    fillYearOptions();
    setMode('monthly');

    $('modeMonthly').addEventListener('click', () => setMode('monthly'));
    $('modeYearly').addEventListener('click', () => setMode('yearly'));
    ['monthSelect', 'yearSelect', 'orchardSelect'].forEach((id) => $(id).addEventListener('change', render));
    $('reloadReportBtn').addEventListener('click', loadData);
    $('downloadRecordsBtn').addEventListener('click', downloadRecords);
    $('downloadSummaryBtn').addEventListener('click', downloadSummary);

    icons();
    loadData();
  });
})();