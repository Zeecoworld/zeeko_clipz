import { getItem, patchItem, attemptAutoDelete, uploadToYouTube, setYouTubeThumbnail, deleteProduction } from "../lib/queue.mjs";
import { xfetch } from "../lib/llm.mjs";
import { postToInstagram, instagramConfigured, IG_NOT_CONFIGURED } from "../lib/instagram.mjs";
import { postToTikTok, tiktokConfigured, TIKTOK_NOT_CONFIGURED } from "../lib/tiktok.mjs";
import { postToFacebook, facebookConfigured, FB_NOT_CONFIGURED } from "../lib/facebook.mjs";
import { pickPlatforms } from "../lib/config.mjs";
import { buildDescriptions, itemAlerts } from "../lib/production.mjs";

// Background function (up to 15 min): download from Cloudinary, post to
// YouTube, TikTok and Facebook (Page Reel, Shorts only), record a
// per-platform status, then auto-delete the
// Cloudinary copy ONLY when every selected platform confirmed posted with a
// platform video id (state machine: lib/autodelete.mjs; toggle
// AUTO_DELETE_AFTER_POST, default on; thumbnail kept unless
// AUTO_DELETE_THUMBNAIL is on).
//
// Platform rules:
// - YouTube posts first. A TikTok/Facebook failure NEVER breaks YouTube (or
//   each other): it is caught, recorded under platforms.<name>, and the
//   MP4+caption stay on Cloudinary for manual upload or the Queue's
//   "Retry TikTok" / "Retry Facebook" buttons.
// - TikTok not configured / inbox (finish in the app) / failed / processing
//   are manual fallbacks: auto-delete keeps the MP4. A TikTok SELF_ONLY
//   private post counts only when TikTok confirmed it with an id.
// - Auto-delete is evaluated after EACH platform result (so a YouTube-only
//   video is cleaned up immediately, a both-platforms video only after the
//   second confirmation). A failed Cloudinary destroy is recorded under
//   autoDelete.attempts/lastError and retried by post-due, never re-posted.
// - { tiktokOnly: true } / { facebookOnly: true } retry that platform alone.
export default async (req) => {
  if (!process.env.WORKER_SECRET || req.headers.get("x-worker-secret") !== process.env.WORKER_SECRET) return;
  const { id, tiktokOnly, facebookOnly, instagramOnly, choice } = await req.json().catch(() => ({}));
  const singleRetry = tiktokOnly || facebookOnly || instagramOnly;
  const it = id && (await getItem(id));
  if (!it || !it.cloudinary) return;
  if (singleRetry ? !["posted", "ready", "failed"].includes(it.status) : it.status !== "ready") return;

  const selected = pickPlatforms(it.idea || {});
  const platforms = {
    youtube: { status: selected.includes("youtube") ? "pending" : "skipped", ...(it.platforms?.youtube || {}) },
    tiktok: { status: selected.includes("tiktok") ? "pending" : "skipped", ...(it.platforms?.tiktok || {}) },
    facebook: { status: selected.includes("facebook") ? "pending" : "skipped", ...(it.platforms?.facebook || {}) },
    instagram: { status: selected.includes("instagram") ? "pending" : "skipped", ...(it.platforms?.instagram || {}) },
  };
  if (!selected.includes("instagram")) platforms.instagram = { status: "skipped" };
  if (!selected.includes("youtube")) platforms.youtube = { status: "skipped" };
  if (!selected.includes("tiktok")) platforms.tiktok = { status: "skipped" };
  if (!selected.includes("facebook")) platforms.facebook = { status: "skipped" };
  const long = it.lengthMode === "long" || it.idea?.length === "long";
  const title = it.videoTitle || it.idea?.title || "Pixel Money video";
  const hashtags = it.hashtags || [];
  // Platform descriptions (worker-built; rebuilt here for older items).
  const descriptions = it.descriptions || buildDescriptions({ title, caption: it.caption || "", hashtags, niche: it.niche || it.idea?.niche, format: long ? "long" : "short", hook: it.idea?.hook });
  let coverBuf = null;
  const downloadCover = async () => {
    if (coverBuf || !it.cover?.url) return coverBuf;
    try {
      const r = await xfetch(it.cover.url, {}, { timeout: 60000, label: "Downloading the Reel cover" });
      if (r.ok) coverBuf = Buffer.from(await r.arrayBuffer());
    } catch { /* cover is best effort everywhere */ }
    return coverBuf;
  };

  if (!singleRetry) await patchItem(id, { status: "posting", postingAt: new Date().toISOString(), platforms });

  // Mutable snapshot the auto-delete machine judges; attemptAutoDelete
  // persists autoDelete status/report/journal and, when eligible, destroys
  // the Cloudinary asset. It must never break posting, so failures to even
  // record the decision are logged and posting continues (post-due retries
  // the delete later; the asset is still there).
  let snapshot = { ...it, platforms };
  let queueCardRemoved = false;
  const evaluateAutoDelete = async () => {
    try {
      const r = await attemptAutoDelete(snapshot);
      if (r.queueRemoved) queueCardRemoved = true;
      snapshot = { ...snapshot, ...r.item, platforms: snapshot.platforms };
      console.log(`[${id}] ${r.report}`);
      return r;
    } catch (e) {
      console.warn(`[${id}] Auto-delete evaluation failed (asset kept, post-due will retry): ${String(e.message).slice(0, 200)}`);
      return null;
    }
  };

  let buf = null;
  const download = async () => {
    if (buf) return buf;
    const v = await xfetch(it.cloudinary.url, {}, { timeout: 180000, label: "Downloading the video from Cloudinary" });
    if (!v.ok) throw new Error("Couldn't download the video from Cloudinary (" + v.status + ").");
    buf = Buffer.from(await v.arrayBuffer());
    return buf;
  };

  // ---- YouTube (skipped on a single-platform retry or if already posted) ----
  let youtubeId = it.youtubeId || platforms.youtube.id || null;
  let thumbnailStatus = it.thumbnailStatus || (it.thumbnail?.url ? "pending" : null);
  if (!singleRetry && selected.includes("youtube") && platforms.youtube.status !== "posted") {
    try {
      youtubeId = await uploadToYouTube(await download(), {
        title,
        description: descriptions.youtube,
        tags: hashtags,
      });
      platforms.youtube = { status: "posted", id: youtubeId, url: `https://youtube.com/${long ? "watch?v=" : "shorts/"}${youtubeId}`, postedAt: new Date().toISOString() };
      // Custom thumbnail (long format): best effort, never fails the posting.
      // The Cloudinary thumbnail asset is NOT deleted here any more: it is
      // kept by default and only removed by auto-delete when
      // AUTO_DELETE_THUMBNAIL is on (and the video itself is eligible).
      // Long: 16:9 thumbnail. Short: vertical Reel cover (YouTube Shorts
      // custom thumbnails supported since Nov 2026; set after upload,
      // best effort — early calls during processing may not apply).
      const thumbUrl = long ? it.thumbnail?.url : (it.cover?.url || it.thumbnail?.url);
      if (thumbUrl) {
        try {
          const t = await xfetch(thumbUrl, {}, { timeout: 60000, label: "Downloading the thumbnail/cover from Cloudinary" });
          if (!t.ok) throw new Error("thumbnail download " + t.status);
          await setYouTubeThumbnail(youtubeId, Buffer.from(await t.arrayBuffer()));
          thumbnailStatus = "set";
        } catch (e) { thumbnailStatus = "failed: " + String(e.message).slice(0, 180); }
      }
      await patchItem(id, { platforms, youtubeId, thumbnailStatus });
      snapshot = { ...snapshot, platforms, youtubeId, thumbnailStatus };
      await evaluateAutoDelete(); // deletes now only if YouTube was the sole selected platform
      // Sole-platform video: file deleted + queue card removed + history
      // kept. Stop here — any later patchItem would resurrect the card.
      if (queueCardRemoved) return;
    } catch (e) {
      platforms.youtube = { status: "failed", error: String(e.message).slice(0, 300), failedAt: new Date().toISOString() };
      // TikTok/Facebook are not attempted when YouTube fails; Retry re-runs posting
      // from the kept Cloudinary MP4 (and skips YouTube once it has posted).
      snapshot = { ...snapshot, platforms, thumbnailStatus };
      await evaluateAutoDelete(); // records the keep decision (youtube failed)
      await patchItem(id, { status: "failed", failedAt: new Date().toISOString(), error: platforms.youtube.error, platforms, thumbnailStatus });
      return;
    }
  }

  // ---- TikTok (never breaks YouTube: every failure is caught here) ----
  if (!facebookOnly && !instagramOnly && selected.includes("tiktok") && platforms.tiktok.status !== "posted") {
    if (!tiktokConfigured()) {
      platforms.tiktok = { status: "not_configured", note: TIKTOK_NOT_CONFIGURED, checkedAt: new Date().toISOString() };
    } else {
      try {
        const r = await postToTikTok({ title, caption: descriptions.tiktok, hashtags: [], videoUrl: it.cloudinary.url, buffer: await download(), coverTimestampMs: it.coverTimestampMs || 500, choice: choice || it.tiktokChoice || null });
        platforms.tiktok = {
          status: r.status, id: r.id || r.postId || r.publishId || null, publishId: r.publishId || null, postId: r.postId || null,
          privacyLevel: r.privacyLevel || null, source: r.source || null,
          note: r.note || null, postedAt: r.status === "posted" ? new Date().toISOString() : null,
        };
      } catch (e) {
        platforms.tiktok = { status: "failed", error: String(e.message).slice(0, 300), note: "MP4+caption saved for manual upload", failedAt: new Date().toISOString() };
      }
    }
  }

  // ---- Facebook Page Reel (Shorts only; never breaks other platforms) ----
  if (!tiktokOnly && !instagramOnly && selected.includes("facebook") && platforms.facebook.status !== "posted") {
    if (!facebookConfigured()) {
      platforms.facebook = { status: "not_configured", note: FB_NOT_CONFIGURED, checkedAt: new Date().toISOString() };
    } else {
      try {
        const r = await postToFacebook({ title, caption: descriptions.facebook, hashtags: [], videoUrl: it.cloudinary.url, buffer: await download(), durationSec: it.durationSec || null, coverBuffer: await downloadCover() });
        platforms.facebook = {
          status: r.status, id: r.id || r.videoId || null, videoId: r.videoId || null, postId: r.postId || null,
          url: r.url || null, source: r.source || null, coverStatus: r.coverStatus || null,
          note: r.note || null, postedAt: r.status === "posted" ? new Date().toISOString() : null,
        };
      } catch (e) {
        platforms.facebook = { status: "failed", error: String(e.message).slice(0, 300), note: "MP4+caption saved for manual upload", failedAt: new Date().toISOString() };
      }
    }
  }

  // ---- Instagram Reel (never breaks other platforms) ----
  if (!tiktokOnly && !facebookOnly && selected.includes("instagram") && platforms.instagram.status !== "posted") {
    if (!instagramConfigured()) {
      platforms.instagram = { status: "not_configured", note: IG_NOT_CONFIGURED };
    } else {
      const containerId = platforms.instagram.containerId || null;
      try {
        const r = await postToInstagram({ caption: descriptions.instagram || descriptions.facebook, videoUrl: it.cloudinary.url, coverUrl: it.cover?.url, containerId });
        platforms.instagram = { ...r, note: r.note || null, postedAt: r.status === "posted" ? new Date().toISOString() : null };
      } catch (e) {
        platforms.instagram = { status: "failed", containerId, error: String(e.message).slice(0, 300), failedAt: new Date().toISOString() };
      }
    }
  }

  const anyPosted = platforms.instagram.status === "posted" || platforms.youtube.status === "posted" || ["posted", "inbox"].includes(platforms.tiktok.status) || platforms.facebook.status === "posted";
  const status = anyPosted ? "posted" : "failed";
  const coverStatus = platforms.facebook.coverStatus || it.coverStatus || null;
  await patchItem(id, {
    status, platforms, youtubeId, thumbnailStatus, coverStatus,
    alerts: itemAlerts({ ...it, status, platforms, thumbnailStatus, coverStatus }),
    postedAt: anyPosted ? (it.postedAt || new Date().toISOString()) : it.postedAt || null,
    failedAt: anyPosted ? null : new Date().toISOString(),
    error: anyPosted ? null : (platforms.instagram.error || platforms.facebook.error || platforms.tiktok.error || platforms.instagram.note || platforms.facebook.note || "Posting failed"),
  });
  if (anyPosted) await deleteProduction(id).catch(() => {});

  // Final auto-delete evaluation with both platform results in. Deletes the
  // Cloudinary MP4 only when every selected platform confirmed with an id;
  // manual fallbacks / failures / pending keep it for manual upload or a
  // TikTok retry, and a failed destroy is retried by post-due (no re-post).
  snapshot = { ...snapshot, status, platforms, youtubeId, thumbnailStatus };
  const result = await evaluateAutoDelete();
  const decision = result?.decision;
  if (snapshot.cloudinary && decision?.blocking?.length) {
    await patchItem(id, { cloudinaryDeleted: false, manualUpload: { url: it.cloudinary.url, caption: it.caption || "", hashtags, reason: platforms.instagram.error || platforms.instagram.note || platforms.tiktok.note || platforms.tiktok.error || platforms.facebook.note || platforms.facebook.error || decision.report } });
  } else if (snapshot.cloudinary && it.manualUpload) {
    // Both confirmed (or auto-delete off / delete retry pending): a stale
    // manual-upload pointer from an earlier attempt no longer applies.
    await patchItem(id, { cloudinaryDeleted: false, manualUpload: null });
  }
};
