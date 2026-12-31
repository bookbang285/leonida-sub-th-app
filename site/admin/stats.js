"use strict";
// the usage dashboard (site/admin/stats.html); a file so the CSP needs no inline scripts
const KEY_STORE = "lsth_usage_key";
const SRC_NAMES = { ps_remote: "PS Remote Play", xbox: "Xbox", capture_app: "โปรแกรมดูภาพการ์ด", obs: "OBS",
  browser: "เบราว์เซอร์", game_pc: "เกมบนคอม", device: "การ์ดแคปเจอร์ตรง", other: "อื่น ๆ" };
const FEATURE_NAMES = { overlay: "ซับบนจอเกม", subwin: "จอซับแยก", lan_clients: "มือถือ / ทีวีดูซับ", qr_opened: "เปิด QR",
  tv_app: "แอปทีวี", read_aloud_system: "อ่านออกเสียง (เครื่อง)", read_aloud_gemini: "อ่านออกเสียง (Gemini)",
  bright_boost: "อ่านซับบนพื้นสว่าง", screentrans: "แปลทั้งจอ", hotkeys: "ปุ่มลัด" };
const PATH_PLAY = { pc: "เกมบนคอม", rp: "Remote Play", obs: "การ์ด + OBS", device: "การ์ดตรง" };
const PATH_WATCH = { pc: "จอคอม", tv: "ทีวี", phone: "มือถือ" };
const GAME_NAMES = { gta6: "GTA VI", uncharted: "Uncharted 4", ff16: "Final Fantasy XVI", rdr2: "Red Dead Redemption 2", ff7r: "Final Fantasy VII Remake", zeldaoot: "Zelda: Ocarina of Time", bg3: "Baldur's Gate 3", gta5: "GTA V", aot3: "Attack on Titan 3", ff7rebirth: "Final Fantasy VII Rebirth", "007fl": "007 First Light", dl2: "Dying Light 2", dltb: "Dying Light: The Beast", zeldabotw: "Zelda: Breath of the Wild", fefw: "FE: Fortune's Weave", fefwja: "FE: Fortune's Weave (ซับญี่ปุ่น)", fe3h: "FE: Three Houses", infamousss: "inFAMOUS Second Son", gow3: "God of War III", witcher3: "The Witcher 3", xenobladex: "Xenoblade Chronicles X", p3r: "Persona 3 Reload", p5r: "Persona 5 Royal", fee: "FE: Engage", itt: "It Takes Two", lastguardian: "The Last Guardian", strangerthanheaven: "Stranger Than Heaven", rdr1: "Red Dead Redemption", pragmata: "PRAGMATA", ds2: "Death Stranding 2", re4: "Resident Evil 4", re9: "Resident Evil Requiem", xenoblade1: "Xenoblade Chronicles 1", xenoblade2: "Xenoblade Chronicles 2", xenoblade3: "Xenoblade Chronicles 3", pokemonza: "Pokémon Legends: Z-A", metaphor: "Metaphor: ReFantazio", lm2hd: "Luigi's Mansion 2 HD", crimsondesert: "Crimson Desert", hogwarts: "Hogwarts Legacy", atomicheart: "Atomic Heart", rage2: "RAGE 2", sh2r: "Silent Hill 2", longdark: "The Long Dark", tekken7: "Tekken 7", dbxv1: "Dragon Ball Xenoverse", ds1: "Death Stranding Director's Cut", bloodborne: "Bloodborne", mhs3: "Monster Hunter Stories 3", yakuza0: "Yakuza 0", codmw4: "CoD: Modern Warfare 4", bf6: "Battlefield 6", untildawn: "Until Dawn", fallout4: "Fallout 4", unicornoverlord: "Unicorn Overlord", villageshade: "Village in the Shade", p5rja: "P5R (ซับญี่ปุ่น)" };
const TONE_NAMES = { adult: "ผู้ใหญ่", mid: "กลาง", kid: "เด็ก" };
const FONT_NAMES = { s: "เล็ก", m: "กลาง", l: "ใหญ่", xl: "ใหญ่มาก" };
const FW_NAMES = { ok: "สำเร็จ", fail: "ไม่สำเร็จ", cancel: "ยกเลิก" };

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const nf = (n, d = 0) => (n === null || n === undefined || !Number.isFinite(+n) ? "—" : (+n).toLocaleString("th-TH", { maximumFractionDigits: d, minimumFractionDigits: 0 }));
const shortDay = (d) => { const [, m, dd] = String(d).split("-"); return `${+dd}/${+m}`; };
const pathName = (p) => (p === "skip" ? "กดข้าม" : (() => { const [a, b] = p.split("_"); return `${PATH_PLAY[a] || a} → ${PATH_WATCH[b] || b}`; })());
let win = "d7";
let data = null;

