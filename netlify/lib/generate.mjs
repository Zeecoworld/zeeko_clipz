// Idea generation: realtime USA-only trend signals (Google Trends US +
// Google News US incl. money-habits/mystery topic searches + NPR/ABC RSS +
// Reddit r/UnresolvedMysteries & r/TrueCrime + YouTube autocomplete
// en-US, see realtime.mjs) plus Google Trends related searches (US geo,
// trends.mjs) -> Gemini picks true, documented TRUE CRIME and MYSTERY
// stories only (config.mjs NICHES = exactly those two) that work as cute
// chibi animation for a US audience. Refreshes every 3h (scheduled
// function) and on demand from the Ideas tab.
// Without a Gemini key, a deterministic scoring fallback ranks candidates
// directly, so the Ideas tab still fills with realtime topics.
import { getStore } from "@netlify/blobs";
import * as C from "./config.mjs";
import { risingFor } from "./trends.mjs";
import {
  collectRealtime, dedupeCandidates, rankBalanced, rejectReason,
  normalizeCountry, countryLabel, staleFallback, parseSuggest,
} from "./realtime.mjs";
import { llmJson, anyProvider } from "./llm.mjs";
import { scoreIdeas, storyKey, nicheTrendRanking, parseAutoSelectConfig } from "./autoselect.mjs";
import { runAutoSelect, annotateAutoQueued, loadAutoSelectLog } from "./autoselect-run.mjs";
import { contentWarning as nicheContentWarning } from "./production.mjs";

const UA = { "User-Agent": "Mozilla/5.0 (compatible; chibi-story-engine)" };
const HL = { US: "en-US" }; // US audience only

/**
 * Trend seeds for a refresh. A specific NICHE env setting (money-habits or
 * money-facts) focuses every seed on that niche; otherwise ("auto"/unset)
 * both niches contribute seeds, rotating through their US-focused seed
 * lists by day.
 */
export function seedsForRefresh(date = new Date(), env = process.env) {
  const focus = C.normalizeNiche(env?.NICHE);
  if (focus && focus !== C.AUTO_NICHE) {
    const n = C.nicheById(focus);
    return n.seeds.map((q) => ({ q, pillar: n.label, niche: n.id }));
  }
  const day = Math.floor(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) / 864e5);
  // Two niches only: take two rotating seeds per niche so related-search
  // and autocomplete signals cover both true crime and money-facts.
  return C.NICHES.flatMap((n, i) => [0, 1].map((k) => ({ q: n.seeds[(day + i + k) % n.seeds.length], pillar: n.label, niche: n.id })));
}

/** YouTube autocomplete, localised per country (hl/gl). */
async function suggest(q, country = "US") {
  try {
    const u = `https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&hl=${HL[country] || "en"}&gl=${country}&q=${encodeURIComponent(q)}`;
    const r = await fetch(u, { headers: UA, signal: AbortSignal.timeout(8000) });
    return parseSuggest(await r.json());
  } catch { return []; }
}

const ageText = (iso) => { const h = Math.floor((Date.now() - new Date(iso)) / 36e5); return h < 1 ? "less than an hour ago" : h < 48 ? `${h}h ago` : `${Math.round(h / 24)}d ago`; };

/**
 * Gather candidates. US realtime feeds are the primary fill;
 * related-search (US geo) + autocomplete (en-US) signals enrich them.
 * A focused topic search skips the realtime firehose and searches that
 * topic in the US instead.
 */
