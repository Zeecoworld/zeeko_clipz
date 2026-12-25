# Deploy checklist — Chibi True Crime Engine

One-time setup. After this, production is automatic: US trends refresh
every 3 hours, spark auto-select queues **at least 2/day (max 3)** into
09:00/14:00/19:00 Africa/Lagos slots, videos render and post, and the
file + Queue card auto-delete after every selected platform confirms.
Work top to bottom; each step says what "done" looks like.

**Separate brand rule:** use a NEW YouTube channel, NEW TikTok account +
app, and NEW Facebook Page for Chibi True Crime. Never reuse
stick-story-engine or Zeecomedia accounts/apps/tokens.

## 0. Before you start

- [ ] Replace `[YOUR-EMAIL]` with a real monitored address — **4 spots**:
      `public/privacy.html` (×2), `public/terms.html` (×1),
      `public/contact.html` (×1). Required for TikTok/Meta app review and
      the Google OAuth consent screen. Verify: `grep -rn YOUR-EMAIL public/`
      returns nothing.
- [ ] `npm test` passes locally (spec, pipeline, niche, autodelete,
      realtime, autoselect incl. daily-minimum fill, facebook, production;
      no keys/network needed).
- [ ] Channel name/positioning in `netlify/lib/config.mjs` matches the
      real channel (default "Chibi True Crime", `CHANNEL_NAME` overrides).
      Niches are exactly money-habits + money-facts, US audience — do not add
      niches back.
- [ ] Approved sample checked: `sample-chibi-money-habits-v2.mp4` (no
      subtitles, hook title first). Production must match: hook first
      ~3s, no burned-in subtitles.

## 1. GitHub repo (render worker)

- [ ] Create a NEW repo for this project (not the stick-story repo) and
      push. Deploy from Git — drag-and-drop does not ship Netlify
      Functions or this workflow properly.
- [ ] Repo Settings → Secrets and variables → Actions:
      - Secrets: `GEMINI_API_KEY`, `CLOUDINARY_CLOUD_NAME`,
        `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET`, `NETLIFY_URL`
        (this site's URL, after step 3), `WORKER_SECRET` (same value as
        Netlify).
      - Variables (optional; defaults in code): `CHANNEL_NAME`,
        `FORMAT` / `CHIBI_FORMAT`, `NICHE` (`auto`/`money-habits`/`money-facts`),
        `GEMINI_MODEL`, `GEMINI_FALLBACK_MODELS`, `GEMINI_TTS_MODEL`,
        `TTS_VOICE`, `TTS_DELAY_MS`, `TTS_STRICT`, `SCRIPT_ATTEMPTS`,
        `THUMBNAIL`, `REEL_COVER`, `RENDER_CONCURRENCY`, `RENDER_GL`,
        `AUTO_DELETE_AFTER_POST`, `AUTO_DELETE_THUMBNAIL`.
- [ ] Done when: Actions tab shows "Render chibi money-habits stories".

## 2. Google / YouTube (NEW channel)

- [ ] Create the Chibi True Crime YouTube channel (separate from
      Zeecomedia/stick channels).
- [ ] Google Cloud project → enable YouTube Data API v3 → OAuth consent
      screen (app name, `[YOUR-EMAIL]` replaced, Privacy/Terms URLs from
      step 3 site: `/privacy`, `/terms`) → OAuth client (Web) with
      redirect URI `https://<your-site>/api/youtube/callback`.
- [ ] Note `YT_CLIENT_ID` / `YT_CLIENT_SECRET` for Netlify (step 3).
      Connect the channel later from the Queue tab (Connect YouTube);
      the refresh token is stored encrypted in the `chibi-auth` store.
- [ ] Verify the channel for custom thumbnails (phone verification).

## 3. Netlify site (ideas, queue, posting)

- [ ] New Netlify site from the GitHub repo (publish `public`, functions
      `netlify/functions` — already in `netlify.toml`).
