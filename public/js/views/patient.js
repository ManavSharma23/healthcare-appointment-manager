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
let pendingSlot = null;
let doctorsCache = [];
let appointmentsCache = [];
let waitlistCache = [];
let currentSlots = [];

function clearHoldTimer() {
  if (holdTimer) {
    clearInterval(holdTimer);
    holdTimer = null;
  }
}

function getInitials(name) {
  const clean = String(name || '')
    .replace(/^dr\.?\s+/i, '')
    .trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  if (!parts.length) return 'DR';
  return parts
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');
}

function shortDoctorSurname(name) {
  const clean = String(name || '')
    .replace(/^dr\.?\s+/i, '')
    .trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  return parts.length > 1 ? `Dr. ${parts[parts.length - 1]}` : `Dr. ${clean}`;
}

function firstName(name) {
  return (
    String(name || 'there')
      .trim()
      .split(/\s+/)[0] || 'there'
  );
}

function formatDayLabel(dateStr, timezone) {
  try {
    const dt = new Date(`${dateStr}T12:00:00Z`);
    return new Intl.DateTimeFormat('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(dt);
  } catch {
    return dateStr;
  }
}

function formatHeroTime(iso, timezone) {
  try {
    const dt = new Date(iso);
    const dayPart = new Intl.DateTimeFormat('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(dt);
    const timePart = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(dt);
    return `${dayPart} · ${timePart}`;
  } catch {
    return formatLocalDateTime(iso, timezone);
  }
}

function formatCompactDateTime(iso, timezone) {
  try {
    const dt = new Date(iso);
    const dayPart = new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(dt);
    const timePart = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(dt);
    return `${dayPart}, ${timePart}`;
  } catch {
    return formatLocalDateTime(iso, timezone);
  }
}

function relativeDayTag(iso, timezone) {
  try {
    const now = new Date();
    const target = new Date(iso);
    const fmt = (d) =>
      new Intl.DateTimeFormat('en-CA', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        ...(timezone ? { timeZone: timezone } : {}),
      }).format(d);
    const todayStr = fmt(now);
    const tomorrowStr = fmt(new Date(now.getTime() + 86_400_000));
    const targetStr = fmt(target);
    if (targetStr === todayStr) return 'TODAY';
    if (targetStr === tomorrowStr) return 'TOMORROW';
    return 'UPCOMING';
  } catch {
    return 'UPCOMING';
  }
}

function getTakenKey(medName) {
  const today = formatDateOnly(new Date());
  return `pulsecare_med_taken_${today}_${medName}`;
}

function isMedTakenToday(medName) {
  try {
    return sessionStorage.getItem(getTakenKey(medName)) === '1';
  } catch {
    return false;
  }
}

function setMedTakenToday(medName, taken) {
  try {
    if (taken) sessionStorage.setItem(getTakenKey(medName), '1');
    else sessionStorage.removeItem(getTakenKey(medName));
  } catch {
    // ignore storage limits
  }
}

function parseDaysCount(duration) {
  const m = String(duration || '')
    .toLowerCase()
    .match(/(\d+)\s*(day|week|month)/);
  if (!m) return 14;
  const n = Number(m[1]);
  if (m[2].startsWith('w')) return n * 7;
  if (m[2].startsWith('m')) return n * 30;
  return n;
}

function extractPrescriptions(appointments) {
  const list = [];
  for (const a of appointments) {
    if (a.visit_note && Array.isArray(a.visit_note.prescription)) {
      for (const rx of a.visit_note.prescription) {
        list.push({
          ...rx,
          appointmentId: a.id,
          doctorName: a.doctor_name,
          specialisation: a.specialisation,
          visitDate: a.slot_start,
          timezone: a.timezone,
        });
      }
    }
  }
  return list;
}

function updateSidebarFromData(callbacks) {
  const now = Date.now();
  const upcoming = appointmentsCache.filter(
    (a) => a.status === 'confirmed' && new Date(a.slot_start).getTime() >= now - 3600_000
  );
  if (callbacks?.onCountsUpdate) {
    callbacks.onCountsUpdate({
      upcomingCount: upcoming.length,
      prescriptions: extractPrescriptions(appointmentsCache),
    });
  }
}

export function renderPatientSidebarExtras(container, prescriptions, onRefresh) {
  container.replaceChildren();

  if (prescriptions && prescriptions.length > 0) {
    const med = prescriptions[0];
    const totalDays = Math.max(1, parseDaysCount(med.duration));
    const elapsedDays = Math.min(
      totalDays,
      Math.max(1, Math.floor((Date.now() - new Date(med.visitDate).getTime()) / 86_400_000) + 1)
    );
    const taken = isMedTakenToday(med.medicine);
    const pct = Math.min(100, Math.round((elapsedDays / totalDays) * 100));

    const medCard = document.createElement('div');
    medCard.className = 'sidebar-card';
    const eyebrow = document.createElement('span');
    eyebrow.className = 'sidebar-card-eyebrow';
    eyebrow.textContent = "Today's medication";
    const title = document.createElement('p');
    title.className = 'sidebar-card-title';
    title.textContent = med.medicine;
    const sub = document.createElement('p');
    sub.className = 'sidebar-card-sub';
    sub.textContent = `${med.dosage} · ${String(med.frequency).replace(/_/g, ' ')}`;
    const bar = document.createElement('div');
    bar.className = 'sidebar-progress';
    const fill = document.createElement('div');
    fill.className = 'sidebar-progress-fill';
    fill.style.width = `${pct}%`;
    bar.appendChild(fill);
    const dayLbl = document.createElement('p');
    dayLbl.className = 'sidebar-card-sub';
    dayLbl.textContent = `Day ${elapsedDays} of ${totalDays}`;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = taken ? 'btn btn-ghost-dark btn-sm btn-block' : 'btn btn-mint btn-sm btn-block';
    btn.textContent = taken ? 'Taken today ✓' : 'Mark as taken';
    btn.addEventListener('click', () => {
      const next = !isMedTakenToday(med.medicine);
      setMedTakenToday(med.medicine, next);
      showToast(
        next ? `Marked ${med.medicine} as taken for today.` : `Unmarked ${med.medicine}.`,
        next ? 'success' : 'info',
        2500
      );
      if (onRefresh) onRefresh();
    });

    medCard.append(eyebrow, title, sub, bar, dayLbl, btn);
    container.appendChild(medCard);
  }

  const helpCard = document.createElement('div');
  helpCard.className = 'sidebar-urgent-card';
  const hTitle = document.createElement('strong');
  hTitle.textContent = 'Need urgent help?';
  const hText = document.createElement('p');
  hText.append(document.createTextNode("Don't wait for an appointment. In India, call "));
  const num = document.createElement('span');
  num.className = 'urgent-num';
  num.textContent = '112';
  hText.append(num, document.createTextNode('.'));
  helpCard.append(hTitle, hText);
  container.appendChild(helpCard);
}

function buildGreetingHeader(user, publicConfig, customSubtitle) {
  const row = document.createElement('header');
  row.className = 'greeting-row';

  const left = document.createElement('div');
  const h1 = document.createElement('h1');
  h1.className = 'greeting-title';
  h1.textContent = `Good to see you, ${firstName(user?.name)}`;
  const sub = document.createElement('p');
  sub.className = 'greeting-sub';
  sub.textContent = customSubtitle;
  left.append(h1, sub);

  const pill = document.createElement('span');
  pill.className = 'clinic-pill';
  pill.textContent = `PulseCare Clinical Platform · ${publicConfig?.clinicTimezone || 'Asia/Kolkata'}`;
  row.append(left, pill);
  return row;
}

function buildStepper(activeStep) {
  const ol = document.createElement('ol');
  ol.id = 'bookingStepper';
  ol.className = 'stepper';
  ['Doctor', 'Date & slot', 'Symptoms & confirm'].forEach((label, idx) => {
    const n = idx + 1;
    const li = document.createElement('li');
    li.dataset.step = String(n);
    li.className = n === activeStep ? 'active' : n < activeStep ? 'done' : '';
    li.setAttribute('aria-current', n === activeStep ? 'step' : 'false');
    const num = document.createElement('span');
    num.className = 'step-num';
    num.textContent = String(n);
    li.append(num, document.createTextNode(label));
    ol.appendChild(li);
  });
  return ol;
}

function summaryNoticeText(symptomForm, visitNote) {
  const sources = [symptomForm?.ai_source, visitNote?.ai_source].filter(Boolean);
  if (!sources.length) return null;
  if (sources.every((s) => s === 'rules')) {
    return sources.length > 1
      ? 'Both summaries: rules-based fallback · not medical advice'
      : 'Summary: rules-based fallback · not medical advice';
  }
  if (sources.every((s) => s === 'llm')) {
    return sources.length > 1
      ? 'Both summaries: AI-generated · not medical advice'
      : 'Summary: AI-generated · not medical advice';
  }
  return 'Summaries include automated assistance · not medical advice';
}

function buildNextVisitCard(nextAppt, onCancelled) {
  const card = document.createElement('section');
  card.className = 'next-visit-hero';
  card.setAttribute('aria-label', 'Next upcoming appointment');

  if (!nextAppt) {
    const eye = document.createElement('span');
    eye.className = 'next-visit-eyebrow';
    eye.textContent = 'NEXT VISIT';
    const title = document.createElement('p');
    title.className = 'next-visit-date';
    title.textContent = 'No visit scheduled';
    const sub = document.createElement('p');
    sub.className = 'next-visit-doc';
    sub.textContent = 'Pick a doctor and time slot to book your next consultation.';
    card.append(eye, title, sub);
    return card;
  }

  const top = document.createElement('div');
  top.className = 'list-card-top';
  const eye = document.createElement('span');
  eye.className = 'next-visit-eyebrow';
  eye.textContent = `NEXT VISIT · ${relativeDayTag(nextAppt.slot_start, nextAppt.timezone)}`;
  const badge = document.createElement('span');
  badge.className = 'badge badge-glass';
  badge.textContent = nextAppt.status.toUpperCase();
  top.append(eye, badge);

  const mid = document.createElement('div');
  const dateEl = document.createElement('p');
  dateEl.className = 'next-visit-date';
  dateEl.textContent = formatHeroTime(nextAppt.slot_start, nextAppt.timezone);
  const docEl = document.createElement('p');
  docEl.className = 'next-visit-doc';
  docEl.textContent = `${nextAppt.doctor_name} · ${nextAppt.specialisation}`;
  mid.append(dateEl, docEl);

  const actions = document.createElement('div');
  actions.className = 'next-visit-actions';

  const icsBtn = document.createElement('button');
  icsBtn.type = 'button';
  icsBtn.className = 'btn btn-white btn-sm';
  icsBtn.textContent = 'Add to calendar (.ics)';
  icsBtn.addEventListener('click', () =>
    downloadAuthenticatedFile(
      `/patients/appointments/${nextAppt.id}/calendar.ics`,
      `pulsecare-${nextAppt.id.slice(0, 8)}.ics`
    ).catch((e) => showToast(e.message, 'error'))
  );

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'btn btn-ghost-dark btn-sm';
  cancelBtn.textContent = 'Cancel visit';
  cancelBtn.addEventListener('click', async () => {
    const ok = await showConfirmDialog({
      title: 'Cancel this visit?',
      message: `Cancel your visit with ${nextAppt.doctor_name} on ${formatHeroTime(nextAppt.slot_start, nextAppt.timezone)}?`,
      confirmLabel: 'Cancel visit',
      danger: true,
    });
    if (!ok) return;
    try {
      await apiFetch(`/patients/appointments/${nextAppt.id}/cancel`, { method: 'POST' });
      showToast('Appointment cancelled.', 'info');
      onCancelled();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  actions.append(icsBtn, cancelBtn);
  card.append(top, mid, actions);
  return card;
}

function buildPastVisitCard(pastAppt) {
  const card = document.createElement('section');
  card.className = 'card';

  const top = document.createElement('div');
  top.className = 'list-card-top';
  const title = document.createElement('h3');
  title.textContent = 'Past visit';
  if (!pastAppt) {
    top.appendChild(title);
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = 'Completed visit summaries and prescriptions will appear here.';
    card.append(top, p);
    return card;
  }

  const badge = document.createElement('span');
  badge.className = 'badge badge-teal';
  badge.textContent = 'COMPLETED';
  top.append(title, badge);

  const meta = document.createElement('p');
  meta.className = 'meta-line';
  meta.textContent = `${pastAppt.doctor_name} · ${pastAppt.specialisation} · ${formatCompactDateTime(pastAppt.slot_start, pastAppt.timezone)}`;

  const timeline = document.createElement('div');
  timeline.className = 'timeline';

  if (pastAppt.symptom_form) {
    const item = document.createElement('div');
    item.className = 'timeline-item';
    const dot = document.createElement('span');
    dot.className = 'timeline-dot';
    dot.setAttribute('aria-hidden', 'true');
    const t = document.createElement('p');
    t.className = 'timeline-title';
    t.textContent = 'Pre-visit triage';
    const c = document.createElement('p');
    c.className = 'timeline-copy';
    c.textContent =
      pastAppt.symptom_form.ai_summary?.chief_complaint || pastAppt.symptom_form.symptoms;
    item.append(dot, t, c);
    timeline.appendChild(item);
  }

  if (pastAppt.visit_note) {
    const item = document.createElement('div');
    item.className = 'timeline-item';
    const dot = document.createElement('span');
    dot.className = 'timeline-dot';
    dot.setAttribute('aria-hidden', 'true');
    const t = document.createElement('p');
    t.className = 'timeline-title';
    t.textContent = 'Visit summary & prescription';
    const c = document.createElement('p');
    c.className = 'timeline-copy';
    c.textContent = pastAppt.visit_note.ai_patient_summary || pastAppt.visit_note.notes;
    item.append(dot, t, c);

    if (Array.isArray(pastAppt.visit_note.prescription)) {
      for (const rx of pastAppt.visit_note.prescription.slice(0, 2)) {
        const box = document.createElement('div');
        box.className = 'rx-chip-box';
        const rxName = document.createElement('strong');
        rxName.textContent = `${rx.medicine} ${rx.dosage}`;
        const rxMeta = document.createElement('span');
        const freq = String(rx.frequency || 'daily').replace(/_/g, ' ');
        rxMeta.textContent = `${freq.charAt(0).toUpperCase() + freq.slice(1)} · ${rx.duration}`;
        box.append(rxName, rxMeta);
        item.appendChild(box);
      }
    }
    timeline.appendChild(item);
  }

  card.append(top, meta, timeline);

  const noticeText = summaryNoticeText(pastAppt.symptom_form, pastAppt.visit_note);
  if (noticeText) {
    const notice = document.createElement('div');
    notice.className = 'fallback-notice';
    notice.textContent = noticeText;
    card.appendChild(notice);
  }

  const printBtn = document.createElement('button');
  printBtn.type = 'button';
  printBtn.className = 'btn btn-secondary btn-block';
  printBtn.textContent = 'Print / Save PDF';
  printBtn.addEventListener('click', () => window.print());
  card.appendChild(printBtn);
  return card;
}

function buildWaitlistCard(entries, onLeave) {
  const card = document.createElement('section');
  card.className = 'card stack-sm';
  const h3 = document.createElement('h3');
  h3.textContent = 'My waitlist';
  card.appendChild(h3);

  if (!entries.length) {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = 'You are not on any waitlists.';
    card.appendChild(p);
    return card;
  }

  for (const e of entries) {
    const row = document.createElement('div');
    row.className = 'list-card-top';
    const info = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = e.doctor_name;
    const sub = document.createElement('div');
    sub.className = 'meta-line';
    sub.textContent = `${e.preferred_date} · ${e.status}`;
    info.append(name, sub);

    const leaveBtn = document.createElement('button');
    leaveBtn.type = 'button';
    leaveBtn.className = 'btn btn-secondary btn-sm';
    leaveBtn.textContent = 'Leave';
    leaveBtn.addEventListener('click', () => onLeave(e.id));
    row.append(info, leaveBtn);
    card.appendChild(row);
  }
  return card;
}

async function fetchPatientData() {
  const [apptsData, wlData] = await Promise.all([
    apiFetch('/patients/my-appointments'),
    apiFetch('/patients/waitlist'),
  ]);
  appointmentsCache = apptsData.appointments || [];
  waitlistCache = wlData.waitlist || [];
}

function computeUpcomingSubtitle() {
  const now = Date.now();
  const upcoming = appointmentsCache.filter(
    (a) => a.status === 'confirmed' && new Date(a.slot_start).getTime() >= now - 3600_000
  );
  if (!upcoming.length) return 'No upcoming visits — pick a doctor and slot to book.';
  if (upcoming.length === 1) {
    const tag = relativeDayTag(upcoming[0].slot_start, upcoming[0].timezone).toLowerCase();
    return tag === 'today' || tag === 'tomorrow'
      ? `You have 1 upcoming appointment ${tag}.`
      : `You have 1 upcoming appointment.`;
  }
  return `You have ${upcoming.length} upcoming appointments scheduled.`;
}

export async function renderPatientDashboard(container, publicConfig, user, activeView, callbacks) {
  clearHoldTimer();
  container.replaceChildren();

  try {
    await fetchPatientData();
  } catch (err) {
    showToast(err.message, 'error');
  }
  updateSidebarFromData(callbacks);

  const view = activeView || 'patient';

  if (view === 'patient-appointments') {
    renderAppointmentsView(container, user, publicConfig, callbacks);
    return;
  }
  if (view === 'patient-prescriptions') {
    renderPrescriptionsView(container, user, publicConfig, callbacks);
    return;
  }
  if (view === 'patient-summaries') {
    renderSummariesView(container, user, publicConfig);
    return;
  }
  if (view === 'patient-waitlist') {
    renderWaitlistOnlyView(container, user, publicConfig, callbacks);
    return;
  }

  // Default: Patient Booking Hero Dashboard (exact 2-column layout)
  container.appendChild(buildGreetingHeader(user, publicConfig, computeUpcomingSubtitle()));

  const grid = document.createElement('div');
  grid.className = 'patient-grid';

  // LEFT COLUMN: Book an appointment card
  const bookCard = document.createElement('section');
  bookCard.className = 'card';
  bookCard.setAttribute('aria-labelledby', 'bookTitle');

  const bookTitle = document.createElement('h2');
  bookTitle.id = 'bookTitle';
  bookTitle.textContent = 'Book an appointment';
  const bookSub = document.createElement('p');
  bookSub.className = 'muted';
  bookSub.textContent = 'Your slot is held while you book, so no one else can take it.';

  const stepperWrap = document.createElement('div');
  stepperWrap.appendChild(buildStepper(2));

  const holdBanner = document.createElement('div');
  holdBanner.className = 'hold-banner hidden';
  holdBanner.setAttribute('aria-live', 'polite');

  const filterBar = document.createElement('div');
  filterBar.className = 'filter-bar';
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
  dateInput.setAttribute('aria-label', 'Appointment date');

  const filterBtn = document.createElement('button');
  filterBtn.type = 'button';
  filterBtn.className = 'btn btn-secondary';
  filterBtn.textContent = 'Filter doctors';
  filterBar.append(specInput, dateInput, filterBtn);

  const doctorsGrid = document.createElement('div');
  doctorsGrid.className = 'doctor-grid-2x2';
  doctorsGrid.setAttribute('role', 'radiogroup');
  doctorsGrid.setAttribute('aria-label', 'Choose a doctor');

  const timesSection = document.createElement('div');
  timesSection.className = 'times-section';

  const symptomsForm = document.createElement('form');
  symptomsForm.className = 'stack-sm hidden';
  const symLabel = document.createElement('label');
  symLabel.className = 'label';
  symLabel.setAttribute('for', 'symptomsTextarea');
  symLabel.textContent = 'Pre-visit symptoms (min 5 characters — demo text only, no real PHI)';
  const symTextarea = document.createElement('textarea');
  symTextarea.id = 'symptomsTextarea';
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
  symptomsForm.append(symLabel, symTextarea, symActions);

  bookCard.append(
    bookTitle,
    bookSub,
    stepperWrap,
    holdBanner,
    filterBar,
    doctorsGrid,
    timesSection,
    symptomsForm
  );

  // RIGHT COLUMN: Next visit + Past visit + Waitlist
  const rightCol = document.createElement('div');
  rightCol.className = 'patient-right-col';

  function renderRightCol() {
    rightCol.replaceChildren();
    const now = Date.now();
    const nextAppt = appointmentsCache
      .filter((a) => a.status === 'confirmed' && new Date(a.slot_start).getTime() >= now - 3600_000)
      .sort((a, b) => new Date(a.slot_start).getTime() - new Date(b.slot_start).getTime())[0];
    const pastAppt = appointmentsCache
      .filter((a) => a.status === 'completed')
      .sort((a, b) => new Date(b.slot_start).getTime() - new Date(a.slot_start).getTime())[0];

    rightCol.append(
      buildNextVisitCard(nextAppt, async () => {
        await fetchPatientData();
        updateSidebarFromData(callbacks);
        renderRightCol();
        loadSlots();
      }),
      buildPastVisitCard(pastAppt),
      buildWaitlistCard(waitlistCache, async (id) => {
        try {
          await apiFetch(`/patients/waitlist/${id}`, { method: 'DELETE' });
          showToast('Removed from waitlist.', 'info');
          await fetchPatientData();
          renderRightCol();
        } catch (err) {
          showToast(err.message, 'error');
        }
      })
    );
  }

  function setStep(step) {
    stepperWrap.replaceChildren(buildStepper(step));
  }

  function renderHoldCountdown() {
    clearHoldTimer();
    if (!activeHold) {
      holdBanner.classList.add('hidden');
      symptomsForm.classList.add('hidden');
      return;
    }
    holdBanner.classList.remove('hidden');
    symptomsForm.classList.remove('hidden');
    setStep(3);

    const tick = () => {
      if (!activeHold) return;
      const msLeft = new Date(activeHold.expires_at).getTime() - Date.now();
      if (msLeft <= 0) {
        clearHoldTimer();
        activeHold = null;
        holdBanner.classList.add('hidden');
        symptomsForm.classList.add('hidden');
        showToast('Your slot hold expired and was released.', 'warning');
        setStep(2);
        loadSlots();
        return;
      }
      const totalSec = Math.ceil(msLeft / 1000);
      const m = Math.floor(totalSec / 60);
      const s = String(totalSec % 60).padStart(2, '0');
      holdBanner.classList.toggle('hold-urgent', totalSec <= 60);
      holdBanner.textContent = `Slot held for ${m}:${s} — ${selectedDoctor?.name || ''} at ${formatHeroTime(activeHold.slot_start, selectedDoctor?.timezone)}. Complete symptoms below to confirm.`;
    };

    tick();
    holdTimer = setInterval(tick, 1000);
  }

  function renderDoctors() {
    doctorsGrid.replaceChildren();
    if (!doctorsCache.length) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'No active doctors match that specialisation.';
      doctorsGrid.appendChild(empty);
      return;
    }

    doctorsCache.forEach((doc, idx) => {
      const isSelected = selectedDoctor?.id === doc.id;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `doc-card ${isSelected ? 'selected' : ''}`;
      card.setAttribute('role', 'radio');
      card.setAttribute('aria-checked', String(isSelected));

      const left = document.createElement('div');
      left.className = 'doc-card-left';
      const avatar = document.createElement('span');
      avatar.className = `avatar-square tone-${idx % 4}`;
      avatar.setAttribute('aria-hidden', 'true');
      avatar.textContent = getInitials(doc.name);

      const info = document.createElement('div');
      info.className = 'doc-card-info';
      const name = document.createElement('strong');
      name.textContent = doc.name;
      const spec = document.createElement('span');
      spec.className = 'doc-card-spec';
      spec.textContent = doc.specialisation;
      const hours = document.createElement('span');
      hours.className = 'doc-card-hours';
      const brk =
        doc.break_start && doc.break_end ? ` · Break ${doc.break_start}–${doc.break_end}` : '';
      hours.textContent = `${doc.working_hours?.start || '09:00'}–${doc.working_hours?.end || '17:00'}${brk}`;
      info.append(name, spec, hours);
      left.append(avatar, info);

      const radio = document.createElement('span');
      radio.className = 'radio-dot';
      radio.setAttribute('aria-hidden', 'true');

      card.append(left, radio);
      card.addEventListener('click', () => {
        selectedDoctor = doc;
        pendingSlot = null;
        renderDoctors();
        loadSlots();
      });
      doctorsGrid.appendChild(card);
    });
  }

  function renderSlots() {
    timesSection.replaceChildren();
    if (!selectedDoctor) return;

    const header = document.createElement('div');
    header.className = 'times-header';
    const h3 = document.createElement('h3');
    h3.textContent = `Available times · ${formatDayLabel(selectedDate, selectedDoctor.timezone)}`;
    const docRight = document.createElement('span');
    docRight.className = 'meta-line';
    docRight.textContent = selectedDoctor.name;
    header.append(h3, docRight);
    timesSection.appendChild(header);

    const availableOnes = currentSlots.filter((s) => s.available);
    if (!availableOnes.length) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'No open slots remain for this date.';
      const wlBtn = document.createElement('button');
      wlBtn.type = 'button';
      wlBtn.className = 'btn btn-secondary btn-sm';
      wlBtn.textContent = 'Join waitlist for this date';
      wlBtn.addEventListener('click', async () => {
        setButtonLoading(wlBtn, true, 'Joining...');
        try {
          const res = await apiFetch(`/patients/doctors/${selectedDoctor.id}/waitlist`, {
            method: 'POST',
            body: { preferred_date: selectedDate },
          });
          showToast(res.message, 'success');
          await fetchPatientData();
          renderRightCol();
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          setButtonLoading(wlBtn, false);
        }
      });
      timesSection.append(empty, wlBtn);
      return;
    }

    const slotGrid = document.createElement('div');
    slotGrid.className = 'slot-grid';
    // Show first 12 slots cleanly in compact rows (keeps booking card tight like mockup)
    for (const s of currentSlots) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isSelected = pendingSlot?.slot_start === s.slot_start;
      btn.className = `slot-btn ${isSelected ? 'selected' : ''}`;
      btn.disabled = !s.available;
      btn.textContent = s.local_time;
      btn.title = `${s.local_time} (${s.timezone})`;
      btn.addEventListener('click', () => {
        pendingSlot = s;
        renderSlots();
      });
      slotGrid.appendChild(btn);
    }
    timesSection.appendChild(slotGrid);

    if (!activeHold) {
      const footer = document.createElement('div');
      footer.className = 'booking-footer';
      const selText = document.createElement('span');
      selText.className = 'meta-line';
      if (pendingSlot) {
        selText.append(document.createTextNode('Selected: '));
        const strong = document.createElement('strong');
        strong.style.color = 'var(--text)';
        strong.textContent = `${pendingSlot.local_time} with ${shortDoctorSurname(selectedDoctor.name)}`;
        selText.appendChild(strong);
      } else {
        selText.textContent = 'Select a time slot to continue.';
      }

      const contBtn = document.createElement('button');
      contBtn.type = 'button';
      contBtn.className = 'btn btn-primary';
      contBtn.disabled = !pendingSlot;
      contBtn.textContent = 'Continue to symptoms →';
      contBtn.addEventListener('click', async () => {
        if (!pendingSlot) return;
        setButtonLoading(contBtn, true, 'Holding slot...');
        try {
          const res = await apiFetch('/patients/appointments', {
            method: 'POST',
            body: { doctorId: selectedDoctor.id, slotStart: pendingSlot.slot_start },
          });
          activeHold = res.appointment;
          showToast(res.message, 'success');
          renderHoldCountdown();
          await loadSlots();
          symTextarea.focus();
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          setButtonLoading(contBtn, false);
        }
      });

      footer.append(selText, contBtn);
      timesSection.appendChild(footer);
    }
  }

  async function loadDoctors() {
    doctorsGrid.textContent = 'Loading doctors...';
    try {
      const q = specInput.value.trim();
      const data = await apiFetch(
        `/patients/doctors${q ? `?specialisation=${encodeURIComponent(q)}` : ''}`
      );
      doctorsCache = data.doctors || [];
      if (!selectedDoctor || !doctorsCache.some((d) => d.id === selectedDoctor.id)) {
        selectedDoctor = doctorsCache[0] || null;
      }
      renderDoctors();
      await loadSlots();
    } catch (err) {
      doctorsGrid.textContent = '';
      showToast(err.message, 'error');
    }
  }

  async function loadSlots() {
    if (!selectedDoctor) {
      timesSection.replaceChildren();
      return;
    }
    selectedDate = dateInput.value;
    try {
      const data = await apiFetch(
        `/patients/doctors/${selectedDoctor.id}/slots?date=${encodeURIComponent(selectedDate)}`
      );
      currentSlots = data.on_leave ? [] : data.slots || [];
      if (
        !pendingSlot ||
        !currentSlots.some((s) => s.slot_start === pendingSlot.slot_start && s.available)
      ) {
        pendingSlot = currentSlots.find((s) => s.available) || null;
      }
      renderSlots();
    } catch (err) {
      showToast(err.message, 'error');
    }
  }

  releaseBtn.addEventListener('click', async () => {
    if (!activeHold) return;
    try {
      await apiFetch(`/patients/appointments/${activeHold.id}/cancel`, { method: 'POST' });
      activeHold = null;
      renderHoldCountdown();
      setStep(2);
      showToast('Hold released.', 'info');
      await loadSlots();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  symptomsForm.addEventListener('submit', async (e) => {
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
      showToast('Appointment confirmed!', 'success');
      activeHold = null;
      symTextarea.value = '';
      renderHoldCountdown();
      setStep(2);
      await fetchPatientData();
      updateSidebarFromData(callbacks);
      renderRightCol();
      await loadSlots();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setButtonLoading(confirmBtn, false);
    }
  });

  filterBtn.addEventListener('click', loadDoctors);
  dateInput.addEventListener('change', () => {
    pendingSlot = null;
    loadSlots();
  });

  grid.append(bookCard, rightCol);
  container.appendChild(grid);

  renderRightCol();
  await loadDoctors();
}

function renderAppointmentsView(container, user, publicConfig, callbacks) {
  container.appendChild(buildGreetingHeader(user, publicConfig, 'All upcoming and past visits.'));
  const card = document.createElement('section');
  card.className = 'card stack-md';

  const filterRow = document.createElement('div');
  filterRow.className = 'pill-filter-row';
  let activeFilter = 'all';
  const list = document.createElement('div');
  list.className = 'stack-sm';

  const renderList = () => {
    list.replaceChildren();
    const filtered = appointmentsCache.filter((a) => {
      if (activeFilter === 'upcoming') return a.status === 'confirmed' || a.status === 'held';
      if (activeFilter === 'completed') return a.status === 'completed';
      if (activeFilter === 'cancelled') return a.status === 'cancelled';
      return true;
    });

    if (!filtered.length) {
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = 'No appointments match this filter.';
      list.appendChild(p);
      return;
    }

    for (const a of filtered) {
      const row = document.createElement('article');
      row.className = 'list-card stack-xs';
      const top = document.createElement('div');
      top.className = 'list-card-top';
      const info = document.createElement('div');
      const name = document.createElement('strong');
      name.textContent = `${a.doctor_name} · ${a.specialisation}`;
      const time = document.createElement('div');
      time.className = 'meta-line';
      time.textContent = `${formatHeroTime(a.slot_start, a.timezone)} (${a.timezone})`;
      info.append(name, time);

      const badge = document.createElement('span');
      badge.className = `badge status-${a.status}`;
      badge.textContent = a.status.replace(/_/g, ' ');
      top.append(info, badge);
      row.appendChild(top);

      const actions = document.createElement('div');
      actions.className = 'btn-group';
      if (a.status === 'confirmed') {
        const icsBtn = document.createElement('button');
        icsBtn.type = 'button';
        icsBtn.className = 'btn btn-secondary btn-sm';
        icsBtn.textContent = 'Add to calendar (.ics)';
        icsBtn.addEventListener('click', () =>
          downloadAuthenticatedFile(
            `/patients/appointments/${a.id}/calendar.ics`,
            `pulsecare-${a.id.slice(0, 8)}.ics`
          ).catch((e) => showToast(e.message, 'error'))
        );
        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'btn btn-danger btn-sm';
        cancelBtn.textContent = 'Cancel visit';
        cancelBtn.addEventListener('click', async () => {
          const ok = await showConfirmDialog({
            title: 'Cancel appointment?',
            message: 'This releases your slot immediately.',
            confirmLabel: 'Cancel visit',
            danger: true,
          });
          if (!ok) return;
          try {
            await apiFetch(`/patients/appointments/${a.id}/cancel`, { method: 'POST' });
            showToast('Appointment cancelled.', 'info');
            await fetchPatientData();
            updateSidebarFromData(callbacks);
            renderList();
          } catch (err) {
            showToast(err.message, 'error');
          }
        });
        actions.append(icsBtn, cancelBtn);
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
      list.appendChild(row);
    }
  };

  [
    ['all', 'All'],
    ['upcoming', 'Upcoming'],
    ['completed', 'Completed'],
    ['cancelled', 'Cancelled'],
  ].forEach(([val, lbl]) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `pill-filter ${activeFilter === val ? 'active' : ''}`;
    btn.textContent = lbl;
    btn.addEventListener('click', () => {
      activeFilter = val;
      filterRow
        .querySelectorAll('.pill-filter')
        .forEach((b) => b.classList.toggle('active', b === btn));
      renderList();
    });
    filterRow.appendChild(btn);
  });

  renderList();
  card.append(filterRow, list);
  container.appendChild(card);
}

function renderPrescriptionsView(container, user, publicConfig, callbacks) {
  container.appendChild(
    buildGreetingHeader(user, publicConfig, 'Your prescribed medications and daily tracking.')
  );
  const rxList = extractPrescriptions(appointmentsCache);
  const card = document.createElement('section');
  card.className = 'card stack-sm';

  if (!rxList.length) {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = 'No prescriptions have been recorded yet.';
    card.appendChild(p);
    container.appendChild(card);
    return;
  }

  for (const rx of rxList) {
    const taken = isMedTakenToday(rx.medicine);
    const row = document.createElement('article');
    row.className = 'list-card list-card-top';
    const info = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = `${rx.medicine} ${rx.dosage}`;
    const meta = document.createElement('div');
    meta.className = 'meta-line';
    meta.textContent = `${String(rx.frequency).replace(/_/g, ' ')} · ${rx.duration} · Prescribed by ${rx.doctorName}`;
    info.append(title, meta);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = taken ? 'btn btn-secondary btn-sm' : 'btn btn-primary btn-sm';
    btn.textContent = taken ? 'Taken today ✓' : 'Mark as taken';
    btn.addEventListener('click', () => {
      const next = !isMedTakenToday(rx.medicine);
      setMedTakenToday(rx.medicine, next);
      updateSidebarFromData(callbacks);
      renderPrescriptionsView(container, user, publicConfig, callbacks);
    });
    row.append(info, btn);
    card.appendChild(row);
  }
  container.appendChild(card);
}

function renderSummariesView(container, user, publicConfig) {
  container.appendChild(
    buildGreetingHeader(user, publicConfig, 'Completed consultation summaries and triage notes.')
  );
  const completed = appointmentsCache.filter((a) => a.status === 'completed');
  const stack = document.createElement('div');
  stack.className = 'stack-md';
  if (!completed.length) {
    const card = document.createElement('section');
    card.className = 'card';
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = 'No completed visit summaries yet.';
    card.appendChild(p);
    stack.appendChild(card);
  } else {
    completed.forEach((a) => stack.appendChild(buildPastVisitCard(a)));
  }
  container.appendChild(stack);
}

function renderWaitlistOnlyView(container, user, publicConfig, callbacks) {
  container.appendChild(
    buildGreetingHeader(user, publicConfig, 'Track dates where you are waiting for an opening.')
  );
  container.appendChild(
    buildWaitlistCard(waitlistCache, async (id) => {
      try {
        await apiFetch(`/patients/waitlist/${id}`, { method: 'DELETE' });
        showToast('Removed from waitlist.', 'info');
        await fetchPatientData();
        updateSidebarFromData(callbacks);
        renderWaitlistOnlyView(container, user, publicConfig, callbacks);
      } catch (err) {
        showToast(err.message, 'error');
      }
    })
  );
}
