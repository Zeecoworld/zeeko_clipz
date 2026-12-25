// Auto-delete the Cloudinary copy once posting is confirmed on EVERY
// selected platform. Pure state machine + injected-effects runner: no
// network, no Blobs, no imports, so worker/tools/autodelete-test.mjs can
// exercise every transition. Real wiring lives in lib/queue.mjs
// (attemptAutoDelete: Cloudinary destroy + patchItem), called from
// post-video-background after each platform result and from post-due as a
// delete-only retry sweep (it never re-posts).
//
// Rules (the whole point: never delete the only copy of an unposted video):
// - A platform counts ONLY when status is "posted" AND it carries a platform
//   video id (YouTube: platforms.youtube.id / youtubeId; TikTok: postId, or
//   publishId when TikTok confirmed PUBLISH_COMPLETE; Facebook: videoId
//   once publishing_phase reports published). A TikTok SELF_ONLY
//   private post therefore counts when it actually posted with an id.
// - Every selected platform must confirm (YouTube/TikTok/Facebook in any
//   combination). One selected -> that one.
// - Anything else keeps the MP4: pending / posting / processing / failed /
//   skipped-but-selected / posted-without-id, and every manual fallback
//   (TikTok "inbox" = finish in the app, "not_configured", manual upload).
// - Queue-card removal (AUTO_DELETE_QUEUE_ITEM, default ON): once every
//   selected platform confirmed AND the Cloudinary video file is gone
//   (deleted here, already deleted, or never existed), the queue item
//   itself is removed from the Queue tab. A slim posted-history entry
//   (title, niche, platform ids/urls, postedAt, deletedAt) is written
//   FIRST and kept separately for audit/dedupe; if the history write
//   fails the card stays. If file auto-delete is OFF (or a destroy is
//   still retrying/exhausted, or a thumbnail delete is pending) the card
//   stays too, so a kept file never loses its only handle. One platform
//   failed/pending/manual -> card stays, exactly like the file.
// - A failed destroy keeps the asset, records attempts/lastError, and is
//   retried by post-due until AUTO_DELETE_MAX_ATTEMPTS, then left for a
//   human (cleanupError on the item). Already-deleted is a no-op.
//
// Env / toggles:
// - AUTO_DELETE_AFTER_POST   default ON.  "off"/"false"/"0"/"no" disables.
// - AUTO_DELETE_THUMBNAIL    default OFF (keep thumbnail). "on" deletes the
//                            Cloudinary thumbnail asset with the video, but
//                            only once the thumbnail was actually set on
//                            YouTube (a failed set keeps it for manual use).
// - AUTO_DELETE_MAX_ATTEMPTS default 5 (clamped 1..20) destroy attempts.
// - AUTO_DELETE_QUEUE_ITEM   default ON. "off" keeps the queue card after
//                            posting (file auto-delete still applies).
// Per-item override (UI toggle wiring): item.autoDeleteAfterPost /
// item.idea.autoDeleteAfterPost (boolean) beats the env var; same shape for
// autoDeleteThumbnail. The persisted autoDelete.enabled is a snapshot for
// display and is only honoured as an override when autoDelete.source is
// "item", so flipping the env var still affects env-sourced items.

export const AUTO_DELETE_PLATFORMS = ["youtube", "tiktok", "facebook", "instagram"];
// Legacy items with no recorded selection predate Facebook: default to the
// original pair so they are never blocked waiting on a platform they
// never selected.
export const AUTO_DELETE_DEFAULT_PLATFORMS = ["youtube", "tiktok"];
const MANUAL_STATUSES = new Set(["inbox", "not_configured", "manual", "manual_fallback", "manual-upload", "manual_upload"]);
const nowIso = (now) => (now ? new Date(now).toISOString() : new Date().toISOString());

export function parseToggle(value, dflt) {
  if (value === undefined || value === null || value === "") return dflt;
  if (typeof value === "boolean") return value;
  const s = String(value).trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(s)) return true;
  if (["0", "false", "no", "off"].includes(s)) return false;
  return dflt;
}

