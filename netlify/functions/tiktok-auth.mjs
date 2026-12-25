// One-time TikTok sign-in: /auth/tiktok (password) -> TikTok -> /auth/tiktok/callback,
// which shows TIKTOK_REFRESH_TOKEN and TIKTOK_OPEN_ID to paste into Netlify.
import { createHmac, timingSafeEqual } from "node:crypto";
import { saveRefreshToken } from "../lib/tiktok-token.mjs";

const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const page = (body, status = 200) => new Response(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Connect TikTok</title><body style="font-family:sans-serif;max-width:40rem;margin:2rem auto;padding:0 1rem">${body}`,
  { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" } });
const sign = (ts, env) => createHmac("sha256", env.ADMIN_PASSWORD).update(`tiktok:${ts}`).digest("hex");
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export default async (req) => {
  const env = process.env, url = new URL(req.url), redirectUri = `${url.origin}/auth/tiktok/callback`;
  if (!env.ADMIN_PASSWORD || !env.TIKTOK_CLIENT_KEY || !env.TIKTOK_CLIENT_SECRET)
    return page("<p>Set ADMIN_PASSWORD, TIKTOK_CLIENT_KEY and TIKTOK_CLIENT_SECRET in Netlify, then redeploy.</p>", 500);

  if (!url.pathname.endsWith("/callback")) {
    if (req.method !== "POST") return page('<h2>Connect TikTok</h2><form method="post"><input type="password" name="password" placeholder="Admin password" required> <button>Continue to TikTok</button></form>');
    const password = String((await req.formData()).get("password") || "");
    if (!same(password, env.ADMIN_PASSWORD)) return page("<p>Wrong password.</p>", 401);
    const ts = Date.now();
    const q = new URLSearchParams({ client_key: env.TIKTOK_CLIENT_KEY, response_type: "code", scope: "user.info.basic,video.publish", redirect_uri: redirectUri, state: `${ts}.${sign(ts, env)}` });
    return new Response(null, { status: 303, headers: { location: `https://www.tiktok.com/v2/auth/authorize/?${q}` } });
  }

  // state proves this sign-in was started with the admin password in the last 10 minutes
  const [ts, mac = ""] = String(url.searchParams.get("state") || "").split(".");
  if (!same(mac, sign(ts, env)) || Date.now() - Number(ts) > 600000) return page('<p>This sign-in expired. <a href="/auth/tiktok">Start again</a>.</p>', 400);
  const code = url.searchParams.get("code");
  if (!code) return page(`<p>TikTok did not approve: ${esc(url.searchParams.get("error_description") || url.searchParams.get("error"))}</p>`, 400);
  const r = await fetch("https://open.tiktokapis.com/v2/oauth/token/", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_key: env.TIKTOK_CLIENT_KEY, client_secret: env.TIKTOK_CLIENT_SECRET, code, grant_type: "authorization_code", redirect_uri: redirectUri }) });
  const j = await r.json().catch(() => ({}));
  if (!j.refresh_token) return page(`<p>TikTok returned an error: ${esc(j.error_description || j.error || r.status)}</p>`, 400);
  const saved = await saveRefreshToken(env, j.refresh_token);
  return page(`<h2>Connected</h2><p>${saved && env.TIKTOK_REFRESH_TOKEN ? "The new token is saved and in use. Nothing to paste." : "Add these in Netlify, redeploy, then close this tab."} Keep them private.</p>
<p>TIKTOK_REFRESH_TOKEN<br><textarea readonly rows="3" style="width:100%">${esc(j.refresh_token)}</textarea></p>
<p>TIKTOK_OPEN_ID<br><input readonly style="width:100%" value="${esc(j.open_id)}"></p><p>Permissions granted: ${esc(j.scope)}</p>`);
};
export const config = { path: ["/auth/tiktok", "/auth/tiktok/callback"] };
