import { showToast } from './dom.js?v=20261228';

const TOUR_STEPS = [
  {
    role: 'patient',
    tab: 'patient',
    title: '1. Patient Booking & Atomic Holds',
    body: 'Choose a doctor, click any available slot, and click "Continue to symptoms". PostgreSQL holds the slot with a live countdown so concurrent requests can never double-book.',
  },
  {
    role: 'patient',
    tab: 'patient-prescriptions',
    title: '2. Medications, Reminders & Allergies',
    body: 'Patients can track daily medication doses with Undo toasts, view appointment reminders, and update their allergies & conditions for doctor safety checks.',
  },
  {
    role: 'doctor',
    tab: 'doctor',
    title: '3. Doctor Agenda, Vitals & Safety Alerts',
    body: 'Doctors switch between List and Week views, inspect patient history in a side drawer, record vitals & diagnosis tags, apply templates, and get live allergy/drug interaction alerts.',
  },
  {
    role: 'doctor',
    tab: 'analytics',
    title: '4. Live Insights & CSV Export',
    body: 'View 7-day / 30-day appointment volume, busiest start times, status breakdowns, and jump straight from "Needs attention" into the agenda.',
  },
  {
    role: 'admin',
    tab: 'admin',
    title: '5. Admin Roster & Leave Preview',
    body: 'Dark-slate + amber operations console: bulk-manage doctors, preview affected appointments before setting leave, and manage dead-letter notifications.',
  },
  {
    role: 'admin',
    tab: 'superadmin',
    title: '6. Super Admin, Config Diff & Demo Reset',
    body: 'Unlock the 15-minute elevated JWT session in 1 click, review before/after config diffs with Rollback, revoke active sessions, or reset demo data.',
  },
];

export function startDemoTour({ onSwitchRole }) {
  let stepIndex = 0;
  const prevFocus = document.activeElement;

  const card = document.createElement('div');
  card.className = 'tour-popover pop-in';
  card.setAttribute('role', 'dialog');
  card.setAttribute('aria-label', 'Guided demo tour');

  const top = document.createElement('div');
  top.className = 'list-card-top';
  const stepBadge = document.createElement('span');
  stepBadge.className = 'badge badge-teal';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'btn btn-secondary btn-sm';
  closeBtn.textContent = 'End tour';
  top.append(stepBadge, closeBtn);

  const titleEl = document.createElement('h3');
  titleEl.style.margin = '0';
  const bodyEl = document.createElement('p');
  bodyEl.className = 'muted';

  const footer = document.createElement('div');
  footer.className = 'list-card-top';
  const prevBtn = document.createElement('button');
  prevBtn.type = 'button';
  prevBtn.className = 'btn btn-secondary btn-sm';
  prevBtn.textContent = '← Back';
  const nextBtn = document.createElement('button');
  nextBtn.type = 'button';
  nextBtn.className = 'btn btn-primary btn-sm';
  footer.append(prevBtn, nextBtn);

  card.append(top, titleEl, bodyEl, footer);
  document.body.appendChild(card);

  const close = () => {
    document.removeEventListener('keydown', onKey);
    card.remove();
    if (prevFocus && typeof prevFocus.focus === 'function') prevFocus.focus();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };
  document.addEventListener('keydown', onKey);
  closeBtn.addEventListener('click', close);

  async function showStep(idx) {
    stepIndex = idx;
    const s = TOUR_STEPS[idx];
    stepBadge.textContent = `Tour ${idx + 1} of ${TOUR_STEPS.length}`;
    titleEl.textContent = s.title;
    bodyEl.textContent = s.body;
    prevBtn.disabled = idx === 0;
    nextBtn.textContent = idx === TOUR_STEPS.length - 1 ? 'Finish tour ✓' : 'Next step →';

    if (onSwitchRole) {
      await onSwitchRole(s.role, s.tab);
    }
  }

  prevBtn.addEventListener('click', () => {
    if (stepIndex > 0) showStep(stepIndex - 1);
  });
  nextBtn.addEventListener('click', () => {
    if (stepIndex < TOUR_STEPS.length - 1) {
      showStep(stepIndex + 1);
    } else {
      close();
      showToast('Tour complete! Explore freely in any role.', 'success');
    }
  });

  showStep(0);
  nextBtn.focus();
}
