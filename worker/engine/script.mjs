// Script generation: Gemini writes a pixel-art money explainer SHOT SPEC (JSON),
// validated by the engine's validateSpec (worker/engine/spec.mjs,
// scene-agent owned).
//
// Shot spec contract (shared with the scene agent):
// { title, format: 'short'|'long', niche, factCheckNote, contentWarning,
//   hookText, hookLines,
//   shots: [{ narration, act?, environment, timeOfDay, camera,
//             characters: [{ role, emotion, pose, x, z, prop }], props }],
//   caption, hashtags, thumbnail: { text, emotion, accent } }
// Stories are TRUE CRIME or MYSTERIES only (config.mjs NICHES = exactly
// those two), US audience, fictional pixel-art characters, single
// Gemini narrator, NO burned-in subtitles: the first shot IS the hook
// (spoken hook line + big on-screen hook title from hookText/hookLines
// for the first ~3 seconds). The resolved niche, fact-check note and
// content warning travel with the spec for review.
//
// spec.mjs is imported lazily and guarded: importing this module never fails
// just because the engine files are not present yet; the clear error surfaces
// only when a script is actually generated/rendered.
import { CHANNEL, FORMATS, ACTS, NONFICTION_GUARDRAILS, nichePromptBlock, normalizeNiche, pickNiche } from "../../netlify/lib/config.mjs";
import { llmJsonMeta, isTransient } from "../../netlify/lib/llm.mjs";

// Advisory vocabularies for the prompt. validateSpec in spec.mjs is the source
// of truth and clamps anything outside its own allowed values.
// Mirrors the engine's allowed values in worker/engine/spec.mjs exactly;
// validateSpec clamps anything outside these lists to a safe default.
export const VOCAB = {
  environment: ["kitchen", "bank", "city", "office", "store", "house", "street", "school", "cafe", "park"],
  timeOfDay: ["day", "sunset", "night"],
  camera: ["push", "pan", "aerial", "cutaway", "closeup", "static", "orbit"],
  role: ["saver", "spender", "teller", "advisor", "boss", "landlord", "parent", "student", "shopper", "kid"],
  emotion: ["neutral", "happy", "shocked", "sad", "angry", "smug", "scared", "deadpan", "worried", "determined", "suspicious", "relieved"],
  pose: ["stand", "point", "hold", "climb", "sit", "run", "recoil", "wave", "type", "look", "search", "hide"],
  prop: ["coin", "cash", "card", "piggy", "phone", "calculator", "chart", "house", "receipt", "wallet"],
  mood: ["tense", "calm", "epic", "curious", "dark", "hopeful"],
  accent: ["red", "yellow", "blue", "green", "orange", "purple", "pink", "cyan"],
};

export const wordCount = (s) => String(s || "").trim().split(/\s+/).filter(Boolean).length;
// Narration runs ~2.5 words/sec; layout adds a short beat between shots.
export const estimateDurationSec = (spec) =>
  (spec?.shots || []).reduce((a, s) => a + wordCount(s.narration) / 2.5 + 0.35, 0);

/** Concrete niche for an idea: explicit selection wins, "auto"/missing rotates deterministically. */
export const resolveIdeaNiche = (idea = {}) => pickNiche(idea);

