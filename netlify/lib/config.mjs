// ===== Channel profile. Gemini uses this to pick ideas and write pixel-art
// money explainers. Edit name/positioning to match the real channel before
// deploying (CHANNEL_NAME overrides the name).
// The channel covers PERSONAL FINANCE AND MONEY FACTS ONLY, for a US audience,
// acted out by fictional retro pixel-art characters. Educational only.
// NOTE: this module is also bundled into the Remotion composition (via
// worker/engine/spec.mjs), where `process` may not exist — always guard it.
const ENV = typeof process !== "undefined" && process.env ? process.env : {};
export const CHANNEL = {
  name: ENV.CHANNEL_NAME || "Pixel Money",
  positioning: "a retro pixel-art personal-finance channel teaching everyday money habits and how money really works, in short animated explainers for a US audience, acted out by fictional pixel-art characters. Educational only, never financial advice, never stock or crypto tips, never get-rich-quick",
  audience: "US adults and young adults on YouTube Shorts, YouTube long-form, Facebook Reels and Instagram Reels who want simple, honest money explanations with real numbers; they want one clear idea they can use, not hype, jargon or lectures",
  style: "one friendly narrator over retro pixel-art scenes: a scroll-stopping hook in the very first line (a surprising number or a relatable money moment, spoken, with a big on-screen hook title for the first ~3 seconds; NO burned-in subtitles), then one clear idea explained with round example numbers, a turning point, and a practical takeaway. Warm, plain spoken language, one idea per shot",
  avoid: ["any niche other than personal finance and money explainers", "naming specific stocks, crypto coins, funds, brokers or apps to buy", "promising returns, guaranteed profits or get-rich-quick schemes", "personalised financial, tax or legal advice", "politics and partisan takes", "shaming viewers about debt or income", "invented statistics, rates or laws", "gambling, betting and day-trading promotion", "coding, tutorials unrelated to money, gossip"],
};

// Shared guardrails, embedded verbatim in the idea-generation prompt
// (generate.mjs) and the script prompt (worker/engine/script.mjs).
export const NONFICTION_GUARDRAILS = `FINANCE EDUCATION RULES (non-negotiable):
- Personal finance and money explainers only, for a US audience: budgeting, saving, emergency funds, debt payoff, credit scores, banking, taxes basics, insurance basics, inflation, interest and compound growth, scams, and money psychology. Real, well-documented facts, laws and numbers only.
- Educational, never personalised advice. Never tell the viewer what to buy or sell, never name a specific stock, crypto coin, fund, broker or app to buy, never promise or imply returns, and never use get-rich-quick, guaranteed-profit, secret or urgency framing. Prefer "many people", "one common approach", "it depends".
- Never invent statistics, quotes, laws, rates or numbers. Use round, widely documented figures and soften anything uncertain ("about", "roughly", "as of 2025"). Rules that change by year (tax brackets, limits, rates) are stated "as of <year>" or avoided.
- Characters are fictional pixel-art people acting the idea out, never a real person's likeness. No attacks on named companies or people.
- Be kind: never shame viewers about money, debt or income. Practical, hopeful, respectful.
- The hook lands in the first line: open on a surprising number or a relatable money moment. That first line is spoken and shown as a big on-screen hook title; there are NO burned-in subtitles.
- Always include a "factCheckNote": the key claims (numbers, rates, rules, years) and the kind of sources (IRS, CFPB, Federal Reserve, BLS, FDIC, SEC, reputable news) a human should verify before publishing.
- The contentWarning field is always one short line: "Educational only, not financial advice."`;

// Video formats. "short" = vertical Short/TikTok/Reel; "long" = 16:9, 5 acts, custom thumbnail.
export const FORMATS = {
  short: { id: "short", label: "Short (45-75s, vertical)", minShots: 14, maxShots: 20, minSec: 45, maxSec: 75, aspect: "9:16", thumbnail: false },
  long: { id: "long", label: "Long (2-3 min, 16:9 + thumbnail)", minShots: 48, maxShots: 64, minSec: 120, maxSec: 180, aspect: "16:9", thumbnail: true, acts: ["hook", "setup", "escalation", "twist", "punchline"] },
};
export const ACTS = FORMATS.long.acts;

// Per-idea length wins, then FORMAT, then CHIBI_FORMAT, then short.
export function pickFormat(idea = {}, env = ENV) {
  for (const v of [idea.length, idea.format, env.FORMAT, env.CHIBI_FORMAT]) {
    const s = String(v || "").toLowerCase();
    if (s === "short" || s === "long") return s;
  }
  return "short";
}

