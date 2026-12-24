import { showConfirmDialog, showToast } from './dom.js';
import { createIcon } from './icons.js';

// Theme switch and mobile drawer are managed by /js/navbar.js

// Click-to-copy color tokens / hex codes
document.querySelectorAll('.copy-token-btn').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const val = btn.dataset.copyValue || '';
    if (!val) return;
    try {
      await navigator.clipboard.writeText(val);
      showToast(`Copied ${val} to clipboard`, 'success', 1800);
    } catch {
      showToast(`Token value: ${val}`, 'info', 1800);
    }
  });
});

// Populate icon gallery from icons.js
const iconGallery = document.getElementById('designIconGallery');
if (iconGallery) {
  const names = [
    'patient-book',
    'patient-appointments',
    'patient-prescriptions',
    'patient-summaries',
    'patient-waitlist',
    'doctor',
    'analytics',
    'admin',
    'superadmin',
  ];
  names.forEach((name) => {
    const chip = document.createElement('div');
    chip.className = 'icon-gallery-item';
    chip.appendChild(createIcon(name));
    const lbl = document.createElement('span');
    lbl.textContent = name;
    chip.appendChild(lbl);
    iconGallery.appendChild(chip);
  });
}

// Live toast trigger
const demoToastBtn = document.getElementById('demoToastTrigger');
if (demoToastBtn) {
  demoToastBtn.addEventListener('click', () => {
    showToast('Appointment confirmed for 10:00 IST', 'success', 3200, {
      actionLabel: 'Undo',
      onAction: () => showToast('Action reversed', 'info', 2000),
    });
  });
}

// Demo tabs
const tabCaption = document.getElementById('designTabCaption');
document.querySelectorAll('.design-demo-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.design-demo-tab').forEach((t) => t.classList.remove('active'));
    tab.classList.add('active');
    if (tabCaption) tabCaption.textContent = tab.dataset.tabMsg || '';
  });
});

// Preview modal specimen
const modalBtn = document.getElementById('openDesignModalBtn');
if (modalBtn) {
  modalBtn.addEventListener('click', async () => {
    const ok = await showConfirmDialog({
      title: 'Confirm appointment hold',
      message:
        'This accessible dialog traps focus, supports Escape to close, and uses explicit confirmation for destructive actions.',
      confirmLabel: 'Confirm',
    });
    if (ok) showToast('Modal confirmed', 'success', 2000);
  });
}

// Slick page-to-page transition for top nav links
document.querySelectorAll('a[data-nav-link]').forEach((link) => {
  link.addEventListener('click', (e) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const href = link.getAttribute('href');
    if (!href || href.startsWith('#') || window.location.pathname === href) return;
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    e.preventDefault();
    document.body.classList.add('page-transition-exit');
    window.setTimeout(() => {
      window.location.href = href;
    }, 145);
  });
});
