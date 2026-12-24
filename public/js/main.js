import { apiFetch, clearSession, getAuthState, restoreSession, setSession } from './api.js';
import { initThemeToggle, setButtonLoading, showToast } from './dom.js';
import { renderPatientDashboard } from './views/patient.js';
import { renderDoctorDashboard } from './views/doctor.js';
import { renderAdminDashboard } from './views/admin.js';
import { renderAnalyticsDashboard } from './views/analytics.js';
import { renderSuperAdminDashboard } from './views/superadmin.js';

let publicConfig = null;
let currentTab = null;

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
  if (
    publicConfig?.demoMode &&
    Array.isArray(publicConfig.demoAccounts) &&
    publicConfig.demoAccounts.length
  ) {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent =
      'Demo mode enabled — click an email to prefill the sign-in form (use the password set in SEED_PASSWORD):';
    const row = document.createElement('div');
    row.className = 'btn-group';
    for (const acc of publicConfig.demoAccounts) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn btn-secondary btn-sm';
      b.textContent = `${acc.label} (${acc.email})`;
      b.addEventListener('click', () => {
        switchAuthMode('login');
        document.getElementById('loginEmail').value = acc.email;
        document.getElementById('loginPassword').focus();
      });
      row.appendChild(b);
    }
    demoHint.append(p, row);
    demoHint.classList.remove('hidden');
  } else {
    demoHint.classList.add('hidden');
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
  if (role === 'patient') return [{ id: 'patient', label: 'Patient Booking' }];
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

async function activateTab(tabId) {
  currentTab = tabId;
  toggleMobileSidebar(false);
  document.querySelectorAll('#navLinks button').forEach((btn) => {
    const active = btn.dataset.tab === tabId;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-current', active ? 'page' : 'false');
  });

  const main = document.getElementById('workspaceRoot');
  if (tabId === 'patient') await renderPatientDashboard(main, publicConfig);
  else if (tabId === 'doctor') await renderDoctorDashboard(main);
  else if (tabId === 'admin') await renderAdminDashboard(main);
  else if (tabId === 'analytics') await renderAnalyticsDashboard(main);
  else if (tabId === 'superadmin') await renderSuperAdminDashboard(main);
}

function renderAppShell() {
  const { user } = getAuthState();
  if (!user) {
    renderAuthScreen();
    return;
  }

  document.getElementById('authView').classList.add('hidden');
  document.getElementById('appShell').classList.remove('hidden');

  document.getElementById('currentUserName').textContent = user.name;
  document.getElementById('currentUserMeta').textContent = `${user.role} · ${user.email}`;

  const demoBanner = document.getElementById('demoBanner');
  demoBanner.classList.toggle('hidden', !publicConfig?.demoMode);

  const nav = document.getElementById('navLinks');
  nav.replaceChildren();
  const tabs = getAllowedTabs(user.role);
  for (const t of tabs) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nav-btn';
    btn.dataset.tab = t.id;
    btn.textContent = t.label;
    btn.addEventListener('click', () => activateTab(t.id));
    nav.appendChild(btn);
  }

  activateTab(tabs[0].id);
}

async function init() {
  initThemeToggle('themeToggleBtn');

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
    showToast('Signed out.', 'info');
    renderAuthScreen();
  });

  const restored = await restoreSession();
  if (restored) {
    renderAppShell();
  } else {
    renderAuthScreen();
  }
}

init();
