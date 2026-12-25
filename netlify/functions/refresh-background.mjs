// Background function: may run up to 15 minutes, returns 202 immediately.
// Realtime USA-only money-habits/mystery refresh; skips when data is under ~2.5h old unless
// forced from the Ideas tab (?force=1).
import { load, refresh } from "../lib/generate.mjs";
export default async (req) => {
  const force = new URL(req.url).searchParams.get("force") === "1";
  const cur = await load();
  if (!force && cur && Date.now() - new Date(cur.updatedAt) < 2.5 * 60 * 60 * 1000) return;
  await refresh();
};
