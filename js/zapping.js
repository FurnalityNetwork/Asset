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

let allShowsData = [];
let allDiffusionsData = [];
let activeFormatFilter = "ALL";
let activeChannelFilter = "ALL";
let activeSearchQuery = "";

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

function readHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

function clearHistory() {
  try {
    localStorage.removeItem(HISTORY_STORAGE_KEY);
  } catch (e) {}
  renderContinueWatching(allShowsData, allDiffusionsData);
}

function applyUrlParams() {
  const params = new URLSearchParams(window.location.search);
  const fmt = (params.get("format") || "").toUpperCase();
  const channel = params.get("channel");
  const q = params.get("q");

  if (fmt === "VIDEO" || fmt === "PODCAST") {
    activeFormatFilter = fmt;
  }
  if (channel) {
    activeChannelFilter = String(channel).trim();
  }
  if (q) {
    activeSearchQuery = String(q).trim().toLowerCase();
  }
}

function syncFilterUI() {
  const searchInput = document.getElementById("shows-search");
  const subnavSearch = document.getElementById("subnav-search");
  const channelSelect = document.getElementById("shows-channel-filter");
  const formatBtns = document.querySelectorAll(".format-filter-btn");

  if (searchInput && searchInput.value.toLowerCase() !== activeSearchQuery) {
    searchInput.value = activeSearchQuery;
  }
  if (subnavSearch && subnavSearch.value.toLowerCase() !== activeSearchQuery) {
    subnavSearch.value = activeSearchQuery;
  }
  if (channelSelect) {
    channelSelect.value = activeChannelFilter;
  }

  formatBtns.forEach(btn => {
    const isSelected = btn.dataset.format === activeFormatFilter;
    btn.className = `format-filter-btn flex-1 text-xs font-bold uppercase tracking-wider transition-colors ${
      isSelected ? "bg-black text-white" : "text-[#525252] hover:text-black"
    }`;
  });
}

async function loadZappingData() {
  applyUrlParams();

  try {
    const workerUrl = typeof CLOUDFLARE_WORKER_URL !== "undefined" ? CLOUDFLARE_WORKER_URL : DEFAULT_WORKER_URL;

    const [resDiff, resShows] = await Promise.all([
      fetch(`${workerUrl}/api/diffusions`),
      fetch(`${workerUrl}/api/shows`)
    ]);

    if (resDiff.ok) {
      allDiffusionsData = await resDiff.json();
      renderChannels(allDiffusionsData);
      populateChannelFilter(allDiffusionsData);
    }

    if (resShows.ok) {
      allShowsData = await resShows.json();
      initFilterControls();
      syncFilterUI();
      renderFeaturedShows(allShowsData, allDiffusionsData);
      renderContinueWatching(allShowsData, allDiffusionsData);
      renderChannelRails(allShowsData, allDiffusionsData);
      renderShows(allShowsData, allDiffusionsData);
      if (typeof lucide !== "undefined") lucide.createIcons();
    }
  } catch (err) {
    console.error("Erreur de chargement Zapping:", err);
  }
}

