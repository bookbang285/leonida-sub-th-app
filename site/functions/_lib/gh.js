// Platform-neutral core of the GitHub proxy (design: docs/superpowers/specs/2026-11-20-token-proxy-design.md).
// One implementation, two thin wrappers:
//   - Vercel Node functions  site/api/*.js        (adapter: site/api/_gh.js, CommonJS require)
//   - Cloudflare Pages Functions site/functions/api/*.js (adapter: site/functions/_lib/pages.js, ESM import;
//     the Pages bundler (esbuild) imports this CommonJS file fine)
// It is CommonJS on purpose so the Vercel runtime can require() it; it only uses Web-standard
// globals (fetch, JSON, Date, TextEncoder, crypto.subtle) and gets env/ip/base/body from the wrapper --
// no process, no Buffer. Report bodies are checked by ./reports.js (same file on both platforms).
// Lives under functions/_lib: Pages does not route files/dirs that start with "_".
// The token lives only in the platform env var GH_TOKEN; it is never sent to clients or logged.
"use strict";

const reports = require("./reports.js");
const usageReport = require("./usage_report.js");
const admin = require("./admin.js");

const REPO = "bookbang285/leonida-sub-th";
const API = "https://api.github.com";
const LIB_TAG = /^lib-\d{8}\.\d+$/;
// multi-game: a game id is [a-z0-9]{1,24} ("none" is never a library game); the legacy tag
// lib-<ver> belongs to gta6, every other game uses lib-<game>-<ver>
const GAME_ID = /^[a-z0-9]{1,24}$/;
const LEGACY_GAME = "gta6";
const LIB_GAME_TAG = /^lib-([a-z0-9]{1,24})-(\d{8}\.\d+)$/;
function validGame(s) { return typeof s === "string" && GAME_ID.test(s) && s !== "none"; }
function releaseGame(tag) {
  const t = String(tag || "");
  if (LIB_TAG.test(t)) return LEGACY_GAME;
  const m = LIB_GAME_TAG.exec(t);
  return m ? m[1] : null;
}
// Encrypted library packs only: .lsxz (livesub/libcrypt.py, v1/v2) and .lsp3 (v3, opened
// with the key from /api/libkey). Plain .zip packs -- including the ones still attached to
// old releases -- are never listed or served, so app versions that only understand plain
// zips get no library updates.
const LIB_ASSET = /^library-[a-z0-9]+-\d{8}\.\d+\.(lsxz|lsp3)$/;

// /api/policy: app versions below min_app must update before use (the app fails open when
// the proxy cannot be reached). Env MIN_APP_VERSION overrides; malformed -> default.
const DEFAULT_MIN_APP = "1.7.0";
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;

// /api/games: games.json at the root of the private repo (never under site/, never synced public)
const GAMES_PATH = "games.json";
const GAMES_MAX_BYTES = 65536;
const GAMES_MAX = 50;
const TITLE_MAX = 60;
// optional cover image: a bare versioned file name the app fetches from <site>/assets/games/
// (same rule as livesub/games.py COVER_RE); anything else drops the cover, not the game
const SHORT_MAX = 16;  // games.json "short": the title-bar button's name
const COVER = /^[a-z0-9][a-z0-9-]{0,40}\.(jpg|png)$/;
// games.json "credits": who translated the game, shown on the shelf card (livesub/games.py keeps
// the same rules; shared cases in tests/vectors/credit_links.json -- a new host = both files + a case)
const CREDIT_HOSTS = ["nexusmods.com", "facebook.com", "fb.com", "youtube.com", "youtu.be", "x.com",
  "twitter.com", "twitch.tv", "tiktok.com", "discord.gg", "discord.com", "github.com", "leonidasubth.com"];
