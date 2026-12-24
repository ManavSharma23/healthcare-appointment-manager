import { apiFetch, downloadAuthenticatedFile, getAuthState, setSuperAdminToken } from '../api.js';
import {
  animateCountUp,
  createSkeletonList,
  logClientActivity,
  openSideDrawer,
  setButtonLoading,
  showToast,
} from '../dom.js';

let elevatedExpiresAt = 0;
let countdownTimer = null;

function stopCountdown() {
  if (countdownTimer) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
}

function actionTone(action) {
  if (/FAILED|DELETE|SUSPENDED|REUSE/.test(action)) return 'danger';
  if (/SEEDED|CREATED|RESTORED|PURGED|REACTIVATED/.test(action)) return 'ok';
  return 'warn';
}

function showConfigDiffModal(oldCfg, newCfg) {
  return new Promise((resolve) => {
    const changes = Object.keys(newCfg).filter((k) => String(oldCfg[k]) !== String(newCfg[k]));
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');

    const card = document.createElement('div');
    card.className = 'modal-card stack-sm pop-in';
    const h = document.createElement('h3');
    h.style.margin = '0';
    h.textContent = 'Review configuration changes';

    if (!changes.length) {
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = 'No settings changed from their current database values.';
      const ok = Object.assign(document.createElement('button'), {
        type: 'button',
        className: 'btn btn-secondary',
        textContent: 'Close',
      });
      ok.addEventListener('click', () => {
        backdrop.remove();
        resolve(false);
      });
      card.append(h, p, ok);
      backdrop.appendChild(card);
      document.body.appendChild(backdrop);
      return;
    }

    const table = document.createElement('table');
    table.className = 'diff-table';
    const thead = document.createElement('thead');
    const hr = document.createElement('tr');
    ['Setting', 'Before', 'After'].forEach((lbl) => {
      const th = document.createElement('th');
      th.textContent = lbl;
      hr.appendChild(th);
    });
    thead.appendChild(hr);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    changes.forEach((k) => {
      const tr = document.createElement('tr');
      const a = document.createElement('td');
      a.textContent = k.replace(/_/g, ' ');
      const b = document.createElement('td');
      b.className = 'diff-old';
      b.textContent = String(oldCfg[k]);
      const c = document.createElement('td');
      c.className = 'diff-new';
      c.textContent = String(newCfg[k]);
      tr.append(a, b, c);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);

    const acts = document.createElement('div');
    acts.className = 'modal-actions';
    const cancelBtn = Object.assign(document.createElement('button'), {
      type: 'button',
      className: 'btn btn-secondary',
      textContent: 'Cancel',
    });
    const confirmBtn = Object.assign(document.createElement('button'), {
      type: 'button',
      className: 'btn btn-primary',
      textContent: 'Save changes',
    });
    const close = (r) => {
      backdrop.remove();
      resolve(r);
    };
    cancelBtn.addEventListener('click', () => close(false));
    confirmBtn.addEventListener('click', () => close(true));
    acts.append(cancelBtn, confirmBtn);
    card.append(h, table, acts);
    backdrop.appendChild(card);
    document.body.appendChild(backdrop);
    confirmBtn.focus();
  });
}

async function openUserManagementDrawer() {
  const wrap = document.createElement('div');
  wrap.className = 'stack-sm';
  wrap.appendChild(createSkeletonList(2));
  openSideDrawer('User management', wrap);

  async function refreshUsers() {
    try {
      const { users } = await apiFetch('/superadmin/users', { useSuperAdmin: true });
      wrap.replaceChildren();
      users.forEach((u) => {
        const card = document.createElement('div');
        card.className = 'list-card stack-xs';
        const top = document.createElement('div');
        top.className = 'list-card-top';
        const info = document.createElement('div');
        const name = document.createElement('strong');
        name.textContent = u.name;
        const em = document.createElement('div');
        em.className = 'meta-line';
        em.textContent = u.email;
        info.append(name, em);
        const pill = document.createElement('span');
        pill.className = `status-dot-pill ${u.suspended ? 'dot-inactive' : 'dot-active'}`;
        pill.textContent = u.suspended ? 'Suspended' : u.role;
        top.append(info, pill);

        const acts = document.createElement('div');
        acts.className = 'btn-group';
        const roleSel = document.createElement('select');
        roleSel.className = 'input';
        roleSel.style.width = 'auto';
        roleSel.style.minHeight = '34px';
        ['patient', 'doctor', 'admin'].forEach((r) => {
          const o = document.createElement('option');
          o.value = r;
          o.textContent = r;
          if (u.role === r) o.selected = true;
          roleSel.appendChild(o);
        });
        roleSel.addEventListener('change', async () => {
          try {
            await apiFetch(`/superadmin/users/${u.id}/role`, {
              method: 'PATCH',
              useSuperAdmin: true,
              body: { role: roleSel.value },
            });
            showToast(`Updated role for ${u.email} to ${roleSel.value}.`, 'success');
            refreshUsers();
          } catch (err) {
            showToast(err.message, 'error');
            refreshUsers();
          }
        });

        const resetBtn = Object.assign(document.createElement('button'), {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          textContent: 'Reset pwd',
        });
        resetBtn.addEventListener('click', async () => {
          try {
            const res = await apiFetch(`/superadmin/users/${u.id}/reset-password`, {
              method: 'POST',
              useSuperAdmin: true,
            });
            showToast(`Temp password for ${u.email}: ${res.tempPassword}`, 'warning', 15_000);
          } catch (err) {
            showToast(err.message, 'error');
          }
        });

        const susBtn = Object.assign(document.createElement('button'), {
          type: 'button',
          className: u.suspended ? 'btn btn-secondary btn-sm' : 'btn btn-danger-outline btn-sm',
          textContent: u.suspended ? 'Restore' : 'Suspend',
        });
        susBtn.addEventListener('click', async () => {
          try {
            await apiFetch(`/superadmin/users/${u.id}/status`, {
              method: 'PATCH',
              useSuperAdmin: true,
              body: { suspended: !u.suspended },
            });
            showToast(u.suspended ? 'Account restored.' : 'Account suspended.', 'info');
            refreshUsers();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });

        acts.append(roleSel, resetBtn, susBtn);
        card.append(top, acts);
        wrap.appendChild(card);
      });
    } catch (err) {
      wrap.replaceChildren();
      showToast(err.message, 'error');
    }
  }
  await refreshUsers();
}

export async function renderSuperAdminDashboard(container, publicConfig, callbacks) {
  stopCountdown();
  container.replaceChildren();

  const header = document.createElement('header');
  header.className = 'greeting-row';
  const hLeft = document.createElement('div');
  const h1 = document.createElement('h1');
  h1.className = 'greeting-title';
  h1.textContent = 'Super Admin';
  const sub = document.createElement('p');
  sub.className = 'greeting-sub';
  sub.textContent = 'System health, security and configuration.';
  hLeft.append(h1, sub);
  const searchPill = Object.assign(document.createElement('button'), {
    type: 'button',
    className: 'search-pill-btn',
    textContent: 'Search · Ctrl K',
  });
  searchPill.addEventListener('click', () => callbacks?.onOpenSearch?.());
  header.append(hLeft, searchPill);
  container.appendChild(header);

  if (!getAuthState().hasSuperAdminToken) {
    const unlockCard = document.createElement('section');
    unlockCard.className = 'card stack-sm narrow-card';
    const h2 = document.createElement('h2');
    h2.textContent = 'Unlock Super Admin Session';
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = publicConfig?.demoMode
      ? 'Demo mode is enabled — unlock with one click or enter a server access key.'
      : 'Enter SUPERADMIN_ACCESS_KEY to receive a short-lived (15 min) signed JWT stored in memory only.';
    unlockCard.append(h2, p);

    if (publicConfig?.demoMode) {
      const demoBtn = Object.assign(document.createElement('button'), {
        type: 'button',
        className: 'btn btn-primary',
        textContent: '1-Click Demo Unlock',
      });
      demoBtn.addEventListener('click', async () => {
        setButtonLoading(demoBtn, true, 'Unlocking...');
        try {
          const res = await apiFetch('/superadmin/demo-unlock', { method: 'POST' });
          setSuperAdminToken(res.superAdminToken);
          elevatedExpiresAt = Date.now() + (res.expiresInSeconds || 900) * 1000;
          showToast(res.message, 'success');
          renderSuperAdminDashboard(container, publicConfig, callbacks);
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          setButtonLoading(demoBtn, false);
        }
      });
      unlockCard.appendChild(demoBtn);
    }

    const form = document.createElement('form');
    form.className = 'stack-sm';
    const input = Object.assign(document.createElement('input'), {
      type: 'password',
      className: 'input',
      placeholder: 'Super Admin access key',
      required: true,
      autocomplete: 'off',
    });
    const btn = Object.assign(document.createElement('button'), {
      type: 'submit',
      className: publicConfig?.demoMode ? 'btn btn-secondary' : 'btn btn-primary',
      textContent: 'Verify with key',
    });
    form.append(input, btn);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      setButtonLoading(btn, true, 'Verifying...');
      try {
        const res = await apiFetch('/superadmin/verify', {
          method: 'POST',
          body: { key: input.value },
        });
        setSuperAdminToken(res.superAdminToken);
        elevatedExpiresAt = Date.now() + (res.expiresInSeconds || 900) * 1000;
        input.value = '';
        showToast(res.message, 'success');
        renderSuperAdminDashboard(container, publicConfig, callbacks);
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        setButtonLoading(btn, false);
      }
    });
    unlockCard.appendChild(form);
    container.appendChild(unlockCard);
    return;
  }

  if (!elevatedExpiresAt || elevatedExpiresAt <= Date.now()) {
    elevatedExpiresAt = Date.now() + 900_000;
  }

  // Visible Elevated Session Bar with LIVE countdown
  const elevatedBar = document.createElement('div');
  elevatedBar.className = 'elevated-bar';
  const eLeft = document.createElement('div');
  const eTitle = document.createElement('strong');
  eTitle.textContent = 'Elevated Super Admin session active';
  const eTimer = document.createElement('span');
  eTimer.className = 'meta-line';
  eLeft.append(eTitle, eTimer);
  const lockBtn = Object.assign(document.createElement('button'), {
    type: 'button',
    className: 'btn btn-white btn-sm',
    textContent: 'Lock session',
  });
  lockBtn.addEventListener('click', () => {
    stopCountdown();
    setSuperAdminToken(null);
    renderSuperAdminDashboard(container, publicConfig, callbacks);
  });
  elevatedBar.append(eLeft, lockBtn);
  container.appendChild(elevatedBar);

  const tickElevated = () => {
    const ms = elevatedExpiresAt - Date.now();
    if (ms <= 0) {
      stopCountdown();
      setSuperAdminToken(null);
      showToast('Elevated Super Admin session expired.', 'warning');
      renderSuperAdminDashboard(container, publicConfig, callbacks);
      return;
    }
    const sec = Math.ceil(ms / 1000);
    eTimer.textContent = `Token held in memory only · expires in ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  };
  tickElevated();
  countdownTimer = setInterval(tickElevated, 1000);

  // 6 KPIs
  const kpiRow = document.createElement('div');
  kpiRow.className = 'admin-kpi-row';
  kpiRow.style.marginTop = '1rem';
  container.appendChild(kpiRow);

  // Main 2-column grid
  const grid = document.createElement('div');
  grid.className = 'admin-grid';
  grid.style.marginTop = '1.15rem';
  const leftCol = document.createElement('div');
  leftCol.className = 'stack-md';
  const rightCol = document.createElement('div');
  rightCol.className = 'stack-md';

  // --- LEFT 1: Audit Trail dense monospace table ---
  const auditCard = document.createElement('section');
  auditCard.className = 'card stack-sm';
  const aTop = document.createElement('div');
  aTop.className = 'list-card-top';
  const aTitle = document.createElement('h2');
  aTitle.textContent = 'Audit trail';
  const aTools = document.createElement('div');
  aTools.className = 'range-btn-group';
  const actFilter = document.createElement('select');
  actFilter.className = 'input';
  actFilter.style.width = 'auto';
  actFilter.style.minHeight = '34px';
  [
    ['', 'All actions'],
    ['USER_REGISTERED', 'USER_REGISTERED'],
    ['LOGIN_FAILED', 'LOGIN_FAILED'],
    ['SUPERADMIN', 'SUPERADMIN_*'],
    ['DOCTOR', 'DOCTOR_*'],
    ['CONFIG', 'CONFIG_*'],
    ['SYSTEM', 'SYSTEM_*'],
  ].forEach(([v, l]) => {
    const o = document.createElement('option');
    o.value = v;
    o.textContent = l;
    actFilter.appendChild(o);
  });
  const actorIn = Object.assign(document.createElement('input'), {
    className: 'input',
    placeholder: 'Actor',
    type: 'search',
  });
  actorIn.style.width = '120px';
  actorIn.style.minHeight = '34px';
  const dateFilter = Object.assign(document.createElement('input'), {
    className: 'input',
    type: 'date',
  });
  dateFilter.style.width = 'auto';
  dateFilter.style.minHeight = '34px';
  const csvBtn = Object.assign(document.createElement('button'), {
    type: 'button',
    className: 'range-btn',
    textContent: 'Export CSV',
  });
  aTools.append(actFilter, actorIn, dateFilter, csvBtn);
  aTop.append(aTitle, aTools);

  const auditWrap = document.createElement('div');
  auditWrap.className = 'dense-table-wrap';
  auditCard.append(aTop, auditWrap);

  // --- LEFT 2: System Configuration with Review & Save diff + Rollback ---
  const cfgCard = document.createElement('section');
  cfgCard.className = 'card stack-sm';
  const cfgTitle = document.createElement('h2');
  cfgTitle.textContent = 'System configuration';
  const cfgForm = document.createElement('form');
  cfgForm.className = 'stack-sm';
  cfgCard.append(cfgTitle, cfgForm);

  leftCol.append(auditCard, cfgCard);

  // --- RIGHT 1: Security Alerts ---
  const alertCard = document.createElement('section');
  alertCard.className = 'alert-amber-card';
  const alTitle = document.createElement('h3');
  alTitle.textContent = 'Security alerts';
  const alBody = document.createElement('p');
  alBody.textContent = 'Scanning recent activity...';
  const reviewBtn = Object.assign(document.createElement('button'), {
    type: 'button',
    className: 'btn btn-secondary btn-block',
    textContent: 'Review accounts',
  });
  reviewBtn.addEventListener('click', openUserManagementDrawer);
  alertCard.append(alTitle, alBody, reviewBtn);

  // --- RIGHT 2: Roles & Access ---
  const rolesCard = document.createElement('section');
  rolesCard.className = 'card stack-xs';
  const roTitle = document.createElement('h3');
  roTitle.textContent = 'Roles & access';
  rolesCard.appendChild(roTitle);
  [
    ['Patient', 'Book, view own records'],
    ['Doctor', 'Agenda, notes'],
    ['Admin', 'Doctors, leave'],
    ['Super Admin', 'Config, audit'],
  ].forEach(([r, d]) => {
    const row = document.createElement('div');
    row.className = 'snapshot-row';
    const rs = document.createElement('span');
    rs.textContent = r;
    const ds = document.createElement('strong');
    ds.textContent = d;
    row.append(rs, ds);
    rolesCard.appendChild(row);
  });

  // --- RIGHT 3: Maintenance Actions ---
  const maintCard = document.createElement('section');
  maintCard.className = 'card stack-xs';
  const mTitle = document.createElement('h3');
  mTitle.textContent = 'Maintenance actions';
  const cleanupBtn = Object.assign(document.createElement('button'), {
    type: 'button',
    className: 'btn btn-secondary btn-block',
    textContent: 'Cleanup expired holds',
  });
  const retryOutboxBtn = Object.assign(document.createElement('button'), {
    type: 'button',
    className: 'btn btn-secondary btn-block',
    textContent: 'Retry pending outbox',
  });
  const sessionsBtn = Object.assign(document.createElement('button'), {
    type: 'button',
    className: 'btn btn-secondary btn-block',
    textContent: 'Active sessions',
  });
  maintCard.append(mTitle, cleanupBtn, retryOutboxBtn, sessionsBtn);

  if (publicConfig?.demoMode) {
    const resetDemoBtn = Object.assign(document.createElement('button'), {
      type: 'button',
      className: 'btn btn-danger-outline btn-block',
      textContent: 'Reset demo data',
    });
    resetDemoBtn.addEventListener('click', async () => {
      setButtonLoading(resetDemoBtn, true, 'Resetting...');
      try {
        const res = await apiFetch('/superadmin/demo-reset', {
          method: 'POST',
          useSuperAdmin: true,
        });
        showToast(res.message, 'success');
        await Promise.all([loadOverview(), loadLogs()]);
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        setButtonLoading(resetDemoBtn, false);
      }
    });
    maintCard.appendChild(resetDemoBtn);
  }

  sessionsBtn.addEventListener('click', async () => {
    const wrap = document.createElement('div');
    wrap.className = 'stack-sm';
    wrap.appendChild(createSkeletonList(2));
    openSideDrawer('Active refresh sessions', wrap);
    try {
      const { sessions } = await apiFetch('/superadmin/sessions', { useSuperAdmin: true });
      wrap.replaceChildren();
      if (!sessions.length) {
        wrap.appendChild(
          Object.assign(document.createElement('p'), {
            className: 'muted',
            textContent: 'No active sessions.',
          })
        );
        return;
      }
      sessions.forEach((s) => {
        const c = document.createElement('div');
        c.className = 'list-card list-card-top';
        const info = document.createElement('div');
        info.append(
          Object.assign(document.createElement('strong'), { textContent: `${s.name} (${s.role})` }),
          Object.assign(document.createElement('div'), {
            className: 'meta-line',
            textContent: s.email,
          })
        );
        const revBtn = Object.assign(document.createElement('button'), {
          type: 'button',
          className: 'btn btn-danger-outline btn-sm',
          textContent: 'Revoke',
        });
        revBtn.addEventListener('click', async () => {
          await apiFetch(`/superadmin/sessions/${s.id}/revoke`, {
            method: 'POST',
            useSuperAdmin: true,
          });
          c.remove();
          showToast('Session revoked.', 'info');
        });
        c.append(info, revBtn);
        wrap.appendChild(c);
      });
    } catch (err) {
      wrap.replaceChildren();
      showToast(err.message, 'error');
    }
  });

  rightCol.append(alertCard, rolesCard, maintCard);
  grid.append(leftCol, rightCol);
  container.appendChild(grid);

  cleanupBtn.addEventListener('click', async () => {
    setButtonLoading(cleanupBtn, true, 'Cleaning...');
    try {
      const res = await apiFetch('/superadmin/cleanup-expired-holds', {
        method: 'POST',
        useSuperAdmin: true,
      });
      showToast(res.message, 'success');
      await Promise.all([loadOverview(), loadLogs()]);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setButtonLoading(cleanupBtn, false);
    }
  });

  retryOutboxBtn.addEventListener('click', async () => {
    setButtonLoading(retryOutboxBtn, true, 'Processing...');
    try {
      const res = await apiFetch('/superadmin/outbox/retry', {
        method: 'POST',
        useSuperAdmin: true,
      });
      logClientActivity('Retried pending outbox messages');
      showToast(res.message, 'success');
      await Promise.all([loadOverview(), loadLogs()]);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setButtonLoading(retryOutboxBtn, false);
    }
  });

  csvBtn.addEventListener('click', () => {
    const qs = new URLSearchParams({ exportFormat: 'csv' });
    if (actFilter.value) qs.set('action', actFilter.value);
    if (actorIn.value.trim()) qs.set('actor', actorIn.value.trim());
    if (dateFilter.value) {
      qs.set('startDate', dateFilter.value);
      qs.set('endDate', dateFilter.value);
    }
    downloadAuthenticatedFile(
      `/superadmin/audit-logs?${qs.toString()}`,
      'pulsecare-audit-logs.csv',
      {
        useSuperAdmin: true,
      }
    ).catch((e) => showToast(e.message, 'error'));
  });

  async function loadOverview() {
    const data = await apiFetch('/superadmin/overview', { useSuperAdmin: true });
    kpiRow.replaceChildren();
    [
      ['DB status', data.dbStatus, false, true],
      ['Active holds', data.activeHolds, false, false],
      ['Expired holds', data.expiredHolds, false, false],
      ['Outbox pending', data.outboxPending, true, false],
      ['Notification backlog', data.backlogCount, false, false],
      ['Dead notifications', data.deadNotifications, false, false],
    ].forEach(([l, v, accent, raw]) => {
      const c = document.createElement('div');
      c.className = `admin-kpi ${accent ? 'amber-top' : ''}`;
      const lbl = document.createElement('span');
      lbl.textContent = l;
      const val = document.createElement('strong');
      if (raw) val.textContent = String(v);
      else animateCountUp(val, v);
      c.append(lbl, val);
      kpiRow.appendChild(c);
    });
  }

  async function loadAlerts() {
    try {
      const { alerts } = await apiFetch('/superadmin/alerts', { useSuperAdmin: true });
      if (!alerts.length) {
        alBody.textContent = 'No suspicious sign-ups or failed login spikes detected.';
      } else {
        alBody.textContent = alerts.map((a) => a.detail).join(' ');
      }
    } catch {
      alBody.textContent = 'Alert check unavailable.';
    }
  }

  async function loadLogs() {
    const qs = new URLSearchParams({ limit: '20' });
    if (actFilter.value) qs.set('action', actFilter.value);
    if (actorIn.value.trim()) qs.set('actor', actorIn.value.trim());
    if (dateFilter.value) {
      qs.set('startDate', dateFilter.value);
      qs.set('endDate', dateFilter.value);
    }
    const data = await apiFetch(`/superadmin/audit-logs?${qs.toString()}`, { useSuperAdmin: true });
    auditWrap.replaceChildren();
    const table = document.createElement('table');
    table.className = 'dense-table';
    const thead = document.createElement('thead');
    const hr = document.createElement('tr');
    ['Time', 'Action', 'Actor'].forEach((lbl) => {
      const th = document.createElement('th');
      th.textContent = lbl;
      hr.appendChild(th);
    });
    thead.appendChild(hr);
    table.appendChild(thead);
    const tbody = document.createElement('tbody');
    (data.logs || []).forEach((l) => {
      const tr = document.createElement('tr');
      const tdT = document.createElement('td');
      tdT.className = 'mono-cell';
      tdT.textContent = new Date(l.created_at).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
      const tdA = document.createElement('td');
      const tag = document.createElement('span');
      tag.className = `action-tag ${actionTone(l.action)}`;
      tag.textContent = l.action;
      tdA.appendChild(tag);
      const tdAc = document.createElement('td');
      tdAc.className = 'mono-cell';
      tdAc.textContent = l.actor_name || l.actor_role;
      tr.append(tdT, tdA, tdAc);
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    auditWrap.appendChild(table);
  }

  async function loadConfig() {
    const { config } = await apiFetch('/superadmin/system-config', { useSuperAdmin: true });
    let snapshot = { ...config };
    cfgForm.replaceChildren();
    const pGrid = document.createElement('div');
    pGrid.className = 'provision-grid';
    const fields = [
      ['hold_ttl_minutes', 'Hold TTL (min)'],
      ['min_lead_minutes', 'Min booking lead (min)'],
      ['cancellation_cutoff_minutes', 'Cancellation cutoff (min)'],
      ['max_active_holds_per_patient', 'Max holds / patient'],
      ['waitlist_claim_minutes', 'Waitlist claim window (min)'],
      ['max_retry_attempts', 'Max email retries'],
    ];
    fields.forEach(([key, label]) => {
      const wrap = document.createElement('label');
      wrap.className = 'stack-xs';
      const span = document.createElement('span');
      span.className = 'rx-col-label';
      span.textContent = label;
      const input = Object.assign(document.createElement('input'), {
        type: 'number',
        className: 'input',
        name: key,
        value: String(config[key] ?? ''),
      });
      wrap.append(span, input);
      pGrid.appendChild(wrap);
    });

    const annWrap = document.createElement('label');
    annWrap.className = 'stack-xs';
    const annLbl = document.createElement('span');
    annLbl.className = 'rx-col-label';
    annLbl.textContent = 'Clinic-wide announcement banner (optional)';
    const annIn = Object.assign(document.createElement('input'), {
      className: 'input',
      name: 'announcement_text',
      placeholder: 'e.g. Clinic closed Sunday for annual maintenance',
      value: config.announcement_text || '',
    });
    annWrap.append(annLbl, annIn);

    const foot = document.createElement('div');
    foot.className = 'list-card-top';
    const maintWrap = document.createElement('label');
    maintWrap.className = 'checkbox-row';
    const maintCb = Object.assign(document.createElement('input'), {
      type: 'checkbox',
      name: 'system_maintenance_mode',
      checked: Boolean(config.system_maintenance_mode),
    });
    const maintText = document.createElement('span');
    maintText.textContent = 'Maintenance mode (pause new bookings)';
    maintWrap.append(maintCb, maintText);
    const saveBtn = Object.assign(document.createElement('button'), {
      type: 'submit',
      className: 'btn btn-primary',
      textContent: 'Review & save',
    });
    foot.append(maintWrap, saveBtn);

    cfgForm.append(pGrid, annWrap, foot);
    cfgForm.onsubmit = async (e) => {
      e.preventDefault();
      const nextCfg = {};
      fields.forEach(([key]) => {
        nextCfg[key] = Number(cfgForm.elements[key].value);
      });
      nextCfg.system_maintenance_mode = Boolean(cfgForm.elements.system_maintenance_mode.checked);
      nextCfg.announcement_text = annIn.value.trim() || null;

      const confirmed = await showConfigDiffModal(snapshot, nextCfg);
      if (!confirmed) return;

      const previous = { ...snapshot };
      setButtonLoading(saveBtn, true, 'Saving...');
      try {
        await apiFetch('/superadmin/system-config', {
          method: 'PATCH',
          useSuperAdmin: true,
          body: nextCfg,
        });
        snapshot = { ...nextCfg };
        logClientActivity('Updated persisted SystemConfig');
        showToast('System configuration saved.', 'success', 8000, {
          undoLabel: 'Rollback',
          onUndo: async () => {
            await apiFetch('/superadmin/system-config', {
              method: 'PATCH',
              useSuperAdmin: true,
              body: previous,
            });
            showToast('Rolled back to previous config.', 'info');
            loadConfig();
          },
        });
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        setButtonLoading(saveBtn, false);
      }
    };
  }

  actFilter.addEventListener('change', loadLogs);
  dateFilter.addEventListener('change', loadLogs);
  let actorTimer;
  actorIn.addEventListener('input', () => {
    clearTimeout(actorTimer);
    actorTimer = setTimeout(loadLogs, 300);
  });

  try {
    await Promise.all([loadOverview(), loadAlerts(), loadConfig(), loadLogs()]);
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      stopCountdown();
      setSuperAdminToken(null);
      renderSuperAdminDashboard(container, publicConfig, callbacks);
    } else {
      showToast(err.message, 'error');
    }
  }
}
