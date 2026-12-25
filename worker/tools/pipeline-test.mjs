// Pipeline tests (no network, no API keys): script prompt/parse/retry with a
// fixture shot spec, TikTok payload builders, TTS silent fallback, layout.
// Run: node worker/tools/pipeline-test.mjs   (or npm test)
//
// validateSpec comes from the engine (worker/engine/spec.mjs) when present;
// when the engine files are not there yet, a local mock with the same
// contract (clamp + defaults + throw on empty) stands in, clearly labelled.
import assert from "node:assert/strict";
import { buildScriptPrompt, parseSpec, durationProblem, estimateDurationSec, writeScript, VOCAB } from "../engine/script.mjs";
import { voiceShots, assembleWav, trimAndLevel, SR } from "../engine/tts.mjs";
import { layoutShots } from "../run.mjs";
import { pickFormat, pickPlatforms, ACTS } from "../../netlify/lib/config.mjs";
import { buildTikTokCaption, buildInitPayload, chunkPlan, privacyLevel, tiktokConfigured, postToTikTok, TIKTOK_NOT_CONFIGURED } from "../../netlify/lib/tiktok.mjs";

let passed = 0;
const ok = (name, fn) => Promise.resolve().then(fn).then(() => { passed++; console.log("ok -", name); });

// ---- fixture shot specs ----
const words = (n, seed = "story") => Array.from({ length: n }, (_, i) => `${seed}${i}`).join(" ");
const shot = (i, narrationWords, act) => ({
  narration: words(narrationWords, `shot${i}word`),
  ...(act ? { act } : {}),
  environment: VOCAB.environment[i % VOCAB.environment.length],
  timeOfDay: "day", camera: "wide",
  characters: [{ role: "saver", emotion: "shocked", pose: "hold", x: -1.2, z: 0, prop: "coin" }, { role: "spender", emotion: "worried", pose: "hide", x: 1.2, z: 0.2, prop: null }],
  props: ["map"], mood: "tense",
});
const shortFixture = () => ({
  title: "The Night The Bank Vanished", format: "short",
  shots: Array.from({ length: 16 }, (_, i) => shot(i, 9)),
  hookText: "The bank vault was empty", hookLines: ["The bank vault", "was empty"],
  caption: "One night changed everything for them", hashtags: ["truecrime", "coldcase", "chibitruecrime"],
  thumbnail: { text: "IT VANISHED", emotion: "shocked", accent: "red" },
});
const longFixture = () => {
  const counts = { hook: 8, setup: 12, escalation: 16, twist: 10, punchline: 10 }; // 56 shots
  const shots = [];
  for (const act of ACTS) for (let i = 0; i < counts[act]; i++) shots.push(shot(shots.length, 6, act));
  return { title: "The Vault That Emptied Itself", format: "long", shots, hookText: "Nobody opened that vault", caption: "A two minute money-habits story", hashtags: ["truecrime"], thumbnail: { text: "EMPTY VAULT", emotion: "shocked", accent: "blue" } };
};

// Mock validateSpec with the contract shape, used only if the engine is absent.
const mockValidateSpec = (raw, format) => {
  if (!Array.isArray(raw?.shots) || !raw.shots.length) throw new Error("no shots");
  return {
    ...raw, format,
    shots: raw.shots.map((s) => ({
      ...s, environment: s.environment || "bank", timeOfDay: s.timeOfDay || "day", camera: s.camera || "wide",
      characters: (s.characters || []).map((c) => ({ ...c, x: Math.max(-1, Math.min(1, c.x ?? 0)), z: Math.max(-1, Math.min(1, c.z ?? 0)) })),
      props: s.props || [],
    })),
  };
};
let validateSpec = mockValidateSpec, engineLabel = "mock validateSpec (engine spec.mjs absent)";
try {
  const engine = await import("../engine/spec.mjs");
  if (typeof engine.validateSpec === "function") { validateSpec = engine.validateSpec; engineLabel = "real engine validateSpec"; }
} catch { /* engine not built yet: mock stands in */ }
console.log(`Using ${engineLabel}`);

