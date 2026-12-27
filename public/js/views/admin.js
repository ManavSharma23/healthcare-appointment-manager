import { apiFetch, downloadAuthenticatedFile } from '../api.js?v=20261228';
import {
  animateCountUp,
  createSkeletonList,
  formatDateOnly,
  formatLocalDateTime,
  logClientActivity,
  openSideDrawer,
  setButtonLoading,
  showToast,
} from '../dom.js?v=20261228';

let doctorsCache = [];
let selectedDoctorIds = new Set();

export function renderAdminSidebarExtras(container, overview) {
  container.replaceChildren();
  const block = document.createElement('div');
  block.className = 'sidebar-meta-block';
  const eye = document.createElement('span');
  eye.className = 'sidebar-card-eyebrow';
  eye.textContent = 'System';
  const status = document.createElement('p');
  status.className = 'sidebar-card-title';
  status.textContent = overview?.dbStatus === 'Watch' ? 'Needs attention' : 'Database healthy';
  const sub = document.createElement('p');
  sub.className = 'sidebar-card-sub';
  const pending = overview?.outboxPending ?? 0;
  sub.textContent = `${pending} outbox message${pending === 1 ? '' : 's'} pending`;
  block.append(eye, status, sub);
  container.appendChild(block);
}

function showTypedDeleteModal(doctor) {
  return new Promise((resolve) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');

    const card = document.createElement('div');
    card.className = 'modal-card stack-sm pop-in';
    const h = document.createElement('h3');
    h.style.margin = '0';
    h.textContent = `Delete ${doctor.name}?`;
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = `This action is permanent. Type "${doctor.raw_name || doctor.name}" to confirm deletion.`;
    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'input';
    input.placeholder = doctor.raw_name || doctor.name;
    input.autocomplete = 'off';

    const actions = document.createElement('div');
    actions.className = 'modal-actions';
    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn btn-secondary';
    cancelBtn.textContent = 'Cancel';
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'btn btn-danger';
    delBtn.disabled = true;
    delBtn.textContent = 'Delete permanently';

    const expected = (doctor.raw_name || doctor.name).trim().toLowerCase();
    input.addEventListener('input', () => {
      const val = input.value.trim().toLowerCase();
      delBtn.disabled = val !== expected && val !== doctor.name.trim().toLowerCase();
    });

    const close = (result) => {
      document.removeEventListener('keydown', onKey);
      backdrop.remove();
      resolve(result);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') close(false);
    };
    document.addEventListener('keydown', onKey);
    cancelBtn.addEventListener('click', () => close(false));
    delBtn.addEventListener('click', () => close(true));
    actions.append(cancelBtn, delBtn);
    card.append(h, p, input, actions);
    backdrop.appendChild(card);
    document.body.appendChild(backdrop);
    input.focus();
  });
}

