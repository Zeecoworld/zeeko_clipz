// spec-test.mjs — engine unit tests. Run: node worker/tools/spec-test.mjs
import assert from "node:assert/strict";
import {
  validateSpec, wordTimings, sceneSeed, mulberry32, withTimings,
  ENVIRONMENTS, CAMERAS, ROLES, EMOTIONS, POSES,
} from "../engine/spec.mjs";
import { synthMusic, synthSfx, encodeWav, SAMPLE_RATE } from "../engine/audio.mjs";

let passed = 0;
const check = (name, fn) => {
  fn();
  passed++;
  console.log("ok -", name);
};

// ---- validation & clamping ---------------------------------------------------
check("garbage input yields a renderable spec", () => {
  for (const raw of [null, undefined, 42, "nope", {}, { shots: "x" }]) {
    const s = validateSpec(raw);
    assert.equal(s.format, "short");
    assert.ok(s.shots.length >= 1);
    assert.ok(ENVIRONMENTS.includes(s.shots[0].environment));
    assert.ok(s.thumbnail.text.split(/\s+/).length <= 4);
  }
});

check("invalid enum fields fall back, valid ones survive", () => {
  const s = validateSpec({
    title: "Test",
    shots: [{
      narration: "Hello there world.",
      environment: "moon-base", timeOfDay: "dusk", camera: "drone",
      characters: [{ role: "wizard", emotion: "furious", pose: "dance", prop: "sword" }],
    }, {
      narration: "Second line here.",
      environment: "bank", timeOfDay: "night", camera: "orbit",
      characters: [{ role: "teller", emotion: "suspicious", pose: "search", prop: "chart" }],
    }],
  });
  assert.ok(ENVIRONMENTS.includes(s.shots[0].environment));
  assert.equal(s.shots[0].timeOfDay, "day");
  assert.ok(ROLES.includes(s.shots[0].characters[0].role));
  assert.equal(s.shots[0].characters[0].prop, null);
  assert.equal(s.shots[1].environment, "bank");
  assert.equal(s.shots[1].camera, "orbit");
  assert.equal(s.shots[1].characters[0].prop, "chart");
  for (const shot of s.shots) {
    assert.ok(CAMERAS.includes(shot.camera));
    for (const c of shot.characters) {
      assert.ok(ROLES.includes(c.role) && EMOTIONS.includes(c.emotion) && POSES.includes(c.pose));
    }
  }
});

check("numeric fields clamp to contract ranges", () => {
  const s = validateSpec({
    shots: [{ narration: "x", characters: [{ x: 99, z: -99, scale: 12 }, { x: -99, z: 99, scale: 0.01 }] }],
  });
  const [a, b] = s.shots[0].characters;
  assert.deepEqual([a.x, a.z, a.scale], [3, -2, 1.6]);
  assert.deepEqual([b.x, b.z, b.scale], [-3, 2, 0.6]);
  const nan = validateSpec({ shots: [{ narration: "x", characters: [{ x: "abc", scale: null }] }] });
  assert.ok(Number.isFinite(nan.shots[0].characters[0].x));
  assert.equal(nan.shots[0].characters[0].scale, 1);
});