async function gather(seeds, focus = null) {
  const kv = getStore("chibi-ideas");
  let realtime = { candidates: [], sources: [], fetchedAt: new Date().toISOString(), okSources: 0, totalSources: 0, rejected: 0 };
  if (!focus) realtime = await collectRealtime().catch((e) => ({ ...realtime, error: String(e.message || e).slice(0, 160) }));

  // Related searches: cap the seed count on a general refresh (the realtime
  // feeds already fill the tab); a focused search uses its single seed.
  const risingSeeds = focus ? seeds : seeds.slice(0, 8);
  const tr = await risingFor(risingSeeds, { geos: C.GEOS, time: C.TREND_TIME, property: C.TREND_PROPERTY })
    .catch(() => ({ rows: [], blocked: true, provider: "Google Trends (direct)" }));
  let rows = tr.rows;
  let trends = { status: rows.length ? "live" : "unavailable", provider: tr.provider, fetchedAt: new Date().toISOString(), count: rows.length };
  if (!focus) {
    if (rows.length) await kv.setJSON("trends-cache", { savedAt: trends.fetchedAt, provider: tr.provider, rows }).catch(() => {});
    else {
      const c = await kv.get("trends-cache", { type: "json" }).catch(() => null);
      if (c?.rows?.length && Date.now() - new Date(c.savedAt) < 7 * 864e5) {
        rows = c.rows;
        trends = { status: "cached", provider: c.provider, fetchedAt: c.savedAt, count: rows.length, ageText: ageText(c.savedAt) };
      }
    }
  }
  const related = rows.map((r) => {
    const country = normalizeCountry(r.geo) || "ALL";
    const signal = (r.kind === "rising" ? (r.breakout ? "Breakout on Google Trends" : `Rising on Google Trends (+${r.value}%)`) : "Top related search")
      + ` (${countryLabel(country)})` + (trends.status === "cached" ? `, saved ${trends.ageText}` : "");
    return {
      query: r.query, seed: r.seed, pillar: r.pillar, niche: C.normalizeNiche(r.niche),
      country, countries: [country], source: `Google Trends ${countryLabel(country)}`,
      sources: [`Google Trends ${countryLabel(country)}`], kind: "related",
      score: (r.kind === "rising" ? (r.breakout ? 95 : Math.min(90, 65 + r.value / 100)) : 45) - (trends.status === "cached" ? 10 : 0),
      signal, whyNow: signal, trendSignal: signal, url: "", publishedAt: null, context: "",
    };
  });

  // Autocomplete: rotating niche seeds, asked in the US locale (gl=US).
  const suggSeeds = focus ? seeds : seeds.slice(0, 8);
  const sugg = await Promise.all(suggSeeds.flatMap((s) => C.GEOS.map(async (country) => ({
    s, country, list: await suggest(s.q + " story", country),
  }))));
  const autocomplete = [];
  sugg.forEach(({ s, country, list }) => list.forEach((q, rank) => {
    if (rejectReason(q)) return;
    autocomplete.push({
      query: q, seed: s.q, pillar: s.pillar, niche: s.niche || null,
      country, countries: [country], source: `YouTube search ${countryLabel(country)}`,
      sources: [`YouTube search ${countryLabel(country)}`], kind: "autocomplete",
      score: 58 - rank * 4, signal: `Searched on YouTube (${countryLabel(country)})`,
      whyNow: `People in ${countryLabel(country)} are searching this on YouTube now`,
      trendSignal: `YouTube autocomplete ${countryLabel(country)}`, url: "", publishedAt: null, context: "",
    });
  }));

  const merged = dedupeCandidates([...realtime.candidates, ...related, ...autocomplete]
    .filter((c) => c.query && !rejectReason(c.query)));
  const list = focus
    ? merged.sort((a, b) => b.score - a.score).slice(0, 80)
    : rankBalanced(merged, { limit: 90, perCountry: 45 });

  return {
    list, provider: tr.provider, blocked: tr.blocked, trends,
    sources: realtime.sources, fetchedAt: realtime.fetchedAt,
    okSources: realtime.okSources, totalSources: realtime.totalSources,
    rejected: realtime.rejected,
  };
}