// ---- demo data (?demo=1): fixed sample numbers, so the page can be checked without a key
function demoData() {
  const days = [], dau = [];
  const base = new Date(Date.UTC(2026, 10, 29));
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 29; i >= 0; i--) {
    const d = new Date(base - i * 86400000).toISOString().slice(0, 10);
    const total = Math.round(180 + (29 - i) * 6 + rnd() * 60 + (new Date(d).getUTCDay() % 6 === 0 ? 70 : 0));
    const mac = Math.round(total * 0.12);
    dau.push({ day: d, total, win: total - mac, mac });
    const inst = Math.round(total * 0.82);
    days.push({ day: d, installs: inst, minutes_subs: Math.round(inst * (48 + rnd() * 30)), minutes_open: Math.round(inst * (75 + rnd() * 30)) });
  }
  // demo: evenings and weekends busiest (average active installs per weekday x hour)
  const shape = (d, h) => {
    const evening = Math.exp(-((h - 21) ** 2) / 8) + 0.35 * Math.exp(-((h - 14) ** 2) / 10) + (h < 3 ? 0.25 : 0);
    return evening * (d >= 4 ? 1.35 : 1) * (d === 6 ? 1.1 : 1);
  };
  const weekGrid = (k, n) => Array.from({ length: 7 }, (_, d) => Array.from({ length: 24 }, (_, h) => Math.round(shape(d, h) * k * 0.09 * 10) / 10));
  const weekMin = (k, n) => weekGrid(k, n).map((row) => row.map((v) => Math.round(v * 38 * (n / 7))));
  const agg = (n, k) => ({
    week_installs: weekGrid(k, n), week_minutes: weekMin(k, n),
    hour_minutes: Array.from({ length: 24 }, (_, h) => weekMin(k, n).reduce((a, row) => a + row[h], 0)),
    hour_installs: Array.from({ length: 24 }, (_, h) => Math.round(weekGrid(k, n).reduce((a, row) => a + row[h], 0) / 7 * 10) / 10),
    since: days[30 - n].day, active_installs: Math.round(k * 1.0), install_days: Math.round(k * n * 0.42),
    avg_minutes_subs: 61.4, avg_minutes_open: 92.8, days: days.slice(30 - n),
    sources: [["ps_remote", 46.2], ["game_pc", 21.5], ["obs", 14.1], ["device", 9.8], ["capture_app", 4.6], ["xbox", 2.1], ["browser", 1.0], ["other", 0.7]]
      .map(([source, share]) => ({ source, share, minutes: Math.round(share * k * 9) })),
    games: { gta6: 52000, uncharted: 7400, ff16: 5100 },
    game_usage: [{ game: "gta6", installs: Math.round(k * 0.62), minutes: 52000 * (n / 7) }, { game: "bg3", installs: Math.round(k * 0.14), minutes: 9100 * (n / 7) },
      { game: "uncharted", installs: Math.round(k * 0.09), minutes: 7400 * (n / 7) }, { game: "ff16", installs: Math.round(k * 0.07), minutes: 5100 * (n / 7) }],
    features: { overlay: 88.4, subwin: 21.7, lan_clients: 27.9, qr_opened: 31.2, tv_app: 12.4, read_aloud_system: 8.1,
      read_aloud_gemini: 3.6, bright_boost: 14.9, screentrans: 18.3, hotkeys: 64.0 },
    hotkeys: { toggle: 5100, region: 820, font: 610, subwin: 430, readaloud: 120, screentrans: 960 },
    tone: { adult: Math.round(k * 0.71), mid: Math.round(k * 0.22), kid: Math.round(k * 0.07) },
    font: { s: Math.round(k * 0.1), m: Math.round(k * 0.48), l: Math.round(k * 0.31), xl: Math.round(k * 0.11) },
    funnel: { started: Math.round(k * 0.3), paths: { rp_pc: Math.round(k * 0.11), pc_pc: Math.round(k * 0.08), rp_tv: Math.round(k * 0.04), obs_pc: Math.round(k * 0.03), device_phone: Math.round(k * 0.02), skip: Math.round(k * 0.02) },
      window: Math.round(k * 0.27), band: Math.round(k * 0.24), subs: Math.round(k * 0.22), text: Math.round(k * 0.19), first_sub: Math.round(k * 0.17), first_sub_median_s: 412 },
    autobox: { ok: Math.round(k * 0.4), fail: Math.round(k * 0.1), ok_pct: 80, median_s: 9 },
    quality: [
      { game: "gta6", lines: 412000, hit_pct: 86.3, fast_pct: 11.2, miss_pct: 2.5, latency_p50: 150, latency_p90: 400, tick_ms_p95: 75, skipped_pct: 1.8 },
      { game: "uncharted", lines: 51000, hit_pct: 78.9, fast_pct: 17.4, miss_pct: 3.7, latency_p50: 200, latency_p90: 500, tick_ms_p95: 100, skipped_pct: 2.6 },
      { game: "ff16", lines: 38000, hit_pct: 74.2, fast_pct: 21.0, miss_pct: 4.8, latency_p50: 200, latency_p90: 700, tick_ms_p95: 100, skipped_pct: 3.1 },
    ],
    problems: { crashes_per_100: 1.9, lib_fail_per_100: 0.7, net_fail_per_100: 4.2, crashes: 41, lib_fail: 15, net_fail: 90, reports_sent: 57, ocr_missing_installs_pct: 2.3, firewall_fix: { ok: 31, fail: 6, cancel: 9 } },
    screen: { "<=720p": Math.round(k * 0.04), "1080p": Math.round(k * 0.58), "1440p": Math.round(k * 0.27), "4k+": Math.round(k * 0.11) },
    os: { win: Math.round(k * 0.88), mac: Math.round(k * 0.12) },
    os_ver: { "win-11": Math.round(k * 0.6), "win-10": Math.round(k * 0.28), "mac-15": Math.round(k * 0.09), "mac-14": Math.round(k * 0.03) },
    cpu: { "<=4": Math.round(k * 0.05), "5-8": Math.round(k * 0.31), "9-16": Math.round(k * 0.49), "17+": Math.round(k * 0.15) },
  });
  const newInstalls = dau.map((x, i) => ({ day: x.day, n: i === 0 ? null : Math.round(x.total * (0.06 + rnd() * 0.08)) }));
  const newSum = (n) => newInstalls.slice(30 - n).reduce((a, x) => a + (x.n || 0), 0);
  return { today: "2026-11-29", dau, unique_7d: 612, unique_30d: 1480,
    new_installs: newInstalls, new_7d: newSum(7), new_30d: newSum(30), new_today: newInstalls[29].n, data_start: dau[0].day,
    version_7d: [{ v: "1.8.0", n: 401 }, { v: "1.7.5", n: 188 }, { v: "1.7.4", n: 23 }],
    version_30d: [{ v: "1.7.5", n: 902 }, { v: "1.8.0", n: 455 }, { v: "1.7.4", n: 123 }],
    insights: { d7: agg(7, 612), d30: agg(30, 1480) } };
}

