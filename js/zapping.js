/* ==========================================================================
   ZAPPING BY FURNALITY — Script principal (v26)
   - Images 1 & 3 (À la une & Chaînes) : cartes blanches, bandeau couleur en haut,
     logo entier (channel.logo), PAS de badge Bonus/Direct/Hors antenne.
     Si hors antenne : carte grise et non cliquable.
   - Images 2, 4 & 5 (Watch, Catalogue rails, Infos chaîne) : icône (icns_url)
     sur fond de couleur de la chaîne.
   - Radios et ARCHIVE / ARCHIVED masqués.
   - Filtre catalogue : uniquement TRUE et BONUS.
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
const SERIES_VIEW = true;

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

let allDiffusions = [];
let allShows = [];
let catalogFilterState = { query: "", channelId: "ALL" };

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

function getChannelLogo(channel) {
  if (!channel) return "";
  return isFilled(channel.logo) && isSafeHttpUrl(channel.logo) ? String(channel.logo).trim() : "";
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

function isBonusChannel(channel) {
  return normalizeStatus(channel) === "BONUS";
}

function isLivePlayable(channel) {
  if (!channel || isArchivedChannel(channel) || isRadioChannel(channel)) return false;
  const s = normalizeStatus(channel);
  return (s === "TRUE" || s === "BONUS") && !isUnavailableLiveStatus(channel) && isFilled(channel.stream_url) && isSafeHttpUrl(channel.stream_url);
}

function filterVisibleDiffusions(diffusions) {
  return (Array.isArray(diffusions) ? diffusions : []).filter(d => !isArchivedChannel(d) && !isRadioChannel(d));
}

function filterVisibleShows(shows, rawDiffusions) {
  const hiddenIds = new Set(
    (Array.isArray(rawDiffusions) ? rawDiffusions : [])
      .filter(d => isArchivedChannel(d) || isRadioChannel(d))
      .map(d => String(d.id).trim())
  );
  return (Array.isArray(shows) ? shows : []).filter(show => {
    if (isArchivedStatus(normalizeStatus(show))) return false;
    return !hiddenIds.has(String(show.diffusion_id ?? "").trim());
  });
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
  const statsMap = new Map();

  shows.forEach(show => {
    const key = seriesKey(show);
    if (!statsMap.has(key)) statsMap.set(key, { count: 0, seasons: new Set() });
    const st = statsMap.get(key);
    st.count += 1;
    st.seasons.add(numOr(show.saison, 1));

    const existing = uniqueMap.get(key);
    if (!existing || compareShowOrder(show, existing) < 0) uniqueMap.set(key, show);
  });

  return { list: Array.from(uniqueMap.values()), statsMap };
}

function readHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch (e) {
    return [];
  }
}

function refreshIcons() {
  if (typeof lucide !== "undefined") lucide.createIcons();
}

function bindImageFallback(imgEl, fallbackText, textColor = "#000000") {
  if (!imgEl) return;
  imgEl.addEventListener("error", () => {
    const span = document.createElement("span");
    span.className = "text-xs font-bold uppercase tracking-wider text-center leading-snug";
    span.style.color = textColor;
    span.textContent = fallbackText || "Chaîne";
    if (imgEl.parentNode) imgEl.parentNode.replaceChild(span, imgEl);
  }, { once: true });
}

function initObcFallback() {
  const img = document.getElementById("obc-logo-img");
  const fb = document.getElementById("obc-logo-fallback");
  if (!img || !fb) return;
  img.addEventListener("error", () => {
    img.classList.add("hidden");
    fb.classList.remove("hidden");
  }, { once: true });
}

function normalizeMediaUrl(rawUrl, options = {}) {
  const autoplay = Boolean(options.autoplay);
  const url = String(rawUrl || "").trim();
  if (!isSafeHttpUrl(url)) return null;
  const autoParam = autoplay ? "autoplay=1&" : "";

  if (url.includes("youtube.com/watch?v=")) {
    const id = url.split("v=")[1].split("&")[0];
    return { type: "iframe", src: `https://www.youtube.com/embed/${encodeURIComponent(id)}?${autoParam}rel=0` };
  }
  if (url.includes("youtube.com/live/")) {
    const id = url.split("youtube.com/live/")[1].split(/[?&/]/)[0];
    return { type: "iframe", src: `https://www.youtube.com/embed/${encodeURIComponent(id)}?${autoParam}rel=0` };
  }
  if (url.includes("youtu.be/")) {
    const id = url.split("youtu.be/")[1].split(/[?&/]/)[0];
    return { type: "iframe", src: `https://www.youtube.com/embed/${encodeURIComponent(id)}?${autoParam}rel=0` };
  }
  if (url.includes("youtube.com/embed/")) return { type: "iframe", src: url };

  const twitchMatch = url.match(/twitch\.tv\/([A-Za-z0-9_]+)/);
  if (twitchMatch && !url.includes("player.twitch.tv")) {
    const host = window.location.hostname || "furnality.pages.dev";
    return {
      type: "iframe",
      src: `https://player.twitch.tv/?channel=${encodeURIComponent(twitchMatch[1])}&parent=${encodeURIComponent(host)}&autoplay=${autoplay ? "true" : "false"}`
    };
  }

  if (/\.m3u8(\?.*)?(#.*)?$/i.test(url)) return { type: "hls", src: url };
  if (/\.(mp4|webm|ogg)(\?.*)?(#.*)?$/i.test(url)) return { type: "video", src: url };
  return { type: "iframe", src: url };
}

function attachHlsStream(mediaEl, streamUrl, autoPlay = false) {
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

function createShowCardElement(show, diffusions, onWhiteSurface = false) {
  const broadcaster = findBroadcaster(diffusions, show);
  const channelName = broadcaster ? String(broadcaster.nom).trim() : "Zapping";
  const colorValue = getChannelColor(channelName, broadcaster ? broadcaster.role : "");
  const podcast = isPodcastShow(show, broadcaster);
  const studioName = isFilled(show.production) ? String(show.production).trim() : "";
  const channelAndStudio = studioName ? `${channelName} - ${studioName}` : channelName;

  const card = document.createElement("article");
  card.className = `zapping-show-card${onWhiteSurface ? " zapping-show-card--on-white" : ""}`;
  card.style.setProperty("--channel-color", colorValue);

  const hasImg = isFilled(show.image) && isSafeHttpUrl(show.image);
  card.innerHTML = `
    ${hasImg ? `
      <a href="watch.html?id=${encodeURIComponent(show.id)}" class="zapping-show-thumb">
        <img src="${esc(show.image)}" alt="${esc(show.nom)}" loading="lazy">
        <span class="zapping-show-play-tag" aria-hidden="true">
          <i data-lucide="${podcast ? "headphones" : "play"}" width="15" height="15"></i>
        </span>
      </a>
    ` : ""}
    <div class="p-5 flex flex-col flex-1 gap-1.5">
      <h3 class="zapping-show-title text-lg sm:text-xl font-bold text-black leading-snug">
        <a href="watch.html?id=${encodeURIComponent(show.id)}">${esc(show.nom)}</a>
      </h3>
      <p class="text-sm font-normal text-[#262626] leading-snug">${esc(channelAndStudio)}</p>
      <p class="text-xs font-normal text-[#525252] leading-relaxed line-clamp-3 mt-1">
        ${esc(show.description || "Aucune description disponible.")}
      </p>
    </div>
  `;
  return card;
}

/* Carte blanche avec bandeau couleur en haut et LOGO ENTIER (Image 1) */
function createCompactChannelCard(channel, href, playable = true) {
  const col = getChannelColor(channel.nom, channel.role);
  const logoUrl = getChannelLogo(channel);

  const el = document.createElement("a");
  el.href = href;
  el.className = `zapping-channel-card bg-white${playable ? "" : " zapping-channel-card--offline"}`;
  el.style.setProperty("--channel-color", playable ? col : "#a3a3a3");
  el.style.backgroundColor = playable ? "#ffffff" : "#e5e5e5";
  el.style.borderTopColor = playable ? col : "#a3a3a3";
  el.title = playable ? channel.nom : `${channel.nom} — non disponible`;

  if (logoUrl) {
    const img = document.createElement("img");
    img.src = logoUrl;
    img.alt = channel.nom;
    img.loading = "lazy";
    img.className = "max-h-12 max-w-[140px] object-contain";
    bindImageFallback(img, channel.nom, "#000000");
    el.appendChild(img);
  } else {
    const span = document.createElement("span");
    span.className = "text-xs font-bold uppercase tracking-wider text-center text-black";
    span.textContent = channel.nom;
    el.appendChild(span);
  }

  return el;
}