check("shot/character/hashtag caps and format handling", () => {
  const many = { shots: Array.from({ length: 60 }, () => ({ narration: "line", characters: Array.from({ length: 9 }, () => ({})) })) };
  const short = validateSpec(many, "short");
  assert.equal(short.shots.length, 24);
  assert.equal(short.shots[0].characters.length, 5);
  const long = validateSpec(many, "long");
  assert.equal(long.format, "long");
  assert.equal(long.shots.length, 60);
  assert.equal(validateSpec({ format: "long", shots: [] }).format, "long");
  assert.equal(validateSpec({ format: "long", shots: [] }, "short").format, "short");
  const tags = validateSpec({ hashtags: ["#TrueCrime!", "cold case", "", 42, "a".repeat(50)], shots: [] });
  assert.ok(tags.hashtags.every((h) => /^#[a-zA-Z0-9_]{1,30}$/.test(h)));
});

check("thumbnail text capped at 4 words, accent validated", () => {
  const s = validateSpec({ title: "One Two Three Four Five Six", thumbnail: { text: "a b c d e f", accent: "chartreuse" }, shots: [] });
  assert.equal(s.thumbnail.text, "A B C D");
  assert.equal(s.thumbnail.accent, "red");
  const hex = validateSpec({ thumbnail: { text: "Boom", accent: "#12AB34" }, shots: [] });
  assert.equal(hex.thumbnail.accent, "#12ab34");
});

check("duration estimates are sane and ordered", () => {
  const s = validateSpec({
    shots: [
      { narration: "Short." },
      { narration: "This is a considerably longer narration line with many more words in it." },
      { narration: "" },
    ],
  });
  assert.ok(s.shots[1].durationEst > s.shots[0].durationEst);
  assert.ok(s.shots.every((sh) => sh.durationEst >= 1.6 && sh.durationEst <= 8));
  assert.ok(Math.abs(s.totalDurationEst - s.shots.reduce((a, sh) => a + sh.durationEst, 0)) < 1e-9);
});

// ---- determinism ---------------------------------------------------------------
check("sceneSeed is stable and title-sensitive", () => {
  assert.equal(sceneSeed("The Night", "short"), sceneSeed("The Night", "short"));
  assert.notEqual(sceneSeed("The Night", "short"), sceneSeed("The Day", "short"));
  assert.notEqual(sceneSeed("The Night", "short"), sceneSeed("The Night", "long"));
  const v = sceneSeed("x", "y");
  assert.ok(Number.isInteger(v) && v >= 0 && v <= 0xffffffff);
});

check("mulberry32 streams repeat exactly", () => {
  const a = mulberry32(1234);
  const b = mulberry32(1234);
  const seqA = Array.from({ length: 50 }, () => a());
  const seqB = Array.from({ length: 50 }, () => b());
  assert.deepEqual(seqA, seqB);
  assert.ok(seqA.every((v) => v >= 0 && v < 1));
  const c = mulberry32(4321);
  assert.notDeepEqual(seqA, Array.from({ length: 50 }, () => c()));
});

check("validateSpec is deterministic", () => {
  const raw = { title: "Same", shots: [{ narration: "One.", environment: "lab" }] };
  assert.deepEqual(validateSpec(raw), validateSpec(raw));
});

// ---- hook + word timings (no burned-in captions; timings feed SRT/hook) ----
check("hookText/hookLines always present and bounded", () => {
  for (const raw of [null, {}, { title: "The Empty Room", shots: [{ narration: "Nobody saw her leave." }] },
    { hookText: "He vanished mid-flight over Oregon", shots: [{ narration: "x" }] }]) {
    const s = validateSpec(raw);
    assert.ok(typeof s.hookText === "string" && s.hookText.length > 0, JSON.stringify(raw));
    assert.ok(Array.isArray(s.hookLines) && s.hookLines.length >= 1 && s.hookLines.length <= 3);
    assert.ok(s.hookLines.every((l) => typeof l === "string" && l.length > 0));
  }
});

check("wordTimings are monotonic, bounded and complete", () => {
  const line = "In November 1971, one man vanished from a plane over Oregon.";
  for (const dur of [1.2, 3.4, 7]) {
    const words = wordTimings(line, dur);
    assert.equal(words.length, 11);
    assert.equal(words.map((w) => w.word).join(" "), line);
    for (let i = 0; i < words.length; i++) {
      assert.ok(words[i].start < words[i].end, `word ${i} positive span`);
      assert.ok(words[i].start >= 0 && words[i].end <= dur + 1e-9);
      if (i > 0) assert.ok(words[i].start >= words[i - 1].end - 1e-9, "non-overlapping");
    }
  }
  assert.deepEqual(wordTimings("", 3), []);
  assert.deepEqual(wordTimings(null, 3), []);
  assert.equal(wordTimings("One", 2).length, 1);
});

check("wordTimings give punctuation a beat", () => {
  const words = wordTimings("Wait... really? Yes, absolutely now.", 4);
  const span = (w) => w.end - w.start;
  assert.ok(span(words[0]) > span(words[3])); // "Wait..." > "absolutely"? no: check vs short word
});

// ---- timeline ---------------------------------------------------------------------
check("withTimings accumulates starts and falls back to estimates", () => {
  const spec = validateSpec({ shots: [{ narration: "One two three." }, { narration: "Four five." }, { narration: "Six." }] });
  const timed = withTimings(spec, [2.5, null, 1.25]);
  assert.equal(timed.shots[0].start, 0);
  assert.equal(timed.shots[1].start, 2.5);
  assert.ok(timed.shots[1].duration > 0);
  assert.equal(timed.shots[2].start, Math.round((2.5 + timed.shots[1].duration) * 1000) / 1000);
  assert.ok(Math.abs(timed.totalDuration - (timed.shots[2].start + 1.25)) < 0.002);
});

// ---- audio synth ---------------------------------------------------------------------
check("synthMusic is deterministic, bounded, non-silent", () => {
  const a = synthMusic({ durationSec: 6, mood: "tense", seed: 77 });
  const b = synthMusic({ durationSec: 6, mood: "tense", seed: 77 });
  assert.equal(a.sampleRate, SAMPLE_RATE);
  assert.equal(a.samples.length, 6 * SAMPLE_RATE);
  assert.deepEqual(a.samples, b.samples);
  let peak = 0;
  let energy = 0;
  for (const v of a.samples) { peak = Math.max(peak, Math.abs(v)); energy += v * v; }
  assert.ok(peak <= 1 && peak > 0.1, `peak ${peak}`);
  assert.ok(energy / a.samples.length > 0.0005, "not silent");
  const c = synthMusic({ durationSec: 6, mood: "calm", seed: 78 });
  assert.notDeepEqual(a.samples, c.samples);
});

check("synthSfx + encodeWav produce valid WAV bytes", () => {
  for (const kind of ["boom", "whoosh", "click", "alarm", "sting", "pop"]) {
    const { samples, sampleRate } = synthSfx(kind, { seed: 5 });
    assert.ok(samples.length > 1000);
    assert.ok(samples.every((v) => v >= -1 && v <= 1));
    const wav = encodeWav(samples, sampleRate);
    assert.equal(wav.length, 44 + samples.length * 2);
    assert.equal(String.fromCharCode(...wav.slice(0, 4)), "RIFF");
    assert.equal(String.fromCharCode(...wav.slice(8, 12)), "WAVE");
  }
});

console.log(`\n${passed} tests passed`);
