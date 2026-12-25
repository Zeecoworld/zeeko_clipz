import { getStore } from "@netlify/blobs";
import { createHash } from "node:crypto";
import { getAccessToken } from "./youtube-auth.mjs";
import { xfetch } from "./llm.mjs";
import { runAutoDelete } from "./autodelete.mjs";

export { shouldDelete, evaluateAutoDelete, autoDeleteEnabled, autoDeleteThumbnailEnabled, autoDeleteQueueItemEnabled, postedHistoryEntry } from "./autodelete.mjs";

const store = () => getStore("chibi-queue");
export const getItem = (id) => store().get("item-" + id, { type: "json" });
export async function patchItem(id, patch) {
  const cur = (await getItem(id)) || { id };
  const next = { ...cur, ...patch, updatedAt: new Date().toISOString() };
  await store().setJSON("item-" + id, next);
  return next;
}
export const putItem = (item) => store().setJSON("item-" + item.id, item);
export const removeItem = (id) => store().delete("item-" + id);
export async function listItems() {
  const s = store(), { blobs } = await s.list({ prefix: "item-" });
  return (await Promise.all(blobs.map((b) => s.get(b.key, { type: "json" })))).filter((it) => it?.idea); // skip half-written records left by a patch after Remove
}

// Slim posted-history log: written before a queue card is auto-removed
// (every selected platform confirmed + Cloudinary file gone), kept in the
// same store under history-<id> so listItems (item- prefix) never sees it.
// Idempotent per id: a retried removal rewrites the same entry.
export const appendPostedHistory = (entry) => store().setJSON("history-" + entry.id, entry);
export async function listPostedHistory(limit = 100) {
  const s = store(), { blobs } = await s.list({ prefix: "history-" });
  const all = (await Promise.all(blobs.map((b) => s.get(b.key, { type: "json" })))).filter(Boolean);
  return all.sort((a, b) => new Date(b.queueDeletedAt || b.deletedAt || 0) - new Date(a.queueDeletedAt || a.deletedAt || 0)).slice(0, limit);
}

// Saved production data (script, voiceover) lives in its own store so the queue list stays small.
const prodStore = () => getStore("chibi-production");
// Raw voice recordings and generated images are only needed to render; drop them once the video exists.
export async function deleteVoice(id) { const s = prodStore(); for (const p of ["seg", "img"]) { const { blobs } = await s.list({ prefix: `${p}-${id}-` }); await Promise.all(blobs.map((b) => s.delete(b.key))); } }
export async function deleteProduction(id) { await deleteVoice(id); await prodStore().delete("prod-" + id); }

const sha1 = (s) => createHash("sha1").update(s).digest("hex");

// Delete the rendered video from Cloudinary once it has been posted.
export async function destroyAsset(publicId) {
  const { CLOUDINARY_CLOUD_NAME: cloud, CLOUDINARY_API_KEY: key, CLOUDINARY_API_SECRET: secret } = process.env;
  if (!cloud || !key || !secret) throw new Error("Cloudinary env vars are not set in Netlify.");
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = sha1(`invalidate=true&public_id=${publicId}&timestamp=${timestamp}${secret}`);
  const r = await xfetch(`https://api.cloudinary.com/v1_1/${cloud}/video/destroy`, {
    method: "POST",
    body: new URLSearchParams({ public_id: publicId, timestamp, api_key: key, signature, invalidate: "true" }),
  }, { timeout: 30000, label: "Cloudinary delete" });
  const j = await r.json().catch(() => ({}));
  if (!["ok", "not found"].includes(j.result)) throw new Error("Cloudinary delete failed: " + (j.error?.message || JSON.stringify(j).slice(0, 150)));
  return j.result; // "ok", or "not found" when a previous attempt already removed it (idempotent retry)
}

