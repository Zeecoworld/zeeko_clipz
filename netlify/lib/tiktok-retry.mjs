// Automatic retry for failed TikTok posts: up to 3 more tries, 15 min / 1 h / 3 h apart.
// Only failures that happened BEFORE any video bytes were sent are retried,
// so a video can never be posted twice. Others keep the manual button.
const WAIT_MIN = [15, 60, 180];
const SAFE = /token refresh failed|\/post\/publish\/video\/init\/|creator_info/i;

export function tiktokRetryDue(it, now = Date.now()) {
  const t = it?.platforms?.tiktok, tries = it?.tiktokRetries || 0;
  if (t?.status !== "failed" || !it.cloudinary || !["posted", "ready", "failed"].includes(it.status)) return false;
  if (tries >= WAIT_MIN.length || !SAFE.test(t.error || "")) return false;
  return now - new Date(t.failedAt || 0).getTime() >= WAIT_MIN[tries] * 60000;
}