export function buildScriptPrompt(idea, format, feedback = "") {
  const F = FORMATS[format], { name, positioning, audience, style, avoid } = CHANNEL;
  const niche = resolveIdeaNiche(idea);
  const shape = format === "long"
    ? `LONG format (16:9, 2-3 minutes): ${F.minShots}-${F.maxShots} shots in exactly 5 acts, in this order: ${ACTS.join(" -> ")}. Every shot carries its "act". Roughly: hook 6-10 shots (open on a surprising number or relatable money moment, pose the question), setup 10-14 (who, where, the everyday situation), escalation 12-16 (how the problem grows, why it is easy to miss), twist 8-12 (the insight or fact that changes how you see it), punchline 6-10 (the practical takeaway, what it is worth over time, one line inviting viewers to follow for more money tips). Change environment or timeOfDay at act boundaries so the scene visibly changes. Total narration 320-430 words; each shot is ONE short spoken sentence of 5-9 words.`
    : `SHORT format (vertical, 45-75 seconds): ${F.minShots}-${F.maxShots} shots, no "act" field. Shot 1 is the hook: open on a surprising number or a relatable money moment. Middle shots build it: who and where, the everyday situation, how the problem grows, the insight that changes it. The last shot lands the practical takeaway, then one short line inviting viewers to follow for more money tips. Total narration 130-175 words; each shot is ONE short spoken sentence of 7-11 words.`;
  return `You write warm, hand-painted animated PERSONAL FINANCE stories for TikTok, set in everyday American life (US dollars, US places, paychecks, rent, 401(k), credit scores; American English) for the channel "${name}": ${positioning}. Audience: ${audience}. Style: ${style}. Avoid: ${avoid.join("; ")}.
Turn this idea into a shot-by-shot storyboard acted out by retro pixel-art characters. One narrator speaks every shot's narration; the pictures show fictional pixel-art people acting the idea out with simple props like coins, cards, receipts and charts, never a real person's likeness. There are NO burned-in subtitles or captions in the video — do not write subtitle/caption text; the only on-screen words are the big hook title at the start (hookText) and the thumbnail/cover text.
Title: "${idea.title}". Opening line: ${idea.hook || ""}. Shorts angle: ${idea.short || ""}. Why now: ${idea.why || ""}. Topic searched: ${idea.query || ""}.
${nichePromptBlock(niche)}
${NONFICTION_GUARDRAILS}
${shape}
Never use em dashes, en dashes or spaced hyphens anywhere in the text (title, caption, narration, hook): use commas, full stops or "and" instead. The hook is the first shot: shot 1 is a striking visual (the empty wallet, the huge bill, the shocked face at the checkout) and its narration IS the scroll-stopping hook line (a surprising number or a relatable money moment), never an introduction like "Today we talk about...". "hookText" is that same hook as a short big on-screen title for the first ~3 seconds (max 7 words, punchy, no gore); "hookLines" is hookText split into 2-3 short display lines.
Voice: a storyteller speaking to one person. Plain spoken English, concrete details (names, places, moments), one idea per shot, no emojis, no markdown, no stage directions inside narration.
Staging each shot so the animated characters can act it: 1-4 characters per shot, always at least one. Keep the same "role" for the same person across shots so viewers can follow them, choosing the closest role for each person (someone saving is "saver", someone overspending is "spender", a bank employee is "teller", a money coach is "advisor", an employer is "boss", a landlord is "landlord", a parent is "parent", a learner is "student", a customer is "shopper", a child is "kid"). Use "hold" with a prop (coin, cash, card, piggy, phone, calculator, chart, house, receipt, wallet) when showing money items, and worried/happy/shocked/relieved emotions to match the feeling of each line. Vary environment, camera, mood and poses as the story moves; do not repeat the same staging three shots in a row. "x" positions a character left-to-right between -3 and 3, "z" back-to-front between -2 and 2; spread characters out instead of stacking them at 0,0. "prop" is one object that character holds or uses, or null. "props" lists extra objects visible in the scene. Pick the closest environment for each place (a home budget moment is "kitchen", a purchase is "store" or "cafe", banking is "bank", a job is "office", a lesson is "school", a neighbourhood is "street" or "park", a home purchase is "house", a big economy shot is "city"), preferring this niche's environments when they fit.
Use ONLY these values where a list is given:
environment: ${VOCAB.environment.join(", ")}
timeOfDay: ${VOCAB.timeOfDay.join(", ")}
camera: ${VOCAB.camera.join(", ")}
role: ${VOCAB.role.join(", ")}
emotion: ${VOCAB.emotion.join(", ")}
pose: ${VOCAB.pose.join(", ")}
prop / props items: ${VOCAB.prop.join(", ")}
mood: ${VOCAB.mood.join(", ")}
${feedback ? `\nYour previous attempt was rejected: ${feedback}\nFix exactly that and return the complete corrected JSON.\n` : ""}
Return ONLY JSON:
{"title": under 65 chars, "format": "${format}", "niche": "${niche}", "hookText": max 7 words, the big on-screen hook title for the first ~3 seconds (adapted from shot 1's hook line), "hookLines": hookText split into 2-3 short lines, "contentWarning": always exactly "Educational only, not financial advice.", "factCheckNote": REQUIRED — the key claims in this script (dates, numbers, names, outcomes) and the kind of sources a human should verify them against before publishing, "shots": [{"narration": "...",${format === "long" ? ` "act": one of ${ACTS.join("|")},` : ""} "environment": "...", "timeOfDay": "...", "camera": "...", "characters": [{"role": "...", "emotion": "...", "pose": "...", "x": -3 to 3, "z": -2 to 2, "prop": "..." or null}], "props": ["..."], "mood": "..."}], "caption": at most 12 words for the video description (description text only, never burned into the video), "hashtags": 3 to 5 words without #, "thumbnail": {"text": max 4 punchy words, "emotion": one emotion from the list, "accent": one of ${VOCAB.accent.join(", ")}}}`;
}

