// GET /api/games -> the game list from games.json in the private repo (validated).
// Cloudflare Pages Function; logic in ../_lib/gh.js (same code as Vercel's site/api/games.js).
import { pagesHandler } from "../_lib/pages.js";

// no edge cache: games.json is kept in memory (../_lib/gh.js gamesList) and the answer can
// differ per machine (X-Machine-Code)
export const onRequest = pagesHandler("games");
