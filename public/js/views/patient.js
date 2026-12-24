import { apiFetch, downloadAuthenticatedFile } from '../api.js';
import {
  formatDateOnly,
  formatLocalDateTime,
  setButtonLoading,
  showConfirmDialog,
  showToast,
} from '../dom.js';

let activeHold = null;
let holdTimer = null;
let selectedDoctor = null;
let selectedDate = formatDateOnly(new Date(Date.now() + 86_400_000));
let selectedSlot = null;
let doctorsCache = [];

function clearHoldTimer() {
  if (holdTimer) {
    clearInterval(holdTimer);
    holdTimer = null;
  }
}

function updateStepper(step) {
  document.querySelectorAll('#bookingStepper [data-step]').forEach((el) => {
    const n = Number(el.dataset.step);
    el.classList.toggle('active', n === step);
    el.classList.toggle('done', n < step);
    el.setAttribute('aria-current', n === step ? 'step' : 'false');
  });
}

function renderAiBadge(source, status) {
  const badge = document.createElement('span');
  if (status === 'pending') {
    badge.className = 'badge badge-amber';
    badge.textContent = 'Summary generating...';
  } else if (source === 'llm') {
    badge.className = 'badge badge-teal';
    badge.textContent = 'AI-generated · Not medical advice';
  } else if (source === 'rules') {
    badge.className = 'badge badge-slate';
    badge.textContent = 'Rules-based fallback · Not medical advice';
  } else {
    badge.className = 'badge badge-slate';
    badge.textContent = 'Clinician note';
  }
  return badge;
}

