const TREATMENTS_API = 'http://localhost:3000/api/treatments';

function normalizeDiseaseClass(value) {
  const v = String(value || '').toLowerCase();
  if (v.includes('blight')) return 'Leaf Blight';
  if (v.includes('spot')) return 'Leaf Spot';
  if (v.includes('healthy')) return 'Healthy';
  return 'Unknown';
}

function treatmentMatchesFilter(remedy, filter) {
  const f = String(filter || 'ALL').toLowerCase();
  if (f === 'all') return true;
  return remedy.detected_class === normalizeDiseaseClass(f);
}

function safeUrl(url) {
  return /^https?:\/\//i.test(url || '') ? url : null;
}

function formatUpdated(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('en-PH', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function setCount(id, value) {
  const el = document.getElementById(id);
  if (el) el.textContent = String(value);
}

function remedyCardHtml(r) {
  const url = safeUrl(r.article_source_url);
  const sourceName = r.expert_reference_name || (url ? url : 'No source listed');
  const source = url
    ? `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer" class="text-[#235940] font-semibold hover:underline">${escapeHtml(sourceName)}</a>`
    : `<span class="font-semibold text-slate-600">${escapeHtml(sourceName)}</span>`;

  const fromApp = r.source_local_id != null
    ? `<span class="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 text-[10px] font-semibold">From app</span>`
    : '';
  const updated = formatUpdated(r.updated_at);

  return `
    <div class="remedy-card bg-white rounded-2xl border border-slate-200 p-5 shadow-sm flex flex-col space-y-3">
      <div class="flex items-start justify-between gap-3">
        <div class="flex items-center gap-2 flex-wrap">
          <span class="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold ${getBadgeClass(r.detected_class)}">${escapeHtml(r.detected_class)}</span>
          ${fromApp}
        </div>
        <div class="flex items-center gap-1 shrink-0">
          <button data-edit-id="${escapeHtml(r.id)}" title="Edit treatment" aria-label="Edit treatment"
                  class="card-action p-1.5 rounded-lg text-slate-500 hover:text-[#235940] hover:bg-emerald-50">
            <i data-lucide="pencil" class="w-4 h-4"></i>
          </button>
          <button data-delete-id="${escapeHtml(r.id)}" title="Delete treatment" aria-label="Delete treatment"
                  class="card-action p-1.5 rounded-lg text-slate-500 hover:text-[#bc4749] hover:bg-rose-50">
            <i data-lucide="trash-2" class="w-4 h-4"></i>
          </button>
        </div>
      </div>
      <p class="remedy-text text-sm font-medium text-slate-800 leading-relaxed">${escapeHtml(r.treatment_action)}</p>
      <div class="text-xs text-slate-500 flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <span>Source: ${source}</span>
        ${updated ? `<span class="text-slate-400">Updated ${escapeHtml(updated)}</span>` : ''}
      </div>
    </div>
  `;
}

function renderRemedies() {
  const container = document.getElementById('remediesContainer');
  if (!container) return;

  const all = state.remedies;
  const filtered = all.filter((r) => treatmentMatchesFilter(r, state.currentTreatmentFilter));

  setCount('countAllRemedies', all.length);
  setCount('countSpotRemedies', all.filter((r) => r.detected_class === 'Leaf Spot').length);
  setCount('countBlightRemedies', all.filter((r) => r.detected_class === 'Leaf Blight').length);
  setCount('countHealthyRemedies', all.filter((r) => r.detected_class === 'Healthy').length);

  if (filtered.length === 0) {
    container.innerHTML = `
      <div class="col-span-full py-12 text-center text-slate-400 text-sm">
        No treatments here yet. Use "Add treatment" to create one.
      </div>
    `;
    return;
  }

  container.innerHTML = filtered.map(remedyCardHtml).join('');
  refreshIcons();
}

async function reloadRemedies() {
  const container = document.getElementById('remediesContainer');
  if (container) {
    container.innerHTML = `<div class="col-span-full py-12 text-center text-slate-400 text-sm">Loading treatments...</div>`;
  }

  try {
    const response = await authFetch(TREATMENTS_API);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = await response.json();
    state.remedies = Array.isArray(data) ? data : [];
    renderRemedies();
  } catch (error) {
    console.error('Error fetching treatments:', error);
    state.remedies = [];
    if (container) {
      container.innerHTML = `<div class="col-span-full py-12 text-center text-red-500 text-sm">Could not load treatments. Make sure the Node server is running.</div>`;
    }
  }
}

const $ = (id) => document.getElementById(id);

function openRemedyModal(remedy = null) {
  $('remedyForm')?.reset();
  $('remedyId').value = remedy ? remedy.id : '';
  $('remedyModalTitle').textContent = remedy ? 'Edit treatment' : 'Add treatment';
  $('saveRemedyBtn').textContent = remedy ? 'Save changes' : 'Save treatment';

  if (remedy) {
    $('remedyTargetDisease').value = remedy.detected_class;
    $('remedyAction').value = remedy.treatment_action || '';
    $('remedyExpertRef').value = remedy.expert_reference_name || '';
    $('remedyArticleUrl').value = remedy.article_source_url || '';
  } else if (['Leaf Spot', 'Leaf Blight', 'Healthy'].includes(state.currentTreatmentFilter)) {
    $('remedyTargetDisease').value = state.currentTreatmentFilter;   
  }

  $('remedyModal')?.classList.remove('hidden');
  $('remedyAction')?.focus();
}

function closeRemedyModal() {
  $('remedyModal')?.classList.add('hidden');
}

async function saveRemedy(e) {
  e.preventDefault();

  const id = $('remedyId').value;
  const diseaseClass = normalizeDiseaseClass($('remedyTargetDisease').value);
  const action = $('remedyAction').value.trim();
  const expertRef = $('remedyExpertRef').value.trim();
  const articleUrl = $('remedyArticleUrl').value.trim();

  if (!action) return showToast('Please enter the treatment recommendation.', 'Leaf Spot');
  if (diseaseClass === 'Unknown') return showToast('Please choose a disease.', 'Leaf Spot');
  if (articleUrl && !safeUrl(articleUrl)) return showToast('Source link must start with http:// or https://', 'Leaf Spot');

  const saveBtn = $('saveRemedyBtn');
  saveBtn.disabled = true;

  try {
    const response = await authFetch(id ? `${TREATMENTS_API}/${encodeURIComponent(id)}` : TREATMENTS_API, {
      method: id ? 'PATCH' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        disease_class: diseaseClass,
        treatment_action: action,
        expert_reference_name: expertRef,
        article_source_url: articleUrl,
      }),
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);

    closeRemedyModal();
    showToast(id ? 'Treatment updated. Apps will get it on their next sync.' : 'Treatment added. Apps will get it on their next sync.', diseaseClass);
    await reloadRemedies();
  } catch (error) {
    console.error('Error saving treatment:', error);
    showToast(`Save failed: ${escapeHtml(error.message)}`, 'Leaf Blight');
  } finally {
    saveBtn.disabled = false;
  }
}

async function deleteRemedy(remedyId) {
  const remedy = state.remedies.find((r) => String(r.id) === String(remedyId));
  if (!remedy) return;
  if (!window.confirm('Delete this treatment? It will also be removed from the app on its next sync.')) return;

  try {
    const response = await authFetch(`${TREATMENTS_API}/${encodeURIComponent(remedyId)}`, { method: 'DELETE' });
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      throw new Error(result.error || `HTTP ${response.status}`);
    }
    showToast('Treatment deleted', 'Healthy');
    await reloadRemedies();
  } catch (error) {
    console.error('Error deleting treatment:', error);
    showToast(`Delete failed: ${escapeHtml(error.message)}`, 'Leaf Blight');
  }
}

