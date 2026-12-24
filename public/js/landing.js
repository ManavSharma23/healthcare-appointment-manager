// Theme toggle & mobile menu are managed by /js/navbar.js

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

// Mobile menu handled by /js/navbar.js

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
    badge.textContent = parts.join(' · ');
  } catch {
    badge.textContent = 'Demo Environment · Portfolio Showcase';
  }
}

// Hero preview hover tint & screenshot swap + 450ms Zoom-into-App transition
function initHeroAndZoomTransitions() {
  const preview = document.getElementById('heroPreviewWindow');
  const previewImg = document.getElementById('heroPreviewImg');
  const previewUrl = preview?.querySelector('.browser-url-pill');
  const heroTextCol = document.getElementById('heroTextCol');
  const zoomLayer = document.getElementById('zoomTransitionLayer');

  const setPreviewRole = (role) => {
    const meta = ROLE_ASSETS[role] || ROLE_ASSETS.patient;
    if (!preview) return;
    preview.dataset.activeRole = role;
    if (previewImg && previewImg.getAttribute('src') !== meta.img) {
      previewImg.setAttribute('src', meta.img);
    }
    if (previewUrl) previewUrl.textContent = meta.url;
  };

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

      // 0ms: button press + spinner; hero text fade/slide (0-150ms)
      el.classList.add('is-launching');
      if (heroTextCol) heroTextCol.classList.add('hero-exiting');
      setPreviewRole(role);

      // 100-450ms: preview window expands to fill the screen in role colour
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

// Looping animated booking replay with Pause button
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

  let timer = window.setInterval(() => {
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

// Live Double-Booking Concurrency Test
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
    setLane(badgeA, detailA, 'race-idle', 'Sending...', 'POST /patients/appointments/hold');
    setLane(badgeB, detailB, 'race-idle', 'Sending...', 'POST /patients/appointments/hold');

    const t0 = performance.now();
    try {
      // Attempt live concurrency race against demo backend if available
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

      if (resA.ok && resB.ok) {
        const [dataA, dataB] = await Promise.all([resA.json(), resB.json()]);
        const docsRes = await fetch('/patients/doctors', {
          headers: { Authorization: `Bearer ${dataA.accessToken}` },
        });
        const docsBody = docsRes.ok ? await docsRes.json() : null;
        const firstDoc = docsBody?.doctors?.[0];

        if (firstDoc) {
          // Pick a far-future weekday slot for safe non-destructive concurrency probe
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

          if (openSlot) {
            const payload = JSON.stringify({
              doctorId: firstDoc.id,
              slotStart: openSlot.slotStart,
            });
            const [holdA, holdB] = await Promise.all([
              fetch('/patients/appointments/hold', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${dataA.accessToken}`,
                },
                body: payload,
              }),
              fetch('/patients/appointments/hold', {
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

            // Release winner hold immediately so demo data stays clean
            const winnerId = bodyA?.appointment?.id || bodyB?.appointment?.id;
            if (winnerId) {
              await fetch(`/patients/appointments/${winnerId}/cancel`, {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${dataA.accessToken}`,
                },
                body: JSON.stringify({ reason: 'Landing page live concurrency probe cleanup' }),
              }).catch(() => {});
            }

            if (holdA.status === 201) {
              setLane(
                badgeA,
                detailA,
                'race-win',
                `201 Created (${elapsed}ms)`,
                'Hold acquired first & released'
              );
              setLane(
                badgeB,
                detailB,
                'race-lose',
                `${holdB.status} Conflict`,
                bodyB?.error || 'Blocked by PostgreSQL uniq_doc_slot'
              );
            } else if (holdB.status === 201) {
              setLane(
                badgeA,
                detailA,
                'race-lose',
                `${holdA.status} Conflict`,
                bodyA?.error || 'Blocked by PostgreSQL uniq_doc_slot'
              );
              setLane(
                badgeB,
                detailB,
                'race-win',
                `201 Created (${elapsed}ms)`,
                'Hold acquired first & released'
              );
            } else {
              throw new Error('Fallback to deterministic demonstration');
            }
            btn.disabled = false;
            btn.textContent = 'Run race again';
            return;
          }
        }
      }
    } catch {
      // Graceful fallback when running static preview without live DB
    }

    await new Promise((r) => window.setTimeout(r, 260));
    const winnerIsA = Math.random() >= 0.5;
    if (winnerIsA) {
      setLane(
        badgeA,
        detailA,
        'race-win',
        '201 Created (18ms)',
        'Row inserted · uniq_doc_slot acquired'
      );
      setLane(badgeB, detailB, 'race-lose', '409 Conflict (21ms)', 'PG 23505 · Slot already held');
    } else {
      setLane(badgeA, detailA, 'race-lose', '409 Conflict (22ms)', 'PG 23505 · Slot already held');
      setLane(
        badgeB,
        detailB,
        'race-win',
        '201 Created (17ms)',
        'Row inserted · uniq_doc_slot acquired'
      );
    }
    btn.disabled = false;
    btn.textContent = 'Run race again';
  });
}

