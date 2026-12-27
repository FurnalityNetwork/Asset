/* ==========================================================================
   ZAPPING BY FURNALITY — Lecteur Watch (v16)
   - Image 2 : icône (icns_url) sur fond de couleur partout (antenne + autres antennes)
   - Radios et ARCHIVE / ARCHIVED masqués
   - Aucune indication Direct / Hors antenne / Bonus
   ========================================================================== */

const CHANNEL_COLOR_VARS = {
  "CenterofStream": "--cos-primary",
  "SoundofSkully": "--sos-primary",
  "Music Video Channel": "--sos-primary",
  "Direct 9": "--sos-primary",
  "Furnality News": "--sos-primary",
  "NEWS": "--sos-primary",
  "Streaming Game FR": "--sgfr-primary",
  "Stream Animation Zone": "--saz-primary",
  "Asta of Mitologi": "--aom-primary",
  "Toku Dungeon": "--td-primary",
  "One by Furnality": "--obf-primary"
};

const CHANNEL_COLOR_FALLBACKS = {
  "--cos-primary": "#0055FF",
  "--sos-primary": "#FF1D25",
  "--sgfr-primary": "#10D050",
  "--saz-primary": "#7F00FF",
  "--aom-primary": "#FBC531",
  "--td-primary": "#FF6600",
  "--c7-primary": "#FF007F",
  "--c8-primary": "#5856D6",
  "--obf-primary": "#944613"
};

const DEFAULT_WORKER_URL = "https://furnality-api.darkeoftime.workers.dev";
const HISTORY_STORAGE_KEY = "furnality_zapping_history_v1";

/* ==========================================================================
   COUCHE DONNÉES (v25) — tables Cloudflare : zap_channels / zap_shows /
   zap_videos / zap_epg.
   >>> Si les routes de ton Worker portent d'autres noms, ne modifie QUE ce bloc.
   Les routes sont essayées dans l'ordre ; la première qui répond est utilisée.
   ========================================================================== */
/* true = cartes « programme » (affiche + synopsis du programme) ; false = page Watch (miniature + description de la vidéo) */
const SERIES_VIEW = false;

const API_ROUTES = {
  channels: ["/api/zapping/channels", "/zapping/channels", "/api/channels", "/api/zap_channels", "/api/diffusions"],
  shows:    ["/api/zapping/shows", "/zapping/shows", "/api/shows", "/api/zap_shows"],
  videos:   ["/api/zapping/videos", "/zapping/videos", "/api/videos", "/api/zap_videos"],
  epg:      ["/api/zapping/epg", "/zapping/epg", "/api/epg", "/api/zap_epg"]
};

function pickFirst(obj, keys) {
  if (!obj) return undefined;
  for (const k of keys) {
    if (obj[k] !== undefined && obj[k] !== null && String(obj[k]).trim() !== "") return obj[k];
  }
  return undefined;
}

/* Icône de chaîne : icns_url en priorité, sinon toute colonne dont le nom contient « icn » ou « icon » */
function findIconUrl(raw) {
  const direct = pickFirst(raw, ["icns_url", "icon_url", "icns", "icn_url", "icone_url", "icon"]);
  if (direct !== undefined) return direct;
  const key = Object.keys(raw || {}).find(k => /icn|icon/i.test(k) && /^https?:/i.test(String(raw[k] || "").trim()));
  return key ? raw[key] : undefined;
}

/* Nouveau schéma zap_channels : pas de colonne « status » → on la déduit de
   channel_group (active / bonus), is_active et live_status. */
const UNAVAILABLE_LIVE_STATUSES = ["coming_soon", "off_air"]; /* statuts grisés ; retire "off_air" pour les rendre à nouveau jouables */
const CHANNEL_ACCENT_REGISTRY = {};

function deriveChannelStatus(raw) {
  if (raw.status !== undefined && raw.status !== null && String(raw.status).trim() !== "") return raw.status;
  if (raw.is_active !== undefined && raw.is_active !== null && String(raw.is_active).trim() === "0") return "ARCHIVE";
  return String(raw.channel_group ?? "").trim().toLowerCase() === "bonus" ? "BONUS" : "TRUE";
}

function isUnavailableLiveStatus(channel) {
  return UNAVAILABLE_LIVE_STATUSES.includes(String((channel && channel.live_status) ?? "").trim().toLowerCase());
}

function truthyFlag(v) {
  return ["1", "true", "yes", "oui"].includes(String(v ?? "").trim().toLowerCase());
}

/* zap_channels : logo_url (grandes cartes) + icns_url (petits emplacements / direct) */
function normalizeChannel(raw) {
  const logo = pickFirst(raw, ["logo_url", "logo"]);
  return {
    ...raw,
    nom: pickFirst(raw, ["nom", "name", "title"]) ?? "",
    logo: logo,
    logo_url: logo,
    icns_url: findIconUrl(raw),
    stream_url: pickFirst(raw, ["stream_url", "live_url", "url"]),
    status: deriveChannelStatus(raw),
    role: raw.role ?? ""
  };
}

/* zap_shows (programmes) + zap_videos (épisodes si show_id, hors-séries sinon)
   → entrées « épisode » : nom = titre du programme, episode_name = titre de la vidéo.
   Un programme sans vidéo (ex. « à venir ») devient une entrée sans média (id préfixé s). */
function isPublishedRow(row) {
  return !row || row.is_published === undefined || row.is_published === null || String(row.is_published).trim() !== "0";
}

