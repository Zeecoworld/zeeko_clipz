// GitHub authentication for the render dispatch.
//
// Preferred: a GitHub App. We sign a short JWT with the app's private key,
// exchange it for an installation token (valid 1 hour) and cache it in memory,
// so there is no personal access token to expire or rotate.
// Fallback: GITHUB_TOKEN (classic/fine-grained PAT) when no app is configured.
//
// Env (Netlify):
//   GITHUB_APP_ID                  numeric App ID (or Client ID)
//   GITHUB_APP_PRIVATE_KEY         PEM text (literal "\n" sequences are accepted)
//   GITHUB_APP_PRIVATE_KEY_BASE64  alternative: the PEM file, base64-encoded (easiest for Netlify's UI)
//   GITHUB_APP_INSTALLATION_ID     optional; auto-discovered from GITHUB_REPO when absent
//   GITHUB_REPO                    owner/repo to dispatch to
import { createSign, createPrivateKey } from "node:crypto";

const API = "https://api.github.com";
const b64url = (b) => Buffer.from(b).toString("base64url");
const HEADERS = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "chibi-story-engine" };

let cached = null; // { token, expiresAt (ms), key }

export const appConfigured = (env = process.env) => !!(env.GITHUB_APP_ID && (env.GITHUB_APP_PRIVATE_KEY || env.GITHUB_APP_PRIVATE_KEY_BASE64));

export function readPrivateKey(env = process.env) {
  const fromB64 = !!env.GITHUB_APP_PRIVATE_KEY_BASE64;
  let raw = String(env.GITHUB_APP_PRIVATE_KEY_BASE64 || env.GITHUB_APP_PRIVATE_KEY || "").trim();
  raw = raw.replace(/^["']+|["']+$/g, "").trim(); // pasted with surrounding quotes
  const HAS_HEADER = /-----BEGIN [A-Z ]*PRIVATE KEY-----/;
  let pem = raw;
  // Base64 of the .pem (the documented way), even if it landed in GITHUB_APP_PRIVATE_KEY by mistake.
  if (!HAS_HEADER.test(pem.replace(/\\n/g, "\n"))) {
    const decoded = Buffer.from(raw.replace(/\s+/g, ""), "base64").toString("utf8");
    if (HAS_HEADER.test(decoded)) pem = decoded;
  }
  pem = pem.replace(/\\n/g, "\n").trim();
  // Some UIs collapse the PEM's line breaks into spaces: rebuild a valid 64-column PEM.
  const m = pem.match(/-----BEGIN ([A-Z ]*PRIVATE KEY)-----([\s\S]*?)-----END \1-----/);
  if (m) {
    const body = m[2].replace(/\s+/g, "");
    pem = `-----BEGIN ${m[1]}-----\n${body.match(/.{1,64}/g).join("\n")}\n-----END ${m[1]}-----\n`;
  }
  if (!m) {
    const which = fromB64 ? "GITHUB_APP_PRIVATE_KEY_BASE64" : "GITHUB_APP_PRIVATE_KEY";
    const hint = !raw ? "it is empty"
      : /^(ghp_|github_pat_|ghs_)/.test(raw) ? "it looks like a GitHub token, not the app's private key"
      : /^\d+$/.test(raw) ? "it looks like the App ID"
      : `it is ${raw.length} characters and contains no PEM header after base64-decoding`;
    throw new Error(`${which} is not a usable PEM private key (${hint}). Use the .pem file from GitHub > your app > Private keys; put the whole file base64-encoded in GITHUB_APP_PRIVATE_KEY_BASE64.`);
  }
  try { createPrivateKey(pem); }
  catch (e) { throw new Error(`The GitHub App private key is present but corrupted (${String(e.message).split("\n")[0]}). Re-copy the whole .pem file, or generate a new key in the app settings.`); }
  return pem;
}

/** App JWT (RS256). iat is backdated 60s for clock drift; GitHub allows max 10 min. */
export function signAppJwt(appId, pem, nowMs = Date.now()) {
  const now = Math.floor(nowMs / 1000);
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const body = b64url(JSON.stringify({ iat: now - 60, exp: now + 9 * 60, iss: String(appId) }));
  const sig = createSign("RSA-SHA256").update(`${head}.${body}`).sign(pem);
  return `${head}.${body}.${b64url(sig)}`;
}

async function gh(fetchFn, url, init, what) {
  const r = await fetchFn(url, init);
  if (!r.ok) {
    const text = (await r.text().catch(() => "")).slice(0, 200);
    const hint = r.status === 401 ? " (check GITHUB_APP_ID and that the private key belongs to this app)"
      : r.status === 404 ? " (is the app installed on this repository?)" : "";
    throw new Error(`GitHub ${what} failed: ${r.status} ${text}${hint}`);
  }
  return r.json();
}

/** Installation access token, cached until 5 minutes before it expires. */
export async function getInstallationToken({ env = process.env, fetchFn = fetch, nowMs = Date.now() } = {}) {
  const repo = env.GITHUB_REPO;
  const key = `${env.GITHUB_APP_ID}:${env.GITHUB_APP_INSTALLATION_ID || repo}`;
  if (cached && cached.key === key && cached.expiresAt - nowMs > 5 * 60 * 1000) return cached.token;
  const jwt = signAppJwt(env.GITHUB_APP_ID, readPrivateKey(env), nowMs);
  const auth = { ...HEADERS, Authorization: `Bearer ${jwt}` };
  let installationId = env.GITHUB_APP_INSTALLATION_ID;
  if (!installationId) {
    if (!repo) throw new Error("GITHUB_REPO is not set (needed to find the GitHub App installation).");
    installationId = (await gh(fetchFn, `${API}/repos/${repo}/installation`, { headers: auth }, "installation lookup")).id;
  }
  const j = await gh(fetchFn, `${API}/app/installations/${installationId}/access_tokens`, { method: "POST", headers: auth }, "token request");
  cached = { token: j.token, expiresAt: Date.parse(j.expires_at) || nowMs + 55 * 60 * 1000, key };
  return j.token;
}

export const clearTokenCache = () => { cached = null; };

/** Token to use for api.github.com calls: GitHub App if configured, else GITHUB_TOKEN. */
export async function getGithubToken(opts = {}) {
  const env = opts.env || process.env;
  if (appConfigured(env)) return getInstallationToken({ ...opts, env });
  if (env.GITHUB_TOKEN) return env.GITHUB_TOKEN;
  throw new Error("GitHub is not configured in Netlify: set GITHUB_APP_ID + GITHUB_APP_PRIVATE_KEY(_BASE64) (recommended), or GITHUB_TOKEN.");
}
