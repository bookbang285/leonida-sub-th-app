// The back office's phone app page (GET /api/admin/mobile): totals only, never a device id.
//   Android with the libraries on the phone (0.5.1 on): D1, like iPhone / iPad (env "android"), and
//   attest_fails: registrations refused, per day and reason.
//   Android before that: the match server's GET /stats (server/guard/stats.py), env MATCH_STATS_KEY
//   (take the key away when that server is closed).
//   iPhone / iPad: D1 attest_keys (App Attest keys; "production" = the installed app, a build
//   run from Xcode is "development") and libkey_log (which game libraries were asked for).
// One half failing never hides the other: it comes back as {error: "<why>"}.
"use strict";

const STATS_URL = "https://match.whatsubth.com/stats";
const TIMEOUT_MS = 8000;
const DAYS = 30;
const DAY_MS = 24 * 60 * 60 * 1000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const GAME = /^[a-z0-9]{1,24}$/;
const REASON = /^[a-z_]{1,24}$/;

const int = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : 0);
const list = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === "object") : []);

// only the known fields, as counts: whatever else the server may answer is dropped
function cleanAndroid(j) {
  const d = j.devices || {}, f = j.fails || {};
  return {
    as_of: int(j.as_of),
    devices: { total: int(d.total), revoked: int(d.revoked), today: int(d.today), d7: int(d.d7), d30: int(d.d30) },
    days: list(j.days).filter((x) => DAY.test(x.day)).slice(-DAYS)
      .map((x) => ({ day: x.day, devices: int(x.devices), lines: int(x.lines), new: int(x.new), fails: int(x.fails) })),
    games: list(j.games).filter((x) => GAME.test(x.game)).slice(0, 60).map((x) => ({ game: x.game, devices: int(x.devices) })),
    fails: { n: int(f.n), networks: int(f.networks),
      reasons: list(f.reasons).filter((x) => REASON.test(x.reason)).slice(0, 20).map((x) => ({ reason: x.reason, n: int(x.n) })) },
  };
}

async function androidStats(env) {
  const key = String((env && env.MATCH_STATS_KEY) || "").trim();
  if (!key) return { error: "not_configured" };
  try {
    const r = await fetch(STATS_URL, { headers: { "X-Stats-Key": key }, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (r.status === 404) return { error: "refused" };  // wrong key, or a server without /stats
    if (!r.ok) return { error: "unreachable" };
    const j = await r.json();
    return j && typeof j === "object" ? cleanAndroid(j) : { error: "unreachable" };
  } catch (_) {
    return { error: "unreachable" };
  }
}

// envs: which attest_keys rows; app: how the libkey log names it
async function siteStats(db, now, { env, testEnv, app }) {
  if (!db) return { error: "no_database" };
  // UTC days, like the Android half
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  const at = (back) => Math.floor((today - back * DAY_MS) / 1000);
  const iso = (back) => new Date(today - back * DAY_MS).toISOString().slice(0, 10);
  try {
    const t = await db.prepare("SELECT COUNT(*) AS total, COALESCE(SUM(revoked), 0) AS revoked, "
      + "COALESCE(SUM(last_seen >= ?1), 0) AS today, COALESCE(SUM(last_seen >= ?2), 0) AS d7, COALESCE(SUM(last_seen >= ?3), 0) AS d30 "
      + "FROM attest_keys WHERE env = ?4").bind(at(0), at(6), at(DAYS - 1), env).first();
    const dev = testEnv && await db.prepare("SELECT COUNT(*) AS n FROM attest_keys WHERE env = ?1").bind(testEnv).first();
    const born = await db.prepare("SELECT date(created, 'unixepoch') AS day, COUNT(*) AS n FROM attest_keys "
      + "WHERE env = ?2 AND created >= ?1 GROUP BY day").bind(at(DAYS - 1), env).all();
    const by = new Map(list(born && born.results).map((r) => [String(r.day), int(r.n)]));
    // the log may be unreadable or empty: the device counts still stand
    const g = await db.prepare("SELECT game, COUNT(DISTINCT did) AS n FROM libkey_log WHERE app LIKE ?2 AND day >= ?1 "
      + "GROUP BY game ORDER BY n DESC, game LIMIT 60").bind(iso(DAYS - 1), `${app} %`).all().catch(() => null);
    return {
      devices: { total: int(t.total), revoked: int(t.revoked), today: int(t.today), d7: int(t.d7), d30: int(t.d30) },
      test_devices: int(dev && dev.n),
      days: Array.from({ length: DAYS }, (_, i) => iso(DAYS - 1 - i)).map((day) => ({ day, new: by.get(day) || 0 })),
      games: list(g && g.results).filter((r) => GAME.test(r.game)).map((r) => ({ game: r.game, devices: int(r.n) })),
    };
  } catch (_) {
    return { error: "database" };
  }
}

async function siteFails(db, now) {
  if (!db) return [];
  const from = new Date(now - (DAYS - 1) * DAY_MS).toISOString().slice(0, 10);
  const r = await db.prepare("SELECT reason, SUM(n) AS n FROM attest_fails WHERE day >= ?1 GROUP BY reason ORDER BY n DESC, reason LIMIT 20")
    .bind(from).all().catch(() => null);  // table missing
  return list(r && r.results).filter((x) => REASON.test(x.reason)).map((x) => ({ reason: x.reason, n: int(x.n) }));
}

async function mobileStats(env, db, now = Date.now()) {
  const [android, site, fails, ios] = await Promise.all([androidStats(env), siteStats(db, now, { env: "android", app: "android" }),
    siteFails(db, now).catch(() => []), siteStats(db, now, { env: "production", testEnv: "development", app: "ios" })]);
  return { android, android_site: site.error ? site : { ...site, fails }, ios };
}

module.exports = { mobileStats, STATS_URL };
