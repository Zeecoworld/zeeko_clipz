// Auto-delete state-machine tests (no network, no API keys).
// Run: node worker/tools/autodelete-test.mjs
// Covers lib/autodelete.mjs: delete ONLY when every selected platform
// confirmed posted with a platform id; manual fallbacks keep the MP4;
// toggles, already-deleted no-op, destroy-failure retry state, thumbnail
// keep/delete. Destroy/persist are injected fakes.
import assert from "node:assert/strict";
import {
  shouldDelete, runAutoDelete, applyDeleteOutcome, autoDeleteEnabled,
  autoDeleteThumbnailEnabled, autoDeleteQueueItemEnabled, selectedPlatforms,
  platformConfirmation, postedHistoryEntry,
} from "../../netlify/lib/autodelete.mjs";

let passed = 0;
const ok = (name, fn) => Promise.resolve().then(fn).then(() => { passed++; console.log("ok -", name); });

const base = (over = {}) => ({
  id: "v1",
  idea: { title: "T", platforms: ["youtube", "tiktok"] },
  cloudinary: { url: "https://res.cloudinary.com/x/video/upload/chibi-v1.mp4", publicId: "chibi-stories/chibi-v1" },
  thumbnail: { url: "https://res.cloudinary.com/x/image/upload/thumb-v1.jpg", publicId: "chibi-thumbnails/thumb-v1", spec: { text: "T" } },
  thumbnailStatus: "set",
  caption: "cap", hashtags: ["truecrime"],
  platforms: {
    youtube: { status: "posted", id: "yt123", url: "https://youtube.com/shorts/yt123" },
    tiktok: { status: "posted", postId: "tt456", publishId: "pub1", privacyLevel: "PUBLIC_TO_EVERYONE" },
  },
  youtubeId: "yt123",
  ...over,
});
const withTt = (tt) => base({ platforms: { youtube: { status: "posted", id: "yt123" }, tiktok: tt } });
const withYt = (yt) => base({ platforms: { youtube: yt, tiktok: { status: "posted", postId: "tt456" } }, youtubeId: yt.id || null });

// Fake effects recording calls + persisted patches.
const fakes = ({ failVideo = 0, failThumb = 0 } = {}) => {
  const calls = { video: [], thumb: [], patches: [] };
  return {
    calls,
    destroyVideo: async (pid) => { calls.video.push(pid); if (calls.video.length <= failVideo) throw new Error("Cloudinary delete failed: boom"); return "ok"; },
    destroyThumbnail: async (pid) => { calls.thumb.push(pid); if (calls.thumb.length <= failThumb) throw new Error("Cloudinary thumbnail delete failed: boom"); return "ok"; },
    persist: async (patch) => { calls.patches.push(patch); },
  };
};

await ok("both platforms confirmed with ids -> delete, metadata kept, thumbnail kept by default", async () => {
  const d = shouldDelete(base(), {});
  assert.equal(d.delete, true); assert.equal(d.eligible, true); assert.equal(d.reason, "all_confirmed");
  assert.equal(d.deleteThumbnail, false);
  const f = fakes();
  const r = await runAutoDelete(base(), { env: {}, ...f, now: "2026-12-16T10:00:00.000Z" });
  assert.deepEqual(f.calls.video, ["chibi-stories/chibi-v1"]);
  assert.deepEqual(f.calls.thumb, []);
  assert.equal(r.patch.cloudinary, null); assert.equal(r.patch.cloudinaryDeleted, true);
  assert.equal(r.patch.autoDelete.deletedAt, "2026-12-16T10:00:00.000Z");
  assert.equal(r.patch.autoDelete.cloudinaryDeleted, true);
  assert.equal(r.patch.autoDelete.attempts, 1); assert.equal(r.patch.autoDelete.lastError, null);
  assert.match(r.report, /Cloudinary video deleted.*YouTube yt123.*TikTok tt456.*thumbnail kept/);
  assert.equal(r.patch.journal.at(-1).line, r.report);
  // Metadata/report survive: patch touches no caption/platforms/title fields.
  for (const k of ["caption", "hashtags", "platforms", "idea", "thumbnail"]) assert.ok(!(k in r.patch), k);
});

