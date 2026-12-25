// Every text-generation call goes through here. Gemini is the only provider (GEMINI_API_KEY).
// If the main model is overloaded, GEMINI_FALLBACK_MODELS (comma-separated) are tried next.
// (Adapted from yt-idea-engine; behaviour intentionally identical.)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A network call that can't hang forever and says which service failed ("fetch failed" alone says nothing).
export async function xfetch(url, opts = {}, { timeout = 60000, label = "Request" } = {}) {
  try { return await fetch(url, { ...opts, signal: AbortSignal.timeout(timeout) }); }
  catch (e) {
    const timedOut = e?.name === "TimeoutError" || e?.name === "AbortError";
    const why = timedOut ? `timed out after ${timeout < 1000 ? timeout + "ms" : Math.round(timeout / 1000) + "s"}` : `could not connect (${e?.cause?.code || e?.cause?.message || e?.message || "network error"})`;
    throw new Error(`${label} ${why}`);
  }
}
export const isTransient = (m) => /high demand|overloaded|unavailable|resource.?exhausted|quota|rate.?limit|too many requests|try again|temporar|timed out|could not connect|fetch failed|econnreset|etimedout|enotfound|eai_again|socket|\b(429|500|502|503|504)\b/i.test(String(m));
const modelProblem = (m) => /\b404\b|not found|not supported|is not available/i.test(String(m)); // try the next model, not the next provider

const unwrap = (o) => (o && !Array.isArray(o) && Object.keys(o).length === 1 && Array.isArray(o.items) ? o.items : o);
// Tolerant: accepts clean JSON, ```json fences, or JSON surrounded by chatter.
export function extractJson(text) {
  const t = String(text).replace(/```json|```/g, "").trim();
  try { return unwrap(JSON.parse(t)); } catch {}
  const i = t.search(/[[{]/);
  if (i < 0) throw new Error("The AI reply contained no JSON");
  const j = t.lastIndexOf(t[i] === "{" ? "}" : "]");
  if (j <= i) throw new Error("The AI reply contained incomplete JSON");
  return unwrap(JSON.parse(t.slice(i, j + 1)));
}

async function viaGemini(model, prompt, temperature) {
  const r = await xfetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: "POST", headers: { "content-type": "application/json", "x-goog-api-key": process.env.GEMINI_API_KEY },
    body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: "application/json", temperature } }),
  }, { timeout: 120000, label: `Gemini ${model}` });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`Gemini ${model} (${r.status}): ${j.error?.message || "request failed"}`);
  const text = (j.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
  if (!text) throw new Error(`Gemini ${model} returned nothing`);
  return extractJson(text);
}
const PROVIDERS = {
  gemini: { name: "Gemini", on: () => !!process.env.GEMINI_API_KEY, call: viaGemini, hint: "GEMINI_API_KEY",
    models: () => [process.env.GEMINI_MODEL || "gemini-3.8-flash", ...(process.env.GEMINI_FALLBACK_MODELS || "").split(",").map((s) => s.trim()).filter(Boolean)] },
};
const order = () => ["gemini"];
export const anyProvider = () => order().some((k) => PROVIDERS[k].on());

// Returns { data, provider, model } so callers can record which provider wrote the content.
export async function llmJsonMeta(prompt, temperature = 0.7) {
  const errors = [], tried = [];
  for (const key of order()) {
    const P = PROVIDERS[key];
    if (!P.on()) continue;
    models: for (const model of P.models()) {
      tried.push(`${P.name} ${model}`);
      for (let a = 0; a < 3; a++) {
        try { return { data: await P.call(model, prompt, temperature), provider: P.name, model }; }
        catch (e) {
          errors.push(e.message);
          if (modelProblem(e.message) && !isTransient(e.message)) continue models;
          if (!isTransient(e.message)) break models;
          if (a < 2) await sleep(5000 * (a + 1));
        }
      }
    }
  }
  if (!tried.length) throw new Error("No AI provider is configured. Set GEMINI_API_KEY.");
  const all = [...new Set(errors)].map((m) => m.slice(0, 160)).join(" | ");
  throw new Error(`Gemini failed: ${all}. Tried: ${tried.join(" > ")}.`);
}
export const llmJson = async (prompt, temperature) => (await llmJsonMeta(prompt, temperature)).data;
