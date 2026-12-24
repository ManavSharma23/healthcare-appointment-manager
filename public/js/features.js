// Interactive Engineering Highlight Diagrams on /features

// 1. Concurrency Lock Simulation
const lockBtn = document.getElementById('featSimLockBtn');
const lockA = document.getElementById('featLockA');
const lockB = document.getElementById('featLockB');
if (lockBtn && lockA && lockB) {
  lockBtn.addEventListener('click', () => {
    lockBtn.disabled = true;
    lockA.textContent = '… locking';
    lockB.textContent = '… locking';
    window.setTimeout(() => {
      lockA.textContent = '✓ held (201)';
      lockB.textContent = '✕ 409 rejected';
      lockBtn.disabled = false;
    }, 320);
  });
}

// 2. Outbox Trace
const outboxBtn = document.getElementById('featSimOutboxBtn');
const outboxSteps = Array.from(document.querySelectorAll('[data-outbox-step]'));
if (outboxBtn && outboxSteps.length) {
  outboxBtn.addEventListener('click', () => {
    outboxBtn.disabled = true;
    outboxSteps.forEach((s) => s.classList.remove('eng-step-lit'));
    outboxSteps.forEach((s, idx) => {
      window.setTimeout(
        () => {
          s.classList.add('eng-step-lit');
          if (idx === outboxSteps.length - 1) outboxBtn.disabled = false;
        },
        120 + idx * 240
      );
    });
  });
}

// 3. Clickable Security Rules Inspector
const secPills = Array.from(document.querySelectorAll('[data-sec-pill]'));
const secDetail = document.getElementById('featSecDetail');
const SEC_RULES = {
  csp: "scriptSrc: ['self'], objectSrc: ['none'], frameAncestors: ['none']",
  cors: 'Exact origin allowlist + credentials: true + 403 CORS_DENIED',
  rate: 'express-rate-limit global + auth + AI demo tiers, 100kb JSON cap',
  dom: '0 innerHTML assignments across all public/js/*.js modules (textContent only)',
};
secPills.forEach((btn) => {
  btn.addEventListener('click', () => {
    secPills.forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    if (secDetail) secDetail.textContent = SEC_RULES[btn.dataset.secPill] || '';
  });
});

// 4. Live /health Probe
const probeBtn = document.getElementById('featProbeHealthBtn');
const healthOut = document.getElementById('featHealthOut');
if (probeBtn && healthOut) {
  probeBtn.addEventListener('click', async () => {
    probeBtn.disabled = true;
    healthOut.textContent = 'GET /health ...';
    const t0 = performance.now();
    try {
      const res = await fetch('/health');
      const data = await res.json();
      const ms = Math.round(performance.now() - t0);
      healthOut.textContent = `${res.status} OK (${ms}ms) · ${JSON.stringify(data)}`;
    } catch (err) {
      healthOut.textContent = `Probe failed: ${err.message}`;
    }
    probeBtn.disabled = false;
  });
}
