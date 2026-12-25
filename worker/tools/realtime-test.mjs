// realtime-test.mjs — USA-only realtime money-habits/mystery trends.
// Run: node worker/tools/realtime-test.mjs
// Parsers with fixtures, dedupe/rank, country filter, rejects, stale fallback,
// and collectRealtime with a mocked fetch (no network, no keys).
import assert from "node:assert/strict";
import {
  parseRss, parseReddit, parseSuggest, classifyNiche, rejectReason,
  dedupeCandidates, rankBalanced, filterByCountry, staleFallback,
  collectRealtime, normalizeCountry, FEEDS,
} from "../../netlify/lib/realtime.mjs";

let passed = 0;
const check = (name, fn) => { const r = fn(); if (r?.then) return r.then(() => { passed++; console.log("ok -", name); }); passed++; console.log("ok -", name); };

const TRENDS_XML = `<?xml version="1.0"?><rss xmlns:ht="https://trends.google.com/trending/rss"><channel>
<item><title>cold case</title><ht:approx_traffic>200+</ht:approx_traffic><pubDate>Wed, 16 Dec 2026 08:00:00 GMT</pubDate>
<ht:news_item><ht:news_item_title>Cold case solved after 40 years by DNA evidence</ht:news_item_title></ht:news_item></item>
<item><title>missing woman &amp; search</title><ht:approx_traffic>50,000+</ht:approx_traffic></item>
</channel></rss>`;
const NEWS_XML = `<rss><channel>
<item><title><![CDATA[Suspect arrested in cold case murder - ABC News]]></title><link>https://example.com/case</link><pubDate>Wed, 16 Dec 2026 09:00:00 GMT</pubDate><description>A &quot;remarkable&quot; clue</description></item>
</channel></rss>`;

