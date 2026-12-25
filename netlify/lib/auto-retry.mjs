import { isTransient } from "./llm.mjs";
const HOUR = 36e5, MAX = 3;
// One failed render to send again, or null. Waits 3h, 6h, then 12h (long
// enough for a daily quota to reset) and never while another is rendering.
export function pickAutoRetry(items, now = Date.now()) {
  if (items.some((i) => i.status === "rendering")) return null;
  return items.find((i) => i.status === "failed" && !i.cloudinary && (i.autoRetries || 0) < MAX &&
    isTransient(i.error || "") && now - new Date(i.failedAt) >= 3 * HOUR * 2 ** (i.autoRetries || 0)) || null;
}
export const retryPatch = (it, now = Date.now()) => ({
  status: "rendering", autoRetries: (it.autoRetries || 0) + 1, error: null, renderStartedAt: null, failedAt: null, failedStage: null,
  publishAt: new Date(Math.max(+new Date(it.publishAt), now + HOUR)).toISOString(),
});