const clip = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
// Every idea leaves with a concrete niche, country, source, why-now, niche
// hashtags and a fact-check note, whatever produced it (Gemini/fallback).
function finishIdea(idea) {
  const niche = C.normalizeNiche(idea.niche) && C.normalizeNiche(idea.niche) !== C.AUTO_NICHE
    ? C.normalizeNiche(idea.niche)
    : C.pickNiche({ title: idea.title || idea.query, pillar: idea.pillar });
  const def = C.nicheById(niche);
  const tags = [...new Set([...(Array.isArray(idea.hashtags) ? idea.hashtags : []), ...def.hashtags]
    .map((h) => String(h).replace(/[^a-zA-Z0-9_]/g, "")).filter(Boolean))].slice(0, 5);
  const country = normalizeCountry(idea.country) || "ALL";
  const countries = [...new Set([country, ...(idea.countries || []).map(normalizeCountry).filter(Boolean)])];
  const whyNow = clip(idea.whyNow || idea.why || idea.signal, 300);
  return {
    ...idea, niche, pillar: def.label, hashtags: tags, country, countries,
    countryLabel: countryLabel(country),
    source: clip(idea.source, 80) || "Trending",
    sources: Array.isArray(idea.sources) && idea.sources.length ? idea.sources.slice(0, 6) : [clip(idea.source, 80) || "Trending"],
    trendSignal: clip(idea.trendSignal || idea.signal, 200),
    signal: clip(idea.signal || idea.trendSignal, 300),
    whyNow, why: clip(idea.why, 300) || whyNow,
    url: typeof idea.url === "string" && /^https?:\/\//.test(idea.url) ? idea.url : "",
    publishedAt: idea.publishedAt || null,
    thumbnail: clip(idea.thumbnail, 60) || def.thumbnailHooks[0],
    hook: clip(idea.hook, 300),
    // Sensitive-case warning travels with the idea (Gemini may sharpen it;
    // otherwise the niche default). Shown in Ideas/Queue, prepended to
    // platform descriptions by production.mjs.
    contentWarning: clip(idea.contentWarning, 300) || nicheContentWarning(niche),
    factCheckNote: clip(idea.factCheckNote, 600) ||
      `Verify the dates, numbers, names and outcome of "${clip(idea.title || idea.query, 80)}" against reliable sources (court/official records, reputable reporting, reference works) before publishing. Start from the trend source (${clip(idea.source, 60) || "headline"}) and confirm the underlying documented story, not just the headline.`,
  };
}