await check("parseRss: Google Trends traffic + news context + entities", () => {
  const items = parseRss(TRENDS_XML, { id: "gtrends-us" });
  assert.equal(items.length, 2);
  assert.equal(items[0].traffic, "200+");
  assert.equal(items[0].trafficNum, 200);
  assert.match(items[0].context, /Cold case solved/);
  assert.equal(items[1].title, "missing woman & search");
  assert.equal(items[1].trafficNum, 50000);
});
await check("parseRss: Google News publisher suffix + CDATA", () => {
  const [i] = parseRss(NEWS_XML, { id: "gnews-us" });
  assert.equal(i.title, "Suspect arrested in cold case murder");
  assert.equal(i.publisher, "ABC News");
  assert.equal(i.link, "https://example.com/case");
  assert.match(i.description, /"remarkable"/);
});
await check("parseReddit + parseSuggest", () => {
  const items = parseReddit({ data: { children: [
    { data: { title: "TIL that a woman vanished without a trace", permalink: "/r/UnresolvedMysteries/x", subreddit: "UnresolvedMysteries", score: 5000, created_utc: 1797400000 } },
    { data: { title: "stickied", stickied: true } },
  ] } });
  assert.equal(items.length, 1);
  assert.equal(items[0].title, "a woman vanished without a trace");
  assert.deepEqual(parseSuggest(["q", ["a", "b"]]), ["a", "b"]);
  assert.deepEqual(parseSuggest(null), []);
});
await check("classifyNiche: money-habits/money-facts only, word boundaries", () => {
  assert.equal(classifyNiche("Award ceremony honours forward thinking"), null);
  assert.equal(classifyNiche("Ancient tomb discovered by archaeologists"), null); // old niche: no match
  assert.equal(classifyNiche("Whale rescued by wildlife team"), null);
  assert.equal(classifyNiche("Budgeting tips to pay off credit card debt and build an emergency fund"), "money-habits");
  assert.equal(classifyNiche("How inflation and interest rates change the cost of living"), "money-facts");
  assert.equal(classifyNiche("Federal Reserve raises interest rates as inflation cools"), "money-facts");
});
await check("rejectReason drops gossip/politics/churn, keeps stories", () => {
  assert.ok(rejectReason("Celebrity divorce: reality star dating again"));
  assert.ok(rejectReason("Opinion: prime minister says party leader should resign"));
  assert.ok(rejectReason("India vs Sri Lanka scorecard and match preview"));
  assert.equal(rejectReason("How to build an emergency fund in six months"), null);
});
await check("dedupe merges cross-source duplicates, unions sources", () => {
  const base = { niche: "money-habits", score: 50, kind: "news", weight: 20, publishedAt: null };
  const out = dedupeCandidates([
    { ...base, query: "How to pay off credit card debt with a budget", country: "US", countries: ["US"], source: "NPR", sources: ["NPR"] },
    { ...base, query: "How to pay off credit card debt with a budget plan", country: "ALL", countries: ["ALL"], source: "Reddit r/personalfinance", sources: ["Reddit r/personalfinance"], score: 40 },
    { ...base, query: "How inflation and interest rates change the cost of living", country: "US", countries: ["US"], source: "ABC News", sources: ["ABC News"] },
  ]);
  assert.equal(out.length, 2);
  const merged = out.find((c) => c.query.includes("credit card"));
  assert.deepEqual([...merged.countries].sort(), ["ALL", "US"]);
  assert.equal(merged.sources.length, 2);
});
await check("rankBalanced US-first; filterByCountry; US-only normalizeCountry", () => {
  const mk = (country, score, n) => ({ query: `${country} case ${n}`, country, countries: [country], score, niche: "money-habits", sources: ["x"] });
  const list = [...Array(20)].map((_, i) => mk("US", 100 - i, i))
    .concat([...Array(5)].map((_, i) => mk("ALL", 60 - i, i)));
  const ranked = rankBalanced(list, { limit: 15, perCountry: 5 });
  assert.ok(ranked.filter((x) => x.country === "US").length >= 5);
  assert.ok(ranked.filter((x) => x.country === "ALL").length >= 5);
  assert.equal(filterByCountry(list, "US").every((x) => x.country === "US"), true);
  assert.equal(normalizeCountry("United States"), "US");
  assert.equal(normalizeCountry("Canada"), null); // US-only: explicitly no UK/Canada
  assert.equal(normalizeCountry("UK"), null);
  assert.equal(normalizeCountry("GB"), null);
});
await check("staleFallback serves last good refresh, labelled", () => {
  const prev = { updatedAt: "2026-12-16T00:00:00Z", ideas: [{ title: "x" }] };
  const stale = staleFallback(prev, null);
  assert.equal(stale.stale, true);
  assert.equal(stale.ideas.length, 1);
  assert.equal(staleFallback(prev, { ideas: [{ title: "y" }] }).stale, false);
  assert.deepEqual(staleFallback(null, null).ideas, []);
});
await check("collectRealtime with mocked fetch: failures tolerated, balanced", async () => {
  const fetchImpl = async (url) => {
    if (url.includes("reddit")) return { ok: false, status: 403, text: async () => "", json: async () => ({}) };
    if (url.includes("npr")) throw new Error("fetch failed");
    const tag = url.replace(/[^a-z]/gi, "").slice(-8);
    const xml = `<rss><channel>${[1, 2, 3].map((n) =>
      `<item><title>Budget plan to pay off credit card debt ${tag} episode ${n} with savings ${tag}${n}</title><pubDate>${new Date().toUTCString()}</pubDate></item>`).join("")}</channel></rss>`;
    return { ok: true, status: 200, text: async () => xml, json: async () => ({}) };
  };
  const out = await collectRealtime({ fetchImpl, timeoutMs: 1000 });
  assert.ok(out.okSources >= 5, `okSources=${out.okSources}`);
  assert.ok(out.sources.some((s) => !s.ok && /403|fetch failed/.test(s.error)));
  assert.ok(out.candidates.some((x) => x.country === "US"));
  assert.ok(out.candidates.every((x) => ["US", "ALL"].includes(x.country)), "US/ALL only, no UK/Canada");
  assert.ok(out.candidates.every((x) => ["money-habits", "money-facts", null].includes(x.niche)));
  assert.ok(out.candidates.every((x) => x.whyNow && x.source && x.trendSignal));
});
await check("feeds are USA-only money-habits/mystery sources, no-key URLs", () => {
  assert.ok(FEEDS.filter((f) => f.country === "US").length >= 5);
  assert.ok(FEEDS.every((f) => ["US", "ALL"].includes(f.country)), "no UK/Canada feeds");
  assert.ok(!FEEDS.some((f) => /geo=GB|geo=CA|gl=GB|gl=CA|bbc|cbc|globalnews/i.test(f.url)), "no GB/CA source URLs");
  assert.ok(FEEDS.some((f) => f.url.includes("geo=US")));
  assert.ok(FEEDS.every((f) => f.url.startsWith("https://") && !/api_key|token=/.test(f.url)));
});
console.log(`\nrealtime-test: ${passed}/10 passed`);
