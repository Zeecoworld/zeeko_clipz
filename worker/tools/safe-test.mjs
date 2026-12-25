import assert from "node:assert/strict";
import { safe } from "../../netlify/lib/safe.mjs";
const req = new Request("https://x.test/api/ideas?q=1");
const origErr = console.error; let logged = ""; console.error = (...a) => { logged += a.join(" "); };
const bad = safe(async () => { throw new Error("blobs unavailable"); });
const r = await bad(req); console.error = origErr;
assert.equal(r.status, 500); assert.deepEqual(await r.json(), { error: "blobs unavailable" });
assert.match(logged, /function error.*\/api\/ideas/s);
const good = await safe(async () => Response.json({ ok: 1 }))(req); assert.equal(good.status, 200);
console.log("safe-test: 3 passed");

// Manual "Auto-select now" must replace a stale error on the saved ideas record.
const { mergeAutoSelectResult } = await import("../../netlify/lib/generate.mjs");
const stale = { ideas: [{ id: 1 }], nicheRanking: [{ niche: "old" }], autoSelect: { error: "GITHUB_APP_PRIVATE_KEY is not a PEM private key", queued: [] } };
const fresh = { error: null, queued: [{ id: "a" }], nicheRanking: [{ niche: "true crime" }] };
const merged = mergeAutoSelectResult(stale, fresh, [{ n: 1 }, { n: 2 }]);
assert.equal(merged.autoSelect.error, null); assert.equal(merged.autoSelect.queued.length, 1);
assert.equal(merged.nicheRanking[0].niche, "true crime"); assert.deepEqual(merged.autoSelectLog, [{ n: 2 }, { n: 1 }]);
assert.equal(merged.ideas.length, 1);
console.log("safe-test: manual auto-select result replaces stale error");