function toggleFor(production, env, { itemKeys, envName, dflt }) {
  for (const src of [production, production?.idea]) {
    for (const k of itemKeys) if (typeof src?.[k] === "boolean") return { enabled: src[k], source: "item" };
  }
  const snap = production?.autoDelete;
  const SNAP_KEYS = { AUTO_DELETE_AFTER_POST: ["enabled", "source"], AUTO_DELETE_THUMBNAIL: ["thumbnailEnabled", "thumbnailSource"], AUTO_DELETE_QUEUE_ITEM: ["queueItemEnabled", "queueItemSource"] };
  const [snapKey, snapSource] = SNAP_KEYS[envName] || ["enabled", "source"];
  if (snap?.[snapSource] === "item" && typeof snap[snapKey] === "boolean") return { enabled: snap[snapKey], source: "item" };
  if (env?.[envName] !== undefined && env[envName] !== "") return { enabled: parseToggle(env[envName], dflt), source: "env" };
  return { enabled: dflt, source: "default" };
}
export const autoDeleteToggle = (production = {}, env = process.env) =>
  toggleFor(production, env, { itemKeys: ["autoDeleteAfterPost"], envName: "AUTO_DELETE_AFTER_POST", dflt: true });
export const autoDeleteEnabled = (production = {}, env = process.env) => autoDeleteToggle(production, env).enabled;
export const autoDeleteThumbnailToggle = (production = {}, env = process.env) =>
  toggleFor(production, env, { itemKeys: ["autoDeleteThumbnail"], envName: "AUTO_DELETE_THUMBNAIL", dflt: false });
export const autoDeleteThumbnailEnabled = (production = {}, env = process.env) => autoDeleteThumbnailToggle(production, env).enabled;
export const autoDeleteQueueItemToggle = (production = {}, env = process.env) =>
  toggleFor(production, env, { itemKeys: ["autoDeleteQueueItem"], envName: "AUTO_DELETE_QUEUE_ITEM", dflt: true });
export const autoDeleteQueueItemEnabled = (production = {}, env = process.env) => autoDeleteQueueItemToggle(production, env).enabled;

export function maxDeleteAttempts(production = {}, env = process.env) {
  const n = Number(production?.autoDeleteMaxAttempts ?? env?.AUTO_DELETE_MAX_ATTEMPTS ?? 5);
  return Number.isFinite(n) ? Math.min(20, Math.max(1, Math.floor(n))) : 5;
}

// Selected platforms: per-idea selection wins (mirrors config.pickPlatforms,
// duplicated so this module stays import-free); else derive from the status
// map (non-skipped); else both, matching the pickPlatforms default.
export function selectedPlatforms(production = {}) {
  const ideaList = Array.isArray(production?.idea?.platforms)
    ? [...new Set(production.idea.platforms.map((p) => String(p).toLowerCase()).filter((p) => AUTO_DELETE_PLATFORMS.includes(p)))]
    : [];
  if (ideaList.length) return ideaList;
  if (Array.isArray(production?.selectedPlatforms)) {
    const list = [...new Set(production.selectedPlatforms.map((p) => String(p).toLowerCase()).filter((p) => AUTO_DELETE_PLATFORMS.includes(p)))];
    if (list.length) return list;
  }
  const map = production?.platforms;
  if (map && typeof map === "object") {
    const list = AUTO_DELETE_PLATFORMS.filter((p) => map[p] && map[p].status && map[p].status !== "skipped");
    if (list.length) return list;
  }
  return [...AUTO_DELETE_DEFAULT_PLATFORMS];
}

export function platformConfirmation(production = {}, platform) {
  const p = production?.platforms?.[platform] || {};
  const status = String(p.status || "pending").toLowerCase();
  const id = platform === "youtube"
    ? p.id || production?.youtubeId || null
    : platform === "facebook"
      ? p.videoId || p.id || p.postId || null
      : p.postId || p.id || p.publishId || null;
  const manualFallback = MANUAL_STATUSES.has(status) || (status !== "posted" && /manual upload/i.test(String(p.note || "")));
  const confirmed = status === "posted" && !!id;
  const reason = confirmed ? "confirmed"
    : manualFallback ? "manual_fallback"
    : status === "posted" ? "missing_platform_id"
    : status; // pending | posting | processing | failed | skipped | ...
  return { platform, status, id: id || null, privacyLevel: p.privacyLevel || null, confirmed, manualFallback, reason };
}

