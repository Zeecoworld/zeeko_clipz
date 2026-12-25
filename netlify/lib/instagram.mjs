// Instagram Reels through the Graph API (professional account linked to your
// Facebook Page). IG_USER_ID + IG_ACCESS_TOKEN (falls back to the Page token).
// Instagram fetches the MP4 from its public Cloudinary URL.
import { xfetch } from "./llm.mjs";
import { graphBase } from "./facebook.mjs";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const token = (env) => env.IG_ACCESS_TOKEN || env.FB_PAGE_ACCESS_TOKEN;
export const instagramConfigured = (env = process.env) => !!(env.IG_USER_ID && token(env));
export const IG_NOT_CONFIGURED = "not configured - set IG_USER_ID in Netlify";
export const igCaption = (text = "") => {
  let tags = 0;
  return String(text).replace(/#[^\s#]+/g, (t) => (++tags > 30 ? "" : t)).slice(0, 2200);
};

async function graph(path, params, { env, method = "GET" }) {
  const q = new URLSearchParams(params);
  const url = `${graphBase(env)}/${path}`;
  const r = await xfetch(method === "GET" ? `${url}?${q}` : url,
    { method, headers: { authorization: `Bearer ${token(env)}` }, ...(method === "GET" ? {} : { body: q }) },
    { timeout: 60000, label: "Instagram" });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) throw new Error(`Instagram (${r.status}): ${j.error?.error_user_msg || j.error?.message || "request failed"}`);
  return j;
}

// containerId from an earlier "processing" attempt is reused, so a retry
// never creates a second post.
export async function postToInstagram({ caption, videoUrl, coverUrl, containerId = null }, { env = process.env, wait = 10000, tries = 36 } = {}) {
  const post = { env, method: "POST" };
  let id = containerId, state = null;
  if (id) state = await graph(id, { fields: "status_code" }, { env }).catch(() => null);
  if (state?.status_code === "PUBLISHED") return { status: "posted", id, containerId: id };
  if (!state || ["ERROR", "EXPIRED"].includes(state.status_code)) {
    id = (await graph(`${env.IG_USER_ID}/media`, { media_type: "REELS", video_url: videoUrl, caption: igCaption(caption), share_to_feed: "true", ...(coverUrl ? { cover_url: coverUrl } : {}) }, post)).id;
  }
  for (let i = 0; i < tries; i++) {
    const s = await graph(id, { fields: "status_code,status" }, { env });
    if (s.status_code === "FINISHED") {
      const media = await graph(`${env.IG_USER_ID}/media_publish`, { creation_id: id }, post);
      const info = await graph(media.id, { fields: "permalink" }, { env }).catch(() => ({}));
      return { status: "posted", id: media.id, containerId: id, url: info.permalink || null };
    }
    if (["ERROR", "EXPIRED"].includes(s.status_code)) throw new Error(`Instagram rejected the video: ${s.status || s.status_code}`);
    await sleep(wait);
  }
  return { status: "processing", containerId: id, note: "Instagram is still processing. Use Retry Instagram in a few minutes." };
}
