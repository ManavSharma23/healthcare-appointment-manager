import {
  apiFetch,
  clearSession,
  getAuthState,
  restoreSession,
  setSession,
} from './api.js?v=20261228';
import {
  formatLocalDateTime,
  getClientActivity,
  initThemeToggle,
  logClientActivity,
  openCommandPalette,
  openSideDrawer,
  setButtonLoading,
  showToast,
} from './dom.js?v=20261228';
import { createIcon } from './icons.js?v=20261228';
import { startDemoTour } from './tour.js?v=20261228';
import { renderPatientDashboard, renderPatientSidebarExtras } from './views/patient.js?v=20261228';
import {
  getDoctorSearchItems,
  renderDoctorDashboard,
  renderDoctorSidebarExtras,
} from './views/doctor.js?v=20261228';
import { renderAdminDashboard, renderAdminSidebarExtras } from './views/admin.js?v=20261228';
import { renderAnalyticsDashboard } from './views/analytics.js?v=20261228';
import { renderSuperAdminDashboard } from './views/superadmin.js?v=20261228';

let publicConfig = null;
let currentTab = null;
const tabScrollPositions = new Map();
let latestPatientCounts = { upcomingCount: 0, prescriptions: [] };
let latestDoctorMeta = null;
let latestAdminMeta = null;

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
  const shell = document.getElementById('appShell');
  if (sidebar) sidebar.classList.toggle('open', open);
  if (shell) shell.classList.toggle('drawer-pushed', Boolean(open));
  if (toggleBtn) toggleBtn.setAttribute('aria-expanded', String(Boolean(open)));
}

