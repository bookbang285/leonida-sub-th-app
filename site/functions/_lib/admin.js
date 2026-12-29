// Back office (1.8, spec docs/superpowers/specs/2026-11-29-backoffice-design.md, owner setup
// docs/backoffice.md): Cloudflare Access login check, settings validation, the policy merge.
// Used by ./gh.js (routes "admin" and "policy"); nothing here is reachable on Vercel (there is no
// site/api/admin file, so /api/admin/* answers Vercel's own 404).
//
// Writes need a valid Cloudflare Access JWT (header Cf-Access-Jwt-Assertion): RS256, signed by
// a key from https://<ACCESS_TEAM_DOMAIN>/cdn-cgi/access/certs, aud = ACCESS_AUD, iss = the team,
// not expired, email listed in ADMIN_EMAILS. There is no key-in-URL fallback.
"use strict";

const FLAGS = ["screen_translate", "gemini_voice", "bright_mode", "lan_web", "tv", "auto_band", "reports", "fast_translate", "story", "ai_translate"];
// built-in default of a feature nobody saved a default for: "open", except these (1.8.1: the story
// page "ดูเนื้อเรื่อง" is for granted machines only). The answer always names them, "open" included,
// so a 1.8.1 app (closed when the policy is silent) can tell a grant from an older server.
const FEATURE_DEFAULTS = { story: "hidden", ai_translate: "hidden" };
const ALWAYS_SAID = Object.keys(FEATURE_DEFAULTS);
const featureDefault = (f) => FEATURE_DEFAULTS[f] || "open";
const MIN_KEYS = ["min_app_win", "min_app_mac", "min_app_linux", "min_app_android", "min_app_ios", "min_app_play_android"];
const SETTING_KEYS = [...MIN_KEYS, "flags", "notice", "games_override", "feature_defaults", "game_defaults", "rollout", "games_meta", "plain_devices"];
// grant items that are not features: "early" = ได้เวอร์ชันใหม่ก่อน (a staged rollout's audience
// "grants"); it opens nothing else
const GRANT_EXTRAS = ["early"];
// per feature / game default (docs/superpowers/specs/2026-11-29-backoffice-grants-design.md):
// open = everyone, locked = shown but not usable, hidden = not shown; a grant opens it for one install
const ACCESS = ["open", "locked", "hidden"];
const MACHINE_CODE = /^[0-9a-f]{32}$/;
const LABEL_MAX = 40;
const NOTE_MAX = 200;
const VERSION = /^[0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4}$/;  // ASCII digits (as the app's OFFER_VERSION_RE)
const GAME = /^[a-z0-9]{1,24}$/;
const NOTICE_ID = /^[A-Za-z0-9_-]{1,40}$/;
const NOTICE_MAX = 300;
const TEAM_DOMAIN = /^[a-z0-9-]{1,63}\.cloudflareaccess\.com$/;
const LINK_HOSTS = ["leonidasubth.com", "www.leonidasubth.com", "whatsubth.com", "www.whatsubth.com"];
const CERTS_TTL_MS = 10 * 60 * 1000;
const SETTINGS_TTL_MS = 60 * 1000;
const APP_REPO = "bookbang285/leonida-sub-th-app";
const isObj = (x) => x !== null && typeof x === "object" && !Array.isArray(x);

// ---------------------------------------------------------------- versions
function versionKey(v) { return VERSION.test(String(v || "")) ? v.split(".").map(Number) : null; }
function cmpVersion(a, b) {
  const x = versionKey(a), y = versionKey(b);
  if (!x || !y) return 0;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}
const lowerVersion = (a, b) => (cmpVersion(a, b) <= 0 ? a : b);
const higherVersion = (a, b) => (!a ? b : !b ? a : cmpVersion(a, b) >= 0 ? a : b);

// ---------------------------------------------------------------- Cloudflare Access JWT
const certsCache = new Map();  // team -> {at, keys}
const b64urlBytes = (s) => Uint8Array.from(atob(String(s).replace(/-/g, "+").replace(/_/g, "/") + "===".slice((String(s).length + 3) % 4)), (c) => c.charCodeAt(0));
const b64urlJson = (s) => JSON.parse(new TextDecoder().decode(b64urlBytes(s)));

async function accessCerts(team, now, refresh = false) {
  const kept = certsCache.get(team);
  if (!refresh && kept && now - kept.at < CERTS_TTL_MS) return kept.keys;
  const r = await fetch(`https://${team}/cdn-cgi/access/certs`, { headers: { Accept: "application/json" } });
  if (!r.ok) throw new Error("certs unavailable");
  const j = await r.json();
  const keys = (Array.isArray(j && j.keys) ? j.keys : []).filter((k) => k && k.kty === "RSA"
    && typeof k.kid === "string" && typeof k.n === "string" && typeof k.e === "string");
  if (keys.length) certsCache.set(team, { at: now, keys });  // never cache an empty / garbled answer
  return keys;
}
// the key for kid; a key rotated since the last fetch: fetched again once (at most every 30 s)
async function accessKey(team, kid, now) {
  let jwk = (await accessCerts(team, now)).find((k) => k.kid === kid);
  const kept = certsCache.get(team);
  if (!jwk && (!kept || now - kept.at > 30 * 1000)) jwk = (await accessCerts(team, now, true)).find((k) => k.kid === kid);
  return jwk || null;
}

function adminEmails(env) {
  return String((env && env.ADMIN_EMAILS) || "").split(/[,\s]+/).map((x) => x.trim().toLowerCase()).filter(Boolean);
}

