// Automatic selection runner: after a realtime refresh (or the Ideas
// tab's "Auto-select now" button), move the highest-spark ideas into
// video production under the caps in lib/autoselect.mjs. Persists an
// auto-select log + UI settings in the chibi-ideas store; never throws
// into the refresh path (a failed dispatch just retries next refresh,
// because the story is only recorded once actually queued).
import { getStore } from "@netlify/blobs";
import { parseAutoSelectConfig, planAutoSelection, nicheTrendRanking } from "./autoselect.mjs";
import { listItems, listPostedHistory } from "./queue.mjs";
import { buildQueueItem, enqueueItems } from "./enqueue.mjs";

const kv = () => getStore("chibi-ideas");
export const loadAutoSelectLog = async () => (await kv().get("auto-select-log", { type: "json" }).catch(() => null)) || [];
export const loadAutoSelectSettings = async () => (await kv().get("auto-select-settings", { type: "json" }).catch(() => null)) || {};
export async function saveAutoSelectSettings(patch) {
  const next = { ...(await loadAutoSelectSettings()), ...patch, updatedAt: new Date().toISOString() };
  await kv().setJSON("auto-select-settings", next);
  return next;
}
export const autoSelectConfig = async (env = process.env) =>
  parseAutoSelectConfig(env, await loadAutoSelectSettings());

const publicConfig = (c) => ({
  enabled: c.enabled, review: c.review, minSpark: c.minSpark,
  maxPerDay: c.maxPerDay, minPerDay: c.minPerDay, longEvery: c.longEvery, topNiches: c.topNiches,
  slots: c.slots, timeZone: c.timeZone,
});

/**
 * Run one auto-selection pass over spark-scored ideas. Returns a summary
 * {config, queued: [{id,title,spark,length,publishAt,reason,status}],
 *  skipped, todayCount, capLeft, error} and annotates matched ideas in
 * place with autoQueued/autoQueuedAt/queueId for the Ideas tab.
 */
export async function runAutoSelect(ideas = [], { now = Date.now(), env = process.env } = {}) {
  const config = await autoSelectConfig(env);
  const summary = { config: publicConfig(config), queued: [], skipped: [], todayCount: 0, capLeft: 0, error: null, at: new Date(now).toISOString(),
    nicheRanking: nicheTrendRanking(ideas, { minSpark: config.minSpark }) };
  try {
    const [items, history, autoLog] = await Promise.all([listItems(), listPostedHistory(200), loadAutoSelectLog()]);
    const plan = planAutoSelection({ ideas, items, history, autoLog, config, now });
    summary.skipped = plan.skipped.slice(0, 12);
    summary.nicheRanking = plan.nicheRanking;
    summary.todayCount = plan.todayCount;
    summary.capLeft = plan.capLeft;
    if (!plan.selected.length) return summary;

    const at = new Date(now).toISOString();
    const queueItems = plan.selected.map(({ idea, length, publishAt, reason, nicheRank, nicheStrength }) => buildQueueItem(
      { ...idea, length },
      {
        publishAt,
        status: config.review ? "draft" : "rendering",
        autoSelect: { spark: idea.spark, sparkReason: idea.sparkReason || "", reason, selectedAt: at, review: config.review, nicheRank, nicheStrength },
        now: at, env,
      },
    ));
    // Drafts (review hold) persist without dispatching; live picks dispatch
    // first so a GitHub failure queues nothing and retries next refresh.
    await enqueueItems(queueItems, { dispatch: !config.review });

    const entries = queueItems.map((item, i) => ({
      at, status: config.review ? "draft" : "queued", id: item.id,
      title: item.idea.title, query: item.idea.query, niche: item.idea.niche,
      country: item.idea.country, spark: plan.selected[i].idea.spark,
      nicheRank: plan.selected[i].nicheRank, nicheStrength: plan.selected[i].nicheStrength,
      length: item.lengthMode, publishAt: item.publishAt, reason: plan.selected[i].reason,
    }));
    await kv().setJSON("auto-select-log", [...autoLog, ...entries].slice(-100)).catch(() => {});
    for (const [i, item] of queueItems.entries()) {
      const idea = plan.selected[i].idea;
      idea.autoQueued = true; idea.autoQueuedAt = at; idea.queueId = item.id;
      idea.autoQueueStatus = config.review ? "draft" : "queued";
    }
    summary.queued = entries;
    summary.todayCount += entries.length;
    summary.capLeft = Math.max(0, summary.capLeft - entries.length);
    return summary;
  } catch (e) {
    summary.error = String(e?.message || e).slice(0, 300);
    console.warn("Auto-select failed (nothing queued, retries next refresh):", summary.error);
    return summary;
  }
}

/** Annotate ideas already auto-queued in earlier refreshes (by log), so
 *  cards keep their "auto-queued" label across refreshes. */
export function annotateAutoQueued(ideas = [], autoLog = []) {
  for (const idea of ideas) {
    const hit = [...autoLog].reverse().find((e) =>
      (e.status === "queued" || e.status === "draft") &&
      (e.query && idea.query && e.query.toLowerCase() === idea.query.toLowerCase() ||
       e.title && idea.title && e.title.toLowerCase() === idea.title.toLowerCase()));
    if (hit) { idea.autoQueued = true; idea.autoQueuedAt = hit.at; idea.queueId = hit.id; idea.autoQueueStatus = hit.status; }
  }
  return ideas;
}
