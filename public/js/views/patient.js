import { apiFetch, downloadAuthenticatedFile } from '../api.js';
import {
  createSkeletonList,
  formatDateOnly,
  formatLocalDateTime,
  logClientActivity,
  setButtonLoading,
  setFieldError,
  showConfirmDialog,
  showToast,
} from '../dom.js';

let activeHold = null;
let holdTimer = null;
let holdTotalMs = 5 * 60_000;
let selectedDoctor = null;
let selectedDate = formatDateOnly(new Date(Date.now() + 86_400_000));
let pendingSlot = null;
let reschedulingAppt = null;
let doctorsCache = [];
let nextSlotByDoctor = new Map();
let appointmentsCache = [];
let waitlistCache = [];
let currentSlots = [];
let lastConfirmedAppt = null;

const SYMPTOM_CHIPS = [
  'Headache',
  'Fever',
  'Cough',
  'Chest pain',
  'Fatigue',
  'Rash',
  'Stomach pain',
  'Routine checkup',
];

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
  return parts.length
    ? parts
        .slice(0, 2)
        .map((p) => p[0].toUpperCase())
        .join('')
    : 'DR';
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
    const d = new Intl.DateTimeFormat('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(dt);
    const t = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(dt);
    return `${d} · ${t}`;
  } catch {
    return formatLocalDateTime(iso, timezone);
  }
}

function formatCompactDateTime(iso, timezone) {
  try {
    const dt = new Date(iso);
    const d = new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      month: 'short',
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(dt);
    const t = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(dt);
    return `${d}, ${t}`;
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
    if (fmt(target) === fmt(now)) return 'TODAY';
    if (fmt(target) === fmt(new Date(now.getTime() + 86_400_000))) return 'TOMORROW';
    return 'UPCOMING';
  } catch {
    return 'UPCOMING';
  }
}

