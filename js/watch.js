const CHANNEL_COLOR_VARS = {
  "CenterofStream": "--cos-primary",
  "SoundofSkully": "--sos-primary",
  "Music Video Channel": "--sos-primary",
  "Direct 9": "--sos-primary",
  "Furnality News": "--sos-primary",
  "NEWS": "--sos-primary",
  "Furnality Radio": "--rdo-primary",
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
  "--rdo-primary": "#004DFF",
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

function getChannelColor(name) {
  if (!name) return "#000000";
  const lower = String(name).trim().toLowerCase();
  const key = Object.keys(CHANNEL_COLOR_VARS).find(k => lower.startsWith(k.toLowerCase()));
  if (!key) return "#000000";
  const varName = CHANNEL_COLOR_VARS[key];
  const fromCss = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
  return fromCss || CHANNEL_COLOR_FALLBACKS[varName] || "#000000";
}

function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function isFilled(value) {
  return value !== null && value !== undefined &&
    String(value).trim() !== "" && String(value).trim().toUpperCase() !== "NULL";
}

function findBroadcaster(diffusions, show) {
  const wanted = String(show.diffusion_id).trim();
  return diffusions.find(d => String(d.id).trim() === wanted);
}

function seriesKey(show) {
  return `${String(show.diffusion_id).trim()}|${String(show.nom || "").trim().toLowerCase()}`;
}

function isPodcastShow(show, broadcaster) {
  const hasAudio = isFilled(show.podcast_url);
  const hasVideo = isFilled(show.video_url);
  if (hasAudio && !hasVideo) return true;
  if (hasVideo && !hasAudio) return false;
  return !!(broadcaster && broadcaster.role === "RDO");
}

function numOr(value, fallback) {
  return isFilled(value) && !isNaN(Number(value)) ? Number(value) : fallback;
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

function initCopyButton() {
  const btn = document.getElementById("copy-link-btn");
  const label = document.getElementById("copy-link-label");
  if (!btn || !label) return;

  btn.addEventListener("click", async () => {
    const url = window.location.href;
    try {
      await navigator.clipboard.writeText(url);
    } catch (e) {
      const tmp = document.createElement("input");
      tmp.value = url;
      document.body.appendChild(tmp);
      tmp.select();
      document.execCommand("copy");
      document.body.removeChild(tmp);
    }
    const prev = label.textContent;
    label.textContent = "Lien copié";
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
  const liveId = urlParams.get("live");

  if (!showId && !liveId) {
    renderError("Aucun identifiant de programme ou de chaîne n'a été spécifié.");
    return;
  }

  try {
    const workerUrl = typeof CLOUDFLARE_WORKER_URL !== "undefined" ? CLOUDFLARE_WORKER_URL : DEFAULT_WORKER_URL;

    const [resDiff, resShows] = await Promise.all([
      fetch(`${workerUrl}/api/diffusions`),
      fetch(`${workerUrl}/api/shows`)
    ]);

    if (!resDiff.ok || !resShows.ok) {
      throw new Error("Erreur de communication avec le serveur.");
    }

    const diffusions = await resDiff.json();
    const shows = await resShows.json();

    // --- MODE DIRECT (?live=<diffusion_id>) ---
    if (liveId) {
      const liveChannel = diffusions.find(d => String(d.id).trim() === String(liveId).trim());

      if (!liveChannel) {
        renderError("La chaîne demandée est introuvable.");
        return;
      }

      const channelColor = getChannelColor(liveChannel.nom);
      const main = document.getElementById("main-content");
      if (main) main.style.setProperty("--channel-color", channelColor);

      const isActive = String(liveChannel.status || "").trim().toUpperCase() === "TRUE" && isFilled(liveChannel.stream_url);

      renderLiveMetadata(liveChannel, channelColor, isActive);
      renderLivePlayer(liveChannel, isActive);

      const episodesSection = document.getElementById("episodes-section");
      if (episodesSection) episodesSection.style.display = "none";

      renderOtherLiveChannels(liveChannel, diffusions);
      renderLiveChannelCatalog(liveChannel, shows);

      if (typeof lucide !== "undefined") lucide.createIcons();
      return;
    }

    // --- MODE REPLAY / PODCAST (?id=<show_id>) ---
    const currentShow = shows.find(s => String(s.id) === String(showId));

    if (!currentShow) {
      renderError("Le programme demandé est introuvable ou n'est plus disponible.");
      return;
    }

    recordWatched(currentShow.id);

    const broadcaster = findBroadcaster(diffusions, currentShow);
    const podcast = isPodcastShow(currentShow, broadcaster);
    const channelColor = getChannelColor(broadcaster ? broadcaster.nom : "");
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

    if (typeof lucide !== "undefined") lucide.createIcons();

  } catch (err) {
    console.error("Erreur d'initialisation de la page watch:", err);
    renderError("Une erreur est survenue lors du chargement de la ressource.");
  }
}

// ============================================================================
// RENDU DU DIRECT (?live=<id>)
// ============================================================================

function renderLiveMetadata(channel, channelColor, isActive) {
  const pill = document.getElementById("hero-pill");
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

  const isRadio = channel.role === "RDO";

  if (pill) {
    if (isActive) {
      pill.innerHTML = `<span class="inline-flex items-center gap-1.5"><span class="w-2 h-2 bg-white inline-block animate-pulse"></span><span>En direct</span></span>`;
      pill.style.backgroundColor = "#c8102e";
      pill.style.color = "#ffffff";
    } else {
      pill.textContent = "Hors antenne";
      pill.style.backgroundColor = "#262626";
      pill.style.color = "#ffffff";
    }
  }

  if (mediaTitle) {
    mediaTitle.textContent = channel.nom;
    document.title = `${channel.nom} (Direct) — Zapping | Furnality`;
  }

  if (epSubtitle) {
    epSubtitle.textContent = isActive
      ? (isRadio ? "Diffusion audio en direct" : "Diffusion télévisée en direct")
      : "Antenne actuellement hors diffusion";
    epSubtitle.classList.remove("hidden");
  }

  if (mediaDesc) {
    mediaDesc.textContent = isFilled(channel.description)
      ? channel.description
      : `Suivez le flux en direct de ${channel.nom} sur Zapping, en accès libre et sans publicité.`;
  }

  if (episodeTitleEl) {
    episodeTitleEl.textContent = `Antenne : ${channel.nom}`;
  }

  if (badgeSeasonEpisode) {
    badgeSeasonEpisode.textContent = isActive ? "DIRECT" : "HORS ANTENNE";
    badgeSeasonEpisode.style.color = isActive ? "#c8102e" : "#a3a3a3";
    badgeSeasonEpisode.classList.remove("hidden");
  }

  if (metaSep1) metaSep1.classList.remove("hidden");

  if (badgeProduction) {
    badgeProduction.textContent = isRadio ? "Réseau Radio Furnality" : "Bouquet TV Furnality";
    badgeProduction.classList.remove("hidden");
  }

  if (isFilled(channel.logo) && logoImg && logoWrap) {
    logoImg.src = channel.logo;
    logoImg.alt = channel.nom;
    logoWrap.classList.remove("hidden");
  } else if (badgeBroadcaster) {
    badgeBroadcaster.textContent = channel.nom;
    badgeBroadcaster.classList.remove("hidden");
  }

  if (channelLink) {
    channelLink.textContent = "Tous ses programmes";
    channelLink.href = `index.html?channel=${encodeURIComponent(channel.id)}#programmes`;
  }
}

function normalizeLiveVideoUrl(rawUrl) {
  const url = String(rawUrl || "").trim();

  // YouTube (watch, live, youtu.be, embed)
  if (url.includes("youtube.com/watch?v=")) {
    const id = url.split("v=")[1].split("&")[0];
    return { type: "iframe", src: `https://www.youtube.com/embed/${id}?autoplay=1&rel=0` };
  }
  if (url.includes("youtube.com/live/")) {
    const id = url.split("youtube.com/live/")[1].split(/[?&/]/)[0];
    return { type: "iframe", src: `https://www.youtube.com/embed/${id}?autoplay=1&rel=0` };
  }
  if (url.includes("youtu.be/")) {
    const id = url.split("youtu.be/")[1].split(/[?&/]/)[0];
    return { type: "iframe", src: `https://www.youtube.com/embed/${id}?autoplay=1&rel=0` };
  }

  // Twitch
  const twitchMatch = url.match(/twitch\.tv\/([A-Za-z0-9_]+)/);
  if (twitchMatch && !url.includes("player.twitch.tv")) {
    const host = window.location.hostname || "furnality.pages.dev";
    return { type: "iframe", src: `https://player.twitch.tv/?channel=${twitchMatch[1]}&parent=${encodeURIComponent(host)}&autoplay=true` };
  }

  // Flux HLS (.m3u8)
  if (/\.m3u8(\?.*)?$/i.test(url)) {
    return { type: "hls", src: url };
  }

  // Fichier vidéo direct (.mp4 / .webm)
  if (/\.(mp4|webm|ogg)(\?.*)?$/i.test(url)) {
    return { type: "video", src: url };
  }

  // Par défaut : lecteur intégré (iframe)
  return { type: "iframe", src: url };
}

function attachHlsStream(videoEl, streamUrl) {
  if (videoEl.canPlayType("application/vnd.apple.mpegurl")) {
    videoEl.src = streamUrl;
    videoEl.play().catch(() => {});
    return;
  }

  const startHls = () => {
    if (window.Hls && window.Hls.isSupported()) {
      const hls = new window.Hls();
      hls.loadSource(streamUrl);
      hls.attachMedia(videoEl);
      hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
        videoEl.play().catch(() => {});
      });
    } else {
      videoEl.src = streamUrl;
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

function renderLivePlayer(channel, isActive) {
  const wrapper = document.getElementById("player-wrapper");
  if (!wrapper) return;

  if (!isActive || !isFilled(channel.stream_url)) {
    wrapper.innerHTML = `
      <div class="aspect-video w-full bg-[#141414] border border-[#2e2e2e] flex flex-col items-center justify-center gap-3 text-center p-8">
        <i data-lucide="radio" width="36" height="36" class="text-neutral-400"></i>
        <p class="text-sm text-neutral-300 font-bold">L’antenne ${esc(channel.nom)} est actuellement hors diffusion.</p>
      </div>
    `;
    return;
  }

  const streamUrl = String(channel.stream_url).trim();
  const isRadio = channel.role === "RDO";
  const parsed = normalizeLiveVideoUrl(streamUrl);

  // Antenne Radio (sauf si le flux est une vidéo YouTube / Twitch / HLS)
  if (isRadio && parsed.type === "iframe" && !streamUrl.includes("youtube.com/embed") && !streamUrl.includes("player.twitch.tv")) {
    wrapper.innerHTML = `
      <div class="bg-[#141414] border-t-4 p-6 sm:p-8 flex flex-col md:flex-row items-center gap-6" style="border-top-color: var(--channel-color, #004dff);">
        <div class="w-full md:w-64 aspect-video flex-shrink-0 bg-white border border-[#2e2e2e] flex items-center justify-center p-6">
          ${isFilled(channel.logo)
            ? `<img src="${esc(channel.logo)}" alt="${esc(channel.nom)}" class="max-h-full max-w-full object-contain" />`
            : `<i data-lucide="radio" width="40" height="40" class="text-black"></i>`
          }
        </div>
        <div class="flex-grow w-full space-y-3 text-center md:text-left">
          <div class="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#c8102e]">
            <span class="bbc-live-dot" aria-hidden="true"></span>
            <span>Antenne Radio en direct</span>
          </div>
          <h2 class="text-xl sm:text-2xl font-bold text-white leading-snug">${esc(channel.nom)}</h2>
          <div id="live-radio-media-slot">
            <audio id="live-radio-audio" controls autoplay class="w-full">
              <source src="${esc(streamUrl)}">
            </audio>
          </div>
        </div>
      </div>
    `;

    // Si stream_url est une page web de lecteur plutôt qu'un flux audio brut, bascule en iframe
    const audioEl = document.getElementById("live-radio-audio");
    if (audioEl) {
      audioEl.addEventListener("error", () => {
        const slot = document.getElementById("live-radio-media-slot");
        if (slot) {
          slot.innerHTML = `<iframe src="${esc(streamUrl)}" title="${esc(channel.nom)}" class="w-full border-0 bg-black" style="height:160px" allow="autoplay; encrypted-media"></iframe>`;
        }
      }, true);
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
        attachHlsStream(videoEl, parsed.src);
      } else {
        videoEl.src = parsed.src;
        videoEl.play().catch(() => {});
      }
    }
    return;
  }

  wrapper.innerHTML = `
    <div class="relative w-full aspect-video overflow-hidden bg-black border border-[#2e2e2e]">
      <iframe src="${esc(parsed.src)}" title="${esc(channel.nom)} — Direct" class="absolute inset-0 w-full h-full border-0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>
    </div>
  `;
}

// Panneau latéral "Zapper en direct" vers les autres antennes actives
function renderOtherLiveChannels(currentChannel, diffusions) {
  const upnext = document.getElementById("upnext");
  const upnextList = document.getElementById("upnext-list");
  if (!upnext || !upnextList) return;

  const titleEl = upnext.querySelector("p");
  if (titleEl) titleEl.textContent = "Zapper en direct";

  const others = diffusions.filter(d => {
    const status = String(d.status || "").trim().toUpperCase();
    return status === "TRUE" &&
      isFilled(d.stream_url) &&
      String(d.id).trim() !== String(currentChannel.id).trim();
  });

  if (!others.length) return;

  upnextList.innerHTML = "";
  others.forEach(ch => {
    const col = getChannelColor(ch.nom);
    const link = document.createElement("a");
    link.href = `watch.html?live=${encodeURIComponent(ch.id)}`;
    link.className = "flex items-center gap-3 group hover:bg-[#1f1f1f] p-2 -mx-2 border-l-4 transition-colors";
    link.style.borderLeftColor = col;

    link.innerHTML = `
      <div class="w-20 h-11 bg-white flex items-center justify-center p-2 flex-shrink-0">
        ${isFilled(ch.logo)
          ? `<img src="${esc(ch.logo)}" alt="" loading="lazy" class="max-h-full max-w-full object-contain" />`
          : `<span class="text-[10px] font-bold text-black truncate">${esc(ch.nom)}</span>`
        }
      </div>
      <div class="min-w-0 flex-1">
        <p class="text-[10px] font-bold uppercase tracking-wider text-[#c8102e] flex items-center gap-1.5">
          <span class="bbc-live-dot" aria-hidden="true"></span>
          <span>${ch.role === "RDO" ? "Radio" : "TV"} · Direct</span>
        </p>
        <p class="text-sm font-bold text-white leading-snug group-hover:underline underline-offset-4 truncate mt-0.5">${esc(ch.nom)}</p>
      </div>
    `;
    upnextList.appendChild(link);
  });

  upnext.classList.remove("hidden");
}

// Section inférieure en mode Direct : catalogue des programmes de la chaîne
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

  const channelId = String(channel.id).trim();
  const uniqueMap = new Map();

  allShows
    .filter(s => String(s.diffusion_id).trim() === channelId)
    .forEach(show => {
      const key = seriesKey(show);
      const existing = uniqueMap.get(key);
      if (!existing) {
        uniqueMap.set(key, show);
        return;
      }
      const existingEp = numOr(existing.episode, Infinity);
      const currentEp = numOr(show.episode, Infinity);
      if (currentEp < existingEp) uniqueMap.set(key, show);
    });

  const channelShows = Array.from(uniqueMap.values());

  if (channelShows.length === 0) {
    if (section) section.style.display = "none";
    return;
  }
  if (section) section.style.display = "";

  const colorValue = getChannelColor(channel.nom);

  channelShows.forEach(show => {
    const podcast = isPodcastShow(show, channel);
    const card = document.createElement("article");
    card.className = "bbc-show-card bbc-show-card--on-white";
    card.style.setProperty("--channel-color", colorValue);

    card.innerHTML = `
      ${isFilled(show.image) ? `
        <a href="watch.html?id=${encodeURIComponent(show.id)}" class="bbc-show-thumb">
          <img src="${esc(show.image)}" alt="${esc(show.nom)}" loading="lazy" />
          ${isFilled(channel.logo) ? `
            <span class="bbc-show-bug">
              <img src="${esc(channel.logo)}" alt="${esc(channel.nom)}" class="h-4 w-auto object-contain" />
            </span>
          ` : ""}
          <span class="bbc-show-play-tag" aria-hidden="true">
            <i data-lucide="${podcast ? "headphones" : "play"}" width="15" height="15"></i>
          </span>
        </a>
      ` : ""}

      <div class="p-5 flex flex-col justify-between flex-1 gap-4">
        <div class="space-y-2">
          <div class="meta-strip">
            <span class="font-bold text-black">${esc(channel.nom)}</span>
            <span class="meta-sep" aria-hidden="true"></span>
            <span>${esc(isFilled(show.production) ? show.production : "Programme")}</span>
          </div>

          <h3 class="bbc-show-title">
            <a href="watch.html?id=${encodeURIComponent(show.id)}">${esc(show.nom)}</a>
          </h3>

          <p class="text-sm text-[#525252] leading-relaxed line-clamp-2">${esc(show.description || "")}</p>
        </div>

        <div class="pt-2 border-t border-[#e2e2e2]">
          <a href="watch.html?id=${encodeURIComponent(show.id)}" class="text-xs font-bold uppercase tracking-wider text-black hover:text-[#c8102e] inline-flex items-center gap-1.5 transition-colors">
            <span>${podcast ? "Écouter" : "Regarder"}</span>
            <i data-lucide="arrow-right" width="14" height="14"></i>
          </a>
        </div>
      </div>
    `;

    grid.appendChild(card);
  });
}

// ============================================================================
// RENDU REPLAY / PODCAST (?id=<id>)
// ============================================================================

function renderMetadata(show, broadcaster, channelColor) {
  const pill = document.getElementById("hero-pill");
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

  if (pill) {
    pill.textContent = broadcaster ? broadcaster.nom : "Zapping";
    pill.style.backgroundColor = channelColor;
    pill.style.color = "#ffffff";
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

  if (broadcaster && isFilled(broadcaster.logo)) {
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
    const isLive = String(broadcaster.status || "").trim().toUpperCase() === "TRUE" && isFilled(broadcaster.stream_url);
    if (isLive) {
      channelLink.textContent = "Voir le direct";
      channelLink.href = `watch.html?live=${encodeURIComponent(broadcaster.id)}`;
    } else {
      channelLink.href = `index.html?channel=${encodeURIComponent(broadcaster.id)}#programmes`;
    }
  }
}

function renderVideoPlayer(show) {
  const wrapper = document.getElementById("player-wrapper");
  if (!wrapper) return;

  let embedUrl = show.video_url;

  if (isFilled(embedUrl)) {
    if (embedUrl.toLowerCase().endsWith(".mp4")) {
      wrapper.innerHTML = `
        <div class="relative w-full bg-black border border-[#2e2e2e]">
          <video controls controlsList="nodownload" class="w-full aspect-video bg-black" poster="${isFilled(show.image) ? esc(show.image) : ""}">
            <source src="${esc(embedUrl)}" type="video/mp4">
            Votre navigateur ne supporte pas la lecture de cette vidéo.
          </video>
        </div>
      `;
    } else {
      if (embedUrl.includes("youtube.com/watch?v=")) {
        const videoId = embedUrl.split("v=")[1].split("&")[0];
        embedUrl = `https://www.youtube.com/embed/${videoId}?autoplay=1&rel=0`;
      } else if (embedUrl.includes("youtu.be/")) {
        const videoId = embedUrl.split("youtu.be/")[1].split("?")[0];
        embedUrl = `https://www.youtube.com/embed/${videoId}?autoplay=1&rel=0`;
      }

      wrapper.innerHTML = `
        <div class="relative w-full aspect-video overflow-hidden bg-black border border-[#2e2e2e]">
          <iframe src="${esc(embedUrl)}" title="${esc(show.nom)}" class="absolute inset-0 w-full h-full border-0" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>
        </div>
      `;
    }
  } else {
    wrapper.innerHTML = `
      <div class="aspect-video w-full bg-[#141414] border border-[#2e2e2e] flex flex-col items-center justify-center gap-3 text-center p-8">
        <i data-lucide="video-off" width="36" height="36" class="text-neutral-400"></i>
        <p class="text-sm text-neutral-300 font-bold">Le flux vidéo pour cette émission n’est pas accessible directement.</p>
      </div>
    `;
  }
}

function renderAudioPlayer(show) {
  const wrapper = document.getElementById("player-wrapper");
  if (!wrapper) return;

  wrapper.innerHTML = `
    <div class="bg-[#141414] border-t-4 p-6 sm:p-8 flex flex-col md:flex-row items-center gap-6" style="border-top-color: var(--channel-color, #004dff);">
      <div class="w-full md:w-72 aspect-video flex-shrink-0 bg-black border border-[#2e2e2e] overflow-hidden">
        ${isFilled(show.image)
          ? `<img src="${esc(show.image)}" alt="${esc(show.nom)}" class="w-full h-full object-cover" />`
          : `<div class="w-full h-full flex items-center justify-center text-neutral-400"><i data-lucide="radio" width="40" height="40"></i></div>`
        }
      </div>

      <div class="flex-grow w-full space-y-3 text-center md:text-left">
        <span class="text-xs font-bold uppercase tracking-wider text-neutral-400">Podcast / Flux audio</span>
        <h2 class="text-xl sm:text-2xl font-bold text-white leading-snug">${esc(episodeTitle(show))}</h2>

        ${isFilled(show.podcast_url) ? (() => {
          const spotify = String(show.podcast_url).match(/open\.spotify\.com\/(?:intl-[a-z]+\/)?(episode|show|track|playlist)\/([A-Za-z0-9]+)/);
          if (spotify) {
            return `<iframe src="https://open.spotify.com/embed/${spotify[1]}/${spotify[2]}?theme=0" title="${esc(episodeTitle(show))}" class="w-full border-0" style="height:152px" loading="lazy" allow="autoplay; clipboard-write; encrypted-media; fullscreen; picture-in-picture"></iframe>`;
          }
          return `<audio controls class="w-full">
            <source src="${esc(show.podcast_url)}" type="audio/mpeg">
            Votre navigateur ne prend pas en charge le lecteur audio.
          </audio>`;
        })() : `
          <p class="text-xs font-bold text-neutral-400">Le fichier audio pour ce podcast n’est pas disponible en lecture directe.</p>
        `}
      </div>
    </div>
  `;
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
    .sort((a, b) => {
      const sa = numOr(a.saison, 1), sb = numOr(b.saison, 1);
      if (sa !== sb) return sa - sb;
      const ea = numOr(a.episode, 0), eb = numOr(b.episode, 0);
      if (ea !== eb) return ea - eb;
      return Number(a.id) - Number(b.id);
    });

  const idx = episodes.findIndex(e => String(e.id) === String(currentShow.id));
  const prevEp = idx > 0 ? episodes[idx - 1] : null;
  const nextEp = idx >= 0 && idx < episodes.length - 1 ? episodes[idx + 1] : null;

  const epNav = document.getElementById("episode-nav");
  const prevBtn = document.getElementById("prev-episode-btn");
  const nextBtn = document.getElementById("next-episode-btn");

  if (epNav && prevBtn && nextBtn && (prevEp || nextEp)) {
    epNav.classList.remove("hidden");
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
        ${isFilled(e.image)
          ? `<img src="${esc(e.image)}" alt="" loading="lazy" class="w-24 aspect-video object-cover flex-shrink-0 bg-black" />`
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
    if (typeof lucide !== "undefined") lucide.createIcons();
  }

  if (tabs) {
    tabs.innerHTML = "";
    if (seasons.length > 1) {
      seasons.forEach(season => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.setAttribute("role", "tab");
        btn.dataset.season = season;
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
    ${isFilled(show.image) ? `
      <div class="bbc-show-thumb">
        <img src="${esc(show.image)}" alt="" loading="lazy" />
        <span class="bbc-show-play-tag" aria-hidden="true">
          <i data-lucide="${isPodcast ? "mic" : "play"}" width="15" height="15"></i>
        </span>
      </div>
    ` : ""}
    <div class="p-5 flex flex-col justify-between flex-1 gap-3">
      <div class="space-y-1.5">
        <div class="meta-strip">
          <span class="font-bold text-black">${esc(episodeLabel(show))}</span>
          ${isActive ? `<span class="meta-sep" aria-hidden="true"></span><span class="font-bold text-[#c8102e]">En cours</span>` : ""}
        </div>
        <h3 class="bbc-show-title group-hover:underline underline-offset-4">
          ${esc(episodeTitle(show))}
        </h3>
      </div>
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
  const currentDiffusion = String(currentShow.diffusion_id).trim();

  const uniqueMap = new Map();
  allShows
    .filter(s => String(s.diffusion_id).trim() === currentDiffusion)
    .forEach(show => {
      const key = seriesKey(show);
      if (key === currentKey) return;

      const existing = uniqueMap.get(key);
      if (!existing) {
        uniqueMap.set(key, show);
        return;
      }
      const existingEp = numOr(existing.episode, Infinity);
      const currentEp = numOr(show.episode, Infinity);
      if (currentEp < existingEp) uniqueMap.set(key, show);
    });

  const channelShows = Array.from(uniqueMap.values());

  if (channelShows.length === 0) {
    if (section) section.style.display = "none";
    return;
  }
  if (section) section.style.display = "";

  const colorValue = getChannelColor(broadcaster ? broadcaster.nom : "");

  channelShows.forEach(show => {
    const podcast = isPodcastShow(show, broadcaster);
    const card = document.createElement("article");
    card.className = "bbc-show-card bbc-show-card--on-white";
    card.style.setProperty("--channel-color", colorValue);

    card.innerHTML = `
      ${isFilled(show.image) ? `
        <a href="watch.html?id=${encodeURIComponent(show.id)}" class="bbc-show-thumb">
          <img src="${esc(show.image)}" alt="${esc(show.nom)}" loading="lazy" />
          ${broadcaster && isFilled(broadcaster.logo) ? `
            <span class="bbc-show-bug">
              <img src="${esc(broadcaster.logo)}" alt="${esc(broadcaster.nom)}" class="h-4 w-auto object-contain" />
            </span>
          ` : ""}
          <span class="bbc-show-play-tag" aria-hidden="true">
            <i data-lucide="${podcast ? "headphones" : "play"}" width="15" height="15"></i>
          </span>
        </a>
      ` : ""}

      <div class="p-5 flex flex-col justify-between flex-1 gap-4">
        <div class="space-y-2">
          <div class="meta-strip">
            <span class="font-bold text-black">${esc(broadcaster ? broadcaster.nom : "Zapping")}</span>
            <span class="meta-sep" aria-hidden="true"></span>
            <span>${esc(isFilled(show.production) ? show.production : "Programme")}</span>
          </div>

          <h3 class="bbc-show-title">
            <a href="watch.html?id=${encodeURIComponent(show.id)}">${esc(show.nom)}</a>
          </h3>

          <p class="text-sm text-[#525252] leading-relaxed line-clamp-2">${esc(show.description || "")}</p>
        </div>

        <div class="pt-2 border-t border-[#e2e2e2]">
          <a href="watch.html?id=${encodeURIComponent(show.id)}" class="text-xs font-bold uppercase tracking-wider text-black hover:text-[#c8102e] inline-flex items-center gap-1.5 transition-colors">
            <span>${podcast ? "Écouter" : "Regarder"}</span>
            <i data-lucide="arrow-right" width="14" height="14"></i>
          </a>
        </div>
      </div>
    `;

    grid.appendChild(card);
  });
}

function renderError(message) {
  const wrapper = document.getElementById("player-wrapper");

  if (wrapper) {
    wrapper.innerHTML = `
      <div class="aspect-video w-full bg-[#141414] border-t-4 border-[#c8102e] flex flex-col items-center justify-center gap-4 text-center p-8">
        <i data-lucide="alert-circle" width="36" height="36" class="text-[#c8102e]"></i>
        <p class="text-sm font-bold text-white">${esc(message)}</p>
        <a href="index.html" class="inline-block mt-1 px-5 py-2.5 bg-white text-black text-xs font-bold uppercase tracking-wider hover:bg-[#c8102e] hover:text-white transition-colors">
          Retourner au catalogue Zapping
        </a>
      </div>
    `;
  }

  ["episode-panel", "episodes-section", "channel-shows-section", "episode-nav"].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = "none";
  });

  const title = document.getElementById("media-title");
  if (title) title.textContent = "Contenu indisponible";

  if (typeof lucide !== "undefined") lucide.createIcons();
}
