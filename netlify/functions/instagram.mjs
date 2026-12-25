import { safe } from "../lib/safe.mjs";
import { instagramConfigured } from "../lib/instagram.mjs";
export default safe(async () => Response.json({ configured: instagramConfigured() }, { headers: { "cache-control": "no-store" } }));
export const config = { path: "/api/instagram" };
