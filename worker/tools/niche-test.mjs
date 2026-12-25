// niche-test.mjs — money-habits/money-facts-only + nonfiction tests.
// Run: node worker/tools/niche-test.mjs
// Covers: exactly two niches, old stick-story niches NOT resolving,
// deterministic auto-rotation between the two, environment/role clamping
// with niche defaults, factCheckNote + hookText/hookLines preservation,
// US-only geos, and the nonfiction guardrails in the script prompt.
// (generate.mjs itself is not imported: it needs @netlify/blobs; its
// prompt embeds the same NONFICTION_GUARDRAILS / nicheCatalogueText
// asserted here from config.mjs.)
import assert from "node:assert/strict";
import fs from "node:fs";
import {
  NICHES, NICHE_IDS, AUTO_NICHE, NONFICTION_GUARDRAILS, CHANNEL,
  GEOS, TRENDING_NOW_GEOS, MAX_IDEAS, STORY_FILTER, DEFAULT_PLATFORMS,
  normalizeNiche, nicheById, rotateNiche, pickNiche, nicheCatalogueText, PILLARS,
} from "../../netlify/lib/config.mjs";
import { validateSpec, ENVIRONMENTS, ROLES, EMOTIONS, POSES, PROPS } from "../engine/spec.mjs";
import { buildScriptPrompt, parseSpec, resolveIdeaNiche, VOCAB } from "../engine/script.mjs";

let passed = 0;
const check = (name, fn) => { fn(); passed++; console.log("ok -", name); };

const EXPECTED = ["money-habits", "money-facts"];
const OLD_NICHES = ["history", "war", "science", "business", "sports", "geography",
  "biographies", "inventions", "disasters", "animals-nature", "space",
  "internet", "ancient-civilizations", "exploration", "animals", "nature",
  "ancient", "biography", "tech", "technology", "sport", "disaster"];

check("exactly two niches: money-habits + money-facts, fully defined", () => {
  assert.deepEqual(NICHE_IDS, EXPECTED);
  assert.equal(CHANNEL.name, process.env.CHANNEL_NAME || "Pixel Money");
  for (const n of NICHES) {
    assert.ok(n.label && n.guidance.length > 40 && n.hookStyle.length > 20, n.id);
    assert.ok(n.environments.length >= 2 && n.environments.every((e) => ENVIRONMENTS.includes(e)), n.id);
    assert.ok(n.roles.length >= 2 && n.roles.every((r) => ROLES.includes(r)), n.id);
    assert.ok(n.thumbnailHooks.length >= 3, n.id);
    assert.ok(!n.thumbnailHooks[0].includes("{"), `${n.id} first thumbnail hook must be a usable default`);
    assert.ok(n.thumbnailHooks[0].split(/\s+/).length <= 4, n.id);
    assert.ok(n.hashtags.length >= 3 && n.seeds.length >= 3, n.id);
    assert.ok(n.seeds.every((s) => /america|american|united states|fbi|us\b/i.test(s)), `${n.id} seeds US-focused: ${n.seeds}`);
  }
  assert.deepEqual(PILLARS.map((p) => p.niche), EXPECTED);
  for (const id of EXPECTED) assert.ok(nicheCatalogueText().includes(id), id);
  for (const old of OLD_NICHES) assert.ok(!nicheCatalogueText().includes(`- ${old} (`), old);
});