// ===== Niches: exactly two, money habits and money facts. One definition
// per niche drives idea seeds, script guidance, staging defaults
// (environments/roles), thumbnail hooks and hashtags. =====
// environments/roles must stay inside the vocabularies in
// worker/engine/spec.mjs (contract: kitchen, bank, city, office, store,
// house, street, school, cafe, park; saver, spender, teller, advisor, boss,
// landlord, parent, student, shopper, kid).
// thumbnailHooks: patterns to adapt, max 4 words once {placeholders} are
// filled; the first pattern is placeholder-free so it can be used as a
// safe default.
export const NICHES = [
  { id: "money-habits", label: "Money Habits",
    guidance: "Practical everyday money habits for US viewers: budgeting methods, saving, emergency funds, paying off debt, credit scores, subscriptions and small money leaks, banking basics, simple tax basics. One clear idea, one concrete example with round numbers, one next step the viewer can try. Educational only, never personalised advice.",
    hookStyle: "Open on a relatable money moment or a surprising number (what a small habit costs over ten years), then explain the idea simply.",
    environments: ["kitchen", "store", "cafe", "bank", "house", "office", "street"],
    roles: ["saver", "spender", "parent", "student", "shopper", "kid", "advisor"],
    thumbnailHooks: ["STOP DOING THIS", "THE {NUMBER} DOLLAR HABIT", "SAVE {AMOUNT} A MONTH"],
    hashtags: ["personalfinance", "moneytips", "budgeting", "savemoney"],
    seeds: ["how to build an emergency fund in the US", "budgeting methods that actually work in America", "how to pay off debt faster in the US", "how credit scores work in the United States", "small habits that save money for Americans"] },
  { id: "money-facts", label: "Money Facts",
    guidance: "How money really works in the US, told as clear facts and documented history: inflation, interest, compound growth, credit, taxes, banks, the Federal Reserve, famous financial events and common scams. Real documented facts and round numbers only, explained simply, with no predictions and no stock or coin tips.",
    hookStyle: "Open on the surprising fact or number, then explain how it works step by step.",
    environments: ["bank", "city", "office", "school", "street", "store", "park"],
    roles: ["advisor", "teller", "boss", "student", "saver", "spender", "landlord"],
    thumbnailHooks: ["NOBODY EXPLAINS THIS", "WHY PRICES KEEP RISING", "{NUMBER} YEARS OF INTEREST"],
    hashtags: ["moneyfacts", "finance", "financialliteracy", "economics"],
    seeds: ["how inflation works explained for Americans", "how compound interest works in the US", "how the federal reserve works in the United States", "why prices rise over time in America", "how credit card interest works in the US"] },
];

