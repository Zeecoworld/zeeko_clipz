// Shared queue-item creation + render dispatch, used by the manual Queue
// action (functions/queue.mjs) and automatic selection
// (lib/autoselect-run.mjs) so both paths build identical items.
import { randomUUID } from "node:crypto";
import { putItem } from "./queue.mjs";
import { pickFormat, pickPlatforms, normalizeNiche } from "./config.mjs";
import { contentFingerprint } from "./production.mjs";
import { getGithubToken, clearTokenCache, appConfigured } from "./github-auth.mjs";

const clip = (v, n) => String(v ?? "").slice(0, n);

const CHUNK = 5; // videos per render run; bigger requests start several runs in parallel
export async function dispatchRender(all, { fetchFn = fetch, env = process.env } = {}) {
  const { GITHUB_REPO } = env;
  if (!GITHUB_REPO) throw new Error("GITHUB_REPO is not set in Netlify.");
  const send = async (token, items) => fetchFn(`https://api.github.com/repos/${GITHUB_REPO}/dispatches`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "chibi-story-engine" },
    body: JSON.stringify({ event_type: "render-videos", client_payload: { payload: JSON.stringify({ items: items.map(({ id, idea }) => ({ id, idea })) }) } }),
  });
  for (let k = 0; k < all.length; k += CHUNK) {
    const items = all.slice(k, k + CHUNK);
    let r = await send(await getGithubToken({ env, fetchFn }), items);
    // A GitHub App token can be revoked/expire early: mint a fresh one once and retry.
    if (r.status === 401 && appConfigured(env)) { clearTokenCache(); r = await send(await getGithubToken({ env, fetchFn }), items); }
    if (r.status !== 204) throw new Error(`GitHub answered ${r.status}: ${(await r.text()).slice(0, 200)}${r.status === 403 || r.status === 404 ? " (the app/token needs Contents: write on this repo)" : ""}`);
  }
}

/**
 * Build one queue item from an idea. opts: publishAt (ISO), status
 * ("rendering" default, "draft" for auto-select review hold), batch
 * autoDeleteAfterPost fallback, autoSelect stamp {spark, reason, ...}.
 */
export function buildQueueItem(i, { publishAt, status = "rendering", autoDeleteAfterPost: batchAutoDelete, autoSelect = null, now = new Date().toISOString(), env = process.env } = {}) {
  // Auto-delete toggle: per-idea boolean wins, then a batch-level boolean
  // on the payload; absent = env/default (AUTO_DELETE_AFTER_POST, on).
  const autoDeleteAfterPost = typeof i.autoDeleteAfterPost === "boolean" ? i.autoDeleteAfterPost
    : typeof batchAutoDelete === "boolean" ? batchAutoDelete : undefined;
  const autoDeleteQueueItem = typeof i.autoDeleteQueueItem === "boolean" ? i.autoDeleteQueueItem : undefined;
  const idea = {
    title: clip(i.title, 100), hook: clip(i.hook, 300), short: clip(i.short, 300), why: clip(i.why, 300),
    whyNow: clip(i.whyNow, 300), query: clip(i.query, 100), format: clip(i.format, 40),
    thumbnail: clip(i.thumbnail, 60), pillar: clip(i.pillar, 60),
    // Niche (id/label/alias clamped; "auto" kept for worker rotation) and
    // the nonfiction fact-check note travel with the idea to the worker.
    niche: normalizeNiche(i.niche), factCheckNote: clip(i.factCheckNote, 600),
    contentWarning: clip(i.contentWarning, 300) || null,
    country: clip(i.country, 8) || "ALL", countries: Array.isArray(i.countries) ? i.countries.slice(0, 4) : [],
    source: clip(i.source, 80), trendSignal: clip(i.trendSignal, 200), url: clip(i.url, 500),
    hashtags: Array.isArray(i.hashtags) ? i.hashtags.slice(0, 8) : [],
    spark: Number.isFinite(Number(i.spark)) ? Math.round(Number(i.spark)) : null,
    ...(autoDeleteAfterPost !== undefined ? { autoDeleteAfterPost } : {}),
    ...(autoDeleteQueueItem !== undefined ? { autoDeleteQueueItem } : {}),
    length: pickFormat(i), platforms: pickPlatforms(i, env),
  };
  return {
    id: randomUUID().slice(0, 8), status, createdAt: now, updatedAt: now,
    // Item-level copies too: netlify/lib/autodelete.mjs checks the item
    // before idea.*, and the Queue UI reads them here.
    ...(autoDeleteAfterPost !== undefined ? { autoDeleteAfterPost } : {}),
    ...(autoDeleteQueueItem !== undefined ? { autoDeleteQueueItem } : {}),
    ...(autoSelect ? { autoSelect } : {}),
    publishAt: new Date(publishAt).toISOString(),
    fingerprint: contentFingerprint(i),
    idea, lengthMode: idea.length, platforms: {
      youtube: { status: idea.platforms.includes("youtube") ? "pending" : "skipped" },
      tiktok: { status: idea.platforms.includes("tiktok") ? "pending" : "skipped" },
      facebook: { status: idea.platforms.includes("facebook") ? "pending" : "skipped" },
      instagram: { status: idea.platforms.includes("instagram") ? "pending" : "skipped" },
    },
  };
}

/** Dispatch renders (unless draft/review hold) and persist items.
 *  Dispatch-first matches the original manual path: a GitHub failure
 *  leaves nothing half-queued, and auto-select simply retries next
 *  refresh because the story was never recorded as queued. */
export async function enqueueItems(items, { dispatch = true } = {}) {
  if (dispatch) await dispatchRender(items);
  await Promise.all(items.map(putItem));
  return items;
}
