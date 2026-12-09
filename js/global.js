/**
 * FURNALITY NETWORK — GLOBAL CLIENT-SIDE ARCHITECTURE
 * Navigation mobile, Horloge locale visiteur & Footer Cloudflare D1
 */

const CLOUDFLARE_WORKER_URL = 'https://furnality-api.darkeoftime.workers.dev';

document.addEventListener('DOMContentLoaded', () => {
  if (typeof lucide !== 'undefined') {
    lucide.createIcons();
  }

  initMobileMenu();
  initVisitorClock();

  if (document.getElementById('footer-furnality')) {
    loadFooterLinks();
  }
});

function initMobileMenu() {
  const menuToggle = document.getElementById('menu-button') || document.getElementById('menu-toggle');
  const mobileMenu = document.getElementById('mobile-menu');

  if (!menuToggle || !mobileMenu) return;

  const setMenuState = (isOpen) => {
    mobileMenu.classList.toggle('hidden', !isOpen);
    menuToggle.setAttribute('aria-expanded', String(isOpen));
    menuToggle.setAttribute('aria-label', isOpen ? 'Fermer le menu' : 'Ouvrir le menu');
    menuToggle.innerHTML = `<i data-lucide="${isOpen ? 'x' : 'menu'}" width="20" height="20"></i>`;

    if (typeof lucide !== 'undefined') {
      lucide.createIcons({ nodes: [menuToggle] });
    }
  };

  menuToggle.addEventListener('click', (e) => {
    e.stopPropagation();
    const currentlyOpen = !mobileMenu.classList.contains('hidden');
    setMenuState(!currentlyOpen);
  });

  mobileMenu.querySelectorAll('a').forEach(link => {
    link.addEventListener('click', () => setMenuState(false));
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !mobileMenu.classList.contains('hidden')) {
      setMenuState(false);
    }
  });

  window.addEventListener('resize', () => {
    if (window.innerWidth >= 1024 && !mobileMenu.classList.contains('hidden')) {
      setMenuState(false);
    }
  });
}

function initVisitorClock() {
  const clockTargets = [
    document.getElementById('visitor-local-clock'),
    document.getElementById('mobile-visitor-clock')
  ].filter(Boolean);

  if (clockTargets.length === 0) return;

  const CITY_LABELS = {
    Noumea: 'Nouméa',
    Montreal: 'Montréal',
    Brussels: 'Bruxelles',
    Zurich: 'Zurich',
    Geneva: 'Genève',
    Reunion: 'La Réunion'
  };

  let cityLabel = 'Heure locale';
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && tz.includes('/')) {
      const rawCity = tz.split('/').pop().replace(/_/g, ' ');
      cityLabel = CITY_LABELS[rawCity] || rawCity;
    }
  } catch (e) {
    cityLabel = 'Heure locale';
  }

  const updateTime = () => {
    const now = new Date();
    const formattedTime = now.toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit'
    });
    const text = `${cityLabel} · ${formattedTime}`;
    clockTargets.forEach(el => {
      el.textContent = text;
    });
  };

  updateTime();
  setInterval(updateTime, 15000);
}

async function loadFooterLinks() {
  try {
    const res = await fetch(`${CLOUDFLARE_WORKER_URL}/api/footer-links`);
    if (!res.ok) throw new Error(`HTTP Error: ${res.status}`);

    const data = await res.json();

    const furnalityNav = document.getElementById('footer-furnality');
    const officeNav = document.getElementById('footer-office');
    const channelsNav = document.getElementById('footer-channels');

    if (furnalityNav) furnalityNav.innerHTML = '';
    if (officeNav) officeNav.innerHTML = '';
    if (channelsNav) channelsNav.innerHTML = '';

    data.forEach(link => {
      const a = document.createElement('a');
      a.href = link.url;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      a.className = 'footer-link';
      a.textContent = link.label;

      if (link.id >= 1000 && link.id < 2000 && furnalityNav) {
        furnalityNav.appendChild(a);
      } else if (link.id >= 2000 && link.id < 3000 && officeNav) {
        officeNav.appendChild(a);
      } else if (link.id >= 3000 && channelsNav) {
        channelsNav.appendChild(a);
      }
    });
  } catch (err) {
    console.error('Erreur de chargement du pied de page via Cloudflare:', err);
  }
}
