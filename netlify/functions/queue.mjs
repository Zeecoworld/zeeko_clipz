import { safe } from "../lib/safe.mjs";
import { getItem, patchItem, removeItem, listItems, listPostedHistory, destroyAsset, deleteProduction } from "../lib/queue.mjs";
import { buildQueueItem, dispatchRender, enqueueItems } from "../lib/enqueue.mjs";
import { load, saveAutoSelectResult } from "../lib/generate.mjs";
import { runAutoSelect, saveAutoSelectSettings, autoSelectConfig } from "../lib/autoselect-run.mjs";
import { findDuplicate } from "../lib/production.mjs";

const bg = (id, extra = {}) => fetch(`${process.env.URL}/.netlify/functions/post-video-background`, { method: "POST", headers: { "x-worker-secret": process.env.WORKER_SECRET || "", "content-type": "application/json" }, body: JSON.stringify({ id, ...extra }) });

export default safe(async (req) => {
  const m = req.method, url = new URL(req.url);
  if (m === "GET") {
    const items = (await listItems()).sort((a, b) => new Date(a.publishAt) - new Date(b.publishAt));
    // Slim posted-history: cards auto-removed after posting on every
    // selected platform live here for audit (title, platform ids/urls).
    const history = await listPostedHistory(50).catch(() => []);
    return Response.json({ items, history }, { headers: { "cache-control": "no-store" } });
  }
  const pw = process.env.ADMIN_PASSWORD;
  if (pw && req.headers.get("x-app-password") !== pw) return Response.json({ error: "Wrong password." }, { status: 401 });
  const body = m === "DELETE" ? {} : await req.json().catch(() => ({}));
  const err = (e, s = 400) => Response.json({ error: e }, { status: s });

  if (m === "POST" && Array.isArray(body.ideas)) {
    if (!body.ideas.length || body.ideas.length > 20) return err("Pick 1 to 20 ideas at a time.");
    const times = Array.isArray(body.times) && body.times.length === body.ideas.length ? body.times.map((t) => new Date(t).getTime()) : null;
    const first = new Date(body.first).getTime(), gap = Math.min(168, Math.max(1, +body.gap || 24));
    if (times ? times.some(isNaN) : isNaN(first)) return err("Pick valid post times.");
    const earliest = Date.now() + 15 * 60 * 1000, now = new Date().toISOString();
    const items = body.ideas.map((idea, n) => ({ i: idea, n })).filter(({ i }) => i?.title).map(({ i, n }) =>
      buildQueueItem(i, {
        publishAt: new Date(Math.max(times ? times[n] : first + n * gap * 36e5, earliest)).toISOString(),
        autoDeleteAfterPost: body.autoDeleteAfterPost, now,
      }));
    if (!items.length) return err("No valid ideas.");
    // Duplicate/repost guard: same story already in Queue or posted
    // history is refused unless the caller explicitly forces it.
    if (!body.force) {
      const [existing, history] = await Promise.all([listItems(), listPostedHistory(200).catch(() => [])]);
      const dupes = items.map((it) => findDuplicate(it.idea, { items: existing, history })).filter(Boolean);
      if (dupes.length) return err(`Duplicate guard: "${dupes[0].title}" is already in ${dupes[0].where === "queue" ? "the Queue" : "posted history"}. Queue again only with force.`, 409);
    }
    try { await enqueueItems(items); } catch (e) { return err(e.message, 502); }
    return Response.json({ ok: true, queued: items.length });
  }

  // Manual auto-select trigger + UI toggles (settings beat env vars).
  if (m === "POST" && body.action === "autoselect") {
    const data = await load().catch(() => null);
    if (!data?.ideas?.length) return err("No ideas loaded yet — refresh trends first.");
    const summary = await runAutoSelect(data.ideas);
    await saveAutoSelectResult(data, summary).catch((e) => console.warn("saving auto-select result failed:", e?.message || e));
    return Response.json({ ok: !summary.error, ...summary });
  }
  if (m === "POST" && body.action === "autoselect-settings") {
    const patch = {};
    if (typeof body.enabled === "boolean") patch.enabled = body.enabled;
    if (typeof body.review === "boolean") patch.review = body.review;
    await saveAutoSelectSettings(patch);
    const c = await autoSelectConfig();
    return Response.json({ ok: true, config: { enabled: c.enabled, review: c.review, minSpark: c.minSpark, maxPerDay: c.maxPerDay } });
  }

  const id = body.id || url.searchParams.get("id");
  const it = id && (await getItem(id));
  if (!it) return err("Video not found.", 404);

  if (m === "DELETE") {
    if (it.status === "posting") return err("It is being posted right now.");
    if (it.cloudinary?.publicId) await destroyAsset(it.cloudinary.publicId).catch(() => {});
    await deleteProduction(id).catch(() => {});
    await removeItem(id);
    return Response.json({ ok: true });
  }
  if (m === "PATCH") {
    const t = new Date(body.publishAt).getTime();
    if (isNaN(t) || ["posted", "posting"].includes(it.status)) return err("Can't change this one.");
    await patchItem(id, { publishAt: new Date(t).toISOString() });
    return Response.json({ ok: true });
  }
  // Approve an auto-selected draft held for review: dispatch its render.
  if (m === "POST" && body.action === "approve") {
    if (it.status !== "draft") return err("Only drafts held for review can be approved.");
    try { await dispatchRender([it]); } catch (e) { return err(e.message, 502); }
    await patchItem(id, { status: "rendering", approvedAt: new Date().toISOString(), publishAt: new Date(Math.max(+new Date(it.publishAt), Date.now() + 45 * 60 * 1000)).toISOString() });
    return Response.json({ ok: true });
  }
  if (m === "POST" && body.action === "postnow") {
    if (it.status !== "ready") return err("Only ready videos can be posted.");
    await patchItem(id, { publishAt: new Date().toISOString() });
    await bg(id);
    return Response.json({ ok: true });
  }
  // TikTok-only retry: YouTube already posted, the MP4 was kept on Cloudinary.
  if (m === "POST" && body.action === "retry-tiktok") {
    if (!it.cloudinary) return err("The MP4 is no longer on Cloudinary, so TikTok can't be retried automatically. Upload it manually.");
    if (!["posted", "ready", "failed"].includes(it.status)) return err("TikTok can only be retried once the video exists.");
    await patchItem(id, { platforms: { ...(it.platforms || {}), tiktok: { status: "posting", postingAt: new Date().toISOString() } } });
    await bg(id, { tiktokOnly: true });
    return Response.json({ ok: true });
  }
  // Facebook-only retry: other platforms already posted, MP4 kept.
  if (m === "POST" && body.action === "retry-facebook") {
    if (!it.cloudinary) return err("The MP4 is no longer on Cloudinary, so Facebook can't be retried automatically. Upload it manually.");
    if (!["posted", "ready", "failed"].includes(it.status)) return err("Facebook can only be retried once the video exists.");
    await patchItem(id, { platforms: { ...(it.platforms || {}), facebook: { status: "posting", postingAt: new Date().toISOString() } } });
    await bg(id, { facebookOnly: true });
    return Response.json({ ok: true });
  }
  if (m === "POST" && body.action === "retry-instagram") {
    if (!it.cloudinary) return err("The MP4 is no longer on Cloudinary, so Instagram can't be retried.");
    if (!["posted", "ready", "failed"].includes(it.status)) return err("Instagram can only be retried once the video exists.");
    await patchItem(id, { platforms: { ...(it.platforms || {}), instagram: { ...(it.platforms?.instagram || {}), status: "posting", error: null, note: null } } });
    await bg(id, { instagramOnly: true });
    return Response.json({ ok: true });
  }
  if (m === "POST" && body.action === "retry") {
    if (it.status !== "failed") return err("Only failed videos can be retried.");
    if (it.cloudinary) { await patchItem(id, { status: "ready", error: null, publishAt: new Date(Date.now() + 60e3).toISOString() }); return Response.json({ ok: true }); }
    try { await dispatchRender([it]); } catch (e) { return err(e.message, 502); }
    await patchItem(id, { status: "rendering", error: null, renderStartedAt: null, readyAt: null, failedAt: null, failedStage: null, publishAt: new Date(Math.max(+new Date(it.publishAt), Date.now() + 45 * 60 * 1000)).toISOString() });
    return Response.json({ ok: true });
  }
  if (m === "POST" && body.action === "restart") {
    if (it.status !== "failed" || it.cloudinary) return err("Only failed renders can start over.");
    await deleteProduction(id).catch(() => {});
    try { await dispatchRender([it]); } catch (e) { return err(e.message, 502); }
    await patchItem(id, { status: "rendering", error: null, renderStartedAt: null, readyAt: null, failedAt: null, failedStage: null, stage: null, detail: null, saved: [], publishAt: new Date(Math.max(+new Date(it.publishAt), Date.now() + 45 * 60 * 1000)).toISOString() });
    return Response.json({ ok: true });
  }
  return err("Unknown request.");
});
