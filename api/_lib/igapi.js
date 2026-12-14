// "Connect Instagram (through Facebook)": Meta's Instagram API with Facebook Login, signed in through
// Facebook Login for Business ("Unified login"). Meta no longer offers "API setup with Instagram login" to new apps,
// so the creator signs in with Facebook and we read the Instagram professional account linked to one of their Pages.
// Checked against developers.facebook.com on 2026-12-07 (latest Graph API version: v27.0, released 2026-11-04):
//   dialog    : https://www.facebook.com/v27.0/dialog/oauth?client_id&redirect_uri&state&config_id&response_type=code
//               (config_id replaces scope for Facebook Login for Business; the configuration holds the permissions)
//   code      : GET https://graph.facebook.com/v27.0/oauth/access_token?client_id&redirect_uri&client_secret&code
//   long      : GET https://graph.facebook.com/v27.0/oauth/access_token?grant_type=fb_exchange_token&client_id&client_secret&fb_exchange_token
//               (~60 days). There is no refresh grant: an expired token means the creator signs in again.
//   granted   : GET /me/permissions -> [{permission, status}]
//   accounts  : GET /me/accounts?fields=id,name,instagram_business_account{id,username,profile_picture_url,followers_count,media_count}
//               (the Instagram account must be professional and linked to a Facebook Page the person can act on)
//   media     : GET /<ig-user-id>/media?fields=id,caption,media_type,media_product_type,permalink,timestamp,like_count,comments_count,thumbnail_url
//   insights  : GET /<media-id>/insights?metric=views,reach,saved,shares,total_interactions (all listed for REELS today;
//               if Meta rejects the set we ask one metric at a time and keep the ones that answer)
//   every Graph call with the user token also sends appsecret_proof = hex HMAC-SHA256(token, app secret)
// Permissions (configuration "Creator reels read-only"): instagram_basic, instagram_manage_insights, pages_read_engagement,
// pages_show_list. Standard access: only people with a role on the Meta app can connect until App Review grants advanced access.
//
// Env (server only): IG_APP_ID (the Meta app ID), IG_APP_SECRET, IG_REDIRECT_URI, IG_CONFIG_ID (the Facebook Login for
// Business configuration ID), TOKEN_ENC_KEY (32 bytes, base64), STATE_SECRET (optional, falls back to IG_APP_SECRET).
// Modes: "live" when all of the above are set; "mock" when they are not and the database is in mock mode (demo flow with
// fake reels); otherwise "off" (the room explains that connect is not switched on and the paste-links path still works).
//
// Tokens: never logged, never sent to the browser, stored only AES-256-GCM encrypted.
import crypto from 'node:crypto';
import { dbMode } from './config.js';

// the one place the Graph API version lives
export const GRAPH_API_VERSION = 'v27.0';
export const IG_PERMISSIONS = ['instagram_basic', 'instagram_manage_insights', 'pages_read_engagement', 'pages_show_list'];
export const INSIGHTS_PERMISSION = 'instagram_manage_insights';
const STATE_TTL_MS = 10 * 60 * 1000;
export const STATE_COOKIE = 'ts_ig_state';
const CALL_TIMEOUT_MS = 8000;
const REEL_METRICS = ['views', 'reach', 'saved', 'shares', 'total_interactions'];
const MEDIA_FIELDS_FULL = 'id,caption,media_type,media_product_type,permalink,timestamp,like_count,comments_count,thumbnail_url';
// if Meta ever rejects a field (code 100) we retry with the fields every login type has
const MEDIA_FIELDS_SAFE = 'id,media_type,permalink,timestamp,like_count,comments_count,thumbnail_url';
const IG_ACCOUNT_FIELDS = 'id,username,profile_picture_url,followers_count,media_count';
const LIVE_ENV = ['IG_APP_ID', 'IG_APP_SECRET', 'IG_REDIRECT_URI', 'IG_CONFIG_ID'];

// ---------------- mode ----------------
function encKey() {
  const raw = process.env.TOKEN_ENC_KEY;
  if (!raw) return null;
  try {
    const k = Buffer.from(raw.trim(), 'base64');
    return k.length === 32 ? k : null;
  } catch {
    return null;
  }
}