function renderApiErrorBox(containerId, message, dark = false) {
  const container = document.getElementById(containerId);
  if (!container) return;
  container.innerHTML = `
    <div class="col-span-full w-full zapping-state-box${dark ? " zapping-state-box--dark" : ""}">
      <p class="text-sm font-bold">${esc(message)}</p>
      <p class="text-xs mt-1.5 ${dark ? "text-neutral-400" : "text-[#525252]"}">
        Vérifiez votre connexion puis rechargez la page.
      </p>
    </div>
  `;
}

document.addEventListener("DOMContentLoaded", () => {
  initObcFallback();
  const page = document.body.dataset.zappingPage || "home";
  initZappingApp(page);
});

async function initZappingApp(page) {
  try {
    const workerUrl = typeof CLOUDFLARE_WORKER_URL !== "undefined" ? CLOUDFLARE_WORKER_URL : DEFAULT_WORKER_URL;
    const { rawChannels: rawDiffusions, rawShows } = await loadZappingData(workerUrl);

    allDiffusions = filterVisibleDiffusions(rawDiffusions);
    allShows = filterVisibleShows(rawShows, rawDiffusions);

    if (page === "home") {
      renderHeroFeatured(allShows, allDiffusions);
      renderContinueWatching(allShows, allDiffusions);
      renderHomeChannels(allDiffusions);
      renderHomeSelection(allShows, allDiffusions);
    } else if (page === "channels") {
      const channelId = new URLSearchParams(window.location.search).get("id");
      if (channelId) renderChannelDetailPage(channelId, rawDiffusions, allDiffusions, allShows);
      else renderChannelsDirectory(allDiffusions, allShows);
    } else if (page === "catalog") {
      initCatalogPage(allDiffusions, allShows);
    }

    refreshIcons();
  } catch (err) {
    console.error("Erreur d'initialisation Zapping :", err);
    handleGlobalError(page);
  }
}

function handleGlobalError(page) {
  const msg = "Impossible de joindre les serveurs Zapping pour le moment.";
  if (page === "home") {
    renderApiErrorBox("featured-slider", msg, true);
    renderApiErrorBox("home-tv-grid", msg, false);
    renderApiErrorBox("home-selection-grid", msg, false);
  } else if (page === "channels") {
    renderApiErrorBox("channels-tv-grid", msg, false);
  } else if (page === "catalog") {
    renderApiErrorBox("recommendations-grid", msg, false);
    renderApiErrorBox("channel-rails-container", msg, false);
    renderApiErrorBox("shows-grid", msg, false);
  }
  refreshIcons();
}