// Section 2 : Antennes En Direct -> redirection vers watch.html?live=<id>
function renderChannels(items) {
  const tvGrid = document.getElementById("tv-channels-grid");
  const radioGrid = document.getElementById("radio-channels-grid");
  if (!tvGrid || !radioGrid) return;

  tvGrid.innerHTML = "";
  radioGrid.innerHTML = "";

  items.forEach(item => {
    const status = String(item.status || "").trim().toUpperCase();
    if (status === "ARCHIVE" || status === "ARCHIVED" || status === "BONUS") return;

    const isActive = status === "TRUE";
    const colorValue = getChannelColor(item.nom);
    const hasLink = isActive && isFilled(item.stream_url);
    const isRadio = item.role === "RDO";

    const card = document.createElement(hasLink ? "a" : "div");
    if (hasLink) {
      card.href = `watch.html?live=${encodeURIComponent(item.id)}`;
    }

    card.className = `bbc-channel-card p-5 ${
      hasLink ? "cursor-pointer" : "opacity-55 grayscale cursor-not-allowed"
    }`;
    card.style.setProperty("--channel-color", colorValue);

    card.innerHTML = `
      <div class="flex items-center justify-between gap-2 mb-4">
        ${hasLink
          ? `<span class="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#c8102e]">
               <span class="bbc-live-dot" aria-hidden="true"></span>En direct
             </span>`
          : `<span class="text-[11px] font-bold uppercase tracking-wider text-[#737373]">Hors antenne</span>`
        }
        ${hasLink ? `<i data-lucide="${isRadio ? "headphones" : "play"}" width="14" height="14" class="text-[#525252]"></i>` : ""}
      </div>
      <div class="h-12 w-full flex items-center justify-center my-1">
        <img
          src="${esc(item.logo)}"
          alt="${esc(item.nom)}"
          class="max-h-full max-w-full object-contain"
          onerror="this.onerror=null; this.parentElement.innerHTML='<span class=\\'text-xs font-bold text-black\\'>${esc(item.nom)}</span>';"
        />
      </div>
      <div class="mt-4 pt-3 border-t border-[#f0f0f0] flex items-center justify-between gap-2">
        <span class="text-xs font-bold text-black truncate">${esc(item.nom)}</span>
        ${hasLink ? `<span class="bbc-channel-cta px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider bg-[#f8f8f8] text-black transition-colors">${isRadio ? "Écouter" : "Regarder"}</span>` : ""}
      </div>
    `;

    if (item.role === "TV") {
      tvGrid.appendChild(card);
    } else if (item.role === "RDO") {
      radioGrid.appendChild(card);
    }
  });
}

function populateChannelFilter(diffusions) {
  const select = document.getElementById("shows-channel-filter");
  if (!select) return;

  const seen = new Set();
  diffusions.forEach(d => {
    const id = String(d.id).trim();
    if (!id || seen.has(id)) return;
    seen.add(id);
    const opt = document.createElement("option");
    opt.value = id;
    opt.textContent = d.nom;
    select.appendChild(opt);
  });
}

function initFilterControls() {
  const searchInput = document.getElementById("shows-search");
  const subnavSearch = document.getElementById("subnav-search");
  const subnavForm = document.getElementById("subnav-search-form");
  const channelSelect = document.getElementById("shows-channel-filter");
  const formatBtns = document.querySelectorAll(".format-filter-btn");
  const subnavLinks = document.querySelectorAll("[data-subnav]");
  const clearBtn = document.getElementById("clear-history-btn");

  const handleSearch = value => {
    activeSearchQuery = String(value || "").trim().toLowerCase();
    syncFilterUI();
    renderShows(allShowsData, allDiffusionsData);
  };

  if (searchInput) {
    searchInput.addEventListener("input", e => handleSearch(e.target.value));
  }

  if (subnavSearch) {
    subnavSearch.addEventListener("input", e => handleSearch(e.target.value));
  }

  if (subnavForm) {
    subnavForm.addEventListener("submit", e => {
      e.preventDefault();
      const target = document.getElementById("programmes");
      if (target) target.scrollIntoView({ behavior: "smooth" });
    });
  }

  if (channelSelect) {
    channelSelect.addEventListener("change", e => {
      activeChannelFilter = e.target.value;
      renderShows(allShowsData, allDiffusionsData);
    });
  }

  formatBtns.forEach(btn => {
    btn.addEventListener("click", () => {
      activeFormatFilter = btn.dataset.format || "ALL";
      syncFilterUI();
      renderShows(allShowsData, allDiffusionsData);
    });
  });

  subnavLinks.forEach(link => {
    link.addEventListener("click", () => {
      subnavLinks.forEach(l => l.classList.remove("active"));
      link.classList.add("active");

      const mode = link.dataset.subnav;
      if (mode === "ALL" || mode === "VIDEO" || mode === "PODCAST") {
        activeFormatFilter = mode;
        syncFilterUI();
        renderShows(allShowsData, allDiffusionsData);
      }
    });
  });

  if (clearBtn) {
    clearBtn.addEventListener("click", clearHistory);
  }
}