function renderAuthScreen() {
  const authView = document.getElementById('authView');
  const appShell = document.getElementById('appShell');
  authView.classList.remove('hidden');
  appShell.classList.add('hidden');
  document.documentElement.removeAttribute('data-role');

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

async function enterDemoRole(role, triggerBtn, targetTab) {
  if (triggerBtn) setButtonLoading(triggerBtn, true, 'Opening...');
  try {
    const data = await apiFetch('/auth/demo-login', {
      method: 'POST',
      body: { role },
    });
    setSession(data.user, data.accessToken);
    renderAppShell(targetTab);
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

async function refreshNotificationBell() {
  const { user } = getAuthState();
  const bellBtn = document.getElementById('notifBellBtn');
  const countEl = document.getElementById('notifBellCount');
  if (!bellBtn || !countEl || user?.role !== 'patient') {
    bellBtn?.classList.add('hidden');
    return;
  }
  bellBtn.classList.remove('hidden');
  try {
    const data = await apiFetch('/patients/notifications');
    const unread = data.unreadCount || 0;
    countEl.textContent = String(unread);
    countEl.classList.toggle('hidden', unread === 0);
  } catch {
    // ignore
  }
}

async function openNotificationsDrawer() {
  const wrap = document.createElement('div');
  wrap.className = 'stack-sm';
  openSideDrawer('Notifications inbox', wrap);
  try {
    const data = await apiFetch('/patients/notifications');
    const items = data.notifications || [];
    if (!items.length) {
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = 'No notifications yet.';
      wrap.appendChild(p);
      return;
    }
    const markAll = document.createElement('button');
    markAll.type = 'button';
    markAll.className = 'btn btn-secondary btn-sm';
    markAll.textContent = 'Mark all as read';
    markAll.addEventListener('click', async () => {
      await apiFetch('/patients/notifications/read-all', { method: 'POST' });
      refreshNotificationBell();
      wrap.querySelectorAll('.badge-amber').forEach((b) => b.remove());
    });
    wrap.appendChild(markAll);

    items.forEach((n) => {
      const card = document.createElement('div');
      card.className = 'list-card stack-xs';
      const top = document.createElement('div');
      top.className = 'list-card-top';
      const s = document.createElement('strong');
      s.textContent = n.subject || n.type.replace(/_/g, ' ');
      top.appendChild(s);
      if (!n.read_at) {
        const unread = document.createElement('span');
        unread.className = 'badge badge-amber';
        unread.textContent = 'NEW';
        top.appendChild(unread);
      }
      const meta = document.createElement('span');
      meta.className = 'meta-line';
      meta.textContent = `${n.status} · ${formatLocalDateTime(n.created_at)}`;
      card.append(top, meta);
      wrap.appendChild(card);
    });
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function activateTab(tabId, options = {}) {
  if (currentTab) {
    tabScrollPositions.set(currentTab, window.scrollY || document.documentElement.scrollTop || 0);
  }
  currentTab = tabId;
  toggleMobileSidebar(false);
  const progressBar = document.getElementById('workspaceProgressBar');
  if (progressBar) progressBar.classList.remove('hidden');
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
  main.classList.remove('page-enter');
  void main.offsetWidth;
  main.classList.add('page-enter');

  const { user } = getAuthState();

  if (tabId.startsWith('patient')) {
    refreshNotificationBell();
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

  // Stagger workspace cards ~50ms apart when entering via landing zoom transition
  const shell = document.getElementById('appShell');
  if (shell?.classList.contains('app-zoom-enter')) {
    const targets = main.querySelectorAll(':scope > *, .card, .list-card');
    targets.forEach((node, idx) => {
      node.style.setProperty('--stagger-i', String(Math.min(idx, 10)));
    });
  }

  if (progressBar) progressBar.classList.add('hidden');
  const savedY = tabScrollPositions.get(tabId);
  if (typeof savedY === 'number' && savedY > 0) {
    window.requestAnimationFrame(() => window.scrollTo({ top: savedY, behavior: 'instant' }));
  }
}

function renderAppShell(initialTab) {
  const { user } = getAuthState();
  if (!user) {
    renderAuthScreen();
    return;
  }

  document.getElementById('authView').classList.add('hidden');
  const appShell = document.getElementById('appShell');
  appShell.classList.remove('hidden');
  document.documentElement.setAttribute('data-role', user.role);
  const searchLabel = document.querySelector('#cmdKBtn span');
  if (searchLabel) {
    searchLabel.textContent =
      user.role === 'doctor'
        ? 'Search patients & visits'
        : user.role === 'admin'
          ? 'Search staff & records'
          : 'Search doctors & visits';
  }

  const urlZoom = new URLSearchParams(window.location.search).get('zoom') === '1';
  const storedZoom = sessionStorage.getItem('pulsecare_zoom_role');
  if (urlZoom || storedZoom) {
    sessionStorage.removeItem('pulsecare_zoom_role');
    appShell.classList.add('app-zoom-enter');
  }

  const brandBack = document.querySelector('.brand-sidebar');
  if (brandBack && !brandBack.dataset.zoomBound) {
    brandBack.dataset.zoomBound = '1';
    brandBack.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const reduced =
        window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (reduced) return;
      e.preventDefault();
      sessionStorage.setItem('pulsecare_zoom_back', user.role || 'patient');
      appShell.classList.add('app-zoom-exit');
      window.setTimeout(() => {
        window.location.href = '/';
      }, 230);
    });
  }

  document.getElementById('currentUserName').textContent = user.name;
  document.getElementById('currentUserMeta').textContent = user.email;
  const avatar = document.getElementById('currentUserAvatar');
  if (avatar) avatar.textContent = getInitials(user.name);

  const demoBanner = document.getElementById('demoBanner');
  demoBanner.classList.toggle('hidden', !publicConfig?.demoMode);

  const annBanner = document.getElementById('announcementBanner');
  if (annBanner) {
    if (publicConfig?.announcementText) {
      annBanner.textContent = publicConfig.announcementText;
      annBanner.classList.remove('hidden');
    } else {
      annBanner.classList.add('hidden');
    }
  }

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
    btn.title = t.label;

    const left = document.createElement('span');
    left.className = 'nav-btn-left';
    left.appendChild(createIcon(t.id));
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

  const bottomNav = document.getElementById('mobileBottomNav');
  if (bottomNav) {
    bottomNav.replaceChildren();
    tabs.slice(0, 4).forEach((t) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'mobile-bottom-btn';
      b.dataset.tab = t.id;
      const icon = createIcon(t.id);
      const txt = document.createElement('span');
      txt.textContent = t.label.replace(/^Patient /, '').replace(/^My /, '');
      b.append(icon, txt);
      b.addEventListener('click', () => activateTab(t.id));
      bottomNav.appendChild(b);
    });
    const searchBottomBtn = document.createElement('button');
    searchBottomBtn.type = 'button';
    searchBottomBtn.id = 'mobileBottomSearchBtn';
    searchBottomBtn.className = 'mobile-bottom-btn mobile-bottom-search';
    searchBottomBtn.setAttribute('aria-label', 'Quick search');
    const sIcon = document.createElement('span');
    sIcon.textContent = '⌘';
    const sTxt = document.createElement('span');
    sTxt.textContent = 'Search';
    searchBottomBtn.append(sIcon, sTxt);
    searchBottomBtn.addEventListener('click', openQuickSearch);
    bottomNav.appendChild(searchBottomBtn);
  }

  refreshNotificationBell();
  syncPatientSidebarExtras();
  const target = initialTab && tabs.some((t) => t.id === initialTab) ? initialTab : tabs[0].id;
  activateTab(target);
}

function openQuickSearch() {
  const { user } = getAuthState();
  if (!user) return;
  const items = [];
  getAllowedTabs(user.role).forEach((t) => {
    items.push({ label: t.label, meta: 'Section', action: () => activateTab(t.id) });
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
    items.push({
      label: 'Take guided demo tour',
      meta: 'Action',
      action: () => runTour(),
    });
  }
  items.push(
    {
      label: 'Toggle Dark / Light theme',
      meta: 'Action',
      action: () => document.getElementById('themeToggleAppBtn')?.click(),
    },
    {
      label: 'Open Design System (/design)',
      meta: 'Page',
      action: () => (window.location.href = '/design'),
    },
    { label: 'Open API Docs (/docs)', meta: 'Page', action: () => (window.location.href = '/docs') }
  );
  openCommandPalette(items);
}

function openShortcutsDrawer() {
  const wrap = document.createElement('div');
  wrap.className = 'stack-xs';
  [
    ['Ctrl / ⌘ + K', 'Open quick search command palette'],
    ['?', 'Open this keyboard shortcuts guide'],
    ['Esc', 'Close modals, drawers, or tour'],
    ['g then p', 'Switch to Patient Booking (demo mode)'],
    ['g then d', 'Switch to Doctor Agenda (demo mode)'],
    ['g then a', 'Switch to Admin Console (demo mode)'],
  ].forEach(([k, desc]) => {
    const r = document.createElement('div');
    r.className = 'snapshot-row';
    const ks = document.createElement('code');
    ks.textContent = k;
    const ds = document.createElement('span');
    ds.textContent = desc;
    r.append(ks, ds);
    wrap.appendChild(r);
  });
  openSideDrawer('Keyboard shortcuts', wrap);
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

function runTour() {
  startDemoTour({
    onSwitchRole: async (role, tab) => {
      const { user } = getAuthState();
      if (user?.role !== role) {
        await enterDemoRole(role, null, tab);
      } else {
        await activateTab(tab);
      }
    },
  });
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

  // Offline / Online detection
  const syncOnline = () => {
    document.getElementById('offlineBanner')?.classList.toggle('hidden', navigator.onLine);
  };
  window.addEventListener('online', syncOnline);
  window.addEventListener('offline', syncOnline);
  syncOnline();

  document.getElementById('tabLogin').addEventListener('click', () => switchAuthMode('login'));
  document
    .getElementById('tabRegister')
    .addEventListener('click', () => switchAuthMode('register'));
  document.getElementById('menuToggleBtn').addEventListener('click', () => {
    const sidebar = document.getElementById('sidebar');
    toggleMobileSidebar(!sidebar.classList.contains('open'));
  });
  document.getElementById('collapseSidebarBtn')?.addEventListener('click', () => {
    document.getElementById('appShell')?.classList.toggle('sidebar-collapsed');
  });
  document.getElementById('notifBellBtn')?.addEventListener('click', openNotificationsDrawer);
  document.getElementById('takeTourBtn')?.addEventListener('click', runTour);
  document.getElementById('cmdKBtn')?.addEventListener('click', openQuickSearch);
  document.getElementById('shortcutsBtn')?.addEventListener('click', openShortcutsDrawer);
  document.getElementById('activityLogBtn')?.addEventListener('click', openActivityLogDrawer);

  // Keyboard shortcuts: Ctrl/Cmd+K, ?, and g+p/d/a
  let gPressedAt = 0;
  document.addEventListener('keydown', (e) => {
    const tag = (e.target?.tagName || '').toLowerCase();
    const isTyping = tag === 'input' || tag === 'textarea' || tag === 'select';

    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openQuickSearch();
      return;
    }
    if (isTyping) return;
    if (e.key === '?') {
      e.preventDefault();
      openShortcutsDrawer();
      return;
    }
    if (e.key.toLowerCase() === 'g') {
      gPressedAt = Date.now();
      return;
    }
    if (Date.now() - gPressedAt < 900 && publicConfig?.demoMode) {
      const k = e.key.toLowerCase();
      if (k === 'p') enterDemoRole('patient');
      else if (k === 'd') enterDemoRole('doctor');
      else if (k === 'a') enterDemoRole('admin');
      gPressedAt = 0;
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
  const requestedTab = params.get('tab');
  const validRole = ['patient', 'doctor', 'admin'].includes(requestedRole) ? requestedRole : null;

  if (publicConfig?.demoMode && validRole) {
    await enterDemoRole(validRole, null, requestedTab);
    return;
  }

  const restored = await restoreSession();
  if (restored) {
    renderAppShell(requestedTab);
    return;
  }

  if (publicConfig?.demoMode) {
    await enterDemoRole('patient', null, requestedTab);
    return;
  }

  renderAuthScreen();
}

init();

// App Navigation Enhancements: scroll shrink/collapsing title, swipe tabs, swipe back, hold shortcut
const appTabHistory = [];

(function initAppNavigationEnhancements() {
  const stickyBar = document.getElementById('appStickyBar');
  const mobileTop = document.querySelector('.mobile-topbar');
  const workspaceRoot = document.getElementById('workspaceRoot');

  // 1. Shrinks on scroll + collapsing title
  window.addEventListener(
    'scroll',
    () => {
      const scrolled = (window.scrollY || document.documentElement.scrollTop || 0) > 24;
      stickyBar?.classList.toggle('is-scrolled', scrolled);
      mobileTop?.classList.toggle('is-scrolled', scrolled);
    },
    { passive: true }
  );

  // Sync collapsing title when nav buttons update
  const titleObserver = new MutationObserver(() => {
    const activeBtn = document.querySelector('#navLinks button.active');
    const titleEl = document.getElementById('appStickyTitle');
    if (activeBtn && titleEl) {
      titleEl.textContent = activeBtn.textContent?.trim() || 'Workspace';
    }
    if (currentTab && appTabHistory[appTabHistory.length - 1] !== currentTab) {
      appTabHistory.push(currentTab);
      if (appTabHistory.length > 15) appTabHistory.shift();
    }
  });
  const navLinks = document.getElementById('navLinks');
  if (navLinks) {
    titleObserver.observe(navLinks, {
      subtree: true,
      attributes: true,
      attributeFilter: ['class'],
    });
  }

  // 2. Swipe between tabs + Swipe back anywhere (left-edge right-swipe)
  if (workspaceRoot) {
    let sx = 0;
    let sy = 0;
    let tracking = false;

    workspaceRoot.addEventListener('pointerdown', (e) => {
      if (e.target.closest('input, textarea, select, button, a, .table-wrap')) return;
      sx = e.clientX;
      sy = e.clientY;
      tracking = true;
    });

    workspaceRoot.addEventListener('pointerup', (e) => {
      if (!tracking) return;
      tracking = false;
      const dx = e.clientX - sx;
      const dy = e.clientY - sy;
      if (Math.abs(dx) < 85 || Math.abs(dx) < Math.abs(dy) * 1.6) return;

      // Left-edge swipe back anywhere
      if (sx < 44 && dx > 85) {
        if (appTabHistory.length > 1) {
          appTabHistory.pop();
          const prev = appTabHistory[appTabHistory.length - 1];
          if (prev) activateTab(prev);
        } else {
          window.location.href = '/';
        }
        return;
      }

      // Swipe between role tabs
      const { user } = getAuthState();
      if (!user) return;
      const tabs = getAllowedTabs(user.role);
      const curIdx = tabs.findIndex((t) => t.id === currentTab);
      if (curIdx < 0) return;
      if (dx < 0 && curIdx < tabs.length - 1) {
        activateTab(tabs[curIdx + 1].id);
      } else if (dx > 0 && curIdx > 0) {
        activateTab(tabs[curIdx - 1].id);
      }
    });
  }

  // 3. Hold for shortcut (long-press ~480ms on nav/search/menu opens shortcuts)
  let holdTimer = null;
  document.addEventListener('pointerdown', (e) => {
    const target = e.target.closest('#cmdKBtn, #menuToggleBtn, .nav-btn');
    if (!target) return;
    holdTimer = window.setTimeout(() => {
      document.getElementById('shortcutsBtn')?.click();
    }, 480);
  });
  ['pointerup', 'pointercancel', 'pointerleave'].forEach((evt) => {
    document.addEventListener(evt, () => {
      if (holdTimer) {
        window.clearTimeout(holdTimer);
        holdTimer = null;
      }
    });
  });
})();
