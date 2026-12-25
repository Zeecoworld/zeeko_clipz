// Production-pack tests: subtitle FILE (never burned in), descriptions,
// warnings, hook frame,
// duplicate guard, failure alerts. Pure logic, no network.
// Run: node worker/tools/production-test.mjs
import assert from "node:assert/strict";
import {
  buildSrt, buildVtt, subtitleCues, captionLines, buildDescriptions,
  pinnedCommentText, contentWarning, hookFrameText, COVER_TIMESTAMP_MS,
  contentFingerprint, findDuplicate, itemAlerts,
} from "../../netlify/lib/production.mjs";

let passed = 0;
const ok = (name, fn) => Promise.resolve().then(fn).then(() => { passed++; console.log("ok -", name); });

const shots = [
  { narration: "The door had been sealed for three thousand years.", start: 0, duration: 3.2 },
  { narration: "Inside, everything was exactly where they left it, untouched by time or thieves.", start: 3.2, duration: 4 },
  { narration: "", start: 7.2, duration: 1 },
];

await ok("subtitle file: SRT/VTT cues timed, ordered, empty shots skipped (manual upload only)", () => {
  const cues = subtitleCues(shots);
  assert.ok(cues.length >= 2);
  assert.equal(cues[0].start, 0);
  for (let i = 1; i < cues.length; i++) assert.ok(cues[i].start >= cues[i - 1].end - 0.001);
  const srt = buildSrt(shots);
  assert.match(srt, /^1\n00:00:00,000 --> 00:00:/);
  assert.match(srt, /sealed for three/);
  assert.ok(buildVtt(shots).startsWith("WEBVTT\n\n00:00:00.000 --> "));
  assert.ok(captionLines("word ".repeat(30)).every((l) => l.length <= 47));
});

await ok("descriptions: per-platform templates, AI disclosure, warning, hashtags", () => {
  const d = buildDescriptions({ title: "The Heist", caption: "One clue cracked it.", hashtags: ["truecrime", "#truecrime"], niche: "money-habits", format: "short" });
  assert.match(d.youtube, /AI-generated/);
  assert.match(d.youtube, /pixel-art animation/);
  assert.doesNotMatch(d.youtube, /stick/);
  assert.match(d.youtube, /#Shorts/);
  assert.match(d.youtube, /Educational only, not financial advice/);
  assert.equal((d.tiktok.match(/#truecrime/g) || []).length, 1);
  assert.ok(d.tiktok.length <= 2200 && d.facebook.length <= 2200);
  const long = buildDescriptions({ title: "T", caption: "C", hashtags: [], niche: "money-facts", format: "long" });
  assert.ok(!long.youtube.includes("#Shorts"));
  assert.match(long.youtube, /not financial advice/);
  assert.equal(contentWarning("history"), null); // old niches have no warning
  assert.match(contentWarning("money-habits"), /Educational only/);
  assert.match(contentWarning("money-facts"), /Educational only/);
  // Explicit sensitive-case warning overrides the niche default.
  const custom = buildDescriptions({ title: "T", caption: "C", niche: "money-habits", contentWarning: "Content note: discusses a missing child." });
  assert.match(custom.youtube, /missing child/);
});

await ok("pinned comment + hook frame text", () => {
  assert.match(pinnedCommentText({ title: "The Vanishing", niche: "money-facts" }), /Did you know/);
  assert.match(pinnedCommentText({ title: "X", niche: "money-habits" }), /best money habit/);
  assert.equal(hookFrameText({ thumbnailText: "sealed 3000 years" }), "SEALED 3000 YEARS");
  assert.equal(hookFrameText({ hook: "Nobody expected the door to open that morning at dawn" }).split(" ").length, 6);
  assert.equal(COVER_TIMESTAMP_MS, 500);
});

await ok("duplicate guard: fingerprint matches queue + posted history", () => {
  const idea = { title: "The Great Train Robbery!", query: "great train robbery" };
  assert.equal(contentFingerprint(idea), contentFingerprint({ title: "x", query: "Great  Train Robbery" }));
  assert.equal(findDuplicate(idea, { items: [{ id: "a", idea: { title: "Other", query: "great train robbery" } }] }).where, "queue");
  assert.equal(findDuplicate(idea, { history: [{ id: "b", title: "The Great Train Robbery", query: "great train robbery" }] }).where, "posted-history");
  assert.equal(findDuplicate(idea, { items: [{ id: "c", idea: { title: "Whale", query: "whale rescue" } }] }), null);
  assert.equal(contentFingerprint({}), null);
});

await ok("failure alerts: platform failures, cover/thumbnail, silent shots", () => {
  const alerts = itemAlerts({
    status: "posted",
    platforms: { youtube: { status: "posted" }, tiktok: { status: "failed" }, facebook: { status: "not_configured" } },
    coverStatus: "failed: refused", thumbnailStatus: "failed: 403", silentShots: [2],
  });
  assert.equal(alerts.length, 5);
  assert.match(alerts.join(" "), /TikTok posting failed/);
  assert.match(alerts.join(" "), /Reel cover/);
  assert.deepEqual(itemAlerts({ status: "ready", platforms: {} }), []);
});

console.log(`\nproduction-test: ${passed} passed`);