function getRecommendedShows(shows, count = 6) {
  const { list: unique } = buildUniqueSeriesList(shows);
  const featured = unique.filter(s => String(s.is_featured || "").trim().toUpperCase() === "TRUE");
  const pool = [...featured];
  const usedKeys = new Set(pool.map(s => seriesKey(s)));
  for (const show of unique) {
    if (pool.length >= count) break;
    const key = seriesKey(show);
    if (!usedKeys.has(key)) {
      usedKeys.add(key);
      pool.push(show);
    }
  }
  return pool.slice(0, count);
}

function renderHeroFeatured(shows, diffusions) {
  const slider = document.getElementById("featured-slider");
  const controls = document.getElementById("featured-controls");
  const dotsWrap = document.getElementById("featured-dots");
  const counterEl = document.getElementById("featured-counter");
  const secondaryStrip = document.getElementById("featured-secondary-strip");
  if (!slider) return;

  const { list: uniqueShows } = buildUniqueSeriesList(shows);
  const featuredList = uniqueShows.filter(s => String(s.is_featured || "").trim().toUpperCase() === "TRUE");
  const items = featuredList.length > 0 ? featuredList : uniqueShows.slice(0, 5);

  slider.innerHTML = "";
  if (dotsWrap) dotsWrap.innerHTML = "";
  if (secondaryStrip) secondaryStrip.innerHTML = "";

  if (!items.length) {
    slider.innerHTML = `<div class="w-full zapping-state-box zapping-state-box--dark"><p class="text-sm font-bold">Aucun programme à la une actuellement.</p></div>`;
    return;
  }

  items.forEach((show, index) => {
    const broadcaster = findBroadcaster(diffusions, show);
    const channelName = broadcaster ? broadcaster.nom : "Zapping";
    const channelColor = getChannelColor(channelName, broadcaster ? broadcaster.role : "");
    const badgeFg = getReadableTextColor(channelColor);
    const podcast = isPodcastShow(show, broadcaster);

    const slide = document.createElement("article");
    slide.className = "zapping-hero-slide";
    slide.style.setProperty("--slide-color", channelColor);

    const hasImg = isFilled(show.image) && isSafeHttpUrl(show.image);
    const iconUrl = getChannelIcon(broadcaster);

    slide.innerHTML = `
      <div class="lg:col-span-5 p-6 sm:p-8 lg:p-10 flex flex-col justify-between gap-6 order-2 lg:order-1">
        <div class="space-y-4">
          <div class="flex flex-wrap items-center gap-2">
            ${iconUrl ? `
              <span class="inline-flex items-center gap-2.5">
                <span class="inline-flex items-center justify-center w-8 h-8 p-1.5 flex-shrink-0" style="background-color:${channelColor};">
                  <img src="${esc(iconUrl)}" alt="${esc(channelName)}" class="w-full h-full object-contain">
                </span>
                <span class="text-xs font-bold uppercase tracking-wider text-neutral-300">${esc(channelName)}</span>
              </span>
            ` : `
              <span class="px-2.5 py-1 text-xs font-bold uppercase tracking-wider" style="background-color:${channelColor}; color:${badgeFg};">
                ${esc(channelName)}
              </span>
            `}
          </div>
          <h2 class="text-2xl sm:text-3xl lg:text-4xl font-bold text-white leading-tight">${esc(show.nom)}</h2>
          <p class="text-sm sm:text-base text-neutral-300 leading-relaxed line-clamp-3">
            ${esc(show.description || "Découvrez ce programme en accès libre et sans publicité sur Zapping.")}
          </p>
        </div>
        <div class="flex flex-wrap items-center gap-3 pt-2">
          <a href="watch.html?id=${encodeURIComponent(show.id)}" class="inline-flex items-center gap-2.5 bg-white text-black hover:bg-[#c8102e] hover:text-white text-xs font-bold uppercase tracking-wider px-5 py-3.5 transition-colors">
            <i data-lucide="${podcast ? "headphones" : "play"}" width="15" height="15"></i>
            <span>${podcast ? "Écouter" : "Regarder"}</span>
          </a>
          ${broadcaster ? `
            <a href="chaines.html?id=${encodeURIComponent(broadcaster.id)}" class="watch-zapping-btn text-xs py-3.5 px-4">
              <span>Voir la chaîne</span>
            </a>
          ` : ""}
        </div>
      </div>
      <a href="watch.html?id=${encodeURIComponent(show.id)}" class="lg:col-span-7 zapping-hero-media order-1 lg:order-2 block" aria-label="${esc(show.nom)}">
        ${hasImg
          ? `<img src="${esc(show.image)}" alt="${esc(show.nom)}" loading="${index === 0 ? "eager" : "lazy"}">`
          : `<div class="w-full h-full flex items-center justify-center text-neutral-500"><i data-lucide="tv" width="44" height="44"></i></div>`
        }
      </a>
    `;
    slider.appendChild(slide);

    if (dotsWrap && items.length > 1) {
      const dot = document.createElement("button");
      dot.type = "button";
      dot.setAttribute("aria-label", `Afficher le programme ${index + 1}`);
      dot.className = `h-1.5 transition-all ${index === 0 ? "w-8 bg-white" : "w-4 bg-[#525252] hover:bg-neutral-300"}`;
      dot.addEventListener("click", () => goToSlide(index));
      dotsWrap.appendChild(dot);
    }
  });

  if (secondaryStrip && uniqueShows.length > 1) {
    const heroKey0 = seriesKey(items[0]);
    const pickPool = [
      ...items.slice(1),
      ...uniqueShows.filter(s => seriesKey(s) !== heroKey0 && !items.slice(1).some(it => seriesKey(it) === seriesKey(s)))
    ].slice(0, 3);

    if (pickPool.length > 0) {
      pickPool.forEach(item => {
        const b = findBroadcaster(diffusions, item);
        const col = getChannelColor(b ? b.nom : "", b ? b.role : "");
        const card = document.createElement("a");
        card.href = `watch.html?id=${encodeURIComponent(item.id)}`;
        card.className = "flex items-center gap-3.5 bg-[#141414] hover:bg-[#1f1f1f] border-l-4 p-3 transition-colors group";
        card.style.borderLeftColor = col;
        const thumbHtml = isFilled(item.image) && isSafeHttpUrl(item.image)
          ? `<img src="${esc(item.image)}" alt="" loading="lazy" class="w-24 aspect-video object-cover flex-shrink-0 bg-black">`
          : `<div class="w-24 aspect-video flex-shrink-0 bg-black flex items-center justify-center text-neutral-500"><i data-lucide="play" width="14" height="14"></i></div>`;
        card.innerHTML = `
          ${thumbHtml}
          <div class="min-w-0">
            <p class="text-[11px] font-bold uppercase tracking-wider text-neutral-400 truncate">${esc(b ? b.nom : "Zapping")}</p>
            <p class="text-sm font-bold text-white leading-snug line-clamp-2 group-hover:underline underline-offset-4 mt-0.5">${esc(item.nom)}</p>
          </div>
        `;
        secondaryStrip.appendChild(card);
      });
      secondaryStrip.classList.remove("hidden");
      secondaryStrip.classList.add("grid");
    }
  }

  let currentIndex = 0;
  function updateIndicators(idx) {
    currentIndex = idx;
    if (counterEl) counterEl.textContent = `${idx + 1} / ${items.length}`;
    if (dotsWrap) {
      Array.from(dotsWrap.children).forEach((btn, i) => {
        btn.className = `h-1.5 transition-all ${i === idx ? "w-8 bg-white" : "w-4 bg-[#525252] hover:bg-neutral-300"}`;
      });
    }
  }
  function goToSlide(idx) {
    const target = ((idx % items.length) + items.length) % items.length;
    slider.scrollTo({ left: target * (slider.clientWidth + 24), behavior: "smooth" });
    updateIndicators(target);
  }
  if (controls && items.length > 1) {
    controls.classList.remove("hidden");
    controls.classList.add("flex");
    const prevBtn = document.getElementById("slider-prev");
    const nextBtn = document.getElementById("slider-next");
    if (prevBtn) prevBtn.addEventListener("click", () => goToSlide(currentIndex - 1));
    if (nextBtn) nextBtn.addEventListener("click", () => goToSlide(currentIndex + 1));
    let scrollTimer;
    slider.addEventListener("scroll", () => {
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => {
        const w = slider.clientWidth + 24;
        if (w > 0) updateIndicators(Math.max(0, Math.min(items.length - 1, Math.round(slider.scrollLeft / w))));
      }, 60);
    }, { passive: true });
  }
}