// ---- charts
function tipOn(el) {
  const t = $("#tip");
  el.addEventListener("pointermove", (e) => {
    const s = e.target.closest("[data-tip]");
    if (!s) { t.style.display = "none"; return; }
    t.textContent = s.getAttribute("data-tip");
    t.style.display = "block";
    const x = Math.min(e.clientX + 14, innerWidth - t.offsetWidth - 8);
    t.style.left = `${x}px`;
    t.style.top = `${e.clientY - t.offsetHeight - 10}px`;
  });
  el.addEventListener("pointerleave", () => { t.style.display = "none"; });
}

// an integer axis for 0..max: a 1 / 2 / 5 x 10^n step (at least 1), about 4 steps, top a multiple
function axisTicks(max) {
  const raw = Math.max(1, max) / 4;
  const p = 10 ** Math.floor(Math.log10(raw));
  const step = Math.max(1, [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw));
  return { step, top: step * Math.max(1, Math.ceil(max / step)) };
}
// minutes as people read them: under an hour in minutes, else hours
function fmtDuration(minutes) {
  const m = Number(minutes) || 0;
  return m < 60 ? `${nf(m)} นาที` : `${nf(m / 60, 1)} ชม.`;
}
// one unit for a whole chart, from its largest value (minutes)
function timeUnit(maxMinutes) {
  return maxMinutes < 60 ? { div: 1, name: "นาที", short: "นาที" } : { div: 60, name: "ชั่วโมง", short: "ชม." };
}

// single-series vertical bars: [{label, value, tip}]
function vbars(items, fmt, color = "var(--s1)") {
  if (!items.length) return `<p class="empty">ยังไม่มีข้อมูล</p>`;
  const W = 640, H = 200, L = 40, B = 22, T = 8;
  const max = Math.max(0, ...items.map((x) => x.value));
  const { step, top } = axisTicks(max);
  const bw = (W - L) / items.length;
  const gap = Math.min(4, bw * 0.25);
  const y = (v) => T + (H - T - B) * (1 - v / top);
  let s = `<svg class="vbar" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(items.length)} แท่ง">`;
  for (let v = 0; v <= top; v += step) {
    const yy = y(v);
    s += `<line x1="${L}" x2="${W}" y1="${yy}" y2="${yy}" stroke="var(--grid)"/><text x="${L - 6}" y="${yy + 4}" text-anchor="end">${esc(fmt(v))}</text>`;
  }
  const every = Math.ceil(items.length / 8);
  items.forEach((it, i) => {
    const x = L + i * bw + gap / 2, w = Math.max(1, bw - gap), yy = y(it.value), h = Math.max(0, H - B - yy);
    const r = Math.min(4, w / 2, h);
    s += `<path d="M${x},${H - B} V${yy + r} q0,-${r} ${r},-${r} H${x + w - r} q${r},0 ${r},${r} V${H - B} Z" fill="${color}" data-tip="${esc(it.tip)}"/>`;
    s += `<rect x="${L + i * bw}" y="${T}" width="${bw}" height="${H - T - B}" fill="transparent" data-tip="${esc(it.tip)}"/>`;
    if (i % every === 0 || i === items.length - 1) s += `<text x="${x + w / 2}" y="${H - 6}" text-anchor="middle">${esc(it.label)}</text>`;
  });
  s += `</svg>`;
  s += `<details class="tbl"><summary>ดูเป็นตาราง</summary><div class="tblscroll"><table><tbody>${items.map((it) => `<tr><td>${esc(it.label)}</td><td>${esc(fmt(it.value))}</td></tr>`).join("")}</tbody></table></div></details>`;
  return s;
}

