// GET /api/attest/challenge -> a one-use App Attest challenge (D1 attest_challenge, 300 s).
// Cloudflare Pages only (no Vercel wrapper: 404 there). Logic in ../../_lib/gh.js.
import { pagesHandler } from "../../_lib/pages.js";

export const onRequest = pagesHandler("attest-challenge");
