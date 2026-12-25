// GitHub App auth: JWT signing, installation discovery, caching, refresh, PAT fallback, 401 retry. No network.
import assert from "node:assert/strict";
import { generateKeyPairSync, createVerify } from "node:crypto";
import { signAppJwt, readPrivateKey, getInstallationToken, getGithubToken, appConfigured, clearTokenCache } from "../../netlify/lib/github-auth.mjs";
import { dispatchRender } from "../../netlify/lib/enqueue.mjs";

const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs1", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
let n = 0; const ok = (m) => { n++; console.log("ok - " + m); };
const NOW = Date.parse("2026-12-20T12:00:00Z");
const mockGh = (log, { expiresInMs = 3600_000, dispatchStatus = [204] } = {}) => async (url, init = {}) => {
  log.push({ url, method: init.method || "GET", auth: init.headers?.Authorization });
  const res = (status, body) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body ?? "") });
  if (url.endsWith("/installation")) return res(200, { id: 777 });
  if (url.endsWith("/access_tokens")) return res(201, { token: `ghs_tok${log.filter((l) => l.url.endsWith("/access_tokens")).length}`, expires_at: new Date(NOW + expiresInMs).toISOString() });
  if (url.endsWith("/dispatches")) return res(dispatchStatus.shift() ?? 204, {});
  return res(404, {});
};
const env = { GITHUB_APP_ID: "12345", GITHUB_APP_PRIVATE_KEY: privateKey, GITHUB_REPO: "me/chibi" };

// JWT
const jwt = signAppJwt("12345", privateKey, NOW);
const [h, b, s] = jwt.split(".");
assert.deepEqual(JSON.parse(Buffer.from(h, "base64url")), { alg: "RS256", typ: "JWT" });
const claims = JSON.parse(Buffer.from(b, "base64url"));
assert.equal(claims.iss, "12345"); assert.ok(claims.exp - claims.iat <= 600, "GitHub max JWT life is 10 min");
assert.ok(createVerify("RSA-SHA256").update(`${h}.${b}`).verify(publicKey, Buffer.from(s, "base64url")));
ok("JWT is RS256, <=10min, verifies with the public key");

// key formats
const norm = (k) => k.trim() + "\n";
const b64 = Buffer.from(privateKey).toString("base64");
assert.equal(readPrivateKey({ GITHUB_APP_PRIVATE_KEY: privateKey }), norm(privateKey));
assert.equal(readPrivateKey({ GITHUB_APP_PRIVATE_KEY: privateKey.replace(/\n/g, "\\n") }), norm(privateKey));
assert.equal(readPrivateKey({ GITHUB_APP_PRIVATE_KEY_BASE64: b64 }), norm(privateKey));
assert.equal(readPrivateKey({ GITHUB_APP_PRIVATE_KEY_BASE64: b64.match(/.{1,76}/g).join("\n") }), norm(privateKey), "wrapped base64");
ok("private key: raw PEM, escaped \\n, base64, wrapped base64 accepted");
// the two mistakes that caused the production error
assert.equal(readPrivateKey({ GITHUB_APP_PRIVATE_KEY: b64 }), norm(privateKey));
assert.equal(readPrivateKey({ GITHUB_APP_PRIVATE_KEY_BASE64: `"${b64}"` }), norm(privateKey));
assert.equal(readPrivateKey({ GITHUB_APP_PRIVATE_KEY: privateKey.replace(/\n/g, " ") }), norm(privateKey), "newlines collapsed to spaces");
ok("base64 in the wrong variable, quoted values and flattened newlines are tolerated");
assert.throws(() => readPrivateKey({ GITHUB_APP_PRIVATE_KEY: "nope" }), /not a usable PEM.*4 characters/);
assert.throws(() => readPrivateKey({ GITHUB_APP_PRIVATE_KEY_BASE64: "ghp_abcdef" }), /GitHub token/);
assert.throws(() => readPrivateKey({ GITHUB_APP_PRIVATE_KEY: "123456" }), /App ID/);
assert.throws(() => readPrivateKey({}), /empty/);
assert.throws(() => readPrivateKey({ GITHUB_APP_PRIVATE_KEY: "-----BEGIN RSA PRIVATE KEY-----\nAAAA\n-----END RSA PRIVATE KEY-----" }), /corrupted/);
ok("bad values give a specific diagnosis; truncated key reported as corrupted");
// the usable key actually signs
assert.ok(signAppJwt("1", readPrivateKey({ GITHUB_APP_PRIVATE_KEY: b64 }), NOW));
ok("a key recovered from wrong-variable base64 still signs a JWT");