// -> {email} when the request carries a valid Access JWT for an admin, else null. Never throws.
async function verifyAccess(env, token, now = Date.now()) {
  try {
    const aud = String((env && env.ACCESS_AUD) || "").trim();
    const team = String((env && env.ACCESS_TEAM_DOMAIN) || "").trim().toLowerCase();
    const admins = adminEmails(env);
    if (!aud || !TEAM_DOMAIN.test(team) || !admins.length || typeof token !== "string") return null;
    const parts = token.split(".");
    if (parts.length !== 3 || token.length > 8192) return null;
    const head = b64urlJson(parts[0]), body = b64urlJson(parts[1]);
    if (!isObj(head) || head.alg !== "RS256" || typeof head.kid !== "string" || !isObj(body)) return null;
    const jwk = await accessKey(team, head.kid, now);
    if (!jwk) return null;
    const key = await crypto.subtle.importKey("jwk", { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64urlBytes(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
    if (!ok) return null;
    const t = now / 1000;
    const auds = Array.isArray(body.aud) ? body.aud : [body.aud];
    if (!auds.includes(aud)) return null;
    if (!(typeof body.exp === "number" && body.exp > t)) return null;
    if (typeof body.nbf === "number" && body.nbf > t + 60) return null;
    if (body.iss !== `https://${team}`) return null;
    const email = typeof body.email === "string" ? body.email.toLowerCase() : "";
    if (!email || !admins.includes(email)) return null;
    return { email };
  } catch (_) {
    return null;
  }
}

// ---------------------------------------------------------------- settings
// The app's rule (livesub/remote.py link_ok; shared cases: tests/vectors/notice_links.json): read
// the authority from the raw text as Python's urlsplit does -- WHATWG URL would turn "\\" into
// "/" and decode "%2e", and so pass links the app refuses.
const LINK_MAX = 500;
function linkOk(url) {
  if (typeof url !== "string" || !url || url.length > LINK_MAX || /[\s\\\x00-\x1f\x7f]/.test(url)) return false;
  const m = /^https:\/\/([^\/?#]*)([\/?#].*)?$/i.exec(url);
  if (!m || m[1].includes("@")) return false;
  const hp = /^([^:]+)(?::(\d*))?$/.exec(m[1]);
  if (!hp || (hp[2] && hp[2] !== "443")) return false;
  try { new URL(url); } catch (_) { return false; }
  const host = hp[1].toLowerCase();
  const p = (m[2] || "").split(/[?#]/)[0];
  return LINK_HOSTS.includes(host) || (host === "github.com" && p.startsWith("/bookbang285/"));
}

function validNotice(v) {
  if (v === null) return null;
  if (!isObj(v)) return undefined;
  for (const k of Object.keys(v)) if (!["id", "text", "level", "link", "until"].includes(k)) return undefined;
  if (typeof v.id !== "string" || !NOTICE_ID.test(v.id)) return undefined;
  if (typeof v.text !== "string") return undefined;
  const text = v.text.split(/\s+/).filter(Boolean).join(" ");
  if (!text || text.length > NOTICE_MAX || /[<>]/.test(text)) return undefined;  // text only
  const out = { id: v.id, text, level: v.level === "warn" ? "warn" : "info" };
  if (v.level !== undefined && !["info", "warn"].includes(v.level)) return undefined;
  if (v.link !== undefined && v.link !== null && v.link !== "") {
    if (!linkOk(v.link)) return undefined;
    out.link = v.link;
  }
  if (v.until !== undefined && v.until !== null && v.until !== "") {
    // only YYYY-MM-DD / YYYY-MM-DDTHH:MM[:SS], Thai time (livesub/remote.py reads them the same way)
    if (typeof v.until !== "string" || !UNTIL_RE.test(v.until) || Number.isNaN(Date.parse(untilIso(v.until)))) return undefined;
    out.until = v.until;
  }
  return out;
}
const UNTIL_RE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2})?)?$/;
// "2026-12-01" / "2026-12-01T09:00" with no offset = Thai time
function untilIso(s) {
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return `${s}T00:00:00+07:00`;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(s)) return `${s}+07:00`;
  return s;
}
const noticeActive = (n, now = Date.now()) => !n || !n.until || Date.parse(untilIso(n.until)) > now;

// GitHub release checks (deps.gh(path) -> Response). A Windows minimum must be a published
// app-v<ver> release with its zip; a Mac minimum must be at or below what mac-latest holds.
const hasWinZip = (rel, v) => (rel.assets || []).some((a) => a && (a.name === `LeonidaSubTH-v${v}.zip` || a.name === "LeonidaSubTH.zip"));
// a published (not draft, not prerelease) app-v<v> with its zip
async function winReleaseExists(gh, v) {
  const r = await gh(`/repos/${APP_REPO}/releases/tags/app-v${v}`);
  if (r.status === 404) return false;
  if (!r.ok) throw Object.assign(new Error("upstream"), { status: 502 });
  const rel = await r.json();
  return !rel.draft && !rel.prerelease && hasWinZip(rel, v);
}
async function macLatestVersion(gh) {
  const r = await gh(`/repos/${APP_REPO}/releases/tags/mac-latest`);
  if (r.status === 404) return null;
  if (!r.ok) throw Object.assign(new Error("upstream"), { status: 502 });
  const rel = await r.json();
  const body = String(rel.body || "");
  const m = /^version:\s*(\d{1,4}\.\d{1,4}\.\d{1,4})\s*$/m.exec(body);
  // the Mac app installs only with a sha256: line (livesub/platform/mac/selfupdate.py)
  const sha = /^sha256:\s*[0-9a-fA-F]{64}\s*$/m.test(body);
  return m && sha && (rel.assets || []).some((a) => a && a.name === "LeonidaSubTH-mac.zip") ? m[1] : null;
}
// the Linux app installs from linux-latest the same way (livesub/platform/linux/selfupdate.py)
async function linuxLatestVersion(gh) {
  const r = await gh(`/repos/${APP_REPO}/releases/tags/linux-latest`);
  if (r.status === 404) return null;
  if (!r.ok) throw Object.assign(new Error("upstream"), { status: 502 });
  const rel = await r.json();
  const body = String(rel.body || "");
  const m = /^version:\s*(\d{1,4}\.\d{1,4}\.\d{1,4})\s*$/m.exec(body);
  const sha = /^sha256:\s*[0-9a-fA-F]{64}\s*$/m.test(body);
  return m && sha && (rel.assets || []).some((a) => a && a.name === "WhatSubTH-x86_64.AppImage") ? m[1] : null;
}
// the Android app updates from android-beta
async function androidLatestVersion(gh) {
  const r = await gh(`/repos/${APP_REPO}/releases/tags/android-beta`);
  if (r.status === 404) return null;
  if (!r.ok) throw Object.assign(new Error("upstream"), { status: 502 });
  const rel = await r.json();
  const body = String(rel.body || "");
  const m = /^versionName:\s*(\d{1,4}\.\d{1,4}\.\d{1,4})\s*$/m.exec(body);
  const sha = /^sha256 WhatSub-beta\.apk:\s*[0-9a-fA-F]{64}\s*$/m.test(body);
  return m && sha && (rel.assets || []).some((a) => a && a.name === "WhatSub-beta.apk") ? m[1] : null;
}
async function latestWinVersion(gh) {
  const r = await gh(`/repos/${APP_REPO}/releases?per_page=30`);
  if (!r.ok) throw Object.assign(new Error("upstream"), { status: 502 });
  const list = await r.json();
  let best = null;
  for (const rel of Array.isArray(list) ? list : []) {
    const m = /^app-v([0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4})$/.exec(String(rel.tag_name || ""));
    if (m && !rel.draft && !rel.prerelease && hasWinZip(rel, m[1]) && (!best || cmpVersion(m[1], best) > 0)) best = m[1];
  }
  return best;
}

// ---------------------------------------------------------------- staged rollout
// Setting "rollout" {version, platforms, audience, percent, paused, salt, assets}: a published
// app-v<version> release -- a prerelease is fine, that is the point -- offered early to some
// machines (/api/policy "offer", 1.8 apps only: they send X-Machine-Code). Windows takes the
// release's zip + its "sha256:" line; Mac takes LeonidaSubTH-mac-v<ver>.zip on the same release
// + its "sha256 LeonidaSubTH-mac-v<ver>.zip:" line (release.py mac_release writes it), so
// mac-latest stays on the stable build until `release.py promote`. The asset urls and checksums
// are read from GitHub when saved (never taken from the request) and kept in the setting, so the
// policy answer needs no GitHub call.
const PLATFORMS = ["win", "mac"];
const AUDIENCES = ["grants", "percent"];
const ROLLOUT_FIELDS = ["version", "platforms", "audience", "percent", "paused", "salt", "assets"];
const SALT = /^[0-9a-f]{16,64}$/;
const ASSET_URL = /^https:\/\/api\.github\.com\/repos\/bookbang285\/leonida-sub-th-app\/releases\/assets\/[0-9]{1,15}$/;
const macZipName = (v) => `LeonidaSubTH-mac-v${v}.zip`;
const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// a release -> {win: {url, sha256, size?} | null, mac: ... | null} (what it can offer)
function releaseAssets(rel, v) {
  const body = String((rel && rel.body) || "");
  const assets = Array.isArray(rel && rel.assets) ? rel.assets : [];
  const find = (n) => assets.find((a) => a && a.name === n && ASSET_URL.test(String(a.url || "")));
  const pack = (a, sha) => ({ url: a.url, sha256: sha.toLowerCase(), ...(Number.isSafeInteger(a.size) && a.size > 0 ? { size: a.size } : {}) });
  const winSha = /^sha256:\s*([0-9a-fA-F]{64})\s*$/m.exec(body);
  const macSha = new RegExp(`^sha256 ${escRe(macZipName(v))}:\\s*([0-9a-fA-F]{64})\\s*$`, "m").exec(body);
  const w = find(`LeonidaSubTH-v${v}.zip`) || find("LeonidaSubTH.zip"), m = find(macZipName(v));
  return { win: w && winSha ? pack(w, winSha[1]) : null, mac: m && macSha ? pack(m, macSha[1]) : null };
}
function newSalt() {
  return Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
}

// opts.current: the saved rollout (same version -> its salt stays, so raising the percent keeps
// everyone who was in); opts.keepSalt: a revert brings its own salt back
async function validateRollout(value, gh, opts = {}) {
  const bad = (message) => ({ ok: false, message });
  if (!isObj(value)) return bad("rollout must be an object");
  for (const k of Object.keys(value)) if (!ROLLOUT_FIELDS.includes(k)) return bad(`unknown field ${k}`);
  const v = value.version;
  if (typeof v !== "string" || !VERSION.test(v)) return bad("bad version");
  const pl = value.platforms;
  if (!Array.isArray(pl) || !pl.length || pl.some((p) => !PLATFORMS.includes(p)) || new Set(pl).size !== pl.length) return bad("platforms: win / mac");
  if (!AUDIENCES.includes(value.audience)) return bad("audience: grants / percent");
  const percent = value.percent === undefined ? 0 : value.percent;
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) return bad("percent: a whole number 0-100");
  if (value.paused !== undefined && typeof value.paused !== "boolean") return bad("paused: true / false");
  const r = await gh(`/repos/${APP_REPO}/releases/tags/app-v${v}`);
  if (r.status === 404) return bad(`no release app-v${v}`);
  if (!r.ok) throw Object.assign(new Error("upstream"), { status: 502 });
  const rel = await r.json();
  if (rel.draft) return bad(`no release app-v${v} (a draft)`);
  const found = releaseAssets(rel, v);
  const assets = {};
  for (const p of PLATFORMS.filter((x) => pl.includes(x))) {
    if (!found[p]) {
      return bad(p === "win" ? `app-v${v} has no Windows zip with its sha256: line`
        : `app-v${v} has no Mac zip ${macZipName(v)} with its "sha256 ${macZipName(v)}:" line (py tools/release.py app-mac --version ${v} --prerelease)`);
    }
    // only something newer than what everyone gets is worth offering
    const stable = p === "win" ? await latestWinVersion(gh) : await macLatestVersion(gh);
    if (stable && cmpVersion(v, stable) <= 0) return bad(`${v} is not newer than ${stable}, the version everyone already gets (${p})`);
    assets[p] = found[p];
  }
  const cur = isObj(opts.current) ? opts.current : null;
  const salt = opts.keepSalt && SALT.test(String(value.salt || "")) ? value.salt
    : cur && cur.version === v && SALT.test(String(cur.salt || "")) ? cur.salt : newSalt();
  return { ok: true, value: { version: v, platforms: PLATFORMS.filter((x) => pl.includes(x)), audience: value.audience,
    percent, paused: value.paused === true, salt, assets } };
}

// machine code + the rollout's salt -> [0, 100): a stable bucket per machine and rollout (the code
// itself is only hashed here, never kept)
async function rolloutBucket(salt, code) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`rollout|${salt}|${code}`));
  return (new DataView(d).getUint32(0) / 2 ** 32) * 100;
}
const rolloutLive = (r) => isObj(r) && r.paused !== true && typeof r.version === "string";