function openEditDoctorDrawer(doc, onSaved) {
  const form = document.createElement('form');
  form.className = 'stack-sm';
  const wh = doc.working_hours || { start: '09:00', end: '17:00' };
  const mk = (label, el) => {
    const w = document.createElement('label');
    w.className = 'stack-xs';
    const s = document.createElement('span');
    s.className = 'label';
    s.textContent = label;
    w.append(s, el);
    return w;
  };
  const nameIn = Object.assign(document.createElement('input'), {
    className: 'input',
    value: doc.raw_name || doc.name,
    required: true,
  });
  const specIn = Object.assign(document.createElement('input'), {
    className: 'input',
    value: doc.specialisation,
    required: true,
  });
  const durIn = Object.assign(document.createElement('input'), {
    className: 'input',
    type: 'number',
    min: 10,
    max: 120,
    value: String(doc.slot_duration_min || 30),
  });
  const startIn = Object.assign(document.createElement('input'), {
    className: 'input',
    type: 'time',
    value: wh.start || '09:00',
  });
  const endIn = Object.assign(document.createElement('input'), {
    className: 'input',
    type: 'time',
    value: wh.end || '17:00',
  });
  const bStartIn = Object.assign(document.createElement('input'), {
    className: 'input',
    type: 'time',
    value: doc.break_start || '13:00',
  });
  const bEndIn = Object.assign(document.createElement('input'), {
    className: 'input',
    type: 'time',
    value: doc.break_end || '14:00',
  });
  const saveBtn = Object.assign(document.createElement('button'), {
    type: 'submit',
    className: 'btn btn-primary',
    textContent: 'Save changes',
  });

  form.append(
    mk('Full name', nameIn),
    mk('Specialisation', specIn),
    mk('Slot duration (min)', durIn),
    mk('Shift start', startIn),
    mk('Shift end', endIn),
    mk('Break start', bStartIn),
    mk('Break end', bEndIn),
    saveBtn
  );

  const close = openSideDrawer(`Edit ${doc.name}`, form);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    setButtonLoading(saveBtn, true, 'Saving...');
    try {
      await apiFetch(`/admin/doctors/${doc.id}`, {
        method: 'PATCH',
        body: {
          name: nameIn.value.trim(),
          specialisation: specIn.value.trim(),
          slot_duration_min: Number(durIn.value || 30),
          working_hours: { start: startIn.value, end: endIn.value },
          break_start: bStartIn.value || null,
          break_end: bEndIn.value || null,
        },
      });
      logClientActivity(`Updated doctor ${nameIn.value.trim()}`);
      showToast('Doctor profile updated.', 'success');
      close();
      onSaved();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setButtonLoading(saveBtn, false);
    }
  });
}

