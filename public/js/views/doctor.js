import { apiFetch } from '../api.js?v=20261228';
import {
  collapseAndRemove,
  createSkeletonList,
  formatDateOnly,
  logClientActivity,
  openSideDrawer,
  setButtonLoading,
  setFieldError,
  showToast,
} from '../dom.js?v=20261228';

let appointmentsCache = [];
let selectedApptId = null;
let viewMode = 'list'; // list | day | week

const CLINICAL_TEMPLATES = [
  {
    name: 'Routine Follow-up',
    notes:
      'Patient stable on review. Vitals within normal limits. Continue current plan and follow up in 4 weeks.',
    rx: [],
  },
  {
    name: 'Mild URI / Cold',
    notes:
      'Upper respiratory symptoms without red flags. Rest, fluids, and symptomatic relief advised.',
    rx: [
      { medicine: 'Paracetamol', dosage: '500mg', frequency: 'twice_daily', duration: '5 days' },
      { medicine: 'Cetirizine', dosage: '10mg', frequency: 'daily', duration: '5 days' },
    ],
  },
  {
    name: 'Cardiac Check',
    notes:
      'Normal sinus rhythm on exam. Advised reducing caffeine intake, tracking symptoms, and urgent review if chest pain recurs.',
    rx: [
      { medicine: 'Magnesium Glycinate', dosage: '200mg', frequency: 'daily', duration: '14 days' },
    ],
  },
  {
    name: 'Migraine Relief',
    notes:
      'Episodic headache consistent with migraine. Hydration, sleep hygiene, and trigger diary discussed.',
    rx: [{ medicine: 'Ibuprofen', dosage: '400mg', frequency: 'as_needed', duration: '7 days' }],
  },
];

const DRUG_INTERACTION_RULES = [
  {
    pair: ['aspirin', 'ibuprofen'],
    msg: 'Interaction warning: Aspirin + Ibuprofen may increase GI bleeding risk and blunt aspirin effect.',
  },
  {
    pair: ['warfarin', 'aspirin'],
    msg: 'High-risk interaction: Warfarin + Aspirin significantly raises bleeding risk.',
  },
  {
    pair: ['warfarin', 'ibuprofen'],
    msg: 'High-risk interaction: Warfarin + Ibuprofen significantly raises GI bleeding risk.',
  },
  {
    allergyToken: 'amoxicillin',
    msg: 'Allergy check: Confirm patient has no penicillin allergy before prescribing Amoxicillin.',
  },
  {
    allergyToken: 'penicillin',
    msg: 'Allergy check: Confirm penicillin allergy status before prescribing.',
  },
];

function checkDrugWarnings(meds, patientAllergies = []) {
  const lower = meds.map((m) => String(m || '').toLowerCase()).filter(Boolean);
  const allergiesLower = (patientAllergies || []).map((a) => String(a).toLowerCase());
  const warnings = [];
  for (const rule of DRUG_INTERACTION_RULES) {
    if (rule.pair) {
      if (rule.pair.every((drug) => lower.some((m) => m.includes(drug)))) {
        warnings.push(rule.msg);
      }
    } else if (rule.allergyToken && lower.some((m) => m.includes(rule.allergyToken))) {
      warnings.push(rule.msg);
    }
  }
  // Real patient allergy cross-check
  if (allergiesLower.length && lower.length) {
    for (const alg of allergiesLower) {
      if (
        lower.some(
          (m) => m.includes(alg) || (alg.includes('penicillin') && m.includes('amoxicillin'))
        )
      ) {
        warnings.push(`PATIENT ALLERGY ALERT: Patient has documented "${alg}" allergy!`);
      }
    }
  }
  return warnings;
}

function draftKey(apptId) {
  return `pulsecare_note_draft_${apptId}`;
}

export function getDoctorSearchItems(onSelectAppointment) {
  const seen = new Set();
  const items = [];
  for (const a of appointmentsCache) {
    const p = splitDateParts(a.slot_start, a.timezone || 'Asia/Kolkata');
    items.push({
      label: `${a.patient_name} — ${p.day} ${p.month} ${p.time}`,
      meta: a.status.toUpperCase(),
      action: () => onSelectAppointment(a.id),
    });
    if (!seen.has(a.patient_email)) {
      seen.add(a.patient_email);
    }
  }
  return items;
}

function getInitials(name) {
  const parts = String(name || 'P')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return parts
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');
}