let aiError = null;
async function gemini(list, focus, lastNiche = null) {
  aiError = null;
  if (!anyProvider()) { aiError = "GEMINI_API_KEY is not visible to functions. Add it in Netlify env vars (Functions scope) and redeploy. Showing deterministic realtime ranking meanwhile."; return null; }
  const { name, positioning, audience, style, avoid } = C.CHANNEL;
  const prompt = `You are the content strategist for the retro pixel-art personal-finance channel "${name}": ${positioning}.
Audience: ${audience}. Style: ${style}. Avoid: ${avoid.join("; ")}.${focus ? ` The viewer searched for "${focus}", so every idea must be about that topic, and still a personal-finance or money-facts topic.` : " Candidates are realtime trends from the USA only; every idea must be a money topic that matters to US viewers (US banks, taxes, prices, credit and habits)."}

${C.NONFICTION_GUARDRAILS}

Niches — ONLY these two exist (assign each idea exactly one niche id; spread the picks across both niches${lastNiche ? ` and do not lead with "${lastNiche}", the niche used most recently` : ""}):
${C.nicheCatalogueText()}

Candidate topics from realtime trend data (index. topic | country | niche hint | source/signal):
${list.map((c, i) => `${i}. ${clip(c.query, 140)}${c.context ? ` — ${clip(c.context, 120)}` : ""} | ${c.country || "ALL"} | ${c.niche || "unassigned"} | ${clip(c.signal, 160)}`).join("\n")}

Never use em dashes, en dashes or spaced hyphens in any text you write. Choose the ${C.MAX_IDEAS} best for this channel: each must be a useful, TRUE money explainer (one of the two niches above, nothing else), with a clear arc (scroll-stopping hook in the first line, the everyday situation, a turning point insight, a practical takeaway), enough well-documented facts and round numbers to tell it honestly, scenes that retro pixel-art characters can act out (kitchen tables, stores, banks, offices, receipts, coins, charts), and not overdone by every big channel. A trending headline is only a doorway: turn it into the specific, timeless money idea behind it, or drop it. Drop anything that is not personal finance or a money explainer, pure celebrity gossip, politics hot takes/opinion, live-score/weather/market churn, tutorials, tool reviews, coding topics, product news recaps, fiction, and anything unsafe or without a documented real case. Never invent facts. Thumbnail text follows the niche's hook patterns: ${C.NICHES.map((n) => `${n.id}: ${n.thumbnailHooks.join(" / ")}`).join("; ")}. Return ONLY a JSON array of objects:
{"i": index, "niche": "money-habits" | "money-facts", "country": "US" | "ALL" (US unless the topic is clearly global), "title": under 65 chars, a curiosity-driven title with a number or a surprise (never clickbait lies, never advice to buy a specific asset), "hook": the scroll-stopping opening narration line in one sentence (spoken first, shown as the big on-screen hook title: open on a surprising number or a relatable money moment), "thumbnail": max 4 words of thumbnail text adapted from that niche's hook patterns, "format": "Habit" | "Explainer" | "Myth buster" | "Money fact" | "Scam alert", "suggestedLength": "short" for a 45-75 second vertical story or "long" for a 2-3 minute story with enough material for 5 acts, "short": a 60-second version told as situation, insight and takeaway in one or two sentences, "why": one sentence on why this idea fits short pixel-art money explainers, "whyNow": one sentence on why it is trending in the US right now, based only on the candidate signal, "hashtags": 3 to 5 words without #, "contentWarning": always "Educational only, not financial advice.", "factCheckNote": the key claims to verify (numbers, rates, rules, years) and the kind of sources to verify them against}`;
  try {
    const out = await llmJson(prompt, 0.9);
    const arr = Array.isArray(out) ? out : Object.values(out).find(Array.isArray) || [];
    const picks = arr.filter((x) => list[x.i]).map((x) => finishIdea({
      ...list[x.i], ...x, i: undefined,
      country: normalizeCountry(x.country) || list[x.i].country,
      niche: C.normalizeNiche(x.niche) || list[x.i].niche,
      suggestedLength: x.suggestedLength === "long" ? "long" : "short",
    }));
    if (!picks.length) throw new Error("Gemini returned no usable picks");
    return picks;
  } catch (e) { aiError = String(e.message || e).slice(0, 200); console.error("Gemini failed:", aiError); return null; }
}

const T = [
  (q) => `The Truth About ${q}`, (q) => `How ${q} Really Works`,
  (q) => `What Nobody Tells You About ${q}`, (q) => `The Hidden Cost of ${q}`,
  (q) => `The ${q} Mistake`, (q) => `Why ${q} Matters More Than You Think`,
];
const cap = (s) => s.replace(/\b\w/g, (c) => c.toUpperCase());
const hash = (s) => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
// Deterministic fallback (no Gemini key / Gemini failure): balanced
// realtime ranking straight into idea cards, honestly labelled in the UI.
const templated = (list) => rankBalanced(list.filter((c) => c.niche && c.score >= 45), { limit: C.MAX_IDEAS, perCountry: 24 }).map((c) => finishIdea({
  ...c,
  title: c.query.length > 58 ? clip(c.query, 65) : T[hash(c.query) % T.length](cap(c.query)),
  hook: `Open on the most surprising number or relatable moment about "${clip(c.query, 80)}", then explain it simply.`,
  format: c.niche === "money-facts" ? "Explainer" : "Habit", suggestedLength: "short",
  why: `Trending in ${countryLabel(c.country)} via ${c.source}; verify the figures and rules behind the headline before scripting.`,
}));