// -> {version, win?, mac?} for this machine, else null. early: its grant has "early" (active).
async function rolloutOffer(r, code, early) {
  if (!rolloutLive(r) || !code) return null;
  let yes = false;
  if (r.audience === "grants") yes = early === true;
  else if (r.audience === "percent") yes = SALT.test(String(r.salt || "")) && (await rolloutBucket(r.salt, code)) < Number(r.percent);
  if (!yes || !VERSION.test(r.version)) return null;
  const out = { version: r.version };
  for (const p of PLATFORMS) {
    const a = servableAsset(r.assets && r.assets[p]);
    if (a) out[p] = a;
  }
  return out.win || out.mac ? out : null;
}

// a stored asset as served: checked again (never trust what is in the settings row) -- the public
// app repo's asset url and a 64-hex sha256, else null; only url / sha256 / size go out
const SHA256_HEX = /^[0-9a-fA-F]{64}$/;
function servableAsset(a) {
  if (!isObj(a) || typeof a.url !== "string" || !ASSET_URL.test(a.url)) return null;
  if (typeof a.sha256 !== "string" || !SHA256_HEX.test(a.sha256)) return null;
  return { url: a.url, sha256: a.sha256.toLowerCase(), ...(Number.isSafeInteger(a.size) && a.size > 0 ? { size: a.size } : {}) };
}