function splitDateParts(iso, timezone) {
  try {
    const dt = new Date(iso);
    return {
      day: new Intl.DateTimeFormat('en-GB', {
        day: 'numeric',
        ...(timezone ? { timeZone: timezone } : {}),
      }).format(dt),
      month: new Intl.DateTimeFormat('en-GB', {
        month: 'short',
        ...(timezone ? { timeZone: timezone } : {}),
      }).format(dt),
      weekday: new Intl.DateTimeFormat('en-GB', {
        weekday: 'short',
        ...(timezone ? { timeZone: timezone } : {}),
      }).format(dt),
      time: new Intl.DateTimeFormat('en-GB', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        ...(timezone ? { timeZone: timezone } : {}),
      }).format(dt),
      year: new Intl.DateTimeFormat('en-GB', {
        year: 'numeric',
        ...(timezone ? { timeZone: timezone } : {}),
      }).format(dt),
      ymd: new Intl.DateTimeFormat('en-CA', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        ...(timezone ? { timeZone: timezone } : {}),
      }).format(dt),
    };
  } catch {
    return { day: '--', month: '', weekday: '', time: '', year: '', ymd: '' };
  }
}

export function renderDoctorSidebarExtras(container, info) {
  container.replaceChildren();
  const tz = info?.timezone || 'Asia/Kolkata';
  const tzShort = tz === 'Asia/Kolkata' ? 'IST' : tz;

  const todayCard = document.createElement('div');
  todayCard.className = 'sidebar-meta-block';
  const todayLabel = document.createElement('span');
  todayLabel.className = 'sidebar-card-eyebrow';
  const nowParts = splitDateParts(new Date().toISOString(), tz);
  todayLabel.textContent = `Today · ${nowParts.weekday}, ${nowParts.day} ${nowParts.month}`;

  const todayTitle = document.createElement('p');
  todayTitle.className = 'sidebar-card-title';
  const todayCount = info?.todayCount || 0;
  todayTitle.textContent =
    todayCount === 0
      ? 'No appointments'
      : `${todayCount} appointment${todayCount === 1 ? '' : 's'} today`;

  todayCard.append(todayLabel, todayTitle);
  if (info?.nextSummary) {
    const sub = document.createElement('p');
    sub.className = 'sidebar-card-sub';
    sub.textContent = info.nextSummary;
    todayCard.appendChild(sub);
  }

  const hoursCard = document.createElement('div');
  hoursCard.className = 'sidebar-meta-block';
  const hEyebrow = document.createElement('span');
  hEyebrow.className = 'sidebar-card-eyebrow';
  hEyebrow.textContent = 'Clinic hours';
  const hTitle = document.createElement('p');
  hTitle.className = 'sidebar-card-title';
  const wh = info?.workingHours || { start: '09:00', end: '17:00' };
  hTitle.textContent = `${wh.start}–${wh.end}`;
  const hSub = document.createElement('p');
  hSub.className = 'sidebar-card-sub';
  hSub.textContent =
    info?.breakStart && info?.breakEnd
      ? `Break ${info.breakStart}–${info.breakEnd} · ${tzShort}`
      : `Continuous shift · ${tzShort}`;
  hoursCard.append(hEyebrow, hTitle, hSub);

  container.append(todayCard, hoursCard);
}

function openPatientHistoryDrawer(patientEmail, patientName, tz) {
  const wrap = document.createElement('div');
  wrap.className = 'stack-sm';
  const matches = appointmentsCache
    .filter((a) => a.patient_email === patientEmail)
    .sort((a, b) => new Date(b.slot_start).getTime() - new Date(a.slot_start).getTime());

  if (!matches.length) {
    const p = document.createElement('p');
    p.className = 'muted';
    p.textContent = 'No prior appointments recorded.';
    wrap.appendChild(p);
  } else {
    for (const m of matches) {
      const p = splitDateParts(m.slot_start, m.timezone || tz);
      const card = document.createElement('div');
      card.className = 'list-card stack-xs';
      const top = document.createElement('div');
      top.className = 'list-card-top';
      const d = document.createElement('strong');
      d.textContent = `${p.day} ${p.month} ${p.year} · ${p.time}`;
      const b = document.createElement('span');
      b.className = `badge status-${m.status}`;
      b.textContent = m.status.toUpperCase();
      top.append(d, b);
      card.appendChild(top);

      if (m.symptom_summary?.symptoms) {
        const s = document.createElement('p');
        s.className = 'muted';
        s.textContent = `Symptoms: ${m.symptom_summary.symptoms}`;
        card.appendChild(s);
      }
      if (m.visit_note?.notes) {
        const n = document.createElement('p');
        n.style.margin = '0';
        n.textContent = `Notes: ${m.visit_note.notes}`;
        card.appendChild(n);
      }
      if (Array.isArray(m.visit_note?.prescription) && m.visit_note.prescription.length) {
        const ul = document.createElement('ul');
        ul.className = 'compact-list';
        m.visit_note.prescription.forEach((rx) => {
          const li = document.createElement('li');
          li.textContent = `${rx.medicine} ${rx.dosage} — ${String(rx.frequency).replace(/_/g, ' ')} (${rx.duration})`;
          ul.appendChild(li);
        });
        card.appendChild(ul);
      }
      wrap.appendChild(card);
    }
  }

  openSideDrawer(`Patient history · ${patientName}`, wrap);
}