await ok("one platform failed -> keep", () => {
  for (const prod of [withTt({ status: "failed", error: "nope", note: "MP4+caption saved for manual upload" }), withYt({ status: "failed", error: "nope" })]) {
    const d = shouldDelete(prod, {});
    assert.equal(d.delete, false); assert.equal(d.eligible, false); assert.equal(d.blocking.length, 1);
  }
});

await ok("one platform pending / posting / processing -> keep", () => {
  for (const status of ["pending", "posting", "processing"]) {
    const d = shouldDelete(withTt({ status, publishId: "pub1" }), {});
    assert.equal(d.delete, false, status); assert.match(d.report, /kept on Cloudinary/);
  }
  assert.equal(shouldDelete(withYt({ status: "pending" }), {}).delete, false);
});

await ok("manual fallback -> keep (inbox, not_configured, manual note)", async () => {
  for (const tt of [
    { status: "inbox", publishId: "pub1", id: "pub1", note: "Sent to the TikTok app inbox; finish posting in the app." },
    { status: "not_configured", note: "not configured - MP4+caption saved for manual upload" },
    { status: "failed", note: "MP4+caption saved for manual upload" },
  ]) {
    const d = shouldDelete(withTt(tt), {});
    assert.equal(d.delete, false, tt.status); assert.equal(d.reason, "manual_fallback");
    const f = fakes();
    const r = await runAutoDelete(withTt(tt), { env: {}, ...f });
    assert.equal(r.attempted, false); assert.deepEqual(f.calls.video, []);
    assert.equal(r.patch.autoDelete.eligible, false);
    assert.match(r.patch.autoDelete.report, /manual fallback/);
  }
});

await ok("TikTok SELF_ONLY counts only when actually posted with an id", () => {
  assert.equal(shouldDelete(withTt({ status: "posted", postId: "tt9", privacyLevel: "SELF_ONLY" }), {}).delete, true);
  // PUBLISH_COMPLETE confirmed but no public post id (private): publishId is the confirmation id.
  assert.equal(shouldDelete(withTt({ status: "posted", postId: null, publishId: "pub9", privacyLevel: "SELF_ONLY" }), {}).delete, true);
  // Posted claim without any id never deletes; same for YouTube.
  const d = shouldDelete(withTt({ status: "posted", privacyLevel: "SELF_ONLY" }), {});
  assert.equal(d.delete, false); assert.equal(d.blocking[0].reason, "missing_platform_id");
  assert.equal(shouldDelete(withYt({ status: "posted" }), {}).delete, false);
});

await ok("single-platform selected + that one confirmed -> delete; other platform irrelevant", () => {
  const ytOnly = base({ idea: { platforms: ["youtube"] }, platforms: { youtube: { status: "posted", id: "yt123" }, tiktok: { status: "skipped" } } });
  assert.deepEqual(selectedPlatforms(ytOnly), ["youtube"]);
  assert.equal(shouldDelete(ytOnly, {}).delete, true);
  const ttOnly = base({ idea: { platforms: ["tiktok"] }, platforms: { youtube: { status: "skipped" }, tiktok: { status: "posted", postId: "tt456" } }, youtubeId: null });
  assert.equal(shouldDelete(ttOnly, {}).delete, true);
  // Selected but skipped status (inconsistent record) still blocks.
  const bad = base({ idea: { platforms: ["youtube", "tiktok"] }, platforms: { youtube: { status: "posted", id: "yt123" }, tiktok: { status: "skipped" } } });
  assert.equal(shouldDelete(bad, {}).delete, false);
  // No idea.platforms: derive from status map; no map at all: both (pickPlatforms default).
  assert.deepEqual(selectedPlatforms({ platforms: { youtube: { status: "posted" }, tiktok: { status: "skipped" } } }), ["youtube"]);
  assert.deepEqual(selectedPlatforms({}), ["youtube", "tiktok"]);
});

