import { safe } from "../lib/safe.mjs";
import { tiktokStatus } from "../lib/tiktok.mjs";
// Read-only TikTok connection status for the Queue page (no secrets exposed).
export default safe(async () => Response.json(tiktokStatus(), { headers: { "cache-control": "no-store" } }));
export const config = { path: ["/api/tiktok", "/api/tiktok/*"] };
