/**
 * Furnality News — site d'information (v11)
 * Données : Cloudflare Worker + D1 (/api/news/rubriques, /api/news/articles)
 * Images : https://raw.githack.com/FurnalityNetwork/Asset/main/Assets/NEWS/
 * Nouveautés : panneau « Toutes les rubriques », outils de lecture
 * (mode lecture, taille du texte, synthèse vocale), blocs rubriques façon BBC.
 */
(function () {
  'use strict';

  const API = (typeof CLOUDFLARE_WORKER_URL !== 'undefined' && /darkeoftime/.test(CLOUDFLARE_WORKER_URL)) ? CLOUDFLARE_WORKER_URL : 'https://furnality-api.darkeoftime.workers.dev';
  const NEWS_ASSETS = 'https://raw.githack.com/FurnalityNetwork/Asset/main/Assets/NEWS/';
  const MAIL = 'furnality@gmail.com';
  const VAPID_PUBLIC_KEY = 'BEka2v9ttEoGM_zhzF2V6VUPtY8t0-j9B_I5_8itByZzojAgMfOsE8m7PCocgEuL4-wY1YcGhhtcVZdRY-ToHs4';

  /* ---------- Utilitaires ---------- */
  const $ = (s, r = document) => r.querySelector(s);
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const isFilled = v => v !== null && v !== undefined && String(v).trim() !== '' && String(v).trim().toUpperCase() !== 'NULL';
  const norm = s => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
  const COLORS = ['rouge', 'rose', 'orange', 'jaune', 'bleu', 'vert', 'mauve', 'marron'];
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* stockage indisponible */ } }
  };

  const ICONS = {
    'arrow-right': '<path d="M5 12h14M12 5l7 7-7 7"/>',
    'mail': '<rect x="2" y="4" width="20" height="16"/><path d="M22 7l-10 6L2 7"/>',
    'link': '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
    'share': '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5l6.8 4M15.4 6.5l-6.8 4"/>',
    'newspaper': '<path d="M4 22h16a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2H8a2 2 0 0 0-2 2v16a2 2 0 0 1-2 2Zm0 0a2 2 0 0 1-2-2v-9c0-1.1.9-2 2-2h2"/><path d="M18 14h-8M15 18h-5M10 6h8v4h-8V6Z"/>',
    'search': '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
    'bell': '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
    'book': '<path d="M2 4h7a3 3 0 0 1 3 3v14a2 2 0 0 0-2-2H2z"/><path d="M22 4h-7a3 3 0 0 0-3 3v14a2 2 0 0 1 2-2h8z"/>',
    'close': '<path d="M6 6l12 12M18 6L6 18"/>',
    'play': '<path d="M7 4v16l13-8z"/>',
    'pause': '<path d="M8 4v16M16 4v16"/>',
    'stop': '<rect x="6" y="6" width="12" height="12"/>',
    'volume': '<path d="M11 5 6 9H2v6h4l5 4z"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/>'
  };
  const icon = n => `<svg class="n-icon" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ''}</svg>`;

  function resolveImage(img) {
    if (!isFilled(img)) return '';
    const s = String(img).trim();
    if (/^(https?:\/\/|\/|\.\/)/i.test(s)) return s;
    const clean = s.replace(/^\/+/, '');
    return NEWS_ASSETS + (clean.includes('%') ? clean : encodeURI(clean));
  }
  function readingTime(text) {
    if (!isFilled(text)) return '';
    const words = String(text).trim().split(/\s+/).filter(Boolean).length;
    if (!words) return '';
    return `${Math.max(1, Math.round(words / 200))} min`;
  }
  const parseDate = d => {
    if (!isFilled(d)) return null;
    const s = String(d).trim().replace(' ', 'T');
    const dt = new Date(s.length <= 10 ? s + 'T12:00:00' : s);
    return isNaN(dt) ? null : dt;
  };
  function timeAgo(d) {
    const dt = parseDate(d); if (!dt) return '';
    const min = Math.round((Date.now() - dt.getTime()) / 60000);
    if (min < 1) return 'À l’instant';
    if (min < 60) return `Il y a ${min} min`;
    if (min < 60 * 24) return `Il y a ${Math.floor(min / 60)} h`;
    if (min < 60 * 24 * 7) return `Il y a ${Math.floor(min / 1440)} j`;
    return dt.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  }
  const shortDate = d => { const dt = parseDate(d); return dt ? dt.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }) : ''; };
  const hhmm = d => { const dt = parseDate(d); return dt ? dt.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }) : ''; };
  const fmtFull = d => {
    const dt = parseDate(d); if (!dt) return '';
    return dt.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }) + (String(d).length > 10 ? ' à ' + hhmm(d).replace(':', ' h ') : '');
  };

  /* ---------- Données ---------- */
  async function load(path) {
    try {
      const r = await fetch(API + path);
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      return { ok: true, data: Array.isArray(j) ? j : [] };
    } catch (e) { console.error('News API', path, e); return { ok: false, data: [] }; }
  }
  async function loadOne(path) {
    try {
      const r = await fetch(API + path);
      if (r.status === 404 || r.status === 400) return { ok: false, status: r.status, data: null };
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const j = await r.json();
      return { ok: !!(j && typeof j === 'object' && !Array.isArray(j)), status: r.status, data: j };
    } catch (e) { console.error('News API', path, e); return { ok: false, status: 0, data: null }; }
  }
  const byDate = (a, b) => String(b.date_publication || '').localeCompare(String(a.date_publication || '')) || Number(b.id) - Number(a.id);

  let RUBS = [];
  let ARTS = [];
  const rubOf = a => {
    const found = RUBS.find(r => String(r.id) === String(a.rubrique_id));
    if (found) return found;
    if (a && isFilled(a.rubrique_nom)) {
      return {
        id: a.rubrique_id,
        nom: a.rubrique_nom,
        slug: a.rubrique_slug || String(a.rubrique_id || ''),
        couleur: a.rubrique_couleur || 'rouge'
      };
    }
    return null;
  };
  const rubClass = r => { const c = norm(r && r.couleur); return 'rub-' + (COLORS.includes(c) ? c : 'rouge'); };
  const articleUrl = a => `article.html?id=${encodeURIComponent(a.id)}`;
  const rubUrl = r => `rubrique.html?r=${encodeURIComponent(r.slug || r.id)}`;
  const countOf = r => ARTS.filter(a => String(a.rubrique_id) === String(r.id)).length;

  /* ---------- Gabarits ---------- */
  document.addEventListener('error', e => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || !img.dataset.nThumbFallback) return;
    const parent = img.parentNode;
    if (!parent) return;
    parent.classList.add('n-thumb--empty');
    const sp = document.createElement('span');
    sp.textContent = img.dataset.nThumbFallback;
    img.replaceWith(sp);
  }, true);

  function thumb(a, r) {
    const src = resolveImage(a.image);
    const label = esc(r ? r.nom : 'Furnality News');
    return `<div class="n-thumb ${!src ? 'n-thumb--empty' : ''}">${!src
      ? `<span>${label}</span>`
      : `<img src="${esc(src)}" alt="" loading="lazy" data-n-thumb-fallback="${label}">`}</div>`;
  }
  const kicker = r => r ? `<span class="n-kicker">${esc(r.nom)}</span>` : '';

  function bbcMeta(a, r, showReadTime = false) {
    const ago = timeAgo(a.date_publication);
    const rt = showReadTime ? readingTime(a.contenu) : '';
    const pieces = [];
    if (ago) pieces.push(`<span>${esc(ago)}</span>`);
    if (rt) pieces.push(`<span>${esc(rt)}</span>`);
    if (r) pieces.push(`<span class="n-bbc-tag">${esc(r.nom)}</span>`);
    if (!pieces.length) return '';
    return `<div class="n-bbc-meta">${pieces.join('<span class="n-bbc-meta-sep">|</span>')}</div>`;
  }

  function card(a, opts = {}) {
    const r = rubOf(a);
    const cls = ['n-card', opts.small ? 'n-card--sm' : '', opts.compact ? 'n-card--compact' : '', opts.text ? 'n-card--text' : '', opts.row ? 'n-card--row' : '', rubClass(r)].filter(Boolean).join(' ');
    const hideThumb = opts.text || opts.compact;
    return `
      <a class="${cls}" href="${articleUrl(a)}">
        ${hideThumb ? '' : thumb(a, r)}
        <h3 class="n-title">${esc(a.titre)}</h3>
        ${opts.chapo && isFilled(a.chapo) ? `<p class="n-chapo">${esc(a.chapo)}</p>` : ''}
        ${bbcMeta(a, r, !!opts.longRead)}
      </a>`;
  }

  function feedList(list) {
    return list.map(a => {
      const r = rubOf(a);
      return `<a class="n-feed-item ${rubClass(r)}" href="${articleUrl(a)}">
        <span class="n-time">${esc(shortDate(a.date_publication))}</span>
        <span>${kicker(r)}<span class="n-title" style="display:block">${esc(a.titre)}</span></span>
      </a>`;
    }).join('');
  }

  function emptyBox(title, opts = {}) {
    const eyebrow = opts.eyebrow || 'Salle de rédaction';
    const desc = opts.desc || 'La rédaction prépare les prochains articles. Revenez très bientôt.';
    const action = opts.action || '';
    return `
      <div class="n-empty-state">
        <div class="n-empty-icon">${icon(opts.icon || 'newspaper')}</div>
        <span class="n-kicker">${esc(eyebrow)}</span>
        <h3 class="n-empty-title">${esc(title)}</h3>
        <p class="n-empty-desc">${esc(desc)}</p>
        ${action ? `<div class="n-empty-actions">${action}</div>` : ''}
      </div>`;
  }
  const unavailable = () => emptyBox('Actualités momentanément indisponibles.', {
    eyebrow: 'Connexion au flux',
    desc: 'Impossible de joindre le serveur éditorial pour le moment. Réessayez dans quelques instants.',
    action: `<button class="n-btn n-btn--dark" type="button" onclick="location.reload()">Actualiser la page</button>`
  });

  /* Bloc rubrique façon BBC : une grande carte + grille de cartes */
  function rubBlock(r, items) {
    if (!items.length) return '';
    const big = items[0];
    const rest = items.slice(1, 5);
    const solo = !rest.length;
    return `
      <section class="n-section ${rubClass(r)}">
        <div class="n-sec-head n-sec-head--rub"><h2>${esc(r.nom)}</h2><a href="${rubUrl(r)}">Toute la rubrique ${icon('arrow-right')}</a></div>
        <div class="n-rub2 ${solo ? 'n-rub2--solo' : ''}">
          <div class="n-rub2-big">${card(big, { chapo: true })}</div>
          ${solo ? '' : `<div class="n-rub2-grid">${rest.map(a => card(a, { small: true })).join('')}</div>`}
        </div>
      </section>`;
  }

  /* ---------- Bandeau : rubriques, panneau « Toutes », horloge, recherche ---------- */
  function renderBand(activeSlug, onSearch) {
    const nav = $('#news-nav'); if (!nav) return;
    nav.innerHTML = `<a href="index.html" class="${activeSlug === '' ? 'is-active' : ''}">À la une</a>` +
      RUBS.map(r => `<a class="${rubClass(r)} ${String(r.slug || r.id) === activeSlug ? 'is-active' : ''}" href="${rubUrl(r)}"><i class="n-dot"></i>${esc(r.nom)}</a>`).join('');

    const d = $('#news-date');
    if (d) {
      const updateClock = () => {
        const now = new Date();
        const dateTxt = now.toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
        const timeTxt = now.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        d.innerHTML = `<span>${esc(dateTxt.charAt(0).toUpperCase() + dateTxt.slice(1))}</span><span class="n-clock">${esc(timeTxt)}</span>`;
      };
      updateClock();
      clearInterval(window._nClockTimer);
      window._nClockTimer = setInterval(updateClock, 1000);
    }

    const activeLink = nav.querySelector('.is-active');
    if (activeLink && nav.scrollWidth > nav.clientWidth) {
      nav.scrollLeft = Math.max(0, activeLink.offsetLeft - (nav.clientWidth - activeLink.offsetWidth) / 2);
    }

    const prevBtn = $('#n-cat-prev');
    const nextBtn = $('#n-cat-next');
    const updateScrollButtons = () => {
      if (!prevBtn || !nextBtn) return;
      const canScroll = nav.scrollWidth > nav.clientWidth + 4;
      prevBtn.hidden = !canScroll || nav.scrollLeft <= 2;
      nextBtn.hidden = !canScroll || nav.scrollLeft + nav.clientWidth >= nav.scrollWidth - 2;
    };
    if (prevBtn) prevBtn.addEventListener('click', () => nav.scrollBy({ left: -240, behavior: 'smooth' }));
    if (nextBtn) nextBtn.addEventListener('click', () => nav.scrollBy({ left: 240, behavior: 'smooth' }));
    nav.addEventListener('scroll', updateScrollButtons, { passive: true });
    window.addEventListener('resize', updateScrollButtons, { passive: true });
    requestAnimationFrame(updateScrollButtons);

    initCatPanel(activeSlug);

    const form = $('#news-search-form');
    const input = $('#news-search');
    if (form && input) {
      if (onSearch) {
        form.addEventListener('submit', e => { e.preventDefault(); onSearch(input.value); });
        input.addEventListener('input', () => onSearch(input.value));
      } else {
        form.addEventListener('submit', e => {
          e.preventDefault();
          const q = input.value.trim();
          if (q) location.href = `index.html?q=${encodeURIComponent(q)}`;
        });
      }
    }
  }

  /* Panneau « Toutes les rubriques » : s'ouvre sous la barre, par-dessus le contenu */
  function initCatPanel(activeSlug) {
    const bar = $('#n-band-cats');
    const btn = $('#n-cat-toggle');
    const panel = $('#n-cat-panel');
    const backdrop = $('#n-cat-backdrop');
    if (!bar || !btn || !panel) return;

    const total = ARTS.length;
    const tiles = [`<a class="n-cat-tile ${activeSlug === '' ? 'is-active' : ''}" style="--i:0" href="index.html"><span class="n-cat-sq" style="background:#0f1115"></span><span><b>À la une</b><small>${total ? total + ' article' + (total > 1 ? 's' : '') : 'Toute l’actualité'}</small></span></a>`]
      .concat(RUBS.map((r, i) => {
        const n = countOf(r);
        return `<a class="n-cat-tile ${rubClass(r)} ${String(r.slug || r.id) === activeSlug ? 'is-active' : ''}" style="--i:${i + 1}" href="${rubUrl(r)}"><span class="n-cat-sq"></span><span><b>${esc(r.nom)}</b><small>${isFilled(r.description) ? esc(r.description) : (n + ' article' + (n > 1 ? 's' : ''))}</small></span></a>`;
      }));
    panel.innerHTML = `<div class="n-cat-panel-in"><div class="n-wrap" style="padding:0"><div class="n-cat-panel-head"><h2>Toutes les rubriques</h2><span>${RUBS.length} rubrique${RUBS.length > 1 ? 's' : ''}</span></div><div class="n-cat-grid">${tiles.join('')}</div></div></div>`;

    const lbl = btn.querySelector('.n-cat-all-lbl');
    let open = false;
    const setOpen = (v, returnFocus) => {
      open = v;
      bar.classList.toggle('is-open', v);
      btn.setAttribute('aria-expanded', String(v));
      btn.setAttribute('aria-label', v ? 'Fermer la liste des rubriques' : 'Afficher toutes les rubriques');
      if (lbl) lbl.textContent = v ? 'Fermer' : 'Toutes';
      panel.setAttribute('aria-hidden', String(!v));
      if ('inert' in panel) panel.inert = !v;
      if (backdrop) backdrop.classList.toggle('is-on', v);
      if (v) { const first = panel.querySelector('.n-cat-tile.is-active') || panel.querySelector('.n-cat-tile'); if (first) setTimeout(() => first.focus({ preventScroll: true }), 60); }
      else if (returnFocus) btn.focus({ preventScroll: true });
    };
    setOpen(false);
    btn.addEventListener('click', () => setOpen(!open));
    if (backdrop) backdrop.addEventListener('click', () => setOpen(false));
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && open) setOpen(false, true); });
    document.addEventListener('click', e => { if (open && !bar.contains(e.target) && e.target !== backdrop) setOpen(false); });
    panel.addEventListener('click', e => { if (e.target.closest('a')) setOpen(false); });
    window.addEventListener('resize', () => { if (open) setOpen(false); }, { passive: true });
  }

  /* ---------- Accueil ---------- */
  async function pageHome() {
    const [rr, ar] = await Promise.all([load('/api/news/rubriques'), load('/api/news/articles?limit=100')]);
    RUBS = rr.data.slice().sort((a, b) => (Number(a.ordre) || 0) - (Number(b.ordre) || 0));
    const all = ar.ok ? ar.data.slice().sort(byDate) : [];
    ARTS = all;

    const front = $('#n-front');
    const homeSections = $('#n-home-sections');
    const searchBox = $('#n-search-results');

    const runSearch = rawQ => {
      const q = norm(rawQ);
      if (!searchBox || !homeSections) return;
      if (!q) { searchBox.hidden = true; homeSections.hidden = false; return; }
      homeSections.hidden = true;
      searchBox.hidden = false;
      const matches = all.filter(a => { const r = rubOf(a); return norm(`${a.titre} ${a.chapo} ${a.contenu} ${a.auteur} ${r ? r.nom : ''}`).includes(q); });
      searchBox.innerHTML = `
        <section class="n-section">
          <div class="n-sec-head">
            <h2>Résultats pour « ${esc(rawQ.trim())} » (${matches.length})</h2>
            <a href="index.html" id="n-clear-search">Effacer la recherche</a>
          </div>
          ${matches.length
            ? `<div class="n-grid2" style="grid-template-columns:repeat(auto-fill,minmax(280px,1fr))">${matches.map(a => card(a, { chapo: true })).join('')}</div>`
            : emptyBox('Aucun résultat trouvé.', {
                eyebrow: 'Recherche', icon: 'search',
                desc: `Aucun article ne correspond à « ${rawQ.trim()} ». Essayez avec un autre mot-clé ou parcourez les rubriques.`,
                action: `<button class="n-btn n-btn--dark" type="button" id="n-clear-search-btn">Effacer la recherche</button>`
              })}
        </section>`;
      const resetSearch = e => {
        e.preventDefault();
        const inp = $('#news-search'); if (inp) inp.value = '';
        history.replaceState(null, '', 'index.html');
        runSearch('');
      };
      const clr = $('#n-clear-search'); const clrBtn = $('#n-clear-search-btn');
      if (clr) clr.addEventListener('click', resetSearch);
      if (clrBtn) clrBtn.addEventListener('click', resetSearch);
    };

    renderBand('', runSearch);

    const hideSecondary = () => { const s = $('#n-more')?.closest('.n-section'); if (s) s.hidden = true; };
    if (!ar.ok) { hideSecondary(); front.innerHTML = `<div style="grid-column:1/-1">${unavailable()}</div>`; return; }
    if (!all.length) {
      hideSecondary();
      front.innerHTML = `<div style="grid-column:1/-1">${emptyBox('Aucun article publié pour le moment.', {
        eyebrow: 'Édition en préparation',
        desc: 'Les journalistes et contributeurs du réseau préparent les prochains sujets. Revenez très bientôt ou explorez nos antennes.',
        action: `<a class="n-btn n-btn--dark" href="https://furnality.pages.dev/Zapping">Découvrir Zapping</a>`
      })}</div>`;
      return;
    }

    const featured = all.filter(a => Number(a.a_la_une) > 0).sort((a, b) => Number(a.a_la_une) - Number(b.a_la_une));
    const pool = [...featured, ...all.filter(a => !featured.includes(a))];
    const used = new Set();
    const take = n => { const out = []; for (const a of pool) { if (out.length >= n) break; if (!used.has(a.id)) { used.add(a.id); out.push(a); } } return out; };

    /* ===== Bloc du haut : Une principale (6 col) + 4 brèves avec vignette à droite (6 col) + bandeau 4 colonnes ===== */
    const lead = take(1)[0];
    const rightCol = take(4);
    const strip = take(4);
    const lr = rubOf(lead);

    const frontMeta = (a, isLead = false) => {
      const ago = timeAgo(a.date_publication);
      const rt = readingTime(a.contenu);
      const rtLabel = rt ? (isLead ? `${rt} de lecture` : rt) : '';
      const parts = [ago, rtLabel].filter(Boolean);
      return parts.length ? `<div class="n-bbc-meta">${parts.map(p => `<span>${esc(p)}</span>`).join('<span>·</span>')}</div>` : '';
    };

    const sideCard = a => {
      const r = rubOf(a);
      return `
        <a class="n-side-item ${rubClass(r)}" href="${articleUrl(a)}">
          <div class="n-side-body">
            ${kicker(r)}
            <h3 class="n-title">${esc(a.titre)}</h3>
            ${frontMeta(a, false)}
          </div>
          ${thumb(a, r)}
        </a>`;
    };

    const stripCard = a => {
      const r = rubOf(a);
      return `
        <a class="n-card n-card--text ${rubClass(r)}" href="${articleUrl(a)}">
          ${kicker(r)}
          <h3 class="n-title">${esc(a.titre)}</h3>
          ${frontMeta(a, false)}
        </a>`;
    };

    front.innerHTML = `
      <div class="n-lead ${rubClass(lr)}">
        <a class="n-card ${rubClass(lr)}" href="${articleUrl(lead)}" style="gap:12px">
          ${thumb(lead, lr)}
          ${kicker(lr)}
          <h2 class="n-title">${esc(lead.titre)}</h2>
          ${isFilled(lead.chapo) ? `<p class="n-chapo">${esc(lead.chapo)}</p>` : ''}
          ${frontMeta(lead, true)}
        </a>
      </div>
      <div class="n-side">${rightCol.map(sideCard).join('')}</div>`;

    const stripBox = $('#n-strip');
    if (stripBox) {
      stripBox.hidden = !strip.length;
      stripBox.innerHTML = strip.map(stripCard).join('');
    }

    /* ===== Le reste — façon BBC ===== */
    const more = take(6);
    const moreBox = $('#n-more');
    if (more.length) {
      moreBox.innerHTML = more.map(a => card(a, { chapo: true })).join('');
    } else {
      $('#n-more').closest('.n-section').hidden = true;
    }
    const feedBox = $('#n-feed-list');
    if (feedBox) feedBox.innerHTML = feedList(all.slice(0, 8));

    const mostReadSec = $('#n-most-read-sec');
    const mostReadBox = $('#n-most-read');
    const topFive = pool.slice(0, 5);
    if (mostReadSec && mostReadBox && topFive.length >= 3) {
      mostReadSec.hidden = false;
      mostReadBox.innerHTML = topFive.map((a, idx) => `
        <a class="n-most-item ${rubClass(rubOf(a))}" href="${articleUrl(a)}">
          <span class="n-most-num">${idx + 1}</span>
          <h3 class="n-title">${esc(a.titre)}</h3>
        </a>`).join('');
    }

    const rubsBox = $('#n-rubs');
    rubsBox.innerHTML = RUBS.map(r => rubBlock(r, all.filter(a => String(a.rubrique_id) === String(r.id)).slice(0, 5))).join('');

    const preQ = new URLSearchParams(location.search).get('q');
    if (preQ) { const inp = $('#news-search'); if (inp) inp.value = preQ; runSearch(preQ); }
  }

  /* ---------- Rubrique ---------- */
  async function pageRubrique() {
    const slug = (new URLSearchParams(location.search).get('r') || '').trim();
    const [rr, arAll, arRub] = await Promise.all([
      load('/api/news/rubriques'),
      load('/api/news/articles?limit=100'),
      slug ? load(`/api/news/articles?rubrique=${encodeURIComponent(slug)}&limit=100`) : Promise.resolve({ ok: true, data: [] })
    ]);
    RUBS = rr.data.slice().sort((a, b) => (Number(a.ordre) || 0) - (Number(b.ordre) || 0));
    ARTS = arAll.data;
    const r = RUBS.find(x => String(x.slug || x.id) === slug) || RUBS.find(x => String(x.id) === slug);
    renderBand(r ? String(r.slug || r.id) : slug);
    const head = $('#n-rub-head'), box = $('#n-rub-list');
    if (!rr.ok || (!arAll.ok && !arRub.ok)) { box.innerHTML = unavailable(); return; }
    if (!r) {
      box.innerHTML = emptyBox('Rubrique introuvable.', { eyebrow: 'Erreur 404', desc: 'Cette rubrique n’existe pas ou a été déplacée.', action: `<a class="n-btn n-btn--dark" href="index.html">Retour à la une</a>` });
      return;
    }
    document.title = `${r.nom} — Furnality News`;
    head.className = `n-rub-head ${rubClass(r)}`;
    head.innerHTML = `<div class="n-wrap"><p class="n-crumbs"><a href="index.html">News</a> / ${esc(r.nom)}</p><h1>${esc(r.nom)}</h1>${isFilled(r.description) ? `<p>${esc(r.description)}</p>` : ''}</div>`;
    const sourceList = arRub.ok
      ? arRub.data
      : arAll.data.filter(a => String(a.rubrique_id) === String(r.id));
    const list = sourceList.slice().sort(byDate);
    box.className = rubClass(r);
    if (!list.length) {
      box.innerHTML = emptyBox('Aucun article dans cette rubrique.', { eyebrow: r.nom, desc: 'Aucun sujet n’a encore été publié dans cette catégorie. Retrouvez toute l’actualité du réseau à la une.', action: `<a class="n-btn n-btn--dark" href="index.html">Retour à la une</a>` });
      return;
    }
    const first = list.slice(0, 5);
    const solo = first.length === 1;
    box.innerHTML = `
      <div class="n-rub2 ${solo ? 'n-rub2--solo' : ''}" style="margin-bottom:36px">
        <div class="n-rub2-big">${card(first[0], { chapo: true })}</div>
        ${solo ? '' : `<div class="n-rub2-grid">${first.slice(1).map(a => card(a, { small: true })).join('')}</div>`}
      </div>
      ${list.length > 5 ? `<div class="n-sec-head"><h2>Plus d’articles</h2></div><div class="n-grid2" style="grid-template-columns:repeat(3,1fr)">${list.slice(5).map(a => card(a, { small: true, chapo: true })).join('')}</div>` : ''}`;
  }

  /* ---------- Outils de lecture : mode lecture, taille du texte, synthèse vocale ---------- */
  const SIZES = [0.88, 0.94, 1, 1.12, 1.25, 1.4, 1.6];
  const RATES = [1, 1.25, 1.5, 0.85];

  function initReadingTools(art) {
    const bar = $('#n-tools'); if (!bar) return;
    const body = document.body;

    /* -- Taille du texte -- */
    let si = Math.min(SIZES.length - 1, Math.max(0, parseInt(store.get('fn_news_fs', '2'), 10) || 2));
    const sizeLbl = $('#t-size'), minus = $('#t-minus'), plus = $('#t-plus');
    const applySize = () => {
      art.style.setProperty('--fs', SIZES[si]);
      sizeLbl.textContent = Math.round(SIZES[si] * 100) + ' %';
      minus.disabled = si === 0; plus.disabled = si === SIZES.length - 1;
      store.set('fn_news_fs', String(si));
    };
    minus.addEventListener('click', () => { if (si > 0) { si--; applySize(); } });
    plus.addEventListener('click', () => { if (si < SIZES.length - 1) { si++; applySize(); } });
    applySize();

    /* -- Mode lecture -- */
    const readerBtn = $('#t-reader');
    const readerLbl = readerBtn.querySelector('.n-tool-lbl');
    const themeBtns = [...document.querySelectorAll('#t-themes button')];
    const setTheme = t => {
      body.dataset.rtheme = t;
      themeBtns.forEach(b => b.setAttribute('aria-pressed', String(b.dataset.theme === t)));
      store.set('fn_news_rtheme', t);
    };
    setTheme(['light', 'sepia', 'dark'].includes(store.get('fn_news_rtheme', 'light')) ? store.get('fn_news_rtheme', 'light') : 'light');
    themeBtns.forEach(b => b.addEventListener('click', () => setTheme(b.dataset.theme)));
    const setReader = on => {
      body.classList.toggle('is-reader', on);
      readerBtn.setAttribute('aria-pressed', String(on));
      readerBtn.querySelector('svg').outerHTML = icon(on ? 'close' : 'book');
      if (readerLbl) readerLbl.textContent = on ? 'Quitter la lecture' : 'Mode lecture';
      window.scrollTo({ top: 0 });
    };
    readerBtn.addEventListener('click', () => setReader(!body.classList.contains('is-reader')));
    document.addEventListener('keydown', e => { if (e.key === 'Escape' && body.classList.contains('is-reader')) setReader(false); });
    if (new URLSearchParams(location.search).get('lecture') === '1') setReader(true);

    /* -- Synthèse vocale -- */
    const listen = $('#t-listen'), stopBtn = $('#t-stop'), rateBtn = $('#t-rate'), status = $('#t-status');
    const synth = window.speechSynthesis;
    if (!synth || typeof SpeechSynthesisUtterance === 'undefined') {
      listen.hidden = true; return;
    }
    const sources = [...art.querySelectorAll('h1, .n-lede, .n-body p')];
    const units = [];
    sources.forEach(el => {
      const text = el.textContent.replace(/\s+/g, ' ').trim();
      if (!text) return;
      const sentences = text.match(/[^.!?…]+[.!?…]*\s*/g) || [text];
      let buf = '';
      sentences.forEach(s => {
        if ((buf + s).length > 220 && buf) { units.push({ el, text: buf.trim() }); buf = s; } else buf += s;
      });
      if (buf.trim()) units.push({ el, text: buf.trim() });
    });
    if (!units.length) { listen.hidden = true; return; }

    let voice = null;
    const pickVoice = () => {
      const vs = synth.getVoices().filter(v => /^fr/i.test(v.lang));
      voice = vs.find(v => /fr[-_]FR/i.test(v.lang) && /google|thomas|amélie|amelie|audrey|marie|hortense|denise|henri/i.test(v.name)) || vs.find(v => /fr[-_]FR/i.test(v.lang)) || vs[0] || null;
    };
    pickVoice();
    if (synth.addEventListener) synth.addEventListener('voiceschanged', pickVoice);

    let state = 'idle';   // idle | playing | paused
    let idx = 0, token = 0, ri = Math.max(0, RATES.indexOf(parseFloat(store.get('fn_news_rate', '1')))) ;
    let marked = null;
    const mark = el => {
      if (marked && marked !== el) marked.classList.remove('is-speaking');
      marked = el;
      if (el) {
        el.classList.add('is-speaking');
        const r = el.getBoundingClientRect();
        if (r.top < 140 || r.bottom > window.innerHeight - 40) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
    };
    const ui = () => {
      const lbl = listen.querySelector('.n-tool-lbl');
      listen.querySelector('svg').outerHTML = icon(state === 'playing' ? 'pause' : 'volume');
      lbl.textContent = state === 'playing' ? 'Pause' : state === 'paused' ? 'Reprendre' : 'Écouter';
      listen.classList.toggle('is-on', state !== 'idle');
      stopBtn.hidden = rateBtn.hidden = state === 'idle';
      rateBtn.textContent = RATES[ri] + '×';
      status.classList.toggle('is-on', state !== 'idle');
      status.textContent = state === 'idle' ? '' : (state === 'paused' ? 'En pause' : 'Lecture en cours') + ' · ' + Math.min(100, Math.round(idx / units.length * 100)) + ' %';
    };
    const speak = i => {
      if (i >= units.length) { stop(); return; }
      idx = i;
      mark(units[i].el);
      const ut = new SpeechSynthesisUtterance(units[i].text);
      ut.lang = (voice && voice.lang) || 'fr-FR';
      if (voice) ut.voice = voice;
      ut.rate = RATES[ri];
      const my = token;
      ut.onstart = ui;
      ut.onend = () => { if (my === token) speak(i + 1); };
      ut.onerror = e => { if (my !== token) return; if (e.error === 'interrupted' || e.error === 'canceled') return; stop(); };
      synth.speak(ut);
    };
    const start = i => {
      token++; synth.cancel();
      const t = token;
      state = 'playing'; ui();
      setTimeout(() => { if (t === token) speak(i); }, 60);
    };
    const pause = () => { token++; synth.cancel(); state = 'paused'; ui(); };
    function stop() { token++; synth.cancel(); state = 'idle'; idx = 0; mark(null); ui(); }

    listen.addEventListener('click', () => {
      if (state === 'idle') start(0);
      else if (state === 'playing') pause();
      else start(idx);
    });
    stopBtn.addEventListener('click', stop);
    rateBtn.addEventListener('click', () => {
      ri = (ri + 1) % RATES.length; store.set('fn_news_rate', String(RATES[ri]));
      if (state === 'playing') start(idx); else ui();
    });
    window.addEventListener('pagehide', () => synth.cancel());
    window.addEventListener('beforeunload', () => synth.cancel());
    ui();
  }

  /* ---------- Article ---------- */
  async function pageArticle() {
    const id = (new URLSearchParams(location.search).get('id') || '').trim();
    const validId = /^\d+$/.test(id);
    const [rr, singleRes, ar] = await Promise.all([
      load('/api/news/rubriques'),
      validId ? loadOne(`/api/news/articles/${encodeURIComponent(id)}`) : Promise.resolve({ ok: false, status: 400, data: null }),
      load('/api/news/articles?limit=100')
    ]);
    RUBS = rr.data.slice().sort((a, b) => (Number(a.ordre) || 0) - (Number(b.ordre) || 0));
    ARTS = ar.data;
    const box = $('#n-article-root');
    const a = singleRes.ok ? singleRes.data : null;
    const r = a ? rubOf(a) : null;
    renderBand(r ? String(r.slug || r.id) : '__none__');
    if (validId && !singleRes.ok && singleRes.status !== 404 && singleRes.status !== 400) {
      box.innerHTML = `<div style="grid-column:1/-1">${unavailable()}</div>`;
      return;
    }
    if (!a) {
      box.innerHTML = `<div style="grid-column:1/-1">${emptyBox('Article introuvable.', { eyebrow: 'Erreur 404', desc: 'Cet article n’existe pas ou n’est plus publié sur Furnality News.', action: `<a class="n-btn n-btn--dark" href="index.html">Retour à la une</a>` })}</div>`;
      return;
    }
    document.title = `${a.titre} — Furnality News`;
    const all = ar.data.slice().sort(byDate);
    const paras = String(a.contenu || '').split(/\n+/).map(s => s.trim()).filter(Boolean);
    const related = all.filter(x => String(x.id) !== String(a.id) && String(x.rubrique_id) === String(a.rubrique_id)).slice(0, 3);
    const latest = all.filter(x => String(x.id) !== String(a.id)).slice(0, 6);
    const imgSrc = resolveImage(a.image);
    const rt = readingTime(a.contenu);

    const prog = $('#n-progress');
    if (prog) {
      prog.className = 'n-progress ' + rubClass(r);
      window.addEventListener('scroll', () => {
        const docH = document.documentElement.scrollHeight - window.innerHeight;
        prog.style.width = docH > 0 ? Math.min(100, Math.max(0, (window.scrollY / docH) * 100)) + '%' : '0%';
      }, { passive: true });
    }

    box.className = 'n-article-wrap ' + rubClass(r);
    box.innerHTML = `
      <article class="n-article" id="n-article">
        <div>${r ? `<a href="${rubUrl(r)}" class="n-kicker">${esc(r.nom)}</a>` : ''}</div>
        <h1>${esc(a.titre)}</h1>
        ${isFilled(a.chapo) ? `<p class="n-lede">${esc(a.chapo)}</p>` : ''}
        <div class="n-byline">
          <span>Publié le <b>${esc(fmtFull(a.date_publication))}</b></span>
          ${isFilled(a.auteur) ? `<span>Par <b>${esc(a.auteur)}</b></span>` : ''}
          ${isFilled(a.source) ? `<span>Source : <b>${esc(a.source)}</b></span>` : ''}
          ${rt ? `<span><b>${esc(rt)} de lecture</b></span>` : ''}
        </div>

        <div class="n-tools" id="n-tools" role="toolbar" aria-label="Outils de lecture">
          <button class="n-tool" id="t-reader" type="button" aria-pressed="false">${icon('book')}<span class="n-tool-lbl">Mode lecture</span></button>
          <span class="n-tools-sep" aria-hidden="true"></span>
          <div class="n-tools-grp" role="group" aria-label="Taille du texte">
            <button class="n-tool n-tool--icon" id="t-minus" type="button" aria-label="Réduire la taille du texte" style="font-size:13px">A−</button>
            <span class="n-size" id="t-size" aria-live="polite">100 %</span>
            <button class="n-tool n-tool--icon" id="t-plus" type="button" aria-label="Agrandir la taille du texte" style="font-size:16px">A+</button>
          </div>
          <span class="n-tools-sep" aria-hidden="true"></span>
          <button class="n-tool" id="t-listen" type="button">${icon('volume')}<span class="n-tool-lbl">Écouter</span></button>
          <button class="n-tool n-tool--icon" id="t-stop" type="button" aria-label="Arrêter la lecture vocale" hidden>${icon('stop')}</button>
          <button class="n-tool" id="t-rate" type="button" aria-label="Vitesse de lecture" hidden>1×</button>
          <span class="n-tts-status" id="t-status" aria-live="polite"></span>
          <span class="n-tools-grow"></span>
          <div class="n-themes" id="t-themes" role="group" aria-label="Thème de lecture">
            <button type="button" data-theme="light" aria-pressed="true">Clair</button>
            <button type="button" data-theme="sepia" aria-pressed="false">Sépia</button>
            <button type="button" data-theme="dark" aria-pressed="false">Sombre</button>
          </div>
        </div>

        ${imgSrc ? `<figure class="n-figure"><img src="${esc(imgSrc)}" alt="${esc(a.titre)}"></figure>` : ''}
        <div class="n-body">${paras.map(p => `<p>${esc(p)}</p>`).join('') || ''}</div>
        <div class="n-share">
          ${navigator.share ? `<button class="n-btn n-btn--dark" id="n-native-share" type="button">${icon('share')} Partager</button>` : ''}
          <button class="n-btn n-btn--dark" id="n-copy" type="button">${icon('link')} Copier le lien</button>
          <a class="n-btn" href="mailto:${MAIL}?subject=${encodeURIComponent('Précision sur : ' + a.titre)}">${icon('mail')} Signaler une erreur</a>
        </div>
        ${related.length ? `<section class="n-more"><div class="n-sec-head"><h2>À lire aussi</h2></div><div class="n-three">${related.map(x => card(x, { small: true })).join('')}</div></section>` : ''}
      </article>
      <aside class="n-feed">
        <div class="n-feed-head"><h3>Dernières infos</h3></div>
        <div class="n-feed-list">${feedList(latest)}</div>
      </aside>`;

    initReadingTools($('#n-article'));

    const nativeShare = $('#n-native-share');
    if (nativeShare) nativeShare.addEventListener('click', () => { navigator.share({ title: a.titre, text: a.chapo || a.titre, url: location.href }).catch(() => {}); });
    const copy = $('#n-copy');
    if (copy) copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(location.href); copy.textContent = 'Lien copié'; }
      catch (e) { copy.textContent = 'Copie impossible'; }
    });
  }

  /* ---------- Notifications Push (Web App iOS & Android) ---------- */
  function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = atob(base64);
    return Uint8Array.from([...rawData].map(char => char.charCodeAt(0)));
  }

  async function initPushNotifications() {
    const btn = $('#n-push-btn');
    if (!btn) return;
    const setLabel = txt => { btn.innerHTML = `${icon('bell')} <span>${esc(txt)}</span>`; };
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

    if (isIOS && !isStandalone) {
      btn.hidden = false;
      setLabel('Alertes');
      btn.addEventListener('click', () => {
        alert('Ouvre Furnality News depuis l’icône ajoutée sur ton écran d’accueil iPhone, puis appuie sur « Alertes » pour activer les notifications.');
      });
      return;
    }
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) return;

    try {
      const reg = await navigator.serviceWorker.register('/news/sw.js', { scope: '/news/' });
      const existingSub = await reg.pushManager.getSubscription();
      btn.hidden = false;
      if (existingSub && Notification.permission === 'granted') {
        setLabel('Alertes activées');
        btn.classList.add('is-subscribed');
        btn.disabled = true;
        return;
      }
      setLabel('Activer les alertes');
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        setLabel('Activation…');
        try {
          const perm = await Notification.requestPermission();
          if (perm !== 'granted') { setLabel('Alertes bloquées'); return; }
          const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(VAPID_PUBLIC_KEY) });
          const res = await fetch(`${API}/api/news/push/subscribe`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sub) });
          if (!res.ok) throw new Error('Erreur serveur');
          setLabel('Alertes activées');
          btn.classList.add('is-subscribed');
        } catch (err) {
          console.error('Erreur inscription Push:', err);
          btn.disabled = false;
          setLabel('Réessayer');
        }
      });
    } catch (err) { console.error('Service Worker Push:', err); }
  }

  document.addEventListener('DOMContentLoaded', () => {
    const fn = { home: pageHome, rubrique: pageRubrique, article: pageArticle }[document.body.dataset.page];
    if (fn) fn();
    initPushNotifications();
  });
})();