document.addEventListener('DOMContentLoaded', () => {
  refreshIcons();
  reloadRemedies();

  $('remediesContainer')?.addEventListener('click', (e) => {
    const del = e.target.closest('[data-delete-id]');
    if (del) return deleteRemedy(del.dataset.deleteId);

    const edit = e.target.closest('[data-edit-id]');
    if (edit) {
      const remedy = state.remedies.find((r) => String(r.id) === String(edit.dataset.editId));
      if (remedy) openRemedyModal(remedy);
    }
  });

  document.querySelectorAll('.treatment-filter-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.treatment-filter-btn').forEach((b) => {
        b.classList.remove('bg-[#1b4332]', 'text-white', 'shadow-sm');
        b.classList.add('bg-white', 'text-slate-600', 'border', 'border-slate-200');
      });
      btn.classList.remove('bg-white', 'text-slate-600', 'border', 'border-slate-200');
      btn.classList.add('bg-[#1b4332]', 'text-white', 'shadow-sm');

      state.currentTreatmentFilter = btn.getAttribute('data-filter');
      renderRemedies();
    });
  });

  $('openAddRemedyBtn')?.addEventListener('click', () => openRemedyModal());
  $('closeRemedyModal')?.addEventListener('click', closeRemedyModal);
  $('cancelRemedyBtn')?.addEventListener('click', closeRemedyModal);
  $('remedyModal')?.addEventListener('click', (e) => { if (e.target === e.currentTarget) closeRemedyModal(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeRemedyModal(); });
  $('remedyForm')?.addEventListener('submit', saveRemedy);
});