// Realtime trend collection for the Ideas tab: USA ONLY (US audience,
// US cases). No UK/Canada sources. Free, no-key sources only. Every
// source is fetched independently with a timeout; a blocked/failed
// source is recorded in `sources` and never breaks the refresh (stale
// cache in generate.mjs is the last resort). Refresh cadence: every 3h
// (scheduled function) + auto-refresh in the Ideas tab when stale.
//
// Sources:
//   Google Trends daily RSS   trends.google.com/trending/rss?geo=US
//   Google News RSS           news.google.com/rss US edition + US
//                             money-habits / unsolved-mystery topic searches
//   NPR + ABC News RSS (US)
//   Reddit hot JSON           r/UnresolvedMysteries, r/TrueCrime — Reddit
//                             often 403s datacenter IPs; tolerated,
//                             country=ALL (topic-filtered, US-leaning)
//   YouTube autocomplete      suggestqueries.google.com hl=en-US gl=US
//                             (in generate.mjs, seeded searches)
// Candidates are classified/filtered to true crime + money-facts only
// (NICHE_KEYWORDS + rejectReason); gossip/politics/churn are dropped
// before Gemini ever sees them.
import * as C from "./config.mjs";

export const COUNTRIES = [
  { code: "US", label: "US", flag: "🇺🇸" },
];
export const countryLabel = (code) =>
  COUNTRIES.find((c) => c.code === code)?.label || (code === "ALL" ? "Global" : code || "");
export const normalizeCountry = (v) => {
  const s = String(v ?? "").trim().toUpperCase();
  if (s === "US" || s === "USA" || s === "UNITED STATES") return "US";
  if (s === "ALL" || s === "GLOBAL") return "ALL";
  return null; // US-only channel: GB/CA/etc. deliberately do not resolve
};

const UA = { "User-Agent": "Mozilla/5.0 (compatible; chibi-story-engine/1.0; +https://netlify.app)", "Accept-Language": "en-US,en;q=0.9" };

// One entry per feed. `kind`: trends | news | reddit. `weight` feeds scoring.
export const FEEDS = [
  { id: "gtrends-us", source: "Google Trends US", country: "US", kind: "trends", weight: 30, url: "https://trends.google.com/trending/rss?geo=US" },
  { id: "gnews-us", source: "Google News US", country: "US", kind: "news", weight: 22, url: "https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en" },
  { id: "gnews-us-money", source: "Google News US Personal Finance", country: "US", kind: "news", weight: 26, url: "https://news.google.com/rss/search?q=personal%20finance%20OR%20budgeting%20OR%20credit%20score%20OR%20emergency%20fund&hl=en-US&gl=US&ceid=US:en" },
  { id: "gnews-us-economy", source: "Google News US Money Explained", country: "US", kind: "news", weight: 24, url: "https://news.google.com/rss/search?q=inflation%20explained%20OR%20interest%20rates%20OR%20savings%20account%20OR%20student%20loans&hl=en-US&gl=US&ceid=US:en" },
  { id: "npr", source: "NPR", country: "US", kind: "news", weight: 20, url: "https://feeds.npr.org/1001/rss.xml" },
  { id: "abc", source: "ABC News", country: "US", kind: "news", weight: 18, url: "https://abcnews.go.com/abcnews/topstories" },
  { id: "reddit-personalfinance", source: "Reddit r/personalfinance", country: "ALL", kind: "reddit", weight: 22, url: "https://www.reddit.com/r/personalfinance/hot.json?limit=25&raw_json=1" },
  { id: "reddit-frugal", source: "Reddit r/Frugal", country: "ALL", kind: "reddit", weight: 18, url: "https://www.reddit.com/r/Frugal/hot.json?limit=25&raw_json=1" },
];

// ---------- text helpers ----------
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", hellip: "…", mdash: "—", ndash: "–" };
export function decodeEntities(s) {
  return String(s ?? "")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
}
export const stripTags = (s) => decodeEntities(s).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const clip = (v, n) => stripTags(v).slice(0, n);

