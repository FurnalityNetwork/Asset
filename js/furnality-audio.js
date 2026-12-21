(() => {
  const STORAGE_KEY = "furnality_audio_state_v1";

  const STATIONS = [
    {
      id: "furnality-radio",
      name: "Furnality Radio",
      pole: "National",
      tagline: "Musiques indé, créations & directs continus.",
      show: "Session Nocturne",
      desc: "Sélection électro, OST et découvertes francophones.",
      slot: "00:00 - 06:00",
      progress: 42,
      cover: "https://picsum.photos/seed/fradio/400/400",
      streamUrl: ""
    },
    {
      id: "rff-rnc",
      name: "RFF · RNC",
      pole: "RFF",
      tagline: "Réseau régional Nouvelle-Calédonie.",
      show: "Matinale du Lagon",
      desc: "Infos locales, culture pacifique et musiques d’ici.",
      slot: "06:00 - 09:00",
      progress: 65,
      cover: "https://picsum.photos/seed/rnc/400/400",
      streamUrl: ""
    },
    {
      id: "rff-rhf",
      name: "RFF · RHF",
      pole: "RFF",
      tagline: "Réseau régional Hexagone France.",
      show: "Le Club Indé",
      desc: "Émissions culturelles, débats et playlists.",
      slot: "18:00 - 21:00",
      progress: 28,
      cover: "https://picsum.photos/seed/rhf/400/400",
      streamUrl: ""
    },
    {
      id: "rff-rbf",
      name: "RFF · RBF",
      pole: "RFF",
      tagline: "Réseau régional Belgique francophone.",
      show: "Bruxelles Fréquence",
      desc: "Scène alternative, humour et chroniques.",
      slot: "20:00 - 22:00",
      progress: 74,
      cover: "https://picsum.photos/seed/rbf/400/400",
      streamUrl: ""
    }
  ];

  const PODCASTS = [
    {
      id: "pod-1",
      title: "Dans les Coulisses du Direct",
      category: "Médias",
      duration: "38 min",
      desc: "Régie, habillage sonore et histoire des ondes indépendantes.",
      cover: "https://picsum.photos/seed/pod1/400/400",
      audioUrl: ""
    },
    {
      id: "pod-2",
      title: "Synthèse & Cartouches",
      category: "Musique",
      duration: "52 min",
      desc: "Décryptage de soundtracks de jeux vidéo et synthés vintage.",
      cover: "https://picsum.photos/seed/pod2/400/400",
      audioUrl: ""
    },
    {
      id: "pod-3",
      title: "Carnets de Repérage",
      category: "Culture",
      duration: "29 min",
      desc: "Récits de tournage, lieux insolites et archives.",
      cover: "https://picsum.photos/seed/pod3/400/400",
      audioUrl: ""
    },
    {
      id: "pod-4",
      title: "Atelier Typo & Grille",
      category: "Design",
      duration: "44 min",
      desc: "Construire une identité lisible sur écran et sur mobile.",
      cover: "https://picsum.photos/seed/pod4/400/400",
      audioUrl: ""
    }
  ];

  const SCHEDULE = [
    { time: "06:00 - 09:00", station: "RFF · RNC", title: "Matinale du Lagon", note: "Direct régional" },
    { time: "12:00 - 14:00", station: "Furnality Radio", title: "Midi Électro & OST", note: "Playlist continue" },
    { time: "18:00 - 21:00", station: "RFF · RHF", title: "Le Club Indé", note: "Émission & invités" },
    { time: "20:00 - 22:00", station: "RFF · RBF", title: "Bruxelles Fréquence", note: "Culture & satire" }
  ];

  const audioEl = new Audio();
  audioEl.preload = "none";

  let state = loadState();

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) return JSON.parse(raw);
    } catch (_) {}
    return {
      currentId: STATIONS[0].id,
      kind: "live",
      isPlaying: false,
      volume: 0.8
    };
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (_) {}
  }

  function findItem(id, kind) {
    if (kind === "podcast") {
      return PODCASTS.find((p) => p.id === id) || PODCASTS[0];
    }
    return STATIONS.find((s) => s.id === id) || STATIONS[0];
  }

  function ringDash(progress) {
    const r = 45;
    const c = 2 * Math.PI * r;
    const clamped = Math.max(0, Math.min(100, progress));
    return `${(c * clamped) / 100} ${c}`;
  }

  function renderLiveRail(targetId, stations = STATIONS) {
    const el = document.getElementById(targetId);
    if (!el) return;
    el.innerHTML = stations
      .map(
        (s) => `
        <article class="live-card" data-play-kind="live" data-play-id="${s.id}" tabindex="0" role="button" aria-label="Écouter ${s.name} en direct">
          <div class="live-station">${s.name}</div>
          <div class="live-tagline">${s.tagline}</div>
          <div class="ring-box">
            <img class="ring-cover" src="${s.cover}" alt="" loading="lazy" />
            <svg class="ring-svg" viewBox="0 0 100 100" aria-hidden="true">
              <circle class="ring-track" cx="50" cy="50" r="45"></circle>
              <circle class="ring-progress" cx="50" cy="50" r="45" stroke-dasharray="${ringDash(s.progress)}"></circle>
            </svg>
          </div>
          <div class="live-meta">
            <span class="badge-live">DIRECT</span>
            <span>${s.slot}</span>
          </div>
          <div class="live-show">${s.show}</div>
          <div class="live-desc">${s.desc}</div>
        </article>`
      )
      .join("");
  }

  function renderPodcastGrid(targetId, items = PODCASTS) {
    const el = document.getElementById(targetId);
    if (!el) return;
    el.innerHTML = items
      .map(
        (p) => `
        <article class="card" data-play-kind="podcast" data-play-id="${p.id}" tabindex="0" role="button" aria-label="Lire le podcast ${p.title}">
          <img class="card-cover" src="${p.cover}" alt="" loading="lazy" />
          <div class="card-body">
            <span class="card-kicker">${p.category} · ${p.duration}</span>
            <h3 class="card-title">${p.title}</h3>
            <p class="card-desc">${p.desc}</p>
          </div>
        </article>`
      )
      .join("");
  }

  function renderSchedule(targetId) {
    const el = document.getElementById(targetId);
    if (!el) return;
    el.innerHTML = SCHEDULE.map(
      (row) => `
      <div class="schedule-row">
        <div class="schedule-time">${row.time}</div>
        <div>
          <strong>${row.title}</strong>
          <div class="live-desc">${row.station} — ${row.note}</div>
        </div>
        <button class="btn" type="button" data-schedule-station="${row.station}">Écouter</button>
      </div>`
    ).join("");
  }

  function syncPlayerUI() {
    const item = findItem(state.currentId, state.kind);
    const thumb = document.getElementById("playerThumb");
    const title = document.getElementById("playerTitle");
    const sub = document.getElementById("playerSub");
    const playBtn = document.getElementById("playerToggle");
    const vol = document.getElementById("playerVolume");

    if (thumb) thumb.src = item.cover;
    if (title) title.textContent = state.kind === "live" ? `${item.name} — ${item.show}` : item.title;
    if (sub) {
      sub.textContent =
        state.kind === "live"
          ? `Direct · ${item.pole} (${state.isPlaying ? "Lecture" : "En pause"})`
          : `Podcast · ${item.category} (${state.isPlaying ? "Lecture" : "En pause"})`;
    }
    if (playBtn) playBtn.textContent = state.isPlaying ? "Pause" : "Lecture";
    if (vol) vol.value = String(state.volume);
    audioEl.volume = state.volume;
  }

  function startPlay(kind, id) {
    const item = findItem(id, kind);
    state.kind = kind;
    state.currentId = item.id;
    state.isPlaying = true;
    saveState();

    const url = kind === "live" ? item.streamUrl : item.audioUrl;
    if (url) {
      audioEl.src = url;
      audioEl.play().catch(() => {});
    }
    syncPlayerUI();
  }

  function bindEvents() {
    document.addEventListener("click", (e) => {
      const card = e.target.closest("[data-play-kind]");
      if (card) {
        startPlay(card.dataset.playKind, card.dataset.playId);
        return;
      }

      const schedBtn = e.target.closest("[data-schedule-station]");
      if (schedBtn) {
        const match = STATIONS.find((s) => schedBtn.dataset.scheduleStation.includes(s.name.split(" · ").pop()));
        startPlay("live", match ? match.id : STATIONS[0].id);
      }
    });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        const card = e.target.closest("[data-play-kind]");
        if (card) {
          e.preventDefault();
          startPlay(card.dataset.playKind, card.dataset.playId);
        }
      }
    });

    const toggle = document.getElementById("playerToggle");
    if (toggle) {
      toggle.addEventListener("click", () => {
        state.isPlaying = !state.isPlaying;
        if (state.isPlaying && audioEl.src) {
          audioEl.play().catch(() => {});
        } else {
          audioEl.pause();
        }
        saveState();
        syncPlayerUI();
      });
    }

    const vol = document.getElementById("playerVolume");
    if (vol) {
      vol.addEventListener("input", () => {
        state.volume = Number(vol.value);
        audioEl.volume = state.volume;
        saveState();
      });
    }

    // Filtres Direct
    const poleChips = document.querySelectorAll("[data-pole-filter]");
    if (poleChips.length) {
      poleChips.forEach((chip) => {
        chip.addEventListener("click", () => {
          poleChips.forEach((c) => c.setAttribute("aria-pressed", "false"));
          chip.setAttribute("aria-pressed", "true");
          const pole = chip.dataset.poleFilter;
          const list = pole === "ALL" ? STATIONS : STATIONS.filter((s) => s.pole === pole);
          renderLiveRail("directStationsGrid", list);
        });
      });
    }

    // Filtres & recherche Podcasts
    const catChips = document.querySelectorAll("[data-cat-filter]");
    const searchInput = document.getElementById("podcastSearch");
    let currentCat = "ALL";

    function applyPodcastFilters() {
      const q = (searchInput?.value || "").trim().toLowerCase();
      const filtered = PODCASTS.filter((p) => {
        const okCat = currentCat === "ALL" || p.category === currentCat;
        const okQ = !q || p.title.toLowerCase().includes(q) || p.desc.toLowerCase().includes(q);
        return okCat && okQ;
      });
      renderPodcastGrid("podcastsGrid", filtered);
    }

    catChips.forEach((chip) => {
      chip.addEventListener("click", () => {
        catChips.forEach((c) => c.setAttribute("aria-pressed", "false"));
        chip.setAttribute("aria-pressed", "true");
        currentCat = chip.dataset.catFilter;
        applyPodcastFilters();
      });
    });

    if (searchInput) {
      searchInput.addEventListener("input", applyPodcastFilters);
    }
  }

  document.addEventListener("DOMContentLoaded", () => {
    renderLiveRail("homeLiveRail", STATIONS);
    renderLiveRail("directStationsGrid", STATIONS);
    renderPodcastGrid("homePodcastsGrid", PODCASTS);
    renderPodcastGrid("podcastsGrid", PODCASTS);
    renderSchedule("scheduleList");
    bindEvents();
    syncPlayerUI();
  });
})();
