import { apiFetch, downloadAuthenticatedFile, getAuthState, setSuperAdminToken } from '../api.js';
import { formatLocalDateTime, setButtonLoading, showToast } from '../dom.js';

export async function renderSuperAdminDashboard(container, publicConfig) {
  container.replaceChildren();

  if (!getAuthState().hasSuperAdminToken) {
    const unlockCard = document.createElement('section');
    unlockCard.className = 'card stack-sm narrow-card';
    const h2 = document.createElement('h2');
    h2.textContent = 'Unlock Super Admin Session';
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = publicConfig?.demoMode
      ? 'Demo mode is enabled — unlock with one click or enter a server access key.'
      : 'Enter the server SUPERADMIN_ACCESS_KEY to receive a short-lived (15 min) signed JWT stored in memory only.';

    unlockCard.append(h2, p);

    if (publicConfig?.demoMode) {
      const demoBtn = document.createElement('button');
      demoBtn.type = 'button';
      demoBtn.className = 'btn btn-primary';
      demoBtn.textContent = '1-Click Demo Unlock';
      demoBtn.addEventListener('click', async () => {
        setButtonLoading(demoBtn, true, 'Unlocking...');
        try {
          const res = await apiFetch('/superadmin/demo-unlock', { method: 'POST' });
          setSuperAdminToken(res.superAdminToken);
          showToast(res.message, 'success');
          renderSuperAdminDashboard(container, publicConfig);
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
    const input = document.createElement('input');
    input.type = 'password';
    input.className = 'input';
    input.placeholder = 'Super Admin access key';
    input.required = true;
    input.autocomplete = 'off';
    const btn = document.createElement('button');
    btn.type = 'submit';
    btn.className = publicConfig?.demoMode ? 'btn btn-secondary' : 'btn btn-primary';
    btn.textContent = 'Verify with key';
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
        input.value = '';
        showToast(res.message, 'success');
        renderSuperAdminDashboard(container, publicConfig);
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

  const stack = document.createElement('div');
  stack.className = 'stack-lg';

  const topBar = document.createElement('div');
  topBar.className = 'card list-card-top';
  const statusText = document.createElement('div');
  const statusStrong = document.createElement('strong');
  statusStrong.textContent = 'Elevated Super Admin Session Active';
  const statusMeta = document.createElement('div');
  statusMeta.className = 'meta-line';
  statusMeta.textContent = 'Token held in memory only · expires in 15 min';
  statusText.append(statusStrong, statusMeta);
  const lockBtn = document.createElement('button');
  lockBtn.type = 'button';
  lockBtn.className = 'btn btn-secondary btn-sm';
  lockBtn.textContent = 'Lock session';
  lockBtn.addEventListener('click', () => {
    setSuperAdminToken(null);
    renderSuperAdminDashboard(container, publicConfig);
  });
  topBar.append(statusText, lockBtn);

  const overviewCard = document.createElement('section');
  overviewCard.className = 'card stack-sm';
  const ovHdr = document.createElement('div');
  ovHdr.className = 'card-header';
  const ovTitle = document.createElement('h2');
  ovTitle.textContent = 'Operational Overview';
  const cleanupBtn = document.createElement('button');
  cleanupBtn.type = 'button';
  cleanupBtn.className = 'btn btn-secondary btn-sm';
  cleanupBtn.textContent = 'Cleanup expired holds';
  ovHdr.append(ovTitle, cleanupBtn);
  const ovGrid = document.createElement('div');
  ovGrid.className = 'kpi-grid';
  overviewCard.append(ovHdr, ovGrid);

  const cfgCard = document.createElement('section');
  cfgCard.className = 'card stack-sm';
  const cfgTitle = document.createElement('h2');
  cfgTitle.textContent = 'System Configuration (Persisted in PostgreSQL)';
  const cfgForm = document.createElement('form');
  cfgForm.className = 'form-grid';
  cfgCard.append(cfgTitle, cfgForm);

  const auditCard = document.createElement('section');
  auditCard.className = 'card stack-sm';
  const aHdr = document.createElement('div');
  aHdr.className = 'card-header';
  const aTitle = document.createElement('h2');
  aTitle.textContent = 'Audit Trail';
  const csvBtn = document.createElement('button');
  csvBtn.type = 'button';
  csvBtn.className = 'btn btn-secondary btn-sm';
  csvBtn.textContent = 'Export CSV';
  aHdr.append(aTitle, csvBtn);

  const searchInput = document.createElement('input');
  searchInput.type = 'search';
  searchInput.className = 'input';
  searchInput.placeholder = 'Search actions, actors, or details...';
  const auditList = document.createElement('div');
  auditList.className = 'stack-xs';
  auditCard.append(aHdr, searchInput, auditList);

  stack.append(topBar, overviewCard, cfgCard, auditCard);
  container.appendChild(stack);

  cleanupBtn.addEventListener('click', async () => {
    setButtonLoading(cleanupBtn, true, 'Cleaning...');
    try {
      const res = await apiFetch('/superadmin/cleanup-expired-holds', {
        method: 'POST',
        useSuperAdmin: true,
      });
      showToast(res.message, 'success');
      loadOverview();
      loadLogs();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setButtonLoading(cleanupBtn, false);
    }
  });

  csvBtn.addEventListener('click', () => {
    downloadAuthenticatedFile(
      '/superadmin/audit-logs?exportFormat=csv',
      'pulsecare-audit-logs.csv',
      {
        useSuperAdmin: true,
      }
    ).catch((e) => showToast(e.message, 'error'));
  });

  async function loadOverview() {
    const data = await apiFetch('/superadmin/overview', { useSuperAdmin: true });
    ovGrid.replaceChildren();
    [
      ['DB Status', data.dbStatus],
      ['Active Holds', data.activeHolds],
      ['Expired Holds', data.expiredHolds],
      ['Outbox Pending', data.outboxPending],
      ['Notification Backlog', data.backlogCount],
      ['Dead Notifications', data.deadNotifications],
    ].forEach(([l, v]) => {
      const c = document.createElement('div');
      c.className = 'kpi-card mini';
      const lbl = document.createElement('span');
      lbl.className = 'muted';
      lbl.textContent = l;
      const val = document.createElement('strong');
      val.textContent = String(v);
      c.append(lbl, val);
      ovGrid.appendChild(c);
    });
  }

  async function loadConfig() {
    const { config } = await apiFetch('/superadmin/system-config', { useSuperAdmin: true });
    cfgForm.replaceChildren();
    const fields = [
      ['hold_ttl_minutes', 'Hold TTL (min)'],
      ['min_lead_minutes', 'Min booking lead (min)'],
      ['cancellation_cutoff_minutes', 'Cancellation cutoff (min)'],
      ['max_active_holds_per_patient', 'Max holds / patient'],
      ['waitlist_claim_minutes', 'Waitlist claim window (min)'],
      ['max_retry_attempts', 'Max email retries'],
    ];
    for (const [key, label] of fields) {
      const wrap = document.createElement('label');
      wrap.className = 'stack-xs';
      const span = document.createElement('span');
      span.className = 'meta-line';
      span.textContent = label;
      const input = document.createElement('input');
      input.type = 'number';
      input.className = 'input';
      input.name = key;
      input.value = String(config[key] ?? '');
      wrap.append(span, input);
      cfgForm.appendChild(wrap);
    }
    const maintWrap = document.createElement('label');
    maintWrap.className = 'checkbox-row';
    const maintCb = document.createElement('input');
    maintCb.type = 'checkbox';
    maintCb.name = 'system_maintenance_mode';
    maintCb.checked = Boolean(config.system_maintenance_mode);
    const maintText = document.createElement('span');
    maintText.textContent = 'Maintenance mode (pause new bookings)';
    maintWrap.append(maintCb, maintText);

    const saveBtn = document.createElement('button');
    saveBtn.type = 'submit';
    saveBtn.className = 'btn btn-primary';
    saveBtn.textContent = 'Save config';
    cfgForm.append(maintWrap, saveBtn);

    cfgForm.onsubmit = async (e) => {
      e.preventDefault();
      const body = {};
      for (const [key] of fields) {
        body[key] = Number(cfgForm.elements[key].value);
      }
      body.system_maintenance_mode = Boolean(cfgForm.elements.system_maintenance_mode.checked);
      setButtonLoading(saveBtn, true, 'Saving...');
      try {
        await apiFetch('/superadmin/system-config', {
          method: 'PATCH',
          useSuperAdmin: true,
          body,
        });
        showToast('System configuration saved.', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      } finally {
        setButtonLoading(saveBtn, false);
      }
    };
  }

  async function loadLogs() {
    const q = searchInput.value.trim();
    const data = await apiFetch(
      `/superadmin/audit-logs?limit=25${q ? `&query=${encodeURIComponent(q)}` : ''}`,
      { useSuperAdmin: true }
    );
    auditList.replaceChildren();
    for (const l of data.logs || []) {
      const row = document.createElement('div');
      row.className = 'list-card';
      const top = document.createElement('div');
      top.className = 'list-card-top';
      const act = document.createElement('strong');
      act.textContent = l.action;
      const meta = document.createElement('span');
      meta.className = 'meta-line';
      meta.textContent = `${l.actor_role} · ${l.actor_name || ''} · ${formatLocalDateTime(l.created_at)}`;
      top.append(act, meta);
      const det = document.createElement('p');
      det.className = 'muted';
      det.textContent = l.details;
      row.append(top, det);
      auditList.appendChild(row);
    }
  }

  let searchTimer;
  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(loadLogs, 300);
  });

  try {
    await Promise.all([loadOverview(), loadConfig(), loadLogs()]);
  } catch (err) {
    if (err.status === 401 || err.status === 403) {
      setSuperAdminToken(null);
      renderSuperAdminDashboard(container, publicConfig);
    } else {
      showToast(err.message, 'error');
    }
  }
}