// -> { mode: 'live'|'mock'|'off', missing: [env names] }
export function igStatus() {
  const missing = [];
  for (const k of LIVE_ENV) if (!process.env[k]) missing.push(k);
  if (!encKey()) missing.push('TOKEN_ENC_KEY');
  if (!missing.length) return { mode: 'live', missing };
  return { mode: dbMode() === 'mock' ? 'mock' : 'off', missing };
}
export const igMode = () => igStatus().mode;

// mock mode only: a fixed demo key/secret, so the demo works with no env at all. Never used when live.
const MOCK_SECRET = crypto.createHash('sha256').update('town-square-ig-demo-only').digest();
function stateSecret() {
  if (igMode() === 'live') return process.env.STATE_SECRET || process.env.IG_APP_SECRET;
  return process.env.STATE_SECRET || MOCK_SECRET;
}
function tokenKey() {
  if (igMode() === 'live') return encKey();
  return encKey() || MOCK_SECRET;
}

// ---------------- signed, expiring state ----------------
const b64u = (buf) => Buffer.from(buf).toString('base64url');
const hmac = (data) => crypto.createHmac('sha256', stateSecret()).update(data).digest();

// -> { state, nonce }. The nonce also goes into an HttpOnly cookie so a state cannot be replayed from another browser.
export function makeState(creatorId) {
  const nonce = crypto.randomBytes(16).toString('base64url');
  const body = b64u(JSON.stringify({ c: creatorId, n: nonce, e: Date.now() + STATE_TTL_MS }));
  return { state: `${body}.${b64u(hmac(body))}`, nonce };
}

// -> { creatorId, nonce } or throws Error with .why ('bad_state' | 'expired')
export function readState(state) {
  const fail = (why) => Object.assign(new Error(why), { why });
  if (typeof state !== 'string' || state.length > 600 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(state)) throw fail('bad_state');
  const [body, sig] = state.split('.');
  const want = hmac(body);
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) throw fail('bad_state');
  let p;
  try {
    p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    throw fail('bad_state');
  }
  if (!p || typeof p.c !== 'string' || typeof p.n !== 'string' || !Number.isFinite(p.e)) throw fail('bad_state');
  if (Date.now() > p.e) throw fail('expired');
  return { creatorId: p.c, nonce: p.n };
}

// ---------------- token encryption (AES-256-GCM) ----------------
// format: v1.<iv>.<tag>.<ciphertext> (base64url). The creator id is bound in as associated data.
export function encryptToken(token, creatorId) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', tokenKey(), iv);
  c.setAAD(Buffer.from(`ig:${creatorId}`));
  const ct = Buffer.concat([c.update(String(token), 'utf8'), c.final()]);
  return `v1.${b64u(iv)}.${b64u(c.getAuthTag())}.${b64u(ct)}`;
}

export function decryptToken(enc, creatorId) {
  const parts = String(enc || '').split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') throw new Error('token format');
  const d = crypto.createDecipheriv('aes-256-gcm', tokenKey(), Buffer.from(parts[1], 'base64url'));
  d.setAAD(Buffer.from(`ig:${creatorId}`));
  d.setAuthTag(Buffer.from(parts[2], 'base64url'));
  return Buffer.concat([d.update(Buffer.from(parts[3], 'base64url')), d.final()]).toString('utf8');
}

// ---------------- Meta calls ----------------
export class IgError extends Error {
  constructor(message, { status = 0, code = null, subcode = null, type = null } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.subcode = subcode;
    this.type = type;
  }
}
// 190 = the token is invalid or expired (subcode 463 = expired, 460 = password changed, 458 = app removed)
export const isDeadToken = (err) => err instanceof IgError && (err.code === 190 || err.status === 401);

// fetch + JSON with a timeout. Error text from Meta is kept short and never contains our token (we never echo the URL).
async function igFetch(url, init = {}, timeoutMs = CALL_TIMEOUT_MS) {
  let res;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs), headers: { Accept: 'application/json', ...(init.headers || {}) } });
  } catch (err) {
    throw new IgError(err && err.name === 'TimeoutError' ? 'facebook took too long' : 'could not reach facebook');
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* non-JSON */
  }
  const e = data && data.error;
  if (!res.ok || e) {
    throw new IgError(String((e && (e.message || e.error_user_msg)) || `facebook answered ${res.status}`).slice(0, 200), {
      status: res.status,
      code: e && e.code != null ? Number(e.code) : null,
      subcode: e && e.error_subcode != null ? Number(e.error_subcode) : null,
      type: (e && e.type) || null,
    });
  }
  return data || {};
}

