// TikTok posting via the official Content Posting API (Direct Post).
// Docs: developers.tiktok.com > Content Posting API > Direct Post / Get Started.
//
// HONEST CAVEAT (also in README/DEPLOY-CHECKLIST): an unaudited TikTok app can
// only post privately (privacy_level SELF_ONLY) to the account that authorised
// it, no matter what privacy level you request. Public posting
// (PUBLIC_TO_EVERYONE) only works after TikTok audits and approves the app.
// That is why the default privacy here is SELF_ONLY: set
// TIKTOK_PRIVACY_LEVEL=PUBLIC_TO_EVERYONE only after audit approval.
//
// Auth is env-based (no in-app OAuth flow): TIKTOK_CLIENT_KEY,
// TIKTOK_CLIENT_SECRET and a long-lived TIKTOK_REFRESH_TOKEN obtained once by
// authorising the app with the video.publish scope (steps in
// DEPLOY-CHECKLIST.md). TIKTOK_OPEN_ID is recorded for reference/status; the
// API itself identifies the account from the access token.
//
// Upload source: FILE_UPLOAD (chunked PUT of the MP4 bytes) is the default
// because PULL_FROM_URL only accepts URLs on a domain/URL-prefix verified in
// the TikTok developer portal, which a Cloudinary URL is not. Set
// TIKTOK_SOURCE=pull only if the video URL is on your verified domain.
//
// Nothing in this module throws into the YouTube path: callers catch and record
// a per-platform status. A TikTok failure must never break YouTube posting.
import { xfetch } from "./llm.mjs";
import { loadRefreshToken, saveRefreshToken } from "./tiktok-token.mjs";

