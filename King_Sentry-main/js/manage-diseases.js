// Disease information tab (loaded after manage-treatments.js)
const DISEASES_API = 'http://localhost:3000/api/diseases';
const byId = (id) => document.getElementById(id);

let diseasesLoaded = false;
let diseases = [];

// Same splitting rule as the Android app: items separated by ";" or "."
function splitItems(text) {
  return String(text || '').split(/[;.]/).map((t) => t.trim()).filter(Boolean);
}

function bulletList(title, text) {
  const items = splitItems(text);
  if (!items.length) return '';
  return `
    <div>
      <h4 class="text-xs font-bold text-[#235940] mb-1.5">${escapeHtml(title)}</h4>
      <ul class="list-disc pl-5 space-y-1 text-sm text-slate-700">
        ${items.map((i) => `<li>${escapeHtml(i)}</li>`).join('')}
      </ul>
    </div>`;
}

function diseaseCardHtml(d) {
  const url = safeUrl(d.reference_url);
  const refName = d.reference_name || (url ? url : 'No reference listed');
  const ref = url
    ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" class="text-[#235940] font-semibold hover:underline">${escapeHtml(refName)}</a>`
    : `<span class="font-semibold text-slate-600">${escapeHtml(refName)}</span>`;
  const updated = formatUpdated(d.updated_at);

  return `
    <div class="remedy-card bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex flex-col space-y-4">
      <div class="flex items-start justify-between gap-3">
        <div class="flex items-center gap-2 flex-wrap">
          <h3 class="font-display font-bold text-lg text-slate-900">${escapeHtml(d.disease_name)}</h3>
          <span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold ${getBadgeClass(d.detected_class)}">${escapeHtml(d.detected_class)}</span>
        </div>
        <button data-edit-disease-id="${escapeHtml(d.id)}" title="Edit disease information" aria-label="Edit ${escapeHtml(d.disease_name)}"
                class="card-action p-1.5 rounded-lg text-slate-500 hover:text-[#235940] hover:bg-emerald-50 shrink-0">
          <i data-lucide="pencil" class="w-4 h-4"></i>
        </button>
      </div>
      <p class="remedy-text text-sm text-slate-700 leading-relaxed">${escapeHtml(d.description) || '<span class="text-slate-400">No description yet.</span>'}</p>
      <div class="grid grid-cols-1 md:grid-cols-3 gap-5">
        ${bulletList('Symptoms', d.symptoms)}
        ${bulletList('Possible causes', d.possible_causes)}
        ${bulletList('Prevention tips', d.prevention_tips)}
      </div>
      <div class="text-xs text-slate-500 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <span>Reference: ${ref}</span>
        <span class="text-slate-400">Version ${escapeHtml(d.content_version ?? 1)}${updated ? ` · Updated ${escapeHtml(updated)}` : ''}</span>
      </div>
    </div>`;
}

function renderDiseases() {
  const container = byId('diseasesContainer');
  if (!container) return;
  if (!diseases.length) {
    container.innerHTML = `<div class="py-12 text-center text-slate-400 text-sm">No disease information yet. Open the app while online so it can sync its disease library.</div>`;
    return;
  }
  container.innerHTML = diseases.map(diseaseCardHtml).join('');
  refreshIcons();
}

async function loadDiseases() {
  const container = byId('diseasesContainer');
  if (container) container.innerHTML = `<div class="py-12 text-center text-slate-400 text-sm">Loading disease information...</div>`;
  try {
    const response = await authFetch(DISEASES_API);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    diseases = Array.isArray(data) ? data : [];
    diseasesLoaded = true;
    renderDiseases();
  } catch (error) {
    console.error('Error fetching diseases:', error);
    diseases = [];
    if (container) container.innerHTML = `<div class="py-12 text-center text-red-500 text-sm">Could not load disease information. Make sure the Node server is running.</div>`;
  }
}

function showTab(which) {
  const isDiseases = which === 'diseases';
  byId('treatmentsView')?.classList.toggle('hidden', isDiseases);
  byId('diseasesView')?.classList.toggle('hidden', !isDiseases);
  byId('openAddRemedyBtn')?.classList.toggle('hidden', isDiseases);

  [['tabTreatments', !isDiseases], ['tabDiseases', isDiseases]].forEach(([id, active]) => {
    const t = byId(id);
    if (!t) return;
    t.setAttribute('aria-selected', String(active));
    t.classList.toggle('border-leafGreen', active);
    t.classList.toggle('text-leafGreen', active);
    t.classList.toggle('border-transparent', !active);
    t.classList.toggle('text-slate-500', !active);
  });

  if (isDiseases && !diseasesLoaded) loadDiseases();
}

function openDiseaseModal(d) {
  byId('diseaseId').value = d.id;
  byId('diseaseModalTitle').textContent = `Edit: ${d.disease_name}`;
  byId('diseaseDescription').value = d.description || '';
  byId('diseaseSymptoms').value = d.symptoms || '';
  byId('diseaseCauses').value = d.possible_causes || '';
  byId('diseasePrevention').value = d.prevention_tips || '';
  byId('diseaseRefName').value = d.reference_name || '';
  byId('diseaseRefUrl').value = d.reference_url || '';
  byId('diseaseModal')?.classList.remove('hidden');
  byId('diseaseDescription')?.focus();
}

function closeDiseaseModal() {
  byId('diseaseModal')?.classList.add('hidden');
}

async function saveDisease(e) {
  e.preventDefault();
  const id = byId('diseaseId').value;
  const refUrl = byId('diseaseRefUrl').value.trim();
  if (refUrl && !safeUrl(refUrl)) return showToast('Reference link must start with http:// or https://', 'Leaf Spot');

  const btn = byId('saveDiseaseBtn');
  btn.disabled = true;
  try {
    const response = await authFetch(`${DISEASES_API}/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        description: byId('diseaseDescription').value,
        symptoms: byId('diseaseSymptoms').value,
        possible_causes: byId('diseaseCauses').value,
        prevention_tips: byId('diseasePrevention').value,
        reference_name: byId('diseaseRefName').value,
        reference_url: refUrl,
      }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);

    closeDiseaseModal();
    showToast('Disease information updated. Apps will get it on their next sync.', 'Healthy');
    await loadDiseases();
  } catch (error) {
    console.error('Error saving disease:', error);
    showToast(`Save failed: ${escapeHtml(error.message)}`, 'Leaf Blight');
  } finally {
    btn.disabled = false;
  }
}

document.addEventListener('DOMContentLoaded', () => {
  byId('tabTreatments')?.addEventListener('click', () => showTab('treatments'));
  byId('tabDiseases')?.addEventListener('click', () => showTab('diseases'));

  byId('diseasesContainer')?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-edit-disease-id]');
    if (!btn) return;
    const d = diseases.find((x) => String(x.id) === String(btn.dataset.editDiseaseId));
    if (d) openDiseaseModal(d);
  });

  byId('closeDiseaseModal')?.addEventListener('click', closeDiseaseModal);
  byId('cancelDiseaseBtn')?.addEventListener('click', closeDiseaseModal);
  byId('diseaseModal')?.addEventListener('click', (e) => { if (e.target === e.currentTarget) closeDiseaseModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDiseaseModal(); });
  byId('diseaseForm')?.addEventListener('submit', saveDisease);
});