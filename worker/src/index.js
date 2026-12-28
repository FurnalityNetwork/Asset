/**
 * Furnality Studio — API Worker unifiée (Cloudflare D1 : furnality-db)
 * Modules : Zapping (zap_*), Furnality Radio (rad_*), RFF (rff_*),
 *           CRAN (cran_registry / cran_docs / cran_decisions / cran_signals / cran_reports),
 *           Furnality News (news_*), Footer (footer_links)
 * + Alias de compatibilité branchés sur les nouvelles tables (incluant /api/footer-links).
 */


const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

const VALID_REPORT_CATEGORIES = new Set([
  "ia_non_declaree",
  "classification",
  "propos",
  "droits_auteur",
  "technique",
  "autre",
]);

function json(data, status = 200, maxAge = 60) {
  const cacheControl =
    maxAge > 0 && status < 400
      ? `public, max-age=${maxAge}, s-maxage=${maxAge}`
      : "no-store";

  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": cacheControl,
      ...CORS_HEADERS,
    },
  });
}

function normalizePath(pathname) {
  if (pathname.length > 1 && pathname.endsWith("/")) {
    return pathname.slice(0, -1);
  }
  return pathname;
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function isNumericId(value) {
  return typeof value === "string" && /^\d+$/.test(value);
}

function parseIntParam(raw, fallback, min = 0, max = 200) {
  if (raw === null || raw === "") return fallback;
  const n = Number.parseInt(raw, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function makeReportCode() {
  const year = new Date().getUTCFullYear();
  const bytes = new Uint8Array(4);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0"))
    .join("")
    .toUpperCase();
  return `CRAN-${year}-${hex}`;
}

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: CORS_HEADERS });
    }

    if (!env.DB) {
      return json({ error: "Binding D1 'DB' manquant dans wrangler.toml" }, 500, 0);
    }

    const url = new URL(request.url);
    const path = normalizePath(url.pathname);
    const segments = path.split("/").filter(Boolean);
    const params = url.searchParams;
    const method = request.method;

    if (path.startsWith("/api/auth/")) {
      return handleAuth(request, env, url, CORS_HEADERS);
    }

    // Dashboard d'administration (protégé par passkey)
    if (path === "/api/admin" || path.startsWith("/api/admin/")) {
      return handleAdmin(request, env, url, CORS_HEADERS);
    }

    try {
      // =====================================================================
      // HEALTH & FOOTER (compatibilité /api/footer-links conservée)
      // =====================================================================
      if (method === "GET" && (path === "/" || path === "/api/health")) {
        return json(
          {
            ok: true,
            service: "furnality-api",
            database: "furnality-db",
            modules: ["zapping", "radio", "rff", "cran", "news", "footer"],
          },
          200,
          30
        );
      }

      if (method === "GET" && (path === "/api/footer-links" || path === "/api/footer")) {
        const { results } = await env.DB.prepare(
          "SELECT id, label, url FROM footer_links ORDER BY id ASC"
        ).all();
        return json(results, 200, 300);
      }

      // =====================================================================
      // MODULE 1 : ZAPPING (TV) — zap_* (sans podcasts)
      // =====================================================================
      if (method === "GET" && segments[0] === "api" && segments[1] === "zapping") {
        const resource = segments[2];
        const rawId = segments[3] ? safeDecode(segments[3]) : null;
        if (segments[3] && rawId === null) {
          return json({ error: "Identifiant invalide" }, 400, 0);
        }

        // Bootstrap en 1 seule requête réseau
        if (resource === "bootstrap" && segments.length === 3) {
          const nowIso = new Date().toISOString();
          const tomorrowIso = new Date(Date.now() + 86400 * 1000).toISOString();
          const [channelsRes, showsRes, videosRes, epgRes] = await env.DB.batch([
            env.DB.prepare(
              `SELECT * FROM zap_channels
               WHERE channel_group IN ('active', 'bonus')
               ORDER BY display_order ASC, canal_number ASC`
            ),
            env.DB.prepare(
              `SELECT s.*, c.slug AS channel_slug, c.name AS channel_name, c.canal_label
               FROM zap_shows s
               LEFT JOIN zap_channels c ON c.id = s.channel_id
               WHERE s.is_published = 1
               ORDER BY s.is_featured DESC, s.display_order ASC, s.id DESC`
            ),
            env.DB.prepare(
              `SELECT v.*, c.slug AS channel_slug, c.name AS channel_name,
                      s.slug AS show_slug, s.title AS show_title
               FROM zap_videos v
               LEFT JOIN zap_channels c ON c.id = v.channel_id
               LEFT JOIN zap_shows s ON s.id = v.show_id
               WHERE v.is_published = 1
               ORDER BY v.is_featured DESC, v.published_at DESC, v.id DESC
               LIMIT 24`
            ),
            env.DB.prepare(
              `SELECT e.*, c.slug AS channel_slug, c.name AS channel_name, c.canal_label
               FROM zap_epg e
               JOIN zap_channels c ON c.id = e.channel_id
               WHERE e.ends_at > ? AND e.starts_at < ?
               ORDER BY e.starts_at ASC
               LIMIT 50`
            ).bind(nowIso, tomorrowIso),
          ]);

          return json(
            {
              channels: channelsRes.results,
              shows: showsRes.results,
              videos: videosRes.results,
              epg: epgRes.results,
              generated_at: nowIso,
            },
            200,
            30
          );
        }

        // Chaînes TV
        if (resource === "channels" && segments.length === 3) {
          const group = params.get("group");
          const featured = params.get("featured");
          const conds = [];
          const binds = [];

          if (group === "all") {
            // Pas de filtre sur channel_group
          } else if (group === "active" || group === "bonus" || group === "archive") {
            conds.push("channel_group = ?");
            binds.push(group);
          } else {
            conds.push("channel_group IN ('active', 'bonus')");
          }

          if (featured === "1") {
            conds.push("is_featured = 1");
          }

          const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
          const { results } = await env.DB.prepare(
            `SELECT * FROM zap_channels ${where} ORDER BY display_order ASC, canal_number ASC`
          )
            .bind(...binds)
            .all();
          return json(results, 200, 60);
        }

        if (resource === "channels" && segments.length === 4) {
          const stmt = isNumericId(rawId)
            ? env.DB.prepare("SELECT * FROM zap_channels WHERE id = ?").bind(Number(rawId))
            : env.DB.prepare("SELECT * FROM zap_channels WHERE slug = ?").bind(rawId);
          const channel = await stmt.first();
          if (!channel) return json({ error: "Chaîne introuvable" }, 404, 0);

          const nowIso = new Date().toISOString();
          const [showsRes, videosRes, epgRes] = await env.DB.batch([
            env.DB.prepare(
              `SELECT * FROM zap_shows
               WHERE channel_id = ? AND is_published = 1
               ORDER BY is_featured DESC, display_order ASC, id DESC`
            ).bind(channel.id),
            env.DB.prepare(
              `SELECT * FROM zap_videos
               WHERE channel_id = ? AND is_published = 1
               ORDER BY is_featured DESC, published_at DESC, id DESC
               LIMIT 20`
            ).bind(channel.id),
            env.DB.prepare(
              `SELECT * FROM zap_epg
               WHERE channel_id = ? AND ends_at > ?
               ORDER BY starts_at ASC
               LIMIT 10`
            ).bind(channel.id, nowIso),
          ]);

          return json(
            {
              ...channel,
              shows: showsRes.results,
              videos: videosRes.results,
              epg: epgRes.results,
            },
            200,
            30
          );
        }

        // Catalogue émissions / séries / docs
        if (resource === "shows" && segments.length === 3) {
          const channel = params.get("channel");
          const showType = params.get("type");
          const featured = params.get("featured");
          const limit = parseIntParam(params.get("limit"), 50, 1, 100);
          const offset = parseIntParam(params.get("offset"), 0, 0, 10000);
          const conds = ["s.is_published = 1"];
          const binds = [];

          if (channel) {
            if (isNumericId(channel)) {
              conds.push("s.channel_id = ?");
              binds.push(Number(channel));
            } else {
              conds.push("c.slug = ?");
              binds.push(channel);
            }
          }
          if (showType) {
            conds.push("s.show_type = ?");
            binds.push(showType);
          }
          if (featured === "1") {
            conds.push("s.is_featured = 1");
          }

          binds.push(limit, offset);
          const { results } = await env.DB.prepare(
            `SELECT s.*, c.slug AS channel_slug, c.name AS channel_name, c.canal_label
             FROM zap_shows s
             LEFT JOIN zap_channels c ON c.id = s.channel_id
             WHERE ${conds.join(" AND ")}
             ORDER BY s.is_featured DESC, s.display_order ASC, s.id DESC
             LIMIT ? OFFSET ?`
          )
            .bind(...binds)
            .all();
          return json(results, 200, 60);
        }

        if (resource === "shows" && segments.length === 4) {
          const stmt = isNumericId(rawId)
            ? env.DB.prepare(
                `SELECT s.*, c.slug AS channel_slug, c.name AS channel_name, c.canal_label
                 FROM zap_shows s
                 LEFT JOIN zap_channels c ON c.id = s.channel_id
                 WHERE s.id = ? AND s.is_published = 1`
              ).bind(Number(rawId))
            : env.DB.prepare(
                `SELECT s.*, c.slug AS channel_slug, c.name AS channel_name, c.canal_label
                 FROM zap_shows s
                 LEFT JOIN zap_channels c ON c.id = s.channel_id
                 WHERE s.slug = ? AND s.is_published = 1`
              ).bind(rawId);

          const show = await stmt.first();
          if (!show) return json({ error: "Émission introuvable" }, 404, 0);

          const { results: videos } = await env.DB.prepare(
            `SELECT * FROM zap_videos
             WHERE show_id = ? AND is_published = 1
             ORDER BY COALESCE(season_number, 9999) ASC,
                      COALESCE(episode_number, 9999) ASC,
                      published_at DESC`
          )
            .bind(show.id)
            .all();

          return json({ ...show, videos }, 200, 60);
        }

        // Vidéos / épisodes / replays / OFF
        if (resource === "videos" && segments.length === 3) {
          const channel = params.get("channel");
          const show = params.get("show");
          const kind = params.get("kind");
          const featured = params.get("featured");
          const limit = parseIntParam(params.get("limit"), 40, 1, 100);
          const offset = parseIntParam(params.get("offset"), 0, 0, 10000);
          const conds = ["v.is_published = 1"];
          const binds = [];

          if (channel) {
            if (isNumericId(channel)) {
              conds.push("v.channel_id = ?");
              binds.push(Number(channel));
            } else {
              conds.push("c.slug = ?");
              binds.push(channel);
            }
          }
          if (show) {
            if (isNumericId(show)) {
              conds.push("v.show_id = ?");
              binds.push(Number(show));
            } else {
              conds.push("s.slug = ?");
              binds.push(show);
            }
          }
          if (kind) {
            conds.push("v.video_kind = ?");
            binds.push(kind);
          }
          if (featured === "1") {
            conds.push("v.is_featured = 1");
          }

          binds.push(limit, offset);
          const { results } = await env.DB.prepare(
            `SELECT v.*, c.slug AS channel_slug, c.name AS channel_name, c.canal_label,
                    s.slug AS show_slug, s.title AS show_title
             FROM zap_videos v
             LEFT JOIN zap_channels c ON c.id = v.channel_id
             LEFT JOIN zap_shows s ON s.id = v.show_id
             WHERE ${conds.join(" AND ")}
             ORDER BY COALESCE(v.season_number, 9999) ASC,
                      COALESCE(v.episode_number, 9999) ASC,
                      v.published_at DESC,
                      v.id DESC
             LIMIT ? OFFSET ?`
          )
            .bind(...binds)
            .all();
          return json(results, 200, 60);
        }

        if (resource === "videos" && segments.length === 4) {
          const stmt = isNumericId(rawId)
            ? env.DB.prepare(
                `SELECT v.*, c.slug AS channel_slug, c.name AS channel_name,
                        s.slug AS show_slug, s.title AS show_title
                 FROM zap_videos v
                 LEFT JOIN zap_channels c ON c.id = v.channel_id
                 LEFT JOIN zap_shows s ON s.id = v.show_id
                 WHERE v.id = ? AND v.is_published = 1`
              ).bind(Number(rawId))
            : env.DB.prepare(
                `SELECT v.*, c.slug AS channel_slug, c.name AS channel_name,
                        s.slug AS show_slug, s.title AS show_title
                 FROM zap_videos v
                 LEFT JOIN zap_channels c ON c.id = v.channel_id
                 LEFT JOIN zap_shows s ON s.id = v.show_id
                 WHERE v.slug = ? AND v.is_published = 1`
              ).bind(rawId);

          const video = await stmt.first();
          if (!video) return json({ error: "Vidéo introuvable" }, 404, 0);
          return json(video, 200, 60);
        }

        // Grille EPG
        if (resource === "epg" && segments.length === 3) {
          const channel = params.get("channel");
          const from = params.get("from");
          const to = params.get("to");
          const onlyNow = params.get("now") === "1";
          const limit = parseIntParam(params.get("limit"), 100, 1, 200);
          const conds = [];
          const binds = [];

          if (onlyNow) {
            const nowIso = new Date().toISOString();
            conds.push("e.starts_at <= ? AND e.ends_at > ?");
            binds.push(nowIso, nowIso);
          } else {
            if (from) {
              conds.push("e.ends_at > ?");
              binds.push(from);
            }
            if (to) {
              conds.push("e.starts_at < ?");
              binds.push(to);
            }
          }

          if (channel) {
            if (isNumericId(channel)) {
              conds.push("e.channel_id = ?");
              binds.push(Number(channel));
            } else {
              conds.push("c.slug = ?");
              binds.push(channel);
            }
          }

          const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
          binds.push(limit);
          const { results } = await env.DB.prepare(
            `SELECT e.*, c.slug AS channel_slug, c.name AS channel_name, c.canal_label,
                    s.slug AS show_slug, s.title AS show_title
             FROM zap_epg e
             JOIN zap_channels c ON c.id = e.channel_id
             LEFT JOIN zap_shows s ON s.id = e.show_id
             ${where}
             ORDER BY e.starts_at ASC
             LIMIT ?`
          )
            .bind(...binds)
            .all();
          return json(results, 200, 30);
        }
      }

      // =====================================================================
      // MODULE 2 : FURNALITY RADIO — rad_*
      // =====================================================================
      if (method === "GET" && segments[0] === "api" && segments[1] === "radio") {
        const resource = segments[2];
        const rawId = segments[3] ? safeDecode(segments[3]) : null;
        if (segments[3] && rawId === null) {
          return json({ error: "Identifiant invalide" }, 400, 0);
        }

        if (resource === "bootstrap" && segments.length === 3) {
          const [stationsRes, podcastsRes, scheduleRes] = await env.DB.batch([
            env.DB.prepare(
              `SELECT * FROM rad_stations
               WHERE station_group = 'active'
               ORDER BY display_order ASC, id ASC`
            ),
            env.DB.prepare(
              `SELECT p.*, s.slug AS station_slug, s.name AS station_name
               FROM rad_podcasts p
               LEFT JOIN rad_stations s ON s.id = p.station_id
               WHERE p.is_published = 1
               ORDER BY p.is_featured DESC, p.display_order ASC, p.id DESC`
            ),
            env.DB.prepare(
              `SELECT sc.*, s.slug AS station_slug, s.name AS station_name
               FROM rad_schedule sc
               JOIN rad_stations s ON s.id = sc.station_id
               ORDER BY sc.day_of_week ASC, sc.start_time ASC`
            ),
          ]);
          return json(
            {
              stations: stationsRes.results,
              podcasts: podcastsRes.results,
              schedule: scheduleRes.results,
            },
            200,
            60
          );
        }

        if (resource === "stations" && segments.length === 3) {
          const group = params.get("group");
          let query =
            "SELECT * FROM rad_stations WHERE station_group = 'active' ORDER BY display_order ASC, id ASC";
          let binds = [];
          if (group === "all") {
            query = "SELECT * FROM rad_stations ORDER BY display_order ASC, id ASC";
          } else if (group === "archive" || group === "active") {
            query =
              "SELECT * FROM rad_stations WHERE station_group = ? ORDER BY display_order ASC, id ASC";
            binds = [group];
          }
          const { results } = await env.DB.prepare(query).bind(...binds).all();
          return json(results, 200, 60);
        }

        if (resource === "stations" && segments.length === 4) {
          const stmt = isNumericId(rawId)
            ? env.DB.prepare("SELECT * FROM rad_stations WHERE id = ?").bind(Number(rawId))
            : env.DB.prepare("SELECT * FROM rad_stations WHERE slug = ?").bind(rawId);
          const station = await stmt.first();
          if (!station) return json({ error: "Station introuvable" }, 404, 0);

          const [showsRes, scheduleRes, podcastsRes] = await env.DB.batch([
            env.DB.prepare(
              `SELECT * FROM rad_shows
               WHERE station_id = ? AND is_published = 1
               ORDER BY display_order ASC, id ASC`
            ).bind(station.id),
            env.DB.prepare(
              `SELECT * FROM rad_schedule
               WHERE station_id = ?
               ORDER BY day_of_week ASC, start_time ASC`
            ).bind(station.id),
            env.DB.prepare(
              `SELECT * FROM rad_podcasts
               WHERE station_id = ? AND is_published = 1
               ORDER BY is_featured DESC, display_order ASC, id DESC`
            ).bind(station.id),
          ]);

          return json(
            {
              ...station,
              shows: showsRes.results,
              schedule: scheduleRes.results,
              podcasts: podcastsRes.results,
            },
            200,
            60
          );
        }

        if (resource === "shows" && segments.length === 3) {
          const station = params.get("station");
          const conds = ["sh.is_published = 1"];
          const binds = [];
          if (station) {
            if (isNumericId(station)) {
              conds.push("sh.station_id = ?");
              binds.push(Number(station));
            } else {
              conds.push("s.slug = ?");
              binds.push(station);
            }
          }
          const { results } = await env.DB.prepare(
            `SELECT sh.*, s.slug AS station_slug, s.name AS station_name
             FROM rad_shows sh
             JOIN rad_stations s ON s.id = sh.station_id
             WHERE ${conds.join(" AND ")}
             ORDER BY sh.display_order ASC, sh.id ASC`
          )
            .bind(...binds)
            .all();
          return json(results, 200, 60);
        }

        if (resource === "schedule" && segments.length === 3) {
          const station = params.get("station");
          const day = params.get("day");
          const conds = [];
          const binds = [];
          if (station) {
            if (isNumericId(station)) {
              conds.push("sc.station_id = ?");
              binds.push(Number(station));
            } else {
              conds.push("s.slug = ?");
              binds.push(station);
            }
          }
          if (day !== null && day !== "" && /^[0-6]$/.test(day)) {
            conds.push("sc.day_of_week = ?");
            binds.push(Number(day));
          }
          const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
          const { results } = await env.DB.prepare(
            `SELECT sc.*, s.slug AS station_slug, s.name AS station_name,
                    sh.slug AS show_slug, sh.title AS show_title
             FROM rad_schedule sc
             JOIN rad_stations s ON s.id = sc.station_id
             LEFT JOIN rad_shows sh ON sh.id = sc.show_id
             ${where}
             ORDER BY sc.day_of_week ASC, sc.start_time ASC`
          )
            .bind(...binds)
            .all();
          return json(results, 200, 60);
        }

        if (resource === "podcasts" && segments.length === 3) {
          const station = params.get("station");
          const featured = params.get("featured");
          const conds = ["p.is_published = 1"];
          const binds = [];
          if (station) {
            if (isNumericId(station)) {
              conds.push("p.station_id = ?");
              binds.push(Number(station));
            } else {
              conds.push("s.slug = ?");
              binds.push(station);
            }
          }
          if (featured === "1") {
            conds.push("p.is_featured = 1");
          }
          const { results } = await env.DB.prepare(
            `SELECT p.*, s.slug AS station_slug, s.name AS station_name,
                    (SELECT COUNT(*) FROM rad_episodes e WHERE e.podcast_id = p.id AND e.is_published = 1) AS episode_count
             FROM rad_podcasts p
             LEFT JOIN rad_stations s ON s.id = p.station_id
             WHERE ${conds.join(" AND ")}
             ORDER BY p.is_featured DESC, p.display_order ASC, p.id DESC`
          )
            .bind(...binds)
            .all();
          return json(results, 200, 60);
        }

        if (resource === "podcasts" && segments.length === 4) {
          const stmt = isNumericId(rawId)
            ? env.DB.prepare(
                `SELECT p.*, s.slug AS station_slug, s.name AS station_name
                 FROM rad_podcasts p
                 LEFT JOIN rad_stations s ON s.id = p.station_id
                 WHERE p.id = ? AND p.is_published = 1`
              ).bind(Number(rawId))
            : env.DB.prepare(
                `SELECT p.*, s.slug AS station_slug, s.name AS station_name
                 FROM rad_podcasts p
                 LEFT JOIN rad_stations s ON s.id = p.station_id
                 WHERE p.slug = ? AND p.is_published = 1`
              ).bind(rawId);

          const podcast = await stmt.first();
          if (!podcast) return json({ error: "Podcast introuvable" }, 404, 0);

          const { results: episodes } = await env.DB.prepare(
            `SELECT * FROM rad_episodes
             WHERE podcast_id = ? AND is_published = 1
             ORDER BY COALESCE(season_number, 9999) ASC,
                      COALESCE(episode_number, 9999) ASC,
                      published_at DESC`
          )
            .bind(podcast.id)
            .all();

          return json({ ...podcast, episodes }, 200, 60);
        }

        if (resource === "episodes" && segments.length === 3) {
          const podcast = params.get("podcast");
          const limit = parseIntParam(params.get("limit"), 40, 1, 100);
          const offset = parseIntParam(params.get("offset"), 0, 0, 10000);
          const conds = ["e.is_published = 1"];
          const binds = [];

          if (podcast) {
            if (isNumericId(podcast)) {
              conds.push("e.podcast_id = ?");
              binds.push(Number(podcast));
            } else {
              conds.push("p.slug = ?");
              binds.push(podcast);
            }
          }
          binds.push(limit, offset);
          const { results } = await env.DB.prepare(
            `SELECT e.*, p.slug AS podcast_slug, p.title AS podcast_title,
                    p.cover_url AS podcast_cover_url, p.production
             FROM rad_episodes e
             JOIN rad_podcasts p ON p.id = e.podcast_id
             WHERE ${conds.join(" AND ")}
             ORDER BY COALESCE(e.season_number, 9999) ASC,
                      COALESCE(e.episode_number, 9999) ASC,
                      e.published_at DESC
             LIMIT ? OFFSET ?`
          )
            .bind(...binds)
            .all();
          return json(results, 200, 60);
        }
      }

      // =====================================================================
      // MODULE 3 : RFF (Radio Francophone de Furnality) — rff_*
      // =====================================================================
      if (method === "GET" && segments[0] === "api" && segments[1] === "rff") {
        const resource = segments[2];
        const rawId = segments[3] ? safeDecode(segments[3]) : null;
        if (segments[3] && rawId === null) {
          return json({ error: "Identifiant invalide" }, 400, 0);
        }

        if (resource === "bootstrap" && segments.length === 3) {
          const [stationsRes, podcastsRes, scheduleRes] = await env.DB.batch([
            env.DB.prepare("SELECT * FROM rff_stations ORDER BY display_order ASC, id ASC"),
            env.DB.prepare(
              `SELECT p.*, s.code AS station_code, s.slug AS station_slug, s.name AS station_name
               FROM rff_podcasts p
               LEFT JOIN rff_stations s ON s.id = p.station_id
               WHERE p.is_published = 1
               ORDER BY p.display_order ASC, p.id DESC`
            ),
            env.DB.prepare(
              `SELECT sc.*, s.code AS station_code, s.slug AS station_slug, s.name AS station_name
               FROM rff_schedule sc
               JOIN rff_stations s ON s.id = sc.station_id
               ORDER BY sc.day_of_week ASC, sc.start_time ASC`
            ),
          ]);
          return json(
            {
              stations: stationsRes.results,
              podcasts: podcastsRes.results,
              schedule: scheduleRes.results,
            },
            200,
            60
          );
        }

        if (resource === "stations" && segments.length === 3) {
          const region = params.get("region");
          const conds = [];
          const binds = [];
          if (region) {
            conds.push("region_code = ?");
            binds.push(region.toUpperCase());
          }
          const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
          const { results } = await env.DB.prepare(
            `SELECT * FROM rff_stations ${where} ORDER BY display_order ASC, id ASC`
          )
            .bind(...binds)
            .all();
          return json(results, 200, 60);
        }

        if (resource === "stations" && segments.length === 4) {
          const stmt = isNumericId(rawId)
            ? env.DB.prepare("SELECT * FROM rff_stations WHERE id = ?").bind(Number(rawId))
            : env.DB.prepare(
                "SELECT * FROM rff_stations WHERE LOWER(slug) = LOWER(?) OR LOWER(code) = LOWER(?)"
              ).bind(rawId, rawId);
          const station = await stmt.first();
          if (!station) return json({ error: "Antenne RFF introuvable" }, 404, 0);

          const [showsRes, scheduleRes, podcastsRes] = await env.DB.batch([
            env.DB.prepare(
              `SELECT * FROM rff_shows
               WHERE station_id = ? AND is_published = 1
               ORDER BY display_order ASC, id ASC`
            ).bind(station.id),
            env.DB.prepare(
              `SELECT * FROM rff_schedule
               WHERE station_id = ?
               ORDER BY day_of_week ASC, start_time ASC`
            ).bind(station.id),
            env.DB.prepare(
              `SELECT * FROM rff_podcasts
               WHERE station_id = ? AND is_published = 1
               ORDER BY display_order ASC, id DESC`
            ).bind(station.id),
          ]);

          return json(
            {
              ...station,
              shows: showsRes.results,
              schedule: scheduleRes.results,
              podcasts: podcastsRes.results,
            },
            200,
            60
          );
        }

        if (resource === "shows" && segments.length === 3) {
          const station = params.get("station");
          const conds = ["sh.is_published = 1"];
          const binds = [];
          if (station) {
            if (isNumericId(station)) {
              conds.push("sh.station_id = ?");
              binds.push(Number(station));
            } else {
              conds.push("(LOWER(s.slug) = LOWER(?) OR LOWER(s.code) = LOWER(?))");
              binds.push(station, station);
            }
          }
          const { results } = await env.DB.prepare(
            `SELECT sh.*, s.code AS station_code, s.slug AS station_slug, s.name AS station_name
             FROM rff_shows sh
             JOIN rff_stations s ON s.id = sh.station_id
             WHERE ${conds.join(" AND ")}
             ORDER BY sh.display_order ASC, sh.id ASC`
          )
            .bind(...binds)
            .all();
          return json(results, 200, 60);
        }

        if (resource === "schedule" && segments.length === 3) {
          const station = params.get("station");
          const day = params.get("day");
          const conds = [];
          const binds = [];
          if (station) {
            if (isNumericId(station)) {
              conds.push("sc.station_id = ?");
              binds.push(Number(station));
            } else {
              conds.push("(LOWER(s.slug) = LOWER(?) OR LOWER(s.code) = LOWER(?))");
              binds.push(station, station);
            }
          }
          if (day !== null && day !== "" && /^[0-6]$/.test(day)) {
            conds.push("sc.day_of_week = ?");
            binds.push(Number(day));
          }
          const where = conds.length ? `WHERE ${conds.join(" AND ")}` : "";
          const { results } = await env.DB.prepare(
            `SELECT sc.*, s.code AS station_code, s.slug AS station_slug, s.name AS station_name
             FROM rff_schedule sc
             JOIN rff_stations s ON s.id = sc.station_id
             ${where}
             ORDER BY sc.day_of_week ASC, sc.start_time ASC`
          )
            .bind(...binds)
            .all();
          return json(results, 200, 60);
        }

        if (resource === "podcasts" && segments.length === 3) {
          const station = params.get("station");
          const conds = ["p.is_published = 1"];
          const binds = [];
          if (station) {
            if (isNumericId(station)) {
              conds.push("p.station_id = ?");
              binds.push(Number(station));
            } else {
              conds.push("(LOWER(s.slug) = LOWER(?) OR LOWER(s.code) = LOWER(?))");
              binds.push(station, station);
            }
          }
          const { results } = await env.DB.prepare(
            `SELECT p.*, s.code AS station_code, s.slug AS station_slug, s.name AS station_name,
                    (SELECT COUNT(*) FROM rff_episodes e WHERE e.podcast_id = p.id AND e.is_published = 1) AS episode_count
             FROM rff_podcasts p
             LEFT JOIN rff_stations s ON s.id = p.station_id
             WHERE ${conds.join(" AND ")}
             ORDER BY p.display_order ASC, p.id DESC`
          )
            .bind(...binds)
            .all();
          return json(results, 200, 60);
        }

        if (resource === "podcasts" && segments.length === 4) {
          const stmt = isNumericId(rawId)
            ? env.DB.prepare(
                `SELECT p.*, s.code AS station_code, s.slug AS station_slug, s.name AS station_name
                 FROM rff_podcasts p
                 LEFT JOIN rff_stations s ON s.id = p.station_id
                 WHERE p.id = ? AND p.is_published = 1`
              ).bind(Number(rawId))
            : env.DB.prepare(
                `SELECT p.*, s.code AS station_code, s.slug AS station_slug, s.name AS station_name
                 FROM rff_podcasts p
                 LEFT JOIN rff_stations s ON s.id = p.station_id
                 WHERE p.slug = ? AND p.is_published = 1`
              ).bind(rawId);

          const podcast = await stmt.first();
          if (!podcast) return json({ error: "Podcast RFF introuvable" }, 404, 0);

          const { results: episodes } = await env.DB.prepare(
            `SELECT * FROM rff_episodes
             WHERE podcast_id = ? AND is_published = 1
             ORDER BY COALESCE(episode_number, 9999) ASC, published_at DESC`
          )
            .bind(podcast.id)
            .all();

          return json({ ...podcast, episodes }, 200, 60);
        }

        if (resource === "episodes" && segments.length === 3) {
          const podcast = params.get("podcast");
          const limit = parseIntParam(params.get("limit"), 40, 1, 100);
          const offset = parseIntParam(params.get("offset"), 0, 0, 10000);
          const conds = ["e.is_published = 1"];
          const binds = [];

          if (podcast) {
            if (isNumericId(podcast)) {
              conds.push("e.podcast_id = ?");
              binds.push(Number(podcast));
            } else {
              conds.push("p.slug = ?");
              binds.push(podcast);
            }
          }
          binds.push(limit, offset);
          const { results } = await env.DB.prepare(
            `SELECT e.*, p.slug AS podcast_slug, p.title AS podcast_title
             FROM rff_episodes e
             JOIN rff_podcasts p ON p.id = e.podcast_id
             WHERE ${conds.join(" AND ")}
             ORDER BY COALESCE(e.episode_number, 9999) ASC, e.published_at DESC
             LIMIT ? OFFSET ?`
          )
            .bind(...binds)
            .all();
          return json(results, 200, 60);
        }
      }

      // =====================================================================
      // MODULE 4 : CRAN — cran_registry / cran_docs / cran_decisions / cran_signals / cran_reports
      // =====================================================================
      if (segments[0] === "api" && segments[1] === "cran") {
        const resource = segments[2];
        const rawId = segments[3] ? safeDecode(segments[3]) : null;
        if (segments[3] && rawId === null) {
          return json({ error: "Identifiant invalide" }, 400, 0);
        }

        // Dépôt de signalement public (POST uniquement, lecture privée pour protéger les e-mails)
        if (method === "POST" && resource === "reports" && segments.length === 3) {
          let body;
          try {
            body = await request.json();
          } catch {
            return json({ error: "Corps JSON invalide" }, 400, 0);
          }

          const targetEntity = typeof body.target_entity === "string" ? body.target_entity.trim() : "";
          const category = typeof body.category === "string" ? body.category.trim() : "";
          const description = typeof body.description === "string" ? body.description.trim() : "";
          const targetUrl = typeof body.target_url === "string" ? body.target_url.trim() : "";
          const reporterEmail = typeof body.reporter_email === "string" ? body.reporter_email.trim() : "";

          if (!targetEntity || targetEntity.length > 120) {
            return json({ error: "Champ target_entity requis (120 caractères max)." }, 400, 0);
          }
          if (!VALID_REPORT_CATEGORIES.has(category)) {
            return json({ error: "Catégorie de signalement invalide." }, 400, 0);
          }
          if (description.length < 10 || description.length > 3000) {
            return json({ error: "La description doit contenir entre 10 et 3000 caractères." }, 400, 0);
          }
          if (targetUrl && (targetUrl.length > 500 || !/^https?:\/\//i.test(targetUrl))) {
            return json({ error: "target_url doit commencer par http:// ou https://." }, 400, 0);
          }
          if (
            reporterEmail &&
            (reporterEmail.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(reporterEmail))
          ) {
            return json({ error: "Adresse e-mail invalide." }, 400, 0);
          }

          const referenceCode = makeReportCode();
          await env.DB.prepare(
            `INSERT INTO cran_reports (reference_code, target_entity, target_url, category, description, reporter_email)
             VALUES (?, ?, ?, ?, ?, ?)`
          )
            .bind(
              referenceCode,
              targetEntity,
              targetUrl || null,
              category,
              description,
              reporterEmail || null
            )
            .run();

          return json({ ok: true, reference_code: referenceCode, status: "recu" }, 201, 0);
        }

        if (method === "GET") {
          if (resource === "bootstrap" && segments.length === 3) {
            const [registryRes, docsRes, decisionsRes, signalsRes] = await env.DB.batch([
              env.DB.prepare(
                `SELECT * FROM cran_registry
                 WHERE is_public = 1
                 ORDER BY entite_type ASC, COALESCE(legacy_diffusion_id, 999999) ASC, id ASC`
              ),
              env.DB.prepare(
                `SELECT * FROM cran_docs
                 WHERE publie = 1
                 ORDER BY ordre ASC, id ASC`
              ),
              env.DB.prepare(
                `SELECT * FROM cran_decisions
                 WHERE publie = 1
                 ORDER BY date DESC, id DESC
                 LIMIT 100`
              ),
              env.DB.prepare(
                `SELECT * FROM cran_signals
                 WHERE is_active = 1
                 ORDER BY display_order ASC, id ASC`
              ),
            ]);
            return json(
              {
                registry: registryRes.results,
                docs: docsRes.results,
                decisions: decisionsRes.results,
                signals: signalsRes.results,
              },
              200,
              60
            );
          }

          // Nouveau endpoint + alias legacy /api/cran/chaines
          if ((resource === "registry" || resource === "chaines") && segments.length === 3) {
            const type = params.get("type");
            const statut = params.get("statut");
            const conds = ["is_public = 1"];
            const binds = [];

            if (type) {
              conds.push("entite_type = ?");
              binds.push(type);
            }
            if (statut) {
              conds.push("statut = ?");
              binds.push(statut);
            }

            const { results } = await env.DB.prepare(
              `SELECT id, legacy_diffusion_id, legacy_diffusion_id AS diffusion_id,
                      entite_type, entite_slug, entite_nom, statut,
                      numero_autorisation, date_autorisation, responsable,
                      notes, historique, updated_at
               FROM cran_registry
               WHERE ${conds.join(" AND ")}
               ORDER BY COALESCE(legacy_diffusion_id, 999999) ASC, id ASC`
            )
              .bind(...binds)
              .all();
            return json(results, 200, 60);
          }

          // Nouveau endpoint + alias legacy /api/cran/documents
          if ((resource === "docs" || resource === "documents") && segments.length === 3) {
            const categorie = params.get("categorie");
            const conds = ["publie = 1"];
            const binds = [];
            if (categorie) {
              conds.push("categorie = ?");
              binds.push(categorie);
            }
            const { results } = await env.DB.prepare(
              `SELECT * FROM cran_docs WHERE ${conds.join(" AND ")} ORDER BY ordre ASC, id ASC`
            )
              .bind(...binds)
              .all();
            return json(results, 200, 300);
          }

          // Nouveau endpoint + alias legacy /api/cran/news
          if ((resource === "decisions" || resource === "news") && segments.length === 3) {
            const type = params.get("type");
            const entite = params.get("entite");
            const limit = parseIntParam(params.get("limit"), 100, 1, 200);
            const offset = parseIntParam(params.get("offset"), 0, 0, 10000);
            const conds = ["publie = 1"];
            const binds = [];

            if (type) {
              conds.push("type = ?");
              binds.push(type);
            }
            if (entite) {
              conds.push("(LOWER(entite_slug) = LOWER(?) OR LOWER(entite_nom) LIKE LOWER(?))");
              binds.push(entite, `%${entite}%`);
            }
            binds.push(limit, offset);

            const { results } = await env.DB.prepare(
              `SELECT id, titre, type, date, resume, contenu,
                      legacy_diffusion_id, legacy_diffusion_id AS diffusion_id,
                      entite_slug, entite_nom, numero_decision, publie
               FROM cran_decisions
               WHERE ${conds.join(" AND ")}
               ORDER BY date DESC, id DESC
               LIMIT ? OFFSET ?`
            )
              .bind(...binds)
              .all();
            return json(results, 200, 60);
          }

          if ((resource === "decisions" || resource === "news") && segments.length === 4) {
            const stmt = isNumericId(rawId)
              ? env.DB.prepare(
                  `SELECT id, titre, type, date, resume, contenu,
                          legacy_diffusion_id, legacy_diffusion_id AS diffusion_id,
                          entite_slug, entite_nom, numero_decision, publie
                   FROM cran_decisions WHERE id = ? AND publie = 1`
                ).bind(Number(rawId))
              : env.DB.prepare(
                  `SELECT id, titre, type, date, resume, contenu,
                          legacy_diffusion_id, legacy_diffusion_id AS diffusion_id,
                          entite_slug, entite_nom, numero_decision, publie
                   FROM cran_decisions WHERE numero_decision = ? AND publie = 1`
                ).bind(rawId);

            const decision = await stmt.first();
            if (!decision) return json({ error: "Décision introuvable" }, 404, 0);
            return json(decision, 200, 60);
          }

          if (resource === "signals" && segments.length === 3) {
            const signalType = params.get("type");
            const conds = ["is_active = 1"];
            const binds = [];
            if (signalType) {
              conds.push("signal_type = ?");
              binds.push(signalType);
            }
            const { results } = await env.DB.prepare(
              `SELECT * FROM cran_signals
               WHERE ${conds.join(" AND ")}
               ORDER BY display_order ASC, id ASC`
            )
              .bind(...binds)
              .all();
            return json(results, 200, 300);
          }
        }
      }

      // =====================================================================
      // MODULE 5 : FURNALITY NEWS — tables news_* intactes
      // =====================================================================
      if (segments[0] === "api" && segments[1] === "news") {
        const resource = segments[2];
        const rawId = segments[3] ? safeDecode(segments[3]) : null;

        if (method === "GET" && resource === "rubriques" && segments.length === 3) {
          const { results } = await env.DB.prepare(
            "SELECT * FROM news_rubriques WHERE publie = 1 ORDER BY ordre ASC, id ASC"
          ).all();
          return json(results, 200, 300);
        }

        if (method === "GET" && resource === "articles" && segments.length === 3) {
          const rubrique = params.get("rubrique");
          const une = params.get("une");
          const search = params.get("q");
          const limit = parseIntParam(params.get("limit"), 30, 1, 100);
          const offset = parseIntParam(params.get("offset"), 0, 0, 10000);
          const conds = ["a.publie = 1"];
          const binds = [];

          if (rubrique) {
            if (isNumericId(rubrique)) {
              conds.push("a.rubrique_id = ?");
              binds.push(Number(rubrique));
            } else {
              conds.push("r.slug = ?");
              binds.push(rubrique);
            }
          }
          if (une === "1") {
            conds.push("a.a_la_une > 0");
          }
          if (search && search.trim()) {
            const like = `%${search.trim().slice(0, 100)}%`;
            conds.push("(a.titre LIKE ? OR a.chapo LIKE ?)");
            binds.push(like, like);
          }

          const order =
            une === "1"
              ? "a.a_la_une DESC, a.date_publication DESC, a.id DESC"
              : "a.date_publication DESC, a.id DESC";
          binds.push(limit, offset);

          const { results } = await env.DB.prepare(
            `SELECT a.id, a.titre, a.chapo, a.image, a.rubrique_id, a.auteur, a.source,
                    a.date_publication, a.a_la_une, a.publie,
                    r.nom AS rubrique_nom, r.slug AS rubrique_slug, r.couleur AS rubrique_couleur
             FROM news_articles a
             LEFT JOIN news_rubriques r ON r.id = a.rubrique_id
             WHERE ${conds.join(" AND ")}
             ORDER BY ${order}
             LIMIT ? OFFSET ?`
          )
            .bind(...binds)
            .all();
          return json(results, 200, 60);
        }

        if (method === "GET" && resource === "articles" && segments.length === 4) {
          if (!rawId || !isNumericId(rawId)) {
            return json({ error: "Identifiant d'article invalide" }, 400, 0);
          }
          const article = await env.DB.prepare(
            `SELECT a.*, r.nom AS rubrique_nom, r.slug AS rubrique_slug, r.couleur AS rubrique_couleur
             FROM news_articles a
             LEFT JOIN news_rubriques r ON r.id = a.rubrique_id
             WHERE a.id = ? AND a.publie = 1`
          )
            .bind(Number(rawId))
            .first();
          if (!article) return json({ error: "Article introuvable" }, 404, 0);
          return json(article, 200, 60);
        }

        if (
          method === "POST" &&
          resource === "push" &&
          segments[3] === "subscribe" &&
          segments.length === 4
        ) {
          let body;
          try {
            body = await request.json();
          } catch {
            return json({ error: "Corps JSON invalide" }, 400, 0);
          }

          const endpoint = typeof body.endpoint === "string" ? body.endpoint.trim() : "";
          const p256dh =
            typeof body?.keys?.p256dh === "string"
              ? body.keys.p256dh.trim()
              : typeof body.p256dh === "string"
              ? body.p256dh.trim()
              : "";
          const auth =
            typeof body?.keys?.auth === "string"
              ? body.keys.auth.trim()
              : typeof body.auth === "string"
              ? body.auth.trim()
              : "";

          if (!endpoint || endpoint.length > 2000 || !endpoint.startsWith("https://")) {
            return json({ error: "Endpoint push invalide" }, 400, 0);
          }
          if (!p256dh || !auth) {
            return json({ error: "Clés p256dh et auth requises" }, 400, 0);
          }

          await env.DB.prepare(
            `INSERT INTO news_push_subs (endpoint, p256dh, auth)
             VALUES (?, ?, ?)
             ON CONFLICT(endpoint) DO UPDATE SET
               p256dh = excluded.p256dh,
               auth = excluded.auth`
          )
            .bind(endpoint, p256dh, auth)
            .run();

          return json({ ok: true }, 201, 0);
        }
      }

      // =====================================================================
      // ALIAS DE COMPATIBILITÉ (anciens fronts branchés sur les nouvelles tables)
      // =====================================================================
      if (method === "GET" && path === "/api/diffusions") {
        const [tvRes, radRes] = await env.DB.batch([
          env.DB.prepare(
            `SELECT CAST(id AS TEXT) AS id,
                    name AS nom,
                    logo_url AS logo,
                    COALESCE(stream_url, '') AS stream_url,
                    CASE
                      WHEN channel_group = 'archive' THEN 'ARCHIVE'
                      WHEN channel_group = 'bonus' THEN 'BONUS'
                      ELSE 'TRUE'
                    END AS status,
                    'TV' AS role
             FROM zap_channels
             ORDER BY display_order ASC, canal_number ASC`
          ),
          env.DB.prepare(
            `SELECT CAST(id AS TEXT) AS id,
                    name AS nom,
                    logo_url AS logo,
                    COALESCE(stream_url, '') AS stream_url,
                    CASE
                      WHEN station_group = 'archive' THEN 'ARCHIVE'
                      WHEN is_enabled = 1 THEN 'TRUE'
                      ELSE 'FALSE'
                    END AS status,
                    'RDO' AS role
             FROM rad_stations
             ORDER BY display_order ASC, id ASC`
          ),
        ]);
        return json([...tvRes.results, ...radRes.results], 200, 60);
      }

      if (method === "GET" && path === "/api/shows") {
        const [tvVideosRes, tvShowsOnlyRes, radEpRes, radPodOnlyRes] = await env.DB.batch([
          env.DB.prepare(
            `SELECT v.id,
                    s.production,
                    COALESCE(v.channel_id, s.channel_id) AS diffusion_id,
                    COALESCE(s.title, v.title) AS nom,
                    COALESCE(s.poster_url, v.thumbnail_url) AS image,
                    v.video_url,
                    COALESCE(s.description, v.description) AS description,
                    NULL AS podcast_url,
                    CASE WHEN v.is_featured = 1 THEN 'TRUE' ELSE 'FALSE' END AS is_featured,
                    v.season_number AS saison,
                    v.episode_number AS episode,
                    v.title AS episode_name
             FROM zap_videos v
             LEFT JOIN zap_shows s ON s.id = v.show_id
             WHERE v.is_published = 1`
          ),
          env.DB.prepare(
            `SELECT s.id,
                    s.production,
                    s.channel_id AS diffusion_id,
                    s.title AS nom,
                    s.poster_url AS image,
                    NULL AS video_url,
                    s.description,
                    NULL AS podcast_url,
                    CASE WHEN s.is_featured = 1 THEN 'TRUE' ELSE 'FALSE' END AS is_featured,
                    NULL AS saison,
                    NULL AS episode,
                    NULL AS episode_name
             FROM zap_shows s
             WHERE s.is_published = 1
               AND NOT EXISTS (
                 SELECT 1 FROM zap_videos v WHERE v.show_id = s.id AND v.is_published = 1
               )`
          ),
          env.DB.prepare(
            `SELECT e.id,
                    p.production,
                    p.station_id AS diffusion_id,
                    p.title AS nom,
                    p.cover_url AS image,
                    NULL AS video_url,
                    p.description,
                    e.audio_url AS podcast_url,
                    CASE WHEN p.is_featured = 1 THEN 'TRUE' ELSE 'FALSE' END AS is_featured,
                    e.season_number AS saison,
                    e.episode_number AS episode,
                    e.title AS episode_name
             FROM rad_episodes e
             LEFT JOIN rad_podcasts p ON p.id = e.podcast_id
             WHERE e.is_published = 1`
          ),
          env.DB.prepare(
            `SELECT p.id,
                    p.production,
                    p.station_id AS diffusion_id,
                    p.title AS nom,
                    p.cover_url AS image,
                    NULL AS video_url,
                    p.description,
                    NULL AS podcast_url,
                    CASE WHEN p.is_featured = 1 THEN 'TRUE' ELSE 'FALSE' END AS is_featured,
                    NULL AS saison,
                    NULL AS episode,
                    NULL AS episode_name
             FROM rad_podcasts p
             WHERE p.is_published = 1
               AND NOT EXISTS (
                 SELECT 1 FROM rad_episodes e WHERE e.podcast_id = p.id AND e.is_published = 1
               )`
          ),
        ]);

        const merged = [
          ...tvVideosRes.results,
          ...tvShowsOnlyRes.results,
          ...radEpRes.results,
          ...radPodOnlyRes.results,
        ].sort((a, b) => a.id - b.id);

        return json(merged, 200, 60);
      }

      if (method !== "GET" && method !== "POST") {
        return json({ error: "Méthode non autorisée" }, 405, 0);
      }

      return json({ error: "Route introuvable" }, 404, 0);
    } catch (err) {
      console.error("Worker error:", err);
      return json({ error: "Erreur interne du serveur" }, 500, 0);
    }
  },
};