export const NICHE_IDS = NICHES.map((n) => n.id);
export const AUTO_NICHE = "auto";
const NICHE_BY_ID = new Map(NICHES.map((n) => [n.id, n]));
const slugify = (v) => String(v ?? "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
// Aliases: ONLY money-adjacent names resolve. Every other old niche name
// (true crime, mysteries, history, war, sports, ...) deliberately returns
// null from normalizeNiche, so legacy data can never pull this channel off money.
const NICHE_ALIASES = {
  auto: AUTO_NICHE, rotate: AUTO_NICHE, any: AUTO_NICHE,
  finance: "money-habits", "personal-finance": "money-habits", budgeting: "money-habits", saving: "money-habits", habits: "money-habits", debt: "money-habits",
  economics: "money-facts", facts: "money-facts", "money-history": "money-facts", inflation: "money-facts", credit: "money-facts",
};
for (const n of NICHES) NICHE_ALIASES[slugify(n.label)] = n.id;

/** Clamp any niche-ish value (id, label or alias) to a niche id, "auto", or null. */
export function normalizeNiche(v) {
  const s = slugify(v);
  if (!s) return null;
  if (NICHE_BY_ID.has(s)) return s;
  return NICHE_ALIASES[s] || null;
}
export const nicheById = (id) => NICHE_BY_ID.get(normalizeNiche(id)) || null;

// FNV-1a, same family as spec.mjs sceneSeed: stable across runs and machines.
export function nicheSeedHash(seed) {
  const s = String(seed ?? "");
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return h >>> 0;
}

/**
 * Deterministic auto-rotation between the two niches: same seed -> same
 * niche, and never the last niche used (when known), so back-to-back
 * videos alternate true crime / money-facts.
 */
export function rotateNiche({ lastNiche = null, seed = "" } = {}) {
  let i = nicheSeedHash(seed) % NICHE_IDS.length;
  if (NICHE_IDS[i] === normalizeNiche(lastNiche)) i = (i + 1) % NICHE_IDS.length;
  return NICHE_IDS[i];
}

/**
 * Resolve the concrete niche for an idea. Precedence: explicit idea niche
 * (idea.niche, then the legacy idea.pillar label), then a specific NICHE env
 * setting, then deterministic auto-rotation seeded by idea id/title/date and
 * avoiding lastNiche. Always returns a real niche id, never "auto".
 */
export function pickNiche(idea = {}, { env = ENV, lastNiche = null, seed = null, date = null } = {}) {
  for (const v of [idea?.niche, idea?.pillar]) {
    const n = normalizeNiche(v);
    if (n && n !== AUTO_NICHE) return n;
  }
  const fromEnv = normalizeNiche(env?.NICHE);
  if (fromEnv && fromEnv !== AUTO_NICHE) return fromEnv;
  const s = seed ?? idea?.id ?? idea?.title ?? date ?? new Date().toISOString().slice(0, 10);
  return rotateNiche({ lastNiche: lastNiche ?? idea?.lastNiche ?? null, seed: s });
}

/** Compact niche catalogue for prompts: id, label and one-line guidance. */
export const nicheCatalogueText = () =>
  NICHES.map((n) => `- ${n.id} (${n.label}): ${n.guidance}`).join("\n");

/** Full prompt block for one resolved niche (script + thumbnail guidance). */
export function nichePromptBlock(id) {
  const n = nicheById(id);
  if (!n) return "";
  return `Niche: ${n.id} (${n.label}). ${n.guidance}
Hook style: ${n.hookStyle}
Preferred environments: ${n.environments.join(", ")}. Preferred roles: ${n.roles.join(", ")}.
Title/thumbnail hook patterns for this niche (adapt, max 4 words on the thumbnail): ${n.thumbnailHooks.join(" | ")}.
Hashtags to draw from: ${n.hashtags.map((h) => "#" + h).join(" ")}.`;
}

// Each niche is a pillar with seed searches. Rising searches are pulled for
// a rotating seed per niche (see generate.mjs), not every seed every time.
export const PILLARS = NICHES.map((n) => ({ name: n.label, niche: n.id, seeds: n.seeds }));

export const MODIFIERS = ["", " story", " documentary", " true story"];
// US audience only. The code paths stay generic (they iterate these lists),
// but this channel deliberately trends/searches in the US alone.
export const GEOS = ["US"];
export const TREND_TIME = "today 1-m";
export const TREND_PROPERTY = "youtube";
export const TRENDING_NOW_GEOS = ["US"];
// Realtime refresh cadence: scheduled function kicks a refresh every 3h;
// the Ideas tab auto-refreshes when data is older than this.
export const TREND_REFRESH_HOURS = 3;
// Trending-now titles must look like a personal-finance story, not
// general news, sport, tech, history or entertainment.
export const STORY_FILTER = /\b(budget|budgeting|saving|savings|save money|emergency fund|debt|credit score|credit card|credit report|interest rates?|compound interest|inflation|paycheck|salary|rent|mortgage|taxes|tax refund|401k|roth|ira|student loans?|subscription|scam|fraud|fees?|overdraft|bank|federal reserve|recession|cost of living|prices|money|frugal|retirement|net worth|apr)\b/i;
export const TECH_FILTER = STORY_FILTER; // legacy alias name; now the money filter
export const MAX_IDEAS = 24; // US-only refresh, split across the two niches

// Single narrator voice (Gemini TTS voice name). Override with TTS_VOICE.
export const NARRATOR = { voice: "Charon", style: "in a warm, confident money-habits storyteller voice, clear and expressive, with natural pauses for suspense and respect for the people in the case" };

// Platforms a video can post to. Per-idea selection wins (Ideas-tab
// toggles), then DEFAULT_PLATFORMS / AUTO_SELECT_PLATFORMS env (comma list,
// e.g. "youtube,tiktok,facebook" — this is how spark auto-select opts into
// Facebook), else YouTube+TikTok. Facebook is OPT-IN by default (kept from
// stick-story-engine, safer for auto-delete): set
// DEFAULT_PLATFORMS=youtube,tiktok,facebook (or AUTO_SELECT_PLATFORMS for
// auto-picks, or tick Facebook per idea in the Ideas tab) once
// FB_PAGE_ID/FB_PAGE_ACCESS_TOKEN are configured, so an unconfigured
// Facebook never blocks auto-delete. Long format drops Facebook: API Reels
// are 3-90s vertical, long videos are 2-3 min 16:9.
export const PLATFORMS = ["youtube", "tiktok", "facebook", "instagram"];
export const DEFAULT_PLATFORMS = ["youtube", "facebook", "instagram"];
const cleanPlatforms = (v) => [...new Set((Array.isArray(v) ? v : String(v || "").split(",")).map((p) => String(p).trim().toLowerCase()).filter((p) => PLATFORMS.includes(p)))];
export function pickPlatforms(idea = {}, env = ENV) {
  // TikTok only unless TIKTOK_ONLY=false is set (the older multi-platform tests use that).
  if (String(env?.TIKTOK_ONLY ?? process.env.TIKTOK_ONLY ?? "true") !== "false") return ["tiktok"];
  let list = cleanPlatforms(idea.platforms);
  if (!list.length) list = cleanPlatforms(env?.DEFAULT_PLATFORMS || env?.AUTO_SELECT_PLATFORMS);
  if (!list.length) list = [...DEFAULT_PLATFORMS];
  if (pickFormat(idea, env) === "long") list = list.filter((p) => p !== "facebook");
  return list.length ? list : ["youtube"];
}
