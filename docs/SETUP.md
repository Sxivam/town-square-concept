# Setting up operator UGC

The site is static HTML. The operator room (`/operator`) and the ops console (`/admin`) also need the small API in `/api`, which runs as Vercel functions. Everything works without any keys in demo mode (described at the end). Follow these steps to make it real.

## 1. Make the Supabase project

1. Go to supabase.com, create a new project, and pick a region close to your Vercel region.
2. Save the database password somewhere safe. The app never uses it.
3. When the project is ready, open **Project Settings > API** and copy two values:
   - the **Project URL**, which becomes `SUPABASE_URL`
   - the **service_role** key (not the anon key), which becomes `SUPABASE_SERVICE_ROLE_KEY`

The service role key can read and write everything. Only the server uses it. Never put it in a page, a commit or a chat.

## 2. Run the schema

1. In Supabase, open **SQL Editor > New query**.
2. Paste in all of `supabase/schema.sql` and click **Run**. It is safe to run again later.

This creates eight tables: creators, intake_reels, intake_profiles, submissions, checks, posts, reviews and ig_accounts. Row level security is on, with no policies, so the public keys can't read anything.

## 3. Check the private video bucket

`schema.sql` also creates the storage bucket. To confirm, open **Storage** and look for a bucket named `ugc-videos` marked **private**. If it is missing, create it by hand:

- Name: `ugc-videos` (exactly this)
- Public bucket: **off**
- Allowed types: `video/mp4, video/quicktime, video/webm, video/x-m4v`

Add no policies. Creators upload through one-time signed links from `/api/upload-url`.

Supabase's free plan limits each file to 50 MB, whatever the bucket says. Most phone reels are under that size. For longer takes, raise the global limit in **Storage > Settings**, which needs a paid plan.

## 4. Set the env vars in Vercel

Go to **Vercel > your project > Settings > Environment Variables** and add these for Production (and for Preview, if you want previews to be real):

| Name | What it is |
| --- | --- |
| `SUPABASE_URL` | the project URL from step 1 |
| `SUPABASE_SERVICE_ROLE_KEY` | the service role key from step 1 |
| `ANTHROPIC_API_KEY` | your Claude API key, used for the intake read and the brief check |
| `ADMIN_TOKEN` | a long random string you make up. Type it into `/admin` to get in |
| `CHECK_MODEL` | optional: `claude-haiku-5-5` (the default) or `claude-sonnet-5-5` for a stricter brief check |
| `IG_APP_ID`, `IG_APP_SECRET`, `IG_REDIRECT_URI`, `IG_CONFIG_ID`, `TOKEN_ENC_KEY` | "Connect Instagram (through Facebook)". See "Connect Instagram" below. Leave them out and the paste-links path still works |

Redeploy after you add them, because env changes only apply to new deploys. Then open `/api/config`: it should show `"mode":"live"` and `"claude":"live"`.

In live mode, `/admin` stays locked until `ADMIN_TOKEN` is set. Nothing on the site links to `/admin`, so share the address and the token only with the ops team.

## 5. Run it on your computer

You need Node 20.12 or newer.

```
npm install
node dev-server.mjs
```

Then open http://localhost:3000. To use another port, run `PORT=4000 node dev-server.mjs`.

The dev server works like Vercel: clean URLs (`/operator` serves operator.html) and `/api/*` routes to the files in `api/`. To try live mode locally, copy `.env.example` to `.env` and fill it in. The server loads that file at startup, and git ignores it.

`npm run dev:mock` makes the server ignore any keys in your shell, so you always get demo mode.

## 6. What demo mode does

Each half switches on its own.

**Database.** If `SUPABASE_URL` or `SUPABASE_SERVICE_ROLE_KEY` is missing, the database is a JSON file at `/tmp/ts-ugc-mock.json` (you can change the path with `MOCK_DB_PATH`). Videos are not uploaded: `/api/upload-url` returns no link and the browser skips the upload. The admin token is `town-admin`, unless you set `ADMIN_TOKEN`. On Vercel, every function instance has its own `/tmp`, so data can disappear between requests. Use demo mode for local demos only.

