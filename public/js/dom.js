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

export function setFieldError(inputEl, errorEl, message) {
  if (message) {
    inputEl?.classList.add('input-invalid');
    inputEl?.setAttribute('aria-invalid', 'true');
    if (errorEl) {
      errorEl.textContent = message;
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
    const syncLabel = () => {
      const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
      btn.textContent = isDark ? 'Light mode' : 'Dark mode';
      btn.setAttribute('aria-pressed', String(isDark));
    };
    syncLabel();
    btn.addEventListener('click', () => {
      const isDark = document.documentElement.getAttribute('data-theme') === 'dark';
      applyTheme(isDark ? 'light' : 'dark');
      syncLabel();
    });
  }
}
