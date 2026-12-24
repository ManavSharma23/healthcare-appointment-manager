import { apiFetch } from '../api.js';
import { formatDateOnly, setButtonLoading, showToast } from '../dom.js';

let appointmentsCache = [];
let selectedApptId = null;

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
    };
  } catch {
    return { day: '--', month: '', weekday: '', time: '', year: '' };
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
  const brk =
    info?.breakStart && info?.breakEnd ? `Break ${info.breakStart}–${info.breakEnd}\n` : '';
  hSub.textContent = brk ? `Break ${info.breakStart}–${info.breakEnd}` : 'Continuous shift';
  const hTz = document.createElement('p');
  hTz.className = 'sidebar-card-sub';
  hTz.textContent = tz;
  hoursCard.append(hEyebrow, hTitle, hSub, hTz);

  container.append(todayCard, hoursCard);
}

export async function renderDoctorDashboard(container, publicConfig, callbacks, options = {}) {
  container.replaceChildren();
  const tz = publicConfig?.clinicTimezone || 'Asia/Kolkata';

  // Fetch doctor profile for accurate clinic hours in sidebar
  let doctorProfile = null;
  try {
    const meRes = await apiFetch('/auth/me');
    doctorProfile = meRes.user?.doctor_profile || null;
  } catch {
    // non-fatal
  }

  // Greeting header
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

  // LEFT: Appointments card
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

  controls.append(dateInput, todayBtn, allBtn);
  cardHead.append(cardTitle, controls);

  const list = document.createElement('div');
  list.className = 'stack-sm';
  apptsCard.append(cardHead, list);

  // RIGHT: Next on agenda + Overview + Patient snapshot
  const rightCol = document.createElement('div');
  rightCol.className = 'patient-right-col';

  grid.append(apptsCard, rightCol);
  container.appendChild(grid);

  function syncSidebar(allAppts) {
    const todayStr = formatDateOnly(new Date());
    const todayCount = allAppts.filter((a) => {
      const p = splitDateParts(a.slot_start, a.timezone || tz);
      const localDay = new Intl.DateTimeFormat('en-CA', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        timeZone: a.timezone || tz,
      }).format(new Date(a.slot_start));
      return localDay === todayStr && a.status !== 'cancelled' && Boolean(p.day);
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

    // 1. Dark teal NEXT ON AGENDA card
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

    // 2. Overview mini KPI card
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

    // 3. Patient snapshot card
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
    } else {
      const p = document.createElement('p');
      p.className = 'muted';
      p.textContent = 'Select an appointment to inspect patient details.';
      snapCard.appendChild(p);
    }

    rightCol.append(hero, ovCard, snapCard);
  }

  function renderList(appts) {
    list.replaceChildren();
    if (!appts.length) {
      const empty = document.createElement('p');
      empty.className = 'muted';
      empty.textContent = 'No appointments found for this filter.';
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
          renderList(appts);
          renderRightCol(appts);
        });
        list.appendChild(card);
        continue;
      }

      // Expanded details
      if (a.symptom_summary) {
        const box = document.createElement('div');
        box.className = 'intake-box stack-xs';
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
        card.appendChild(box);
      }

      if (a.status === 'confirmed' || a.status === 'completed') {
        const form = document.createElement('form');
        form.className = 'stack-sm';
        form.style.marginTop = '0.85rem';

        const nLabel = document.createElement('label');
        nLabel.className = 'meta-line';
        nLabel.style.fontWeight = '600';
        nLabel.textContent = 'Clinical notes';
        const notesInput = document.createElement('textarea');
        notesInput.className = 'input';
        notesInput.rows = 3;
        notesInput.required = true;
        notesInput.minLength = 5;
        notesInput.placeholder = 'Enter clinical visit notes...';
        notesInput.value = a.visit_note?.notes || '';
        nLabel.appendChild(notesInput);

        const rxWrap = document.createElement('div');
        rxWrap.className = 'stack-xs';
        const rxRows = [];

        const addRxRow = (initial = {}) => {
          const row = document.createElement('div');
          row.className = 'rx-editor-grid';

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
            const idx = rxRows.indexOf(entry);
            if (idx >= 0) rxRows.splice(idx, 1);
            row.remove();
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

        form.append(nLabel, rxWrap, actions);
        form.addEventListener('submit', async (e) => {
          e.preventDefault();
          const prescription = rxRows
            .map((r) => ({
              medicine: r.med.value.trim(),
              dosage: r.dose.value.trim(),
              frequency: r.freq.value,
              duration: r.dur.value.trim(),
            }))
            .filter((r) => r.medicine && r.dosage && r.duration);

          setButtonLoading(saveBtn, true, 'Saving...');
          try {
            const res = await apiFetch(`/doctors/appointments/${a.id}/notes`, {
              method: 'POST',
              body: { doctor_notes: notesInput.value.trim(), prescription },
            });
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
    list.textContent = 'Loading agenda...';
    try {
      const qs = dateInput.value ? `?date=${encodeURIComponent(dateInput.value)}` : '';
      const data = await apiFetch(`/doctors/appointments${qs}`);
      appointmentsCache = data.appointments || [];
      if (options.focusAppointmentId) {
        selectedApptId = options.focusAppointmentId;
        options.focusAppointmentId = null;
      }
      syncSidebar(appointmentsCache);
      renderList(appointmentsCache);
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

  await loadAgenda();
}
