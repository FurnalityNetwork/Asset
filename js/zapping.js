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
  "--rdo-primary": "#5A189A",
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
  if (!name) return "#111827";
  const lower = String(name).trim().toLowerCase();
  const key = Object.keys(CHANNEL_COLOR_VARS).find(k => lower.startsWith(k.toLowerCase()));
  if (!key) return "#111827";
  const varName = CHANNEL_COLOR_VARS[key];
  const fromCss = getComputedStyle(document.documentElement).getPropertyValue(varName).trim();
  return fromCss || CHANNEL_COLOR_FALLBACKS[varName] || "#111827";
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
    btn.className = `format-filter-btn flex-1 py-2.5 text-[11px] font-bold uppercase tracking-wider transition-colors ${
      isSelected ? "bg-black text-white" : "text-gray-600 hover:text-black"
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

// Section EN DIRECT (style France.tv Directs)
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

    const card = document.createElement(hasLink ? "a" : "div");
    if (hasLink) {
      card.href = item.stream_url;
      card.target = "_blank";
      card.rel = "noopener noreferrer";
    }

    card.className = `channel-card flex flex-col justify-between p-5 bg-white border border-gray-200 transition-all duration-200 ${
      hasLink ? "hover:border-black hover:shadow-md cursor-pointer hover:-translate-y-0.5" : "opacity-55 grayscale cursor-not-allowed"
    }`;
    card.style.setProperty("--channel-color", colorValue);

    card.innerHTML = `
      <div class="flex items-center justify-between gap-2 mb-3">
        ${hasLink
          ? `<span class="inline-flex items-center gap-1.5 text-[10px] font-extrabold uppercase tracking-wider text-black">
               <span class="live-dot" aria-hidden="true"></span>Direct
             </span>`
          : `<span class="text-[10px] font-mono uppercase tracking-wider text-gray-400">Hors antenne</span>`
        }
        ${hasLink ? `<i data-lucide="arrow-up-right" class="w-3.5 h-3.5 text-gray-400"></i>` : ""}
      </div>
      <div class="h-12 w-full flex items-center justify-center my-1">
        <img
          src="${esc(item.logo)}"
          alt="${esc(item.nom)}"
          class="max-h-full max-w-full object-contain"
          onerror="this.onerror=null; this.parentElement.innerHTML='<span class=\\'text-xs font-bold text-gray-500\\'>${esc(item.nom)}</span>';"
        />
      </div>
      <p class="mt-3 text-[11px] font-bold text-center text-gray-700 truncate">${esc(item.nom)}</p>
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
    subnavSearch.addEventListener("input", e => {
      handleSearch(e.target.value);
    });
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

function createShowCardElement(show, broadcaster, stat, extraClass = "") {
  const colorValue = getChannelColor(broadcaster ? broadcaster.nom : "");
  const podcast = isPodcastShow(show, broadcaster);
  const epCountLabel = stat && stat.count > 1 ? `${stat.count} épisodes` : "";

  const card = document.createElement("article");
  card.className = `show-card ${extraClass}`.trim();
  card.style.setProperty("--channel-color", colorValue);

  card.innerHTML = `
    ${isFilled(show.image) ? `
      <a href="watch.html?id=${encodeURIComponent(show.id)}" class="show-image-container block">
        <img src="${esc(show.image)}" alt="${esc(show.nom)}" class="show-image" loading="lazy" />
        ${broadcaster && isFilled(broadcaster.logo) ? `
          <span class="show-image-bug">
            <img src="${esc(broadcaster.logo)}" alt="${esc(broadcaster.nom)}" class="h-4 w-auto object-contain" />
          </span>
        ` : ""}
      </a>
    ` : ""}

    <div class="show-body">
      <div class="show-header">
        <span class="show-category">${esc(isFilled(show.production) ? show.production : (podcast ? "Podcast" : "Programme"))}${epCountLabel ? ` · ${esc(epCountLabel)}` : ""}</span>
        ${broadcaster ? `<span class="show-channel-badge">${esc(broadcaster.nom)}</span>` : ""}
      </div>

      <h4 class="show-title">
        <a href="watch.html?id=${encodeURIComponent(show.id)}" class="hover:underline">${esc(show.nom)}</a>
      </h4>

      <p class="show-desc line-clamp-2">${esc(show.description || "Aucune description disponible.")}</p>

      <div class="show-actions">
        <a href="watch.html?id=${encodeURIComponent(show.id)}" class="show-action-btn">
          ${podcast ? "Écouter" : "Regarder"}
        </a>
      </div>
    </div>
  `;

  return card;
}

