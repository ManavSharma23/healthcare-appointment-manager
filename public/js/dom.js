/**
 * Safe DOM helpers — zero innerHTML, accessible toasts with Undo,
 * confirm dialogs with focus trap, side drawers, skeletons, count-up, and Cmd+K palette.
 */
export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatLocalDateTime(iso, timezone) {
  try {
    const dt = new Date(iso);
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(dt);
  } catch {
    return String(iso);
  }
}

export function formatDateOnly(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

const activityLog = [];
export function logClientActivity(message) {
  activityLog.unshift({
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    message,
  });
  if (activityLog.length > 25) activityLog.pop();
}
export function getClientActivity() {
  return activityLog.slice();
}

export function showToast(message, type = 'info', durationMs = 4500, options = {}) {
  let container = document.getElementById('toastContainer');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toastContainer';
    container.className = 'toast-container';
    container.setAttribute('aria-live', 'polite');
    container.setAttribute('aria-atomic', 'false');
    document.body.appendChild(container);
  }

  const toast = document.createElement('div');
  toast.className = `toast toast-${type} pop-in`;
  toast.setAttribute('role', type === 'error' ? 'alert' : 'status');

  const text = document.createElement('span');
  text.textContent = message;
  toast.appendChild(text);

  if (options && typeof options.onUndo === 'function') {
    const undoBtn = document.createElement('button');
    undoBtn.type = 'button';
    undoBtn.className = 'toast-undo';
    undoBtn.textContent = options.undoLabel || 'Undo';
    undoBtn.addEventListener('click', () => {
      options.onUndo();
      toast.remove();
    });
    toast.appendChild(undoBtn);
  }

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'toast-close';
  close.setAttribute('aria-label', 'Dismiss notification');
  close.textContent = '×';
  close.addEventListener('click', () => toast.remove());

  toast.appendChild(close);
  container.appendChild(toast);

  if (durationMs > 0) {
    setTimeout(() => toast.remove(), durationMs);
  }
}

export function showConfirmDialog({ title, message, confirmLabel = 'Confirm', danger = false }) {
  return new Promise((resolve) => {
    const prevFocus = document.activeElement;
    const backdrop = document.createElement('div');
    backdrop.className = 'modal-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-labelledby', 'confirmDialogTitle');

    const card = document.createElement('div');
    card.className = 'modal-card pop-in';

    const h = document.createElement('h3');
    h.id = 'confirmDialogTitle';
    h.textContent = title;

    const p = document.createElement('p');
    p.className = 'modal-copy';
    p.textContent = message;

    const actions = document.createElement('div');
    actions.className = 'modal-actions';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'btn btn-secondary';
    cancelBtn.textContent = 'Cancel';

    const confirmBtn = document.createElement('button');
    confirmBtn.type = 'button';
    confirmBtn.className = danger ? 'btn btn-danger' : 'btn btn-primary';
    confirmBtn.textContent = confirmLabel;

    const cleanup = (result) => {
      document.removeEventListener('keydown', onKey);
      backdrop.remove();
      if (prevFocus && typeof prevFocus.focus === 'function') prevFocus.focus();
      resolve(result);
    };

    const focusables = [cancelBtn, confirmBtn];
    const onKey = (e) => {
      if (e.key === 'Escape') {
        cleanup(false);
      } else if (e.key === 'Tab') {
        const idx = focusables.indexOf(document.activeElement);
        if (e.shiftKey && idx <= 0) {
          e.preventDefault();
          focusables[focusables.length - 1].focus();
        } else if (!e.shiftKey && idx === focusables.length - 1) {
          e.preventDefault();
          focusables[0].focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);

    cancelBtn.addEventListener('click', () => cleanup(false));
    confirmBtn.addEventListener('click', () => cleanup(true));
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) cleanup(false);
    });

    actions.append(cancelBtn, confirmBtn);
    card.append(h, p, actions);
    backdrop.appendChild(card);
    document.body.appendChild(backdrop);
    confirmBtn.focus();
  });
}

