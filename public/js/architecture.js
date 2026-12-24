const prefersReducedMotion = () =>
  window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const STAGE_CODE = {
  hold: `CREATE UNIQUE INDEX uniq_doc_slot ON appointments (doctor_id, slot_start)\nWHERE status IN ('held', 'confirmed');`,
  outbox: `await prisma.$transaction(async (tx) => {\n  const appt = await tx.appointment.create({ data: { doctorId, slotStart, status: 'held' } });\n  await tx.outboxEvent.create({ data: { type: 'APPOINTMENT_HELD', payload: { id: appt.id } } });\n});`,
  worker: `SELECT * FROM outbox_events\nWHERE status = 'pending' AND attempts < 3\nORDER BY created_at ASC LIMIT 10\nFOR UPDATE SKIP LOCKED;`,
};

const board = document.getElementById('archStoryBoard');
const codeEl = document.getElementById('archStoryCode');
const tooltipBar = document.getElementById('archTooltipBar');
const breakToggle = document.getElementById('breakEmailToggle');
const runBtn = document.getElementById('runArchRaceBtn');
const stepBtn = document.getElementById('stepRaceBtn');
const stepTabs = Array.from(document.querySelectorAll('.arch-step-tab'));

const nodeA = document.getElementById('nodePatientA');
const nodeB = document.getElementById('nodePatientB');
const nodeConflict = document.getElementById('nodeConflict');
const nodeApi = document.getElementById('nodeApi');
const nodeTxBox = document.getElementById('nodeTxBox');
const nodeAppointments = document.getElementById('nodeAppointments');
const nodeOutbox = document.getElementById('nodeOutbox');
const nodeLock = document.getElementById('nodeUniqueLock');
const lockIcon = document.getElementById('lockIcon');
const nodeWorker = document.getElementById('nodeWorker');
const nodeDeadLetter = document.getElementById('nodeDeadLetter');
const deadLetterSub = document.getElementById('deadLetterSub');
const nodeEmail = document.getElementById('nodeEmail');
const emailStatus = document.getElementById('emailStatusLabel');
const nodeCalendar = document.getElementById('nodeCalendar');
const calendarStatus = document.getElementById('calendarStatusLabel');
const nodeTriage = document.getElementById('nodeTriage');
const triageStatus = document.getElementById('triageStatusLabel');

let currentStep = 0; // 0 idle, 1 racing, 2 lock+conflict, 3 tx, 4 worker fanout
let timers = [];

function clearRaceTimers() {
  timers.forEach((id) => window.clearTimeout(id));
  timers = [];
}

function setStageHighlight(stageKey) {
  stepTabs.forEach((tab) => {
    const active = tab.dataset.stage === stageKey;
    tab.classList.toggle('active', active);
    tab.setAttribute('aria-selected', String(active));
  });

  if (board) board.dataset.focusStage = stageKey || '';
  if (codeEl && STAGE_CODE[stageKey]) {
    codeEl.replaceChildren();
    const code = document.createElement('code');
    code.textContent = STAGE_CODE[stageKey];
    codeEl.appendChild(code);
  }
}

function resetVisualState() {
  clearRaceTimers();
  currentStep = 0;
  [
    nodeA,
    nodeB,
    nodeConflict,
    nodeApi,
    nodeTxBox,
    nodeAppointments,
    nodeOutbox,
    nodeLock,
    nodeWorker,
    nodeDeadLetter,
    nodeEmail,
    nodeCalendar,
    nodeTriage,
  ].forEach((n) => {
    n?.classList.remove(
      'is-pulsing',
      'is-win',
      'is-lose',
      'is-shaking',
      'is-locked',
      'is-tx-lit',
      'is-dead-active'
    );
  });
  if (lockIcon) lockIcon.textContent = '🔓';
  if (emailStatus) emailStatus.textContent = 'sent';
  if (calendarStatus) calendarStatus.textContent = 'synced';
  if (triageStatus) triageStatus.textContent = 'async';
  if (deadLetterSub) deadLetterSub.textContent = 'max 3 attempts';
}