const PLATFORM_LABELS = { youtube: "YouTube", tiktok: "TikTok", facebook: "Facebook", instagram: "Instagram" };
const label = (c) => `${PLATFORM_LABELS[c.platform] || c.platform} ${c.id || c.status}`;
export function autoDeleteReportLine(decision, outcome = null) {
  const confirmed = decision.confirmations.filter((c) => c.confirmed).map(label).join(", ");
  if (outcome?.videoDeleted) return `Auto-delete: Cloudinary video deleted (${confirmed} confirmed)${outcome.thumbnailDeleted ? "; thumbnail deleted too" : "; thumbnail kept"}. Metadata/report kept.`;
  if (outcome?.thumbnailDeleted && !outcome?.videoDeleted) return `Auto-delete: Cloudinary thumbnail deleted (${confirmed} confirmed); video already gone. Metadata/report kept.`;
  if (outcome?.error) return `Auto-delete: delete failed (attempt ${outcome.attempts}/${decision.maxAttempts}), will retry on the post-due sweep: ${outcome.error}`;
  if (decision.delete) return `Auto-delete: eligible (${confirmed} confirmed), deleting the Cloudinary ${decision.videoPending ? "video" : "thumbnail"}.`;
  switch (decision.reason) {
    case "disabled": return `Auto-delete: kept on Cloudinary (auto-delete is off)${confirmed ? `; ${confirmed} confirmed` : ""}.`;
    case "already_deleted": return "Auto-delete: Cloudinary video already deleted; nothing to do. Metadata/report kept.";
    case "no_asset": return "Auto-delete: no Cloudinary video asset recorded; nothing to delete.";
    case "missing_public_id": return "Auto-delete: kept (Cloudinary URL recorded without a public_id; delete it in the Cloudinary dashboard).";
    case "retry_exhausted": return `Auto-delete: kept after ${decision.attempts}/${decision.maxAttempts} failed delete attempts; delete it in the Cloudinary dashboard.`;
    default: {
      const blocking = decision.blocking.map((c) => `${c.platform} ${c.manualFallback ? "manual fallback" : c.reason.replace(/_/g, " ")}`).join(", ");
      return `Auto-delete: kept on Cloudinary, waiting on ${blocking || "posting"}.`;
    }
  }
}

// The state machine. Returns a decision object; check decision.delete.
// decision.eligible means "enabled and every selected platform confirmed"
// (true even when already deleted / retries exhausted; delete is the action).
export function shouldDelete(production = {}, env = process.env) {
  const toggle = autoDeleteToggle(production, env);
  const thumbToggle = autoDeleteThumbnailToggle(production, env);
  const queueToggle = autoDeleteQueueItemToggle(production, env);
  const selected = selectedPlatforms(production);
  const confirmations = selected.map((p) => platformConfirmation(production, p));
  const blocking = confirmations.filter((c) => !c.confirmed);
  const allConfirmed = selected.length > 0 && blocking.length === 0;
  const prev = production?.autoDelete || {};
  const attempts = Math.max(0, Math.floor(Number(prev.attempts) || 0));
  const maxAttempts = maxDeleteAttempts(production, env);
  const exhausted = attempts >= maxAttempts;

  const videoPublicId = production?.cloudinary?.publicId || null;
  const videoPending = !!videoPublicId;
  const alreadyDeleted = !videoPending && !!(prev.deletedAt || production?.cloudinaryDeleted);
  const thumbnailPublicId = production?.thumbnail?.publicId || null;
  const thumbnailGone = !thumbnailPublicId || !!prev.thumbnailDeleted || !!production?.thumbnail?.deletedAt;
  // Only delete a thumbnail YouTube actually received (or that was never
  // meant for YouTube); a failed set keeps it for manual thumbnail upload.
  const thumbnailSetOk = !production?.thumbnailStatus || production.thumbnailStatus === "set";
  const thumbnailWanted = thumbToggle.enabled && !thumbnailGone && thumbnailSetOk;

  const eligible = toggle.enabled && allConfirmed;
  let del = false, reason;
  if (!toggle.enabled) reason = "disabled";
  else if (!allConfirmed) reason = blocking.some((c) => c.manualFallback) ? "manual_fallback" : `waiting_${blocking[0]?.reason || "posting"}`;
  else if (videoPending || thumbnailWanted) {
    if (exhausted) reason = "retry_exhausted";
    else { del = true; reason = videoPending ? "all_confirmed" : "thumbnail_pending"; }
  }
  else if (alreadyDeleted) reason = "already_deleted";
  else if (production?.cloudinary?.url) reason = "missing_public_id";
  else reason = "no_asset";

  // Queue-card removal: only when every selected platform confirmed, the
  // toggle is on, and no Cloudinary asset would be orphaned (video gone or
  // never existed; thumbnail not awaiting deletion). A file kept by the
  // AUTO_DELETE_AFTER_POST toggle keeps its card as its only handle.
  const fileGone = !videoPending && (alreadyDeleted || !production?.cloudinary?.url);
  let queueRemoveReason;
  if (!queueToggle.enabled) queueRemoveReason = "queue_item_disabled";
  else if (!allConfirmed) queueRemoveReason = "waiting_confirmation";
  else if (!toggle.enabled) queueRemoveReason = "file_kept_by_toggle";
  else if (videoPending) queueRemoveReason = exhausted ? "retry_exhausted" : "waiting_file_delete";
  else if (thumbnailWanted) queueRemoveReason = "waiting_thumbnail_delete";
  else if (!fileGone) queueRemoveReason = "missing_public_id";
  else queueRemoveReason = "all_confirmed_file_gone";
  const queueRemove = {
    enabled: queueToggle.enabled, source: queueToggle.source,
    pending: queueRemoveReason === "all_confirmed_file_gone",
    reason: queueRemoveReason,
  };

  const decision = {
    delete: del, eligible, enabled: toggle.enabled, enabledSource: toggle.source,
    queueRemove,
    thumbnailEnabled: thumbToggle.enabled, thumbnailSource: thumbToggle.source,
    deleteThumbnail: del && thumbnailWanted, thumbnailPending: thumbnailWanted,
    selected, confirmations, blocking, allConfirmed,
    videoPending, videoPublicId, thumbnailPublicId: thumbnailWanted ? thumbnailPublicId : null,
    alreadyDeleted, attempts, maxAttempts, exhausted, reason,
  };
  decision.report = autoDeleteReportLine(decision);
  return decision;
}
export const evaluateAutoDelete = shouldDelete;