// ---------- parsers (pure, fixture-tested) ----------
/** Parse an RSS 2.0 / Atom-ish feed into items. Handles Google Trends
 *  ht:approx_traffic + ht:news_item_title, and Google News " - Publisher"
 *  title suffixes. */
export function parseRss(xml, feed = {}) {
  const items = [];
  const blocks = String(xml ?? "").match(/<item[\s>][\s\S]*?<\/item>|<entry[\s>][\s\S]*?<\/entry>/g) || [];
  for (const b of blocks) {
    const tag = (name) => {
      const m = b.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "i"));
      return m ? stripTags(m[1]) : "";
    };
    let title = tag("title");
    if (!title) continue;
    // Google News appends " - Publisher"; keep the headline, note publisher.
    let publisher = "";
    if (feed.id?.startsWith("gnews")) {
      const m = title.match(/^(.*\S)\s+-\s+([^-]{2,60})$/);
      if (m) { title = m[1]; publisher = m[2]; }
    }
    const link = tag("link") || (b.match(/<link[^>]*href="([^"]+)"/i)?.[1] ?? "");
    const pub = tag("pubDate") || tag("published") || tag("updated") || tag("dc:date");
    const traffic = tag("ht:approx_traffic");
    const newsTitles = [...b.matchAll(/<ht:news_item_title>([\s\S]*?)<\/ht:news_item_title>/g)].map((m) => stripTags(m[1])).filter(Boolean);
    items.push({
      title, link, publisher,
      publishedAt: pub && !isNaN(Date.parse(pub)) ? new Date(pub).toISOString() : null,
      description: clip(tag("description") || tag("summary"), 300),
      traffic: traffic || null,
      trafficNum: traffic ? Number(String(traffic).replace(/[^0-9]/g, "")) || 0 : 0,
      context: newsTitles.slice(0, 2).join(" · "),
    });
  }
  return items;
}

export function parseReddit(json) {
  const kids = json?.data?.children || [];
  return kids.map((k) => k?.data).filter((d) => d?.title && !d.stickied && !d.over_18)
    .map((d) => ({
      title: stripTags(d.title).replace(/^TIL\s+(that\s+)?/i, ""),
      link: d.permalink ? `https://www.reddit.com${d.permalink}` : (d.url || ""),
      publisher: d.subreddit ? `r/${d.subreddit}` : "",
      publishedAt: d.created_utc ? new Date(d.created_utc * 1000).toISOString() : null,
      description: clip(d.selftext || "", 300),
      traffic: d.score ? `${d.score} upvotes` : null,
      trafficNum: Number(d.score) || 0,
      context: "",
    }));
}

export function parseSuggest(json) {
  return Array.isArray(json?.[1]) ? json[1].filter((x) => typeof x === "string" && x.trim()) : [];
}

// ---------- story-worthiness: niche classification + rejects ----------
// Keyword hints per niche. Deliberately broad; Gemini makes the final call,
// this only ranks/filters candidates and powers the no-key fallback.
export const NICHE_KEYWORDS = {
  "money-habits": ["budget", "budgeting", "saving", "savings", "save money", "emergency fund", "paycheck", "debt", "pay off", "credit score", "credit card", "subscription", "frugal", "rent", "mortgage", "401k", "roth", "ira", "side hustle", "overdraft", "bank account", "paycheck", "student loan", "tax refund", "grocery", "habit"],
  "money-facts": ["inflation", "interest rate", "interest rates", "compound interest", "federal reserve", "the fed", "recession", "economy", "economics", "tax bracket", "fdic", "scam", "fraud", "credit report", "apr", "gdp", "minimum wage", "cost of living", "prices", "housing market", "bank failure", "social security"],
};