function buildCatalogEntries(rawShows, rawVideos) {
  const showsById = new Map();
  rawShows.forEach(s => showsById.set(String(s.id), s));
  const withVideos = new Set();
  const entries = [];

  rawVideos.forEach(v => {
    const hasShowId = v.show_id !== undefined && v.show_id !== null && String(v.show_id).trim() !== "";
    const show = hasShowId ? showsById.get(String(v.show_id)) : null;
    if (show) withVideos.add(String(show.id));
    const hidden = !isPublishedRow(v) || (show && !isPublishedRow(show));
    const vTitle = pickFirst(v, ["title", "name", "nom"]) ?? "";
    const poster = pickFirst(show, ["poster_url", "backdrop_url"]);
    const thumb = pickFirst(v, ["thumbnail_url", "image_url", "image"]);
    const vDesc = pickFirst(v, ["description"]);
    const sDesc = pickFirst(show, ["description", "synopsis"]);
    const kind = String(v.video_type ?? "").trim().toLowerCase();
    const isAudio = ["audio", "podcast", "mp3"].includes(kind);
    entries.push({
      ...v,
      _key: show ? `show|${show.id}` : `video|${v.id}`,
      nom: show ? (pickFirst(show, ["title", "name", "nom"]) ?? v.show_title ?? vTitle) : vTitle,
      episode_name: show ? vTitle : undefined,
      diffusion_id: pickFirst(v, ["channel_id"]) ?? pickFirst(show, ["channel_id"]) ?? "",
      description: SERIES_VIEW ? (sDesc ?? vDesc) : (vDesc ?? sDesc),
      image: SERIES_VIEW ? (poster ?? thumb) : (thumb ?? poster),
      poster: poster ?? thumb,
      production: pickFirst(show, ["production"]) ?? pickFirst(v, ["production"]),
      saison: pickFirst(v, ["season_number", "saison", "season"]),
      episode: pickFirst(v, ["episode_number", "episode"]),
      video_url: isAudio ? undefined : pickFirst(v, ["video_url", "url"]),
      podcast_url: isAudio ? pickFirst(v, ["video_url", "url"]) : pickFirst(v, ["podcast_url", "audio_url"]),
      is_featured: truthyFlag(show ? show.is_featured : v.is_featured) ? "TRUE" : "FALSE",
      status: hidden ? "ARCHIVE" : "TRUE",
      show_status: show ? show.status : undefined
    });
  });

  rawShows.forEach(s => {
    if (withVideos.has(String(s.id))) return;
    const poster = pickFirst(s, ["poster_url", "backdrop_url", "image"]);
    entries.push({
      ...s,
      id: `s${s.id}`,
      _key: `show|${s.id}`,
      _comingSoon: true,
      nom: pickFirst(s, ["title", "name", "nom"]) ?? "",
      diffusion_id: pickFirst(s, ["channel_id"]) ?? "",
      description: pickFirst(s, ["description", "synopsis"]),
      image: poster,
      poster: poster,
      production: pickFirst(s, ["production"]),
      saison: undefined, episode: undefined, episode_name: undefined,
      video_url: undefined, podcast_url: undefined,
      is_featured: truthyFlag(s.is_featured) ? "TRUE" : "FALSE",
      status: isPublishedRow(s) ? "TRUE" : "ARCHIVE",
      show_status: s.status
    });
  });
  return entries;
}

async function fetchTable(workerUrl, routes, required) {
  for (const route of routes) {
    try {
      const res = await fetch(`${workerUrl}${route}`);
      if (!res.ok) continue;
      const json = await res.json();
      const rows = Array.isArray(json) ? json
        : Array.isArray(json && json.results) ? json.results
        : Array.isArray(json && json.data) ? json.data : null;
      if (rows) return rows;
    } catch (e) { /* route suivante */ }
  }
  if (required) throw new Error(`Table indisponible (${routes[0]}).`);
  return [];
}