function buildUniqueSeriesList(shows) {
  const seriesStatsMap = new Map();
  shows.forEach(show => {
    const key = seriesKey(show);
    const stat = seriesStatsMap.get(key) || { count: 0, seasons: new Set() };
    stat.count += 1;
    if (isFilled(show.saison)) stat.seasons.add(String(show.saison).trim());
    seriesStatsMap.set(key, stat);
  });

  const uniqueShowsMap = new Map();
  shows.forEach(show => {
    const key = seriesKey(show);
    const existing = uniqueShowsMap.get(key);
    if (!existing) {
      uniqueShowsMap.set(key, show);
      return;
    }
    const existingEp = numOr(existing.episode, Infinity);
    const currentEp = numOr(show.episode, Infinity);
    if (currentEp < existingEp) {
      uniqueShowsMap.set(key, show);
    }
  });

  return {
    list: Array.from(uniqueShowsMap.values()),
    statsMap: seriesStatsMap
  };
}

function createShowCardElement(show, broadcaster, stat, options = {}) {
  const { extraClass = "", onWhite = false } = options;
  const colorValue = getChannelColor(broadcaster ? broadcaster.nom : "");
  const podcast = isPodcastShow(show, broadcaster);
  const epCountLabel = stat && stat.count > 1 ? `${stat.count} épisodes` : "";

  const card = document.createElement("article");
  card.className = `bbc-show-card ${onWhite ? "bbc-show-card--on-white" : ""} ${extraClass}`.trim();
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
          <span>${esc(isFilled(show.production) ? show.production : (podcast ? "Podcast" : "Programme"))}</span>
          ${epCountLabel ? `<span class="meta-sep" aria-hidden="true"></span><span>${esc(epCountLabel)}</span>` : ""}
        </div>

        <h3 class="bbc-show-title">
          <a href="watch.html?id=${encodeURIComponent(show.id)}">${esc(show.nom)}</a>
        </h3>

        <p class="text-sm text-[#525252] leading-relaxed line-clamp-2">
          ${esc(show.description || "Aucune description disponible.")}
        </p>
      </div>

      <div class="pt-2 border-t border-[#e2e2e2] flex items-center justify-between">
        <a href="watch.html?id=${encodeURIComponent(show.id)}" class="text-xs font-bold uppercase tracking-wider text-black hover:text-[#c8102e] inline-flex items-center gap-1.5 transition-colors">
          <span>${podcast ? "Écouter" : "Regarder"}</span>
          <i data-lucide="arrow-right" width="14" height="14"></i>
        </a>
      </div>
    </div>
  `;

  return card;
}

// Section 3 : Reprendre la lecture
function renderContinueWatching(shows, diffusions) {
  const section = document.getElementById("continue-watching");
  const grid = document.getElementById("continue-grid");
  const subnavLink = document.getElementById("subnav-continue");
  if (!section || !grid) return;

  const historyIds = readHistory();
  if (!historyIds.length) {
    section.classList.add("hidden");
    if (subnavLink) subnavLink.classList.add("hidden");
    return;
  }

  const items = historyIds
    .map(id => shows.find(s => String(s.id) === String(id)))
    .filter(Boolean)
    .slice(0, 3);

  if (!items.length) {
    section.classList.add("hidden");
    if (subnavLink) subnavLink.classList.add("hidden");
    return;
  }

  section.classList.remove("hidden");
  if (subnavLink) subnavLink.classList.remove("hidden");
  grid.innerHTML = "";

  items.forEach(show => {
    const broadcaster = findBroadcaster(diffusions, show);
    const colorValue = getChannelColor(broadcaster ? broadcaster.nom : "");
    const podcast = isPodcastShow(show, broadcaster);

    const epTag = isFilled(show.episode_name)
      ? show.episode_name
      : (isFilled(show.episode) ? `Épisode ${show.episode}` : "En cours");

    const card = document.createElement("article");
    card.className = "bbc-show-card bbc-show-card--on-white";
    card.style.setProperty("--channel-color", colorValue);

    card.innerHTML = `
      ${isFilled(show.image) ? `
        <a href="watch.html?id=${encodeURIComponent(show.id)}" class="bbc-show-thumb">
          <img src="${esc(show.image)}" alt="${esc(show.nom)}" loading="lazy" />
          <span class="bbc-show-play-tag" aria-hidden="true">
            <i data-lucide="${podcast ? "headphones" : "play"}" width="15" height="15"></i>
          </span>
        </a>
      ` : ""}
      <div class="p-5 flex flex-col justify-between flex-1 gap-3">
        <div class="space-y-1.5">
          <div class="meta-strip">
            <span class="font-bold text-black">${esc(broadcaster ? broadcaster.nom : "Zapping")}</span>
            <span class="meta-sep" aria-hidden="true"></span>
            <span>${esc(epTag)}</span>
          </div>
          <h3 class="bbc-show-title">
            <a href="watch.html?id=${encodeURIComponent(show.id)}">${esc(show.nom)}</a>
          </h3>
        </div>
        <div class="pt-2 border-t border-[#e2e2e2]">
          <a href="watch.html?id=${encodeURIComponent(show.id)}" class="text-xs font-bold uppercase tracking-wider text-black hover:text-[#c8102e] inline-flex items-center gap-1.5 transition-colors">
            <span>Reprendre</span>
            <i data-lucide="arrow-right" width="14" height="14"></i>
          </a>
        </div>
      </div>
    `;
    grid.appendChild(card);
  });
}

// Section 4 : Rails horizontaux par chaîne
function renderChannelRails(shows, diffusions) {
  const section = document.getElementById("chaines-rails");
  const container = document.getElementById("channel-rails-container");
  if (!section || !container) return;

  const { list, statsMap } = buildUniqueSeriesList(shows);
  container.innerHTML = "";

  let renderedRails = 0;

  diffusions.forEach(diff => {
    const status = String(diff.status || "").trim().toUpperCase();
    if (status === "ARCHIVE" || status === "ARCHIVED") return;

    const channelShows = list.filter(s => String(s.diffusion_id).trim() === String(diff.id).trim());
    if (channelShows.length === 0) return;

    renderedRails += 1;
    const colorValue = getChannelColor(diff.nom);
    const railId = `rail-track-${esc(diff.id)}`;

    const block = document.createElement("div");
    block.className = "space-y-5";
    block.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-[#e2e2e2]">
        <div class="flex items-center gap-3">
          <span class="w-1.5 h-6 block flex-shrink-0" style="background-color: ${esc(colorValue)};"></span>
          ${isFilled(diff.logo) ? `<img src="${esc(diff.logo)}" alt="${esc(diff.nom)}" class="h-6 w-auto object-contain" />` : ""}
          <h3 class="text-lg sm:text-xl font-bold tracking-tight text-black">${esc(diff.nom)}</h3>
        </div>
        <div class="flex items-center gap-2">
          <button type="button" data-filter-channel="${esc(diff.id)}" class="text-xs font-bold text-black hover:text-[#c8102e] hover:underline underline-offset-4 mr-2">
            Tout voir (${channelShows.length})
          </button>
          <button type="button" data-rail-scroll="${railId}" data-dir="-1" class="h-8 w-8 inline-flex items-center justify-center bg-white border border-[#d8d8d8] text-black hover:bg-black hover:text-white hover:border-black transition-colors" aria-label="Défiler à gauche">
            <i data-lucide="chevron-left" width="15" height="15"></i>
          </button>
          <button type="button" data-rail-scroll="${railId}" data-dir="1" class="h-8 w-8 inline-flex items-center justify-center bg-white border border-[#d8d8d8] text-black hover:bg-black hover:text-white hover:border-black transition-colors" aria-label="Défiler à droite">
            <i data-lucide="chevron-right" width="15" height="15"></i>
          </button>
        </div>
      </div>
      <div id="${railId}" class="bbc-rail-track"></div>
    `;

    const track = block.querySelector(`#${railId}`);
    channelShows.forEach(show => {
      const stat = statsMap.get(seriesKey(show));
      track.appendChild(createShowCardElement(show, diff, stat, { extraClass: "bbc-rail-item" }));
    });

    container.appendChild(block);
  });

  if (renderedRails === 0) {
    section.classList.add("hidden");
    return;
  }

  section.classList.remove("hidden");

  container.querySelectorAll("[data-rail-scroll]").forEach(btn => {
    btn.addEventListener("click", () => {
      const track = document.getElementById(btn.dataset.railScroll);
      if (!track) return;
      const dir = Number(btn.dataset.dir) || 1;
      track.scrollBy({ left: dir * 660, behavior: "smooth" });
    });
  });

  container.querySelectorAll("[data-filter-channel]").forEach(btn => {
    btn.addEventListener("click", () => {
      activeChannelFilter = btn.dataset.filterChannel;
      syncFilterUI();
      renderShows(allShowsData, allDiffusionsData);
      const target = document.getElementById("programmes");
      if (target) target.scrollIntoView({ behavior: "smooth" });
    });
  });
}