function renderContinueWatching(shows, diffusions) {
  const section = document.getElementById("continue-watching");
  const grid = document.getElementById("continue-grid");
  const clearBtn = document.getElementById("clear-history-btn");
  const subnavLink = document.getElementById("subnav-continue");
  if (!section || !grid) return;

  const matched = readHistory().map(id => shows.find(s => String(s.id) === String(id))).filter(Boolean).slice(0, 6);
  if (!matched.length) return;

  grid.innerHTML = "";
  matched.forEach(show => grid.appendChild(createShowCardElement(show, diffusions, true)));
  section.classList.remove("hidden");
  if (subnavLink) subnavLink.classList.remove("hidden");

  if (clearBtn) {
    clearBtn.addEventListener("click", () => {
      try { localStorage.removeItem(HISTORY_STORAGE_KEY); } catch (e) {}
      section.classList.add("hidden");
      if (subnavLink) subnavLink.classList.add("hidden");
    });
  }
}

function renderHomeChannels(diffusions) {
  const tvGrid = document.getElementById("home-tv-grid");
  const radioGrid = document.getElementById("home-radio-grid");
  const bonusWrap = document.getElementById("home-bonus-wrap");
  const bonusGrid = document.getElementById("home-bonus-grid");
  if (!tvGrid) return;

  tvGrid.innerHTML = "";
  if (radioGrid) radioGrid.innerHTML = "";
  if (bonusGrid) bonusGrid.innerHTML = "";

  const tvChannels = [];
  const bonusChannels = [];
  diffusions.forEach(ch => (isBonusChannel(ch) ? bonusChannels : tvChannels).push(ch));

  if (!tvChannels.length) {
    tvGrid.innerHTML = `<p class="col-span-full text-sm text-[#525252]">Aucune chaîne TV disponible.</p>`;
  } else {
    tvChannels.forEach(ch => {
      const live = isLivePlayable(ch);
      const href = live ? `watch.html?live=${encodeURIComponent(ch.id)}` : `chaines.html?id=${encodeURIComponent(ch.id)}`;
      tvGrid.appendChild(createCompactChannelCard(ch, href, live));
    });
  }

  if (bonusWrap && bonusGrid && bonusChannels.length > 0) {
    bonusChannels.forEach(ch => {
      const live = isLivePlayable(ch);
      const href = live ? `watch.html?live=${encodeURIComponent(ch.id)}` : `chaines.html?id=${encodeURIComponent(ch.id)}`;
      bonusGrid.appendChild(createCompactChannelCard(ch, href, live));
    });
    bonusWrap.classList.remove("hidden");
  }
}

