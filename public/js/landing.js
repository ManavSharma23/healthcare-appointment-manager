// Theme switch, mobile menu, and scroll progress are managed by /js/navbar.js
import { animateOdometer, decodeText } from './dom.js';

const prefersReducedMotion = () =>
  window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const ROLE_ASSETS = {
  patient: {
    img: '/assets/screenshots/patient.png',
    url: 'pulsecare.demo/app?role=patient',
    caption:
      'Patient workspace: doctor filters, next-available slot shortcuts, active hold timer, medication tracker, and past visit summaries.',
    ctaText: 'Launch Patient →',
    btnClass: 'btn btn-emerald btn-sm',
  },
  doctor: {
    img: '/assets/screenshots/doctor.png',
    url: 'pulsecare.demo/app?role=doctor',
    caption:
      'Doctor agenda: day/week calendar, intake triage labelled AI or rules-based, auto-saved clinical notes, and prescription builder.',
    ctaText: 'Launch Doctor →',
    btnClass: 'btn btn-primary btn-sm',
  },
  admin: {
    img: '/assets/screenshots/admin.png',
    url: 'pulsecare.demo/app?role=admin',
    caption:
      'Admin console: roster search & edit, leave conflict preview, notification queue health, and elevated Super Admin controls.',
    ctaText: 'Launch Admin →',
    btnClass: 'btn btn-secondary btn-sm',
  },
};

// Hydrate live /config/public status pill
async function hydrateStatusPill() {
  const badge = document.getElementById('statusBadge');
  if (!badge) return;
  try {
    const res = await fetch('/config/public');
    if (!res.ok) return;
    const cfg = await res.json();
    const parts = [];
    if (cfg.demoMode) parts.push('Demo Environment');
    if (cfg.clinicTimezone) parts.push(cfg.clinicTimezone);
    parts.push(cfg.features?.aiConfigured ? 'Gemini AI Active' : 'Rules-Based Triage');
    decodeText(badge, parts.join(' · '), 280);
  } catch {
    decodeText(badge, 'Demo Environment · Portfolio Showcase', 240);
  }
}

