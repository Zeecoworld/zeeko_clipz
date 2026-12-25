// spec.mjs — pure, testable shot-spec validation for the chibi-story engine
// (cute chibi money-habits/mystery stories, no burned-in subtitles).
// No I/O, no randomness beyond the deterministic seed helpers below.
// Contract: validateSpec(raw, format), wordTimings(narration, durationSec),
// sceneSeed(title, id). Everything generated upstream (LLM JSON) is treated
// as untrusted: every field is clamped to its allowed set/range and given a
// safe default, so the renderer never has to defend itself.
// Niche definitions live in netlify/lib/config.mjs (pure data + helpers, the
// same import script.mjs already makes); this file owns the vocabularies and
// uses the niche only for validated niche/factCheckNote fields and for
// environment/role/hashtag/thumbnail defaults when the script omits them.
import { nicheById, normalizeNiche, rotateNiche } from "../../netlify/lib/config.mjs";
export { normalizeNiche };

export const ENVIRONMENTS = [
  "kitchen", "bank", "city", "office", "store",
  "house", "street", "school", "cafe", "park",
];
export const TIMES_OF_DAY = ["day", "sunset", "night"];
export const CAMERAS = ["push", "pan", "aerial", "cutaway", "closeup", "static", "orbit"];
export const ROLES = [
  "saver", "spender", "teller", "advisor", "boss",
  "landlord", "parent", "student", "shopper", "kid",
];
export const EMOTIONS = [
  "neutral", "happy", "shocked", "sad",
  "angry", "smug", "scared", "deadpan",
  "worried", "determined", "suspicious", "relieved",
];
export const POSES = [
  "stand", "point", "hold", "climb", "sit",
  "run", "recoil", "wave", "type", "look",
  "search", "hide",
];
export const PROPS = [
  "coin", "cash", "card", "piggy", "phone",
  "calculator", "chart", "house", "receipt", "wallet",
];
export const ACCENTS = ["red", "yellow", "blue", "green", "orange", "purple", "pink", "cyan"];
export const MOODS = ["tense", "calm", "epic", "curious", "dark", "hopeful"];

const MAX_SHOTS = { short: 24, long: 140 };
const MAX_CHARACTERS = 5;
const WORDS_PER_SEC = 2.6; // dramatic narrator pace used for duration estimates

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v, fallback) =>
  v === null || v === undefined || v === "" || typeof v === "boolean" || !Number.isFinite(Number(v))
    ? fallback
    : Number(v);
const pick = (v, allowed, fallback) => (allowed.includes(v) ? v : fallback);
const str = (v, max, fallback = "") =>
  typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) || fallback : fallback;

