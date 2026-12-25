// Facebook Page Reels tests (mocked Graph API, no network, no token):
// payload builders, caption, status interpretation, full start->rupload->
// finish->poll state machine, file_url source, error/retry behaviour,
// not-configured + long-video guards, platform selection.
// Run: node worker/tools/facebook-test.mjs   (or npm test)
import assert from "node:assert/strict";
import {
  buildFacebookCaption, buildStartPayload, buildFinishPayload, interpretVideoStatus,
  facebookConfigured, facebookStatus, graphVersion, postToFacebook, reelUrl, FB_NOT_CONFIGURED,
  buildCoverForm, setFacebookCover,
} from "../../netlify/lib/facebook.mjs";
import { pickPlatforms } from "../../netlify/lib/config.mjs";

let passed = 0;
const ok = (name, fn) => Promise.resolve().then(fn).then(() => { passed++; console.log("ok -", name); });
const ENV = { FB_PAGE_ID: "12345", FB_PAGE_ACCESS_TOKEN: "page-token" };
const jsonRes = (status, obj) => ({ ok: status >= 200 && status < 300, status, json: async () => obj, text: async () => JSON.stringify(obj) });

await ok("caption: hashtags normalised, de-duplicated, capped", () => {
  assert.equal(buildFacebookCaption({ caption: "It vanished", hashtags: ["truecrime", "#truecrime", "true story"] }), "It vanished\n#truecrime #truestory");
  assert.ok(buildFacebookCaption({ caption: "x".repeat(3000) }).length <= 2200);
});

await ok("payload builders: start/finish phases, AI disclosure, guards", () => {
  assert.deepEqual(buildStartPayload(), { upload_phase: "start" });
  const f = buildFinishPayload({ videoId: 42, title: "T", description: "D #x" });
  assert.deepEqual(f, { upload_phase: "finish", video_id: "42", video_state: "PUBLISHED", title: "T", description: "D #x", is_ai_generated: true });
  assert.throws(() => buildFinishPayload({}), /video_id/);
});

await ok("status interpretation: published / processing / failed phases", () => {
  assert.equal(interpretVideoStatus({ status: { publishing_phase: { publish_status: "published" } } }).state, "published");
  assert.equal(interpretVideoStatus({ status: { video_status: "processing", processing_phase: { status: "in_progress" } } }).state, "processing");
  const bad = interpretVideoStatus({ status: { video_status: "error", processing_phase: { status: "error", error: { message: "bad codec" } } } });
  assert.equal(bad.state, "failed"); assert.match(bad.detail, /bad codec/);
  assert.equal(reelUrl("9", "/reel/9/"), "https://www.facebook.com/reel/9/");
  assert.equal(reelUrl("9"), "https://www.facebook.com/reel/9");
});

await ok("configured/status/version: no secret exposed, version clamped", () => {
  assert.equal(facebookConfigured({}), false);
  assert.equal(facebookConfigured(ENV), true);
  const s = facebookStatus(ENV);
  assert.equal(s.pageId, "12345"); assert.ok(!JSON.stringify(s).includes("page-token"));
  assert.equal(graphVersion({}), "v27.0");
  assert.equal(graphVersion({ FB_GRAPH_VERSION: "v25.0" }), "v25.0");
  assert.equal(graphVersion({ FB_GRAPH_VERSION: "bogus" }), "v27.0");
});

await ok("not configured + over-90s guards never call the API", async () => {
  let calls = 0; const fetchImpl = async () => { calls++; return jsonRes(200, {}); };
  const r = await postToFacebook({ caption: "x", env: {}, fetchImpl });
  assert.equal(r.status, "not_configured"); assert.equal(r.note, FB_NOT_CONFIGURED);
  await assert.rejects(postToFacebook({ caption: "x", buffer: Buffer.from("v"), durationSec: 150, env: ENV, fetchImpl }), /3-90s/);
  assert.equal(calls, 0);
});