// Persisted status shape: autoDelete {enabled, eligible, deletedAt,
// cloudinaryDeleted, attempts, lastError, ...}. Preserves history fields.
export function statusFromDecision(production = {}, decision, now) {
  const prev = production?.autoDelete || {};
  const keepReport = decision.reason === "already_deleted" && prev.deletedAt && prev.report;
  return {
    enabled: decision.enabled, source: decision.enabledSource,
    thumbnailEnabled: decision.thumbnailEnabled, thumbnailSource: decision.thumbnailSource,
    queueItemEnabled: decision.queueRemove?.enabled ?? true, queueItemSource: decision.queueRemove?.source || "default",
    queueRemovedAt: prev.queueRemovedAt || null,
    queueRemoveReason: decision.queueRemove?.reason || null,
    eligible: decision.eligible,
    deletedAt: prev.deletedAt || null,
    cloudinaryDeleted: !!(prev.cloudinaryDeleted || production?.cloudinaryDeleted || prev.deletedAt),
    thumbnailDeleted: !!(prev.thumbnailDeleted || production?.thumbnail?.deletedAt),
    thumbnailPending: !!(decision.eligible && decision.thumbnailPending) && !prev.thumbnailDeleted,
    attempts: decision.attempts, maxAttempts: decision.maxAttempts,
    lastAttemptAt: prev.lastAttemptAt || null,
    lastError: prev.lastError || null,
    reason: keepReport ? prev.reason || decision.reason : decision.reason,
    report: keepReport ? prev.report : decision.report,
    checkedAt: nowIso(now),
  };
}
export const initialAutoDelete = (production = {}, env = process.env, now) =>
  statusFromDecision(production, shouldDelete(production, env), now);

export function appendJournal(production = {}, line, now) {
  const journal = Array.isArray(production?.journal) ? production.journal : [];
  return [...journal.slice(-19), { at: nowIso(now), kind: "auto-delete", line }];
}

