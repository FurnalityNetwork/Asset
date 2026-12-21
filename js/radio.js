/* ==========================================================================
   FURNALITY RADIO — radio.js (v1)
   Deux réseaux, un seul site :
     • Furnality Radio  → tables rad_stations / rad_podcasts / rad_episodes / rad_schedule
     • RFF (Radio Francophones de Furnality) → tables rff_stations / rff_podcasts / rff_episodes / rff_schedule
   Dépend de global.js (CLOUDFLARE_WORKER_URL, menu mobile, horloge, footer) et de lucide.
   ========================================================================== */
(() => {
  "use strict";

  /* ======================================================================
     1. COUCHE DONNÉES
     >>> Si les routes de ton Worker portent d'autres noms, ne modifie QUE ce bloc.
     Les routes sont essayées dans l'ordre ; la première qui répond est utilisée.
     ====================================================================== */
  const DEFAULT_WORKER_URL = "https://furnality-api.darkeoftime.workers.dev";
  const PLAYER_STORAGE_KEY = "furnality_radio_player_v1";
  const USE_DEMO_FALLBACK = true; // true = données fictives si le Worker est injoignable

  const NETWORKS = {
    rad: { key: "rad", label: "Furnality Radio", long: "Furnality Radio", accent: "#5a189a" },
    rff: { key: "rff", label: "RFF", long: "Radio Francophones de Furnality", accent: "#004dff" }
  };
  const KINDS = ["stations", "podcasts", "episodes", "schedule", "content"];

  // Le Worker expose les modules « radio » (rad_*) et « rff » (rff_*).
  const WORKER_MODULE = { rad: "radio", rff: "rff" };
  const tableRoutes = (net, kind) => [
    `/api/${WORKER_MODULE[net]}/${kind}`,
    `/${WORKER_MODULE[net]}/${kind}`,
    `/api/${net}_${kind}`,
    `/api/radio/${net}_${kind}`,
    `/radio/${net}_${kind}`
  ];

  /* ---------- utilitaires ---------- */
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  function esc(value) {
    return String(value ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function safeUrl(value) {
    const s = String(value ?? "").trim();
    if (!s) return "";
    if (/^https?:\/\//i.test(s)) return s;
    if (/^[a-z][a-z0-9+.-]*:/i.test(s)) return "";
    return s;
  }
  function pickFirst(obj, keys) {
    if (!obj) return undefined;
    for (const k of keys) {
      if (obj[k] !== undefined && obj[k] !== null && String(obj[k]).trim() !== "") return obj[k];
    }
    return undefined;
  }
  function truthy(v) { return v === true || v === 1 || /^(1|true|oui|yes|y|on)$/i.test(String(v ?? "").trim()); }
  function numOr(v, fallback) { const n = Number(v); return Number.isFinite(n) ? n : fallback; }
  function hexOr(v, fallback) { const s = String(v ?? "").trim(); return /^#[0-9a-f]{3,8}$/i.test(s) ? s : fallback; }

  function isPublished(row) {
    const s = pickFirst(row, ["status", "statut", "is_active", "active", "published", "is_published"]);
    if (s === undefined) return true;
    return !["0", "false", "non", "no", "archive", "archived", "draft", "brouillon", "inactive", "hidden", "off"].includes(String(s).trim().toLowerCase());
  }

  async function fetchTable(workerUrl, routes) {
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
    return null; // null = injoignable, [] = table vide
  }

  /* ---------- normalisation (noms de colonnes tolérants) ---------- */
  const mkKey = (net, id) => `${net}:${id}`;

  function normalizeStation(r, net) {
    const id = pickFirst(r, ["id", "station_id", "slug", "code"]);
    if (id === undefined) return null;
    return {
      key: mkKey(net, id), id: String(id), net,
      name: String(pickFirst(r, ["name", "nom", "title", "titre"]) ?? `Station ${id}`),
      tagline: pickFirst(r, ["tagline", "slogan", "baseline", "short_description"]) ?? "",
      description: pickFirst(r, ["description", "synopsis", "about", "desc"]) ?? "",
      logo: pickFirst(r, ["logo_url", "icns_url", "icon_url", "logo", "icon", "icone_url"]) ?? "",
      cover: pickFirst(r, ["cover_url", "image_url", "image", "poster", "cover", "banner_url", "poster_url"]) ?? "",
      accent: hexOr(pickFirst(r, ["accent_color", "color", "couleur"]), NETWORKS[net].accent),
      streamUrl: pickFirst(r, ["stream_url", "stream", "flux_url", "live_url", "url_stream", "audio_url"]) ?? "",
      region: pickFirst(r, ["region", "zone", "pays", "country"]) ?? "",
      order: numOr(pickFirst(r, ["display_order", "ordre", "position", "sort_order"]), 9999),
      featured: truthy(pickFirst(r, ["is_featured", "featured", "a_la_une"]))
    };
  }

  function normalizePodcast(r, net) {
    const id = pickFirst(r, ["id", "podcast_id", "show_id", "slug"]);
    if (id === undefined) return null;
    const st = pickFirst(r, ["station_id", "radio_id", "station"]);
    return {
      key: mkKey(net, id), id: String(id), net,
      stationKey: st !== undefined ? mkKey(net, st) : "",
      title: String(pickFirst(r, ["title", "titre", "name", "nom"]) ?? `Émission ${id}`),
      description: pickFirst(r, ["description", "synopsis", "desc", "resume"]) ?? "",
      category: pickFirst(r, ["category", "categorie", "genre", "theme"]) ?? "",
      host: pickFirst(r, ["host", "animateur", "presentateur", "author", "auteur"]) ?? "",
      cover: pickFirst(r, ["cover_url", "image_url", "poster_url", "image", "poster", "cover", "artwork_url"]) ?? "",
      order: numOr(pickFirst(r, ["display_order", "ordre", "position", "sort_order"]), 9999),
      featured: truthy(pickFirst(r, ["is_featured", "featured", "a_la_une"]))
    };
  }

  function normalizeEpisode(r, net) {
    const id = pickFirst(r, ["id", "episode_id", "slug"]);
    if (id === undefined) return null;
    const pod = pickFirst(r, ["podcast_id", "show_id", "emission_id", "programme_id"]);
    const st = pickFirst(r, ["station_id", "radio_id", "station"]);
    return {
      key: mkKey(net, id), id: String(id), net,
      podcastKey: pod !== undefined ? mkKey(net, pod) : "",
      stationKey: st !== undefined ? mkKey(net, st) : "",
      title: String(pickFirst(r, ["title", "titre", "name", "nom", "episode_name"]) ?? `Épisode ${id}`),
      description: pickFirst(r, ["description", "synopsis", "desc", "resume"]) ?? "",
      audioUrl: pickFirst(r, ["audio_url", "podcast_url", "file_url", "mp3_url", "media_url", "url"]) ?? "",
      duration: pickFirst(r, ["duration", "duree", "duration_seconds", "duration_sec"]) ?? "",
      date: pickFirst(r, ["published_at", "publication_date", "date", "aired_at", "created_at"]) ?? "",
      cover: pickFirst(r, ["cover_url", "image_url", "poster_url", "image", "cover"]) ?? "",
      season: pickFirst(r, ["season", "saison"]),
      number: pickFirst(r, ["episode", "episode_number", "numero", "number"])
    };
  }

  function normalizeSchedule(r, net) {
    const st = pickFirst(r, ["station_id", "radio_id", "station"]);
    if (st === undefined) return null;
    const pod = pickFirst(r, ["podcast_id", "show_id", "emission_id", "programme_id"]);
    return {
      net,
      stationKey: mkKey(net, st),
      podcastKey: pod !== undefined ? mkKey(net, pod) : "",
      title: String(pickFirst(r, ["title", "titre", "name", "nom", "show", "emission"]) ?? "Programme"),
      description: pickFirst(r, ["description", "synopsis", "desc", "note"]) ?? "",
      startRaw: pickFirst(r, ["start_time", "start", "starts_at", "debut", "heure_debut"]),
      endRaw: pickFirst(r, ["end_time", "end", "ends_at", "fin", "heure_fin"]),
      dayRaw: pickFirst(r, ["day_of_week", "jour", "day", "weekday", "jours"])
    };
  }

  /* Blocs de contenu libres (rad_content / rff_content) : bannières, textes, alertes */
  function normalizeContent(r, net) {
    const slot = String(pickFirst(r, ["slot", "position", "emplacement"]) ?? "top").trim().toLowerCase();
    return {
      net,
      pages: String(pickFirst(r, ["page", "pages"]) ?? "*").toLowerCase().split(/[,;\s]+/).filter(Boolean),
      slot: ["bottom", "bas", "footer"].includes(slot) ? "bottom" : "top",
      type: String(pickFirst(r, ["type", "kind", "style"]) ?? "text").trim().toLowerCase(),
      title: pickFirst(r, ["title", "titre"]) ?? "",
      body: pickFirst(r, ["body", "content", "contenu", "text", "texte", "description"]) ?? "",
      image: pickFirst(r, ["image_url", "image", "cover_url", "poster_url"]) ?? "",
      linkUrl: pickFirst(r, ["link_url", "url", "lien", "href"]) ?? "",
      linkLabel: pickFirst(r, ["link_label", "button_label", "label", "bouton"]) ?? "",
      accent: hexOr(pickFirst(r, ["accent_color", "color", "couleur"]), NETWORKS[net].accent),
      order: numOr(pickFirst(r, ["display_order", "ordre", "position_order", "sort_order"]), 9999),
      startAt: toTs(pickFirst(r, ["start_at", "starts_at", "date_debut", "visible_from"])),
      endAt: toTs(pickFirst(r, ["end_at", "ends_at", "date_fin", "visible_until"]))
    };
  }

  const NORMALIZERS = { stations: normalizeStation, podcasts: normalizePodcast, episodes: normalizeEpisode, schedule: normalizeSchedule, content: normalizeContent };

  async function loadRadioData() {
    const workerUrl = typeof CLOUDFLARE_WORKER_URL !== "undefined" ? CLOUDFLARE_WORKER_URL : DEFAULT_WORKER_URL;
    const jobs = [];
    Object.keys(NETWORKS).forEach(net => KINDS.forEach(kind => {
      jobs.push(fetchTable(workerUrl, tableRoutes(net, kind)).then(rows => ({ net, kind, rows })));
    }));
    const results = await Promise.all(jobs);
    const reachable = results.some(r => r.rows !== null);

    if (!reachable) {
      console.warn("[Radio] Worker injoignable ou routes inconnues (voir tableRoutes dans radio.js).");
      if (USE_DEMO_FALLBACK) return buildData(demoRows(), true);
      return buildData([], false);
    }
    return buildData(results, false);
  }

  function buildData(results, demo) {
    const data = { stations: [], podcasts: [], episodes: [], schedule: [], content: [], demo };
    results.forEach(({ net, kind, rows }) => {
      (rows || []).forEach(raw => {
        if (!isPublished(raw)) return;
        const item = NORMALIZERS[kind](raw, net);
        if (item) data[kind].push(item);
      });
    });
    data.stations.sort((a, b) => (a.net === b.net ? 0 : a.net === "rad" ? -1 : 1) || a.order - b.order || a.name.localeCompare(b.name, "fr"));
    data.podcasts.sort((a, b) => Number(b.featured) - Number(a.featured) || a.order - b.order || a.title.localeCompare(b.title, "fr"));
    data.episodes.sort((a, b) => (toTs(b.date) || 0) - (toTs(a.date) || 0));
    data.content.sort((a, b) => a.order - b.order);
    data.stationByKey = new Map(data.stations.map(s => [s.key, s]));
    data.podcastByKey = new Map(data.podcasts.map(p => [p.key, p]));
    data.episodeByKey = new Map(data.episodes.map(e => [e.key, e]));
    data.episodes.forEach(e => { if (!e.stationKey && e.podcastKey) e.stationKey = (data.podcastByKey.get(e.podcastKey) || {}).stationKey || ""; });
    return data;
  }

  /* ---------- données de démonstration (si API injoignable) ---------- */
  function demoRows() {
    const img = s => `https://picsum.photos/seed/${s}/600/600`;
    const slots = [["00:00", "06:00"], ["06:00", "12:00"], ["12:00", "18:00"], ["18:00", "24:00"]];
    const stations = {
      rad: [{ id: 1, name: "Furnality Radio", tagline: "Musiques indé, créations & directs continus.", cover_url: img("fradio"), titles: ["Session Nocturne", "Matinale Électro", "Midi Électro & OST", "Club Indé"] }],
      rff: [
        { id: 1, name: "RFF · RNC", tagline: "Réseau régional Nouvelle-Calédonie.", cover_url: img("rnc"), titles: ["Nuit du Lagon", "Matinale du Lagon", "Culture Pacifique", "Soir d'ici"] },
        { id: 2, name: "RFF · RHF", tagline: "Réseau régional Hexagone France.", cover_url: img("rhf"), titles: ["Nuit Blanche", "Réveil Hexagone", "Débats & Playlists", "Le Club Indé"] },
        { id: 3, name: "RFF · RBF", tagline: "Réseau régional Belgique francophone.", cover_url: img("rbf"), titles: ["Nuit Bruxelloise", "Bruxelles Matin", "Chroniques", "Bruxelles Fréquence"] }
      ]
    };
    const out = [];
    Object.keys(stations).forEach(net => {
      const sched = [];
      stations[net].forEach(s => slots.forEach((sl, i) => sched.push({ station_id: s.id, title: s.titles[i], start_time: sl[0], end_time: sl[1] === "24:00" ? "00:00" : sl[1] })));
      out.push({ net, kind: "stations", rows: stations[net].map(({ titles, ...r }) => r) });
      out.push({ net, kind: "schedule", rows: sched });
    });
    out.push({ net: "rad", kind: "podcasts", rows: [
      { id: 1, station_id: 1, title: "Dans les Coulisses du Direct", category: "Médias", description: "Régie, habillage sonore et histoire des ondes indépendantes.", cover_url: img("pod1"), is_featured: 1 },
      { id: 2, station_id: 1, title: "Synthèse & Cartouches", category: "Musique", description: "Décryptage de soundtracks de jeux vidéo et synthés vintage.", cover_url: img("pod2") }
    ] });
    out.push({ net: "rff", kind: "podcasts", rows: [
      { id: 1, station_id: 1, title: "Carnets de Repérage", category: "Culture", description: "Récits de tournage, lieux insolites et archives.", cover_url: img("pod3") },
      { id: 2, station_id: 2, title: "Atelier Typo & Grille", category: "Design", description: "Construire une identité lisible sur écran et sur mobile.", cover_url: img("pod4") }
    ] });
    out.push({ net: "rad", kind: "content", rows: [
      { page: "home", slot: "top", type: "alert", title: "Bienvenue sur Furnality Radio", body: "Ce bloc s'édite depuis la table rad_content." }
    ] });
    const d = n => new Date(Date.now() - n * 86400000).toISOString();
    out.push({ net: "rad", kind: "episodes", rows: [
      { id: 1, podcast_id: 1, title: "Aux origines de la régie", duration: "38 min", published_at: d(2), episode: 2 },
      { id: 2, podcast_id: 1, title: "Habiller une antenne", duration: "31 min", published_at: d(9), episode: 1 },
      { id: 3, podcast_id: 2, title: "Les synthés des années 80", duration: "52 min", published_at: d(4), episode: 1 }
    ] });
    out.push({ net: "rff", kind: "episodes", rows: [
      { id: 1, podcast_id: 1, title: "Le lagon à l'écran", duration: "29 min", published_at: d(1), episode: 1 },
      { id: 2, podcast_id: 2, title: "Grille et lisibilité", duration: "44 min", published_at: d(6), episode: 1 }
    ] });
    return out;
  }

  /* ======================================================================
     2. PROGRAMMATION (en cours / à suivre)
     Accepte : horodatages complets (ISO / epoch) OU « HH:MM » récurrents,
     avec jour optionnel (lundi…dimanche, 0-6 avec 0 = dimanche, 7 = dimanche, 1,2,3…).
     ====================================================================== */
  const DAY_NAMES = { dimanche: 0, sunday: 0, lundi: 1, monday: 1, mardi: 2, tuesday: 2, mercredi: 3, wednesday: 3, jeudi: 4, thursday: 4, vendredi: 5, friday: 5, samedi: 6, saturday: 6 };

  function toTs(value) {
    if (value === undefined || value === null || String(value).trim() === "") return NaN;
    const str = String(value).trim();
    if (/^\d{9,}$/.test(str)) { const n = Number(str); return n < 1e12 ? n * 1000 : n; }
    if (/^\d{4}-\d{2}-\d{2}/.test(str)) return Date.parse(str.includes("T") ? str : str.replace(" ", "T"));
    return NaN;
  }
  function parseClock(value) {
    const m = /^(\d{1,2})\s*[:hH]\s*(\d{2})/.exec(String(value ?? "").trim());
    return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
  }
  function dayMatches(raw, date) {
    if (raw === undefined || raw === null || String(raw).trim() === "") return true;
    const dow = date.getDay();
    const parts = String(raw).toLowerCase().split(/[,;/\s]+/).filter(Boolean);
    if (parts.some(p => ["*", "tous", "daily", "quotidien", "all"].includes(p))) return true;
    return parts.some(p => {
      if (p in DAY_NAMES) return DAY_NAMES[p] === dow;
      const n = Number(p);
      return Number.isFinite(n) && (n === 7 ? 0 : n) === dow;
    });
  }
  function occurrencesAround(row, refMs) {
    const ts = toTs(row.startRaw), te = toTs(row.endRaw);
    if (!isNaN(ts) && !isNaN(te)) return [{ start: ts, end: te }];
    const sm = parseClock(row.startRaw), em = parseClock(row.endRaw);
    if (isNaN(sm) || isNaN(em)) return [];
    const dur = (((em - sm) % 1440) + 1440) % 1440 || 1440;
    const out = [];
    for (const off of [-1, 0, 1]) {
      const d = new Date(refMs); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + off);
      if (!dayMatches(row.dayRaw, d)) continue;
      const start = d.getTime() + sm * 60000;
      out.push({ start, end: start + dur * 60000 });
    }
    return out;
  }
  function slotsFor(data, stationKey, fromMs, toMs, refMs) {
    const out = [];
    data.schedule.forEach(row => {
      if (row.stationKey !== stationKey) return;
      occurrencesAround(row, refMs).forEach(o => {
        if (o.end > fromMs && o.start < toMs) out.push({ ...o, title: row.title, description: row.description, podcastKey: row.podcastKey });
      });
    });
    return out.sort((a, b) => a.start - b.start);
  }
  function getNowNext(data, stationKey) {
    const now = Date.now();
    const slots = slotsFor(data, stationKey, now - 86400000, now + 2 * 86400000, now);
    const current = slots.find(s => s.start <= now && now < s.end) || null;
    const next = slots.find(s => s.start > now) || null;
    const progress = current ? Math.max(0, Math.min(100, ((now - current.start) / (current.end - current.start)) * 100)) : 0;
    return { current, next, progress };
  }

  const fmtTime = ms => new Date(ms).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit" });
  function fmtDate(value) {
    const t = toTs(value);
    if (isNaN(t)) return "";
    return new Date(t).toLocaleDateString("fr-FR", { day: "numeric", month: "short", year: "numeric" });
  }
  function fmtShortDate(value) {
    const t = toTs(value);
    if (isNaN(t)) return "";
    return new Date(t).toLocaleDateString("fr-FR", { day: "numeric", month: "short" });
  }
  function fmtDuration(v) {
    if (v === undefined || v === null || String(v).trim() === "") return "";
    const s = String(v).trim();
    if (/^\d+$/.test(s)) { const m = Math.round(Number(s) / 60); return m > 0 ? `${m} min` : ""; }
    return s;
  }
  function fmtClock(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "0:00";
    const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  /* ======================================================================
     3. LECTEUR
     ====================================================================== */
  const audio = new Audio();
  audio.preload = "none";
  let DATA = null;
  let statusMsg = "";
  let player = loadPlayer();

  function loadPlayer() {
    try { const raw = localStorage.getItem(PLAYER_STORAGE_KEY); if (raw) return { volume: 0.8, ...JSON.parse(raw) }; } catch (_) {}
    return { kind: "", key: "", volume: 0.8 };
  }
  function savePlayer() { try { localStorage.setItem(PLAYER_STORAGE_KEY, JSON.stringify(player)); } catch (_) {} }
  audio.volume = Number.isFinite(player.volume) ? player.volume : 0.8;

  function resolveItem(kind, key) {
    if (!DATA) return null;
    if (kind === "live") {
      const st = DATA.stationByKey.get(key);
      if (!st) return null;
      const nn = getNowNext(DATA, key);
      return { kind, key, live: true, title: st.name, sub: nn.current ? `Direct · ${nn.current.title}` : `Direct · ${NETWORKS[st.net].label}`, cover: st.logo || st.cover, url: safeUrl(st.streamUrl), station: st };
    }
    if (kind === "episode") {
      const ep = DATA.episodeByKey.get(key);
      if (!ep) return null;
      const pod = DATA.podcastByKey.get(ep.podcastKey);
      const st = DATA.stationByKey.get(ep.stationKey);
      return { kind, key, live: false, title: ep.title, sub: `${pod ? pod.title : "Podcast"}${st ? " · " + st.name : ""}`, cover: ep.cover || (pod && pod.cover) || (st && (st.logo || st.cover)), url: safeUrl(ep.audioUrl), episode: ep };
    }
    return null;
  }
  const currentItem = () => resolveItem(player.kind, player.key);
  const isPlaying = () => !audio.paused && !audio.ended;

  function toast(msg) {
    const el = $("#radio-toast");
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { el.hidden = true; }, 4200);
  }

  function onPlayError(err) {
    if (err && err.name === "AbortError") return;
    statusMsg = "Lecture impossible";
    toast("Impossible de lancer la lecture. Vérifiez l'URL du flux ou de l'épisode.");
    syncPlayerUI();
  }

  function startItem(kind, key) {
    const item = resolveItem(kind, key);
    if (!item) return;
    player.kind = kind; player.key = key; savePlayer();
    statusMsg = "";
    if (!item.url) {
      audio.pause(); audio.removeAttribute("src");
      toast(item.live ? "Le flux de cette station n'est pas encore renseigné." : "Aucun fichier audio pour cet épisode.");
      syncPlayerUI();
      return;
    }
    audio.src = item.url;
    audio.play().catch(onPlayError);
    setMediaSession(item);
    syncPlayerUI();
  }

  function togglePlayback() {
    if (isPlaying()) { audio.pause(); return; }
    const item = currentItem();
    if (!item) return;
    if (!item.url) { toast(item.live ? "Le flux de cette station n'est pas encore renseigné." : "Aucun fichier audio pour cet épisode."); return; }
    statusMsg = "";
    const abs = new URL(item.url, location.href).href;
    if (item.live || audio.src !== abs) audio.src = item.url; // direct : on reprend au « live »
    audio.play().catch(onPlayError);
    setMediaSession(item);
  }

  function setMediaSession(item) {
    try {
      if (!("mediaSession" in navigator)) return;
      const art = safeUrl(item.cover);
      navigator.mediaSession.metadata = new MediaMetadata({ title: item.title, artist: item.sub, album: "Furnality Radio", artwork: art ? [{ src: art }] : [] });
      navigator.mediaSession.setActionHandler("play", () => togglePlayback());
      navigator.mediaSession.setActionHandler("pause", () => audio.pause());
    } catch (_) {}
  }

  function syncPlayerUI() {
    const bar = $("#radio-player");
    const item = currentItem();
    const playing = isPlaying();
    document.body.classList.toggle("is-playing-any", playing);

    if (bar) {
      bar.hidden = !item;
      document.body.classList.toggle("has-player", !!item);
      if (item) {
        const thumb = $("#playerThumb"), title = $("#playerTitle"), sub = $("#playerSub"), tog = $("#playerToggle");
        const art = safeUrl(item.cover);
        if (thumb) { thumb.src = art || "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw=="; }
        if (title) title.textContent = item.title;
        if (sub) sub.textContent = statusMsg ? `${item.sub} · ${statusMsg}` : item.sub;
        if (tog) {
          tog.dataset.state = playing ? "playing" : "idle";
          tog.setAttribute("aria-label", playing ? "Mettre en pause" : "Lancer la lecture");
        }
        const seekWrap = $("#playerSeekWrap");
        if (seekWrap) {
          seekWrap.hidden = item.live;
          if (!item.live) {
            const seek = $("#playerSeek"), time = $("#playerTime");
            const dur = audio.duration;
            if (seek && document.activeElement !== seek) seek.value = Number.isFinite(dur) && dur > 0 ? String(Math.round((audio.currentTime / dur) * 1000)) : "0";
            if (time) time.textContent = `${fmtClock(audio.currentTime)} / ${Number.isFinite(dur) ? fmtClock(dur) : "--:--"}`;
          }
        }
        const live = $("#playerLiveTag");
        if (live) live.hidden = !item.live;
      }
    }

    $$("[data-play-live],[data-play-episode]").forEach(btn => {
      const kind = btn.hasAttribute("data-play-live") ? "live" : "episode";
      const key = btn.getAttribute(kind === "live" ? "data-play-live" : "data-play-episode");
      const active = playing && player.kind === kind && player.key === key;
      btn.dataset.state = active ? "playing" : "idle";
      btn.setAttribute("aria-pressed", String(active));
      const host = btn.closest("[data-rdo-item]");
      if (host) host.classList.toggle("is-playing-now", active);
    });
  }

  ["play", "pause", "ended", "emptied"].forEach(ev => audio.addEventListener(ev, () => { if (ev !== "play") statusMsg = ev === "ended" ? "" : statusMsg; syncPlayerUI(); }));
  audio.addEventListener("playing", () => { statusMsg = ""; syncPlayerUI(); });
  audio.addEventListener("waiting", () => { statusMsg = "Chargement…"; syncPlayerUI(); });
  audio.addEventListener("error", () => { if (audio.getAttribute("src")) { statusMsg = "Flux indisponible"; syncPlayerUI(); } });
  audio.addEventListener("loadedmetadata", syncPlayerUI);
  audio.addEventListener("timeupdate", () => {
    const item = currentItem();
    if (item && !item.live) syncPlayerUI();
  });

  function bindPlayer() {
    const tog = $("#playerToggle");
    if (tog) tog.addEventListener("click", togglePlayback);
    const vol = $("#playerVolume");
    if (vol) {
      vol.value = String(audio.volume);
      vol.addEventListener("input", () => { audio.volume = Number(vol.value); player.volume = audio.volume; savePlayer(); });
    }
    const seek = $("#playerSeek");
    if (seek) seek.addEventListener("input", () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) audio.currentTime = (Number(seek.value) / 1000) * audio.duration;
    });

    document.addEventListener("click", e => {
      const b = e.target.closest("[data-play-live],[data-play-episode]");
      if (!b) return;
      const kind = b.hasAttribute("data-play-live") ? "live" : "episode";
      const key = b.getAttribute(kind === "live" ? "data-play-live" : "data-play-episode");
      if (player.kind === kind && player.key === key && (isPlaying() || audio.src)) togglePlayback();
      else startItem(kind, key);
    });

    // Repli image : remplace une couverture cassée par le pictogramme radio
    document.addEventListener("error", e => {
      const img = e.target;
      if (!(img instanceof HTMLImageElement) || !img.hasAttribute("data-cover-fallback")) return;
      const holder = document.createElement("div");
      holder.className = `rdo-cover ${img.className}`;
      holder.setAttribute("aria-hidden", "true");
      holder.innerHTML = '<i data-lucide="radio" width="36" height="36"></i>';
      img.replaceWith(holder);
      refreshIcons();
    }, true);
  }

  /* ======================================================================
     4. BRIQUES DE RENDU
     ====================================================================== */
  function refreshIcons() { if (typeof lucide !== "undefined") lucide.createIcons(); }

  function coverHTML(url, cls = "w-full h-full object-cover") {
    const u = safeUrl(url);
    if (!u) return `<div class="rdo-cover ${cls}" aria-hidden="true"><i data-lucide="radio" width="36" height="36"></i></div>`;
    return `<img src="${esc(u)}" alt="" loading="lazy" class="${cls}" data-cover-fallback>`;
  }

  function playBtn(kind, key, { label = "Écouter", cls = "", light = false, small = false } = {}) {
    const attr = kind === "live" ? "data-play-live" : "data-play-episode";
    return `<button type="button" ${attr}="${esc(key)}" data-state="idle" aria-pressed="false" aria-label="${esc(label)}" class="rdo-btn-play ${light ? "is-light" : ""} ${small ? "!px-3 !py-2" : ""} ${cls}">
      <i data-lucide="play" width="14" height="14" class="when-idle"></i><i data-lucide="pause" width="14" height="14" class="when-playing"></i>
      <span class="when-idle">${esc(label)}</span><span class="when-playing">Pause</span>
      <span class="rdo-eq when-playing" aria-hidden="true"><i></i><i></i><i></i></span>
    </button>`;
  }

  function progressHTML(nn) {
    if (!nn.current) return "";
    return `<div class="rdo-progress" role="progressbar" aria-label="Avancement du programme" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(nn.progress)}"><span data-progress-start="${nn.current.start}" data-progress-end="${nn.current.end}" style="width:${nn.progress.toFixed(1)}%"></span></div>`;
  }

  function liveCardHTML(st) {
    const nn = getNowNext(DATA, st.key);
    const cur = nn.current;
    return `<article class="rdo-card flex flex-col" style="--card-accent:${esc(st.accent)}" data-rdo-item data-slot-sig="${esc(st.key)}|${cur ? cur.start : ""}">
      <div class="relative aspect-square overflow-hidden bg-black">
        ${coverHTML(st.cover || st.logo)}
        <span class="rdo-badge-live absolute top-4 left-3">Direct</span>
      </div>
      <div class="p-4 flex flex-col gap-2 flex-1">
        <div class="flex items-start justify-between gap-2">
          <h3 class="font-bold text-base leading-tight">${esc(st.name)}</h3>
          <span class="text-[10px] font-bold uppercase tracking-wider text-[#525252] mt-0.5">${esc(NETWORKS[st.net].label)}</span>
        </div>
        ${cur
          ? `<p class="text-sm font-bold rdo-clamp-2">${esc(cur.title)}</p>
             <p class="text-xs text-[#525252]">${fmtTime(cur.start)} – ${fmtTime(cur.end)}</p>${progressHTML(nn)}`
          : `<p class="text-sm text-[#525252] rdo-clamp-2">${esc(st.tagline || "Antenne en continu")}</p>`}
        ${nn.next ? `<p class="text-xs text-[#525252]">À suivre · <strong class="text-black">${esc(nn.next.title)}</strong> à ${fmtTime(nn.next.start)}</p>` : ""}
        <div class="mt-auto pt-3 flex items-center gap-2">
          ${playBtn("live", st.key, { cls: "flex-1" })}
          <a href="direct.html?station=${encodeURIComponent(st.key)}" class="rdo-btn-icon" aria-label="Programmation de ${esc(st.name)}" title="Programmation"><i data-lucide="calendar-days" width="16" height="16"></i></a>
        </div>
      </div>
    </article>`;
  }

  function podcastCardHTML(p) {
    const st = DATA.stationByKey.get(p.stationKey);
    const count = DATA.episodes.filter(e => e.podcastKey === p.key).length;
    return `<a href="programme.html?id=${encodeURIComponent(p.key)}" class="rdo-card block" style="--card-accent:${esc((st && st.accent) || NETWORKS[p.net].accent)}">
      <div class="aspect-square overflow-hidden bg-black">${coverHTML(p.cover)}</div>
      <div class="p-4 grid gap-1.5">
        <span class="text-[10px] font-bold uppercase tracking-wider text-[#5a189a]">${esc([p.category, st ? st.name : NETWORKS[p.net].label].filter(Boolean).join(" · "))}</span>
        <h3 class="font-bold text-base leading-tight rdo-clamp-2">${esc(p.title)}</h3>
        ${p.description ? `<p class="text-xs text-[#525252] rdo-clamp-3">${esc(p.description)}</p>` : ""}
        <span class="text-[11px] font-bold text-[#525252] mt-1">${count} épisode${count > 1 ? "s" : ""}</span>
      </div>
    </a>`;
  }

  function episodeRowHTML(ep, { showPodcast = true, lead = "date" } = {}) {
    const pod = DATA.podcastByKey.get(ep.podcastKey);
    const leadText = lead === "number" ? (ep.number !== undefined ? `#${esc(ep.number)}` : "") : esc(fmtShortDate(ep.date));
    const meta = [showPodcast && pod ? esc(pod.title) : "", lead === "number" ? esc(fmtDate(ep.date)) : "", esc(fmtDuration(ep.duration))].filter(Boolean).join(" · ");
    return `<div class="rdo-row rdo-row-episode" data-rdo-item>
      <div class="rdo-row-time text-xs">${leadText}</div>
      <div class="min-w-0">
        <p class="font-bold text-sm leading-snug">${esc(ep.title)}</p>
        ${meta ? `<p class="text-[11px] font-bold uppercase tracking-wider text-[#525252] mt-0.5">${meta}</p>` : ""}
        ${ep.description ? `<p class="text-xs text-[#525252] rdo-clamp-2 mt-1">${esc(ep.description)}</p>` : ""}
      </div>
      ${playBtn("episode", ep.key, { label: "Lire", small: true })}
    </div>`;
  }

  const sectionHead = (title, href, linkLabel = "Tout afficher", id = "") => `
    <div class="flex items-end justify-between gap-4 mb-5">
      <h2 ${id ? `id="${id}"` : ""} class="rdo-section-title">${esc(title)}</h2>
      ${href ? `<a href="${href}" class="rdo-section-link">${esc(linkLabel)}</a>` : ""}
    </div>`;

  const emptyHTML = (icon, text) => `<div class="border border-dashed border-[#d8d8d8] bg-white px-6 py-10 text-center text-sm text-[#525252]"><i data-lucide="${icon}" width="28" height="28" class="mx-auto mb-3 text-[#737373]"></i>${text}</div>`;
  const demoBanner = () => DATA.demo ? `<div class="bg-[#fff7e0] border-b border-[#e8d9a8] text-xs font-bold text-[#6b5200] px-4 py-2 text-center">Données de démonstration : le Worker Cloudflare est injoignable. Vérifiez les routes dans radio.js.</div>` : "";

  /* ======================================================================
     5. PAGES
     ====================================================================== */
  const root = () => $("#radio-root");

  /* ----- Accueil ----- */
  function renderHome() {
    const stations = DATA.stations;
    const playingStation = player.kind === "live" ? DATA.stationByKey.get(player.key) : null;
    const featured = playingStation || stations.find(s => s.featured) || stations[0];
    const others = stations.filter(s => !featured || s.key !== featured.key).slice(0, 4);
    const pods = DATA.podcasts.slice(0, 8);
    const eps = DATA.episodes.slice(0, 6);
    const count = net => DATA.stations.filter(s => s.net === net).length;

    let hero = "";
    if (featured) {
      const nn = getNowNext(DATA, featured.key);
      hero = `<section aria-labelledby="h-une" class="bg-black text-white rdo-on-dark py-8 sm:py-10 px-4 sm:px-6 lg:px-10 border-b border-[#2e2e2e]">
        <div class="mx-auto max-w-7xl">
          <div class="flex items-center gap-3 pb-5 border-b border-[#2e2e2e]">
            <span class="bg-[#5a189a] text-white text-xs font-bold uppercase tracking-widest px-2.5 py-1">Radio</span>
            <h1 id="h-une" class="text-lg sm:text-xl font-bold tracking-tight">À l’antenne maintenant</h1>
          </div>
          <div class="mt-6 grid lg:grid-cols-12 gap-6">
            <article class="lg:col-span-7 bg-[#141414] border-t-4 grid sm:grid-cols-5" style="border-color:${esc(featured.accent)}" data-rdo-item data-slot-sig="${esc(featured.key)}|${nn.current ? nn.current.start : ""}">
              <div class="sm:col-span-2 aspect-square sm:aspect-auto sm:min-h-[280px] bg-black overflow-hidden">${coverHTML(featured.cover || featured.logo)}</div>
              <div class="sm:col-span-3 p-6 flex flex-col gap-3">
                <div class="flex items-center gap-2"><span class="rdo-badge-live">Direct</span><span class="text-[11px] font-bold uppercase tracking-wider text-neutral-400">${esc(NETWORKS[featured.net].long)}</span></div>
                <h2 class="text-2xl font-bold leading-tight">${esc(featured.name)}</h2>
                ${nn.current ? `<div><p class="font-bold">${esc(nn.current.title)}</p><p class="text-xs text-neutral-400">${fmtTime(nn.current.start)} – ${fmtTime(nn.current.end)}</p></div>${progressHTML(nn)}
                  ${nn.current.description ? `<p class="text-sm text-neutral-300 rdo-clamp-2">${esc(nn.current.description)}</p>` : ""}`
                  : `<p class="text-sm text-neutral-300">${esc(featured.tagline || featured.description || "Antenne en continu")}</p>`}
                ${nn.next ? `<p class="text-xs text-neutral-400">À suivre · <strong class="text-white">${esc(nn.next.title)}</strong> à ${fmtTime(nn.next.start)}</p>` : ""}
                <div class="mt-auto pt-3 flex flex-wrap items-center gap-3">
                  ${playBtn("live", featured.key, { light: true })}
                  <a href="direct.html?station=${encodeURIComponent(featured.key)}" class="text-xs font-bold uppercase tracking-wider text-neutral-300 hover:text-white underline-offset-4 hover:underline">Programmation</a>
                </div>
              </div>
            </article>
            <aside class="lg:col-span-5 bg-[#141414] border-t-4 border-[#2e2e2e] p-5" aria-label="Autres antennes">
              <h2 class="text-xs font-bold uppercase tracking-wider text-neutral-400 mb-3">Sur les autres antennes</h2>
              ${others.length ? `<ul class="divide-y divide-[#2e2e2e]">${others.map(s => {
                const n = getNowNext(DATA, s.key);
                return `<li class="flex items-center gap-3 py-3" data-rdo-item data-slot-sig="${esc(s.key)}|${n.current ? n.current.start : ""}">
                  <div class="h-14 w-14 flex-shrink-0 overflow-hidden bg-black">${coverHTML(s.logo || s.cover)}</div>
                  <div class="min-w-0 flex-1"><p class="font-bold text-sm leading-tight">${esc(s.name)}</p><p class="text-xs text-neutral-400 truncate">${esc(n.current ? n.current.title : (s.tagline || "Antenne en continu"))}</p></div>
                  ${playBtn("live", s.key, { light: true, small: true, label: "Écouter" })}
                </li>`;
              }).join("")}</ul>` : `<p class="text-sm text-neutral-400">Aucune autre antenne pour le moment.</p>`}
            </aside>
          </div>
        </div>
      </section>`;
    } else {
      hero = `<section class="bg-black text-white py-10 px-4"><div class="mx-auto max-w-7xl"><h1 class="text-xl font-bold">Radio</h1><p class="text-neutral-400 text-sm mt-2">Aucune station disponible pour le moment.</p></div></section>`;
    }

    root().innerHTML = `${demoBanner()}${hero}
      <div class="mx-auto max-w-7xl px-4 sm:px-6 lg:px-10 py-10 grid gap-12">
        <section aria-labelledby="h-live">
          ${sectionHead("Écouter en direct", "direct.html", "Toutes les antennes", "h-live")}
          ${stations.length ? `<div class="rdo-rail">${stations.map(liveCardHTML).join("")}</div>` : emptyHTML("radio", "Aucune station publiée.")}
        </section>
        <section aria-labelledby="h-pods">
          ${sectionHead("Podcasts à découvrir", "podcasts.html", "Tous les podcasts", "h-pods")}
          ${pods.length ? `<div class="rdo-grid">${pods.map(podcastCardHTML).join("")}</div>` : emptyHTML("podcast", "Aucun podcast publié.")}
        </section>
        <section aria-labelledby="h-eps">
          ${sectionHead("Derniers épisodes", "podcasts.html", "Voir les émissions", "h-eps")}
          ${eps.length ? `<div class="grid gap-2">${eps.map(e => episodeRowHTML(e)).join("")}</div>` : emptyHTML("headphones", "Aucun épisode publié.")}
        </section>
        <section aria-labelledby="h-net">
          ${sectionHead("Nos réseaux", "stations.html", "Toutes les stations", "h-net")}
          <div class="grid sm:grid-cols-2 gap-4">
            ${["rad", "rff"].map(net => `<a href="stations.html#${net}" class="rdo-card block p-6" style="--card-accent:${NETWORKS[net].accent}">
              <span class="text-[10px] font-bold uppercase tracking-wider text-[#5a189a]">${count(net)} station${count(net) > 1 ? "s" : ""}</span>
              <h3 class="text-xl font-bold mt-1">${esc(NETWORKS[net].long)}</h3>
              <p class="text-sm text-[#525252] mt-2">${net === "rad" ? "Le flux continu de Furnality : musiques indé, créations et directs." : "Le réseau francophone de Furnality et ses déclinaisons régionales."}</p>
            </a>`).join("")}
          </div>
        </section>
      </div>`;
  }

  /* ----- Direct ----- */
  function renderDirect() {
    const params = new URLSearchParams(location.search);
    const ui = {
      net: "ALL",
      station: DATA.stationByKey.has(params.get("station")) ? params.get("station") : ((DATA.stationByKey.get(player.key) && player.kind === "live") ? player.key : (DATA.stations[0] || {}).key),
      day: 0
    };

    root().innerHTML = `${demoBanner()}
      <section class="bg-black text-white px-4 sm:px-6 lg:px-10 py-8 border-b border-[#2e2e2e]">
        <div class="mx-auto max-w-7xl flex flex-wrap items-center gap-3">
          <span class="bg-[#c8102e] text-white text-xs font-bold uppercase tracking-widest px-2.5 py-1">Direct</span>
          <h1 class="text-lg sm:text-xl font-bold tracking-tight">Toutes les antennes en direct</h1>
        </div>
      </section>
      <div class="mx-auto max-w-7xl px-4 sm:px-6 lg:px-10 py-10 grid gap-12">
        <section aria-labelledby="h-ant">
          <div class="flex flex-wrap items-center justify-between gap-3 mb-5">
            <h2 id="h-ant" class="rdo-section-title">Antennes</h2>
            <div class="flex flex-wrap gap-2" role="group" aria-label="Filtrer par réseau" id="net-chips">
              <button type="button" class="rdo-chip" data-net="ALL" aria-pressed="true">Tout</button>
              <button type="button" class="rdo-chip" data-net="rad" aria-pressed="false">Furnality Radio</button>
              <button type="button" class="rdo-chip" data-net="rff" aria-pressed="false">RFF</button>
            </div>
          </div>
          <div id="live-grid" class="rdo-grid"></div>
        </section>
        <section aria-labelledby="h-sched">
          <h2 id="h-sched" class="rdo-section-title mb-5">Programmation</h2>
          <div class="flex flex-wrap gap-2 mb-3" id="station-chips" role="group" aria-label="Choisir une station"></div>
          <div class="flex flex-wrap gap-2 mb-5" id="day-chips" role="group" aria-label="Choisir un jour"></div>
          <div id="schedule-list" class="grid gap-2" aria-live="polite"></div>
        </section>
      </div>`;

    const drawLive = () => {
      const list = DATA.stations.filter(s => ui.net === "ALL" || s.net === ui.net);
      $("#live-grid").innerHTML = list.length ? list.map(liveCardHTML).join("") : `<div class="col-span-full">${emptyHTML("radio", "Aucune antenne pour ce filtre.")}</div>`;
      refreshIcons(); syncPlayerUI();
    };
    const drawStationChips = () => {
      $("#station-chips").innerHTML = DATA.stations.map(s => `<button type="button" class="rdo-chip" data-st="${esc(s.key)}" aria-pressed="${s.key === ui.station}">${esc(s.name)}</button>`).join("");
    };
    const drawDayChips = () => {
      const labels = ["Aujourd’hui", "Demain"];
      $("#day-chips").innerHTML = Array.from({ length: 7 }, (_, i) => {
        const d = new Date(); d.setDate(d.getDate() + i);
        const label = labels[i] || d.toLocaleDateString("fr-FR", { weekday: "short", day: "numeric" });
        return `<button type="button" class="rdo-chip" data-day="${i}" aria-pressed="${i === ui.day}">${esc(label)}</button>`;
      }).join("");
    };
    const drawSchedule = () => {
      const box = $("#schedule-list");
      if (!ui.station) { box.innerHTML = emptyHTML("calendar-days", "Aucune station sélectionnée."); return; }
      const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + ui.day);
      const from = d.getTime(), to = from + 86400000, now = Date.now();
      const slots = slotsFor(DATA, ui.station, from, to, from + 43200000).filter(s => s.start >= from && s.start < to);
      box.innerHTML = slots.length ? slots.map(s => {
        const isNow = s.start <= now && now < s.end;
        const pod = DATA.podcastByKey.get(s.podcastKey);
        return `<div class="rdo-row ${isNow ? "is-now" : ""}">
          <div class="rdo-row-time">${fmtTime(s.start)} – ${fmtTime(s.end)}</div>
          <div class="min-w-0"><p class="font-bold text-sm">${esc(s.title)} ${isNow ? '<span class="rdo-badge-live ml-2 align-middle">En cours</span>' : ""}</p>
            ${s.description ? `<p class="text-xs text-[#525252] mt-0.5">${esc(s.description)}</p>` : ""}</div>
          ${pod ? `<a class="secondary-button !py-2 !px-3 !text-[0.68rem]" href="programme.html?id=${encodeURIComponent(pod.key)}">Émission</a>` : (isNow ? playBtn("live", ui.station, { small: true }) : "<span></span>")}
        </div>`;
      }).join("") : emptyHTML("calendar-days", "Aucun programme planifié ce jour-là.");
      refreshIcons(); syncPlayerUI();
    };

    $("#net-chips").addEventListener("click", e => {
      const b = e.target.closest("[data-net]"); if (!b) return;
      ui.net = b.dataset.net;
      $$("#net-chips .rdo-chip").forEach(c => c.setAttribute("aria-pressed", String(c === b)));
      drawLive();
    });
    $("#station-chips").addEventListener("click", e => {
      const b = e.target.closest("[data-st]"); if (!b) return;
      ui.station = b.dataset.st; drawStationChips(); drawSchedule();
    });
    $("#day-chips").addEventListener("click", e => {
      const b = e.target.closest("[data-day]"); if (!b) return;
      ui.day = Number(b.dataset.day); drawDayChips(); drawSchedule();
    });

    drawLive(); drawStationChips(); drawDayChips(); drawSchedule();
    if (params.get("station")) $("#h-sched").scrollIntoView({ behavior: "smooth", block: "start" });
  }

  /* ----- Podcasts ----- */
  function renderPodcasts() {
    const params = new URLSearchParams(location.search);
    const cats = Array.from(new Set(DATA.podcasts.map(p => p.category).filter(Boolean))).sort((a, b) => a.localeCompare(b, "fr"));
    const ui = { net: ["rad", "rff"].includes(params.get("net")) ? params.get("net") : "ALL", cat: cats.includes(params.get("cat")) ? params.get("cat") : "ALL", q: (params.get("q") || "").trim() };
    const subSearch = $("#subnav-search");
    if (subSearch) subSearch.value = ui.q;

    root().innerHTML = `${demoBanner()}
      <section class="bg-black text-white px-4 sm:px-6 lg:px-10 py-8 border-b border-[#2e2e2e]">
        <div class="mx-auto max-w-7xl flex flex-wrap items-center gap-3">
          <span class="bg-[#5a189a] text-white text-xs font-bold uppercase tracking-widest px-2.5 py-1">Podcasts</span>
          <h1 class="text-lg sm:text-xl font-bold tracking-tight">Émissions &amp; replays</h1>
        </div>
      </section>
      <div class="mx-auto max-w-7xl px-4 sm:px-6 lg:px-10 py-10 grid gap-8">
        <div class="grid gap-3">
          <div class="flex flex-wrap gap-2" id="pod-net" role="group" aria-label="Filtrer par réseau">
            ${[["ALL", "Tous les réseaux"], ["rad", "Furnality Radio"], ["rff", "RFF"]].map(([v, l]) => `<button type="button" class="rdo-chip" data-net="${v}" aria-pressed="${ui.net === v}">${l}</button>`).join("")}
          </div>
          ${cats.length ? `<div class="flex flex-wrap gap-2" id="pod-cat" role="group" aria-label="Filtrer par catégorie">
            <button type="button" class="rdo-chip" data-cat="ALL" aria-pressed="${ui.cat === "ALL"}">Toutes catégories</button>
            ${cats.map(c => `<button type="button" class="rdo-chip" data-cat="${esc(c)}" aria-pressed="${ui.cat === c}">${esc(c)}</button>`).join("")}
          </div>` : ""}
          <label class="relative block max-w-md">
            <span class="sr-only">Rechercher un podcast</span>
            <i data-lucide="search" width="14" height="14" class="absolute left-3 top-1/2 -translate-y-1/2 text-[#525252] pointer-events-none"></i>
            <input id="pod-search" type="search" value="${esc(ui.q)}" placeholder="Rechercher une émission, un animateur…" class="w-full h-10 pl-9 pr-3 text-sm bg-white border border-[#d8d8d8] focus:outline-none focus:border-black">
          </label>
        </div>
        <p id="pod-count" class="text-xs font-bold uppercase tracking-wider text-[#525252]" aria-live="polite"></p>
        <div id="pod-grid" class="rdo-grid"></div>
      </div>`;

    const draw = () => {
      const q = ui.q.toLowerCase();
      const list = DATA.podcasts.filter(p => (ui.net === "ALL" || p.net === ui.net) && (ui.cat === "ALL" || p.category === ui.cat)
        && (!q || [p.title, p.description, p.host, p.category].join(" ").toLowerCase().includes(q)));
      $("#pod-count").textContent = `${list.length} émission${list.length > 1 ? "s" : ""}`;
      $("#pod-grid").innerHTML = list.length ? list.map(podcastCardHTML).join("") : `<div class="col-span-full">${emptyHTML("search-x", "Aucune émission ne correspond à votre recherche.")}</div>`;
      refreshIcons();
      const u = new URLSearchParams();
      if (ui.net !== "ALL") u.set("net", ui.net);
      if (ui.cat !== "ALL") u.set("cat", ui.cat);
      if (ui.q) u.set("q", ui.q);
      history.replaceState(null, "", u.toString() ? `?${u}` : location.pathname);
    };
    const chips = (sel, attr, key) => { const box = $(sel); if (!box) return; box.addEventListener("click", e => {
      const b = e.target.closest(`[${attr}]`); if (!b) return;
      ui[key] = b.getAttribute(attr);
      $$(".rdo-chip", box).forEach(c => c.setAttribute("aria-pressed", String(c === b)));
      draw();
    }); };
    chips("#pod-net", "data-net", "net");
    chips("#pod-cat", "data-cat", "cat");
    const onInput = v => { ui.q = v.trim(); draw(); };
    $("#pod-search").addEventListener("input", e => { if (subSearch) subSearch.value = e.target.value; onInput(e.target.value); });
    if (subSearch) {
      subSearch.addEventListener("input", () => { $("#pod-search").value = subSearch.value; onInput(subSearch.value); });
      const form = $("#subnav-search-form");
      if (form) form.addEventListener("submit", e => e.preventDefault());
    }
    draw();
  }

  /* ----- Programme (détail d'un podcast) ----- */
  function renderProgramme() {
    const key = new URLSearchParams(location.search).get("id");
    const pod = DATA.podcastByKey.get(key);
    if (!pod) {
      root().innerHTML = `${demoBanner()}<div class="mx-auto max-w-3xl px-4 py-16">${emptyHTML("podcast", "Cette émission est introuvable.")}<p class="text-center mt-6"><a class="primary-button" href="podcasts.html">Retour aux podcasts</a></p></div>`;
      return;
    }
    document.title = `${pod.title} — Furnality Radio`;
    const st = DATA.stationByKey.get(pod.stationKey);
    const eps = DATA.episodes.filter(e => e.podcastKey === pod.key);
    root().innerHTML = `${demoBanner()}
      <section class="bg-black text-white rdo-on-dark px-4 sm:px-6 lg:px-10 py-10 border-b border-[#2e2e2e]">
        <div class="mx-auto max-w-7xl grid sm:grid-cols-[220px_1fr] gap-6 items-start">
          <div class="aspect-square bg-[#141414] overflow-hidden border-t-4" style="border-color:${esc((st && st.accent) || NETWORKS[pod.net].accent)}">${coverHTML(pod.cover)}</div>
          <div class="grid gap-3">
            <nav aria-label="Fil d'Ariane" class="text-xs font-bold text-neutral-400"><a class="hover:text-white" href="podcasts.html">Podcasts</a> / <span class="text-neutral-200">${esc(pod.title)}</span></nav>
            <span class="text-[11px] font-bold uppercase tracking-wider text-neutral-400">${esc([pod.category, NETWORKS[pod.net].long].filter(Boolean).join(" · "))}</span>
            <h1 class="text-3xl font-bold leading-tight">${esc(pod.title)}</h1>
            ${pod.host ? `<p class="text-sm text-neutral-300">Avec ${esc(pod.host)}</p>` : ""}
            ${pod.description ? `<p class="text-sm text-neutral-300 max-w-2xl">${esc(pod.description)}</p>` : ""}
            <div class="flex flex-wrap gap-3 pt-2">
              ${eps.length ? playBtn("episode", eps[0].key, { label: "Écouter le dernier épisode", light: true }) : ""}
              ${st ? `<a class="text-xs font-bold uppercase tracking-wider text-neutral-300 hover:text-white self-center underline-offset-4 hover:underline" href="direct.html?station=${encodeURIComponent(st.key)}">Antenne : ${esc(st.name)}</a>` : ""}
            </div>
          </div>
        </div>
      </section>
      <section class="mx-auto max-w-7xl px-4 sm:px-6 lg:px-10 py-10" aria-labelledby="h-eps">
        ${sectionHead(`Épisodes (${eps.length})`, "", "", "h-eps")}
        ${eps.length ? `<div class="grid gap-2">${eps.map(e => episodeRowHTML(e, { showPodcast: false, lead: e.number !== undefined ? "number" : "date" })).join("")}</div>` : emptyHTML("headphones", "Aucun épisode publié pour cette émission.")}
      </section>`;
  }

  /* ----- Stations ----- */
  function renderStations() {
    const block = net => {
      const list = DATA.stations.filter(s => s.net === net);
      return `<section id="${net}" class="scroll-mt-32" aria-labelledby="h-${net}">
        <div class="flex items-end justify-between gap-4 mb-5">
          <div><span class="text-[10px] font-bold uppercase tracking-wider text-[#5a189a]">${list.length} station${list.length > 1 ? "s" : ""}</span>
          <h2 id="h-${net}" class="rdo-section-title !block">${esc(NETWORKS[net].long)}</h2></div>
        </div>
        ${list.length ? `<div class="grid md:grid-cols-2 gap-4">${list.map(s => {
          const nn = getNowNext(DATA, s.key);
          return `<article class="rdo-card flex gap-4 p-4" style="--card-accent:${esc(s.accent)}" data-rdo-item data-slot-sig="${esc(s.key)}|${nn.current ? nn.current.start : ""}">
            <div class="h-24 w-24 flex-shrink-0 overflow-hidden bg-black">${coverHTML(s.logo || s.cover)}</div>
            <div class="min-w-0 flex-1 flex flex-col gap-1.5">
              <h3 class="font-bold text-base leading-tight">${esc(s.name)}</h3>
              ${s.region ? `<span class="text-[10px] font-bold uppercase tracking-wider text-[#525252]">${esc(s.region)}</span>` : ""}
              <p class="text-xs text-[#525252] rdo-clamp-2">${esc(s.tagline || s.description || "")}</p>
              ${nn.current ? `<p class="text-xs"><span class="font-bold text-[#c8102e]">En direct</span> · ${esc(nn.current.title)}</p>` : ""}
              <div class="mt-auto pt-2 flex items-center gap-2">
                ${playBtn("live", s.key, { small: true })}
                <a class="secondary-button !py-2 !px-3 !text-[0.68rem]" href="direct.html?station=${encodeURIComponent(s.key)}">Programmation</a>
              </div>
            </div>
          </article>`;
        }).join("")}</div>` : emptyHTML("radio", "Aucune station publiée pour ce réseau.")}
      </section>`;
    };
    root().innerHTML = `${demoBanner()}
      <section class="bg-black text-white px-4 sm:px-6 lg:px-10 py-10 border-b border-[#2e2e2e]">
        <div class="mx-auto max-w-7xl grid gap-3">
          <span class="bg-[#5a189a] text-white text-xs font-bold uppercase tracking-widest px-2.5 py-1 justify-self-start">Réseau</span>
          <h1 class="text-2xl sm:text-3xl font-bold tracking-tight">Furnality Radio &amp; RFF</h1>
          <p class="text-sm text-neutral-300 max-w-3xl">Deux entités radio complémentaires : <strong class="text-white">Furnality Radio</strong>, en flux continu, et la <strong class="text-white">Radio Francophones de Furnality (RFF)</strong> et ses déclinaisons régionales.</p>
          <div class="pt-2"><a href="direct.html" class="rdo-btn-play is-light">Passer au direct</a></div>
        </div>
      </section>
      <div class="mx-auto max-w-7xl px-4 sm:px-6 lg:px-10 py-10 grid gap-12">${block("rad")}${block("rff")}</div>`;
    if (location.hash) { const t = document.getElementById(location.hash.slice(1)); if (t) t.scrollIntoView(); }
  }

  /* ----- Blocs de contenu éditables (rad_content / rff_content) ----- */
  const PAGE_ALIASES = { home: ["home", "index", "accueil"], direct: ["direct"], podcasts: ["podcasts", "podcast"], stations: ["stations", "station"], programme: ["programme", "programmes", "emission"] };

  function bodyHTML(text) {
    return String(text || "").split(/\n{2,}/).map(p => p.trim()).filter(Boolean)
      .map(p => `<p>${esc(p).replace(/\n/g, "<br>")}</p>`).join("");
  }

  function blockHTML(b) {
    const link = safeUrl(b.linkUrl);
    const label = b.linkLabel || "En savoir plus";
    const external = /^https?:\/\//i.test(link) && link.indexOf(location.host) === -1;
    const linkAttrs = external ? ' target="_blank" rel="noopener noreferrer"' : "";
    const img = safeUrl(b.image);

    if (b.type === "alert" || b.type === "info") {
      return `<div class="bg-white border border-[#e2e2e2] border-l-4 px-4 py-3 flex flex-wrap items-center gap-x-4 gap-y-2" style="border-left-color:${esc(b.accent)}" role="note">
        <div class="text-sm min-w-0 flex-1">${b.title ? `<strong class="block">${esc(b.title)}</strong>` : ""}<div class="text-[#525252] grid gap-1">${bodyHTML(b.body)}</div></div>
        ${link ? `<a href="${esc(link)}"${linkAttrs} class="rdo-section-link">${esc(label)}</a>` : ""}
      </div>`;
    }
    if (b.type === "banner" || b.type === "promo" || b.type === "bandeau") {
      return `<section class="bg-black text-white rdo-on-dark border-t-4 grid ${img ? "md:grid-cols-2" : ""}" style="border-color:${esc(b.accent)}">
        <div class="p-6 sm:p-8 flex flex-col gap-3 justify-center">
          ${b.title ? `<h2 class="text-2xl font-bold leading-tight">${esc(b.title)}</h2>` : ""}
          <div class="text-sm text-neutral-300 grid gap-2">${bodyHTML(b.body)}</div>
          ${link ? `<div class="pt-2"><a href="${esc(link)}"${linkAttrs} class="rdo-btn-play is-light">${esc(label)}</a></div>` : ""}
        </div>
        ${img ? `<div class="aspect-video md:aspect-auto md:min-h-[240px] bg-[#141414] overflow-hidden">${coverHTML(img)}</div>` : ""}
      </section>`;
    }
    // text (défaut)
    return `<section class="rdo-card p-6" style="--card-accent:${esc(b.accent)}">
      ${b.title ? `<h2 class="text-xl font-bold mb-2">${esc(b.title)}</h2>` : ""}
      <div class="text-sm text-[#262626] grid gap-2">${bodyHTML(b.body)}</div>
      ${link ? `<div class="pt-3"><a href="${esc(link)}"${linkAttrs} class="rdo-section-link">${esc(label)}</a></div>` : ""}
    </section>`;
  }

  function blocksHTML(page, slot) {
    const now = Date.now();
    const names = PAGE_ALIASES[page] || [page];
    const list = DATA.content.filter(b => b.slot === slot
      && b.pages.some(p => ["*", "all", "tous", "toutes"].includes(p) || names.includes(p))
      && (isNaN(b.startAt) || b.startAt <= now) && (isNaN(b.endAt) || now < b.endAt)
      && (b.title || b.body || b.image));
    if (!list.length) return "";
    return `<div class="mx-auto max-w-7xl px-4 sm:px-6 lg:px-10 ${slot === "top" ? "pt-6" : "pb-10"} grid gap-4" data-rdo-blocks="${slot}">${list.map(blockHTML).join("")}</div>`;
  }

  const PAGES = { home: renderHome, direct: renderDirect, podcasts: renderPodcasts, programme: renderProgramme, stations: renderStations };

  /* ======================================================================
     6. DÉMARRAGE
     ====================================================================== */
  function tickProgress() {
    const now = Date.now();
    $$("[data-progress-start]").forEach(el => {
      const s = Number(el.dataset.progressStart), e = Number(el.dataset.progressEnd);
      el.style.width = `${Math.max(0, Math.min(100, ((now - s) / (e - s)) * 100)).toFixed(1)}%`;
    });
    // Changement de programme → on redessine la page
    const stale = $$("[data-slot-sig]").some(el => {
      const [key, start] = el.dataset.slotSig.split("|");
      const cur = getNowNext(DATA, key).current;
      return String(cur ? cur.start : "") !== start;
    });
    if (stale) renderPage(true);
  }

  function renderPage(keepScroll) {
    const page = document.body.dataset.radioPage;
    const y = window.scrollY;
    (PAGES[page] || renderHome)();
    const top = blocksHTML(page, "top"), bottom = blocksHTML(page, "bottom");
    if (top) root().insertAdjacentHTML("afterbegin", top);
    if (bottom) root().insertAdjacentHTML("beforeend", bottom);
    refreshIcons();
    syncPlayerUI();
    if (keepScroll) window.scrollTo(0, y);
  }

  async function init() {
    bindPlayer();
    try {
      DATA = await loadRadioData();
    } catch (err) {
      console.error("[Radio] Chargement impossible :", err);
      root().innerHTML = `<div class="mx-auto max-w-3xl px-4 py-16">${emptyHTML("wifi-off", "Impossible de charger les données Radio pour le moment.")}</div>`;
      refreshIcons();
      return;
    }
    renderPage(false);
    setInterval(tickProgress, 30000);
  }

  document.addEventListener("DOMContentLoaded", init);
})();