await ok("full flow: start -> rupload binary (OAuth scheme) -> finish -> poll published", async () => {
  const calls = [];
  let polls = 0;
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    if (url.includes("rupload.facebook.com")) return jsonRes(200, { success: true });
    const params = opts.body ? Object.fromEntries(opts.body) : {};
    if (params.upload_phase === "start") return jsonRes(200, { video_id: "vid9", upload_url: "https://rupload.facebook.com/video-upload/vid9" });
    if (params.upload_phase === "finish") return jsonRes(200, { success: true, post_id: "12345_post1" });
    polls++; // GET status
    return jsonRes(200, polls < 2
      ? { status: { video_status: "processing", processing_phase: { status: "in_progress" } } }
      : { permalink_url: "/reel/vid9/", status: { publishing_phase: { publish_status: "published" } } });
  };
  const buf = Buffer.from("fake-mp4-bytes");
  const r = await postToFacebook({ title: "The Door", caption: "Sealed 3000 years", hashtags: ["truecrime"], buffer: buf, durationSec: 57, env: ENV, pollMs: 1, fetchImpl });
  assert.equal(r.status, "posted"); assert.equal(r.id, "vid9"); assert.equal(r.postId, "12345_post1");
  assert.equal(r.url, "https://www.facebook.com/reel/vid9/");
  assert.match(calls[0].url, /graph\.facebook\.com\/v27\.0\/12345\/video_reels/);
  const up = calls.find((c) => c.url.includes("rupload"));
  assert.equal(up.opts.headers.Authorization, "OAuth page-token");
  assert.equal(up.opts.headers.offset, "0"); assert.equal(up.opts.headers.file_size, String(buf.length));
  assert.equal(up.opts.body, buf);
  const fin = Object.fromEntries(calls.find((c) => c.opts.body instanceof URLSearchParams && c.opts.body.get("upload_phase") === "finish").opts.body);
  assert.equal(fin.video_state, "PUBLISHED"); assert.equal(fin.description, "Sealed 3000 years\n#truecrime");
  assert.equal(fin.is_ai_generated, "true");
});

await ok("file_url source: Cloudinary URL in header, no bytes sent", async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    if (url.includes("rupload")) return jsonRes(200, { success: true });
    const params = opts.body ? Object.fromEntries(opts.body) : {};
    if (params.upload_phase === "start") return jsonRes(200, { video_id: "v2" }); // no upload_url: default host built
    if (params.upload_phase === "finish") return jsonRes(200, { success: true });
    return jsonRes(200, { status: { publishing_phase: { publish_status: "published" } } });
  };
  const r = await postToFacebook({ caption: "x", videoUrl: "https://res.cloudinary.com/v.mp4", env: { ...ENV, FB_UPLOAD_SOURCE: "url" }, pollMs: 1, fetchImpl });
  assert.equal(r.status, "posted"); assert.equal(r.source, "url");
  const up = calls.find((c) => c.url.includes("rupload.facebook.com/video-upload/v2"));
  assert.equal(up.opts.headers.file_url, "https://res.cloudinary.com/v.mp4");
  assert.equal(up.opts.body, undefined);
});

await ok("processing timeout returns processing (keeps MP4), failed phase throws", async () => {
  const mk = (statusJson) => async (url, opts) => {
    if (url.includes("rupload")) return jsonRes(200, { success: true });
    const params = opts.body ? Object.fromEntries(opts.body) : {};
    if (params.upload_phase === "start") return jsonRes(200, { video_id: "v3" });
    if (params.upload_phase === "finish") return jsonRes(200, { success: true });
    return jsonRes(200, statusJson);
  };
  const slow = await postToFacebook({ caption: "x", buffer: Buffer.from("v"), env: ENV, pollMs: 1, maxPolls: 2, fetchImpl: mk({ status: { video_status: "processing" } }) });
  assert.equal(slow.status, "processing"); assert.equal(slow.id, "v3");
  await assert.rejects(
    postToFacebook({ caption: "x", buffer: Buffer.from("v"), env: ENV, pollMs: 1, fetchImpl: mk({ status: { video_status: "upload_failed" } }) }),
    /processing failed/);
});

