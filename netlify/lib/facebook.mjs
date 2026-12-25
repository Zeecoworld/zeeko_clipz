// Facebook Page Reels publishing via the Meta Graph API (Reels Publishing
// API). Docs: developers.facebook.com > Video API > Reels Publishing.
// Verified against Meta's documented flow (Dec 2026):
//   1. POST graph.facebook.com/{version}/{page-id}/video_reels
//      upload_phase=start  -> { video_id, upload_url }
//   2. POST upload_url (rupload.facebook.com) with header
//      "Authorization: OAuth <page-token>" (literal OAuth scheme, NOT
//      Bearer) + offset/file_size headers and the raw MP4 bytes, OR a
//      file_url header pointing at a public HTTPS URL Meta fetches itself.
//   3. POST /{page-id}/video_reels upload_phase=finish, video_id,
//      video_state=PUBLISHED, title, description, is_ai_generated.
//   4. Poll GET /{video-id}?fields=status,permalink_url until
//      status.publishing_phase.publish_status === "published".
//   5. Reel cover: video_reels has NO inline thumbnail parameter (verified
//      Dec 2026, Graph v27.0). The supported route is post-publish:
//      POST /{video-id}/thumbnails, multipart `source` image bytes
//      (JPEG/PNG <=10MB, 9:16) + is_preferred=true. Best effort: a cover
//      refusal never fails the post; Facebook keeps its auto frame.
// Reels rules: Facebook Pages only (no profiles/groups), vertical 9:16,
// 3-90 seconds, max 30 API-published Reels per Page per rolling 24h.
// Long-format (2-3 min, 16:9) videos therefore never go to Facebook:
// enqueue drops the platform for long items (see lib/enqueue.mjs).
//
// Auth is env-based (no in-app OAuth flow, mirroring TikTok): FB_PAGE_ID +
// FB_PAGE_ACCESS_TOKEN, a long-lived Page access token for a Page the owner
// can CREATE_CONTENT on, with pages_show_list, pages_read_engagement and
// pages_manage_posts. Steps to mint one are in DEPLOY-CHECKLIST.md.
// HONEST CAVEAT: with Standard Access those permissions only work for people
// with a role on the Meta app — enough to publish to your OWN Page. Posting
// to Pages run by anyone else needs Advanced Access: Meta App Review of each
// permission + Business Verification. FB_GRAPH_VERSION overrides the API
// version (default v27.0, the version in Meta's current examples).
//
// Nothing here throws into the YouTube/TikTok paths: callers catch and record
// a per-platform status. A Facebook failure must never break other platforms.
import { xfetch } from "./llm.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const FB_NOT_CONFIGURED = "not configured - MP4+caption saved for manual upload";
export const FB_CAVEAT = "Standard Access publishes to your own Page (app role holders). Pages run by anyone else need Meta App Review + Business Verification (Advanced Access).";
export const FB_REEL_MAX_SEC = 90;

export function facebookConfigured(env = process.env) {
  return !!(env.FB_PAGE_ID && env.FB_PAGE_ACCESS_TOKEN);
}
export const graphVersion = (env = process.env) => {
  const v = String(env.FB_GRAPH_VERSION || "v27.0").trim().replace(/^\/+|\/+$/g, "");
  return /^v\d+\.\d+$/.test(v) ? v : "v27.0";
};
export const graphBase = (env = process.env) => `https://graph.facebook.com/${graphVersion(env)}`;
// "binary" (default) pushes the MP4 bytes to rupload; "url" passes the
// Cloudinary URL in the file_url header for Meta to fetch (Meta applies
// hosted-file rules, so binary is the dependable default).
export const uploadSource = (env = process.env) => (String(env.FB_UPLOAD_SOURCE || "").toLowerCase() === "url" ? "url" : "binary");
const boolEnv = (env, name, dflt = false) => (env[name] === undefined ? dflt : /^(1|true|yes|on)$/i.test(String(env[name])));

export function facebookStatus(env = process.env) {
  return {
    configured: facebookConfigured(env),
    pageId: env.FB_PAGE_ID || null, // page ids are public identifiers, not secrets
    graphVersion: graphVersion(env),
    source: uploadSource(env),
    caveat: FB_CAVEAT,
  };
}