await ok("pickFormat precedence: idea length > idea format > FORMAT > CHIBI_FORMAT > short; FB opt-in default", () => {
  assert.equal(pickFormat({ length: "long", format: "short" }, { FORMAT: "short" }), "long");
  assert.equal(pickFormat({ format: "long" }, {}), "long");
  assert.equal(pickFormat({ format: "Short story" }, { FORMAT: "long", CHIBI_FORMAT: "short" }), "long");
  assert.equal(pickFormat({}, { CHIBI_FORMAT: "long" }), "long");
  assert.equal(pickFormat({}, {}), "short");
  assert.deepEqual(pickPlatforms({ platforms: ["tiktok", "bogus", "tiktok"] }), ["tiktok"]);
  assert.deepEqual(pickPlatforms({}), ["youtube", "facebook", "instagram"]); // Facebook opt-in
  assert.deepEqual(pickPlatforms({}, { DEFAULT_PLATFORMS: "youtube,tiktok,facebook" }), ["youtube", "tiktok", "facebook"]);
  assert.deepEqual(pickPlatforms({ length: "long" }, { DEFAULT_PLATFORMS: "youtube,tiktok,facebook" }), ["youtube", "tiktok"]); // FB Shorts only
});

await ok("short prompt asks for 14-20 shots, 45-75s, chibi vocab, hook, no subtitles, no acts", () => {
  const p = buildScriptPrompt({ title: "T", hook: "H", niche: "money-habits" }, "short");
  assert.match(p, /14-20 shots/); assert.match(p, /45-75 seconds/);
  assert.match(p, /environment: kitchen, bank, city, office, store/);
  assert.match(p, /"hookText":/); assert.match(p, /NO burned-in subtitles/);
  assert.doesNotMatch(p, /"act": one of/); assert.doesNotMatch(p, /stick/i);
});

await ok("long prompt asks for 48-64 shots and the 5 acts in order", () => {
  const p = buildScriptPrompt({ title: "T" }, "long", "too short");
  assert.match(p, /48-64 shots/); assert.match(p, /hook -> setup -> escalation -> twist -> punchline/);
  assert.match(p, /previous attempt was rejected: too short/);
});

await ok("fixture specs parse, validate and land in duration range", () => {
  const s = parseSpec(shortFixture(), "short", validateSpec);
  assert.equal(s.shots.length, 16); assert.equal(durationProblem(s, "short"), null);
  assert.ok(s.hookText.length > 0 && s.hookLines.length >= 1, "hookText/hookLines survive parse");
  assert.ok(estimateDurationSec(s) >= 45 && estimateDurationSec(s) <= 75, `short est ${estimateDurationSec(s)}`);
  const l = parseSpec(longFixture(), "long", validateSpec);
  assert.equal(l.shots.length, 56); assert.equal(durationProblem(l, "long"), null);
  assert.ok(estimateDurationSec(l) >= 120 && estimateDurationSec(l) <= 180, `long est ${estimateDurationSec(l)}`);
});

await ok("long spec with missing/out-of-order acts is rejected with feedback", () => {
  const bad = longFixture(); bad.shots.forEach((s) => { if (s.act === "twist") s.act = "setup"; });
  assert.throws(() => parseSpec(bad, "long", validateSpec), /missing act/);
  const bad2 = longFixture(); [bad2.shots[0], bad2.shots[55]] = [bad2.shots[55], bad2.shots[0]];
  assert.throws(() => parseSpec(bad2, "long", validateSpec), /out of order|interleave/);
});

await ok("writeScript retries on invalid duration, feeding the problem back", async () => {
  const prompts = [];
  const llm = async (prompt) => {
    prompts.push(prompt);
    const data = prompts.length === 1 ? { ...shortFixture(), shots: shortFixture().shots.slice(0, 5) } : shortFixture();
    return { data, provider: "Gemini", model: "test-model" };
  };
  const out = await writeScript({ title: "T" }, "short", { llm, validateSpec });
  assert.equal(out.attempts, 2); assert.equal(out.spec.shots.length, 16);
  assert.match(prompts[1], /previous attempt was rejected: 5 shots/);
});

await ok("TikTok caption: hashtags normalised, de-duplicated, capped", () => {
  const c = buildTikTokCaption({ caption: "It vanished overnight", hashtags: ["truecrime", "#truecrime", "true story"] });
  assert.equal(c, "It vanished overnight\n#truecrime #truestory");
  assert.ok(buildTikTokCaption({ caption: "x".repeat(3000) }).length <= 2200);
});