// Hero preview hover/tab switcher + tilt + 450ms Zoom-into-App transition
function initHeroAndZoomTransitions() {
  const preview = document.getElementById('heroPreviewWindow');
  const previewImg = document.getElementById('heroPreviewImg');
  const heroTextCol = document.getElementById('heroTextCol');
  const zoomLayer = document.getElementById('zoomTransitionLayer');
  const previewTabs = Array.from(document.querySelectorAll('.hero-preview-tab'));
  const floatToggleBtn = document.getElementById('heroFloatToggleBtn');

  const setPreviewRole = (role) => {
    const meta = ROLE_ASSETS[role] || ROLE_ASSETS.patient;
    if (!preview) return;
    preview.dataset.activeRole = role;
    if (previewImg && previewImg.getAttribute('src') !== meta.img) {
      previewImg.setAttribute('src', meta.img);
      previewImg.setAttribute('alt', `Live screenshot of PulseCare ${role} workspace`);
    }
    previewTabs.forEach((t) => {
      const active = t.dataset.previewRole === role;
      t.classList.toggle('active', active);
      t.setAttribute('aria-selected', String(active));
    });
  };

  previewTabs.forEach((tab) => {
    tab.addEventListener('click', () => setPreviewRole(tab.dataset.previewRole || 'patient'));
  });

  // Gentle float + cursor tilt on hero frame
  if (preview && preview.classList.contains('hero-tilt-frame')) {
    let floatingEnabled = !prefersReducedMotion();
    const autoStop = window.setTimeout(() => {
      floatingEnabled = false;
      preview.classList.remove('is-floating');
      if (floatToggleBtn) {
        floatToggleBtn.textContent = 'Float';
        floatToggleBtn.setAttribute('aria-pressed', 'true');
      }
    }, 6000);

    if (floatToggleBtn) {
      floatToggleBtn.addEventListener('click', () => {
        window.clearTimeout(autoStop);
        floatingEnabled = !floatingEnabled;
        preview.classList.toggle('is-floating', floatingEnabled && !prefersReducedMotion());
        floatToggleBtn.textContent = floatingEnabled ? 'Pause' : 'Float';
        floatToggleBtn.setAttribute('aria-pressed', String(!floatingEnabled));
      });
    }

    preview.addEventListener('mousemove', (e) => {
      if (prefersReducedMotion()) return;
      const rect = preview.getBoundingClientRect();
      const cx = (e.clientX - rect.left) / rect.width - 0.5;
      const cy = (e.clientY - rect.top) / rect.height - 0.5;
      preview.classList.remove('is-floating');
      preview.style.transform = `rotateX(${(-cy * 4.5).toFixed(2)}deg) rotateY(${(cx * 4.5).toFixed(2)}deg)`;
    });

    preview.addEventListener('mouseleave', () => {
      preview.style.transform = '';
      if (floatingEnabled && !prefersReducedMotion()) {
        preview.classList.add('is-floating');
      }
    });
  }

  // Reverse zoom when coming back from /app
  const backRole = sessionStorage.getItem('pulsecare_zoom_back');
  if (backRole && preview && zoomLayer && !prefersReducedMotion()) {
    sessionStorage.removeItem('pulsecare_zoom_back');
    setPreviewRole(backRole);
    const meta = ROLE_ASSETS[backRole] || ROLE_ASSETS.patient;
    const targetRect = preview.getBoundingClientRect();

    zoomLayer.replaceChildren();
    const img = document.createElement('img');
    img.src = meta.img;
    img.alt = '';
    zoomLayer.appendChild(img);

    zoomLayer.className = `zoom-transition-layer zoom-role-${backRole}`;
    zoomLayer.style.top = '0px';
    zoomLayer.style.left = '0px';
    zoomLayer.style.width = '100vw';
    zoomLayer.style.height = '100vh';
    zoomLayer.style.borderRadius = '0px';
    zoomLayer.style.opacity = '1';

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        zoomLayer.style.top = `${targetRect.top}px`;
        zoomLayer.style.left = `${targetRect.left}px`;
        zoomLayer.style.width = `${targetRect.width}px`;
        zoomLayer.style.height = `${targetRect.height}px`;
        zoomLayer.style.borderRadius = '14px';
        zoomLayer.style.opacity = '0';
      });
    });

    window.setTimeout(() => {
      zoomLayer.classList.add('hidden');
      zoomLayer.replaceChildren();
    }, 360);
  } else {
    sessionStorage.removeItem('pulsecare_zoom_back');
  }

  let launching = false;
  document.querySelectorAll('[data-launch-role]').forEach((el) => {
    const role = el.dataset.launchRole || 'patient';

    el.addEventListener('mouseenter', () => setPreviewRole(role));
    el.addEventListener('focus', () => setPreviewRole(role));

    el.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      e.preventDefault();
      if (launching) return;
      launching = true;

      const targetHref = el.getAttribute('href') || `/app?role=${role}`;
      const sep = targetHref.includes('?') ? '&' : '?';
      const finalHref = `${targetHref}${sep}zoom=1`;

      sessionStorage.setItem('pulsecare_zoom_role', role);

      if (prefersReducedMotion() || !preview || !zoomLayer) {
        if (document.startViewTransition) {
          document.startViewTransition(() => {
            window.location.href = finalHref;
          });
        } else {
          window.location.href = finalHref;
        }
        return;
      }

      el.classList.add('is-launching');
      if (heroTextCol) heroTextCol.classList.add('hero-exiting');
      setPreviewRole(role);

      const rect = preview.getBoundingClientRect();
      const meta = ROLE_ASSETS[role] || ROLE_ASSETS.patient;

      zoomLayer.replaceChildren();
      const img = document.createElement('img');
      img.src = meta.img;
      img.alt = '';
      zoomLayer.appendChild(img);

      zoomLayer.className = `zoom-transition-layer zoom-role-${role}`;
      zoomLayer.style.top = `${rect.top}px`;
      zoomLayer.style.left = `${rect.left}px`;
      zoomLayer.style.width = `${rect.width}px`;
      zoomLayer.style.height = `${rect.height}px`;
      zoomLayer.style.borderRadius = '14px';
      zoomLayer.style.opacity = '1';

      window.setTimeout(() => {
        requestAnimationFrame(() => {
          zoomLayer.style.top = '0px';
          zoomLayer.style.left = '0px';
          zoomLayer.style.width = '100vw';
          zoomLayer.style.height = '100vh';
          zoomLayer.style.borderRadius = '0px';
        });
      }, 95);

      window.setTimeout(() => {
        window.location.href = finalHref;
      }, 450);
    });
  });
}

