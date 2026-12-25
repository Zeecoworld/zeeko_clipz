// Wraps a Netlify function so an unexpected throw becomes a readable JSON 500
// (and a stack trace in the function log) instead of Netlify's blank
// "Internal Server Error - Request ID: ..." page.
export const safe = (fn) => async (req, ctx) => {
  try { return await fn(req, ctx); }
  catch (e) {
    let path = "";
    try { path = new URL(req.url).pathname; } catch {}
    console.error(`[function error] ${path}`, e?.stack || e);
    return Response.json({ error: String(e?.message || e).slice(0, 300) }, { status: 500, headers: { "cache-control": "no-store" } });
  }
};