function getTakenKey(medName) {
  return `pulsecare_med_taken_${formatDateOnly(new Date())}_${medName}`;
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
    // ignore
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

function buildSuccessCheckmarkSvg() {
  const wrap = document.createElement('div');
  wrap.className = 'confetti-ring';
  const parser = new DOMParser();
  const doc = parser.parseFromString(
    '<svg class="checkmark-svg" viewBox="0 0 64 64" aria-hidden="true"><circle class="checkmark-circle" cx="32" cy="32" r="28"/><path class="checkmark-path" d="M20 33l8 8 16-17"/></svg>',
    'image/svg+xml'
  );
  wrap.appendChild(doc.documentElement);
  return wrap;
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
    sub.textContent = `${med.dosage} · ${String(med.frequency).replace(/_/g, ' ')} · Day ${elapsedDays} of ${totalDays}`;
    const bar = document.createElement('div');
    bar.className = 'sidebar-progress';
    const fill = document.createElement('div');
    fill.className = 'sidebar-progress-fill';
    fill.style.width = `${pct}%`;
    bar.appendChild(fill);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = taken ? 'btn btn-ghost-dark btn-sm btn-block' : 'btn btn-mint btn-sm btn-block';
    btn.textContent = taken ? 'Taken today ✓' : 'Mark as taken';
    btn.addEventListener('click', () => {
      const prev = isMedTakenToday(med.medicine);
      const next = !prev;
      setMedTakenToday(med.medicine, next);
      logClientActivity(next ? `Marked ${med.medicine} taken` : `Unmarked ${med.medicine}`);
      showToast(
        next ? `Marked ${med.medicine} as taken for today.` : `Unmarked ${med.medicine}.`,
        next ? 'success' : 'info',
        5000,
        {
          onUndo: () => {
            setMedTakenToday(med.medicine, prev);
            if (onRefresh) onRefresh();
          },
        }
      );
      if (onRefresh) onRefresh();
    });

    medCard.append(eyebrow, title, sub, bar, btn);
    container.appendChild(medCard);
  }

  const helpCard = document.createElement('div');
  helpCard.className = 'sidebar-urgent-card';
  const phoneIcon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  phoneIcon.setAttribute('width', '17');
  phoneIcon.setAttribute('height', '17');
  phoneIcon.setAttribute('viewBox', '0 0 24 24');
  phoneIcon.setAttribute('fill', 'none');
  phoneIcon.setAttribute('stroke', 'currentColor');
  phoneIcon.setAttribute('stroke-width', '1.9');
  phoneIcon.setAttribute('stroke-linecap', 'round');
  phoneIcon.setAttribute('stroke-linejoin', 'round');
  phoneIcon.setAttribute('class', 'sidebar-urgent-icon');
  phoneIcon.setAttribute('aria-hidden', 'true');
  const phonePath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  phonePath.setAttribute(
    'd',
    'M22 16.92v3a2 2 0 0 1-2.18 2 19.79 19.79 0 0 1-8.63-3.07 19.5 19.5 0 0 1-6-6 19.79 19.79 0 0 1-3.07-8.67A2 2 0 0 1 4.11 2h3a2 2 0 0 1 2 1.72c.12.96.36 1.9.7 2.81a2 2 0 0 1-.45 2.11L8.09 9.91a16 16 0 0 0 6 6l1.27-1.27a2 2 0 0 1 2.11-.45c.91.34 1.85.58 2.81.7A2 2 0 0 1 22 16.92z'
  );
  phoneIcon.appendChild(phonePath);

  const helpBody = document.createElement('div');
  helpBody.className = 'sidebar-urgent-body';
  const hTitle = document.createElement('strong');
  hTitle.textContent = 'Need urgent help?';
  const hText = document.createElement('p');
  hText.append(document.createTextNode("Don't wait for an appointment. In India, call "));
  const num = document.createElement('span');
  num.className = 'urgent-num';
  num.textContent = '112';
  hText.append(num, document.createTextNode('.'));
  helpBody.append(hTitle, hText);
  helpCard.append(phoneIcon, helpBody);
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

function buildNextVisitCard(nextAppt, { onCancelled, onReschedule }) {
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
  icsBtn.addEventListener('click', () => {
    logClientActivity('Downloaded calendar invite (.ics)');
    downloadAuthenticatedFile(
      `/patients/appointments/${nextAppt.id}/calendar.ics`,
      `pulsecare-${nextAppt.id.slice(0, 8)}.ics`
    ).catch((e) => showToast(e.message, 'error'));
  });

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
      logClientActivity(`Cancelled visit with ${nextAppt.doctor_name}`);
      showToast('Appointment cancelled.', 'info');
      onCancelled();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  actions.append(icsBtn, cancelBtn);

  const reschBtn = document.createElement('button');
  reschBtn.type = 'button';
  reschBtn.className = 'btn btn-ghost-dark btn-sm btn-block';
  reschBtn.textContent = 'Reschedule without cancelling first';
  reschBtn.addEventListener('click', () => onReschedule(nextAppt));

  card.append(top, mid, actions, reschBtn);
  return card;
}

function buildPastVisitCard(pastAppt, startCollapsed = false) {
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
  badge.className = 'badge status-completed';
  badge.textContent = 'COMPLETED';
  top.append(title, badge);

  const meta = document.createElement('p');
  meta.className = 'meta-line';
  meta.textContent = `${pastAppt.doctor_name} · ${pastAppt.specialisation} · ${formatCompactDateTime(pastAppt.slot_start, pastAppt.timezone)}`;

  const detailsWrap = document.createElement('div');
  detailsWrap.className = startCollapsed ? 'hidden' : '';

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
  detailsWrap.appendChild(timeline);

  const noticeText = summaryNoticeText(pastAppt.symptom_form, pastAppt.visit_note);
  if (noticeText) {
    const notice = document.createElement('div');
    notice.className = 'fallback-notice';
    notice.textContent = noticeText;
    detailsWrap.appendChild(notice);
  }

  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'expand-btn';
  toggleBtn.style.marginTop = '0.45rem';
  toggleBtn.setAttribute('aria-expanded', String(!startCollapsed));
  toggleBtn.textContent = startCollapsed ? 'Show details ▾' : 'Hide details ▴';
  toggleBtn.addEventListener('click', () => {
    const hidden = detailsWrap.classList.toggle('hidden');
    toggleBtn.setAttribute('aria-expanded', String(!hidden));
    toggleBtn.textContent = hidden ? 'Show details ▾' : 'Hide details ▴';
  });

  const printBtn = document.createElement('button');
  printBtn.type = 'button';
  printBtn.className = 'btn btn-secondary btn-block';
  printBtn.style.marginTop = '0.65rem';
  printBtn.textContent = 'Print / Save PDF';
  printBtn.addEventListener('click', () => window.print());

  // Visit rating (1-5 stars)
  const rateWrap = document.createElement('div');
  rateWrap.className = 'list-card-top';
  rateWrap.style.marginTop = '0.65rem';
  const rateLbl = document.createElement('span');
  rateLbl.className = 'meta-line';
  rateLbl.textContent = pastAppt.rating ? `Your rating: ${pastAppt.rating}/5` : 'Rate this visit:';
  const stars = document.createElement('div');
  stars.className = 'star-row';
  for (let s = 1; s <= 5; s++) {
    const sb = document.createElement('button');
    sb.type = 'button';
    sb.className = `star-btn ${(pastAppt.rating || 0) >= s ? 'active' : ''}`;
    sb.textContent = '★';
    sb.setAttribute('aria-label', `Rate ${s} out of 5`);
    sb.addEventListener('click', async () => {
      try {
        await apiFetch(`/patients/appointments/${pastAppt.id}/feedback`, {
          method: 'POST',
          body: { rating: s },
        });
        pastAppt.rating = s;
        rateLbl.textContent = `Your rating: ${s}/5`;
        stars
          .querySelectorAll('.star-btn')
          .forEach((b, idx) => b.classList.toggle('active', idx < s));
        showToast('Thank you for rating your visit!', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
    stars.appendChild(sb);
  }
  rateWrap.append(rateLbl, stars);

  card.append(top, meta, toggleBtn, detailsWrap, rateWrap, printBtn);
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
      : 'You have 1 upcoming appointment.';
  }
  return `You have ${upcoming.length} upcoming appointments scheduled.`;
}

export async function renderPatientDashboard(container, publicConfig, user, activeView, callbacks) {
  clearHoldTimer();
  container.replaceChildren(createSkeletonList(3));

  try {
    await fetchPatientData();
  } catch (err) {
    showToast(err.message, 'error');
  }
  container.replaceChildren();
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

  container.appendChild(buildGreetingHeader(user, publicConfig, computeUpcomingSubtitle()));

  const grid = document.createElement('div');
  grid.className = 'patient-grid';

  const bookCard = document.createElement('section');
  bookCard.className = 'card';
  bookCard.setAttribute('aria-labelledby', 'bookTitle');

  const bookTitle = document.createElement('h2');
  bookTitle.id = 'bookTitle';
  bookTitle.textContent = 'Book an appointment';
  const bookSub = document.createElement('p');
  bookSub.className = 'muted';
  bookSub.textContent = 'Your slot is held while you book, so no one else can take it.';

  const reschBanner = document.createElement('div');
  reschBanner.className = 'reschedule-banner hidden';

  const stepperWrap = document.createElement('div');
  stepperWrap.appendChild(buildStepper(2));

  const holdBanner = document.createElement('div');
  holdBanner.className = 'hold-banner hidden';
  holdBanner.setAttribute('aria-live', 'polite');

  const successWrap = document.createElement('div');
  successWrap.className = 'hidden';

  const bookingContent = document.createElement('div');
  bookingContent.className = 'slide-in-right';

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
  symptomsForm.className = 'stack-sm hidden slide-in-right';
  symptomsForm.noValidate = true;

  const chipTitle = document.createElement('span');
  chipTitle.className = 'label';
  chipTitle.textContent = 'Quick symptom tags (optional)';
  const chipRow = document.createElement('div');
  chipRow.className = 'chip-row';

  const symTextarea = document.createElement('textarea');
  symTextarea.id = 'symptomsTextarea';
  symTextarea.className = 'input';
  symTextarea.rows = 3;
  symTextarea.maxLength = 2000;
  symTextarea.placeholder = 'Describe your main symptom, duration, and severity...';

  const symError = document.createElement('p');
  symError.className = 'field-error hidden';

  const selectedChips = new Set();
  SYMPTOM_CHIPS.forEach((chipText) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'symptom-chip';
    chip.textContent = chipText;
    chip.setAttribute('aria-pressed', 'false');
    chip.addEventListener('click', () => {
      if (selectedChips.has(chipText)) {
        selectedChips.delete(chipText);
        chip.classList.remove('active');
        chip.setAttribute('aria-pressed', 'false');
      } else {
        selectedChips.add(chipText);
        chip.classList.add('active');
        chip.setAttribute('aria-pressed', 'true');
        if (!symTextarea.value.toLowerCase().includes(chipText.toLowerCase())) {
          symTextarea.value = symTextarea.value.trim()
            ? `${symTextarea.value.trim()}, ${chipText}`
            : chipText;
        }
      }
      setFieldError(symTextarea, symError, '');
    });
    chipRow.appendChild(chip);
  });

  const symLabel = document.createElement('label');
  symLabel.className = 'label';
  symLabel.setAttribute('for', 'symptomsTextarea');
  symLabel.textContent = 'Pre-visit symptoms (min 5 characters — demo text only, no real PHI)';

  const symActions = document.createElement('div');
  symActions.className = 'btn-group';
  const confirmBtn = document.createElement('button');
  confirmBtn.type = 'submit';
  confirmBtn.className = 'btn btn-primary';
  confirmBtn.textContent = 'Save symptoms & confirm booking';
  const releaseBtn = document.createElement('button');
  releaseBtn.type = 'button';
  releaseBtn.className = 'btn btn-secondary';
  releaseBtn.textContent = '← Back & release hold';
  symActions.append(confirmBtn, releaseBtn);
  symptomsForm.append(chipTitle, chipRow, symLabel, symTextarea, symError, symActions);

  bookingContent.append(filterBar, doctorsGrid, timesSection);
  bookCard.append(
    bookTitle,
    bookSub,
    reschBanner,
    stepperWrap,
    holdBanner,
    bookingContent,
    symptomsForm,
    successWrap
  );

  const rightCol = document.createElement('div');
  rightCol.className = 'patient-right-col';

  function syncRescheduleBanner() {
    reschBanner.replaceChildren();
    if (!reschedulingAppt) {
      reschBanner.classList.add('hidden');
      return;
    }
    reschBanner.classList.remove('hidden');
    const txt = document.createElement('span');
    txt.textContent = `Rescheduling ${reschedulingAppt.doctor_name} (${formatCompactDateTime(reschedulingAppt.slot_start, reschedulingAppt.timezone)}). Your old visit stays active until confirmed.`;
    const cancelResch = document.createElement('button');
    cancelResch.type = 'button';
    cancelResch.className = 'btn btn-secondary btn-sm';
    cancelResch.textContent = 'Stop';
    cancelResch.addEventListener('click', () => {
      reschedulingAppt = null;
      syncRescheduleBanner();
    });
    reschBanner.append(txt, cancelResch);
  }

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
      buildNextVisitCard(nextAppt, {
        onCancelled: async () => {
          await fetchPatientData();
          updateSidebarFromData(callbacks);
          renderRightCol();
          loadSlots();
        },
        onReschedule: (appt) => {
          reschedulingAppt = appt;
          const matchDoc = doctorsCache.find((d) => d.id === appt.doctor_id);
          if (matchDoc) selectedDoctor = matchDoc;
          syncRescheduleBanner();
          successWrap.classList.add('hidden');
          bookingContent.classList.remove('hidden');
          renderDoctors();
          loadSlots();
          showToast('Pick a new slot — your current visit stays safe until confirmed.', 'info');
        },
      }),
      buildPastVisitCard(pastAppt, false),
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

  function renderSuccessScreen(confirmedAppt, docName) {
    successWrap.replaceChildren();
    bookingContent.classList.add('hidden');
    symptomsForm.classList.add('hidden');
    holdBanner.classList.add('hidden');
    successWrap.classList.remove('hidden');

    const box = document.createElement('div');
    box.className = 'success-screen';
    const h = document.createElement('h2');
    h.textContent = reschedulingAppt ? 'Appointment rescheduled!' : 'Booking confirmed!';
    const details = document.createElement('p');
    details.className = 'muted';
    details.textContent = `${docName} · ${formatHeroTime(confirmedAppt.slot_start, selectedDoctor?.timezone)}`;

    const acts = document.createElement('div');
    acts.className = 'btn-group';
    const icsBtn = document.createElement('button');
    icsBtn.type = 'button';
    icsBtn.className = 'btn btn-primary';
    icsBtn.textContent = 'Download calendar (.ics)';
    icsBtn.addEventListener('click', () =>
      downloadAuthenticatedFile(
        `/patients/appointments/${confirmedAppt.id}/calendar.ics`,
        `pulsecare-${confirmedAppt.id.slice(0, 8)}.ics`
      ).catch((e) => showToast(e.message, 'error'))
    );
    const anotherBtn = document.createElement('button');
    anotherBtn.type = 'button';
    anotherBtn.className = 'btn btn-secondary';
    anotherBtn.textContent = 'Book another visit';
    anotherBtn.addEventListener('click', () => {
      successWrap.classList.add('hidden');
      bookingContent.classList.remove('hidden');
      bookingContent.className = 'slide-in-left';
      setStep(2);
      loadSlots();
    });
    acts.append(icsBtn, anotherBtn);
    box.append(buildSuccessCheckmarkSvg(), h, details, acts);
    successWrap.appendChild(box);
  }

  function renderHoldCountdown() {
    clearHoldTimer();
    if (!activeHold) {
      holdBanner.classList.add('hidden');
      symptomsForm.classList.add('hidden');
      bookingContent.classList.remove('hidden');
      return;
    }
    holdBanner.classList.remove('hidden');
    bookingContent.classList.add('hidden');
    symptomsForm.classList.remove('hidden');
    symptomsForm.className = 'stack-sm slide-in-right';
    setStep(3);

    const tick = () => {
      if (!activeHold) return;
      const msLeft = new Date(activeHold.expires_at).getTime() - Date.now();
      if (msLeft <= 0) {
        clearHoldTimer();
        activeHold = null;
        renderHoldCountdown();
        setStep(2);
        showToast('Your slot hold expired and was released.', 'warning');
        loadSlots();
        return;
      }
      const totalSec = Math.ceil(msLeft / 1000);
      const m = Math.floor(totalSec / 60);
      const s = String(totalSec % 60).padStart(2, '0');
      const pct = Math.max(0, Math.min(100, (msLeft / holdTotalMs) * 100));
      holdBanner.classList.toggle('hold-urgent', totalSec <= 60);
      holdBanner.replaceChildren();
      const txt = document.createElement('div');
      txt.textContent = `Slot held for ${m}:${s} — ${selectedDoctor?.name || ''} at ${formatHeroTime(activeHold.slot_start, selectedDoctor?.timezone)}.`;
      const pTrack = document.createElement('div');
      pTrack.className = 'hold-progress';
      const pFill = document.createElement('div');
      pFill.className = 'hold-progress-fill';
      pFill.style.width = `${pct}%`;
      pTrack.appendChild(pFill);
      holdBanner.append(txt, pTrack);
    };

    tick();
    holdTimer = setInterval(tick, 1000);
  }

  function renderDoctors() {
    doctorsGrid.replaceChildren();
    if (!doctorsCache.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      empty.style.gridColumn = '1 / -1';
      const st = document.createElement('strong');
      st.textContent = 'No doctors match that specialisation';
      const reset = document.createElement('button');
      reset.type = 'button';
      reset.className = 'btn btn-secondary btn-sm';
      reset.textContent = 'Show all doctors';
      reset.addEventListener('click', () => {
        specInput.value = '';
        loadDoctors();
      });
      empty.append(st, reset);
      doctorsGrid.appendChild(empty);
      return;
    }

    doctorsCache.forEach((doc, idx) => {
      const isSelected = selectedDoctor?.id === doc.id;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `doc-card stagger-item ${isSelected ? 'selected' : ''}`;
      card.style.setProperty('--stagger-idx', String(idx));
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

      const nextAvail = nextSlotByDoctor.get(doc.id);
      if (nextAvail) {
        const chip = document.createElement('span');
        chip.className = 'next-slot-chip';
        chip.textContent = `Next: ${nextAvail.local_time} →`;
        info.appendChild(chip);
      }

      left.append(avatar, info);

      const radio = document.createElement('span');
      radio.className = 'radio-dot';
      radio.setAttribute('aria-hidden', 'true');
      card.append(left, radio);
      card.addEventListener('click', () => {
        selectedDoctor = doc;
        pendingSlot = nextSlotByDoctor.get(doc.id) || null;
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
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      const st = document.createElement('strong');
      st.textContent = 'No open slots on this date';
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = 'Join the waitlist and we will notify you if someone cancels.';
      const wlBtn = document.createElement('button');
      wlBtn.type = 'button';
      wlBtn.className = 'btn btn-primary btn-sm';
      wlBtn.textContent = 'Join waitlist for this date';
      wlBtn.addEventListener('click', async () => {
        setButtonLoading(wlBtn, true, 'Joining...');
        try {
          const res = await apiFetch(`/patients/doctors/${selectedDoctor.id}/waitlist`, {
            method: 'POST',
            body: { preferred_date: selectedDate },
          });
          logClientActivity(`Joined waitlist for ${selectedDoctor.name}`);
          showToast(res.message, 'success');
          await fetchPatientData();
          renderRightCol();
        } catch (err) {
          showToast(err.message, 'error');
        } finally {
          setButtonLoading(wlBtn, false);
        }
      });
      empty.append(st, p, wlBtn);
      timesSection.appendChild(empty);
      return;
    }

    const slotGrid = document.createElement('div');
    slotGrid.className = 'slot-grid';
    for (const s of currentSlots) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `slot-btn ${pendingSlot?.slot_start === s.slot_start ? 'selected' : ''}`;
      btn.disabled = !s.available;
      btn.textContent = s.local_time;
      btn.title = s.available
        ? `${s.local_time} (${s.timezone})`
        : `${s.local_time} unavailable: ${s.reason || 'Already held or outside working hours'}`;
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
      contBtn.title = pendingSlot ? '' : 'Pick an available time slot above to unlock this step';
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
          holdTotalMs = Math.max(60_000, new Date(activeHold.expires_at).getTime() - Date.now());
          logClientActivity(`Held ${pendingSlot.local_time} with ${selectedDoctor.name}`);
          showToast(res.message, 'success');
          renderHoldCountdown();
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

  async function prefetchNextSlots() {
    await Promise.all(
      doctorsCache.map(async (doc) => {
        try {
          const data = await apiFetch(
            `/patients/doctors/${doc.id}/slots?date=${encodeURIComponent(selectedDate)}`
          );
          const first = (data.slots || []).find((s) => s.available) || null;
          if (first) nextSlotByDoctor.set(doc.id, first);
          else nextSlotByDoctor.delete(doc.id);
        } catch {
          nextSlotByDoctor.delete(doc.id);
        }
      })
    );
    renderDoctors();
  }

  async function loadDoctors() {
    doctorsGrid.replaceChildren(createSkeletonList(2));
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
      await Promise.all([prefetchNextSlots(), loadSlots()]);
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
      bookingContent.className = 'slide-in-left';
      setStep(2);
      showToast('Hold released.', 'info');
      await loadSlots();
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  symTextarea.addEventListener('input', () => setFieldError(symTextarea, symError, ''));

  symptomsForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!activeHold) return;
    const text = symTextarea.value.trim();
    if (text.length < 5) {
      setFieldError(
        symTextarea,
        symError,
        'Please describe your symptoms (at least 5 characters).'
      );
      symTextarea.focus();
      return;
    }
    setButtonLoading(confirmBtn, true, 'Confirming...');
    try {
      await apiFetch(`/patients/appointments/${activeHold.id}/symptoms`, {
        method: 'POST',
        body: { symptoms: text },
      });
      const confirmed = await apiFetch(`/patients/appointments/${activeHold.id}/confirm`, {
        method: 'POST',
      });
      lastConfirmedAppt = confirmed.appointment;
      const docName = selectedDoctor?.name || 'your doctor';

      // Atomic-feeling reschedule: cancel previous visit ONLY after new visit succeeded
      if (reschedulingAppt && reschedulingAppt.id !== confirmed.appointment.id) {
        await apiFetch(`/patients/appointments/${reschedulingAppt.id}/cancel`, {
          method: 'POST',
          body: { reason: 'rescheduled' },
        }).catch(() => {});
        logClientActivity(`Rescheduled appointment to ${docName}`);
      } else {
        logClientActivity(`Confirmed booking with ${docName}`);
      }

      activeHold = null;
      clearHoldTimer();
      symTextarea.value = '';
      selectedChips.clear();
      chipRow.querySelectorAll('.symptom-chip').forEach((c) => {
        c.classList.remove('active');
        c.setAttribute('aria-pressed', 'false');
      });

      renderSuccessScreen(lastConfirmedAppt, docName);
      reschedulingAppt = null;
      syncRescheduleBanner();
      await fetchPatientData();
      updateSidebarFromData(callbacks);
      renderRightCol();
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setButtonLoading(confirmBtn, false);
    }
  });

  filterBtn.addEventListener('click', loadDoctors);
  dateInput.addEventListener('change', () => {
    pendingSlot = null;
    prefetchNextSlots();
    loadSlots();
  });

  grid.append(bookCard, rightCol);
  container.appendChild(grid);

  syncRescheduleBanner();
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
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      const st = document.createElement('strong');
      st.textContent = 'No appointments in this view';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-primary btn-sm';
      btn.textContent = 'Book an appointment';
      btn.addEventListener('click', () => callbacks?.onNavigate?.('patient'));
      empty.append(st, btn);
      list.appendChild(empty);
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
        const resch = document.createElement('button');
        resch.type = 'button';
        resch.className = 'btn btn-secondary btn-sm';
        resch.textContent = 'Reschedule';
        resch.addEventListener('click', () => {
          reschedulingAppt = a;
          callbacks?.onNavigate?.('patient');
        });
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
        actions.append(resch, icsBtn, cancelBtn);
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
    buildGreetingHeader(user, publicConfig, 'Your prescribed medications and scheduled reminders.')
  );
  const rxList = extractPrescriptions(appointmentsCache);
  const card = document.createElement('section');
  card.className = 'card stack-sm';

  const h = document.createElement('h2');
  h.textContent = 'Active prescriptions';
  card.appendChild(h);

  if (!rxList.length) {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = 'No prescriptions have been recorded yet.';
    card.appendChild(p);
  } else {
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
        const prev = isMedTakenToday(rx.medicine);
        const next = !prev;
        setMedTakenToday(rx.medicine, next);
        showToast(
          next ? `Marked ${rx.medicine} taken.` : `Unmarked ${rx.medicine}.`,
          'success',
          4500,
          {
            onUndo: () => {
              setMedTakenToday(rx.medicine, prev);
              updateSidebarFromData(callbacks);
              renderPrescriptionsView(container, user, publicConfig, callbacks);
            },
          }
        );
        updateSidebarFromData(callbacks);
        renderPrescriptionsView(container, user, publicConfig, callbacks);
      });
      row.append(info, btn);
      card.appendChild(row);
    }
  }

  // Upcoming appointment reminders box
  const remCard = document.createElement('section');
  remCard.className = 'card stack-sm';
  const rh = document.createElement('h2');
  rh.textContent = 'Appointment reminders';
  remCard.appendChild(rh);
  const upcoming = appointmentsCache.filter((a) => a.status === 'confirmed');
  if (!upcoming.length) {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = 'No upcoming appointment reminders scheduled.';
    remCard.appendChild(p);
  } else {
    upcoming.forEach((a) => {
      const r = document.createElement('div');
      r.className = 'list-card list-card-top';
      const txt = document.createElement('span');
      txt.textContent = `Reminder set for ${a.doctor_name} · ${formatHeroTime(a.slot_start, a.timezone)}`;
      const b = document.createElement('span');
      b.className = 'badge status-confirmed';
      b.textContent = 'ACTIVE';
      r.append(txt, b);
      remCard.appendChild(r);
    });
  }

  // Health profile: Allergies & Conditions (feeds Doctor drug-interaction checks)
  const profCard = document.createElement('section');
  profCard.className = 'card stack-sm';
  const ph = document.createElement('h2');
  ph.textContent = 'Allergies & medical conditions';
  const pSub = document.createElement('p');
  pSub.className = 'muted';
  pSub.textContent = 'Shared with your clinician to trigger automatic prescription safety alerts.';
  const pForm = document.createElement('form');
  pForm.className = 'form-row';
  const allIn = Object.assign(document.createElement('input'), {
    className: 'input',
    placeholder: 'Allergies (comma-separated, e.g. Penicillin, Sulfa)',
    'aria-label': 'Allergies',
  });
  const condIn = Object.assign(document.createElement('input'), {
    className: 'input',
    placeholder: 'Conditions (e.g. Hypertension, Asthma)',
    'aria-label': 'Medical conditions',
  });
  const saveProfBtn = Object.assign(document.createElement('button'), {
    type: 'submit',
    className: 'btn btn-primary',
    textContent: 'Save profile',
  });
  pForm.append(allIn, condIn, saveProfBtn);
  profCard.append(ph, pSub, pForm);

  apiFetch('/patients/profile')
    .then((prof) => {
      allIn.value = (prof.allergies || []).join(', ');
      condIn.value = (prof.conditions || []).join(', ');
    })
    .catch(() => {});

  pForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const allergies = allIn.value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const conditions = condIn.value
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    setButtonLoading(saveProfBtn, true, 'Saving...');
    try {
      await apiFetch('/patients/profile', {
        method: 'PATCH',
        body: { allergies, conditions },
      });
      logClientActivity('Updated allergies & medical conditions');
      showToast('Health profile saved.', 'success');
    } catch (err) {
      showToast(err.message, 'error');
    } finally {
      setButtonLoading(saveProfBtn, false);
    }
  });

  const stack = document.createElement('div');
  stack.className = 'stack-md';
  stack.append(card, profCard, remCard);
  container.appendChild(stack);
}

function renderSummariesView(container, user, publicConfig) {
  container.appendChild(
    buildGreetingHeader(user, publicConfig, 'Completed consultation summaries and triage notes.')
  );
  const completed = appointmentsCache.filter((a) => a.status === 'completed');
  const stack = document.createElement('div');
  stack.className = 'stack-md';
  if (!completed.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    const st = document.createElement('strong');
    st.textContent = 'No completed visit summaries yet';
    empty.appendChild(st);
    stack.appendChild(empty);
  } else {
    completed.forEach((a, i) => stack.appendChild(buildPastVisitCard(a, i > 0)));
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
