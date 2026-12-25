// PixAI (v2 API) artwork for each shot, with fixed characters as reference images.
const API = "https://api.pixai.art/v2";
const MODEL = () => process.env.PIXAI_MODEL_VERSION_ID || "2024383379556065549"; // Tsubaki.3 (supports references)
const STYLE = "anime illustration, soft cel shading, clean line art, cinematic lighting, no text";
export const CAST = [
  "Maya, young woman, short teal hair, freckles, yellow raincoat, blue jeans, white sneakers",
  "Jordan, young man, curly brown hair, round glasses, green hoodie, khaki pants",
  "Mr. Ray, older man, gray hair, short beard, brown cardigan, warm smile",
];
const MENTORS = ["advisor", "boss", "landlord", "parent", "teller"];

async function call(path, init = {}) {
  const r = await fetch(API + path, { ...init, signal: AbortSignal.timeout(30000),
    headers: { Authorization: `Bearer ${process.env.PIXAI_API_KEY}`, "Content-Type": "application/json" } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`PixAI ${r.status}: ${j.message || j.code || "request failed"}`);
  return j;
}

export async function generate(prompt, contextImages, wait = 3000) {
  let task = await call("/image/create", { method: "POST", body: JSON.stringify({ modelVersionId: MODEL(), prompt, aspectRatio: "9:16", ...(contextImages?.length ? { contextImages } : {}) }) });
  const id = task.id, end = Date.now() + 8 * 60000;
  while (!task.outputs?.mediaUrls?.length) {
    if (/fail|cancel/i.test(task.status) || Date.now() > end) throw new Error(`PixAI task ${id} ${task.status}`);
    await new Promise((res) => setTimeout(res, wait));
    task = await call(`/task/${id}`);
  }
  return { url: task.outputs.mediaUrls[0], mediaId: task.outputs.mediaIds?.[0] };
}

/** Which of the three cast members appear in a shot. */
export function castFor(shot) {
  let next = 0;
  return [...new Set((shot.characters || []).map((c) => (MENTORS.includes(c.role) ? 2 : next++ % 2)))];
}

/** Sets shot.image on each shot. A shot that fails keeps the drawn scene. */
export async function illustrate(shots, { save = async () => {}, wait } = {}) {
  if (!process.env.PIXAI_API_KEY) return false;
  const refs = String(process.env.PIXAI_REFS || "").split(",").map((s) => s.trim()).filter(Boolean);
  for (const [n, shot] of shots.entries()) {
    if (shot.image) continue;
    try {
      const cast = castFor(shot);
      for (const i of cast) if (!refs[i]) {
        refs[i] = (await generate(`${CAST[i]}, full body, front view, plain white background, ${STYLE}`, [], wait)).mediaId;
        console.log(`PixAI reference for cast ${i + 1}: ${refs[i]} (put all three in PIXAI_REFS to keep faces the same across videos)`);
      }
      const people = cast.map((i, k) => `${CAST[i]} (as in reference image ${k + 1}), ${shot.characters[k]?.emotion || "neutral"} expression`).join("; ");
      const prompt = `${people}. Setting: an American ${shot.environment || "street"}, ${shot.timeOfDay || "day"}. Story moment: ${shot.narration || ""}. ${STYLE}`;
      shot.image = (await generate(prompt.slice(0, 4000), cast.map((i) => refs[i]), wait)).url;
      await save();
      console.log(`PixAI: shot ${n + 1}/${shots.length} ready`);
    } catch (e) { console.warn(`PixAI: shot ${n + 1} uses the drawn scene. ${e.message}`); }
  }
  return true;
}
