import { apiFetch, downloadAuthenticatedFile } from '../api.js?v=20261228';
import {
  createSkeletonList,
  formatDateOnly,
  formatLocalDateTime,
  logClientActivity,
  setButtonLoading,
  setFieldError,
  showConfirmDialog,
  showToast,
} from '../dom.js?v=20261228';

let activeHold = null;
let holdTimer = null;
let holdTotalMs = 5 * 60_000;
let selectedDoctor = null;
let selectedSpec = 'All';
let selectedDate = formatDateOnly(new Date(Date.now() + 86_400_000));
let pendingSlot = null;
let reschedulingAppt = null;
let allDoctorsCache = [];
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

function getTimeOfDayGreeting(timezone) {
  try {
    const hourStr = new Intl.DateTimeFormat('en-GB', {
      hour: 'numeric',
      hour12: false,
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(new Date());
    const h = Number(hourStr);
    if (h >= 5 && h < 12) return 'Good morning';
    if (h >= 12 && h < 17) return 'Good afternoon';
    return 'Good evening';
  } catch {
    return 'Good day';
  }
}

function formatTimezoneShort(timezone) {
  if (!timezone || timezone === 'Asia/Kolkata') return 'IST';
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      timeZoneName: 'short',
    }).formatToParts(new Date());
    return parts.find((p) => p.type === 'timeZoneName')?.value || timezone;
  } catch {
    return timezone;
  }
}

function formatTimeOnly(iso, timezone) {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(new Date(iso));
  } catch {
    return '';
  }
}