function renderHomeSelection(shows, diffusions) {
  const grid = document.getElementById("home-selection-grid");
  if (!grid) return;
  grid.innerHTML = "";
  const picks = getRecommendedShows(shows, 6);
  if (!picks.length) {
    grid.innerHTML = `<p class="col-span-full text-sm text-[#525252]">Aucun programme disponible pour le moment.</p>`;
    return;
  }
  picks.forEach(show => grid.appendChild(createShowCardElement(show, diffusions, true)));
}

function countChannelStats(channelId, shows) {
  const channelShows = shows.filter(s => String(s.diffusion_id ?? "").trim() === String(channelId).trim());
  const { list } = buildUniqueSeriesList(channelShows);
  return { rawShows: channelShows, uniqueSeries: list, seriesCount: list.length, episodeCount: channelShows.length };
}

/* Image 3 : carte blanche, bandeau couleur en haut, logo entier, grise & non cliquable si hors antenne */
function createDirectoryChannelCard(channel, stats) {
  const playable = isLivePlayable(channel);
  const color = playable ? getChannelColor(channel.nom, channel.role) : "#a3a3a3";
  const logoUrl = getChannelLogo(channel);

  const card = document.createElement("a");
  card.href = `chaines.html?id=${encodeURIComponent(channel.id)}`;
  card.className = `zapping-dir-card group${playable ? "" : " opacity-75"}`;
  card.style.setProperty("--channel-color", color);
  card.style.borderTopColor = color;
  card.style.backgroundColor = playable ? "#ffffff" : "#e5e5e5";

  const logoWrap = document.createElement("div");
  logoWrap.className = "zapping-dir-logo";
  logoWrap.style.backgroundColor = playable ? "#ffffff" : "#e5e5e5";
  if (logoUrl) {
    const img = document.createElement("img");
    img.src = logoUrl;
    img.alt = channel.nom;
    img.loading = "lazy";
    img.className = `max-h-12 max-w-[160px] object-contain${playable ? "" : " grayscale"}`;
    bindImageFallback(img, channel.nom, "#000000");
    logoWrap.appendChild(img);
  } else {
    const span = document.createElement("span");
    span.className = "text-sm font-bold uppercase tracking-wider text-black";
    span.textContent = channel.nom;
    logoWrap.appendChild(span);
  }
  card.appendChild(logoWrap);

  const body = document.createElement("div");
  body.className = "p-5 flex flex-col flex-1 gap-3";
  const progLabel = stats.seriesCount > 1 ? `${stats.seriesCount} programmes` : (stats.seriesCount === 1 ? "1 programme" : "Aucun replay");

  body.innerHTML = `
    <h3 class="text-lg font-bold text-black leading-snug group-hover:underline underline-offset-4">${esc(channel.nom)}</h3>
    <p class="text-xs text-[#525252] leading-relaxed line-clamp-2 flex-1">
      ${esc(isFilled(channel.description) ? channel.description : "Accédez à l’antenne et à l’ensemble des programmes de cette chaîne.")}
    </p>
    <div class="pt-3 mt-auto border-t border-[#e2e2e2] flex items-center justify-between text-xs font-bold">
      <span class="text-[#525252]">${esc(progLabel)}</span>
      <span class="text-black group-hover:text-[#c8102e] transition-colors">Découvrir →</span>
    </div>
  `;
  card.appendChild(body);
  return card;
}

function renderChannelsDirectory(diffusions, shows) {
  const listView = document.getElementById("channels-list-view");
  const detailView = document.getElementById("channel-detail-view");
  const errorView = document.getElementById("channel-error-view");
  if (listView) listView.classList.remove("hidden");
  if (detailView) detailView.classList.add("hidden");
  if (errorView) errorView.classList.add("hidden");

  const tvGrid = document.getElementById("channels-tv-grid");
  const bonusSection = document.getElementById("channels-bonus-section");
  const bonusGrid = document.getElementById("channels-bonus-grid");
  const tvCount = document.getElementById("channels-tv-count");
  const bonusCount = document.getElementById("channels-bonus-count");
  const totalBadge = document.getElementById("channels-total-badge");
  if (!tvGrid) return;

  tvGrid.innerHTML = "";
  if (bonusGrid) bonusGrid.innerHTML = "";

  const tvChannels = [];
  const bonusChannels = [];
  diffusions.forEach(ch => (isBonusChannel(ch) ? bonusChannels : tvChannels).push(ch));

  if (totalBadge) totalBadge.textContent = `${diffusions.length} chaîne(s) · TV & Bonus`;
  if (tvCount) tvCount.textContent = `${tvChannels.length} chaîne(s)`;
  if (bonusCount) bonusCount.textContent = `${bonusChannels.length} chaîne(s) bonus`;

  if (!tvChannels.length) {
    tvGrid.innerHTML = `<p class="col-span-full text-sm text-[#525252]">Aucune chaîne TV disponible.</p>`;
  } else {
    tvChannels.forEach(ch => tvGrid.appendChild(createDirectoryChannelCard(ch, countChannelStats(ch.id, shows))));
  }

  if (bonusSection && bonusGrid && bonusChannels.length > 0) {
    bonusChannels.forEach(ch => bonusGrid.appendChild(createDirectoryChannelCard(ch, countChannelStats(ch.id, shows))));
    bonusSection.classList.remove("hidden");
  }
}

function renderChannelDetailError(title, msg) {
  const listView = document.getElementById("channels-list-view");
  const detailView = document.getElementById("channel-detail-view");
  const errorView = document.getElementById("channel-error-view");
  if (listView) listView.classList.add("hidden");
  if (detailView) detailView.classList.add("hidden");
  if (errorView) errorView.classList.remove("hidden");
  const titleEl = document.getElementById("channel-error-title");
  const msgEl = document.getElementById("channel-error-msg");
  if (titleEl) titleEl.textContent = title;
  if (msgEl) msgEl.textContent = msg;
  document.title = `${title} — Zapping | Furnality`;
}

