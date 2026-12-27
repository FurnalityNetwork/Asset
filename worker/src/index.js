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

// ===== Dashboard d'administration (ex-admin.js) =====
/**
 * Furnality Studio — API d'administration (dashboard)
 * Toutes les routes sont sous /api/admin et exigent :  Authorization: Bearer <ADMIN_TOKEN>
 * Le secret se règle avec :  npx wrangler secret put ADMIN_TOKEN   (jamais dans un fichier)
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

const enc = new TextEncoder();

async function tokenMatches(provided, expected) {
  const [a, b] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(provided)),
    crypto.subtle.digest("SHA-256", enc.encode(expected)),
  ]);
  const x = new Uint8Array(a);
  const y = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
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

async function listTables(env) {
  const { results } = await env.DB.prepare(
    "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' ORDER BY name"
  ).all();
  return results.filter((t) => isAllowedName(t.name));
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

async function getTable(env, name) {
  if (typeof name !== "string" || !isAllowedName(name)) {
    throw new HttpError(404, "Table inconnue ou non autorisée.");
  }
  const tables = await listTables(env);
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
async function routeSchema(env) {
  const tables = await listTables(env);
  const described = await Promise.all(
    tables.map(async (t) => {
      const d = await describeTable(env, t);
      const c = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${qi(t.name)}`).first();
      return { ...d, count: c ? c.n : 0 };
    })
  );
  return { tables: described };
}

async function routeRows(env, url) {
  const p = url.searchParams;
  const table = await getTable(env, p.get("table"));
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

async function routeInsert(env, body) {
  const table = await getTable(env, body.table);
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

async function routeUpdate(env, body) {
  const table = await getTable(env, body.table);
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

async function routeDelete(env, url) {
  const table = await getTable(env, url.searchParams.get("table"));
  const rid = Number(url.searchParams.get("rid"));
  if (!Number.isInteger(rid)) throw new HttpError(400, "Identifiant de ligne manquant.");
  const res = await env.DB.prepare(`DELETE FROM ${qi(table.name)} WHERE rowid = ?`).bind(rid).run();
  if (res.meta && res.meta.changes === 0) throw new HttpError(404, "Ligne introuvable.");
  return { ok: true };
}

async function routeExport(env) {
  const tables = await listTables(env);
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
    if (!env.ADMIN_TOKEN || String(env.ADMIN_TOKEN).length < 16) {
      return respond(
        { error: "Dashboard non activé : définis le secret ADMIN_TOKEN (16 caractères minimum)." },
        503,
        cors
      );
    }
    const header = request.headers.get("Authorization") || "";
    const provided = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
    if (!provided || !(await tokenMatches(provided, String(env.ADMIN_TOKEN)))) {
      return respond({ error: "Mot de passe administrateur incorrect." }, 401, cors);
    }

    const path = url.pathname.replace(/\/+$/, "");
    const method = request.method;

    if (path === "/api/admin/ping" && method === "GET") return respond({ ok: true }, 200, cors);
    if (path === "/api/admin/schema" && method === "GET") return respond(await routeSchema(env), 200, cors);
    if (path === "/api/admin/export" && method === "GET") return respond(await routeExport(env), 200, cors);
    if (path === "/api/admin/rows") {
      if (method === "GET") return respond(await routeRows(env, url), 200, cors);
      if (method === "POST") return respond(await routeInsert(env, await readBody(request)), 201, cors);
      if (method === "PATCH") return respond(await routeUpdate(env, await readBody(request)), 200, cors);
      if (method === "DELETE") return respond(await routeDelete(env, url), 200, cors);
    }
    return respond({ error: "Route admin inconnue." }, 404, cors);
  } catch (err) {
    if (err instanceof HttpError) return respond({ error: err.message }, err.status, cors);
    const friendly = friendlyDbError(err);
    if (friendly) return respond({ error: friendly }, 400, cors);
    return respond({ error: "Erreur serveur.", detail: String(err && err.message ? err.message : err) }, 500, cors);
  }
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

    // Dashboard d'administration (protégé par le secret ADMIN_TOKEN)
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