// Interactive Hero Mini Slot Hold Strip
function initHeroMiniHold() {
  const strip = document.getElementById('heroMiniHoldStrip');
  if (!strip) return;

  const chips = Array.from(strip.querySelectorAll('.hero-slot-chip'));
  const holdBanner = document.getElementById('heroHoldBanner');
  const holdText = document.getElementById('heroHoldText');
  const checkPath = document.getElementById('heroCheckPath');

  let secondsLeft = 65;

  const renderTimer = () => {
    if (!holdText || !holdBanner) return;
    const mins = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
    const secs = String(secondsLeft % 60).padStart(2, '0');
    holdText.textContent = `Held ${mins}:${secs}`;
    holdBanner.classList.toggle('is-amber', secondsLeft < 60);
  };

  renderTimer();
  const timer = window.setInterval(() => {
    secondsLeft = secondsLeft > 1 ? secondsLeft - 1 : 65;
    renderTimer();
  }, 1000);

  chips.forEach((chip) => {
    chip.addEventListener('click', () => {
      chips.forEach((c) => {
        c.classList.remove('selected', 'pop-ring');
        c.setAttribute('aria-pressed', 'false');
      });
      chip.classList.add('selected', 'pop-ring');
      chip.setAttribute('aria-pressed', 'true');
      secondsLeft = 65;
      renderTimer();
      if (checkPath && !prefersReducedMotion()) {
        checkPath.classList.remove('draw-check');
        void checkPath.getBoundingClientRect();
        checkPath.classList.add('draw-check');
      }
    });
  });

  window.addEventListener('beforeunload', () => window.clearInterval(timer));
}

// Interactive 4-Step Pipeline on Home Page
function initHomeSafeFlow() {
  const container = document.getElementById('homeSafeSteps');
  const inspector = document.getElementById('homeFlowInspector');
  const playBtn = document.getElementById('homeFlowPlayBtn');
  if (!container || !inspector) return;

  const buttons = Array.from(container.querySelectorAll('.safe-step-btn'));
  const snippets = [
    "POST /patients/appointments → INSERT INTO appointments (status='held') ON CONFLICT (uniq_doc_slot) → 409 SLOT_UNAVAILABLE",
    "POST /patients/appointments/:id/confirm → UPDATE appointments SET status='confirmed' WHERE id=$1 AND status='held'",
    "await prisma.$transaction([updateAppointment, tx.outboxEvent.create({ type: 'APPOINTMENT_CONFIRMED' })])",
    "SELECT * FROM outbox_events WHERE status='pending' ORDER BY created_at LIMIT 10 FOR UPDATE SKIP LOCKED;",
  ];

  let idx = 0;
  let playing = false;
  let timer = null;

  const selectStep = (i) => {
    idx = i;
    buttons.forEach((b, bi) => b.classList.toggle('active', bi === i));
    inspector.replaceChildren();
    const code = document.createElement('code');
    code.textContent = snippets[i];
    inspector.appendChild(code);
  };

  buttons.forEach((btn, i) => {
    btn.addEventListener('click', () => {
      if (playing) {
        playing = false;
        window.clearInterval(timer);
        if (playBtn) playBtn.textContent = '▶ Play flow';
      }
      selectStep(i);
    });
  });

  if (playBtn) {
    playBtn.addEventListener('click', () => {
      playing = !playing;
      playBtn.textContent = playing ? '⏸ Pause' : '▶ Play flow';
      if (playing) {
        timer = window.setInterval(() => {
          selectStep((idx + 1) % buttons.length);
        }, 1600);
      } else {
        window.clearInterval(timer);
      }
    });
  }
}