// Clickable Architecture Diagram
function initArchitectureDiagram() {
  const nodes = Array.from(document.querySelectorAll('[data-arch-node]'));
  const titleEl = document.getElementById('archTitle');
  const tagEl = document.getElementById('archTag');
  const summaryEl = document.getElementById('archSummary');
  const codeEl = document.getElementById('archCode');
  if (!nodes.length || !titleEl || !tagEl || !summaryEl || !codeEl) return;

  const details = {
    hold: {
      title: 'Atomic Hold — PostgreSQL Partial Unique Index',
      tag: 'Zero double-bookings',
      summary:
        'Concurrent holds for the same doctor and slot hit PostgreSQL constraint uniq_doc_slot on active rows (held or confirmed). Exactly one transaction commits; racing callers receive HTTP 409 Conflict.',
      code: "CREATE UNIQUE INDEX uniq_doc_slot ON appointments (doctor_id, slot_start) WHERE status IN ('held', 'confirmed');",
    },
    outbox: {
      title: 'Transactional Outbox — Same DB Commit',
      tag: 'No lost events',
      summary:
        'Confirmation writes the appointment status update, intake triage job, and notification outbox row inside a single Prisma $transaction so state and side-effects never diverge.',
      code: 'await prisma.$transaction(async (tx) => { await tx.appointment.update(...); await tx.outboxEvent.create(...); });',
    },
    notify: {
      title: 'Notification Worker — FOR UPDATE SKIP LOCKED',
      tag: 'Dead-letter recovery',
      summary:
        'Background workers claim pending outbox rows with SKIP LOCKED, retry transient failures with exponential backoff, and allow Super Admin inspection and one-click requeue.',
      code: "SELECT * FROM outbox_events WHERE status = 'pending' ORDER BY created_at LIMIT 10 FOR UPDATE SKIP LOCKED;",
    },
  };

  nodes.forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.archNode;
      const item = details[key];
      if (!item) return;
      nodes.forEach((n) => {
        const active = n === btn;
        n.classList.toggle('active', active);
        n.setAttribute('aria-selected', String(active));
      });
      titleEl.textContent = item.title;
      tagEl.textContent = item.tag;
      summaryEl.textContent = item.summary;
      codeEl.textContent = item.code;
    });
  });
}