// horizontal bars: [{label, value, text}] scaled to max (or to 100 for percents)
function hbars(rows, { max = null, color = "var(--s1)" } = {}) {
  rows = rows.filter((r) => r.value > 0 || r.keep);
  if (!rows.length) return `<p class="empty">ยังไม่มีข้อมูล</p>`;
  const m = max || Math.max(1, ...rows.map((r) => r.value));
  return `<ul class="hb">${rows.map((r) => `<li data-tip="${esc(r.tip || `${r.label}: ${r.text}`)}"><span class="lab">${esc(r.label)}</span><span class="track"><span class="fill" style="width:${Math.max(0.5, (r.value / m) * 100).toFixed(1)}%;background:${color}"></span></span><span class="val">${esc(r.text)}</span></li>`).join("")}</ul>`;
}
const bucketRows = (obj, names = {}, order = null) => {
  const total = Object.values(obj || {}).reduce((a, b) => a + b, 0);
  const keys = order || Object.keys(obj || {}).sort((a, b) => obj[b] - obj[a]);
  return keys.filter((k) => obj && obj[k]).map((k) => ({ label: names[k] || k, value: obj[k], text: `${nf((obj[k] * 100) / (total || 1), 1)}%`, tip: `${names[k] || k}: ${nf(obj[k])} เครื่อง` }));
};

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

// weekday x hour heatmap: rows Monday..Sunday, 24 hour columns; colour = average active installs
function heatmap(values, minutes) {
  if (!Array.isArray(values) || values.length !== 7) return `<p class="empty">ยังไม่มีข้อมูล</p>`;
  const max = Math.max(0, ...values.flat());
  if (!max) return `<p class="empty">ยังไม่มีข้อมูล</p>`;
  let cells = `<span class="hm-c hm-l"></span>`;
  for (let h = 0; h < 24; h++) cells += `<span class="hm-c hm-h">${h % 3 === 0 ? String(h).padStart(2, "0") : ""}</span>`;
  values.forEach((row, d) => {
    cells += `<span class="hm-c hm-l">${DAY_SHORT[d]}</span>`;
    row.forEach((v, h) => {
      const a = v > 0 ? 0.12 + 0.88 * (v / max) : 0;
      const m = minutes && minutes[d] ? minutes[d][h] : 0;
      cells += `<span class="hm-c hm-v" style="background:${v > 0 ? `rgba(61,74,102,${a.toFixed(2)})` : "var(--surface2)"}" data-tip="${esc(`${DAY_TH[d]} ${String(h).padStart(2, "0")}:00–${String((h + 1) % 24).padStart(2, "0")}:00 · เฉลี่ย ${nf(v, 1)} เครื่อง · รวม ${nf(m)} นาที`)}"></span>`;
    });
  });
  const table = `<details class="tbl"><summary>ดูเป็นตาราง</summary><div class="tblscroll"><table><thead><tr><th></th>${Array.from({ length: 24 }, (_, h) => `<th>${h}</th>`).join("")}</tr></thead><tbody>${values.map((row, d) => `<tr><td>${DAY_SHORT[d]}</td>${row.map((v) => `<td>${nf(v, 1)}</td>`).join("")}</tr>`).join("")}</tbody></table></div></details>`;
  return `<div class="hm-scroll"><div class="hm" role="img" aria-label="จำนวนเครื่องเฉลี่ยต่อชั่วโมงในแต่ละวันของสัปดาห์">${cells}</div></div>
    <div class="hm-key"><span>น้อย</span><i></i><span>มาก (เฉลี่ย ${nf(max, 1)} เครื่อง)</span></div>${table}`;
}
// ---- sortable tables: sorted and filtered in the page, never fetched again
const ARROW = '<svg viewBox="0 0 12 12" aria-hidden="true"><path d="M3 4.5L6 7.5 9 4.5"/></svg>';
const tables = {};  // id -> {cols, rows, sort: {key, dir}, q}
function sortTable(id, cols, rows, { sort = null, search = false } = {}) {
  const t = tables[id] || { sort: sort || { key: cols[1] ? cols[1].key : cols[0].key, dir: -1 }, q: "" };
  Object.assign(t, { cols, rows });
  tables[id] = t;
  const filter = search ? `<div class="tfilter"><input type="search" data-tsearch="${id}" placeholder="ค้นหา" aria-label="ค้นหาในตาราง" value="${esc(t.q)}"><span data-tcount="${id}"></span></div>` : "";
  return `${filter}<div class="tblscroll"><table id="${id}"><thead><tr></tr></thead><tbody></tbody></table></div>`;
}
function drawTable(id) {
  const t = tables[id], el = $(`#${id}`);
  if (!t || !el || !el.tHead) return;  // not in the page (or a test stand-in without tables)
  el.tHead.rows[0].innerHTML = t.cols.map((c) => `<th class="${c.num ? "n" : ""}"${t.sort.key === c.key ? ` aria-sort="${t.sort.dir < 0 ? "descending" : "ascending"}"` : ""}><button type="button" data-tsort="${id}" data-k="${c.key}">${esc(c.label)}${ARROW}</button></th>`).join("");
  const q = t.q.trim().toLowerCase();
  const list = t.rows.filter((r) => !q || String(r[t.cols[0].key]).toLowerCase().includes(q)).sort((a, b) => {
    const x = a[t.sort.key], y = b[t.sort.key];
    if (x === null || x === undefined) return 1;
    if (y === null || y === undefined) return -1;
    return (typeof x === "string" ? x.localeCompare(y, "th") : x - y) * t.sort.dir;
  });
  el.tBodies[0].innerHTML = list.length ? list.map((r) => `<tr>${t.cols.map((c) => `<td class="${c.num ? "n" : ""}">${c.fmt ? c.fmt(r) : `<b>${esc(r[c.key])}</b>`}</td>`).join("")}</tr>`).join("")
    : `<tr><td colspan="${t.cols.length}">ไม่มีข้อมูล</td></tr>`;
  const cnt = document.querySelector(`[data-tcount="${id}"]`);
  if (cnt) cnt.textContent = `${list.length} รายการ`;
}
const onDoc = (type, fn) => { if (typeof document.addEventListener === "function") document.addEventListener(type, fn); };
onDoc("click", (e) => {
  const b = e.target.closest("button[data-tsort]");
  if (!b) return;
  const t = tables[b.dataset.tsort], k = b.dataset.k;
  const first = t.cols.find((c) => c.key === k);
  t.sort = { key: k, dir: t.sort.key === k ? -t.sort.dir : (first && first.num ? -1 : 1) };
  drawTable(b.dataset.tsort);
});
onDoc("input", (e) => {
  const id = e.target.dataset && e.target.dataset.tsearch;
  if (!id) return;
  tables[id].q = e.target.value;
  drawTable(id);
});
const pctCell = (v, low = null) => (v === null || v === undefined ? "—" : `<span class="meter"><i style="width:${Math.max(0, Math.min(100, v))}%"></i></span><span class="${low !== null && v < low ? "low" : ""}">${nf(v, 1)}%</span>`);