export async function renderPatientDashboard(container, publicConfig) {
  clearHoldTimer();
  container.replaceChildren();

  const layout = document.createElement('div');
  layout.className = 'stack-lg';

  // Section 1: Booking Stepper Card
  const bookCard = document.createElement('section');
  bookCard.className = 'card';
  bookCard.setAttribute('aria-labelledby', 'bookTitle');

  const bookHeader = document.createElement('div');
  bookHeader.className = 'card-header';
  const bookHeaderText = document.createElement('div');
  const bookTitle = document.createElement('h2');
  bookTitle.id = 'bookTitle';
  bookTitle.textContent = 'Book an Appointment';
  const bookSub = document.createElement('p');
  bookSub.className = 'muted';
  bookSub.textContent = 'Atomic slot holds prevent double-booking across concurrent requests.';
  bookHeaderText.append(bookTitle, bookSub);
  const clinicTzBadge = document.createElement('span');
  clinicTzBadge.className = 'badge badge-teal';
  clinicTzBadge.id = 'clinicTzBadge';
  clinicTzBadge.textContent = publicConfig?.clinicTimezone || 'Clinic timezone';
  bookHeader.append(bookHeaderText, clinicTzBadge);

  const stepper = document.createElement('ol');
  stepper.id = 'bookingStepper';
  stepper.className = 'stepper';
  ['Doctor', 'Date & Slot', 'Symptoms & Confirm'].forEach((label, idx) => {
    const li = document.createElement('li');
    li.dataset.step = String(idx + 1);
    li.textContent = `${idx + 1}. ${label}`;
    stepper.appendChild(li);
  });

  // Hold banner (shown when active hold exists)
  const holdBanner = document.createElement('div');
  holdBanner.id = 'activeHoldBanner';
  holdBanner.className = 'hold-banner hidden';
  holdBanner.setAttribute('aria-live', 'polite');

  // Filter row
  const filterRow = document.createElement('div');
  filterRow.className = 'form-row';
  const specInput = document.createElement('input');
  specInput.type = 'search';
  specInput.className = 'input';
  specInput.placeholder = 'Filter by specialisation (e.g. Cardiology)';
  specInput.setAttribute('aria-label', 'Filter doctors by specialisation');

  const dateInput = document.createElement('input');
  dateInput.type = 'date';
  dateInput.className = 'input';
  dateInput.min = formatDateOnly(new Date());
  dateInput.value = selectedDate;
  dateInput.setAttribute('aria-label', 'Preferred appointment date');

  const searchBtn = document.createElement('button');
  searchBtn.type = 'button';
  searchBtn.className = 'btn btn-secondary';
  searchBtn.textContent = 'Filter doctors';

  filterRow.append(specInput, dateInput, searchBtn);

  const doctorsGrid = document.createElement('div');
  doctorsGrid.className = 'card-grid';
  doctorsGrid.setAttribute('aria-live', 'polite');

  const slotsArea = document.createElement('div');
  slotsArea.className = 'slots-area';

  const symptomsBox = document.createElement('form');
  symptomsBox.className = 'stack-sm hidden';
  symptomsBox.id = 'confirmHoldForm';
  const symLabel = document.createElement('label');
  symLabel.setAttribute('for', 'symptomsInput');
  symLabel.className = 'label';
  symLabel.textContent = 'Pre-visit symptoms (minimum 5 characters — demo text only, no real PHI)';
  const symTextarea = document.createElement('textarea');
  symTextarea.id = 'symptomsInput';
  symTextarea.className = 'input';
  symTextarea.rows = 3;
  symTextarea.maxLength = 2000;
  symTextarea.required = true;
  symTextarea.placeholder = 'Describe your main symptom, duration, and severity...';

  const symActions = document.createElement('div');
  symActions.className = 'btn-group';
  const confirmBtn = document.createElement('button');
  confirmBtn.type = 'submit';
  confirmBtn.className = 'btn btn-primary';
  confirmBtn.textContent = 'Save symptoms & confirm booking';
  const releaseBtn = document.createElement('button');
  releaseBtn.type = 'button';
  releaseBtn.className = 'btn btn-secondary';
  releaseBtn.textContent = 'Release hold';
  symActions.append(confirmBtn, releaseBtn);
  symptomsBox.append(symLabel, symTextarea, symActions);

  bookCard.append(bookHeader, stepper, holdBanner, filterRow, doctorsGrid, slotsArea, symptomsBox);

  // Section 2: My Appointments + Waitlist
  const apptsCard = document.createElement('section');
  apptsCard.className = 'card';
  const apptsHeader = document.createElement('div');
  apptsHeader.className = 'card-header';
  const apptsTitle = document.createElement('h2');
  apptsTitle.textContent = 'My Appointments';
  const refreshBtn = document.createElement('button');
  refreshBtn.type = 'button';
  refreshBtn.className = 'btn btn-secondary btn-sm';
  refreshBtn.textContent = 'Refresh';
  apptsHeader.append(apptsTitle, refreshBtn);

  const apptsList = document.createElement('div');
  apptsList.className = 'stack-sm';
  apptsCard.append(apptsHeader, apptsList);

  const waitlistCard = document.createElement('section');
  waitlistCard.className = 'card';
  const wlTitle = document.createElement('h2');
  wlTitle.textContent = 'My Waitlist';
  const wlList = document.createElement('div');
  wlList.className = 'stack-sm';
  waitlistCard.append(wlTitle, wlList);

  layout.append(bookCard, apptsCard, waitlistCard);
  container.appendChild(layout);

  updateStepper(1);

  async function loadDoctors() {
    doctorsGrid.textContent = 'Loading doctors...';
    try {
      const q = specInput.value.trim();
      const data = await apiFetch(
        `/patients/doctors${q ? `?specialisation=${encodeURIComponent(q)}` : ''}`
      );
      doctorsCache = data.doctors || [];
      doctorsGrid.replaceChildren();
      if (!doctorsCache.length) {
        const empty = document.createElement('p');
        empty.className = 'muted';
        empty.textContent = 'No active doctors match that specialisation.';
        doctorsGrid.appendChild(empty);
        return;
      }

      for (const doc of doctorsCache) {
        const card = document.createElement('button');
        card.type = 'button';
        card.className = `select-card ${selectedDoctor?.id === doc.id ? 'selected' : ''}`;
        const name = document.createElement('strong');
        name.textContent = doc.name;
        const spec = document.createElement('span');
        spec.className = 'muted';
        spec.textContent = doc.specialisation;
        const meta = document.createElement('span');
        meta.className = 'meta-line';
        const brk =
          doc.break_start && doc.break_end ? ` · Break ${doc.break_start}–${doc.break_end}` : '';
        meta.textContent = `${doc.working_hours?.start || '09:00'}–${doc.working_hours?.end || '17:00'} ${doc.timezone}${brk}`;
        card.append(name, spec, meta);
        card.addEventListener('click', () => {
          selectedDoctor = doc;
          loadDoctors();
          loadSlots();
        });
        doctorsGrid.appendChild(card);
      }
    } catch (err) {
      doctorsGrid.textContent = '';
      showToast(err.message, 'error');
    }
  }

  async function loadSlots() {
    if (!selectedDoctor) return;
    selectedDate = dateInput.value;
    updateStepper(2);
    slotsArea.replaceChildren();

    const heading = document.createElement('h3');
    heading.textContent = `Available slots for ${selectedDoctor.name} on ${selectedDate}`;
    slotsArea.appendChild(heading);

    try {
      const data = await apiFetch(
        `/patients/doctors/${selectedDoctor.id}/slots?date=${encodeURIComponent(selectedDate)}`
      );

      if (data.on_leave || !(data.slots || []).some((s) => s.available)) {
        const msg = document.createElement('p');
        msg.className = 'muted';
        msg.textContent = data.on_leave
          ? `${data.message || 'Doctor is on leave on this date.'}`
          : 'No open slots remain for this date.';
        const wlBtn = document.createElement('button');
        wlBtn.type = 'button';
        wlBtn.className = 'btn btn-secondary btn-sm';
        wlBtn.textContent = 'Join waitlist for this date';
        wlBtn.addEventListener('click', async () => {
          try {
            setButtonLoading(wlBtn, true, 'Joining...');
            const res = await apiFetch(`/patients/doctors/${selectedDoctor.id}/waitlist`, {
              method: 'POST',
              body: { preferred_date: selectedDate },
            });
            showToast(res.message, 'success');
            loadWaitlist();
          } catch (e) {
            showToast(e.message, 'error');
          } finally {
            setButtonLoading(wlBtn, false);
          }
        });
        slotsArea.append(msg, wlBtn);
        return;
      }

      const grid = document.createElement('div');
      grid.className = 'slot-grid';
      for (const s of data.slots) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `slot-btn ${selectedSlot === s.slot_start ? 'selected' : ''}`;
        btn.disabled = !s.available;
        btn.textContent = `${s.local_time} (${s.timezone.split('/').pop()})`;
        btn.addEventListener('click', () => holdSlot(s));
        grid.appendChild(btn);
      }
      slotsArea.appendChild(grid);
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  function startHoldCountdown() {
    clearHoldTimer();
    if (!activeHold) {
      holdBanner.classList.add('hidden');
      symptomsBox.classList.add('hidden');
      return;
    }

    holdBanner.classList.remove('hidden');
    symptomsBox.classList.remove('hidden');
    updateStepper(3);

    const tick = () => {
      if (!activeHold) return;
      const msLeft = new Date(activeHold.expires_at).getTime() - Date.now();
      if (msLeft <= 0) {
        clearHoldTimer();
        activeHold = null;
        holdBanner.classList.add('hidden');
        symptomsBox.classList.add('hidden');
        showToast('Your slot hold expired and was released.', 'warning');
        updateStepper(2);
        loadSlots();
        return;
      }
      const totalSec = Math.ceil(msLeft / 1000);
      const min = Math.floor(totalSec / 60);
      const sec = String(totalSec % 60).padStart(2, '0');
      holdBanner.classList.toggle('hold-urgent', totalSec <= 60);
      holdBanner.textContent = `Slot held for ${min}:${sec} — ${selectedDoctor?.name || ''} at ${formatLocalDateTime(activeHold.slot_start, selectedDoctor?.timezone)}. Complete symptoms below to confirm.`;
    };

    tick();
    holdTimer = setInterval(tick, 1000);
  }

  async function holdSlot(slot) {
    try {
      const res = await apiFetch('/patients/appointments', {
        method: 'POST',
        body: { doctorId: selectedDoctor.id, slotStart: slot.slot_start },
      });
      activeHold = res.appointment;
      selectedSlot = slot.slot_start;
      showToast(res.message, 'success');
      startHoldCountdown();
      loadSlots();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  releaseBtn.addEventListener('click', async () => {
    if (!activeHold) return;
    try {
      await apiFetch(`/patients/appointments/${activeHold.id}/cancel`, { method: 'POST' });
      activeHold = null;
      selectedSlot = null;
      startHoldCountdown();
      showToast('Hold released.', 'info');
      loadSlots();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  symptomsBox.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!activeHold) return;
    const text = symTextarea.value.trim();
    if (text.length < 5) {
      showToast('Please enter at least 5 characters describing your symptoms.', 'warning');
      return;
    }

    setButtonLoading(confirmBtn, true, 'Confirming...');
    try {
      await apiFetch(`/patients/appointments/${activeHold.id}/symptoms`, {
        method: 'POST',
        body: { symptoms: text },
      });
      await apiFetch(`/patients/appointments/${activeHold.id}/confirm`, { method: 'POST' });
      showToast('Appointment confirmed! Pre-visit summary is generating.', 'success');
      activeHold = null;
      selectedSlot = null;
      symTextarea.value = '';
      startHoldCountdown();
      updateStepper(1);
      await Promise.all([loadSlots(), loadAppointments()]);
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setButtonLoading(confirmBtn, false);
    }
  });

  async function loadAppointments() {
    apptsList.textContent = 'Loading appointments...';
    try {
      const data = await apiFetch('/patients/my-appointments');
      const items = data.appointments || [];
      apptsList.replaceChildren();
      if (!items.length) {
        const empty = document.createElement('p');
        empty.className = 'muted';
        empty.textContent = 'No appointments yet. Choose a doctor above to book your first visit.';
        apptsList.appendChild(empty);
        return;
      }

      for (const a of items) {
        const row = document.createElement('article');
        row.className = 'list-card';

        const top = document.createElement('div');
        top.className = 'list-card-top';
        const info = document.createElement('div');
        const title = document.createElement('strong');
        title.textContent = `${a.doctor_name} · ${a.specialisation}`;
        const time = document.createElement('div');
        time.className = 'meta-line';
        time.textContent = `${formatLocalDateTime(a.slot_start, a.timezone)} (${a.timezone})`;
        info.append(title, time);

        const statusBadge = document.createElement('span');
        statusBadge.className = `badge status-${a.status}`;
        statusBadge.textContent = a.status.replace(/_/g, ' ');
        top.append(info, statusBadge);
        row.appendChild(top);

        if (a.symptom_form) {
          const box = document.createElement('div');
          box.className = 'detail-box';
          const hdr = document.createElement('div');
          hdr.className = 'detail-header';
          const lbl = document.createElement('strong');
          lbl.textContent = 'Pre-visit triage';
          hdr.append(lbl, renderAiBadge(a.symptom_form.ai_source, a.symptom_form.ai_status));
          const txt = document.createElement('p');
          txt.textContent = a.symptom_form.ai_summary?.chief_complaint || a.symptom_form.symptoms;
          box.append(hdr, txt);
          row.appendChild(box);
        }

        if (a.visit_note) {
          const box = document.createElement('div');
          box.className = 'detail-box';
          const hdr = document.createElement('div');
          hdr.className = 'detail-header';
          const lbl = document.createElement('strong');
          lbl.textContent = 'Visit summary & prescription';
          hdr.append(lbl, renderAiBadge(a.visit_note.ai_source, a.visit_note.ai_status));
          const txt = document.createElement('p');
          txt.textContent = a.visit_note.ai_patient_summary || a.visit_note.notes;
          box.append(hdr, txt);

          if (Array.isArray(a.visit_note.prescription) && a.visit_note.prescription.length) {
            const ul = document.createElement('ul');
            ul.className = 'compact-list';
            for (const rx of a.visit_note.prescription) {
              const li = document.createElement('li');
              li.textContent = `${rx.medicine} ${rx.dosage} — ${String(rx.frequency).replace(/_/g, ' ')} (${rx.duration})`;
              ul.appendChild(li);
            }
            box.appendChild(ul);
          }
          row.appendChild(box);
        }

        const actions = document.createElement('div');
        actions.className = 'btn-group';
        if (a.status === 'confirmed') {
          const icsBtn = document.createElement('button');
          icsBtn.type = 'button';
          icsBtn.className = 'btn btn-secondary btn-sm';
          icsBtn.textContent = 'Download .ics';
          icsBtn.addEventListener('click', () =>
            downloadAuthenticatedFile(
              `/patients/appointments/${a.id}/calendar.ics`,
              `pulsecare-${a.id.slice(0, 8)}.ics`
            ).catch((e) => showToast(e.message, 'error'))
          );
          actions.appendChild(icsBtn);
        }
        if (a.status === 'confirmed' || a.status === 'held') {
          const cancelBtn = document.createElement('button');
          cancelBtn.type = 'button';
          cancelBtn.className = 'btn btn-danger btn-sm';
          cancelBtn.textContent = 'Cancel';
          cancelBtn.addEventListener('click', async () => {
            const ok = await showConfirmDialog({
              title: 'Cancel appointment?',
              message:
                'This releases your slot immediately and may notify the next person on the waitlist.',
              confirmLabel: 'Cancel appointment',
              danger: true,
            });
            if (!ok) return;
            try {
              await apiFetch(`/patients/appointments/${a.id}/cancel`, { method: 'POST' });
              showToast('Appointment cancelled.', 'info');
              loadAppointments();
              loadSlots();
            } catch (err) {
              showToast(err.message, 'error');
            }
          });
          actions.appendChild(cancelBtn);
        }
        if (a.status === 'completed') {
          const printBtn = document.createElement('button');
          printBtn.type = 'button';
          printBtn.className = 'btn btn-secondary btn-sm';
          printBtn.textContent = 'Print / Save PDF';
          printBtn.addEventListener('click', () => window.print());
          actions.appendChild(printBtn);
        }
        if (actions.childNodes.length) row.appendChild(actions);

        apptsList.appendChild(row);
      }
    } catch (err) {
      apptsList.textContent = '';
      showToast(err.message, 'error');
    }
  }

  async function loadWaitlist() {
    wlList.textContent = 'Loading waitlist...';
    try {
      const data = await apiFetch('/patients/waitlist');
      const entries = data.waitlist || [];
      wlList.replaceChildren();
      if (!entries.length) {
        const empty = document.createElement('p');
        empty.className = 'muted';
        empty.textContent = 'You are not on any waitlists.';
        wlList.appendChild(empty);
        return;
      }
      for (const e of entries) {
        const row = document.createElement('div');
        row.className = 'list-card-top';
        const info = document.createElement('div');
        info.textContent = `${e.doctor_name} (${e.preferred_date}) — ${e.status}`;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'btn btn-secondary btn-sm';
        btn.textContent = 'Leave';
        btn.addEventListener('click', async () => {
          try {
            await apiFetch(`/patients/waitlist/${e.id}`, { method: 'DELETE' });
            showToast('Removed from waitlist.', 'info');
            loadWaitlist();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
        row.append(info, btn);
        wlList.appendChild(row);
      }
    } catch (err) {
      wlList.textContent = '';
      showToast(err.message, 'error');
    }
  }

  searchBtn.addEventListener('click', loadDoctors);
  dateInput.addEventListener('change', loadSlots);
  refreshBtn.addEventListener('click', () => {
    loadAppointments();
    loadWaitlist();
  });

  await Promise.all([loadDoctors(), loadAppointments(), loadWaitlist()]);
}