function applyStep(step) {
  currentStep = step;
  const breakEmail = Boolean(breakToggle?.checked);

  if (step === 1) {
    setStageHighlight('hold');
    nodeA?.classList.add('is-pulsing');
    nodeB?.classList.add('is-pulsing');
    nodeApi?.classList.add('is-pulsing');
    if (tooltipBar)
      tooltipBar.textContent =
        'Step 1: Patient A and Patient B send parallel hold requests to the API.';
  } else if (step === 2) {
    setStageHighlight('hold');
    nodeA?.classList.remove('is-pulsing');
    nodeB?.classList.remove('is-pulsing');
    nodeA?.classList.add('is-win');
    nodeLock?.classList.add('is-locked');
    if (lockIcon) lockIcon.textContent = '🔒';
    nodeB?.classList.add('is-lose', 'is-shaking');
    nodeConflict?.classList.add('is-lose');
    if (tooltipBar)
      tooltipBar.textContent =
        'Step 2: uniq_doc_slot locks for Patient A (held). Patient B gets 409 Conflict.';
  } else if (step === 3) {
    setStageHighlight('outbox');
    nodeTxBox?.classList.add('is-tx-lit');
    nodeAppointments?.classList.add('is-win');
    nodeOutbox?.classList.add('is-win');
    if (tooltipBar)
      tooltipBar.textContent =
        'Step 3: appointments + outbox commit together in ONE DB TRANSACTION.';
  } else if (step === 4) {
    setStageHighlight('worker');
    nodeWorker?.classList.add('is-win');
    nodeCalendar?.classList.add('is-win');
    nodeTriage?.classList.add('is-win');
    if (calendarStatus) calendarStatus.textContent = 'synced ✓';
    if (triageStatus) triageStatus.textContent = 'async ✓';

    if (breakEmail) {
      nodeEmail?.classList.add('is-lose', 'is-shaking');
      if (emailStatus) emailStatus.textContent = 'failed ✕';
      nodeDeadLetter?.classList.add('is-dead-active');
      if (deadLetterSub) deadLetterSub.textContent = 'retry 1 → 2 → 3 → dead letter';
      if (tooltipBar)
        tooltipBar.textContent =
          'Step 4: Email failed 3 retries and moved safely to dead letter; Calendar & Triage succeeded ✓.';
    } else {
      nodeEmail?.classList.add('is-win');
      if (emailStatus) emailStatus.textContent = 'sent ✓';
      if (tooltipBar)
        tooltipBar.textContent =
          'Step 4: Worker drained outbox via SKIP LOCKED → Email ✓, Calendar ✓, AI triage ✓.';
    }
  }
}

function runFullRace() {
  resetVisualState();
  if (board) void board.offsetWidth;
  if (prefersReducedMotion()) {
    applyStep(2);
    applyStep(3);
    applyStep(4);
    if (runBtn) runBtn.textContent = '↻ Replay race';
    return;
  }

  if (runBtn) {
    runBtn.disabled = true;
    runBtn.textContent = 'Running...';
  }

  timers.push(window.setTimeout(() => applyStep(1), 60));
  timers.push(window.setTimeout(() => applyStep(2), 1000));
  timers.push(window.setTimeout(() => applyStep(3), 2150));
  timers.push(
    window.setTimeout(() => {
      applyStep(4);
      if (runBtn) {
        runBtn.disabled = false;
        runBtn.textContent = '↻ Replay race';
      }
    }, 3300)
  );
}

stepTabs.forEach((tab) => {
  tab.addEventListener('click', () => {
    setStageHighlight(tab.dataset.stage || 'hold');
  });
});

if (runBtn) {
  runBtn.addEventListener('click', runFullRace);
}

if (stepBtn) {
  stepBtn.addEventListener('click', () => {
    if (currentStep >= 4 || currentStep === 0) {
      resetVisualState();
      applyStep(1);
    } else {
      applyStep(currentStep + 1);
    }
  });
}

if (breakToggle) {
  breakToggle.addEventListener('change', () => {
    if (currentStep === 4) {
      nodeEmail?.classList.remove('is-win', 'is-lose', 'is-shaking');
      nodeDeadLetter?.classList.remove('is-dead-active');
      applyStep(4);
    }
  });
}

// Node hover / focus tooltips
document.querySelectorAll('[data-tooltip]').forEach((node) => {
  const showTip = () => {
    if (tooltipBar) tooltipBar.textContent = node.dataset.tooltip || '';
  };
  node.addEventListener('mouseenter', showTip);
  node.addEventListener('focus', showTip);
});

// Challenge cards: reveal Solution on scroll
const revealTargets = Array.from(document.querySelectorAll('.reveal-on-scroll'));
if (prefersReducedMotion() || !('IntersectionObserver' in window)) {
  revealTargets.forEach((el) => el.classList.add('is-visible'));
} else {
  const obs = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          obs.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.2 }
  );
  revealTargets.forEach((el) => obs.observe(el));
}

// Show clean final state immediately if reduced motion is enabled
if (prefersReducedMotion()) {
  applyStep(2);
  applyStep(3);
  applyStep(4);
}

// Exploded Stack View & Live ASCII Telemetry
const explodeBtn = document.getElementById('toggleExplodeBtn');
const explodedStage = document.getElementById('explodedStage');
if (explodeBtn && explodedStage) {
  explodeBtn.addEventListener('click', () => {
    const active = explodedStage.classList.toggle('is-exploded');
    explodeBtn.textContent = active ? 'Collapse layers' : 'Explode layers';
    explodeBtn.setAttribute('aria-pressed', String(active));
  });
}

const asciiBox = document.getElementById('archAsciiBox');
if (asciiBox) {
  const wave = [
    '____/\\____',
    '___/\\_____',
    '__/\\______',
    '_/\\_______',
    '______/\\__',
    '_____/\\___',
  ];
  let tick = 0;
  const renderAscii = () => {
    const w = wave[tick % wave.length];
    asciiBox.textContent = `ECG ${w}  |  PG_LOCK: uniq_doc_slot  |  WORKER: FOR UPDATE SKIP LOCKED`;
    tick++;
  };
  renderAscii();
  if (!prefersReducedMotion()) {
    const t = window.setInterval(renderAscii, 320);
    window.addEventListener('beforeunload', () => window.clearInterval(t));
  }
}