function renderEmbeddedChannelPlayer(channel, color) {
  const container = document.getElementById("channel-detail-player");
  if (!container) return;

  if (!isLivePlayable(channel)) {
    container.innerHTML = `
      <div class="aspect-video w-full bg-[#141414] border border-[#2e2e2e] border-t-4 flex flex-col items-center justify-center gap-3 text-center p-8" style="border-top-color:${color};">
        <i data-lucide="tv" width="36" height="36" class="text-neutral-400"></i>
        <p class="text-sm font-bold text-white">Chaîne non disponible</p>
        <p class="text-xs text-neutral-300 max-w-md">${esc(channel.nom)} n’est pas diffusée en direct pour le moment. Ses programmes restent accessibles ci-dessous.</p>
      </div>
    `;
    return;
  }

  const parsed = normalizeMediaUrl(channel.stream_url, { autoplay: false });
  if (!parsed) return;

  if (parsed.type === "hls" || parsed.type === "video") {
    container.innerHTML = `
      <div class="relative w-full bg-black border border-[#2e2e2e] border-t-4" style="border-top-color:${color};">
        <video id="detail-live-video" controls playsinline class="w-full aspect-video bg-black"></video>
      </div>
    `;
    const videoEl = document.getElementById("detail-live-video");
    if (videoEl) {
      if (parsed.type === "hls") attachHlsStream(videoEl, parsed.src, false);
      else videoEl.src = parsed.src;
    }
    return;
  }

  container.innerHTML = `
    <div class="relative w-full aspect-video overflow-hidden bg-black border border-[#2e2e2e] border-t-4" style="border-top-color:${color};">
      <iframe src="${esc(parsed.src)}" title="${esc(channel.nom)}" class="absolute inset-0 w-full h-full border-0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>
    </div>
  `;
}

function renderChannelDetailPage(channelId, rawDiffusions, visibleDiffusions, shows) {
  const rawMatch = (Array.isArray(rawDiffusions) ? rawDiffusions : []).find(d => String(d.id).trim() === String(channelId).trim());
  if (!rawMatch) return renderChannelDetailError("Chaîne introuvable", "La chaîne demandée n’existe pas.");
  if (isArchivedChannel(rawMatch) || isRadioChannel(rawMatch)) return renderChannelDetailError("Chaîne indisponible", "Cette chaîne n’est plus affichée sur Zapping.");

  const listView = document.getElementById("channels-list-view");
  const detailView = document.getElementById("channel-detail-view");
  const errorView = document.getElementById("channel-error-view");
  if (listView) listView.classList.add("hidden");
  if (errorView) errorView.classList.add("hidden");
  if (detailView) detailView.classList.remove("hidden");

  const color = getChannelColor(rawMatch.nom, rawMatch.role);
  const live = isLivePlayable(rawMatch);
  const stats = countChannelStats(rawMatch.id, shows);
  document.title = `${rawMatch.nom} — Chaînes | Zapping | Furnality`;

  const accentBar = document.getElementById("detail-accent-bar");
  if (accentBar) accentBar.style.backgroundColor = color;

  const badgesEl = document.getElementById("detail-badges");
  if (badgesEl) badgesEl.innerHTML = "";

  /* Image 5 : icône sur fond de couleur */
  const logoWrap = document.getElementById("detail-logo-wrap");
  const logoImg = document.getElementById("detail-logo");
  const iconUrl = getChannelIcon(rawMatch);
  if (iconUrl && logoWrap && logoImg) {
    logoWrap.style.backgroundColor = color;
    logoImg.src = iconUrl;
    logoImg.alt = rawMatch.nom;
    logoWrap.classList.remove("hidden");
  }

  const nameEl = document.getElementById("detail-name");
  if (nameEl) nameEl.textContent = rawMatch.nom;

  const descEl = document.getElementById("detail-description");
  if (descEl) descEl.textContent = isFilled(rawMatch.description) ? rawMatch.description : `Retrouvez les programmes de ${rawMatch.nom} sur Zapping.`;

  const statsEl = document.getElementById("detail-stats");
  if (statsEl) {
    const pText = stats.seriesCount > 1 ? `${stats.seriesCount} programmes` : `${stats.seriesCount} programme`;
    const eText = stats.episodeCount > 1 ? `${stats.episodeCount} épisodes` : `${stats.episodeCount} épisode`;
    statsEl.textContent = stats.episodeCount > stats.seriesCount ? `${pText} · ${eText}` : pText;
  }

  const liveCta = document.getElementById("detail-live-cta");
  if (liveCta && live) {
    liveCta.href = `watch.html?live=${encodeURIComponent(rawMatch.id)}`;
    liveCta.classList.remove("hidden");
    liveCta.classList.add("inline-flex");
  }

  renderEmbeddedChannelPlayer(rawMatch, color);

  const headingSpan = document.querySelector("#detail-programs-heading span span");
  if (headingSpan) headingSpan.textContent = `Programmes sur ${rawMatch.nom}`;

  const grid = document.getElementById("detail-programs-grid");
  const searchInput = document.getElementById("detail-search");

  function drawChannelPrograms(rawQuery) {
    if (!grid) return;
    grid.innerHTML = "";
    const q = String(rawQuery || "").trim().toLowerCase();
    const filtered = stats.uniqueSeries.filter(show => !q || `${show.nom || ""} ${show.description || ""} ${show.production || ""} ${show.episode_name || ""}`.toLowerCase().includes(q));
    if (!filtered.length) {
      grid.innerHTML = `<div class="col-span-full zapping-state-box"><p class="text-sm font-bold text-black">Aucun programme trouvé sur cette chaîne.</p></div>`;
      return;
    }
    filtered.forEach(show => grid.appendChild(createShowCardElement(show, visibleDiffusions, true)));
    refreshIcons();
  }
  drawChannelPrograms("");
  if (searchInput) searchInput.addEventListener("input", e => drawChannelPrograms(e.target.value));

  const othersGrid = document.getElementById("detail-other-channels");
  if (othersGrid) {
    othersGrid.innerHTML = "";
    visibleDiffusions
      .filter(d => String(d.id).trim() !== String(rawMatch.id).trim())
      .forEach(ch => {
        const chLive = isLivePlayable(ch);
        othersGrid.appendChild(createCompactChannelCard(ch, chLive ? `watch.html?live=${encodeURIComponent(ch.id)}` : `chaines.html?id=${encodeURIComponent(ch.id)}`, chLive));
      });
  }
}

