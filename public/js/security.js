import { decodeText, showConfirmDialog, showToast } from './dom.js';

const prefersReducedMotion = () =>
  window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const ATTACKS = {
  bruteforce: {
    stopLayer: 1,
    result: '429 Too Many Requests · blocked at express-rate-limit after burst threshold',
  },
  adminsignup: {
    stopLayer: 4,
    result:
      'Registration forces role="patient" · admin routes reject non-admin JWT with 403 Forbidden',
  },
  xss: {
    stopLayer: 5,
    result:
      'Payload saved as plain text · script does not run · rendered without innerHTML, strict CSP',
  },
  replay: {
    stopLayer: 4,
    result: 'Refresh token reuse detected · entire session family revoked immediately (401)',
  },
};

const attackBtns = Array.from(document.querySelectorAll('.sec-attack-btn'));
const layerNodes = Array.from(document.querySelectorAll('.sec-layer-node'));
const resultBar = document.getElementById('secResultBar');
const travelDot = document.getElementById('secTravelDot');

let simTimers = [];
let typeTimer = null;

function clearSim() {
  simTimers.forEach((id) => window.clearTimeout(id));
  simTimers = [];
  if (typeTimer) window.clearInterval(typeTimer);
  typeTimer = null;
}

function typeResult(text) {
  if (!resultBar) return;
  decodeText(resultBar, text, 280);
}

function runAttackSimulation(key) {
  clearSim();
  const cfg = ATTACKS[key] || ATTACKS.xss;

  attackBtns.forEach((b) => b.classList.toggle('active', b.dataset.attack === key));
  layerNodes.forEach((n) => {
    n.classList.remove('is-pass', 'is-blocked', 'is-bouncing');
  });
  if (travelDot) travelDot.classList.remove('is-active', 'is-bounce');

  if (prefersReducedMotion()) {
    layerNodes.forEach((n) => {
      const idx = Number(n.dataset.layer);
      if (idx < cfg.stopLayer) n.classList.add('is-pass');
      if (idx === cfg.stopLayer) n.classList.add('is-blocked');
    });
    typeResult(cfg.result);
    return;
  }

  // Step through each layer up to stopLayer
  for (let layer = 1; layer <= cfg.stopLayer; layer++) {
    const delay = (layer - 1) * 190;
    simTimers.push(
      window.setTimeout(() => {
        const node = layerNodes.find((n) => Number(n.dataset.layer) === layer);
        if (!node) return;

        if (travelDot) {
          const track = travelDot.parentElement;
          const tRect = track.getBoundingClientRect();
          const nRect = node.getBoundingClientRect();
          travelDot.classList.add('is-active');
          travelDot.style.left = `${nRect.left - tRect.left + nRect.width / 2 - 6}px`;
        }

        if (layer < cfg.stopLayer) {
          node.classList.add('is-pass');
        } else {
          node.classList.add('is-blocked');
          if (travelDot) travelDot.classList.add('is-bounce');
          typeResult(cfg.result);
        }
      }, delay)
    );
  }
}

attackBtns.forEach((btn) => {
  btn.addEventListener('click', () => runAttackSimulation(btn.dataset.attack || 'xss'));
});

// Run initial XSS showcase cleanly
runAttackSimulation('xss');

// Access table column hover highlight + check pop on scroll
const accessTable = document.getElementById('secAccessTable');
if (accessTable) {
  accessTable.querySelectorAll('[data-role-col]').forEach((cell) => {
    const col = cell.dataset.roleCol;
    cell.addEventListener('mouseenter', () => {
      accessTable.querySelectorAll('[data-role-col]').forEach((c) => {
        c.classList.toggle('is-col-hover', c.dataset.roleCol === col);
      });
    });
  });
  accessTable.addEventListener('mouseleave', () => {
    accessTable
      .querySelectorAll('.is-col-hover')
      .forEach((c) => c.classList.remove('is-col-hover'));
  });
}

const checkPops = Array.from(document.querySelectorAll('.sec-check-pop'));
let checksAnimated = false;
const triggerChecksPop = () => {
  if (checksAnimated) return;
  checksAnimated = true;
  checkPops.forEach((el, idx) => {
    window.setTimeout(() => el.classList.add('is-popped'), idx * 45);
  });
};

if (prefersReducedMotion() || !('IntersectionObserver' in window)) {
  triggerChecksPop();
} else {
  const obs = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        triggerChecksPop();
        obs.disconnect();
      }
    },
    { threshold: 0.05 }
  );
  if (accessTable) obs.observe(accessTable);
  window.setTimeout(triggerChecksPop, 500);
}

// Session timeline step-by-step lighting
const timelineSteps = Array.from(document.querySelectorAll('#secTimeline .sec-timeline-step'));
const replaySessionBtn = document.getElementById('replaySessionBtn');
let timelineTimers = [];