export async function renderDoctorDashboard(container, publicConfig, callbacks, options = {}) {
  container.replaceChildren(createSkeletonList(3));
  const tz = publicConfig?.clinicTimezone || 'Asia/Kolkata';

  let doctorProfile = null;
  try {
    const meRes = await apiFetch('/auth/me');
    doctorProfile = meRes.user?.doctor_profile || null;
  } catch {
    // non-fatal
  }

  container.replaceChildren();

  const header = document.createElement('header');
  header.className = 'greeting-row greeting-row-clean';
  const hLeft = document.createElement('div');
  const h1 = document.createElement('h1');
  h1.className = 'greeting-title';
  h1.textContent = 'Doctor Agenda';
  const sub = document.createElement('p');
  sub.className = 'greeting-sub';
  sub.textContent = 'Loading agenda summary...';
  hLeft.append(h1, sub);
  header.append(hLeft);
  container.appendChild(header);

  const grid = document.createElement('div');
  grid.className = 'patient-grid';

  const apptsCard = document.createElement('section');
  apptsCard.className = 'card stack-md';

  const cardHead = document.createElement('div');
  cardHead.className = 'list-card-top';
  const cardTitle = document.createElement('h2');
  cardTitle.textContent = 'Appointments';

  const controls = document.createElement('div');
  controls.className = 'range-btn-group';
  const dateInput = document.createElement('input');
  dateInput.type = 'date';
  dateInput.className = 'input';
  dateInput.style.width = 'auto';
  dateInput.style.minHeight = '36px';
  dateInput.value = options.focusDate || '';
  dateInput.setAttribute('aria-label', 'Filter agenda by date');

  const todayBtn = document.createElement('button');
  todayBtn.type = 'button';
  todayBtn.className = 'range-btn';
  todayBtn.textContent = 'Today';
  const allBtn = document.createElement('button');
  allBtn.type = 'button';
  allBtn.className = `range-btn ${!dateInput.value ? 'active' : ''}`;
  allBtn.textContent = 'All upcoming';

  const listModeBtn = document.createElement('button');
  listModeBtn.type = 'button';
  listModeBtn.className = `range-btn ${viewMode === 'list' ? 'active' : ''}`;
  listModeBtn.textContent = 'List';
  const weekModeBtn = document.createElement('button');
  weekModeBtn.type = 'button';
  weekModeBtn.className = `range-btn ${viewMode === 'week' ? 'active' : ''}`;
  weekModeBtn.textContent = 'Week';

  controls.append(dateInput, todayBtn, allBtn, listModeBtn, weekModeBtn);
  cardHead.append(cardTitle, controls);

  const list = document.createElement('div');
  list.className = 'stack-sm';
  apptsCard.append(cardHead, list);

  const rightCol = document.createElement('div');
  rightCol.className = 'patient-right-col';

  grid.append(apptsCard, rightCol);
  container.appendChild(grid);

  function syncSidebar(allAppts) {
    const todayStr = formatDateOnly(new Date());
    const todayCount = allAppts.filter((a) => {
      const p = splitDateParts(a.slot_start, a.timezone || tz);
      return p.ymd === todayStr && a.status !== 'cancelled';
    }).length;
    const nextActive = allAppts.find((a) => a.status === 'confirmed' || a.status === 'held');
    let nextSummary = '';
    if (nextActive) {
      const p = splitDateParts(nextActive.slot_start, nextActive.timezone || tz);
      nextSummary = `Next: ${p.day} ${p.month} at ${p.time} (${nextActive.status === 'held' ? 'held, not yet confirmed' : 'confirmed'})`;
    }
    if (callbacks?.onDoctorMeta) {
      callbacks.onDoctorMeta({
        timezone: doctorProfile?.timezone || tz,
        workingHours: doctorProfile?.working_hours || { start: '09:00', end: '17:00' },
        breakStart: doctorProfile?.break_start || null,
        breakEnd: doctorProfile?.break_end || null,
        todayCount,
        nextSummary,
      });
    }
  }

  function syncOverviewSummary(allAppts) {
    const upcomingCount = allAppts.filter(
      (a) => a.status === 'confirmed' || a.status === 'held'
    ).length;
    const completedCount = allAppts.filter((a) => a.status === 'completed').length;
    const heldCount = allAppts.filter((a) => a.status === 'held').length;
    const cancelledCount = allAppts.filter((a) => a.status === 'cancelled').length;
    const upLabel =
      upcomingCount === 0
        ? 'No upcoming visits'
        : `${upcomingCount} upcoming visit${upcomingCount === 1 ? '' : 's'}`;
    sub.textContent = `${upLabel}. ${completedCount} completed, ${heldCount} held, ${cancelledCount} cancelled.`;
  }

  function renderRightCol(allAppts) {
    rightCol.replaceChildren();
    const nextAppt = allAppts.find((a) => a.status === 'confirmed' || a.status === 'held') || null;

    const hero = document.createElement('section');
    hero.className = 'card next-agenda-compact stack-xs';
    const top = document.createElement('div');
    top.className = 'list-card-top';
    const eye = document.createElement('span');
    eye.className = 'next-visit-card-eyebrow';
    eye.textContent = 'Next on agenda';
    top.appendChild(eye);
    if (nextAppt) {
      const statusInline = document.createElement('span');
      statusInline.className = `agenda-status-inline status-${nextAppt.status}`;
      const dot = document.createElement('span');
      dot.className = 'status-dot-inline';
      dot.setAttribute('aria-hidden', 'true');
      const lbl = nextAppt.status.charAt(0).toUpperCase() + nextAppt.status.slice(1).toLowerCase();
      statusInline.append(dot, document.createTextNode(lbl));
      top.appendChild(statusInline);
      const p = splitDateParts(nextAppt.slot_start, nextAppt.timezone || tz);
      const dt = document.createElement('strong');
      dt.className = 'next-agenda-title';
      dt.textContent = `${p.weekday}, ${p.day} ${p.month} · ${p.time}`;
      const subDoc = document.createElement('p');
      subDoc.className = 'muted';
      subDoc.textContent = `${nextAppt.patient_name} · ${nextAppt.status === 'held' ? 'awaiting confirmation' : 'confirmed visit'}`;
      hero.append(top, dt, subDoc);
    } else {
      const dt = document.createElement('strong');
      dt.className = 'next-agenda-title';
      dt.textContent = 'Clear schedule';
      const subDoc = document.createElement('p');
      subDoc.className = 'muted';
      subDoc.textContent = 'No upcoming holds or confirmed visits.';
      hero.append(top, dt, subDoc);
    }

    const snapCard = document.createElement('section');
    snapCard.className = 'card stack-xs';
    const snapTitle = document.createElement('h3');
    snapTitle.textContent = 'Patient snapshot';
    snapCard.appendChild(snapTitle);

    const active = allAppts.find((a) => a.id === selectedApptId) || allAppts[0] || null;
    if (active) {
      const p = splitDateParts(active.slot_start, active.timezone || tz);
      const firstRx = active.visit_note?.prescription?.[0]
        ? `${active.visit_note.prescription[0].medicine} ${active.visit_note.prescription[0].dosage}`
        : 'None recorded';
      const reason =
        active.symptom_summary?.ai_summary?.chief_complaint ||
        active.symptom_summary?.symptoms ||
        '—';
      [
        ['Name', active.patient_name],
        ['Last visit', `${p.day} ${p.month} ${p.year}`],
        ['Reason', reason],
        ['Prescription', firstRx],
      ].forEach(([k, v]) => {
        const r = document.createElement('div');
        r.className = 'snapshot-row snapshot-row-wrap';
        const ks = document.createElement('span');
        ks.textContent = k;
        const vs = document.createElement('strong');
        vs.textContent = v;
        r.append(ks, vs);
        snapCard.appendChild(r);
      });

      const histBtn = document.createElement('button');
      histBtn.type = 'button';
      histBtn.className = 'text-link-primary';
      histBtn.style.marginTop = '0.35rem';
      histBtn.textContent = 'View full patient history →';
      histBtn.addEventListener('click', () =>
        openPatientHistoryDrawer(active.patient_email, active.patient_name, tz)
      );
      snapCard.appendChild(histBtn);
    } else {
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = 'Select an appointment to inspect patient details.';
      snapCard.appendChild(p);
    }

    rightCol.append(hero, snapCard);
  }

  function renderWeekView(appts) {
    list.replaceChildren();
    const weekGrid = document.createElement('div');
    weekGrid.className = 'week-grid';
    const base = dateInput.value ? new Date(`${dateInput.value}T12:00:00Z`) : new Date();
    for (let i = 0; i < 7; i++) {
      const d = new Date(base.getTime() + i * 86_400_000);
      const ymd = formatDateOnly(d);
      const col = document.createElement('div');
      col.className = 'week-col';
      const head = document.createElement('div');
      head.className = 'week-col-head';
      head.textContent = new Intl.DateTimeFormat('en-GB', {
        weekday: 'short',
        day: 'numeric',
        month: 'short',
      }).format(d);
      col.appendChild(head);

      const dayAppts = appts.filter(
        (a) => splitDateParts(a.slot_start, a.timezone || tz).ymd === ymd
      );
      if (!dayAppts.length) {
        const empty = document.createElement('span');
        empty.className = 'meta-line';
        empty.textContent = 'Free';
        col.appendChild(empty);
      } else {
        dayAppts.forEach((a) => {
          const p = splitDateParts(a.slot_start, a.timezone || tz);
          const ev = document.createElement('button');
          ev.type = 'button';
          ev.className = `week-event-btn ${a.status}`;
          ev.textContent = `${p.time} · ${a.patient_name}`;
          ev.addEventListener('click', () => {
            selectedApptId = a.id;
            viewMode = 'list';
            listModeBtn.classList.add('active');
            weekModeBtn.classList.remove('active');
            renderView(appointmentsCache);
            renderRightCol(appointmentsCache);
          });
          col.appendChild(ev);
        });
      }
      weekGrid.appendChild(col);
    }
    list.appendChild(weekGrid);
  }

  function renderView(appts) {
    if (viewMode === 'week') {
      renderWeekView(appts);
      return;
    }
    renderList(appts);
  }

  function renderList(appts) {
    list.replaceChildren();
    if (!appts.length) {
      const empty = document.createElement('div');
      empty.className = 'empty-state';
      const st = document.createElement('strong');
      st.textContent = dateInput.value ? 'No appointments today' : 'No appointments scheduled';
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = 'Switch back to all upcoming appointments or check the week calendar.';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn btn-primary btn-sm';
      btn.textContent = 'View all upcoming';
      btn.addEventListener('click', () => {
        dateInput.value = '';
        allBtn.classList.add('active');
        todayBtn.classList.remove('active');
        loadAgenda();
      });
      empty.append(st, p, btn);
      list.appendChild(empty);
      return;
    }

    if (!selectedApptId || !appts.some((a) => a.id === selectedApptId)) {
      selectedApptId = appts[0].id;
    }

    for (const a of appts) {
      const isExpanded = a.id === selectedApptId;
      const p = splitDateParts(a.slot_start, a.timezone || tz);

      const card = document.createElement('article');
      card.className = `agenda-card-row ${isExpanded ? 'expanded agenda-card-clean' : 'collapsed'}`;

      const head = document.createElement('div');
      head.className = 'agenda-patient-head';
      const headLeft = document.createElement('div');
      headLeft.className = 'agenda-head-left';

      const av = document.createElement('span');
      av.className = 'avatar-circle avatar-doc-soft';
      av.textContent = getInitials(a.patient_name);

      const info = document.createElement('div');
      const pName = document.createElement('strong');
      pName.textContent = a.patient_name;
      const meta = document.createElement('div');
      meta.className = 'meta-line';
      meta.textContent = `${p.day} ${p.month}${p.year && p.year !== '2026' ? ` ${p.year}` : ''}, ${p.time} · ${a.patient_email}`;
      info.append(pName, meta);
      headLeft.append(av, info);

      const statusInline = document.createElement('span');
      statusInline.className = `agenda-status-inline status-${a.status}`;
      const stDot = document.createElement('span');
      stDot.className = 'status-dot-inline';
      stDot.setAttribute('aria-hidden', 'true');
      const cleanStatus = String(a.status || '').replace(/_/g, ' ');
      const statusText = cleanStatus.charAt(0).toUpperCase() + cleanStatus.slice(1).toLowerCase();
      statusInline.append(stDot, document.createTextNode(statusText));
      head.append(headLeft, statusInline);
      card.appendChild(head);

      if (!isExpanded) {
        card.addEventListener('click', () => {
          selectedApptId = a.id;
          renderView(appts);
          renderRightCol(appts);
        });
        list.appendChild(card);
        continue;
      }

      if (a.symptom_summary || (a.patient_allergies && a.patient_allergies.length)) {
        const intakeSec = document.createElement('div');
        intakeSec.className = 'doc-section stack-xs';
        if (a.patient_allergies?.length || a.patient_conditions?.length) {
          const alBox = document.createElement('div');
          alBox.className = 'warning-box';
          const parts = [];
          if (a.patient_allergies?.length)
            parts.push(`Allergies: ${a.patient_allergies.join(', ')}`);
          if (a.patient_conditions?.length)
            parts.push(`Conditions: ${a.patient_conditions.join(', ')}`);
          alBox.textContent = parts.join(' · ');
          intakeSec.appendChild(alBox);
        }
        if (a.symptom_summary) {
          const top = document.createElement('div');
          top.className = 'doc-section-head';
          const lbl = document.createElement('strong');
          lbl.className = 'doc-section-title';
          lbl.textContent = 'Symptoms and intake';
          const urgency = a.symptom_summary.ai_summary?.urgency;
          top.appendChild(lbl);
          if (urgency) {
            const uWrap = document.createElement('span');
            uWrap.className = `urgency-inline urgency-${String(urgency).toLowerCase()}`;
            const uDot = document.createElement('span');
            uDot.className = 'status-dot-inline';
            uDot.setAttribute('aria-hidden', 'true');
            uWrap.append(
              uDot,
              document.createTextNode(
                `${urgency.charAt(0).toUpperCase() + urgency.slice(1).toLowerCase()} urgency`
              )
            );
            top.appendChild(uWrap);
          }
          const raw = document.createElement('p');
          raw.className = 'doc-intake-raw';
          raw.textContent = a.symptom_summary.symptoms;
          intakeSec.append(top, raw);
          if (a.symptom_summary.ai_summary?.chief_complaint) {
            const synth = document.createElement('p');
            synth.className = 'muted';
            synth.textContent = `Summary: ${a.symptom_summary.ai_summary.chief_complaint}`;
            intakeSec.appendChild(synth);
          }
          const srcLine = document.createElement('span');
          srcLine.className = 'meta-line';
          srcLine.textContent =
            a.symptom_summary.ai_source === 'llm'
              ? 'AI-generated summary · not medical advice'
              : 'Rules-based fallback';
          intakeSec.appendChild(srcLine);
        }
        card.appendChild(intakeSec);
      }

      if (a.status === 'confirmed' || a.status === 'completed') {
        const form = document.createElement('form');
        form.className = 'doc-agenda-form';
        form.noValidate = true;

        // Section: Vitals (labeled inputs with example placeholders)
        const vitalsSec = document.createElement('div');
        vitalsSec.className = 'doc-section stack-xs';
        const vHead = document.createElement('strong');
        vHead.className = 'doc-section-title';
        vHead.textContent = 'Vitals';
        const vitalsGrid = document.createElement('div');
        vitalsGrid.className = 'vitals-grid';
        const mkVitalField = (lblText, placeholder, val) => {
          const wrap = document.createElement('label');
          wrap.className = 'vital-field';
          const lbl = document.createElement('span');
          lbl.className = 'rx-col-label';
          lbl.textContent = lblText;
          const inp = Object.assign(document.createElement('input'), {
            className: 'input',
            placeholder,
            value: val || '',
          });
          wrap.append(lbl, inp);
          return { wrap, inp };
        };
        const fBp = mkVitalField('Blood pressure', '120/80', a.visit_note?.vitals?.bp);
        const fPulse = mkVitalField('Pulse (bpm)', '72', a.visit_note?.vitals?.pulse);
        const fTemp = mkVitalField('Temperature (°F)', '98.6', a.visit_note?.vitals?.temp);
        const fSpo2 = mkVitalField('SpO₂ (%)', '99', a.visit_note?.vitals?.spo2);
        const vBp = fBp.inp;
        const vPulse = fPulse.inp;
        const vTemp = fTemp.inp;
        const vSpo2 = fSpo2.inp;
        vitalsGrid.append(fBp.wrap, fPulse.wrap, fTemp.wrap, fSpo2.wrap);
        vitalsSec.append(vHead, vitalsGrid);

        // Section: Clinical notes + Use a template dropdown + Diagnosis tags
        const notesSec = document.createElement('div');
        notesSec.className = 'doc-section stack-xs';
        const nTop = document.createElement('div');
        nTop.className = 'doc-section-head';
        const nLeft = document.createElement('div');
        nLeft.className = 'doc-notes-label-wrap';
        const nLbl = document.createElement('label');
        nLbl.className = 'doc-section-title';
        nLbl.textContent = 'Clinical notes';
        const draftBadge = document.createElement('span');
        draftBadge.className = 'meta-line';
        nLeft.append(nLbl, draftBadge);

        const tplSelect = document.createElement('select');
        tplSelect.className = 'template-select';
        tplSelect.setAttribute('aria-label', 'Use a clinical note template');
        const defaultOpt = document.createElement('option');
        defaultOpt.value = '';
        defaultOpt.textContent = 'Use a template';
        tplSelect.appendChild(defaultOpt);
        CLINICAL_TEMPLATES.forEach((tpl, idx) => {
          const opt = document.createElement('option');
          opt.value = String(idx);
          opt.textContent = tpl.name;
          tplSelect.appendChild(opt);
        });
        nTop.append(nLeft, tplSelect);

        const savedDraft = (() => {
          try {
            return sessionStorage.getItem(draftKey(a.id));
          } catch {
            return null;
          }
        })();

        const notesInput = document.createElement('textarea');
        notesInput.className = 'input';
        notesInput.rows = 3;
        notesInput.placeholder = 'Enter clinical visit notes...';
        notesInput.value = savedDraft ?? (a.visit_note?.notes || '');
        if (savedDraft) draftBadge.textContent = 'Unsaved draft restored';

        const notesError = document.createElement('p');
        notesError.className = 'field-error hidden';

        let saveTimer;
        notesInput.addEventListener('input', () => {
          setFieldError(notesInput, notesError, '');
          clearTimeout(saveTimer);
          saveTimer = setTimeout(() => {
            try {
              sessionStorage.setItem(draftKey(a.id), notesInput.value);
              draftBadge.textContent = `Draft auto-saved ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
            } catch {
              // ignore
            }
          }, 400);
        });

        const diagSet = new Set(
          Array.isArray(a.visit_note?.diagnosis_tags) ? a.visit_note.diagnosis_tags : []
        );
        const diagRow = document.createElement('div');
        diagRow.className = 'diag-pills-row';
        const diagPrefix = document.createElement('span');
        diagPrefix.className = 'diag-prefix';
        diagPrefix.textContent = 'Add diagnosis:';
        diagRow.appendChild(diagPrefix);
        ['Hypertension', 'Palpitations', 'Acute URI', 'Migraine', 'Dermatitis'].forEach((tag) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `diag-pill ${diagSet.has(tag) ? 'active' : ''}`;
          btn.textContent = tag;
          btn.addEventListener('click', () => {
            if (diagSet.has(tag)) {
              diagSet.delete(tag);
              btn.classList.remove('active');
            } else {
              diagSet.add(tag);
              btn.classList.add('active');
            }
          });
          diagRow.appendChild(btn);
        });

        notesSec.append(nTop, notesInput, notesError, diagRow);

        // Section: Prescription
        const rxSec = document.createElement('div');
        rxSec.className = 'doc-section stack-xs';
        const rxHead = document.createElement('strong');
        rxHead.className = 'doc-section-title';
        rxHead.textContent = 'Prescription';

        const warningBox = document.createElement('div');
        warningBox.className = 'warning-box hidden';

        const rxWrap = document.createElement('div');
        rxWrap.className = 'stack-xs';
        const rxRows = [];

        const refreshDrugWarnings = () => {
          const warnings = checkDrugWarnings(
            rxRows.map((r) => r.med.value),
            a.patient_allergies || []
          );
          warningBox.replaceChildren();
          if (!warnings.length) {
            warningBox.classList.add('hidden');
            return;
          }
          warningBox.classList.remove('hidden');
          warnings.forEach((w) => {
            const line = document.createElement('div');
            line.textContent = `⚠ ${w}`;
            warningBox.appendChild(line);
          });
        };

        const addRxRow = (initial = {}) => {
          const row = document.createElement('div');
          row.className = 'rx-editor-grid drag-lift-item';
          const mkField = (lblText, el) => {
            const w = document.createElement('div');
            const l = document.createElement('span');
            l.className = 'rx-col-label';
            l.textContent = lblText;
            w.append(l, el);
            return w;
          };
          const med = document.createElement('input');
          med.className = 'input';
          med.placeholder = 'Medicine';
          med.value = initial.medicine || '';
          med.addEventListener('input', refreshDrugWarnings);
          const dose = document.createElement('input');
          dose.className = 'input';
          dose.placeholder = '200mg';
          dose.value = initial.dosage || '';
          const freq = document.createElement('select');
          freq.className = 'input';
          ['daily', 'twice_daily', 'three_times_daily', 'once', 'weekly', 'as_needed'].forEach(
            (f) => {
              const opt = document.createElement('option');
              opt.value = f;
              opt.textContent = f.replace(/_/g, ' ');
              if (initial.frequency === f) opt.selected = true;
              freq.appendChild(opt);
            }
          );
          const dur = document.createElement('input');
          dur.className = 'input';
          dur.placeholder = '14 days';
          dur.value = initial.duration || '';
          const rm = document.createElement('button');
          rm.type = 'button';
          rm.className = 'rx-remove-link';
          rm.textContent = 'Remove';
          const entry = { med, dose, freq, dur };
          rm.addEventListener('click', () => {
            const snapshot = {
              medicine: med.value,
              dosage: dose.value,
              frequency: freq.value,
              duration: dur.value,
            };
            const idx = rxRows.indexOf(entry);
            if (idx >= 0) rxRows.splice(idx, 1);
            collapseAndRemove(row);
            refreshDrugWarnings();
            showToast(`Removed ${snapshot.medicine || 'medicine'}.`, 'info', 4500, {
              onUndo: () => {
                addRxRow(snapshot);
                refreshDrugWarnings();
              },
            });
          });
          rxRows.push(entry);
          row.append(
            mkField('Medicine', med),
            mkField('Dose', dose),
            mkField('Frequency', freq),
            mkField('Duration', dur),
            rm
          );
          rxWrap.appendChild(row);
        };

        if (Array.isArray(a.visit_note?.prescription)) {
          a.visit_note.prescription.forEach(addRxRow);
        }
        refreshDrugWarnings();

        tplSelect.addEventListener('change', () => {
          const val = tplSelect.value;
          if (val === '') return;
          const tpl = CLINICAL_TEMPLATES[Number(val)];
          if (!tpl) return;
          notesInput.value = tpl.notes;
          rxWrap.replaceChildren();
          rxRows.length = 0;
          tpl.rx.forEach(addRxRow);
          refreshDrugWarnings();
          draftBadge.textContent = `Applied "${tpl.name}" template`;
          tplSelect.value = '';
        });

        const rxLinksRow = document.createElement('div');
        rxLinksRow.className = 'btn-group';
        const addRxBtn = document.createElement('button');
        addRxBtn.type = 'button';
        addRxBtn.className = 'rx-add-link';
        addRxBtn.textContent = '+ Add medicine';
        addRxBtn.addEventListener('click', () => addRxRow());
        rxLinksRow.appendChild(addRxBtn);

        if (a.status === 'confirmed') {
          const noShowBtn = document.createElement('button');
          noShowBtn.type = 'button';
          noShowBtn.className = 'btn btn-danger-outline btn-sm';
          noShowBtn.textContent = 'Mark no-show';
          noShowBtn.addEventListener('click', async () => {
            try {
              await apiFetch(`/doctors/appointments/${a.id}/no-show`, { method: 'POST' });
              logClientActivity(`Marked ${a.patient_name} as no-show`);
              showToast('Marked as no-show.', 'info');
              loadAgenda();
            } catch (err) {
              showToast(err.message, 'error');
            }
          });
          rxLinksRow.appendChild(noShowBtn);
        }

        rxSec.append(rxHead, warningBox, rxWrap, rxLinksRow);

        // Card Footer
        const footer = document.createElement('div');
        footer.className = 'doc-card-footer';
        const footNote = document.createElement('span');
        footNote.className = 'meta-line';
        footNote.textContent =
          a.status === 'completed'
            ? 'This visit is already completed.'
            : 'Completes visit & notifies patient.';
        const saveBtn = document.createElement('button');
        saveBtn.type = 'submit';
        saveBtn.className = 'btn btn-primary';
        saveBtn.textContent = a.status === 'completed' ? 'Save changes' : 'Save notes & complete';
        footer.append(footNote, saveBtn);

        form.append(vitalsSec, notesSec, rxSec, footer);
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          const noteText = notesInput.value.trim();
          if (noteText.length < 5) {
            setFieldError(notesInput, notesError, 'Clinical notes must be at least 5 characters.');
            notesInput.focus();
            return;
          }
          const prescription = rxRows
            .map((r) => ({
              medicine: r.med.value.trim(),
              dosage: r.dose.value.trim(),
              frequency: r.freq.value,
              duration: r.dur.value.trim(),
            }))
            .filter((r) => r.medicine && r.dosage && r.duration);

          const vitals = {
            bp: vBp.value.trim() || undefined,
            pulse: vPulse.value.trim() || undefined,
            temp: vTemp.value.trim() || undefined,
            spo2: vSpo2.value.trim() || undefined,
          };

          setButtonLoading(saveBtn, true, 'Saving...');
          try {
            const res = await apiFetch(`/doctors/appointments/${a.id}/notes`, {
              method: 'POST',
              body: {
                doctor_notes: noteText,
                prescription,
                vitals,
                diagnosis_tags: Array.from(diagSet),
              },
            });
            try {
              sessionStorage.removeItem(draftKey(a.id));
            } catch {
              // ignore
            }
            logClientActivity(`Completed visit notes for ${a.patient_name}`);
            showToast(res.message, 'success');
            loadAgenda();
          } catch (err) {
            showToast(err.message, 'error');
          } finally {
            setButtonLoading(saveBtn, false);
          }
        });
        card.appendChild(form);
      }

      list.appendChild(card);
    }
  }

  async function loadAgenda() {
    list.replaceChildren(createSkeletonList(2));
    try {
      const qs = dateInput.value ? `?date=${encodeURIComponent(dateInput.value)}` : '';
      const data = await apiFetch(`/doctors/appointments${qs}`);
      appointmentsCache = data.appointments || [];
      if (options.focusAppointmentId) {
        selectedApptId = options.focusAppointmentId;
        options.focusAppointmentId = null;
      }
      syncOverviewSummary(appointmentsCache);
      syncSidebar(appointmentsCache);
      renderView(appointmentsCache);
      renderRightCol(appointmentsCache);
    } catch (err) {
      list.textContent = '';
      showToast(err.message, 'error');
    }
  }

  dateInput.addEventListener('change', () => {
    todayBtn.classList.toggle('active', dateInput.value === formatDateOnly(new Date()));
    allBtn.classList.toggle('active', !dateInput.value);
    loadAgenda();
  });
  todayBtn.addEventListener('click', () => {
    dateInput.value = formatDateOnly(new Date());
    todayBtn.classList.add('active');
    allBtn.classList.remove('active');
    loadAgenda();
  });
  allBtn.addEventListener('click', () => {
    dateInput.value = '';
    allBtn.classList.add('active');
    todayBtn.classList.remove('active');
    loadAgenda();
  });
  listModeBtn.addEventListener('click', () => {
    viewMode = 'list';
    listModeBtn.classList.add('active');
    weekModeBtn.classList.remove('active');
    renderView(appointmentsCache);
  });
  weekModeBtn.addEventListener('click', () => {
    viewMode = 'week';
    weekModeBtn.classList.add('active');
    listModeBtn.classList.remove('active');
    renderView(appointmentsCache);
  });

  await loadAgenda();
}