const CREDITS_MAX = 3;
const CREDIT_NAME_MAX = 40;
const CREDIT_URL_MAX = 500;
function creditLinkOk(url) {
  if (typeof url !== "string" || !url || url.length > CREDIT_URL_MAX || /[\s\\\u0000-\u001f\u007f-\u009f﻿]/.test(url)) return false;
  // the raw authority: a plain ASCII host of non-empty labels, optionally ":443" (same as the
  // app: URL() would map fullwidth / percent-encoded hosts that Python leaves alone)
  if (!/^https:\/\/[a-z0-9-]+(?:\.[a-z0-9-]+)+(?::443)?(?=[/?#]|$)/i.test(url)) return false;
  let u;
  try { u = new URL(url); } catch (_) { return false; }
  if (u.protocol !== "https:" || u.username || u.password || (u.port !== "" && u.port !== "443")) return false;
  // a raw "@" before the path means credentials even when URL() reads them empty ("https://@x")
  const authority = url.slice(8).split(/[/?#]/)[0];
  if (authority.includes("@")) return false;
  const host = u.hostname.toLowerCase();
  if (!host || host.endsWith(".")) return false;
  return CREDIT_HOSTS.some((h) => host === h || host.endsWith("." + h));
}
// games.json "band": a game's default subtitle box [x, y, w, h] (fractions of the game picture);
// the app keeps the same rule (livesub/games.py parse_band; tests/vectors/game_bands.json)
const BAND_EPS = 1e-9;
function parseBand(v) {
  if (!Array.isArray(v) || v.length !== 4) return null;
  if (!v.every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  const [x, y, w, h] = v;
  if (x < 0 || y < 0 || !(w >= 0.05 - BAND_EPS && w <= 1) || !(h >= 0.03 - BAND_EPS && h <= 1)
      || x + w > 1 + BAND_EPS || y + h > 1 + BAND_EPS) return null;
  return [x, y, w, h];
}
function parseCredits(v) {
  const out = [];
  if (!Array.isArray(v)) return out;
  for (const e of v) {
    if (out.length >= CREDITS_MAX) break;
    if (!e || typeof e !== "object" || Array.isArray(e) || typeof e.name !== "string") continue;
    if (/[\u0000-\u001f\u007f]/.test(e.name)) continue;
    const name = e.name.replace(/^ +| +$/g, "");  // spaces only, as the app's strip(" ")
    const n = [...name].length;  // code points, as Python len()
    if (n < 1 || n > CREDIT_NAME_MAX) continue;
    out.push({ name, url: creditLinkOk(e.url) ? e.url : "" });
  }
  return out;
}
// text -> the valid entries (only the known keys), or null if unusable. Never throws.
function parseGamesFile(text) {
  try {
    const top = JSON.parse(text);
    if (!top || typeof top !== "object" || Array.isArray(top) || !Array.isArray(top.games)) return null;
    const out = [];
    const seen = new Set();
    for (const g of top.games) {
      if (out.length >= GAMES_MAX) break;
      if (!g || typeof g !== "object" || Array.isArray(g)) continue;
      if (!validGame(g.id) || seen.has(g.id)) continue;
      if (typeof g.title !== "string") continue;
      const title = g.title.trim();
      if (title.length < 1 || title.length > TITLE_MAX || /[\u0000-\u001f\u007f]/.test(title)) continue;
      if (g.reader !== undefined && !(typeof g.reader === "string" && GAME_ID.test(g.reader))) continue;
      if (g.library !== undefined && typeof g.library !== "boolean") continue;
      if (g.min_app !== undefined && !(typeof g.min_app === "string" && VERSION.test(g.min_app))) continue;
      const e = { id: g.id, title };
      for (const k of ["reader", "library", "min_app"]) if (g[k] !== undefined) e[k] = g[k];
      if (typeof g.cover === "string" && COVER.test(g.cover)) e.cover = g.cover;
      // shelf extras (livesub/games.py parse_games): a bad value drops the key, not the game
      if (Number.isSafeInteger(g.lines) && g.lines >= 0) e.lines = g.lines;
      if (typeof g.short === "string" && g.short.length >= 1 && g.short.length <= SHORT_MAX) e.short = g.short;
      if (g.new === true) e.new = true;  // the shelf's "ใหม่" badge; only a real true
      const credits = parseCredits(g.credits);
      if (credits.length) e.credits = credits;
      const band = parseBand(g.band);
      if (band) e.band = band;
      seen.add(g.id);
      out.push(e);
    }
    return out.length ? out : null;
  } catch (_) {
    return null;
  }
}

const BODY_MAX = reports.ISSUE_MAX;
const JSON_LIMIT = BODY_MAX * 4 + 4096;  // request body cap (characters) for POST routes
const COMMENT_FRESH_MS = 30 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

function httpError(status, message) {
  return Object.assign(new Error(message), { status });
}

function token(env) {
  const t = String((env && env.GH_TOKEN) || "").trim();
  if (!t) throw httpError(503, "server not configured");
  return t;
}

function gh(env, path, opts = {}) {
  const headers = {
    Authorization: `Bearer ${token(env)}`,
    Accept: "application/vnd.github+json",
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "LeonidaSubTH-proxy",
    ...(opts.headers || {}),
  };
  return fetch(`${API}${path}`, { ...opts, headers });
}

// A handler result: {status, headers, body (string | null)}; the wrappers turn it into a response.
function json(status, obj, extraHeaders = {}) {
  return { status, headers: { "Content-Type": "application/json; charset=utf-8", ...extraHeaders },
    body: JSON.stringify(obj) };
}

function fail(e) {
  const status = e && Number.isInteger(e.status) ? e.status : 502;
  return json(status, { message: status === 502 ? "upstream error" : String(e.message || "error") },
    { "Cache-Control": "no-store" });
}

// raw request text -> plain JSON object, else 413 / 400 (shared by both wrappers' readJson)
function parseJsonObject(raw, limit) {
  if (raw.length > limit) throw httpError(413, "too large");
  try {
    const v = JSON.parse(raw);
    if (v && typeof v === "object" && !Array.isArray(v)) return v;
  } catch (_) { /* fall through */ }
  throw httpError(400, "bad json");
}

// Best-effort per-IP limiter, per function instance (GitHub's own limits back it up).
// On Cloudflare the real limit will be a dashboard Rate Limiting rule on /api/* (docs/cloudflare-pages.md);
// this stays as a second line of defence.
function limiter(max, windowMs) {
  const hits = new Map();
  return function allow(ip, now = Date.now()) {
    const list = (hits.get(ip) || []).filter((t) => now - t < windowMs);
    if (list.length >= max) { hits.set(ip, list); return false; }
    list.push(now);
    hits.set(ip, list);
    if (hits.size > 5000) hits.clear();
    return true;
  };
}

function minApp(env) {
  const v = String((env && env.MIN_APP_VERSION) || "").trim();
  return VERSION.test(v) ? v : DEFAULT_MIN_APP;
}

// Only bodies exactly as livesub/reporter.py builds them pass (./reports.js) -> {title, body, labels,
// kind, game} with labels [kind label, "game:<id>"] derived from the text, or null.
function validateIssue(p) {
  const r = reports.validateReport(p);
  return r && { title: r.title, body: r.body, labels: r.labels, kind: r.kind, game: r.game };
}

// Report token: /api/issues returns HMAC-SHA256(key, "issue:<n>") for a missed-line report and
// /api/comment checks it, so only the creator can continue a report. Key = env REPORT_SECRET,
// else derived from GH_TOKEN (neither ever leaves the server). Apps <= 1.6.13 send no token:
// a missing token is accepted (fresh issue + strict template) unless env REPORT_TOKEN_REQUIRED=1.
const TOKEN_RE = /^[0-9a-f]{64}$/;
const subtle = () => (globalThis.crypto && globalThis.crypto.subtle) || null;
const utf8 = (s) => new TextEncoder().encode(s);
const hex = (buf) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");

async function reportKey(env) {
  const s = subtle();
  if (!s) return null;
  const secret = String((env && env.REPORT_SECRET) || "").trim();
  let raw;
  if (secret) raw = utf8(secret);
  else {
    const gk = await s.importKey("raw", utf8(token(env)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    raw = await s.sign("HMAC", gk, utf8("leonida-sub-th report-token v1"));
  }
  return s.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

async function reportToken(env, issue) {
  const key = await reportKey(env);
  return key ? hex(await subtle().sign("HMAC", key, utf8(`issue:${issue}`))) : null;
}

// true / false; null = cannot check here (no Web Crypto)
async function checkReportToken(env, issue, tok) {
  if (typeof tok !== "string" || !TOKEN_RE.test(tok)) return false;
  const key = await reportKey(env);
  if (!key) return null;
  const sig = new Uint8Array(tok.match(/../g).map((h) => parseInt(h, 16)));
  return subtle().verify("HMAC", key, sig, utf8(`issue:${issue}`));  // constant time
}

const tokenRequired = (env) => /^(1|true|yes)$/i.test(String((env && env.REPORT_TOKEN_REQUIRED) || "").trim());

// ---- anonymous usage count (docs/usage-stats.md) ----
// The app may add ?i=<install id>&v=<app>&l=<library>&os=win|mac to /api/policy (only while the
// user leaves "ส่งสถิติการใช้งานแบบไม่ระบุตัวตน" on). Strictly validated, then one row per Thai
// calendar day per id in the Cloudflare D1 binding USAGE_DB (INSERT OR IGNORE): no IP, no
// headers, nothing else. Without the binding (Vercel) nothing is recorded.
const USAGE_ID = /^[0-9a-f]{32}$/;
const USAGE_LIB = /^\d{8}\.\d{1,4}$/;
const USAGE_OS = ["win", "mac"];
const DAY_MS = 24 * HOUR;
const TH_OFFSET_MS = 7 * HOUR;  // days are Thai dates (UTC+7)
const allowUsage = limiter(240, HOUR);  // per IP, in memory only (never stored)

function usageDb(env) {
  const db = env && env.USAGE_DB;
  return db && typeof db.prepare === "function" ? db : null;
}

function usageDay(now = Date.now()) {
  return new Date(now + TH_OFFSET_MS).toISOString().slice(0, 10);
}

// query -> {id, v, l, os} when every value is well-formed, else null (nothing recorded)
function usageRecord(query) {
  const id = query("i");
  if (!id) return null;
  const v = query("v"), l = query("l"), os = query("os");
  if (!USAGE_ID.test(id) || !VERSION.test(v) || !(l === "" || USAGE_LIB.test(l)) || !USAGE_OS.includes(os)) {
    return null;
  }
  return { id, v, l, os };
}

const INSERT_SEEN = "INSERT OR IGNORE INTO seen (day, id, v, l, os) VALUES (?1, ?2, ?3, ?4, ?5)";

// true when written; never throws (a broken database never breaks /api/policy)
async function recordUsage(env, rec, now = Date.now()) {
  const db = usageDb(env);
  if (!db || !rec) return false;
  try {
    await db.prepare(INSERT_SEEN).bind(usageDay(now), rec.id, rec.v, rec.l, rec.os).run();
    return true;
  } catch (_) {
    return false;
  }
}

async function sameSecret(a, b) {
  const s = subtle();
  if (!s) return a.length === b.length && a === b;
  const [x, y] = await Promise.all([s.digest("SHA-256", utf8(a)), s.digest("SHA-256", utf8(b))]);
  return hex(x) === hex(y);
}

async function rows(db, sql, ...args) {
  const r = await db.prepare(sql).bind(...args).all();
  return (r && Array.isArray(r.results)) ? r.results : [];
}

// aggregates for /api/usage: DAU for the last 30 days (split by os), 7/30-day uniques, by os
// and app version
async function usageStats(db, now = Date.now()) {
  const since = (n) => usageDay(now - (n - 1) * DAY_MS);
  const [dauRows, u7, u30, os7, os30, v7, v30] = await Promise.all([
    rows(db, "SELECT day, os, COUNT(*) AS n FROM seen WHERE day >= ?1 GROUP BY day, os ORDER BY day", since(30)),
    rows(db, "SELECT COUNT(DISTINCT id) AS n FROM seen WHERE day >= ?1", since(7)),
    rows(db, "SELECT COUNT(DISTINCT id) AS n FROM seen WHERE day >= ?1", since(30)),
    rows(db, "SELECT os, COUNT(DISTINCT id) AS n FROM seen WHERE day >= ?1 GROUP BY os", since(7)),
    rows(db, "SELECT os, COUNT(DISTINCT id) AS n FROM seen WHERE day >= ?1 GROUP BY os", since(30)),
    rows(db, "SELECT v, COUNT(DISTINCT id) AS n FROM seen WHERE day >= ?1 GROUP BY v ORDER BY n DESC, v DESC", since(7)),
    rows(db, "SELECT v, COUNT(DISTINCT id) AS n FROM seen WHERE day >= ?1 GROUP BY v ORDER BY n DESC, v DESC", since(30)),
  ]);
  const num = (x) => Number(x) || 0;
  const days = [];
  for (let i = 29; i >= 0; i--) days.push({ day: usageDay(now - i * DAY_MS), total: 0, win: 0, mac: 0 });
  const byDay = new Map(days.map((d) => [d.day, d]));
  for (const r of dauRows) {
    const d = byDay.get(String(r.day));
    if (!d) continue;
    d.total += num(r.n);
    if (USAGE_OS.includes(r.os)) d[r.os] += num(r.n);
  }
  const byOs = (list) => {
    const o = { win: 0, mac: 0 };
    for (const r of list) if (USAGE_OS.includes(r.os)) o[r.os] = num(r.n);
    return o;
  };
  const byV = (list) => list.map((r) => ({ v: String(r.v), n: num(r.n) }));
  // 1.8 daily summaries (POST /api/usage-report), aggregated in SQL over 7 and 30 days. On its
  // own: a missing daily table (or any failure there) leaves the seen numbers above working.
  // insights_error: why they are missing (shown on the stats page: the reader is the owner,
  // behind the key / Access login). Without it a failing query looked like "no data yet".
  let insights = null;
  let insightsError = null;
  try {
    const [d7, d30] = await Promise.all([usageReport.aggregate(db, since(7)), usageReport.aggregate(db, since(30))]);
    insights = { d7, d30 };
  } catch (e) {
    insights = null;
    insightsError = String((e && e.message) || e || "error").slice(0, 300);
  }
  return {
    today: usageDay(now),
    insights,
    insights_error: insightsError,
    dau: days,
    unique_7d: num(u7[0] && u7[0].n),
    unique_30d: num(u30[0] && u30[0].n),
    os_7d: byOs(os7),
    os_30d: byOs(os30),
    version_7d: byV(v7),
    version_30d: byV(v30),
  };
}

// ---- /api/libkey: the v3 library key, wrapped to one device (Cloudflare only) ----
// Contract: docs/superpowers/plans/2026-11-23-library-protection-170.md "v3 format contract"
// (Python reference tools/lsth3/crypto.py; byte-exact, pinned by tests/proxy/libkey.test.mjs).
//   LK  = hkdf(MASTER, "lsth3", "lib <game> <library_version>", 32)
//   eph = fresh X25519 key pair; wk = hkdf(X25519(eph_sk, dev_pub), eph_pub||dev_pub, "lsth3 wrap"||PEPPER, 32)
//   box = seal(wk, 16*00, "lsth3 libkey <game> <library_version>", LK)
// MASTER is the Cloudflare secret LIBKEY_MASTER (hex); it never leaves the server. PEPPER is the
// Cloudflare secret LIBKEY_PEPPER (64 hex, the app's build secret wrap_pepper, constant forever):
// without it a self-made keypair could not unwrap what this endpoint sends. Never on Vercel:
// there is no site/api/libkey.js, so /api/libkey there stays 404.
const LIBKEY_MIN_APP = "1.7.0";
const LIBKEY_GAME = /^[a-z0-9]{1,32}$/;
const LIBKEY_LIB = /^\d{8}\.\d{1,4}$/;
const LIBKEY_PUB = /^[A-Za-z0-9+/]{43}=$/;  // standard base64 of exactly 32 bytes
const LIBKEY_MASTER_RE = /^[0-9a-fA-F]{64}$/;  // exactly 32 bytes; anything else = 503 (never a silently different key)
const LIBKEY_PEPPER_RE = /^[0-9a-fA-F]{64}$/;  // LIBKEY_PEPPER: exactly 32 bytes, else 503
const LIBKEY_PER_DAY = 20;  // per device id (D1, when bound)
const allowLibkey = limiter(10, HOUR);  // per IP, in memory only (never stored)
const INSERT_LIBKEY = "INSERT INTO libkey (day, did, game, lib, app, country) VALUES (?1, ?2, ?3, ?4, ?5, ?6)";
const COUNT_LIBKEY = "SELECT COUNT(*) AS n FROM libkey WHERE day = ?1 AND did = ?2";
const X25519_PKCS8 = [0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x6e, 0x04, 0x22, 0x04, 0x20];

const unhexBytes = (h) => new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16)));
const concatBytes = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
const b64encode = (u8) => btoa(String.fromCharCode(...u8));
const b64decode = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (ch) => ch.charCodeAt(0));

function versionAtLeast(v, min) {
  if (typeof v !== "string" || !VERSION.test(v)) return false;
  const a = v.split(".").map(Number), b = min.split(".").map(Number);
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
}

async function hmacSha256(key, data) {
  const k = await subtle().importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await subtle().sign("HMAC", k, data));
}

async function hkdf(ikm, salt, info, n) {
  const k = await subtle().importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await subtle().deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, k, n * 8));
}

// seal(key, nonce16, aad, pt) -> ct||tag16 (v3 contract)
async function seal(key, nonce, aad, pt) {
  const ek = await hmacSha256(key, utf8("enc")), mk = await hmacSha256(key, utf8("mac"));
  const ct = new Uint8Array(pt.length);
  for (let ctr = 0; ctr * 32 < pt.length; ctr++) {
    const c = new Uint8Array(8);
    new DataView(c.buffer).setBigUint64(0, BigInt(ctr));
    const ks = await hmacSha256(ek, concatBytes(nonce, c));
    for (let i = 0; i < 32 && ctr * 32 + i < pt.length; i++) ct[ctr * 32 + i] = pt[ctr * 32 + i] ^ ks[i];
  }
  const len = new Uint8Array(4);
  new DataView(len.buffer).setUint32(0, aad.length);
  const tag = (await hmacSha256(mk, concatBytes(len, aad, nonce, ct))).slice(0, 16);
  return concatBytes(ct, tag);
}

// -> {g, l, eph, box} (libkey.bin). ephSk (32 bytes) only for test vectors; normally a fresh key.
// Throws {status: 400} for a low-order device key (all-zero shared secret), 503 for a bad pepper.
async function libkeyWrap(masterHex, pepperHex, game, version, pubBytes, ephSk) {
  const s = subtle();
  if (!s) throw httpError(503, "no web crypto");
  if (!LIBKEY_PEPPER_RE.test(String(pepperHex || ""))) throw httpError(503, "server not configured");
  if (!(pubBytes instanceof Uint8Array) || pubBytes.length !== 32) throw httpError(400, "bad pub");
  const lk = await hkdf(unhexBytes(masterHex), utf8("lsth3"), utf8(`lib ${game} ${version}`), 32);
  let ephPriv, ephPub;
  if (ephSk) {
    ephPriv = await s.importKey("pkcs8", concatBytes(Uint8Array.from(X25519_PKCS8), ephSk), { name: "X25519" },
      true, ["deriveBits"]);
    ephPub = b64decode((await s.exportKey("jwk", ephPriv)).x);
  } else {
    const kp = await s.generateKey({ name: "X25519" }, true, ["deriveBits"]);
    ephPriv = kp.privateKey;
    ephPub = new Uint8Array(await s.exportKey("raw", kp.publicKey));
  }
  let shared;
  try {
    const dev = await s.importKey("raw", pubBytes, { name: "X25519" }, false, []);
    shared = new Uint8Array(await s.deriveBits({ name: "X25519", public: dev }, ephPriv, 256));
  } catch (_) {
    throw httpError(400, "bad pub");  // runtimes that refuse low-order points themselves
  }
  if (shared.every((b) => b === 0)) throw httpError(400, "bad pub");
  const wk = await hkdf(shared, concatBytes(ephPub, pubBytes), concatBytes(utf8("lsth3 wrap"), unhexBytes(pepperHex)), 32);
  const box = await seal(wk, new Uint8Array(16), utf8(`lsth3 libkey ${game} ${version}`), lk);
  return { g: game, l: version, eph: b64encode(ephPub), box: b64encode(box) };
}

// per-device count for today; null = unknown (database error: never blocks)
async function libkeyCountToday(db, day, did) {
  try {
    const r = await rows(db, COUNT_LIBKEY, day, did);
    return Number(r[0] && r[0].n) || 0;
  } catch (_) {
    return null;
  }
}

// true when written; never throws
async function recordLibkey(db, args) {
  try {
    await db.prepare(INSERT_LIBKEY).bind(...args).run();
    return true;
  } catch (_) {
    return false;
  }
}

const allowIssue = limiter(6, HOUR);
// Every report created on one (Thai) day, all IPs together, counted in D1 (table report_count,
// docs/usage-stats.md): over ISSUES_PER_DAY -> 429 {code: "daily_cap"} (the app says "ลองใหม่
// พรุ่งนี้"). One atomic upsert per accepted report; no table / no binding / D1 down = not counted
// (the per-IP limit still holds) -- a report is never lost to a missing table.
const ISSUES_PER_DAY = 300;
const COUNT_ISSUE = "INSERT INTO report_count (day, n) VALUES (?1, 1) "
  + "ON CONFLICT (day) DO UPDATE SET n = n + 1 RETURNING n";
async function issueDayCount(env, now = Date.now()) {
  const db = usageDb(env);
  if (!db) return null;
  try {
    const r = await db.prepare(COUNT_ISSUE).bind(usageDay(now)).first();
    const n = r && Number(r.n);
    return Number.isFinite(n) ? n : null;
  } catch (_) {
    return null;
  }
}
// per-install unlock lookups (?u= on /api/policy and /api/games, i on /api/libkey): per IP, in
// memory only -- slows guessing (ids are 128-bit random anyway); the id is never stored
// (no lookup limiter: machine codes are 128-bit random, guessing one is not a thing; and lookup
// volume must never cost anyone their switches or notice)
// the app's machine code (header X-Machine-Code; never a URL) -> this request's access:
// {resolved, unavailable, personal, grant}. Everything open = no lookup at all (the old
// behaviour, cache headers included). The code is used only for the grants SELECT: never
// stored, logged or echoed. device: the libkey device hash (a bound grant applies only there).
async function accessFor(c, s, device = undefined, withSaid = false) {
  const open = { resolved: admin.resolveAccess(s, null), unavailable: false, personal: false, grant: null };
  if (!admin.anyRestricted(s, withSaid)) return open;
  const db = usageDb(c.env);
  const code = admin.normalizeMachineCode(typeof c.header === "function" ? c.header("x-machine-code") : "");
  if (!code || !db) return open;
  const { grant, error } = await admin.readGrant(db, code);
  return { resolved: admin.resolveAccess(s, grant, Date.now(), device), unavailable: error, personal: true, grant, code };
}

// games.json from the private repo, kept in memory for 300 s (per instance): the per-request
// access is applied on top, so GitHub is not asked once per install
const GAMES_TTL_MS = 300 * 1000;
const GAMES_MISSING_TTL_MS = 60 * 1000;  // a missing / malformed file is remembered briefly too
let gamesKept = null;  // {at, list | null}
async function gamesList(env, now = Date.now()) {
  if (gamesKept && now - gamesKept.at < (gamesKept.list ? GAMES_TTL_MS : GAMES_MISSING_TTL_MS)) return gamesKept.list;
  const r = await gh(env, `/repos/${REPO}/contents/${GAMES_PATH}`, { headers: { Accept: "application/vnd.github.raw+json" } });
  if (!r.ok) {
    if (r.status === 404) {
      gamesKept = { at: now, list: null };
      return null;
    }
    throw httpError(502, "upstream");
  }
  const text = await r.text();
  const list = text.length > GAMES_MAX_BYTES ? null : parseGamesFile(text);
  gamesKept = { at: now, list };
  return list;
}
const isPlainMove = (g) => g && typeof g === "object" && Object.keys(g).length === 1 && typeof g.move_to === "string";
const isPlainUnbind = (g) => g && typeof g === "object" && Object.keys(g).length === 1 && g.unbind === true;
const knownGameIds = async (env) => { try { const l = await gamesList(env); return l ? l.map((g) => g.id) : null; } catch (_) { return null; } };

// The library pack asset ids (LIB_ASSET names on non-draft releases) from the releases list,
// kept in memory per instance: /api/asset serves only these. A list older than
// ASSET_MISS_REFRESH_MS is fetched again when an id is not on it (a release made since);
// otherwise an unknown id is answered from memory.
const ASSET_IDS_TTL_MS = 300 * 1000;
const ASSET_MISS_REFRESH_MS = 60 * 1000;
let assetIdsKept = null;  // {at, ids: Set<string>}
async function libAssetIds(env, wanted, now = Date.now()) {
  const k = assetIdsKept;
  const fresh = k && now - k.at < ASSET_IDS_TTL_MS;
  if (fresh && (k.ids.has(wanted) || now - k.at < ASSET_MISS_REFRESH_MS)) return k.ids;
  const r = await gh(env, `/repos/${REPO}/releases?per_page=100`);
  if (!r.ok) throw httpError(502, "upstream");
  const data = await r.json();
  const ids = new Set();
  for (const rel of Array.isArray(data) ? data : []) {
    if (!rel || rel.draft || !String(rel.tag_name || "").startsWith("lib-")) continue;
    for (const a of rel.assets || []) {
      if (a && LIB_ASSET.test(String(a.name || "")) && /^\d{1,15}$/.test(String(a.id))) ids.add(String(a.id));
    }
  }
  assetIdsKept = { at: now, ids };
  return ids;
}

// where the back office page is served (a write's Origin when Sec-Fetch-Site is missing)
const ADMIN_ORIGINS = ["https://www.leonidasubth.com"];
const allowComment = limiter(20, HOUR);

// Each route gets a request context from the wrapper:
//   method   "GET" | "POST" | ...
//   query(k) -> string ("" when absent)
//   env      {GH_TOKEN, MIN_APP_VERSION, USAGE_KEY, USAGE_DB (Cloudflare D1 binding), ...}
//   ip       client IP string ("?" when unknown)
//   base     absolute origin used in asset urls, e.g. "https://www.leonidasubth.com"
//   readJson(limit) -> Promise<object>; throws {status: 413|400}
//   waitUntil(promise)  optional (Pages): finish work after the response
//   header(k) -> string ("" when absent)  request header (only /api/usage reads Authorization)
const allowUsageReport = limiter(30, HOUR);  // per IP, in memory only (never stored)
// an upsert that writes nothing when the day's row is already the same (D1 bills rows written)
const INSERT_DAILY = "INSERT INTO daily (day, id, data) VALUES (?1, ?2, ?3) "
  + "ON CONFLICT (day, id) DO UPDATE SET data = excluded.data WHERE daily.data IS NOT excluded.data";
const WRITE_DAYS_MAX = 2;  // rows written per /api/usage-report request

// GET /api/usage key: ?key=<USAGE_KEY> or Authorization: Bearer <USAGE_KEY>
function usageKeyOf(c) {
  const h = String((typeof c.header === "function" && c.header("authorization")) || "");
  const m = /^Bearer\s+(\S+)\s*$/i.exec(h);
  return m ? m[1] : c.query("key");
}

const routes = {
  // GET /api/asset?id=N -> 302 to GitHub's short-lived signed download URL, for encrypted
  // library packs (.lsxz) only. The bytes never pass through the proxy.
  async asset(c) {
    if (c.method !== "GET" && c.method !== "HEAD") return json(405, { message: "GET only" });
    const id = c.query("id");
    if (!/^\d{1,15}$/.test(id)) return json(400, { message: "bad id" });
    try {
      // only ids of library packs on the releases list (kept in memory): an unknown id costs at
      // most one list refresh per ASSET_MISS_REFRESH_MS, never a GitHub call per request
      const ids = await libAssetIds(c.env, id);
      if (!ids.has(id)) return json(404, { message: "not found" }, { "Cache-Control": "public, max-age=60" });
      const r = await gh(c.env, `/repos/${REPO}/releases/assets/${id}`, {
        headers: { Accept: "application/octet-stream" },
        redirect: "manual",
      });
      const loc = r.headers.get("location");
      if (r.status < 300 || r.status >= 400 || !loc) throw httpError(502, "upstream");
      return { status: 302, headers: { Location: loc, "Cache-Control": "no-store" }, body: null };
    } catch (e) {
      return fail(e);
    }
  },

  // POST /api/comment?issue=N {body, token?} -> adds a continuation comment to a missed-line
  // report created in the last 30 minutes (long reports are split over comments). The body must
  // be one of the app's continuation templates and fit what the issue still expects; a token
  // (from /api/issues) must match when sent, and is required when REPORT_TOKEN_REQUIRED=1.
  async comment(c) {
    if (c.method !== "POST") return json(405, { message: "POST only" });
    const n = c.query("issue");
    if (!/^\d{1,9}$/.test(n)) return json(400, { message: "bad issue" });
    try {
      const p = await c.readJson(JSON_LIMIT);
      const body = typeof p.body === "string" ? p.body : "";
      if (!body || body.length > BODY_MAX || Object.keys(p).some((k) => k !== "body" && k !== "token")
          || (p.token !== undefined && typeof p.token !== "string")) {
        return json(422, { message: "invalid comment" });
      }
      // the template first: a body the app never sends costs no GitHub call
      if (!reports.commentShapeOk(body)) return json(422, { message: "invalid comment" });
      if (p.token !== undefined) {
        const ok = await checkReportToken(c.env, n, p.token);
        if (ok === false) return json(403, { message: "not allowed" });
      } else if (tokenRequired(c.env)) {
        return json(403, { message: "not allowed" });
      }
      if (!allowComment(c.ip)) return json(429, { message: "too many comments" });
      const ir = await gh(c.env, `/repos/${REPO}/issues/${n}`);
      if (ir.status === 404) return json(404, { message: "not found" });
      if (!ir.ok) throw httpError(502, "upstream");
      const issue = await ir.json();
      const labels = (issue.labels || []).map((l) => (typeof l === "string" ? l : l && l.name));
      const age = Date.now() - Date.parse(issue.created_at || 0);
      if (issue.pull_request || issue.state !== "open" || !labels.includes("missed-report")
          || !(age >= 0 && age < COMMENT_FRESH_MS)) {
        return json(403, { message: "not allowed" });
      }
      if (!reports.validateComment(body, issue)) return json(422, { message: "invalid comment" });
      const r = await gh(c.env, `/repos/${REPO}/issues/${n}/comments`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ body }),
      });
      if (r.status === 403 || r.status === 429) return json(429, { message: "rate limited" });
      if (!r.ok) throw httpError(502, "upstream");
      return json(201, { ok: true }, { "Cache-Control": "no-store" });
    } catch (e) {
      return fail(e);
    }
  },

  // POST /api/libkey {v, g, l, pub, i?} -> 200 libkey.bin {g, l, eph, box} for apps >= 1.7.0.
  // 426 old/malformed app version, 503 no/malformed LIBKEY_MASTER or LIBKEY_PEPPER, 400 bad g/l/pub/i, 429 over 10/hour per
  // IP (memory) or 20/day per device id did = hex(sha256(pub))[:32] (D1 USAGE_DB). No USAGE_DB -> 503.
  // One D1 row per answer (day, did, game, lib, app, country) -- no IP, no install id.
  async libkey(c) {
    const NS = { "Cache-Control": "no-store" };
    if (c.method !== "POST") return json(405, { message: "POST only" }, NS);
    try {
      const p = await c.readJson(4096);
      if (!versionAtLeast(p.v, LIBKEY_MIN_APP)) return json(426, { message: "update the app" }, NS);
      const master = String((c.env && c.env.LIBKEY_MASTER) || "").trim();
      if (!LIBKEY_MASTER_RE.test(master)) return json(503, { message: "server not configured" }, NS);
      const pepper = String((c.env && c.env.LIBKEY_PEPPER) || "").trim();
      if (!LIBKEY_PEPPER_RE.test(pepper)) return json(503, { message: "server not configured" }, NS);
      const { g, l, pub, i } = p;
      if (typeof g !== "string" || !LIBKEY_GAME.test(g)) return json(400, { message: "bad game" }, NS);
      if (typeof l !== "string" || !LIBKEY_LIB.test(l)) return json(400, { message: "bad library version" }, NS);
      if (typeof pub !== "string" || !LIBKEY_PUB.test(pub)) return json(400, { message: "bad pub" }, NS);
      // i (an install id from earlier 1.8 builds): validated only, never used or stored
      if (i !== undefined && (typeof i !== "string" || !USAGE_ID.test(i))) return json(400, { message: "bad id" }, NS);
      const pubBytes = b64decode(pub);
      // top bit set = non-canonical X25519 encoding (same point as with it cleared): refuse so did is stable
      if (pubBytes.length !== 32 || (pubBytes[31] & 0x80)) return json(400, { message: "bad pub" }, NS);
      if (!allowLibkey(c.ip)) return json(429, { message: "too many requests" }, NS);
      const did = hex(await subtle().digest("SHA-256", pubBytes)).slice(0, 32);
      const day = usageDay();
      const db = usageDb(c.env);
      // no database = the game lock below cannot be checked: never a key then (fail closed)
      if (!db) return json(503, { message: "ลองใหม่ภายหลัง", code: "try_later" }, NS);
      if (db) {
        const n = await libkeyCountToday(db, day, did);
        if (n !== null && n >= LIBKEY_PER_DAY) return json(429, { message: "too many requests" }, NS);
      }
      // the real game lock: a game that is not open for this machine gets no key (403 game_locked;
      // the same resolver as /api/policy, the machine code from X-Machine-Code). Old apps send
      // none: open games only. Settings unreadable (and no earlier read kept in this instance):
      // nobody knows whether the game is locked -> 503, never a key for a possibly locked game.
      if (db) {
        const s = await admin.readSettings(db);
        if (s.unavailable) return json(503, { message: "ลองใหม่ภายหลัง", code: "try_later" }, NS);
        // the bound device is its own hash (grantDeviceHash), never the did of the libkey log
        const gdev = await admin.grantDeviceHash(pubBytes);
        const acc = await accessFor(c, s, gdev);
        const opens = acc.grant && admin.grantActive(acc.grant) && acc.grant.games.includes(g);
        const boundElsewhere = () => json(403, { message: "bound to another machine", code: "bound_elsewhere" }, NS);
        if (admin.gameAccess(acc.resolved, g) !== "open") {
          if (acc.unavailable) return json(503, { message: "ลองใหม่ภายหลัง", code: "try_later" }, NS);
          if (opens && acc.grant.bind && acc.grant.device && acc.grant.device !== gdev) return boundElsewhere();
          return json(403, { message: "game locked", code: "game_locked" }, NS);
        }
        // a bound grant is tied to the first device that uses it -- claimed before any key is
        // made; of two machines racing, the loser is refused
        if (opens && acc.grant.bind && !acc.grant.device && admin.gameAccess(admin.resolveAccess(s, null), g) !== "open") {
          if (!(await admin.claimGrantDevice(db, acc.code, gdev))) return boundElsewhere();
        }
      }
      const out = await libkeyWrap(master, pepper, g, l, pubBytes);
      if (db) {
        const country = /^[A-Z]{2}$/.test(String(c.country || "")) ? c.country : "";
        const w = recordLibkey(db, [day, did, g, l, p.v, country]);
        if (typeof c.waitUntil === "function") c.waitUntil(w);
        else await w;
      }
      return json(200, out, NS);
    } catch (e) {
      return fail(e);
    }
  },

  // POST /api/issues {title, body, labels} -> creates a report issue in the private repo.
  // Only the app's two report kinds pass, exactly as the app builds them (./reports.js).
  // A missed-line report answers {number, token}: the token lets its creator add the
  // continuation comments (/api/comment).
  async issues(c) {
    if (c.method !== "POST") return json(405, { message: "POST only" });
    try {
      const p = validateIssue(await c.readJson(JSON_LIMIT));
      if (!p) return json(422, { message: "invalid report" });
      if (!allowIssue(c.ip)) return json(429, { message: "too many reports" });
      const today = await issueDayCount(c.env);
      if (today !== null && today > ISSUES_PER_DAY) {
        return json(429, { message: "วันนี้มีรายงานเข้ามาครบแล้ว ลองใหม่พรุ่งนี้", code: "daily_cap" },
          { "Cache-Control": "no-store" });
      }
      // a label missing in the repo answers 422: retry with the kind label only, then with none,
      // so a report is never lost (fetch_reports still files it by the game in its text)
      const tries = [p.labels, [p.labels[0]], undefined];
      let r;
      for (const labels of tries) {
        r = await gh(c.env, `/repos/${REPO}/issues`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(labels ? { title: p.title, body: p.body, labels } : { title: p.title, body: p.body }),
        });
        if (r.status !== 422) break;
      }
      if (r.status === 403 || r.status === 429) return json(429, { message: "rate limited" });
      if (!r.ok) throw httpError(502, "upstream");
      const j = await r.json();
      const out = { number: j.number };
      if (p.kind === "missed" && Number.isInteger(j.number)) {
        const t = await reportToken(c.env, j.number);
        if (t) out.token = t;
      }
      return json(201, out, { "Cache-Control": "no-store" });
    } catch (e) {
      return fail(e);
    }
  },

  // GET /api/policy -> {"min_app": "X.Y.Z"}. No GitHub call, no token. With the optional
  // anonymous usage params (?i&v&l&os) a valid set is counted once per day in USAGE_DB (when
  // bound); invalid params or no binding are ignored silently -- the answer is the same.
  async policy(c) {
    if (c.method !== "GET" && c.method !== "HEAD") return json(405, { message: "GET only" });
    const counted = c.query("i") !== "";
    if (counted) {
      const rec = usageRecord(c.query);
      if (rec && usageDb(c.env) && allowUsage(c.ip)) {
        const p = recordUsage(c.env, rec);
        if (typeof c.waitUntil === "function") c.waitUntil(p);  // Pages: answer first
        else await p;
      }
    }
    // back office settings (D1 settings table, read at most once a minute per instance): none
    // saved = exactly {min_app} from MIN_APP_VERSION / DEFAULT_MIN_APP, as before
    const s = await admin.readSettings(usageDb(c.env));
    const os = c.query("os");
    // X-Machine-Code (1.8 apps, always, whatever usage_stats says): only to resolve that machine's
    // unlocks, and only while some default is locked / hidden -- never stored, never logged
    // withSaid: the story feature (closed unless granted) is looked up for a 1.8+ machine code
    const acc = await accessFor(c, s, undefined, true);
    // a 1.8+ app (it sends its machine code): named features ("story") are always said to it
    const sentCode = !!admin.normalizeMachineCode(typeof c.header === "function" ? c.header("x-machine-code") : "");
    const body = admin.policyBody(minApp(c.env), acc.unavailable ? Object.defineProperty({ ...s }, "unavailable", { value: true }) : s,
      os === "win" || os === "mac" ? os : "", Date.now(), acc.resolved, acc.personal || sentCode);
    // staged rollout ("ทยอยปล่อย"): an early build for this machine (1.8 apps: X-Machine-Code;
    // old apps send none and never get one). The code is only hashed / looked up, never kept.
    const rolling = !body.settings_unavailable && admin.rolloutLive(s.rollout);
    if (rolling) {
      const code = admin.normalizeMachineCode(typeof c.header === "function" ? c.header("x-machine-code") : "");
      if (code) {
        let early = false;
        if (s.rollout.audience === "grants") {
          const g = acc.code === code ? { grant: acc.grant } : await admin.readGrant(usageDb(c.env), code);
          early = admin.grantEarly(g.grant);
        }
        const offer = await admin.rolloutOffer(s.rollout, code, early);
        if (offer) body.offer = offer;
      }
    }
    // the answer may differ per machine (restricted defaults, a rollout running): never cached
    const restricted = admin.anyRestricted(s) || acc.personal || sentCode;
    return json(200, body, { "Cache-Control": counted || restricted || rolling || body.settings_unavailable ? "no-store"
      : "public, s-maxage=60, stale-while-revalidate=60" });
  },

  // GET /api/usage?key=<USAGE_KEY> (or Authorization: Bearer <USAGE_KEY>) -> usage aggregates
  // (usageStats). Anything else -- no USAGE_KEY set, wrong/missing key, other methods -- is a
  // plain 404.
  async usage(c) {
    const nf = () => json(404, { message: "not found" }, { "Cache-Control": "no-store" });
    const secret = String((c.env && c.env.USAGE_KEY) || "").trim();
    if (c.method !== "GET" || !secret || !(await sameSecret(usageKeyOf(c), secret))) return nf();
    const db = usageDb(c.env);
    if (!db) return json(503, { message: "no usage database" }, { "Cache-Control": "no-store" });
    try {
      return json(200, await usageStats(db), { "Cache-Control": "no-store" });
    } catch (_) {
      return json(502, { message: "usage database error" }, { "Cache-Control": "no-store" });
    }
  },

  // POST /api/usage-report {i, v, os, days: [...]} -> 204. The 1.8 app's daily anonymous summary
  // (./usage_report.js: strict whitelist, else 422). One row per day and install id in D1
  // (INSERT OR REPLACE: a later send of the same day replaces it). No USAGE_DB (Vercel) -> 204
  // without storing. No IP, no header is ever stored.
  async "usage-report"(c) {
    const NS = { "Cache-Control": "no-store" };
    if (c.method !== "POST") return json(405, { message: "POST only" }, NS);
    try {
      const p = usageReport.validateReport(await c.readJson(usageReport.BODY_MAX * 2));
      if (!p) return json(422, { message: "invalid usage report" }, NS);
      if (!allowUsageReport(c.ip)) return json(429, { message: "too many requests" }, NS);
      const db = usageDb(c.env);
      if (!db) return { status: 204, headers: NS, body: null };
      // at most WRITE_DAYS_MAX rows per request (the newest days; 1.8.1+ apps send 2 at a time)
      const write = p.days.slice().sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0)).slice(-WRITE_DAYS_MAX);
      for (const d of write) {
        await db.prepare(INSERT_DAILY).bind(d.day, p.i, usageReport.rowData(p, d)).run();
      }
      return { status: 204, headers: NS, body: null };
    } catch (e) {
      if (e && (e.status === 413 || e.status === 400)) return json(e.status === 413 ? 422 : 400, { message: "invalid usage report" }, NS);
      return json(503, { message: "usage database error" }, NS);
    }
  },

  // /api/admin/<what> (Cloudflare Pages only; ./admin.js): the back office. Every request needs a
  // valid Cloudflare Access JWT of an ADMIN_EMAILS address, else 403. Never cached.
  //   GET me | settings | audit | overview | games | usage
  //   PUT settings {key, value}       (value null = back to the default)
  //   POST revert {id}                (sets that audit entry's key back to its old value)
  async admin(c) {
    const NS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex" };
    const hdr = (k) => (typeof c.header === "function" ? c.header(k) : "");
    const who = await admin.verifyAccess(c.env, hdr("cf-access-jwt-assertion"));
    if (!who) return json(403, { message: "not allowed" }, NS);
    // CSRF: a write must be a JSON fetch from the back office page itself (a form or another
    // site cannot set these): Content-Type application/json, X-Admin: 1, same origin
    if (c.method !== "GET" && c.method !== "HEAD") {
      const site = hdr("sec-fetch-site").toLowerCase();
      const sameOrigin = site ? site === "same-origin" : ADMIN_ORIGINS.includes(hdr("origin"));
      if (!/^application\/json(\s*;|$)/i.test(hdr("content-type")) || hdr("x-admin") !== "1" || !sameOrigin) {
        return json(403, { message: "not allowed" }, NS);
      }
    }
    const what = String(c.subpath || "");
    const db = usageDb(c.env);
    const ghp = (path, opts) => gh(c.env, path, opts);  // opts: e.g. the raw Accept header for games.json
    const need = () => (db ? null : json(503, { message: "no database (USAGE_DB)" }, NS));
    try {
      if (c.method === "GET" && what === "me") return json(200, { email: who.email }, NS);
      if (c.method === "GET" && what === "settings") {
        if (need()) return need();
        const s = await admin.readSettings(db, Date.now(), true);
        const since = usageDay(Date.now() - 6 * DAY_MS);
        const vers = await rows(db, "SELECT os, v, COUNT(DISTINCT id) AS n FROM seen WHERE day >= ?1 GROUP BY os, v", since).catch(() => []);
        const updated = await admin.settingVersions(db).catch(() => ({}));
        // unavailable: D1 could not be read -- the page shows it and does not let anyone save
        return json(200, { settings: s, unavailable: s.unavailable === true, updated, policy: admin.policyBody(minApp(c.env), s), default_min_app: minApp(c.env),
          flags: admin.FLAGS, versions_7d: vers.map((r) => ({ os: String(r.os), v: String(r.v), n: Number(r.n) || 0 })) }, NS);
      }
      if (c.method === "PUT" && what === "settings") {
        if (need()) return need();
        const p = await c.readJson(8192);
        const keys = Object.keys(p);
        // "if": the updated_at the page saw (null = no row yet); a newer save meanwhile -> 409
        // dry_run: true = validate only (the page checks a force-update version before its confirm)
        if (!keys.includes("key") || !keys.includes("value") || keys.some((k) => !["key", "value", "if", "dry_run"].includes(k))
            || (p.if !== undefined && p.if !== null && typeof p.if !== "string")
            || (p.dry_run !== undefined && p.dry_run !== true)) {
          return json(422, { message: "{key, value, if?, dry_run?} only" }, NS);
        }
        // a rollout keeps its salt while the version stays (who is in stays in as the percent grows)
        const opts = p.key === "rollout" ? { current: (await admin.readSettings(db, Date.now(), true)).rollout || null } : {};
        const v = await admin.validateSetting(p.key, p.value, ghp, p.key === "game_defaults" ? await knownGameIds(c.env) : null, opts);
        if (!v.ok) return json(422, { message: v.message }, NS);
        if (p.dry_run === true) return json(200, { ok: true, dry_run: true, value: v.value }, NS);
        const r = await admin.writeSetting(db, p.key, v.value, who.email, Date.now(), p.if);
        if (r.conflict) return json(409, { message: "changed meanwhile: reload and try again" }, NS);
        return json(200, { ok: true, changed: r.changed, value: v.value, updated_at: r.updated_at }, NS);
      }
      if (c.method === "GET" && what === "audit") {
        if (need()) return need();
        const list = await rows(db, "SELECT id, at, by, key, old, new FROM audit ORDER BY id DESC LIMIT ?1", 100);
        return json(200, { audit: list }, NS);
      }
      if (c.method === "GET" && what === "grants") {
        if (need()) return need();
        return json(200, { grants: await admin.listGrants(db) }, NS);
      }
      if (c.method === "PUT" && what === "grants") {
        if (need()) return need();
        const p = await c.readJson(8192);
        const keys = Object.keys(p);
        if (!keys.includes("machine_code") || !keys.includes("grant") || keys.some((k) => !["machine_code", "grant", "if"].includes(k))
            || (p.if !== undefined && p.if !== null && typeof p.if !== "string")) {
          return json(422, { message: "{machine_code, grant, if?} only" }, NS);
        }
        const code = admin.normalizeMachineCode(p.machine_code);
        if (!code) return json(422, { message: "machine code: 32 hex characters" }, NS);
        let value = null;
        if (p.grant !== null && isPlainMove(p.grant)) {  // เปลี่ยนรหัส: the grant moves to a new machine code
          const to = admin.normalizeMachineCode(p.grant.move_to);
          if (!to || to === code) return json(422, { message: "new machine code: 32 hex characters, not the same" }, NS);
          const m = await admin.moveGrant(db, code, to, who.email, Date.now(), p.if);
          if (m.missing) return json(404, { message: "no such grant" }, NS);
          if (m.conflict) return json(409, { message: "changed meanwhile (or the new code already has a grant)" }, NS);
          return json(200, { ok: true, changed: true, machine_code: to, updated_at: m.updated_at }, NS);
        }
        if (p.grant !== null && isPlainUnbind(p.grant)) value = { unbind: true };
        else if (p.grant !== null) {
          const v = admin.validateGrant(p.grant, await knownGameIds(c.env));
          if (!v.ok) return json(422, { message: v.message }, NS);
          value = v.value;
        }
        const r = await admin.writeGrant(db, code, value, who.email, Date.now(), p.if);
        if (r.conflict) return json(409, { message: "changed meanwhile: reload and try again" }, NS);
        return json(200, { ok: true, changed: r.changed, machine_code: code, updated_at: r.updated_at }, NS);
      }
      if (c.method === "POST" && what === "revert") {
        if (need()) return need();
        const p = await c.readJson(1024);
        if (!Number.isInteger(p.id) || Object.keys(p).length !== 1) return json(422, { message: "{id} only" }, NS);
        const [e] = await rows(db, "SELECT key, old FROM audit WHERE id = ?1", p.id);
        if (!e) return json(404, { message: "no such entry" }, NS);
        let old = null;
        try { old = e.old === null || e.old === undefined ? null : JSON.parse(e.old); } catch (_) { old = null; }
        const gm = /^grant:([0-9a-f]{32})$/.exec(String(e.key));
        if (gm) {  // a grant goes back to what it was (or away); an unbind is not undone
          if (e.old === "(bound)") return json(422, { message: "cannot revert an unbind" }, NS);
          let value = null;
          if (old !== null) {
            const v = admin.validateGrant(old, await knownGameIds(c.env));
            if (!v.ok) return json(422, { message: `cannot revert: ${v.message}` }, NS);
            value = v.value;
          }
          const r = await admin.writeGrant(db, gm[1], value, who.email);
          if (r.conflict) return json(409, { message: "changed meanwhile: reload and try again" }, NS);
          return json(200, { ok: true, changed: r.changed, key: e.key, value }, NS);
        }
        const v = await admin.validateSetting(String(e.key), old, ghp, null, { keepSalt: true });
        if (!v.ok) return json(422, { message: `cannot revert: ${v.message}` }, NS);
        const r = await admin.writeSetting(db, String(e.key), v.value, who.email);
        return json(200, { ok: true, changed: r.changed, key: e.key, value: v.value }, NS);
      }
      if (c.method === "GET" && what === "overview") {
        const saved = await admin.readSettings(db);
        const out = { policy: admin.policyBody(minApp(c.env), saved), env_min_app: minApp(c.env), warnings: [] };
        for (const os of ["win", "mac"]) {  // the env minimum wins over a lower saved one: say so
          const v = saved[`min_app_${os}`];
          if (v && admin.cmpVersion(minApp(c.env), v) > 0) out.warnings.push({ os, saved: v, env: minApp(c.env) });
        }
        const [win, mac, issues] = await Promise.all([
          admin.latestWinVersion(ghp).catch(() => null),
          admin.macLatestVersion(ghp).catch(() => null),
          ghp(`/repos/${REPO}/issues?state=open&per_page=100`).then((r) => (r.ok ? r.json() : [])).catch(() => []),
        ]);
        out.latest = { win, mac };
        const reports = {};
        for (const it of Array.isArray(issues) ? issues : []) {
          if (!it || it.pull_request) continue;
          const labels = (it.labels || []).map((l) => (typeof l === "string" ? l : l && l.name)).filter(Boolean);
          const g = (labels.find((l) => /^game:[a-z0-9]{1,24}$/.test(l)) || "game:gta6").slice(5);
          reports[g] = (reports[g] || 0) + 1;
        }
        out.reports = reports;
        out.reports_url = `https://github.com/${REPO}/issues`;
        if (db) {
          const st = await usageStats(db).catch(() => null);
          if (st) out.usage = { today: st.today, dau: st.dau, unique_7d: st.unique_7d, unique_30d: st.unique_30d };
          // when people use it (last 7 days): the overview's "busiest hours" line
          try {
            const since7 = usageDay(Date.now() - 6 * DAY_MS);
            out.when = usageReport.whenGrid(await rows(db, usageReport.SQL.hours, since7), since7, Date.now());
          } catch (_) { /* no daily table yet */ }
        }
        return json(200, out, NS);
      }
      if (c.method === "GET" && what === "games") {
        const s = await admin.readSettings(db);
        const [gr, rr] = await Promise.all([
          ghp(`/repos/${REPO}/contents/${GAMES_PATH}`, { headers: { Accept: "application/vnd.github.raw+json" } }),
          ghp(`/repos/${REPO}/releases?per_page=50`),
        ]);
        const list = gr.ok ? (parseGamesFile(await gr.text()) || []) : [];
        const rels = rr.ok ? await rr.json() : [];
        const libs = {};
        for (const rel of Array.isArray(rels) ? rels : []) {
          if (!rel || rel.draft) continue;
          const g = releaseGame(rel.tag_name);
          const m = /(\d{8}\.\d+)$/.exec(String(rel.tag_name || ""));
          if (g && m && (!libs[g] || m[1] > libs[g])) libs[g] = m[1];
        }
        return json(200, { games: list.map((g) => ({ ...g, library_version: libs[g.id] || null,
          override: (s.games_override || {})[g.id] || {} })) }, NS);
      }
      if (c.method === "GET" && what === "releases") {
        // the rollout page: recent app releases (prereleases too) + what everyone gets today
        const [list, win, mac] = await Promise.all([admin.appReleases(ghp), admin.latestWinVersion(ghp).catch(() => null),
          admin.macLatestVersion(ghp).catch(() => null)]);
        return json(200, { releases: list, stable: { win, mac } }, NS);
      }
      if (c.method === "GET" && what === "usage") {
        if (need()) return need();
        return json(200, await usageStats(db), NS);
      }
      return json(404, { message: "not found" }, NS);
    } catch (e) {
      if (e && e.status === 413) return json(413, { message: "too large" }, NS);
      if (e && e.status === 400) return json(400, { message: "bad json" }, NS);
      return json(502, { message: "back office error" }, NS);
    }
  },

  // GET /api/games -> {"games": [...]} from games.json (fixed path; no query value is used).
  async games(c) {
    if (c.method !== "GET" && c.method !== "HEAD") return json(405, { message: "GET only" });
    try {
      const games = await gamesList(c.env);
      if (!games) return json(503, { message: "games list unavailable" }, { "Cache-Control": "no-store" });
      // back office defaults, per request: 1.8 apps (X-Machine-Code) get locked games marked and
      // hidden ones marked hidden (the shelf keeps the one in use); old apps cannot show a lock:
      // the open games only. All open = the old answer and cache headers exactly.
      const s = await admin.readSettings(usageDb(c.env));
      if (!admin.anyRestricted(s)) {
        return json(200, { games }, { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=3600" });
      }
      const acc = await accessFor(c, s);
      const out = [];
      for (const g of games) {
        const a = admin.gameAccess(acc.resolved, g.id);
        if (a === "open") out.push(g);
        else if (acc.personal) out.push({ ...g, [a]: true });  // locked: true / hidden: true
      }
      // unreadable grant: say so, the app keeps what it had (never a downgrade)
      const body = acc.unavailable ? { games: out, unavailable: true } : { games: out };
      return json(200, body, { "Cache-Control": "no-store" });
    } catch (e) {
      return fail(e);
    }
  },

  // GET /api/releases -> the private repo's library releases (lib-* tags) in GitHub's
  // shape, asset urls pointing at <base>/api/asset. CDN-cached for 5 min.
  async releases(c) {
    if (c.method !== "GET" && c.method !== "HEAD") return json(405, { message: "GET only" });
    // ?game=<id> lists one game's releases (both lib-<ver> and lib-gta6-<ver> for gta6); no game
    // (or "") is the original behaviour, unchanged
    const game = c.query("game");
    if (game !== "" && !validGame(game)) return json(400, { message: "bad game" }, { "Cache-Control": "no-store" });
    try {
      const r = await gh(c.env, `/repos/${REPO}/releases?per_page=${game ? 50 : 20}`);
      if (!r.ok) throw httpError(502, "upstream");
      const data = await r.json();
      const wantRel = game
        ? (rel) => releaseGame(rel.tag_name) === game
        : (rel) => LIB_TAG.test(String(rel.tag_name || ""));
      const wantAsset = game
        ? (a) => LIB_ASSET.test(String(a.name || "")) && String(a.name).startsWith(`library-${game}-`)
        : (a) => LIB_ASSET.test(String(a.name || ""));
      const out = (Array.isArray(data) ? data : [])
        .filter((rel) => rel && !rel.draft && wantRel(rel))
        .map((rel) => ({
          tag_name: rel.tag_name,
          draft: false,
          prerelease: !!rel.prerelease,
          body: String(rel.body || ""),
          assets: (rel.assets || [])
            .filter((a) => a && wantAsset(a))
            .map((a) => ({ name: a.name, size: a.size, url: `${c.base}/api/asset?id=${encodeURIComponent(a.id)}` })),
        }));
      return json(200, out, { "Cache-Control": "public, s-maxage=300, stale-while-revalidate=3600" });
    } catch (e) {
      return fail(e);
    }
  },
};

function handle(route, ctx) {
  return routes[route](ctx);
}

module.exports = {
  REPO, API, LIB_TAG, LIB_ASSET, GAME_ID, LIB_GAME_TAG, validGame, releaseGame, DEFAULT_MIN_APP, BODY_MAX, JSON_LIMIT,
  httpError, token, gh, json, fail, parseJsonObject, limiter, minApp, validateIssue, handle,
  reportToken, checkReportToken, validateComment: reports.validateComment,
  usageDay, usageRecord, recordUsage, usageStats, INSERT_SEEN, INSERT_DAILY, usageKeyOf, admin,
  _forgetGames: () => { gamesKept = null; assetIdsKept = null; },
  LIBKEY_MIN_APP, INSERT_LIBKEY, libkeyWrap, ISSUES_PER_DAY, COUNT_ISSUE,
  GAMES_PATH, GAMES_MAX_BYTES, GAMES_MAX, TITLE_MAX, parseGamesFile,
  CREDIT_HOSTS, creditLinkOk, parseCredits, parseBand,
};