check("contract vocabularies: environments/roles/emotions/poses/props", () => {
  assert.deepEqual(ENVIRONMENTS, ["kitchen", "bank", "city", "office", "store", "house", "street", "school", "cafe", "park"]);
  assert.deepEqual(ROLES, ["saver", "spender", "teller", "advisor", "boss", "landlord", "parent", "student", "shopper", "kid"]);
  for (const e of ["worried", "determined", "suspicious", "relieved"]) assert.ok(EMOTIONS.includes(e), e);
  for (const p of ["search", "hide"]) assert.ok(POSES.includes(p), p);
  assert.deepEqual(PROPS, ["coin", "cash", "card", "piggy", "phone", "calculator", "chart", "house", "receipt", "wallet"]);
  // Prompt vocab mirrors spec vocab exactly.
  assert.deepEqual(VOCAB.environment, ENVIRONMENTS);
  assert.deepEqual(VOCAB.role, ROLES);
  assert.deepEqual(VOCAB.emotion, EMOTIONS);
  assert.deepEqual(VOCAB.pose, POSES);
  assert.deepEqual(VOCAB.prop, PROPS);
  const s = validateSpec({ niche: "money-habits", shots: [{ narration: "One clue.", environment: "office", characters: [{ role: "advisor", emotion: "suspicious", pose: "hold", prop: "chart" }] }] });
  assert.equal(s.shots[0].environment, "office");
  assert.equal(s.shots[0].characters[0].role, "advisor");
  assert.equal(s.shots[0].characters[0].prop, "chart");
});

check("normalizeNiche: money aliases resolve, old niches do NOT", () => {
  assert.equal(normalizeNiche("money-habits"), "money-habits");
  assert.equal(normalizeNiche("Money Habits"), "money-habits");
  assert.equal(normalizeNiche("budgeting"), "money-habits");
  assert.equal(normalizeNiche("saving"), "money-habits");
  assert.equal(normalizeNiche("money-facts"), "money-facts");
  assert.equal(normalizeNiche("economics"), "money-facts");
  assert.equal(normalizeNiche("inflation"), "money-facts");
  assert.equal(normalizeNiche("AUTO"), AUTO_NICHE);
  for (const old of OLD_NICHES) assert.equal(normalizeNiche(old), null, old);
  assert.equal(normalizeNiche("cooking"), null);
  assert.equal(normalizeNiche(""), null);
  assert.equal(normalizeNiche(undefined), null);
  assert.equal(nicheById("Money Habits").id, "money-habits");
  assert.equal(nicheById("war"), null);
});

check("auto-rotation alternates the two niches, deterministic, never repeats last", () => {
  assert.equal(rotateNiche({ seed: "2026-12-20::Some Case" }), rotateNiche({ seed: "2026-12-20::Some Case" }));
  for (const last of EXPECTED) {
    for (const seed of ["a", "b", "2026-12-20", "idea-42", "The Cold Case"]) {
      assert.notEqual(rotateNiche({ lastNiche: last, seed }), last, `${last}/${seed}`);
      assert.ok(EXPECTED.includes(rotateNiche({ lastNiche: last, seed })));
    }
  }
  const spread = new Set(Array.from({ length: 60 }, (_, i) => rotateNiche({ seed: `idea-${i}` })));
  assert.deepEqual([...spread].sort(), [...EXPECTED].sort()); // both niches in play, nothing else
});

check("pickNiche precedence: idea niche > pillar label > NICHE env > rotation", () => {
  assert.equal(pickNiche({ niche: "money-facts", pillar: "Money Habits" }, { env: {} }), "money-facts");
  assert.equal(pickNiche({ pillar: "Money Habits" }, { env: {} }), "money-habits");
  assert.equal(pickNiche({ niche: "history", title: "T" }, { env: {} }), rotateNiche({ seed: "T" })); // old niche ignored
  assert.equal(pickNiche({ niche: "auto", title: "T" }, { env: { NICHE: "war" } }), rotateNiche({ seed: "T" })); // invalid env ignored
  assert.equal(pickNiche({ title: "T" }, { env: { NICHE: "economics" } }), "money-facts");
  const auto = pickNiche({ niche: "auto", id: "abc", lastNiche: "money-habits" }, { env: {} });
  assert.equal(auto, "money-facts");
  assert.equal(resolveIdeaNiche({ niche: "budgeting" }), "money-habits");
});

