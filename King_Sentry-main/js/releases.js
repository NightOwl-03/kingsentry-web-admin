const REL_API = 'http://localhost:3000/api/releases';
const el = (id) => document.getElementById(id);

function fmtDate(iso) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleString('en-PH', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}
function fmtSize(bytes) {
  const n = Number(bytes) || 0;
  return n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`;
}
async function apiJson(path, options) {
  const res = await authFetch(`${REL_API}${path}`, options);
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `HTTP ${res.status}`);
  return body;
}
const activeBadge = '<span class="px-2 py-0.5 rounded-full bg-emerald-100 text-[#1b4332] border border-emerald-300 text-[10px] font-bold">Active</span>';

let models = [];

function modelCardHtml(m) {
  const labels = Array.isArray(m.labels) && m.labels.length ? m.labels.join(', ') : 'not listed';
  return `
    <div class="remedy-card bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex flex-col gap-2">
      <div class="flex items-start justify-between gap-3">
        <div class="flex items-center gap-2 flex-wrap">
          <h3 class="font-display font-bold text-slate-900">${escapeHtml(m.version_name)}</h3>
          <span class="text-xs text-slate-500">model #${escapeHtml(m.version_code)}</span>
          ${m.is_active ? activeBadge : ''}
        </div>
        ${m.is_active ? '' : `<button data-activate-model="${escapeHtml(m.id)}" class="px-3.5 py-1.5 rounded-xl bg-leafGreen hover:bg-emerald-700 text-white text-xs font-bold shrink-0">Activate</button>`}
      </div>
      ${m.release_notes ? `<p class="text-sm text-slate-700">${escapeHtml(m.release_notes)}</p>` : ''}
      <div class="text-xs text-slate-500 flex flex-wrap gap-x-5 gap-y-1">
        <span>${escapeHtml(fmtSize(m.size_bytes))}</span>
        <span>Input ${escapeHtml(m.input_size)} px</span>
        <span>Needs app code &ge; ${escapeHtml(m.min_app_version_code)}</span>
        <span>SHA-256 ${escapeHtml(String(m.sha256).slice(0, 12))}…</span>
        <span>${escapeHtml(fmtDate(m.created_at))}</span>
      </div>
      <div class="text-xs text-slate-500">Classes: ${escapeHtml(labels)}</div>
    </div>`;
}

function renderModels() {
  const active = models.find((m) => m.is_active);
  el('activeModelLine').textContent = active
    ? `Phones are receiving: ${active.version_name} (model #${active.version_code})`
    : 'No model is active. Phones use the model bundled inside the app.';
  el('deactivateModelsBtn').classList.toggle('hidden', !active);
  el('modelsList').innerHTML = models.length
    ? models.map(modelCardHtml).join('')
    : '<div class="py-8 text-center text-slate-400 text-sm">No models uploaded yet.</div>';
}

async function loadModels() {
  try { models = await apiJson('/models'); renderModels(); }
  catch (e) {
    console.error(e);
    el('activeModelLine').textContent = 'Could not load models. Run releases-migration.sql and make sure the Node server is running.';
  }
}

let apps = [];

function appCardHtml(a) {
  return `
    <div class="remedy-card bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex flex-col gap-2">
      <div class="flex items-start justify-between gap-3">
        <div class="flex items-center gap-2 flex-wrap">
          <h3 class="font-display font-bold text-slate-900">Version ${escapeHtml(a.version_name)}</h3>
          <span class="text-xs text-slate-500">code ${escapeHtml(a.version_code)}</span>
          ${a.is_active ? activeBadge : '<span class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 text-[10px] font-bold">Hidden</span>'}
          ${a.force_update ? '<span class="px-2 py-0.5 rounded-full bg-rose-100 text-[#bc4749] border border-rose-300 text-[10px] font-bold">Mandatory</span>' : ''}
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <button data-toggle-active="${escapeHtml(a.id)}" class="px-3 py-1.5 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 text-xs font-bold">${a.is_active ? 'Unpublish' : 'Publish'}</button>
          <button data-toggle-force="${escapeHtml(a.id)}" class="px-3 py-1.5 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-100 text-xs font-bold">${a.force_update ? 'Make optional' : 'Make mandatory'}</button>
        </div>
      </div>
      ${a.release_notes ? `<p class="text-sm text-slate-700">${escapeHtml(a.release_notes)}</p>` : ''}
      <div class="text-xs text-slate-500 flex flex-wrap gap-x-5 gap-y-1">
        <a href="${escapeHtml(safeUrlRel(a.apk_url) || '#')}" target="_blank" rel="noopener noreferrer" class="text-[#235940] font-semibold hover:underline">Download link</a>
        <span>${escapeHtml(fmtDate(a.created_at))}</span>
      </div>
    </div>`;
}
const safeUrlRel = (u) => (/^https?:\/\//i.test(u || '') ? u : null);

function renderApps() {
  el('appsList').innerHTML = apps.length
    ? apps.map(appCardHtml).join('')
    : '<div class="py-8 text-center text-slate-400 text-sm">No app versions announced yet.</div>';
}

async function loadApps() {
  try { apps = await apiJson('/apps'); renderApps(); }
  catch (e) { console.error(e); el('appsList').innerHTML = '<div class="py-8 text-center text-red-500 text-sm">Could not load app versions.</div>'; }
}

document.addEventListener('DOMContentLoaded', () => {
  refreshIcons();
  loadModels();
  loadApps();

  el('modelForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const file = el('modelFile').files[0];
    if (!file) return;
    const btn = el('uploadModelBtn');
    btn.disabled = true; btn.textContent = 'Uploading...';
    try {
      const params = new URLSearchParams({
        file_name: file.name,
        version_name: el('modelVersionName').value.trim(),
        labels: el('modelLabels').value,
        input_size: el('modelInputSize').value,
        min_app_version_code: el('modelMinApp').value,
        release_notes: el('modelNotes').value.trim(),
      });
      await apiJson(`/models?${params}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
      showToast('Model uploaded. Press Activate to roll it out.', 'Healthy');
      el('modelForm').reset();
      el('modelInputSize').value = 640; el('modelMinApp').value = 1;
      await loadModels();
    } catch (err) {
      showToast(`Upload failed: ${escapeHtml(err.message)}`, 'Leaf Blight');
    } finally { btn.disabled = false; btn.textContent = 'Upload model'; }
  });

  el('modelsList').addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-activate-model]');
    if (!btn) return;
    const m = models.find((x) => String(x.id) === btn.dataset.activateModel);
    if (!m || !window.confirm(`Send "${m.version_name}" to all phones? They download it the next time they are online.`)) return;
    try { await apiJson(`/models/${encodeURIComponent(m.id)}/activate`, { method: 'POST' }); showToast('Model activated.', 'Healthy'); await loadModels(); }
    catch (err) { showToast(`Activate failed: ${escapeHtml(err.message)}`, 'Leaf Blight'); }
  });

  el('deactivateModelsBtn').addEventListener('click', async () => {
    if (!window.confirm('Roll everyone back to the model bundled inside the app?')) return;
    try { await apiJson('/models/deactivate-all', { method: 'POST' }); showToast('Phones will use their bundled model.', 'Healthy'); await loadModels(); }
    catch (err) { showToast(`Failed: ${escapeHtml(err.message)}`, 'Leaf Blight'); }
  });

  el('appForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const file = el('appApkFile').files[0];
    const link = el('appLink').value.trim();
    if (!file && !link) return showToast('Choose an APK file or paste a link.', 'Leaf Spot');
    const btn = el('saveAppBtn');
    btn.disabled = true; btn.textContent = 'Saving...';
    const fields = {
      version_name: el('appVersionName').value.trim(),
      version_code: el('appVersionCode').value,
      release_notes: el('appNotes').value.trim(),
      force_update: el('appForce').checked,
      is_active: el('appPublish').checked,
    };
    try {
      if (file) {
        const params = new URLSearchParams({ ...fields, file_name: file.name });
        await apiJson(`/apps/upload?${params}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
      } else {
        await apiJson('/apps', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...fields, apk_url: link }) });
      }
      showToast('App version saved.', 'Healthy');
      el('appForm').reset(); el('appPublish').checked = true;
      await loadApps();
    } catch (err) {
      showToast(`Save failed: ${escapeHtml(err.message)}`, 'Leaf Blight');
    } finally { btn.disabled = false; btn.textContent = 'Save app version'; }
  });

  el('appsList').addEventListener('click', async (e) => {
    const act = e.target.closest('[data-toggle-active]');
    const force = e.target.closest('[data-toggle-force]');
    const id = act ? act.dataset.toggleActive : force ? force.dataset.toggleForce : null;
    if (!id) return;
    const a = apps.find((x) => String(x.id) === id);
    if (!a) return;
    try {
      await apiJson(`/apps/${encodeURIComponent(id)}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(act ? { is_active: !a.is_active } : { force_update: !a.force_update }),
      });
      await loadApps();
    } catch (err) { showToast(`Update failed: ${escapeHtml(err.message)}`, 'Leaf Blight'); }
  });
});