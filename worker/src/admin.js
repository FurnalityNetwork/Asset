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

export async function handleAdmin(request, env, url, cors) {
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
