import { apiFetch } from '../api.js';
import {
  formatDateOnly,
  formatLocalDateTime,
  setButtonLoading,
  showConfirmDialog,
  showToast,
} from '../dom.js';

export async function renderAdminDashboard(container) {
  container.replaceChildren();
  const stack = document.createElement('div');
  stack.className = 'stack-lg';

  // Provision doctor card
  const createCard = document.createElement('section');
  createCard.className = 'card';
  const createTitle = document.createElement('h2');
  createTitle.textContent = 'Provision Doctor Account';
  const createSub = document.createElement('p');
  createSub.className = 'muted';
  createSub.textContent = 'Self-registration is restricted to patients. Create clinicians here.';
  createCard.append(createTitle, createSub);

  const form = document.createElement('form');
  form.className = 'form-grid';
  const makeInput = (opts) => {
    const el = document.createElement('input');
    el.className = 'input';
    Object.entries(opts).forEach(([k, v]) => {
      if (v === true) el.setAttribute(k, '');
      else if (v !== false && v !== undefined) el.setAttribute(k, String(v));
    });
    return el;
  };
  const submitDocBtn = document.createElement('button');
  submitDocBtn.className = 'btn btn-primary';
  submitDocBtn.type = 'submit';
  submitDocBtn.textContent = 'Create doctor';

  form.append(
    makeInput({
      name: 'name',
      placeholder: 'Full name (e.g. Priya Nair)',
      required: true,
      'aria-label': 'Doctor full name',
    }),
    makeInput({
      name: 'email',
      type: 'email',
      placeholder: 'Email',
      required: true,
      'aria-label': 'Doctor email',
    }),
    makeInput({
      name: 'password',
      type: 'password',
      placeholder: 'Password (min 10 chars, letter+number)',
      required: true,
      minlength: 10,
      'aria-label': 'Temporary password',
    }),
    makeInput({
      name: 'specialisation',
      placeholder: 'Specialisation',
      required: true,
      'aria-label': 'Specialisation',
    }),
    makeInput({
      name: 'slot_duration_min',
      type: 'number',
      min: 10,
      max: 120,
      value: 30,
      placeholder: 'Slot duration (min)',
      'aria-label': 'Slot duration in minutes',
    }),
    makeInput({ name: 'start', type: 'time', value: '09:00', 'aria-label': 'Shift start' }),
    makeInput({ name: 'end', type: 'time', value: '17:00', 'aria-label': 'Shift end' }),
    makeInput({ name: 'break_start', type: 'time', value: '13:00', 'aria-label': 'Break start' }),
    makeInput({ name: 'break_end', type: 'time', value: '14:00', 'aria-label': 'Break end' }),
    submitDocBtn
  );
  createCard.appendChild(form);

  // Roster card
  const rosterCard = document.createElement('section');
  rosterCard.className = 'card stack-sm';
  const rTitle = document.createElement('h2');
  rTitle.textContent = 'Doctor Roster';
  const rosterList = document.createElement('div');
  rosterList.className = 'stack-sm';
  rosterCard.append(rTitle, rosterList);

  // Leave card
  const leaveCard = document.createElement('section');
  leaveCard.className = 'card stack-sm';
  const lTitle = document.createElement('h2');
  lTitle.textContent = 'Schedule Doctor Leave';
  const leaveForm = document.createElement('form');
  leaveForm.className = 'form-row';
  const leaveDocSelect = document.createElement('select');
  leaveDocSelect.className = 'input';
  leaveDocSelect.required = true;
  leaveDocSelect.setAttribute('aria-label', 'Doctor for leave');
  const leaveDate = document.createElement('input');
  leaveDate.type = 'date';
  leaveDate.className = 'input';
  leaveDate.required = true;
  leaveDate.value = formatDateOnly(new Date(Date.now() + 86_400_000));
  const leaveReason = document.createElement('input');
  leaveReason.className = 'input';
  leaveReason.placeholder = 'Reason (optional)';
  const leaveBtn = document.createElement('button');
  leaveBtn.type = 'submit';
  leaveBtn.className = 'btn btn-primary';
  leaveBtn.textContent = 'Set leave & cancel conflicts';
  leaveForm.append(leaveDocSelect, leaveDate, leaveReason, leaveBtn);
  leaveCard.append(lTitle, leaveForm);

  // Dead-letter notifications queue
  const dlqCard = document.createElement('section');
  dlqCard.className = 'card stack-sm';
  const dlqTitle = document.createElement('h2');
  dlqTitle.textContent = 'Failed / Dead-Letter Notifications';
  const dlqList = document.createElement('div');
  dlqList.className = 'stack-sm';
  dlqCard.append(dlqTitle, dlqList);

  stack.append(createCard, rosterCard, leaveCard, dlqCard);
  container.appendChild(stack);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(form);
    const btn = form.querySelector('button[type="submit"]');
    setButtonLoading(btn, true, 'Creating...');
    try {
      await apiFetch('/admin/doctors', {
        method: 'POST',
        body: {
          name: fd.get('name'),
          email: fd.get('email'),
          password: fd.get('password'),
          specialisation: fd.get('specialisation'),
          slot_duration_min: Number(fd.get('slot_duration_min') || 30),
          working_hours: { start: fd.get('start'), end: fd.get('end') },
          break_start: fd.get('break_start') || null,
          break_end: fd.get('break_end') || null,
        },
      });
      form.reset();
      showToast('Doctor account created.', 'success');
      loadDoctors();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setButtonLoading(btn, false);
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
      showToast(res.message, 'success');
      leaveReason.value = '';
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setButtonLoading(leaveBtn, false);
    }
  });

  async function loadDoctors() {
    rosterList.textContent = 'Loading roster...';
    try {
      const data = await apiFetch('/admin/doctors');
      const docs = data.doctors || [];
      rosterList.replaceChildren();
      leaveDocSelect.replaceChildren();

      for (const doc of docs) {
        const opt = document.createElement('option');
        opt.value = doc.id;
        opt.textContent = `${doc.name} — ${doc.specialisation}`;
        leaveDocSelect.appendChild(opt);

        const card = document.createElement('div');
        card.className = 'list-card list-card-top';
        const info = document.createElement('div');
        const name = document.createElement('strong');
        name.textContent = `${doc.name} `;
        const badge = document.createElement('span');
        badge.className = doc.is_active ? 'badge badge-teal' : 'badge badge-slate';
        badge.textContent = doc.is_active ? 'active' : 'inactive';
        name.appendChild(badge);
        const meta = document.createElement('div');
        meta.className = 'meta-line';
        meta.textContent = `${doc.specialisation} · ${doc.email} · ${doc.appointment_count} appt(s)`;
        info.append(name, meta);

        const actions = document.createElement('div');
        actions.className = 'btn-group';
        const toggleBtn = document.createElement('button');
        toggleBtn.type = 'button';
        toggleBtn.className = 'btn btn-secondary btn-sm';
        toggleBtn.textContent = doc.is_active ? 'Deactivate' : 'Reactivate';
        toggleBtn.addEventListener('click', async () => {
          try {
            await apiFetch(`/admin/doctors/${doc.id}/status`, {
              method: 'PATCH',
              body: { is_active: !doc.is_active },
            });
            showToast('Doctor status updated.', 'success');
            loadDoctors();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
        actions.appendChild(toggleBtn);

        if (doc.appointment_count === 0) {
          const delBtn = document.createElement('button');
          delBtn.type = 'button';
          delBtn.className = 'btn btn-danger btn-sm';
          delBtn.textContent = 'Delete';
          delBtn.addEventListener('click', async () => {
            const ok = await showConfirmDialog({
              title: `Delete ${doc.name}?`,
              message:
                'This doctor has zero historical appointments and will be permanently removed.',
              confirmLabel: 'Delete',
              danger: true,
            });
            if (!ok) return;
            try {
              await apiFetch(`/admin/doctors/${doc.id}`, { method: 'DELETE' });
              showToast('Doctor deleted.', 'info');
              loadDoctors();
            } catch (err) {
              showToast(err.message, 'error');
            }
          });
          actions.appendChild(delBtn);
        }

        card.append(info, actions);
        rosterList.appendChild(card);
      }
    } catch (err) {
      rosterList.textContent = '';
      showToast(err.message, 'error');
    }
  }

  async function loadFailedNotifications() {
    dlqList.textContent = 'Loading notifications...';
    try {
      const data = await apiFetch('/admin/notifications/failed');
      const rows = data.failedNotifications || [];
      dlqList.replaceChildren();
      if (!rows.length) {
        const p = document.createElement('p');
        p.className = 'muted';
        p.textContent = 'Queue is healthy — no failed or dead-letter notifications.';
        dlqList.appendChild(p);
        return;
      }
      for (const n of rows) {
        const card = document.createElement('div');
        card.className = 'list-card list-card-top';
        const info = document.createElement('div');
        const title = document.createElement('strong');
        title.textContent = `${n.type} (${n.status}) — ${n.user?.email || 'unknown'}`;
        const meta = document.createElement('div');
        meta.className = 'meta-line';
        meta.textContent = `Retries: ${n.retry_count} · ${n.error_message || 'No error text'} · ${formatLocalDateTime(n.created_at)}`;
        info.append(title, meta);

        const actions = document.createElement('div');
        actions.className = 'btn-group';
        const retryBtn = document.createElement('button');
        retryBtn.type = 'button';
        retryBtn.className = 'btn btn-primary btn-sm';
        retryBtn.textContent = 'Retry';
        retryBtn.addEventListener('click', async () => {
          try {
            await apiFetch(`/admin/notifications/${n.id}/retry`, { method: 'POST' });
            showToast('Notification queued for retry.', 'success');
            loadFailedNotifications();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
        const dismissBtn = document.createElement('button');
        dismissBtn.type = 'button';
        dismissBtn.className = 'btn btn-secondary btn-sm';
        dismissBtn.textContent = 'Dismiss';
        dismissBtn.addEventListener('click', async () => {
          try {
            await apiFetch(`/admin/notifications/${n.id}/dismiss`, { method: 'POST' });
            showToast('Notification dismissed.', 'info');
            loadFailedNotifications();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
        actions.append(retryBtn, dismissBtn);
        card.append(info, actions);
        dlqList.appendChild(card);
      }
    } catch (err) {
      dlqList.textContent = '';
      showToast(err.message, 'error');
    }
  }

  await Promise.all([loadDoctors(), loadFailedNotifications()]);
}