// ===== admin.js =====
/**
 * Furnality Studio — API d'administration (dashboard)
 * Toutes les routes sont sous /api/admin et exigent une session ouverte par passkey (voir auth.js).
 *
 * L'API lit la structure de la base (PRAGMA) : elle fonctionne pour toute table autorisée,
 * y compris celles ajoutées plus tard. Requêtes préparées uniquement, identifiants validés.
 */


const ALLOWED_PREFIXES = ["zap_", "news_", "rad_", "rff_", "cran_"];
const ALLOWED_EXACT = ["footer_links"];
const HIDDEN_TABLES = new Set(["news_push_subs"]); // abonnements push : jamais exposés

const MAX_LIMIT = 200;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function isAllowedName(name) {
  if (HIDDEN_TABLES.has(name)) return false;
  return ALLOWED_EXACT.includes(name) || ALLOWED_PREFIXES.some((p) => name.startsWith(p));
}

function respond(data, status, cors) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Robots-Tag": "noindex",
      ...cors,
    },
  });
}

const qi = (name) => `"${String(name).replace(/"/g, '""')}"`;

// ---------------------------------------------------------------------------
// Schéma
// ---------------------------------------------------------------------------
function parseEnums(sql) {
  const enums = {};
  if (!sql) return enums;
  const re = /CHECK\s*\(\s*["`\[]?(\w+)["`\]]?\s+IN\s*\(([^)]*)\)\s*\)/gi;
  let m;
  while ((m = re.exec(sql))) {
    const values = [...m[2].matchAll(/'((?:[^']|'')*)'/g)].map((v) => v[1].replace(/''/g, "'"));
    if (values.length) enums[m[1]] = values;
  }
  return enums;
}

function cleanDefault(raw) {
  if (raw === null || raw === undefined) return null;
  let s = String(raw).trim();
  if (/^'.*'$/.test(s)) return s.slice(1, -1).replace(/''/g, "'");
  if (/^\(?\s*datetime\('now'\)\s*\)?$/i.test(s) || /^CURRENT_TIMESTAMP$/i.test(s)) return "__now__";
  if (/^-?\d+(\.\d+)?$/.test(s)) return Number(s);
  return s;
}

const category = (name) => ALLOWED_EXACT.includes(name) ? name : ALLOWED_PREFIXES.find((p) => name.startsWith(p));
const can = (me, name, action) => me.root || (!!me.perms[category(name)] && (!action || me.perms[category(name)].includes(action)));
function demand(me, name, action) {
  if (!can(me, name, action)) throw new HttpError(403, "Ton profil n'a pas ce droit.");
}

async function listTables(env, me) {
  const { results } = await env.DB.prepare(
    "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' ORDER BY name"
  ).all();
  return results.filter((t) => isAllowedName(t.name) && can(me, t.name));
}

async function describeTable(env, table) {
  const { results } = await env.DB.prepare(`PRAGMA table_info(${qi(table.name)})`).all();
  const enums = parseEnums(table.sql);
  const columns = results.map((c) => ({
    name: c.name,
    type: (c.type || "").toUpperCase(),
    notnull: !!c.notnull,
    default: cleanDefault(c.dflt_value),
    pk: c.pk > 0,
    enum: enums[c.name] || null,
  }));
  return { name: table.name, columns };
}

async function getTable(env, me, name, action) {
  if (typeof name !== "string" || !isAllowedName(name)) {
    throw new HttpError(404, "Table inconnue ou non autorisée.");
  }
  demand(me, name, action);
  const tables = await listTables(env, me);
  const t = tables.find((x) => x.name === name);
  if (!t) throw new HttpError(404, "Table introuvable.");
  return describeTable(env, t);
}

const isTextType = (type) => type === "" || /CHAR|TEXT|CLOB/.test(type);
const isIntType = (type) => /INT/.test(type);
const isRealType = (type) => /REAL|FLOA|DOUB|NUM|DEC/.test(type);

// ---------------------------------------------------------------------------
// Conversion des valeurs reçues
// ---------------------------------------------------------------------------
function coerce(col, raw) {
  if (raw === undefined) return { skip: true };
  let v = raw;
  if (typeof v === "string") {
    const trimmed = v.trim();
    if (trimmed === "" && !col.pk) v = null;
  }
  if (v === null) return { value: null };
  if (typeof v === "boolean") v = v ? 1 : 0;
  if (isIntType(col.type)) {
    const n = Number(v);
    if (!Number.isFinite(n) || !Number.isInteger(n)) {
      throw new HttpError(400, `« ${col.name} » doit être un nombre entier.`);
    }
    return { value: n };
  }
  if (isRealType(col.type)) {
    const n = Number(v);
    if (!Number.isFinite(n)) throw new HttpError(400, `« ${col.name} » doit être un nombre.`);
    return { value: n };
  }
  if (typeof v === "object") throw new HttpError(400, `Valeur invalide pour « ${col.name} ».`);
  return { value: String(v) };
}

function buildValues(table, input, mode) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new HttpError(400, "Corps de requête invalide (« values » attendu).");
  }
  const byName = new Map(table.columns.map((c) => [c.name, c]));
  for (const key of Object.keys(input)) {
    if (!byName.has(key)) throw new HttpError(400, `Colonne inconnue : « ${key} ».`);
  }
  const out = {};
  for (const col of table.columns) {
    if (!(col.name in input)) continue;
    if (mode === "update" && col.name === "id" && col.pk) continue; // l'identifiant ne change pas
    const r = coerce(col, input[col.name]);
    if (r.skip) continue;
    if (r.value === null && col.notnull) {
      if (mode === "insert" && col.default !== null) continue; // la valeur par défaut s'applique
      if (!(col.pk && isIntType(col.type) && mode === "insert")) {
        throw new HttpError(400, `Le champ « ${col.name} » est obligatoire.`);
      }
      continue;
    }
    if (r.value === null && col.pk && mode === "insert") continue;
    out[col.name] = r.value;
  }
  const hasUpdatedAt = byName.has("updated_at");
  if (mode === "update" && hasUpdatedAt && !("updated_at" in input)) {
    out.__touch = true;
  }
  return out;
}

function friendlyDbError(err) {
  const msg = String(err && err.message ? err.message : err);
  let m;
  if ((m = msg.match(/UNIQUE constraint failed: (\w+)\.(\w+)/))) {
    return `Cette valeur existe déjà pour « ${m[2]} » : elle doit être unique.`;
  }
  if ((m = msg.match(/NOT NULL constraint failed: (\w+)\.(\w+)/))) {
    return `Le champ « ${m[2]} » est obligatoire.`;
  }
  if (/CHECK constraint failed/i.test(msg)) {
    return "Une valeur n'est pas autorisée (liste de choix ou contrainte non respectée).";
  }
  if (/FOREIGN KEY constraint failed/i.test(msg)) {
    return "Cette ligne est liée à d'autres données (suppression ou référence impossible).";
  }
  return null;
}

// ---------------------------------------------------------------------------
// Routes
// ---------------------------------------------------------------------------
async function routeSchema(env, me) {
  const tables = await listTables(env, me);
  const described = await Promise.all(
    tables.map(async (t) => {
      const d = await describeTable(env, t);
      const c = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${qi(t.name)}`).first();
      return { ...d, count: c ? c.n : 0 };
    })
  );
  return { tables: described, me: { name: me.name, root: me.root, perms: me.perms, deviceId: me.deviceId } };
}