export function classifyNiche(text) {
  const t = String(text ?? "").toLowerCase();
  let best = null, bestScore = 0;
  for (const [id, words] of Object.entries(NICHE_KEYWORDS)) {
    let s = 0;
    for (const w of words) {
      // Word-boundary match so "war" does not fire on award/forward.
      const re = new RegExp(`\\b${w.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`);
      if (re.test(t)) s += w.includes(" ") ? 3 : 2;
    }
    if (s > bestScore) { best = id; bestScore = s; }
  }
  return bestScore >= 2 ? best : null;
}

// Reject pure celebrity gossip, politics hot takes, live/score/weather
// churn and unsafe content before Gemini ever sees the list.
const REJECTS = [
  [/\b(celebrity|kardashian|influencer|reality star|love island|bachelor|dating|divorce|pregnant|baby bump|red carpet|outfit|swimsuit|bikini|sexy|hot pics?)\b/i, "celebrity gossip"],
  [/\b(opinion|op-ed|editorial|comment:|column:|hot take|should resign|poll shows|approval rating|election campaign|party leader|prime minister says|president says|minister says|mp says|senator says|congress|parliament debate|senate|senator|senators|congress|congressional|house of representatives|white house|pentagon|secretary of defense|hegseth|testify|testifies|testimony|hearing|panel|subpoena|impeach\w*|indict\w*|republicans?|democrats?|gop|governor|mayor|supreme court|cabinet|administration|campaign|ballot|midterms?|vote[sd]?|trump|biden)\b/i, "politics/opinion"],
  [/\b(live updates?|live blog|as it happened|breaking news live)\b/i, "live churn"],
  [/\b(weather forecast|met office warning|temperature|rain expected|snow expected|heatwave warning)\b/i, "weather"],
  [/\b(horoscope|astrology|zodiac|lottery numbers|winning numbers|powerball numbers)\b/i, "horoscope/lottery"],
  [/\b(score|full-time|half-time|match report|transfer rumou?r|betting odds|fantasy football)\b/i, "sports churn"],
  [/\b(stock market today|shares (rise|fall|jump|drop)|ftse|dow jones|nasdaq (rise|fall)|oil prices? (rise|fall))\b/i, "market churn"],
  [/\b(meme ?coin|pump and dump|stock picks?|best stocks? to buy|buy now|guaranteed returns?|get rich quick|forex signals?|sports betting|casino|day trading|options trading|nft)\b/i, "speculation/tips"],
  [/\b(graphic|gore|behead|massacre footage|child abuse|sexual assault details)\b/i, "unsafe/graphic"],
  [/\b(deals?|discount|% off|black friday|best .{0,20} to buy|review:|hands-on)\b/i, "shopping/review"],
  [/\b(vs\.?|scorecard|match preview|live score|spelling bee|wordle|school closings?|news today|cricbuzz|ipl auction|strictly come dancing|love island|bake off final)\b/i, "churn/entertainment"],
  [/^(news|weather|traffic|lottery|horoscope)\b/i, "generic churn"],
  [/\b(affairs? with|sex with|date night|premiere|red carpet|morning news brief|news brief|ranked:|salaries of)\b/i, "gossip/listicle"],
];
export function rejectReason(text) {
  const t = String(text ?? "");
  if (t.trim().length < 12) return "too short";
  for (const [re, why] of REJECTS) if (re.test(t)) return why;
  return null;
}

// Story-shape bonus: documented-event language that animates well.
const STORY_WORDS = /\b(budget|saving|savings|debt|credit score|emergency fund|inflation|interest|compound|paycheck|subscription|scam|mistake|myth|hidden fee|fees?|\$\d+|\d+ dollars|\d+%|per month|a year|rent|mortgage|taxes|refund)\b/gi;

