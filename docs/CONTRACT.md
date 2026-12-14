# Operator UGC build: shared contract (all builders follow this)

Site root: this folder. Static HTML at the root, served by Vercel with cleanUrls. Vercel Node functions in /api (ESM, `export default async function handler(req, res)`). package.json has "type":"module".

## Data files (single source of truth)
- data/pay-config.json : every pay number. Never hardcode pay elsewhere; read this file.
- data/ugc-brief.json  : the 3 viral formats, persona angles and the brief-check rules. Shape:
  { "version": 1,
    "formats": [ { "id": "story"|"hire"|"receipt", "name", "one_line", "why_it_works", "evidence": [ {"creator","product","platform","note","url"?} ],
                   "length_sec": [min,max], "beats": [ {"t":"0-3s","do":"..."} ], "hooks": ["..."], "cta": "...",
                   "rules": [ {"id":"story-1","text":"...","severity":"must"|"should"} ] } ],
    "personas": [ { "id", "label", "track": "operator"|"genz", "who", "angles": { "story": {"title","prompt","hook_examples":[..]}, "hire": {...}, "receipt": {...} } } ],
    "global_rules": [ {"id":"g-1","text":"...","severity":"must"|"should"} ],
    "house_styles": [ {"id","name","one_line","fits":["story"|"hire"|"receipt"], "proprietary": true} ] }

## API (all JSON; errors -> {error:"message"} with 4xx/5xx)
Mode: live when SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are set, else "mock" (in-memory + /tmp JSON file; demo only).
Claude: live when ANTHROPIC_API_KEY is set, else canned but realistic results flagged {"mock":true}.
Creator auth: POST /api/creators returns {creator, token}. Browser keeps both in localStorage key "ts-ugc" ({creator_id, token}).
Every creator call sends header `x-creator-token: <token>`. Admin calls send `x-admin-token: <ADMIN_TOKEN env>` (mock mode default "town-admin").

GET  /api/config                      -> { mode:"mock"|"live", claude:"mock"|"live", ig:"live"|"mock"|"off", pay: <pay-config>, brief: <ugc-brief> }
POST /api/creators   {name, handle, email?, track, persona, role, company?, team_size?, platforms[], why?, ref?} -> {creator, token}
GET  /api/me                          -> {creator, intake:{reels[],profile}|null, submissions[], posts[], earnings:{base, view_pay, ad_share, referral, total, pending}}
POST /api/intake     {urls?:[ "<reel url>" | {url, caption?, views?} ], reel_ids?:[uuid]}  (3..5 in total; reel_ids = synced reels from /api/ig/reels; caption/views = what the creator typed for a link that came back ok:false)
                     -> {reels:[{id, source:"link"|"typed"|"ig_api", url, shortcode, ok, caption, hook, format_guess, on_camera, style, likes?, comments?, views?, reach?, shares?, saved?, posted_at?, notes}], profile:{voice, strengths[], gaps[], best_fit_formats[ids], recommended_angles[{format_id,title,why}], score_0_100}}
POST /api/upload-url {filename, content_type} -> {path, signed_url|null, mode}   (Supabase Storage bucket "ugc-videos"; mock returns signed_url null and the browser skips upload)
POST /api/check      {format_id, angle_title, transcript, frames:[{t:number, data:"<base64 jpeg, no prefix>"}] (<=20, <=640px), duration_sec, video_path?, caption_draft?}
                     -> {submission_id, verdict:"pass"|"fix"|"reject", score_0_100, rules:[{id,text,status:"pass"|"fix"|"fail",note,at_sec?}], summary, fixes[], suggested_caption, mock?}
POST /api/posts      {submission_id, url, platform:"instagram"|"tiktok"|"linkedin"|"youtube"|"x"} -> {post}
POST /api/ig/start (x-creator-token)  -> {url} (Facebook's login dialog https://www.facebook.com/v27.0/dialog/oauth with config_id when live, the callback when mock) + state cookie; 503 when not configured. The room then does location.assign(url)
GET  /api/ig/callback?code&state      -> 302 /operator?ig=connected#reels | /operator?ig=error&why=denied|expired|bad_state|signin|exchange|permissions|no_ig_business_account|sync|server|off#reels
GET  /api/ig/reels                    -> {ig:"live"|"mock"|"off", connected, reconnect, message|null,
                                          account:{username, account_type, connected_at, expires_at, synced_at, insights, mock, page_name, picked_by:"handle"|"first", ig_count, needs_reconnect, reconnect_why:"expired"|"revoked"|null}|null,
                                          reels:[{id, url, shortcode, source:"ig_api", media_type, media_product_type, caption, thumbnail_url, likes, comments, views, reach, shares, saved, total_interactions, posted_at}]}
                                          reconnect:true = the ~60-day Facebook token expired or was revoked (no refresh exists); reels from the last sync are still listed
POST /api/ig/reels                    -> same, after a fresh sync (409 {reconnect:true} when the token is expired or revoked; the account is marked needs_reconnect)
POST /api/ig/disconnect               -> {connected:false, removed}
POST /api/admin/review {submission_id, decision:"approved"|"changes"|"rejected", note?}  -> {submission}
POST /api/admin/metrics {post_id, views?, ad_spend?} -> {post, earnings}
GET  /api/admin/queue -> {creators[], submissions[] (with creator + check), posts[]}

## Models
- Intake: claude-haiku-5-5, output_config:{effort:"medium", format:{type:"json_schema", schema}}. The server fetches each Instagram URL itself (public HTML, og:title / og:description / meta tags, embed page https://www.instagram.com/p/<code>/embed/captioned/ as fallback), strips to text, and gives Haiku the text. No Apify, no third-party scrapers. Reels synced through "Connect Instagram (through Facebook)" (Instagram API with Facebook Login for Business, professional accounts linked to a Facebook Page only) and reels whose caption/views the creator typed are not fetched: their caption and numbers go to Haiku as given, marked source="ig_api" / source="typed".
- Brief check: claude-haiku-5-5 is the default (env CHECK_MODEL can override to claude-sonnet-5-5), effort "medium", image blocks {type:"image", source:{type:"base64", media_type:"image/jpeg", data}} with a text line "frame at 12.0s" before each, then the transcript and the format's rules; output via json_schema.
- Never put an API key in the browser. Keys only in env vars (see .env.example).

## Earnings math (pay-config.ugc)
base: base_per_reel of the creator's track for each submission with verdict pass AND admin decision approved AND a post url.
view_pay: per post, pay_per_1000_views for each 1,000 views (pro rata), counting at most max_paid_views.
ad_share: ad_spend_share * post.ad_spend.
referral: referral_per_creator * creators whose ref == this creator's handle.

## Design
Reuse assets/ts.css and assets/ts.js (TS.buddy, TS.money, TS.tabs, TS.copy, the sentence-case fixer). Look at ugc.html, join.html, index.html first and match their voice: lowercase friendly copy, short sentences, cards, slips, chips. Sky = UGC, clay = power creators, sage = partners, hero yellow = money. Works at 400px. No new fonts. Light theme like the rest of the site.