async function routeRows(env, me, url) {
  const p = url.searchParams;
  const table = await getTable(env, me, p.get("table"));
  const limit = Math.min(Math.max(parseInt(p.get("limit") || "50", 10) || 50, 1), MAX_LIMIT);
  const offset = Math.max(parseInt(p.get("offset") || "0", 10) || 0, 0);
  const names = new Set(table.columns.map((c) => c.name));

  const binds = [];
  let where = "";
  const q = (p.get("q") || "").trim();
  if (q) {
    const textCols = table.columns.filter((c) => isTextType(c.type)).map((c) => c.name);
    const numCols = table.columns.filter((c) => !isTextType(c.type)).map((c) => c.name);
    const parts = [...textCols, ...numCols].map((n) => `CAST(${qi(n)} AS TEXT) LIKE ? ESCAPE '\\'`);
    if (parts.length) {
      const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
      where = `WHERE ${parts.join(" OR ")}`;
      parts.forEach(() => binds.push(like));
    }
  }

  let orderSql;
  const order = p.get("order");
  const dir = p.get("dir") === "desc" ? "DESC" : "ASC";
  if (order && names.has(order)) {
    orderSql = `${qi(order)} ${dir}, rowid ASC`;
  } else if (names.has("display_order")) {
    orderSql = `"display_order" ASC, rowid ASC`;
  } else {
    orderSql = "rowid DESC";
  }

  const total = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${qi(table.name)} ${where}`)
    .bind(...binds)
    .first();
  const { results } = await env.DB.prepare(
    `SELECT rowid AS _rid, * FROM ${qi(table.name)} ${where} ORDER BY ${orderSql} LIMIT ? OFFSET ?`
  )
    .bind(...binds, limit, offset)
    .all();

  return { table: table.name, total: total ? total.n : 0, limit, offset, rows: results };
}

async function fetchRow(env, table, rid) {
  return env.DB.prepare(`SELECT rowid AS _rid, * FROM ${qi(table)} WHERE rowid = ?`).bind(rid).first();
}

async function routeInsert(env, me, body) {
  const table = await getTable(env, me, body.table, "add");
  const values = buildValues(table, body.values || {}, "insert");
  const cols = table.columns.map((c) => c.name);
  const keys = Object.keys(values).filter((k) => cols.includes(k));

  let sql;
  if (keys.length === 0) {
    sql = `INSERT INTO ${qi(table.name)} DEFAULT VALUES`;
  } else {
    sql = `INSERT INTO ${qi(table.name)} (${keys.map(qi).join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`;
  }
  const res = await env.DB.prepare(sql)
    .bind(...keys.map((k) => values[k]))
    .run();
  const rid = res.meta && res.meta.last_row_id;
  const row = rid ? await fetchRow(env, table.name, rid) : null;
  return { ok: true, row };
}

async function routeUpdate(env, me, body) {
  const table = await getTable(env, me, body.table, "edit");
  const rid = Number(body.rid);
  if (!Number.isInteger(rid)) throw new HttpError(400, "Identifiant de ligne manquant.");
  const values = buildValues(table, body.values || {}, "update");
  const touch = values.__touch;
  delete values.__touch;
  const keys = Object.keys(values);
  if (!keys.length && !touch) throw new HttpError(400, "Rien à modifier.");

  const sets = keys.map((k) => `${qi(k)} = ?`);
  if (touch) sets.push(`"updated_at" = datetime('now')`);
  const res = await env.DB.prepare(`UPDATE ${qi(table.name)} SET ${sets.join(", ")} WHERE rowid = ?`)
    .bind(...keys.map((k) => values[k]), rid)
    .run();
  if (res.meta && res.meta.changes === 0) throw new HttpError(404, "Ligne introuvable.");
  return { ok: true, row: await fetchRow(env, table.name, rid) };
}

async function routeDelete(env, me, url) {
  const table = await getTable(env, me, url.searchParams.get("table"), "delete");
  const rid = Number(url.searchParams.get("rid"));
  if (!Number.isInteger(rid)) throw new HttpError(400, "Identifiant de ligne manquant.");
  const res = await env.DB.prepare(`DELETE FROM ${qi(table.name)} WHERE rowid = ?`).bind(rid).run();
  if (res.meta && res.meta.changes === 0) throw new HttpError(404, "Ligne introuvable.");
  return { ok: true };
}

async function routeExport(env, me) {
  const tables = await listTables(env, me);
  const data = {};
  for (const t of tables) {
    const { results } = await env.DB.prepare(`SELECT * FROM ${qi(t.name)}`).all();
    data[t.name] = results;
  }
  return { exported_at: new Date().toISOString(), tables: data };
}

async function readBody(request) {
  try {
    const b = await request.json();
    if (!b || typeof b !== "object") throw new Error();
    return b;
  } catch {
    throw new HttpError(400, "Corps JSON invalide.");
  }
}

async function handleAdmin(request, env, url, cors) {
  try {
    const me = await getSession(request, env);
    if (!me) {
      return respond({ error: "Session expirée : déverrouille avec ton appareil." }, 401, cors);
    }

    const path = url.pathname.replace(/\/+$/, "");
    const method = request.method;

    if (path === "/api/admin/ping" && method === "GET") return respond({ ok: true }, 200, cors);
    if (path === "/api/admin/schema" && method === "GET") return respond(await routeSchema(env, me), 200, cors);
    if (path === "/api/admin/export" && method === "GET") return respond(await routeExport(env, me), 200, cors);
    if (path === "/api/admin/members" || path.startsWith("/api/admin/members/")) {
      if (!me.root) return respond({ error: "Réservé au Root." }, 403, cors);
      const [data, status] = await handleMembers(request, env, url, me);
      return respond(data, status, cors);
    }
    if (path === "/api/admin/rows") {
      if (method === "GET") return respond(await routeRows(env, me, url), 200, cors);
      if (method === "POST") return respond(await routeInsert(env, me, await readBody(request)), 201, cors);
      if (method === "PATCH") return respond(await routeUpdate(env, me, await readBody(request)), 200, cors);
      if (method === "DELETE") return respond(await routeDelete(env, me, url), 200, cors);
    }
    return respond({ error: "Route admin inconnue." }, 404, cors);
  } catch (err) {
    if (err instanceof HttpError) return respond({ error: err.message }, err.status, cors);
    const friendly = friendlyDbError(err);
    if (friendly) return respond({ error: friendly }, 400, cors);
    return respond({ error: "Erreur serveur.", detail: String(err && err.message ? err.message : err) }, 500, cors);
  }
}

// ===== auth.js =====
/**
 * Furnality Studio — accès au dashboard par passkey (Touch ID, Face ID, Windows Hello, clé de sécurité).
 *  - Aucun mot de passe n'ouvre le dashboard : le champ mot de passe est un piège.
 *  - 3 essais = appareil (identifiant navigateur + IP) sur liste noire.
 * Variables Cloudflare :
 *  ADMIN_ORIGIN  (texte)  adresse de la page admin, ex. https://mon-admin.pages.dev
 *  ENROLL_CODE   (secret) code TEMPORAIRE pour enregistrer un appareil, à supprimer ensuite
 */
const AUTH_MAX_TRIES = 3;
const AUTH_SESSION_MS = 8 * 60 * 60 * 1000; // durée maximale
const AUTH_IDLE_MS = 30 * 60 * 1000; // la page, elle, coupe après 15 min
const AUTH_INVITE_MS = 24 * 60 * 60 * 1000;
const CATEGORIES = ["zap_", "news_", "rad_", "rff_", "cran_", "footer_links"];
const ACTIONS = ["add", "edit", "delete"];
const AUTH_CHALLENGE_MS = 2 * 60 * 1000;
let authReady = false;

const authEnc = new TextEncoder();
const b64u = (buf) =>
  btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = (s) => Uint8Array.from(atob(String(s).replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const sha256 = async (data) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", typeof data === "string" ? authEnc.encode(data) : data));
const randomToken = () => b64u(crypto.getRandomValues(new Uint8Array(32)));
const sameBytes = (a, b) => a.length === b.length && a.reduce((d, x, i) => d | (x ^ b[i]), 0) === 0;

function authReply(data, status, cors) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...cors },
  });
}

// Tables adm_* : créées automatiquement, et invisibles depuis le dashboard.
async function authTables(env) {
  if (authReady) return;
  await env.DB.batch(
    [
      "CREATE TABLE IF NOT EXISTS adm_profiles (id INTEGER PRIMARY KEY, name TEXT NOT NULL, is_root INTEGER NOT NULL DEFAULT 0, perms TEXT NOT NULL DEFAULT '{}')",
      "INSERT OR IGNORE INTO adm_profiles (id, name, is_root) VALUES (1, 'Root', 1)",
      "CREATE TABLE IF NOT EXISTS adm_keys (id TEXT PRIMARY KEY, profile_id INTEGER NOT NULL, name TEXT, public_key TEXT NOT NULL, alg INTEGER NOT NULL, counter INTEGER NOT NULL DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP)",
      "CREATE TABLE IF NOT EXISTS adm_invites (hash TEXT PRIMARY KEY, profile_id INTEGER NOT NULL, expires INTEGER NOT NULL)",
      "CREATE TABLE IF NOT EXISTS adm_challenges (value TEXT PRIMARY KEY, kind TEXT NOT NULL, expires INTEGER NOT NULL)",
      "CREATE TABLE IF NOT EXISTS adm_logins (hash TEXT PRIMARY KEY, device_id TEXT NOT NULL, expires INTEGER NOT NULL, seen INTEGER NOT NULL)",
      "CREATE TABLE IF NOT EXISTS adm_blocks (key TEXT PRIMARY KEY, fails INTEGER NOT NULL, updated_at TEXT)",
    ].map((sql) => env.DB.prepare(sql))
  );
  authReady = true;
}

// ---------- Liste noire ----------
async function blockKeys(request, device) {
  const ip = request.headers.get("CF-Connecting-IP") || "inconnue";
  const keys = ["ip:" + b64u(await sha256(ip))];
  if (typeof device === "string" && /^[\w-]{16,64}$/.test(device)) keys.push("dev:" + device);
  return keys;
}
async function failCount(env, keys) {
  const row = await env.DB.prepare(`SELECT MAX(fails) AS n FROM adm_blocks WHERE key IN (${keys.map(() => "?")})`)
    .bind(...keys)
    .first();
  return (row && row.n) || 0;
}
async function addFail(env, keys) {
  await env.DB.batch(
    keys.map((k) =>
      env.DB.prepare(
        "INSERT INTO adm_blocks (key, fails, updated_at) VALUES (?, 1, datetime('now')) ON CONFLICT(key) DO UPDATE SET fails = fails + 1, updated_at = datetime('now')"
      ).bind(k)
    )
  );
  return failCount(env, keys);
}

// ---------- WebAuthn ----------
async function newChallenge(env, kind) {
  const value = randomToken();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM adm_challenges WHERE expires < ?").bind(Date.now()),
    env.DB.prepare("INSERT INTO adm_challenges VALUES (?, ?, ?)").bind(value, kind, Date.now() + AUTH_CHALLENGE_MS),
  ]);
  return value;
}

// Vérifie le type, l'origine et le défi (à usage unique).
async function checkClientData(env, raw, type, kind) {
  const data = JSON.parse(new TextDecoder().decode(raw));
  if (data.type !== type || data.origin !== env.ADMIN_ORIGIN) return false;
  const used = await env.DB.prepare("DELETE FROM adm_challenges WHERE value = ? AND kind = ? AND expires >= ? RETURNING value")
    .bind(String(data.challenge), kind, Date.now())
    .first();
  return !!used;
}

// Vérifie le site, la présence et la vérification biométrique / code de l'appareil.
async function checkAuthData(env, authData) {
  if (authData.length < 37) return false;
  const rpHash = await sha256(new URL(env.ADMIN_ORIGIN).hostname);
  return sameBytes(authData.slice(0, 32), rpHash) && (authData[32] & 0x05) === 0x05;
}

// Signature ECDSA : format DER (WebAuthn) vers format brut (WebCrypto).
function derToRaw(der) {
  let i = 2;
  const read = () => {
    const len = der[i + 1];
    let n = der.slice(i + 2, i + 2 + len);
    i += 2 + len;
    while (n.length > 32) n = n.slice(1);
    const out = new Uint8Array(32);
    out.set(n, 32 - n.length);
    return out;
  };
  return new Uint8Array([...read(), ...read()]);
}

function keyParams(alg) {
  if (alg === -7) return { imp: { name: "ECDSA", namedCurve: "P-256" }, ver: { name: "ECDSA", hash: "SHA-256" } };
  if (alg === -257) return { imp: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, ver: { name: "RSASSA-PKCS1-v1_5" } };
  return null;
}
const importKey = (spki, alg) => crypto.subtle.importKey("spki", spki, keyParams(alg).imp, false, ["verify"]);

async function verifyLogin(env, body) {
  const device = await env.DB.prepare("SELECT * FROM adm_keys WHERE id = ?").bind(String(body.id)).first();
  if (!device) return null;
  const clientData = unb64u(body.clientData);
  const authData = unb64u(body.authData);
  if (!(await checkClientData(env, clientData, "webauthn.get", "login"))) return null;
  if (!(await checkAuthData(env, authData))) return null;

  let signature = unb64u(body.signature);
  if (device.alg === -7) signature = derToRaw(signature);
  const signed = new Uint8Array([...authData, ...(await sha256(clientData))]);
  const key = await importKey(unb64u(device.public_key), device.alg);
  if (!(await crypto.subtle.verify(keyParams(device.alg).ver, key, signature, signed))) return null;

  const counter = new DataView(authData.buffer, authData.byteOffset + 33, 4).getUint32(0);
  if ((counter || device.counter) && counter <= device.counter) return null; // passkey clonée
  await env.DB.prepare("UPDATE adm_keys SET counter = ? WHERE id = ?").bind(counter, device.id).run();
  return device;
}

// ---------- Utilisé par admin.js ----------
const bearerHash = async (request) => b64u(await sha256((request.headers.get("Authorization") || "").replace(/^Bearer /, "").trim()));

async function getSession(request, env) {
  await authTables(env);
  const hash = await bearerHash(request);
  const now = Date.now();
  const row = await env.DB.prepare(
    "SELECT p.id, p.name, p.is_root, p.perms, d.id AS device_id FROM adm_logins s JOIN adm_keys d ON d.id = s.device_id JOIN adm_profiles p ON p.id = d.profile_id WHERE s.hash = ? AND s.expires > ? AND s.seen > ?"
  ).bind(hash, now, now - AUTH_IDLE_MS).first();
  if (!row) return null;
  await env.DB.prepare("UPDATE adm_logins SET seen = ? WHERE hash = ?").bind(now, hash).run();
  return { id: row.id, name: row.name, deviceId: row.device_id, root: !!row.is_root, perms: JSON.parse(row.perms) };
}

// Ne garde que les catégories et actions connues.
function cleanPerms(input) {
  const out = {};
  for (const c of CATEGORIES) if (Array.isArray(input?.[c])) out[c] = ACTIONS.filter((x) => input[c].includes(x));
  return out;
}

async function newInvite(env, profileId) {
  const code = randomToken();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM adm_invites WHERE profile_id = ? OR expires < ?").bind(profileId, Date.now()),
    env.DB.prepare("INSERT INTO adm_invites VALUES (?, ?, ?)").bind(b64u(await sha256(code)), profileId, Date.now() + AUTH_INVITE_MS),
  ]);
  return code;
}

// Gestion des membres : réservée au Root (vérifié par admin.js). Renvoie [données, statut].
async function handleMembers(request, env, url, me) {
  const path = url.pathname.replace(/\/+$/, "").replace("/api/admin/members", "");
  const method = request.method;
  const id = url.searchParams.get("id");
  const run = (sql, ...b) => env.DB.prepare(sql).bind(...b).run();
  const body = method === "POST" || method === "PATCH" ? await request.json() : {};

  if (path === "" && method === "GET") {
    const [p, k] = await env.DB.batch([
      env.DB.prepare("SELECT id, name, is_root, perms FROM adm_profiles ORDER BY id"),
      env.DB.prepare("SELECT id, profile_id, name, created_at FROM adm_keys ORDER BY created_at"),
    ]);
    return [{ members: p.results.map((m) => ({ ...m, perms: JSON.parse(m.perms), devices: k.results.filter((d) => d.profile_id === m.id) })) }, 200];
  }
  if (path === "" && method === "POST") {
    const name = String(body.name || "").trim().slice(0, 60);
    if (!name) return [{ error: "Donne un nom au profil." }, 400];
    const res = await run("INSERT INTO adm_profiles (name, perms) VALUES (?, ?)", name, JSON.stringify(cleanPerms(body.perms)));
    return [{ code: await newInvite(env, res.meta.last_row_id) }, 201];
  }
  if (path === "" && method === "PATCH") {
    await run("UPDATE adm_profiles SET perms = ? WHERE id = ? AND is_root = 0", JSON.stringify(cleanPerms(body.perms)), Number(body.id));
    return [{ ok: true }, 200];
  }
  if (path === "" && method === "DELETE") {
    const target = Number(id);
    if (target === 1) return [{ error: "Le profil Root ne peut pas être supprimé." }, 400];
    await env.DB.batch(
      ["DELETE FROM adm_keys WHERE profile_id = ?", "DELETE FROM adm_invites WHERE profile_id = ?", "DELETE FROM adm_profiles WHERE id = ?"]
        .map((sql) => env.DB.prepare(sql).bind(target))
    );
    return [{ ok: true }, 200];
  }
  if (path === "/invite" && method === "POST") {
    const p = await env.DB.prepare("SELECT id FROM adm_profiles WHERE id = ?").bind(Number(body.id)).first();
    return p ? [{ code: await newInvite(env, p.id) }, 201] : [{ error: "Profil introuvable." }, 404];
  }
  if (path === "/device" && method === "DELETE") {
    if (id === me.deviceId) return [{ error: "Tu ne peux pas retirer l'appareil que tu utilises." }, 400];
    await run("DELETE FROM adm_keys WHERE id = ?", String(id));
    return [{ ok: true }, 200];
  }
  if (path === "/blocks" && method === "DELETE") {
    await run("DELETE FROM adm_blocks");
    return [{ ok: true }, 200];
  }
  return [{ error: "Route inconnue." }, 404];
}

// ---------- Routes /api/auth/* ----------
async function handleAuth(request, env, url, cors) {
  try {
    if (!env.ADMIN_ORIGIN) return authReply({ error: "Variable ADMIN_ORIGIN manquante." }, 503, cors);
    if (request.headers.get("Origin") !== env.ADMIN_ORIGIN) return authReply({ error: "Origine refusée." }, 403, cors);
    if (request.method !== "POST") return authReply({ error: "Méthode non autorisée." }, 405, cors);
    await authTables(env);
    const body = await request.json();
    const path = url.pathname.replace(/\/+$/, "").replace("/api/auth/", "");
    const keys = await blockKeys(request, body.device);
    const blocked = (await failCount(env, keys)) >= AUTH_MAX_TRIES;
    const refuseBlocked = () => authReply({ error: "Cet appareil est bloqué.", blocked: true }, 403, cors);

    if (path === "logout") {
      await env.DB.prepare("DELETE FROM adm_logins WHERE hash = ?").bind(await bearerHash(request)).run();
      return authReply({ ok: true }, 200, cors);
    }

    if (path === "status") return authReply({ blocked }, 200, cors);

    // Le piège : le mot de passe n'est ni envoyé, ni lu, ni comparé.
    if (path === "password") {
      if (blocked) return refuseBlocked();
      const n = await addFail(env, keys);
      if (n >= AUTH_MAX_TRIES) return refuseBlocked();
      return authReply({ error: "Mot de passe incorrect.", left: AUTH_MAX_TRIES - n }, 401, cors);
    }

    // Connexion par passkey : toujours possible, même après blocage (impossible à deviner).
    if (path === "login/options") {
      return authReply({ challenge: await newChallenge(env, "login") }, 200, cors);
    }
    if (path === "login/verify") {
      const device = await verifyLogin(env, body);
      if (!device) return authReply({ error: "Appareil non reconnu." }, 401, cors);
      const token = randomToken();
      await env.DB.batch([
        env.DB.prepare("DELETE FROM adm_logins WHERE expires < ?").bind(Date.now()),
        env.DB.prepare("INSERT INTO adm_logins VALUES (?, ?, ?, ?)").bind(b64u(await sha256(token)), device.id, Date.now() + AUTH_SESSION_MS, Date.now()),
        env.DB.prepare(`DELETE FROM adm_blocks WHERE key IN (${keys.map(() => "?")})`).bind(...keys),
      ]);
      return authReply({ token }, 200, cors);
    }

    // Enregistrement d'un appareil : uniquement tant que ENROLL_CODE existe.
    if (path === "register/options" || path === "register/verify") {
      if (blocked) return refuseBlocked();
      const code = String(body.code || "");
      const hash = b64u(await sha256(code));
      const invite = await env.DB.prepare("SELECT profile_id FROM adm_invites WHERE hash = ? AND expires > ?").bind(hash, Date.now()).first();
      const expected = String(env.ENROLL_CODE || "");
      const isRoot = expected.length >= 20 && sameBytes(await sha256(code), await sha256(expected));
      if (!invite && !isRoot) {
        await addFail(env, keys);
        return authReply({ error: "Code ou invitation refusé." }, 401, cors);
      }
      if (path === "register/options") return authReply({ challenge: await newChallenge(env, "register") }, 200, cors);

      const alg = Number(body.alg);
      const ok =
        keyParams(alg) &&
        (await checkClientData(env, unb64u(body.clientData), "webauthn.create", "register")) &&
        (await checkAuthData(env, unb64u(body.authData)));
      if (!ok) return authReply({ error: "Enregistrement invalide." }, 400, cors);
      await importKey(unb64u(body.publicKey), alg); // refuse une clé illisible
      // Invitation à usage unique : consommée ici.
      if (invite && !(await env.DB.prepare("DELETE FROM adm_invites WHERE hash = ? RETURNING hash").bind(hash).first())) {
        return authReply({ error: "Invitation déjà utilisée." }, 401, cors);
      }
      await env.DB.prepare("INSERT INTO adm_keys (id, profile_id, name, public_key, alg) VALUES (?, ?, ?, ?, ?)")
        .bind(String(body.id), invite ? invite.profile_id : 1, String(body.name || "Appareil").slice(0, 60), String(body.publicKey), alg)
        .run();
      return authReply({ ok: true }, 201, cors);
    }
    return authReply({ error: "Route inconnue." }, 404, cors);
  } catch (err) {
    console.error("Auth error:", err);
    return authReply({ error: "Requête refusée." }, 400, cors);
  }
}

