import { apiFetch, clearSession, getAuthState, restoreSession, setSession } from './api.js';
import {
  getClientActivity,
  initThemeToggle,
  logClientActivity,
  openCommandPalette,
  openSideDrawer,
  setButtonLoading,
  showToast,
} from './dom.js';
import { renderPatientDashboard, renderPatientSidebarExtras } from './views/patient.js';
import {
  getDoctorSearchItems,
  renderDoctorDashboard,
  renderDoctorSidebarExtras,
} from './views/doctor.js';
import { renderAdminDashboard, renderAdminSidebarExtras } from './views/admin.js';
import { renderAnalyticsDashboard } from './views/analytics.js';
import { renderSuperAdminDashboard } from './views/superadmin.js';

let publicConfig = null;
let currentTab = null;
let latestPatientCounts = { upcomingCount: 0, prescriptions: [] };
let latestDoctorMeta = null;
let latestAdminMeta = null;

const NAV_ICONS = {
  patient:
    '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/></svg>',
  'patient-appointments':
    '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
  'patient-prescriptions':
    '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 3h6l1 4H8l1-4z"/><rect x="6" y="7" width="12" height="14" rx="2"/><path d="M12 11v6M9 14h6"/></svg>',
  'patient-summaries':
    '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h6"/></svg>',
  'patient-waitlist':
    '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg>',
  doctor:
    '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4.8 2.3A.3.3 0 1 0 5 2H4a2 2 0 0 0-2 2v5a6 6 0 0 0 6 6v0a6 6 0 0 0 6-6V4a2 2 0 0 0-2-2h-1"/><path d="M8 15v1a6 6 0 0 0 6 6v0a6 6 0 0 0 6-6v-4"/><circle cx="20" cy="10" r="2"/></svg>',
  admin:
    '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>',
  analytics:
    '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 20V10M12 20V4M6 20v-6"/></svg>',
  superadmin:
    '<svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2L3 14h9l-1 8 10-12h-9l1-8z"/></svg>',
};

function createSvgIcon(id) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(NAV_ICONS[id] || NAV_ICONS.patient, 'image/svg+xml');
  return doc.documentElement;
}

function getInitials(name) {
  const parts = String(name || 'U')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return parts
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');
}

function toggleMobileSidebar(open) {
  const sidebar = document.getElementById('sidebar');
  const toggleBtn = document.getElementById('menuToggleBtn');
  if (sidebar) sidebar.classList.toggle('open', open);
  if (toggleBtn) toggleBtn.setAttribute('aria-expanded', String(Boolean(open)));
}

function renderAuthScreen() {
  const authView = document.getElementById('authView');
  const appShell = document.getElementById('appShell');
  authView.classList.remove('hidden');
  appShell.classList.add('hidden');

  const demoHint = document.getElementById('demoAccountsHint');
  demoHint.replaceChildren();
  if (publicConfig?.demoMode) {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = 'Instant demo access — click any role to jump right in (no password needed):';
    const row = document.createElement('div');
    row.className = 'btn-group';
    [
      ['patient', 'Patient Demo'],
      ['doctor', 'Doctor Agenda'],
      ['admin', 'Admin Console'],
    ].forEach(([role, label]) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn btn-primary btn-sm';
      b.textContent = label;
      b.addEventListener('click', () => enterDemoRole(role, b));
      row.appendChild(b);
    });
    demoHint.append(p, row);
    demoHint.classList.remove('hidden');
  } else {
    demoHint.classList.add('hidden');
  }
}

async function enterDemoRole(role, triggerBtn) {
  if (triggerBtn) setButtonLoading(triggerBtn, true, 'Opening...');
  try {
    const data = await apiFetch('/auth/demo-login', {
      method: 'POST',
      body: { role },
    });
    setSession(data.user, data.accessToken);
    renderAppShell();
    showToast(`Switched to ${data.user.role} demo (${data.user.name}).`, 'info', 2500);
    return true;
  } catch (err) {
    showToast(err.message, 'error');
    renderAuthScreen();
    return false;
  } finally {
    if (triggerBtn) setButtonLoading(triggerBtn, false);
  }
}