// the page's version list: app-v releases (prereleases too, not drafts), newest first
async function appReleases(gh) {
  const r = await gh(`/repos/${APP_REPO}/releases?per_page=30`);
  if (!r.ok) throw Object.assign(new Error("upstream"), { status: 502 });
  const list = await r.json();
  const out = [];
  for (const rel of Array.isArray(list) ? list : []) {
    const m = /^app-v([0-9]{1,4}\.[0-9]{1,4}\.[0-9]{1,4})$/.exec(String((rel && rel.tag_name) || ""));
    if (!m || rel.draft) continue;
    const a = releaseAssets(rel, m[1]);
    const now = (x) => (x ? { url: x.url, sha256: x.sha256 } : null);  // GitHub's file now (page: re-upload warning)
    out.push({ version: m[1], prerelease: !!rel.prerelease, published_at: rel.published_at || null, win: !!a.win, mac: !!a.mac,
      assets: { win: now(a.win), mac: now(a.mac) } });
  }
  return out.sort((x, y) => cmpVersion(y.version, x.version)).slice(0, 20);
}

// (key, value) -> {ok: true, value} | {ok: false, message}. value null = back to the default.
// knownGames: the games.json ids (null = unavailable: the id pattern only)
// opts (rollout only): {current, keepSalt} -- see validateRollout
async function validateSetting(key, value, gh, knownGames = null, opts = {}) {
  const bad = (message) => ({ ok: false, message });
  if (!SETTING_KEYS.includes(key)) return bad("unknown setting");
  if (value === null) return { ok: true, value: null };
  if (key === "rollout") return validateRollout(value, gh, opts);
  if (MIN_KEYS.includes(key)) {
    if (typeof value !== "string" || !VERSION.test(value)) return bad("bad version");
    if (key === "min_app_win") {
      if (!(await winReleaseExists(gh, value))) return bad(`no published Windows release app-v${value} with its zip (not a prerelease)`);
      // never above what the updater installs (the newest published release with a zip):
      // users below the minimum must be able to reach it
      const latest = await latestWinVersion(gh);
      if (!latest || cmpVersion(value, latest) > 0) return bad(`the app updates to ${latest || "nothing"}, below ${value}`);
    } else if (key === "min_app_linux") {
      const linux = await linuxLatestVersion(gh);
      if (!linux) return bad("linux-latest has no Linux build");
      if (cmpVersion(value, linux) > 0) return bad(`linux-latest is ${linux}, below ${value}`);
    } else if (key === "min_app_android") {
      const android = await androidLatestVersion(gh);
      if (!android) return bad("android-beta has no Android build");
      if (cmpVersion(value, android) > 0) return bad(`android-beta is ${android}, below ${value}`);
    } else if (key === "min_app_play_android") {
      // WhatSub Play for Android has no public release to check against (android-beta is the subtitle app)
    } else if (key === "min_app_ios") {
      // TestFlight has no public version to check against: the back office page says so before it saves
    } else {
      const mac = await macLatestVersion(gh);
      if (!mac) return bad("mac-latest has no Mac build");
      if (cmpVersion(value, mac) > 0) return bad(`mac-latest is ${mac}, below ${value}`);
    }
    return { ok: true, value };
  }
  if (key === "flags") {
    if (!isObj(value)) return bad("flags must be an object");
    for (const [k, v] of Object.entries(value)) {
      if (!FLAGS.includes(k) || typeof v !== "boolean") return bad("flags: booleans of known switches only");
    }
    return { ok: true, value: Object.fromEntries(FLAGS.filter((k) => k in value).map((k) => [k, value[k]])) };
  }
  if (key === "notice") {
    const n = validNotice(value);
    return n === undefined ? bad("bad notice (text only, <= 300 chars, link on the allow-list)") : { ok: true, value: n };
  }
  if (key === "feature_defaults" || key === "game_defaults") {
    if (!isObj(value) || Object.keys(value).length > 50) return bad(`${key} must be an object`);
    const out = {};
    for (const [k, a] of Object.entries(value)) {
      if (key === "feature_defaults" ? !FLAGS.includes(k) : (!GAME.test(k) || (knownGames && !knownGames.includes(k)))) {
        return bad(`unknown ${key === "feature_defaults" ? "feature" : "game"}`);
      }
      if (!ACCESS.includes(a)) return bad("open / locked / hidden only");
      if (key === "feature_defaults" ? a !== featureDefault(k) : a !== "open") out[k] = a;  // the default: not stored
    }
    return { ok: true, value: Object.keys(out).length ? out : null };
  }
  if (key === "plain_devices") {
    if (!isObj(value) || Object.keys(value).sort().join() !== "on,per_day" || typeof value.on !== "boolean" || !int(value.per_day, 0, PLAIN_MAX)) {
      return bad(`plain_devices: {on, per_day 0-${PLAIN_MAX}}`);
    }
    return { ok: true, value: { on: value.on, per_day: value.per_day } };
  }
  // what a game is called and who translated it, edited in the back office (rules: gh.js validGamesMeta)
  if (key === "games_meta") return opts && opts.validateGamesMeta ? opts.validateGamesMeta(value, knownGames) : bad("games_meta not supported here");
  if (key === "games_override") {
    if (!isObj(value) || Object.keys(value).length > 50) return bad("games_override must be an object");
    const out = {};
    for (const [g, o] of Object.entries(value)) {
      if (!GAME.test(g) || !isObj(o)) return bad("bad game");
      for (const [k, v] of Object.entries(o)) if (!["hidden", "new", "phone"].includes(k) || typeof v !== "boolean") return bad("hidden / new / phone booleans only");
      if (Object.keys(o).length) out[g] = { ...o };
    }
    return { ok: true, value: out };
  }
  return bad("unknown setting");
}

