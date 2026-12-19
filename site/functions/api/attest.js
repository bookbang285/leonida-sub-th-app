// POST /api/attest {v, app:"ios", keyId, attestation, cid, pub} -> an iOS App Attest key, stored in
// D1 attest_keys. Cloudflare Pages only (no Vercel wrapper: 404 there). Logic in ../_lib/gh.js.
import { pagesHandler } from "../_lib/pages.js";

export const onRequest = pagesHandler("attest");
