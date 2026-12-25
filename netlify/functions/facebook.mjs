import { safe } from "../lib/safe.mjs";
import { facebookStatus } from "../lib/facebook.mjs";
// Read-only Facebook Page connection status for the Queue page (no secrets exposed).
export default safe(async () => Response.json(facebookStatus(), { headers: { "cache-control": "no-store" } }));
export const config = { path: ["/api/facebook", "/api/facebook/*"] };