function switchAuthMode(mode) {
  const isLogin = mode === 'login';
  document.getElementById('loginForm').classList.toggle('hidden', !isLogin);
  document.getElementById('registerForm').classList.toggle('hidden', isLogin);
  const tabLogin = document.getElementById('tabLogin');
  const tabRegister = document.getElementById('tabRegister');
  tabLogin.classList.toggle('active', isLogin);
  tabLogin.setAttribute('aria-selected', String(isLogin));
  tabRegister.classList.toggle('active', !isLogin);
  tabRegister.setAttribute('aria-selected', String(!isLogin));
}

function getAllowedTabs(role) {
  if (role === 'patient') {
    return [
      { id: 'patient', label: 'Patient Booking' },
      { id: 'patient-appointments', label: 'My Appointments', badgeKey: 'upcomingCount' },
      { id: 'patient-prescriptions', label: 'Prescriptions' },
      { id: 'patient-summaries', label: 'Visit Summaries' },
      { id: 'patient-waitlist', label: 'My Waitlist' },
    ];
  }
  if (role === 'doctor') {
    return [
      { id: 'doctor', label: 'Doctor Agenda' },
      { id: 'analytics', label: 'Insights' },
    ];
  }
  return [
    { id: 'admin', label: 'Admin Console' },
    { id: 'analytics', label: 'Insights' },
    { id: 'superadmin', label: 'Super Admin' },
  ];
}

function refreshPatientBadge() {
  const badge = document.querySelector('[data-nav-badge="upcomingCount"]');
  if (badge) {
    badge.textContent = String(latestPatientCounts.upcomingCount || 0);
    badge.classList.toggle('hidden', !latestPatientCounts.upcomingCount);
  }
}

function syncPatientSidebarExtras() {
  const extras = document.getElementById('sidebarExtras');
  const { user } = getAuthState();
  if (!extras) return;
  if (user?.role === 'patient') {
    renderPatientSidebarExtras(extras, latestPatientCounts.prescriptions, syncPatientSidebarExtras);
  } else if (user?.role === 'doctor') {
    renderDoctorSidebarExtras(extras, latestDoctorMeta);
  } else if (user?.role === 'admin') {
    renderAdminSidebarExtras(extras, latestAdminMeta);
  } else {
    extras.replaceChildren();
  }
}

async function activateTab(tabId, options = {}) {
  currentTab = tabId;
  toggleMobileSidebar(false);
  document.querySelectorAll('#navLinks button').forEach((btn) => {
    const active = btn.dataset.tab === tabId;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-current', active ? 'page' : 'false');
  });
  document.querySelectorAll('#mobileBottomNav button').forEach((btn) => {
    const active = btn.dataset.tab === tabId;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-current', active ? 'page' : 'false');
  });

  const main = document.getElementById('workspaceRoot');
  const { user } = getAuthState();

  if (tabId.startsWith('patient')) {
    await renderPatientDashboard(main, publicConfig, user, tabId, {
      onNavigate: (nextTab) => activateTab(nextTab),
      onCountsUpdate: (counts) => {
        latestPatientCounts = counts;
        refreshPatientBadge();
        syncPatientSidebarExtras();
      },
    });
  } else if (tabId === 'doctor') {
    await renderDoctorDashboard(
      main,
      publicConfig,
      {
        onDoctorMeta: (meta) => {
          latestDoctorMeta = meta;
          syncPatientSidebarExtras();
        },
      },
      options
    );
  } else if (tabId === 'admin') {
    await renderAdminDashboard(main, {
      onAdminMeta: (meta) => {
        latestAdminMeta = meta;
        syncPatientSidebarExtras();
      },
      onOpenSearch: openQuickSearch,
    });
  } else if (tabId === 'analytics') {
    await renderAnalyticsDashboard(main, publicConfig, {
      onOpenAgenda: user?.role === 'doctor' ? (opts) => activateTab('doctor', opts) : null,
    });
  } else if (tabId === 'superadmin') {
    await renderSuperAdminDashboard(main, publicConfig, { onOpenSearch: openQuickSearch });
  }
}

