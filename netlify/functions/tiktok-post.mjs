// Data and submit for the "Post to TikTok" screen. The person makes every choice.
import { getItem, patchItem } from "../lib/queue.mjs";
import { refreshAccessToken, queryCreatorInfo } from "../lib/tiktok.mjs";

const err = (error, status = 400) => Response.json({ error }, { status });

export default async (req) => {
  const pw = process.env.ADMIN_PASSWORD;
  if (!pw || req.headers.get("x-app-password") !== pw) return err("Wrong password.", 401);
  try {
    const body = req.method === "POST" ? await req.json() : {};
    const id = body.id || new URL(req.url).searchParams.get("id");
    const it = id && (await getItem(id));
    if (!it?.cloudinary) return err("No rendered video for this item.", 404);
    const { accessToken } = await refreshAccessToken();
    const creator = await queryCreatorInfo(accessToken);
    const t = it.platforms?.tiktok;
    if (req.method !== "POST") return Response.json({ creator, video: it.cloudinary.url, durationSec: it.durationSec || null, status: t || null,
      title: it.descriptions?.tiktok || it.caption || it.idea?.title || "" });

    if (["posted", "posting", "processing"].includes(t?.status)) return err("This video has already been sent to TikTok.", 409);
    const c = body.choice || {};
    if (!(creator.privacy_level_options || []).includes(c.privacy)) return err("Choose who can view this video.");
    if (c.disclose && !c.yourBrand && !c.branded) return err("Choose your brand, branded content, or both.");
    if (c.branded && c.privacy === "SELF_ONLY") return err("Branded content can't be private.");
    if (c.consent !== true) return err("Agree to the declaration first.");
    if (it.durationSec > creator.max_video_post_duration_sec) return err("This video is longer than your account allows.");
    const choice = { title: String(c.title || "").slice(0, 2200), privacy: c.privacy, comment: !!c.comment, duet: !!c.duet, stitch: !!c.stitch,
      yourBrand: !!(c.disclose && c.yourBrand), branded: !!(c.disclose && c.branded), consentAt: new Date().toISOString() };
    // tiktokChoice also tells the scheduler to leave this item alone.
    await patchItem(id, { tiktokChoice: choice, platforms: { ...(it.platforms || {}), tiktok: { status: "posting", postingAt: new Date().toISOString() } } });
    await fetch(`${process.env.URL}/.netlify/functions/post-video-background`, { method: "POST",
      headers: { "x-worker-secret": process.env.WORKER_SECRET || "", "content-type": "application/json" }, body: JSON.stringify({ id, tiktokOnly: true, choice }) }); // sent along: a fresh read can be stale
    return Response.json({ ok: true });
  } catch (e) { return err(String(e.message).slice(0, 300), 502); }
};