async function loadZappingData(workerUrl, options = {}) {
  const [channels, shows, videos, epg] = await Promise.all([
    fetchTable(workerUrl, API_ROUTES.channels, true),
    fetchTable(workerUrl, API_ROUTES.shows, true),
    fetchTable(workerUrl, API_ROUTES.videos, false),
    options.epg ? fetchTable(workerUrl, API_ROUTES.epg, false) : Promise.resolve([])
  ]);
  const normalizedChannels = channels.map(normalizeChannel)
    .sort((a, b) => numOr(a.display_order, Infinity) - numOr(b.display_order, Infinity));
  normalizedChannels.forEach(c => {
    const accent = String(c.accent_color ?? "").trim();
    if (/^#[0-9a-f]{3,8}$/i.test(accent) && c.nom) CHANNEL_ACCENT_REGISTRY[String(c.nom).trim().toLowerCase()] = accent;
  });
  if (normalizedChannels.length && !normalizedChannels.some(c => isFilled(c.icns_url))) {
    console.warn("[Zapping] Aucune icône (icns_url) reçue de l'API. Colonnes reçues :", Object.keys(channels[0] || {}));
  }
  return {
    rawChannels: normalizedChannels,
    rawShows: buildCatalogEntries(shows, videos),
    epg: epg
  };
}

/* zap_epg : programme en cours sur une chaîne (champs tolérants) */
function toTimestamp(value) {
  if (value === undefined || value === null || String(value).trim() === "") return NaN;
  const str = String(value).trim();
  if (/^\d+$/.test(str)) { const n = Number(str); return n < 1e12 ? n * 1000 : n; }
  return Date.parse(str.includes("T") ? str : str.replace(" ", "T"));
}

function getNowPlaying(channelId, epg) {
  const now = Date.now();
  return (Array.isArray(epg) ? epg : []).find(e => {
    const ch = pickFirst(e, ["channel_id", "diffusion_id", "chaine_id"]);
    if (String(ch ?? "").trim() !== String(channelId).trim()) return false;
    const start = toTimestamp(pickFirst(e, ["start_time", "start", "starts_at", "debut"]));
    const end = toTimestamp(pickFirst(e, ["end_time", "end", "ends_at", "fin"]));
    return !isNaN(start) && !isNaN(end) && start <= now && now < end;
  }) || null;
}

function epgTitle(entry) {
  return entry ? String(pickFirst(entry, ["title", "titre", "nom", "name"]) ?? "").trim() : "";
}

function getRadioColor() {
  return getComputedStyle(document.documentElement).getPropertyValue("--rdo-indigo").trim() || "#5a189a";
}

function isRadioName(name) {
  if (!name) return false;
  const lower = String(name).trim().toLowerCase();
  return (
    lower.startsWith("furnality radio") ||
    lower.startsWith("rff") ||
    lower.startsWith("radio francophone") ||
    lower.startsWith("rnc") ||
    lower.startsWith("rhf") ||
    lower.startsWith("rbf")
  );
}

function isRadioChannel(channel) {
  if (!channel) return false;
  return String(channel.role || "").trim().toUpperCase() === "RDO" || isRadioName(channel.nom);
}

function getChannelColor(name, role = "") {
  if (String(role).trim().toUpperCase() === "RDO" || isRadioName(name)) return getRadioColor();
  if (!name) return "#000000";
  const lower = String(name).trim().toLowerCase();
  // 1) Source de vérité : la couleur de la base (zap_channels.accent_color)
  const dbKey = CHANNEL_ACCENT_REGISTRY[lower]
    ? lower
    : Object.keys(CHANNEL_ACCENT_REGISTRY).find(k => lower.startsWith(k));
  if (dbKey) return CHANNEL_ACCENT_REGISTRY[dbKey];
  // 2) Secours uniquement (base pas encore chargée ou couleur absente) : anciennes couleurs en dur
  const key = Object.keys(CHANNEL_COLOR_VARS).find(k => lower.startsWith(k.toLowerCase()));
  if (!key) return "#000000";
  const varName = CHANNEL_COLOR_VARS[key];
  return getComputedStyle(document.documentElement).getPropertyValue(varName).trim() || CHANNEL_COLOR_FALLBACKS[varName] || "#000000";
}

function getReadableTextColor(hexColor) {
  if (!hexColor || typeof hexColor !== "string") return "#ffffff";
  const cleaned = hexColor.trim().replace("#", "");
  const full = cleaned.length === 3 ? cleaned.split("").map(c => c + c).join("") : cleaned;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return "#ffffff";
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  const toLinear = c => (c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
  const luminance = 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
  return luminance > 0.45 ? "#000000" : "#ffffff";
}

function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

function isFilled(value) {
  return value !== null && value !== undefined && String(value).trim() !== "" && String(value).trim().toUpperCase() !== "NULL";
}

function isSafeHttpUrl(url) {
  if (!isFilled(url)) return false;
  try {
    const parsed = new URL(String(url).trim(), window.location.href);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch (e) {
    return false;
  }
}

function getChannelIcon(channel) {
  if (!channel) return "";
  return isFilled(channel.icns_url) && isSafeHttpUrl(channel.icns_url) ? String(channel.icns_url).trim() : "";
}

function normalizeStatus(item) {
  return String(item && item.status !== undefined ? item.status : "").trim().toUpperCase();
}

function isArchivedStatus(status) {
  const s = String(status || "").trim().toUpperCase();
  return s === "ARCHIVE" || s === "ARCHIVED";
}

function isArchivedChannel(channel) {
  return isArchivedStatus(normalizeStatus(channel));
}

function isLivePlayable(channel) {
  if (!channel || isArchivedChannel(channel) || isRadioChannel(channel)) return false;
  const s = normalizeStatus(channel);
  return (s === "TRUE" || s === "BONUS") && !isUnavailableLiveStatus(channel) && isFilled(channel.stream_url) && isSafeHttpUrl(channel.stream_url);
}

function findBroadcaster(diffusions, show) {
  const wanted = String(show.diffusion_id ?? "").trim();
  return diffusions.find(d => String(d.id).trim() === wanted);
}

function seriesKey(show) {
  if (show && show._key) return show._key;
  return `${String(show.diffusion_id ?? "").trim()}|${String(show.nom || "").trim().toLowerCase()}`;
}

function isPodcastShow(show, broadcaster) {
  const hasAudio = isFilled(show.podcast_url);
  const hasVideo = isFilled(show.video_url);
  if (hasAudio && !hasVideo) return true;
  if (hasVideo && !hasAudio) return false;
  return isRadioChannel(broadcaster);
}

function numOr(value, fallback) {
  return isFilled(value) && !isNaN(Number(value)) ? Number(value) : fallback;
}

function compareShowOrder(a, b) {
  const sa = numOr(a.saison, Infinity);
  const sb = numOr(b.saison, Infinity);
  if (sa !== sb) return sa - sb;
  const ea = numOr(a.episode, Infinity);
  const eb = numOr(b.episode, Infinity);
  if (ea !== eb) return ea - eb;
  return numOr(a.id, Infinity) - numOr(b.id, Infinity);
}

function buildUniqueSeriesList(shows) {
  const uniqueMap = new Map();
  shows.forEach(show => {
    const key = seriesKey(show);
    const existing = uniqueMap.get(key);
    if (!existing || compareShowOrder(show, existing) < 0) uniqueMap.set(key, show);
  });
  return Array.from(uniqueMap.values());
}

function pad2(n) { return String(n).padStart(2, "0"); }

function episodeTitle(show) {
  if (isFilled(show.episode_name)) return String(show.episode_name).trim();
  if (isFilled(show.episode)) return `Épisode ${show.episode}`;
  return show.nom;
}

function episodeLabel(show) {
  const season = isFilled(show.saison) ? `S${pad2(show.saison)}` : null;
  const ep = isFilled(show.episode) ? `Épisode ${pad2(show.episode)}` : null;
  return [season, ep].filter(Boolean).join(" · ") || "Épisode";
}

function recordWatched(showId) {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    const list = raw ? JSON.parse(raw) : [];
    const next = [String(showId), ...(Array.isArray(list) ? list.map(String).filter(x => x !== String(showId)) : [])].slice(0, 6);
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(next));
  } catch (e) {}
}

function refreshIcons() {
  if (typeof lucide !== "undefined") lucide.createIcons();
}

function setLiveSubnavActive(active) {
  const link = document.querySelector('.zapping-subnav-link[data-subnav="live"]');
  if (!link) return;
  if (active) { link.classList.add("active"); link.setAttribute("aria-current", "page"); }
  else { link.classList.remove("active"); link.removeAttribute("aria-current"); }
}

function setPillStyle(pill, text, bgColor) {
  if (!pill) return;
  pill.textContent = text;
  pill.style.backgroundColor = bgColor;
  pill.style.color = getReadableTextColor(bgColor);
}

function normalizeMediaUrl(rawUrl, options = {}) {
  const autoplay = Boolean(options.autoplay);
  const url = String(rawUrl || "").trim();
  if (!isSafeHttpUrl(url)) return null;
  const autoParam = autoplay ? "autoplay=1&" : "";

  if (url.includes("youtube.com/watch?v=")) return { type: "iframe", src: `https://www.youtube.com/embed/${encodeURIComponent(url.split("v=")[1].split("&")[0])}?${autoParam}rel=0` };
  if (url.includes("youtube.com/live/")) return { type: "iframe", src: `https://www.youtube.com/embed/${encodeURIComponent(url.split("youtube.com/live/")[1].split(/[?&/]/)[0])}?${autoParam}rel=0` };
  if (url.includes("youtu.be/")) return { type: "iframe", src: `https://www.youtube.com/embed/${encodeURIComponent(url.split("youtu.be/")[1].split(/[?&/]/)[0])}?${autoParam}rel=0` };
  if (url.includes("youtube.com/embed/")) return { type: "iframe", src: url };

  const twitchMatch = url.match(/twitch\.tv\/([A-Za-z0-9_]+)/);
  if (twitchMatch && !url.includes("player.twitch.tv")) {
    const host = window.location.hostname || "furnality.pages.dev";
    return { type: "iframe", src: `https://player.twitch.tv/?channel=${encodeURIComponent(twitchMatch[1])}&parent=${encodeURIComponent(host)}&autoplay=${autoplay ? "true" : "false"}` };
  }
  if (/\.m3u8(\?.*)?(#.*)?$/i.test(url)) return { type: "hls", src: url };
  if (/\.(mp4|webm|ogg)(\?.*)?(#.*)?$/i.test(url)) return { type: "video", src: url };
  return { type: "iframe", src: url };
}

function attachHlsStream(mediaEl, streamUrl, autoPlay = true) {
  if (mediaEl.canPlayType("application/vnd.apple.mpegurl")) {
    mediaEl.src = streamUrl;
    if (autoPlay) mediaEl.play().catch(() => {});
    return;
  }
  const startHls = () => {
    if (window.Hls && window.Hls.isSupported()) {
      const hls = new window.Hls();
      hls.loadSource(streamUrl);
      hls.attachMedia(mediaEl);
      if (autoPlay) hls.on(window.Hls.Events.MANIFEST_PARSED, () => mediaEl.play().catch(() => {}));
    } else {
      mediaEl.src = streamUrl;
    }
  };
  if (window.Hls) startHls();
  else {
    const script = document.createElement("script");
    script.src = "https://cdn.jsdelivr.net/npm/hls.js@1/dist/hls.min.js";
    script.onload = startHls;
    document.head.appendChild(script);
  }
}

function initCopyButton() {
  const btn = document.getElementById("copy-link-btn");
  const label = document.getElementById("copy-link-label");
  if (!btn || !label) return;
  btn.addEventListener("click", async () => {
    const url = window.location.href;
    let copied = false;
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try { await navigator.clipboard.writeText(url); copied = true; } catch (e) {}
    }
    if (!copied) {
      try {
        const tmp = document.createElement("input");
        tmp.value = url;
        document.body.appendChild(tmp);
        tmp.select();
        copied = document.execCommand("copy");
        document.body.removeChild(tmp);
      } catch (e) {}
    }
    const prev = label.textContent;
    label.textContent = copied ? "Lien copié" : "Copie impossible";
    setTimeout(() => { label.textContent = prev; }, 2000);
  });
}

document.addEventListener("DOMContentLoaded", () => {
  initCopyButton();
  initWatchPage();
});

async function initWatchPage() {
  const urlParams = new URLSearchParams(window.location.search);
  const showId = urlParams.get("id");
  const rawLiveParam = urlParams.get("live");
  const isLiveMode = Boolean(rawLiveParam) || !showId;
  setLiveSubnavActive(isLiveMode);

  try {
    const workerUrl = typeof CLOUDFLARE_WORKER_URL !== "undefined" ? CLOUDFLARE_WORKER_URL : DEFAULT_WORKER_URL;
    const { rawChannels: rawDiffusions, rawShows, epg } = await loadZappingData(workerUrl, { epg: isLiveMode });

    const hiddenIds = new Set(
      rawDiffusions.filter(d => isArchivedChannel(d) || isRadioChannel(d)).map(d => String(d.id).trim())
    );
    const diffusions = rawDiffusions.filter(d => !isArchivedChannel(d) && !isRadioChannel(d));
    const shows = rawShows.filter(s => !isArchivedStatus(normalizeStatus(s)) && !hiddenIds.has(String(s.diffusion_id ?? "").trim()));

    if (isLiveMode) {
      let liveChannel = null;
      if (rawLiveParam && rawLiveParam !== "auto") {
        const rawMatch = rawDiffusions.find(d => String(d.id).trim() === String(rawLiveParam).trim());
        if (!rawMatch) return showErrorState("Chaîne introuvable", "Cette antenne n'existe pas.");
        if (isArchivedChannel(rawMatch) || isRadioChannel(rawMatch)) return showErrorState("Chaîne indisponible", "Cette antenne n'est pas accessible.");
        liveChannel = rawMatch;
      } else {
        liveChannel = diffusions.find(d => isLivePlayable(d)) || diffusions[0] || null;
      }
      if (!liveChannel) return showErrorState("Aucune chaîne disponible", "Aucune chaîne TV n'est disponible.");

      renderLiveMetadata(liveChannel, epg);
      renderLivePlayer(liveChannel);
      renderOtherLiveChannels(liveChannel, diffusions, epg);
      renderChannelShows(liveChannel, shows, diffusions, null);
      const epSec = document.getElementById("episodes-section");
      if (epSec) epSec.classList.add("hidden");
    } else {
      const currentShow = shows.find(s => String(s.id).trim() === String(showId).trim());
      if (!currentShow) return showErrorState("Programme introuvable", "L'épisode demandé n'est plus disponible.");

      recordWatched(currentShow.id);
      const broadcaster = findBroadcaster(diffusions, currentShow);
      const podcast = isPodcastShow(currentShow, broadcaster);

      renderMetadata(currentShow, broadcaster, podcast);
      renderPlayer(currentShow, broadcaster, podcast);

      const episodes = shows.filter(s => seriesKey(s) === seriesKey(currentShow)).sort(compareShowOrder);
      renderEpisodeNav(episodes, currentShow);
      renderUpNext(episodes, currentShow, broadcaster, podcast);
      renderEpisodesBySeason(episodes, currentShow, broadcaster, podcast);
      renderChannelShows(broadcaster, shows, diffusions, currentShow);
    }

    refreshIcons();
  } catch (err) {
    console.error("Erreur Watch :", err);
    showErrorState("Erreur de chargement", "Impossible de joindre les serveurs Zapping.");
    refreshIcons();
  }
}

function showErrorState(title, message) {
  const wrapper = document.getElementById("player-wrapper");
  if (wrapper) {
    wrapper.innerHTML = `
      <div class="aspect-video w-full bg-[#141414] border border-[#2e2e2e] border-t-4 border-[#c8102e] flex flex-col items-center justify-center p-8 text-center gap-3">
        <i data-lucide="alert-circle" width="36" height="36" class="text-[#c8102e]"></i>
        <h2 class="text-lg font-bold text-white">${esc(title)}</h2>
        <p class="text-xs text-neutral-300 max-w-md">${esc(message)}</p>
        <a href="index.html" class="mt-2 inline-block px-5 py-2.5 bg-white text-black text-xs font-bold uppercase tracking-wider hover:bg-[#c8102e] hover:text-white transition-colors">Retour à Zapping</a>
      </div>
    `;
  }
  const titleEl = document.getElementById("media-title");
  if (titleEl) titleEl.textContent = title;
  const descEl = document.getElementById("media-description");
  if (descEl) descEl.textContent = message;
  const epSec = document.getElementById("episodes-section");
  if (epSec) epSec.classList.add("hidden");
  const chSec = document.getElementById("channel-shows-section");
  if (chSec) chSec.classList.add("hidden");
  document.title = `${title} — Zapping | Furnality`;
}

function renderLiveMetadata(channel, epg = []) {
  const channelColor = getChannelColor(channel.nom, channel.role);
  const mainEl = document.getElementById("main-content");
  if (mainEl) mainEl.style.setProperty("--channel-color", channelColor);

  const panel = document.getElementById("episode-panel");
  if (panel) panel.style.borderTopColor = channelColor;

  const pill = document.getElementById("hero-pill");
  setPillStyle(pill, channel.nom, channelColor);

  const backLink = document.getElementById("watch-back-link");
  const backLabel = document.getElementById("watch-back-label");
  if (backLink) backLink.href = "chaines.html";
  if (backLabel) backLabel.textContent = "Toutes les chaînes";

  document.title = `${channel.nom} — Zapping | Furnality`;
  const titleEl = document.getElementById("media-title");
  if (titleEl) titleEl.textContent = channel.nom;
  const epTitleEl = document.getElementById("episode-title");
  if (epTitleEl) epTitleEl.textContent = channel.nom;
  const descEl = document.getElementById("media-description");
  if (descEl) descEl.textContent = isFilled(channel.description) ? channel.description : `Antenne ${channel.nom} sur Zapping.`;

  const nowTitle = epgTitle(getNowPlaying(channel.id, epg));
  const subEl = document.getElementById("episode-subtitle");
  if (subEl && nowTitle) { subEl.textContent = `En ce moment : ${nowTitle}`; subEl.classList.remove("hidden"); }

  const badgeEl = document.getElementById("badge-broadcaster");
  if (badgeEl) { badgeEl.textContent = channel.nom; badgeEl.classList.remove("hidden"); }

  const logoWrap = document.getElementById("broadcaster-logo-wrap");
  const logoImg = document.getElementById("broadcaster-logo");
  const iconUrl = getChannelIcon(channel);
  if (iconUrl && logoWrap && logoImg) {
    logoWrap.style.backgroundColor = channelColor;
    logoImg.src = iconUrl;
    logoImg.alt = channel.nom;
    logoWrap.classList.remove("hidden");
  }

  const chLink = document.getElementById("channel-catalog-link");
  if (chLink) chLink.href = `chaines.html?id=${encodeURIComponent(channel.id)}`;
  const chCta = document.getElementById("channel-page-cta");
  if (chCta) { chCta.href = `chaines.html?id=${encodeURIComponent(channel.id)}`; chCta.classList.remove("hidden"); }
}

function renderLivePlayer(channel) {
  const wrapper = document.getElementById("player-wrapper");
  if (!wrapper) return;
  const color = getChannelColor(channel.nom, channel.role);

  if (!isLivePlayable(channel)) {
    wrapper.innerHTML = `
      <div class="aspect-video w-full bg-[#141414] border border-[#2e2e2e] border-t-4 flex flex-col items-center justify-center gap-3 text-center p-8" style="border-top-color:${color};">
        <i data-lucide="tv" width="36" height="36" class="text-neutral-400"></i>
        <p class="text-sm font-bold text-white">Chaîne non disponible</p>
        <p class="text-xs text-neutral-300 max-w-md">${esc(channel.nom)} n’est pas diffusée en direct pour le moment.</p>
      </div>`;
    return;
  }

  const parsed = normalizeMediaUrl(channel.stream_url, { autoplay: true });
  if (!parsed) return;

  if (parsed.type === "hls" || parsed.type === "video") {
    wrapper.innerHTML = `<div class="relative w-full bg-black border border-[#2e2e2e] border-t-4" style="border-top-color:${color};"><video id="live-video-player" controls autoplay playsinline class="w-full aspect-video bg-black"></video></div>`;
    const videoEl = document.getElementById("live-video-player");
    if (videoEl) {
      if (parsed.type === "hls") attachHlsStream(videoEl, parsed.src, true);
      else videoEl.src = parsed.src;
    }
    return;
  }

  wrapper.innerHTML = `<div class="relative w-full aspect-video overflow-hidden bg-black border border-[#2e2e2e] border-t-4" style="border-top-color:${color};"><iframe src="${esc(parsed.src)}" title="${esc(channel.nom)}" class="absolute inset-0 w-full h-full border-0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe></div>`;
}

function renderOtherLiveChannels(currentChannel, diffusions, epg = []) {
  const upnext = document.getElementById("upnext");
  const heading = document.getElementById("upnext-heading");
  const list = document.getElementById("upnext-list");
  if (!upnext || !list) return;

  const others = diffusions.filter(d => String(d.id).trim() !== String(currentChannel.id).trim());
  if (!others.length) return;

  if (heading) heading.textContent = "Autres antennes";
  list.innerHTML = "";

  others.forEach(ch => {
    const col = getChannelColor(ch.nom, ch.role);
    const fg = getReadableTextColor(col);
    const live = isLivePlayable(ch);
    const iconUrl = getChannelIcon(ch);
    const nowTitle = epgTitle(getNowPlaying(ch.id, epg));

    const a = document.createElement("a");
    a.href = `watch.html?live=${encodeURIComponent(ch.id)}`;
    a.className = `flex items-center gap-3 p-2.5 bg-[#1f1f1f] hover:bg-[#262626] border-l-4 transition-colors group${live ? "" : " opacity-60"}`;
    a.style.borderLeftColor = col;

    a.innerHTML = `
      <div class="w-10 h-10 p-1.5 flex items-center justify-center flex-shrink-0${live ? "" : " grayscale"}" style="background-color:${col}; color:${fg};">
        ${iconUrl ? `<img src="${esc(iconUrl)}" alt="${esc(ch.nom)}" class="w-full h-full object-contain">` : `<span class="text-xs font-bold">${esc((ch.nom || "?").charAt(0).toUpperCase())}</span>`}
      </div>
      <div class="min-w-0 flex-1">
        <p class="text-xs font-bold text-white truncate group-hover:underline underline-offset-4">${esc(ch.nom)}</p>
        ${nowTitle ? `<p class="text-[10px] text-neutral-400 truncate mt-0.5">${esc(nowTitle)}</p>` : ""}
      </div>
    `;
    list.appendChild(a);
  });
  upnext.classList.remove("hidden");
}

function renderMetadata(show, broadcaster, podcast) {
  const channelName = broadcaster ? broadcaster.nom : "Zapping";
  const channelColor = getChannelColor(channelName, broadcaster ? broadcaster.role : "");
  const mainEl = document.getElementById("main-content");
  if (mainEl) mainEl.style.setProperty("--channel-color", channelColor);
  const panel = document.getElementById("episode-panel");
  if (panel) panel.style.borderTopColor = channelColor;
  const pill = document.getElementById("hero-pill");
  setPillStyle(pill, podcast ? "Podcast" : "Replay", channelColor);

  document.title = `${show.nom} — ${episodeTitle(show)} | Zapping`;
  const titleEl = document.getElementById("media-title");
  if (titleEl) titleEl.textContent = show.nom;
  const subtitleEl = document.getElementById("episode-subtitle");
  if (subtitleEl) {
    const epT = episodeTitle(show);
    if (epT && epT !== show.nom) { subtitleEl.textContent = epT; subtitleEl.classList.remove("hidden"); }
  }
  const epTitlePanel = document.getElementById("episode-title");
  if (epTitlePanel) epTitlePanel.textContent = episodeTitle(show);
  const descEl = document.getElementById("media-description");
  if (descEl) descEl.textContent = show.description || "Aucune description disponible.";

  const seEl = document.getElementById("badge-season-episode");
  const sep1 = document.getElementById("meta-sep-1");
  const prodEl = document.getElementById("badge-production");
  if (seEl) { seEl.textContent = episodeLabel(show); seEl.classList.remove("hidden"); }
  if (isFilled(show.production) && prodEl) {
    if (sep1) sep1.classList.remove("hidden");
    prodEl.textContent = String(show.production).trim();
    prodEl.classList.remove("hidden");
  }

  const badgeBroadcaster = document.getElementById("badge-broadcaster");
  if (badgeBroadcaster) { badgeBroadcaster.textContent = channelName; badgeBroadcaster.classList.remove("hidden"); }

  const logoWrap = document.getElementById("broadcaster-logo-wrap");
  const logoImg = document.getElementById("broadcaster-logo");
  const iconUrl = getChannelIcon(broadcaster);
  if (iconUrl && logoWrap && logoImg) {
    logoWrap.style.backgroundColor = channelColor;
    logoImg.src = iconUrl;
    logoImg.alt = channelName;
    logoWrap.classList.remove("hidden");
  }

  if (broadcaster) {
    const chLink = document.getElementById("channel-catalog-link");
    if (chLink) chLink.href = `chaines.html?id=${encodeURIComponent(broadcaster.id)}`;
    const chCta = document.getElementById("channel-page-cta");
    if (chCta) { chCta.href = `chaines.html?id=${encodeURIComponent(broadcaster.id)}`; chCta.classList.remove("hidden"); }
  }
}

function renderPlayer(show, broadcaster, podcast) {
  const wrapper = document.getElementById("player-wrapper");
  if (!wrapper) return;
  const color = getChannelColor(broadcaster ? broadcaster.nom : "", broadcaster ? broadcaster.role : "");
  const mediaUrl = podcast ? show.podcast_url : show.video_url;
  if (!isFilled(mediaUrl) || !isSafeHttpUrl(mediaUrl)) {
    wrapper.innerHTML = `<div class="aspect-video w-full bg-[#141414] border border-[#2e2e2e] border-t-4 flex items-center justify-center p-8 text-sm text-neutral-300" style="border-top-color:${color};">${show._comingSoon ? "Ce programme sera bientôt disponible." : "Média indisponible."}</div>`;
    return;
  }
  if (podcast) {
    wrapper.innerHTML = `<div class="w-full bg-[#141414] border border-[#2e2e2e] border-t-4 p-6 sm:p-8 flex flex-col items-center gap-4" style="border-top-color:${color};">${isFilled(show.image) && isSafeHttpUrl(show.image) ? `<img src="${esc(show.image)}" alt="${esc(show.nom)}" class="w-full max-w-md aspect-video object-cover bg-black">` : ""}<audio controls class="w-full" src="${esc(mediaUrl)}"></audio></div>`;
    return;
  }
  const parsed = normalizeMediaUrl(mediaUrl, { autoplay: false });
  if (!parsed) return;
  if (parsed.type === "hls" || parsed.type === "video") {
    wrapper.innerHTML = `<div class="relative w-full bg-black border border-[#2e2e2e] border-t-4" style="border-top-color:${color};"><video id="replay-video-player" controls playsinline class="w-full aspect-video bg-black" ${isFilled(show.image) && isSafeHttpUrl(show.image) ? `poster="${esc(show.image)}"` : ""}></video></div>`;
    const videoEl = document.getElementById("replay-video-player");
    if (videoEl) {
      if (parsed.type === "hls") attachHlsStream(videoEl, parsed.src, false);
      else videoEl.src = parsed.src;
    }
    return;
  }
  wrapper.innerHTML = `<div class="relative w-full aspect-video overflow-hidden bg-black border border-[#2e2e2e] border-t-4" style="border-top-color:${color};"><iframe src="${esc(parsed.src)}" title="${esc(show.nom)}" class="absolute inset-0 w-full h-full border-0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe></div>`;
}

function renderEpisodeNav(episodes, currentShow) {
  const nav = document.getElementById("episode-nav");
  const prevBtn = document.getElementById("prev-episode-btn");
  const nextBtn = document.getElementById("next-episode-btn");
  if (!nav || !prevBtn || !nextBtn || episodes.length < 2) return;
  const idx = episodes.findIndex(e => String(e.id) === String(currentShow.id));
  if (idx === -1) return;
  const prev = idx > 0 ? episodes[idx - 1] : null;
  const next = idx < episodes.length - 1 ? episodes[idx + 1] : null;
  if (prev) { prevBtn.href = `watch.html?id=${encodeURIComponent(prev.id)}`; prevBtn.classList.remove("opacity-40", "pointer-events-none"); }
  else prevBtn.classList.add("opacity-40", "pointer-events-none");
  if (next) { nextBtn.href = `watch.html?id=${encodeURIComponent(next.id)}`; nextBtn.classList.remove("opacity-40", "pointer-events-none"); }
  else nextBtn.classList.add("opacity-40", "pointer-events-none");
  nav.classList.remove("hidden");
  nav.classList.add("flex");
}

function renderUpNext(episodes, currentShow, broadcaster, podcast) {
  const upnext = document.getElementById("upnext");
  const list = document.getElementById("upnext-list");
  if (!upnext || !list || episodes.length < 2) return;
  const idx = episodes.findIndex(e => String(e.id) === String(currentShow.id));
  const nextItems = episodes.slice(idx + 1, idx + 4);
  if (!nextItems.length) return;
  const col = getChannelColor(broadcaster ? broadcaster.nom : "", broadcaster ? broadcaster.role : "");
  list.innerHTML = "";
  nextItems.forEach(ep => {
    const a = document.createElement("a");
    a.href = `watch.html?id=${encodeURIComponent(ep.id)}`;
    a.className = "flex items-center gap-3 p-2.5 bg-[#1f1f1f] hover:bg-[#262626] border-l-4 transition-colors group";
    a.style.borderLeftColor = col;
    a.innerHTML = `
      ${isFilled(ep.image) && isSafeHttpUrl(ep.image) ? `<img src="${esc(ep.image)}" alt="" class="w-20 aspect-video object-cover bg-black flex-shrink-0">` : `<div class="w-20 aspect-video bg-black flex items-center justify-center flex-shrink-0 text-neutral-500"><i data-lucide="${podcast ? "headphones" : "play"}" width="14" height="14"></i></div>`}
      <div class="min-w-0 flex-1">
        <p class="text-[10px] font-bold uppercase tracking-wider text-neutral-400">${esc(episodeLabel(ep))}</p>
        <p class="text-xs font-bold text-white line-clamp-2 group-hover:underline underline-offset-4 mt-0.5">${esc(episodeTitle(ep))}</p>
      </div>
    `;
    list.appendChild(a);
  });
  upnext.classList.remove("hidden");
}

function renderEpisodesBySeason(episodes, currentShow, broadcaster, podcast) {
  const section = document.getElementById("episodes-section");
  const tabs = document.getElementById("season-tabs");
  const grid = document.getElementById("episodes-grid");
  if (!section || !tabs || !grid || episodes.length < 2) { if (section) section.classList.add("hidden"); return; }

  const col = getChannelColor(broadcaster ? broadcaster.nom : "", broadcaster ? broadcaster.role : "");
  const seasonsMap = new Map();
  episodes.forEach(ep => {
    const s = numOr(ep.saison, 1);
    if (!seasonsMap.has(s)) seasonsMap.set(s, []);
    seasonsMap.get(s).push(ep);
  });
  const seasonNums = Array.from(seasonsMap.keys()).sort((a, b) => a - b);
  let activeSeason = numOr(currentShow.saison, seasonNums[0]);

  function drawSeason(sNum) {
    activeSeason = sNum;
    Array.from(tabs.children).forEach(btn => {
      const isAct = Number(btn.dataset.season) === sNum;
      btn.setAttribute("aria-selected", isAct ? "true" : "false");
      btn.className = `pb-4 text-xs font-bold uppercase tracking-wider border-b-4 transition-colors whitespace-nowrap ${isAct ? "border-black text-black" : "border-transparent text-[#525252] hover:text-black"}`;
    });
    grid.innerHTML = "";
    (seasonsMap.get(sNum) || []).forEach(ep => {
      const isCurrent = String(ep.id) === String(currentShow.id);
      const card = document.createElement("article");
      card.className = `zapping-show-card${isCurrent ? " ring-2 ring-black" : ""}`;
      card.style.setProperty("--channel-color", col);
      card.innerHTML = `
        ${isFilled(ep.image) && isSafeHttpUrl(ep.image) ? `<a href="watch.html?id=${encodeURIComponent(ep.id)}" class="zapping-show-thumb"><img src="${esc(ep.image)}" alt="${esc(episodeTitle(ep))}" loading="lazy"><span class="zapping-show-play-tag" aria-hidden="true"><i data-lucide="${podcast ? "headphones" : "play"}" width="15" height="15"></i></span></a>` : ""}
        <div class="p-4 flex flex-col gap-1">
          <p class="text-[11px] font-bold uppercase tracking-wider text-[#525252]">${esc(episodeLabel(ep))}${isCurrent ? " · Lecture en cours" : ""}</p>
          <h3 class="zapping-show-title text-base font-bold text-black leading-snug"><a href="watch.html?id=${encodeURIComponent(ep.id)}">${esc(episodeTitle(ep))}</a></h3>
        </div>
      `;
      grid.appendChild(card);
    });
    refreshIcons();
  }

  tabs.innerHTML = "";
  seasonNums.forEach(sNum => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.role = "tab";
    btn.dataset.season = String(sNum);
    btn.textContent = `Saison ${sNum}`;
    btn.addEventListener("click", () => drawSeason(sNum));
    tabs.appendChild(btn);
  });
  drawSeason(activeSeason);
}

function renderChannelShows(broadcaster, shows, diffusions, currentShow) {
  const section = document.getElementById("channel-shows-section");
  const grid = document.getElementById("channel-shows-grid");
  const titleSpan = document.querySelector("#channel-shows-title span span");
  if (!section || !grid || !broadcaster) { if (section) section.classList.add("hidden"); return; }
  if (titleSpan) titleSpan.textContent = `Autres programmes sur ${broadcaster.nom}`;

  const chShows = shows.filter(s => String(s.diffusion_id ?? "").trim() === String(broadcaster.id).trim());
  const unique = buildUniqueSeriesList(chShows)
    .filter(s => !currentShow || seriesKey(s) !== seriesKey(currentShow))
    .map(s => ({ ...s, image: s.poster || s.image }));
  if (!unique.length) { section.classList.add("hidden"); return; }

  const col = getChannelColor(broadcaster.nom, broadcaster.role);
  grid.innerHTML = "";
  unique.slice(0, 6).forEach(show => {
    const card = document.createElement("article");
    card.className = "zapping-show-card zapping-show-card--on-white";
    card.style.setProperty("--channel-color", col);
    const hasImg = isFilled(show.image) && isSafeHttpUrl(show.image);
    const studioName = isFilled(show.production) ? String(show.production).trim() : "";
    card.innerHTML = `
      ${hasImg ? `<a href="watch.html?id=${encodeURIComponent(show.id)}" class="zapping-show-thumb"><img src="${esc(show.image)}" alt="${esc(show.nom)}" loading="lazy"><span class="zapping-show-play-tag" aria-hidden="true"><i data-lucide="play" width="15" height="15"></i></span></a>` : ""}
      <div class="p-5 flex flex-col flex-1 gap-1.5">
        <h3 class="zapping-show-title text-lg font-bold text-black leading-snug"><a href="watch.html?id=${encodeURIComponent(show.id)}">${esc(show.nom)}</a></h3>
        <p class="text-sm text-[#262626]">${esc(studioName ? `${broadcaster.nom} - ${studioName}` : broadcaster.nom)}</p>
        <p class="text-xs text-[#525252] line-clamp-2 mt-1">${esc(show.description || "Aucune description disponible.")}</p>
      </div>
    `;
    grid.appendChild(card);
  });
}