function renderAppShell() {
  const { user } = getAuthState();
  if (!user) {
    renderAuthScreen();
    return;
  }

  document.getElementById('authView').classList.add('hidden');
  document.getElementById('appShell').classList.remove('hidden');
  document.documentElement.setAttribute('data-role', user.role);

  document.getElementById('currentUserName').textContent = user.name;
  document.getElementById('currentUserMeta').textContent = user.email;
  const avatar = document.getElementById('currentUserAvatar');
  if (avatar) avatar.textContent = getInitials(user.name);

  const demoBanner = document.getElementById('demoBanner');
  demoBanner.classList.toggle('hidden', !publicConfig?.demoMode);

  const roleSwitcher = document.getElementById('demoRoleSwitcher');
  if (roleSwitcher) {
    roleSwitcher.classList.toggle('hidden', !publicConfig?.demoMode);
    roleSwitcher.querySelectorAll('[data-demo-role]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.demoRole === user.role);
      btn.setAttribute('aria-pressed', String(btn.dataset.demoRole === user.role));
    });
  }

  const nav = document.getElementById('navLinks');
  nav.replaceChildren();
  const tabs = getAllowedTabs(user.role);
  for (const t of tabs) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nav-btn';
    btn.dataset.tab = t.id;

    const left = document.createElement('span');
    left.className = 'nav-btn-left';
    left.appendChild(createSvgIcon(t.id));
    const lbl = document.createElement('span');
    lbl.textContent = t.label;
    left.appendChild(lbl);
    btn.appendChild(left);

    if (t.badgeKey) {
      const badge = document.createElement('span');
      badge.className = 'nav-badge hidden';
      badge.dataset.navBadge = t.badgeKey;
      badge.textContent = '0';
      btn.appendChild(badge);
    }

    btn.addEventListener('click', () => activateTab(t.id));
    nav.appendChild(btn);
  }

  // Mobile bottom navigation bar (<= 900px)
  const bottomNav = document.getElementById('mobileBottomNav');
  if (bottomNav) {
    bottomNav.replaceChildren();
    tabs.slice(0, 4).forEach((t) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'mobile-bottom-btn';
      b.dataset.tab = t.id;
      const icon = createSvgIcon(t.id);
      const txt = document.createElement('span');
      txt.textContent = t.label.replace(/^Patient /, '').replace(/^My /, '');
      b.append(icon, txt);
      b.addEventListener('click', () => activateTab(t.id));
      bottomNav.appendChild(b);
    });
  }

  syncPatientSidebarExtras();
  activateTab(tabs[0].id);
}

function openQuickSearch() {
  const { user } = getAuthState();
  if (!user) return;
  const items = [];
  getAllowedTabs(user.role).forEach((t) => {
    items.push({
      label: t.label,
      meta: 'Section',
      action: () => activateTab(t.id),
    });
  });
  if (user.role === 'doctor') {
    items.push(
      ...getDoctorSearchItems((apptId) => activateTab('doctor', { focusAppointmentId: apptId }))
    );
  }
  if (publicConfig?.demoMode) {
    ['patient', 'doctor', 'admin'].forEach((r) => {
      if (r !== user.role) {
        items.push({
          label: `Switch to ${r.charAt(0).toUpperCase() + r.slice(1)} demo`,
          meta: 'Role',
          action: () => enterDemoRole(r),
        });
      }
    });
  }
  openCommandPalette(items);
}