const card = (title, sub, body, wide = false) => `<section class="card${wide ? " wide" : ""}"><h2>${esc(title)}</h2>${sub ? `<p class="sub">${esc(sub)}</p>` : ""}${body}</section>`;
let fetchedAt = null;

function render() {
  const d = data, I = (d.insights || {})[win] || null;
  const n = win === "d7" ? 7 : 30;
  $("#asof").textContent = `ถึงวันที่ ${d.today} · ${n} วันล่าสุด · ไม่ระบุตัวตน · สลับช่วงเวลาและเรียงตารางไม่ต้องโหลดใหม่`;
  const dau = (d.dau || []).slice(-n);
  const today = dau.length ? dau[dau.length - 1].total : 0;
  const subsMinutes = I ? I.days.reduce((a, x) => a + x.minutes_subs, 0) : 0;
  let h = location.search.includes("demo=1") ? `<span class="demo">ข้อมูลตัวอย่าง (demo)</span>` : "";
  h += `<div class="tiles">
    <div class="tile"><span>เครื่องที่เปิดวันนี้</span><b>${nf(today)}</b><em>${dau.length > 1 ? `${today - dau[dau.length - 2].total >= 0 ? "+" : ""}${nf(today - dau[dau.length - 2].total)} จากเมื่อวาน` : "นับจากการตรวจอัปเดต"}</em></div>
    <div class="tile"><span>เครื่องไม่ซ้ำ ${n} วัน</span><b>${nf(win === "d7" ? d.unique_7d : d.unique_30d)}</b><em>ส่งสรุปรายวัน ${nf(I && I.active_installs)} เครื่อง</em></div>
    <div class="tile"><span>เปิดซับเฉลี่ย / เครื่อง / วัน</span><b>${nf(I && I.avg_minutes_subs, 1)} <small style="font-size:14px;font-weight:400">นาที</small></b><em>เปิดโปรแกรม ${nf(I && I.avg_minutes_open, 1)} นาที</em></div>
    <div class="tile"><span>เครื่องใหม่ ${n} วัน</span><b>${nf(win === "d7" ? d.new_7d : d.new_30d)}</b><em>วันนี้ ${d.new_today === null || d.new_today === undefined ? "—" : nf(d.new_today)} เครื่อง</em></div>
    <div class="tile"><span>เวลาซับรวม</span><b>${esc(fmtDuration(subsMinutes))}</b><em>${n} วัน</em></div>
  </div>`;
  const at = (d.insights_at || {})[win];
  if (I && d.insights_error && at) {
    h += `<p class="empty" role="status">สรุปรายวันใช้ข้อมูลที่คำนวณไว้เมื่อ ${esc(new Date(at).toLocaleString("th-TH", { timeZone: "Asia/Bangkok" }))} (ตอนนี้คำนวณใหม่ไม่ได้: ${esc(d.insights_error)})</p>`;
  }
  if (!I && d.insights_error) {
    h += `<p class="empty" role="alert">อ่านสรุปรายวันไม่ได้ (ข้อมูลยังถูกเก็บอยู่ แต่หน้านี้ดึงมาแสดงไม่ได้): ${esc(d.insights_error)}</p>`;
  }
  h += `<div class="sgrid">`;
  h += card("เครื่องที่เปิดโปรแกรมต่อวัน", "Windows + Mac (ตาราง seen)",
    vbars(dau.map((x) => ({ label: shortDay(x.day), value: x.total, tip: `${x.day}: ${nf(x.total)} เครื่อง (Windows ${nf(x.win)} · Mac ${nf(x.mac)})` })), (v) => nf(v)));
  const newRows = (d.new_installs || []).slice(-n);
  h += card("เครื่องใหม่ต่อวัน", "เครื่องที่เปิดโปรแกรมเป็นครั้งแรก (นับจากรหัสสุ่มของเครื่อง: ลง Windows ใหม่ / เปลี่ยนเครื่อง = เครื่องใหม่)",
    newRows.length ? vbars(newRows.map((x) => {
      const all = (dau.find((y) => y.day === x.day) || {}).total || 0;
      return { label: shortDay(x.day), value: x.n || 0, tip: x.n === null ? `${x.day}: ยังนับไม่ได้ (วันแรกที่เริ่มเก็บข้อมูล ทุกเครื่องดูเป็นเครื่องใหม่)` : `${x.day}: ใหม่ ${nf(x.n)} · กลับมาใช้ ${nf(Math.max(0, all - x.n))} เครื่อง` };
    }), (v) => nf(v), "var(--s4)") : `<p class="empty">ยังไม่มีข้อมูล</p>`);
  const du = timeUnit(I ? Math.max(0, ...I.days.map((x) => x.minutes_subs)) : 0);
  h += card("เวลาที่เปิดซับต่อวัน", `รวมทุกเครื่องที่ส่งสรุป · หน่วย: ${du.name}`,
    I ? vbars(I.days.map((x) => ({ label: shortDay(x.day), value: x.minutes_subs / du.div, tip: `${x.day}: ${fmtDuration(x.minutes_subs)} จาก ${nf(x.installs)} เครื่อง` })), (v) => nf(v), "var(--s2)") : `<p class="empty">ยังไม่มีข้อมูล</p>`);
  if (I) {
    const q = new Map((I.quality || []).map((g) => [g.game, g]));
    const ids = [...new Set([...(I.game_usage || []).map((g) => g.game), ...q.keys()])];
    const rows = ids.map((id) => {
      const u = (I.game_usage || []).find((g) => g.game === id) || {}, k = q.get(id) || {};
      return { name: GAME_NAMES[id] || id, installs: u.installs ?? null, minutes: u.minutes ?? null,
        avg: u.installs ? u.minutes / u.installs : null, hit: k.hit_pct ?? null, fast: k.fast_pct ?? null, miss: k.miss_pct ?? null,
        p50: k.latency_p50 ?? null, p90: k.latency_p90 ?? null, lines: k.lines ?? null };
    });
    const dash = (v, f) => (v === null || v === undefined ? "—" : f(v));
    h += card("ต่อเกม", `${n} วัน · กดหัวคอลัมน์เพื่อเรียง (เรียงในหน้านี้ ไม่โหลดใหม่) · สีส้ม = เจอในคลังน้อยกว่า 70% ควรแปลเพิ่ม`,
      sortTable("tGames", [
        { key: "name", label: "เกม" },
        { key: "installs", label: "เครื่อง", num: 1, fmt: (r) => dash(r.installs, nf) },
        { key: "minutes", label: "เวลารวม", num: 1, fmt: (r) => dash(r.minutes, fmtDuration) },
        { key: "avg", label: "เฉลี่ย / เครื่อง", num: 1, fmt: (r) => dash(r.avg, fmtDuration) },
        { key: "hit", label: "เจอในคลัง", num: 1, fmt: (r) => pctCell(r.hit, 70) },
        { key: "fast", label: "แปลเร็ว", num: 1, fmt: (r) => dash(r.fast, (v) => `${nf(v, 1)}%`) },
        { key: "miss", label: "แปลไม่ได้", num: 1, fmt: (r) => dash(r.miss, (v) => `${nf(v, 1)}%`) },
        { key: "p50", label: "หน่วง p50", num: 1, fmt: (r) => dash(r.p50, (v) => `${nf(v)} ms`) },
        { key: "p90", label: "หน่วง p90", num: 1, fmt: (r) => dash(r.p90, (v) => `${nf(v)} ms`) },
      ], rows, { sort: { key: "installs", dir: -1 }, search: true }), true);
  }
  if (I) {
    const peak = peakText(I.week_minutes);
    const hu = timeUnit(Math.max(0, ...(I.hour_minutes || [0])));
    h += card("ช่วงเวลาที่ใช้", `เวลาไทย · สีคือจำนวนเครื่องเฉลี่ยที่เปิดซับในชั่วโมงนั้น${peak ? ` · คนใช้มากสุด ${peak}` : ""}`,
      heatmap(I.week_installs, I.week_minutes)
      + `<p class="sub" style="margin-top:14px">เวลาที่เปิดซับรวม แยกตามชั่วโมงของวัน (หน่วย: ${hu.name})</p>`
      + vbars((I.hour_minutes || []).map((m, hr) => ({ label: `${String(hr).padStart(2, "0")}`, value: m / hu.div, tip: `${String(hr).padStart(2, "0")}:00–${String((hr + 1) % 24).padStart(2, "0")}:00: ${fmtDuration(m)} · เฉลี่ย ${nf((I.hour_installs || [])[hr], 1)} เครื่อง/วัน` })), (v) => nf(v), "var(--s2)"), true);
    h += card("แหล่งภาพ", "สัดส่วนนาทีที่เปิดซับ", hbars(I.sources.map((s) => ({ label: SRC_NAMES[s.source] || s.source, value: s.share, text: `${nf(s.share, 1)}%`, tip: `${SRC_NAMES[s.source] || s.source}: ${fmtDuration(s.minutes)}` })), { max: 100 }));
    h += card("ฟีเจอร์ที่ใช้", "เปอร์เซ็นต์ของเครื่องที่ใช้อย่างน้อยหนึ่งครั้ง", hbars(Object.keys(FEATURE_NAMES).map((k) => ({ label: FEATURE_NAMES[k], value: I.features[k] || 0, text: `${nf(I.features[k], 1)}%` })).sort((a, b) => b.value - a.value), { max: 100 }));
    const f = I.funnel, st = Math.max(1, f.started);
    const fr = [["started", "ตอบหน้าเริ่มต้น"], ["window", "เลือกหน้าต่าง"], ["band", "ตั้งกรอบซับ"], ["subs", "เปิดซับ"], ["text", "อ่านเจอข้อความ"], ["first_sub", "ซับไทยบรรทัดแรก"]];
    h += card("ขั้นเริ่มต้น (เครื่องใหม่)", `ซับไทยบรรทัดแรกใช้เวลา (ค่ากลาง) ${f.first_sub_median_s === null ? "—" : `${nf(f.first_sub_median_s / 60, 1)} นาที`} · หากรอบอัตโนมัติสำเร็จ ${nf(I.autobox.ok_pct, 1)}% (${nf(I.autobox.median_s)} วิ)`,
      hbars(fr.map(([k, label]) => ({ label, value: f[k], keep: true, text: `${nf(f[k])} · ${nf((f[k] * 100) / st)}%` })), { max: st, color: "var(--s1)" })
      + `<p class="sub" style="margin-top:14px">เส้นทางที่เลือก</p>` + hbars(Object.entries(f.paths).sort((a, b) => b[1] - a[1]).map(([p, c]) => ({ label: pathName(p), value: c, text: nf(c) })), { color: "var(--s4)" }), true);
    const p = I.problems;
    const fw = Object.entries(p.firewall_fix || {}).map(([k, v]) => `${FW_NAMES[k] || k} ${nf(v)}`).join(" · ") || "—";
    h += card("ปัญหา", `ต่อ 100 เครื่อง-วัน · แก้ไฟร์วอลล์: ${fw}`, `<div class="kv">
      <div class="${p.crashes_per_100 > 5 ? "bad" : ""}"><b>${nf(p.crashes_per_100, 1)}</b><span>โปรแกรมมีปัญหา (${nf(p.crashes)} ครั้ง)</span></div>
      <div><b>${nf(p.lib_fail_per_100, 1)}</b><span>คลังคำแปลมีปัญหา</span></div>
      <div><b>${nf(p.net_fail_per_100, 1)}</b><span>ต่อเน็ตไม่ได้</span></div>
      <div><b>${nf(p.ocr_missing_installs_pct, 1)}%</b><span>เครื่องที่ไม่มี OCR</span></div>
      <div><b>${nf(p.reports_sent)}</b><span>รายงานที่ส่ง</span></div>
      <div><b>${nf(Object.values(I.hotkeys || {}).reduce((a, b) => a + b, 0))}</b><span>กดปุ่มลัด</span></div></div>`);
    h += card("ระดับภาษา และขนาดตัวอักษร", "เครื่องไม่ซ้ำ ค่าล่าสุด", `<p class="sub" style="margin-top:10px">ระดับภาษา</p>` + hbars(bucketRows(I.tone, TONE_NAMES, ["adult", "mid", "kid"]), { color: "var(--s2)" }) + `<p class="sub" style="margin-top:14px">ขนาดตัวอักษร</p>` + hbars(bucketRows(I.font, FONT_NAMES, ["s", "m", "l", "xl"]), { color: "var(--s4)" }));
    h += card("ขนาดจอ", "เครื่องไม่ซ้ำ", hbars(bucketRows(I.screen, {}, ["<=720p", "1080p", "1440p", "4k+"])));
    h += card("ระบบ", "เครื่องไม่ซ้ำ", hbars(bucketRows(I.os_ver, { "win-11": "Windows 11", "win-10": "Windows 10", "mac-15": "macOS 15", "mac-14": "macOS 14", "mac-13": "macOS 13", "mac-26": "macOS 26" })));
    h += card("CPU", "จำนวนเธรด", hbars(bucketRows(I.cpu, { "<=4": "≤4 เธรด", "5-8": "5–8 เธรด", "9-16": "9–16 เธรด", "17+": "17+ เธรด" }, ["<=4", "5-8", "9-16", "17+"])));
  }
  const vers = (win === "d7" ? d.version_7d : d.version_30d) || [];
  const vt = vers.reduce((a, v) => a + v.n, 0) || 1;
  h += card("เวอร์ชันโปรแกรม", "เครื่องไม่ซ้ำ", sortTable("tVers", [
    { key: "v", label: "เวอร์ชัน" },
    { key: "n", label: "เครื่อง", num: 1, fmt: (r) => nf(r.n) },
    { key: "pct", label: "สัดส่วน", num: 1, fmt: (r) => pctCell(r.pct) },
  ], vers.map((v) => ({ v: `v${v.v}`, n: v.n, pct: (v.n * 100) / vt })), { sort: { key: "n", dir: -1 } }));
  h += `</div>`;
  const dash = $("#dash");
  dash.innerHTML = h;
  dash.hidden = false;
  Object.keys(tables).forEach(drawTable);
  if ($("#fresh")) $("#fresh").textContent = fetchedAt ? `ข้อมูลเมื่อ ${fetchedAt.toLocaleTimeString("th-TH", { hour: "2-digit", minute: "2-digit" })} น.` : "";
}