function initCatalogPage(diffusions, shows) {
  const { list: uniqueShows } = buildUniqueSeriesList(shows);
  const heroStats = document.getElementById("catalog-hero-stats");
  if (heroStats) heroStats.textContent = `${uniqueShows.length} programme(s) · ${diffusions.length} chaîne(s)`;

  const filterSelect = document.getElementById("shows-channel-filter");
  if (filterSelect) {
    diffusions
      .filter(diff => {
        const s = normalizeStatus(diff);
        return s === "TRUE" || s === "BONUS";
      })
      .forEach(diff => {
        const option = document.createElement("option");
        option.value = String(diff.id);
        option.textContent = diff.nom;
        filterSelect.appendChild(option);
      });
  }

  renderCatalogRecommendations(shows, diffusions);
  renderChannelRails(diffusions, shows);

  const params = new URLSearchParams(window.location.search);
  catalogFilterState.query = params.get("q") || "";
  const initialChannel = params.get("channel");
  if (initialChannel && diffusions.some(d => String(d.id) === String(initialChannel))) {
    catalogFilterState.channelId = String(initialChannel);
  }

  const showsSearch = document.getElementById("shows-search");
  const subnavSearch = document.getElementById("subnav-search");
  const subnavForm = document.getElementById("subnav-search-form");
  const resetBtn = document.getElementById("catalog-reset-btn");

  if (showsSearch) showsSearch.value = catalogFilterState.query;
  if (subnavSearch) subnavSearch.value = catalogFilterState.query;
  if (filterSelect) filterSelect.value = catalogFilterState.channelId;

  function applyAndRenderCatalog() {
    const rawQ = catalogFilterState.query;
    const q = rawQ.trim().toLowerCase();
    const chId = catalogFilterState.channelId;
    const isFiltering = q !== "" || chId !== "ALL";

    const filtered = uniqueShows.filter(show => {
      if (chId !== "ALL" && String(show.diffusion_id).trim() !== String(chId).trim()) return false;
      if (!q) return true;
      const b = findBroadcaster(diffusions, show);
      return `${show.nom || ""} ${show.description || ""} ${show.production || ""} ${show.episode_name || ""} ${b ? b.nom : ""}`.toLowerCase().includes(q);
    });

    const resultsSection = document.getElementById("catalog-results-section");
    const resultsGrid = document.getElementById("catalog-results-grid");
    const resultsCount = document.getElementById("catalog-results-count");
    const resultsHeading = document.getElementById("catalog-results-heading");
    const recoSection = document.getElementById("catalog-recommendations-section");
    const railsSection = document.getElementById("chaines-rails");
    const allGrid = document.getElementById("shows-grid");
    const countLabel = document.getElementById("shows-count-label");

    if (isFiltering) {
      if (resultsSection) resultsSection.classList.remove("hidden");
      if (recoSection) recoSection.classList.add("hidden");
      if (railsSection) railsSection.classList.add("hidden");
      if (resultsHeading) {
        const chObj = diffusions.find(d => String(d.id) === String(chId));
        resultsHeading.textContent = chId !== "ALL"
          ? (q ? `Résultats pour « ${rawQ.trim()} » sur ${chObj ? chObj.nom : "la chaîne"}` : `Programmes sur ${chObj ? chObj.nom : "la chaîne"}`)
          : `Résultats pour « ${rawQ.trim()} »`;
      }
      if (resultsCount) resultsCount.textContent = `${filtered.length} programme${filtered.length > 1 ? "s" : ""}`;
      if (resultsGrid) {
        resultsGrid.innerHTML = filtered.length
          ? ""
          : `<div class="col-span-full zapping-state-box"><p class="text-sm font-bold text-black">Aucun programme ne correspond à votre recherche.</p></div>`;
        filtered.forEach(s => resultsGrid.appendChild(createShowCardElement(s, diffusions, true)));
      }
    } else {
      if (resultsSection) resultsSection.classList.add("hidden");
      if (recoSection) recoSection.classList.remove("hidden");
      if (railsSection) railsSection.classList.remove("hidden");
    }

    if (countLabel) countLabel.textContent = `${filtered.length} programme${filtered.length > 1 ? "s" : ""}`;
    if (allGrid) {
      allGrid.innerHTML = filtered.length
        ? ""
        : `<div class="col-span-full zapping-state-box"><p class="text-sm font-bold text-black">Aucun programme trouvé pour ces critères.</p></div>`;
      filtered.forEach(show => allGrid.appendChild(createShowCardElement(show, diffusions, true)));
    }
    refreshIcons();
  }

  if (showsSearch) showsSearch.addEventListener("input", e => { catalogFilterState.query = e.target.value; if (subnavSearch) subnavSearch.value = e.target.value; applyAndRenderCatalog(); });
  if (subnavSearch) subnavSearch.addEventListener("input", e => { catalogFilterState.query = e.target.value; if (showsSearch) showsSearch.value = e.target.value; applyAndRenderCatalog(); });
  if (subnavForm) subnavForm.addEventListener("submit", e => { e.preventDefault(); catalogFilterState.query = subnavSearch ? subnavSearch.value : ""; if (showsSearch) showsSearch.value = catalogFilterState.query; applyAndRenderCatalog(); });
  if (filterSelect) filterSelect.addEventListener("change", e => { catalogFilterState.channelId = e.target.value; applyAndRenderCatalog(); });
  if (resetBtn) resetBtn.addEventListener("click", () => {
    catalogFilterState = { query: "", channelId: "ALL" };
    if (showsSearch) showsSearch.value = "";
    if (subnavSearch) subnavSearch.value = "";
    if (filterSelect) filterSelect.value = "ALL";
    applyAndRenderCatalog();
  });

  applyAndRenderCatalog();
}