export async function renderAdminDashboard(container, callbacks) {
  container.replaceChildren(createSkeletonList(3));
  selectedDoctorIds.clear();

  let overview = null;
  try {
    overview = await apiFetch('/admin/overview');
  } catch (err) {
    showToast(err.message, 'error');
  }
  if (callbacks?.onAdminMeta) callbacks.onAdminMeta(overview);

  container.replaceChildren();

  // Header
  const header = document.createElement('header');
  header.className = 'greeting-row greeting-row-clean';
  const hLeft = document.createElement('div');
  const h1 = document.createElement('h1');
  h1.className = 'greeting-title';
  h1.textContent = 'Admin Console';
  const sub = document.createElement('p');
  sub.className = 'greeting-sub';
  sub.textContent = 'Manage clinicians, leave and notifications.';
  hLeft.append(h1, sub);
  header.append(hLeft);
  container.appendChild(header);

  // Unified 6 Summary KPI Strip (amber accent only when Active holds / Failed notifications > 0)
  const kpiRow = document.createElement('div');
  kpiRow.className = 'sa-health-strip admin-kpi-strip';
  const kpiDefs = [
    ['Active doctors', overview?.activeDoctors ?? 0, false],
    ['Appointments', overview?.appointments ?? 0, false],
    ['On leave today', overview?.onLeaveToday ?? 0, false],
    ['Active holds', overview?.activeHolds ?? 0, (overview?.activeHolds ?? 0) > 0],
    [
      'Failed notifications',
      overview?.failedNotifications ?? 0,
      (overview?.failedNotifications ?? 0) > 0,
    ],
    ['Specialities', overview?.specialisations ?? 0, false],
  ];
  kpiDefs.forEach(([lbl, val, accent]) => {
    const c = document.createElement('div');
    c.className = `sa-health-item ${accent ? 'amber-top' : ''}`;
    const s = document.createElement('span');
    s.className = 'sa-health-label';
    s.textContent = lbl;
    const v = document.createElement('strong');
    v.className = 'sa-health-val';
    animateCountUp(v, val);
    c.append(s, v);
    kpiRow.appendChild(c);
  });
  container.appendChild(kpiRow);

  // Main 2-column grid
  const grid = document.createElement('div');
  grid.className = 'admin-grid';
  grid.style.marginTop = '1.15rem';

  const leftCol = document.createElement('div');
  leftCol.className = 'stack-md';
  const rightCol = document.createElement('div');
  rightCol.className = 'stack-md';

  // --- LEFT 1: Doctor Roster Dense Table ---
  const rosterCard = document.createElement('section');
  rosterCard.className = 'card stack-sm';

  const rTop = document.createElement('div');
  rTop.className = 'list-card-top';
  const rTitle = document.createElement('h2');
  rTitle.textContent = 'Doctor roster';
  const rTools = document.createElement('div');
  rTools.className = 'range-btn-group';
  const rSearch = Object.assign(document.createElement('input'), {
    type: 'search',
    className: 'input',
    placeholder: 'Search doctors',
  });
  rSearch.style.width = '160px';
  rSearch.style.minHeight = '36px';
  rSearch.setAttribute('aria-label', 'Search doctors');

  const rFilter = document.createElement('select');
  rFilter.className = 'input';
  rFilter.style.width = 'auto';
  rFilter.style.minHeight = '36px';
  rFilter.setAttribute('aria-label', 'Filter doctor status');
  [
    ['all', 'All statuses'],
    ['active', 'Active'],
    ['inactive', 'Inactive'],
  ].forEach(([v, l]) => {
    const o = document.createElement('option');
    o.value = v;
    o.textContent = l;
    rFilter.appendChild(o);
  });

  const exportBtn = document.createElement('button');
  exportBtn.type = 'button';
  exportBtn.className = 'range-btn';
  exportBtn.textContent = 'Export CSV';
  exportBtn.addEventListener('click', () =>
    downloadAuthenticatedFile(
      '/admin/doctors?exportFormat=csv',
      'pulsecare-doctor-roster.csv'
    ).catch((e) => showToast(e.message, 'error'))
  );
  const densityBtn = document.createElement('button');
  densityBtn.type = 'button';
  densityBtn.className = 'range-btn';
  densityBtn.textContent = 'Compact';
  densityBtn.addEventListener('click', () => {
    const compact = tableWrap.classList.toggle('compact-table');
    densityBtn.classList.toggle('active', compact);
    tableWrap.querySelectorAll('td, th').forEach((cell) => {
      cell.style.padding = compact ? '0.32rem 0.5rem' : '';
    });
  });
  rTools.append(rSearch, rFilter, densityBtn, exportBtn);
  rTop.append(rTitle, rTools);

  // Bulk actions bar
  const bulkBar = document.createElement('div');
  bulkBar.className = 'reschedule-banner hidden';
  const bulkText = document.createElement('span');
  const bulkBtns = document.createElement('div');
  bulkBtns.className = 'btn-group';
  const bulkDeact = Object.assign(document.createElement('button'), {
    type: 'button',
    className: 'btn btn-secondary btn-sm',
    textContent: 'Deactivate selected',
  });
  const bulkReact = Object.assign(document.createElement('button'), {
    type: 'button',
    className: 'btn btn-primary btn-sm',
    textContent: 'Reactivate selected',
  });
  bulkBtns.append(bulkReact, bulkDeact);
  bulkBar.append(bulkText, bulkBtns);

  const tableWrap = document.createElement('div');
  tableWrap.className = 'dense-table-wrap';
  rosterCard.append(rTop, bulkBar, tableWrap);

  // --- LEFT 2: Add a doctor (compact form) ---
  const provCard = document.createElement('section');
  provCard.className = 'card stack-sm';
  const provTitle = document.createElement('h2');
  provTitle.textContent = 'Add a doctor';
  const provForm = document.createElement('form');
  provForm.className = 'stack-sm';
  const provGrid = document.createElement('div');
  provGrid.className = 'provision-grid provision-grid-compact';

  const mkProv = (lbl, el) => {
    const w = document.createElement('label');
    w.className = 'stack-xs';
    const s = document.createElement('span');
    s.className = 'rx-col-label';
    s.textContent = lbl;
    w.append(s, el);
    return w;
  };
  const pName = Object.assign(document.createElement('input'), {
    className: 'input',
    name: 'name',
    placeholder: 'e.g. Priya Nair',
    required: true,
  });
  const pEmail = Object.assign(document.createElement('input'), {
    className: 'input',
    name: 'email',
    type: 'email',
    placeholder: 'name@clinic.com',
    required: true,
  });
  const pPass = Object.assign(document.createElement('input'), {
    className: 'input',
    name: 'password',
    type: 'password',
    placeholder: 'Min 10 characters',
    required: true,
    minLength: 10,
  });
  const pSpec = document.createElement('select');
  pSpec.className = 'input';
  [
    'Cardiology',
    'General Medicine',
    'Dermatology',
    'Neurology',
    'Pediatrics',
    'Orthopedics',
  ].forEach((sp) => {
    const o = document.createElement('option');
    o.value = sp;
    o.textContent = sp;
    pSpec.appendChild(o);
  });
  const pDur = Object.assign(document.createElement('input'), {
    className: 'input',
    type: 'number',
    min: 10,
    max: 120,
    value: '30',
  });
  const pSpacer = document.createElement('div');
  pSpacer.className = 'provision-spacer';
  pSpacer.setAttribute('aria-hidden', 'true');
  const pHours = Object.assign(document.createElement('input'), {
    className: 'input',
    value: '09:00–17:00',
    placeholder: '09:00-17:00',
  });
  const pBreak = Object.assign(document.createElement('input'), {
    className: 'input',
    value: '13:00–14:00',
    placeholder: '13:00-14:00',
  });
  const submitCell = document.createElement('div');
  submitCell.className = 'provision-submit-cell';
  const createBtn = Object.assign(document.createElement('button'), {
    type: 'submit',
    className: 'btn btn-primary btn-block',
    textContent: 'Create doctor',
  });
  submitCell.appendChild(createBtn);

  provGrid.append(
    mkProv('Full name', pName),
    mkProv('Email', pEmail),
    mkProv('Password', pPass),
    mkProv('Speciality', pSpec),
    mkProv('Slot length (min)', pDur),
    pSpacer,
    mkProv('Working hours', pHours),
    mkProv('Break', pBreak),
    submitCell
  );
  provForm.append(provGrid);
  provCard.append(provTitle, provForm);

  leftCol.append(rosterCard, provCard);

  // --- RIGHT 1: Schedule Leave with Explicit Labels & Inline Preview ---
  const leaveCard = document.createElement('section');
  leaveCard.className = 'card stack-sm';
  const lTitle = document.createElement('h2');
  lTitle.textContent = 'Schedule leave';
  const leaveForm = document.createElement('form');
  leaveForm.className = 'stack-xs';

  const mkLeaveField = (lbl, el) => {
    const w = document.createElement('label');
    w.className = 'stack-xs';
    const s = document.createElement('span');
    s.className = 'rx-col-label';
    s.textContent = lbl;
    w.append(s, el);
    return w;
  };
  const leaveDocSelect = document.createElement('select');
  leaveDocSelect.className = 'input';
  leaveDocSelect.required = true;
  const leaveDate = Object.assign(document.createElement('input'), {
    type: 'date',
    className: 'input',
    required: true,
    value: formatDateOnly(new Date(Date.now() + 86_400_000)),
  });
  const leaveReason = Object.assign(document.createElement('input'), {
    className: 'input',
    placeholder: 'Add a reason',
  });
  const previewBox = document.createElement('div');
  previewBox.className = 'leave-preview-inline ok';
  previewBox.textContent = 'Checking affected appointments...';
  const leaveBtn = Object.assign(document.createElement('button'), {
    type: 'submit',
    className: 'btn btn-primary btn-block',
    textContent: 'Set leave',
  });
  leaveForm.append(
    mkLeaveField('Doctor', leaveDocSelect),
    mkLeaveField('Date', leaveDate),
    mkLeaveField('Reason (optional)', leaveReason),
    previewBox,
    leaveBtn
  );
  leaveCard.append(lTitle, leaveForm);

  // --- RIGHT 2: Combined Leave calendar & Notification queue Card ---
  const opsSideCard = document.createElement('section');
  opsSideCard.className = 'card stack-md';

  const calSec = document.createElement('div');
  calSec.className = 'stack-xs';
  const calTitle = document.createElement('h3');
  calTitle.textContent = 'Leave calendar';
  const calList = document.createElement('div');
  calList.className = 'stack-xs';
  calSec.append(calTitle, calList);

  const dlqSec = document.createElement('div');
  dlqSec.className = 'insights-panel-divider stack-xs';
  const dlqTitle = document.createElement('h3');
  dlqTitle.textContent = 'Notification queue';
  const dlqList = document.createElement('div');
  dlqList.className = 'stack-xs';
  dlqSec.append(dlqTitle, dlqList);

  opsSideCard.append(calSec, dlqSec);

  rightCol.append(leaveCard, opsSideCard);
  grid.append(leftCol, rightCol);
  container.appendChild(grid);

  function syncBulkBar() {
    if (selectedDoctorIds.size === 0) {
      bulkBar.classList.add('hidden');
      return;
    }
    bulkBar.classList.remove('hidden');
    bulkText.textContent = `${selectedDoctorIds.size} doctor(s) selected`;
  }

  async function runBulk(is_active) {
    try {
      const res = await apiFetch('/admin/doctors/bulk-status', {
        method: 'POST',
        body: { doctorIds: Array.from(selectedDoctorIds), is_active },
      });
      selectedDoctorIds.clear();
      syncBulkBar();
      showToast(res.message, 'success');
      await refreshAll();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }
  bulkDeact.addEventListener('click', () => runBulk(false));
  bulkReact.addEventListener('click', () => runBulk(true));

  function renderRosterTable() {
    tableWrap.replaceChildren();
    const q = rSearch.value.trim().toLowerCase();
    const st = rFilter.value;
    const filtered = doctorsCache.filter((d) => {
      if (st === 'active' && !d.is_active) return false;
      if (st === 'inactive' && d.is_active) return false;
      if (!q) return true;
      return (
        d.name.toLowerCase().includes(q) ||
        d.email.toLowerCase().includes(q) ||
        d.specialisation.toLowerCase().includes(q)
      );
    });

    const table = document.createElement('table');
    table.className = 'dense-table';
    const thead = document.createElement('thead');
    const hRow = document.createElement('tr');
    ['', 'Doctor', 'Speciality', 'Appointments', 'Status', 'Actions'].forEach((lbl) => {
      const th = document.createElement('th');
      th.textContent = lbl;
      hRow.appendChild(th);
    });
    thead.appendChild(hRow);
    table.appendChild(thead);

    const tbody = document.createElement('tbody');
    if (!filtered.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 6;
      td.className = 'muted';
      td.textContent = 'No doctors match this filter.';
      tr.appendChild(td);
      tbody.appendChild(tr);
    } else {
      filtered.forEach((doc) => {
        const tr = document.createElement('tr');

        const tdCb = document.createElement('td');
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = selectedDoctorIds.has(doc.id);
        cb.setAttribute('aria-label', `Select ${doc.name}`);
        cb.addEventListener('change', () => {
          if (cb.checked) selectedDoctorIds.add(doc.id);
          else selectedDoctorIds.delete(doc.id);
          syncBulkBar();
        });
        tdCb.appendChild(cb);

        const tdDoc = document.createElement('td');
        const n = document.createElement('strong');
        n.textContent = doc.name;
        const em = document.createElement('div');
        em.className = 'meta-line';
        em.textContent = doc.email;
        tdDoc.append(n, em);

        const tdSpec = document.createElement('td');
        tdSpec.textContent = doc.specialisation;

        const tdAppts = document.createElement('td');
        tdAppts.textContent = String(doc.appointment_count);

        const tdStatus = document.createElement('td');
        const statusInline = document.createElement('span');
        statusInline.className = `roster-status-inline ${doc.is_active ? 'dot-active' : 'dot-inactive'}`;
        const stDot = document.createElement('span');
        stDot.className = 'status-dot-inline';
        stDot.setAttribute('aria-hidden', 'true');
        statusInline.append(stDot, document.createTextNode(doc.is_active ? 'Active' : 'Inactive'));
        tdStatus.appendChild(statusInline);

        const tdAct = document.createElement('td');
        const grp = document.createElement('div');
        grp.className = 'roster-actions-row';
        const editBtn = Object.assign(document.createElement('button'), {
          type: 'button',
          className: 'roster-action-link',
          textContent: 'Edit',
        });
        editBtn.addEventListener('click', () => openEditDoctorDrawer(doc, refreshAll));

        const toggleBtn = Object.assign(document.createElement('button'), {
          type: 'button',
          className: 'roster-action-link',
          textContent: doc.is_active ? 'Deactivate' : 'Reactivate',
        });
        toggleBtn.addEventListener('click', async () => {
          try {
            await apiFetch(`/admin/doctors/${doc.id}/status`, {
              method: 'PATCH',
              body: { is_active: !doc.is_active },
            });
            showToast('Doctor status updated.', 'success');
            refreshAll();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
        grp.append(editBtn, toggleBtn);

        if (doc.appointment_count === 0) {
          const delBtn = Object.assign(document.createElement('button'), {
            type: 'button',
            className: 'roster-action-link danger',
            textContent: 'Delete',
          });
          delBtn.addEventListener('click', async () => {
            const ok = await showTypedDeleteModal(doc);
            if (!ok) return;
            try {
              await apiFetch(`/admin/doctors/${doc.id}`, { method: 'DELETE' });
              logClientActivity(`Deleted doctor ${doc.name}`);
              showToast('Doctor deleted.', 'info');
              refreshAll();
            } catch (err) {
              showToast(err.message, 'error');
            }
          });
          grp.appendChild(delBtn);
        }

        tdAct.appendChild(grp);
        tr.append(tdCb, tdDoc, tdSpec, tdAppts, tdStatus, tdAct);
        tbody.appendChild(tr);
      });
    }
    table.appendChild(tbody);
    tableWrap.appendChild(table);
  }

  async function updateLeavePreview() {
    if (!leaveDocSelect.value || !leaveDate.value) return;
    try {
      const data = await apiFetch(
        `/admin/doctors/${leaveDocSelect.value}/leave-preview?date=${encodeURIComponent(leaveDate.value)}`
      );
      previewBox.replaceChildren();
      const dot = document.createElement('span');
      dot.className = 'status-dot-inline';
      dot.setAttribute('aria-hidden', 'true');
      if (data.affectedCount === 0) {
        previewBox.className = 'leave-preview-inline ok';
        previewBox.append(dot, document.createTextNode('0 appointments affected'));
      } else {
        previewBox.className = 'leave-preview-inline warn';
        previewBox.append(
          dot,
          document.createTextNode(
            `${data.affectedCount} appointment(s) will be cancelled and notified`
          )
        );
      }
    } catch {
      previewBox.textContent = 'Preview unavailable';
    }
  }

  async function loadLeaves() {
    calList.replaceChildren();
    try {
      const { leaves } = await apiFetch('/admin/leaves');
      if (!leaves.length) {
        const p = document.createElement('p');
        p.className = 'muted';
        p.textContent = 'No upcoming leave dates scheduled.';
        calList.appendChild(p);
        return;
      }
      leaves.forEach((l) => {
        const r = document.createElement('div');
        r.className = 'snapshot-row';
        const left = document.createElement('span');
        left.textContent = `${l.date} · ${l.doctorName}`;
        const right = document.createElement('strong');
        right.textContent = l.reason;
        r.append(left, right);
        calList.appendChild(r);
      });
    } catch {
      // ignore
    }
  }

  async function loadFailedNotifications() {
    dlqList.replaceChildren();
    try {
      const data = await apiFetch('/admin/notifications/failed');
      const rows = data.failedNotifications || [];
      if (!rows.length) {
        const queueWrap = document.createElement('div');
        queueWrap.className = 'stack-xs';
        const statusLine = document.createElement('span');
        statusLine.className = 'roster-status-inline dot-active';
        const dot = document.createElement('span');
        dot.className = 'status-dot-inline';
        dot.setAttribute('aria-hidden', 'true');
        statusLine.append(dot, document.createTextNode('Healthy'));
        const txt = document.createElement('p');
        txt.className = 'muted';
        txt.textContent = 'No failed or dead-letter messages.';
        queueWrap.append(statusLine, txt);
        dlqList.appendChild(queueWrap);
        return;
      }
      rows.forEach((n) => {
        const card = document.createElement('div');
        card.className = 'list-card stack-xs';
        const title = document.createElement('strong');
        title.textContent = `${n.type} (${n.status})`;
        const meta = document.createElement('span');
        meta.className = 'meta-line';
        meta.textContent = `${n.user?.email || 'unknown'} · ${formatLocalDateTime(n.created_at)}`;
        const acts = document.createElement('div');
        acts.className = 'btn-group';
        const retryBtn = Object.assign(document.createElement('button'), {
          type: 'button',
          className: 'btn btn-primary btn-sm',
          textContent: 'Retry',
        });
        retryBtn.addEventListener('click', async () => {
          await apiFetch(`/admin/notifications/${n.id}/retry`, { method: 'POST' });
          showToast('Notification queued for retry.', 'success');
          loadFailedNotifications();
        });
        const dimBtn = Object.assign(document.createElement('button'), {
          type: 'button',
          className: 'btn btn-secondary btn-sm',
          textContent: 'Dismiss',
        });
        dimBtn.addEventListener('click', async () => {
          await apiFetch(`/admin/notifications/${n.id}/dismiss`, { method: 'POST' });
          showToast('Notification dismissed.', 'info');
          loadFailedNotifications();
        });
        acts.append(retryBtn, dimBtn);
        card.append(title, meta, acts);
        dlqList.appendChild(card);
      });
    } catch {
      // ignore
    }
  }

  async function refreshAll() {
    const [docsData, ov] = await Promise.all([
      apiFetch('/admin/doctors'),
      apiFetch('/admin/overview'),
    ]);
    doctorsCache = docsData.doctors || [];
    if (callbacks?.onAdminMeta) callbacks.onAdminMeta(ov);

    const prevSel = leaveDocSelect.value;
    leaveDocSelect.replaceChildren();
    doctorsCache.forEach((doc) => {
      const opt = document.createElement('option');
      opt.value = doc.id;
      opt.textContent = `${doc.name} — ${doc.specialisation}`;
      leaveDocSelect.appendChild(opt);
    });
    if (prevSel && doctorsCache.some((d) => d.id === prevSel)) leaveDocSelect.value = prevSel;

    renderRosterTable();
    await Promise.all([updateLeavePreview(), loadLeaves(), loadFailedNotifications()]);
  }

  rSearch.addEventListener('input', renderRosterTable);
  rFilter.addEventListener('change', renderRosterTable);
  leaveDocSelect.addEventListener('change', updateLeavePreview);
  leaveDate.addEventListener('change', updateLeavePreview);

  provForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const [start, end] = pHours.value.split(/[–-]/).map((s) => s.trim());
    const [bs, be] = pBreak.value.split(/[–-]/).map((s) => s.trim());
    setButtonLoading(createBtn, true, 'Creating...');
    try {
      await apiFetch('/admin/doctors', {
        method: 'POST',
        body: {
          name: pName.value.trim(),
          email: pEmail.value.trim(),
          password: pPass.value,
          specialisation: pSpec.value,
          slot_duration_min: Number(pDur.value || 30),
          working_hours: { start: start || '09:00', end: end || '17:00' },
          break_start: bs || null,
          break_end: be || null,
        },
      });
      logClientActivity(`Provisioned doctor ${pName.value.trim()}`);
      provForm.reset();
      pDur.value = '30';
      pHours.value = '09:00–17:00';
      pBreak.value = '13:00–14:00';
      showToast('Doctor account created.', 'success');
      refreshAll();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setButtonLoading(createBtn, false);
    }
  });

  leaveForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    setButtonLoading(leaveBtn, true, 'Applying...');
    try {
      const res = await apiFetch(`/admin/doctors/${leaveDocSelect.value}/leave`, {
        method: 'POST',
        body: { date: leaveDate.value, reason: leaveReason.value.trim() || undefined },
      });
      logClientActivity(`Scheduled doctor leave on ${leaveDate.value}`);
      showToast(res.message, 'success');
      leaveReason.value = '';
      refreshAll();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setButtonLoading(leaveBtn, false);
    }
  });

  await refreshAll();
}