await ok("Graph errors: 4xx fails fast with code, 5xx retried then succeeds", async () => {
  let starts = 0;
  const flaky = async (url, opts) => {
    if (url.includes("rupload")) return jsonRes(200, { success: true });
    const params = opts.body ? Object.fromEntries(opts.body) : {};
    if (params.upload_phase === "start") { starts++; return starts === 1 ? jsonRes(500, { error: { code: 1, message: "transient" } }) : jsonRes(200, { video_id: "v4" }); }
    if (params.upload_phase === "finish") return jsonRes(200, { success: true });
    return jsonRes(200, { status: { publishing_phase: { publish_status: "published" } } });
  };
  const r = await postToFacebook({ caption: "x", buffer: Buffer.from("v"), env: ENV, pollMs: 1, fetchImpl: flaky });
  assert.equal(r.status, "posted"); assert.equal(starts, 2);
  let calls = 0;
  const denied = async () => { calls++; return jsonRes(403, { error: { code: 200, message: "permission denied" } }); };
  await assert.rejects(postToFacebook({ caption: "x", buffer: Buffer.from("v"), env: ENV, fetchImpl: denied }), /code 200.*permission denied/);
  assert.equal(calls, 1);
});

await ok("platform selection: FB opt-in, env for auto-select, long drops FB", () => {
  assert.deepEqual(pickPlatforms({}, {}), ["youtube", "facebook", "instagram"]); // back-compat default
  assert.deepEqual(pickPlatforms({ platforms: ["youtube", "tiktok", "facebook"] }, {}), ["youtube", "tiktok", "facebook"]);
  assert.deepEqual(pickPlatforms({}, { AUTO_SELECT_PLATFORMS: "youtube,tiktok,facebook" }), ["youtube", "tiktok", "facebook"]);
  assert.deepEqual(pickPlatforms({ length: "long", platforms: ["youtube", "facebook"] }, {}), ["youtube"]);
  assert.deepEqual(pickPlatforms({ length: "long" }, { AUTO_SELECT_PLATFORMS: "youtube,tiktok,facebook" }), ["youtube", "tiktok"]);
  assert.deepEqual(pickPlatforms({ platforms: ["facebook", "bogus", "facebook"] }, {}), ["facebook"]);
});

await ok("cover: thumbnails edge after publish, is_preferred, best-effort refusal", async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    if (url.includes("rupload")) return jsonRes(200, { success: true });
    if (url.includes("/thumbnails")) return jsonRes(200, { id: "thumb1" });
    const params = opts.body instanceof URLSearchParams ? Object.fromEntries(opts.body) : {};
    if (params.upload_phase === "start") return jsonRes(200, { video_id: "vidC", upload_url: "https://rupload.facebook.com/video-upload/vidC" });
    if (params.upload_phase === "finish") return jsonRes(200, { success: true });
    return jsonRes(200, { status: { publishing_phase: { publish_status: "published" } } });
  };
  const r = await postToFacebook({ title: "T", caption: "C", buffer: Buffer.from("v"), coverBuffer: Buffer.from("jpeg-bytes"), durationSec: 57, env: ENV, pollMs: 1, fetchImpl });
  assert.equal(r.status, "posted"); assert.equal(r.coverStatus, "set");
  const coverCall = calls.find((c) => c.url.includes("/vidC/thumbnails"));
  assert.ok(coverCall, "thumbnails edge called");
  assert.ok(coverCall.opts.body instanceof FormData);
  assert.equal(coverCall.opts.body.get("is_preferred"), "true");
  assert.ok(coverCall.opts.body.get("source"));
  // Refusal is recorded, never thrown.
  const refused = await setFacebookCover({ videoId: "v", coverBuffer: Buffer.from("x"), env: ENV, fetchImpl: async () => jsonRes(403, { error: { message: "no permission" } }) });
  assert.equal(refused.ok, false); assert.match(refused.note, /no permission/);
  assert.throws(() => buildCoverForm(Buffer.alloc(11 * 1024 * 1024)), /10MB/);
});

console.log(`\nfacebook-test: ${passed} passed`);