// Section 5 : Catalogue filtrable
function renderShows(shows, diffusions) {
  const showsGrid = document.getElementById("shows-grid");
  const countEl = document.getElementById("shows-count");
  if (!showsGrid) return;
  showsGrid.innerHTML = "";

  const { list: baseList, statsMap } = buildUniqueSeriesList(shows);
  let list = baseList;

  if (activeChannelFilter !== "ALL") {
    list = list.filter(s => String(s.diffusion_id).trim() === String(activeChannelFilter).trim());
  }

  if (activeFormatFilter !== "ALL") {
    list = list.filter(s => {
      const broadcaster = findBroadcaster(diffusions, s);
      const pod = isPodcastShow(s, broadcaster);
      return activeFormatFilter === "PODCAST" ? pod : !pod;
    });
  }

  if (activeSearchQuery) {
    list = list.filter(s => {
      const haystack = `${s.nom || ""} ${s.description || ""} ${s.production || ""}`.toLowerCase();
      return haystack.includes(activeSearchQuery);
    });
  }

  if (countEl) {
    countEl.textContent = `${list.length} programme${list.length > 1 ? "s" : ""}`;
  }

  if (!list.length) {
    showsGrid.innerHTML = `
      <div class="col-span-full p-8 bg-[#f8f8f8] border-t-4 border-black text-center text-sm font-bold text-[#525252]">
        Aucun programme ne correspond aux filtres sélectionnés.
      </div>
    `;
    return;
  }

  list.forEach(show => {
    const broadcaster = findBroadcaster(diffusions, show);
    const stat = statsMap.get(seriesKey(show));
    showsGrid.appendChild(createShowCardElement(show, broadcaster, stat, { onWhite: true }));
  });
}