const int = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
// ---------------------------------------------------------------- devices that cannot prove themselves
// (gh.js libkeyPlain: the maker put no key certificates in). Nothing saved = open, 100 new ones a day
// (far above what is expected: it is there for a script, not for people).
const PLAIN_DEFAULTS = Object.freeze({ on: true, per_day: 100 });
const PLAIN_MAX = 500;
const PLAIN_ID = /^[0-9a-f]{32}$/;
const PLAIN_LIST = 200;
function plainSettings(saved) {
  if (saved === undefined || saved === null) return PLAIN_DEFAULTS;
  // saved but broken: closed, never a number nobody chose
  if (!isObj(saved) || typeof saved.on !== "boolean" || !int(saved.per_day, 0, PLAIN_MAX)) return { on: false, per_day: 0 };
  return { on: saved.on, per_day: saved.per_day };
}
// keys / keys_today: how many library keys it asked for (gh.js libkeyPlain counts them in the row itself).
// The ones that are off come first: they are never seen again, and must stay in reach. code: 12 hex.
async function listPlain(db, dayStart, day, code = "") {
  const n = await db.prepare("SELECT COUNT(*) AS total, COALESCE(SUM(revoked), 0) AS off, COALESCE(SUM(created >= ?1), 0) AS today "
    + "FROM attest_keys WHERE env = 'android_plain'").bind(dayStart).first();
  const r = await db.prepare("SELECT key_id AS id, created, last_seen, revoked, counter, public_key "
    + "FROM attest_keys WHERE env = 'android_plain' AND substr(key_id, 1, ?2) = ?3 ORDER BY revoked DESC, last_seen DESC, key_id LIMIT ?1").bind(PLAIN_LIST, code.length, code).all();
  return { total: Number(n && n.total) || 0, off: Number(n && n.off) || 0, today: Number(n && n.today) || 0,
    devices: ((r && r.results) || []).map((x) => ({ id: String(x.id), created: Number(x.created), last_seen: Number(x.last_seen), off: Number(x.revoked) === 1,
      keys: Number(x.counter) || 0, keys_today: String(x.public_key).startsWith(`${day}:`) ? Number(String(x.public_key).slice(11)) || 0 : 0 })) };
}
async function setPlainOff(db, id, off, by, now = Date.now()) {
  const row = await db.prepare("SELECT revoked FROM attest_keys WHERE key_id = ?1 AND env = 'android_plain'").bind(id).first();
  if (!row) return { missing: true };
  // on again = seen now: unused for 90 days it would be deleted at once (gh.js purgeOld) and come back as a new one
  const write = db.prepare("UPDATE attest_keys SET revoked = ?2, last_seen = CASE WHEN ?2 = 0 THEN ?3 ELSE last_seen END "
    + "WHERE key_id = ?1 AND env = 'android_plain' AND revoked <> ?2").bind(id, off ? 1 : 0, Math.floor(now / 1000));
  const audit = db.prepare("INSERT INTO audit (at, by, key, old, new) SELECT ?1, ?2, ?3, ?4, ?5 WHERE changes() > 0")
    .bind(new Date(now).toISOString(), by, `plain:${id}`, JSON.stringify({ off: !off }), JSON.stringify({ off }));
  const res = await db.batch([write, audit]);
  return { changed: changesOf(res && res[0]) > 0 };
}

// ---------------------------------------------------------------- D1: settings + audit
const settingsCache = new WeakMap();  // db -> {at, values}

// -> {key: value}; the object carries .unavailable = true when D1 could not be read (not a
// missing table: that just means nothing was saved yet) and no earlier read is kept
async function readSettings(db, now = Date.now(), fresh = false) {
  if (!db) return {};
  const kept = settingsCache.get(db);
  if (!fresh && kept && now - kept.at < SETTINGS_TTL_MS) return kept.values;
  const values = {};
  try {
    const r = await db.prepare("SELECT key, value FROM settings").bind().all();
    for (const row of (r && r.results) || []) {
      if (!SETTING_KEYS.includes(row.key)) continue;
      try { values[row.key] = JSON.parse(row.value); } catch (_) {
        if (row.key === "plain_devices") values[row.key] = false;  // broken = closed (plainSettings), not "nothing saved"
      }
    }
  } catch (e) {
    if (/no such table/i.test(String((e && e.message) || ""))) return {};  // the owner has not run the SQL
    if (kept && !fresh) return kept.values;  // a fresh read (the back office) says it failed
    return Object.defineProperty({}, "unavailable", { value: true });
  }
  settingsCache.set(db, { at: now, values });
  return values;
}

// {key: updated_at} (the expected-version check of a PUT)
async function settingVersions(db) {
  const r = await db.prepare("SELECT key, updated_at FROM settings").bind().all();
  const out = {};
  for (const row of (r && r.results) || []) out[row.key] = row.updated_at;
  return out;
}
function forgetSettings(db) { if (db) settingsCache.delete(db); }