await ok("toggle off -> keep (env, per-item override beats env both ways)", () => {
  assert.equal(autoDeleteEnabled(base(), {}), true); // default ON
  assert.equal(shouldDelete(base(), { AUTO_DELETE_AFTER_POST: "off" }).delete, false);
  assert.equal(shouldDelete(base(), { AUTO_DELETE_AFTER_POST: "off" }).reason, "disabled");
  assert.equal(shouldDelete(base({ autoDeleteAfterPost: false }), {}).delete, false);
  assert.equal(shouldDelete(base({ idea: { platforms: ["youtube", "tiktok"], autoDeleteAfterPost: false } }), { AUTO_DELETE_AFTER_POST: "on" }).delete, false);
  assert.equal(shouldDelete(base({ autoDeleteAfterPost: true }), { AUTO_DELETE_AFTER_POST: "off" }).delete, true);
  // A persisted env-sourced snapshot does not pin the toggle: env still wins later.
  const snap = base({ autoDelete: { enabled: true, source: "env", attempts: 0 } });
  assert.equal(shouldDelete(snap, { AUTO_DELETE_AFTER_POST: "off" }).delete, false);
});

await ok("already deleted -> no-op (destroy never called, report preserved)", async () => {
  const gone = base({ cloudinary: null, cloudinaryDeleted: true, autoDelete: { enabled: true, source: "default", eligible: true, deletedAt: "2026-12-16T09:00:00Z", cloudinaryDeleted: true, attempts: 1, report: "Auto-delete: Cloudinary video deleted (YouTube yt123, TikTok tt456 confirmed); thumbnail kept. Metadata/report kept.", reason: "deleted" } });
  const d = shouldDelete(gone, {});
  assert.equal(d.delete, false); assert.equal(d.reason, "already_deleted"); assert.equal(d.eligible, true);
  const f = fakes();
  const r = await runAutoDelete(gone, { env: {}, ...f });
  assert.equal(r.attempted, false); assert.deepEqual(f.calls.video, []); assert.deepEqual(f.calls.thumb, []);
  assert.equal(r.patch.autoDelete.report, gone.autoDelete.report);
  assert.ok(!("journal" in r.patch)); // no journal spam on repeat evaluations
});

await ok("delete failure -> retry state (asset kept, attempts/lastError, next run retries, then succeeds)", async () => {
  const f = fakes({ failVideo: 1 });
  const r1 = await runAutoDelete(base(), { env: {}, ...f, now: "2026-12-16T10:00:00.000Z" });
  assert.equal(r1.attempted, true); assert.match(r1.error, /boom/);
  assert.ok(!("cloudinary" in r1.patch)); // asset record kept for the retry
  assert.equal(r1.patch.autoDelete.attempts, 1);
  assert.match(r1.patch.autoDelete.lastError, /boom/);
  assert.equal(r1.patch.autoDelete.eligible, true);
  assert.equal(r1.patch.autoDelete.deletedAt, null);
  assert.equal(r1.patch.autoDelete.reason, "delete_failed");
  assert.match(r1.patch.cleanupError, /boom/);
  assert.match(r1.report, /attempt 1\/5.*retry/);
  // post-due sweep re-evaluates the persisted item: still eligible, retries destroy only.
  const d2 = shouldDelete(r1.item, {});
  assert.equal(d2.delete, true); assert.equal(d2.attempts, 1);
  const r2 = await runAutoDelete(r1.item, { env: {}, ...f, now: "2026-12-16T10:15:00Z" });
  assert.equal(r2.videoDeleted, true); assert.equal(r2.patch.autoDelete.attempts, 2);
  assert.equal(r2.patch.autoDelete.lastError, null); assert.equal(r2.patch.cleanupError, null);
  assert.equal(f.calls.video.length, 2);
});