function renderCatalogRecommendations(shows, diffusions) {
  const grid = document.getElementById("recommendations-grid");
  if (!grid) return;
  grid.innerHTML = "";
  const picks = getRecommendedShows(shows, 6);
  if (!picks.length) {
    grid.innerHTML = `<p class="col-span-full text-sm text-[#525252]">Aucune recommandation disponible pour le moment.</p>`;
    return;
  }
  picks.forEach(show => grid.appendChild(createShowCardElement(show, diffusions, true)));
}

/* Image 4 : rails catalogue avec icône sur fond de couleur */
function renderChannelRails(diffusions, shows) {
  const container = document.getElementById("channel-rails-container");
  if (!container) return;
  container.innerHTML = "";
  let renderedCount = 0;

  diffusions.forEach(diff => {
    const channelShows = shows.filter(s => String(s.diffusion_id ?? "").trim() === String(diff.id).trim());
    const { list: unique } = buildUniqueSeriesList(channelShows);
    if (!unique.length) return;

    renderedCount += 1;
    const col = getChannelColor(diff.nom, diff.role);
    const iconUrl = getChannelIcon(diff);

    const block = document.createElement("div");
    block.className = "space-y-4";

    const header = document.createElement("div");
    header.className = "flex items-center justify-between gap-4 pb-3 border-b border-[#e2e2e2]";

    const left = document.createElement("div");
    left.className = "flex flex-wrap items-center gap-3 min-w-0";

    const iconWrap = document.createElement("span");
    iconWrap.className = "w-8 h-8 p-1.5 flex items-center justify-center flex-shrink-0";
    iconWrap.style.backgroundColor = col;
    if (iconUrl) {
      const iconImg = document.createElement("img");
      iconImg.src = iconUrl;
      iconImg.alt = diff.nom;
      iconImg.loading = "lazy";
      iconImg.className = "w-full h-full object-contain";
      bindImageFallback(iconImg, diff.nom, getReadableTextColor(col));
      iconWrap.appendChild(iconImg);
    } else {
      iconWrap.textContent = (diff.nom || "?").charAt(0).toUpperCase();
      iconWrap.className += " text-xs font-bold";
      iconWrap.style.color = getReadableTextColor(col);
    }
    left.appendChild(iconWrap);

    const titleEl = document.createElement("h3");
    titleEl.className = "text-lg sm:text-xl font-bold text-black truncate";
    titleEl.textContent = diff.nom;
    left.appendChild(titleEl);

    const right = document.createElement("div");
    right.className = "flex items-center gap-2 flex-shrink-0";
    right.innerHTML = `
      <a href="chaines.html?id=${encodeURIComponent(diff.id)}" class="text-xs font-bold uppercase tracking-wider text-black hover:text-[#c8102e] hover:underline underline-offset-4 mr-2 whitespace-nowrap">
        Voir la chaîne →
      </a>
      <button type="button" data-rail-prev class="hidden sm:inline-flex h-8 w-8 items-center justify-center bg-white border border-[#d8d8d8] hover:border-black transition-colors" aria-label="Faire défiler vers la gauche">
        <i data-lucide="chevron-left" width="15" height="15"></i>
      </button>
      <button type="button" data-rail-next class="hidden sm:inline-flex h-8 w-8 items-center justify-center bg-white border border-[#d8d8d8] hover:border-black transition-colors" aria-label="Faire défiler vers la droite">
        <i data-lucide="chevron-right" width="15" height="15"></i>
      </button>
    `;

    header.appendChild(left);
    header.appendChild(right);

    const track = document.createElement("div");
    track.className = "zapping-rail-track pb-2";
    unique.forEach(show => {
      const item = document.createElement("div");
      item.className = "zapping-rail-item";
      item.appendChild(createShowCardElement(show, diffusions, false));
      track.appendChild(item);
    });

    block.appendChild(header);
    block.appendChild(track);
    container.appendChild(block);

    const prevBtn = block.querySelector("[data-rail-prev]");
    const nextBtn = block.querySelector("[data-rail-next]");
    if (prevBtn) prevBtn.addEventListener("click", () => track.scrollBy({ left: -340, behavior: "smooth" }));
    if (nextBtn) nextBtn.addEventListener("click", () => track.scrollBy({ left: 340, behavior: "smooth" }));
  });

  if (!renderedCount) container.innerHTML = `<p class="text-sm text-[#525252]">Aucune chaîne ne dispose encore de programmes à la demande.</p>`;
}