// the /api/policy answer: exactly {min_app} until the owner saves something (no change for
// anyone), else min_app (old apps: the lower of the two, or their own when ?os= is known) plus
// the saved keys
// ---------------------------------------------------------------- grants (per machine unlocks)
// The machine code is the app's own random config machine_code (NOT the usage-stats install id:
// a grant must never join to the usage rows). It arrives in the X-Machine-Code request header
// (never in a URL), is only bound into the grants SELECT, and is never logged or echoed.
// "8-4-4-4-12" or 32 hex, any case -> 32 lower-case hex, else null
function normalizeMachineCode(v) {
  const x = String(v === undefined || v === null ? "" : v).trim().toLowerCase().replace(/-/g, "");
  return MACHINE_CODE.test(x) ? x : null;
}
const plain = (v, max) => typeof v === "string" && v.length <= max && !/[<>\u0000-\u001f]/.test(v);

// {label, features, games, until?, note?, bind?} -> {ok, value} | {ok: false, message}.
// knownGames: the games.json ids (null = list unavailable: the id pattern only)
function validateGrant(v, knownGames = null) {
  const bad = (message) => ({ ok: false, message });
  if (!isObj(v)) return bad("grant must be an object");
  for (const k of Object.keys(v)) if (!["label", "features", "games", "until", "note", "bind"].includes(k)) return bad(`unknown field ${k}`);
  const label = typeof v.label === "string" ? v.label.trim() : "";
  if (!label || !plain(label, LABEL_MAX)) return bad(`label: plain text, 1-${LABEL_MAX} characters`);
  const features = Array.isArray(v.features) ? v.features : [];
  const games = Array.isArray(v.games) ? v.games : [];
  if ((v.features !== undefined && !Array.isArray(v.features)) || features.some((f) => !FLAGS.includes(f) && !GRANT_EXTRAS.includes(f))) return bad("unknown feature");
  if ((v.games !== undefined && !Array.isArray(v.games)) || games.length > 50
      || games.some((g) => typeof g !== "string" || !GAME.test(g) || (knownGames && !knownGames.includes(g)))) return bad("unknown game");
  if (v.bind !== undefined && typeof v.bind !== "boolean") return bad("bind: true / false");
  const out = { label, features: [...FLAGS, ...GRANT_EXTRAS].filter((f) => features.includes(f)), games: [...new Set(games)].sort(),
    bind: v.bind !== false };  // bound to the first machine that uses it, unless said otherwise
  if (v.until !== undefined && v.until !== null && v.until !== "") {
    if (typeof v.until !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v.until) || Number.isNaN(Date.parse(v.until))) return bad("until: YYYY-MM-DD");
    out.until = v.until;
  }
  if (v.note !== undefined && v.note !== null && v.note !== "") {
    if (!plain(v.note, NOTE_MAX)) return bad(`note: plain text, <= ${NOTE_MAX} characters`);
    out.note = v.note;
  }
  return { ok: true, value: out };
}

// a grant until YYYY-MM-DD lasts through that day (Thai time)
function grantActive(g, now = Date.now()) {
  if (!g) return false;
  if (!g.until) return true;
  return Date.parse(`${g.until}T00:00:00+07:00`) + 24 * 3600 * 1000 > now;
}
// the grant puts its machine in a rollout's "grants" audience (ได้เวอร์ชันใหม่ก่อน)
const grantEarly = (g, now = Date.now()) => !!g && Array.isArray(g.features) && g.features.includes("early") && grantActive(g, now);

const parseList = (x) => { try { const v = JSON.parse(x); return Array.isArray(v) ? v : []; } catch (_) { return []; } };
const GRANT_COLS = "label, features, games, until, note, bind, device, updated_at";
const rowToGrant = (row) => ({ label: row.label, features: parseList(row.features), games: parseList(row.games),
  until: row.until || null, note: row.note || null, bind: row.bind !== 0 && row.bind !== false, device: row.device || null,
  updated_at: row.updated_at });

// {grant, error}: error = D1 could not be read; a missing grants table = no grants
async function readGrant(db, code) {
  if (!db || !code) return { grant: null, error: false };
  try {
    const r = await db.prepare(`SELECT ${GRANT_COLS} FROM grants WHERE machine_code = ?1`).bind(code).all();
    const row = r && r.results && r.results[0];
    return { grant: row ? rowToGrant(row) : null, error: false };
  } catch (e) {
    if (/no such table/i.test(String((e && e.message) || ""))) return { grant: null, error: false };
    return { grant: null, error: true };
  }
}

// some default is not open (else nobody needs a lookup: everything is open for everyone)
// withSaid: also the features closed by default (FEATURE_DEFAULTS: "story") -- only /api/policy
// asks for those (a 1.8.1 app's grant); the games list / libkey never need a lookup for them
function anyRestricted(s, withSaid = false) {
  const r = resolveAccess(s, null);
  const feats = Object.keys(r.features).filter((f) => withSaid || !ALWAYS_SAID.includes(f) || r.features[f] !== featureDefault(f)
    || ((s && s.feature_defaults) || {})[f] !== undefined);
  return feats.length > 0 || Object.keys(r.games).length > 0;
}

// defaults + an active grant -> the items that are NOT open for this machine:
// {features: {name: locked|hidden}, games: {id: locked|hidden}}. Kill switches (flags) are not
// part of this: they stay in the answer's flags and win in the app over everything.
// device: the libkey device hash when known -- a grant bound to another device does not apply
function resolveAccess(s, grant, now = Date.now(), device = undefined) {
  let g = grantActive(grant, now) ? grant : null;
  if (g && device !== undefined && g.bind && g.device && g.device !== device) g = null;
  const features = {}, games = {};
  const fd = (s && s.feature_defaults) || {}, gd = (s && s.game_defaults) || {};
  for (const f of FLAGS) {
    const a = ACCESS.includes(fd[f]) ? fd[f] : featureDefault(f);
    if (a !== "open" && !(g && g.features.includes(f))) features[f] = a;
  }
  for (const [id, a] of Object.entries(gd)) {
    if (GAME.test(id) && (a === "locked" || a === "hidden") && !(g && g.games.includes(id))) games[id] = a;
  }
  return { features, games };
}
const gameAccess = (resolved, id) => (resolved && resolved.games[id]) || "open";

async function listGrants(db) {
  const r = await db.prepare(`SELECT machine_code, ${GRANT_COLS}, updated_by FROM grants ORDER BY label`).bind().all();
  return ((r && r.results) || []).map((row) => ({ machine_code: row.machine_code, ...rowToGrant(row), updated_by: row.updated_by }));
}

