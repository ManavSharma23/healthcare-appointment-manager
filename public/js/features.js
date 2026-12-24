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

// 5. Particle Portrait Emblem (/features)
const pCanvas = document.getElementById('particlePortraitCanvas');
if (pCanvas && pCanvas.getContext) {
  const ctx = pCanvas.getContext('2d');
  const W = pCanvas.width;
  const H = pCanvas.height;
  const pts = [];

  // Build medical cross + pulse silhouette points
  for (let x = 88; x <= 152; x += 7) {
    for (let y = 24; y <= 106; y += 7) {
      const inVert = x >= 110 && x <= 130;
      const inHoriz = y >= 54 && y <= 76;
      if (inVert || inHoriz) {
        pts.push({
          ox: x,
          oy: y,
          x,
          y,
          vx: 0,
          vy: 0,
          color: inVert && inHoriz ? '#34d399' : '#6ee7b7',
        });
      }
    }
  }

  let mx = -999;
  let my = -999;
  pCanvas.addEventListener('mousemove', (e) => {
    const r = pCanvas.getBoundingClientRect();
    mx = ((e.clientX - r.left) / r.width) * W;
    my = ((e.clientY - r.top) / r.height) * H;
  });
  pCanvas.addEventListener('mouseleave', () => {
    mx = -999;
    my = -999;
  });

  const reduced =
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const drawFrame = () => {
    ctx.clearRect(0, 0, W, H);
    for (const p of pts) {
      if (!reduced) {
        const dx = p.x - mx;
        const dy = p.y - my;
        const dist = Math.hypot(dx, dy);
        if (dist < 42 && dist > 0.1) {
          const force = (42 - dist) / 42;
          p.vx += (dx / dist) * force * 2.4;
          p.vy += (dy / dist) * force * 2.4;
        }
        p.vx += (p.ox - p.x) * 0.08;
        p.vy += (p.oy - p.y) * 0.08;
        p.vx *= 0.82;
        p.vy *= 0.82;
        p.x += p.vx;
        p.y += p.vy;
      }
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
    }
    if (!reduced) requestAnimationFrame(drawFrame);
  };
  drawFrame();
}


// 5. Particle Portrait Emblem (/features)
const pCanvas = document.getElementById('particlePortraitCanvas');
if (pCanvas && pCanvas.getContext) {
  const ctx = pCanvas.getContext('2d');
  const W = pCanvas.width;
  const H = pCanvas.height;
  const pts = [];

  // Build medical cross + pulse silhouette points
  for (let x = 88; x <= 152; x += 7) {
    for (let y = 24; y <= 106; y += 7) {
      const inVert = x >= 110 && x <= 130;
      const inHoriz = y >= 54 && y <= 76;
      if (inVert || inHoriz) {
        pts.push({
          ox: x,
          oy: y,
          x,
          y,
          vx: 0,
          vy: 0,
          color: inVert && inHoriz ? '#34d399' : '#6ee7b7',
        });
      }
    }
  }

  let mx = -999;
  let my = -999;
  pCanvas.addEventListener('mousemove', (e) => {
    const r = pCanvas.getBoundingClientRect();
    mx = ((e.clientX - r.left) / r.width) * W;
    my = ((e.clientY - r.top) / r.height) * H;
  });
  pCanvas.addEventListener('mouseleave', () => {
    mx = -999;
    my = -999;
  });

  const reduced =
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const drawFrame = () => {
    ctx.clearRect(0, 0, W, H);
    for (const p of pts) {
      if (!reduced) {
        const dx = p.x - mx;
        const dy = p.y - my;
        const dist = Math.hypot(dx, dy);
        if (dist < 42 && dist > 0.1) {
          const force = (42 - dist) / 42;
          p.vx += (dx / dist) * force * 2.4;
          p.vy += (dy / dist) * force * 2.4;
        }
        p.vx += (p.ox - p.x) * 0.08;
        p.vy += (p.oy - p.y) * 0.08;
        p.vx *= 0.82;
        p.vy *= 0.82;
        p.x += p.vx;
        p.y += p.vy;
      }
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - 2, p.y - 2, 4, 4);
    }
    if (!reduced) requestAnimationFrame(drawFrame);
  };
  drawFrame();
}
