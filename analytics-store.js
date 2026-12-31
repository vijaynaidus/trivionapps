// Analytics storage for running the site on Render (or any Node host).
//
// The site's worker code was written for ChatGPT Sites, which supplied a
// Cloudflare-D1-style SQLite database as env.DB. This module gives it the same
// thing: a real SQLite database (node:sqlite) behind a tiny D1-compatible shim,
// so every existing report query keeps working unchanged.
//
// Persistence: Render's disk is wiped on every deploy, restart and sleep. When
// DATABASE_URL is set (e.g. Supabase Postgres), the whole SQLite file is saved
// there every couple of minutes and on shutdown, and restored on boot.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync, readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import pg from "pg";
import geoip from "fast-geoip";

const SNAPSHOT_ID = "trivion-site-analytics";
const SNAPSHOT_EVERY_MS = 2 * 60 * 1000;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS app_visits (day text NOT NULL, app_slug text NOT NULL, visitor_hash text NOT NULL, first_seen text NOT NULL, last_seen text NOT NULL, visits integer DEFAULT 1 NOT NULL, PRIMARY KEY(day, app_slug, visitor_hash));
CREATE TABLE IF NOT EXISTS daily_visitors (day text NOT NULL, visitor_hash text NOT NULL, first_seen text NOT NULL, last_seen text NOT NULL, page_views integer DEFAULT 1 NOT NULL, PRIMARY KEY(day, visitor_hash));
CREATE TABLE IF NOT EXISTS visit_sessions (session_hash text PRIMARY KEY NOT NULL, visitor_hash text NOT NULL, day text NOT NULL, started_at text NOT NULL, last_seen text NOT NULL, device_type text NOT NULL, browser text NOT NULL, operating_system text NOT NULL, country text NOT NULL, region text NOT NULL, referrer_host text NOT NULL, campaign_source text NOT NULL, campaign_medium text NOT NULL, campaign_name text NOT NULL, entry_path text NOT NULL, exit_path text NOT NULL, page_views integer DEFAULT 1 NOT NULL, app_launches integer DEFAULT 0 NOT NULL, is_returning integer DEFAULT 0 NOT NULL, language text DEFAULT 'Unknown' NOT NULL, campaign_content text DEFAULT 'None' NOT NULL, campaign_term text DEFAULT 'None' NOT NULL, city text DEFAULT 'Unknown' NOT NULL);
CREATE INDEX IF NOT EXISTS visit_sessions_day_idx ON visit_sessions (day);
CREATE INDEX IF NOT EXISTS visit_sessions_visitor_idx ON visit_sessions (visitor_hash);
CREATE INDEX IF NOT EXISTS visit_sessions_last_seen_idx ON visit_sessions (last_seen);
CREATE TABLE IF NOT EXISTS admin_access_logs (id integer PRIMARY KEY AUTOINCREMENT NOT NULL, day text NOT NULL, accessed_at text NOT NULL, account_hash text NOT NULL, outcome text NOT NULL);
CREATE TABLE IF NOT EXISTS daily_counters (day text NOT NULL, metric text NOT NULL, value integer DEFAULT 0 NOT NULL, PRIMARY KEY(day, metric));
CREATE TABLE IF NOT EXISTS event_facts (event_hash text PRIMARY KEY NOT NULL, visitor_hash text NOT NULL, session_hash text NOT NULL, day text NOT NULL, created_at text NOT NULL, event_type text NOT NULL, label text NOT NULL, app_slug text NOT NULL, path text NOT NULL, value real DEFAULT 0 NOT NULL);
CREATE INDEX IF NOT EXISTS event_facts_day_type_idx ON event_facts (day, event_type);
CREATE INDEX IF NOT EXISTS event_facts_app_idx ON event_facts (app_slug);
CREATE INDEX IF NOT EXISTS event_facts_session_idx ON event_facts (session_hash);
CREATE TABLE IF NOT EXISTS performance_samples (session_hash text PRIMARY KEY NOT NULL, visitor_hash text NOT NULL, day text NOT NULL, recorded_at text NOT NULL, lcp_ms real DEFAULT 0 NOT NULL, inp_ms real DEFAULT 0 NOT NULL, cls real DEFAULT 0 NOT NULL, load_ms real DEFAULT 0 NOT NULL, connection_type text NOT NULL, viewport text NOT NULL, device_type text NOT NULL, country text NOT NULL);
CREATE INDEX IF NOT EXISTS performance_samples_day_idx ON performance_samples (day);
CREATE TABLE IF NOT EXISTS enquiries (id text PRIMARY KEY NOT NULL, created_at text NOT NULL, name text NOT NULL, email text NOT NULL, company text NOT NULL, message text NOT NULL, visitor_hash text NOT NULL, status text DEFAULT 'new' NOT NULL, consent integer DEFAULT 0 NOT NULL);
CREATE INDEX IF NOT EXISTS enquiries_created_idx ON enquiries (created_at);
CREATE TABLE IF NOT EXISTS app_health_checks (id integer PRIMARY KEY AUTOINCREMENT NOT NULL, day text NOT NULL, checked_at text NOT NULL, app_slug text NOT NULL, url text NOT NULL, status_code integer NOT NULL, response_ms integer NOT NULL, available integer NOT NULL, error text NOT NULL);
CREATE INDEX IF NOT EXISTS app_health_app_time_idx ON app_health_checks (app_slug, checked_at);
CREATE TABLE IF NOT EXISTS direct_app_events (event_hash text PRIMARY KEY NOT NULL, day text NOT NULL, created_at text NOT NULL, app_slug text NOT NULL, visitor_hash text NOT NULL, session_hash text NOT NULL, event_type text NOT NULL, label text NOT NULL, value real DEFAULT 0 NOT NULL);
CREATE INDEX IF NOT EXISTS direct_app_events_day_app_idx ON direct_app_events (day, app_slug);
CREATE TABLE IF NOT EXISTS search_metrics (id integer PRIMARY KEY AUTOINCREMENT NOT NULL, day text NOT NULL, query text NOT NULL, page text NOT NULL, country text NOT NULL, device text NOT NULL, impressions integer DEFAULT 0 NOT NULL, clicks integer DEFAULT 0 NOT NULL, position real DEFAULT 0 NOT NULL);
CREATE INDEX IF NOT EXISTS search_metrics_day_idx ON search_metrics (day);
`;

// Columns added after a table first existed: add them to older databases.
const LATER_COLUMNS = [
  ["visit_sessions", "language", "text DEFAULT 'Unknown' NOT NULL"],
  ["visit_sessions", "campaign_content", "text DEFAULT 'None' NOT NULL"],
  ["visit_sessions", "campaign_term", "text DEFAULT 'None' NOT NULL"],
  ["visit_sessions", "city", "text DEFAULT 'Unknown' NOT NULL"],
];

const toParam = (value) => value === undefined ? null : typeof value === "boolean" ? (value ? 1 : 0) : value;

// ---- D1-compatible shim -------------------------------------------------
function makeD1(db, onWrite) {
  const statementCache = new Map();
  const compiled = (sql) => {
    let statement = statementCache.get(sql);
    if (!statement) {
      statement = db.prepare(sql);
      statementCache.set(sql, statement);
    }
    return statement;
  };
  class Bound {
    constructor(sql, params = []) { this.sql = sql; this.params = params; }
    bind(...params) { return new Bound(this.sql, params.map(toParam)); }
    runSync() {
      const info = compiled(this.sql).run(...this.params);
      if (info.changes) onWrite();
      return { success: true, meta: { changes: Number(info.changes || 0), last_row_id: Number(info.lastInsertRowid || 0) } };
    }
    async run() { return this.runSync(); }
    async all() { return { success: true, results: compiled(this.sql).all(...this.params), meta: {} }; }
    async first(column) {
      const row = compiled(this.sql).get(...this.params);
      return column ? row?.[column] ?? null : row ?? null;
    }
    async raw() { return compiled(this.sql).all(...this.params).map((row) => Object.values(row)); }
  }
  return {
    prepare: (sql) => new Bound(sql),
    async batch(statements) {
      db.exec("BEGIN");
      try {
        const results = statements.map((statement) => statement.runSync());
        db.exec("COMMIT");
        return results;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    async exec(sql) { db.exec(sql); onWrite(); return { count: 1 }; },
  };
}

// ---- Postgres snapshot store ------------------------------------------
function makeSnapshotStore(databaseUrl) {
  if (!databaseUrl) return null;
  const pool = new pg.Pool({
    connectionString: databaseUrl,
    max: 1,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 10000,
    ssl: /localhost|127\.0\.0\.1/.test(databaseUrl) ? false : { rejectUnauthorized: false },
  });
  pool.on("error", (error) => console.error("analytics_snapshot_pool_error", error.message));
  return {
    async load() {
      await pool.query(`CREATE TABLE IF NOT EXISTS trivion_site_snapshots (id text PRIMARY KEY, data bytea NOT NULL, saved_at timestamptz NOT NULL DEFAULT now())`);
      const result = await pool.query(`SELECT data FROM trivion_site_snapshots WHERE id = $1`, [SNAPSHOT_ID]);
      return result.rows[0]?.data || null;
    },
    async save(bytes) {
      await pool.query(
        `INSERT INTO trivion_site_snapshots (id, data, saved_at) VALUES ($1, $2, now())
         ON CONFLICT (id) DO UPDATE SET data = excluded.data, saved_at = now()`,
        [SNAPSHOT_ID, bytes],
      );
    },
    end: () => pool.end().catch(() => {}),
  };
}

async function withRetries(task, attempts, label) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try { return await task(); } catch (error) {
      lastError = error;
      console.error(`${label} failed (attempt ${attempt}/${attempts}):`, error.message);
      await new Promise((resolve) => setTimeout(resolve, attempt * 1500));
    }
  }
  throw lastError;
}

export async function openAnalyticsStore({ databaseUrl = process.env.DATABASE_URL, filePath } = {}) {
  const snapshots = makeSnapshotStore(databaseUrl);
  const path = filePath || process.env.ANALYTICS_DB_PATH || (snapshots ? join(tmpdir(), "trivion-analytics.db") : join(process.cwd(), "data", "analytics.db"));
  mkdirSync(dirname(path), { recursive: true });

  // Restore the last snapshot. If it cannot be read, keep running but never
  // save over the remote copy, so a bad boot can't wipe the history.
  let persistence = snapshots ? "postgres" : "local-file";
  if (snapshots) {
    try {
      const bytes = await withRetries(() => snapshots.load(), 4, "analytics_restore");
      if (bytes?.length) {
        for (const suffix of ["", "-wal", "-shm"]) rmSync(path + suffix, { force: true });
        writeFileSync(path, bytes);
        console.log(`analytics: restored ${(bytes.length / 1024).toFixed(0)} KB snapshot`);
      } else {
        console.log("analytics: no snapshot yet, starting a new database");
      }
    } catch {
      persistence = "unsaved";
      console.error("analytics: could not restore the snapshot; this run's data will NOT be saved");
    }
  }

  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = DELETE; PRAGMA synchronous = NORMAL; PRAGMA busy_timeout = 3000;");
  db.exec(SCHEMA);
  for (const [table, column, definition] of LATER_COLUMNS) {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name);
    if (!columns.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }

  let dirty = false;
  let saving = null;
  const DB = makeD1(db, () => { dirty = true; });

  async function snapshot() {
    if (!snapshots || persistence !== "postgres" || !dirty) return;
    if (saving) return saving;
    dirty = false;
    const copy = join(tmpdir(), `trivion-analytics-snapshot-${process.pid}.db`);
    saving = (async () => {
      try {
        rmSync(copy, { force: true });
        db.exec(`VACUUM INTO '${copy.replaceAll("'", "''")}'`);
        await snapshots.save(readFileSync(copy));
      } catch (error) {
        dirty = true;
        console.error("analytics_snapshot_failed", error.message);
      } finally {
        rmSync(copy, { force: true });
        saving = null;
      }
    })();
    return saving;
  }

  const timer = snapshots ? setInterval(snapshot, SNAPSHOT_EVERY_MS) : null;
  timer?.unref?.();

  return {
    DB,
    persistence,
    snapshot,
    async close() {
      if (timer) clearInterval(timer);
      await snapshot();
      await snapshots?.end();
      db.close();
    },
  };
}

