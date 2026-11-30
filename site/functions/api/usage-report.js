// POST /api/usage-report {i, v, os, days} -> 204: the 1.8 app's daily anonymous usage summary,
// strictly validated (../_lib/usage_report.js) and stored in the D1 binding USAGE_DB table daily
// (docs/usage-stats.md). Invalid -> 422. Never cached.
// Cloudflare Pages Function; logic in ../_lib/gh.js (same code as Vercel's site/api/usage-report.js).
import { pagesHandler } from "../_lib/pages.js";

export const onRequest = pagesHandler("usage-report");