/** FNV-1a hash of `${title}::${id}` -> uint32. Stable across runs/machines. */
export function sceneSeed(title, id) {
  const s = `${title ?? ""}::${id ?? ""}`;
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Deterministic PRNG (mulberry32). Same seed -> same sequence, always. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Seeded float in [lo, hi) from a mulberry32 stream. */
export const randRange = (rng, lo, hi) => lo + rng() * (hi - lo);

function estimateShotDuration(narration, format) {
  const words = narration ? narration.split(/\s+/).filter(Boolean).length : 0;
  const est = words / WORDS_PER_SEC + 0.45; // breath/pause between lines
  return format === "long" ? clamp(est, 2.0, 12) : clamp(est, 1.6, 8);
}

function validateCharacter(raw, index, count, defaultRole = "saver") {
  const c = raw && typeof raw === "object" ? raw : {};
  // Default staging: spread characters across the frame if x is missing.
  const defaultX = count <= 1 ? 0 : -1.6 + (3.2 * index) / (count - 1);
  return {
    role: pick(c.role, ROLES, defaultRole),
    emotion: pick(c.emotion, EMOTIONS, "neutral"),
    pose: pick(c.pose, POSES, "stand"),
    x: clamp(num(c.x, defaultX), -3, 3),
    z: clamp(num(c.z, 0), -2, 2),
    scale: clamp(num(c.scale, 1), 0.6, 1.6),
    flip: c.flip === true,
    prop: PROPS.includes(c.prop) ? c.prop : null,
  };
}

function validateShot(raw, index, format, niche = null) {
  const s = raw && typeof raw === "object" ? raw : {};
  const narration = str(s.narration, 300);
  const rawChars = Array.isArray(s.characters) ? s.characters.slice(0, MAX_CHARACTERS) : [];
  const defaultRole = niche?.roles?.find((r) => ROLES.includes(r)) || "saver";
  const characters = (rawChars.length ? rawChars : [{}]).map((c, i, arr) =>
    validateCharacter(c, i, arr.length, defaultRole),
  );
  return {
    narration,
    act: str(s.act, 40) || null,
    environment: pick(s.environment, ENVIRONMENTS, niche?.environments?.find((e) => ENVIRONMENTS.includes(e)) || "street"),
    timeOfDay: pick(s.timeOfDay, TIMES_OF_DAY, "day"),
    camera: pick(s.camera, CAMERAS, index === 0 ? "push" : "static"),
    characters,
    props: Array.isArray(s.props)
      ? s.props.filter((p) => typeof p === "string").map((p) => p.slice(0, 30)).slice(0, 6)
      : [],
    mood: pick(s.mood, MOODS, "tense"),
    durationEst: estimateShotDuration(narration, format),
  };
}

function validateThumbnail(raw, title, niche = null) {
  const t = raw && typeof raw === "object" ? raw : {};
  let text = str(t.text, 40).toUpperCase();
  if (!text) text = str(niche?.thumbnailHooks?.[0], 40).toUpperCase() || str(title, 40).toUpperCase() || "WHAT HAPPENED?";
  text = text.split(/\s+/).slice(0, 4).join(" "); // thumbnails: <= 4 words
  const accent =
    typeof t.accent === "string" && /^#[0-9a-fA-F]{6}$/.test(t.accent)
      ? t.accent.toLowerCase()
      : pick(t.accent, ACCENTS, "red");
  return { text, emotion: pick(t.emotion, EMOTIONS, "shocked"), accent };
}


/**
 * Split hook text into up to 4 short lines (each <= 22 chars) for the
 * staggered on-screen hook title. Greedy word wrap, preferring a break
 * after punctuation once a line is reasonably full; over-long hooks are
 * truncated with an ellipsis rather than overflowing the title block.
 */
export function splitHookLines(text) {
  const words = String(text ?? "").replace(/\s+/g, " ").trim().toUpperCase().split(" ").filter(Boolean);
  if (!words.length) return [];
  const MAX_LINE = 22, MAX_LINES = 4;
  const lines = [];
  let line = "";
  for (const word of words) {
    const w = word.length > MAX_LINE ? word.slice(0, MAX_LINE - 1) + "…" : word;
    if (!line) { line = w; continue; }
    if ((line + " " + w).length <= MAX_LINE) {
      line += " " + w;
      // Sensible clause break: end the line after strong punctuation.
      if (/[.!?…]$/.test(w) || (/[,;:]$/.test(w) && line.length >= 14)) { lines.push(line); line = ""; }
    } else { lines.push(line); line = w; }
  }
  if (line) lines.push(line);
  if (lines.length <= MAX_LINES) return lines;
  const kept = lines.slice(0, MAX_LINES);
  kept[MAX_LINES - 1] = (kept[MAX_LINES - 1].replace(/[….,;:!?]+$/, "").slice(0, MAX_LINE - 1).trimEnd()) + "…";
  return kept;
}

/**
 * Clamp a raw (LLM-produced) story spec into a renderable one.
 * `format` argument wins over raw.format; defaults to "short".
 */
export function validateSpec(raw, format) {
  const r = raw && typeof raw === "object" ? raw : {};
  const fmt = pick(format ?? r.format, ["short", "long"], "short");
  const title = str(r.title, 90, "Untitled Story");
  // Niche: a valid id/label/alias clamps to that niche; "auto" resolves by
  // deterministic rotation (seeded by title, avoiding r.lastNiche); anything
  // else is null and the street/detective defaults apply.
  const nicheId = normalizeNiche(r.niche) === "auto"
    ? rotateNiche({ lastNiche: r.lastNiche, seed: r.id ?? title })
    : normalizeNiche(r.niche);
  const niche = nicheById(nicheId);
  const rawShots = Array.isArray(r.shots) ? r.shots.slice(0, MAX_SHOTS[fmt]) : [];
  const shots = (rawShots.length ? rawShots : [{ narration: title }]).map((s, i) =>
    validateShot(s, i, fmt, niche),
  );
  let hashtags = (Array.isArray(r.hashtags) ? r.hashtags : [])
    .filter((h) => typeof h === "string")
    .map((h) => "#" + h.replace(/[^a-zA-Z0-9_]/g, "").slice(0, 30))
    .filter((h) => h.length > 1)
    .slice(0, 8);
  if (!hashtags.length && niche) hashtags = niche.hashtags.map((h) => "#" + h).slice(0, 8);
  // Hook title: big staggered on-screen text over the first ~3s (this is a
  // title treatment, NOT subtitles — narration is never burned in).
  const hookText = (str(r.hookText, 100) || str(r.hook, 100)).toUpperCase()
    || str(shots[0]?.narration, 100).toUpperCase();
  return {
    title,
    hookText,
    hookLines: splitHookLines(hookText),
    format: fmt,
    niche: nicheId,
    // Nonfiction fact-check note from the script writer, preserved for the
    // report/review step (claims + sources a human should verify).
    factCheckNote: str(r.factCheckNote ?? r.factCheck, 600),
    shots,
    caption: str(r.caption, 300, title),
    hashtags,
    thumbnail: validateThumbnail(r.thumbnail, title, niche),
    seed: sceneSeed(title, fmt),
    totalDurationEst: shots.reduce((sum, s) => sum + s.durationEst, 0),
  };
}

/**
 * Word-by-word timings for one narration line. Retained for SRT/VTT and
 * other external uses only: the chibi composition must NOT render these
 * as burned-in captions/subtitles (Isaac, 2026-12-20).
 * Weights words by length, adds a beat after punctuation, and fits the
 * result inside [0.08, durationSec - 0.05]. Monotonic, non-overlapping.
 * Returns [{ word, start, end }] in seconds relative to the shot start.
 */
export function wordTimings(narration, durationSec) {
  const words = typeof narration === "string" ? narration.split(/\s+/).filter(Boolean) : [];
  const dur = Math.max(0.3, num(durationSec, 2));
  if (!words.length) return [];
  const head = Math.min(0.12, dur * 0.06);
  const tail = Math.min(0.08, dur * 0.04);
  const span = Math.max(0.1, dur - head - tail);
  const weights = words.map((w) => {
    let weight = 0.55 + Math.min(w.replace(/[^a-zA-Z0-9]/g, "").length, 12) * 0.09;
    if (/[.!?]$/.test(w)) weight += 0.55;
    else if (/[,;:—-]$/.test(w)) weight += 0.3;
    return weight;
  });
  const total = weights.reduce((a, b) => a + b, 0);
  let cursor = head;
  return words.map((word, i) => {
    const start = cursor;
    const end = i === words.length - 1 ? head + span : cursor + (weights[i] / total) * span;
    cursor = end;
    return { word, start: round3(start), end: round3(end) };
  });
}

const round3 = (v) => Math.round(v * 1000) / 1000;

/**
 * Attach real (TTS-measured) durations to validated shots, producing the
 * { ...shot, start, duration } list the Remotion composition consumes.
 * Missing/invalid durations fall back to the estimate.
 */
export function withTimings(spec, durations) {
  let start = 0;
  const shots = spec.shots.map((shot, i) => {
    const measured = Array.isArray(durations) ? num(durations[i], NaN) : NaN;
    const duration = clamp(Number.isFinite(measured) ? measured : shot.durationEst, 0.8, 20);
    const timed = { ...shot, start: round3(start), duration: round3(duration) };
    start += duration;
    return timed;
  });
  return { ...spec, shots, totalDuration: round3(start) };
}