// ---- Approximate location from IP (offline database; IP is never stored) --
const countryNames = new Intl.DisplayNames(["en"], { type: "region" });
const INDIA_STATES = {
  AN: "Andaman & Nicobar", AP: "Andhra Pradesh", AR: "Arunachal Pradesh", AS: "Assam", BR: "Bihar",
  CH: "Chandigarh", CT: "Chhattisgarh", CG: "Chhattisgarh", DH: "Dadra & Nagar Haveli and Daman & Diu",
  DN: "Dadra & Nagar Haveli", DD: "Daman & Diu", DL: "Delhi", GA: "Goa", GJ: "Gujarat", HR: "Haryana",
  HP: "Himachal Pradesh", JK: "Jammu & Kashmir", JH: "Jharkhand", KA: "Karnataka", KL: "Kerala",
  LA: "Ladakh", LD: "Lakshadweep", MP: "Madhya Pradesh", MH: "Maharashtra", MN: "Manipur", ML: "Meghalaya",
  MZ: "Mizoram", NL: "Nagaland", OR: "Odisha", OD: "Odisha", PY: "Puducherry", PB: "Punjab", RJ: "Rajasthan",
  SK: "Sikkim", TN: "Tamil Nadu", TG: "Telangana", TS: "Telangana", TR: "Tripura", UP: "Uttar Pradesh",
  UT: "Uttarakhand", UK: "Uttarakhand", WB: "West Bengal",
};

export function clientIp(headers) {
  const forwarded = headers["x-forwarded-for"];
  const first = (Array.isArray(forwarded) ? forwarded[0] : forwarded || "").split(",")[0].trim();
  return first || headers["x-real-ip"] || headers["true-client-ip"] || "";
}

export async function locate(ip) {
  if (!ip) return {};
  try {
    const found = await geoip.lookup(ip.replace(/^::ffff:/, ""));
    if (!found) return {};
    let country = found.country;
    try { country = countryNames.of(found.country) || found.country; } catch {}
    const regionCode = found.region || "";
    const region = found.country === "IN" && INDIA_STATES[regionCode] ? INDIA_STATES[regionCode]
      : regionCode ? `${regionCode}, ${found.country}` : "";
    return { country, region, city: found.city || "" };
  } catch {
    return {};
  }
}

export function snapshotFileExists(path) { return existsSync(path); }
