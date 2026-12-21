/* ==========================================================================
   ZAPPING BY FURNALITY — Lecteur Watch (v10)
   Modes supportés :
     - ?live=auto (ou sans paramètre) : lance la 1re antenne active en direct
     - ?live=<diffusion_id>           : direct de la chaîne demandée
     - ?id=<show_id>                  : replay vidéo / podcast audio
   Règles métier :
     - Chaînes ARCHIVE / ARCHIVED masquées / bloquées
     - Chaînes BONUS affichées (jouables en direct si stream_url renseigné)
     - Radio toujours en Violet Indigo (#5a189a / --rdo-indigo)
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
  "CANAL 7": "--c7-primary",
  "CANAL 8": "--c8-primary",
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

function getRadioColor() {
  const fromCss = getComputedStyle(document.documentElement).getPropertyValue("--rdo-indigo").trim();
  return fromCss || "#5a189a";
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
  if (String(role).trim().toUpperCase() === "RDO" || isRadioName(name)) {
    return getRadioColor();
  }
  if (!name) return "#000000";
  const lower = String(name).trim().toLowerCase();
  const key = Object.keys(CHANNEL_COLOR_VARS).find(k => lower.startsWith(k.toLowerCase()));
  if (!key) return "#000000";
  const varName = CHANNEL_COLOR_VARS[key];
  const fromCss = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
  return fromCss || CHANNEL_COLOR_FALLBACKS[varName] || "#000000";
}

function getReadableTextColor(hexColor) {
  if (!hexColor || typeof hexColor !== "string") return "#ffffff";
  const cleaned = hexColor.trim().replace("#", "");
  let full = cleaned;
  if (cleaned.length === 3) {
    full = cleaned.split("").map(c => c + c).join("");
  }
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
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isFilled(value) {
  return (
    value !== null &&
    value !== undefined &&
    String(value).trim() !== "" &&
    String(value).trim().toUpperCase() !== "NULL"
  );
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
  if (!channel || isArchivedChannel(channel)) return false;
  const s = normalizeStatus(channel);
  return (s === "TRUE" || s === "BONUS") && isFilled(channel.stream_url) && isSafeHttpUrl(channel.stream_url);
}

function findBroadcaster(diffusions, show) {
  const wanted = String(show.diffusion_id ?? "").trim();
  return diffusions.find(d => String(d.id).trim() === wanted);
}

function seriesKey(show) {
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
    if (!existing || compareShowOrder(show, existing) < 0) {
      uniqueMap.set(key, show);
    }
  });
  return Array.from(uniqueMap.values());
}

function pad2(n) {
  return String(n).padStart(2, "0");
}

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
  if (active) {
    link.classList.add("active");
    link.setAttribute("aria-current", "page");
  } else {
    link.classList.remove("active");
    link.removeAttribute("aria-current");
  }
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
  if (url.includes("youtube.com/embed/")) {
    return { type: "iframe", src: url };
  }

  const twitchMatch = url.match(/twitch\.tv\/([A-Za-z0-9_]+)/);
  if (twitchMatch && !url.includes("player.twitch.tv")) {
    const host = window.location.hostname || "furnality.pages.dev";
    return {
      type: "iframe",
      src: `https://player.twitch.tv/?channel=${encodeURIComponent(twitchMatch[1])}&parent=${encodeURIComponent(host)}&autoplay=${autoplay ? "true" : "false"}`
    };
  }

  if (/\.m3u8(\?.*)?(#.*)?$/i.test(url)) {
    return { type: "hls", src: url };
  }

  if (/\.(mp4|webm|ogg)(\?.*)?(#.*)?$/i.test(url)) {
    return { type: "video", src: url };
  }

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
      if (autoPlay) {
        hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
          mediaEl.play().catch(() => {});
        });
      }
    } else {
      mediaEl.src = streamUrl;
    }
  };

  if (window.Hls) {
    startHls();
  } else {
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
      try {
        await navigator.clipboard.writeText(url);
        copied = true;
      } catch (e) {}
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

// ============================================================================
// INITIALISATION
// ============================================================================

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

    const [resDiff, resShows] = await Promise.all([
      fetch(`${workerUrl}/api/diffusions`),
      fetch(`${workerUrl}/api/shows`)
    ]);

    if (!resDiff.ok || !resShows.ok) {
      throw new Error("Erreur de communication avec le serveur.");
    }

    const rawDiffusions = await resDiff.json();
    const rawShows = await resShows.json();

    const archivedIds = new Set(
      rawDiffusions.filter(d => isArchivedChannel(d)).map(d => String(d.id).trim())
    );
    const diffusions = rawDiffusions.filter(d => !isArchivedChannel(d));
    const shows = rawShows.filter(s =>
      !isArchivedStatus(normalizeStatus(s)) && !archivedIds.has(String(s.diffusion_id ?? "").trim())
    );

    // --- MODE DIRECT (?live=auto, sans paramètre, ou ?live=<diffusion_id>) ---
    if (isLiveMode) {
      let liveChannel = null;

      if (!rawLiveParam || rawLiveParam.trim().toLowerCase() === "auto") {
        const activeChannels = diffusions.filter(d => isLivePlayable(d));
        liveChannel =
          activeChannels.find(d => !isRadioChannel(d) && !isBonusChannel(d)) ||
          activeChannels.find(d => isRadioChannel(d) && !isBonusChannel(d)) ||
          activeChannels[0] ||
          null;

        if (!liveChannel) {
          renderNoLiveState(diffusions);
          refreshIcons();
          return;
        }

        try {
          window.history.replaceState(null, "", `watch.html?live=${encodeURIComponent(liveChannel.id)}`);
        } catch (e) {}
      } else {
        const rawMatch = rawDiffusions.find(d => String(d.id).trim() === String(rawLiveParam).trim());
        if (!rawMatch) {
          renderError("La chaîne demandée est introuvable.");
          return;
        }
        if (isArchivedChannel(rawMatch)) {
          renderError("Cette chaîne est archivée et n’est plus diffusée sur Zapping.");
          return;
        }
        liveChannel = rawMatch;
      }

      const channelColor = getChannelColor(liveChannel.nom, liveChannel.role);
      const main = document.getElementById("main-content");
      if (main) main.style.setProperty("--channel-color", channelColor);

      const isActive = isLivePlayable(liveChannel);

      renderLiveMetadata(liveChannel, channelColor, isActive);
      renderLivePlayer(liveChannel, isActive);

      const episodesSection = document.getElementById("episodes-section");
      if (episodesSection) episodesSection.style.display = "none";

      renderOtherLiveChannels(liveChannel, diffusions);
      renderLiveChannelCatalog(liveChannel, shows);

      refreshIcons();
      return;
    }

    // --- MODE REPLAY / PODCAST (?id=<show_id>) ---
    const currentShow = shows.find(s => String(s.id) === String(showId));
    if (!currentShow) {
      renderError("Le programme demandé est introuvable ou n’est plus disponible.");
      return;
    }

    recordWatched(currentShow.id);

    const broadcaster = findBroadcaster(diffusions, currentShow);
    const podcast = isPodcastShow(currentShow, broadcaster);
    const channelColor = getChannelColor(broadcaster ? broadcaster.nom : "", broadcaster ? broadcaster.role : "");
    const main = document.getElementById("main-content");
    if (main) main.style.setProperty("--channel-color", channelColor);

    renderMetadata(currentShow, broadcaster, channelColor);

    if (podcast) {
      renderAudioPlayer(currentShow);
    } else {
      renderVideoPlayer(currentShow);
    }

    renderEpisodes(currentShow, shows, podcast, channelColor);
    renderChannelShows(currentShow, shows, broadcaster);

    refreshIcons();
  } catch (err) {
    console.error("Erreur d'initialisation de la page watch :", err);
    renderError("Une erreur est survenue lors du chargement de la ressource.");
  }
}

// ============================================================================
// RENDU DU DIRECT (?live=auto | ?live=<id>)
// ============================================================================

function renderNoLiveState(diffusions) {
  const wrapper = document.getElementById("player-wrapper");
  if (wrapper) {
    wrapper.innerHTML = `
      <div class="aspect-video w-full bg-[#141414] border-t-4 border-[#c8102e] flex flex-col items-center justify-center gap-4 text-center p-8">
        <i data-lucide="radio" width="36" height="36" class="text-neutral-400"></i>
        <p class="text-base font-bold text-white">Aucune antenne n’est actuellement en direct.</p>
        <p class="text-xs text-neutral-400 max-w-md">
          Consultez l’annuaire des chaînes ou explorez le catalogue à la demande en attendant la prochaine prise d’antenne.
        </p>
        <div class="flex flex-wrap items-center justify-center gap-3 pt-1">
          <a href="chaines.html" class="px-5 py-2.5 bg-white text-black text-xs font-bold uppercase tracking-wider hover:bg-[#c8102e] hover:text-white transition-colors">
            Voir les chaînes
          </a>
          <a href="catalogue.html" class="watch-bbc-btn text-xs">
            Ouvrir le catalogue
          </a>
        </div>
      </div>
    `;
  }

  const title = document.getElementById("media-title");
  if (title) title.textContent = "Direct hors antenne";
  document.title = "En direct — Zapping | Furnality";

  ["episodes-section", "channel-shows-section", "episode-nav"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = "none";
  });

  if (diffusions.length > 0) {
    const upnext = document.getElementById("upnext");
    const upnextList = document.getElementById("upnext-list");
    const heading = document.getElementById("upnext-heading");
    if (heading) heading.textContent = "Nos chaînes";
    if (upnext && upnextList) {
      upnextList.innerHTML = "";
      diffusions.slice(0, 6).forEach(ch => {
        const col = getChannelColor(ch.nom, ch.role);
        const link = document.createElement("a");
        link.href = `chaines.html?id=${encodeURIComponent(ch.id)}`;
        link.className = "flex items-center gap-3 group hover:bg-[#1f1f1f] p-2 -mx-2 border-l-4 transition-colors";
        link.style.borderLeftColor = col;
        link.innerHTML = `
          <div class="w-16 h-10 bg-white flex items-center justify-center p-1.5 flex-shrink-0">
            ${isFilled(ch.logo) && isSafeHttpUrl(ch.logo)
              ? `<img src="${esc(ch.logo)}" alt="" loading="lazy" class="max-h-full max-w-full object-contain">`
              : `<span class="text-[10px] font-bold text-black truncate">${esc(ch.nom)}</span>`
            }
          </div>
          <p class="text-sm font-bold text-white truncate group-hover:underline underline-offset-4">${esc(ch.nom)}</p>
        `;
        upnextList.appendChild(link);
      });
      upnext.classList.remove("hidden");
    }
  }
}

function renderLiveMetadata(channel, channelColor, isActive) {
  const pill = document.getElementById("hero-pill");
  const livePill = document.getElementById("live-status-pill");
  const backLink = document.getElementById("watch-back-link");
  const backLabel = document.getElementById("watch-back-label");
  const mediaTitle = document.getElementById("media-title");
  const epSubtitle = document.getElementById("episode-subtitle");
  const mediaDesc = document.getElementById("media-description");
  const episodeTitleEl = document.getElementById("episode-title");
  const badgeSeasonEpisode = document.getElementById("badge-season-episode");
  const metaSep1 = document.getElementById("meta-sep-1");
  const badgeProduction = document.getElementById("badge-production");
  const logoWrap = document.getElementById("broadcaster-logo-wrap");
  const logoImg = document.getElementById("broadcaster-logo");
  const badgeBroadcaster = document.getElementById("badge-broadcaster");
  const channelLink = document.getElementById("channel-catalog-link");
  const pageCta = document.getElementById("channel-page-cta");

  const radio = isRadioChannel(channel);
  const bonus = isBonusChannel(channel);

  setPillStyle(pill, channel.nom, channelColor);

  if (livePill) {
    if (isActive) {
      livePill.classList.remove("hidden");
      livePill.classList.add("inline-flex");
    } else {
      livePill.classList.add("hidden");
      livePill.classList.remove("inline-flex");
    }
  }

  if (backLink) backLink.href = `chaines.html?id=${encodeURIComponent(channel.id)}`;
  if (backLabel) backLabel.textContent = `Page ${channel.nom}`;

  if (mediaTitle) {
    mediaTitle.textContent = channel.nom;
    document.title = `${channel.nom} (Direct) — Zapping | Furnality`;
  }

  if (epSubtitle) {
    epSubtitle.textContent = isActive
      ? (radio ? "Diffusion radio en direct" : "Diffusion télévisée en direct")
      : (bonus ? "Chaîne bonus — programmes à la demande" : "Antenne actuellement hors diffusion");
    epSubtitle.classList.remove("hidden");
  }

  if (mediaDesc) {
    mediaDesc.textContent = isFilled(channel.description)
      ? channel.description
      : `Suivez le flux de ${channel.nom} sur Zapping, en accès libre et sans publicité.`;
  }

  if (episodeTitleEl) {
    episodeTitleEl.textContent = `Antenne : ${channel.nom}`;
  }

  if (badgeSeasonEpisode) {
    badgeSeasonEpisode.textContent = radio ? "Radio" : "Télévision";
    badgeSeasonEpisode.classList.remove("hidden");
  }

  if (metaSep1) metaSep1.classList.remove("hidden");

  if (badgeProduction) {
    badgeProduction.textContent = bonus
      ? "Chaîne bonus"
      : (radio ? "Réseau Radio Furnality" : "Bouquet TV Furnality");
    badgeProduction.classList.remove("hidden");
  }

  if (isFilled(channel.logo) && isSafeHttpUrl(channel.logo) && logoImg && logoWrap) {
    logoImg.src = channel.logo;
    logoImg.alt = channel.nom;
    logoWrap.classList.remove("hidden");
  } else if (badgeBroadcaster) {
    badgeBroadcaster.textContent = channel.nom;
    badgeBroadcaster.classList.remove("hidden");
  }

  if (channelLink) {
    channelLink.textContent = "Page de la chaîne";
    channelLink.href = `chaines.html?id=${encodeURIComponent(channel.id)}`;
  }

  if (pageCta) {
    pageCta.href = `chaines.html?id=${encodeURIComponent(channel.id)}`;
    pageCta.classList.remove("hidden");
  }
}

function renderLivePlayer(channel, isActive) {
  const wrapper = document.getElementById("player-wrapper");
  if (!wrapper) return;

  if (!isActive || !isFilled(channel.stream_url)) {
    const bonus = isBonusChannel(channel);
    wrapper.innerHTML = `
      <div class="aspect-video w-full bg-[#141414] border border-[#2e2e2e] flex flex-col items-center justify-center gap-3 text-center p-8">
        <i data-lucide="${bonus ? "sparkles" : "radio"}" width="36" height="36" class="text-neutral-400"></i>
        <p class="text-sm text-neutral-300 font-bold">
          ${bonus
            ? `${esc(channel.nom)} est une chaîne bonus sans flux direct actif.`
            : `L’antenne ${esc(channel.nom)} est actuellement hors diffusion.`}
        </p>
      </div>
    `;
    return;
  }

  const radio = isRadioChannel(channel);
  const parsed = normalizeMediaUrl(channel.stream_url, { autoplay: true });
  if (!parsed) {
    wrapper.innerHTML = `
      <div class="aspect-video w-full bg-[#141414] border border-[#2e2e2e] flex items-center justify-center text-sm text-neutral-300 p-8">
        L’adresse du flux de diffusion n’est pas valide.
      </div>
    `;
    return;
  }

  const isVideoEmbed =
    parsed.src.includes("youtube.com/embed") || parsed.src.includes("player.twitch.tv");

  if (radio && !isVideoEmbed) {
    wrapper.innerHTML = `
      <div class="bg-[#141414] border-t-4 p-6 sm:p-8 flex flex-col md:flex-row items-center gap-6" style="border-top-color: var(--channel-color, #5a189a);">
        <div class="w-full md:w-64 aspect-video flex-shrink-0 bg-white border border-[#2e2e2e] flex items-center justify-center p-6">
          ${isFilled(channel.logo) && isSafeHttpUrl(channel.logo)
            ? `<img src="${esc(channel.logo)}" alt="${esc(channel.nom)}" class="max-h-full max-w-full object-contain">`
            : `<i data-lucide="radio" width="40" height="40" class="text-black"></i>`
          }
        </div>
        <div class="flex-grow w-full space-y-3 text-center md:text-left">
          <span class="text-xs font-bold uppercase tracking-wider text-neutral-400">Antenne Radio</span>
          <h2 class="text-xl sm:text-2xl font-bold text-white leading-snug">${esc(channel.nom)}</h2>
          <div id="live-radio-media-slot">
            <audio id="live-radio-audio" controls autoplay class="w-full"></audio>
          </div>
        </div>
      </div>
    `;

    const audioEl = document.getElementById("live-radio-audio");
    if (audioEl) {
      if (parsed.type === "hls") {
        attachHlsStream(audioEl, parsed.src, true);
      } else {
        audioEl.src = parsed.src;
        audioEl.play().catch(() => {});
        audioEl.addEventListener("error", () => {
          const slot = document.getElementById("live-radio-media-slot");
          if (slot) {
            slot.innerHTML = `<iframe src="${esc(parsed.src)}" title="${esc(channel.nom)}" class="w-full border-0 bg-black" style="height:160px" allow="autoplay; encrypted-media"></iframe>`;
          }
        }, { once: true });
      }
    }
    return;
  }

  if (parsed.type === "hls" || parsed.type === "video") {
    wrapper.innerHTML = `
      <div class="relative w-full bg-black border border-[#2e2e2e]">
        <video id="live-video-el" controls autoplay playsinline class="w-full aspect-video bg-black"></video>
      </div>
    `;
    const videoEl = document.getElementById("live-video-el");
    if (videoEl) {
      if (parsed.type === "hls") {
        attachHlsStream(videoEl, parsed.src, true);
      } else {
        videoEl.src = parsed.src;
        videoEl.play().catch(() => {});
      }
    }
    return;
  }

  wrapper.innerHTML = `
    <div class="relative w-full aspect-video overflow-hidden bg-black border border-[#2e2e2e]">
      <iframe src="${esc(parsed.src)}" title="${esc(channel.nom)}" class="absolute inset-0 w-full h-full border-0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>
    </div>
  `;
}

function renderOtherLiveChannels(currentChannel, diffusions) {
  const upnext = document.getElementById("upnext");
  const upnextList = document.getElementById("upnext-list");
  const heading = document.getElementById("upnext-heading");
  if (!upnext || !upnextList) return;

  if (heading) heading.textContent = "Autres antennes";

  const others = diffusions.filter(
    d => isLivePlayable(d) && String(d.id).trim() !== String(currentChannel.id).trim()
  );
  if (!others.length) return;

  upnextList.innerHTML = "";
  others.forEach(ch => {
    const col = getChannelColor(ch.nom, ch.role);
    const link = document.createElement("a");
    link.href = `watch.html?live=${encodeURIComponent(ch.id)}`;
    link.className = "flex items-center gap-3 group hover:bg-[#1f1f1f] p-2 -mx-2 border-l-4 transition-colors";
    link.style.borderLeftColor = col;

    const kind = isBonusChannel(ch)
      ? "Bonus"
      : (isRadioChannel(ch) ? "Radio" : "Télévision");

    link.innerHTML = `
      <div class="w-20 h-11 bg-white flex items-center justify-center p-2 flex-shrink-0">
        ${isFilled(ch.logo) && isSafeHttpUrl(ch.logo)
          ? `<img src="${esc(ch.logo)}" alt="" loading="lazy" class="max-h-full max-w-full object-contain">`
          : `<span class="text-[10px] font-bold text-black truncate">${esc(ch.nom)}</span>`
        }
      </div>
      <div class="min-w-0 flex-1">
        <p class="text-[10px] font-bold uppercase tracking-wider text-neutral-400">${esc(kind)}</p>
        <p class="text-sm font-bold text-white leading-snug group-hover:underline underline-offset-4 truncate mt-0.5">${esc(ch.nom)}</p>
      </div>
    `;
    upnextList.appendChild(link);
  });

  upnext.classList.remove("hidden");
}

function createWatchShowCard(show, broadcaster) {
  const colorValue = getChannelColor(broadcaster ? broadcaster.nom : "", broadcaster ? broadcaster.role : "");
  const channelName = broadcaster ? String(broadcaster.nom).trim() : "Zapping";
  const podcast = isPodcastShow(show, broadcaster);
  const studioName = isFilled(show.production) ? String(show.production).trim() : "";
  const channelAndStudio = studioName ? `${channelName} - ${studioName}` : channelName;

  const card = document.createElement("article");
  card.className = "bbc-show-card bbc-show-card--on-white";
  card.style.setProperty("--channel-color", colorValue);

  card.innerHTML = `
    ${isFilled(show.image) && isSafeHttpUrl(show.image) ? `
      <a href="watch.html?id=${encodeURIComponent(show.id)}" class="bbc-show-thumb">
        <img src="${esc(show.image)}" alt="${esc(show.nom)}" loading="lazy">
        <span class="bbc-show-play-tag" aria-hidden="true">
          <i data-lucide="${podcast ? "headphones" : "play"}" width="15" height="15"></i>
        </span>
      </a>
    ` : ""}

    <div class="p-5 flex flex-col flex-1 gap-1.5">
      <h3 class="bbc-show-title text-lg sm:text-xl font-bold text-black leading-snug">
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

function renderLiveChannelCatalog(channel, allShows) {
  const section = document.getElementById("channel-shows-section");
  const grid = document.getElementById("channel-shows-grid");
  const title = document.getElementById("channel-shows-title");
  if (!grid) return;

  grid.innerHTML = "";

  if (title) {
    const span = title.querySelector("span span");
    if (span) span.textContent = `Programmes sur ${channel.nom}`;
  }

  const channelShows = buildUniqueSeriesList(
    allShows.filter(s => String(s.diffusion_id ?? "").trim() === String(channel.id).trim())
  );

  if (channelShows.length === 0) {
    if (section) section.style.display = "none";
    return;
  }
  if (section) section.style.display = "";

  channelShows.forEach(show => grid.appendChild(createWatchShowCard(show, channel)));
}

// ============================================================================
// RENDU REPLAY / PODCAST (?id=<id>)
// ============================================================================

function renderMetadata(show, broadcaster, channelColor) {
  const pill = document.getElementById("hero-pill");
  const backLink = document.getElementById("watch-back-link");
  const backLabel = document.getElementById("watch-back-label");
  const mediaTitle = document.getElementById("media-title");
  const epSubtitle = document.getElementById("episode-subtitle");
  const mediaDesc = document.getElementById("media-description");
  const episodeTitleEl = document.getElementById("episode-title");
  const badgeSeasonEpisode = document.getElementById("badge-season-episode");
  const metaSep1 = document.getElementById("meta-sep-1");
  const badgeProduction = document.getElementById("badge-production");
  const logoWrap = document.getElementById("broadcaster-logo-wrap");
  const logoImg = document.getElementById("broadcaster-logo");
  const badgeBroadcaster = document.getElementById("badge-broadcaster");
  const channelLink = document.getElementById("channel-catalog-link");
  const pageCta = document.getElementById("channel-page-cta");

  setPillStyle(pill, broadcaster ? broadcaster.nom : "Zapping", channelColor);

  if (broadcaster && backLink && backLabel) {
    backLink.href = `chaines.html?id=${encodeURIComponent(broadcaster.id)}`;
    backLabel.textContent = `Retour à ${broadcaster.nom}`;
  }

  if (mediaTitle) {
    mediaTitle.textContent = show.nom;
    document.title = `${show.nom} — Zapping | Furnality`;
  }

  const epName = episodeTitle(show);
  if (epSubtitle && epName && epName !== show.nom) {
    epSubtitle.textContent = epName;
    epSubtitle.classList.remove("hidden");
  }

  if (mediaDesc) {
    mediaDesc.textContent = isFilled(show.description) ? show.description : "";
  }

  if (episodeTitleEl) {
    episodeTitleEl.textContent = epName;
  }

  const hasSeasonOrEp = isFilled(show.saison) || isFilled(show.episode);
  const hasProd = isFilled(show.production);

  if (badgeSeasonEpisode && hasSeasonOrEp) {
    badgeSeasonEpisode.textContent = episodeLabel(show);
    badgeSeasonEpisode.classList.remove("hidden");
  }

  if (metaSep1 && hasSeasonOrEp && hasProd) {
    metaSep1.classList.remove("hidden");
  }

  if (badgeProduction && hasProd) {
    badgeProduction.textContent = show.production;
    badgeProduction.classList.remove("hidden");
  }

  if (broadcaster && isFilled(broadcaster.logo) && isSafeHttpUrl(broadcaster.logo)) {
    if (logoImg && logoWrap) {
      logoImg.src = broadcaster.logo;
      logoImg.alt = broadcaster.nom;
      logoWrap.classList.remove("hidden");
    }
  } else if (broadcaster && badgeBroadcaster) {
    badgeBroadcaster.textContent = broadcaster.nom;
    badgeBroadcaster.classList.remove("hidden");
  }

  if (channelLink && broadcaster) {
    channelLink.textContent = "Page de la chaîne";
    channelLink.href = `chaines.html?id=${encodeURIComponent(broadcaster.id)}`;
  }

  if (pageCta && broadcaster) {
    pageCta.href = `chaines.html?id=${encodeURIComponent(broadcaster.id)}`;
    pageCta.classList.remove("hidden");
  }
}

function renderVideoPlayer(show) {
  const wrapper = document.getElementById("player-wrapper");
  if (!wrapper) return;

  const parsed = isFilled(show.video_url) ? normalizeMediaUrl(show.video_url, { autoplay: true }) : null;

  if (!parsed) {
    wrapper.innerHTML = `
      <div class="aspect-video w-full bg-[#141414] border border-[#2e2e2e] flex flex-col items-center justify-center gap-3 text-center p-8">
        <i data-lucide="video-off" width="36" height="36" class="text-neutral-400"></i>
        <p class="text-sm text-neutral-300 font-bold">Le flux vidéo pour cette émission n’est pas accessible directement.</p>
      </div>
    `;
    return;
  }

  if (parsed.type === "hls" || parsed.type === "video") {
    const posterAttr = isFilled(show.image) && isSafeHttpUrl(show.image) ? ` poster="${esc(show.image)}"` : "";
    wrapper.innerHTML = `
      <div class="relative w-full bg-black border border-[#2e2e2e]">
        <video id="replay-video-el" controls controlsList="nodownload" playsinline class="w-full aspect-video bg-black"${posterAttr}></video>
      </div>
    `;
    const videoEl = document.getElementById("replay-video-el");
    if (videoEl) {
      if (parsed.type === "hls") {
        attachHlsStream(videoEl, parsed.src, false);
      } else {
        videoEl.src = parsed.src;
      }
    }
    return;
  }

  wrapper.innerHTML = `
    <div class="relative w-full aspect-video overflow-hidden bg-black border border-[#2e2e2e]">
      <iframe src="${esc(parsed.src)}" title="${esc(show.nom)}" class="absolute inset-0 w-full h-full border-0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>
    </div>
  `;
}

function renderAudioPlayer(show) {
  const wrapper = document.getElementById("player-wrapper");
  if (!wrapper) return;

  let playerSlotHtml = `<p class="text-xs font-bold text-neutral-400">Le fichier audio pour ce podcast n’est pas disponible en lecture directe.</p>`;
  let isHlsAudio = false;
  let audioSrc = "";

  if (isFilled(show.podcast_url) && isSafeHttpUrl(show.podcast_url)) {
    const raw = String(show.podcast_url).trim();
    const spotify = raw.match(/open\.spotify\.com\/(?:intl-[a-z]+\/)?(episode|show|track|playlist)\/([A-Za-z0-9]+)/);
    if (spotify) {
      playerSlotHtml = `<iframe src="https://open.spotify.com/embed/${spotify[1]}/${spotify[2]}?theme=0" title="${esc(episodeTitle(show))}" class="w-full border-0" style="height:152px" loading="lazy" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"></iframe>`;
    } else if (/\.m3u8(\?.*)?(#.*)?$/i.test(raw)) {
      isHlsAudio = true;
      audioSrc = raw;
      playerSlotHtml = `<audio id="replay-podcast-audio" controls class="w-full"></audio>`;
    } else {
      playerSlotHtml = `
        <audio controls class="w-full">
          <source src="${esc(raw)}">
          Votre navigateur ne prend pas en charge le lecteur audio.
        </audio>
      `;
    }
  }

  wrapper.innerHTML = `
    <div class="bg-[#141414] border-t-4 p-6 sm:p-8 flex flex-col md:flex-row items-center gap-6" style="border-top-color: var(--channel-color, #5a189a);">
      <div class="w-full md:w-72 aspect-video flex-shrink-0 bg-black border border-[#2e2e2e] overflow-hidden">
        ${isFilled(show.image) && isSafeHttpUrl(show.image)
          ? `<img src="${esc(show.image)}" alt="${esc(show.nom)}" class="w-full h-full object-cover">`
          : `<div class="w-full h-full flex items-center justify-center text-neutral-400"><i data-lucide="radio" width="40" height="40"></i></div>`
        }
      </div>

      <div class="flex-grow w-full space-y-3 text-center md:text-left">
        <span class="text-xs font-bold uppercase tracking-wider text-neutral-400">Podcast / Flux audio</span>
        <h2 class="text-xl sm:text-2xl font-bold text-white leading-snug">${esc(episodeTitle(show))}</h2>
        ${playerSlotHtml}
      </div>
    </div>
  `;

  if (isHlsAudio && audioSrc) {
    const audioEl = document.getElementById("replay-podcast-audio");
    if (audioEl) attachHlsStream(audioEl, audioSrc, false);
  }
}

function renderEpisodes(currentShow, allShows, isPodcast, channelColor) {
  const grid = document.getElementById("episodes-grid");
  const title = document.getElementById("episodes-title");
  const eyebrow = document.getElementById("episodes-eyebrow");
  const tabs = document.getElementById("season-tabs");
  if (!grid) return;

  const key = seriesKey(currentShow);
  const episodes = allShows
    .filter(s => seriesKey(s) === key)
    .sort(compareShowOrder);

  const idx = episodes.findIndex(e => String(e.id) === String(currentShow.id));
  const prevEp = idx > 0 ? episodes[idx - 1] : null;
  const nextEp = idx >= 0 && idx < episodes.length - 1 ? episodes[idx + 1] : null;

  const epNav = document.getElementById("episode-nav");
  const prevBtn = document.getElementById("prev-episode-btn");
  const nextBtn = document.getElementById("next-episode-btn");

  if (epNav && prevBtn && nextBtn && (prevEp || nextEp)) {
    epNav.classList.remove("hidden");
    epNav.classList.add("flex");
    if (prevEp) {
      prevBtn.href = `watch.html?id=${encodeURIComponent(prevEp.id)}`;
      prevBtn.classList.remove("opacity-35", "pointer-events-none");
    } else {
      prevBtn.href = "#";
      prevBtn.classList.add("opacity-35", "pointer-events-none");
    }
    if (nextEp) {
      nextBtn.href = `watch.html?id=${encodeURIComponent(nextEp.id)}`;
      nextBtn.classList.remove("opacity-35", "pointer-events-none");
    } else {
      nextBtn.href = "#";
      nextBtn.classList.add("opacity-35", "pointer-events-none");
    }
  }

  const seasons = [...new Set(episodes.map(e => numOr(e.saison, 1)))].sort((a, b) => a - b);
  const currentSeason = numOr(currentShow.saison, 1);

  const upnext = document.getElementById("upnext");
  const upnextList = document.getElementById("upnext-list");
  const coming = idx >= 0 ? episodes.slice(idx + 1, idx + 4) : [];
  if (upnext && upnextList && coming.length) {
    upnextList.innerHTML = "";
    coming.forEach(e => {
      const link = document.createElement("a");
      link.href = `watch.html?id=${encodeURIComponent(e.id)}`;
      link.className = "flex items-center gap-3 group hover:bg-[#1f1f1f] p-1.5 -mx-1.5 transition-colors";
      link.innerHTML = `
        ${isFilled(e.image) && isSafeHttpUrl(e.image)
          ? `<img src="${esc(e.image)}" alt="" loading="lazy" class="w-24 aspect-video object-cover flex-shrink-0 bg-black">`
          : `<div class="w-24 aspect-video flex-shrink-0 bg-black flex items-center justify-center text-neutral-500"><i data-lucide="${isPodcast ? "mic" : "play"}" width="15" height="15"></i></div>`
        }
        <div class="min-w-0">
          <p class="text-[11px] font-bold uppercase tracking-wider text-neutral-400">${esc(episodeLabel(e))}</p>
          <p class="text-sm font-bold text-white leading-snug group-hover:underline underline-offset-4 line-clamp-2">${esc(episodeTitle(e))}</p>
        </div>
      `;
      upnextList.appendChild(link);
    });
    upnext.classList.remove("hidden");
  }

  if (title) {
    const span = title.querySelector("span span");
    if (span) span.textContent = isPodcast ? "Épisodes du podcast" : "Épisodes";
  }
  if (eyebrow) eyebrow.textContent = `Guide des émissions · ${episodes.length} épisode(s)`;

  function drawSeason(season) {
    grid.innerHTML = "";
    episodes
      .filter(e => numOr(e.saison, 1) === season)
      .forEach(e => grid.appendChild(createEpisodeCard(e, String(e.id) === String(currentShow.id), isPodcast, channelColor)));

    if (tabs) {
      tabs.querySelectorAll("button").forEach(btn => {
        const active = Number(btn.dataset.season) === season;
        btn.setAttribute("aria-selected", String(active));
        btn.className = `pb-4 text-xs font-bold uppercase tracking-wider whitespace-nowrap border-b-4 transition-colors ${
          active ? "border-[#c8102e] text-black" : "border-transparent text-[#525252] hover:text-black"
        }`;
      });
    }
    refreshIcons();
  }

  if (tabs) {
    tabs.innerHTML = "";
    if (seasons.length > 1) {
      seasons.forEach(season => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.setAttribute("role", "tab");
        btn.dataset.season = String(season);
        btn.textContent = `Saison ${season}`;
        btn.addEventListener("click", () => drawSeason(season));
        tabs.appendChild(btn);
      });
    } else {
      const label = document.createElement("span");
      label.className = "pb-4 text-xs font-bold uppercase tracking-wider text-black border-b-4 border-black";
      label.textContent = `Saison ${seasons[0] || currentSeason}`;
      tabs.appendChild(label);
    }
  }

  drawSeason(currentSeason);
}

function createEpisodeCard(show, isActive, isPodcast, channelColor) {
  const card = document.createElement("a");
  card.href = `watch.html?id=${encodeURIComponent(show.id)}`;
  card.className = "bbc-show-card group";
  card.style.setProperty("--channel-color", isActive ? "#c8102e" : channelColor);

  card.innerHTML = `
    ${isFilled(show.image) && isSafeHttpUrl(show.image) ? `
      <div class="bbc-show-thumb">
        <img src="${esc(show.image)}" alt="" loading="lazy">
        <span class="bbc-show-play-tag" aria-hidden="true">
          <i data-lucide="${isPodcast ? "mic" : "play"}" width="15" height="15"></i>
        </span>
      </div>
    ` : ""}
    <div class="p-5 flex flex-col flex-1 gap-1.5">
      <h3 class="bbc-show-title text-lg font-bold text-black leading-snug group-hover:underline underline-offset-4">
        ${esc(episodeTitle(show))}
      </h3>
      <p class="text-sm font-normal text-[#262626] leading-snug">
        ${esc(episodeLabel(show))}${isActive ? " · En cours" : ""}
      </p>
    </div>
  `;

  return card;
}

function renderChannelShows(currentShow, allShows, broadcaster) {
  const section = document.getElementById("channel-shows-section");
  const grid = document.getElementById("channel-shows-grid");
  const title = document.getElementById("channel-shows-title");
  if (!grid) return;

  grid.innerHTML = "";

  if (title && broadcaster) {
    const span = title.querySelector("span span");
    if (span) span.textContent = `Autres programmes sur ${broadcaster.nom}`;
  }

  const currentKey = seriesKey(currentShow);
  const currentDiffusion = String(currentShow.diffusion_id ?? "").trim();

  const channelShows = buildUniqueSeriesList(
    allShows.filter(s => String(s.diffusion_id ?? "").trim() === currentDiffusion && seriesKey(s) !== currentKey)
  );

  if (channelShows.length === 0) {
    if (section) section.style.display = "none";
    return;
  }
  if (section) section.style.display = "";

  channelShows.forEach(show => grid.appendChild(createWatchShowCard(show, broadcaster)));
}

function renderError(message) {
  const wrapper = document.getElementById("player-wrapper");

  if (wrapper) {
    wrapper.innerHTML = `
      <div class="aspect-video w-full bg-[#141414] border-t-4 border-[#c8102e] flex flex-col items-center justify-center gap-4 text-center p-8">
        <i data-lucide="alert-circle" width="36" height="36" class="text-[#c8102e]"></i>
        <p class="text-sm font-bold text-white">${esc(message)}</p>
        <div class="flex flex-wrap items-center justify-center gap-3 mt-1">
          <a href="index.html" class="inline-block px-5 py-2.5 bg-white text-black text-xs font-bold uppercase tracking-wider hover:bg-[#c8102e] hover:text-white transition-colors">
            Retour à l’accueil
          </a>
          <a href="chaines.html" class="watch-bbc-btn text-xs">
            Toutes les chaînes
          </a>
        </div>
      </div>
    `;
  }

  ["episode-panel", "episodes-section", "channel-shows-section", "episode-nav"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = "none";
  });

  const title = document.getElementById("media-title");
  if (title) title.textContent = "Contenu indisponible";

  refreshIcons();
}
