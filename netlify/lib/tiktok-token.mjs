// Keeps the newest TikTok refresh token in Netlify Blobs, so a rotated token is not lost.
// The record remembers which env value it grew from: pasting a new
// TIKTOK_REFRESH_TOKEN in Netlify therefore always takes over.
import { getStore } from "@netlify/blobs";
import { createHash } from "node:crypto";

const store = () => getStore({ name: "tiktok-auth", consistency: "strong" });
const seed = (env) => createHash("sha256").update(env.TIKTOK_REFRESH_TOKEN || "").digest("hex");

export async function loadRefreshToken(env, s) {
  try {
    const rec = await (s || store()).get("token", { type: "json" });
    if (rec?.seed === seed(env) && rec.token) return rec.token;
  } catch (e) { console.warn(`TikTok token store unreadable: ${e.message}`); }
  return env.TIKTOK_REFRESH_TOKEN || "";
}

export async function saveRefreshToken(env, token, s) {
  try { await (s || store()).setJSON("token", { seed: seed(env), token, savedAt: new Date().toISOString() }); return true; }
  catch (e) { console.warn(`TikTok token could not be saved: ${e.message}`); return false; }
}