await ok("retry ceiling -> keep with retry_exhausted, no further destroy attempts", async () => {
  const exhausted = base({ autoDelete: { enabled: true, source: "default", attempts: 5, lastError: "boom" } });
  const d = shouldDelete(exhausted, {});
  assert.equal(d.delete, false); assert.equal(d.reason, "retry_exhausted"); assert.equal(d.eligible, true);
  const f = fakes();
  const r = await runAutoDelete(exhausted, { env: {}, ...f });
  assert.equal(r.attempted, false); assert.deepEqual(f.calls.video, []);
  assert.equal(shouldDelete(base({ autoDelete: { attempts: 2 } }), { AUTO_DELETE_MAX_ATTEMPTS: "2" }).reason, "retry_exhausted");
  assert.equal(shouldDelete(base({ autoDelete: { attempts: 2 } }), { AUTO_DELETE_MAX_ATTEMPTS: "9" }).delete, true);
});

await ok("thumbnail: kept by default, deleted with video only when AUTO_DELETE_THUMBNAIL on and set ok", async () => {
  assert.equal(autoDeleteThumbnailEnabled(base(), {}), false);
  const f = fakes();
  const r = await runAutoDelete(base(), { env: { AUTO_DELETE_THUMBNAIL: "on" }, ...f, now: "2026-12-16T10:00:00.000Z" });
  assert.deepEqual(f.calls.thumb, ["chibi-thumbnails/thumb-v1"]);
  assert.equal(r.patch.autoDelete.thumbnailDeleted, true);
  assert.equal(r.patch.thumbnail.deletedAt, "2026-12-16T10:00:00.000Z");
  assert.equal(r.patch.thumbnail.spec.text, "T"); // thumbnail metadata kept
  // Thumbnail set failed on YouTube -> asset kept for manual use even with toggle on.
  const failedSet = base({ thumbnailStatus: "failed: YouTube refused the thumbnail" });
  assert.equal(shouldDelete(failedSet, { AUTO_DELETE_THUMBNAIL: "on" }).deleteThumbnail, false);
  assert.equal(shouldDelete(failedSet, { AUTO_DELETE_THUMBNAIL: "on" }).delete, true); // video still goes
  // Per-item thumbnail override.
  assert.equal(shouldDelete(base({ autoDeleteThumbnail: true }), {}).deleteThumbnail, true);
});

await ok("thumbnail delete failure after video deleted -> thumbnail-only retry, video not re-destroyed", async () => {
  const f = fakes({ failThumb: 1 });
  const env = { AUTO_DELETE_THUMBNAIL: "on" };
  const r1 = await runAutoDelete(base(), { env, ...f, now: "2026-12-16T10:00:00.000Z" });
  assert.equal(r1.videoDeleted, true); assert.equal(r1.thumbnailDeleted, false);
  assert.equal(r1.patch.autoDelete.thumbnailPending, true);
  assert.equal(r1.patch.autoDelete.reason, "thumbnail_delete_failed");
  const d2 = shouldDelete(r1.item, env);
  assert.equal(d2.delete, true); assert.equal(d2.reason, "thumbnail_pending"); assert.equal(d2.videoPending, false);
  const r2 = await runAutoDelete(r1.item, { env, ...f, now: "2026-12-16T10:15:00Z" });
  assert.equal(r2.thumbnailDeleted, true);
  assert.equal(f.calls.video.length, 1); assert.equal(f.calls.thumb.length, 2);
});

await ok("keep decision persists status + journal once per reason change", async () => {
  const f = fakes();
  const pending = withTt({ status: "pending" });
  const r1 = await runAutoDelete(pending, { env: {}, ...f, now: "2026-12-16T10:00:00.000Z" });
  assert.equal(r1.patch.autoDelete.enabled, true);
  assert.equal(r1.patch.autoDelete.eligible, false);
  assert.equal(r1.patch.journal.length, 1);
  const r2 = await runAutoDelete(r1.item, { env: {}, ...f, now: "2026-12-16T10:05:00Z" });
  assert.ok(!("journal" in r2.patch)); // same reason: no spam
  const r3 = await runAutoDelete({ ...r1.item, platforms: { youtube: { status: "posted", id: "yt123" }, tiktok: { status: "inbox", publishId: "p" } } }, { env: {}, ...f });
  assert.equal(r3.patch.journal.length, 2); // reason changed -> journaled
});