// Reprendre la lecture (BBC iPlayer)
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

    const card = document.createElement("article");
    card.className = "show-card";
    card.style.setProperty("--channel-color", colorValue);

    const epTag = isFilled(show.episode_name)
      ? show.episode_name
      : (isFilled(show.episode) ? `Épisode ${show.episode}` : show.nom);

    card.innerHTML = `
      ${isFilled(show.image) ? `
        <a href="watch.html?id=${encodeURIComponent(show.id)}" class="show-image-container block">
          <img src="${esc(show.image)}" alt="${esc(show.nom)}" class="show-image" loading="lazy" />
        </a>
      ` : ""}
      <div class="show-body">
        <div class="show-header">
          <span class="show-category">${esc(epTag)}</span>
          ${broadcaster ? `<span class="show-channel-badge">${esc(broadcaster.nom)}</span>` : ""}
        </div>
        <h4 class="show-title">${esc(show.nom)}</h4>
        <div class="show-actions">
          <a href="watch.html?id=${encodeURIComponent(show.id)}" class="show-action-btn">
            Reprendre (${podcast ? "Écouter" : "Regarder"})
          </a>
        </div>
      </div>
    `;
    grid.appendChild(card);
  });
}

// Rails horizontaux par chaîne (style France.tv)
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
    block.className = "space-y-4";
    block.innerHTML = `
      <div class="flex items-center justify-between gap-4 border-b border-gray-200 pb-3">
        <div class="flex items-center gap-3">
          <span class="w-1.5 h-6 block flex-shrink-0" style="background-color: ${esc(colorValue)};"></span>
          ${isFilled(diff.logo) ? `<img src="${esc(diff.logo)}" alt="${esc(diff.nom)}" class="h-6 w-auto object-contain" />` : ""}
          <h3 class="text-lg md:text-xl font-extrabold text-black tracking-tight">${esc(diff.nom)}</h3>
        </div>
        <div class="flex items-center gap-2">
          <button type="button" data-filter-channel="${esc(diff.id)}" class="text-[11px] font-bold uppercase tracking-wider text-gray-500 hover:text-black mr-2">
            Tout voir (${channelShows.length})
          </button>
          <button type="button" data-rail-scroll="${railId}" data-dir="-1" class="h-8 w-8 inline-flex items-center justify-center border border-gray-200 bg-white hover:border-black transition-colors" aria-label="Défiler à gauche">
            <i data-lucide="chevron-left" width="15" height="15"></i>
          </button>
          <button type="button" data-rail-scroll="${railId}" data-dir="1" class="h-8 w-8 inline-flex items-center justify-center border border-gray-200 bg-white hover:border-black transition-colors" aria-label="Défiler à droite">
            <i data-lucide="chevron-right" width="15" height="15"></i>
          </button>
        </div>
      </div>
      <div id="${railId}" class="channel-rail-track"></div>
    `;

    const track = block.querySelector(`#${railId}`);
    channelShows.forEach(show => {
      const stat = statsMap.get(seriesKey(show));
      track.appendChild(createShowCardElement(show, diff, stat, "channel-rail-item"));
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
      track.scrollBy({ left: dir * 640, behavior: "smooth" });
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

// Catalogue filtrable (BBC iPlayer)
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
      <div class="col-span-full p-8 bg-white border border-gray-200 text-center text-xs font-mono text-gray-500">
        Aucun programme ne correspond aux filtres sélectionnés.
      </div>
    `;
    return;
  }

  list.forEach(show => {
    const broadcaster = findBroadcaster(diffusions, show);
    const stat = statsMap.get(seriesKey(show));
    showsGrid.appendChild(createShowCardElement(show, broadcaster, stat));
  });
}

// Hero À la une (France.tv glow + BBC iPlayer carousel)
function renderFeaturedShows(shows, diffusions) {
  const heroSection = document.getElementById("accueil");
  const slider = document.getElementById("featured-slider");
  const controls = document.getElementById("featured-controls");
  const dotsWrap = document.getElementById("featured-dots");
  const prevBtn = document.getElementById("slider-prev");
  const nextBtn = document.getElementById("slider-next");
  if (!slider) return;

  let featured = shows.filter(s => String(s.is_featured).toUpperCase() === "TRUE");
  if (featured.length === 0 && shows.length > 0) {
    featured = shows.slice(0, 3);
  }

  slider.innerHTML = "";
  if (dotsWrap) dotsWrap.innerHTML = "";

  if (featured.length === 0) {
    slider.style.display = "none";
    if (controls) controls.classList.add("hidden");
    return;
  }
  slider.style.display = "flex";

  const updateHeroGlow = idx => {
    if (!heroSection || !featured[idx]) return;
    const b = findBroadcaster(diffusions, featured[idx]);
    const color = getChannelColor(b ? b.nom : "");
    heroSection.style.setProperty("--hero-glow-color", color);
  };

  featured.forEach((show, idx) => {
    const broadcaster = findBroadcaster(diffusions, show);
    const podcast = isPodcastShow(show, broadcaster);
    const colorValue = getChannelColor(broadcaster ? broadcaster.nom : "");

    const slide = document.createElement("div");
    slide.className = "featured-slide";
    slide.style.setProperty("--slide-color", colorValue);

    slide.innerHTML = `
      ${isFilled(show.image) ? `<img src="${esc(show.image)}" alt="${esc(show.nom)}" class="featured-slide-bg" />` : ""}
      <div class="featured-slide-overlay" aria-hidden="true"></div>
      <div class="featured-slide-content">
        <div class="flex flex-wrap items-center gap-3 mb-4">
          ${broadcaster && isFilled(broadcaster.logo) ? `
            <span class="inline-flex items-center bg-white px-3 py-1.5">
              <img src="${esc(broadcaster.logo)}" alt="${esc(broadcaster.nom)}" class="h-5 w-auto object-contain" />
            </span>
          ` : (broadcaster ? `<span class="px-2.5 py-1 bg-white text-black text-[10px] font-extrabold uppercase tracking-wider">${esc(broadcaster.nom)}</span>` : "")}
          <span class="text-[11px] font-mono uppercase tracking-widest text-gray-300">
            ${esc(isFilled(show.production) ? show.production : (podcast ? "Podcast" : "À la une"))}
          </span>
        </div>
        <h2 class="text-2xl sm:text-3xl md:text-5xl font-extrabold text-white tracking-tight leading-tight mb-3">${esc(show.nom)}</h2>
        <p class="text-gray-200 max-w-xl mb-6 text-sm md:text-base line-clamp-2 leading-relaxed">${esc(show.description || "")}</p>
        <div class="flex items-center gap-3">
          <a href="watch.html?id=${encodeURIComponent(show.id)}" class="inline-flex items-center gap-2 px-6 py-3 bg-white text-black text-xs font-extrabold uppercase tracking-widest hover:bg-black hover:text-white border border-white transition-colors">
            <i data-lucide="${podcast ? "headphones" : "play"}" class="w-3.5 h-3.5"></i>
            <span>${podcast ? "Écouter" : "Regarder"}</span>
          </a>
        </div>
      </div>
    `;
    slider.appendChild(slide);

    if (dotsWrap && featured.length > 1) {
      const dot = document.createElement("button");
      dot.type = "button";
      dot.ariaLabel = `Slide ${idx + 1}`;
      dot.className = `h-2 transition-all ${idx === 0 ? "w-8 bg-black" : "w-2 bg-gray-300 hover:bg-gray-500"}`;
      dot.addEventListener("click", () => {
        const gap = parseFloat(getComputedStyle(slider).columnGap) || 24;
        const stepW = slider.children[0].getBoundingClientRect().width + gap;
        slider.scrollTo({ left: idx * stepW, behavior: "smooth" });
        updateHeroGlow(idx);
      });
      dotsWrap.appendChild(dot);
    }
  });

  updateHeroGlow(0);

  if (controls) {
    controls.classList.toggle("hidden", featured.length < 2);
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
      updateHeroGlow(activeIdx);
      if (dotsWrap) {
        Array.from(dotsWrap.children).forEach((d, i) => {
          d.className = `h-2 transition-all ${i === activeIdx ? "w-8 bg-black" : "w-2 bg-gray-300 hover:bg-gray-500"}`;
        });
      }
    }, { passive: true });
  }

  startSliderAutoplay(slider);
}

function startSliderAutoplay(slider, delay = 6000) {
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