**Claude.** If `ANTHROPIC_API_KEY` is missing, the intake read and the brief check return realistic sample answers marked `"mock": true`, and the pages say so. Sample checks use the real rules from `data/ugc-brief.json`. A clear script with a number in line one, your role, a before and after, Town mentioned late, a call to action at the end and `#TownPartner` in the caption will often pass. Some must-have rules are judged at random, so expect a mix of results.

A yellow bar across the top of `/operator` shows when either half is in demo mode.

## Putting changes live

A push to `main` deploys the live site, and a push to any other branch makes a preview. The Vercel project is on the free plan, which has one member, so Vercel only deploys when the newest commit is by that member (GitHub account `Sxivam`). If Vercel says the deployment was blocked, the commit author is the reason:

- **"doesn't have permission to create deployments"**: the newest commit is by someone else. The code is safe on GitHub but not live.
- **"couldn't find a Git account for the commit author"**: the email on the commit is not linked to a GitHub account. Check it with `git config user.email`.

## Where things live

- `data/pay-config.json`: every pay number. Change pay here and nowhere else. The API and the pages read it.
- `data/ugc-brief.json`: the three formats, the personas and the rules the brief check uses.
- `docs/CONTRACT.md`: the API shapes.
- `.vercelignore` keeps `docs/`, `supabase/`, `dev-server.mjs` and any `.env` file out of the deploy.

## Known limit: Instagram blocks logged-out server fetches
On the 7 Dec preview, all three test reels came back `ok:false`: Instagram serves a script-only page with no caption, likes or date to servers that are not logged in. Haiku still builds a profile, but from almost nothing. Fixes, cheapest first:
1. Instagram oEmbed (Meta app token, free): caption, author and thumbnail per reel. No likes.
2. "Connect your Instagram" (Instagram API with Facebook Login, free): the creator authorises once, and we read their own reels with real views, likes and captions. This is the best data and needs no scraper. **Built**: see "Connect Instagram" below.
3. **Built**: beside each link that comes back unreadable, the creator can type the caption and view count and send the reels again. Those reels are saved with `source: 'typed'`.

## Connect Instagram
Step two of `/operator` leads with a **connect instagram (through facebook)** button. Pasting links is the second option. The creator signs in with Facebook once, and we read the last 25 posts (reels first) of their Instagram account with real likes, comments and, where Meta allows, views, reach, saves, shares and total interactions. They tick their best three to five and press **use these**. Haiku gets those real numbers and captions. We never fetch Instagram pages for these reels.

**Why Facebook.** Meta says "API setup with Instagram login is not available for newer apps", so our app uses **API setup with Unified login**: the **Instagram API with Facebook Login**, signed in through **Facebook Login for Business**. Two things follow for creators, and the room says both:
- **The Instagram account must be a professional account (business or creator) linked to a Facebook Page**, and they sign in with the Facebook account that manages that Page. Personal accounts and accounts with no Page cannot be read. The room then explains: your Instagram must be a professional account linked to a Facebook Page.
- **During the pilot only invited testers can connect** (see "Access level").

What we ask for (fixed by the configuration, read-only: no posting, no comments, no DMs): `instagram_basic` (profile and media), `instagram_manage_insights` (views, reach, saves, shares), `pages_show_list` and `pages_read_engagement` (to find the Page the Instagram account is linked to).

**1. The Meta app (already made, 2026-12-07).**

| What | Value |
| --- | --- |
| App | Town Square UGC (owned by the business portfolio, unpublished / development mode) |
| Meta app ID (`IG_APP_ID`) | `1170666079268790` |
| Facebook Login for Business configuration | "Creator reels read-only", login variation General, **User access token**, no assets step |
| Configuration ID (`IG_CONFIG_ID`) | `1185310714061855` |
| Valid OAuth Redirect URI (`IG_REDIRECT_URI`) | `https://town-square-concept.vercel.app/api/ig/callback` |