check("validateSpec clamps niche, resolves auto, preserves factCheckNote + hook", () => {
  const note = "Verify the 1971 date and ransom amount against FBI records.";
  const s = validateSpec({ title: "T", niche: "Money Habits", factCheckNote: note, hookText: "He vanished mid-flight", shots: [{ narration: "One clue." }] });
  assert.equal(s.niche, "money-habits");
  assert.equal(s.factCheckNote, note);
  assert.ok(s.hookText && /VANISHED/.test(s.hookText), s.hookText);
  assert.ok(Array.isArray(s.hookLines) && s.hookLines.length >= 1 && s.hookLines.length <= 3, JSON.stringify(s.hookLines));
  assert.equal(validateSpec({ niche: "history", shots: [] }).niche, null);
  const a1 = validateSpec({ title: "Same Title", niche: "auto", lastNiche: "money-facts", shots: [] });
  const a2 = validateSpec({ title: "Same Title", niche: "auto", lastNiche: "money-facts", shots: [] });
  assert.equal(a1.niche, "money-habits");
  assert.equal(a1.niche, a2.niche);
  // Hook defaults exist even when the script omits hookText.
  const bare = validateSpec({ title: "The Empty Room", shots: [{ narration: "Nobody saw her leave that night." }] });
  assert.ok(bare.hookText.length > 0 && bare.hookLines.length >= 1);
  assert.ok(validateSpec({ factCheckNote: "x".repeat(900), shots: [] }).factCheckNote.length <= 600);
});

check("niche defaults fill invalid environment/role; legacy defaults without niche", () => {
  const crime = validateSpec({ niche: "money-habits", shots: [{ narration: "x", environment: "moon", characters: [{ role: "wizard" }] }] });
  assert.equal(crime.shots[0].environment, "kitchen");
  assert.equal(crime.shots[0].characters[0].role, "saver");
  const mystery = validateSpec({ niche: "money-facts", shots: [{ narration: "x", characters: [{}] }] });
  assert.ok(ENVIRONMENTS.includes(mystery.shots[0].environment));
  assert.ok(ROLES.includes(mystery.shots[0].characters[0].role));
  const off = validateSpec({ niche: "money-facts", shots: [{ narration: "x", environment: "bank", characters: [{ role: "boss" }] }] });
  assert.equal(off.shots[0].environment, "bank");
  assert.equal(off.shots[0].characters[0].role, "boss");
  const legacy = validateSpec({ shots: [{ narration: "x", environment: "moon", characters: [{ role: "wizard" }] }] });
  assert.ok(ENVIRONMENTS.includes(legacy.shots[0].environment));
  assert.ok(ROLES.includes(legacy.shots[0].characters[0].role));
  for (const n of NICHES) {
    const s = validateSpec({ niche: n.id, shots: [{ narration: "x", characters: [{}] }] });
    assert.ok(s.hashtags.length >= 3, `${n.id} hashtags default from niche`);
    assert.ok(s.thumbnail.text.split(/\s+/).length <= 4, n.id);
  }
});

check("US-only geos, story filter, platforms default (FB opt-in)", () => {
  assert.deepEqual(GEOS, ["US"]);
  assert.deepEqual(TRENDING_NOW_GEOS, ["US"]);
  assert.equal(MAX_IDEAS, 24);
  assert.deepEqual(DEFAULT_PLATFORMS, ["youtube", "facebook", "instagram"]); // Facebook opt-in via env/toggle
  for (const t of ["How to build an emergency fund", "Credit score myths explained", "Why inflation raises your rent", "Budgeting to pay off debt"])
    assert.ok(STORY_FILTER.test(t), t);
  for (const t of ["Local team wins championship final", "New smartphone launch announced", "Ancient tomb discovered by archaeologists", "Volcano erupts near coast"])
    assert.ok(!STORY_FILTER.test(t), t);
});