const API = "https://open.tiktokapis.com/v2";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const TIKTOK_PRIVACY_LEVELS = ["PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "FOLLOWER_OF_CREATOR", "SELF_ONLY"];
export const TIKTOK_NOT_CONFIGURED = "not configured - MP4+caption saved for manual upload";

export function tiktokConfigured(env = process.env) {
  return !!(env.TIKTOK_CLIENT_KEY && env.TIKTOK_CLIENT_SECRET && env.TIKTOK_REFRESH_TOKEN);
}
export function tiktokStatus(env = process.env) {
  return {
    configured: tiktokConfigured(env),
    openId: env.TIKTOK_OPEN_ID || null,
    privacyLevel: privacyLevel(env),
    source: sourceKind(env),
    caveat: "Unaudited TikTok apps can only post privately (SELF_ONLY). Public posting needs TikTok app audit approval.",
  };
}
// Default SELF_ONLY until the app passes TikTok's audit (see header).
export function privacyLevel(env = process.env) {
  const v = String(env.TIKTOK_PRIVACY_LEVEL || "SELF_ONLY").toUpperCase();
  return TIKTOK_PRIVACY_LEVELS.includes(v) ? v : "SELF_ONLY";
}
export const sourceKind = (env = process.env) => (String(env.TIKTOK_SOURCE || "").toLowerCase() === "pull" ? "PULL_FROM_URL" : "FILE_UPLOAD");
const boolEnv = (env, name, dflt = false) => (env[name] === undefined ? dflt : /^(1|true|yes|on)$/i.test(String(env[name])));

// Caption = title/caption + hashtags, de-duplicated, capped at TikTok's 2200 chars.
export function buildTikTokCaption({ title = "", caption = "", hashtags = [] } = {}) {
  const tags = [...new Set((hashtags || []).map((h) => "#" + String(h).trim().replace(/^#+/, "").replace(/\s+/g, "")).filter((h) => h.length > 1))];
  const head = [caption || title].map((s) => String(s || "").trim()).filter(Boolean).join(" ");
  return [head, tags.join(" ")].filter(Boolean).join("\n").slice(0, 2200);
}

// Chunk plan for FILE_UPLOAD. TikTok rules: each chunk 5-64 MB, the final
// chunk may carry the remainder (so total_chunk_count = floor(size/chunk)).
// Videos under one chunk upload as a single chunk of their exact size.
export function chunkPlan(videoSize, chunkSize = 10 * 1024 * 1024) {
  const size = Math.max(1, Math.floor(videoSize));
  const chunk = Math.min(64 * 1024 * 1024, Math.max(5 * 1024 * 1024, Math.floor(chunkSize) || 10 * 1024 * 1024));
  // Fewer than two full chunks: send the whole file, with chunk_size equal to video_size
  // (TikTok rejects a single chunk that is declared smaller than the video).
  const MAX = 64 * 1024 * 1024;
  if (size < chunk * 2 && size <= MAX) return { chunkSize: size, totalChunkCount: 1, ranges: [{ start: 0, end: size - 1 }] };
  const each = size < chunk * 2 ? Math.floor(size / 2) : chunk; // over 64 MB needs two or more
  const count = Math.floor(size / each), ranges = [];
  for (let i = 0; i < count; i++) ranges.push({ start: i * each, end: i === count - 1 ? size - 1 : (i + 1) * each - 1 });
  return { chunkSize: each, totalChunkCount: count, ranges };
}

// Pure init-payload builder (unit-tested in worker/tools/pipeline-test.mjs).
export function buildInitPayload({ caption, privacy = "SELF_ONLY", source = "FILE_UPLOAD", videoUrl = null, videoSize = null, chunkSize, disableDuet = false, disableComment = false, disableStitch = false, isAigc = true, coverTimestampMs = 1000 } = {}) {
  const post_info = {
    title: String(caption || "").slice(0, 2200),
    privacy_level: TIKTOK_PRIVACY_LEVELS.includes(privacy) ? privacy : "SELF_ONLY",
    disable_duet: !!disableDuet,
    disable_comment: !!disableComment,
    disable_stitch: !!disableStitch,
    video_cover_timestamp_ms: Math.max(0, Math.floor(coverTimestampMs) || 0),
    brand_content_toggle: false,
    brand_organic_toggle: false,
    is_aigc: !!isAigc, // AI-generated narration/animation: declare it
  };
  let source_info;
  if (source === "PULL_FROM_URL") {
    if (!videoUrl) throw new Error("TikTok PULL_FROM_URL needs a videoUrl on a TikTok-verified domain.");
    source_info = { source: "PULL_FROM_URL", video_url: videoUrl };
  } else {
    if (!videoSize) throw new Error("TikTok FILE_UPLOAD needs the video size in bytes.");
    const plan = chunkPlan(videoSize, chunkSize);
    source_info = { source: "FILE_UPLOAD", video_size: Math.floor(videoSize), chunk_size: plan.chunkSize, total_chunk_count: plan.totalChunkCount };
  }
  return { post_info, source_info };
}

async function api(path, { token, body, timeout = 60000, label } = {}) {
  const r = await xfetch(API + path, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json; charset=UTF-8" },
    body: JSON.stringify(body || {}),
  }, { timeout, label: label || `TikTok ${path}` });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || (j.error && j.error.code && j.error.code !== "ok")) {
    throw new Error(`TikTok ${path} failed (${r.status}): ${j.error?.code || ""} ${j.error?.message || JSON.stringify(j).slice(0, 200)}`.trim());
  }
  return j.data || {};
}

export async function refreshAccessToken(env = process.env) {
  const current = await loadRefreshToken(env);
  const r = await xfetch(`${API}/oauth/token/`, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_key: env.TIKTOK_CLIENT_KEY || "", client_secret: env.TIKTOK_CLIENT_SECRET || "", grant_type: "refresh_token", refresh_token: current }),
  }, { timeout: 60000, label: "TikTok token refresh" });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(`TikTok token refresh failed (${r.status}): ${j.error_description || j.error || "no access_token returned"}. Re-authorise the app and update TIKTOK_REFRESH_TOKEN.`);
  // TikTok may rotate the refresh token: keep the newest one.
  if (j.refresh_token && j.refresh_token !== current) await saveRefreshToken(env, j.refresh_token);
  return { accessToken: j.access_token, openId: j.open_id || env.TIKTOK_OPEN_ID || null, scope: j.scope || "" };
}

// Creator info tells us which privacy levels this account/app may actually
// use and whether duet/comment/stitch are disabled at account level.
export const queryCreatorInfo = (token) => api("/post/publish/creator_info/query/", { token, label: "TikTok creator info" });

export async function fetchPublishStatus(token, publishId) {
  return api("/post/publish/status/fetch/", { token, body: { publish_id: publishId }, label: "TikTok publish status" });
}