- [ ] Environment variables (Functions scope; full annotated list in
      `.env.example`):
      - Core: `ADMIN_PASSWORD`, `WORKER_SECRET` (= GitHub secret),
        `GEMINI_API_KEY`, `GITHUB_REPO` (`owner/chibi-repo`),
        GitHub App vars (`GITHUB_APP_ID` + `GITHUB_APP_PRIVATE_KEY_BASE64`,
        see "GitHub App" below; `GITHUB_TOKEN` only as fallback), Cloudinary trio,
        `YT_CLIENT_ID`, `YT_CLIENT_SECRET`.
      - Channel: `CHANNEL_NAME=Chibi True Crime`, `NICHE=auto`.
      - **Auto-select defaults (at least 2/day):** leave unset for
        defaults, or set explicitly — `AUTO_SELECT=on`,
        `AUTO_SELECT_MIN_SPARK=75`, `AUTO_SELECT_MIN_PER_DAY=2`,
        `AUTO_SELECT_MAX_PER_DAY=3`,
        `AUTO_SELECT_SLOTS=09:00,14:00,19:00`,
        `AUTO_SELECT_TZ=Africa/Lagos`. The daily-minimum fill guarantees
        ≥2 queued/day when eligible ideas exist (best-available
        money-habits/mystery ideas, spark ≥40, deduped) even if none clear
        spark 75; picks beyond 2 still need spark ≥75.
      - **Platforms / Facebook opt-in:** default
        `DEFAULT_PLATFORMS=youtube,tiktok`. Only after step 6 is done,
        set `DEFAULT_PLATFORMS=youtube,tiktok,facebook` and
        `AUTO_SELECT_PLATFORMS=youtube,tiktok,facebook` so Facebook
        joins auto-posting (Shorts only; Long always skips Facebook).
        Until then Facebook stays opt-in per batch in the Ideas tab, so
        an unconfigured Facebook never blocks auto-delete.
      - Auto-delete: defaults on/on/off (file/card/thumbnail);
        `AUTO_DELETE_AFTER_POST`, `AUTO_DELETE_QUEUE_ITEM`,
        `AUTO_DELETE_THUMBNAIL`, `AUTO_DELETE_MAX_ATTEMPTS=5`.
- [ ] Redeploy after setting env vars. Done when: Ideas tab loads,
      shows US money-habits/mystery ideas with spark scores, niche chips
      are only True Crime / Mysteries, and Queue tab loads.

## 4. Cloudinary

- [ ] Account/cloud ready; keys in both Netlify and GitHub (steps 1/3).
      Videos upload to `chibi-stories/`, thumbnails/covers to
      `chibi-thumbnails/` — separate folders from stick-story assets.

## 5. TikTok (NEW account + NEW app; skip = manual-upload mode)

- [ ] Create the Chibi True Crime TikTok account and a NEW TikTok app
      (separate from stick/Zeecomedia apps — each app needs its own
      audit). Privacy/Terms URLs: `https://<your-site>/privacy`,
      `/terms` (`[YOUR-EMAIL]` already replaced, step 0).
- [ ] Request Login Kit + Content Posting API (`video.publish`,
      `user.info.basic`). Complete the OAuth flow for the new account;
      set `TIKTOK_CLIENT_KEY`, `TIKTOK_CLIENT_SECRET`,
      `TIKTOK_REFRESH_TOKEN`, `TIKTOK_OPEN_ID` in Netlify.
- [ ] **Audit caveat:** until TikTok approves this app's audit, posting
      is **private-only (`SELF_ONLY`) / inbox** — that is expected, not
      a bug. Keep `TIKTOK_PRIVACY_LEVEL=SELF_ONLY` until audit approval,
      then switch to `PUBLIC_TO_EVERYONE`.
- [ ] Done when: Queue tab shows TikTok configured.

## 6. Facebook Page Reel (NEW Page; optional, opt-in)

- [ ] Create the Chibi True Crime Facebook Page (separate Page — each
      Page needs its own token; do not reuse stick/Zeecomedia Page
      tokens) and a Meta app for this brand (Pages API; Privacy/Terms
      URLs as above).