export function openSideDrawer(title, bodyNode) {
  const prevFocus = document.activeElement;
  const backdrop = document.createElement('div');
  backdrop.className = 'drawer-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', title);

  const panel = document.createElement('div');
  panel.className = 'drawer-panel';

  const head = document.createElement('div');
  head.className = 'list-card-top';
  const h = document.createElement('h2');
  h.style.margin = '0';
  h.textContent = title;
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'btn btn-secondary btn-sm';
  closeBtn.textContent = 'Close';
  head.append(h, closeBtn);

  panel.append(head, bodyNode);
  backdrop.appendChild(panel);
  document.body.appendChild(backdrop);

  const close = () => {
    document.removeEventListener('keydown', onKey);
    backdrop.remove();
    if (prevFocus && typeof prevFocus.focus === 'function') prevFocus.focus();
  };
  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };
  document.addEventListener('keydown', onKey);
  closeBtn.addEventListener('click', close);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });
  closeBtn.focus();
  return close;
}

export function openCommandPalette(items) {
  const prevFocus = document.activeElement;
  const backdrop = document.createElement('div');
  backdrop.className = 'cmdk-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-label', 'Quick search');

  const card = document.createElement('div');
  card.className = 'cmdk-card';
  const input = document.createElement('input');
  input.type = 'search';
  input.className = 'input';
  input.style.border = 'none';
  input.style.borderBottom = '1px solid var(--border)';
  input.style.borderRadius = '0';
  input.placeholder = 'Search patients, doctors, or jump to a section...';
  const list = document.createElement('div');
  list.className = 'cmdk-list';

  const close = () => {
    document.removeEventListener('keydown', onKey);
    backdrop.remove();
    if (prevFocus && typeof prevFocus.focus === 'function') prevFocus.focus();
  };

  const render = () => {
    list.replaceChildren();
    const q = input.value.trim().toLowerCase();
    const matched = items.filter(
      (it) =>
        !q ||
        it.label.toLowerCase().includes(q) ||
        String(it.meta || '')
          .toLowerCase()
          .includes(q)
    );
    if (!matched.length) {
      const p = document.createElement('p');
      p.className = 'muted';
      p.style.padding = '0.75rem';
      p.textContent = 'No matching results.';
      list.appendChild(p);
      return;
    }
    for (const it of matched.slice(0, 12)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'cmdk-item';
      const l = document.createElement('strong');
      l.textContent = it.label;
      const r = document.createElement('span');
      r.className = 'meta-line';
      r.textContent = it.meta || '';
      btn.append(l, r);
      btn.addEventListener('click', () => {
        close();
        it.action();
      });
      list.appendChild(btn);
    }
  };

  const onKey = (e) => {
    if (e.key === 'Escape') close();
  };
  document.addEventListener('keydown', onKey);
  input.addEventListener('input', render);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  card.append(input, list);
  backdrop.appendChild(card);
  document.body.appendChild(backdrop);
  render();
  input.focus();
}

export function createSkeletonList(count = 3) {
  const wrap = document.createElement('div');
  wrap.className = 'stack-sm';
  wrap.setAttribute('aria-busy', 'true');
  wrap.setAttribute('aria-label', 'Loading content');
  for (let i = 0; i < count; i++) {
    const sk = document.createElement('div');
    sk.className = 'skeleton skeleton-card';
    wrap.appendChild(sk);
  }
  return wrap;
}