// discovery + caching + refresh
let log = []; clearTokenCache();
const f1 = mockGh(log);
assert.equal(await getInstallationToken({ env, fetchFn: f1, nowMs: NOW }), "ghs_tok1");
assert.equal(log.length, 2, "lookup + token request"); assert.equal(log[0].url, "https://api.github.com/repos/me/chibi/installation");
assert.equal(log[1].url, "https://api.github.com/app/installations/777/access_tokens"); assert.match(log[1].auth, /^Bearer ey/);
assert.equal(await getInstallationToken({ env, fetchFn: f1, nowMs: NOW + 10 * 60_000 }), "ghs_tok1"); assert.equal(log.length, 2);
ok("installation auto-discovered from GITHUB_REPO; token cached");
assert.equal(await getInstallationToken({ env, fetchFn: f1, nowMs: NOW + 56 * 60_000 }), "ghs_tok2");
ok("token refreshed automatically within 5 min of expiry");

// explicit installation id skips lookup
log = []; clearTokenCache();
await getInstallationToken({ env: { ...env, GITHUB_APP_INSTALLATION_ID: "99" }, fetchFn: mockGh(log), nowMs: NOW });
assert.equal(log.length, 1); assert.match(log[0].url, /installations\/99\/access_tokens/);
ok("GITHUB_APP_INSTALLATION_ID skips the lookup call");

// selection + fallback
assert.equal(appConfigured({}), false);
assert.equal(await getGithubToken({ env: { GITHUB_TOKEN: "ghp_old" } }), "ghp_old");
await assert.rejects(getGithubToken({ env: {} }), /GITHUB_APP_ID/);
ok("falls back to GITHUB_TOKEN when no app; clear error when neither");

// errors are actionable
clearTokenCache();
await assert.rejects(getInstallationToken({ env, nowMs: NOW, fetchFn: async () => ({ ok: false, status: 404, text: async () => "Not Found" }) }), /installed on this repository/);
ok("404 -> 'is the app installed on this repository?'");

// dispatch end to end, incl. 401 retry
log = []; clearTokenCache();
await dispatchRender([{ id: "a", idea: { title: "t" } }], { env, fetchFn: mockGh(log) });
const d = log.find((l) => l.url.endsWith("/dispatches")); assert.equal(d.auth, "Bearer ghs_tok1");
ok("dispatchRender uses the app installation token");
log = []; clearTokenCache();
await dispatchRender([{ id: "a", idea: { title: "t" } }], { env, fetchFn: mockGh(log, { dispatchStatus: [401, 204] }) });
assert.equal(log.filter((l) => l.url.endsWith("/access_tokens")).length, 2); assert.equal(log.filter((l) => l.url.endsWith("/dispatches")).length, 2);
ok("401 on dispatch -> fresh token minted once and retried");
log = []; clearTokenCache();
await dispatchRender([{ id: "a", idea: {} }], { env: { GITHUB_TOKEN: "ghp_old", GITHUB_REPO: "me/chibi" }, fetchFn: mockGh(log) });
assert.equal(log[0].auth, "Bearer ghp_old"); assert.equal(log.length, 1);
ok("legacy GITHUB_TOKEN path still works unchanged");
await assert.rejects(dispatchRender([{ id: "a", idea: {} }], { env: { GITHUB_TOKEN: "x" }, fetchFn: mockGh([]) }), /GITHUB_REPO/);
ok("missing GITHUB_REPO reported");
console.log(`\ngithub-auth-test: ${n} passed`);