The app secret is in **App settings > Basic > App secret** (click Show). It goes only into Vercel as `IG_APP_SECRET`: never into this file, a commit or a chat. For another domain (a preview or local tunnel), add its `/api/ig/callback` URL under **Facebook Login for Business > Settings > Valid OAuth Redirect URIs** too, and set `IG_REDIRECT_URI` to that exact URL (https, no trailing slash).

**2. Set the env vars** (Vercel, then redeploy):

| Name | What it is |
| --- | --- |
| `IG_APP_ID` | `1170666079268790` (the Meta app ID) |
| `IG_APP_SECRET` | the app secret from App settings > Basic. Server only |
| `IG_REDIRECT_URI` | `https://town-square-concept.vercel.app/api/ig/callback` |
| `IG_CONFIG_ID` | `1185310714061855` (the "Creator reels read-only" configuration) |
| `TOKEN_ENC_KEY` | 32 random bytes, base64: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`. It encrypts the tokens. If you change it, creators must connect again |
| `STATE_SECRET` | optional. Signs the 10-minute sign-in state. Defaults to `IG_APP_SECRET` |

`/api/config` then shows `"ig":"live"`. With the database live but any of these unset, it shows `"ig":"off"`, and the button says "Instagram connect is not switched on yet". The Graph API version is one constant, `GRAPH_API_VERSION` in `api/_lib/igapi.js` (`v27.0`, the latest on 2026-12-07). Meta supports each version for about two years; bump it there when Meta's changelog says so.

**3. Run the schema again.** `supabase/schema.sql` ends with idempotent blocks. The Facebook switch adds `ig_accounts` columns (`page_id`, `page_name`, `picked_by`, `ig_count`, `needs_reconnect`, `reconnect_why`) and `intake_reels.total_interactions`. Pasting the whole file again is safe. Without these columns a live connect fails at the save step.

**4. Access level.** The permissions have **standard access**, so only people with a role on the app (admin, developer or tester under **App roles > Roles**) can connect, and they must accept the invite first (facebook.com/settings, then Business integrations or developer requests, or developers.facebook.com/requests). Anyone else sees a Facebook error and never gets back to us. To let any creator connect, request **advanced access** for `instagram_basic`, `instagram_manage_insights`, `pages_show_list` and `pages_read_engagement` through App Review, complete business verification, and publish the app. Meta needs a screencast of the flow and a privacy policy URL for that.

**How it works**
- `POST /api/ig/start` (x-creator-token header): the room calls this when the creator presses connect. It makes a signed state (HMAC-SHA256, creator id, nonce, 10 minutes), sets the nonce in an HttpOnly cookie and answers `{url}`: `https://www.facebook.com/v27.0/dialog/oauth?client_id&redirect_uri&state&config_id&response_type=code` (or the demo callback). No `scope`: the configuration holds the permissions. The room only follows a `www.facebook.com/<version>/dialog/oauth` link or the demo callback.
- `GET /api/ig/callback`: checks the state and the cookie, then
  1. swaps the code for a short-lived user token: `GET https://graph.facebook.com/v27.0/oauth/access_token?client_id&redirect_uri&client_secret&code`
  2. swaps that for a ~60-day token: same endpoint with `grant_type=fb_exchange_token&client_id&client_secret&fb_exchange_token`
  3. reads `GET /me/permissions`. If `instagram_basic`, `pages_show_list` or `pages_read_engagement` was unticked, it stops with `why=permissions`
  4. reads `GET /me/accounts?fields=id,name,instagram_business_account{id,username,profile_picture_url,followers_count,media_count}`. If several Pages have an Instagram account, it picks the one whose username matches the creator's handle, else the first, and records which (`picked_by`: `handle` or `first`, and `ig_count`). If none has one, it stops with `why=no_ig_business_account`
  5. saves the Facebook user token AES-256-GCM encrypted in `ig_accounts` with `ig_user_id`, `page_id`, `page_name` and `expires_at`
  6. pulls `GET /<ig-user-id>/media?fields=id,caption,media_type,media_product_type,permalink,timestamp,like_count,comments_count,thumbnail_url` and per-reel `GET /<media-id>/insights?metric=views,reach,saved,shares,total_interactions`. If Meta rejects the metric set, it asks one metric at a time and keeps what answers. The rows become `intake_reels` with `source: 'ig_api'`.
  
  Then it sends the browser to `/operator?ig=connected` (or `?ig=error&why=denied|expired|bad_state|signin|exchange|permissions|no_ig_business_account|sync|server|off`).