function getVisitCalendarParts(iso, timezone) {
  try {
    const dt = new Date(iso);
    const month = new Intl.DateTimeFormat('en-GB', {
      month: 'short',
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(dt);
    const day = new Intl.DateTimeFormat('en-GB', {
      day: 'numeric',
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(dt);
    const weekday = new Intl.DateTimeFormat('en-GB', {
      weekday: 'short',
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(dt);
    const time = formatTimeOnly(iso, timezone);
    const tag = relativeDayTag(iso, timezone);
    const headlineDay =
      tag === 'TODAY' ? 'Today' : tag === 'TOMORROW' ? 'Tomorrow' : `${weekday} ${day} ${month}`;
    return { month, day, time, headlineDay };
  } catch {
    return { month: '—', day: '—', time: '', headlineDay: 'Upcoming' };
  }
}

function buildDayStripEntries() {
  const base = new Date();
  const startOffset = base.getHours() >= 17 ? 1 : 0;
  const entries = [];
  for (let i = 0; i < 6; i++) {
    const d = new Date(Date.now() + (startOffset + i) * 86_400_000);
    const dateStr = formatDateOnly(d);
    let topLabel;
    if (dateStr === formatDateOnly(new Date())) topLabel = 'Today';
    else if (dateStr === formatDateOnly(new Date(Date.now() + 86_400_000))) topLabel = 'Tomorrow';
    else topLabel = new Intl.DateTimeFormat('en-GB', { weekday: 'short' }).format(d);
    const dayNum = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(d);
    entries.push({ dateStr, topLabel, bottomLabel: dayNum });
  }
  return entries;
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
    eyebrow.textContent = `Medication today · Day ${elapsedDays} of ${totalDays}`;
    const title = document.createElement('p');
    title.className = 'sidebar-card-title';
    title.textContent = med.medicine;
    const sub = document.createElement('p');
    sub.className = 'sidebar-card-sub';
    sub.textContent = `${med.dosage} · ${String(med.frequency).replace(/_/g, ' ')}`;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = taken ? 'btn btn-ghost-dark btn-sm btn-block' : 'btn btn-mint btn-sm btn-block';
    btn.textContent = taken ? 'Taken today ✓' : '✓ Mark as taken';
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

    const bar = document.createElement('div');
    bar.className = 'sidebar-progress';
    const fill = document.createElement('div');
    fill.className = 'sidebar-progress-fill';
    fill.style.width = `${pct}%`;
    bar.appendChild(fill);

    medCard.append(eyebrow, title, sub, btn, bar);
    container.appendChild(medCard);
  }

  const helpCard = document.createElement('div');
  helpCard.className = 'sidebar-urgent-card';
  const helpBody = document.createElement('div');
  helpBody.className = 'sidebar-urgent-body';
  const hTitle = document.createElement('strong');
  hTitle.className = 'urgent-heading';
  hTitle.textContent = 'Need urgent help?';
  const hText = document.createElement('p');
  hText.append(document.createTextNode("Don't wait for an appointment. In India, call "));
  const num = document.createElement('span');
  num.className = 'urgent-num';
  num.textContent = '112';
  hText.append(num, document.createTextNode('.'));
  helpBody.append(hTitle, hText);
  helpCard.append(helpBody);
  container.appendChild(helpCard);
}

function buildGreetingHeader(user, publicConfig, customSubtitle) {
  const row = document.createElement('header');
  row.className = 'greeting-row greeting-row-clean';
  const left = document.createElement('div');
  const h1 = document.createElement('h1');
  h1.className = 'greeting-title';
  h1.textContent = `${getTimeOfDayGreeting(publicConfig?.clinicTimezone)}, ${firstName(user?.name)}`;
  const sub = document.createElement('p');
  sub.className = 'greeting-sub';
  sub.textContent = customSubtitle;
  left.append(h1, sub);
  row.append(left);
  return row;
}

function buildStepper(activeStep) {
  const ol = document.createElement('ol');
  ol.id = 'bookingStepper';
  ol.className = 'stepper';
  const steps = ['Doctor', 'Date & slot', 'Symptoms & confirm'];
  steps.forEach((label, idx) => {
    const n = idx + 1;
    const isDone = n < activeStep;
    const isActive = n === activeStep;
    const li = document.createElement('li');
    li.dataset.step = String(n);
    li.className = isActive ? 'active' : isDone ? 'done' : '';
    li.setAttribute('aria-current', isActive ? 'step' : 'false');
    const num = document.createElement('span');
    num.className = 'step-num';
    if (isDone) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('width', '13');
      svg.setAttribute('height', '13');
      svg.setAttribute('viewBox', '0 0 24 24');
      svg.setAttribute('fill', 'none');
      svg.setAttribute('stroke', 'currentColor');
      svg.setAttribute('stroke-width', '3');
      svg.setAttribute('stroke-linecap', 'round');
      svg.setAttribute('stroke-linejoin', 'round');
      svg.setAttribute('aria-hidden', 'true');
      const chk = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
      chk.setAttribute('points', '20 6 9 17 4 12');
      svg.appendChild(chk);
      num.appendChild(svg);
    } else {
      num.textContent = String(n);
    }
    const lbl = document.createElement('span');
    lbl.className = 'step-label';
    lbl.textContent = label;
    li.append(num, lbl);
    ol.appendChild(li);

    if (idx < steps.length - 1) {
      const conn = document.createElement('li');
      conn.className = `step-connector ${n < activeStep ? 'done' : ''}`;
      conn.setAttribute('aria-hidden', 'true');
      ol.appendChild(conn);
    }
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
  card.className = 'card next-visit-card stack-sm';
  card.setAttribute('aria-label', 'Your next visit');

  const eye = document.createElement('span');
  eye.className = 'next-visit-card-eyebrow';
  eye.textContent = 'Your next visit';
  card.appendChild(eye);

  if (!nextAppt) {
    const title = document.createElement('p');
    title.className = 'next-visit-card-empty-title';
    title.textContent = 'No visit scheduled';
    const sub = document.createElement('p');
    sub.className = 'muted';
    sub.textContent = 'Pick a doctor and time slot on the left to book your next consultation.';
    card.append(title, sub);
    return card;
  }

  const parts = getVisitCalendarParts(nextAppt.slot_start, nextAppt.timezone);

  const summaryRow = document.createElement('div');
  summaryRow.className = 'next-visit-summary-row';

  const calBadge = document.createElement('div');
  calBadge.className = 'visit-cal-badge';
  calBadge.setAttribute('aria-hidden', 'true');
  const calMonth = document.createElement('span');
  calMonth.className = 'visit-cal-month';
  calMonth.textContent = parts.month;
  const calDay = document.createElement('strong');
  calDay.className = 'visit-cal-day';
  calDay.textContent = parts.day;
  calBadge.append(calMonth, calDay);

  const metaCol = document.createElement('div');
  metaCol.className = 'next-visit-meta-col';
  const dateEl = document.createElement('strong');
  dateEl.className = 'next-visit-card-date';
  dateEl.textContent = `${parts.headlineDay}, ${parts.time}`;
  const docEl = document.createElement('p');
  docEl.className = 'next-visit-card-doc';
  docEl.textContent = `${nextAppt.doctor_name} · ${nextAppt.specialisation}`;
  const statusLine = document.createElement('span');
  statusLine.className = `next-visit-status-line status-${nextAppt.status}`;
  const statusDot = document.createElement('span');
  statusDot.className = 'status-dot-inline';
  statusDot.setAttribute('aria-hidden', 'true');
  const stLabel =
    nextAppt.status.charAt(0).toUpperCase() + String(nextAppt.status).slice(1).toLowerCase();
  statusLine.append(statusDot, document.createTextNode(stLabel));
  metaCol.append(dateEl, docEl, statusLine);

  summaryRow.append(calBadge, metaCol);

  const actions = document.createElement('div');
  actions.className = 'next-visit-actions';

  const icsBtn = document.createElement('button');
  icsBtn.type = 'button';
  icsBtn.className = 'btn btn-primary btn-sm';
  icsBtn.textContent = 'Add to calendar';
  icsBtn.addEventListener('click', () => {
    logClientActivity('Downloaded calendar invite (.ics)');
    downloadAuthenticatedFile(
      `/patients/appointments/${nextAppt.id}/calendar.ics`,
      `pulsecare-${nextAppt.id.slice(0, 8)}.ics`
    ).catch((e) => showToast(e.message, 'error'));
  });

  const reschBtn = document.createElement('button');
  reschBtn.type = 'button';
  reschBtn.className = 'btn btn-secondary btn-sm';
  reschBtn.textContent = 'Reschedule';
  reschBtn.addEventListener('click', () => onReschedule(nextAppt));

  actions.append(icsBtn, reschBtn);

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.className = 'text-link-danger';
  cancelBtn.textContent = 'Cancel this visit';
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

  card.append(summaryRow, actions, cancelBtn);
  return card;
}

function buildPastVisitCard(pastAppt, startCollapsed = true) {
  const card = document.createElement('section');
  card.className = 'card last-visit-card stack-sm';

  const head = document.createElement('div');
  head.className = 'last-visit-head';
  const title = document.createElement('h3');
  title.textContent = 'Last visit';
  head.appendChild(title);

  if (!pastAppt) {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = 'Completed visit summaries and prescriptions will appear here.';
    card.append(head, p);
    return card;
  }

  const meta = document.createElement('p');
  meta.className = 'meta-line';
  const visitDay = formatCompactDateTime(pastAppt.slot_start, pastAppt.timezone).split(',')[0];
  meta.textContent = `${visitDay} · ${pastAppt.doctor_name}, ${pastAppt.specialisation}`;
  head.appendChild(meta);

  const summaryQuote = document.createElement('p');
  summaryQuote.className = 'last-visit-quote';
  const rawSummary =
    pastAppt.visit_note?.ai_patient_summary ||
    pastAppt.visit_note?.notes ||
    'Clinical visit notes recorded.';
  summaryQuote.textContent = rawSummary.replace(/^Visit summary\s*\([^)]*\):\s*/i, '');

  // Clean key-value hairline table
  const kvList = document.createElement('div');
  kvList.className = 'visit-kv-list';

  const firstRx = Array.isArray(pastAppt.visit_note?.prescription)
    ? pastAppt.visit_note.prescription[0]
    : null;
  if (firstRx) {
    const rxRow = document.createElement('div');
    rxRow.className = 'visit-kv-row';
    const rxName = document.createElement('strong');
    rxName.textContent = `${firstRx.medicine} ${firstRx.dosage}`;
    const rxMeta = document.createElement('span');
    const freq = String(firstRx.frequency || 'daily').replace(/_/g, ' ');
    rxMeta.textContent = `${freq.charAt(0).toUpperCase() + freq.slice(1)}, ${firstRx.duration}`;
    rxRow.append(rxName, rxMeta);
    kvList.appendChild(rxRow);
  }

  if (pastAppt.symptom_form) {
    const reasonRow = document.createElement('div');
    reasonRow.className = 'visit-kv-row';
    const rLbl = document.createElement('span');
    rLbl.className = 'kv-label';
    rLbl.textContent = 'Reason for visit';
    const rVal = document.createElement('span');
    rVal.className = 'kv-val';
    const reasonText =
      pastAppt.symptom_form.ai_summary?.chief_complaint || pastAppt.symptom_form.symptoms || '—';
    rVal.textContent = reasonText.length > 34 ? `${reasonText.slice(0, 32)}…` : reasonText;
    rVal.title = reasonText;
    reasonRow.append(rLbl, rVal);
    kvList.appendChild(reasonRow);
  }

  // Visit rating row (1-5 stars)
  const rateRow = document.createElement('div');
  rateRow.className = 'visit-kv-row';
  const rateLbl = document.createElement('span');
  rateLbl.className = 'kv-label';
  rateLbl.textContent = 'Your rating';
  const stars = document.createElement('div');
  stars.className = 'star-row star-row-compact';
  for (let s = 1; s <= 5; s++) {
    const sb = document.createElement('button');
    sb.type = 'button';
    sb.className = `star-btn-inline ${(pastAppt.rating || 0) >= s ? 'active' : ''}`;
    sb.textContent = '★';
    sb.setAttribute('aria-label', `Rate ${s} out of 5`);
    sb.addEventListener('click', async () => {
      try {
        await apiFetch(`/patients/appointments/${pastAppt.id}/feedback`, {
          method: 'POST',
          body: { rating: s },
        });
        pastAppt.rating = s;
        stars
          .querySelectorAll('.star-btn-inline')
          .forEach((b, idx) => b.classList.toggle('active', idx < s));
        showToast('Thank you for rating your visit!', 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
    });
    stars.appendChild(sb);
  }
  rateRow.append(rateLbl, stars);
  kvList.appendChild(rateRow);

  // Expandable full details + Print button
  const detailsWrap = document.createElement('div');
  detailsWrap.className = startCollapsed ? 'hidden stack-sm' : 'stack-sm';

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
    timeline.appendChild(item);
  }
  const printBtn = document.createElement('button');
  printBtn.type = 'button';
  printBtn.className = 'btn btn-secondary btn-sm btn-block';
  printBtn.textContent = 'Print / Save PDF';
  printBtn.addEventListener('click', () => window.print());
  detailsWrap.append(timeline, printBtn);

  const toggleBtn = document.createElement('button');
  toggleBtn.type = 'button';
  toggleBtn.className = 'summary-toggle-link';
  toggleBtn.setAttribute('aria-expanded', String(!startCollapsed));
  toggleBtn.textContent = startCollapsed ? 'View full summary' : 'Hide full summary';
  toggleBtn.addEventListener('click', () => {
    const hidden = detailsWrap.classList.toggle('hidden');
    toggleBtn.setAttribute('aria-expanded', String(!hidden));
    toggleBtn.textContent = hidden ? 'View full summary' : 'Hide full summary';
  });

  const footWrap = document.createElement('div');
  footWrap.className = 'last-visit-footer';
  footWrap.appendChild(toggleBtn);
  const noticeText = summaryNoticeText(pastAppt.symptom_form, pastAppt.visit_note);
  if (noticeText) {
    const footNote = document.createElement('span');
    footNote.className = 'meta-line';
    footNote.textContent = noticeText
      .replace(/^Both summaries:\s*/i, 'Summaries are ')
      .replace(/^Summary:\s*/i, 'Summary is ')
      .replace(/\s*·\s*/g, ', ');
    footWrap.appendChild(footNote);
  }

  card.append(head, summaryQuote, kvList, detailsWrap, footWrap);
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
  const upcoming = appointmentsCache
    .filter((a) => a.status === 'confirmed' && new Date(a.slot_start).getTime() >= now - 3600_000)
    .sort((a, b) => new Date(a.slot_start).getTime() - new Date(b.slot_start).getTime());
  if (!upcoming.length) return 'No upcoming visits — pick a doctor and slot to book.';
  const next = upcoming[0];
  const tag = relativeDayTag(next.slot_start, next.timezone).toLowerCase();
  const time = formatTimeOnly(next.slot_start, next.timezone);
  const when =
    tag === 'today' || tag === 'tomorrow'
      ? `${tag} at ${time}`
      : `on ${formatCompactDateTime(next.slot_start, next.timezone)}`;
  return `Your visit with ${next.doctor_name} is ${when}.`;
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

  const specPillsWrap = document.createElement('div');
  specPillsWrap.className = 'spec-pills-row';
  specPillsWrap.setAttribute('role', 'tablist');
  specPillsWrap.setAttribute('aria-label', 'Filter doctors by speciality');

  const dateInput = document.createElement('input');
  dateInput.type = 'date';
  dateInput.className = 'sr-only';
  dateInput.min = formatDateOnly(new Date());
  dateInput.value = selectedDate;
  dateInput.setAttribute('aria-label', 'Custom appointment date');

  const dateStripWrap = document.createElement('div');
  dateStripWrap.className = 'date-strip-row';
  dateStripWrap.setAttribute('role', 'tablist');
  dateStripWrap.setAttribute('aria-label', 'Choose appointment day');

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

  bookingContent.append(specPillsWrap, doctorsGrid, dateStripWrap, dateInput, timesSection);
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
      buildPastVisitCard(pastAppt, true)
    );
    if (waitlistCache.length > 0) {
      rightCol.appendChild(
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

  function renderSpecPills() {
    specPillsWrap.replaceChildren();
    const specs = ['All', ...new Set(allDoctorsCache.map((d) => d.specialisation).filter(Boolean))];
    specs.forEach((sp) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      const active = selectedSpec === sp;
      btn.className = `spec-pill-btn ${active ? 'active' : ''}`;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(active));
      btn.textContent = sp === 'All' ? 'All specialities' : sp;
      btn.addEventListener('click', () => {
        if (selectedSpec === sp) return;
        selectedSpec = sp;
        doctorsCache =
          sp === 'All'
            ? [...allDoctorsCache]
            : allDoctorsCache.filter((d) => d.specialisation === sp);
        if (!selectedDoctor || !doctorsCache.some((d) => d.id === selectedDoctor.id)) {
          selectedDoctor = doctorsCache[0] || null;
        }
        renderSpecPills();
        renderDoctors();
        loadSlots();
      });
      specPillsWrap.appendChild(btn);
    });
  }

  function renderDateStrip() {
    dateStripWrap.replaceChildren();
    const entries = buildDayStripEntries();
    let matchedStrip = false;
    entries.forEach((entry) => {
      const active = selectedDate === entry.dateStr;
      if (active) matchedStrip = true;
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = `date-strip-tile ${active ? 'active' : ''}`;
      tile.setAttribute('role', 'tab');
      tile.setAttribute('aria-selected', String(active));
      const top = document.createElement('span');
      top.className = 'date-tile-top';
      top.textContent = entry.topLabel;
      const bot = document.createElement('strong');
      bot.className = 'date-tile-bot';
      bot.textContent = entry.bottomLabel;
      tile.append(top, bot);
      tile.addEventListener('click', () => {
        if (selectedDate === entry.dateStr) return;
        selectedDate = entry.dateStr;
        dateInput.value = entry.dateStr;
        pendingSlot = null;
        renderDateStrip();
        prefetchNextSlots();
        loadSlots();
      });
      dateStripWrap.appendChild(tile);
    });

    const moreTile = document.createElement('button');
    moreTile.type = 'button';
    moreTile.className = `date-strip-tile date-strip-more ${!matchedStrip ? 'active' : ''}`;
    moreTile.setAttribute('aria-label', 'Pick a custom date from calendar');
    const mTop = document.createElement('span');
    mTop.className = 'date-tile-top';
    mTop.textContent = matchedStrip ? 'More' : 'Picked';
    const mBot = document.createElement('strong');
    mBot.className = 'date-tile-bot';
    mBot.textContent = matchedStrip
      ? 'Calendar'
      : new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short' }).format(
          new Date(`${selectedDate}T12:00:00Z`)
        );
    moreTile.append(mTop, mBot);
    moreTile.addEventListener('click', () => {
      if (typeof dateInput.showPicker === 'function') {
        try {
          dateInput.showPicker();
          return;
        } catch {
          // fallback below
        }
      }
      dateInput.focus();
      dateInput.click();
    });
    dateStripWrap.appendChild(moreTile);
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
        selectedSpec = 'All';
        doctorsCache = [...allDoctorsCache];
        selectedDoctor = doctorsCache[0] || null;
        renderSpecPills();
        renderDoctors();
        loadSlots();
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

      left.append(avatar, info);

      const rightStack = document.createElement('div');
      rightStack.className = 'doc-card-right';
      const radio = document.createElement('span');
      radio.className = 'radio-dot';
      radio.setAttribute('aria-hidden', 'true');
      rightStack.appendChild(radio);

      const nextAvail = nextSlotByDoctor.get(doc.id);
      if (nextAvail) {
        const nextLbl = document.createElement('span');
        nextLbl.className = 'next-slot-link';
        nextLbl.textContent = `Next ${nextAvail.local_time}`;
        rightStack.appendChild(nextLbl);
      }

      card.append(left, rightStack);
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

    const availableOnes = currentSlots.filter((s) => s.available);
    const header = document.createElement('div');
    header.className = 'times-header';
    const h3 = document.createElement('h3');
    h3.textContent = `${availableOnes.length} times open · ${formatDayLabel(selectedDate, selectedDoctor.timezone)}`;
    const docRight = document.createElement('span');
    docRight.className = 'meta-line';
    docRight.textContent = `${selectedDoctor.name} · times in ${formatTimezoneShort(selectedDoctor.timezone)}`;
    header.append(h3, docRight);
    timesSection.appendChild(header);

    if (!availableOnes.length && !currentSlots.length) {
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

    const ownVisitStarts = new Set(
      appointmentsCache
        .filter(
          (a) =>
            a.doctor_id === selectedDoctor.id && (a.status === 'confirmed' || a.status === 'held')
        )
        .map((a) => new Date(a.slot_start).getTime())
    );

    const morningSlots = currentSlots.filter((s) => s.local_time < '12:00');
    const afternoonSlots = currentSlots.filter((s) => s.local_time >= '12:00');

    const appendGroup = (groupTitle, items) => {
      if (!items.length) return;
      const group = document.createElement('div');
      group.className = 'slot-group';
      const lbl = document.createElement('span');
      lbl.className = 'slot-group-label';
      lbl.textContent = groupTitle;
      const slotGrid = document.createElement('div');
      slotGrid.className = 'slot-grid slots-animate';

      for (const s of items) {
        const isOwn = ownVisitStarts.has(new Date(s.slot_start).getTime());
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `slot-btn ${pendingSlot?.slot_start === s.slot_start ? 'selected' : ''} ${isOwn ? 'own-visit' : ''}`;
        btn.disabled = !s.available && !isOwn;
        if (isOwn) {
          const tSpan = document.createElement('span');
          tSpan.textContent = s.local_time;
          const ownTag = document.createElement('span');
          ownTag.className = 'slot-own-tag';
          ownTag.textContent = 'Your visit';
          btn.append(tSpan, ownTag);
          btn.title = `You already have an appointment booked at ${s.local_time}`;
          btn.addEventListener('click', () => {
            showToast(`You already have a visit scheduled at ${s.local_time}.`, 'info');
          });
        } else {
          btn.textContent = s.local_time;
          btn.title = s.available
            ? `${s.local_time} (${s.timezone})`
            : `${s.local_time} unavailable: ${s.reason || 'Already held or outside working hours'}`;
          btn.addEventListener('click', () => {
            pendingSlot = s;
            renderSlots();
          });
        }
        slotGrid.appendChild(btn);
      }
      group.append(lbl, slotGrid);
      timesSection.appendChild(group);
    };

    appendGroup('Morning', morningSlots);
    appendGroup('Afternoon & evening', afternoonSlots);

    if (!activeHold) {
      const footer = document.createElement('div');
      footer.className = 'booking-footer';
      const selWrap = document.createElement('div');
      selWrap.className = 'booking-selected-summary';
      const selEye = document.createElement('span');
      selEye.className = 'booking-selected-eyebrow';
      selEye.textContent = 'Selected';
      const selVal = document.createElement('strong');
      selVal.className = 'booking-selected-val';
      selVal.textContent = pendingSlot
        ? `${formatDayLabel(selectedDate, selectedDoctor.timezone)} · ${pendingSlot.local_time} with ${shortDoctorSurname(selectedDoctor.name)}`
        : 'Pick an available time slot above';
      selWrap.append(selEye, selVal);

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
      footer.append(selWrap, contBtn);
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
      const data = await apiFetch('/patients/doctors');
      allDoctorsCache = data.doctors || [];
      doctorsCache =
        selectedSpec === 'All'
          ? [...allDoctorsCache]
          : allDoctorsCache.filter((d) => d.specialisation === selectedSpec);
      if (!selectedDoctor || !doctorsCache.some((d) => d.id === selectedDoctor.id)) {
        selectedDoctor = doctorsCache[0] || null;
      }
      renderSpecPills();
      renderDateStrip();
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

  dateInput.addEventListener('change', () => {
    selectedDate = dateInput.value;
    pendingSlot = null;
    renderDateStrip();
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
