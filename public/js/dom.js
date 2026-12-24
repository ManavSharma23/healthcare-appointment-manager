/**
 * Safe DOM helpers — zero unescaped HTML interpolation, accessible toasts and modals.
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

export function showToast(message, type = 'info', durationMs = 4500) {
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
  toast.className = `toast toast-${type}`;
  toast.setAttribute('role', type === 'error' ? 'alert' : 'status');

  const text = document.createElement('span');
  text.textContent = message;

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'toast-close';
  close.setAttribute('aria-label', 'Dismiss notification');
  close.textContent = '×';
  close.addEventListener('click', () => toast.remove());

  toast.appendChild(text);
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
    card.className = 'modal-card';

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