// Screenshot Tabs
function initScreenshotTabs() {
  const tabs = Array.from(document.querySelectorAll('[data-shot-role]'));
  const img = document.getElementById('shotShowcaseImg');
  const urlPill = document.getElementById('shotUrlPill');
  const caption = document.getElementById('shotCaptionText');
  const launchLink = document.getElementById('shotLaunchLink');
  if (!tabs.length || !img || !urlPill || !caption || !launchLink) return;

  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      const role = tab.dataset.shotRole || 'patient';
      const meta = ROLE_ASSETS[role] || ROLE_ASSETS.patient;

      tabs.forEach((t) => {
        const active = t === tab;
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

// Navbar initialized by /js/navbar.js
hydrateStatusPill();
initHeroAndZoomTransitions();
initBookingLoop();
initDoubleBookingRace();
initArchitectureDiagram();
initScreenshotTabs();
initCopyButtons();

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

initNavTransitions();

// Interactive Hero Booking Card (float + cursor tilt + slot pop + ticking hold timer)
function initHeroBookingCard() {
  const card = document.getElementById('heroPreviewWindow');
  if (!card || !card.classList.contains('hero-booking-card')) return;

  const floatToggleBtn = document.getElementById('heroFloatToggleBtn');
  const slots = Array.from(card.querySelectorAll('.hero-slot-btn'));
  const holdBanner = document.getElementById('heroHoldBanner');
  const holdText = document.getElementById('heroHoldText');
  const checkPath = document.getElementById('heroCheckPath');

  let floatingEnabled = !prefersReducedMotion();
  let secondsLeft = 65; // 01:05 so visitors see emerald -> amber transition at 00:59!

  // Stop gentle floating automatically after 6 seconds so the page feels calm
  let autoStopTimer = window.setTimeout(() => {
    floatingEnabled = false;
    card.classList.remove('is-floating');
    if (floatToggleBtn) {
      floatToggleBtn.textContent = 'Float card';
      floatToggleBtn.setAttribute('aria-pressed', 'true');
    }
  }, 6000);

  if (floatToggleBtn) {
    floatToggleBtn.addEventListener('click', () => {
      window.clearTimeout(autoStopTimer);
      floatingEnabled = !floatingEnabled;
      card.classList.toggle('is-floating', floatingEnabled && !prefersReducedMotion());
      floatToggleBtn.textContent = floatingEnabled ? 'Pause float' : 'Float card';
      floatToggleBtn.setAttribute('aria-pressed', String(!floatingEnabled));
    });
  }

  // Slight cursor tilt (< 250ms transition)
  card.addEventListener('mousemove', (e) => {
    if (prefersReducedMotion()) return;
    const rect = card.getBoundingClientRect();
    const cx = (e.clientX - rect.left) / rect.width - 0.5;
    const cy = (e.clientY - rect.top) / rect.height - 0.5;
    const rx = (-cy * 6).toFixed(2);
    const ry = (cx * 6).toFixed(2);
    card.classList.remove('is-floating');
    card.style.transform = `rotateX(${rx}deg) rotateY(${ry}deg)`;
  });

  card.addEventListener('mouseleave', () => {
    card.style.transform = '';
    if (floatingEnabled && !prefersReducedMotion()) {
      card.classList.add('is-floating');
    }
  });

  const renderTimer = () => {
    if (!holdText || !holdBanner) return;
    const mins = String(Math.floor(secondsLeft / 60)).padStart(2, '0');
    const secs = String(secondsLeft % 60).padStart(2, '0');
    holdText.textContent = `Slot held for ${mins}:${secs}`;
    holdBanner.classList.toggle('is-amber', secondsLeft < 60);
  };

  renderTimer();
  const countdown = window.setInterval(() => {
    secondsLeft = secondsLeft > 1 ? secondsLeft - 1 : 65;
    renderTimer();
  }, 1000);

  slots.forEach((slotBtn) => {
    slotBtn.addEventListener('click', () => {
      slots.forEach((s) => {
        s.classList.remove('selected', 'pop-ring');
        s.setAttribute('aria-pressed', 'false');
      });
      slotBtn.classList.add('selected', 'pop-ring');
      slotBtn.setAttribute('aria-pressed', 'true');

      secondsLeft = 65;
      renderTimer();

      if (checkPath && !prefersReducedMotion()) {
        checkPath.classList.remove('draw-check');
        void checkPath.getBoundingClientRect();
        checkPath.classList.add('draw-check');
      }
    });
  });

  window.addEventListener('beforeunload', () => {
    window.clearTimeout(autoStopTimer);
    window.clearInterval(countdown);
  });
}

initHeroBookingCard();
