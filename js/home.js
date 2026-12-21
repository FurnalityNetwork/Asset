/**
 * FURNALITY PORTAL — HOME CLIENT-SIDE ARCHITECTURE (index.html uniquement)
 * Synchronise les variables couleurs depuis Asset & affiche la Une D1 (furnality-db)
 */

(function () {
  const ASSET_BASE = 'https://raw.githack.com/FurnalityNetwork/Asset/main/';
  const COLOR_CSS_FILES = ['css/zapping.css', 'css/cran.css', 'css/news.css', 'css/radio.css'];
  const NEWS_ASSETS_BASE = `${ASSET_BASE}Assets/NEWS/`;

  /**
   * Extrait uniquement les variables :root des feuilles de style du dépôt Asset
   * sans charger leurs règles globales de mise en page.
   */
  async function syncColorsFromAssetRepo() {
    const texts = await Promise.all(
      COLOR_CSS_FILES.map(path =>
        fetch(`${ASSET_BASE}${path}`)
          .then(res => (res.ok ? res.text() : ''))
          .catch(() => '')
      )
    );

    const rootVars = {};
    texts.forEach(cssText => {
      const rootBlock = cssText.match(/:root\s*\{([^}]+)\}/);
      if (!rootBlock) return;
      const varRegex = /(--[a-zA-Z0-9-_]+)\s*:\s*([^;]+);/g;
      let match;
      while ((match = varRegex.exec(rootBlock[1])) !== null) {
        const key = match[1].trim();
        const val = match[2].trim();
        rootVars[key] = val;
        document.documentElement.style.setProperty(key, val);
      }
    });

    return rootVars;
  }

  /**
   * Récupère les 5 derniers articles via l'endpoint unifié (rubrique déjà jointe côté Worker).
   * Ordre strict : du plus récent au plus ancien (grosse carte = dernière news).
   */
  async function fetchLatestNews() {
    const apiBase = typeof CLOUDFLARE_WORKER_URL !== 'undefined'
      ? CLOUDFLARE_WORKER_URL
      : 'https://furnality-api.darkeoftime.workers.dev';

    try {
      const res = await fetch(`${apiBase}/api/news/articles?limit=5`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      return Array.isArray(data) ? data : [];
    } catch (err) {
      console.error('Home News API error:', err);
      return [];
    }
  }

  function renderHomeNews(grid, rawArticles, rootVars) {
    const RUBRIQUE_VAR_MAP = {
      rouge: rootVars['--n-red'] || '#ff1d25',
      rose: rootVars['--c7-primary'] || '#ff007f',
      orange: rootVars['--td-primary'] || '#ff6600',
      jaune: rootVars['--aom-primary'] || '#fbc531',
      bleu: rootVars['--cos-primary'] || '#0055ff',
      vert: rootVars['--sgfr-primary'] || '#10d050',
      mauve: rootVars['--saz-primary'] || '#7f00ff',
      marron: rootVars['--obf-primary'] || '#944613'
    };

    const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#39;'
    }[c]));

    const isFilled = (v) =>
      v !== null &&
      v !== undefined &&
      String(v).trim() !== '' &&
      String(v).trim().toUpperCase() !== 'NULL';

    const formatDateFr = (rawDate) => {
      if (!rawDate) return '';
      const d = new Date(String(rawDate).replace(' ', 'T'));
      if (Number.isNaN(d.getTime())) return '';
      return d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: 'numeric' });
    };

    const FALLBACK_CARDS = [
      {
        titre: 'Consolidation d’Office BroadCaster (OBC) & des archives du groupe',
        chapo: 'Production exécutive, animation, régie d’antenne et conservation patrimoniale réunies au sein d’un pôle unifié.',
        rubrique: 'Office BroadCaster',
        couleur: rootVars['--furnality-black'] || '#000000',
        date: 'Studio · Nouméa',
        url: 'https://officebroadcaster.pages.dev/',
        image: ''
      },
      {
        titre: 'Déploiement de la charte 100 % humaine et sans IA par le CRAN',
        chapo: 'Garantie éditoriale sur l’ensemble des chaînes TV et stations radio du réseau Furnality.',
        rubrique: 'Régulation CRAN',
        couleur: rootVars['--blue'] || '#226b94',
        date: 'Charte officielle',
        url: 'https://audiovisuel.pages.dev',
        image: ''
      },
      {
        titre: 'Zapping TV : suivez les chaînes du bouquet en continu',
        chapo: 'Accès direct aux flux, grilles des programmes et éditions spéciales depuis la plateforme numérique.',
        rubrique: 'Zapping TV',
        couleur: rootVars['--cos-primary'] || '#0055ff',
        date: 'Direct & Replay',
        url: 'https://furnality.pages.dev/Zapping',
        image: ''
      },
      {
        titre: 'Radio Francophone de Furnality : 20 antennes à travers la francophonie',
        chapo: 'Musique, culture et décrochages locaux réunis sur l’espace audio du réseau.',
        rubrique: 'Furnality Radio',
        couleur: rootVars['--rdo-indigo'] || '#5a189a',
        date: 'Flux audio 24/7',
        url: 'https://furnality.pages.dev/Radio',
        image: ''
      }
    ];

    const resolveRubriqueColor = (rawColor) => {
      const normalizedColor = String(rawColor || '').trim().toLowerCase();
      if (/^#[0-9a-f]{3,8}$/i.test(normalizedColor)) return normalizedColor;
      return RUBRIQUE_VAR_MAP[normalizedColor] || rootVars['--n-red'] || '#ff1d25';
    };

    const sortedArticles = [...rawArticles].sort((a, b) =>
      String(b.date_publication || '').localeCompare(String(a.date_publication || '')) ||
      Number(b.id) - Number(a.id)
    );

    const normalized = sortedArticles.slice(0, 5).map(a => {
      const rawImg = isFilled(a.image) ? String(a.image).trim() : '';
      const imgSrc = rawImg
        ? (/^(https?:\/\/|\/|\.\/)/i.test(rawImg)
            ? rawImg
            : NEWS_ASSETS_BASE + (rawImg.includes('%') ? rawImg : encodeURI(rawImg)))
        : '';

      return {
        titre: a.titre,
        chapo: a.chapo || '',
        rubrique: isFilled(a.rubrique_nom) ? a.rubrique_nom : 'Furnality News',
        couleur: resolveRubriqueColor(a.rubrique_couleur),
        date: formatDateFr(a.date_publication),
        url: `https://furnality.pages.dev/news/article.html?id=${encodeURIComponent(a.id)}`,
        image: imgSrc
      };
    });

    let fallbackIdx = 0;
    while (normalized.length < 5 && fallbackIdx < FALLBACK_CARDS.length) {
      normalized.push(FALLBACK_CARDS[fallbackIdx++]);
    }

    const buildCardHTML = (item, slotIndex) => {
      const areaClass = `area-p${slotIndex + 1}`;
      const isLead = slotIndex === 0;
      const col = esc(item.couleur);

      const mediaBlock = item.image
        ? `<img src="${esc(item.image)}" alt="" loading="${isLead ? 'eager' : 'lazy'}" data-fallback-label="${esc(item.rubrique)}" data-fallback-color="${col}" class="card-zoom w-full h-full object-cover transition-transform duration-300">`
        : `<div class="w-full h-full flex flex-col items-start justify-end p-5 text-white" style="background: #000000; border-bottom: 4px solid ${col};">
             <span class="text-[11px] font-bold uppercase tracking-widest px-2 py-0.5 mb-2 text-white" style="background: ${col};">${esc(item.rubrique)}</span>
             <span class="text-sm font-bold text-white/90">Furnality</span>
           </div>`;

      if (isLead) {
        return `
          <article class="${areaClass}">
            <a href="${esc(item.url)}" class="broadcast-card group">
              <div>
                <div class="relative aspect-video bg-black overflow-hidden">
                  ${mediaBlock}
                </div>
                <div class="p-5 sm:p-6 space-y-3">
                  <h3 class="card-headline text-2xl sm:text-3xl font-bold text-black leading-tight">
                    ${esc(item.titre)}
                  </h3>
                  ${isFilled(item.chapo) ? `<p class="text-sm sm:text-base text-[#525252] leading-relaxed line-clamp-3">${esc(item.chapo)}</p>` : ''}
                </div>
              </div>
              <div class="px-5 sm:px-6 pb-5 pt-1">
                <div class="meta-strip">
                  <span class="font-bold text-black">${esc(item.rubrique)}</span>
                  ${item.date ? `<span class="meta-sep"></span><span>${esc(item.date)}</span>` : ''}
                </div>
              </div>
            </a>
          </article>
        `;
      }

      return `
        <article class="${areaClass}">
          <a href="${esc(item.url)}" class="broadcast-card group">
            <div>
              <div class="relative aspect-video bg-black overflow-hidden">
                ${mediaBlock}
              </div>
              <div class="p-4 space-y-2">
                <h3 class="card-headline text-base font-bold text-black leading-snug">
                  ${esc(item.titre)}
                </h3>
              </div>
            </div>
            <div class="px-4 pb-4 pt-1">
              <div class="meta-strip">
                <span class="font-bold text-black">${esc(item.rubrique)}</span>
                ${item.date ? `<span class="meta-sep"></span><span>${esc(item.date)}</span>` : ''}
              </div>
            </div>
          </a>
        </article>
      `;
    };

    grid.innerHTML = normalized.slice(0, 5).map((item, idx) => buildCardHTML(item, idx)).join('');

    // Fallback image propre sans attribut onerror inline (gère les apostrophes sans casser le JS)
    grid.querySelectorAll('img[data-fallback-label]').forEach(img => {
      img.addEventListener('error', () => {
        const box = document.createElement('div');
        box.className = 'w-full h-full flex items-center justify-center p-4 text-center text-xs font-bold tracking-widest uppercase text-white';
        box.style.background = '#000000';
        box.style.borderBottom = `4px solid ${img.dataset.fallbackColor || '#ff1d25'}`;
        box.textContent = img.dataset.fallbackLabel || 'Furnality News';
        if (img.parentNode) {
          img.parentNode.replaceChild(box, img);
        }
      }, { once: true });
    });
  }

  document.addEventListener('DOMContentLoaded', async () => {
    const grid = document.getElementById('bbc-style-news-grid');
    if (!grid) return;

    // Parallélise le chargement des variables CSS et des articles (suppression du waterfall)
    const [rootVars, articles] = await Promise.all([
      syncColorsFromAssetRepo(),
      fetchLatestNews()
    ]);

    renderHomeNews(grid, articles, rootVars);
  });
})();
