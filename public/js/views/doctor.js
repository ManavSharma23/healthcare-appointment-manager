import { apiFetch } from '../api.js';
import {
  collapseAndRemove,
  createSkeletonList,
  formatDateOnly,
  logClientActivity,
  openSideDrawer,
  setButtonLoading,
  setFieldError,
  showToast,
} from '../dom.js';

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

  const todayCard = document.createElement('div');
  todayCard.className = 'sidebar-card';
  const todayLabel = document.createElement('span');
  todayLabel.className = 'sidebar-card-eyebrow';
  const nowParts = splitDateParts(new Date().toISOString(), tz);
  todayLabel.textContent = `Today · ${nowParts.weekday}, ${nowParts.day} ${nowParts.month}`;

  const todayTitle = document.createElement('p');
  todayTitle.className = 'sidebar-card-title';
  const todayCount = info?.todayCount || 0;
  todayTitle.textContent =
    todayCount === 0
      ? 'No appointments listed'
      : `${todayCount} appointment${todayCount === 1 ? '' : 's'} today`;

  todayCard.append(todayLabel, todayTitle);
  if (info?.nextSummary) {
    const sub = document.createElement('p');
    sub.className = 'sidebar-card-sub';
    sub.textContent = info.nextSummary;
    todayCard.appendChild(sub);
  }

  const hoursCard = document.createElement('div');
  hoursCard.className = 'sidebar-card';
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
      ? `Break ${info.breakStart}–${info.breakEnd}`
      : 'Continuous shift';
  const hTz = document.createElement('p');
  hTz.className = 'sidebar-card-sub';
  hTz.textContent = tz;
  hoursCard.append(hEyebrow, hTitle, hSub, hTz);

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
  header.className = 'greeting-row';
  const hLeft = document.createElement('div');
  const h1 = document.createElement('h1');
  h1.className = 'greeting-title';
  h1.textContent = 'Doctor Agenda';
  const sub = document.createElement('p');
  sub.className = 'greeting-sub';
  sub.textContent = 'Review intake summaries, submit clinical notes, and manage prescriptions.';
  hLeft.append(h1, sub);
  const pill = document.createElement('span');
  pill.className = 'clinic-pill';
  pill.textContent = `PulseCare Clinical Platform · ${doctorProfile?.timezone || tz}`;
  header.append(hLeft, pill);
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

  function renderRightCol(allAppts) {
    rightCol.replaceChildren();
    const nextAppt = allAppts.find((a) => a.status === 'confirmed' || a.status === 'held') || null;

    const hero = document.createElement('section');
    hero.className = 'next-visit-hero';
    const top = document.createElement('div');
    top.className = 'list-card-top';
    const eye = document.createElement('span');
    eye.className = 'next-visit-eyebrow';
    eye.textContent = 'NEXT ON AGENDA';
    top.appendChild(eye);
    if (nextAppt) {
      const b = document.createElement('span');
      b.className = 'badge badge-glass';
      b.textContent = nextAppt.status.toUpperCase();
      top.appendChild(b);
      const p = splitDateParts(nextAppt.slot_start, nextAppt.timezone || tz);
      const dt = document.createElement('p');
      dt.className = 'next-visit-date';
      dt.textContent = `${p.weekday}, ${p.day} ${p.month} · ${p.time}`;
      const subDoc = document.createElement('p');
      subDoc.className = 'next-visit-doc';
      subDoc.textContent = `${nextAppt.patient_name} · ${nextAppt.status === 'held' ? 'awaiting confirmation' : 'confirmed visit'}`;
      hero.append(top, dt, subDoc);
    } else {
      const dt = document.createElement('p');
      dt.className = 'next-visit-date';
      dt.textContent = 'Clear schedule';
      const subDoc = document.createElement('p');
      subDoc.className = 'next-visit-doc';
      subDoc.textContent = 'No upcoming holds or confirmed visits.';
      hero.append(top, dt, subDoc);
    }

    const ovCard = document.createElement('section');
    ovCard.className = 'card';
    const ovTitle = document.createElement('h3');
    ovTitle.textContent = 'Overview';
    const ovGrid = document.createElement('div');
    ovGrid.className = 'overview-mini-grid';
    [
      ['Completed', allAppts.filter((a) => a.status === 'completed').length],
      ['Held', allAppts.filter((a) => a.status === 'held').length],
      ['Cancelled', allAppts.filter((a) => a.status === 'cancelled').length],
    ].forEach(([lbl, count]) => {
      const box = document.createElement('div');
      box.className = 'overview-stat';
      const v = document.createElement('strong');
      v.textContent = String(count);
      const l = document.createElement('span');
      l.textContent = lbl;
      box.append(v, l);
      ovGrid.appendChild(box);
    });
    ovCard.append(ovTitle, ovGrid);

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
        ['Reason', reason.length > 36 ? `${reason.slice(0, 36)}…` : reason],
        ['Prescription', firstRx],
      ].forEach(([k, v]) => {
        const r = document.createElement('div');
        r.className = 'snapshot-row';
        const ks = document.createElement('span');
        ks.textContent = k;
        const vs = document.createElement('strong');
        vs.textContent = v;
        r.append(ks, vs);
        snapCard.appendChild(r);
      });

      const histBtn = document.createElement('button');
      histBtn.type = 'button';
      histBtn.className = 'btn btn-secondary btn-sm btn-block';
      histBtn.style.marginTop = '0.5rem';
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

    rightCol.append(hero, ovCard, snapCard);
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
      card.className = `agenda-card-row ${isExpanded ? 'expanded' : 'collapsed'}`;

      const head = document.createElement('div');
      head.className = 'agenda-head';
      const headLeft = document.createElement('div');
      headLeft.className = 'agenda-head-left';

      const dateCol = document.createElement('div');
      dateCol.className = 'date-pill-col';
      const dDay = document.createElement('strong');
      dDay.textContent = p.day;
      const dMon = document.createElement('span');
      dMon.textContent = p.month;
      dateCol.append(dDay, dMon);

      const av = document.createElement('span');
      av.className = 'avatar-square tone-2';
      av.textContent = getInitials(a.patient_name);

      const info = document.createElement('div');
      const pName = document.createElement('strong');
      pName.textContent = a.patient_name;
      const meta = document.createElement('div');
      meta.className = 'meta-line';
      meta.textContent = `${a.patient_email} · ${p.time}${p.year && p.year !== '2026' ? ` · ${p.year}` : ''}`;
      info.append(pName, meta);
      headLeft.append(dateCol, av, info);

      const statusBadge = document.createElement('span');
      statusBadge.className = `badge status-${a.status}`;
      statusBadge.textContent = a.status.replace(/_/g, ' ').toUpperCase();
      head.append(headLeft, statusBadge);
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
        const box = document.createElement('div');
        box.className = 'intake-box stack-xs';
        if (a.patient_allergies?.length || a.patient_conditions?.length) {
          const alBox = document.createElement('div');
          alBox.className = 'warning-box';
          const parts = [];
          if (a.patient_allergies?.length)
            parts.push(`Allergies: ${a.patient_allergies.join(', ')}`);
          if (a.patient_conditions?.length)
            parts.push(`Conditions: ${a.patient_conditions.join(', ')}`);
          alBox.textContent = parts.join(' · ');
          box.appendChild(alBox);
        }
        if (a.symptom_summary) {
          const top = document.createElement('div');
          top.className = 'list-card-top';
          const lbl = document.createElement('strong');
          lbl.textContent = 'Patient symptoms & intake summary';
          const urgency = a.symptom_summary.ai_summary?.urgency;
          top.appendChild(lbl);
          if (urgency) {
            const uBadge = document.createElement('span');
            uBadge.className =
              urgency === 'High'
                ? 'badge status-cancelled'
                : urgency === 'Medium'
                  ? 'badge badge-amber'
                  : 'badge badge-teal';
            uBadge.textContent = `URGENCY: ${urgency.toUpperCase()}`;
            top.appendChild(uBadge);
          }
          const raw = document.createElement('p');
          raw.style.margin = '0';
          raw.textContent = a.symptom_summary.symptoms;
          box.append(top, raw);
          if (a.symptom_summary.ai_summary?.chief_complaint) {
            const synth = document.createElement('p');
            synth.className = 'muted';
            synth.textContent = `Summary: ${a.symptom_summary.ai_summary.chief_complaint}`;
            box.appendChild(synth);
          }
          const srcLine = document.createElement('span');
          srcLine.className = 'meta-line';
          srcLine.textContent =
            a.symptom_summary.ai_source === 'llm'
              ? 'AI-generated summary · not medical advice'
              : 'Rules-based fallback';
          box.appendChild(srcLine);
        }
        card.appendChild(box);
      }

      if (a.status === 'confirmed' || a.status === 'completed') {
        const form = document.createElement('form');
        form.className = 'stack-sm';
        form.style.marginTop = '0.85rem';
        form.noValidate = true;

        // Template chips
        const tplRow = document.createElement('div');
        tplRow.className = 'chip-row';
        const tplLbl = document.createElement('span');
        tplLbl.className = 'meta-line';
        tplLbl.style.alignSelf = 'center';
        tplLbl.textContent = 'Templates:';
        tplRow.appendChild(tplLbl);

        const nTop = document.createElement('div');
        nTop.className = 'list-card-top';
        const nLbl = document.createElement('label');
        nLbl.className = 'meta-line';
        nLbl.style.fontWeight = '600';
        nLbl.textContent = 'Clinical notes';
        const draftBadge = document.createElement('span');
        draftBadge.className = 'meta-line';
        nTop.append(nLbl, draftBadge);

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
          rm.className = 'btn btn-danger-outline btn-sm';
          rm.style.minHeight = '42px';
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

        CLINICAL_TEMPLATES.forEach((tpl) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'symptom-chip';
          btn.textContent = tpl.name;
          btn.addEventListener('click', () => {
            notesInput.value = tpl.notes;
            rxWrap.replaceChildren();
            rxRows.length = 0;
            tpl.rx.forEach(addRxRow);
            refreshDrugWarnings();
            draftBadge.textContent = `Applied "${tpl.name}" template`;
          });
          tplRow.appendChild(btn);
        });

        const actions = document.createElement('div');
        actions.className = 'list-card-top';
        const leftActs = document.createElement('div');
        leftActs.className = 'btn-group';
        const addRxBtn = document.createElement('button');
        addRxBtn.type = 'button';
        addRxBtn.className = 'btn btn-secondary btn-sm';
        addRxBtn.textContent = '+ Add medicine';
        addRxBtn.addEventListener('click', () => addRxRow());
        leftActs.appendChild(addRxBtn);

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
          leftActs.appendChild(noShowBtn);
        }

        const saveBtn = document.createElement('button');
        saveBtn.type = 'submit';
        saveBtn.className = 'btn btn-primary';
        saveBtn.textContent = 'Save notes & complete';
        actions.append(leftActs, saveBtn);

        // Vitals & Diagnosis tags
        const vitalsGrid = document.createElement('div');
        vitalsGrid.className = 'vitals-grid';
        const vBp = Object.assign(document.createElement('input'), {
          className: 'input',
          placeholder: 'BP (120/80)',
          value: a.visit_note?.vitals?.bp || '',
          'aria-label': 'Blood pressure',
        });
        const vPulse = Object.assign(document.createElement('input'), {
          className: 'input',
          placeholder: 'Pulse (72 bpm)',
          value: a.visit_note?.vitals?.pulse || '',
          'aria-label': 'Pulse',
        });
        const vTemp = Object.assign(document.createElement('input'), {
          className: 'input',
          placeholder: 'Temp (98.6°F)',
          value: a.visit_note?.vitals?.temp || '',
          'aria-label': 'Temperature',
        });
        const vSpo2 = Object.assign(document.createElement('input'), {
          className: 'input',
          placeholder: 'SpO₂ (99%)',
          value: a.visit_note?.vitals?.spo2 || '',
          'aria-label': 'SpO2',
        });
        vitalsGrid.append(vBp, vPulse, vTemp, vSpo2);

        const diagSet = new Set(
          Array.isArray(a.visit_note?.diagnosis_tags) ? a.visit_note.diagnosis_tags : []
        );
        const diagRow = document.createElement('div');
        diagRow.className = 'chip-row';
        ['Hypertension', 'Palpitations', 'Acute URI', 'Migraine', 'Dermatitis'].forEach((tag) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = `symptom-chip ${diagSet.has(tag) ? 'active' : ''}`;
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

        form.append(
          tplRow,
          vitalsGrid,
          diagRow,
          nTop,
          notesInput,
          notesError,
          warningBox,
          rxWrap,
          actions
        );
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