// appsecret_proof: hex HMAC-SHA256 of the access token, keyed with the app secret (developers.facebook.com/docs/graph-api/securing-requests)
export const appSecretProof = (token) => crypto.createHmac('sha256', String(process.env.IG_APP_SECRET || '')).update(String(token)).digest('hex');

const GRAPH = 'https://graph.facebook.com';

// a Graph URL. With a token, adds access_token + appsecret_proof (every call made with the creator's token).
function graph(p, params, token) {
  const u = new URL(`${GRAPH}/${GRAPH_API_VERSION}/${String(p).replace(/^\/+/, '')}`);
  for (const [k, v] of Object.entries(params || {})) if (v !== undefined && v !== null) u.searchParams.set(k, String(v));
  if (token) {
    u.searchParams.set('access_token', token);
    u.searchParams.set('appsecret_proof', appSecretProof(token));
  }
  return u.toString();
}

// Facebook Login for Business, manual flow. config_id carries the permissions, so no scope.
// override_default_response_type makes Meta honour response_type=code (the docs show it for the business-token variant;
// for user tokens it is harmless).
export function authorizeUrl(state) {
  const u = new URL(`https://www.facebook.com/${GRAPH_API_VERSION}/dialog/oauth`);
  u.searchParams.set('client_id', process.env.IG_APP_ID);
  u.searchParams.set('redirect_uri', process.env.IG_REDIRECT_URI);
  u.searchParams.set('state', state);
  u.searchParams.set('config_id', process.env.IG_CONFIG_ID);
  u.searchParams.set('response_type', 'code');
  u.searchParams.set('override_default_response_type', 'true');
  return u.toString();
}

const expiresAt = (sec, fallbackSec) => new Date(Date.now() + (Number(sec) > 0 ? Number(sec) : fallbackSec) * 1000).toISOString();

// code -> { token, expires_at }   (short-lived user token, about an hour or two)
export async function exchangeCode(code) {
  const d = await igFetch(graph('oauth/access_token', {
    client_id: process.env.IG_APP_ID,
    redirect_uri: process.env.IG_REDIRECT_URI,
    client_secret: process.env.IG_APP_SECRET,
    code: String(code),
  }));
  if (!d.access_token) throw new IgError('facebook sent no token');
  return { token: d.access_token, expires_at: expiresAt(d.expires_in, 3600) };
}

// short-lived -> { token, expires_at }  (~60 days; Meta may omit expires_in, then we assume 60 days)
export async function longLivedToken(shortToken) {
  const d = await igFetch(graph('oauth/access_token', {
    grant_type: 'fb_exchange_token',
    client_id: process.env.IG_APP_ID,
    client_secret: process.env.IG_APP_SECRET,
    fb_exchange_token: shortToken,
  }));
  if (!d.access_token) throw new IgError('facebook sent no long-lived token');
  return { token: d.access_token, expires_at: expiresAt(d.expires_in, 5184000) };
}

// -> ['instagram_basic', ...] the permissions the person actually granted (they can untick some in the dialog)
export async function fetchGrantedPermissions(token) {
  const d = await igFetch(graph('me/permissions', {}, token));
  return (Array.isArray(d.data) ? d.data : []).filter((r) => r && r.status === 'granted' && r.permission).map((r) => String(r.permission));
}

// -> [{ page_id, page_name, ig: {id, username, profile_picture_url, followers_count, media_count} | null }]
// Follows the cursor for up to 5 pages of 100.
export async function fetchPages(token) {
  const out = [];
  let after = null;
  for (let i = 0; i < 5; i++) {
    const d = await igFetch(graph('me/accounts', {
      fields: `id,name,instagram_business_account{${IG_ACCOUNT_FIELDS}}`, limit: 100, after,
    }, token));
    for (const p of Array.isArray(d.data) ? d.data : []) {
      const ig = p && p.instagram_business_account && p.instagram_business_account.id ? p.instagram_business_account : null;
      out.push({
        page_id: String(p.id), page_name: p.name || null,
        ig: ig ? {
          id: String(ig.id), username: ig.username || null, profile_picture_url: ig.profile_picture_url || null,
          followers_count: Number.isFinite(Number(ig.followers_count)) ? Number(ig.followers_count) : null,
          media_count: Number.isFinite(Number(ig.media_count)) ? Number(ig.media_count) : null,
        } : null,
      });
    }
    after = d.paging && d.paging.next && d.paging.cursors && d.paging.cursors.after;
    if (!after) break;
  }
  return out;
}