// Looping animated booking replay with Pause button (on /lab)
function initBookingLoop() {
  const playPauseBtn = document.getElementById('loopPlayPauseBtn');
  const progressBar = document.getElementById('loopProgressBar');
  const stepBadge = document.getElementById('loopStepBadge');
  const stepTitle = document.getElementById('loopStepTitle');
  const stepDesc = document.getElementById('loopStepDesc');
  const dots = Array.from(document.querySelectorAll('.loop-dot'));

  if (!playPauseBtn || !progressBar || !stepBadge || !stepTitle || !stepDesc) return;

  const steps = [
    {
      badge: 'Step 1 of 4 · Select doctor & slot',
      title: 'Dr. Sarah Jenkins · Cardiology · 10:00 IST',
      desc: 'Patient filters by Cardiology. Clinic timezone and lunch breaks (13:00–14:00) are already excluded.',
      width: '25%',
    },
    {
      badge: 'Step 2 of 4 · Atomic hold locked',
      title: '5:00 hold active · uniq_doc_slot acquired',
      desc: 'PostgreSQL inserts a held row inside a serializable check. Other patients see 10:00 as unavailable.',
      width: '50%',
    },
    {
      badge: 'Step 3 of 4 · Symptoms & triage',
      title: 'Mild palpitations · Urgency: Medium',
      desc: 'Patient selects symptom chips and free text. Intake triage is labelled AI or rules-based.',
      width: '75%',
    },
    {
      badge: 'Step 4 of 4 · Confirmed + Outbox',
      title: 'Confirmed · .ics invite & notification queued',
      desc: 'Appointment commits in the same transaction as the Outbox email event for guaranteed delivery.',
      width: '100%',
    },
  ];

  let idx = 0;
  let paused = prefersReducedMotion();

  const renderStep = () => {
    const s = steps[idx];
    stepBadge.textContent = s.badge;
    stepTitle.textContent = s.title;
    stepDesc.textContent = s.desc;
    progressBar.style.width = s.width;
    dots.forEach((d, i) => d.classList.toggle('active', i === idx));
  };

  const updateBtn = () => {
    playPauseBtn.textContent = paused ? 'Play' : 'Pause';
    playPauseBtn.setAttribute('aria-pressed', String(paused));
  };

  renderStep();
  updateBtn();

  const timer = window.setInterval(() => {
    if (paused) return;
    idx = (idx + 1) % steps.length;
    renderStep();
  }, 2400);

  playPauseBtn.addEventListener('click', () => {
    paused = !paused;
    updateBtn();
  });

  dots.forEach((dot, i) => {
    dot.addEventListener('click', () => {
      idx = i;
      renderStep();
    });
  });

  window.addEventListener('beforeunload', () => window.clearInterval(timer));
}

