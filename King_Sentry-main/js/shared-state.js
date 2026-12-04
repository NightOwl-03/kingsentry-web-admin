if (window.location.pathname.includes('login.html') &&
    new URLSearchParams(window.location.search).get('logout') === '1') {
  localStorage.removeItem('kingsentry_current_user');
}

let _parsedUser = null;
try {
  _parsedUser = JSON.parse(localStorage.getItem('kingsentry_current_user'));
} catch (e) {
  _parsedUser = null;   
}
const currentUserInfo = _parsedUser;

if (!window.location.pathname.includes('login.html')) {
  if (!currentUserInfo || currentUserInfo.role !== 'admin') {
    alert('Access Denied! For Administrators only.');
    window.location.href = 'login.html';
  }
} else if (currentUserInfo && currentUserInfo.role === 'admin') {
  console.warn('[auth] Admin session found on the login page - redirecting to dashboard.');
  window.location.href = 'dashboard.html';
}

const state = {
  currentTreatmentFilter: 'ALL',
  showBboxOverlay: true,
  highVeinContrast: false,
  hoverModeActive: true,                       
  activeInspectionScan: null,
  zones: ['Zone A (Slope)', 'Zone B (Riverbed)', 'Zone C (Ridge)', 'Zone D (Nursery)'],
  kpis: { total: 0, healthy: 0, leafSpot: 0, leafBlight: 0 },
  scans: [],
  remedies: []
};

function refreshIcons() {
  if (window.lucide && typeof window.lucide.createIcons === 'function') {
    window.lucide.createIcons();
  } else {
    console.warn('Lucide not loaded yet — icons skipped.');
  }
}

const ME_API = 'http://localhost:3000/api/me';
let isLoggingOut = false;   

function roleLabel(role) {
  const r = String(role || '').toLowerCase();
  if (r === 'admin') return 'Administrator';
  return r ? r.charAt(0).toUpperCase() + r.slice(1) : '';
}

function renderHeaderProfile(profile) {
  const displayName = profile.username
    || (profile.email ? profile.email.split('@')[0] : 'Admin');
  const initials = displayName.substring(0, 2).toUpperCase();

  document.querySelectorAll('header .text-xs.font-bold.text-slate-800.leading-tight').forEach((nameEl) => {
    nameEl.textContent = displayName;
    if (nameEl.nextElementSibling) nameEl.nextElementSibling.textContent = roleLabel(profile.role);
  });
  document.querySelectorAll('header .w-8.h-8.rounded-xl.bg-gradient-to-br').forEach((el) => {
    el.textContent = initials;
  });
}

async function loadMyProfile() {
  if (!currentUserInfo || !document.querySelector('header .w-8.h-8.rounded-xl')) return;

  renderHeaderProfile(currentUserInfo);

  const token = currentUserInfo.access_token;
  if (!token) return;               

  try {
    const res = await fetch(ME_API, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) return;            
    const me = await res.json();

    if (isLoggingOut || !localStorage.getItem('kingsentry_current_user')) return;

    if (me.role !== 'admin') {      
      localStorage.removeItem('kingsentry_current_user');
      window.location.href = 'login.html';
      return;
    }

    renderHeaderProfile(me);
    localStorage.setItem('kingsentry_current_user', JSON.stringify({
      ...currentUserInfo, email: me.email, role: me.role, username: me.username,
    }));
  } catch (e) {
    console.warn('Could not load profile from server:', e.message);
  }
}

document.addEventListener('DOMContentLoaded', loadMyProfile);

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function authFetch(url, options = {}) {
  const headers = new Headers(options.headers || {});
  const token = currentUserInfo && currentUserInfo.access_token;
  if (token) headers.set('Authorization', `Bearer ${token}`);
  return fetch(url, { ...options, headers });
}

function getBadgeClass(diseaseClass) {
  switch (diseaseClass) {
    case 'Healthy':
      return 'bg-emerald-100 text-[#1b4332] border border-emerald-300';
    case 'Leaf Spot':
      return 'bg-amber-100 text-amber-900 border border-amber-300';
    case 'Leaf Blight':
      return 'bg-rose-100 text-[#bc4749] border border-rose-300';
    case 'Unknown':
      return 'bg-slate-100 text-slate-600 border border-slate-300';
    default:
      return 'bg-slate-100 text-slate-800';
  }
}

function showToast(message, type = 'Healthy') {
  const toastContainer = document.getElementById('toastContainer');
  if (!toastContainer) return;

  const toast = document.createElement('div');
  let borderLeftColor = '#2d6a4f';
  let icon = 'check-circle';

  if (type === 'Leaf Blight') {
    borderLeftColor = '#bc4749';
    icon = 'alert-octagon';
  } else if (type === 'Leaf Spot') {
    borderLeftColor = '#d4a373';
    icon = 'alert-triangle';
  }

  toast.className = `pointer-events-auto flex items-center space-x-3 bg-white text-slate-800 text-xs sm:text-sm px-4 py-3 rounded-2xl shadow-xl border border-slate-200 transition-all duration-300 transform translate-y-2 opacity-0`;
  toast.style.borderLeft = `5px solid ${borderLeftColor}`;
  toast.innerHTML = `
    <i data-lucide="${icon}" class="w-5 h-5 shrink-0" style="color: ${borderLeftColor}"></i>
    <div class="font-medium text-slate-800">${message}</div>
  `;

  toastContainer.appendChild(toast);
  refreshIcons();

  setTimeout(() => {
    toast.classList.remove('translate-y-2', 'opacity-0');
  }, 20);

  setTimeout(() => {
    toast.classList.add('translate-y-2', 'opacity-0');
    setTimeout(() => toast.remove(), 300);
  }, 4000);
}

document.addEventListener('DOMContentLoaded', () => {
  const sidebar = document.getElementById('sidebar');
  const mobileMenuBtn = document.getElementById('mobileMenuBtn');
  const closeSidebarMobileBtn = document.getElementById('closeSidebarMobileBtn');
  const sidebarBackdrop = document.getElementById('sidebarBackdrop');

  mobileMenuBtn?.addEventListener('click', () => {
    sidebar?.classList.remove('-translate-x-full');
    sidebarBackdrop?.classList.remove('hidden');
  });
  const closeDrawer = () => {
    sidebar?.classList.add('-translate-x-full');
    sidebarBackdrop?.classList.add('hidden');
  };
  closeSidebarMobileBtn?.addEventListener('click', closeDrawer);
  sidebarBackdrop?.addEventListener('click', closeDrawer);

  document.getElementById('logoutBtn')?.addEventListener('click', () => {
    isLoggingOut = true;
    localStorage.removeItem('kingsentry_current_user');
    showToast('Session logged out. Redirecting to login...', 'Healthy');
    setTimeout(() => { window.location.replace('login.html?logout=1'); }, 600);
  });
});