- Every Graph call made with the creator's token also sends `appsecret_proof` (hex HMAC-SHA256 of the token, keyed with the app secret). You can switch on **App settings > Advanced > Require App Secret** in the dashboard; our calls already comply.
- `GET /api/ig/reels` lists the synced reels. `POST /api/ig/reels` syncs again. `POST /api/ig/disconnect` deletes the token and the synced reels.
- **Token expiry.** Facebook user tokens last about 60 days and there is no refresh grant. When a token expires (or Meta revokes it: password change, app removed), the account is marked `needs_reconnect`. `/api/ig/reels` then answers `reconnect: true` with a `message`, keeps listing the reels from the last sync, and the room shows **connect again**. `POST /api/ig/reels` answers 409 `{reconnect: true}`.
- Demo mode (no Supabase, no IG env): the button runs the same flow without leaving the site. The callback makes 8 sample reels.

Facebook tokens are never logged or sent to the browser. The creator token only travels in the `x-creator-token` header, never in a URL, so it stays out of host request logs and browser history. Because a header is needed, another site cannot start a connect in a creator's browser and link that creator's Instagram to a room it controls.

Docs these calls were checked against (2026-12-07): developers.facebook.com/docs/facebook-login/facebook-login-for-business, /docs/facebook-login/guides/advanced/manual-flow, /docs/facebook-login/guides/access-tokens/get-long-lived, /docs/instagram-platform/instagram-api-with-facebook-login/get-started, /docs/instagram-platform/instagram-graph-api/reference/ig-media/insights, /docs/graph-api/securing-requests, /docs/graph-api/changelog.

