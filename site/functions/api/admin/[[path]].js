// /api/admin/* -> the back office API (../../_lib/gh.js route "admin", ../../_lib/admin.js).
// Cloudflare Pages only, behind Cloudflare Access: every request needs a valid Access JWT of an
// ADMIN_EMAILS address (docs/backoffice.md). Vercel has no such file: there it is a plain 404.
import { pagesHandler } from "../../_lib/pages.js";

export const onRequest = pagesHandler("admin");