await ok("pure outcome transition + confirmation helper shapes", () => {
  const d = shouldDelete(base(), {});
  const { autoDelete, patch } = applyDeleteOutcome(base(), d, { error: "x".repeat(400), now: "2026-12-16T10:00:00.000Z" });
  assert.equal(autoDelete.attempts, 1); assert.equal(autoDelete.lastError.length, 300);
  assert.ok(!("cloudinary" in patch));
  const c = platformConfirmation(withTt({ status: "inbox", publishId: "p1" }), "tiktok");
  assert.deepEqual([c.confirmed, c.manualFallback, c.reason], [false, true, "manual_fallback"]);
  // Cloudinary URL without public_id cannot be destroyed: keep + say so.
  const noPid = base({ cloudinary: { url: "https://res.cloudinary.com/x/video/upload/chibi-v1.mp4" } });
  assert.equal(shouldDelete(noPid, {}).reason, "missing_public_id");
  assert.equal(shouldDelete(noPid, {}).delete, false);
});

// ---- Queue-card removal + posted history ----
const qfakes = ({ failHistory = 0, failRemove = 0, ...rest } = {}) => {
  const f = fakes(rest);
  f.calls.history = []; f.calls.removed = [];
  f.appendHistory = async (e) => { f.calls.history.push(e); if (f.calls.history.length <= failHistory) throw new Error("history write boom"); };
  f.removeQueueItem = async (id) => { f.calls.removed.push(id); if (f.calls.removed.length <= failRemove) throw new Error("remove boom"); };
  return f;
};

await ok("queue removal: both confirmed + file deleted -> history kept, card removed", async () => {
  const f = qfakes();
  const prod = base({ idea: { title: "T", query: "t story", niche: "money-habits", country: "US", platforms: ["youtube", "tiktok"] }, postedAt: "2026-12-16T09:00:00.000Z" });
  const r = await runAutoDelete(prod, { env: {}, ...f, now: "2026-12-16T10:00:00.000Z" });
  assert.equal(r.videoDeleted, true); assert.equal(r.queueRemoved, true);
  assert.deepEqual(f.calls.removed, ["v1"]);
  assert.equal(f.calls.history.length, 1);
  const h = f.calls.history[0];
  assert.equal(h.title, "T"); assert.equal(h.niche, "money-habits");
  assert.equal(h.platforms.youtube.id, "yt123"); assert.equal(h.platforms.tiktok.id, "tt456");
  assert.equal(h.postedAt, "2026-12-16T09:00:00.000Z");
  assert.equal(h.fileDeletedAt, "2026-12-16T10:00:00.000Z");
  assert.equal(h.queueDeletedAt, "2026-12-16T10:00:00.000Z");
  assert.match(r.report, /Queue card removed; posted-history entry kept/);
});

await ok("queue removal: one platform failed/pending/manual -> card stays", async () => {
  for (const prod of [
    withTt({ status: "failed", error: "nope" }),
    withTt({ status: "pending" }),
    withTt({ status: "inbox", publishId: "p1", id: "p1" }),
    withTt({ status: "not_configured", note: "manual upload" }),
    withYt({ status: "posted" }), // no id
  ]) {
    const f = qfakes();
    const r = await runAutoDelete(prod, { env: {}, ...f });
    assert.equal(r.queueRemoved, false);
    assert.deepEqual(f.calls.removed, []); assert.deepEqual(f.calls.history, []);
    assert.equal(shouldDelete(prod, {}).queueRemove.pending, false);
  }
});