// The device a bound grant is tied to: SHA-256("grant-device|" + the device public key), its own
// hash -- never the libkey log's did (sha256(pub)), so a named grant cannot be joined to that log.
async function grantDeviceHash(pubBytes) {
  const pre = new TextEncoder().encode("grant-device|");
  const buf = new Uint8Array(pre.length + pubBytes.length);
  buf.set(pre, 0);
  buf.set(pubBytes, pre.length);
  const d = new Uint8Array(await crypto.subtle.digest("SHA-256", buf));
  return Array.from(d, (b) => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}

// Ties a bound grant to device (grantDeviceHash) on first use: conditional on no device yet, so
// of two machines racing only one wins. -> true when this device holds it (now or already).
async function claimGrantDevice(db, code, device) {
  const r = await db.prepare("UPDATE grants SET device = ?2 WHERE machine_code = ?1 AND bind = 1 AND device IS NULL").bind(code, device).run();
  if (changesOf(r) > 0) return true;
  const { grant } = await readGrant(db, code);  // lost the race (or bound before): who holds it?
  return !!grant && grant.device === device;
}

// moves a grant to a new machine code (a leaked code, a new PC): the new row gets the same
// unlocks and no bound device; both codes audited. Atomic like writeGrant.
async function moveGrant(db, from, to, by, now = Date.now(), expect = undefined) {
  const at = new Date(now).toISOString();
  const cur = await db.prepare(`SELECT ${GRANT_COLS} FROM grants WHERE machine_code = ?1`).bind(from).all();
  const row = cur && cur.results && cur.results[0];
  if (!row) return { changed: false, missing: true };
  if (expect !== undefined && row.updated_at !== expect) return { changed: false, conflict: true };
  const copy = db.prepare("INSERT INTO grants (machine_code, label, features, games, until, note, bind, device, updated_at, updated_by) "
    + "SELECT ?2, label, features, games, until, note, bind, NULL, ?3, ?4 FROM grants WHERE machine_code = ?1 AND updated_at IS ?5 "
    + "AND NOT EXISTS (SELECT 1 FROM grants WHERE machine_code = ?2)").bind(from, to, at, by, row.updated_at);
  const drop = db.prepare("DELETE FROM grants WHERE machine_code = ?1 AND updated_at IS ?2 AND EXISTS (SELECT 1 FROM grants WHERE machine_code = ?3)")
    .bind(from, row.updated_at, to);
  const value = JSON.stringify({ label: row.label, features: parseList(row.features), games: parseList(row.games),
    ...(row.until ? { until: row.until } : {}), ...(row.note ? { note: row.note } : {}), bind: row.bind !== 0 });
  const audit1 = db.prepare("INSERT INTO audit (at, by, key, old, new) SELECT ?1, ?2, ?3, ?4, ?5 WHERE NOT EXISTS (SELECT 1 FROM grants WHERE machine_code = ?6)")
    .bind(at, by, `grant:${from}`, value, null, from);
  const audit2 = db.prepare("INSERT INTO audit (at, by, key, old, new) SELECT ?1, ?2, ?3, ?4, ?5 WHERE NOT EXISTS (SELECT 1 FROM grants WHERE machine_code = ?6)")
    .bind(at, by, `grant:${to}`, null, value, from);
  const res = typeof db.batch === "function" ? await db.batch([copy, drop, audit1, audit2])
    : [await copy.run(), await drop.run(), await audit1.run(), await audit2.run()];
  if (!(changesOf(res[0]) > 0)) return { changed: false, conflict: true };
  return { changed: true, updated_at: at };
}

// the grant for code set to value (null = removed; {unbind: true} = forget the bound device),
// atomically like writeSetting; audited under the key "grant:<code>" (old / new as JSON, the
// label included) so it can be reverted
async function writeGrant(db, code, value, by, now = Date.now(), expect = undefined) {
  const at = new Date(now).toISOString();
  const cur = await db.prepare(`SELECT ${GRANT_COLS} FROM grants WHERE machine_code = ?1`).bind(code).all();
  const row = cur && cur.results && cur.results[0];
  if (expect !== undefined && (row ? row.updated_at : null) !== expect) return { changed: false, conflict: true };
  const asJson = (r) => (r ? JSON.stringify({ label: r.label, features: parseList(r.features), games: parseList(r.games),
    ...(r.until ? { until: r.until } : {}), ...(r.note ? { note: r.note } : {}), bind: r.bind !== 0 }) : null);
  const old = asJson(row);
  const unbind = value && value.unbind === true;
  if (unbind && (!row || !row.device)) return { changed: false };
  const neu = unbind ? old : value === null ? null : JSON.stringify(value);
  if (!unbind && old === neu) return { changed: false };
  const prev = row ? row.updated_at : null;
  let write;
  if (unbind) {
    write = db.prepare("UPDATE grants SET device = NULL, updated_at = ?2, updated_by = ?3 WHERE machine_code = ?1 AND updated_at IS ?4")
      .bind(code, at, by, prev);
  } else if (value === null) {
    write = db.prepare("DELETE FROM grants WHERE machine_code = ?1 AND updated_at IS ?2").bind(code, prev);
  } else {
    const cols = [JSON.stringify(value.features), JSON.stringify(value.games), value.until || null, value.note || null, value.bind ? 1 : 0];
    write = row
      ? db.prepare("UPDATE grants SET label = ?2, features = ?3, games = ?4, until = ?5, note = ?6, bind = ?7, "
        + "device = CASE WHEN ?7 = 1 THEN device ELSE NULL END, updated_at = ?8, updated_by = ?9 "
        + "WHERE machine_code = ?1 AND updated_at IS ?10").bind(code, value.label, ...cols, at, by, prev)
      : db.prepare("INSERT INTO grants (machine_code, label, features, games, until, note, bind, device, updated_at, updated_by) "
        + "SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, NULL, ?8, ?9 WHERE NOT EXISTS (SELECT 1 FROM grants WHERE machine_code = ?1)")
        .bind(code, value.label, ...cols, at, by);
  }
  const audit = db.prepare("INSERT INTO audit (at, by, key, old, new) SELECT ?1, ?2, ?3, ?4, ?5 WHERE changes() > 0")
    .bind(at, by, `grant:${code}`, unbind ? "(bound)" : old, unbind ? "(unbound)" : neu);
  let res;
  if (typeof db.batch === "function") res = await db.batch([write, audit]);
  else {
    res = [await write.run()];
    if (changesOf(res[0]) > 0) res.push(await audit.run());
  }
  if (!(changesOf(res && res[0]) > 0)) return { changed: false, conflict: true };
  return { changed: true, updated_at: value === null ? null : at };
}

// personal: the request carried a machine code (1.8+ apps): the features closed by default
// (ALWAYS_SAID, "story") are named for it, "open" included. Without one (older apps, or no
// database to look a grant up in) they are left out: those answers stay exactly as before.
function policyBody(fallbackMin, s, os = "", now = Date.now(), resolved = null, personal = false) {
  // per OS the higher of the saved minimum and the env one (MIN_APP_VERSION / DEFAULT_MIN_APP):
  // a minimum can come from either place and the stricter wins
  const win = higherVersion(s.min_app_win, fallbackMin), mac = higherVersion(s.min_app_mac, fallbackMin);
  // Linux has its own: released Linux apps read min_app_win before min_app, so it is left out for them
  const linux = higherVersion(s.min_app_linux, fallbackMin);
  const out = { min_app: os === "mac" ? mac : os === "win" ? win : os === "linux" ? linux : lowerVersion(win, mac) };
  if (s.unavailable) {
    // D1 trouble: say so -- new apps keep their cached switches / notice (old apps read only min_app)
    out.settings_unavailable = true;
    return out;
  }
  if (s.min_app_win && os !== "linux") out.min_app_win = win;
  if (s.min_app_mac) out.min_app_mac = mac;
  if (s.min_app_linux) out.min_app_linux = linux;
  // the phone apps have version numbers of their own: the env minimum is the PC program's, never theirs
  if (s.min_app_android) out.min_app_android = s.min_app_android;
  if (s.min_app_ios) out.min_app_ios = s.min_app_ios;
  if (s.min_app_play_android) out.min_app_play_android = s.min_app_play_android;
  if (s.flags && Object.keys(s.flags).length) out.flags = s.flags;
  if (s.notice && noticeActive(s.notice, now)) out.notice = s.notice;
  if (s.games_override && Object.keys(s.games_override).length) out.games_override = s.games_override;
  // per install access (resolveAccess): only what is not open, only when something is not
  const r = resolved || resolveAccess(s, null);
  const feats = { ...r.features };
  for (const f of ALWAYS_SAID) {
    if (personal) { if (!feats[f]) feats[f] = "open"; }  // (1.8.1 apps read "open" for these)
    else if (feats[f] === featureDefault(f) && ((s && s.feature_defaults) || {})[f] === undefined) delete feats[f];
  }
  if (Object.keys(feats).length) out.features = feats;
  if (r && Object.keys(r.games).length) out.games_access = r.games;
  return out;
}

// expect: undefined = no check; null = the key must have no row; a string = its updated_at must
// still be that (someone else saved meanwhile -> {conflict: true}, nothing written)
const changesOf = (r) => Number((r && r.meta && r.meta.changes) ?? (r && r.changes) ?? 0);

async function writeSetting(db, key, value, by, now = Date.now(), expect = undefined) {
  const at = new Date(now).toISOString();
  const cur = await db.prepare("SELECT value, updated_at FROM settings WHERE key = ?1").bind(key).all();
  const row = cur && cur.results && cur.results[0];
  const old = row ? row.value : null;
  if (expect !== undefined && (row ? row.updated_at : null) !== expect) return { changed: false, conflict: true };
  const neu = value === null ? null : JSON.stringify(value);
  if (old === neu) return { changed: false };
  // atomic: the write only applies while the row is still exactly what was read above (its
  // updated_at, or no row at all), and the audit row only when the write changed something --
  // a save from elsewhere in between leaves both untouched (-> conflict)
  const prev = row ? row.updated_at : null;
  let write;
  if (!row) {
    write = db.prepare("INSERT INTO settings (key, value, updated_at, updated_by) SELECT ?1, ?2, ?3, ?4 "
      + "WHERE NOT EXISTS (SELECT 1 FROM settings WHERE key = ?1)").bind(key, neu, at, by);
  } else if (neu === null) {
    write = db.prepare("DELETE FROM settings WHERE key = ?1 AND updated_at IS ?2").bind(key, prev);
  } else {
    write = db.prepare("UPDATE settings SET value = ?2, updated_at = ?3, updated_by = ?4 WHERE key = ?1 AND updated_at IS ?5")
      .bind(key, neu, at, by, prev);
  }
  const audit = db.prepare("INSERT INTO audit (at, by, key, old, new) SELECT ?1, ?2, ?3, ?4, ?5 WHERE changes() > 0")
    .bind(at, by, key, old, neu);
  let res;
  if (typeof db.batch === "function") res = await db.batch([write, audit]);  // D1: one transaction
  else {
    res = [await write.run()];
    if (changesOf(res[0]) > 0) res.push(await audit.run());
  }
  forgetSettings(db);
  if (!(changesOf(res && res[0]) > 0)) return { changed: false, conflict: true };
  return { changed: true, updated_at: neu === null ? null : at };
}

module.exports = {
  PLATFORMS, GRANT_EXTRAS, releaseAssets, validateRollout, rolloutBucket, rolloutLive, rolloutOffer, appReleases, grantEarly,
  ACCESS, normalizeMachineCode, validateGrant, grantActive, readGrant, resolveAccess, gameAccess, listGrants, writeGrant,
  anyRestricted, FEATURE_DEFAULTS, grantDeviceHash, claimGrantDevice, moveGrant,
  FLAGS, SETTING_KEYS, APP_REPO, cmpVersion, lowerVersion, higherVersion, settingVersions, UNTIL_RE, verifyAccess, adminEmails, linkOk, validNotice,
  plainSettings, listPlain, setPlainOff, PLAIN_ID, changesOf, noticeActive, validateSetting, readSettings, forgetSettings, policyBody, writeSetting,
  winReleaseExists, macLatestVersion, linuxLatestVersion, androidLatestVersion, latestWinVersion, _certsCache: certsCache,
};
