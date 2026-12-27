import {
  apiFetch,
  downloadAuthenticatedFile,
  getAuthState,
  setSuperAdminToken,
} from '../api.js?v=20261228';
import {
  animateCountUp,
  createSkeletonList,
  formatLocalDateTime,
  logClientActivity,
  setButtonLoading,
  showConfirmDialog,
  showToast,
} from '../dom.js?v=20261228';

let elevatedExpiresAt = 0;
let countdownTimer = null;
let activeSubTab = 'ops'; // ops | users | security

function stopCountdown() {
  if (countdownTimer) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
}

function actionTone(action) {
  if (/FAILED|DELETE|SUSPENDED|REUSE|FORCE_CANCEL|ANONYMIZED|REVOKED/.test(action)) return 'danger';
  if (/SEEDED|CREATED|RESTORED|PURGED|REACTIVATED|REQUEUED/.test(action)) return 'ok';
  return 'warn';
}

function showConfigDiffModal(oldCfg, newCfg) {
  return new Promise((resolve) => {
    const changes = Object.keys(newCfg).filter(
      (k) => String(oldCfg[k] ?? '') !== String(newCfg[k] ?? '')
    );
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
      b.textContent = String(oldCfg[k] ?? '—');
      const c = document.createElement('td');
      c.className = 'diff-new';
      c.textContent = String(newCfg[k] ?? '—');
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

export async function renderSuperAdminDashboard(container, publicConfig, callbacks) {
  stopCountdown();
  container.replaceChildren();

  const header = document.createElement('header');
  header.className = 'greeting-row greeting-row-clean';
  const hLeft = document.createElement('div');
  const h1 = document.createElement('h1');
  h1.className = 'greeting-title';
  h1.textContent = 'Super Admin';
  const sub = document.createElement('p');
  sub.className = 'greeting-sub';
  sub.textContent = 'Kill-switches, user and GDPR controls, outbox inspector and compliance.';
  hLeft.append(h1, sub);
  const hRight = document.createElement('div');
  hRight.className = 'sa-header-right';
  header.append(hLeft, hRight);
  container.appendChild(header);

  if (!getAuthState().hasSuperAdminToken) {
    const unlockWrap = document.createElement('div');
    unlockWrap.className = 'sa-unlock-wrap';

    const unlockCard = document.createElement('section');
    unlockCard.className = 'card sa-unlock-card stack-sm';

    const lockIcon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    lockIcon.setAttribute('width', '26');
    lockIcon.setAttribute('height', '26');
    lockIcon.setAttribute('viewBox', '0 0 24 24');
    lockIcon.setAttribute('fill', 'none');
    lockIcon.setAttribute('stroke', 'currentColor');
    lockIcon.setAttribute('stroke-width', '1.8');
    lockIcon.setAttribute('stroke-linecap', 'round');
    lockIcon.setAttribute('stroke-linejoin', 'round');
    lockIcon.setAttribute('class', 'sa-unlock-icon');
    lockIcon.setAttribute('aria-hidden', 'true');
    const rect = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    rect.setAttribute('x', '3');
    rect.setAttribute('y', '11');
    rect.setAttribute('width', '18');
    rect.setAttribute('height', '11');
    rect.setAttribute('rx', '2');
    rect.setAttribute('ry', '2');
    const arch = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    arch.setAttribute('d', 'M7 11V7a5 5 0 0 1 10 0v4');
    lockIcon.append(rect, arch);

    const h2 = document.createElement('h2');
    h2.textContent = 'Unlock Super Admin';
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent =
      'You need elevated access for kill-switches, GDPR anonymisation, ending sessions and system settings.';
    unlockCard.append(lockIcon, h2, p);

    const form = document.createElement('form');
    form.className = 'stack-sm';
    const lbl = document.createElement('label');
    lbl.className = 'stack-xs';
    const lblSpan = document.createElement('span');
    lblSpan.className = 'rx-col-label';
    lblSpan.textContent = 'Access key';
    const input = Object.assign(document.createElement('input'), {
      type: 'password',
      className: 'input',
      placeholder: 'Enter your Super Admin key',
      required: true,
      autocomplete: 'off',
    });
    lbl.append(lblSpan, input);

    const btn = Object.assign(document.createElement('button'), {
      type: 'submit',
      className: 'btn btn-primary btn-block',
      textContent: 'Verify and unlock',
    });
    form.append(lbl, btn);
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

    if (publicConfig?.demoMode) {
      const divider = document.createElement('div');
      divider.className = 'sa-unlock-divider';
      const divTxt = document.createElement('span');
      divTxt.textContent = 'or, for this demo';
      divider.appendChild(divTxt);

      const demoBtn = Object.assign(document.createElement('button'), {
        type: 'button',
        className: 'btn btn-secondary btn-block',
        textContent: 'Unlock with one click',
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
      unlockCard.append(divider, demoBtn);
    }

    const note = document.createElement('p');
    note.className = 'sa-unlock-note';
    note.textContent = 'Sessions last 15 minutes. Unlocks are recorded in the audit trail.';
    unlockCard.appendChild(note);

    unlockWrap.appendChild(unlockCard);
    container.appendChild(unlockWrap);
    return;
  }

  if (!elevatedExpiresAt || elevatedExpiresAt <= Date.now()) {
    elevatedExpiresAt = Date.now() + 900_000;
  }

  // Unlocked state: remove subtitle from header so Super Admin aligns with header session controls
  sub.remove();

  // Compact light Elevated Session Controls right in the header
  const ePill = document.createElement('span');
  ePill.className = 'sa-session-pill';
  const eDot = document.createElement('span');
  eDot.className = 'sa-elevated-dot';
  eDot.setAttribute('aria-hidden', 'true');
  const eTimer = document.createElement('span');
  ePill.append(eDot, eTimer);

  const bundleBtn = Object.assign(document.createElement('button'), {
    type: 'button',
    className: 'btn btn-secondary btn-sm',
    textContent: 'Export compliance JSON',
  });
  bundleBtn.addEventListener('click', () =>
    downloadAuthenticatedFile('/superadmin/compliance-bundle', 'pulsecare-compliance.json', {
      useSuperAdmin: true,
    }).catch((e) => showToast(e.message, 'error'))
  );
  const lockBtn = Object.assign(document.createElement('button'), {
    type: 'button',
    className: 'btn btn-primary btn-sm',
    textContent: 'Lock session',
  });
  lockBtn.addEventListener('click', () => {
    stopCountdown();
    setSuperAdminToken(null);
    renderSuperAdminDashboard(container, publicConfig, callbacks);
  });
  hRight.append(ePill, bundleBtn, lockBtn);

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
    eTimer.textContent = `Elevated session · ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')} left`;
  };
  tickElevated();
  countdownTimer = setInterval(tickElevated, 1000);

  // Clean horizontal underline tabs + 6-metric strip
  const subBar = document.createElement('div');
  subBar.className = 'sa-underline-tabs';
  subBar.setAttribute('role', 'tablist');
  subBar.setAttribute('aria-label', 'Super Admin sections');

  const kpiRow = document.createElement('div');
  kpiRow.className = 'sa-health-strip';

  const subContent = document.createElement('div');
  subContent.className = 'stack-md sa-subtab-panel';
  subContent.setAttribute('role', 'tabpanel');

  const subTabs = [
    ['ops', 'Operations & Kill-Switches'],
    ['users', 'Users, Privacy & Sessions'],
    ['security', 'Security & Audit Trail'],
  ];

  let prevTabIdx = Math.max(
    0,
    subTabs.findIndex(([id]) => id === activeSubTab)
  );

  const tabBtns = [];
  subTabs.forEach(([id, label], idx) => {
    const b = document.createElement('button');
    b.type = 'button';
    const isSelected = activeSubTab === id;
    b.className = `sa-underline-tab ${isSelected ? 'active' : ''}`;
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', String(isSelected));
    b.dataset.subtab = id;
    b.textContent = label;

    b.addEventListener('click', () => {
      if (activeSubTab === id) return;
      const dir = idx > prevTabIdx ? 'right' : 'left';
      prevTabIdx = idx;
      activeSubTab = id;
      tabBtns.forEach((btn) => {
        const active = btn === b;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', String(active));
      });
      renderActiveSubTab(dir);
    });

    tabBtns.push(b);
    subBar.appendChild(b);
  });

  container.append(subBar, kpiRow, subContent);

  const onSubTabKey = (e) => {
    if (!document.contains(subBar)) {
      window.removeEventListener('keydown', onSubTabKey);
      return;
    }
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const idx = ['1', '2', '3'].indexOf(e.key);
    if (idx >= 0 && tabBtns[idx]) {
      tabBtns[idx].click();
    }
  };
  window.addEventListener('keydown', onSubTabKey);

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
      c.className = `sa-health-item ${accent && Number(v) > 0 ? 'amber-top' : ''}`;
      const lbl = document.createElement('span');
      lbl.className = 'sa-health-label';
      lbl.textContent = l;
      const val = document.createElement('strong');
      val.className = raw ? 'sa-health-status' : 'sa-health-val';
      if (raw) {
        const dot = document.createElement('span');
        dot.className = 'sa-health-dot';
        dot.setAttribute('aria-hidden', 'true');
        val.append(dot, document.createTextNode(String(v)));
      } else {
        animateCountUp(val, v);
      }
      c.append(lbl, val);
      kpiRow.appendChild(c);
    });
  }

  async function renderOpsTab() {
    subContent.replaceChildren(createSkeletonList(3));
    const [cfgRes, liveRes, outboxRes] = await Promise.all([
      apiFetch('/superadmin/system-config', { useSuperAdmin: true }),
      apiFetch('/superadmin/appointments/live', { useSuperAdmin: true }),
      apiFetch('/superadmin/outbox', { useSuperAdmin: true }),
    ]);
    subContent.replaceChildren();

    const grid = document.createElement('div');
    grid.className = 'admin-grid';
    const leftCol = document.createElement('div');
    leftCol.className = 'stack-md';
    const rightCol = document.createElement('div');
    rightCol.className = 'stack-md';

    // 1. Appointments and holds Override Table
    const tz = publicConfig?.clinicTimezone || 'Asia/Kolkata';
    const tzShort = tz === 'Asia/Kolkata' ? 'IST' : tz;
    const fmtSaSlot = (iso) => {
      try {
        const dt = new Date(iso);
        const d = new Intl.DateTimeFormat('en-GB', {
          day: 'numeric',
          month: 'short',
          timeZone: tz,
        }).format(dt);
        const t = new Intl.DateTimeFormat('en-GB', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
          timeZone: tz,
        }).format(dt);
        return `${d}, ${t}`;
      } catch {
        return formatLocalDateTime(iso);
      }
    };

    const liveCard = document.createElement('section');
    liveCard.className = 'card stack-sm';
    const liveHead = document.createElement('div');
    liveHead.className = 'list-card-top';
    liveHead.append(
      Object.assign(document.createElement('h2'), {
        textContent: 'Appointments and holds',
      }),
      Object.assign(document.createElement('span'), {
        className: 'meta-line',
        textContent: `${liveRes.appointments.length} active`,
      })
    );
    const liveWrap = document.createElement('div');
    liveWrap.className = 'dense-table-wrap';
    if (!liveRes.appointments.length) {
      liveWrap.appendChild(
        Object.assign(document.createElement('p'), {
          className: 'muted',
          textContent: 'No active holds or confirmed appointments.',
        })
      );
    } else {
      const tbl = document.createElement('table');
      tbl.className = 'dense-table';
      const th = document.createElement('thead');
      const hr = document.createElement('tr');
      ['Patient', 'Doctor', `Slot (${tzShort})`, 'Status', 'Override'].forEach((t) => {
        hr.appendChild(Object.assign(document.createElement('th'), { textContent: t }));
      });
      th.appendChild(hr);
      tbl.appendChild(th);
      const tb = document.createElement('tbody');
      liveRes.appointments.forEach((a) => {
        const tr = document.createElement('tr');
        const tdP = document.createElement('td');
        tdP.appendChild(
          Object.assign(document.createElement('strong'), { textContent: a.patientName })
        );
        const tdD = document.createElement('td');
        tdD.textContent = a.doctorName;
        const tdS = document.createElement('td');
        tdS.className = 'mono-cell';
        tdS.textContent = fmtSaSlot(a.slot_start);
        const tdSt = document.createElement('td');
        const sb = document.createElement('span');
        sb.className = `roster-status-inline ${a.status === 'confirmed' ? 'dot-active' : 'dot-warn'}`;
        const dot = document.createElement('span');
        dot.className = 'status-dot-inline';
        dot.setAttribute('aria-hidden', 'true');
        const stLbl = a.status.charAt(0).toUpperCase() + String(a.status).slice(1).toLowerCase();
        sb.append(dot, document.createTextNode(stLbl));
        tdSt.appendChild(sb);
        const tdAct = document.createElement('td');
        const fcBtn = Object.assign(document.createElement('button'), {
          type: 'button',
          className: 'roster-action-link danger',
          textContent: 'Force cancel',
        });
        fcBtn.addEventListener('click', async () => {
          const ok = await showConfirmDialog({
            title: 'Force-cancel appointment?',
            message: `Override and cancel ${a.patientName} (${a.status}) with ${a.doctorName}?`,
            confirmLabel: 'Force cancel',
            danger: true,
          });
          if (!ok) return;
          await apiFetch(`/superadmin/appointments/${a.id}/force-cancel`, {
            method: 'POST',
            useSuperAdmin: true,
          });
          showToast('Appointment force-cancelled.', 'info');
          loadOverview();
          renderOpsTab();
        });
        tdAct.appendChild(fcBtn);
        tr.append(tdP, tdD, tdS, tdSt, tdAct);
        tb.appendChild(tr);
      });
      tbl.appendChild(tb);
      liveWrap.appendChild(tbl);
    }
    liveCard.append(liveHead, liveWrap);

    // 2. Outbox Queue Inspector
    const obCard = document.createElement('section');
    obCard.className = 'card stack-sm';
    const obHead = document.createElement('div');
    obHead.className = 'list-card-top';
    obHead.append(Object.assign(document.createElement('h2'), { textContent: 'Outbox queue' }));
    const retryAllBtn = Object.assign(document.createElement('button'), {
      type: 'button',
      className: 'btn btn-secondary btn-sm',
      textContent: 'Process pending now',
    });
    retryAllBtn.addEventListener('click', async () => {
      setButtonLoading(retryAllBtn, true, 'Running...');
      try {
        const r = await apiFetch('/superadmin/outbox/retry', {
          method: 'POST',
          useSuperAdmin: true,
        });
        showToast(r.message, 'success');
        loadOverview();
        renderOpsTab();
      } finally {
        setButtonLoading(retryAllBtn, false);
      }
    });
    obHead.appendChild(retryAllBtn);

    const obWrap = document.createElement('div');
    obWrap.className = 'dense-table-wrap';
    if (!outboxRes.events.length) {
      obWrap.appendChild(
        Object.assign(document.createElement('p'), {
          className: 'muted',
          textContent: 'Outbox is empty.',
        })
      );
    } else {
      const hasActionable = outboxRes.events.slice(0, 12).some((e) => e.status !== 'processed');
      const tbl = document.createElement('table');
      tbl.className = 'dense-table';
      const th = document.createElement('thead');
      const hr = document.createElement('tr');
      const cols = hasActionable
        ? ['Event', 'Status', 'Attempts', 'Error', 'Action']
        : ['Event', 'Status', 'Attempts', 'Error'];
      cols.forEach((t) => {
        hr.appendChild(Object.assign(document.createElement('th'), { textContent: t }));
      });
      th.appendChild(hr);
      tbl.appendChild(th);
      const tb = document.createElement('tbody');
      outboxRes.events.slice(0, 12).forEach((ev) => {
        const tr = document.createElement('tr');
        const tdE = Object.assign(document.createElement('td'), {
          className: 'mono-cell',
          textContent: ev.type,
        });
        const tdS = document.createElement('td');
        const sb = document.createElement('span');
        sb.className = `roster-status-inline ${ev.status === 'processed' ? 'dot-active' : ev.status === 'dead' || ev.status === 'failed' ? 'dot-danger' : 'dot-warn'}`;
        const dot = document.createElement('span');
        dot.className = 'status-dot-inline';
        dot.setAttribute('aria-hidden', 'true');
        const evLbl = ev.status.charAt(0).toUpperCase() + String(ev.status).slice(1).toLowerCase();
        sb.append(dot, document.createTextNode(evLbl));
        tdS.appendChild(sb);
        const tdA = Object.assign(document.createElement('td'), {
          className: 'mono-cell',
          textContent: `${ev.attempts}/${ev.max_attempts}`,
        });
        const tdErr = Object.assign(document.createElement('td'), {
          className: 'meta-line',
          textContent: ev.last_error ? ev.last_error.slice(0, 48) : 'None',
        });
        tr.append(tdE, tdS, tdA, tdErr);
        if (hasActionable) {
          const tdAct = document.createElement('td');
          if (ev.status !== 'processed') {
            const rq = Object.assign(document.createElement('button'), {
              type: 'button',
              className: 'roster-action-link',
              textContent: 'Requeue',
            });
            rq.addEventListener('click', async () => {
              await apiFetch(`/superadmin/outbox/${ev.id}/requeue`, {
                method: 'POST',
                useSuperAdmin: true,
              });
              showToast('Outbox event requeued.', 'success');
              renderOpsTab();
            });
            tdAct.appendChild(rq);
          } else {
            tdAct.textContent = '—';
          }
          tr.appendChild(tdAct);
        }
        tb.appendChild(tr);
      });
      tbl.appendChild(tb);
      obWrap.appendChild(tbl);
    }
    obCard.append(obHead, obWrap);

    // 3. System Settings
    const cfgCard = document.createElement('section');
    cfgCard.className = 'card stack-sm';
    cfgCard.appendChild(
      Object.assign(document.createElement('h2'), { textContent: 'System settings' })
    );
    const cfgForm = document.createElement('form');
    cfgForm.className = 'stack-sm';
    const config = cfgRes.config;
    let snapshot = { ...config };
    const pGrid = document.createElement('div');
    pGrid.className = 'provision-grid';
    const fields = [
      ['hold_ttl_minutes', 'Hold duration (min)'],
      ['min_lead_minutes', 'Minimum booking notice (min)'],
      ['cancellation_cutoff_minutes', 'Cancellation cutoff (min)'],
      ['max_active_holds_per_patient', 'Max holds per patient'],
      ['waitlist_claim_minutes', 'Waitlist claim window (min)'],
      ['max_retry_attempts', 'Max email retries'],
    ];
    fields.forEach(([key, label]) => {
      const wrap = document.createElement('label');
      wrap.className = 'stack-xs';
      wrap.append(
        Object.assign(document.createElement('span'), {
          className: 'rx-col-label',
          textContent: label,
        }),
        Object.assign(document.createElement('input'), {
          type: 'number',
          className: 'input',
          name: key,
          value: String(config[key] ?? ''),
        })
      );
      pGrid.appendChild(wrap);
    });
    const annWrap = document.createElement('label');
    annWrap.className = 'stack-xs';
    const annLbl = Object.assign(document.createElement('span'), {
      className: 'rx-col-label',
      textContent: 'Clinic-wide announcement (optional)',
    });
    const annIn = Object.assign(document.createElement('input'), {
      className: 'input',
      name: 'announcement_text',
      placeholder: 'Write a banner message',
      value: config.announcement_text || '',
    });
    annWrap.append(annLbl, annIn);
    const maintCb = Object.assign(document.createElement('input'), {
      type: 'checkbox',
      name: 'system_maintenance_mode',
      checked: Boolean(config.system_maintenance_mode),
    });
    const maintWrap = document.createElement('label');
    maintWrap.className = 'checkbox-row';
    maintWrap.append(maintCb, document.createTextNode('Maintenance mode (pause all new bookings)'));
    const saveBtn = Object.assign(document.createElement('button'), {
      type: 'submit',
      className: 'btn btn-primary',
      textContent: 'Review & save',
    });
    const foot = document.createElement('div');
    foot.className = 'list-card-top';
    foot.append(maintWrap, saveBtn);
    cfgForm.append(pGrid, annWrap, foot);
    cfgForm.onsubmit = async (e) => {
      e.preventDefault();
      const nextCfg = {};
      fields.forEach(([key]) => {
        nextCfg[key] = Number(cfgForm.elements[key].value);
      });
      nextCfg.system_maintenance_mode = Boolean(maintCb.checked);
      nextCfg.announcement_text = annIn.value.trim() || null;
      const ok = await showConfigDiffModal(snapshot, nextCfg);
      if (!ok) return;
      const prev = { ...snapshot };
      await apiFetch('/superadmin/system-config', {
        method: 'PATCH',
        useSuperAdmin: true,
        body: nextCfg,
      });
      snapshot = { ...nextCfg };
      showToast('System config saved.', 'success', 8000, {
        undoLabel: 'Rollback',
        onUndo: async () => {
          await apiFetch('/superadmin/system-config', {
            method: 'PATCH',
            useSuperAdmin: true,
            body: prev,
          });
          showToast('Rolled back config.', 'info');
          renderOpsTab();
        },
      });
    };
    cfgCard.appendChild(cfgForm);

    leftCol.append(liveCard, obCard, cfgCard);

    // RIGHT: Emergency controls & Database
    const killCard = document.createElement('section');
    killCard.className = 'card emergency-red-card stack-xs';
    killCard.append(
      Object.assign(document.createElement('h3'), { textContent: 'Emergency controls' }),
      Object.assign(document.createElement('p'), {
        className: 'muted',
        textContent: 'These affect every user at once.',
      })
    );
    const toggleMaintBtn = Object.assign(document.createElement('button'), {
      type: 'button',
      className: config.system_maintenance_mode
        ? 'btn btn-primary btn-block'
        : 'btn btn-danger-outline btn-block',
      textContent: config.system_maintenance_mode ? 'Resume bookings' : 'Pause all bookings',
    });
    toggleMaintBtn.addEventListener('click', async () => {
      const nextMode = !config.system_maintenance_mode;
      await apiFetch('/superadmin/system-config', {
        method: 'PATCH',
        useSuperAdmin: true,
        body: { system_maintenance_mode: nextMode },
      });
      showToast(
        nextMode ? 'Maintenance mode enabled — new bookings blocked (503).' : 'Bookings resumed.',
        'warning'
      );
      renderOpsTab();
    });

    const revokeAllBtn = Object.assign(document.createElement('button'), {
      type: 'button',
      className: 'btn btn-danger-outline btn-block',
      textContent: 'Sign out all users',
    });
    revokeAllBtn.addEventListener('click', async () => {
      const ok = await showConfirmDialog({
        title: 'Revoke all active sessions?',
        message: 'Every other user will be forced to re-authenticate on their next token refresh.',
        confirmLabel: 'Sign out all users',
        danger: true,
      });
      if (!ok) return;
      const res = await apiFetch('/superadmin/sessions/revoke-all', {
        method: 'POST',
        useSuperAdmin: true,
      });
      showToast(res.message, 'info');
    });
    killCard.append(toggleMaintBtn, revokeAllBtn);

    const maintCard = document.createElement('section');
    maintCard.className = 'card stack-xs';
    maintCard.appendChild(Object.assign(document.createElement('h3'), { textContent: 'Database' }));
    const cleanupBtn = Object.assign(document.createElement('button'), {
      type: 'button',
      className: 'btn btn-secondary btn-block',
      textContent: 'Clean up expired holds',
    });
    cleanupBtn.addEventListener('click', async () => {
      const res = await apiFetch('/superadmin/cleanup-expired-holds', {
        method: 'POST',
        useSuperAdmin: true,
      });
      showToast(res.message, 'success');
      loadOverview();
    });
    maintCard.appendChild(cleanupBtn);

    if (publicConfig?.demoMode) {
      const resetBtn = Object.assign(document.createElement('button'), {
        type: 'button',
        className: 'btn btn-danger-outline btn-block',
        textContent: 'Reset demo data',
      });
      resetBtn.addEventListener('click', async () => {
        const res = await apiFetch('/superadmin/demo-reset', {
          method: 'POST',
          useSuperAdmin: true,
        });
        showToast(res.message, 'success');
        loadOverview();
        renderOpsTab();
      });
      maintCard.appendChild(resetBtn);
    }

    rightCol.append(killCard, maintCard);
    grid.append(leftCol, rightCol);
    subContent.appendChild(grid);
  }

  async function renderUsersTab() {
    subContent.replaceChildren(createSkeletonList(3));
    const currentUser = getAuthState().user;
    const tz = publicConfig?.clinicTimezone || 'Asia/Kolkata';
    const tzShort = tz === 'Asia/Kolkata' ? 'IST' : tz;
    const fmtSessionTime = (iso) => {
      try {
        const dt = new Date(iso);
        const d = new Intl.DateTimeFormat('en-GB', {
          day: 'numeric',
          month: 'short',
          timeZone: tz,
        }).format(dt);
        const t = new Intl.DateTimeFormat('en-GB', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
          timeZone: tz,
        }).format(dt);
        return `${d}, ${t}`;
      } catch {
        return formatLocalDateTime(iso);
      }
    };

    const [usersRes, sessRes] = await Promise.all([
      apiFetch('/superadmin/users', { useSuperAdmin: true }),
      apiFetch('/superadmin/sessions', { useSuperAdmin: true }),
    ]);
    subContent.replaceChildren();

    const usersCard = document.createElement('section');
    usersCard.className = 'card stack-sm';
    const top = document.createElement('div');
    top.className = 'list-card-top';
    top.appendChild(
      Object.assign(document.createElement('h2'), { textContent: 'Users and data erasure' })
    );
    const search = Object.assign(document.createElement('input'), {
      type: 'search',
      className: 'input',
      placeholder: 'Search name or email',
    });
    search.style.width = '220px';
    search.style.minHeight = '36px';
    top.appendChild(search);

    const wrap = document.createElement('div');
    wrap.className = 'dense-table-wrap';

    const drawUsers = () => {
      wrap.replaceChildren();
      const q = search.value.trim().toLowerCase();
      const list = usersRes.users.filter(
        (u) => !q || u.name.toLowerCase().includes(q) || u.email.toLowerCase().includes(q)
      );
      const tbl = document.createElement('table');
      tbl.className = 'dense-table';
      const th = document.createElement('thead');
      const hr = document.createElement('tr');
      ['User', 'Role', 'Status', 'Appointments', 'Actions'].forEach((t, idx) => {
        const thCell = Object.assign(document.createElement('th'), { textContent: t });
        if (idx === 4) thCell.className = 'col-actions-right';
        hr.appendChild(thCell);
      });
      th.appendChild(hr);
      tbl.appendChild(th);
      const tb = document.createElement('tbody');
      list.forEach((u) => {
        const isSelf = Boolean(
          (currentUser?.id && u.id === currentUser.id) ||
          (currentUser?.email && u.email === currentUser.email)
        );
        const tr = document.createElement('tr');
        const tdU = document.createElement('td');
        tdU.append(
          Object.assign(document.createElement('strong'), { textContent: u.name }),
          Object.assign(document.createElement('div'), {
            className: 'meta-line',
            textContent: u.email,
          })
        );

        const tdR = document.createElement('td');
        const rSel = document.createElement('select');
        rSel.className = 'input';
        rSel.style.width = 'auto';
        rSel.style.minHeight = '32px';
        rSel.disabled = isSelf;
        if (isSelf) rSel.title = 'Cannot change your own active admin role';
        ['patient', 'doctor', 'admin'].forEach((r) => {
          const o = document.createElement('option');
          o.value = r;
          o.textContent = r;
          if (u.role === r) o.selected = true;
          rSel.appendChild(o);
        });
        rSel.addEventListener('change', async () => {
          try {
            await apiFetch(`/superadmin/users/${u.id}/role`, {
              method: 'PATCH',
              useSuperAdmin: true,
              body: { role: rSel.value },
            });
            showToast(`Changed ${u.email} role to ${rSel.value}.`, 'success');
          } catch (err) {
            showToast(err.message, 'error');
            renderUsersTab();
          }
        });
        tdR.appendChild(rSel);

        const tdS = document.createElement('td');
        const statusInline = document.createElement('span');
        statusInline.className = `roster-status-inline ${u.suspended ? 'dot-inactive' : 'dot-active'}`;
        const stDot = document.createElement('span');
        stDot.className = 'status-dot-inline';
        stDot.setAttribute('aria-hidden', 'true');
        statusInline.append(stDot, document.createTextNode(u.suspended ? 'Suspended' : 'Active'));
        tdS.appendChild(statusInline);

        const tdA = Object.assign(document.createElement('td'), {
          textContent: String(u.appointments),
        });

        const tdAct = document.createElement('td');
        tdAct.className = 'col-actions-right';
        const grp = document.createElement('div');
        grp.className = 'roster-actions-row roster-actions-right';
        const resetBtn = Object.assign(document.createElement('button'), {
          type: 'button',
          className: 'roster-action-link',
          textContent: 'Reset password',
        });
        resetBtn.addEventListener('click', async () => {
          const res = await apiFetch(`/superadmin/users/${u.id}/reset-password`, {
            method: 'POST',
            useSuperAdmin: true,
          });
          showToast(`Temp password for ${u.email}: ${res.tempPassword}`, 'warning', 15_000);
        });
        grp.appendChild(resetBtn);

        if (isSelf) {
          const selfTag = Object.assign(document.createElement('span'), {
            className: 'meta-line',
            textContent: 'Your account',
          });
          grp.appendChild(selfTag);
        } else {
          const susBtn = Object.assign(document.createElement('button'), {
            type: 'button',
            className: u.suspended ? 'roster-action-link' : 'roster-action-link danger',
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
              renderUsersTab();
            } catch (err) {
              showToast(err.message, 'error');
            }
          });
          const anonBtn = Object.assign(document.createElement('button'), {
            type: 'button',
            className: 'roster-action-link danger',
            textContent: 'Anonymise',
          });
          anonBtn.addEventListener('click', async () => {
            const ok = await showConfirmDialog({
              title: `GDPR Anonymise ${u.email}?`,
              message:
                'Irreversibly scrubs name, email, allergies, and revokes all sessions while preserving audit integrity.',
              confirmLabel: 'Anonymise PII',
              danger: true,
            });
            if (!ok) return;
            try {
              await apiFetch(`/superadmin/users/${u.id}/anonymize`, {
                method: 'POST',
                useSuperAdmin: true,
              });
              showToast('User PII anonymised.', 'info');
              renderUsersTab();
            } catch (err) {
              showToast(err.message, 'error');
            }
          });
          grp.append(susBtn, anonBtn);
        }

        tdAct.appendChild(grp);
        tr.append(tdU, tdR, tdS, tdA, tdAct);
        tb.appendChild(tr);
      });
      tbl.appendChild(tb);
      wrap.appendChild(tbl);
    };
    search.addEventListener('input', drawUsers);
    drawUsers();
    usersCard.append(top, wrap);

    // Active Sessions Card (collapsed to 3 distinct/recent sessions by default with Show all toggle)
    const allSessions = sessRes.sessions || [];
    const totalSessions = sessRes.totalCount ?? allSessions.length;
    let showAllSessions = false;

    const sessCard = document.createElement('section');
    sessCard.className = 'card stack-sm';
    const sessHead = document.createElement('div');
    sessHead.className = 'sa-sessions-head';
    sessHead.append(
      Object.assign(document.createElement('h2'), { textContent: 'Active sessions' }),
      Object.assign(document.createElement('span'), {
        className: 'meta-line',
        textContent: `${totalSessions} signed in`,
      })
    );
    const sWrap = document.createElement('div');
    sWrap.className = 'dense-table-wrap';
    const toggleSessWrap = document.createElement('div');

    const pickPreviewSessions = () => {
      const seenUsers = new Set();
      const distinct = [];
      for (const s of allSessions) {
        if (!seenUsers.has(s.email)) {
          seenUsers.add(s.email);
          distinct.push(s);
          if (distinct.length === 3) break;
        }
      }
      if (distinct.length < 3) {
        for (const s of allSessions) {
          if (!distinct.includes(s)) {
            distinct.push(s);
            if (distinct.length === 3) break;
          }
        }
      }
      return distinct;
    };

    const drawSessions = () => {
      sWrap.replaceChildren();
      toggleSessWrap.replaceChildren();
      if (!allSessions.length) {
        sWrap.appendChild(
          Object.assign(document.createElement('p'), {
            className: 'muted',
            textContent: 'No active refresh tokens.',
          })
        );
        return;
      }

      const visible = showAllSessions ? allSessions : pickPreviewSessions();
      const tbl = document.createElement('table');
      tbl.className = 'dense-table';
      const th = document.createElement('thead');
      const hr = document.createElement('tr');
      ['User', 'Role', `Started (${tzShort})`, 'Action'].forEach((t, idx) => {
        const cell = Object.assign(document.createElement('th'), { textContent: t });
        if (idx === 3) cell.className = 'col-actions-right';
        hr.appendChild(cell);
      });
      th.appendChild(hr);
      tbl.appendChild(th);
      const tb = document.createElement('tbody');
      visible.forEach((s) => {
        const tr = document.createElement('tr');
        const tdU = document.createElement('td');
        tdU.append(
          Object.assign(document.createElement('strong'), { textContent: s.name }),
          Object.assign(document.createElement('div'), {
            className: 'meta-line',
            textContent: s.email,
          })
        );
        const tdR = Object.assign(document.createElement('td'), {
          className: 'meta-line',
          textContent: s.role,
        });
        const tdC = Object.assign(document.createElement('td'), {
          className: 'mono-cell',
          textContent: fmtSessionTime(s.createdAt),
        });
        const tdAct = document.createElement('td');
        tdAct.className = 'col-actions-right';
        const rev = Object.assign(document.createElement('button'), {
          type: 'button',
          className: 'roster-action-link danger',
          textContent: 'Revoke',
        });
        rev.addEventListener('click', async () => {
          await apiFetch(`/superadmin/sessions/${s.id}/revoke`, {
            method: 'POST',
            useSuperAdmin: true,
          });
          showToast('Session revoked.', 'info');
          renderUsersTab();
        });
        tdAct.appendChild(rev);
        tr.append(tdU, tdR, tdC, tdAct);
        tb.appendChild(tr);
      });
      tbl.appendChild(tb);
      sWrap.appendChild(tbl);

      if (totalSessions > visible.length || showAllSessions) {
        const toggleBtn = Object.assign(document.createElement('button'), {
          type: 'button',
          className: 'roster-action-link',
          textContent: showAllSessions
            ? 'Show fewer sessions'
            : `Show all ${totalSessions} sessions`,
        });
        toggleBtn.addEventListener('click', () => {
          showAllSessions = !showAllSessions;
          drawSessions();
        });
        toggleSessWrap.appendChild(toggleBtn);
      }
    };

    drawSessions();
    sessCard.append(sessHead, sWrap, toggleSessWrap);

    subContent.append(usersCard, sessCard);
  }

  async function renderSecurityTab() {
    subContent.replaceChildren(createSkeletonList(2));
    const tz = publicConfig?.clinicTimezone || 'Asia/Kolkata';
    const tzShort = tz === 'Asia/Kolkata' ? 'IST' : tz;
    const formatAuditAction = (raw) => {
      const map = {
        SUPERADMIN_DEMO_UNLOCKED: 'Demo unlock',
        SUPERADMIN_UNLOCKED: 'Key unlock',
        SUPERADMIN_UNLOCK_FAILED: 'Unlock failed',
        SYSTEM_SEEDED: 'System seeded',
        USER_REGISTERED: 'User registered',
        LOGIN_FAILED: 'Login failed',
        USER_SUSPENDED: 'User suspended',
        USER_RESTORED: 'User restored',
        USER_ROLE_CHANGED: 'Role changed',
        USER_ANONYMIZED_GDPR: 'GDPR anonymised',
        SESSION_REVOKED: 'Session revoked',
        SESSIONS_REVOKED_ALL: 'All sessions revoked',
        CONFIG_UPDATED: 'Config updated',
        OUTBOX_REQUEUED: 'Outbox requeued',
        DEMO_RESET: 'Demo reset',
      };
      if (map[raw]) return map[raw];
      const lower = String(raw || '')
        .toLowerCase()
        .replace(/_/g, ' ');
      return lower ? lower.charAt(0).toUpperCase() + lower.slice(1) : 'Event';
    };

    const [alertsRes] = await Promise.all([
      apiFetch('/superadmin/alerts', { useSuperAdmin: true }),
    ]);
    subContent.replaceChildren();

    const alerts = alertsRes.alerts || [];
    const hasHighAlert = alerts.some(
      (a) =>
        a.severity === 'high' ||
        a.severity === 'critical' ||
        /reuse|breach|spike|failed/i.test(`${a.type || ''} ${a.detail || ''}`)
    );
    const alertState = !alerts.length ? 'ok' : hasHighAlert ? 'danger' : 'warn';

    const alertCard = document.createElement('section');
    alertCard.className = `sa-alert-strip ${alertState}`;
    const alertDot = document.createElement('span');
    alertDot.className = 'status-dot-inline';
    alertDot.setAttribute('aria-hidden', 'true');
    const alertTitle = document.createElement('strong');
    alertTitle.textContent = 'Security alerts';
    const alertMsg = document.createElement('span');
    alertMsg.textContent = alerts.length
      ? alerts.map((a) => a.detail).join(' ')
      : 'No suspicious sign-ups or failed login spikes detected.';
    alertCard.append(alertDot, alertTitle, alertMsg);

    const auditCard = document.createElement('section');
    auditCard.className = 'card stack-sm';
    const aTop = document.createElement('div');
    aTop.className = 'list-card-top';
    const aHeading = document.createElement('div');
    aHeading.className = 'sa-sessions-head';
    aHeading.append(
      Object.assign(document.createElement('h2'), { textContent: 'Audit trail' }),
      Object.assign(document.createElement('span'), {
        className: 'meta-line',
        textContent: 'Cannot be edited',
      })
    );
    aTop.appendChild(aHeading);
    const aTools = document.createElement('div');
    aTools.className = 'range-btn-group';
    const actFilter = document.createElement('select');
    actFilter.className = 'input';
    actFilter.style.width = 'auto';
    actFilter.style.minHeight = '34px';
    [
      ['', 'All actions'],
      ['USER_REGISTERED', 'User registered'],
      ['LOGIN_FAILED', 'Login failed'],
      ['SUPERADMIN', 'Super Admin unlocks'],
      ['DOCTOR', 'Doctor actions'],
      ['USER_', 'User governance'],
      ['APPOINTMENT', 'Appointments'],
      ['CONFIG', 'System config'],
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
    actorIn.style.width = '140px';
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
    aTop.appendChild(aTools);

    const auditWrap = document.createElement('div');
    auditWrap.className = 'dense-table-wrap';
    auditCard.append(aTop, auditWrap);

    async function drawLogs() {
      const qs = new URLSearchParams({ limit: '30' });
      if (actFilter.value) qs.set('action', actFilter.value);
      if (actorIn.value.trim()) qs.set('actor', actorIn.value.trim());
      if (dateFilter.value) {
        qs.set('startDate', dateFilter.value);
        qs.set('endDate', dateFilter.value);
      }
      const data = await apiFetch(`/superadmin/audit-logs?${qs.toString()}`, {
        useSuperAdmin: true,
      });
      auditWrap.replaceChildren();
      const tbl = document.createElement('table');
      tbl.className = 'dense-table';
      const th = document.createElement('thead');
      const hr = document.createElement('tr');
      [`Time (${tzShort})`, 'Action', 'Actor', 'Details'].forEach((t) =>
        hr.appendChild(Object.assign(document.createElement('th'), { textContent: t }))
      );
      th.appendChild(hr);
      tbl.appendChild(th);
      const tb = document.createElement('tbody');
      (data.logs || []).forEach((l) => {
        const tr = document.createElement('tr');
        const tdT = Object.assign(document.createElement('td'), {
          className: 'mono-cell',
          textContent: new Date(l.created_at).toLocaleTimeString('en-GB', {
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
            timeZone: tz,
          }),
        });
        const tdA = document.createElement('td');
        const tone = actionTone(l.action);
        const label = document.createElement('span');
        label.className = `audit-action-text ${tone === 'danger' ? 'danger' : tone === 'ok' ? 'ok' : ''}`;
        label.title = l.action;
        label.textContent = formatAuditAction(l.action);
        tdA.appendChild(label);
        const tdAc = Object.assign(document.createElement('td'), {
          className: 'mono-cell',
          textContent: l.actor_name || l.actor_role,
        });
        const tdD = Object.assign(document.createElement('td'), {
          className: 'meta-line',
          textContent: l.details,
        });
        tr.append(tdT, tdA, tdAc, tdD);
        tb.appendChild(tr);
      });
      tbl.appendChild(tb);
      auditWrap.appendChild(tbl);
    }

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

    actFilter.addEventListener('change', drawLogs);
    dateFilter.addEventListener('change', drawLogs);
    let actorTimer;
    actorIn.addEventListener('input', () => {
      clearTimeout(actorTimer);
      actorTimer = setTimeout(drawLogs, 300);
    });

    await drawLogs();
    subContent.append(alertCard, auditCard);
  }

  async function renderActiveSubTab(direction = 'none') {
    subContent.classList.remove('sa-slide-right', 'sa-slide-left');
    void subContent.offsetWidth;
    if (direction === 'right') subContent.classList.add('sa-slide-right');
    else if (direction === 'left') subContent.classList.add('sa-slide-left');

    try {
      if (activeSubTab === 'ops') await renderOpsTab();
      else if (activeSubTab === 'users') await renderUsersTab();
      else await renderSecurityTab();

      // Stagger cards cleanly on tab switch
      subContent.querySelectorAll('.card').forEach((card, i) => {
        card.style.setProperty('--sa-stagger', String(Math.min(i, 6)));
        card.classList.add('sa-card-reveal');
      });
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

  try {
    await Promise.all([loadOverview(), renderActiveSubTab()]);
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