check("script prompt: guardrails + niche + hook-first + NO subtitles", () => {
  for (const phrase of ["well-documented", "Never invent statistics", "never personalised advice",
    "never promise or imply returns", "fictional pixel-art", "never a real person's likeness",
    "never shame viewers", "Educational", "factCheckNote", "hook lands in the first line",
    "NO burned-in subtitles", "never name a specific stock"]) {
    assert.ok(NONFICTION_GUARDRAILS.includes(phrase), phrase);
  }
  const p = buildScriptPrompt({ title: "The Cold Case", hook: "One clue.", niche: "money-habits" }, "short");
  assert.ok(p.includes(NONFICTION_GUARDRAILS));
  assert.match(p, /Niche: money-habits \(Money Habits\)/);
  assert.match(p, /never personalised advice/);
  assert.match(p, /STOP DOING THIS/);
  assert.match(p, /"niche": "money-habits"/);
  assert.match(p, /"factCheckNote": REQUIRED/);
  assert.match(p, /"hookText":/);
  assert.match(p, /"hookLines":/);
  assert.match(p, /"contentWarning":/);
  assert.match(p, /shot 1 is a striking visual/);
  assert.match(p, /NO burned-in subtitles or captions/);
  assert.doesNotMatch(p, /stick/i);
  assert.match(p, /kitchen, bank, city, office, store, house, street, school, cafe, park/);
  assert.match(p, /saver, spender, teller, advisor, boss, landlord, parent, student, shopper, kid/);
  const d = buildScriptPrompt({ title: "The Vanishing", niche: "money-facts" }, "long");
  assert.match(d, /Niche: money-facts/);
  assert.match(d, /hook -> setup -> escalation -> twist -> punchline/);
  const auto1 = buildScriptPrompt({ title: "Some Case", niche: "auto" }, "short");
  const auto2 = buildScriptPrompt({ title: "Some Case", niche: "auto" }, "short");
  assert.equal(auto1, auto2);
  assert.match(auto1, /"niche": "(money-habits|money-facts)"/);
});

check("parseSpec preserves niche + factCheckNote + hookText/hookLines", () => {
  const raw = {
    title: "T", niche: "money-facts", factCheckNote: "Verify rates against the IRS publication.",
    hookText: "She vanished at noon", hookLines: ["She vanished", "at noon"],
    contentWarning: "Content note: missing-person case.",
    shots: [{ narration: "No trace remained.", environment: "park", characters: [{ role: "advisor", pose: "hold", prop: "chart" }] }],
    caption: "c", hashtags: ["moneyfacts"], thumbnail: { text: "STILL NO EXPLANATION", emotion: "worried", accent: "red" },
  };
  const s = parseSpec(raw, "short", validateSpec);
  assert.equal(s.niche, "money-facts");
  assert.match(s.factCheckNote, /IRS publication/);
  assert.ok(s.hookText.length > 0 && s.hookLines.length >= 1);
  assert.match(s.contentWarning, /missing-person/);
  assert.equal(s.shots[0].characters[0].role, "advisor");
});

check("no caption rendering reference in the composition (grep)", () => {
  const root = new URL("../remotion/Root.jsx", import.meta.url);
  const src = fs.readFileSync(root, "utf8");
  assert.doesNotMatch(src, /Captions/);
  // Main composition file(s): no word-by-word caption component import.
  const dir = new URL("../remotion/", import.meta.url);
  // Every component Root.jsx imports (the compositions) must be
  // caption-free: no Captions import, no word-by-word caption rendering.
  const imports = [...src.matchAll(/from\s+["']\.\/([^"']+)["']/g)].map((m) => m[1]);
  assert.ok(imports.length >= 1, "Root imports compositions");
  for (const name of imports) {
    const text = fs.readFileSync(new URL(name, dir), "utf8");
    assert.doesNotMatch(text, /Captions/, name);
  }
  // And the worker must explicitly disable captions in render props.
  const run = fs.readFileSync(new URL("../run.mjs", import.meta.url), "utf8");
  assert.match(run, /captions: false/);
  assert.doesNotMatch(run, /process\.env\.CAPTIONS/);
});

console.log(`\n${passed} niche checks passed.`);