export function scoreCandidate(c, now = Date.now()) {
  let s = c.weight ?? 15;
  if (c.trafficNum) s += Math.min(25, Math.log10(c.trafficNum + 1) * 6);
  if (c.publishedAt) {
    const ageH = (now - Date.parse(c.publishedAt)) / 36e5;
    if (ageH < 3) s += 18; else if (ageH < 12) s += 12; else if (ageH < 36) s += 6; else if (ageH > 24 * 14) s -= 10;
  }
  if (c.niche) s += 10; else s -= 14;
  if (String(c.query).trim().split(/\s+/).length <= 2 && !c.context) s -= 10; // bare names/brands
  s += Math.min(16, (String(c.query).match(STORY_WORDS) || []).length * 5);
  if (c.kind === "trends") s += 12; // people are actively searching it
  if ((c.sources?.length || 1) > 1) s += 8 * (c.sources.length - 1); // cross-source confirmation
  if ((c.countries?.length || 1) > 1) s += 6;
  return Math.round(s);
}

// ---------- dedupe + balanced ranking ----------
const STOP = new Set("the a an and or of to in on for with as at by from is are was were be been it its this that after before over under".split(" "));
export const titleKey = (t) => String(t ?? "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter((w) => w && !STOP.has(w)).sort().join(" ");
const tokenSet = (t) => new Set(titleKey(t).split(" ").filter(Boolean));
function similar(a, b) {
  const A = tokenSet(a), B = tokenSet(b);
  if (!A.size || !B.size) return false;
  let inter = 0; for (const w of A) if (B.has(w)) inter++;
  return inter / Math.min(A.size, B.size) >= 0.72;
}

/** Merge duplicates (same story from several feeds/countries), keeping the
 *  strongest copy and unioning sources/countries. */
export function dedupeCandidates(list) {
  const out = [];
  for (const c of [...list].sort((a, b) => (b.score ?? 0) - (a.score ?? 0))) {
    const hit = out.find((o) => titleKey(o.query) === titleKey(c.query) || similar(o.query, c.query));
    if (!hit) { out.push({ ...c, sources: [...(c.sources || [c.source])], countries: [...(c.countries || [c.country])] }); continue; }
    for (const s of c.sources || [c.source]) if (!hit.sources.includes(s)) hit.sources.push(s);
    for (const s of c.countries || [c.country]) if (!hit.countries.includes(s)) hit.countries.push(s);
    if (!hit.url && c.url) hit.url = c.url;
    if (!hit.context && c.context) hit.context = c.context;
    hit.score = scoreCandidate(hit);
  }
  return out.sort((a, b) => b.score - a.score);
}

/** Round-robin by country (US first, then ALL/global topic feeds) so the
 *  Ideas tab fills from every source, then fill remaining slots by raw
 *  score. `perCountry` is a soft floor. Code stays generic over COUNTRIES. */
export function rankBalanced(list, { limit = 90, perCountry = 18 } = {}) {
  const sorted = [...list].sort((a, b) => b.score - a.score);
  const picked = [], seen = new Set();
  const take = (c) => { if (!seen.has(c)) { seen.add(c); picked.push(c); } };
  for (const code of [...COUNTRIES.map((c) => c.code), "ALL"]) {
    sorted.filter((c) => c.country === code).slice(0, perCountry).forEach(take);
  }
  for (const c of sorted) { if (picked.length >= limit) break; take(c); }
  return picked.slice(0, limit).sort((a, b) => b.score - a.score);
}

export const filterByCountry = (list, country) => {
  const code = normalizeCountry(country);
  if (!code || code === "ALL") return [...list];
  return list.filter((i) => i.country === code || (i.countries || []).includes(code))
    .sort((a, b) => (b.country === code) - (a.country === code) || b.score - a.score);
};

// ---------- collection ----------
async function fetchFeed(feed, fetchImpl, timeoutMs) {
  const started = Date.now();
  try {
    const r = await fetchImpl(feed.url, { headers: UA, signal: AbortSignal.timeout(timeoutMs) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const items = feed.kind === "reddit" ? parseReddit(await r.json()) : parseRss(await r.text(), feed);
    return { feed, items, status: { id: feed.id, source: feed.source, country: feed.country, ok: true, count: items.length, ms: Date.now() - started } };
  } catch (e) {
    return { feed, items: [], status: { id: feed.id, source: feed.source, country: feed.country, ok: false, count: 0, error: String(e.message || e).slice(0, 120), ms: Date.now() - started } };
  }
}

export function itemToCandidate(item, feed, now = Date.now()) {
  const term = clip(item.title, 160);
  const headline = clip(String(item.context || "").split(" · ")[0], 160);
  // A bare trending name ("primodos") is not a story; its linked headline is.
  const query = feed.kind === "trends" && term.split(/\s+/).length <= 3 && headline.length > term.length + 15
    ? headline : term;
  const niche = classifyNiche(`${query} ${item.context || ""} ${item.description || ""}`);
  const whyNow = feed.kind === "trends"
    ? `Trending in ${countryLabel(feed.country)} now${item.traffic ? ` (${item.traffic} searches)` : ""}${item.context ? `: ${clip(item.context, 140)}` : ""}`
    : feed.kind === "reddit"
      ? `Hot on ${feed.source}${item.traffic ? ` (${item.traffic})` : ""} right now`
      : `In ${feed.source}${item.publisher ? ` via ${item.publisher}` : ""} headlines now${item.publishedAt ? ` (${new Date(item.publishedAt).toUTCString().slice(0, 16)})` : ""}`;
  const c = {
    query, trendTerm: term, seed: feed.source, pillar: niche ? C.nicheById(niche)?.label : "Trending now",
    niche, country: feed.country, countries: [feed.country],
    source: feed.source, sources: [feed.source], kind: feed.kind, weight: feed.weight,
    url: item.link || "", publishedAt: item.publishedAt, traffic: item.traffic,
    trafficNum: item.trafficNum || 0, context: item.context || "", description: item.description || "",
    signal: whyNow, whyNow,
    trendSignal: feed.kind === "trends" ? `Google Trends ${countryLabel(feed.country)}${item.traffic ? ` · ${item.traffic} searches` : ""}` : feed.source,
  };
  c.score = scoreCandidate(c, now);
  return c;
}

/** Fetch every feed in parallel; never throws. Returns ranked candidates
 *  (rejected topics removed) + per-source status for the UI/report. */
export async function collectRealtime({ fetchImpl = fetch, now = Date.now(), timeoutMs = 12000, feeds = FEEDS } = {}) {
  const results = await Promise.all(feeds.map((f) => fetchFeed(f, fetchImpl, timeoutMs)));
  // One retry for rate-limited Google Trends (429s intermittently).
  for (let i = 0; i < results.length; i++) {
    if (!results[i].status.ok && /429/.test(results[i].status.error || "")) {
      await new Promise((r) => setTimeout(r, 1500));
      results[i] = await fetchFeed(results[i].feed, fetchImpl, timeoutMs);
    }
  }
  let rejected = 0;
  const raw = [];
  for (const { feed, items } of results) {
    for (const item of items.slice(0, 30)) {
      const c = itemToCandidate(item, feed, now);
      if (rejectReason(`${c.query} ${c.context}`)) { rejected++; continue; }
      raw.push(c);
    }
  }
  const candidates = rankBalanced(dedupeCandidates(raw), { limit: 90, perCountry: 45 });
  return {
    candidates,
    sources: results.map((r) => r.status),
    fetchedAt: new Date(now).toISOString(),
    rejected,
    okSources: results.filter((r) => r.status.ok).length,
    totalSources: results.length,
  };
}

/** Stale-cache decision, pure for tests: serve the previous payload
 *  (labelled stale) when a refresh produced nothing usable. */
export function staleFallback(previous, fresh) {
  if (fresh?.ideas?.length) return { ...fresh, stale: false };
  if (previous?.ideas?.length) {
    return { ...previous, stale: true, staleReason: "Live trend sources returned nothing usable; showing the last good refresh." };
  }
  return fresh || { updatedAt: null, ideas: [], stale: false };
}

export const ageMinutes = (iso, now = Date.now()) =>
  iso && !isNaN(Date.parse(iso)) ? Math.max(0, Math.round((now - Date.parse(iso)) / 6e4)) : null;