const normName = (h) => String(h || '').trim().replace(/^@+/, '').toLowerCase();

// Several Pages with Instagram accounts: the one whose username matches the creator's handle, else the first.
// -> { page_id, page_name, ig_user_id, username, profile_picture_url, followers_count, media_count, picked_by, ig_count } | null
export function pickIgAccount(pages, handle) {
  const withIg = (pages || []).filter((p) => p && p.ig && p.ig.id);
  if (!withIg.length) return null;
  const want = normName(handle);
  const hit = want ? withIg.find((p) => normName(p.ig.username) === want) : null;
  const p = hit || withIg[0];
  return {
    page_id: p.page_id, page_name: p.page_name, ig_user_id: p.ig.id, username: p.ig.username,
    profile_picture_url: p.ig.profile_picture_url, followers_count: p.ig.followers_count, media_count: p.ig.media_count,
    picked_by: hit ? 'handle' : 'first', ig_count: withIg.length,
  };
}

const isReel = (m) => m.media_product_type === 'REELS' || (m.media_type === 'VIDEO' && /\/reels?\//.test(m.permalink || ''));

// last 25 media of the Instagram account, reels first (then newest first)
export async function fetchMedia(token, igUserId) {
  if (!igUserId) throw new IgError('no instagram account on file');
  const path = `${encodeURIComponent(igUserId)}/media`;
  let d;
  try {
    d = await igFetch(graph(path, { fields: MEDIA_FIELDS_FULL, limit: 25 }, token), {}, 10000);
  } catch (err) {
    if (!(err instanceof IgError) || err.code !== 100) throw err; // 100 = invalid parameter / field
    d = await igFetch(graph(path, { fields: MEDIA_FIELDS_SAFE, limit: 25 }, token), {}, 10000);
  }
  const items = (Array.isArray(d.data) ? d.data : []).slice(0, 25);
  return items
    .map((m) => ({ ...m, _reel: isReel(m) }))
    .sort((a, b) => (b._reel - a._reel) || String(b.timestamp || '').localeCompare(String(a.timestamp || '')));
}

// per-reel lifetime insights. One call for all metrics; if Meta rejects the set (one bad metric fails the whole call),
// ask one by one and keep what answers. -> {views, reach, saved, shares, total_interactions} with nulls where not allowed
export async function fetchReelInsights(token, mediaId) {
  const out = Object.fromEntries(REEL_METRICS.map((k) => [k, null]));
  const read = (d) => {
    for (const row of Array.isArray(d.data) ? d.data : []) {
      const v = row.values && row.values[0] ? row.values[0].value : row.total_value ? row.total_value.value : null;
      if (REEL_METRICS.includes(row.name) && v !== null && v !== undefined && Number.isFinite(Number(v))) out[row.name] = Math.round(Number(v));
    }
  };
  const path = `${encodeURIComponent(mediaId)}/insights`;
  try {
    read(await igFetch(graph(path, { metric: REEL_METRICS.join(',') }, token)));
    return out;
  } catch (err) {
    if (isDeadToken(err)) throw err; // bad token: stop
  }
  await Promise.all(REEL_METRICS.map((m) => igFetch(graph(path, { metric: m }, token)).then(read, () => {})));
  return out;
}

// run fn over items with a small pool, stopping new work after the deadline
export async function pool(items, size, deadline, fn) {
  const out = new Array(items.length).fill(null);
  let i = 0;
  const worker = async () => {
    while (i < items.length && Date.now() < deadline) {
      const k = i++;
      try {
        out[k] = await fn(items[k], k);
      } catch {
        out[k] = null;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, worker));
  return out;
}

export function shortcodeOf(permalink, fallback) {
  const m = String(permalink || '').match(/instagram\.com\/(?:[A-Za-z0-9._]+\/)?(?:reels?|p|tv)\/([A-Za-z0-9_-]{5,40})/);
  return m ? m[1] : String(fallback || 'ig').slice(0, 40);
}

const safeHttps = (u) => {
  try {
    const x = new URL(String(u));
    return x.protocol === 'https:' ? x.toString() : null;
  } catch {
    return null;
  }
};

// Graph media (+insights) -> an intake_reels row (without creator_id / batch_id / position)
export function mediaToRow(m, ins, username) {
  const url = safeHttps(m.permalink) || `https://www.instagram.com/p/${shortcodeOf(m.permalink, m.id)}/`;
  const int = (v) => (v !== null && v !== undefined && v !== '' && Number.isFinite(Number(v)) ? Math.round(Number(v)) : null);
  return {
    url,
    shortcode: shortcodeOf(m.permalink, m.id),
    ok: true,
    source: 'ig_api',
    ig_media_id: String(m.id),
    media_type: m.media_type || null,
    media_product_type: m.media_product_type || (m._reel ? 'REELS' : null),
    caption: typeof m.caption === 'string' ? m.caption.slice(0, 2200) : null,
    thumbnail_url: safeHttps(m.thumbnail_url),
    likes: int(m.like_count),
    comments: int(m.comments_count),
    views: ins ? int(ins.views) : null,
    reach: ins ? int(ins.reach) : null,
    shares: ins ? int(ins.shares) : null,
    saved: ins ? int(ins.saved) : null,
    total_interactions: ins ? int(ins.total_interactions) : null,
    posted_at: /^\d{4}-\d{2}-\d{2}/.test(m.timestamp || '') ? String(m.timestamp).slice(0, 10) : null,
    metrics_at: new Date().toISOString(),
    hook: null,
    format_guess: null,
    on_camera: null,
    style: null,
    notes: username ? `synced from @${username}` : 'synced from instagram',
  };
}

// ---------------- mock: 8 realistic reels ----------------
const MOCK_CAPTIONS = [
  'i used to spend 2 hours every monday cleaning up my inbox. this is what monday looks like now. #worklife #sales',
  'pov: it is 6pm and you still have 40 unread emails from prospects. here is the 3 step routine i run instead',
  'day in the life of a head of sales at a 30 person startup (the unglamorous version)',
  'i "hired" an assistant for $0 and it booked 11 meetings last week. the honest review',
  'stop writing follow ups from scratch. steal my 4 templates (comment "follow" and i will send them)',
  'the one calendar rule that gave me my fridays back',
  'my manager asked how i reply to everyone in under an hour. receipts below',
  'things nobody tells you about your first quarter running a sales team',
];

function seeded(seedText) {
  let a = crypto.createHash('sha256').update(seedText).digest().readUInt32LE(0);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function mockAccount(creator) {
  const base = String((creator && creator.handle) || 'creator').replace(/[^a-z0-9._]/gi, '').slice(0, 24) || 'creator';
  const id = parseInt(crypto.createHash('sha256').update(base).digest('hex').slice(0, 12), 16);
  return { ig_user_id: `mock-${id}`, username: base, account_type: 'MEDIA_CREATOR' };
}

export function mockMedia(creator, now = Date.now()) {
  const r = seeded(`ig-mock:${(creator && creator.id) || 'x'}`);
  const ALPH = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-';
  const code = () => Array.from({ length: 11 }, () => ALPH[Math.floor(r() * ALPH.length)]).join('');
  return MOCK_CAPTIONS.map((caption, i) => {
    const views = Math.round(1800 + r() * r() * 160000);
    const sc = code();
    const media = {
      id: String(18000000000000000 + Math.floor(r() * 1e15)),
      caption,
      media_type: 'VIDEO',
      media_product_type: 'REELS',
      like_count: Math.round(views * (0.025 + r() * 0.06)),
      comments_count: Math.round(views * (0.001 + r() * 0.004)),
      timestamp: new Date(now - (i * 4 + 1 + Math.floor(r() * 3)) * 86400000).toISOString(),
      permalink: `https://www.instagram.com/reel/${sc}/`,
      thumbnail_url: null,
      _reel: true,
    };
    const ins = { views, reach: Math.round(views * (0.6 + r() * 0.3)), shares: Math.round(views * (0.002 + r() * 0.01)), saved: Math.round(views * (0.003 + r() * 0.012)) };
    ins.total_interactions = media.like_count + media.comments_count + ins.shares + ins.saved;
    return { media, ins };
  });
}