function playSessionTimeline() {
  timelineTimers.forEach((id) => window.clearTimeout(id));
  timelineTimers = [];
  timelineSteps.forEach((s) => s.classList.remove('is-lit'));

  const tl = document.getElementById('secTimeline');
  if (tl) void tl.offsetWidth;

  if (prefersReducedMotion()) {
    timelineSteps.forEach((s) => s.classList.add('is-lit'));
    return;
  }

  if (replaySessionBtn) {
    replaySessionBtn.disabled = true;
    replaySessionBtn.textContent = 'Replaying...';
  }

  timelineSteps.forEach((s, idx) => {
    timelineTimers.push(
      window.setTimeout(
        () => {
          s.classList.add('is-lit');
          if (idx === timelineSteps.length - 1 && replaySessionBtn) {
            replaySessionBtn.disabled = false;
            replaySessionBtn.textContent = 'Replay';
          }
        },
        160 + idx * 260
      )
    );
  });
}

if (replaySessionBtn) {
  replaySessionBtn.addEventListener('click', () => {
    timelineStarted = true;
    playSessionTimeline();
  });
}

const sessionCard = document.getElementById('secSessionCard');
let timelineStarted = false;
const startTimelineOnce = () => {
  if (timelineStarted) return;
  timelineStarted = true;
  playSessionTimeline();
};

if (prefersReducedMotion() || !('IntersectionObserver' in window) || !sessionCard) {
  startTimelineOnce();
} else {
  const sObs = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting)) {
        startTimelineOnce();
        sObs.disconnect();
      }
    },
    { threshold: 0.05 }
  );
  sObs.observe(sessionCard);
  window.setTimeout(startTimelineOnce, 600);
}

// Control Room lock open on scroll + risky action shake & confirmation
const controlRoom = document.getElementById('secControlRoom');
const controlLock = document.getElementById('controlRoomLock');
const controlFeedback = document.getElementById('secControlFeedback');

if (controlRoom && controlLock) {
  if (prefersReducedMotion() || !('IntersectionObserver' in window)) {
    controlLock.textContent = '🔓';
  } else {
    const cObs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          controlLock.textContent = '🔓';
          controlLock.classList.add('is-unlocked');
          cObs.disconnect();
        }
      },
      { threshold: 0.3 }
    );
    cObs.observe(controlRoom);
  }
}

document.querySelectorAll('.sec-control-tile').forEach((tile) => {
  tile.addEventListener('click', async () => {
    if (tile.classList.contains('sec-risky')) {
      tile.classList.remove('is-risk-shake');
      void tile.getBoundingClientRect();
      tile.classList.add('is-risk-shake');
      const title = tile.dataset.riskTitle || 'Confirm action';
      const msg = tile.dataset.riskMsg || 'Are you sure?';
      const ok = await showConfirmDialog({
        title: `Super Admin safeguard: ${title}`,
        message: `${msg} Inside the live app, this requires an elevated 15-minute Super Admin JWT and writes an immutable AuditLog entry.`,
        confirmLabel: 'Understood',
        danger: true,
      });
      if (ok) {
        if (controlFeedback) controlFeedback.textContent = `Safeguard verified for: ${title}`;
        showToast(`${title} safeguard previewed`, 'info', 2000);
      }
    } else if (controlFeedback) {
      controlFeedback.textContent = tile.dataset.safeMsg || '';
    }
  });
});

// Dither Explosion on blocked security layer
const ditherCanvas = document.getElementById('ditherExplosionCanvas');
function triggerDitherExplosion(layerNum) {
  if (!ditherCanvas || !ditherCanvas.getContext || prefersReducedMotion()) return;
  const targetNode = layerNodes.find((n) => Number(n.dataset.layer) === layerNum);
  const track = ditherCanvas.parentElement;
  if (!targetNode || !track) return;

  const tRect = track.getBoundingClientRect();
  const nRect = targetNode.getBoundingClientRect();
  ditherCanvas.width = tRect.width;
  ditherCanvas.height = tRect.height;

  const ctx = ditherCanvas.getContext('2d');
  const cx = nRect.left - tRect.left + nRect.width / 2;
  const cy = nRect.top - tRect.top + nRect.height / 2;

  const pixels = Array.from({ length: 28 }, (_, i) => {
    const angle = (Math.PI * 2 * i) / 28 + Math.random() * 0.2;
    const speed = 1.5 + Math.random() * 3.2;
    return {
      x: cx,
      y: cy,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: 1,
      size: i % 2 === 0 ? 4 : 3,
      color: i % 3 === 0 ? '#f87171' : '#ef4444',
    };
  });

  const step = () => {
    ctx.clearRect(0, 0, ditherCanvas.width, ditherCanvas.height);
    let alive = false;
    for (const px of pixels) {
      if (px.life <= 0) continue;
      alive = true;
      px.x += px.vx;
      px.y += px.vy;
      px.life -= 0.05;
      ctx.globalAlpha = Math.max(0, px.life);
      ctx.fillStyle = px.color;
      ctx.fillRect(Math.round(px.x / 2) * 2, Math.round(px.y / 2) * 2, px.size, px.size);
    }
    ctx.globalAlpha = 1;
    if (alive) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

attackBtns.forEach((btn) => {
  btn.addEventListener('click', () => {
    const cfg = ATTACKS[btn.dataset.attack] || ATTACKS.xss;
    window.setTimeout(() => triggerDitherExplosion(cfg.stopLayer), (cfg.stopLayer - 1) * 190);
  });
});