await ok("queue removal: toggle off keeps card; file-toggle off keeps card as file handle", async () => {
  assert.equal(autoDeleteQueueItemEnabled(base(), {}), true);
  assert.equal(autoDeleteQueueItemEnabled(base(), { AUTO_DELETE_QUEUE_ITEM: "off" }), false);
  const f1 = qfakes();
  const r1 = await runAutoDelete(base(), { env: { AUTO_DELETE_QUEUE_ITEM: "off" }, ...f1 });
  assert.equal(r1.videoDeleted, true); assert.equal(r1.queueRemoved, false);
  assert.deepEqual(f1.calls.removed, []);
  const f2 = qfakes();
  const r2 = await runAutoDelete(base(), { env: { AUTO_DELETE_AFTER_POST: "off" }, ...f2 });
  assert.equal(r2.queueRemoved, false);
  assert.equal(r2.decision.queueRemove.reason, "file_kept_by_toggle");
  assert.deepEqual(f2.calls.video, []); // file kept too
});

await ok("queue removal: failed file destroy keeps card; retry sweep then removes it", async () => {
  const f = qfakes({ failVideo: 1 });
  const r1 = await runAutoDelete(base(), { env: {}, ...f, now: "2026-12-16T10:00:00.000Z" });
  assert.equal(r1.videoDeleted, false); assert.equal(r1.queueRemoved, false);
  assert.deepEqual(f.calls.removed, []);
  const r2 = await runAutoDelete(r1.item, { env: {}, ...f, now: "2026-12-16T10:15:00.000Z" });
  assert.equal(r2.videoDeleted, true); assert.equal(r2.queueRemoved, true);
  assert.deepEqual(f.calls.removed, ["v1"]);
});

await ok("queue removal: legacy already-deleted item is cleaned by the sweep path", async () => {
  const gone = base({ cloudinary: null, cloudinaryDeleted: true, autoDelete: { deletedAt: "2026-12-16T09:30:00.000Z", attempts: 1 } });
  assert.equal(shouldDelete(gone, {}).delete, false);
  assert.equal(shouldDelete(gone, {}).queueRemove.pending, true);
  const f = qfakes();
  const r = await runAutoDelete(gone, { env: {}, ...f, now: "2026-12-16T10:00:00.000Z" });
  assert.equal(r.queueRemoved, true);
  assert.deepEqual(f.calls.video, []); // no re-destroy
  assert.equal(f.calls.history[0].fileDeletedAt, "2026-12-16T09:30:00.000Z");
});

await ok("queue removal: history write failure keeps card; next sweep retries", async () => {
  const gone = base({ cloudinary: null, cloudinaryDeleted: true, autoDelete: { deletedAt: "2026-12-16T09:30:00.000Z", attempts: 1 } });
  const f = qfakes({ failHistory: 1 });
  const r1 = await runAutoDelete(gone, { env: {}, ...f });
  assert.equal(r1.queueRemoved, false);
  assert.deepEqual(f.calls.removed, []); // card never removed before history lands
  assert.match(r1.report, /queue-card removal failed/);
  const r2 = await runAutoDelete(r1.item, { env: {}, ...f });
  assert.equal(r2.queueRemoved, true);
});

await ok("postedHistoryEntry is slim and carries platform ids/urls", () => {
  const h = postedHistoryEntry(base({ idea: { title: "T", query: "q", niche: "money-facts", platforms: ["youtube"] }, autoSelect: { spark: 88 } }), { now: "2026-12-16T10:00:00.000Z" });
  assert.equal(h.spark, 88); assert.equal(h.autoSelected, true);
  assert.ok(h.platforms.youtube.id); assert.ok(!("tiktok" in h.platforms));
  assert.ok(!("caption" in h) && !("script" in h) && !("cloudinary" in h));
});