function setWin(w) {
  win = w;
  document.querySelectorAll(".seg button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.win === w)));
  if (data) render();
}
document.querySelectorAll(".seg button").forEach((b) => b.addEventListener("click", () => setWin(b.dataset.win)));
tipOn(document.body);

function getKey() { try { return localStorage.getItem(KEY_STORE) || ""; } catch (_) { return ""; } }
function setKey(k) { try { if (k) localStorage.setItem(KEY_STORE, k); else localStorage.removeItem(KEY_STORE); } catch (_) { /* private mode */ } }
function showLogin(msg) {
  $("#dash").hidden = true;
  $("#login").hidden = false;
  $("#logout").hidden = true;
  $("#err").textContent = msg || "";
}
async function load(key) {
  try {
    const r = await fetch("/api/usage", { headers: { Authorization: `Bearer ${key}` }, cache: "no-store" });
    if (r.status === 404) { setKey(""); showLogin("กุญแจไม่ถูกต้อง"); return; }
    if (!r.ok) { showLogin(`โหลดไม่ได้ (HTTP ${r.status})`); return; }
    data = await r.json();
    fetchedAt = new Date();
    $("#login").hidden = true;
    $("#logout").hidden = false;
    render();
  } catch (e) {
    showLogin("โหลดไม่ได้ — เช็คเน็ตแล้วลองใหม่");
  }
}
$("#keyform").addEventListener("submit", (e) => {
  e.preventDefault();
  const k = $("#key").value.trim();
  if (!k) return;
  setKey(k);
  load(k);
});
$("#logout").addEventListener("click", () => { setKey(""); data = null; showLogin(""); });

// signed in through Cloudflare Access (the back office): /api/admin/usage needs no key; else
// (Access not set up yet) the USAGE_KEY login against /api/usage
async function loadAdmin() {
  try {
    const r = await fetch("/api/admin/usage", { cache: "no-store", credentials: "same-origin" });
    if (!r.ok) return false;
    data = await r.json();
    fetchedAt = new Date();
    $("#login").hidden = true;
    render();
    return true;
  } catch (_) {
    return false;
  }
}
// the one fetch of this page happens here and on "โหลดใหม่" only
const reloadBtn = $("#reload");
if (reloadBtn && reloadBtn.addEventListener) reloadBtn.addEventListener("click", async () => {
  const b = $("#reload");
  b.setAttribute("aria-busy", "true"); b.disabled = true;
  try {
    if (new URLSearchParams(location.search).get("demo") === "1") { data = demoData(); fetchedAt = new Date(); render(); }
    else if (!(await loadAdmin()) && getKey()) await load(getKey());
  } finally { b.removeAttribute("aria-busy"); b.disabled = false; }
});
if (new URLSearchParams(location.search).get("demo") === "1") {
  data = demoData();
  fetchedAt = new Date();
  document.querySelectorAll("nav.tabs a").forEach((a) => { if (a.id !== "statsLink") a.href = a.getAttribute("href").replace("/admin/", "/admin/?demo=1"); });
  $("#home").href = "/admin/?demo=1";
  render();
} else {
  loadAdmin().then((ok) => {
    if (ok) return;
    if (getKey()) load(getKey());
    else showLogin("");
  });
}