- [ ] **Long-lived Page token (do not skip the exchange):** a raw Graph
      API Explorer token is short-lived (1–2 hours) and will silently
      break posting. Instead:
      1. In Graph API Explorer, generate a user token with
         `pages_show_list`, `pages_read_engagement`,
         `pages_manage_posts` for this app/Page.
      2. Paste it into the **Access Token Debugger** and extend it to a
         long-lived user token.
      3. Call `me/accounts` with the long-lived user token and copy the
         **Page** access token for the Chibi True Crime Page.
      4. Set `FB_PAGE_ID` + `FB_PAGE_ACCESS_TOKEN` (that Page token) in
         Netlify. Never paste tokens in chat.
- [ ] Standard Access publishes to your own Page. Posting to Pages run
      by anyone else needs Advanced Access (App Review + Business
      Verification).
- [ ] Opt Facebook in (step 3 platform vars) only after the Queue tab
      shows Facebook configured. Reels are Shorts only (3–90s vertical).

## 7. First test Short (the real proof — tests passing is not a post)

- [ ] Ideas tab → pick one money-habits idea → **Queue Short** with
      YouTube+TikTok ticked (Facebook only if step 6 done) → schedule
      ~30 min out. Check the card shows niche, hook, content warning
      and fact-check note; read the fact-check note before it posts.
- [ ] Watch the GitHub Actions render run; Queue card moves
      rendering → ready with duration, cover, descriptions, pinned
      comment. Play the MP4: chibi scenes, single narrator, big hook
      title first ~3s, **no burned-in subtitles**, tasteful/no gore.
- [ ] At post time confirm: YouTube Short live (AI disclosure in
      description), TikTok posted/private per audit state, Facebook
      Reel live if selected. Post + pin the pinned-comment text manually.
- [ ] Confirm auto-delete: after **every** selected platform confirms
      with a post ID, the Cloudinary file is gone **and the Queue card
      is removed**, with a slim entry in Posted history. If any
      platform failed, card + file must still be there with an alert —
      fix/retry, never force-delete.
- [ ] Confirm auto-select: Ideas tab banner shows spark ≥75, at least
      2/day, max 3/day; after a refresh, check the auto-select log and
      that today's picks land in 09:00/14:00/19:00 Africa/Lagos slots.

## 8. Ongoing

- [ ] Daily glance at Queue alerts (failed platform, silent-voice
      shots, cover/thumbnail failures) and Posted history.
- [ ] Fact-check spot-checks: read `factCheckNote`s; if Gemini quality
      slips, set `AUTO_SELECT_REVIEW=on` (drafts for approval).
- [ ] TikTok audit / Meta review follow-ups; rotate any token that was
      ever pasted anywhere public; keep `[YOUR-EMAIL]` address monitored.
- [ ] Never point this site at stick-story/Zeecomedia accounts, stores
      (`chibi-*` Blobs) or Cloudinary folders (`chibi-*`) — brands stay
      separate.


## GitHub App (replaces the expiring GITHUB_TOKEN)

Netlify triggers the render workflow through GitHub's `repository_dispatch`.
A GitHub App signs its own short-lived tokens, so there is no token to renew.

1. GitHub -> Settings -> Developer settings -> GitHub Apps -> **New GitHub App**.
   Name it (e.g. `chibi-dispatch`), Homepage URL = your Netlify site, **untick
   Webhook -> Active**.
2. Repository permissions: **Contents: Read and write** (this is what
   `repository_dispatch` requires). Nothing else. "Only on this account".
3. Create the app, note the **App ID**, then **Generate a private key**
   (downloads a `.pem`).
4. **Install App** -> choose your account -> *Only select repositories* -> the
   chibi repo.
5. Netlify env vars: `GITHUB_APP_ID`, `GITHUB_REPO`, and
   `GITHUB_APP_PRIVATE_KEY_BASE64` = output of `base64 -w0 your-key.pem`
   (macOS: `base64 -i your-key.pem | tr -d '\n'`). Redeploy.
6. Delete the old `GITHUB_TOKEN` env var (optional; it is ignored while the
   app vars are set).

Check: Queue a video; the GitHub **Actions** tab should show a
"Render chibi money-habits stories" run triggered by `repository_dispatch`.
Errors name the problem: 401 = wrong App ID/key pair, 404 = app not installed
on the repo, 403 = Contents permission missing.