await ok("facebook: 3-platform selection deletes only when FB also confirms", async () => {
  const three = (fb) => base({
    idea: { title: "T", platforms: ["youtube", "tiktok", "facebook"] },
    platforms: { youtube: { status: "posted", id: "yt123" }, tiktok: { status: "posted", postId: "tt456" }, facebook: fb },
  });
  assert.equal(shouldDelete(three({ status: "posted", videoId: "fb789", url: "https://www.facebook.com/reel/fb789" }), {}).delete, true);
  for (const fb of [{ status: "pending" }, { status: "processing", videoId: "fb789" }, { status: "failed", error: "x" },
    { status: "not_configured", note: "not configured - MP4+caption saved for manual upload" }, { status: "posted" }]) {
    const d = shouldDelete(three(fb), {});
    assert.equal(d.delete, false, JSON.stringify(fb));
    assert.equal(d.queueRemove.pending, false);
    assert.ok(d.blocking.some((c) => c.platform === "facebook"));
  }
  assert.match(shouldDelete(three({ status: "posted", videoId: "fb789" }), {}).report, /Facebook fb789/);
  const h = postedHistoryEntry(three({ status: "posted", videoId: "fb789" }), { now: "2026-12-16T10:00:00.000Z" });
  assert.equal(h.platforms.facebook.id, "fb789");
  assert.equal(h.platforms.facebook.url, "https://www.facebook.com/reel/fb789");
});

await ok("facebook: FB-only selection and legacy default exclude Facebook", () => {
  const fbOnly = base({ idea: { platforms: ["facebook"] }, youtubeId: null,
    platforms: { youtube: { status: "skipped" }, tiktok: { status: "skipped" }, facebook: { status: "posted", videoId: "fb1" } } });
  assert.equal(shouldDelete(fbOnly, {}).delete, true);
  assert.deepEqual(selectedPlatforms({}), ["youtube", "tiktok"]); // legacy, pre-Facebook
  assert.deepEqual(selectedPlatforms({ platforms: { youtube: { status: "posted" }, tiktok: { status: "skipped" }, facebook: { status: "posted" } } }), ["youtube", "facebook"]);
});

await ok("HARD REQUIREMENT: card AND file auto-delete only when YT+TikTok+FB all confirm with IDs; one failure keeps both; history retained", async () => {
  const three = (fb, tt = { status: "posted", postId: "tt456" }) => base({
    idea: { title: "The Cold Case", query: "cold case", niche: "money-habits", country: "US", platforms: ["youtube", "tiktok", "facebook"] },
    platforms: { youtube: { status: "posted", id: "yt123", url: "https://youtube.com/shorts/yt123" }, tiktok: tt, facebook: fb },
  });
  // All three confirm with post IDs -> file destroyed, card removed, history kept.
  const f = qfakes();
  const r = await runAutoDelete(three({ status: "posted", videoId: "fb789", url: "https://www.facebook.com/reel/fb789" }), { env: {}, ...f, now: "2026-12-20T10:00:00.000Z" });
  assert.deepEqual(f.calls.video, ["chibi-stories/chibi-v1"]); // file deleted
  assert.equal(r.videoDeleted, true); assert.equal(r.queueRemoved, true); // card deleted
  assert.deepEqual(f.calls.removed, ["v1"]);
  assert.equal(f.calls.history.length, 1); // slim history retained
  assert.equal(f.calls.history[0].platforms.youtube.id, "yt123");
  assert.equal(f.calls.history[0].platforms.tiktok.id, "tt456");
  assert.equal(f.calls.history[0].platforms.facebook.id, "fb789");
  // Any ONE failure (FB failed, TikTok failed, YT id missing) keeps BOTH.
  for (const prod of [
    three({ status: "failed", error: "fb boom" }),
    three({ status: "posted", videoId: "fb789" }, { status: "failed", error: "tt boom" }),
    three({ status: "processing", videoId: "fb789" }),
  ]) {
    const g = qfakes();
    const rr = await runAutoDelete(prod, { env: {}, ...g });
    assert.ok(!rr.videoDeleted); assert.equal(rr.queueRemoved, false);
    assert.deepEqual(g.calls.video, []); assert.deepEqual(g.calls.removed, []); assert.deepEqual(g.calls.history, []);
  }
});

console.log(`\n${passed} autodelete tests passed`);
