import { initThemeToggle } from './dom.js';

initThemeToggle('themeToggleBtn');

(async () => {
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
    badge.textContent = 'API Offline';
  }
})();
