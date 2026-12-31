"use strict";
// the back office page (site/admin/index.html); served as a file so the CSP needs no inline scripts
const DEMO = new URLSearchParams(location.search).get("demo") === "1";
const FLAG_INFO = {
  screen_translate: ["แปลทั้งจอ", "ปุ่ม/ปุ่มลัดแปลข้อความทุกจุดบนจอ (ส่งข้อความไป Google)"],
  gemini_voice: ["เสียง Gemini", "อ่านออกเสียงด้วย Gemini ของผู้ใช้ — ปิดแล้วอ่านด้วยเสียงของเครื่องแทน"],
  bright_mode: ["อ่านซับบนพื้นสว่าง", "อ่านซ้ำอีกรอบเมื่อพื้นหลังสว่าง (ใช้เครื่องมากขึ้นเล็กน้อย)"],
  lan_web: ["เว็บซับมือถือ / ทีวี", "หน้าเว็บซับในวง Wi-Fi + QR (ปิดแล้วมือถือและทีวีดูไม่ได้)"],
  tv: ["แอปทีวี", "ให้แอปทีวีเชื่อมมาดูซับ (มือถือยังใช้ได้)"],
  auto_band: ["หากรอบซับอัตโนมัติ", "หากรอบซับเองทั้งตอนตั้งค่าและเบื้องหลัง — ปิดแล้วผู้ใช้ลากกรอบเอง"],
  reports: ["ส่งรายงาน", "ปุ่มรายงานประโยคที่แปลหลุดและแจ้งปัญหา"],
  fast_translate: ["แปลเร็ว (Google)", "แปลประโยคที่ไม่มีในคลัง — ปิดแล้วแสดงเฉพาะบรรทัดที่มีในคลัง"],
  ai_translate: ["แปลด้วย AI (key ของผู้ใช้)", "โหมดไม่เลือกเกม: เกลาคำแปลด้วย Gemini / Claude ของผู้ใช้ — ค่าเริ่มต้น ซ่อน: เปิดให้ทุกเครื่องที่ค่าเริ่มต้นของฟีเจอร์ หรือเฉพาะเครื่องในหน้า ผู้ใช้ / สิทธิ์ (แอป 1.9.2 ขึ้นไป); ปิดแล้วใช้แปลเร็วอย่างเดียว"],
  story: ["ดูเนื้อเรื่อง", "ปุ่ม ย้อนดูเนื้อเรื่อง (มือถือ) + หน้าเนื้อเรื่องในวง Wi-Fi — ค่าเริ่มต้น ซ่อน: เปิดให้เฉพาะเครื่องที่ปลดในหน้า ผู้ใช้ / สิทธิ์ (แอป 1.8.1 ขึ้นไป)"],
};
// a feature's default when nothing is saved (the server's FEATURE_DEFAULTS): open unless listed
const FEATURE_DEFAULTS = { story: "hidden", ai_translate: "hidden" };
const defaultOf = (kind, id) => (kind === "feature" && FEATURE_DEFAULTS[id]) || "open";
const GAME_NAMES = { gta6: "GTA VI", uncharted: "Uncharted 4", ff16: "Final Fantasy XVI", rdr2: "Red Dead Redemption 2", ff7r: "Final Fantasy VII Remake", zeldaoot: "Zelda: Ocarina of Time", bg3: "Baldur's Gate 3", gta5: "GTA V", aot3: "Attack on Titan 3", ff7rebirth: "Final Fantasy VII Rebirth", "007fl": "007 First Light", dl2: "Dying Light 2", dltb: "Dying Light: The Beast", zeldabotw: "Zelda: Breath of the Wild", fefw: "FE: Fortune's Weave", fefwja: "FE: Fortune's Weave (ซับญี่ปุ่น)", fe3h: "FE: Three Houses", infamousss: "inFAMOUS Second Son", gow3: "God of War III", witcher3: "The Witcher 3", xenobladex: "Xenoblade Chronicles X", p3r: "Persona 3 Reload", p5r: "Persona 5 Royal", fee: "FE: Engage", itt: "It Takes Two", lastguardian: "The Last Guardian", strangerthanheaven: "Stranger Than Heaven", rdr1: "Red Dead Redemption", pragmata: "PRAGMATA", ds2: "Death Stranding 2", re4: "Resident Evil 4", re9: "Resident Evil Requiem", xenoblade1: "Xenoblade Chronicles 1", xenoblade2: "Xenoblade Chronicles 2", xenoblade3: "Xenoblade Chronicles 3", pokemonza: "Pokémon Legends: Z-A", metaphor: "Metaphor: ReFantazio", lm2hd: "Luigi's Mansion 2 HD", crimsondesert: "Crimson Desert", hogwarts: "Hogwarts Legacy", atomicheart: "Atomic Heart", rage2: "RAGE 2", sh2r: "Silent Hill 2", longdark: "The Long Dark", tekken7: "Tekken 7", dbxv1: "Dragon Ball Xenoverse", ds1: "Death Stranding Director's Cut", bloodborne: "Bloodborne", mhs3: "Monster Hunter Stories 3", yakuza0: "Yakuza 0", codmw4: "CoD: Modern Warfare 4", bf6: "Battlefield 6", untildawn: "Until Dawn", fallout4: "Fallout 4", unicornoverlord: "Unicorn Overlord", villageshade: "Village in the Shade", p5rja: "P5R (ซับญี่ปุ่น)" };
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s === null || s === undefined ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const nf = (n) => (n === null || n === undefined || !Number.isFinite(+n) ? "—" : (+n).toLocaleString("th-TH"));
const vkey = (v) => String(v || "0.0.0").split(".").map(Number);
const vcmp = (a, b) => { const x = vkey(a), y = vkey(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };

// ---------------------------------------------------------------- data (API or demo)
const demo = (() => {
  const today = new Date(Date.UTC(2026, 10, 29));
  const dau = Array.from({ length: 30 }, (_, i) => {
    const d = new Date(today - (29 - i) * 86400000).toISOString().slice(0, 10);
    const total = 200 + i * 7 + ((i * 37) % 50);
    return { day: d, total, win: Math.round(total * 0.88), mac: Math.round(total * 0.12) };
  });
  // demo release files (what GitHub has now: url + sha256 per platform)
  const ghAsset = (id, sha) => ({ url: `https://api.github.com/repos/bookbang285/leonida-sub-th-app/releases/assets/${id}`, sha256: sha.repeat(32) });
  const a181 = { win: ghAsset(20, "a1"), mac: ghAsset(22, "b2") };
  return {
    me: { email: "owner@example.com" },
    settings: { min_app_mac: "1.7.5", flags: { gemini_voice: false }, feature_defaults: { screen_translate: "locked" }, game_defaults: { rdr2: "locked" },
      rollout: { version: "1.8.1", platforms: ["win", "mac"], audience: "percent", percent: 20, paused: false, salt: "5e1a7c0d9b3f2e48",
        assets: { win: { ...a181.win }, mac: { ...a181.mac } } } },
    updated: { min_app_mac: "2026-11-28T15:40:00Z", flags: "2026-11-29T08:12:00Z", rollout: "2026-12-02T10:00:00Z" },
    default_min_app: "1.7.0",
    versions_7d: [{ os: "win", v: "1.8.1", n: 37 }, { os: "win", v: "1.8.0", n: 343 }, { os: "win", v: "1.7.5", n: 150 }, { os: "win", v: "1.7.4", n: 20 },
      { os: "mac", v: "1.8.1", n: 4 }, { os: "mac", v: "1.8.0", n: 37 }, { os: "mac", v: "1.7.5", n: 21 }],
    releases: [
      { version: "1.8.2", prerelease: true, published_at: "2026-12-03T09:00:00Z", win: true, mac: false, assets: { win: ghAsset(30, "a2"), mac: null } },
      { version: "1.8.1", prerelease: true, published_at: "2026-12-01T09:00:00Z", win: true, mac: true, assets: a181 },
      { version: "1.8.0", prerelease: false, published_at: "2026-11-30T09:00:00Z", win: true, mac: true, assets: { win: ghAsset(10, "a0"), mac: ghAsset(12, "b0") } },
      { version: "1.7.5", prerelease: false, published_at: "2026-11-25T09:00:00Z", win: true, mac: false, assets: { win: ghAsset(5, "a9"), mac: null } },
    ],
    stable: { win: "1.8.0", mac: "1.8.0" },
    overview: { when: { week_minutes: Array.from({ length: 7 }, (_, d) => Array.from({ length: 24 }, (_, h) =>
        Math.round((Math.exp(-((h - 21) ** 2) / 8) + 0.3 * Math.exp(-((h - 14) ** 2) / 10)) * (d >= 4 ? 1400 : 1000)))) },
      latest: { win: "1.8.0", mac: "1.8.0" }, reports: { gta6: 12, uncharted: 3, ff16: 2 },
      reports_url: "https://github.com/bookbang285/leonida-sub-th/issues",
      usage: { today: "2026-11-29", dau, unique_7d: 612, unique_30d: 1480 } },
    grants: [
      { machine_code: "3f9c2a7be41d4c0a9b6e0d1f2a3b4c5d", label: "Lung A", features: ["screen_translate"], games: ["rdr2"], until: null, note: "ทดสอบเกมใหม่", bind: true, device: "9e1b77c0d3a24f5e8b6c1d2e3f405162", updated_at: "2026-11-28T10:00:00Z" },
      { machine_code: "a1b2c3d4e5f60718293a4b5c6d7e8f90", label: "Nong B (สตรีมเมอร์)", features: ["gemini_voice", "early"], games: [], until: "2026-12-31", note: null, updated_at: "2026-11-29T09:00:00Z" },
    ],
    games: [
      { id: "gta6", title: "GTA VI", lines: 71951, library_version: "20261128.2", override: {}, aliases: ["จีทีเอ 6", "gta 6"], meta: { aliases: ["จีทีเอ 6", "gta 6"] }, file: { id: "gta6", title: "GTA VI" } },
      { id: "uncharted", title: "Uncharted 4 + The Lost Legacy", lines: 5854, library_version: "20261127.1", override: { new: true } },
      { id: "ff16", title: "Final Fantasy XVI", lines: 6459, library_version: "20261127.3", override: {} },
      { id: "rdr2", title: "Red Dead Redemption 2", lines: 14092, library_version: "20261128.1", override: { hidden: true } },
    ],
    plain: { total: 3, off: 1, today: 1, devices: [["a1b2c3d4e5f60718293a4b5c6d7e8f90", 0, 0, false, 4, 4], ["3f9c2a7be41d4c0a9b6e0d1f2a3b4c5d", 6, 1, false, 0, 2], ["0c77e1b95a2f4d3e8b6c1d2e3f405162", 12, 9, true, 0, 38]]
      .map(([id, born, seen, off, keys_today, keys]) => ({ id, created: Math.floor(Date.now() / 1000) - born * 86400, last_seen: Math.floor(Date.now() / 1000) - seen * 86400, off, keys, keys_today })) },
    mobile: (() => {
      const days = Array.from({ length: 30 }, (_, i) => {
        const n = i < 12 ? 0 : 1 + ((i * 7) % 6);
        return { day: new Date(Date.now() - (29 - i) * 86400000).toISOString().slice(0, 10), devices: n, lines: n * 640 + (n ? (i * 97) % 500 : 0), new: i % 4 === 0 && n ? 2 : 0, fails: 0 };
      });
      return {
        android: { devices: { total: 24, revoked: 0, today: 6, d7: 14, d30: 21 }, days,
          games: [{ game: "gta6", devices: 19 }, { game: "rdr2", devices: 6 }, { game: "zeldaoot", devices: 3 }, { game: "fefw", devices: 2 }],
          fails: { n: 12, networks: 3, reasons: [{ reason: "malformed", n: 9 }, { reason: "boot", n: 3 }] } },
        android_site: { devices: { total: 9, revoked: 0, today: 2, d7: 7, d30: 9 }, test_devices: 0,
          days: days.map((d, i) => ({ day: d.day, new: i > 25 ? 1 + (i % 3) : 0 })),
          games: [{ game: "gta6", devices: 7 }, { game: "bg3", devices: 3 }], fails: [{ reason: "boot", n: 2 }] },
        ios: { devices: { total: 11, revoked: 0, today: 3, d7: 9, d30: 11 }, test_devices: 1,
          days: days.map((d, i) => ({ day: d.day, new: i > 26 ? 2 + (i % 3) : 0 })),
          games: [{ game: "gta6", devices: 8 }, { game: "p5r", devices: 4 }] },
      };
    })(),
    audit: [
      { id: 3, at: "2026-11-29T08:12:00Z", by: "owner@example.com", key: "flags", old: "{}", new: '{"gemini_voice":false}' },
      { id: 2, at: "2026-11-28T15:40:00Z", by: "owner@example.com", key: "min_app_mac", old: null, new: '"1.7.5"' },
      { id: 1, at: "2026-11-28T15:31:00Z", by: "owner@example.com", key: "notice", old: null, new: '{"id":"n20261128","text":"คืนนี้ 22:00 ปิดปรับปรุงเซิร์ฟเวอร์ 10 นาที","level":"info"}' },
    ],
  };
})();
const state = { gameEdit: null, releases: [], stable: {}, roForm: null, grants: [], editing: null, userQuery: "", settings: {}, updated: {}, default_min_app: "1.7.0", versions_7d: [], overview: null, games: [], audit: [] };

const RELOGIN = "เซสชันหมดอายุ — เข้าสู่ระบบใหม่ (โหลดหน้านี้ใหม่)";
// GET answers are kept until the owner presses "โหลดใหม่" or saves something: switching pages
// shows what was already loaded instead of asking the server (and GitHub) again every time
const getCache = new Map();
let fetchedAt = null;
function clearCache() { getCache.clear(); fetchedAt = null; }
async function api(method, what, body) {
  if (DEMO) return demoApi(method, what, body);  // demo answers are local: nothing to keep
  if (method === "GET") {
    if (!getCache.has(what)) {
      const p = apiNow(method, what, body);
      getCache.set(what, p);
      p.then(() => { if (!fetchedAt) fetchedAt = new Date(); }, () => getCache.delete(what));
    }
    return getCache.get(what);
  }
  const r = await apiNow(method, what, body);
  clearCache();  // a write changes what the pages show
  return r;
}
async function apiNow(method, what, body) {
  if (DEMO) return demoApi(method, what, body);
  // writes carry the headers the API requires against CSRF (JSON + X-Admin; same origin)
  const headers = body === undefined ? {} : { "Content-Type": "application/json", "X-Admin": "1" };
  let r;
  try {
    r = await fetch(`/api/admin/${what}`, { method, cache: "no-store", credentials: "same-origin", redirect: "manual",
      headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch (_) {
    throw new Error(RELOGIN);  // Access redirected to its login (another origin): blocked here
  }
  // an expired Access session answers with a redirect to the login page
  if (r.type === "opaqueredirect" || (r.status >= 300 && r.status < 400)) throw new Error(RELOGIN);
  let j = {};
  try { j = await r.json(); } catch (_) {
    if (r.ok) throw new Error(RELOGIN);  // the login page (HTML) instead of JSON
  }
  if (r.status === 403) throw new Error("ต้องเข้าสู่ระบบผ่าน Cloudflare Access ด้วยอีเมลผู้ดูแล");
  if (r.status === 409) throw new Error("มีการเปลี่ยนแปลงจากที่อื่นระหว่างนี้ — โหลดหน้านี้ใหม่แล้วลองอีกครั้ง");
  if (!r.ok) throw new Error(j.message || `HTTP ${r.status}`);
  return j;
}
function demoApi(method, what, body) {
  if (what === "me") return demo.me;
  if (what === "settings" && method === "GET") return { settings: demo.settings, updated: demo.updated, default_min_app: demo.default_min_app, versions_7d: demo.versions_7d };
  if (what === "settings" && method === "PUT" && body.dry_run) {
    // demo: the release list is the overview's latest versions
    const mm = /^min_app_(win|mac|linux|android|ios|play_android)$/.exec(body.key);
    const latest = mm && demo.overview.latest[mm[1]];
    if (latest && body.value !== null && vcmp(body.value, latest) > 0) {
      throw new Error(mm[1] !== "win" ? `${mm[1]}-latest is ${latest}, below ${body.value}` : `no published Windows release app-v${body.value}`);
    }
    return { ok: true, dry_run: true, value: body.value };
  }
  if (what === "releases") return { releases: demo.releases, stable: demo.stable };
  if (what === "settings" && method === "PUT" && body.key === "rollout" && body.value) {
    // demo: the server's checks in short (a published release with the chosen zips, newer than stable)
    const rel = demo.releases.find((r) => r.version === body.value.version);
    if (!rel) throw new Error(`no release app-v${body.value.version}`);
    for (const os of body.value.platforms) {
      if (!rel[os]) throw new Error(`app-v${rel.version} has no ${os === "mac" ? "Mac" : "Windows"} zip with its checksum line`);
      if (vcmp(rel.version, demo.stable[os]) <= 0) throw new Error(`${rel.version} is not newer than ${demo.stable[os]}`);
    }
    const cur = demo.settings.rollout;
    // (like the server: the files are read from GitHub now, never taken from the page)
    const assets = Object.fromEntries(body.value.platforms.map((os) => [os, { ...rel.assets[os] }]));
    body = { ...body, value: { ...body.value, paused: body.value.paused === true, assets,
      salt: cur && cur.version === body.value.version ? cur.salt : Math.random().toString(16).slice(2, 18).padEnd(16, "0") } };
  }
  if (what === "settings" && method === "PUT") {
    if (body.if !== undefined && (demo.updated[body.key] || null) !== body.if) throw new Error("มีการเปลี่ยนแปลงจากที่อื่นระหว่างนี้ — โหลดหน้านี้ใหม่แล้วลองอีกครั้ง");
    demo.updated[body.key] = body.value === null ? null : new Date().toISOString();
    const old = demo.settings[body.key];
    if (body.value === null) delete demo.settings[body.key]; else demo.settings[body.key] = body.value;
    demo.audit.unshift({ id: demo.audit.length + 1, at: new Date().toISOString(), by: demo.me.email, key: body.key,
      old: old === undefined ? null : JSON.stringify(old), new: body.value === null ? null : JSON.stringify(body.value) });
    return { ok: true };
  }
  if (what === "overview") return demo.overview;
  if (what === "mobile") return demo.mobile;
  if (what === "plain" && method === "GET") return demo.plain;
  if (what.startsWith("plain?code=")) return { ...demo.plain, devices: demo.plain.devices.filter((x) => plainCode(x.id) === what.slice(11)) };
  if (what === "plain") {
    const d = demo.plain.devices.find((x) => x.id === body.id);
    if (!d) throw new Error("no such device");
    demo.audit.unshift({ id: demo.audit.length + 1, at: new Date().toISOString(), by: demo.me.email, key: `plain:${d.id}`, old: JSON.stringify({ off: d.off }), new: JSON.stringify({ off: body.off }) });
    d.off = body.off;
    return { ok: true, changed: true };
  }
  if (what === "games") return { games: demo.games };
  if (what === "grants" && method === "GET") return { grants: demo.grants };
  if (what === "grants" && method === "PUT") {
    const i = demo.grants.findIndex((g) => g.machine_code === body.machine_code);
    const cur = i >= 0 ? demo.grants[i] : null;
    if (body.if !== undefined && (cur ? cur.updated_at : null) !== body.if) throw new Error("มีการเปลี่ยนแปลงจากที่อื่นระหว่างนี้ — โหลดหน้านี้ใหม่แล้วลองอีกครั้ง");
    if (body.grant && body.grant.move_to) {
      if (cur) { cur.machine_code = body.grant.move_to; cur.device = null; cur.updated_at = new Date().toISOString(); }
      return { ok: true };
    }
    if (body.grant && body.grant.unbind) { if (cur) { cur.device = null; cur.updated_at = new Date().toISOString(); } return { ok: true }; }
    if (body.grant === null) { if (i >= 0) demo.grants.splice(i, 1); } else {
      const g = { machine_code: body.machine_code, ...body.grant, updated_at: new Date().toISOString() };
      if (i >= 0) demo.grants[i] = g; else demo.grants.push(g);
    }
    demo.audit.unshift({ id: demo.audit.length + 1, at: new Date().toISOString(), by: demo.me.email, key: `grant:${body.machine_code}`,
      old: cur ? JSON.stringify(cur) : null, new: body.grant === null ? null : JSON.stringify(body.grant) });
    return { ok: true };
  }
  if (what === "audit") return { audit: demo.audit };
  if (what === "revert") {
    const e = demo.audit.find((a) => a.id === body.id);
    if (e.key.startsWith("plain:")) return demoApi("PUT", "plain", { id: e.key.slice(6), off: JSON.parse(e.old).off });
    if (e.key.startsWith("grant:")) {
      const id = e.key.slice(6), cur = demo.grants.find((g) => g.machine_code === id);
      return demoApi("PUT", "grants", { machine_code: id, grant: e.old === null ? null : JSON.parse(e.old), if: cur ? cur.updated_at : null });
    }
    return demoApi("PUT", "settings", { key: e.key, value: e.old === null ? null : JSON.parse(e.old) });
  }
  return {};
}
async function loadSettings() {
  const s = await api("GET", "settings");
  state.settings = s.settings || {};
  state.updated = s.updated || {};
  state.default_min_app = s.default_min_app || "1.7.0";
  state.versions_7d = s.versions_7d || [];
  state.unavailable = s.unavailable === true;
  syncUnavailable();
}
// D1 could not be read: say so and let nobody save (the values shown may be stale)
const UNAVAILABLE_TEXT = "อ่านค่าตั้งจากฐานข้อมูลไม่ได้ ตอนนี้อย่าเพิ่งแก้";
function syncUnavailable() {
  const bar = $("#unavailable");
  if (bar) bar.hidden = !state.unavailable;
  document.querySelectorAll("#main [data-act]").forEach((b) => { b.disabled = state.unavailable; });
}
// what a minimum really becomes: the higher of the one typed and the server env one
// (MIN_APP_VERSION / DEFAULT_MIN_APP), with how many installs it blocks
function minConfirm(os, typed) {
  const name = MIN_NAME[os];
  if (PHONES.includes(os)) {  // versions of their own: the server env minimum is not theirs
    const text = typed ? `แอป ${name} ที่ต่ำกว่า ${typed} จะใช้ซับไม่ได้จนกว่าจะอัปเดต`
      + (os === "ios" ? "\nระบบเช็กเวอร์ชันบน TestFlight ให้ไม่ได้ ดูให้แน่ใจว่าทุกคนโหลดรุ่นนี้ได้แล้ว"
      : os === "play_android" ? "\nระบบเช็กรุ่นของแอปนี้ให้ไม่ได้ ดูให้แน่ใจว่าทุกคนโหลดรุ่นนี้ได้แล้ว" : "") : `ไม่บังคับอัปเดตแอป ${name}`;
    return { eff: typed, text, name };
  }
  const env = state.default_min_app;
  const eff = typed && vcmp(typed, env) > 0 ? typed : env;
  let text = `ขั้นต่ำ ${name} ที่ใช้จริงจะเป็น ${eff}\nเครื่อง ${name} ที่ต่ำกว่า ${eff} ใน 7 วันล่าสุด: ${nf(blockedBy(os, eff))} เครื่อง — จะต้องอัปเดตก่อนใช้ซับ`;
  if (typed && vcmp(typed, env) < 0) text += `\n${typed} ต่ำกว่าค่าในเซิร์ฟเวอร์ (MIN_APP_VERSION ${env}) — ค่านั้นยังมีผลอยู่`;
  return { eff, text, name };
}
// the force-update version checked against the published releases before the confirm (the
// server validates it again on save): "" = fine, else why not
async function checkMin(os, v) {
  if (v === null) return "";
  try {
    await api("PUT", "settings", { key: `min_app_${os}`, value: v, dry_run: true });
    return "";
  } catch (e) {
    return `ตั้ง ${v} ไม่ได้: ${e.message}`;
  }
}

async function save(key, value, okText) {
  if (state.unavailable) { toast(UNAVAILABLE_TEXT, true); return false; }
  try {
    // "if": the version this page saw -- a save from elsewhere meanwhile is refused (409)
    await api("PUT", "settings", { key, value, if: state.updated[key] || null });
    await loadSettings();
    toast(okText || "บันทึกแล้ว — แอปจะเห็นภายในการตรวจครั้งถัดไป (ไม่เกิน 6 ชม.)");
    return true;
  } catch (e) {
    toast(`บันทึกไม่ได้: ${e.message}`, true);
    return false;
  }
}

// ---------------------------------------------------------------- ui helpers
function toast(text, bad = false) {
  const t = $("#toast");
  t.textContent = text;
  t.className = bad ? "err" : "";
  t.style.display = "block";
  clearTimeout(toast.t);
  toast.t = setTimeout(() => { t.style.display = "none"; }, 5000);
}
function confirmBox(title, body, yes = "ยืนยัน") {
  return new Promise((resolve) => {
    const d = $("#confirm");
    $("#cTitle").textContent = title;
    $("#cBody").textContent = body;
    $("#cYes").textContent = yes;
    const done = (v) => { d.close(); $("#cYes").onclick = $("#cNo").onclick = null; resolve(v); };
    $("#cYes").onclick = () => done(true);
    $("#cNo").onclick = () => done(false);
    if (typeof d.showModal === "function") d.showModal(); else resolve(window.confirm(`${title}\n${body}`));
  });
}
const demoBadge = () => (DEMO ? `<span class="demo">ข้อมูลตัวอย่าง (demo) — กดได้ แต่ไม่บันทึกจริง</span>` : "");
function bars(items, { label = "เครื่องที่เปิดโปรแกรมต่อวัน", values = false } = {}) {
  if (!items.length) return `<p class="empty">ยังไม่มีข้อมูล</p>`;
  const W = 640, H = 150, B = 20, T = values ? 20 : 6, max = Math.max(1, ...items.map((x) => x.value)), bw = W / items.length;
  let s = `<svg class="vbar" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(label)}">`;
  items.forEach((it, i) => {
    const h = ((H - B - T) * it.value) / max, x = i * bw + 1.5, w = Math.max(1, bw - 3);
    s += `<rect x="${x}" y="${H - B - h}" width="${w}" height="${h}" rx="3" fill="var(--s1)"><title>${esc(it.tip)}</title></rect>`;
    if (values && it.value > 0) s += `<text x="${x + w / 2}" y="${H - B - h - 5}" text-anchor="middle">${nf(it.value)}</text>`;
    if (i % 6 === 0 || i === items.length - 1) s += `<text x="${x + w / 2}" y="${H - 5}" text-anchor="middle">${esc(it.label)}</text>`;
  });
  return `${s}</svg>`;
}
// a minimum comes from the back office or the server env (MIN_APP_VERSION): the higher wins

// ---- phone app page
const MOBILE_ERR = {
  not_configured: "ยังไม่ได้ตั้งกุญแจเชื่อมกับเซิร์ฟเวอร์จับคู่ซับ (MATCH_STATS_KEY)",
  refused: "เซิร์ฟเวอร์จับคู่ซับไม่รับกุญแจ หรือยังเป็นรุ่นที่ไม่มีสถิติ",
  unreachable: "ติดต่อเซิร์ฟเวอร์จับคู่ซับไม่ได้ ลองกดโหลดใหม่อีกครั้ง",
  no_database: "ไม่มีฐานข้อมูล", database: "อ่านฐานข้อมูลไม่ได้ ลองกดโหลดใหม่อีกครั้ง",
};
// RegisterError reasons (server/guard): what the owner can do something about, in words
const FAIL_NAMES = {
  boot: "เครื่องปลดล็อก bootloader หรือระบบไม่ใช่ของแท้", malformed: "อ่านใบรับรองของเครื่องไม่ได้",
  chain: "ใบรับรองของเครื่องตรวจสอบไม่ผ่าน", level: "เครื่องไม่มีที่เก็บกุญแจแบบปลอดภัย", app: "ไม่ใช่แอปที่เราเซ็น", challenge: "รหัสลงทะเบียนหมดอายุ",
  plain_full: "เครื่องที่ยืนยันตัวไม่ได้ เกินจำนวนต่อวัน", key_log: "จดการขอคลังไม่ได้ (เพดานต่อวันไม่ทำงาน)", request: "คำขอไม่ครบ", revoked: "เครื่องหรือใบรับรองถูกระงับ", unknown: "ไม่ได้บันทึกสาเหตุ (ก่อนอัปเดตเซิร์ฟเวอร์)",
};
const dayTick = (d) => `${d.slice(8)}/${d.slice(5, 7)}`;
function mobileTiles(d) {
  const t = (name, n, sub) => `<div class="tile"><span>${name}</span><b>${nf(n)} <small>เครื่อง</small></b><em>${sub}</em></div>`;
  return `<div class="tiles">${t("ใช้วันนี้", d.today, "วันนับตั้งแต่ 07:00 น.")}${t("ใช้ใน 7 วัน", d.d7, "ไม่ซ้ำเครื่อง")}${t("ใช้ใน 30 วัน", d.d30, "ไม่ซ้ำเครื่อง")}${t("ลงทะเบียนทั้งหมด", d.total, d.revoked ? `ระงับแล้ว ${nf(d.revoked)}` : "ตั้งแต่เริ่ม")}</div>`;
}
function countTable(rows, empty) {
  if (!rows.length) return `<p class="empty">${empty}</p>`;
  return `<table><tbody>${rows.map((r) => `<tr><td><b>${esc(r.name)}</b></td><td class="n">${nf(r.n)} ${r.unit}</td></tr>`).join("")}</tbody></table>`;
}
const gameRows = (games) => games.map((g) => ({ name: GAME_NAMES[g.game] || g.game, n: g.devices, unit: "เครื่อง" }));
function androidHtml(a) {
  if (a.error) return `<div class="rowarn" role="alert">${esc(MOBILE_ERR[a.error] || MOBILE_ERR.unreachable)}</div>`;
  const f = a.fails;
  const newN = a.days.slice(-7).reduce((s, d) => s + d.new, 0);
  return `${mobileTiles(a.devices)}
    <div class="grid2">
      <section class="card"><h2>เครื่องที่ใช้ต่อวัน</h2><p class="sub">30 วัน · เครื่องใหม่ใน 7 วัน ${nf(newN)}</p>
        ${bars(a.days.map((d) => ({ value: d.devices, label: dayTick(d.day), tip: `${d.day}: ใช้ ${nf(d.devices)} เครื่อง ใหม่ ${nf(d.new)} เครื่อง` })), { label: "เครื่อง Android ที่ใช้ต่อวัน", values: true })}</section>
      <section class="card"><h2>บรรทัดซับที่ส่งให้ต่อวัน</h2><p class="sub">30 วัน · รวม ${nf(a.days.reduce((s, d) => s + d.lines, 0))} บรรทัด</p>
        ${bars(a.days.map((d) => ({ value: d.lines, label: dayTick(d.day), tip: `${d.day}: ${nf(d.lines)} บรรทัด` })), { label: "บรรทัดซับที่ส่งให้ต่อวัน" })}</section>
      <section class="card"><h2>เกมที่เล่น</h2><p class="sub">จำนวนเครื่องที่เคยเล่นแต่ละเกม</p>${countTable(gameRows(a.games), "ยังไม่มีเครื่องที่เล่น")}</section>
      <section class="card"><h2>ลงทะเบียนไม่สำเร็จ</h2><p class="sub">30 วัน · เครื่องที่ลงทะเบียนไม่ได้จะไม่ได้ซับจากคลัง</p>
        ${f.n ? `<p class="note"><b>${nf(f.n)} ครั้ง</b> จาก ${nf(f.networks)} เครือข่าย (เครื่องเดียวลองซ้ำได้หลายครั้ง)</p>${countTable(f.reasons.map((r) => ({ name: FAIL_NAMES[r.reason] || r.reason, n: r.n, unit: "ครั้ง" })), "")}` : `<p class="empty">ไม่มี</p>`}</section>
    </div>`;
}
// phones with the libraries on them: what the site itself knows (iPhone / iPad; Android from 0.5.1)
function siteHtml(i, name) {
  if (i.error) return `<div class="rowarn" role="alert">${esc(MOBILE_ERR[i.error] || MOBILE_ERR.database)}</div>`;
  return `<p class="note">คลังของ ${name} อยู่ในเครื่อง จึงรู้แค่ตอนที่แอปมาขอคลัง ไม่รู้จำนวนบรรทัดหรือเวลาที่เล่น คนที่เล่นต่อโดยไม่ได้ขอคลังใหม่จะไม่ถูกนับ</p>
    ${mobileTiles(i.devices).replaceAll("<span>ใช้", "<span>ขอคลัง")}
    <div class="grid2">
      <section class="card"><h2>เครื่องใหม่ต่อวัน</h2><p class="sub">30 วัน${i.test_devices ? ` · ไม่รวมเครื่องทดสอบจาก Xcode ${nf(i.test_devices)}` : ""}</p>
        ${bars(i.days.map((d) => ({ value: d.new, label: dayTick(d.day), tip: `${d.day}: ใหม่ ${nf(d.new)} เครื่อง` })), { label: `เครื่อง ${name} ใหม่ต่อวัน`, values: true })}</section>
      <section class="card"><h2>เกมที่ขอคลัง</h2><p class="sub">30 วัน</p>${countTable(gameRows(i.games), "ยังไม่มีข้อมูล")}</section>
      ${i.fails ? `<section class="card"><h2>ลงทะเบียนไม่สำเร็จ</h2><p class="sub">30 วัน · เครื่องเดียวลองซ้ำได้หลายครั้ง</p>${countTable(i.fails.map((r) => ({ name: FAIL_NAMES[r.reason] || r.reason, n: r.n, unit: "ครั้ง" })), "ไม่มี")}</section>` : ""}
    </div>`;
}

// devices whose maker put no certificates in (Retroid Pocket 5): let in by themselves, listed here
const PLAIN_DEFAULTS = { on: true, per_day: 100 };
const plainCode = (id) => String(id).slice(0, 12).toUpperCase().replace(/(.{4})(?=.)/g, "$1-");  // as the app shows it
const plainNow = () => {
  const s = state.settings.plain_devices;
  return s === undefined || s === null ? { ...PLAIN_DEFAULTS } : { on: s.on === true, per_day: Number(s.per_day) || 0 };  // saved but broken: closed
};
const unixDay = (s) => new Date((Number(s) + 7 * 3600) * 1000).toISOString().slice(0, 10);
function plainHtml(p, full) {
  const s = plainNow();
  if (!p || p.error) return `<div class="rowarn" role="alert">${esc((p && p.error) || "อ่านรายชื่อเครื่องไม่ได้")}</div>`;
  return `<p class="note">เครื่องที่ผู้ผลิตไม่ได้ใส่กุญแจยืนยันมา (เช่น Retroid Pocket 5) โหลดคลังได้เองโดยไม่ต้องเพิ่มรายชื่อ · ปิดเครื่องไหน เครื่องนั้นขอคลังใหม่ไม่ได้ แต่คลังที่โหลดไปแล้วยังใช้ได้</p>
    <section class="card"><div class="row"><div class="txt"><b>รับเครื่องแบบนี้</b><span>วันนี้เข้ามาใหม่ ${nf(p.today)} จาก ${nf(s.per_day)} เครื่อง${full ? ` · 30 วันนี้โดนกันเพราะเต็ม ${nf(full)} ครั้ง` : ""}</span></div>
        <span class="state">${s.on ? "เปิด" : "ปิด"}</span><button type="button" class="sw" role="switch" aria-checked="${s.on}" aria-label="รับเครื่องที่ยืนยันตัวไม่ได้" data-act="plainon"></button></div>
      <div class="verrow"><label for="plainMax">เครื่องใหม่ต่อวัน</label><input type="text" inputmode="numeric" id="plainMax" value="${esc(s.per_day)}">
        <button type="button" class="btn" data-act="plainmax">บันทึก</button></div>
      ${p.total || state.plainCode ? `<div class="verrow"><label for="plainFind">หาด้วยรหัส</label><input type="text" id="plainFind" maxlength="14" placeholder="A1B2-C3D4-E5F6" autocomplete="off" value="${esc(state.plainCode || "")}">
        <button type="button" class="btn" data-act="plainfind">หา</button>${state.plainCode ? ` <button type="button" class="btn" data-act="plainall">ดูทั้งหมด</button>` : ""}</div>` : ""}
      ${p.devices.length ? `<div class="tblscroll"><table class="stackable"><thead><tr><th>รหัสเครื่อง</th><th>เข้ามาเมื่อ</th><th>ใช้ล่าสุด</th><th>ขอคลังวันนี้ / ทั้งหมด</th><th>ใช้ได้</th></tr></thead><tbody>
      ${p.devices.map((d) => `<tr><td><code>${esc(plainCode(d.id))}</code>${d.off ? ` <span class="pill off">ปิดแล้ว</span>` : ""}</td><td>${esc(unixDay(d.created))}</td><td>${esc(unixDay(d.last_seen))}</td><td>${nf(d.keys_today)} / ${nf(d.keys)}</td>
        <td><button type="button" class="sw" role="switch" aria-checked="${!d.off}" aria-label="เครื่อง ${esc(plainCode(d.id))} ใช้ได้" data-act="plaindev" data-id="${esc(d.id)}"></button></td></tr>`).join("")}</tbody></table></div>
      ${!state.plainCode && p.total > p.devices.length ? `<p class="note">แสดงเครื่องที่ปิดไว้ แล้วตามด้วยเครื่องที่ใช้ล่าสุด รวม ${nf(p.devices.length)} จาก ${nf(p.total)} · เครื่องอื่นหาด้วยรหัส</p>` : ""}` : `<p class="empty">${state.plainCode ? "ไม่พบเครื่องรหัสนี้" : "ยังไม่มีเครื่องแบบนี้"}</p>`}</section>`;
}

// ---- when people use it (weekday x hour, Thai time)
const DAY_TH = ["จันทร์", "อังคาร", "พุธ", "พฤหัสบดี", "ศุกร์", "เสาร์", "อาทิตย์"];
const DAY_SHORT = ["จ.", "อ.", "พ.", "พฤ.", "ศ.", "ส.", "อา."];
// how many weekdays of week[7][24] have any data (a new install base may have one day only)
function dataDays(week) {
  if (!Array.isArray(week) || week.length !== 7) return 0;
  return week.filter((row) => Array.isArray(row) && row.some((x) => (Number(x) || 0) > 0)).length;
}
// week[7][24] (Monday first) -> "20:00–23:00 วันศุกร์–อาทิตย์": the busiest 3 hours and the
// busiest days in a row -- 3 of them, or fewer when fewer days have data ("วันพุธ" for one)
function peakText(week) {
  if (!Array.isArray(week) || week.length !== 7) return "";
  const hours = Array.from({ length: 24 }, (_, h) => week.reduce((a, row) => a + (Number(row[h]) || 0), 0));
  const days = week.map((row) => row.reduce((a, x) => a + (Number(x) || 0), 0));
  if (!hours.some((x) => x > 0)) return "";
  const best = (arr, w) => {
    let at = 0, top = -1;
    for (let i = 0; i < arr.length; i++) {
      let sum = 0;
      for (let k = 0; k < w; k++) sum += arr[(i + k) % arr.length];
      if (sum > top) { top = sum; at = i; }
    }
    return at;
  };
  const dw = Math.max(1, Math.min(3, dataDays(week)));
  const h = best(hours, 3), d = best(days, dw);
  const hh = (x) => `${String(x % 24).padStart(2, "0")}:00`;
  return `${hh(h)}–${hh(h + 3)} วัน${DAY_TH[d]}${dw > 1 ? `–${DAY_TH[(d + dw - 1) % 7]}` : ""}`;
}
// the span the busiest line is about: "7 วัน", or "ข้อมูล 3 วัน" while fewer days have data
function spanText(week) {
  const n = dataDays(week);
  return n >= 7 ? "7 วัน" : `ข้อมูล ${n} วัน`;
}

// ---------------------------------------------------------------- access defaults + grants
const ACCESS_NAMES = { open: "เปิดให้ทุกคน", locked: "ล็อก", hidden: "ซ่อน" };
const EARLY_NAME = "ได้เวอร์ชันใหม่ก่อน";  // grant item "early": a staged rollout's audience "grants"
function accessSelect(kind, id, value, name) {
  const v = value || defaultOf(kind, id);
  return `<select class="acc" data-act="default" data-kind="${kind}" data-id="${esc(id)}" aria-label="ใครใช้ได้: ${esc(name)}">${
    Object.entries(ACCESS_NAMES).map(([k, t]) => `<option value="${k}"${k === v ? " selected" : ""}>${t}</option>`).join("")}</select>`;
}
const pretty = (h) => String(h).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
const normId = (v) => { const x = String(v || "").trim().toLowerCase().replace(/-/g, ""); return /^[0-9a-f]{32}$/.test(x) ? x : null; };
async function loadGrants() {
  try { state.grants = (await api("GET", "grants")).grants || []; } catch (_) { state.grants = state.grants || []; }
}
// installs that lose access when an item leaves "open": the installs seen in 7 days minus
// those with a grant for it (an estimate: the stats count installs, not people)
function losing(kind, id) {
  const all = state.versions_7d.reduce((a, r) => a + r.n, 0);
  const granted = (state.grants || []).filter((g) => (kind === "feature" ? g.features : g.games).includes(id)).length;
  return Math.max(0, all - granted);
}
const MIN_NAME = { win: "Windows", mac: "Mac", linux: "Linux", android: "Android", ios: "iPhone / iPad", play_android: "WhatSub Play (Android)" };
const PHONES = ["android", "ios", "play_android"];
const effMin = (os) => {
  if (PHONES.includes(os)) return state.settings[`min_app_${os}`] || "ไม่บังคับ";
  const s = state.settings[`min_app_${os}`]; return s && vcmp(s, state.default_min_app) > 0 ? s : state.default_min_app; };
const blockedBy = (os, v) => state.versions_7d.filter((r) => r.os === os && vcmp(r.v, v) < 0).reduce((a, r) => a + r.n, 0);

// ---------------------------------------------------------------- staged rollout (ทยอยปล่อย)
const OS_NAME = { win: "Windows", mac: "Mac" };
// installs already running v (usage stats, 7 days): the machines that took the offer
function rolloutCount(v) {
  const out = { win: 0, mac: 0 };
  for (const r of state.versions_7d) if (r.v === v && (r.os === "win" || r.os === "mac")) out[r.os] += r.n;
  return out;
}
// a grant still in force (as admin.js grantActive: until is the last day, Bangkok time)
const grantLive = (g, now = Date.now()) => !g.until || Date.parse(`${g.until}T00:00:00+07:00`) + 24 * 3600 * 1000 > now;
const earlyCount = () => (state.grants || []).filter((g) => (g.features || []).includes("early") && grantLive(g)).length;
// the saved rollout's files vs GitHub's current ones for that release: a re-upload (new asset id /
// checksum) leaves the saved offer pointing at a file the app refuses -> the platforms that differ
function rolloutDrift() {
  const r = state.settings.rollout;
  const rel = r && state.releases.find((x) => x.version === r.version);
  if (!r || !rel || !rel.assets) return [];  // (not in the list: nothing to compare with)
  const same = (a, g) => !!a && !!g && a.url === g.url && String(a.sha256 || "").toLowerCase() === String(g.sha256 || "").toLowerCase();
  return (r.platforms || []).filter((os) => !same((r.assets || {})[os], rel.assets[os]));
}
// [title, body, button] of the confirm for หยุดชั่วคราว / ปล่อยต่อ
function pauseConfirm(r) {
  return r.paused
    ? [`ปล่อย v${r.version} ต่อ?`, `ใครได้: ${whoText(r)}\nเครื่องที่เข้าเกณฑ์เห็นอัปเดตในการตรวจครั้งถัดไป (เปิดแอป / ทุก 6 ชม.)`, "ปล่อยต่อ"]
    : [`หยุดปล่อย v${r.version} ชั่วคราว?`, "ไม่มีเครื่องใหม่ได้รุ่นนี้ เครื่องที่ได้ไปแล้วใช้ต่อได้ (ไม่ถูกถอยกลับ) · กดปล่อยต่อได้ทุกเมื่อ", "หยุดชั่วคราว"];
}
// the body of the start / save confirm (d: the form, cur: the saved rollout or null)
function startConfirmText(d, cur) {
  const other = cur && cur.version !== d.version;
  return `ระบบ: ${d.platforms.map((x) => OS_NAME[x]).join(" + ")}\nใครได้: ${whoText(d)}${
    other ? `\nแทนการปล่อย v${cur.version} (เครื่องที่ได้ไปแล้วไม่ถูกถอยกลับ)` : ""}${
    other && cur.paused ? `\nv${cur.version} หยุดชั่วคราวอยู่ — v${d.version} จะเริ่มปล่อยทันที (ไม่ได้หยุดไว้)` : ""}${
    d.audience === "percent" && cur && cur.version === d.version && cur.audience === "percent" && d.percent < cur.percent ? "\nลดเปอร์เซ็นต์: เครื่องที่ได้ไปแล้วยังใช้ต่อ เครื่องที่ยังไม่ได้บางส่วนจะไม่ได้" : ""}`;
}
async function loadReleases() {
  const r = await api("GET", "releases");
  state.releases = r.releases || [];
  state.stable = r.stable || {};
}
// versions worth offering: newer than what everyone gets on at least one platform it has a zip for
const candidates = () => state.releases.filter((r) => ["win", "mac"].some((os) => r[os] && (!state.stable[os] || vcmp(r.version, state.stable[os]) > 0)));
function rolloutDraft() {
  if (state.roForm) return state.roForm;
  const r = state.settings.rollout;
  if (r) return { version: r.version, platforms: [...r.platforms], audience: r.audience, percent: r.percent || 10 };
  const c = candidates()[0];
  return { version: c ? c.version : "", platforms: c ? ["win", "mac"].filter((os) => c[os]) : [], audience: "grants", percent: 10 };
}
const whoText = (r) => (r.audience === "grants" ? `เครื่องในรายชื่อ early (${nf(earlyCount())} เครื่อง)`
  : `${r.percent}% ของเครื่องที่ใช้แอป 1.8 ขึ้นไป`);
async function saveRollout(v) {
  const value = { version: v.version, platforms: v.platforms, audience: v.audience, percent: v.percent, paused: v.paused === true };
  const ok = await save("rollout", value, v.paused ? "หยุดชั่วคราวแล้ว — ไม่มีเครื่องใหม่ได้รุ่นนี้ (เครื่องที่ได้ไปแล้วไม่ถูกถอยกลับ)"
    : "บันทึกแล้ว — เครื่องที่เข้าเกณฑ์เห็นอัปเดตในการตรวจครั้งถัดไป (เปิดแอป / ทุก 6 ชม.)");
  if (ok) state.roForm = null;
  return ok;
}
async function setPaused(paused) {
  const r = state.settings.rollout;
  return r ? saveRollout({ ...r, paused }) : false;
}
function finishText(v) {
  const rel = state.releases.find((r) => r.version === v);
  if (rel && !rel.prerelease) return `v${v} เป็นเวอร์ชันปกติแล้ว (ทุกคนได้ผ่านการอัปเดตปกติ) — ล้างการทยอยปล่อยได้เลย`;
  return `ทำตามนี้ก่อน:\n1) ที่ root ของ repo หลัก รัน\n   py tools/release.py promote --version ${v}\n   (เปลี่ยน prerelease เป็นเวอร์ชันปกติ + ย้าย mac-latest — ถามยืนยันด้วยการพิมพ์เวอร์ชัน)\n2) แล้วกลับมากด ล้างการทยอยปล่อย\nถ้าล้างก่อน promote: เครื่องที่ยังไม่ได้จะไม่ได้ v${v} จนกว่าจะ promote (ไม่มีใครถูกถอยกลับ)`;
}

// ---------------------------------------------------------------- pages
const pages = {
  async overview() {
    const [o] = await Promise.all([api("GET", "overview"), loadSettings()]);
    state.overview = o;
    const u = o.usage || {}, dau = u.dau || [], today = dau.length ? dau[dau.length - 1].total : null;
    const n = state.settings.notice;
    const rep = Object.entries(o.reports || {}).sort((a, b) => b[1] - a[1]);
    const warn = (o.warnings || []).map((w) => `<p class="note err">ขั้นต่ำ ${MIN_NAME[w.os]} ที่บันทึกไว้ (${esc(w.saved)}) ต่ำกว่าค่าในเซิร์ฟเวอร์ MIN_APP_VERSION (${esc(w.env)}) — ใช้ค่าที่สูงกว่า</p>`).join("");
    const peak = peakText(o.when && o.when.week_minutes);
    return `${demoBadge()}<h2>ภาพรวม</h2>${warn}
      <p class="lead">ช่วงเวลาที่คนใช้มากที่สุด (${esc(peak ? spanText(o.when.week_minutes) : "7 วัน")}, เวลาไทย): <b>${esc(peak || "ยังไม่มีข้อมูล")}</b> · <a href="${DEMO ? "/admin/stats?demo=1" : "/admin/stats"}">ดูแผนภาพ</a></p>
      <div class="tiles">
        <div class="tile"><span>เครื่องที่เปิดวันนี้</span><b>${nf(today)}</b><em>ไม่ซ้ำ 7 วัน ${nf(u.unique_7d)} · 30 วัน ${nf(u.unique_30d)}</em></div>
        <div class="tile"><span>ขั้นต่ำ Windows</span><b>${esc(effMin("win"))}</b><em>ล่าสุดที่ปล่อย ${esc((o.latest || {}).win || "—")}</em></div>
        <div class="tile"><span>ขั้นต่ำ Mac</span><b>${esc(effMin("mac"))}</b><em>mac-latest ${esc((o.latest || {}).mac || "—")}</em></div>
        <div class="tile"><span>รายงานที่เปิดอยู่</span><b>${nf(rep.reduce((a, [, c]) => a + c, 0))}</b><em><a href="${esc(o.reports_url || "#")}" target="_blank" rel="noopener">ดูบน GitHub</a></em></div>
      </div>
      <div class="grid2">
        <section class="card"><h2>เครื่องที่เปิดโปรแกรม 30 วัน</h2>${bars(dau.map((d) => ({ value: d.total, label: d.day.slice(8) + "/" + d.day.slice(5, 7), tip: `${d.day}: ${d.total} เครื่อง` })))}</section>
        <section class="card"><h2>รายงานต่อเกม</h2>${rep.length ? `<table><tbody>${rep.map(([g, c]) => `<tr><td><b>${esc(GAME_NAMES[g] || g)}</b></td><td style="text-align:right"><a href="${esc(o.reports_url)}?q=is%3Aopen+label%3Agame%3A${encodeURIComponent(g)}" target="_blank" rel="noopener">${nf(c)} เรื่อง</a></td></tr>`).join("")}</tbody></table>` : `<p class="empty">ไม่มีรายงานค้าง</p>`}
          <h2 style="margin-top:16px">ประกาศที่ใช้อยู่</h2>${n ? `<p class="note">${esc(n.text)}${n.until ? ` <span class="pill">ถึง ${esc(n.until)}</span>` : ""}</p>` : `<p class="empty">ไม่มี</p>`}</section>
      </div>`;
  },

  async mobile() {
    const [m, plain] = await Promise.all([api("GET", "mobile"), api("GET", state.plainCode ? `plain?code=${state.plainCode}` : "plain").catch((e) => ({ error: e.message })), loadSettings()]);
    const full = (((m.android_site || {}).fails || []).find((f) => f.reason === "plain_full") || {}).n || 0;
    return `${demoBadge()}<h2>แอปมือถือ</h2><p class="lead">ยอดรวมของแอป WhatSub บนมือถือ แสดงรหัสเฉพาะเครื่องที่ยืนยันตัวไม่ได้ · ลบแอปแล้วลงใหม่นับเป็นเครื่องใหม่</p>
      <h2 class="plat">Android (คลังในเครื่อง)</h2>${siteHtml(m.android_site || { error: "database" }, "Android")}
      <h2 class="plat">Android ที่ยืนยันตัวไม่ได้</h2>${plainHtml(plain, full)}
      ${m.android && m.android.error === "not_configured" ? "" : `<h2 class="plat">Android (เซิร์ฟเวอร์จับคู่ซับ)</h2>${androidHtml(m.android || { error: "unreachable" })}`}
      <h2 class="plat">iPhone / iPad</h2>${siteHtml(m.ios || { error: "database" }, "iPhone / iPad")}`;
  },

  async update() {
    await Promise.all([loadSettings(), state.overview ? null : api("GET", "overview").then((o) => { state.overview = o; })]);
    const latest = (state.overview && state.overview.latest) || {};
    const block = (os, name) => {
      const own = state.settings[`min_app_${os}`];
      return `<section class="card"><h2>${name}</h2>
        <p class="note">ตอนนี้: <b>${esc(effMin(os))}</b> ${own ? `<span class="pill">ตั้งจากหลังบ้าน</span>` : `<span class="pill">ค่าเริ่มต้นจากเซิร์ฟเวอร์</span>`} · ล่าสุดที่ปล่อย ${esc(latest[os] || "—")}</p>
        <div class="verrow"><input type="text" inputmode="decimal" id="v_${os}" value="${esc(own || latest[os] || "")}" placeholder="เช่น 1.8.0" aria-label="เวอร์ชันขั้นต่ำ ${name}">
          <button type="button" class="btn primary" data-act="setmin" data-os="${os}">บันทึก</button>
          ${own ? `<button type="button" class="btn" data-act="resetmin" data-os="${os}">ใช้ค่าเริ่มต้น</button>` : ""}</div>
        <p class="note">เวอร์ชันต้องมีอยู่จริง: Windows ต้องมี release app-v&lt;เวอร์ชัน&gt; พร้อมไฟล์ zip · Mac, Linux และ Android ต้องไม่สูงกว่ารุ่นที่ปล่อยล่าสุด · iPhone / iPad ระบบเช็กให้ไม่ได้</p></section>`;
    };
    return `${demoBadge()}<h2>บังคับอัปเดต</h2><p class="lead">เครื่องที่ต่ำกว่าเวอร์ชันนี้ใช้ซับไม่ได้จนกว่าจะอัปเดต (เน็ตล่ม = ไม่บล็อก) ระวัง: ตั้งสูงเกินเวอร์ชันที่ปล่อยแล้วไม่ได้</p>
      <div class="grid2">${Object.entries(MIN_NAME).map(([os, name]) => block(os, name)).join("")}</div>`;
  },

  async rollout() {
    await Promise.all([loadSettings(), loadReleases(), loadGrants()]);
    const r = state.settings.rollout;
    const d = rolloutDraft();
    const rel = state.releases.find((x) => x.version === d.version) || {};
    const st = state.stable || {};
    let status = `<p class="empty">ยังไม่มีการทยอยปล่อย — ทุกเครื่องได้แค่เวอร์ชันปกติ</p>`;
    if (r) {
      const c = rolloutCount(r.version);
      const drift = rolloutDrift();
      const warn = drift.length ? `<div class="rowarn" role="alert">ไฟล์ ${drift.map((x) => OS_NAME[x]).join(" + ")} ของ v${esc(r.version)} บน GitHub ไม่ตรงกับที่บันทึกไว้ (อัปโหลดใหม่?) — เครื่องที่ได้รุ่นนี้จะโหลดไม่ผ่านจนกว่าจะบันทึกใหม่
          <button type="button" class="btn" data-act="roresave">บันทึกใหม่</button></div>` : "";
      status = `${warn}<div class="rostate"><b class="rover">v${esc(r.version)}</b>
          <span class="pill ${r.paused ? "off" : "on"}">${r.paused ? "หยุดชั่วคราว" : "กำลังปล่อย"}</span></div>
        <p class="note">ระบบ: <b>${r.platforms.map((x) => OS_NAME[x]).join(" + ")}</b> · ใครได้: <b>${esc(whoText(r))}</b></p>
        <div class="tiles ro">
          <div class="tile"><span>ใช้ v${esc(r.version)} แล้ว (7 วัน)</span><b>${nf(c.win + c.mac)} เครื่อง</b><em>Windows ${nf(c.win)} · Mac ${nf(c.mac)}</em></div>
          <div class="tile"><span>เวอร์ชันที่ทุกคนได้</span><b>${esc(st.win || "—")}</b><em>Mac ${esc(st.mac || "—")}</em></div>
        </div>
        <div class="verrow wrapbtn">
          <button type="button" class="btn" data-act="ropause">${r.paused ? "ปล่อยต่อ" : "หยุดชั่วคราว"}</button>
          <button type="button" class="btn danger" data-act="rofinish">จบ (ปล่อยให้ทุกคน)</button></div>`;
    }
    const opts = candidates().map((x) => {
      const has = ["win", "mac"].filter((os) => x[os]).map((os) => OS_NAME[os]).join(" + ");
      return `<option value="${esc(x.version)}"${x.version === d.version ? " selected" : ""}>${esc(x.version)}${x.prerelease ? " · prerelease" : ""} · ${has}</option>`;
    }).join("");
    const plat = ["win", "mac"].map((os) => `<label><input type="checkbox" name="rop" value="${os}"${rel[os] ? "" : " disabled"}${rel[os] && d.platforms.includes(os) ? " checked" : ""}>${OS_NAME[os]}${rel[os] ? "" : " (ไม่มีไฟล์)"}</label>`).join("");
    const pct = Math.min(100, Math.max(1, d.percent || 10));
    return `${demoBadge()}<h2>ทยอยปล่อย</h2><p class="lead">ให้เวอร์ชันใหม่ (เช่น prerelease) กับบางเครื่องก่อน — เฉพาะแอป 1.8 ขึ้นไป (1.7.x ไม่เห็น) · หยุดแล้วไม่มีเครื่องใหม่ได้ แต่เครื่องที่ได้ไปแล้วไม่ถูกถอยกลับ · ทุกคนได้ตอนนี้: Windows ${esc(st.win || "—")} · Mac ${esc(st.mac || "—")}</p>
      <section class="card"><h2>ตอนนี้</h2>${status}</section>
      <section class="card"><h2>${r ? "ปรับการปล่อย" : "เริ่มทยอยปล่อย"}</h2>
        ${opts ? `<label class="f"><span>เวอร์ชัน (release บน GitHub ที่ใหม่กว่าที่ทุกคนได้)</span><select id="roVer">${opts}</select></label>
        <p class="sub" style="margin-top:12px">ระบบ</p><div class="chips">${plat}</div>
        <p class="sub" style="margin-top:12px">ใครได้</p>
        <div class="chips col">
          <label><input type="radio" name="roa" value="grants"${d.audience === "grants" ? " checked" : ""}>เครื่องในรายชื่อ early (${nf(earlyCount())} เครื่อง — ติ๊ก “ได้เวอร์ชันใหม่ก่อน” ที่หน้า ผู้ใช้ / สิทธิ์)</label>
          <label><input type="radio" name="roa" value="percent"${d.audience === "percent" ? " checked" : ""}>เปอร์เซ็นต์ของเครื่องทั้งหมด (สุ่มคงที่ต่อเครื่อง: เพิ่มเปอร์เซ็นต์แล้วเครื่องเดิมยังได้)</label>
        </div>
        <div class="pctrow"${d.audience === "percent" ? "" : " hidden"}><input type="range" id="roPct" min="1" max="100" step="1" value="${pct}" aria-label="เปอร์เซ็นต์ของเครื่อง"><output id="roPctOut">${pct}%</output></div>
        <p class="note">Mac ต้องมีไฟล์ Mac บน release เดียวกัน (<code>py tools/release.py app-mac --version X --prerelease</code>) — mac-latest ไม่ขยับจนกว่าจะ promote</p>
        <div class="verrow" style="justify-content:flex-end;margin-top:14px"><button type="button" class="btn primary" data-act="rostart">${r ? "บันทึก" : "เริ่มปล่อย"}</button></div>`
        : `<p class="empty">ไม่มี release ที่ใหม่กว่าที่ทุกคนได้ — ปล่อยก่อนด้วย <code>py tools/release.py app --bump patch --prerelease</code></p>`}
      </section>`;
  },

  async features() {
    await loadSettings();
    const flags = state.settings.flags || {};
    await loadGrants();
    return `${demoBadge()}<h2>ฟีเจอร์</h2><p class="lead">สวิตช์ = ปิดฉุกเฉินทุกเครื่อง (ชนะทุกอย่าง) · ค่าเริ่มต้น = ใครได้ใช้: เปิดให้ทุกคน / ล็อก (เห็นแต่ใช้ไม่ได้) / ซ่อน — ปลดให้รายเครื่องได้ที่หน้า ผู้ใช้ / สิทธิ์</p>
      <section class="card">${Object.entries(FLAG_INFO).map(([k, [name, desc]]) => {
        const on = flags[k] !== false;
        return `<div class="row"><div class="txt"><b>${esc(name)}</b><span>${esc(desc)}</span></div>
          ${accessSelect("feature", k, (state.settings.feature_defaults || {})[k], name)}
          <span class="state">${on ? "เปิด" : "ปิด"}</span>
          <button type="button" class="sw" role="switch" aria-checked="${on}" aria-label="${esc(name)}" data-act="flag" data-flag="${k}"></button></div>`;
      }).join("")}</section>`;
  },

  async notice() {
    await loadSettings();
    const n = state.settings.notice;
    const id = n ? n.id : `n${new Date().toISOString().slice(0, 10).replace(/-/g, "")}`;
    return `${demoBadge()}<h2>ประกาศ</h2><p class="lead">แถบข้อความบนหน้าหลักของแอป ข้อความล้วน (ไม่มี HTML) ผู้ใช้ปิดได้ ประกาศใหม่ต้องใช้รหัสใหม่ถึงจะขึ้นอีกครั้งสำหรับคนที่ปิดไปแล้ว</p>
      <section class="card">
        ${n ? `<p class="note">กำลังแสดง: <b>${esc(n.text)}</b> <span class="pill">${esc(n.id)}</span></p>` : `<p class="note">ตอนนี้ไม่มีประกาศ</p>`}
        <label class="f"><span>ข้อความ (สูงสุด 300 ตัวอักษร)</span><textarea id="nText" maxlength="300">${esc(n ? n.text : "")}</textarea></label>
        <div class="count" id="nCount"></div>
        <div class="grid2">
          <label class="f"><span>ระดับ</span><select id="nLevel"><option value="info">ข่าวทั่วไป</option><option value="warn"${n && n.level === "warn" ? " selected" : ""}>เตือน</option></select></label>
          <label class="f"><span>หมดอายุ (เวลาไทย, เว้นว่าง = ไม่หมด)</span><input type="datetime-local" id="nUntil" value="${esc(n && n.until ? n.until.slice(0, 16) : "")}"></label>
        </div>
        <label class="f"><span>ลิงก์ (ไม่บังคับ: https ของ leonidasubth.com หรือ github.com/bookbang285 เท่านั้น)</span><input type="url" id="nLink" value="${esc(n && n.link ? n.link : "")}" placeholder="https://www.leonidasubth.com/guide"></label>
        <label class="f"><span>รหัสประกาศ</span><input type="text" id="nId" value="${esc(id)}" maxlength="40"></label>
        <p class="sub" style="margin-top:14px">ตัวอย่างในแอป</p>
        <div class="preview" id="nPreview"><p id="nPrevText"></p><span class="mini" id="nPrevLink">อ่านต่อ</span><span class="mini">ปิด</span></div>
        <div class="verrow" style="justify-content:flex-end;margin-top:14px">
          ${n ? `<button type="button" class="btn danger" data-act="noticeoff">เลิกแสดง</button>` : ""}
          <button type="button" class="btn primary" data-act="noticeon">เผยแพร่</button></div>
      </section>`;
  },

  async games() {
    const [g] = await Promise.all([api("GET", "games"), loadSettings(), loadGrants()]);
    state.games = g.games || [];
    const ov = state.settings.games_override || {};
    const ge = state.games.find((x) => x.id === state.gameEdit);
    const credit = ge && (ge.credits || [])[0] || {};
    const form = !ge ? "" : `<section class="card"><h2>แก้ชื่อเกม: ${esc(ge.title)}</h2>
        <p class="lead">มีผลกับแอปมือถือ โปรแกรมคอม และหน้าเลือกเกม ภายใน 5 นาที ไม่ต้องแก้โค้ด · ช่องว่าง = ใช้ค่าจากไฟล์เกม (${esc(ge.file ? ge.file.title : ge.id)})</p>
        <div class="grid2">
          <label class="f"><span>ชื่อเกม</span><input type="text" id="mTitle" maxlength="60" value="${esc((ge.meta || {}).title || "")}" placeholder="${esc(ge.file ? ge.file.title : "")}"></label>
          <label class="f"><span>ชื่อย่อ (ปุ่มบนแถบ ไม่เกิน 16 ตัว)</span><input type="text" id="mShort" maxlength="16" value="${esc((ge.meta || {}).short || "")}" placeholder="${esc(ge.file && ge.file.short || "")}"></label>
          <label class="f"><span>ชื่อเรียกอื่นที่คนพิมพ์ค้นหา (คั่นด้วย ,)</span><input type="text" id="mAliases" value="${esc((ge.aliases || []).join(", "))}" placeholder="เช่น ff7, ไฟนอลแฟนตาซี 7"></label>
          <label class="f"><span>ผู้แปล (เว้นว่าง = ทีม WhatSub)</span><input type="text" id="mCredit" maxlength="40" value="${esc(credit.name || "")}"></label>
          <label class="f"><span>ลิงก์ของผู้แปล (Facebook / YouTube / Nexus …)</span><input type="url" id="mCreditUrl" value="${esc(credit.url || "")}" placeholder="https://"></label>
        </div>
        <div class="row"><button type="button" class="btn primary" data-act="gamemetasave" data-game="${esc(ge.id)}">บันทึก</button>
          <button type="button" class="btn" data-act="gamemetareset" data-game="${esc(ge.id)}">ใช้ค่าจากไฟล์</button>
          <button type="button" class="btn" data-act="gamemetacancel">ยกเลิก</button></div></section>`;
    return `${demoBadge()}<h2>เกม</h2><p class="lead">ซ่อน = ไม่แสดงในหน้าเลือกเกม (คนที่เล่นเกมนั้นอยู่ยังใช้ต่อได้) · ใหม่ = ป้าย "ใหม่" · มือถือ = มีให้เลือกในแอปมือถือ WhatSub (ภายใน 5 นาที) · แก้ = ชื่อ ชื่อค้นหา และผู้แปล</p>${form}
      <section class="card"><div class="tblscroll"><table><thead><tr><th>เกม</th><th>คลังล่าสุด</th><th>บรรทัด</th><th>ใครเล่นได้</th><th>ซ่อน</th><th>ใหม่</th><th>มือถือ</th><th></th></tr></thead><tbody>
      ${state.games.map((x) => {
        const o = ov[x.id] || {};
        const hidden = o.hidden === true, isNew = o.new !== undefined ? o.new : x.new === true;
        const phone = o.phone !== undefined ? o.phone : (x.file || x).phone === true;
        return `<tr><td><b>${esc(x.title)}</b><br><code>${esc(x.id)}</code>${(x.aliases || []).length ? `<br><small>ค้นด้วย: ${esc(x.aliases.join(", "))}</small>` : ""}${(x.credits || []).length ? `<br><small>แปลโดย ${esc(x.credits.map((c) => c.name).join(", "))}</small>` : ""}</td><td>${esc(x.library_version || "—")}</td><td>${nf(x.lines)}</td>
          <td>${accessSelect("game", x.id, (state.settings.game_defaults || {})[x.id], x.title)}</td>
          <td><button type="button" class="sw" role="switch" aria-checked="${hidden}" aria-label="ซ่อน ${esc(x.title)}" data-act="game" data-game="${esc(x.id)}" data-k="hidden"></button></td>
          <td><button type="button" class="sw" role="switch" aria-checked="${isNew}" aria-label="ใหม่ ${esc(x.title)}" data-act="game" data-game="${esc(x.id)}" data-k="new"></button></td>
          <td><button type="button" class="sw" role="switch" aria-checked="${phone}" aria-label="มือถือ ${esc(x.title)}" data-act="game" data-game="${esc(x.id)}" data-k="phone"></button></td>
          <td><button type="button" class="btn" data-act="gamemetaedit" data-game="${esc(x.id)}">แก้</button></td></tr>`;
      }).join("")}</tbody></table></div></section>`;
  },

  async users() {
    const [g] = await Promise.all([api("GET", "games"), loadSettings(), loadGrants()]);
    state.games = g.games || [];
    const q = state.userQuery || "";
    const list = state.grants.filter((x) => !q || x.label.toLowerCase().includes(q.toLowerCase()));
    const ed = state.editing || {};
    const featChips = Object.entries(FLAG_INFO).map(([k, [name]]) => `<label><input type="checkbox" name="gf" value="${k}"${(ed.features || []).includes(k) ? " checked" : ""}>${esc(name)}</label>`).join("");
    const gameChips = state.games.map((x) => `<label><input type="checkbox" name="gg" value="${esc(x.id)}"${(ed.games || []).includes(x.id) ? " checked" : ""}>${esc(x.title)}</label>`).join("");
    const itemName = (k) => (FLAG_INFO[k] ? FLAG_INFO[k][0] : k === "early" ? EARLY_NAME : (state.games.find((x) => x.id === k) || {}).title || k);
    return `${demoBadge()}<h2>ผู้ใช้ / สิทธิ์</h2><p class="lead">ปลดล็อกฟีเจอร์หรือเกมที่ "ล็อก" / "ซ่อน" ให้เครื่องเดียว ด้วยรหัสเครื่องที่ผู้ใช้คัดลอกจาก ตั้งค่า → ทั่วไป · ชื่อเป็นชื่อที่คุณตั้งเอง ผู้ใช้ไม่เห็น · ปิดฉุกเฉินที่หน้า ฟีเจอร์ ยังชนะเสมอ</p>
      <section class="card"><h2>${ed.machine_code ? "แก้สิทธิ์" : "เพิ่มเครื่อง"}</h2>
        <div class="grid2">
          <label class="f"><span>รหัสเครื่อง</span><input type="text" id="gId" value="${esc(ed.machine_code ? pretty(ed.machine_code) : "")}" placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx" ${ed.machine_code ? "readonly" : ""} spellcheck="false" autocomplete="off"></label>
          <label class="f"><span>ชื่อ (เห็นแค่คุณ, สูงสุด 40 ตัวอักษร)</span><input type="text" id="gLabel" maxlength="40" value="${esc(ed.label || "")}" placeholder="เช่น ลุง A"></label>
        </div>
        <p class="sub" style="margin-top:12px">ปลดล็อกฟีเจอร์</p><div class="chips">${featChips}</div>
        <p class="sub" style="margin-top:12px">ปลดล็อกเกม</p><div class="chips">${gameChips || '<span class="empty">ยังไม่มีรายชื่อเกม</span>'}</div>
        <p class="sub" style="margin-top:12px">เวอร์ชันใหม่</p><div class="chips"><label><input type="checkbox" id="gEarly"${(ed.features || []).includes("early") ? " checked" : ""}>${EARLY_NAME} (ทยอยปล่อยแบบ “เครื่องในรายชื่อ early” — เครื่องต้องเป็นแอป 1.8 ขึ้นไป)</label></div>
        <label class="chips" style="margin-top:12px"><label><input type="checkbox" id="gBind"${ed.bind === false ? "" : " checked"}>ผูกกับเครื่องแรกที่ใช้ (รหัสที่หลุดไปใช้เครื่องอื่นไม่ได้)</label></label>
        ${ed.device ? `<p class="note">ผูกกับเครื่องแล้ว <button type="button" class="btn" data-act="grantunbind" data-id="${esc(ed.machine_code)}">ปลดการผูก</button></p>` : ""}
        ${ed.machine_code ? `<div class="verrow"><input type="text" id="gMoveTo" placeholder="รหัสเครื่องใหม่ (รหัสหลุด / เปลี่ยนคอม)" aria-label="รหัสเครื่องใหม่" spellcheck="false" autocomplete="off" style="max-width:none">
          <button type="button" class="btn" data-act="grantmove" data-id="${esc(ed.machine_code)}">เปลี่ยนรหัส</button></div>` : ""}
        <div class="grid2">
          <label class="f"><span>หมดสิทธิ์หลังวันที่ (เวลาไทย, เว้นว่าง = ตลอด)</span><input type="date" id="gUntil" value="${esc(ed.until || "")}"></label>
          <label class="f"><span>หมายเหตุ (เห็นแค่คุณ)</span><input type="text" id="gNote" maxlength="200" value="${esc(ed.note || "")}"></label>
        </div>
        <div class="verrow" style="justify-content:flex-end;margin-top:14px">
          ${ed.machine_code ? `<button type="button" class="btn" data-act="grantnew">ยกเลิก</button>` : ""}
          <button type="button" class="btn primary" data-act="grantsave">บันทึก</button></div>
      </section>
      <section class="card glist"><div class="verrow" style="margin-top:0"><input type="text" id="gSearch" value="${esc(q)}" placeholder="ค้นหาด้วยชื่อ" aria-label="ค้นหาด้วยชื่อ" style="max-width:none"></div>
        ${list.length ? list.map((x) => `<div class="row"><div class="txt"><b>${esc(x.label)}</b>
          <code>${esc(x.machine_code.slice(0, 8))}…</code>
          <span>${[...x.features, ...x.games].map(itemName).map(esc).join(" · ") || "ยังไม่ได้ปลดอะไร"}${x.until ? ` · ถึง ${esc(x.until)}` : ""}${x.bind === false ? " · ไม่ผูกเครื่อง" : x.device ? " · ผูกเครื่องแล้ว" : " · รอผูกเครื่องแรก"}${x.note ? ` · ${esc(x.note)}` : ""}</span></div>
          <button type="button" class="btn" data-act="grantedit" data-id="${esc(x.machine_code)}">แก้</button>
          <button type="button" class="btn danger" data-act="grantdel" data-id="${esc(x.machine_code)}">ลบ</button></div>`).join("")
          : `<p class="empty">${q ? "ไม่พบชื่อนี้" : "ยังไม่มีเครื่องที่ได้สิทธิ์พิเศษ"}</p>`}
      </section>`;
  },

  async audit() {
    const a = await api("GET", "audit");
    state.audit = a.audit || [];
    const short = (v) => { if (v === null || v === undefined) return "(ค่าเริ่มต้น)"; const s = String(v); return s.length > 90 ? s.slice(0, 90) + "…" : s; };
    return `${demoBadge()}<h2>ประวัติ</h2><p class="lead">ทุกการเปลี่ยนแปลง ใคร เมื่อไร ค่าเดิม → ค่าใหม่ ย้อนกลับได้ทีละรายการ (การย้อนก็ถูกบันทึกด้วย)</p>
      <section class="card">${state.audit.length ? `<div class="tblscroll"><table class="stackable"><thead><tr><th>เวลา</th><th>ใคร</th><th>ค่า</th><th>เดิม → ใหม่</th><th></th></tr></thead><tbody>
      ${state.audit.map((e) => `<tr><td>${esc(new Date(e.at).toLocaleString("th-TH"))}</td><td>${esc(e.by)}</td><td><b>${esc(e.key)}</b></td>
        <td><code>${esc(short(e.old))}</code><br>→ <code>${esc(short(e.new))}</code></td>
        <td><button type="button" class="btn" data-act="revert" data-id="${e.id}">ย้อนกลับ</button></td></tr>`).join("")}</tbody></table></div>` : `<p class="empty">ยังไม่มีการเปลี่ยนแปลง</p>`}</section>`;
  },
};

// ---------------------------------------------------------------- actions
document.addEventListener("click", async (ev) => {
  const b = ev.target.closest("[data-act]");
  if (!b) return;
  const act = b.dataset.act;
  if (act === "setmin" || act === "resetmin") {
    const os = b.dataset.os, name = MIN_NAME[os];
    const v = act === "resetmin" ? null : $(`#v_${os}`).value.trim();
    if (v !== null && !/^\d{1,4}\.\d{1,4}\.\d{1,4}$/.test(v)) { toast("ใส่เวอร์ชันแบบ 1.8.0", true); return; }
    const why = await checkMin(os, v);
    if (why) { toast(why, true); return; }
    const c = minConfirm(os, v);
    if (!(await confirmBox(v ? `ตั้งขั้นต่ำ ${name} เป็น ${v}?` : `ใช้ค่าเริ่มต้นสำหรับ ${name}?`, c.text))) return;
    if (await save(`min_app_${os}`, v)) show("update");
  } else if (act === "rostart") {
    const d = readRolloutForm();
    if (!d.version) { toast("เลือกเวอร์ชันก่อน", true); return; }
    if (!d.platforms.length) { toast("เลือกอย่างน้อยหนึ่งระบบ", true); return; }
    const cur = state.settings.rollout;
    const body = startConfirmText(d, cur);
    if (!(await confirmBox(cur ? `บันทึกการปล่อย v${d.version}?` : `เริ่มทยอยปล่อย v${d.version}?`, body, cur ? "บันทึก" : "เริ่มปล่อย"))) return;
    if (await saveRollout({ ...d, paused: cur && cur.version === d.version ? cur.paused === true : false })) show("rollout");
  } else if (act === "ropause") {
    const r = state.settings.rollout;
    if (!r) return;
    if (!(await confirmBox(...pauseConfirm(r)))) return;
    if (await setPaused(!r.paused)) show("rollout");
  } else if (act === "roresave") {
    // the same rollout saved again: the server reads GitHub's current files (salt / paused kept)
    const r = state.settings.rollout;
    if (!r) return;
    if (!(await confirmBox(`บันทึก v${r.version} ใหม่?`, "ใช้ไฟล์และ checksum ที่อยู่บน GitHub ตอนนี้ (ใครได้ / เปอร์เซ็นต์ / หยุดชั่วคราว คงเดิม)", "บันทึกใหม่"))) return;
    if (await saveRollout({ ...r })) show("rollout");
  } else if (act === "rofinish") {
    const r = state.settings.rollout;
    if (!r) return;
    if (!(await confirmBox(`จบการทยอยปล่อย v${r.version}`, finishText(r.version), "ล้างการทยอยปล่อย"))) return;
    if (await save("rollout", null, "ล้างการทยอยปล่อยแล้ว")) { state.roForm = null; show("rollout"); }
  } else if (act === "flag") {
    const k = b.dataset.flag, on = b.getAttribute("aria-checked") === "true";
    if (on && !(await confirmBox(`ปิด "${FLAG_INFO[k][0]}" ทุกเครื่อง?`, `${FLAG_INFO[k][1]}\nเปิดกลับได้ทุกเมื่อ`, "ปิด"))) return;
    const flags = { ...(state.settings.flags || {}) };
    if (on) flags[k] = false; else delete flags[k];
    if (await save("flags", Object.keys(flags).length ? flags : null)) show("features");
  } else if (act === "plainon" || act === "plainmax") {
    const s = plainNow();
    if (act === "plainon") {
      if (s.on && !(await confirmBox("ปิดรับเครื่องที่ยืนยันตัวไม่ได้?", "ทุกเครื่องแบบนี้จะโหลดคลังใหม่ไม่ได้ ใช้ได้แค่แปลเร็ว คลังที่โหลดไปแล้วยังใช้ได้\nเปิดกลับได้ทุกเมื่อ", "ปิด"))) return;
      s.on = !s.on;
    } else {
      s.per_day = Number($("#plainMax").value);
      if ($("#plainMax").value.trim() === "" || !Number.isInteger(s.per_day) || s.per_day < 0 || s.per_day > 500) { toast("ใส่จำนวน 0 ถึง 500", true); return; }
    }
    if (await save("plain_devices", { on: s.on, per_day: s.per_day }, "บันทึกแล้ว มีผลภายใน 1 นาที")) show("mobile");
  } else if (act === "plainfind" || act === "plainall") {
    const hex = act === "plainall" ? "" : $("#plainFind").value.replace(/[^0-9a-z]/gi, "").toUpperCase();
    if (act === "plainfind" && !/^[0-9A-F]{12}$/.test(hex)) { toast("รหัสมี 12 ตัว แบบ A1B2-C3D4-E5F6", true); return; }
    state.plainCode = hex && plainCode(hex); show("mobile");
  } else if (act === "plaindev") {
    const id = b.dataset.id, on = b.getAttribute("aria-checked") === "true";
    if (on && !(await confirmBox(`ปิดเครื่อง ${plainCode(id)}?`, "เครื่องนี้จะโหลดคลังใหม่ไม่ได้ คลังที่โหลดไปแล้วยังใช้ได้\nถ้าเขาล้างข้อมูลแอปหรือลงใหม่ จะกลับมาเป็นเครื่องใหม่\nเปิดกลับได้ทุกเมื่อ", "ปิด"))) return;
    try { await api("PUT", "plain", { id, off: on }); toast(on ? "ปิดเครื่องนี้แล้ว" : "เปิดเครื่องนี้แล้ว"); show("mobile"); } catch (e) { toast(`บันทึกไม่ได้: ${e.message}`, true); }
  } else if (act === "noticeon") {
    const until = $("#nUntil").value;
    const value = { id: $("#nId").value.trim(), text: $("#nText").value.trim(), level: $("#nLevel").value };
    if ($("#nLink").value.trim()) value.link = $("#nLink").value.trim();
    if (until) value.until = until.length === 16 ? until : until.slice(0, 16);
    if (!value.text) { toast("ใส่ข้อความก่อน", true); return; }
    if (!(await confirmBox("เผยแพร่ประกาศนี้?", value.text, "เผยแพร่"))) return;
    if (await save("notice", value)) show("notice");
  } else if (act === "noticeoff") {
    if (!(await confirmBox("เลิกแสดงประกาศ?", "แถบจะหายจากทุกเครื่องภายในการตรวจครั้งถัดไป", "เลิกแสดง"))) return;
    if (await save("notice", null)) show("notice");
  } else if (act === "game") {
    const g = b.dataset.game, k = b.dataset.k, on = b.getAttribute("aria-checked") === "true";
    const ov = JSON.parse(JSON.stringify(state.settings.games_override || {}));
    ov[g] = { ...(ov[g] || {}), [k]: !on };
    if (k === "hidden" && !on && !(await confirmBox(`ซ่อนเกมนี้จากหน้าเลือกเกม?`, "คนที่เล่นอยู่ยังใช้ต่อได้ คนใหม่จะไม่เห็นเกมนี้", "ซ่อน"))) return;
    if (k === "hidden" && on) delete ov[g].hidden;
    if (!Object.keys(ov[g]).length) delete ov[g];
    if (await save("games_override", Object.keys(ov).length ? ov : null)) show("games");
  } else if (act === "gamemetaedit") {
    state.gameEdit = b.dataset.game;
    show("games");
  } else if (act === "gamemetacancel") {
    state.gameEdit = null;
    show("games");
  } else if (act === "gamemetasave" || act === "gamemetareset") {
    const g = b.dataset.game;
    const all = JSON.parse(JSON.stringify(state.settings.games_meta || {}));
    if (act === "gamemetareset") delete all[g];
    else {
      const m = {};
      const t = $("#mTitle").value.trim(), sh = $("#mShort").value.trim();
      if (t) m.title = t;
      if (sh) m.short = sh;
      m.aliases = [...new Set($("#mAliases").value.split(",").map((s) => s.trim()).filter(Boolean))];
      const cn = $("#mCredit").value.trim(), cu = $("#mCreditUrl").value.trim();
      if (cn) m.credits = [{ name: cn, url: cu }];
      else if ((((state.games.find((x) => x.id === g) || {}).file || {}).credits || []).length) m.credits = [];  // the file credits someone: blank clears it
      if (!m.aliases.length && !(((state.games.find((x) => x.id === g) || {}).file || {}).aliases || []).length) delete m.aliases;
      all[g] = m;
      if (!Object.keys(m).length) delete all[g];
    }
    if (await save("games_meta", Object.keys(all).length ? all : null, "บันทึกแล้ว — แอปจะเห็นชื่อใหม่ภายใน 5 นาที")) { state.gameEdit = null; show("games"); }
  } else if (act === "grantnew") {
    state.editing = null;
    show("users");
  } else if (act === "grantedit") {
    state.editing = state.grants.find((g) => g.machine_code === b.dataset.id) || null;
    show("users");
  } else if (act === "grantdel") {
    const g = state.grants.find((x) => x.machine_code === b.dataset.id);
    if (!g || !(await confirmBox(`ลบสิทธิ์ของ "${g.label}"?`, "เครื่องนี้จะกลับไปใช้ค่าเริ่มต้นเหมือนทุกคน (ย้อนกลับได้ที่หน้า ประวัติ)", "ลบ"))) return;
    if (await saveGrant(g.machine_code, null, g.updated_at)) { state.editing = null; show("users"); }
  } else if (act === "grantmove") {
    const g = state.grants.find((x) => x.machine_code === b.dataset.id);
    const to = normId($("#gMoveTo").value);
    if (!g) return;
    if (!to || to === g.machine_code) { toast("ใส่รหัสเครื่องใหม่ 32 ตัว (คนละรหัสกับเดิม)", true); return; }
    if (!(await confirmBox(`ย้ายสิทธิ์ของ "${g.label}" ไปรหัสใหม่?`, `${pretty(g.machine_code)}\n→ ${pretty(to)}\nรหัสเดิมใช้ไม่ได้อีก และสิทธิ์ใหม่ยังไม่ผูกเครื่อง`, "เปลี่ยนรหัส"))) return;
    if (await saveGrant(g.machine_code, { move_to: to }, g.updated_at)) { state.editing = null; show("users"); }
  } else if (act === "grantunbind") {
    const g = state.grants.find((x) => x.machine_code === b.dataset.id);
    if (!g || !(await confirmBox(`ปลดการผูกของ "${g.label}"?`, "เครื่องถัดไปที่ใช้รหัสนี้จะถูกผูกแทน (ใช้ตอนผู้ใช้เปลี่ยนเครื่อง)", "ปลดการผูก"))) return;
    if (await saveGrant(g.machine_code, { unbind: true }, g.updated_at)) { state.editing = null; show("users"); }
  } else if (act === "grantsave") {
    const id = normId($("#gId").value);
    if (!id) { toast("รหัสเครื่องต้องเป็นตัวอักษร 0-9 a-f 32 ตัว (มีขีดได้)", true); return; }
    const label = $("#gLabel").value.trim();
    if (!label) { toast("ตั้งชื่อให้เครื่องนี้ก่อน", true); return; }
    const pick = (n) => [...document.querySelectorAll(`input[name="${n}"]:checked`)].map((x) => x.value);
    const grant = { label, features: [...pick("gf"), ...($("#gEarly") && $("#gEarly").checked ? ["early"] : [])], games: pick("gg"),
      bind: !!($("#gBind") && $("#gBind").checked) };
    if ($("#gUntil").value) grant.until = $("#gUntil").value;
    if ($("#gNote").value.trim()) grant.note = $("#gNote").value.trim();
    const cur = state.grants.find((g) => g.machine_code === id);
    if (await saveGrant(id, grant, cur ? cur.updated_at : null)) { state.editing = null; show("users"); }
  } else if (act === "revert") {
    const e = state.audit.find((x) => String(x.id) === b.dataset.id);
    if (!e) return;
    let body = String(e.old === null ? "(ค่าเริ่มต้น)" : e.old).slice(0, 200);
    const mm = /^min_app_(win|mac|linux|android|ios|play_android)$/.exec(e.key);
    if (mm) {
      if (!state.versions_7d.length) await loadSettings();
      body = minConfirm(mm[1], e.old === null ? null : JSON.parse(e.old)).text;
    }
    if (!(await confirmBox(`ย้อน "${e.key}" กลับเป็นค่าก่อนหน้า?`, body, "ย้อนกลับ"))) return;
    try {
      await api("POST", "revert", { id: e.id });
      toast("ย้อนกลับแล้ว");
      show("audit");
    } catch (err) {
      toast(`ย้อนไม่ได้: ${err.message}`, true);
    }
  }
});
// the rollout form as it stands (the page re-renders on version / audience changes)
function readRolloutForm() {
  const ver = $("#roVer");
  const aud = document.querySelector('input[name="roa"]:checked');
  const pct = $("#roPct");
  return { version: ver ? ver.value : "", platforms: [...document.querySelectorAll('input[name="rop"]:checked')].map((x) => x.value),
    audience: aud ? aud.value : "grants", percent: Math.min(100, Math.max(1, parseInt(pct && pct.value, 10) || 10)) };
}
document.addEventListener("change", (ev) => {
  const t = ev.target;
  if (!t || !(t.id === "roVer" || t.name === "roa")) return;
  const d = readRolloutForm();
  if (t.id === "roVer") {  // a new version: tick what it has
    const rel = state.releases.find((x) => x.version === d.version) || {};
    d.platforms = ["win", "mac"].filter((os) => rel[os]);
  }
  state.roForm = d;
  show("rollout");
});
async function saveGrant(id, grant, ifVersion) {
  if (state.unavailable) { toast(UNAVAILABLE_TEXT, true); return false; }
  try {
    await api("PUT", "grants", { machine_code: id, grant, if: ifVersion || null });
    toast(grant ? "บันทึกสิทธิ์แล้ว — เครื่องนั้นเห็นในการตรวจครั้งถัดไป" : "ลบสิทธิ์แล้ว");
    return true;
  } catch (e) {
    toast(`บันทึกไม่ได้: ${e.message}`, true);
    return false;
  }
}
document.addEventListener("change", async (ev) => {
  const sel = ev.target.closest && ev.target.closest('select[data-act="default"]');
  if (!sel) return;
  const kind = sel.dataset.kind, id = sel.dataset.id, v = sel.value;
  const key = kind === "feature" ? "feature_defaults" : "game_defaults";
  const cur = { ...(state.settings[key] || {}) };
  const was = cur[id] || defaultOf(kind, id);
  if (v !== "open" && was === "open") {
    const n = losing(kind, id);
    const name = kind === "feature" ? FLAG_INFO[id][0] : ((state.games.find((x) => x.id === id) || {}).title || id);
    const ok = await confirmBox(`ตั้ง "${name}" เป็น ${ACCESS_NAMES[v]}?`,
      `เครื่องที่จะเสียสิทธิ์ (7 วันล่าสุด, ไม่นับเครื่องที่ปลดไว้): ประมาณ ${nf(n)} เครื่อง${kind === "game" ? "\nเกมที่ล็อกจะโหลดคลังไม่ได้ (เซิร์ฟเวอร์ไม่ให้กุญแจ) — คนที่เล่นอยู่ใช้ต่อได้จนปิดโปรแกรม" : ""}`, ACCESS_NAMES[v]);
    if (!ok) { sel.value = was; return; }
  }
  if (v === defaultOf(kind, id)) delete cur[id]; else cur[id] = v;  // the default is not stored
  if (await save(key, Object.keys(cur).length ? cur : null)) show(kind === "feature" ? "features" : "games");
  else sel.value = was;
});
document.addEventListener("input", (ev) => {
  if (ev.target.id === "gSearch") {
    state.userQuery = ev.target.value;
    clearTimeout(state.searchT);
    state.searchT = setTimeout(() => show("users").then(() => { const s = $("#gSearch"); if (s && s.focus) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); } }), 250);
    return;
  }
  if (ev.target.id === "roPct") {
    const o = $("#roPctOut");
    if (o) o.textContent = `${ev.target.value}%`;
    return;
  }
  if (["nText", "nLevel", "nLink"].includes(ev.target.id)) previewNotice();
});
document.addEventListener("change", (ev) => { if (ev.target.id === "nLevel") previewNotice(); });
function previewNotice() {
  const t = $("#nText");
  if (!t) return;
  $("#nPrevText").textContent = t.value.trim().split(/\s+/).join(" ") || "(ยังไม่มีข้อความ)";
  $("#nCount").textContent = `${t.value.length} / 300`;
  $("#nPreview").className = `preview${$("#nLevel").value === "warn" ? " warn" : ""}`;
  $("#nPrevLink").style.display = $("#nLink").value.trim() ? "" : "none";
}

// ---------------------------------------------------------------- routing
// the page asked for last always wins: an answer that arrives after the owner moved on to another
// page is dropped (it used to overwrite the new page -- "it jumps back")
let showSeq = 0;
let current = "overview";
function freshText() {
  const f = $("#fresh");
  if (f) f.textContent = fetchedAt ? `ข้อมูลเมื่อ ${fetchedAt.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" })} น.` : "";
}
async function show(page) {
  if (!pages[page]) page = "overview";
  const seq = ++showSeq;
  current = page;
  document.querySelectorAll("nav.tabs a[data-page]").forEach((a) => { if (a.dataset.page === page) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
  const main = $("#main");
  main.setAttribute("aria-busy", "true");
  try {
    const html = await pages[page]();
    if (seq !== showSeq) return;
    main.innerHTML = html;
    if (page === "notice") previewNotice();
    syncUnavailable();
  } catch (e) {
    if (seq !== showSeq) return;
    main.innerHTML = `<h2>โหลดไม่ได้</h2><p class="lead err">${esc(e.message)}</p>`;
  } finally {
    if (seq === showSeq) { main.removeAttribute("aria-busy"); freshText(); }
  }
}
$("#reload").addEventListener("click", async () => {
  const b = $("#reload");
  b.setAttribute("aria-busy", "true"); b.disabled = true;
  clearCache();
  try { await show(current); } finally { b.removeAttribute("aria-busy"); b.disabled = false; }
});
if (DEMO) {
  $("#statsLink").href = "/admin/stats?demo=1";
  $("#home").href = "/admin/?demo=1";
  document.querySelectorAll("nav.tabs a[data-page]").forEach((a) => { a.href = `?demo=1#${a.dataset.page}`; });
}
api("GET", "me").then((m) => { $("#who").textContent = m.email || ""; }).catch(() => {});
window.addEventListener("hashchange", () => show(location.hash.slice(1)));
show(location.hash.slice(1) || "overview");