async function run(seeds, key, focus) {
  const kv = getStore("chibi-ideas");
  const previous = focus ? null : await kv.get(key, { type: "json" }).catch(() => null);
  const g = await gather(seeds, focus);
  if (!g.list.length) {
    // Every live source failed: keep serving the last good refresh,
    // labelled stale, instead of emptying the Ideas tab.
    const stale = staleFallback(previous, null);
    if (stale?.ideas?.length) { await kv.setJSON(key, stale).catch(() => {}); return stale; }
    return null;
  }
  const state = focus ? null : await kv.get("niche-state", { type: "json" }).catch(() => null);
  const lastNiche = C.normalizeNiche(state?.lastNiche);
  const ai = await gemini(g.list, focus, lastNiche && lastNiche !== C.AUTO_NICHE ? lastNiche : null);
  // Popularity spark (0-100) on every idea; velocity compares the
  // candidate score against the same story in the previous refresh.
  const previousScores = {};
  for (const prev of previous?.ideas || []) previousScores[storyKey(prev)] = prev.score;
  const ideas = scoreIdeas(ai?.length ? ai : templated(g.list), { previousScores })
    .sort((a, b) => b.spark - a.spark);
  // Automatic selection: highest-spark ideas move into production under
  // the daily cap/threshold/dedupe rules (lib/autoselect.mjs). General
  // refreshes only — a focused topic search never auto-queues. Failure
  // here never breaks the refresh; it retries next time.
  let autoSelect = null;
  if (!focus) {
    annotateAutoQueued(ideas, await loadAutoSelectLog().catch(() => []));
    autoSelect = await runAutoSelect(ideas).catch((e) => ({ error: String(e?.message || e).slice(0, 200), queued: [] }));
  }
  const byCountry = {};
  for (const i of ideas) byCountry[i.country] = (byCountry[i.country] || 0) + 1;
  const data = {
    updatedAt: new Date().toISOString(), fetchedAt: g.fetchedAt, stale: false,
    ai: !!ai?.length, aiError: ai?.length ? null : aiError,
    provider: g.provider, blocked: g.blocked, trends: g.trends,
    sources: g.sources, okSources: g.okSources, totalSources: g.totalSources,
    rejected: g.rejected, byCountry, countries: C.GEOS,
    query: focus || null,
    // Hottest niches this refresh (auto-select produces from these first).
    nicheRanking: nicheTrendRanking(ideas, { minSpark: parseAutoSelectConfig().minSpark }),
    niche: C.normalizeNiche(process.env.NICHE) || C.AUTO_NICHE, lastNiche, ideas,
    autoSelect,
    autoSelectLog: focus ? [] : (await loadAutoSelectLog().catch(() => [])).slice(-12).reverse(),
  };
  await kv.setJSON(key, data);
  if (!focus && ideas[0]?.niche) {
    await kv.setJSON("niche-state", { lastNiche: ideas[0].niche, updatedAt: data.updatedAt }).catch(() => {});
  }
  return data;
}
const slug = (q) => "search-" + q.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 60);
export const refresh = () => run(seedsForRefresh(), "latest");
export const searchTopic = (q) => run([{ q, pillar: "Search", niche: null }], slug(q), q);
/** Pure: the "latest" ideas record after a manual auto-select run, so the
 *  Ideas card shows this run's result (and clears any stale error). */
export function mergeAutoSelectResult(data, summary, log = []) {
  return { ...data, autoSelect: summary, nicheRanking: summary.nicheRanking || data.nicheRanking, autoSelectLog: log.slice(-12).reverse() };
}
/** Persist a manual run: before this, only the 3-hourly trends refresh saved
 *  its result, so a fixed error stayed on screen until the next refresh. */
export async function saveAutoSelectResult(data, summary) {
  const log = await loadAutoSelectLog().catch(() => []);
  await getStore("chibi-ideas").setJSON("latest", mergeAutoSelectResult(data, summary, log));
}
export const load = () => getStore("chibi-ideas").get("latest", { type: "json" });
export const loadSearch = (q) => getStore("chibi-ideas").get(slug(q), { type: "json" });
