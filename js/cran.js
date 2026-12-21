/**
 * CRAN — Conseil de Régulation de l'Audiovisuel et du Numérique
 * Données : API unifiée Cloudflare Worker + D1 (furnality-db)
 * Aucune dépendance externe.
 */
const CRAN_API = (typeof CRAN_API_URL !== 'undefined')
  ? CRAN_API_URL
  : 'https://furnality-api.darkeoftime.workers.dev';
const CRAN_MAIL = 'furnality@gmail.com';

const REPORT_CATEGORY_LABELS = {
  ia_non_declaree: 'Contenu généré par IA non déclaré',
  classification: 'Classification / contenu inapproprié',
  propos: 'Propos problématiques, désinformation ou atteinte',
  droits_auteur: 'Atteinte aux droits d’auteur',
  technique: 'Problème technique de diffusion',
  autre: 'Autre motif'
};

const LEGACY_MOTIF_MAP = {
  'contenu inapproprie ou choquant': 'classification',
  'non-respect de la charte des antennes': 'ia_non_declaree',
  'desinformation': 'propos',
  'atteinte aux droits d’auteur': 'droits_auteur',
  "atteinte aux droits d'auteur": 'droits_auteur',
  'atteinte a une personne': 'propos',
  'autre': 'autre'
};

/* ---------- Utilitaires ---------- */
const $ = (sel, root = document) => root.querySelector(sel);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));
const isFilled = v =>
  v !== null && v !== undefined &&
  String(v).trim() !== '' &&
  String(v).trim().toUpperCase() !== 'NULL';
const norm = s => String(s ?? '')
  .toLowerCase()
  .normalize('NFD')
  .replace(/[\u0300-\u036f]/g, '')
  .trim();
const safeUrl = u =>
  (isFilled(u) && /^(https?:\/\/|\/|\.\/|[\w-]+\.[\w]+)/i.test(String(u).trim()))
    ? String(u).trim()
    : '#';

const ICONS = {
  'arrow-right': '<path d="M5 12h14M12 5l7 7-7 7"/>',
  'arrow-left': '<path d="M19 12H5M12 19l-7-7 7-7"/>',
  'download': '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
  'external': '<path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6M15 3h6v6M10 14L21 3"/>',
  'file': '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8 13h8M8 17h5"/>',
  'menu': '<path d="M4 6h16M4 12h16M4 18h16"/>',
  'x': '<path d="M18 6L6 18M6 6l12 12"/>',
  'mail': '<rect x="2" y="4" width="20" height="16"/><path d="M22 7l-10 6L2 7"/>',
  'shield': '<path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="M9 12l2 2 4-4"/>',
  'alert': '<path d="M10.3 3.9L1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01"/>',
  'scale': '<path d="M12 3v18M5 21h14M5 7l-3 8a4 4 0 0 0 6 0zM19 7l-3 8a4 4 0 0 0 6 0zM5 7h14"/>',
  'tv': '<rect x="2" y="7" width="20" height="14"/><path d="M17 2l-5 5-5-5"/>',
  'radio': '<circle cx="12" cy="12" r="2"/><path d="M16.2 7.8a6 6 0 0 1 0 8.4M7.8 16.2a6 6 0 0 1 0-8.4M19.1 4.9a10 10 0 0 1 0 14.2M4.9 19.1a10 10 0 0 1 0-14.2"/>',
  'bonus': '<polygon points="5 3 19 12 5 21 5 3"/>',
  'archive': '<rect x="2" y="4" width="20" height="5"/><path d="M4 9v10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9M10 13h4"/>',
  'search': '<circle cx="11" cy="11" r="8"/><path d="M21 21l-4.3-4.3"/>',
  'folder': '<path d="M3 7a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  'check': '<path d="M20 6L9 17l-5-5"/>',
  'eye': '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8S1 12 1 12z"/><circle cx="12" cy="12" r="3"/>',
  'megaphone': '<path d="M3 11v2a1 1 0 0 0 1 1h3l8 5V5L7 10H4a1 1 0 0 0-1 1zM19 9a4 4 0 0 1 0 6"/>'
};
const icon = (name, cls = '') => `<svg class="icon ${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name] || ''}</svg>`;

