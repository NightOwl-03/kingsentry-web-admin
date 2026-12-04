let doughnutChartInstance = null;

const API_BASE = 'http://localhost:3000/api/dashboard';

function setText(id, value) {
  const el = document.getElementById(id);
  if (el) el.textContent = value;
}
function setWidth(id, value) {
  const el = document.getElementById(id);
  if (el) el.style.width = value;
}

function initCharts() {
  if (typeof Chart === 'undefined') {
    console.error('Chart.js failed to load — charts skipped.');
    return;
  }

  const doughnutEl = document.getElementById('diseaseDoughnutChart');
  if (doughnutEl) {
    doughnutChartInstance = new Chart(doughnutEl.getContext('2d'), {
      type: 'doughnut',
      data: {
        labels: ['Healthy', 'Leaf Spot', 'Leaf Blight', 'Unknown'],
        datasets: [{
          data: [0, 0, 0, 0],
          backgroundColor: ['#2d6a4f', '#d4a373', '#bc4749', '#94a3b8'],
          borderWidth: 4,
          borderColor: '#ffffff',
          hoverOffset: 8
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '76%',
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (context) => ` ${context.label}: ${context.raw} scans`
            }
          }
        }
      }
    });
  }


  window.doughnutChartInstance = doughnutChartInstance;
}

function renderKPIs(kpis) {
  const total   = Number(kpis.total)      || 0;
  const healthy = Number(kpis.healthy)    || 0;
  const spot    = Number(kpis.leafSpot)   || 0;
  const blight  = Number(kpis.leafBlight) || 0;
  const unknown = Number(kpis.unknown)    || 0;

  state.kpis = { total, healthy, leafSpot: spot, leafBlight: blight, unknown };

  setText('kpiTotalScans', total.toLocaleString());
  setText('kpiHealthy',    healthy.toLocaleString());
  setText('kpiLeafSpot',   spot.toLocaleString());
  setText('kpiLeafBlight', blight.toLocaleString());
  setText('kpiUnknown',    unknown.toLocaleString());   // optional element, ignored if missing

  const pct = (n) => (total > 0 ? ((n / total) * 100).toFixed(1) : '0.0');
  const hp = pct(healthy), sp = pct(spot), bp = pct(blight);

  setText('kpiHealthyPct',    `${hp}%`);
  setText('kpiLeafSpotPct',   `${sp}%`);
  setText('kpiLeafBlightPct', `${bp}%`);
  setWidth('kpiHealthyBar',    `${hp}%`);
  setWidth('kpiLeafSpotBar',   `${sp}%`);
  setWidth('kpiLeafBlightBar', `${bp}%`);
  setText('legendHealthy', `${hp}%`);
  setText('legendSpot',    `${sp}%`);
  setText('legendBlight',  `${bp}%`);
  setText('centerHealthPct', `${Math.round(parseFloat(hp))}%`);

  if (doughnutChartInstance) {
    doughnutChartInstance.data.datasets[0].data = [healthy, spot, blight, unknown];
    doughnutChartInstance.update();
  }
}

async function updateKPIsAndCharts() {
  try {
    const response = await authFetch(`${API_BASE}/kpis`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    renderKPIs(await response.json());
  } catch (error) {
    console.error('Error fetching KPIs:', error);
    renderKPIs({});            
  }
}

async function renderRecentScansFeed() {
  const recentBody = document.getElementById('dashboardRecentScansBody');
  if (!recentBody) return;

  try {
    const response = await authFetch(`${API_BASE}/scans?limit=100`);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const realScans = await response.json();

    state.scans = Array.isArray(realScans) ? realScans : [];
    recentBody.innerHTML = '';

    if (state.scans.length === 0) {
      recentBody.innerHTML = `<tr><td colspan="5" class="py-4 text-center text-slate-400">No scan data found yet.</td></tr>`;
      return;
    }

    state.scans.slice(0, 5).forEach(scan => {
      const detectedClass = scan.detected_class || 'Unknown';
      const confidence = Math.min(Number(scan.confidence_pct) || 0, 100);
      const badgeClass = getBadgeClass(detectedClass);
      const barColor = detectedClass === 'Healthy' ? 'bg-[#2d6a4f]'
                     : detectedClass === 'Leaf Spot' ? 'bg-[#d4a373]'
                     : detectedClass === 'Leaf Blight' ? 'bg-[#bc4749]' : 'bg-slate-400';

      const tr = document.createElement('tr');
      tr.className = 'hover:bg-slate-50 transition-colors';
      tr.innerHTML = `
        <td class="py-3 px-4 font-mono font-bold text-slate-800">${String(scan.id).substring(0, 8)}...</td>
        <td class="py-3 px-4"><span class="font-bold text-slate-900">${escapeHtml(scan.orchard_name || 'Unknown orchard')}</span></td>
        <td class="py-3 px-4">
          <span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold ${badgeClass}">${detectedClass}</span>
        </td>
        <td class="py-3 px-4">
          <div class="flex items-center space-x-1.5">
            <div class="w-12 bg-slate-100 h-1.5 rounded-full overflow-hidden">
              <div class="h-full ${barColor}" style="width: ${confidence}%"></div>
            </div>
            <span class="font-mono text-xs font-bold text-slate-700">${confidence.toFixed(1)}%</span>
          </div>
        </td>
        <td class="py-3 px-4 text-xs text-slate-500">${new Date(scan.scan_timestamp).toLocaleDateString()}</td>
      `;
      recentBody.appendChild(tr);
    });

    refreshIcons();   
  } catch (error) {
    console.error('Error fetching scans from database:', error);
    recentBody.innerHTML = `<tr><td colspan="5" class="py-4 text-center text-red-500">Error loading data. Make sure the Node server is running.</td></tr>`;
  }
}

async function refreshDashboard() {
  await Promise.all([updateKPIsAndCharts(), renderRecentScansFeed()]);
  showToast('Dashboard refreshed from database', 'Healthy');
}

function togglePanel(panelId, forceState) {
  const panel = document.getElementById(panelId);
  if (!panel) return;

  const isCurrentlyExpanded = panel.classList.contains('is-expanded');
  const shouldExpand = forceState !== undefined ? forceState : !isCurrentlyExpanded;

  if (shouldExpand) {
    panel.classList.remove('is-collapsed');
    panel.classList.add('is-expanded');
  } else {
    panel.classList.remove('is-expanded');
    panel.classList.add('is-collapsed');
  }

  if (shouldExpand) {
    if (panelId === 'panel-diagnostics' && window.doughnutChartInstance) window.doughnutChartInstance.resize();
  }
}
window.togglePanel = togglePanel; 

function safely(label, fn) {
  try { fn(); } catch (e) { console.error(`[dashboard] ${label} failed:`, e); }
}

document.addEventListener('DOMContentLoaded', () => {
  safely('icons', refreshIcons);

  document.body.classList.add('hover-expand-enabled');

  const allPanelIds = ['panel-kpi', 'panel-diagnostics', 'panel-livefeed'];

  safely('charts', initCharts);
  updateKPIsAndCharts();
  renderRecentScansFeed();
});