// Section 1 : Hero À la une BBC iPlayer + Bandeau secondaire
function renderFeaturedShows(shows, diffusions) {
  const slider = document.getElementById("featured-slider");
  const controls = document.getElementById("featured-controls");
  const counter = document.getElementById("featured-counter");
  const dotsWrap = document.getElementById("featured-dots");
  const secondaryStrip = document.getElementById("featured-secondary-strip");
  const prevBtn = document.getElementById("slider-prev");
  const nextBtn = document.getElementById("slider-next");
  if (!slider) return;

  let featured = shows.filter(s => String(s.is_featured).toUpperCase() === "TRUE");
  if (featured.length === 0 && shows.length > 0) {
    featured = shows.slice(0, 4);
  }

  slider.innerHTML = "";
  if (dotsWrap) dotsWrap.innerHTML = "";

  if (featured.length === 0) {
    slider.style.display = "none";
    if (controls) controls.classList.add("hidden");
    return;
  }
  slider.style.display = "flex";

  featured.forEach((show, idx) => {
    const broadcaster = findBroadcaster(diffusions, show);
    const podcast = isPodcastShow(show, broadcaster);
    const colorValue = getChannelColor(broadcaster ? broadcaster.nom : "");

    const slide = document.createElement("article");
    slide.className = "bbc-hero-slide";
    slide.style.setProperty("--slide-color", colorValue);

    slide.innerHTML = `
      <div class="lg:col-span-5 p-6 sm:p-8 flex flex-col justify-between gap-6 order-2 lg:order-1">
        <div class="space-y-3">
          <div class="flex flex-wrap items-center gap-3">
            ${broadcaster && isFilled(broadcaster.logo) ? `
              <span class="inline-flex items-center bg-white px-2.5 py-1">
                <img src="${esc(broadcaster.logo)}" alt="${esc(broadcaster.nom)}" class="h-4 w-auto object-contain" />
              </span>
            ` : (broadcaster ? `<span class="px-2 py-0.5 text-xs font-bold uppercase tracking-wider text-white" style="background-color: ${esc(colorValue)};">${esc(broadcaster.nom)}</span>` : "")}
            <span class="text-xs font-bold uppercase tracking-wider text-neutral-400">
              ${esc(isFilled(show.production) ? show.production : (podcast ? "Podcast" : "Programme à la une"))}
            </span>
          </div>

          <h2 class="text-2xl sm:text-3xl font-bold text-white leading-tight">
            <a href="watch.html?id=${encodeURIComponent(show.id)}" class="hover:underline underline-offset-4">
              ${esc(show.nom)}
            </a>
          </h2>

          <p class="text-sm text-neutral-300 leading-relaxed line-clamp-3">
            ${esc(show.description || "")}
          </p>
        </div>

        <div>
          <a href="watch.html?id=${encodeURIComponent(show.id)}" class="inline-flex items-center gap-2.5 bg-white text-black hover:bg-[#c8102e] hover:text-white text-xs font-bold uppercase tracking-wider px-5 py-3 transition-colors">
            <i data-lucide="${podcast ? "headphones" : "play"}" width="15" height="15"></i>
            <span>${podcast ? "Écouter maintenant" : "Regarder maintenant"}</span>
          </a>
        </div>
      </div>

      <a href="watch.html?id=${encodeURIComponent(show.id)}" class="lg:col-span-7 bbc-hero-media block order-1 lg:order-2">
        ${isFilled(show.image)
          ? `<img src="${esc(show.image)}" alt="${esc(show.nom)}" />`
          : `<div class="w-full h-full flex items-center justify-center text-neutral-600"><i data-lucide="tv" width="48" height="48"></i></div>`
        }
      </a>
    `;
    slider.appendChild(slide);

    if (dotsWrap && featured.length > 1) {
      const dot = document.createElement("button");
      dot.type = "button";
      dot.ariaLabel = `Programme ${idx + 1}`;
      dot.className = `h-1.5 transition-all ${idx === 0 ? "w-10 bg-[#c8102e]" : "w-4 bg-[#2e2e2e] hover:bg-neutral-500"}`;
      dot.addEventListener("click", () => {
        const gap = parseFloat(getComputedStyle(slider).columnGap) || 24;
        const stepW = slider.children[0].getBoundingClientRect().width + gap;
        slider.scrollTo({ left: idx * stepW, behavior: "smooth" });
      });
      dotsWrap.appendChild(dot);
    }
  });

  if (secondaryStrip) {
    const { list: uniqueSeries } = buildUniqueSeriesList(shows);
    const heroIds = new Set(featured.map(f => String(f.id)));
    const secondaryPicks = uniqueSeries.filter(s => !heroIds.has(String(s.id))).slice(0, 3);

    if (secondaryPicks.length > 0) {
      secondaryStrip.classList.remove("hidden");
      secondaryStrip.innerHTML = "";
      secondaryPicks.forEach(item => {
        const b = findBroadcaster(diffusions, item);
        const col = getChannelColor(b ? b.nom : "");
        const card = document.createElement("a");
        card.href = `watch.html?id=${encodeURIComponent(item.id)}`;
        card.className = "bg-[#141414] hover:bg-[#1f1f1f] border-t-2 p-4 flex items-center gap-4 transition-colors group";
        card.style.borderTopColor = col;
        card.innerHTML = `
          ${isFilled(item.image)
            ? `<img src="${esc(item.image)}" alt="" class="w-24 aspect-video object-cover flex-shrink-0 bg-black" loading="lazy" />`
            : `<div class="w-24 aspect-video bg-black flex items-center justify-center flex-shrink-0 text-neutral-500"><i data-lucide="play" width="16" height="16"></i></div>`
          }
          <div class="min-w-0">
            <p class="text-[11px] font-bold uppercase tracking-wider text-neutral-400 truncate">${esc(b ? b.nom : "Zapping")}</p>
            <h3 class="text-sm font-bold text-white leading-snug group-hover:underline underline-offset-4 line-clamp-2 mt-0.5">${esc(item.nom)}</h3>
          </div>
        `;
        secondaryStrip.appendChild(card);
      });
    }
  }

  if (controls) {
    controls.classList.toggle("hidden", featured.length < 2);
  }
  if (counter) {
    counter.textContent = `1 / ${featured.length}`;
  }

  const goStep = dir => {
    if (slider.children.length < 2) return;
    const gap = parseFloat(getComputedStyle(slider).columnGap) || 24;
    const amount = slider.children[0].getBoundingClientRect().width + gap;
    const atEnd = slider.scrollLeft + slider.clientWidth >= slider.scrollWidth - 4;
    const atStart = slider.scrollLeft <= 4;
    if (dir > 0) {
      slider.scrollTo({ left: atEnd ? 0 : slider.scrollLeft + amount, behavior: "smooth" });
    } else {
      slider.scrollTo({ left: atStart ? slider.scrollWidth : slider.scrollLeft - amount, behavior: "smooth" });
    }
  };

  if (prevBtn) prevBtn.onclick = () => goStep(-1);
  if (nextBtn) nextBtn.onclick = () => goStep(1);

  if (featured.length > 1) {
    slider.addEventListener("scroll", () => {
      const gap = parseFloat(getComputedStyle(slider).columnGap) || 24;
      const stepW = slider.children[0].getBoundingClientRect().width + gap;
      const activeIdx = Math.min(featured.length - 1, Math.max(0, Math.round(slider.scrollLeft / stepW)));
      if (counter) counter.textContent = `${activeIdx + 1} / ${featured.length}`;
      if (dotsWrap) {
        Array.from(dotsWrap.children).forEach((d, i) => {
          d.className = `h-1.5 transition-all ${i === activeIdx ? "w-10 bg-[#c8102e]" : "w-4 bg-[#2e2e2e] hover:bg-neutral-500"}`;
        });
      }
    }, { passive: true });
  }

  startSliderAutoplay(slider);
}

function startSliderAutoplay(slider, delay = 6500) {
  clearInterval(slider._autoplay);
  if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  if (slider.children.length < 2) return;

  const step = () => {
    if (slider.scrollWidth <= slider.clientWidth + 4) return;
    const gap = parseFloat(getComputedStyle(slider).columnGap) || 24;
    const amount = slider.children[0].getBoundingClientRect().width + gap;
    const atEnd = slider.scrollLeft + slider.clientWidth >= slider.scrollWidth - 4;
    slider.scrollTo({ left: atEnd ? 0 : slider.scrollLeft + amount, behavior: "smooth" });
  };

  const start = () => { clearInterval(slider._autoplay); slider._autoplay = setInterval(step, delay); };
  const stop = () => clearInterval(slider._autoplay);

  slider.addEventListener("mouseenter", stop);
  slider.addEventListener("mouseleave", start);
  slider.addEventListener("touchstart", stop, { passive: true });
  slider.addEventListener("touchend", () => setTimeout(start, delay), { passive: true });
  start();
}

document.addEventListener("DOMContentLoaded", () => {
  loadZappingData();
});
