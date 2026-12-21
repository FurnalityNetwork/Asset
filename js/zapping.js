/**
 * FURNALITY ZAPPING — Script frontal unifié
 * - API : https://furnality-api.darkeoftime.workers.dev
 * - Aucun affichage Direct / Hors antenne / Maintenance / Archivé
 * - Masque totalement les radios et les chaînes archivées
 * - Trieur strict : Actives et Bonus uniquement
 * - Logo complet (logo_url) sur fond blanc UNIQUEMENT dans « À la une »
 * - Pastille ronde colorée (icns_url) partout ailleurs (façon YouTube)
 */
(() => {
  'use strict';

  const API_BASE = 'https://furnality-api.darkeoftime.workers.dev';

  // Fonds de pastille fidèles à l'apparence YouTube (surpasse accent_color uniquement pour la pastille ronde)
  const AVATAR_BG_OVERRIDES = {
    'streaming-game-fr': '#111111',
    'direct-9': '#1f1f24',
  };

  // Couleurs de secours si accent_color est vide dans D1
  const DEFAULT_CHANNEL_COLORS = {
    centerofstream: '#0055ff',
    soundofskully: '#ff1d25',
    'streaming-game-fr': '#10d050',
    'streaming-game-fr-rediffusion': '#10d050',
    'stream-animation-zone': '#7f00ff',
    'asta-of-mitologi': '#fbc531',
    'toku-dungeon': '#ff6600',
    'direct-9': '#ff1d25',
    one: '#944613',
    'one-by-furnality': '#944613',
    mvc: '#ff1d25',
    'music-video-channel': '#ff1d25',
    'furnality-news': '#c8102e',
  };

  const state = {
    channels: [],
    channelMap: new Map(),
    shows: [],
    videos: [],
    channelFilter: 'all', // 'all' | 'active' | 'bonus'
  };

  /* -------------------- Utilitaires -------------------- */

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function safeUrl(value) {
    const raw = String(value ?? '').trim();
    if (!raw) return '';
    if (raw.startsWith('/') || raw.startsWith('./') || raw.startsWith('../')) {
      return raw;
    }
    try {
      const parsed = new URL(raw);
      return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : '';
    } catch {
      return '';
    }
  }

  function getParams() {
    return new URLSearchParams(window.location.search);
  }

  function getPageType() {
    const attr = document.body?.dataset?.zapPage;
    if (attr) return attr;
    const p = window.location.pathname.toLowerCase();
    if (p.includes('direct')) return 'live';
    if (p.includes('watch')) return 'watch';
    if (p.includes('catalogue')) return 'catalogue';
    if (p.includes('chaine')) return getParams().get('channel') ? 'channel' : 'channels';
    return 'home';
  }

  function getAccentColor(channel) {
    const slug = String(channel?.slug || '').toLowerCase();
    return channel?.accent_color || DEFAULT_CHANNEL_COLORS[slug] || '#18181b';
  }

  function getAvatarBgColor(channel) {
    const slug = String(channel?.slug || '').toLowerCase();
    if (channel?.icon_bg_color) return channel.icon_bg_color;
    if (AVATAR_BG_OVERRIDES[slug]) return AVATAR_BG_OVERRIDES[slug];
    return getAccentColor(channel);
  }

  function isRadioChannel(channel) {
    const cat = String(channel?.category || '').toLowerCase();
    const label = String(channel?.canal_label || '').toUpperCase();
    const slug = String(channel?.slug || '').toLowerCase();
    const name = String(channel?.name || '').toLowerCase();
    return (
      cat === 'radio' ||
      label === 'RDO' ||
      slug.includes('radio') ||
      name.includes('radio')
    );
  }

  function isAllowedTvChannel(channel) {
    if (!channel) return false;
    const isActive = channel.is_active === undefined || Number(channel.is_active) === 1;
    const group = String(channel.channel_group || '').trim().toLowerCase();
    const isAllowedGroup = group === 'active' || group === 'bonus';
    return isActive && isAllowedGroup && !isRadioChannel(channel);
  }

  function isAllowedShow(show) {
    if (!show) return false;
    const showType = String(show.show_type || '').toLowerCase();
    if (['radio', 'podcast', 'audio'].includes(showType)) return false;
    if (!state.channelMap.has(String(show.channel_id))) return false;
    return show.is_published === undefined || Number(show.is_published) === 1;
  }

  function isAllowedVideo(video) {
    if (!video) return false;
    const kind = String(video.video_kind || '').toLowerCase();
    if (['radio', 'podcast', 'audio'].includes(kind)) return false;
    if (!state.channelMap.has(String(video.channel_id))) return false;
    return video.is_published === undefined || Number(video.is_published) === 1;
  }

  function normalizeArray(data, keys) {
    if (Array.isArray(data)) return data;
    for (const key of keys) {
      if (Array.isArray(data?.[key])) return data[key];
    }
    return [];
  }

  /* -------------------- Rendu des marques de chaîne -------------------- */

  function getInitials(name) {
    const clean = String(name || 'TV').trim();
    const words = clean.split(/\s+/).filter(Boolean);
    if (words.length >= 2) return (words[0][0] + words[1][0]).toUpperCase();
    return clean.slice(0, 2).toUpperCase();
  }

  /**
   * Pastille ronde colorée (façon YouTube) utilisant EXCLUSIVEMENT icns_url
   * (avec repli logo_url si icns_url n'est pas encore renseigné en D1)
   */
  function renderChannelAvatar(channel, size = 'md') {
    const name = escapeHtml(channel?.name || 'Chaîne TV');
    const bg = escapeHtml(getAvatarBgColor(channel));
    const iconUrl = safeUrl(channel?.icns_url);
    const logoFallback = safeUrl(channel?.logo_url);
    const sizeClass = size === 'sm' ? 'zap-channel-avatar--sm' : size === 'lg' ? 'zap-channel-avatar--lg' : 'zap-channel-avatar--md';

    if (iconUrl) {
      return `
        <span class="zap-channel-avatar ${sizeClass}" style="--channel-bg: ${bg};" aria-hidden="true">
          <img src="${escapeHtml(iconUrl)}" alt="${name}" loading="lazy">
        </span>
      `;
    }

    if (logoFallback) {
      return `
        <span class="zap-channel-avatar ${sizeClass} is-fallback-logo" aria-hidden="true">
          <img src="${escapeHtml(logoFallback)}" alt="${name}" loading="lazy">
        </span>
      `;
    }

    return `
      <span class="zap-channel-avatar ${sizeClass}" style="--channel-bg: ${bg};" aria-hidden="true">
        <span class="zap-channel-avatar-fallback">${escapeHtml(getInitials(channel?.name))}</span>
      </span>
    `;
  }

  /**
   * Logo complet sur fond blanc — RÉSERVÉ STRICTEMENT aux cartes « À la une »
   */
  function renderFeaturedLogo(channel) {
    const name = escapeHtml(channel?.name || 'Chaîne TV');
    const accent = escapeHtml(getAccentColor(channel));
    const logoUrl = safeUrl(channel?.logo_url);

    if (logoUrl) {
      return `
        <div class="zap-featured-logo" style="--channel-accent: ${accent};">
          <img src="${escapeHtml(logoUrl)}" alt="${name}" loading="lazy">
        </div>
      `;
    }

    return `
      <div class="zap-featured-logo" style="--channel-accent: ${accent};">
        <span style="font-weight:800;font-size:0.95rem;">${name}</span>
      </div>
    `;
  }

  /* -------------------- Cartes -------------------- */

  function renderFeaturedCard(channel) {
    const href = `chaines.html?channel=${encodeURIComponent(channel.slug)}`;
    const subtitle = escapeHtml(channel.tagline || channel.category || 'Chaîne TV');
    return `
      <a class="zap-featured-card" href="${href}">
        ${renderFeaturedLogo(channel)}
        <div class="zap-featured-card-body">
          <h3 class="zap-featured-card-title">${escapeHtml(channel.name)}</h3>
          <p class="zap-featured-card-sub">${subtitle}</p>
        </div>
      </a>
    `;
  }

  function renderNetworkCard(channel, showCategory = false) {
    const accent = escapeHtml(getAccentColor(channel));
    const href = `chaines.html?channel=${encodeURIComponent(channel.slug)}`;
    return `
      <a class="zap-network-card" href="${href}" style="--channel-accent: ${accent};">
        ${renderChannelAvatar(channel, 'md')}
        <span class="zap-network-card-name">${escapeHtml(channel.name)}</span>
        ${showCategory ? `<span class="zap-network-card-cat">${escapeHtml(channel.category || 'Télévision')}</span>` : ''}
      </a>
    `;
  }

  function renderLiveCard(channel) {
    const accent = escapeHtml(getAccentColor(channel));
    const href = `chaines.html?channel=${encodeURIComponent(channel.slug)}`;
    return `
      <a class="zap-live-card" href="${href}" style="--channel-accent: ${accent};">
        <div class="zap-live-card-top">
          ${renderChannelAvatar(channel, 'md')}
          <div>
            <h3 class="zap-live-card-title">${escapeHtml(channel.name)}</h3>
            <p class="zap-live-card-meta">${escapeHtml(channel.category || 'Télévision')}</p>
          </div>
        </div>
        <span class="zap-btn zap-btn-white">Ouvrir la chaîne</span>
      </a>
    `;
  }

  function renderShowCard(show) {
    const channel = state.channelMap.get(String(show.channel_id));
    const accent = escapeHtml(getAccentColor(channel));
    const thumb = safeUrl(show.backdrop_url || show.poster_url || channel?.banner_url);
    const desc = escapeHtml(show.synopsis || show.description || '');
    const href = `watch.html?show=${encodeURIComponent(show.slug)}`;

    return `
      <a class="zap-media-card" href="${href}" style="--channel-accent: ${accent};">
        <div class="zap-media-thumb">
          ${thumb ? `<img src="${escapeHtml(thumb)}" alt="${escapeHtml(show.title)}" loading="lazy">` : ''}
          <span class="zap-media-play" aria-hidden="true">▷</span>
        </div>
        <div class="zap-media-body">
          <h3 class="zap-media-title">${escapeHtml(show.title)}</h3>
          ${channel ? `
            <div class="zap-media-channel-row">
              ${renderChannelAvatar(channel, 'sm')}
              <span>${escapeHtml(channel.name)}</span>
            </div>
          ` : ''}
          ${desc ? `<p class="zap-media-desc">${desc}</p>` : ''}
        </div>
      </a>
    `;
  }

  function renderVideoCard(video) {
    const channel = state.channelMap.get(String(video.channel_id));
    const accent = escapeHtml(getAccentColor(channel));
    const thumb = safeUrl(video.thumbnail_url || channel?.banner_url);
    const href = `watch.html?video=${encodeURIComponent(video.slug)}`;

    return `
      <a class="zap-media-card" href="${href}" style="--channel-accent: ${accent};">
        <div class="zap-media-thumb">
          ${thumb ? `<img src="${escapeHtml(thumb)}" alt="${escapeHtml(video.title)}" loading="lazy">` : ''}
          <span class="zap-media-play" aria-hidden="true">▷</span>
        </div>
        <div class="zap-media-body">
          <h3 class="zap-media-title">${escapeHtml(video.title)}</h3>
          ${channel ? `
            <div class="zap-media-channel-row">
              ${renderChannelAvatar(channel, 'sm')}
              <span>${escapeHtml(channel.name)}</span>
            </div>
          ` : ''}
          ${video.description ? `<p class="zap-media-desc">${escapeHtml(video.description)}</p>` : ''}
        </div>
      </a>
    `;
  }

  /* -------------------- Lecteur intégré -------------------- */

  function extractYouTubeId(rawUrl) {
    try {
      const u = new URL(rawUrl);
      if (u.hostname.includes('youtu.be')) {
        return u.pathname.replace('/', '').trim();
      }
      if (u.hostname.includes('youtube.com')) {
        const v = u.searchParams.get('v');
        if (v) return v;
        const match = u.pathname.match(/\/(?:embed|live|shorts)\/([^/?#]+)/);
        if (match) return match[1];
      }
    } catch {
      return '';
    }
    return '';
  }

  function buildPlayerHtml(url, type, title, channel) {
    const safe = safeUrl(url);
    const label = escapeHtml(title || channel?.name || 'Lecteur Furnality Zapping');

    if (!safe) {
      return `
        <div class="zap-player-placeholder">
          ${channel ? renderChannelAvatar(channel, 'lg') : ''}
          <span>Flux ou vidéo non disponible pour le moment.</span>
        </div>
      `;
    }

    const ytId = extractYouTubeId(safe);
    if (ytId || type === 'youtube') {
      const embedUrl = ytId
        ? `https://www.youtube-nocookie.com/embed/${encodeURIComponent(ytId)}?rel=0`
        : safe;
      return `<iframe src="${escapeHtml(embedUrl)}" title="${label}" allow="autoplay; encrypted-media; picture-in-picture" allowfullscreen></iframe>`;
    }

    if (type === 'twitch' || safe.includes('twitch.tv')) {
      let channelName = '';
      try {
        const u = new URL(safe);
        channelName = u.pathname.split('/').filter(Boolean)[0] || '';
      } catch {
        channelName = '';
      }
      const embed = channelName
        ? `https://player.twitch.tv/?channel=${encodeURIComponent(channelName)}&parent=${encodeURIComponent(window.location.hostname)}`
        : safe;
      return `<iframe src="${escapeHtml(embed)}" title="${label}" allowfullscreen></iframe>`;
    }

    if (/\.(mp4|webm|ogg)(\?|$)/i.test(safe) || type === 'mp4') {
      return `<video src="${escapeHtml(safe)}" controls playsinline></video>`;
    }

    return `<iframe src="${escapeHtml(safe)}" title="${label}" allowfullscreen></iframe>`;
  }

  /* -------------------- Chargement API -------------------- */

  async function fetchBootstrap() {
    const res = await fetch(`${API_BASE}/api/zapping/bootstrap`, {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();

    const rawChannels = normalizeArray(data, ['channels', 'data']);
    const allowedChannels = rawChannels
      .filter(isAllowedTvChannel)
      .sort((a, b) => (Number(a.display_order ?? 100) - Number(b.display_order ?? 100)) || (Number(a.canal_number ?? 999) - Number(b.canal_number ?? 999)));

    state.channels = allowedChannels;
    state.channelMap = new Map(allowedChannels.map((ch) => [String(ch.id), ch]));

    state.shows = normalizeArray(data, ['shows']).filter(isAllowedShow);
    state.videos = normalizeArray(data, ['videos']).filter(isAllowedVideo);
  }

  /* -------------------- Horloge Nouméa -------------------- */

  function startNoumeaClock() {
    const el = document.getElementById('fn-clock');
    if (!el) return;
    const update = () => {
      try {
        const now = new Intl.DateTimeFormat('fr-FR', {
          timeZone: 'Pacific/Noumea',
          hour: '2-digit',
          minute: '2-digit',
        }).format(new Date());
        el.textContent = `Nouméa · ${now}`;
      } catch {
        el.textContent = '';
      }
    };
    update();
    window.setInterval(update, 30000);
  }

  /* -------------------- Recherche globale -------------------- */

  function bindGlobalSearch() {
    const form = document.getElementById('zap-global-search-form');
    const input = document.getElementById('zap-global-search');
    if (!form || !input) return;

    const currentQ = getParams().get('q') || '';
    if (currentQ && !input.value) input.value = currentQ;

    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const q = input.value.trim();
      window.location.href = q
        ? `catalogue.html?q=${encodeURIComponent(q)}`
        : 'catalogue.html';
    });
  }

  /* -------------------- Renderers de pages -------------------- */

  function renderHomePage() {
    const featuredContainer = document.getElementById('zap-featured-channels');
    const showsContainer = document.getElementById('zap-home-shows');
    const networkContainer = document.getElementById('zap-home-network');

    if (featuredContainer) {
      const featured = state.channels.filter((ch) => Number(ch.is_featured) === 1);
      const list = featured.length ? featured : state.channels.slice(0, 6);
      featuredContainer.innerHTML = list.length
        ? list.map(renderFeaturedCard).join('')
        : `<div class="zap-empty">Aucune chaîne à la une pour le moment.</div>`;
    }

    if (showsContainer) {
      const items = state.shows.slice(0, 8);
      showsContainer.innerHTML = items.length
        ? items.map(renderShowCard).join('')
        : `<div class="zap-empty">Aucun programme disponible pour le moment.</div>`;
    }

    if (networkContainer) {
      networkContainer.innerHTML = state.channels.length
        ? state.channels.map((ch) => renderNetworkCard(ch, false)).join('')
        : `<div class="zap-empty">Aucune chaîne TV active.</div>`;
    }
  }

  function renderLivePage() {
    const grid = document.getElementById('zap-live-grid');
    if (!grid) return;

    grid.innerHTML = state.channels.length
      ? state.channels.map(renderLiveCard).join('')
      : `<div class="zap-empty zap-empty--dark">Aucune chaîne TV disponible.</div>`;
  }

  function renderChannelsDirectory() {
    const grid = document.getElementById('zap-channels-grid');
    const filterButtons = document.querySelectorAll('[data-channel-filter]');
    if (!grid) return;

    const applyFilter = () => {
      const filtered = state.channels.filter((ch) => {
        if (state.channelFilter === 'all') return true;
        return String(ch.channel_group || '').toLowerCase() === state.channelFilter;
      });
      grid.innerHTML = filtered.length
        ? filtered.map((ch) => renderNetworkCard(ch, true)).join('')
        : `<div class="zap-empty">Aucune chaîne dans cette sélection.</div>`;
    };

    filterButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const value = btn.dataset.channelFilter;
        if (!['all', 'active', 'bonus'].includes(value)) return;
        state.channelFilter = value;
        filterButtons.forEach((b) => b.classList.toggle('is-active', b === btn));
        applyFilter();
      });
    });

    applyFilter();
  }

  function renderSingleChannelPage(slug) {
    const channel = state.channels.find((ch) => ch.slug === slug);
    const root = document.getElementById('zap-channel-root');
    if (!root) return;

    if (!channel) {
      root.innerHTML = `
        <section class="zap-section">
          <div class="zap-container">
            <div class="zap-empty">Cette chaîne est introuvable ou n'est plus affichée sur Zapping.</div>
            <p style="text-align:center;margin-top:16px;">
              <a class="zap-btn zap-btn-dark" href="chaines.html">Voir toutes les chaînes</a>
            </p>
          </div>
        </section>
      `;
      return;
    }

    document.title = `${channel.name} — Furnality Zapping`;
    const accent = escapeHtml(getAccentColor(channel));
    const channelShows = state.shows.filter((s) => String(s.channel_id) === String(channel.id));
    const otherChannels = state.channels.filter((ch) => ch.id !== channel.id);
    const countLabel = `${channelShows.length} ${channelShows.length > 1 ? 'PROGRAMMES' : 'PROGRAMME'}`;

    root.innerHTML = `
      <section class="zap-hero-dark" style="--channel-accent: ${accent};">
        <div class="zap-container">
          <div class="zap-hero-topbar">
            <a class="zap-back-link" href="chaines.html">← Toutes les chaînes</a>
          </div>
          <div class="zap-channel-hero-grid">
            <div>
              <div class="zap-accent-bar"></div>
              ${renderChannelAvatar(channel, 'lg')}
              <h1 class="zap-channel-hero-title">${escapeHtml(channel.name)}</h1>
              <p class="zap-channel-hero-desc">${escapeHtml(channel.description || channel.tagline || `Retrouvez l'ensemble des programmes de ${channel.name} sur Zapping.`)}</p>
              <div class="zap-channel-hero-meta">${countLabel}</div>
              <div class="zap-hero-actions">
                <a class="zap-btn zap-btn-white" href="watch.html?channel=${encodeURIComponent(channel.slug)}">Ouvrir le lecteur</a>
                <a class="zap-btn zap-btn-ghost-dark" href="#zap-channel-programs">Voir les programmes</a>
              </div>
            </div>
            <div class="zap-player-frame" id="zap-channel-player">
              ${buildPlayerHtml(channel.stream_url, channel.stream_type, channel.name, channel)}
            </div>
          </div>
        </div>
      </section>

      <section class="zap-section" id="zap-channel-programs">
        <div class="zap-container">
          <div class="zap-section-head">
            <div>
              <div class="zap-kicker">À la demande</div>
              <h2 class="zap-section-title">Programmes sur ${escapeHtml(channel.name)} &rsaquo;</h2>
            </div>
            <div class="zap-search-form">
              <span class="zap-search-icon" aria-hidden="true">⌕</span>
              <input id="zap-channel-search" type="search" placeholder="Rechercher sur cette chaîne...">
            </div>
          </div>
          <div class="zap-media-grid" id="zap-channel-shows-grid"></div>
        </div>
      </section>

      <section class="zap-section zap-section--bordered">
        <div class="zap-container">
          <div class="zap-section-head">
            <h2 class="zap-section-title">Autres chaînes du réseau</h2>
            <a class="zap-section-link" href="chaines.html">Tout le bouquet →</a>
          </div>
          <div class="zap-network-grid">
            ${otherChannels.map((ch) => renderNetworkCard(ch, false)).join('')}
          </div>
        </div>
      </section>
    `;

    const showsGrid = document.getElementById('zap-channel-shows-grid');
    const searchInput = document.getElementById('zap-channel-search');

    const renderFilteredShows = (query = '') => {
      const q = query.trim().toLowerCase();
      const filtered = channelShows.filter((show) => {
        if (!q) return true;
        return (
          String(show.title || '').toLowerCase().includes(q) ||
          String(show.synopsis || '').toLowerCase().includes(q) ||
          String(show.description || '').toLowerCase().includes(q)
        );
      });
      showsGrid.innerHTML = filtered.length
        ? filtered.map(renderShowCard).join('')
        : `<div class="zap-empty">Aucun programme trouvé pour cette recherche.</div>`;
    };

    renderFilteredShows();
    searchInput?.addEventListener('input', (e) => renderFilteredShows(e.target.value));
  }

  function renderCataloguePage() {
    const grid = document.getElementById('zap-catalogue-grid');
    const select = document.getElementById('zap-catalogue-channel');
    const input = document.getElementById('zap-catalogue-search');
    if (!grid) return;

    const params = getParams();
    if (select) {
      select.innerHTML = `<option value="">Toutes les chaînes TV</option>` +
        state.channels
          .map((ch) => `<option value="${escapeHtml(ch.slug)}">${escapeHtml(ch.name)}</option>`)
          .join('');
      select.value = params.get('channel') || '';
    }
    if (input) {
      input.value = params.get('q') || '';
    }

    const applyFilters = () => {
      const selectedSlug = select ? select.value : '';
      const q = (input ? input.value : '').trim().toLowerCase();
      const selectedChannel = selectedSlug
        ? state.channels.find((ch) => ch.slug === selectedSlug)
        : null;

      const filteredShows = state.shows.filter((show) => {
        if (selectedChannel && String(show.channel_id) !== String(selectedChannel.id)) {
          return false;
        }
        if (!q) return true;
        return (
          String(show.title || '').toLowerCase().includes(q) ||
          String(show.synopsis || '').toLowerCase().includes(q) ||
          String(show.description || '').toLowerCase().includes(q)
        );
      });

      const filteredVideos = state.videos.filter((vid) => {
        if (selectedChannel && String(vid.channel_id) !== String(selectedChannel.id)) {
          return false;
        }
        if (!q) return true;
        return (
          String(vid.title || '').toLowerCase().includes(q) ||
          String(vid.description || '').toLowerCase().includes(q)
        );
      });

      const blocks = [
        ...filteredShows.map(renderShowCard),
        ...filteredVideos.map(renderVideoCard),
      ];

      grid.innerHTML = blocks.length
        ? blocks.join('')
        : `<div class="zap-empty">Aucun contenu trouvé dans le catalogue TV.</div>`;
    };

    select?.addEventListener('change', applyFilters);
    input?.addEventListener('input', applyFilters);
    applyFilters();
  }

  function renderWatchPage() {
    const root = document.getElementById('zap-watch-root');
    if (!root) return;

    const params = getParams();
    const videoSlug = params.get('video');
    const showSlug = params.get('show');
    const channelSlug = params.get('channel');

    let channel = null;
    let title = '';
    let desc = '';
    let mediaUrl = '';
    let mediaType = '';
    let relatedVideos = [];

    if (videoSlug) {
      const video = state.videos.find((v) => v.slug === videoSlug);
      if (video) {
        channel = state.channelMap.get(String(video.channel_id)) || null;
        title = video.title;
        desc = video.description || '';
        mediaUrl = video.video_url || '';
        mediaType = video.video_type || '';
        relatedVideos = state.videos.filter((v) => v.id !== video.id && v.channel_id === video.channel_id).slice(0, 8);
      }
    } else if (showSlug) {
      const show = state.shows.find((s) => s.slug === showSlug);
      if (show) {
        channel = state.channelMap.get(String(show.channel_id)) || null;
        title = show.title;
        desc = show.description || show.synopsis || '';
        relatedVideos = state.videos.filter((v) => String(v.show_id) === String(show.id));
        const firstVideo = relatedVideos[0];
        mediaUrl = firstVideo?.video_url || show.trailer_url || show.external_url || '';
        mediaType = firstVideo?.video_type || '';
      }
    } else if (channelSlug) {
      channel = state.channels.find((c) => c.slug === channelSlug) || null;
      if (channel) {
        title = channel.name;
        desc = channel.description || channel.tagline || '';
        mediaUrl = channel.stream_url || '';
        mediaType = channel.stream_type || '';
        relatedVideos = state.videos.filter((v) => String(v.channel_id) === String(channel.id)).slice(0, 8);
      }
    }

    if (!channel && !title) {
      root.innerHTML = `
        <section class="zap-section">
          <div class="zap-container">
            <div class="zap-empty">Contenu introuvable ou indisponible sur Zapping.</div>
          </div>
        </section>
      `;
      return;
    }

    const accent = escapeHtml(getAccentColor(channel));
    document.title = `${title} — Furnality Zapping`;

    root.innerHTML = `
      <section class="zap-hero-dark" style="--channel-accent: ${accent};">
        <div class="zap-container">
          <div class="zap-hero-topbar">
            <a class="zap-back-link" href="${channel ? `chaines.html?channel=${encodeURIComponent(channel.slug)}` : 'catalogue.html'}">← Retour</a>
          </div>
          <div class="zap-player-frame">
            ${buildPlayerHtml(mediaUrl, mediaType, title, channel)}
          </div>
          <div class="zap-watch-meta">
            ${channel ? renderChannelAvatar(channel, 'md') : ''}
            <div>
              <h1 class="zap-channel-hero-title" style="margin:0;font-size:1.85rem;">${escapeHtml(title)}</h1>
              ${channel ? `<div style="font-size:0.85rem;color:rgba(255,255,255,0.7);margin-top:4px;">${escapeHtml(channel.name)}</div>` : ''}
            </div>
          </div>
          ${desc ? `<p class="zap-channel-hero-desc" style="margin-top:16px;max-width:780px;">${escapeHtml(desc)}</p>` : ''}
        </div>
      </section>

      ${relatedVideos.length ? `
        <section class="zap-section">
          <div class="zap-container">
            <div class="zap-section-head">
              <h2 class="zap-section-title">À voir aussi</h2>
            </div>
            <div class="zap-media-grid">
              ${relatedVideos.map(renderVideoCard).join('')}
            </div>
          </div>
        </section>
      ` : ''}
    `;
  }

  /* -------------------- Initialisation -------------------- */

  async function init() {
    startNoumeaClock();
    bindGlobalSearch();

    const pageType = getPageType();

    try {
      await fetchBootstrap();
    } catch (err) {
      const target =
        document.getElementById('zap-channel-root') ||
        document.getElementById('zap-watch-root') ||
        document.getElementById('zap-channels-grid') ||
        document.getElementById('zap-featured-channels') ||
        document.getElementById('zap-live-grid') ||
        document.getElementById('zap-catalogue-grid');

      if (target) {
        target.innerHTML = `<div class="zap-empty">Impossible de charger les données Zapping (${escapeHtml(err.message)}).</div>`;
      }
      return;
    }

    if (pageType === 'home') {
      renderHomePage();
    } else if (pageType === 'live') {
      renderLivePage();
    } else if (pageType === 'channels') {
      renderChannelsDirectory();
    } else if (pageType === 'channel') {
      renderSingleChannelPage(getParams().get('channel') || '');
    } else if (pageType === 'catalogue') {
      renderCataloguePage();
    } else if (pageType === 'watch') {
      renderWatchPage();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