// Live Double-Booking Concurrency Test (calls real POST /patients/appointments!)
function initDoubleBookingRace() {
  const btn = document.getElementById('runRaceBtn');
  const badgeA = document.getElementById('raceBadgeA');
  const badgeB = document.getElementById('raceBadgeB');
  const detailA = document.getElementById('raceDetailA');
  const detailB = document.getElementById('raceDetailB');
  if (!btn || !badgeA || !badgeB || !detailA || !detailB) return;

  const setLane = (badge, detail, stateClass, statusText, detailText) => {
    badge.className = `race-status ${stateClass}`;
    badge.textContent = statusText;
    detail.textContent = detailText;
  };

  btn.addEventListener('click', async () => {
    btn.disabled = true;
    btn.textContent = 'Racing...';
    setLane(badgeA, detailA, 'race-idle', 'Sending...', 'POST /patients/appointments');
    setLane(badgeB, detailB, 'race-idle', 'Sending...', 'POST /patients/appointments');

    const t0 = performance.now();
    try {
      const [resA, resB] = await Promise.all([
        fetch('/auth/demo-login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role: 'patient' }),
        }),
        fetch('/auth/demo-login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ role: 'patient' }),
        }),
      ]);

      if (!resA.ok || !resB.ok) throw new Error('Demo login unavailable');
      const [dataA, dataB] = await Promise.all([resA.json(), resB.json()]);

      const docsRes = await fetch('/patients/doctors', {
        headers: { Authorization: `Bearer ${dataA.accessToken}` },
      });
      const docsBody = docsRes.ok ? await docsRes.json() : null;
      const firstDoc = docsBody?.doctors?.[0];
      if (!firstDoc) throw new Error('No doctors available');

      // Find an open weekday slot 14+ days in the future
      const probeDate = new Date(Date.now() + 14 * 86400000);
      while (probeDate.getDay() === 0 || probeDate.getDay() === 6) {
        probeDate.setDate(probeDate.getDate() + 1);
      }
      const yyyy = probeDate.getFullYear();
      const mm = String(probeDate.getMonth() + 1).padStart(2, '0');
      const dd = String(probeDate.getDate()).padStart(2, '0');

      const slotsRes = await fetch(
        `/patients/doctors/${firstDoc.id}/slots?date=${yyyy}-${mm}-${dd}`,
        { headers: { Authorization: `Bearer ${dataA.accessToken}` } }
      );
      const slotsBody = slotsRes.ok ? await slotsRes.json() : null;
      const openSlot = slotsBody?.slots?.find((s) => s.available);
      if (!openSlot?.slot_start) throw new Error('No open slot found');

      const payload = JSON.stringify({
        doctorId: firstDoc.id,
        slotStart: openSlot.slot_start,
      });

      const [holdA, holdB] = await Promise.all([
        fetch('/patients/appointments', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${dataA.accessToken}`,
          },
          body: payload,
        }),
        fetch('/patients/appointments', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${dataB.accessToken}`,
          },
          body: payload,
        }),
      ]);

      const elapsed = Math.round(performance.now() - t0);
      const [bodyA, bodyB] = await Promise.all([
        holdA.json().catch(() => ({})),
        holdB.json().catch(() => ({})),
      ]);

      // Clean up the winning hold immediately so demo data stays clean
      const winnerId = bodyA?.appointment?.id || bodyB?.appointment?.id;
      if (winnerId) {
        await fetch(`/patients/appointments/${winnerId}/cancel`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${dataA.accessToken}`,
          },
          body: JSON.stringify({ reason: 'Live Lab race test cleanup' }),
        }).catch(() => {});
      }

      if (holdA.status === 201) {
        setLane(
          badgeA,
          detailA,
          'race-win',
          `201 Created (${elapsed}ms)`,
          `Held ${openSlot.local_time} with ${firstDoc.name} & released`
        );
        setLane(
          badgeB,
          detailB,
          'race-lose',
          `${holdB.status} Conflict`,
          bodyB?.error || 'Rejected by PostgreSQL slot lock'
        );
      } else if (holdB.status === 201) {
        setLane(
          badgeA,
          detailA,
          'race-lose',
          `${holdA.status} Conflict`,
          bodyA?.error || 'Rejected by PostgreSQL slot lock'
        );
        setLane(
          badgeB,
          detailB,
          'race-win',
          `201 Created (${elapsed}ms)`,
          `Held ${openSlot.local_time} with ${firstDoc.name} & released`
        );
      } else {
        setLane(
          badgeA,
          detailA,
          'race-lose',
          `${holdA.status}`,
          bodyA?.error || 'Request rejected'
        );
        setLane(
          badgeB,
          detailB,
          'race-lose',
          `${holdB.status}`,
          bodyB?.error || 'Request rejected'
        );
      }
    } catch (err) {
      setLane(badgeA, detailA, 'race-lose', 'Error', err.message || 'Server unreachable');
      setLane(badgeB, detailB, 'race-lose', 'Error', 'Check server on port 4000');
    }

    btn.disabled = false;
    btn.textContent = 'Run race again';
  });
}

// Screenshot Tabs + 3D Carousel Depth (on /lab)
function initScreenshotTabs() {
  const tabs = Array.from(document.querySelectorAll('[data-shot-role]'));
  const img = document.getElementById('shotShowcaseImg');
  const urlPill = document.getElementById('shotUrlPill');
  const caption = document.getElementById('shotCaptionText');
  const launchLink = document.getElementById('shotLaunchLink');
  const leftSlide = document.querySelector('#labCarouselStage .is-left');
  const rightSlide = document.querySelector('#labCarouselStage .is-right');
  if (!tabs.length || !img || !urlPill || !caption || !launchLink) return;

  const order = ['patient', 'doctor', 'admin'];

  const selectRole = (role) => {
    const meta = ROLE_ASSETS[role] || ROLE_ASSETS.patient;
    const idx = order.indexOf(role);
    const prevRole = order[(idx + order.length - 1) % order.length];
    const nextRole = order[(idx + 1) % order.length];

    tabs.forEach((t) => {
      const active = t.dataset.shotRole === role;
      t.classList.toggle('active', active);
      t.setAttribute('aria-selected', String(active));
    });

    img.setAttribute('src', meta.img);
    img.setAttribute('alt', `PulseCare ${role} workspace screenshot`);
    urlPill.textContent = meta.url;
    caption.textContent = meta.caption;
    launchLink.textContent = meta.ctaText;
    launchLink.className = meta.btnClass;
    launchLink.setAttribute('href', `/app?role=${role}`);
    launchLink.dataset.launchRole = role;

    if (leftSlide) {
      leftSlide.dataset.carouselRole = prevRole;
      const lImg = leftSlide.querySelector('img');
      if (lImg) lImg.setAttribute('src', ROLE_ASSETS[prevRole].img);
    }
    if (rightSlide) {
      rightSlide.dataset.carouselRole = nextRole;
      const rImg = rightSlide.querySelector('img');
      if (rImg) rImg.setAttribute('src', ROLE_ASSETS[nextRole].img);
    }
  };

  tabs.forEach((tab) => {
    tab.addEventListener('click', () => selectRole(tab.dataset.shotRole || 'patient'));
  });
  [leftSlide, rightSlide].forEach((slide) => {
    slide?.addEventListener('click', () => {
      if (slide.dataset.carouselRole) selectRole(slide.dataset.carouselRole);
    });
  });
}

// One-click copy for demo logins
function initCopyButtons() {
  document.querySelectorAll('.copy-cred-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const text = btn.dataset.copyText || '';
      if (!text) return;
      const orig = btn.textContent;
      try {
        await navigator.clipboard.writeText(text);
        btn.textContent = 'Copied!';
      } catch {
        btn.textContent = text;
      }
      window.setTimeout(() => {
        btn.textContent = orig;
      }, 1500);
    });
  });
}

// Slick page-to-page transition for top nav links
function initNavTransitions() {
  document.querySelectorAll('a[data-nav-link]').forEach((link) => {
    link.addEventListener('click', (e) => {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const href = link.getAttribute('href');
      if (!href || href.startsWith('#')) return;
      if (window.location.pathname === href) {
        e.preventDefault();
        return;
      }
      if (prefersReducedMotion()) return;
      e.preventDefault();
      document.body.classList.add('page-transition-exit');
      window.setTimeout(() => {
        window.location.href = href;
      }, 145);
    });
  });
}

document.querySelectorAll('[data-odometer-target]').forEach((el) => {
  animateOdometer(el, el.dataset.odometerTarget || 0);
});

hydrateStatusPill();
initHeroAndZoomTransitions();
initHeroMiniHold();
initHomeSafeFlow();
initBookingLoop();
initDoubleBookingRace();
initScreenshotTabs();
initCopyButtons();
initNavTransitions();

// Interactive Home Architecture Map & Trace
function initHomeDiagram() {
  const grid = document.getElementById('homeDiagGrid');
  const titleEl = document.getElementById('homeDiagTitle');
  const fileEl = document.getElementById('homeDiagFile');
  const bodyEl = document.getElementById('homeDiagBody');
  const traceBtn = document.getElementById('homeTraceBtn');
  if (!grid || !titleEl || !fileEl || !bodyEl) return;

  const nodes = Array.from(grid.querySelectorAll('.home-diag-node'));
  const info = {
    client: {
      title: 'Browser UI — Safe DOM Rendering',
      file: 'public/js/views/patient.js',
      body: 'Access tokens stay strictly in memory. All UI elements are built with document.createElement and textContent — zero innerHTML anywhere.',
    },
    api: {
      title: 'Express 5 — Auth, Rate Limit & Zod',
      file: 'src/routes/patientRoutes.ts',
      body: 'Helmet enforces strict CSP, CORS checks origin allowlist, express-rate-limit throttles bursts, and Zod validates every payload before hitting the DB.',
    },
    db: {
      title: 'PostgreSQL — Partial Unique Index Lock',
      file: 'prisma/schema.prisma',
      body: 'Partial unique index uniq_doc_slot on (doctor_id, slot_start) WHERE status IN (held, confirmed) guarantees zero double-bookings under parallel requests.',
    },
    worker: {
      title: 'Transactional Outbox — SKIP LOCKED Worker',
      file: 'src/workers/outboxWorker.ts',
      body: 'Domain commits and outbox events share one transaction. Workers claim rows with FOR UPDATE SKIP LOCKED and retry failed deliveries.',
    },
  };

  const selectNode = (key) => {
    const item = info[key];
    if (!item) return;
    nodes.forEach((n) => {
      const active = n.dataset.diagKey === key;
      n.classList.toggle('active', active);
      n.setAttribute('aria-selected', String(active));
    });
    titleEl.textContent = item.title;
    fileEl.textContent = item.file;
    bodyEl.textContent = item.body;
  };

  nodes.forEach((n) => {
    n.addEventListener('click', () => selectNode(n.dataset.diagKey || 'client'));
  });

  if (traceBtn) {
    traceBtn.addEventListener('click', () => {
      const keys = ['client', 'api', 'db', 'worker'];
      traceBtn.disabled = true;
      traceBtn.textContent = 'Tracing...';
      keys.forEach((k, i) => {
        window.setTimeout(() => {
          selectNode(k);
          if (i === keys.length - 1) {
            traceBtn.disabled = false;
            traceBtn.textContent = '▶ Trace request';
          }
        }, i * 420);
      });
    });
  }
}

// Interactive Home Triage Sandbox (deterministic rules matching backend fallback)
function initHomeTriageSandbox() {
  const input = document.getElementById('homeTriageInput');
  const badge = document.getElementById('triageUrgencyBadge');
  const summary = document.getElementById('homeTriageSummary');
  const chips = Array.from(document.querySelectorAll('.triage-preset-chip'));
  if (!input || !badge || !summary) return;

  const classify = (text) => {
    const lower = text.toLowerCase();
    if (/chest pain|shortness of breath|faint|severe|bleeding/.test(lower)) {
      badge.className = 'badge status-cancelled';
      badge.textContent = 'HIGH URGENCY';
      summary.textContent =
        'Red-flag cardiovascular/respiratory keywords detected; prioritize immediate clinical review or urgent care guidance.';
    } else if (/palpitation|fever|dizzy|rash|migraine|infection|pain/.test(lower)) {
      badge.className = 'badge status-held';
      badge.textContent = 'MEDIUM URGENCY';
      summary.textContent =
        'Moderate acute symptoms noted; clinician should review onset, vitals, and symptom progression during visit.';
    } else {
      badge.className = 'badge status-confirmed';
      badge.textContent = 'LOW URGENCY';
      summary.textContent =
        'Routine or follow-up consultation request; no acute red-flag indicators detected in intake text.';
    }
  };

  input.addEventListener('input', () => {
    chips.forEach((c) => c.classList.remove('active'));
    classify(input.value);
  });

  chips.forEach((chip) => {
    chip.addEventListener('click', () => {
      chips.forEach((c) => c.classList.remove('active'));
      chip.classList.add('active');
      input.value = chip.dataset.symptom || '';
      classify(input.value);
    });
  });

  classify(input.value);
}

initHomeDiagram();
initHomeTriageSandbox();

// Venom Button cursor-tracking blob
document.querySelectorAll('.btn-venom').forEach((btn) => {
  btn.addEventListener('mousemove', (e) => {
    const r = btn.getBoundingClientRect();
    btn.style.setProperty('--vx', `${e.clientX - r.left}px`);
    btn.style.setProperty('--vy', `${e.clientY - r.top}px`);
  });
});

// 3D Hero Parallax
function initHero3DParallax() {
  const hero = document.querySelector('.landing-hero');
  const textCol = document.getElementById('heroTextCol');
  const previewCol = document.querySelector('.landing-hero-preview-col');
  if (!hero || !textCol || !previewCol || prefersReducedMotion()) return;

  hero.addEventListener('mousemove', (e) => {
    const r = hero.getBoundingClientRect();
    const nx = (e.clientX - r.left) / r.width - 0.5;
    const ny = (e.clientY - r.top) / r.height - 0.5;
    textCol.style.transform = `translate3d(${(nx * -8).toFixed(1)}px, ${(ny * -6).toFixed(1)}px, 0)`;
    previewCol.style.transform = `translate3d(${(nx * 12).toFixed(1)}px, ${(ny * 8).toFixed(1)}px, 0)`;
  });

  hero.addEventListener('mouseleave', () => {
    textCol.style.transform = '';
    previewCol.style.transform = '';
  });
}

// Home Image Accordion
function initImageAccordion() {
  const acc = document.getElementById('homeImageAccordion');
  if (!acc) return;
  const panels = Array.from(acc.querySelectorAll('[data-acc-panel]'));
  panels.forEach((p) => {
    p.addEventListener('mouseenter', () => {
      panels.forEach((x) => x.classList.toggle('active', x === p));
    });
    p.addEventListener('click', () => {
      panels.forEach((x) => x.classList.toggle('active', x === p));
    });
  });
}

// Before / After Slider (/lab)
function initBeforeAfter() {
  const slider = document.getElementById('baRangeSlider');
  const overlay = document.getElementById('baOverlay');
  if (!slider || !overlay) return;
  const update = () => {
    overlay.style.width = `${slider.value}%`;
  };
  slider.addEventListener('input', update);
  update();
}

// Spiral Gallery (/lab)
function initSpiralGallery() {
  const stage = document.getElementById('spiralStage');
  const prevBtn = document.getElementById('spiralPrevBtn');
  const nextBtn = document.getElementById('spiralNextBtn');
  if (!stage) return;
  const cards = Array.from(stage.querySelectorAll('.spiral-card'));
  let activeIdx = 0;

  const layout = () => {
    cards.forEach((card, i) => {
      const offset = i - activeIdx;
      const abs = Math.abs(offset);
      card.classList.toggle('is-focus', i === activeIdx);
      if (prefersReducedMotion()) {
        card.style.transform = '';
        card.style.opacity = '1';
        return;
      }
      const ty = abs * 14;
      const rot = offset * 7;
      const scale = Math.max(0.82, 1 - abs * 0.08);
      card.style.transform = `translateY(${ty}px) rotate(${rot}deg) scale(${scale})`;
      card.style.opacity = String(Math.max(0.5, 1 - abs * 0.18));
    });
  };

  cards.forEach((c, i) => {
    c.addEventListener('click', () => {
      activeIdx = i;
      layout();
    });
  });
  prevBtn?.addEventListener('click', () => {
    activeIdx = (activeIdx - 1 + cards.length) % cards.length;
    layout();
  });
  nextBtn?.addEventListener('click', () => {
    activeIdx = (activeIdx + 1) % cards.length;
    layout();
  });
  layout();
}

initHero3DParallax();
initImageAccordion();
initBeforeAfter();
initSpiralGallery();


// Venom Button cursor-tracking blob
document.querySelectorAll('.btn-venom').forEach((btn) => {
  btn.addEventListener('mousemove', (e) => {
    const r = btn.getBoundingClientRect();
    btn.style.setProperty('--vx', `${e.clientX - r.left}px`);
    btn.style.setProperty('--vy', `${e.clientY - r.top}px`);
  });
});

// 3D Hero Parallax
function initHero3DParallax() {
  const hero = document.querySelector('.landing-hero');
  const textCol = document.getElementById('heroTextCol');
  const previewCol = document.querySelector('.landing-hero-preview-col');
  if (!hero || !textCol || !previewCol || prefersReducedMotion()) return;

  hero.addEventListener('mousemove', (e) => {
    const r = hero.getBoundingClientRect();
    const nx = (e.clientX - r.left) / r.width - 0.5;
    const ny = (e.clientY - r.top) / r.height - 0.5;
    textCol.style.transform = `translate3d(${(nx * -8).toFixed(1)}px, ${(ny * -6).toFixed(1)}px, 0)`;
    previewCol.style.transform = `translate3d(${(nx * 12).toFixed(1)}px, ${(ny * 8).toFixed(1)}px, 0)`;
  });

  hero.addEventListener('mouseleave', () => {
    textCol.style.transform = '';
    previewCol.style.transform = '';
  });
}

// Home Image Accordion
function initImageAccordion() {
  const acc = document.getElementById('homeImageAccordion');
  if (!acc) return;
  const panels = Array.from(acc.querySelectorAll('[data-acc-panel]'));
  panels.forEach((p) => {
    p.addEventListener('mouseenter', () => {
      panels.forEach((x) => x.classList.toggle('active', x === p));
    });
    p.addEventListener('click', () => {
      panels.forEach((x) => x.classList.toggle('active', x === p));
    });
  });
}

// Before / After Slider (/lab)
function initBeforeAfter() {
  const slider = document.getElementById('baRangeSlider');
  const overlay = document.getElementById('baOverlay');
  if (!slider || !overlay) return;
  const update = () => {
    overlay.style.width = `${slider.value}%`;
  };
  slider.addEventListener('input', update);
  update();
}

// Spiral Gallery (/lab)
function initSpiralGallery() {
  const stage = document.getElementById('spiralStage');
  const prevBtn = document.getElementById('spiralPrevBtn');
  const nextBtn = document.getElementById('spiralNextBtn');
  if (!stage) return;
  const cards = Array.from(stage.querySelectorAll('.spiral-card'));
  let activeIdx = 0;

  const layout = () => {
    cards.forEach((card, i) => {
      const offset = i - activeIdx;
      const abs = Math.abs(offset);
      card.classList.toggle('is-focus', i === activeIdx);
      if (prefersReducedMotion()) {
        card.style.transform = '';
        card.style.opacity = '1';
        return;
      }
      const ty = abs * 14;
      const rot = offset * 7;
      const scale = Math.max(0.82, 1 - abs * 0.08);
      card.style.transform = `translateY(${ty}px) rotate(${rot}deg) scale(${scale})`;
      card.style.opacity = String(Math.max(0.5, 1 - abs * 0.18));
    });
  };

  cards.forEach((c, i) => {
    c.addEventListener('click', () => {
      activeIdx = i;
      layout();
    });
  });
  prevBtn?.addEventListener('click', () => {
    activeIdx = (activeIdx - 1 + cards.length) % cards.length;
    layout();
  });
  nextBtn?.addEventListener('click', () => {
    activeIdx = (activeIdx + 1) % cards.length;
    layout();
  });
  layout();
}

initHero3DParallax();
initImageAccordion();
initBeforeAfter();
initSpiralGallery();
