// Anonymous usage insights (1.8): the strict schema of POST /api/usage-report and the aggregates
// /api/usage shows (spec docs/superpowers/specs/2026-11-29-usage-insights-design.md, fields
// docs/usage-stats.md). The app's serializer is livesub/telemetry.py; tests/test_usage_report.py
// checks that what it produces passes validateReport (fixture tests/proxy/fixtures/usage-report.json).
//
// Only enums, booleans, bounded integers, game ids and library versions pass. Any unknown key,
// wrong type, value out of range or too many entries -> null (the route answers 422). The
// stored object is rebuilt from the validated fields only (never the client's JSON as sent).
"use strict";

const SOURCES = ["ps_remote", "xbox", "capture_app", "obs", "browser", "game_pc", "device", "other"];
const COUNTERS = ["qr_opened", "screentrans_presses", "crashes", "lib_fail", "net_fail", "report_sent"];
const HOTKEY_ACTIONS = ["toggle", "region", "font", "subwin", "readaloud", "screentrans"];
const READ_ALOUD = ["off", "system", "gemini"];
const TONES = ["adult", "mid", "kid"];
const FONT_BUCKETS = ["s", "m", "l", "xl"];
const FIREWALL = ["none", "ok", "fail", "cancel"];
const PLAY_MODES = ["pc", "rp", "obs", "device"];
const WATCH_ON = ["pc", "tv", "phone"];
const FIRSTRUN_PATHS = PLAY_MODES.flatMap((p) => WATCH_ON.map((w) => `${p}_${w}`)).concat(["skip"]);
const CHECKLIST = ["window", "band", "text", "subs"];
const SCREENS = ["<=720p", "1080p", "1440p", "4k+"];
const CPUS = ["<=4", "5-8", "9-16", "17+"];
const OSES = ["win", "mac", "linux"];
const LINE_KINDS = ["hit", "fast", "miss"];

const ID = /^[0-9a-f]{32}$/;
const VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}$/;
const GAME = /^[a-z0-9]{1,24}$/;
const LIB = /^\d{8}\.\d{1,4}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const BODY_MAX = 8192;       // characters of the re-serialised request
const DAYS_MAX = 8;
const GAMES_MAX = 10;
const DAY_MS = 24 * 60 * 60 * 1000;
const TH_OFFSET_MS = 7 * 60 * 60 * 1000;