// Pure transition after a destroy attempt. outcome:
// {videoDeleted, thumbnailDeleted, thumbnailError, error, now}
export function applyDeleteOutcome(production = {}, decision, outcome = {}) {
  const at = nowIso(outcome.now);
  const attempts = decision.attempts + 1;
  const prev = production?.autoDelete || {};
  const videoDeleted = !!outcome.videoDeleted;
  const thumbnailDeleted = !!outcome.thumbnailDeleted;
  const error = outcome.error ? String(outcome.error).slice(0, 300) : null;
  const thumbnailError = outcome.thumbnailError ? String(outcome.thumbnailError).slice(0, 300) : null;
  const deletedAt = videoDeleted || (thumbnailDeleted && !decision.videoPending) ? (prev.deletedAt || at) : (prev.deletedAt || null);
  const report = autoDeleteReportLine(decision, { videoDeleted, thumbnailDeleted, error: error || thumbnailError, attempts });
  const autoDelete = {
    ...statusFromDecision(production, decision, at),
    eligible: true, deletedAt,
    cloudinaryDeleted: videoDeleted || !decision.videoPending ? true : !!prev.cloudinaryDeleted,
    thumbnailDeleted: thumbnailDeleted || !!prev.thumbnailDeleted,
    thumbnailPending: decision.deleteThumbnail && !thumbnailDeleted,
    attempts, lastAttemptAt: at,
    lastError: error || thumbnailError || null,
    reason: error ? (attempts >= decision.maxAttempts ? "retry_exhausted" : "delete_failed")
      : thumbnailError ? "thumbnail_delete_failed" : "deleted",
    report,
  };
  const patch = { autoDelete, journal: appendJournal(production, report, at) };
  if (videoDeleted) Object.assign(patch, { cloudinary: null, cloudinaryDeleted: true, manualUpload: null, cleanupError: null });
  else if (error) patch.cleanupError = error;
  if (thumbnailDeleted && production?.thumbnail) patch.thumbnail = { ...production.thumbnail, deletedAt: at };
  return { autoDelete, patch, report, attempts };
}

// Slim audit record kept after the queue card is removed: enough to prove
// what posted where, dedupe future auto-selections, and nothing heavy.
export function postedHistoryEntry(production = {}, { now, fileDeletedAt = null } = {}) {
  const at = nowIso(now);
  const yt = platformConfirmation(production, "youtube");
  const tt = platformConfirmation(production, "tiktok");
  const fb = platformConfirmation(production, "facebook");
  const ig = platformConfirmation(production, "instagram");
  const selected = selectedPlatforms(production);
  return {
    id: production.id || null,
    title: production.videoTitle || production.idea?.title || "",
    query: production.idea?.query || "",
    niche: production.idea?.niche || null,
    country: production.idea?.country || null,
    length: production.lengthMode || production.idea?.length || "short",
    spark: production.autoSelect?.spark ?? production.idea?.spark ?? null,
    autoSelected: !!production.autoSelect,
    platforms: {
      ...(selected.includes("youtube") ? { youtube: { id: yt.id, url: production.platforms?.youtube?.url || (yt.id ? `https://youtube.com/shorts/${yt.id}` : null) } } : {}),
      ...(selected.includes("tiktok") ? { tiktok: { id: tt.id, url: production.platforms?.tiktok?.url || null, privacyLevel: tt.privacyLevel } } : {}),
      ...(selected.includes("facebook") ? { facebook: { id: fb.id, url: production.platforms?.facebook?.url || (fb.id ? `https://www.facebook.com/reel/${fb.id}` : null) } } : {}),
      ...(selected.includes("instagram") ? { instagram: { id: ig.id, url: production.platforms?.instagram?.url || null } } : {}),
    },
    postedAt: production.postedAt || null,
    fileDeletedAt: fileDeletedAt || production.autoDelete?.deletedAt || null,
    queueDeletedAt: at,
    deletedAt: at,
  };
}