export function animateCountUp(el, targetValue, suffix = '', durationMs = 260) {
  const prefersReduced =
    typeof window !== 'undefined' &&
    window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const end = Number(targetValue);
  if (prefersReduced || Number.isNaN(end) || end === 0) {
    el.textContent = `${targetValue}${suffix}`;
    return;
  }
  const start = performance.now();
  const frame = (now) => {
    const t = Math.min(1, (now - start) / durationMs);
    const val = Math.round(end * (1 - Math.pow(1 - t, 3)));
    el.textContent = `${val}${suffix}`;
    if (t < 1) requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

export function setButtonLoading(btn, isLoading, loadingText = 'Working...') {
  if (!btn) return;
  if (isLoading) {
    if (!btn.dataset.origText) btn.dataset.origText = btn.textContent || '';
    btn.disabled = true;
    btn.textContent = loadingText;
    btn.setAttribute('aria-busy', 'true');
  } else {
    btn.disabled = false;
    btn.textContent = btn.dataset.origText || btn.textContent;
    btn.removeAttribute('aria-busy');
  }
}

export function setFieldError(inputEl, errorEl, message, fixHint = '') {
  if (message) {
    inputEl?.classList.add('input-invalid');
    inputEl?.setAttribute('aria-invalid', 'true');
    if (errorEl) {
      errorEl.textContent = fixHint ? `${message} — Fix: ${fixHint}` : message;
      errorEl.classList.remove('hidden');
    }
  } else {
    inputEl?.classList.remove('input-invalid');
    inputEl?.removeAttribute('aria-invalid');
    if (errorEl) {
      errorEl.textContent = '';
      errorEl.classList.add('hidden');
    }
  }
}

/**
 * Explain why a button is disabled (title + optional sibling .disabled-reason).
 */
export function setButtonDisabledReason(btn, isDisabled, reason = '') {
  if (!btn) return;
  btn.disabled = Boolean(isDisabled);
  if (isDisabled && reason) {
    btn.title = reason;
    btn.setAttribute('aria-description', reason);
  } else {
    btn.removeAttribute('title');
    btn.removeAttribute('aria-description');
  }
  const hint = btn.parentElement?.querySelector('.disabled-reason');
  if (hint) {
    hint.textContent = isDisabled ? reason : '';
    hint.classList.toggle('hidden', !isDisabled || !reason);
  }
}

/**
 * Teaching Empty State: explains why it's empty and provides the next action.
 */
export function createTeachingEmptyState({ title, body, actionLabel, onAction }) {
  const box = document.createElement('div');
  box.className = 'empty-state-teach';
  const strong = document.createElement('strong');
  strong.textContent = title;
  const p = document.createElement('p');
  p.className = 'muted';
  p.textContent = body;
  box.append(strong, p);
  if (actionLabel && typeof onAction === 'function') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-secondary btn-sm';
    btn.textContent = actionLabel;
    btn.addEventListener('click', onAction);
    box.appendChild(btn);
  }
  return box;
}

export function applyTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', next);
  try {
    sessionStorage.setItem('pulsecare_theme', next);
  } catch {
    // ignore storage errors
  }
}