// a real calendar date (2026-02-30 is not)
const realDay = (v) => { const d = new Date(`${v}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v; };
const thaiDay = (now) => new Date(now + TH_OFFSET_MS).toISOString().slice(0, 10);
const isObj = (x) => x !== null && typeof x === "object" && !Array.isArray(x);
const isInt = (x, lo, hi) => Number.isInteger(x) && x >= lo && x <= hi;
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// {key: [fixed enum list] | "int:lo:hi" | "bool" | fn(value) -> normalised | undefined}
function intSpec(lo, hi) { return (v) => (isInt(v, lo, hi) ? v : undefined); }
function enumSpec(list) { return (v) => (typeof v === "string" && list.includes(v) ? v : undefined); }
const boolSpec = (v) => (typeof v === "boolean" ? v : undefined);
const MIN = intSpec(0, 1440);
const hoursSpec = (v) => (Array.isArray(v) && v.length === 24 && v.every((x) => isInt(x, 0, 60)) ? v.slice() : undefined);
const COUNT = intSpec(0, 100000);

// an object whose keys pass keyOk (at most max of them) and whose values pass valSpec
function mapSpec(keyOk, valSpec, max) {
  return (v) => {
    if (!isObj(v)) return undefined;
    const keys = Object.keys(v);
    if (keys.length > max) return undefined;
    const out = {};
    for (const k of keys) {
      if (!keyOk(k)) return undefined;
      const x = valSpec(v[k]);
      if (x === undefined) return undefined;
      out[k] = x;
    }
    return out;
  };
}

// an object with exactly these optional keys (required ones listed)
function shapeSpec(fields, required = []) {
  return (v) => {
    if (!isObj(v)) return undefined;
    for (const k of Object.keys(v)) if (!own(fields, k)) return undefined;
    for (const k of required) if (!own(v, k)) return undefined;
    const out = {};
    for (const [k, spec] of Object.entries(fields)) {
      if (!own(v, k)) continue;
      const x = spec(v[k]);
      if (x === undefined) return undefined;
      out[k] = x;
    }
    return out;
  };
}

const LAT = intSpec(0, 100000);
const QUALITY = shapeSpec({
  lines: shapeSpec({ hit: intSpec(0, 1e7), fast: intSpec(0, 1e7), miss: intSpec(0, 1e7) }, LINE_KINDS),
  latency_ms: shapeSpec({ p50: LAT, p90: LAT }, ["p50", "p90"]),
  tick_ms_p95: LAT,
  skipped_pct: (v) => (typeof v === "number" && Number.isFinite(v) && v >= 0 && v <= 100 ? v : undefined),
}, ["lines"]);

const DAY_FIELDS = {
  day: (v) => (typeof v === "string" && DAY.test(v) && realDay(v) ? v : undefined),
  minutes_open: MIN,
  minutes_subs: MIN,
  sessions: intSpec(0, 500),
  games: mapSpec((k) => GAME.test(k), MIN, GAMES_MAX),
  lib: mapSpec((k) => GAME.test(k), (v) => (typeof v === "string" && LIB.test(v) ? v : undefined), GAMES_MAX),
  source: mapSpec((k) => SOURCES.includes(k), MIN, SOURCES.length),
  lan_clients_max: intSpec(0, 100),
  // minutes per hour of the day, Thai time: exactly 24 integers 0..60
  hours: hoursSpec,
  hours_open: hoursSpec,
  tv_app: boolSpec,
  subwin_minutes: MIN,
  overlay_minutes: MIN,
  read_aloud: enumSpec(READ_ALOUD),
  tone: enumSpec(TONES),
  font_bucket: enumSpec(FONT_BUCKETS),
  bright_boost: boolSpec,
  hotkey_uses: mapSpec((k) => HOTKEY_ACTIONS.includes(k), COUNT, HOTKEY_ACTIONS.length),
  firstrun_path: enumSpec(FIRSTRUN_PATHS),
  checklist_done: (v) => (Array.isArray(v) && v.length <= CHECKLIST.length
    && v.every((x) => CHECKLIST.includes(x)) && new Set(v).size === v.length ? v.slice() : undefined),
  first_sub_at_s: intSpec(0, 1e8),
  autobox: shapeSpec({ ok: intSpec(0, 10000), fail: intSpec(0, 10000), median_s: intSpec(0, 3600) }, ["ok", "fail"]),
  quality: mapSpec((k) => GAME.test(k), QUALITY, GAMES_MAX),
  screen: enumSpec(SCREENS),
  cpu_threads: enumSpec(CPUS),
  os_ver: intSpec(1, 99),
  ocr_missing: boolSpec,
  firewall_fix: enumSpec(FIREWALL),
};
for (const c of COUNTERS) DAY_FIELDS[c] = COUNT;
const DAY_SPEC = shapeSpec(DAY_FIELDS, ["day", "minutes_open", "minutes_subs", "sessions"]);

// request object -> {i, v, os, days: [validated day objects]} or null
function validateReport(p, now = Date.now()) {
  if (!isObj(p)) return null;
  try {
    if (JSON.stringify(p).length > BODY_MAX) return null;
  } catch (_) {
    return null;
  }
  const keys = Object.keys(p);
  if (keys.length !== 4 || !["i", "v", "os", "days"].every((k) => own(p, k))) return null;
  if (typeof p.i !== "string" || !ID.test(p.i)) return null;
  if (typeof p.v !== "string" || !VERSION.test(p.v)) return null;
  if (!OSES.includes(p.os)) return null;
  if (!Array.isArray(p.days) || p.days.length < 1 || p.days.length > DAYS_MAX) return null;
  const oldest = thaiDay(now - DAYS_MAX * DAY_MS);
  const newest = thaiDay(now + DAY_MS);  // a PC clock a little ahead
  const seen = new Set();
  const days = [];
  for (const d of p.days) {
    const v = DAY_SPEC(d);
    if (v === undefined || seen.has(v.day)) return null;
    if (v.minutes_subs > v.minutes_open + 1) return null;
    seen.add(v.day);
    if (v.day < oldest || v.day > newest) continue;  // out of the window: skipped, not fatal
    if (v.games) for (const g of Object.keys(v.games)) v.games[g] = Math.min(v.games[g], v.minutes_subs);
    days.push(v);
  }
  if (!days.length) return null;
  return { i: p.i, v: p.v, os: p.os, days };
}

// the row stored for one day: the validated day without "day", plus the app version and os
function rowData(rep, d) {
  const { day, ...rest } = d;  // eslint-disable-line no-unused-vars
  return JSON.stringify({ v: rep.v, os: rep.os, ...rest });
}

// ---------------------------------------------------------------- aggregates for /api/usage
// Computed in SQL (D1 = SQLite: json_extract / json_each / window functions), so only small
// grouped results reach the Worker -- never the raw rows. ?1 = the first day of the window.
const pct = (n, d) => (d > 0 ? Math.round((n * 1000) / d) / 10 : 0);
const num = (x) => (Number.isFinite(Number(x)) ? Number(x) : 0);
const r1 = (x) => Math.round(num(x) * 10) / 10;
const J = (path) => `json_extract(data, '$.${path}')`;

// [{v, n}] counts of a discrete value -> its median (null when empty)
function medianOf(rows) {
  const list = rows.filter((r) => r.v !== null && r.v !== undefined).map((r) => ({ v: num(r.v), n: num(r.n) }))
    .sort((a, b) => a.v - b.v);
  const total = list.reduce((a, r) => a + r.n, 0);
  if (!total) return null;
  let run = 0;
  for (const r of list) { run += r.n; if (run * 2 >= total) return r.v; }
  return list[list.length - 1].v;
}

const FEATURE_SQL = {
  lan_clients: `${J("lan_clients_max")} > 0`,
  qr_opened: `${J("qr_opened")} > 0`,
  tv_app: `${J("tv_app")} = 1`,
  subwin: `${J("subwin_minutes")} > 0`,
  overlay: `${J("overlay_minutes")} > 0`,
  read_aloud_system: `${J("read_aloud")} = 'system'`,
  read_aloud_gemini: `${J("read_aloud")} = 'gemini'`,
  bright_boost: `${J("bright_boost")} = 1`,
  screentrans: `${J("screentrans_presses")} > 0`,
  hotkeys: `json_type(data, '$.hotkey_uses') = 'object' AND data LIKE '%"hotkey_uses":{"%'`,
};
const LATEST_KEYS = { tone: "tone", font: "font_bucket", screen: "screen", cpu: "cpu_threads", os: "os" };

const COMPOUND_MAX = 5;  // D1: terms of one compound SELECT (UNION ALL ...)
const LAST_CTE = "WITH last AS (SELECT data, ROW_NUMBER() OVER (PARTITION BY id ORDER BY day DESC) AS rn FROM daily WHERE day >= ?1)";
const LATEST_TERMS = Object.entries(LATEST_KEYS)
  .map(([k, path]) => `SELECT '${k}' AS k, ${J(path)} AS key, COUNT(*) AS n FROM last WHERE rn = 1 AND ${J(path)} IS NOT NULL GROUP BY 2`)
  .concat([`SELECT 'os_ver' AS k, ${J("os")} || '-' || ${J("os_ver")} AS key, COUNT(*) AS n FROM last WHERE rn = 1 AND ${J("os_ver")} IS NOT NULL GROUP BY 2`]);

const SQL = {
  totals: `SELECT COUNT(*) AS n, COUNT(DISTINCT id) AS ids, SUM(${J("minutes_subs")}) AS subs,
    SUM(${J("minutes_open")}) AS open, SUM(${J("crashes")}) AS crashes, SUM(${J("lib_fail")}) AS lib_fail,
    SUM(${J("net_fail")}) AS net_fail, SUM(${J("report_sent")}) AS reports,
    SUM(${J("autobox.ok")}) AS ab_ok, SUM(${J("autobox.fail")}) AS ab_fail,
    COUNT(DISTINCT CASE WHEN ${J("ocr_missing")} = 1 THEN id END) AS ocr_missing,
    ${Object.entries(FEATURE_SQL).map(([k, cond]) => `COUNT(DISTINCT CASE WHEN ${cond} THEN id END) AS f_${k}`).join(",\n    ")}
    FROM daily WHERE day >= ?1`,
  perDay: `SELECT day, COUNT(*) AS installs, SUM(${J("minutes_subs")}) AS subs, SUM(${J("minutes_open")}) AS open
    FROM daily WHERE day >= ?1 GROUP BY day ORDER BY day`,
  maps: `SELECT 'source' AS k, j.key AS key, SUM(j.value) AS n FROM daily, json_each(daily.data, '$.source') j WHERE day >= ?1 GROUP BY j.key
    UNION ALL SELECT 'games', j.key, SUM(j.value) FROM daily, json_each(daily.data, '$.games') j WHERE day >= ?1 GROUP BY j.key
    UNION ALL SELECT 'hotkeys', j.key, SUM(j.value) FROM daily, json_each(daily.data, '$.hotkey_uses') j WHERE day >= ?1 GROUP BY j.key
    UNION ALL SELECT 'firewall', ${J("firewall_fix")}, COUNT(*) FROM daily WHERE day >= ?1 AND ${J("firewall_fix")} IN ('ok', 'fail', 'cancel') GROUP BY 2`,
  // D1 refuses a compound SELECT of more than COMPOUND_MAX terms ("too many terms in compound
  // SELECT"; plain SQLite allows 500, so only the real database showed it): the six "latest"
  // terms go out as two statements.
  latest: `${LAST_CTE}
    ${LATEST_TERMS.slice(0, 3).join("\n    UNION ALL ")}`,
  latest2: `${LAST_CTE}
    ${LATEST_TERMS.slice(3).join("\n    UNION ALL ")}`,
  funnel: `WITH fr AS (SELECT id, MIN(${J("firstrun_path")}) AS path FROM daily WHERE day >= ?1 AND ${J("firstrun_path")} IS NOT NULL GROUP BY id)
    SELECT 'path' AS k, path AS key, COUNT(*) AS n FROM fr GROUP BY path
    UNION ALL SELECT 'step', j.value, COUNT(DISTINCT d.id) FROM daily d JOIN fr ON fr.id = d.id, json_each(d.data, '$.checklist_done') j WHERE d.day >= ?1 GROUP BY j.value
    UNION ALL SELECT 'first_sub', CAST(json_extract(d.data, '$.first_sub_at_s') AS TEXT), COUNT(*) FROM daily d JOIN fr ON fr.id = d.id WHERE d.day >= ?1 AND json_extract(d.data, '$.first_sub_at_s') IS NOT NULL GROUP BY 2
    UNION ALL SELECT 'autobox', CAST(${J("autobox.median_s")} AS TEXT), COUNT(*) FROM daily WHERE day >= ?1 AND ${J("autobox.median_s")} IS NOT NULL GROUP BY 2`,
  // when: hour of day (Thai) x weekday of the summary's date (0 = Sunday in SQLite)
  hours: `SELECT CAST(strftime('%w', day) AS INTEGER) AS w, CAST(j.key AS INTEGER) AS h, SUM(j.value) AS m,
    SUM(CASE WHEN j.value > 0 THEN 1 ELSE 0 END) AS n
    FROM daily, json_each(daily.data, '$.hours') j WHERE day >= ?1 GROUP BY 1, 2`,
  // per game: how many installs had subtitles on for it (any minute) and its minutes
  gameUsers: `SELECT j.key AS game, COUNT(DISTINCT daily.id) AS installs, SUM(j.value) AS minutes
    FROM daily, json_each(daily.data, '$.games') j WHERE day >= ?1 AND j.value > 0 GROUP BY j.key`,
  quality: `SELECT j.key AS game, SUM(json_extract(j.value, '$.lines.hit')) AS hit, SUM(json_extract(j.value, '$.lines.fast')) AS fast,
    SUM(json_extract(j.value, '$.lines.miss')) AS miss, AVG(json_extract(j.value, '$.skipped_pct')) AS skipped
    FROM daily, json_each(daily.data, '$.quality') j WHERE day >= ?1 GROUP BY j.key`,
  qualityDist: `SELECT j.key AS game, 'p50' AS m, json_extract(j.value, '$.latency_ms.p50') AS v, COUNT(*) AS n FROM daily, json_each(daily.data, '$.quality') j WHERE day >= ?1 AND v IS NOT NULL GROUP BY 1, 3
    UNION ALL SELECT j.key, 'p90', json_extract(j.value, '$.latency_ms.p90'), COUNT(*) FROM daily, json_each(daily.data, '$.quality') j WHERE day >= ?1 AND json_extract(j.value, '$.latency_ms.p90') IS NOT NULL GROUP BY 1, 3
    UNION ALL SELECT j.key, 'tick', json_extract(j.value, '$.tick_ms_p95'), COUNT(*) FROM daily, json_each(daily.data, '$.quality') j WHERE day >= ?1 AND json_extract(j.value, '$.tick_ms_p95') IS NOT NULL GROUP BY 1, 3`,
};

// the hours rows -> {hour_minutes[24], hour_installs[24] (average active installs per day in
// that hour), week_minutes[7][24], week_installs[7][24] (average per such weekday)}; rows are
// Monday first. Averages divide by how many of each weekday the window [since .. today] has.
function whenGrid(rows, since, now) {
  const today = thaiDay(now);
  const counts = [0, 0, 0, 0, 0, 0, 0];  // per weekday, Monday = 0
  let nDays = 0;
  for (let d = new Date(`${since}T00:00:00Z`); d.toISOString().slice(0, 10) <= today; d = new Date(d.getTime() + DAY_MS)) {
    counts[(d.getUTCDay() + 6) % 7] += 1;
    nDays += 1;
    if (nDays > 400) break;
  }
  const z = () => Array(24).fill(0);
  const weekM = Array.from({ length: 7 }, z), weekN = Array.from({ length: 7 }, z);
  const hourM = z(), hourN = z();
  for (const r of rows) {
    const w = (num(r.w) + 6) % 7, h = num(r.h);
    if (!(h >= 0 && h < 24)) continue;
    weekM[w][h] += num(r.m);
    weekN[w][h] += num(r.n);
    hourM[h] += num(r.m);
    hourN[h] += num(r.n);
  }
  return {
    hour_minutes: hourM,
    hour_installs: hourN.map((n) => (nDays ? r1(n / nDays) : 0)),
    week_minutes: weekM,
    week_installs: weekN.map((row, w) => row.map((n) => (counts[w] ? r1(n / counts[w]) : 0))),
  };
}

// db (D1 binding), since (first day) -> aggregates over the days >= since
// opts.gap_ms: a pause between statements. D1 limits the work done in any 10 second window
// ("DB is overloaded. Too many resources consumed within a 10 second window", 2026-12-20 with
// ~3.4k installs a week): one at a time is not enough once the 30-day scans got big, so the
// stats endpoint spreads them out.
async function aggregate(db, since, now = Date.now(), opts = {}) {
  const gap = Math.max(0, Number(opts.gap_ms) || 0);
  const q = async (sql) => {
    const r = await db.prepare(sql).bind(since).all();
    return (r && Array.isArray(r.results)) ? r.results : [];
  };
  // one statement at a time (see inTurn in gh.js: parallel full scans overload D1)
  const res = [];
  for (const sql of [SQL.totals, SQL.perDay, SQL.maps, SQL.latest, SQL.latest2, SQL.funnel, SQL.quality, SQL.qualityDist,
    SQL.hours, SQL.gameUsers]) {
    if (gap && res.length) await new Promise((ok) => setTimeout(ok, gap));
    res.push(await q(sql));
  }
  const [[t = {}], perDay, maps, latest1, latest2, funnelRows, quality, dist, hourRows, gameUsers] = res;
  const latest = latest1.concat(latest2);
  const n = num(t.n), ids = num(t.ids);
  const group = (rows, k) => {
    const o = {};
    for (const r of rows) if (r.k === k && r.key !== null && r.key !== undefined) o[String(r.key)] = num(r.n);
    return o;
  };
  const srcMin = group(maps, "source");
  const srcTotal = Object.values(srcMin).reduce((a, b) => a + b, 0);
  const sources = SOURCES.filter((k) => srcMin[k] > 0)
    .map((k) => ({ source: k, minutes: srcMin[k], share: pct(srcMin[k], srcTotal) }))
    .sort((a, b) => b.minutes - a.minutes);
  const features = {};
  for (const k of Object.keys(FEATURE_SQL)) features[k] = pct(num(t[`f_${k}`]), ids);
  const steps = group(funnelRows, "step");
  const paths = group(funnelRows, "path");
  const asCounts = (k) => funnelRows.filter((r) => r.k === k).map((r) => ({ v: num(r.key), n: num(r.n) }));
  const firstSubs = asCounts("first_sub");
  const abOk = num(t.ab_ok), abFail = num(t.ab_fail);
  const distOf = (game, m) => dist.filter((r) => r.game === game && r.m === m);
  const qualityOut = quality.map((g) => {
    const lines = num(g.hit) + num(g.fast) + num(g.miss);
    return {
      game: String(g.game), lines, hit_pct: pct(num(g.hit), lines), fast_pct: pct(num(g.fast), lines), miss_pct: pct(num(g.miss), lines),
      latency_p50: medianOf(distOf(g.game, "p50")), latency_p90: medianOf(distOf(g.game, "p90")),
      tick_ms_p95: medianOf(distOf(g.game, "tick")), skipped_pct: g.skipped === null || g.skipped === undefined ? null : r1(g.skipped),
    };
  }).sort((a, b) => b.lines - a.lines);
  const per100 = (x) => (n ? Math.round((num(x) * 1000) / n) / 10 : 0);
  return {
    since,
    active_installs: ids,
    install_days: n,
    avg_minutes_subs: n ? r1(num(t.subs) / n) : 0,
    avg_minutes_open: n ? r1(num(t.open) / n) : 0,
    days: perDay.map((r) => ({ day: String(r.day), installs: num(r.installs), minutes_subs: num(r.subs), minutes_open: num(r.open) })),
    sources,
    games: group(maps, "games"),
    game_usage: gameUsers.map((r) => ({ game: String(r.game), installs: num(r.installs), minutes: num(r.minutes) }))
      .sort((a, b) => b.installs - a.installs || b.minutes - a.minutes),
    features,
    hotkeys: group(maps, "hotkeys"),
    tone: group(latest, "tone"),
    font: group(latest, "font"),
    funnel: {
      started: Object.values(paths).reduce((a, b) => a + b, 0),
      paths,
      window: steps.window || 0, band: steps.band || 0, subs: steps.subs || 0, text: steps.text || 0,
      first_sub: firstSubs.reduce((a, r) => a + r.n, 0),
      first_sub_median_s: medianOf(firstSubs),
    },
    autobox: { ok: abOk, fail: abFail, ok_pct: pct(abOk, abOk + abFail), median_s: medianOf(asCounts("autobox")) },
    quality: qualityOut,
    problems: {
      crashes_per_100: per100(t.crashes), lib_fail_per_100: per100(t.lib_fail), net_fail_per_100: per100(t.net_fail),
      crashes: num(t.crashes), lib_fail: num(t.lib_fail), net_fail: num(t.net_fail), reports_sent: num(t.reports),
      ocr_missing_installs_pct: pct(num(t.ocr_missing), ids),
      firewall_fix: group(maps, "firewall"),
    },
    screen: group(latest, "screen"),
    os: group(latest, "os"),
    os_ver: group(latest, "os_ver"),
    cpu: group(latest, "cpu"),
    ...whenGrid(hourRows, since, now),
  };
}

module.exports = {
  SOURCES, COUNTERS, HOTKEY_ACTIONS, READ_ALOUD, TONES, FONT_BUCKETS, FIREWALL, FIRSTRUN_PATHS,
  CHECKLIST, SCREENS, CPUS, OSES, LINE_KINDS, BODY_MAX, DAYS_MAX, thaiDay,
  validateReport, rowData, aggregate, SQL, whenGrid,
};