function fmtDate(d) {
  if (!isFilled(d)) return '';
  const s = String(d).trim();
  const dt = new Date(s.length <= 10 ? s + 'T12:00:00' : s.replace(' ', 'T'));
  return Number.isNaN(dt.getTime())
    ? s
    : dt.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
}
function fmtDateShort(d) {
  if (!isFilled(d)) return '';
  const s = String(d).trim();
  const dt = new Date(s.length <= 10 ? s + 'T12:00:00' : s.replace(' ', 'T'));
  return Number.isNaN(dt.getTime())
    ? s
    : dt.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

/* Style des types d'annonces / statuts */
function toneOf(label) {
  const k = norm(label);
  if (/revocation|revoque|retrait|sanction|interdiction|arret|ferme/.test(k)) return 'badge--danger';
  if (/suspension|mise en demeure|suspendu/.test(k)) return 'badge--alert';
  if (/avertissement|signalement|surveillance|enquete|instruction/.test(k)) return 'badge--warn';
  if (/autoris|nouvelle|agree|conforme|actif|active/.test(k)) return 'badge--ok';
  return '';
}
const badge = label => isFilled(label) ? `<span class="badge ${toneOf(label)}">${esc(label)}</span>` : '';

/* ---------- Appels API unifiée ---------- */
async function fetchJson(path, fallback) {
  try {
    const res = await fetch(CRAN_API + path);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const data = await res.json();
    return { ok: true, data };
  } catch (err) {
    console.error('CRAN API', path, err);
    return { ok: false, data: fallback };
  }
}

const byDateDesc = (a, b) =>
  String(b.date || '').localeCompare(String(a.date || '')) || Number(b.id) - Number(a.id);

async function loadBootstrap() {
  const r = await fetchJson('/api/cran/bootstrap', null);
  const raw = r.ok && r.data && typeof r.data === 'object' ? r.data : {};
  const decisions = Array.isArray(raw.decisions) ? [...raw.decisions].sort(byDateDesc) : [];
  return {
    ok: r.ok,
    registry: Array.isArray(raw.registry) ? raw.registry : [],
    docs: Array.isArray(raw.docs) ? raw.docs : [],
    decisions,
    signals: Array.isArray(raw.signals) ? raw.signals : []
  };
}

async function loadMediaLists() {
  const [tv, radio, rff] = await Promise.all([
    fetchJson('/api/zapping/channels?group=all', []),
    fetchJson('/api/radio/stations?group=all', []),
    fetchJson('/api/rff/stations', [])
  ]);
  return {
    ok: tv.ok || radio.ok || rff.ok,
    tv: Array.isArray(tv.data) ? tv.data : [],
    radio: Array.isArray(radio.data) ? radio.data : [],
    rff: Array.isArray(rff.data) ? rff.data : []
  };
}

const isDecision = n => isFilled(n && n.numero_decision);

/* ---------- Catalogue unifié (CRAN + TV + Radio + RFF) ---------- */
function classifyEntity(rawType, mediaKind, group, statut) {
  const t = norm(rawType), g = norm(group), s = norm(statut);
  if (t.includes('bonus') || g === 'bonus' || s.includes('bonus')) return 'bonus';
  if (mediaKind === 'rff' || t === 'rff' || t.includes('rff')) return 'rff';
  if (mediaKind === 'tv' || /^(tv|tele|chaine)/.test(t)) return 'tv';
  if (mediaKind === 'radio' || /^(radio|rdo|station)/.test(t)) return 'radio';
  return 'other';
}

function isEntityArchived(group, statut) {
  return /^archiv/i.test(norm(group)) || /^archiv/i.test(norm(statut));
}

function matchMediaItem(regRow, items, extraKeyFn) {
  const regSlug = norm(regRow.entite_slug || regRow.slug);
  const regName = norm(regRow.entite_nom || regRow.nom);
  return items.find(item => {
    const slug = norm(item.slug);
    const name = norm(item.name);
    const extra = extraKeyFn ? norm(extraKeyFn(item)) : '';
    return (regSlug && (slug === regSlug || (extra && extra === regSlug))) ||
           (regName && (name === regName || (extra && extra === regName)));
  }) || null;
}

function buildCatalog(registry, media) {
  const matchedTv = new Set(), matchedRadio = new Set(), matchedRff = new Set();
  const catalog = [];

  registry.forEach(reg => {
    const t = norm(reg.entite_type);
    let mediaKind = null, mediaItem = null;

    if (t === 'rff' || t.includes('rff')) {
      mediaItem = matchMediaItem(reg, media.rff, x => x.code);
      if (mediaItem) { mediaKind = 'rff'; matchedRff.add(mediaItem.id); }
    } else if (/^(tv|tele|chaine|bonus)/.test(t)) {
      mediaItem = matchMediaItem(reg, media.tv);
      if (mediaItem) { mediaKind = 'tv'; matchedTv.add(mediaItem.id); }
    } else if (/^(radio|rdo|station)/.test(t)) {
      mediaItem = matchMediaItem(reg, media.radio);
      if (mediaItem) { mediaKind = 'radio'; matchedRadio.add(mediaItem.id); }
      else {
        mediaItem = matchMediaItem(reg, media.rff, x => x.code);
        if (mediaItem) { mediaKind = 'rff'; matchedRff.add(mediaItem.id); }
      }
    } else {
      mediaItem = matchMediaItem(reg, media.tv);
      if (mediaItem) { mediaKind = 'tv'; matchedTv.add(mediaItem.id); }
      else {
        mediaItem = matchMediaItem(reg, media.radio);
        if (mediaItem) { mediaKind = 'radio'; matchedRadio.add(mediaItem.id); }
        else {
          mediaItem = matchMediaItem(reg, media.rff, x => x.code);
          if (mediaItem) { mediaKind = 'rff'; matchedRff.add(mediaItem.id); }
        }
      }
    }

    const group = mediaItem ? (mediaItem.channel_group || mediaItem.station_group || mediaItem.group || '') : '';
    const statut = isFilled(reg.statut) ? reg.statut : '';
    const category = classifyEntity(reg.entite_type, mediaKind, group, statut);
    const archived = isEntityArchived(group, statut);
    const name = isFilled(reg.entite_nom || reg.nom) ? (reg.entite_nom || reg.nom) : (mediaItem ? mediaItem.name : '');
    const slug = isFilled(reg.entite_slug || reg.slug) ? (reg.entite_slug || reg.slug) : (mediaItem ? mediaItem.slug : '');
    const logo = (mediaItem && isFilled(mediaItem.logo_url || mediaItem.logo))
      ? (mediaItem.logo_url || mediaItem.logo)
      : (isFilled(reg.logo_url || reg.logo) ? (reg.logo_url || reg.logo) : '');

    catalog.push({
      key: slug || norm(name) || `reg-${reg.id}`,
      slug, name, logo, category, archived,
      statut: statut || (archived ? 'Archivée' : ''),
      legacyId: isFilled(reg.legacy_diffusion_id ?? reg.diffusion_id) ? String(reg.legacy_diffusion_id ?? reg.diffusion_id) : '',
      reg
    });
  });

  media.tv.forEach(c => {
    if (matchedTv.has(c.id)) return;
    const archived = isEntityArchived(c.channel_group, '');
    catalog.push({
      key: c.slug || `tv-${c.id}`,
      slug: c.slug || '',
      name: c.name || '',
      logo: isFilled(c.logo_url || c.logo) ? (c.logo_url || c.logo) : '',
      category: c.channel_group === 'bonus' ? 'bonus' : 'tv',
      archived,
      statut: archived ? 'Archivée' : '',
      legacyId: '',
      reg: null
    });
  });

  media.radio.forEach(s => {
    if (matchedRadio.has(s.id)) return;
    const archived = isEntityArchived(s.station_group, '');
    catalog.push({
      key: s.slug || `rad-${s.id}`,
      slug: s.slug || '',
      name: s.name || '',
      logo: isFilled(s.logo_url || s.logo) ? (s.logo_url || s.logo) : '',
      category: 'radio',
      archived,
      statut: archived ? 'Archivée' : '',
      legacyId: '',
      reg: null
    });
  });

  media.rff.forEach(s => {
    if (matchedRff.has(s.id)) return;
    catalog.push({
      key: s.slug || s.code || `rff-${s.id}`,
      slug: s.slug || '',
      name: s.name || '',
      logo: isFilled(s.logo_url || s.logo) ? (s.logo_url || s.logo) : '',
      category: 'rff',
      archived: false,
      statut: '',
      legacyId: '',
      reg: null
    });
  });

  return catalog;
}

function decisionEntityKey(n, catalog) {
  if (isFilled(n.entite_slug)) return norm(n.entite_slug);
  if (isFilled(n.entite_nom)) return norm(n.entite_nom);
  const leg = n.legacy_diffusion_id ?? n.diffusion_id;
  if (isFilled(leg)) {
    const match = catalog.find(x => x.legacyId === String(leg));
    return match ? norm(match.key) : String(leg);
  }
  return '';
}

function decisionEntityName(n, catalog) {
  if (isFilled(n.entite_nom)) return String(n.entite_nom).trim();
  if (isFilled(n.entite_slug)) {
    const match = catalog.find(x => norm(x.slug) === norm(n.entite_slug));
    return match ? match.name : String(n.entite_slug).trim();
  }
  const leg = n.legacy_diffusion_id ?? n.diffusion_id;
  if (isFilled(leg)) {
    const match = catalog.find(x => x.legacyId === String(leg));
    if (match) return match.name;
  }
  return '';
}

const unavailable = what =>
  `<div class="empty">${icon('alert')}<p style="margin-top:8px">${esc(what)} momentanément indisponible. Réessayez dans quelques instants.</p></div>`;
const emptyBox = msg => `<div class="empty">${esc(msg)}</div>`;

/* ---------- Gabarits ---------- */
function newsCard(n, catalog) {
  const chan = decisionEntityName(n, catalog);
  return `
    <a class="card" href="actualites.html?id=${encodeURIComponent(n.id)}">
      <div class="card-meta">${badge(n.type)}<span>${esc(fmtDate(n.date))}</span></div>
      <h3 class="card-title">${esc(n.titre)}</h3>
      ${isFilled(n.resume) ? `<p class="card-text">${esc(n.resume)}</p>` : ''}
      <div class="card-foot card-meta">
        ${chan ? `<span>${esc(chan)}</span>` : ''}
        <span class="link-arrow" style="margin-left:auto">Lire ${icon('arrow-right')}</span>
      </div>
    </a>`;
}

function bindLogoFallbacks(root) {
  root.querySelectorAll('img[data-fallback-name]').forEach(img => {
    img.addEventListener('error', () => {
      const wrap = img.parentNode;
      if (!wrap) return;
      wrap.classList.add('chan-logo--empty');
      wrap.textContent = img.dataset.fallbackName || '';
    }, { once: true });
  });
}

/* ---------- Pages ---------- */
async function pageHome() {
  const [boot, media] = await Promise.all([loadBootstrap(), loadMediaLists()]);
  const catalog = buildCatalog(boot.registry, media);
  const active = catalog.filter(x => !x.archived);
  const tvCount = active.filter(x => x.category === 'tv' || x.category === 'bonus').length;
  const rdoCount = active.filter(x => x.category === 'radio' || x.category === 'rff').length;

  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  const hasCatalog = boot.ok || media.ok;
  set('stat-tv', hasCatalog ? tvCount : '—');
  set('stat-rdo', hasCatalog ? rdoCount : '—');
  set('stat-dec', boot.ok ? boot.decisions.filter(isDecision).length : '—');
  set('stat-doc', boot.ok ? boot.docs.length : '—');

  const box = $('#home-news');
  if (!box) return;
  if (!boot.ok) { box.innerHTML = unavailable('Les annonces sont'); return; }
  if (!boot.decisions.length) { box.innerHTML = emptyBox('Aucune annonce publiée pour le moment.'); return; }
  box.innerHTML = boot.decisions.slice(0, 3).map(n => newsCard(n, catalog)).join('');
}

async function pageNews() {
  const root = $('#news-root');
  const [boot, media] = await Promise.all([loadBootstrap(), loadMediaLists()]);
  const catalog = buildCatalog(boot.registry, media);
  const id = new URLSearchParams(location.search).get('id');

  if (id) {
    let n = boot.decisions.find(x => String(x.id) === String(id)) || null;
    if (!n) {
      const single = await fetchJson(`/api/cran/decisions/${encodeURIComponent(id)}`, null);
      if (single.ok && single.data && single.data.id) {
        n = single.data;
      } else if (!boot.ok) {
        root.innerHTML = unavailable('Les annonces sont');
        return;
      }
    }
    if (!n) {
      root.innerHTML = emptyBox('Cette annonce est introuvable ou n’est plus publiée.') +
        `<p style="margin-top:20px"><a class="link-arrow" href="actualites.html">${icon('arrow-left')} Toutes les annonces</a></p>`;
      return;
    }
    document.title = `${n.titre} — CRAN`;
    const pt = $('#page-title'), pl = $('#page-lead');
    if (pt) pt.textContent = n.titre;
    if (pl) pl.hidden = true;
    const chan = decisionEntityName(n, catalog);
    const paras = String(n.contenu || n.resume || '').split(/\n{1,}/).map(s => s.trim()).filter(Boolean);
    root.innerHTML = `
      <article class="article">
        <a class="link-arrow" href="actualites.html">${icon('arrow-left')} Toutes les annonces</a>
        <div class="facts">
          <div><b>Type</b>${badge(n.type) || '—'}</div>
          <div><b>Date</b>${esc(fmtDate(n.date))}</div>
          ${isDecision(n) ? `<div><b>Décision n°</b>${esc(n.numero_decision)}</div>` : ''}
          ${chan ? `<div><b>Chaîne / station</b>${esc(chan)}</div>` : ''}
        </div>
        <div class="prose">${paras.map(p => `<p>${esc(p)}</p>`).join('') || '<p>—</p>'}</div>
      </article>`;
    return;
  }

  if (!boot.ok) { root.innerHTML = unavailable('Les annonces sont'); return; }
  if (!boot.decisions.length) { root.innerHTML = emptyBox('Aucune annonce publiée pour le moment.'); return; }

  const types = [...new Set(boot.decisions.map(n => n.type).filter(isFilled))];
  root.innerHTML = `
    <div class="chips" id="news-chips" role="group" aria-label="Filtrer par type">
      <button class="chip is-active" data-type="">Toutes</button>
      ${types.map(t => `<button class="chip" data-type="${esc(t)}">${esc(t)}</button>`).join('')}
    </div>
    <div class="grid" id="news-grid"></div>`;
  const grid = $('#news-grid');
  const draw = type => {
    const list = boot.decisions.filter(n => !type || n.type === type);
    grid.innerHTML = list.length ? list.map(n => newsCard(n, catalog)).join('') : emptyBox('Aucune annonce de ce type.');
  };
  $('#news-chips').addEventListener('click', e => {
    const b = e.target.closest('.chip'); if (!b) return;
    document.querySelectorAll('#news-chips .chip').forEach(c => c.classList.toggle('is-active', c === b));
    draw(b.dataset.type);
  });
  draw('');
}

async function pageDecisions() {
  const root = $('#dec-root');
  const [boot, media] = await Promise.all([loadBootstrap(), loadMediaLists()]);
  if (!boot.ok) { root.innerHTML = unavailable('Le registre est'); return; }
  const catalog = buildCatalog(boot.registry, media);
  const all = boot.decisions.filter(isDecision);
  if (!all.length) { root.innerHTML = emptyBox('Aucune décision publiée pour le moment.'); return; }

  const types = [...new Set(all.map(n => n.type).filter(isFilled))];
  const entityMap = new Map();
  all.forEach(n => {
    const key = decisionEntityKey(n, catalog);
    if (key && !entityMap.has(key)) entityMap.set(key, decisionEntityName(n, catalog) || key);
  });
  const entityOptions = [...entityMap.entries()].sort((a, b) => a[1].localeCompare(b[1], 'fr'));

  const preRaw = new URLSearchParams(location.search).get('chaine') || '';
  let preKey = '';
  if (preRaw) {
    const preNorm = norm(preRaw);
    const matchedCat = catalog.find(x =>
      norm(x.key) === preNorm || norm(x.slug) === preNorm || norm(x.name) === preNorm || x.legacyId === preRaw
    );
    if (matchedCat && entityMap.has(norm(matchedCat.key))) preKey = norm(matchedCat.key);
    else if (entityMap.has(preNorm)) preKey = preNorm;
    else if (entityMap.has(preRaw)) preKey = preRaw;
  }

  root.innerHTML = `
    <div class="toolbar">
      <div class="field"><label class="sr-only" for="f-type">Type de décision</label>
        <select id="f-type"><option value="">Tous les types</option>${types.map(t => `<option>${esc(t)}</option>`).join('')}</select></div>
      <div class="field"><label class="sr-only" for="f-chan">Chaîne ou station</label>
        <select id="f-chan"><option value="">Toutes les chaînes et stations</option>${entityOptions.map(([k, label]) => `<option value="${esc(k)}" ${k === preKey ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select></div>
      <span class="count" id="dec-count"></span>
    </div>
    <div class="register" id="dec-list"></div>`;

  const draw = () => {
    const t = $('#f-type').value, c = $('#f-chan').value;
    const list = all.filter(n => (!t || n.type === t) && (!c || decisionEntityKey(n, catalog) === c));
    $('#dec-count').textContent = `${list.length} décision${list.length > 1 ? 's' : ''}`;
    $('#dec-list').innerHTML = list.length ? `
      <div class="reg-head"><span>N° de décision</span><span>Date</span><span>Type</span><span>Objet</span><span></span></div>
      ${list.map(n => {
        const ename = decisionEntityName(n, catalog);
        return `
        <a class="reg-row" href="actualites.html?id=${encodeURIComponent(n.id)}">
          <span class="reg-num">${esc(n.numero_decision)}</span>
          <span>${esc(fmtDateShort(n.date))}</span>
          <span>${badge(n.type)}</span>
          <span class="reg-obj">${esc(n.titre)}${ename ? `<small>${esc(ename)}</small>` : ''}</span>
          <span class="reg-arrow">${icon('arrow-right')}</span>
        </a>`;
      }).join('')}` : emptyBox('Aucune décision ne correspond à ces filtres.');
  };
  $('#f-type').addEventListener('change', draw);
  $('#f-chan').addEventListener('change', draw);
  draw();
}

async function pageDocs() {
  const root = $('#docs-root');
  const boot = await loadBootstrap();
  if (!boot.ok) { root.innerHTML = unavailable('Les dossiers sont'); return; }
  if (!boot.docs.length) { root.innerHTML = emptyBox('Aucun dossier disponible pour le moment.'); return; }

  const list = boot.docs.slice().sort((a, b) =>
    (Number(a.ordre) || 0) - (Number(b.ordre) || 0) ||
    String(b.date || '').localeCompare(String(a.date || '')) ||
    Number(b.id) - Number(a.id)
  );
  const cats = [...new Set(list.map(d => isFilled(d.categorie) ? d.categorie : 'Autres'))];
  let cat = new URLSearchParams(location.search).get('categorie') || '';
  if (cat && !cats.includes(cat)) cat = '';

  root.innerHTML = `
    <div class="toolbar">
      <div class="field" style="flex:1;min-width:240px"><label class="sr-only" for="q">Rechercher un dossier</label>
        <input id="q" type="search" placeholder="Rechercher un dossier (titre, mot-clé…)"></div>
      <span class="count" id="docs-count"></span>
    </div>
    <div class="chips" id="docs-chips" role="group" aria-label="Filtrer par catégorie">
      <button class="chip ${cat ? '' : 'is-active'}" data-cat="">Tous</button>
      ${cats.map(c => `<button class="chip ${c === cat ? 'is-active' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('')}
    </div>
    <div id="docs-list"></div>`;

  const draw = () => {
    const q = norm($('#q').value);
    const filtered = list.filter(d => {
      const c = isFilled(d.categorie) ? d.categorie : 'Autres';
      return (!cat || c === cat) && (!q || norm(`${d.titre} ${d.description} ${c}`).includes(q));
    });
    $('#docs-count').textContent = `${filtered.length} dossier${filtered.length > 1 ? 's' : ''}`;
    if (!filtered.length) { $('#docs-list').innerHTML = emptyBox('Aucun dossier ne correspond à votre recherche.'); return; }
    const groups = cats.filter(c => filtered.some(d => (isFilled(d.categorie) ? d.categorie : 'Autres') === c));
    $('#docs-list').innerHTML = groups.map(c => `
      <section class="doc-group">
        <h2>${esc(c)}</h2>
        ${filtered.filter(d => (isFilled(d.categorie) ? d.categorie : 'Autres') === c).map(d => {
          const meta = [
            isFilled(d.format) ? String(d.format).toUpperCase() : '',
            isFilled(d.taille) ? d.taille : '',
            isFilled(d.date) ? 'Mis à jour le ' + fmtDate(d.date) : ''
          ].filter(Boolean).join(' · ');
          return `
          <div class="doc">
            <div class="tile-icon tile-icon--lt">${icon('file')}</div>
            <div>
              <p class="doc-title">${esc(d.titre)}</p>
              ${isFilled(d.description) ? `<p class="doc-desc">${esc(d.description)}</p>` : ''}
              ${meta ? `<p class="doc-meta">${esc(meta)}</p>` : ''}
            </div>
            <a class="btn btn--sm" href="${esc(safeUrl(d.url))}" target="_blank" rel="noopener noreferrer">${icon('download')} Télécharger</a>
          </div>`;
        }).join('')}
      </section>`).join('');
  };
  $('#q').addEventListener('input', draw);
  $('#docs-chips').addEventListener('click', e => {
    const b = e.target.closest('.chip'); if (!b) return;
    cat = b.dataset.cat;
    document.querySelectorAll('#docs-chips .chip').forEach(c => c.classList.toggle('is-active', c === b));
    draw();
  });
  draw();
}

async function pageChains() {
  const root = $('#chain-root');
  const [boot, media] = await Promise.all([loadBootstrap(), loadMediaLists()]);
  if (!boot.ok && !media.ok) { root.innerHTML = unavailable('La liste des chaînes et stations est'); return; }

  const catalog = buildCatalog(boot.registry, media);
  if (!catalog.length) { root.innerHTML = emptyBox('Aucune chaîne ni station enregistrée.'); return; }

  const card = item => {
    const r = item.reg;
    const rows = r ? [
      ['N° d’autorisation', r.numero_autorisation],
      ['Autorisée le', isFilled(r.date_autorisation) ? fmtDate(r.date_autorisation) : ''],
      ['Responsable', r.responsable],
      ['Historique', r.historique]
    ].filter(x => isFilled(x[1])) : [];
    const logoHtml = item.logo
      ? `<img src="${esc(item.logo)}" alt="${esc(item.name)}" loading="lazy" data-fallback-name="${esc(item.name)}" ${item.archived ? 'style="filter:grayscale(100%)"' : ''}>`
      : esc(item.name);

    return `
      <article class="card card--hover" ${item.archived ? 'style="opacity:.82"' : ''}>
        <div class="chan-logo ${item.logo ? '' : 'chan-logo--empty'}">${logoHtml}</div>
        <div class="card-meta">${item.statut ? badge(item.statut) : ''}</div>
        <h3 class="card-title">${esc(item.name)}</h3>
        ${rows.length ? `<dl class="dl">${rows.map(x => `<dt>${esc(x[0])}</dt><dd>${esc(x[1])}</dd>`).join('')}</dl>` : ''}
        ${r && isFilled(r.notes) ? `<p class="card-text">${esc(r.notes)}</p>` : ''}
      </article>`;
  };

  const active = catalog.filter(x => !x.archived);
  const archived = catalog.filter(x => x.archived);
  const tv = active.filter(x => x.category === 'tv');
  const rdo = active.filter(x => x.category === 'radio');
  const rff = active.filter(x => x.category === 'rff');
  const bonus = active.filter(x => x.category === 'bonus');
  const other = active.filter(x => x.category === 'other');

  root.innerHTML = `
    ${tv.length ? `<h2 class="sub-title">${icon('tv')} Télévision</h2><div class="grid" style="margin-bottom:48px">${tv.map(card).join('')}</div>` : ''}
    ${rdo.length ? `<h2 class="sub-title">${icon('radio')} Stations de radio</h2><div class="grid" style="margin-bottom:48px">${rdo.map(card).join('')}</div>` : ''}
    ${rff.length ? `<h2 class="sub-title">${icon('radio')} Réseau RFF — Radio Francophone de Furnality</h2><div class="grid" style="margin-bottom:48px">${rff.map(card).join('')}</div>` : ''}
    ${bonus.length ? `<h2 class="sub-title">${icon('bonus')} Chaînes bonus</h2><div class="grid" style="margin-bottom:48px">${bonus.map(card).join('')}</div>` : ''}
    ${other.length ? `<h2 class="sub-title">${icon('shield')} Autres entités du réseau</h2><div class="grid" style="margin-bottom:48px">${other.map(card).join('')}</div>` : ''}
    <h2 class="sub-title">${icon('archive')} Archives</h2>
    ${archived.length
      ? `<div class="grid">${archived.map(card).join('')}</div>`
      : emptyBox('Aucune chaîne ni station archivée pour le moment.')}
  `;

  bindLogoFallbacks(root);
}

async function pageReport() {
  const [boot, media] = await Promise.all([loadBootstrap(), loadMediaLists()]);
  const catalog = buildCatalog(boot.registry, media);
  const active = catalog.filter(x => !x.archived);

  const sel = $('#r-chan');
  const groups = [
    ['Télévision', active.filter(x => x.category === 'tv' || x.category === 'bonus')],
    ['Radio', active.filter(x => x.category === 'radio')],
    ['Réseau RFF', active.filter(x => x.category === 'rff')],
    ['Autres entités', active.filter(x => x.category === 'other')]
  ].filter(([, list]) => list.length);

  sel.innerHTML = `<option value="">— Choisir —</option>` +
    groups.map(([label, list]) =>
      `<optgroup label="${esc(label)}">${list.map(d => `<option value="${esc(d.name)}">${esc(d.name)}</option>`).join('')}</optgroup>`
    ).join('') +
    `<option value="Autre / je ne sais pas">Autre / je ne sais pas</option>`;

  const pre = new URLSearchParams(location.search).get('chaine');
  if (pre) {
    const preNorm = norm(pre);
    const match = active.find(x =>
      norm(x.slug) === preNorm || norm(x.name) === preNorm || x.legacyId === pre || norm(x.key) === preNorm
    );
    if (match) sel.value = match.name;
  }

  const form = $('#report-form');
  const status = $('#r-status');
  const submitBtn = form.querySelector('button[type="submit"]');
  const defaultBtnHtml = submitBtn ? submitBtn.innerHTML : '';
  const val = id => { const el = $('#' + id); return el ? (el.value || '').trim() : ''; };

  const resolveCategory = raw =>
    Object.prototype.hasOwnProperty.call(REPORT_CATEGORY_LABELS, raw)
      ? raw
      : (LEGACY_MOTIF_MAP[norm(raw)] || '');

  const setNotice = (message, tone = 'ok', mailFallback = null) => {
    status.hidden = false;
    status.style.borderLeftColor = tone === 'danger' ? 'var(--danger)' : 'var(--cyan)';
    status.style.background = tone === 'danger' ? 'var(--danger-bg)' : 'var(--ok-bg)';
    status.style.color = tone === 'danger' ? 'var(--danger)' : 'var(--ok)';
    status.textContent = message;
    if (mailFallback) {
      const a = document.createElement('a');
      a.href = mailFallback;
      a.textContent = 'Envoyer par e-mail';
      a.style.textDecoration = 'underline';
      a.style.fontWeight = '700';
      status.appendChild(document.createTextNode(' '));
      status.appendChild(a);
    }
  };

  const buildReportData = () => {
    const targetEntity = val('r-chan').slice(0, 120);
    const rawMotif = val('r-motif');
    const category = resolveCategory(rawMotif);
    const categoryLabel = REPORT_CATEGORY_LABELS[category] || rawMotif;
    const rawDate = val('r-date');
    const rawLink = val('r-link');
    const rawName = val('r-name');
    const rawContact = val('r-contact');
    const rawDesc = val('r-desc');

    const isHttpUrl = /^https?:\/\//i.test(rawLink) && rawLink.length <= 500;
    const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawContact) && rawContact.length <= 200;

    const extras = [];
    if (rawDate) extras.push(`Date/heure : ${rawDate}`);
    if (rawLink && !isHttpUrl) extras.push(`Référence : ${rawLink}`);
    if (rawName) extras.push(`Signalé par : ${rawName}`);
    if (rawContact && !isEmail) extras.push(`Contact : ${rawContact}`);

    const combinedDesc = extras.length ? `${rawDesc}\n\n---\n${extras.join('\n')}` : rawDesc;
    const subject = `[CRAN] Signalement — ${targetEntity}`;
    const mailBody = [
      'SIGNALEMENT ADRESSÉ AU CRAN', '',
      `Chaîne / station : ${targetEntity}`,
      `Motif : ${categoryLabel}`,
      `Date et heure du contenu : ${rawDate || 'non précisé'}`,
      `Lien / référence : ${rawLink || 'non précisé'}`, '',
      'Description :', rawDesc, '',
      `Signalé par : ${rawName || 'anonyme'}${rawContact ? ' — ' + rawContact : ''}`
    ].join('\n');

    return {
      payload: {
        target_entity: targetEntity,
        category,
        target_url: isHttpUrl ? rawLink : '',
        description: combinedDesc.slice(0, 3000),
        reporter_email: isEmail ? rawContact : ''
      },
      subject,
      mailBody,
      mailto: `mailto:${CRAN_MAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(mailBody)}`
    };
  };

  const validate = () => {
    let ok = true;
    [
      ['r-chan', v => v.length > 0 && v.length <= 120],
      ['r-motif', v => resolveCategory(v) !== ''],
      ['r-desc', v => v.length >= 20 && v.length <= 2600]
    ].forEach(([id, test]) => {
      const el = $('#' + id);
      if (!el) return;
      const good = !!test(val(id));
      el.closest('.field').classList.toggle('invalid', !good);
      if (!good) ok = false;
    });
    return ok;
  };

  form.addEventListener('submit', async e => {
    e.preventDefault();
    if (!validate()) { status.hidden = true; return; }
    const { payload, mailto } = buildReportData();

    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Envoi en cours…'; }
    setNotice('Transmission de votre signalement au CRAN…', 'ok');

    try {
      const res = await fetch(`${CRAN_API}/api/cran/reports`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || `Erreur serveur (HTTP ${res.status})`);
      form.reset();
      setNotice(
        `Signalement enregistré auprès du CRAN. Référence de dossier : ${data.reference_code}. Conservez ce numéro.`,
        'ok'
      );
    } catch (err) {
      console.error('CRAN report submit error:', err);
      setNotice(
        `Envoi impossible (${err.message || 'erreur réseau'}). Vous pouvez réessayer ou utiliser le secours par courriel :`,
        'danger',
        mailto
      );
    } finally {
      if (submitBtn) { submitBtn.disabled = false; submitBtn.innerHTML = defaultBtnHtml; }
    }
  });

  const copyBtn = $('#r-copy');
  if (copyBtn) {
    copyBtn.addEventListener('click', async () => {
      if (!validate()) { status.hidden = true; return; }
      const { subject, mailBody } = buildReportData();
      try {
        await navigator.clipboard.writeText(`À : ${CRAN_MAIL}\nObjet : ${subject}\n\n${mailBody}`);
        setNotice(`Message copié. Vous pouvez le coller dans un e-mail adressé à ${CRAN_MAIL}.`, 'ok');
      } catch {
        setNotice('Copie impossible depuis ce navigateur. Envoyez directement le formulaire.', 'danger');
      }
    });
  }
}

/* ---------- Initialisation ---------- */
document.addEventListener('DOMContentLoaded', () => {
  const burger = $('#burger'), menu = $('#mobile-menu');
  if (burger && menu) {
    burger.addEventListener('click', () => {
      const open = menu.classList.toggle('open');
      burger.setAttribute('aria-expanded', String(open));
      burger.innerHTML = icon(open ? 'x' : 'menu');
    });
  }
  const pages = {
    home: pageHome,
    news: pageNews,
    decisions: pageDecisions,
    docs: pageDocs,
    chains: pageChains,
    report: pageReport
  };
  const fn = pages[document.body.dataset.page];
  if (fn) fn();
});
