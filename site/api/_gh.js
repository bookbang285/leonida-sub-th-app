// Vercel (leonida-sub-th-app.vercel.app) is an UPDATE-ONLY responder now: only apps <= 1.6.12
// still call it (1.6.13+ use https://www.leonidasubth.com/api on Cloudflare Pages).
// It holds no secrets, calls no upstream and has no token. /api/policy tells old apps the
// minimum version (-> "update required" card); every other route answers 410.
"use strict";

const DEFAULT_MIN_APP = "1.7.0";  // a stable release that exists: never above what old apps can install
const GONE_MESSAGE = "โปรแกรมเวอร์ชันนี้เลิกใช้แล้ว — กรุณาอัปเดตโปรแกรม";

function send(res, status, obj, headers = {}) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(JSON.stringify(obj));
}

function minApp() {
  const v = String(process.env.MIN_APP_VERSION || "").trim();
  return /^\d+\.\d+\.\d+$/.test(v) ? v : DEFAULT_MIN_APP;
}

async function gone(req, res) {
  send(res, 410, { message: GONE_MESSAGE }, { "Cache-Control": "public, max-age=300, s-maxage=300" });
}

async function policy(req, res) {
  if (req.method !== "GET" && req.method !== "HEAD") {
    return send(res, 405, { message: "method not allowed" }, { Allow: "GET, HEAD" });
  }
  send(res, 200, { min_app: minApp() },
    { "Cache-Control": "public, max-age=60, s-maxage=300, stale-while-revalidate=3600" });
}

module.exports = { DEFAULT_MIN_APP, GONE_MESSAGE, gone, policy, minApp };