// Orchestration with injected effects (queue.mjs wires the real ones):
// destroyVideo(publicId), destroyThumbnail(publicId), persist(patch),
// appendHistory(entry), removeQueueItem(id). Never posts anything; safe to
// call after every platform result and from the post-due retry sweep.
// Order matters: destroy file -> persist status -> append history ->
// remove queue card. Any failure before removal keeps the card, and the
// next sweep retries (destroy/history writes are idempotent).
export async function runAutoDelete(production = {}, { env = process.env, destroyVideo, destroyThumbnail, persist, appendHistory, removeQueueItem, now, recordKeep = true } = {}) {
  const decision = shouldDelete(production, env);
  const canRemoveQueue = typeof appendHistory === "function" && typeof removeQueueItem === "function";

  // Queue-card removal helper: history first, card second. Returns
  // {queueRemoved, historyEntry, queueError}.
  const removeCard = async (item, fileDeletedAt) => {
    if (!canRemoveQueue) return { queueRemoved: false, historyEntry: null, queueError: null };
    const entry = postedHistoryEntry(item, { now, fileDeletedAt });
    try {
      await appendHistory(entry);
      await removeQueueItem(item.id);
      return { queueRemoved: true, historyEntry: entry, queueError: null };
    } catch (e) {
      return { queueRemoved: false, historyEntry: null, queueError: String(e?.message || e).slice(0, 300) };
    }
  };

  if (!decision.delete) {
    // File already gone (or never existed) but the card is still here:
    // legacy items and queue-removal retries land here.
    if (decision.queueRemove?.pending && canRemoveQueue) {
      const r = await removeCard(production, production.autoDelete?.deletedAt || null);
      const report = r.queueRemoved
        ? `Auto-delete: posted on every selected platform and file gone — queue card removed, posted-history entry kept.`
        : `Auto-delete: queue-card removal failed, will retry on the post-due sweep: ${r.queueError}`;
      let patch = null;
      if (!r.queueRemoved && persist) {
        patch = { autoDelete: { ...statusFromDecision(production, decision, now), queueRemoveError: r.queueError, report }, journal: appendJournal(production, report, now) };
        await persist(patch);
      }
      return { decision, attempted: false, queueRemoved: r.queueRemoved, historyEntry: r.historyEntry, queueError: r.queueError, patch, item: patch ? { ...production, ...patch } : production, report };
    }
    let patch = null;
    if (recordKeep && persist) {
      const autoDelete = statusFromDecision(production, decision, now);
      patch = { autoDelete };
      if (production?.autoDelete?.reason !== autoDelete.reason) patch.journal = appendJournal(production, autoDelete.report, now);
      await persist(patch);
    }
    return { decision, attempted: false, queueRemoved: false, patch, item: patch ? { ...production, ...patch } : production, report: decision.report };
  }
  if (decision.videoPending && typeof destroyVideo !== "function") throw new Error("runAutoDelete: destroyVideo is required when a Cloudinary video is pending.");
  if (decision.deleteThumbnail && typeof destroyThumbnail !== "function") throw new Error("runAutoDelete: destroyThumbnail is required when thumbnail deletion is on.");

  let videoDeleted = false, thumbnailDeleted = false, error = null, thumbnailError = null;
  if (decision.videoPending) {
    try { await destroyVideo(decision.videoPublicId); videoDeleted = true; }
    catch (e) { error = String(e?.message || e); }
  }
  // Thumbnail only after the video is gone (or was already gone): a failed
  // video destroy retries everything together on the next sweep.
  if (!error && decision.deleteThumbnail) {
    try { await destroyThumbnail(decision.thumbnailPublicId); thumbnailDeleted = true; }
    catch (e) { thumbnailError = String(e?.message || e); }
  }
  const { patch, report: deleteReport } = applyDeleteOutcome(production, decision, { videoDeleted, thumbnailDeleted, thumbnailError, error, now });
  if (persist) await persist(patch);
  const item = { ...production, ...patch };

  // File (and thumbnail, when opted in) gone -> remove the queue card too,
  // unless the queue toggle is off. A thumbnail failure keeps the card so
  // the retry sweep still has its handle.
  let queueRemoved = false, historyEntry = null, queueError = null, report = deleteReport;
  const fileGoneNow = !error && (videoDeleted || !decision.videoPending);
  if (fileGoneNow && !thumbnailError && decision.queueRemove?.enabled && canRemoveQueue) {
    const r = await removeCard(item, patch.autoDelete.deletedAt);
    queueRemoved = r.queueRemoved; historyEntry = r.historyEntry; queueError = r.queueError;
    report = queueRemoved
      ? `${deleteReport} Queue card removed; posted-history entry kept.`
      : `${deleteReport} Queue-card removal failed, will retry: ${queueError}`;
    if (!queueRemoved && persist) {
      await persist({ autoDelete: { ...patch.autoDelete, queueRemoveError: queueError, report }, journal: appendJournal(item, report, now) });
    }
  }
  return { decision, attempted: true, videoDeleted, thumbnailDeleted, queueRemoved, historyEntry, queueError, error: error || thumbnailError, patch, item, report };
}