// Caption = caption (or title) + hashtags, de-duplicated. Reels descriptions
// have no tight documented cap; 2200 keeps parity with TikTok and sane feeds.
export function buildFacebookCaption({ title = "", caption = "", hashtags = [] } = {}) {
  const tags = [...new Set((hashtags || []).map((h) => "#" + String(h).trim().replace(/^#+/, "").replace(/\s+/g, "")).filter((h) => h.length > 1))];
  const head = [caption || title].map((s) => String(s || "").trim()).filter(Boolean).join(" ");
  return [head, tags.join(" ")].filter(Boolean).join("\n").slice(0, 2200);
}

// Pure payload builders (unit-tested in worker/tools/facebook-test.mjs).
export const buildStartPayload = () => ({ upload_phase: "start" });
export function buildFinishPayload({ videoId, title = "", description = "", isAiGenerated = true } = {}) {
  if (!videoId) throw new Error("Facebook finish phase needs the video_id from the start phase.");
  return {
    upload_phase: "finish",
    video_id: String(videoId),
    video_state: "PUBLISHED",
    title: String(title || "").slice(0, 255),
    description: String(description || "").slice(0, 2200),
    is_ai_generated: !!isAiGenerated, // AI narration/animation: declare it
  };
}

// Interpret a GET /{video-id}?fields=status response.
// -> { state: "published"|"processing"|"failed", detail }
export function interpretVideoStatus(json = {}) {
  const s = json.status || {};
  const pub = s.publishing_phase?.publish_status;
  const proc = s.processing_phase?.status;
  const up = s.uploading_phase?.status;
  if (pub === "published" || s.video_status === "ready" && pub !== "error") return { state: "published", detail: pub || s.video_status };
  const errText = s.processing_phase?.error?.message || s.uploading_phase?.errors?.[0]?.message || s.publishing_phase?.error?.message || null;
  if (["error", "upload_failed", "expired"].includes(s.video_status) || proc === "error" || pub === "error" || up === "error") {
    return { state: "failed", detail: errText || s.video_status || proc || pub || up || "error" };
  }
  return { state: "processing", detail: pub || proc || up || s.video_status || "processing" };
}

/** Pure builder for the post-publish cover call (unit-tested). */
export function buildCoverForm(coverBuffer, { mime = "image/jpeg" } = {}) {
  if (!coverBuffer?.length) throw new Error("Facebook cover needs image bytes.");
  if (coverBuffer.length > 10 * 1024 * 1024) throw new Error("Facebook cover image exceeds the 10MB thumbnails limit.");
  const fd = new FormData();
  fd.append("source", new Blob([coverBuffer], { type: mime }), mime === "image/png" ? "cover.png" : "cover.jpg");
  fd.append("is_preferred", "true");
  return fd;
}

/** Attach a custom cover to a published Reel. Returns {ok, note}; never
 *  throws — a refused cover must not fail an already-live post. */
export async function setFacebookCover({ videoId, coverBuffer, mime = "image/jpeg", env = process.env, fetchImpl = xfetch } = {}) {
  if (!facebookConfigured(env) || !videoId || !coverBuffer?.length) return { ok: false, note: "cover skipped (not configured / no image)" };
  try {
    const r = await fetchImpl(`${graphBase(env)}/${encodeURIComponent(videoId)}/thumbnails`, {
      method: "POST",
      headers: { Authorization: `Bearer ${env.FB_PAGE_ACCESS_TOKEN}` },
      body: buildCoverForm(coverBuffer, { mime }),
    }, { timeout: 120000, label: "Facebook Reel cover" });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) return { ok: false, note: `cover refused (${r.status}): ${j.error?.message || "unknown"}`.slice(0, 220) };
    return { ok: true, note: "custom Reel cover set" };
  } catch (e) {
    return { ok: false, note: `cover failed: ${String(e.message || e)}`.slice(0, 220) };
  }
}

export const reelUrl = (videoId, permalink = null) =>
  permalink ? (permalink.startsWith("http") ? permalink : `https://www.facebook.com${permalink.startsWith("/") ? "" : "/"}${permalink}`)
    : videoId ? `https://www.facebook.com/reel/${videoId}` : null;

// Graph call with bounded retries on transient failures (5xx / rate limit /
// network). 4xx (bad token, missing permission, invalid param) fails fast:
// retrying cannot fix it and would burn the 30/day Reel budget checks.
async function graph(path, { env, method = "POST", params = null, timeout = 60000, label, fetchImpl, retries = 2 } = {}) {
  const url = graphBase(env) + path + (method === "GET" && params ? "?" + new URLSearchParams(params) : "");
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const r = await fetchImpl(url, {
        method,
        headers: { Authorization: `Bearer ${env.FB_PAGE_ACCESS_TOKEN}`, ...(method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) },
        body: method === "POST" ? new URLSearchParams(params || {}) : undefined,
      }, { timeout, label: label || `Facebook ${path}` });
      const j = await r.json().catch(() => ({}));
      if (r.ok && !j.error) return j;
      const code = j.error?.code, sub = j.error?.error_subcode;
      const msg = `Facebook ${label || path} failed (${r.status}${code ? `, code ${code}${sub ? "/" + sub : ""}` : ""}): ${j.error?.message || JSON.stringify(j).slice(0, 200)}`;
      const transient = r.status >= 500 || r.status === 429 || [4, 17, 32, 613].includes(code); // Meta throttling codes
      lastErr = new Error(msg);
      if (!transient || attempt === retries) throw lastErr;
    } catch (e) {
      lastErr = e;
      if (attempt === retries || /failed \(4\d\d/.test(e.message)) throw e;
    }
    await sleep(2000 * (attempt + 1));
  }
  throw lastErr;
}

// Post one Reel. Returns { status, id, postId, videoId, url, source, note }.
// Throws on failure; the caller records it as the Facebook platform status
// and keeps the Cloudinary MP4 for manual upload / retry.
// fetchImpl is injectable for tests; production uses xfetch (timed fetch).
export async function postToFacebook({ title, caption, hashtags, videoUrl = null, buffer = null, durationSec = null, coverBuffer = null, coverMime = "image/jpeg", env = process.env, pollMs = Number(env.FB_POLL_MS || 5000), maxPolls = 60, fetchImpl = xfetch } = {}) {
  if (!facebookConfigured(env)) return { status: "not_configured", note: FB_NOT_CONFIGURED };
  if (durationSec && durationSec > FB_REEL_MAX_SEC) {
    throw new Error(`Video is ${Math.round(durationSec)}s; Facebook Reels via the API are 3-${FB_REEL_MAX_SEC}s vertical. Post the Short format to Facebook instead.`);
  }
  const source = uploadSource(env);
  if (source === "binary" && !buffer) throw new Error("Facebook binary upload needs the MP4 bytes (buffer).");
  if (source === "url" && !videoUrl) throw new Error("Facebook FB_UPLOAD_SOURCE=url needs a public videoUrl for Meta to fetch.");
  const pageId = encodeURIComponent(env.FB_PAGE_ID);
  const description = buildFacebookCaption({ title, caption, hashtags });

  // 1. Start the upload session.
  const start = await graph(`/${pageId}/video_reels`, { env, params: buildStartPayload(), label: "Reels start", fetchImpl });
  const videoId = start.video_id;
  const uploadUrl = start.upload_url || `https://rupload.facebook.com/video-upload/${videoId}`;
  if (!videoId) throw new Error("Facebook Reels start returned no video_id.");

  // 2. Upload to rupload. Literal "OAuth" scheme here (Bearer is rejected).
  const headers = { Authorization: `OAuth ${env.FB_PAGE_ACCESS_TOKEN}` };
  let body;
  if (source === "url") {
    headers.file_url = videoUrl;
  } else {
    headers.offset = "0";
    headers.file_size = String(buffer.length);
    headers["Content-Type"] = "application/octet-stream";
    body = buffer;
  }
  const up = await fetchImpl(uploadUrl, { method: "POST", headers, body }, { timeout: 300000, label: "Facebook Reel upload" });
  const upJson = await up.json().catch(() => ({}));
  if (!up.ok || upJson.error || upJson.success === false) {
    throw new Error(`Facebook Reel upload failed (${up.status}): ${upJson.error?.message || JSON.stringify(upJson).slice(0, 200)}`);
  }

  // 3. Finish + publish with title/description/hashtags.
  const finish = await graph(`/${pageId}/video_reels`, {
    env, label: "Reels finish", fetchImpl,
    params: buildFinishPayload({ videoId, title, description, isAiGenerated: boolEnv(env, "FB_IS_AI_GENERATED", true) }),
  });
  const postId = finish.post_id || null;

  // 4. Poll processing/publishing. "published" is the only confirmation
  // auto-delete accepts; still-processing keeps the MP4 for a retry check.
  let last = { state: "processing", detail: "publishing" }, permalink = null;
  for (let n = 0; n < maxPolls; n++) {
    const j = await graph(`/${encodeURIComponent(videoId)}`, {
      env, method: "GET", label: "Reel status", fetchImpl,
      params: { fields: "status,permalink_url" },
    }).catch((e) => ({ _error: e.message }));
    if (!j._error) {
      permalink = j.permalink_url || permalink;
      last = interpretVideoStatus(j);
      if (last.state === "published") {
        // Custom cover via the thumbnails edge (no inline Reel cover
        // parameter exists). Best effort; result rides in coverStatus.
        const cover = coverBuffer
          ? await setFacebookCover({ videoId, coverBuffer, mime: coverMime, env, fetchImpl })
          : { ok: false, note: "no cover image supplied" };
        return { status: "posted", id: videoId, videoId, postId, url: reelUrl(videoId, permalink), source, note: null,
          coverStatus: cover.ok ? "set" : `failed: ${cover.note}` };
      }
      if (last.state === "failed") throw new Error(`Facebook Reel processing failed: ${last.detail} (video_id ${videoId})`);
    }
    if (n < maxPolls - 1) await sleep(pollMs);
  }
  return { status: "processing", id: videoId, videoId, postId, url: reelUrl(videoId, permalink), source, note: `Still processing on Facebook (${last.detail}); check the Page. video_id ${videoId}` };
}