// Post one video. Returns { publishId, status, privacyLevel, source, postId? }.
// Throws on failure; the caller records it as the TikTok platform status and
// keeps the Cloudinary MP4 for manual upload / retry.
export async function postToTikTok({ choice = null, title, caption, hashtags, videoUrl = null, buffer = null, coverTimestampMs = 500, env = process.env, pollMs = Number(env.TIKTOK_POLL_MS || 5000), maxPolls = 60 } = {}) {
  // TikTok has no custom cover-image upload: video_cover_timestamp_ms
  // picks a frame. 500ms lands inside the burned-in hook first-frame.
  if (!tiktokConfigured(env)) return { status: "not_configured", note: TIKTOK_NOT_CONFIGURED };
  const text = choice ? choice.title : buildTikTokCaption({ title, caption, hashtags });
  const { accessToken } = await refreshAccessToken(env);

  let privacy = privacyLevel(env);
  let disableDuet = boolEnv(env, "TIKTOK_DISABLE_DUET"), disableComment = boolEnv(env, "TIKTOK_DISABLE_COMMENT"), disableStitch = boolEnv(env, "TIKTOK_DISABLE_STITCH");
  try {
    const creator = await queryCreatorInfo(accessToken);
    const options = creator.privacy_level_options || [];
    if (options.length && !options.includes(privacy)) {
      // e.g. unaudited app: only SELF_ONLY is offered. Downgrade, never fail.
      console.warn(`TikTok privacy ${privacy} not available for this account/app (options: ${options.join(", ")}); using ${options.includes("SELF_ONLY") ? "SELF_ONLY" : options[0]}. Public posting needs TikTok app audit approval.`);
      privacy = options.includes("SELF_ONLY") ? "SELF_ONLY" : options[0];
    }
    if (creator.duet_disabled) disableDuet = true;
    if (creator.comment_disabled) disableComment = true;
    if (creator.stitch_disabled) disableStitch = true;
  } catch (e) { console.warn("TikTok creator info check skipped:", e.message); }

  // Choices made on the Post to TikTok screen replace the defaults.
  if (choice) { privacy = choice.privacy; disableComment = !choice.comment; disableDuet = !choice.duet; disableStitch = !choice.stitch; }

  const source = sourceKind(env);
  if (source === "FILE_UPLOAD" && !buffer) throw new Error("TikTok FILE_UPLOAD needs the MP4 bytes (buffer).");
  const payload = buildInitPayload({
    caption: text, privacy, source, videoUrl, videoSize: buffer?.length,
    chunkSize: Number(env.TIKTOK_CHUNK_MB || 10) * 1024 * 1024,
    disableDuet, disableComment, disableStitch, isAigc: boolEnv(env, "TIKTOK_IS_AIGC", true),
    coverTimestampMs: Number(env.TIKTOK_COVER_TIMESTAMP_MS || coverTimestampMs),
  });
  if (choice) Object.assign(payload.post_info, { brand_content_toggle: choice.branded, brand_organic_toggle: choice.yourBrand });
  const init = await api("/post/publish/video/init/", { token: accessToken, body: payload, label: "TikTok upload init" });
  const publishId = init.publish_id;
  if (!publishId) throw new Error("TikTok upload init returned no publish_id.");

  if (source === "FILE_UPLOAD") {
    if (!init.upload_url) throw new Error("TikTok upload init returned no upload_url.");
    const plan = chunkPlan(buffer.length, payload.source_info.chunk_size);
    for (const [i, range] of plan.ranges.entries()) {
      const part = buffer.subarray(range.start, range.end + 1);
      const r = await xfetch(init.upload_url, {
        method: "PUT",
        headers: { "Content-Type": "video/mp4", "Content-Length": String(part.length), "Content-Range": `bytes ${range.start}-${range.end}/${buffer.length}` },
        body: part,
      }, { timeout: 300000, label: `TikTok chunk ${i + 1}/${plan.ranges.length}` });
      if (![200, 201, 206].includes(r.status)) throw new Error(`TikTok chunk ${i + 1} upload failed (${r.status}): ${(await r.text()).slice(0, 200)}`);
    }
  }

  // Poll until TikTok finishes processing (bounded; the background function
  // has ~15 minutes and YouTube has already posted by this point).
  let last = {};
  for (let n = 0; n < maxPolls; n++) {
    last = await fetchPublishStatus(accessToken, publishId).catch((e) => ({ status: "STATUS_CHECK_FAILED", fail_reason: e.message }));
    if (last.status === "PUBLISH_COMPLETE") {
      const postId = last.publicaly_available_post_id || null;
      // id = the platform video id auto-delete requires as confirmation. A
      // SELF_ONLY (unaudited app) post is a real private post: it counts
      // only because TikTok confirmed completion and returned these ids.
      return { status: "posted", publishId, postId, id: postId || publishId, privacyLevel: privacy, source, note: privacy === "SELF_ONLY" ? "Posted privately (SELF_ONLY, unaudited TikTok app)." : null };
    }
    if (last.status === "FAILED") throw new Error(`TikTok processing failed: ${last.fail_reason || "unknown reason"} (publish_id ${publishId})`);
    if (last.status === "SEND_TO_USER_INBOX") return { status: "inbox", publishId, id: publishId, privacyLevel: privacy, source, note: "Sent to the TikTok app inbox; finish posting in the app." };
    await sleep(pollMs);
  }
  return { status: "processing", publishId, id: publishId, privacyLevel: privacy, source, note: `Still processing on TikTok (${last.status || "unknown"}); check the TikTok app. publish_id ${publishId}` };
}
