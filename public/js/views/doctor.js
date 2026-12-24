import { apiFetch } from '../api.js';
import { formatDateOnly, formatLocalDateTime, setButtonLoading, showToast } from '../dom.js';

export async function renderDoctorDashboard(container) {
  container.replaceChildren();

  const card = document.createElement('section');
  card.className = 'card stack-md';

  const header = document.createElement('div');
  header.className = 'card-header';
  const titleWrap = document.createElement('div');
  const h2 = document.createElement('h2');
  h2.textContent = 'Doctor Agenda';
  const sub = document.createElement('p');
  sub.className = 'muted';
  sub.textContent = 'Review intake summaries, submit clinical notes, and manage prescriptions.';
  titleWrap.append(h2, sub);

  const controls = document.createElement('div');
  controls.className = 'btn-group';
  const dateInput = document.createElement('input');
  dateInput.type = 'date';
  dateInput.className = 'input';
  dateInput.value = '';
  dateInput.setAttribute('aria-label', 'Filter agenda by date');
  const allBtn = document.createElement('button');
  allBtn.type = 'button';
  allBtn.className = 'btn btn-secondary btn-sm';
  allBtn.textContent = 'All upcoming';
  const todayBtn = document.createElement('button');
  todayBtn.type = 'button';
  todayBtn.className = 'btn btn-secondary btn-sm';
  todayBtn.textContent = 'Today';
  controls.append(dateInput, todayBtn, allBtn);
  header.append(titleWrap, controls);

  const list = document.createElement('div');
  list.className = 'stack-md';
  card.append(header, list);
  container.appendChild(card);

  async function loadAgenda() {
    list.textContent = 'Loading agenda...';
    try {
      const qs = dateInput.value ? `?date=${encodeURIComponent(dateInput.value)}` : '';
      const data = await apiFetch(`/doctors/appointments${qs}`);
      const appts = data.appointments || [];
      list.replaceChildren();

      if (!appts.length) {
        const empty = document.createElement('p');
        empty.className = 'muted';
        empty.textContent = 'No appointments found for this filter.';
        list.appendChild(empty);
        return;
      }

      for (const a of appts) {
        const item = document.createElement('article');
        item.className = 'list-card stack-sm';

        const top = document.createElement('div');
        top.className = 'list-card-top';
        const info = document.createElement('div');
        const name = document.createElement('strong');
        name.textContent = a.patient_name;
        const meta = document.createElement('div');
        meta.className = 'meta-line';
        meta.textContent = `${a.patient_email} · ${formatLocalDateTime(a.slot_start, a.timezone)} (${a.timezone})`;
        info.append(name, meta);

        const badge = document.createElement('span');
        badge.className = `badge status-${a.status}`;
        badge.textContent = a.status.replace(/_/g, ' ');
        top.append(info, badge);
        item.appendChild(top);

        if (a.symptom_summary) {
          const box = document.createElement('div');
          box.className = 'detail-box';
          const hdr = document.createElement('div');
          hdr.className = 'detail-header';
          const lbl = document.createElement('strong');
          lbl.textContent = 'Patient symptoms & intake summary';
          const src = document.createElement('span');
          src.className =
            a.symptom_summary.ai_source === 'llm' ? 'badge badge-teal' : 'badge badge-slate';
          src.textContent =
            a.symptom_summary.ai_status === 'pending'
              ? 'Generating...'
              : a.symptom_summary.ai_source === 'llm'
                ? 'AI-generated · Not advice'
                : 'Rules-based fallback';
          hdr.append(lbl, src);
          const raw = document.createElement('p');
          raw.textContent = a.symptom_summary.symptoms;
          box.append(hdr, raw);
          if (a.symptom_summary.ai_summary?.chief_complaint) {
            const synth = document.createElement('p');
            synth.className = 'muted';
            synth.textContent = `Summary: ${a.symptom_summary.ai_summary.chief_complaint} (Urgency: ${a.symptom_summary.ai_summary.urgency})`;
            box.appendChild(synth);
          }
          item.appendChild(box);
        }

        if (a.status === 'confirmed' || a.status === 'completed') {
          const form = document.createElement('form');
          form.className = 'stack-sm';
          const notesInput = document.createElement('textarea');
          notesInput.className = 'input';
          notesInput.rows = 3;
          notesInput.required = true;
          notesInput.minLength = 5;
          notesInput.placeholder = 'Enter clinical visit notes...';
          notesInput.value = a.visit_note?.notes || '';
          notesInput.setAttribute('aria-label', `Clinical notes for ${a.patient_name}`);

          // Dynamic prescription builder
          const rxWrap = document.createElement('div');
          rxWrap.className = 'stack-xs';
          const rxRows = [];

          const addRxRow = (initial = {}) => {
            const row = document.createElement('div');
            row.className = 'form-row';
            const med = document.createElement('input');
            med.className = 'input';
            med.placeholder = 'Medicine';
            med.value = initial.medicine || '';
            const dose = document.createElement('input');
            dose.className = 'input';
            dose.placeholder = 'Dosage (e.g. 500mg)';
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
            dur.placeholder = 'Duration (e.g. 7 days)';
            dur.value = initial.duration || '';
            const rm = document.createElement('button');
            rm.type = 'button';
            rm.className = 'btn btn-secondary btn-sm';
            rm.textContent = 'Remove';
            rm.addEventListener('click', () => {
              const idx = rxRows.indexOf(entry);
              if (idx >= 0) rxRows.splice(idx, 1);
              row.remove();
            });
            const entry = { med, dose, freq, dur };
            rxRows.push(entry);
            row.append(med, dose, freq, dur, rm);
            rxWrap.appendChild(row);
          };

          if (Array.isArray(a.visit_note?.prescription)) {
            a.visit_note.prescription.forEach(addRxRow);
          }

          const actions = document.createElement('div');
          actions.className = 'btn-group';
          const addRxBtn = document.createElement('button');
          addRxBtn.type = 'button';
          addRxBtn.className = 'btn btn-secondary btn-sm';
          addRxBtn.textContent = '+ Add medicine';
          addRxBtn.addEventListener('click', () => addRxRow());

          const saveBtn = document.createElement('button');
          saveBtn.type = 'submit';
          saveBtn.className = 'btn btn-primary btn-sm';
          saveBtn.textContent = 'Save notes & complete';
          actions.append(addRxBtn, saveBtn);

          if (a.status === 'confirmed') {
            const noShowBtn = document.createElement('button');
            noShowBtn.type = 'button';
            noShowBtn.className = 'btn btn-danger btn-sm';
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
            actions.appendChild(noShowBtn);
          }

          form.append(notesInput, rxWrap, actions);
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
          item.appendChild(form);
        }

        list.appendChild(item);
      }
    } catch (err) {
      list.textContent = '';
      showToast(err.message, 'error');
    }
  }

  dateInput.addEventListener('change', loadAgenda);
  todayBtn.addEventListener('click', () => {
    dateInput.value = formatDateOnly(new Date());
    loadAgenda();
  });
  allBtn.addEventListener('click', () => {
    dateInput.value = '';
    loadAgenda();
  });

  await loadAgenda();
}