// Set a custom thumbnail (thumbnails.set). The youtube.upload scope already
// granted covers this; the channel must be verified for custom thumbnails.
// Best effort at the call site: failure must never fail the posting.
export async function setYouTubeThumbnail(videoId, buf, mime = "image/jpeg") {
  const accessToken = await getAccessToken();
  const r = await xfetch(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${encodeURIComponent(videoId)}`, {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": mime, "Content-Length": String(buf.length) },
    body: buf,
  }, { timeout: 120000, label: "YouTube thumbnail set" });
  if (!r.ok) throw new Error("YouTube refused the thumbnail: " + (await r.text()).slice(0, 300));
  return true;
}

// Delete a thumbnail image from Cloudinary. Only called by attemptAutoDelete
// when AUTO_DELETE_THUMBNAIL is on (default: keep the thumbnail asset).
export async function destroyImageAsset(publicId) {
  const { CLOUDINARY_CLOUD_NAME: cloud, CLOUDINARY_API_KEY: key, CLOUDINARY_API_SECRET: secret } = process.env;
  if (!cloud || !key || !secret) throw new Error("Cloudinary env vars are not set in Netlify.");
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = sha1(`invalidate=true&public_id=${publicId}&timestamp=${timestamp}${secret}`);
  const r = await xfetch(`https://api.cloudinary.com/v1_1/${cloud}/image/destroy`, {
    method: "POST",
    body: new URLSearchParams({ public_id: publicId, timestamp, api_key: key, signature, invalidate: "true" }),
  }, { timeout: 30000, label: "Cloudinary thumbnail delete" });
  const j = await r.json().catch(() => ({}));
  if (!["ok", "not found"].includes(j.result)) throw new Error("Cloudinary thumbnail delete failed: " + (j.error?.message || JSON.stringify(j).slice(0, 150)));
  return j.result;
}

// Auto-delete evaluation + execution for one queue item (state machine in
// lib/autodelete.mjs): deletes the Cloudinary video only when every selected
// platform confirmed posted with a platform id, persists the autoDelete
// status/report/journal either way, and never posts anything. Safe after
// each platform result and from the post-due retry sweep. Destroy failures
// are recorded (attempts/lastError/cleanupError), not thrown; only a persist
// failure throws, and the next sweep re-destroys idempotently ("not found").
export async function attemptAutoDelete(item, opts = {}) {
  return runAutoDelete(item, {
    destroyVideo: destroyAsset,
    destroyThumbnail: destroyImageAsset,
    persist: (patch) => patchItem(item.id, patch),
    // Queue-card removal (AUTO_DELETE_QUEUE_ITEM, default on): history
    // entry first, then the card; production data goes with the card.
    appendHistory: appendPostedHistory,
    removeQueueItem: async (id) => { await deleteProduction(id).catch(() => {}); await removeItem(id); },
    ...opts,
  });
}

export async function uploadToYouTube(buf, { title, description, tags }) {
  const accessToken = await getAccessToken();
  const meta = {
    snippet: { title: title.slice(0, 100), description: description.slice(0, 4900), tags: tags.slice(0, 15), categoryId: process.env.YT_CATEGORY_ID || "27" }, // 27 = Education (money-habits/mystery stories)
    status: { privacyStatus: process.env.YT_PRIVACY || "public", selfDeclaredMadeForKids: false },
  };
  const init = await xfetch("https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status", {
    method: "POST",
    headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": "video/mp4", "X-Upload-Content-Length": String(buf.length) },
    body: JSON.stringify(meta),
  }, { timeout: 60000, label: "YouTube upload start" });
  if (!init.ok) throw new Error("YouTube refused the upload: " + (await init.text()).slice(0, 300));
  const put = await xfetch(init.headers.get("location"), { method: "PUT", headers: { "Content-Type": "video/mp4" }, body: buf }, { timeout: 600000, label: "YouTube upload" });
  const j = await put.json().catch(() => ({}));
  if (!put.ok || !j.id) throw new Error("Upload failed: " + JSON.stringify(j).slice(0, 300));
  return j.id;
}