// Lazy, guarded engine import: clear message, only when actually needed.
export async function loadSpecEngine() {
  try { return await import("./spec.mjs"); }
  catch (e) {
    throw new Error(`Chibi engine not found: worker/engine/spec.mjs (validateSpec/wordTimings/sceneSeed) is missing or failed to load (${String(e.message).slice(0, 160)}). The scene agent owns worker/engine/spec.mjs and worker/remotion/**; add those files, then re-run.`);
  }
}
export async function loadValidateSpec() {
  const engine = await loadSpecEngine();
  if (typeof engine.validateSpec !== "function") throw new Error("worker/engine/spec.mjs does not export validateSpec(raw, format). See the interface contract in README.md.");
  return engine.validateSpec;
}

// Normalise whatever validateSpec returns: the spec itself, { spec }, or
// { ok, spec, errors }. Throws with a readable reason when invalid.
export function parseSpec(raw, format, validateSpec) {
  if (!raw || typeof raw !== "object") throw new Error("script reply was not a JSON object");
  if (format === "long" && Array.isArray(raw.shots)) {
    const acts = raw.shots.map((s) => s?.act);
    const order = ACTS.map((a) => acts.indexOf(a));
    if (order.some((i) => i < 0)) throw new Error(`long script is missing act(s): ${ACTS.filter((a) => !acts.includes(a)).join(", ")}; every shot needs an "act" and all 5 acts must appear`);
    if (!order.every((v, i) => i === 0 || v > order[i - 1])) throw new Error(`acts are out of order; they must run ${ACTS.join(" -> ")}`);
    const last = acts.map((a, i) => [a, i]).reduce((m, [a, i]) => ((m[a] = i), m), {});
    if (!ACTS.every((a, i) => i === 0 || last[a] > last[ACTS[i - 1]])) throw new Error(`acts must not interleave; finish one act before starting the next (${ACTS.join(" -> ")})`);
  }
  let spec = raw;
  if (validateSpec) {
    const out = validateSpec(raw, format);
    if (out && typeof out === "object" && ("spec" in out || "ok" in out || "errors" in out)) {
      if (out.ok === false || (Array.isArray(out.errors) && out.errors.length && !out.spec)) {
        throw new Error("validateSpec rejected the script: " + [].concat(out.errors || "invalid").join("; ").slice(0, 300));
      }
      spec = out.spec || raw;
    } else if (out && typeof out === "object") spec = out;
  }
  if (!Array.isArray(spec.shots) || !spec.shots.length) throw new Error("script has no shots");
  if (spec.shots.some((s) => !String(s?.narration || "").trim())) throw new Error("every shot needs narration text");
  return stripSpecDashes({
    ...spec,
    title: String(spec.title || raw.title || "").slice(0, 100),
    format,
    niche: normalizeNiche(spec.niche) && normalizeNiche(spec.niche) !== "auto" ? normalizeNiche(spec.niche) : (normalizeNiche(raw.niche) !== "auto" ? normalizeNiche(raw.niche) : null),
    factCheckNote: String(spec.factCheckNote || raw.factCheckNote || "").replace(/\s+/g, " ").trim().slice(0, 600),
    contentWarning: String(spec.contentWarning || raw.contentWarning || "").replace(/\s+/g, " ").trim().slice(0, 300) || null,
    // Hook title contract: validateSpec returns hookText + hookLines;
    // fall back to the raw script / first shot so the render always has
    // a big on-screen hook for the first ~3 seconds.
    hookText: String(spec.hookText || raw.hookText || "").replace(/\s+/g, " ").trim().slice(0, 80)
      || String(spec.shots?.[0]?.narration || raw.shots?.[0]?.narration || spec.title || raw.title || "").replace(/\s+/g, " ").trim().split(/\s+/).slice(0, 7).join(" "),
    hookLines: (Array.isArray(spec.hookLines) && spec.hookLines.length ? spec.hookLines
      : Array.isArray(raw.hookLines) && raw.hookLines.length ? raw.hookLines
      : [String(spec.hookText || raw.hookText || spec.title || raw.title || "").trim()]).map((l) => String(l).replace(/\s+/g, " ").trim().slice(0, 40)).filter(Boolean).slice(0, 3),
    caption: String(spec.caption || raw.caption || "").slice(0, 300),
    hashtags: (Array.isArray(spec.hashtags) ? spec.hashtags : raw.hashtags || []).slice(0, 8).map((h) => String(h).replace(/^#/, "").trim()).filter(Boolean),
    thumbnail: spec.thumbnail && typeof spec.thumbnail === "object" ? spec.thumbnail : raw.thumbnail || null,
  });
}

const noDashes = (v = "") => String(v ?? "").replace(/\s*(?:[\u2014\u2013]|--)\s*/g, ", ").replace(/\s+-\s+/g, ", ").replace(/,\s*,/g, ",").replace(/,\s*([.!?:;])/g, "$1").replace(/[ \t]{2,}/g, " ").trim();
export function stripSpecDashes(spec) {
  const out = { ...spec };
  for (const k of ["title", "hookText", "caption", "factCheckNote", "contentWarning"]) if (typeof out[k] === "string") out[k] = noDashes(out[k]);
  if (Array.isArray(out.hookLines)) out.hookLines = out.hookLines.map(noDashes);
  if (Array.isArray(out.shots)) out.shots = out.shots.map((s) => ({ ...s, narration: noDashes(s.narration) }));
  return out;
}

export function durationProblem(spec, format) {
  const F = FORMATS[format], est = estimateDurationSec(spec), n = spec.shots.length;
  if (n < F.minShots || n > F.maxShots) return `${n} shots; a ${format} needs ${F.minShots}-${F.maxShots} shots`;
  if (est < F.minSec || est > F.maxSec) return `estimated narration length ${Math.round(est)}s; a ${format} must land between ${F.minSec}s and ${F.maxSec}s (currently ${spec.shots.reduce((a, s) => a + wordCount(s.narration), 0)} narration words)`;
  return null;
}

// Gemini -> parse -> validateSpec, retrying with feedback on an invalid spec
// or an out-of-range duration. deps { llm, validateSpec } are injectable for
// tests (worker/tools/pipeline-test.mjs mocks validateSpec when the engine
// file is absent).
export async function writeScript(idea, format, deps = {}) {
  const llm = deps.llm || ((prompt) => llmJsonMeta(prompt, 0.75));
  const validateSpec = deps.validateSpec || (await loadValidateSpec());
  const attempts = Math.max(1, Number(process.env.SCRIPT_ATTEMPTS || 4));
  let feedback = "", last;
  for (let a = 1; a <= attempts; a++) {
    try {
      const { data, provider, model } = await llm(buildScriptPrompt(idea, format, feedback));
      const niche = resolveIdeaNiche(idea); // the selected/rotated niche wins over the model's echo
      const spec = parseSpec(data && typeof data === "object" ? { ...data, niche } : data, format, validateSpec);
      spec.niche = niche;
      if (!spec.factCheckNote) spec.factCheckNote = `Verify every date, number, name and outcome in "${spec.title}" against reliable sources (court/official records, reputable reporting, reference works) before publishing.`;
      const problem = durationProblem(spec, format);
      if (problem) throw new Error(problem);
      return { spec, niche, factCheckNote: spec.factCheckNote, provider: provider || "Gemini", model: model || null, estSeconds: Math.round(estimateDurationSec(spec) * 10) / 10, attempts: a };
    } catch (e) {
      last = e;
      if (isTransient(e.message)) break; // busy servers: the caller's retry resumes; re-asking now won't help
      feedback = String(e.message).slice(0, 300);
      if (/shots; a (long|short) needs/.test(feedback)) {
        const F = FORMATS[format], aim = Math.round((F.minShots + F.maxShots) / 2);
        feedback += `. Return about ${aim} shots${format === "long" ? `, ${Math.round(aim / 5)} in each of the 5 acts` : ""}. Count them before replying.`;
      }
      console.warn(`Script attempt ${a}/${attempts} rejected: ${feedback}`);
    }
  }
  throw last;
}
