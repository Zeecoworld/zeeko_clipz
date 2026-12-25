import { safe } from "../lib/safe.mjs";
import { getItem, patchItem, deleteVoice } from "../lib/queue.mjs";
const clip = (v, n) => String(v ?? "").slice(0, n);
// Called by the render worker to report progress. Rendering reports carry the current stage and what has been saved so far.
export default safe(async (req) => {
  const secret = process.env.WORKER_SECRET;
  if (req.method !== "POST" || !secret || req.headers.get("x-worker-secret") !== secret) return new Response("Forbidden", { status: 403 });
  const b = await req.json().catch(() => ({}));
  const cur = b.id && (await getItem(b.id));
  if (!cur || !["rendering", "ready", "failed"].includes(b.status)) return new Response("Bad request", { status: 400 });
  const now = new Date().toISOString(), patch = { status: b.status };
  const saved = Array.isArray(b.saved) ? b.saved.slice(0, 5).map((x) => clip(x, 20)) : undefined;
  if (b.status === "rendering") {
    if (!cur.renderStartedAt) patch.renderStartedAt = now;
    if (b.stage) { patch.stage = clip(b.stage, 20); patch.detail = clip(b.detail, 80); }
    if (saved) patch.saved = saved;
  }
  if (b.status === "failed") {
    Object.assign(patch, { failedAt: now, error: clip(b.error || "Unknown error", 300), failedStage: b.stage ? clip(b.stage, 20) : null });
    if (saved) patch.saved = saved;
  }
  if (b.status === "ready") {
    const lengthMode = (b.lengthMode || b.format) === "long" ? "long" : "short";
    Object.assign(patch, {
      readyAt: now, videoTitle: b.title ? clip(b.title, 100) : null, script: clip(b.script, 6000), points: Array.isArray(b.points) ? b.points.slice(0, 8).map((x) => clip(x, 60)) : [],
      caption: clip(b.caption, 1000), hashtags: Array.isArray(b.hashtags) ? b.hashtags.slice(0, 10).map((h) => clip(String(h).replace(/^#/, ""), 40)) : [],
      // Resolved niche + fact-check note from the worker's ready report.
      niche: b.niche ? clip(b.niche, 60) : null, factCheckNote: clip(b.factCheckNote, 600),
      cloudinary: b.cloudinary && b.cloudinary.url ? { url: clip(b.cloudinary.url, 500), publicId: clip(b.cloudinary.publicId, 200) } : null,
      aiProvider: clip(b.aiProvider, 40), imageInfo: clip(b.imageInfo, 800),
      storyboard: Array.isArray(b.storyboard) ? b.storyboard.slice(0, 64).map((x) => clip(x, 300)) : [],
      lengthMode, format: lengthMode, durationSec: Number(b.durationSec) || null,
      // Silent-TTS fallback is labelled, never hidden (see worker/engine/tts.mjs).
      ttsNote: b.ttsNote ? clip(b.ttsNote, 300) : null,
      silentShots: Array.isArray(b.silentShots) ? b.silentShots.slice(0, 64).map(Number) : [],
      thumbnail: b.thumbnail && b.thumbnail.url ? { url: clip(b.thumbnail.url, 500), publicId: clip(b.thumbnail.publicId, 200), spec: b.thumbnail.spec || null } : null,
      // Reel/Shorts cover (720x1280) + production pack from the worker.
      cover: b.cover && b.cover.url ? { url: clip(b.cover.url, 500), publicId: clip(b.cover.publicId, 200), spec: b.cover.spec || null, width: 720, height: 1280 } : null,
      coverTimestampMs: Number(b.coverTimestampMs) || 500,
      subtitles: b.subtitles ? { srt: clip(b.subtitles.srt, 30000), vtt: clip(b.subtitles.vtt, 30000) } : null,
      descriptions: b.descriptions ? { instagram: clip(b.descriptions.instagram, 2200), youtube: clip(b.descriptions.youtube, 4900), tiktok: clip(b.descriptions.tiktok, 2200), facebook: clip(b.descriptions.facebook, 2200) } : null,
      pinnedComment: clip(b.pinnedComment, 300) || null,
      contentWarning: clip(b.contentWarning, 300) || null,
      hookText: clip(b.hookText, 100) || null,
      hookLines: Array.isArray(b.hookLines) ? b.hookLines.slice(0, 3).map((l) => clip(l, 40)) : null,
      error: null, failedStage: null, stage: null, detail: null,
    });
    await deleteVoice(b.id).catch(() => {}); // the finished video no longer needs the raw voice recordings
  }
  await patchItem(b.id, patch);
  return Response.json({ ok: true });
});
