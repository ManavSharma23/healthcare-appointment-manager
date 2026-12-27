import { apiFetch, downloadAuthenticatedFile, getAuthState, setSuperAdminToken } from '../api.js';
import {
  animateCountUp,
  createSkeletonList,
  formatLocalDateTime,
  logClientActivity,
  setButtonLoading,
  showConfirmDialog,
  showToast,
} from '../dom.js';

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

  // Compact Elevated Session Pill Bar inside top header + Emergency Kill-Switches below
  const elevatedBar = document.createElement('div');
  elevatedBar.className = 'elevated-bar elevated-bar-compact';
  const eStatusWrap = document.createElement('div');
  eStatusWrap.className = 'sa-elevated-status';
  const eDot = document.createElement('span');
  eDot.className = 'sa-elevated-dot';
  eDot.setAttribute('aria-hidden', 'true');
  const eLeft = document.createElement('div');
  const eTitle = document.createElement('strong');
  eTitle.textContent = 'Elevated session active';
  const eTimer = document.createElement('span');
  eTimer.className = 'meta-line';
  eLeft.append(eTitle, eTimer);
  eStatusWrap.append(eDot, eLeft);

  const eActions = document.createElement('div');
  eActions.className = 'btn-group';
  const bundleBtn = Object.assign(document.createElement('button'), {
    type: 'button',
    className: 'btn btn-ghost-dark btn-sm',
    textContent: 'Export compliance JSON',
  });
  bundleBtn.addEventListener('click', () =>
    downloadAuthenticatedFile('/superadmin/compliance-bundle', 'pulsecare-compliance.json', {
      useSuperAdmin: true,
    }).catch((e) => showToast(e.message, 'error'))
  );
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
  eActions.append(bundleBtn, lockBtn);
  elevatedBar.append(eStatusWrap, eActions);
  hRight.appendChild(elevatedBar);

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
    eTimer.textContent = `expires in ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  };
  tickElevated();
  countdownTimer = setInterval(tickElevated, 1000);

  // 3 Separate Prominent Section Cards first, followed by unified 6-metric health strip
  const subBar = document.createElement('div');
  subBar.className = 'sa-subtabs-grid';
  subBar.setAttribute('role', 'tablist');
  subBar.setAttribute('aria-label', 'Super Admin sections');

  const kpiRow = document.createElement('div');
  kpiRow.className = 'sa-health-strip';

  const subContent = document.createElement('div');
  subContent.className = 'stack-md sa-subtab-panel';
  subContent.setAttribute('role', 'tabpanel');

  const makeTabSvg = (kind) => {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', '19');
    svg.setAttribute('height', '19');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.9');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    if (kind === 'ops') {
      const arc = document.createElementNS(ns, 'path');
      arc.setAttribute('d', 'M18.36 6.64a9 9 0 1 1-12.73 0');
      const stem = document.createElementNS(ns, 'line');
      stem.setAttribute('x1', '12');
      stem.setAttribute('y1', '2');
      stem.setAttribute('x2', '12');
      stem.setAttribute('y2', '12');
      svg.append(arc, stem);
    } else if (kind === 'users') {
      const p1 = document.createElementNS(ns, 'path');
      p1.setAttribute('d', 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2');
      const c1 = document.createElementNS(ns, 'circle');
      c1.setAttribute('cx', '9');
      c1.setAttribute('cy', '7');
      c1.setAttribute('r', '4');
      const p2 = document.createElementNS(ns, 'path');
      p2.setAttribute('d', 'M22 21v-2a4 4 0 0 0-3-3.87');
      const p3 = document.createElementNS(ns, 'path');
      p3.setAttribute('d', 'M16 3.13a4 4 0 0 1 0 7.75');
      svg.append(p1, c1, p2, p3);
    } else {
      const shield = document.createElementNS(ns, 'path');
      shield.setAttribute('d', 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z');
      const check = document.createElementNS(ns, 'polyline');
      check.setAttribute('points', '9 12 11.2 14.2 15.5 10');
      svg.append(shield, check);
    }
    return svg;
  };

  const subTabs = [
    ['ops', 'Operations & Kill-Switches', 'System controls and outbox', '1'],
    ['users', 'Users, Privacy & Sessions', 'Accounts, data requests, sign-ins', '2'],
    ['security', 'Security & Audit Trail', 'Alerts and activity log', '3'],
  ];

  let prevTabIdx = Math.max(
    0,
    subTabs.findIndex(([id]) => id === activeSubTab)
  );

  const tabBtns = [];
  subTabs.forEach(([id, label, desc], idx) => {
    const b = document.createElement('button');
    b.type = 'button';
    const isSelected = activeSubTab === id;
    b.className = `sa-subtab-card ${isSelected ? 'active' : ''}`;
    b.setAttribute('role', 'tab');
    b.setAttribute('aria-selected', String(isSelected));
    b.dataset.subtab = id;

    const iconWrap = document.createElement('span');
    iconWrap.className = 'sa-subtab-icon';
    iconWrap.appendChild(makeTabSvg(id));

    const copy = document.createElement('div');
    copy.className = 'sa-subtab-copy';
    const titleEl = document.createElement('strong');
    titleEl.className = 'sa-subtab-title';
    titleEl.textContent = label;
    const descEl = document.createElement('span');
    descEl.className = 'sa-subtab-desc';
    descEl.textContent = desc;
    copy.append(titleEl, descEl);

    b.append(iconWrap, copy);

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

    // 1. Live Appointments & Holds Override Table
    const liveCard = document.createElement('section');
    liveCard.className = 'card stack-sm';
    const liveHead = document.createElement('div');
    liveHead.className = 'list-card-top';
    liveHead.append(
      Object.assign(document.createElement('h2'), {
        textContent: 'Live appointments & active holds override',
      }),
      Object.assign(document.createElement('span'), {
        className: 'badge badge-amber',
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
      ['Patient', 'Doctor', 'Slot', 'Status', 'Override'].forEach((t) => {
        hr.appendChild(Object.assign(document.createElement('th'), { textContent: t }));
      });
      th.appendChild(hr);
      tbl.appendChild(th);
      const tb = document.createElement('tbody');
      liveRes.appointments.forEach((a) => {
        const tr = document.createElement('tr');
        const tdP = document.createElement('td');
        tdP.textContent = a.patientName;
        const tdD = document.createElement('td');
        tdD.textContent = a.doctorName;
        const tdS = document.createElement('td');
        tdS.className = 'mono-cell';
        tdS.textContent = formatLocalDateTime(a.slot_start);
        const tdSt = document.createElement('td');
        const sb = document.createElement('span');
        sb.className = `badge status-${a.status}`;
        sb.textContent = a.status.toUpperCase();
        tdSt.appendChild(sb);
        const tdAct = document.createElement('td');
        const fcBtn = Object.assign(document.createElement('button'), {
          type: 'button',
          className: 'btn btn-danger-outline btn-sm',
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
    obHead.append(
      Object.assign(document.createElement('h2'), { textContent: 'Transactional outbox queue' })
    );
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
      const tbl = document.createElement('table');
      tbl.className = 'dense-table';
      const th = document.createElement('thead');
      const hr = document.createElement('tr');
      ['Event', 'Status', 'Attempts', 'Error', 'Action'].forEach((t) => {
        hr.appendChild(Object.assign(document.createElement('th'), { textContent: t }));
      });
      th.appendChild(hr);
      tbl.appendChild(th);
      const tb = document.createElement('tbody');
      outboxRes.events.slice(0, 12).forEach((ev) => {
        const tr = document.createElement('tr');
        const tdE = Object.create
          ? Object.assign(document.createElement('td'), {
              className: 'mono-cell',
              textContent: ev.type,
            })
          : null;
        const tdS = document.createElement('td');
        const sb = document.createElement('span');
        sb.className = `action-tag ${ev.status === 'processed' ? 'ok' : ev.status === 'dead' || ev.status === 'failed' ? 'danger' : 'warn'}`;
        sb.textContent = ev.status.toUpperCase();
        tdS.appendChild(sb);
        const tdA = Object.assign(document.createElement('td'), {
          className: 'mono-cell',
          textContent: `${ev.attempts}/${ev.max_attempts}`,
        });
        const tdErr = Object.assign(document.createElement('td'), {
          className: 'meta-line',
          textContent: ev.last_error ? ev.last_error.slice(0, 48) : '—',
        });
        const tdAct = document.createElement('td');
        if (ev.status !== 'processed') {
          const rq = Object.assign(document.createElement('button'), {
            type: 'button',
            className: 'btn btn-secondary btn-sm',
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
        tr.append(tdE, tdS, tdA, tdErr, tdAct);
        tb.appendChild(tr);
      });
      tbl.appendChild(tb);
      obWrap.appendChild(tbl);
    }
    obCard.append(obHead, obWrap);

    // 3. System Config
    const cfgCard = document.createElement('section');
    cfgCard.className = 'card stack-sm';
    cfgCard.appendChild(
      Object.assign(document.createElement('h2'), { textContent: 'System configuration' })
    );
    const cfgForm = document.createElement('form');
    cfgForm.className = 'stack-sm';
    const config = cfgRes.config;
    let snapshot = { ...config };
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
    const annIn = Object.assign(document.createElement('input'), {
      className: 'input',
      name: 'announcement_text',
      placeholder: 'Clinic-wide announcement banner (optional)',
      value: config.announcement_text || '',
    });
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
    cfgForm.append(pGrid, annIn, foot);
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

    // RIGHT: Emergency Kill-Switches & Maintenance
    const killCard = document.createElement('section');
    killCard.className = 'alert-amber-card';
    killCard.append(
      Object.assign(document.createElement('h3'), { textContent: 'Emergency kill-switches' }),
      Object.assign(document.createElement('p'), {
        textContent: 'Immediate platform-wide controls unavailable to standard Admins.',
      })
    );
    const toggleMaintBtn = Object.assign(document.createElement('button'), {
      type: 'button',
      className: config.system_maintenance_mode
        ? 'btn btn-primary btn-block'
        : 'btn btn-danger-outline btn-block',
      textContent: config.system_maintenance_mode
        ? 'Resume bookings (exit maintenance)'
        : 'Pause all bookings (Maintenance Mode)',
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
      textContent: 'Revoke ALL user sessions',
    });
    revokeAllBtn.addEventListener('click', async () => {
      const ok = await showConfirmDialog({
        title: 'Revoke all active sessions?',
        message: 'Every other user will be forced to re-authenticate on their next token refresh.',
        confirmLabel: 'Revoke all',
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
    maintCard.appendChild(
      Object.assign(document.createElement('h3'), { textContent: 'Database maintenance' })
    );
    const cleanupBtn = Object.assign(document.createElement('button'), {
      type: 'button',
      className: 'btn btn-secondary btn-block',
      textContent: 'Cleanup expired holds',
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
        textContent: 'Reset demo data to baseline',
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
      Object.assign(document.createElement('h2'), { textContent: 'Users, Roles & GDPR Erasure' })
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
      ['User', 'Role', 'Status', 'Appts', 'Governance Actions'].forEach((t) =>
        hr.appendChild(Object.assign(document.createElement('th'), { textContent: t }))
      );
      th.appendChild(hr);
      tbl.appendChild(th);
      const tb = document.createElement('tbody');
      list.forEach((u) => {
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
        const pill = document.createElement('span');
        pill.className = `status-dot-pill ${u.suspended ? 'dot-inactive' : 'dot-active'}`;
        pill.textContent = u.suspended ? 'Suspended' : 'Active';
        tdS.appendChild(pill);

        const tdA = Object.assign(document.createElement('td'), {
          textContent: String(u.appointments),
        });

        const tdAct = document.createElement('td');
        const grp = document.createElement('div');
        grp.className = 'btn-group';
        const resetBtn = Object.assign(document.createElement('button'), {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          textContent: 'Reset pwd',
        });
        resetBtn.addEventListener('click', async () => {
          const res = await apiFetch(`/superadmin/users/${u.id}/reset-password`, {
            method: 'POST',
            useSuperAdmin: true,
          });
          showToast(`Temp password for ${u.email}: ${res.tempPassword}`, 'warning', 15_000);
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
            renderUsersTab();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
        const anonBtn = Object.assign(document.createElement('button'), {
          type: 'button',
          className: 'btn btn-danger-outline btn-sm',
          textContent: 'Anonymize',
        });
        anonBtn.addEventListener('click', async () => {
          const ok = await showConfirmDialog({
            title: `GDPR Anonymize ${u.email}?`,
            message:
              'Irreversibly scrubs name, email, allergies, and revokes all sessions while preserving audit integrity.',
            confirmLabel: 'Anonymize PII',
            danger: true,
          });
          if (!ok) return;
          try {
            await apiFetch(`/superadmin/users/${u.id}/anonymize`, {
              method: 'POST',
              useSuperAdmin: true,
            });
            showToast('User PII anonymized.', 'info');
            renderUsersTab();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
        grp.append(resetBtn, susBtn, anonBtn);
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

    // Active Refresh Sessions Card
    const sessCard = document.createElement('section');
    sessCard.className = 'card stack-sm';
    sessCard.appendChild(
      Object.assign(document.createElement('h2'), {
        textContent: `Active refresh sessions (${sessRes.sessions.length})`,
      })
    );
    const sWrap = document.createElement('div');
    sWrap.className = 'dense-table-wrap';
    if (!sessRes.sessions.length) {
      sWrap.appendChild(
        Object.assign(document.createElement('p'), {
          className: 'muted',
          textContent: 'No active refresh tokens.',
        })
      );
    } else {
      const tbl = document.createElement('table');
      tbl.className = 'dense-table';
      const th = document.createElement('thead');
      const hr = document.createElement('tr');
      ['User', 'Role', 'Created', 'Action'].forEach((t) =>
        hr.appendChild(Object.assign(document.createElement('th'), { textContent: t }))
      );
      th.appendChild(hr);
      tbl.appendChild(th);
      const tb = document.createElement('tbody');
      sessRes.sessions.slice(0, 15).forEach((s) => {
        const tr = document.createElement('tr');
        const tdU = Object.assign(document.createElement('td'), {
          textContent: `${s.name} (${s.email})`,
        });
        const tdR = Object.assign(document.createElement('td'), {
          className: 'mono-cell',
          textContent: s.role,
        });
        const tdC = Object.assign(document.createElement('td'), {
          className: 'mono-cell',
          textContent: formatLocalDateTime(s.createdAt),
        });
        const tdAct = document.createElement('td');
        const rev = Object.assign(document.createElement('button'), {
          type: 'button',
          className: 'btn btn-danger-outline btn-sm',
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
    }
    sessCard.appendChild(sWrap);

    subContent.append(usersCard, sessCard);
  }

  async function renderSecurityTab() {
    subContent.replaceChildren(createSkeletonList(2));
    const [alertsRes] = await Promise.all([
      apiFetch('/superadmin/alerts', { useSuperAdmin: true }),
    ]);
    subContent.replaceChildren();

    const alertCard = document.createElement('section');
    alertCard.className = 'alert-amber-card';
    alertCard.appendChild(
      Object.assign(document.createElement('h3'), { textContent: 'Security alerts' })
    );
    alertCard.appendChild(
      Object.assign(document.createElement('p'), {
        textContent: alertsRes.alerts.length
          ? alertsRes.alerts.map((a) => a.detail).join(' ')
          : 'No suspicious sign-ups or failed login spikes detected.',
      })
    );

    const auditCard = document.createElement('section');
    auditCard.className = 'card stack-sm';
    const aTop = document.createElement('div');
    aTop.className = 'list-card-top';
    aTop.appendChild(
      Object.assign(document.createElement('h2'), { textContent: 'Immutable audit trail' })
    );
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
      ['USER_', 'USER_*'],
      ['APPOINTMENT', 'APPOINTMENT_*'],
      ['CONFIG', 'CONFIG_*'],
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
      ['Time', 'Action', 'Actor', 'Details'].forEach((t) =>
        hr.appendChild(Object.assign(document.createElement('th'), { textContent: t }))
      );
      th.appendChild(hr);
      tbl.appendChild(th);
      const tb = document.createElement('tbody');
      (data.logs || []).forEach((l) => {
        const tr = document.createElement('tr');
        const tdT = Object.assign(document.createElement('td'), {
          className: 'mono-cell',
          textContent: new Date(l.created_at).toLocaleTimeString([], {
            hour: '2-digit',
            minute: '2-digit',
            hour12: false,
          }),
        });
        const tdA = document.createElement('td');
        const tag = document.createElement('span');
        tag.className = `action-tag ${actionTone(l.action)}`;
        tag.textContent = l.action;
        tdA.appendChild(tag);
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