## Mock mode and the single API function
Every /api/* route is rewritten to api/router.js (see vercel.json), so demo data stays together in one function's memory and /tmp. It is still a demo: a cold start wipes it. Live mode keeps everything in Supabase.

## Reading reels through our Chrome
Some reels come back `ok:false` because Instagram shows a logged-out server an empty page. A teammate's Chrome that is logged in to Instagram sees the caption, likes, views and date. The ops console and a small script use that browser to fill in what the server missed. Each creator's intake profile is then re-run with the real captions.

**The pieces**
- `GET /api/admin/unreadable` (x-admin-token): `[{shortcode, url, creator_id, handle, created_at}]`. These are the reels from each creator's latest intake that the server could not read, newest first.
- `POST /api/admin/enrich` (x-admin-token) `{items:[{shortcode, caption?, likes?, comments?, views?, posted_at?, author?, notes?}]}`. This fills every `intake_reels` row with that shortcode and sets `ok` to true and `source` to `'chrome'`. It then re-runs the Haiku intake profile for each creator whose latest intake changed. It returns `{updated, creators_reprofiled, not_found[], reprofile_errors?[]}`. Each call takes up to 50 items from up to 8 creators. In demo mode the re-run gives the demo profile.
- `/admin`, **can't read** tab: lists those reels. It has a "copy all links" button, a small form per reel for typing in the caption, likes, views, comments and date by hand, and the exact command for the script.
- `tools/ig-enrich.mjs`: reads the list, opens each reel in a new tab in your Chrome, reads the page, closes the tab and posts the results. It needs Node 22 or newer and no packages. `.vercelignore` keeps `tools/` out of the deploy.

**Live database: two extra columns.** `enrich` writes `source` and `author` on `intake_reels`. If your database does not have them yet, run this once in the Supabase SQL editor:

```
alter table public.intake_reels add column if not exists source text;
alter table public.intake_reels add column if not exists author text;
```

Without the columns it still works. It saves the other fields, puts the author in `notes`, and logs a warning once.

### 1. Turn on remote debugging in the Chrome that is logged in

The script talks to Chrome through the DevTools protocol on `127.0.0.1:9222`. It has to be the Chrome profile where you are logged in to Instagram. A fresh, empty `--user-data-dir` would not be logged in, and Instagram would show it the same empty page the server gets.

**Option A: newer Chrome (try this first).** Open `chrome://inspect/#remote-debugging` and switch remote debugging on. It applies to your normal, logged-in profile, and you do not need to restart. Chrome asks you to allow each new connection, so click **Allow** when the script connects. The script finds this mode on its own through the `DevToolsActivePort` file in Chrome's profile folder. If your Chrome has no such switch, use option B.

**Option B: the launch flag.** You must quit Chrome completely first (Cmd+Q, not just closing the window). A Chrome that is already running ignores the flag, because the new launch only opens a window in the old process. Then, in Terminal:

```
open -na "Google Chrome" --args --remote-debugging-port=9222
```

To check, open http://127.0.0.1:9222/json/version in another browser. It should show some JSON. Caveat: since Chrome 136, Chrome ignores `--remote-debugging-port` when it is pointed at your **default** profile folder. That is a security change against cookie theft. If the check page does not load, use option A. Or make one dedicated profile for this and log in to Instagram there once. Unlike a throwaway folder, it stays logged in between launches:

```
open -na "Google Chrome" --args --remote-debugging-port=9222 --user-data-dir="$HOME/.town-ig-reader"
```

While remote debugging is on, any program on this Mac can drive that Chrome, with all of its logins. Turn it off when you are done: switch it off in `chrome://inspect`, or quit Chrome and reopen it normally.

### 2. Run the script

From the project folder, with the site or `node dev-server.mjs` running:

```
export ADMIN_TOKEN='...'     # the ops token (town-admin in demo mode)
node tools/ig-enrich.mjs --base http://localhost:3000 --admin-token "$ADMIN_TOKEN" --limit 10 --dry-run
node tools/ig-enrich.mjs --base http://localhost:3000 --admin-token "$ADMIN_TOKEN" --limit 10
```

Flags: `--base` (default `http://localhost:3000`; must be https unless it is localhost), `--admin-token` (or the `ADMIN_TOKEN` env var), `--limit` (default 20, at most 50), `--dry-run` (read and print, send nothing) and `--port` (default 9222). If Chrome keeps its profile somewhere unusual, set `CHROME_USER_DATA_DIR`.

What it does: it opens each reel in a new tab, waits for the page, and reads the embedded JSON, the meta tags and the visible text. Then it closes the tab and waits 8 to 15 seconds before the next reel. It saves after each creator's reels, so stopping halfway (Ctrl+C) loses nothing already read. It only opens `https://www.instagram.com/reel/<shortcode>/` addresses that it builds itself.

What it never does: like, follow, comment, DM, scroll feeds or click anything. If Instagram shows a login page, a challenge ("confirm it's you", "try again later") or a checkpoint, it **stops** (exit code 3) and tells you. It never tries to get around one. Clear it by hand in Chrome, and wait before running again. If Chrome is not reachable it exits with code 2 and prints these steps.

### The risk, said plainly
Your Instagram account does the reading. Opening many reels quickly from one account looks like scraping to Instagram, and it can flag the account with challenges, a temporary block or worse. Keep `--limit` low (10 to 20 a run, a few runs a day at most). Leave the pauses as they are. Stop for the day at the first challenge. If you can, use a team account rather than a personal one. Instagram's terms do not allow automated collection. This script is a slow, read-only stopgap for a handful of reels, and "Connect Instagram (through Facebook)" (above) is the real fix.
