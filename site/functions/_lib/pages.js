// Cloudflare Pages Functions adapter for the GitHub proxy (logic: ./gh.js, shared with Vercel's site/api).
// Maps a Pages `context` (Web Request + env) <-> the core's {status, headers, body}.
// Env (Pages project -> Settings -> Variables and Secrets): GH_TOKEN (secret), MIN_APP_VERSION,
// REPORT_SECRET (secret, optional; same value as on Vercel), REPORT_TOKEN_REQUIRED (optional),
// USAGE_KEY (secret, optional) + D1 binding USAGE_DB for the anonymous usage count (docs/usage-stats.md),
// LIBKEY_MASTER + LIBKEY_PEPPER (secrets) for /api/libkey (docs/cloudflare-pages.md).
import core from "./gh.js";

// vercel.json adds these to every response, functions included; Pages' _headers file only
// applies to static assets, so function responses get them here.
export const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

// Origin for asset urls: the request's own host (never x-forwarded-host). Always https like
// the Vercel version, except for local `wrangler pages dev`.
export function baseUrl(request) {
  const u = new URL(request.url);
  if (u.hostname === "localhost" || u.hostname === "127.0.0.1") return u.origin;
  return `https://${u.host}`;
}

// CF-Connecting-IP is set by Cloudflare's edge (clients cannot forge it).
export function clientIp(request) {
  return String(request.headers.get("CF-Connecting-IP") || "").trim() || "?";
}

// Reads the body as text, counting characters like the Vercel version, and stops reading
// as soon as `limit` is passed (413) instead of buffering an arbitrary upload.
export async function readJson(request, limit) {
  let raw = "";
  if (request.body) {
    const reader = request.body.getReader();
    const dec = new TextDecoder();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      raw += dec.decode(value, { stream: true });
      if (raw.length > limit) {
        reader.cancel().catch(() => {});
        throw core.httpError(413, "too large");
      }
    }
    raw += dec.decode();
  }
  return core.parseJsonObject(raw, limit);
}

function query(url, k) {
  // Vercel turns ?id=1&id=2 into "1,2" (then refused by the validators); do the same
  return url.searchParams.getAll(k).join(",");
}

export function toResponse(out, method) {
  const headers = new Headers(out.headers);
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) if (!headers.has(k)) headers.set(k, v);
  const body = method === "HEAD" || out.body === null || out.body === undefined ? null : out.body;
  return new Response(body, { status: out.status, headers });
}

// Pages Functions run in front of Cloudflare's CDN cache, so the `s-maxage` that Vercel's CDN
// honours does nothing on its own. `edgeCache` keeps successful GET responses in the colo's
// Cache API for their s-maxage (Cloudflare honours s-maxage on cache.put), so /api/releases
// does not hit GitHub on every app start. The Cache API is a no-op on *.pages.dev; it works
// on the custom domain.
// The cache key is the route's own parameters only (cacheKey(url)): other query parameters
// never make a new key, so junk like ?x=1, ?x=2 ... cannot turn every request into a GitHub call.
async function cached(context, compute, cacheKey) {
  const { request } = context;
  const cache = request.method === "GET" && typeof caches !== "undefined" && caches.default;
  if (!cache) return compute();
  const url = new URL(request.url);
  const key = new Request(cacheKey ? cacheKey(url) : url.toString(), { method: "GET" });
  try {
    const hit = await cache.match(key);
    if (hit) return hit;
  } catch (_) { /* cache unavailable: fall through */ }
  const res = await compute();
  if (res.status === 200 && /s-maxage=\d+/.test(res.headers.get("Cache-Control") || "")) {
    const put = cache.put(key, res.clone()).catch(() => {});
    if (context.waitUntil) context.waitUntil(put);
  }
  return res;
}

// route name (key of core routes) -> Pages `onRequest` handler (all methods: the core
// answers 405 itself, exactly like the Vercel functions)
// /api/releases: only ?game matters (the base url in the answer follows the host: the origin
// stays in the key)
export function releasesCacheKey(url) {
  return `${url.origin}${url.pathname}?game=${encodeURIComponent(query(url, "game"))}`;
}

// The API answers only on the site's own host (ALLOWED_HOSTS: comma-separated, for previews /
// tests; localhost / 127.0.0.1 for `wrangler pages dev`). Any other host (the *.pages.dev
// name, a domain pointed here by someone else) gets a plain 404. The back office is never
// served on another host than www, whatever ALLOWED_HOSTS says.
export const SITE_HOST = "www.leonidasubth.com";
const LOCAL_HOSTS = ["localhost", "127.0.0.1"];
export function hostAllowed(url, env, route) {
  const h = url.hostname.toLowerCase();
  if (LOCAL_HOSTS.includes(h) || h === SITE_HOST) return true;
  if (route === "admin") return false;
  const extra = String((env && env.ALLOWED_HOSTS) || "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  return extra.includes(h);
}

export function pagesHandler(route, { edgeCache = false, cacheKey = undefined } = {}) {
  return async function onRequest(context) {
    const { request, env } = context;
    const url = new URL(request.url);
    if (!hostAllowed(url, env, route)) {
      return toResponse(core.json(404, { message: "not found" }, { "Cache-Control": "no-store" }), request.method);
    }
    const run = async () => toResponse(await core.handle(route, {
      method: request.method,
      query: (k) => query(url, k),
      env: env || {},
      get ip() { return clientIp(request); },
      get base() { return baseUrl(request); },
      get country() { return (request.cf && request.cf.country) || ""; },  // Cloudflare geo; never the IP
      readJson: (limit) => readJson(request, limit),
      header: (k) => String(request.headers.get(k) || ""),
      // /api/admin/[[path]]: the rest of the path ("settings", "audit", ...)
      subpath: [].concat((context.params && context.params.path) || []).join("/"),
      waitUntil: typeof context.waitUntil === "function" ? (p) => context.waitUntil(p) : undefined,
    }), request.method);
    return edgeCache ? cached(context, run, cacheKey) : run();
  };
}

export { core };
