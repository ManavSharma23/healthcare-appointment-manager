const prefersReducedMotion = () =>
  window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const THEME_KEY = 'pulsecare_theme';

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // ignore storage errors
  }
  const toggleBtn = document.getElementById('themeToggleBtn');
  if (toggleBtn) {
    toggleBtn.setAttribute('aria-pressed', String(theme === 'dark'));
    toggleBtn.setAttribute(
      'aria-label',
      theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'
    );
  }
  const mobileBtn = document.getElementById('mobileThemeToggleBtn');
  if (mobileBtn) {
    mobileBtn.textContent = theme === 'dark' ? 'Light mode' : 'Dark mode';
  }
}

function initThemeSwitchWithCircle() {
  const initial = (() => {
    try {
      const saved = localStorage.getItem(THEME_KEY);
      if (saved === 'dark' || saved === 'light') return saved;
    } catch {
      // ignore
    }
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches
      ? 'dark'
      : 'light';
  })();
  applyTheme(initial);

  const toggleBtn = document.getElementById('themeToggleBtn');
  const mobileBtn = document.getElementById('mobileThemeToggleBtn');

  const handleToggle = (triggerEl) => {
    const current =
      document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    const next = current === 'dark' ? 'light' : 'dark';

    if (prefersReducedMotion() || !document.startViewTransition || !triggerEl) {
      applyTheme(next);
      return;
    }

    const rect = triggerEl.getBoundingClientRect();
    const x = rect.left + rect.width / 2;
    const y = rect.top + rect.height / 2;
    const maxRadius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y)
    );

    const transition = document.startViewTransition(() => {
      applyTheme(next);
    });

    transition.ready
      .then(() => {
        document.documentElement.animate(
          {
            clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${maxRadius}px at ${x}px ${y}px)`],
          },
          {
            duration: 380,
            easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
            pseudoElement: '::view-transition-new(root)',
          }
        );
      })
      .catch(() => {});
  };

  if (toggleBtn) toggleBtn.addEventListener('click', () => handleToggle(toggleBtn));
  if (mobileBtn) mobileBtn.addEventListener('click', () => handleToggle(mobileBtn));
}

function initSlidingHoverPill() {
  const nav = document.querySelector('.desktop-nav-links');
  const pill = document.getElementById('navHoverPill');
  if (!nav || !pill) return;

  const links = Array.from(nav.querySelectorAll('a'));
  links.forEach((link, idx) => {
    link.style.setProperty('--nav-i', String(idx));

    link.addEventListener('mouseenter', () => {
      if (prefersReducedMotion()) return;
      const navRect = nav.getBoundingClientRect();
      const linkRect = link.getBoundingClientRect();
      pill.style.width = `${linkRect.width}px`;
      pill.style.transform = `translateX(${linkRect.left - navRect.left}px)`;
      pill.style.opacity = '1';
    });
  });

  nav.addEventListener('mouseleave', () => {
    pill.style.opacity = '0';
  });
}

function initScrollFloatingAndProgress() {
  const header = document.getElementById('siteNavbar');
  const progressBar = document.getElementById('navScrollProgress');
  if (!header) return;

  const onScroll = () => {
    const y = window.scrollY || document.documentElement.scrollTop;
    header.classList.toggle('is-scrolled', y > 32);

    if (progressBar) {
      const docHeight = document.documentElement.scrollHeight - window.innerHeight;
      const pct = docHeight > 0 ? Math.min(100, Math.max(0, (y / docHeight) * 100)) : 0;
      progressBar.style.width = `${pct}%`;
    }
  };

  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });
}

function initLogoHeartbeatReplay() {
  const brand = document.querySelector('.brand-heartbeat');
  const path = brand?.querySelector('.heartbeat-path');
  if (!brand || !path) return;

  brand.addEventListener('mouseenter', () => {
    if (prefersReducedMotion()) return;
    path.classList.remove('draw-active');
    void path.getBoundingClientRect();
    path.classList.add('draw-active');
  });
}

function initMobileMenuMorph() {
  const menuBtn = document.getElementById('mobileMenuBtn');
  const drawer = document.getElementById('mobileNavDrawer');
  if (!menuBtn || !drawer) return;

  const links = Array.from(drawer.querySelectorAll('a'));
  links.forEach((l, i) => l.style.setProperty('--mob-i', String(i)));

  menuBtn.addEventListener('click', () => {
    const isHidden = drawer.classList.toggle('hidden');
    menuBtn.classList.toggle('is-open', !isHidden);
    menuBtn.setAttribute('aria-expanded', String(!isHidden));
  });

  links.forEach((link) => {
    link.addEventListener('click', () => {
      drawer.classList.add('hidden');
      menuBtn.classList.remove('is-open');
      menuBtn.setAttribute('aria-expanded', 'false');
    });
  });
}

initThemeSwitchWithCircle();
initSlidingHoverPill();
initScrollFloatingAndProgress();
initLogoHeartbeatReplay();
initMobileMenuMorph();
