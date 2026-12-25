import { listItems, patchItem, attemptAutoDelete } from "../lib/queue.mjs";
import { dispatchRender } from "../lib/enqueue.mjs";
import { pickAutoRetry, retryPatch } from "../lib/auto-retry.mjs";
import { tiktokRetryDue } from "../lib/tiktok-retry.mjs";
import { shouldDelete } from "../lib/autodelete.mjs";
// Runs every 15 minutes: posts videos whose scheduled time has arrived, and
// retries Cloudinary auto-deletes + queue-card removals that failed
// earlier (delete-only: this
// sweep never re-posts; the state machine in lib/autodelete.mjs decides, and
// manual-fallback / failed / pending platforms keep their MP4).
export default async () => {
  const now = Date.now();
  let started = 0, deleteRetries = 0;
  const items = await listItems();
  const again = pickAutoRetry(items, now);
  if (again) {
    try { await dispatchRender([again]); await patchItem(again.id, retryPatch(again, now)); }
    catch (e) { console.warn(`[${again.id}] Auto-retry could not start: ${e.message}`); }
  }
  for (const it of items.filter((i) => i !== again)) {
    let status = it.status;
    if (status === "posting" && now - new Date(it.updatedAt) > 30 * 60 * 1000) {
      await patchItem(it.id, { status: "failed", failedAt: new Date().toISOString(), error: "Posting timed out. Use Retry." });
      status = "failed";
    }
    // A render that never reports back would otherwise sit in "rendering"
    // forever. The GitHub job is capped at 4h, so 5h of silence means it is dead.
    if (status === "rendering" && now - new Date(it.updatedAt) > 5 * 60 * 60 * 1000) {
      await patchItem(it.id, { status: "failed", failedAt: new Date().toISOString(), error: "No word from the render server for 5 hours. Check the GitHub Actions log, then use Retry." });
      continue;
    }
    // Failed TikTok upload: try again on its own (same request as the Retry button).
    if (tiktokRetryDue(it, now) && started < 3) {
      started++;
      await patchItem(it.id, { tiktokRetries: (it.tiktokRetries || 0) + 1, platforms: { ...it.platforms, tiktok: { status: "posting", postingAt: new Date().toISOString() } } });
      await fetch(`${process.env.URL}/.netlify/functions/post-video-background`, { method: "POST", headers: { "x-worker-secret": process.env.WORKER_SECRET || "", "content-type": "application/json" }, body: JSON.stringify({ id: it.id, tiktokOnly: true }) });
      continue;
    }
    // Auto-delete retry: eligible (every selected platform confirmed with an
    // id) but the Cloudinary asset is still there because a destroy failed,
    // or a legacy item was never cleaned up. Capped per run; attempts and
    // the AUTO_DELETE_MAX_ATTEMPTS ceiling live on the item.
    const decision = status !== "posting" && status !== "ready" ? shouldDelete(it) : null;
    if (decision && deleteRetries < 3 && (decision.delete || decision.queueRemove?.pending)) {
      deleteRetries++;
      try {
        const r = await attemptAutoDelete(it);
        console.log(`[${it.id}] ${r.report}`);
      } catch (e) {
        console.warn(`[${it.id}] Auto-delete retry could not be recorded (will retry next run): ${String(e.message).slice(0, 200)}`);
      }
      continue;
    }
    if (status === "ready" && it.cloudinary && !it.tiktokChoice && new Date(it.publishAt) <= now && started < 3) {
      started++;
      await fetch(`${process.env.URL}/.netlify/functions/post-video-background`, { method: "POST", headers: { "x-worker-secret": process.env.WORKER_SECRET || "", "content-type": "application/json" }, body: JSON.stringify({ id: it.id }) });
    }
  }
};
export const config = { schedule: "*/15 * * * *" };