export function initThemeToggle(btnId = 'themeToggleBtn') {
  let initial = 'light';
  try {
    initial =
      sessionStorage.getItem('pulsecare_theme') ||
      (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  } catch {
    initial = 'light';
  }
  applyTheme(initial);

  const btn = document.getElementById(btnId);
  if (btn) {
    const labelEl = btn.querySelector('[data-theme-label]');
    const iconSvg = btn.querySelector('svg');
    const syncLabel = () => {
      const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
      if (labelEl) {
        labelEl.textContent = isDark ? 'Light mode' : 'Dark mode';
        if (iconSvg) {
          iconSvg.replaceChildren();
          const ns = 'http://www.w3.org/2000/svg';
          if (isDark) {
            const c = document.createElementNS(ns, 'circle');
            c.setAttribute('cx', '12');
            c.setAttribute('cy', '12');
            c.setAttribute('r', '4');
            const p = document.createElementNS(ns, 'path');
            p.setAttribute(
              'd',
              'M12 2v2M12 20v2m-7.07-17.07 1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41'
            );
            iconSvg.append(c, p);
          } else {
            const p = document.createElementNS(ns, 'path');
            p.setAttribute('d', 'M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z');
            iconSvg.appendChild(p);
          }
        }
      } else {
        btn.textContent = isDark ? 'Light mode' : 'Dark mode';
      }
      btn.setAttribute('aria-pressed', String(isDark));
    };
    syncLabel();
    btn.addEventListener('click', () => {
      const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
      const next = isDark ? 'light' : 'dark';
      const reduced =
        window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

      if (!reduced && document.startViewTransition) {
        const startClip = next === 'dark' ? 'inset(0 0 0 100%)' : 'inset(0 100% 0 0)';
        const t = document.startViewTransition(() => {
          applyTheme(next);
          syncLabel();
        });
        t.ready
          .then(() => {
            document.documentElement.animate(
              { clipPath: [startClip, 'inset(0 0 0 0)'] },
              {
                duration: 320,
                easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
                pseudoElement: '::view-transition-new(root)',
              }
            );
          })
          .catch(() => {});
      } else {
        applyTheme(next);
        syncLabel();
      }
    });
  }
}

/**
 * Number Odometer: rolls an integer/percentage smoothly from 0 to target.
 */
export function animateOdometer(el, targetValue, suffix = '', duration = 450) {
  if (!el) return;
  const target = Number(targetValue) || 0;
  const reduced =
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced || target === 0) {
    el.textContent = `${target}${suffix}`;
    return;
  }
  el.classList.add('odometer-num');
  const start = performance.now();
  const tick = (now) => {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    el.textContent = `${Math.round(target * eased)}${suffix}`;
    if (t < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/**
 * Text Decode: scrambles monospace glyphs briefly before settling on finalText.
 */
export function decodeText(el, finalText, duration = 260) {
  if (!el) return;
  const reduced =
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced) {
    el.textContent = finalText;
    return;
  }
  const glyphs = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789·/';
  const len = finalText.length;
  const start = performance.now();
  const frame = (now) => {
    const progress = Math.min(1, (now - start) / duration);
    const revealed = Math.floor(progress * len);
    let out = '';
    for (let i = 0; i < len; i++) {
      const ch = finalText[i];
      if (i < revealed || ch === ' ') {
        out += ch;
      } else {
        out += glyphs[Math.floor(Math.random() * glyphs.length)];
      }
    }
    el.textContent = out;
    if (progress < 1) {
      requestAnimationFrame(frame);
    } else {
      el.textContent = finalText;
    }
  };
  requestAnimationFrame(frame);
}

/**
 * Delete Collapse: smoothly collapses height and removes the element.
 */
export function collapseAndRemove(el) {
  if (!el) return;
  const reduced =
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduced) {
    el.remove();
    return;
  }
  el.style.maxHeight = `${el.offsetHeight}px`;
  void el.offsetHeight;
  el.classList.add('is-collapsing-delete');
  window.setTimeout(() => {
    el.remove();
  }, 240);
}

/**
 * Checkmate Draw: returns an animated SVG checkmark badge.
 */
export function createCheckmateIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '16');
  svg.setAttribute('height', '16');
  svg.setAttribute('class', 'checkmate-svg');
  svg.setAttribute('aria-hidden', 'true');
  const poly = document.createElementNS(ns, 'polyline');
  poly.setAttribute('points', '4 12 9.5 17.5 20 6.5');
  svg.appendChild(poly);
  return svg;
}

/**
 * Swipe Action: horizontal touch/pointer swipe left triggers callback.
 */
export function attachSwipeAction(card, onSwipeLeft) {
  if (!card || typeof onSwipeLeft !== 'function') return;
  card.classList.add('swipe-card');
  let startX = 0;
  let dx = 0;
  let active = false;

  card.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button, a, input, select, textarea')) return;
    startX = e.clientX;
    dx = 0;
    active = true;
  });

  card.addEventListener('pointermove', (e) => {
    if (!active) return;
    dx = e.clientX - startX;
    if (dx < -10 && dx > -110) {
      card.style.transform = `translateX(${dx}px)`;
    }
  });

  const end = () => {
    if (!active) return;
    active = false;
    card.style.transform = '';
    if (dx <= -72) {
      onSwipeLeft();
    }
  };
  card.addEventListener('pointerup', end);
  card.addEventListener('pointercancel', end);
}