await ok("TikTok init payload: FILE_UPLOAD chunks and PULL_FROM_URL", () => {
  const file = buildInitPayload({ caption: "hi #x", privacy: "SELF_ONLY", videoSize: 25 * 1024 * 1024, disableDuet: true });
  assert.equal(file.post_info.privacy_level, "SELF_ONLY");
  assert.equal(file.post_info.disable_duet, true);
  assert.equal(file.post_info.is_aigc, true);
  assert.deepEqual(file.source_info, { source: "FILE_UPLOAD", video_size: 25 * 1024 * 1024, chunk_size: 10 * 1024 * 1024, total_chunk_count: 2 });
  const pull = buildInitPayload({ caption: "hi", source: "PULL_FROM_URL", videoUrl: "https://example.com/v.mp4", privacy: "PUBLIC_TO_EVERYONE" });
  assert.deepEqual(pull.source_info, { source: "PULL_FROM_URL", video_url: "https://example.com/v.mp4" });
  assert.throws(() => buildInitPayload({ source: "PULL_FROM_URL" }), /verified domain/);
  // Unknown privacy never leaks through: falls back to SELF_ONLY.
  assert.equal(buildInitPayload({ privacy: "EVERYONE", videoSize: 1000 }).post_info.privacy_level, "SELF_ONLY");
});

await ok("TikTok chunk plan ranges cover the file exactly", () => {
  for (const size of [1, 3 * 1024 * 1024, 10 * 1024 * 1024, 25 * 1024 * 1024, 100 * 1024 * 1024]) {
    const plan = chunkPlan(size);
    assert.equal(plan.ranges.length, plan.totalChunkCount);
    assert.equal(plan.ranges[0].start, 0);
    assert.equal(plan.ranges.at(-1).end, size - 1);
    for (let i = 1; i < plan.ranges.length; i++) assert.equal(plan.ranges[i].start, plan.ranges[i - 1].end + 1);
  }
});

await ok("TikTok defaults: SELF_ONLY privacy, not-configured is labelled", async () => {
  assert.equal(privacyLevel({}), "SELF_ONLY");
  assert.equal(privacyLevel({ TIKTOK_PRIVACY_LEVEL: "PUBLIC_TO_EVERYONE" }), "PUBLIC_TO_EVERYONE");
  assert.equal(privacyLevel({ TIKTOK_PRIVACY_LEVEL: "bogus" }), "SELF_ONLY");
  assert.equal(tiktokConfigured({}), false);
  const r = await postToTikTok({ caption: "x", env: {} });
  assert.equal(r.status, "not_configured");
  assert.equal(r.note, TIKTOK_NOT_CONFIGURED);
});

await ok("TTS silent fallback is labelled and timed; WAV assembly is valid", async () => {
  const shots = [{ narration: words(10) }, { narration: words(5) }];
  const failing = async () => { throw new Error("TTS down"); };
  const out = await voiceShots(shots, {}, { synth: failing, delayMs: 0, retries: 0, retryWaitMs: 0 });
  assert.deepEqual(out.silentShots, [0, 1]);
  assert.match(out.ttsNote, /Silent fallback: 2 of 2 shots/);
  assert.ok(out.durs[0] > out.durs[1]);
  const { shots: laid, durationSec } = layoutShots(shots, out.durs);
  assert.ok(laid[1].start > laid[0].start && durationSec > laid[1].start);
  const wav = assembleWav(laid, out.segs, durationSec);
  assert.equal(wav.subarray(0, 4).toString(), "RIFF");
  assert.equal(wav.readUInt32LE(24), SR);
  assert.ok(Math.abs((wav.length - 44) / (SR * 2) - durationSec) < 0.05);
});

await ok("trimAndLevel trims silence and normalises peak", () => {
  const pcm = Buffer.alloc(SR * 2); // 1s: silence, tone, silence
  for (let i = SR * 0.4; i < SR * 0.6; i++) pcm.writeInt16LE(8000, Math.floor(i) * 2);
  const out = trimAndLevel(pcm);
  assert.ok(out.length < pcm.length * 0.5, `trimmed to ${out.length}`);
  let peak = 0; for (let i = 0; i < out.length / 2; i++) peak = Math.max(peak, Math.abs(out.readInt16LE(i * 2)));
  assert.ok(peak > 20000 && peak <= 32767, `peak ${peak}`);
});

console.log(`\n${passed} pipeline tests passed (${engineLabel}).`);