function openActivityLogDrawer() {
  const wrap = document.createElement('div');
  wrap.className = 'stack-xs';
  const entries = getClientActivity();
  if (!entries.length) {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = 'No actions recorded in this session yet.';
    wrap.appendChild(p);
  } else {
    entries.forEach((e) => {
      const row = document.createElement('div');
      row.className = 'list-card list-card-top';
      const m = document.createElement('span');
      m.textContent = e.message;
      const t = document.createElement('span');
      t.className = 'meta-line';
      t.textContent = e.time;
      row.append(m, t);
      wrap.appendChild(row);
    });
  }
  openSideDrawer('Session activity log', wrap);
}

let sessionWarnTimer = null;
function resetSessionWarningTimer() {
  clearTimeout(sessionWarnTimer);
  sessionWarnTimer = setTimeout(() => {
    if (!getAuthState().user) return;
    showToast('Your access session refreshes soon. Click to stay active.', 'warning', 10_000, {
      undoLabel: 'Stay active',
      onUndo: () => {
        logClientActivity('Extended active session');
        resetSessionWarningTimer();
      },
    });
  }, 13 * 60_000);
}

async function init() {
  initThemeToggle('themeToggleBtn');
  initThemeToggle('themeToggleAppBtn');

  try {
    const res = await fetch('/config/public');
    if (res.ok) publicConfig = await res.json();
  } catch {
    publicConfig = { demoMode: false };
  }

  document.getElementById('tabLogin').addEventListener('click', () => switchAuthMode('login'));
  document
    .getElementById('tabRegister')
    .addEventListener('click', () => switchAuthMode('register'));
  document.getElementById('menuToggleBtn').addEventListener('click', () => {
    const sidebar = document.getElementById('sidebar');
    toggleMobileSidebar(!sidebar.classList.contains('open'));
  });
  document.getElementById('cmdKBtn')?.addEventListener('click', openQuickSearch);
  document.getElementById('activityLogBtn')?.addEventListener('click', openActivityLogDrawer);
  document.addEventListener('keydown', (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openQuickSearch();
    }
  });
  resetSessionWarningTimer();

  document.querySelectorAll('[data-demo-role]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetRole = btn.dataset.demoRole;
      if (getAuthState().user?.role === targetRole) return;
      enterDemoRole(targetRole, btn);
    });
  });

  document.getElementById('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type="submit"]');
    setButtonLoading(btn, true, 'Signing in...');
    try {
      const data = await apiFetch('/auth/login', {
        method: 'POST',
        body: {
          email: document.getElementById('loginEmail').value,
          password: document.getElementById('loginPassword').value,
        },
      });
      setSession(data.user, data.accessToken);
      document.getElementById('loginPassword').value = '';
      showToast(`Welcome back, ${data.user.name}.`, 'success');
      renderAppShell();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setButtonLoading(btn, false);
    }
  });

  document.getElementById('registerForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = e.target.querySelector('button[type="submit"]');
    setButtonLoading(btn, true, 'Creating account...');
    try {
      const data = await apiFetch('/auth/register', {
        method: 'POST',
        body: {
          name: document.getElementById('regName').value,
          email: document.getElementById('regEmail').value,
          password: document.getElementById('regPassword').value,
        },
      });
      setSession(data.user, data.accessToken);
      showToast('Account created!', 'success');
      renderAppShell();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setButtonLoading(btn, false);
    }
  });

  document.getElementById('logoutBtn').addEventListener('click', async () => {
    try {
      await apiFetch('/auth/logout', { method: 'POST' });
    } catch {
      // clear local state regardless
    }
    clearSession();
    document.documentElement.removeAttribute('data-role');
    showToast('Signed out.', 'info');
    renderAuthScreen();
  });

  const params = new URLSearchParams(window.location.search);
  const requestedRole = params.get('role');
  const validRole = ['patient', 'doctor', 'admin'].includes(requestedRole) ? requestedRole : null;

  if (publicConfig?.demoMode && validRole) {
    await enterDemoRole(validRole);
    return;
  }

  const restored = await restoreSession();
  if (restored) {
    renderAppShell();
    return;
  }

  if (publicConfig?.demoMode) {
    await enterDemoRole('patient');
    return;
  }

  renderAuthScreen();
}

init();
