// Public Instagram reel intake. No scrapers, no third parties: we fetch the public reel page and the public
// embed page ourselves, pull meta tags / JSON-LD / the embed caption, and reduce it to plain text.
//
// SSRF guard: the user's URL is only parsed for a shortcode. We never fetch the user's URL; we build
// https://www.instagram.com/... ourselves, and redirects are followed only while they stay on instagram.com.
import { bad } from './http.js';

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const TIMEOUT_MS = 8000;
const MAX_HTML = 2_000_000;
export const MAX_TEXT_PER_REEL = 6000;

const HOSTS = new Set(['instagram.com', 'www.instagram.com', 'm.instagram.com']);
const CODE = /^[A-Za-z0-9_-]{5,40}$/;

// -> { url, shortcode }   throws 400 for anything that is not an instagram.com reel or post link
export function parseReelUrl(input) {
  if (typeof input !== 'string' || input.length > 300) throw bad('each link should be an instagram reel link');
  let s = input.trim();
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  let u;
  try {
    u = new URL(s);
  } catch {
    throw bad(`"${input.slice(0, 80)}" is not a link`);
  }
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.port) {
    throw bad('only plain instagram.com links please');
  }
  if (!HOSTS.has(u.hostname.toLowerCase())) throw bad(`only instagram.com reel links work here, not ${u.hostname}`);
  const parts = u.pathname.split('/').filter(Boolean);
  // /reel/<code>, /reels/<code>, /p/<code>, /tv/<code> (the browser accepts these too), and the newer /<username>/reel/<code>
  let i = parts.findIndex((p) => ['reel', 'reels', 'p', 'tv'].includes(p.toLowerCase()));
  if (i < 0 || i > 1 || !parts[i + 1] || !CODE.test(parts[i + 1])) {
    throw bad(`"${input.slice(0, 80)}" is not a reel or post link. open the reel, tap share, copy link.`);
  }
  const shortcode = parts[i + 1];
  return { url: `https://www.instagram.com/reel/${shortcode}/`, shortcode };
}

async function fetchPage(url) {
  let current = url;
  // one deadline for all hops and the body read, so redirects cannot stretch past TIMEOUT_MS
  // (intake has 60s in total and Claude gets ~42s of it)
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  for (let hop = 0; hop < 3; hop++) {
    const res = await fetch(current, {
      redirect: 'manual',
      signal,
      headers: {
        'User-Agent': UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) return { ok: false, status: res.status, html: '' };
      const next = new URL(loc, current);
      if (next.protocol !== 'https:' || !HOSTS.has(next.hostname) || /\/accounts\/login/.test(next.pathname)) {
        return { ok: false, status: res.status, html: '', login_wall: /login/.test(next.pathname) };
      }
      current = next.toString();
      continue;
    }
    const buf = await res.arrayBuffer();
    const html = Buffer.from(buf.byteLength > MAX_HTML ? buf.slice(0, MAX_HTML) : buf).toString('utf8');
    return { ok: res.ok, status: res.status, html };
  }
  return { ok: false, status: 310, html: '' };
}

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
export function decodeEntities(s) {
  return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (m, e) => {
    if (e[0] === '#') {
      const cp = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try {
        return Number.isFinite(cp) ? String.fromCodePoint(cp) : m;
      } catch {
        return m;
      }
    }
    return ENT[e.toLowerCase()] ?? m;
  });
}

const stripTags = (h) =>
  decodeEntities(
    String(h || '')
      .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .trim();

function metaTags(html) {
  const out = {};
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    const key = (tag.match(/\b(?:property|name|itemprop)\s*=\s*["']([^"']+)["']/i) || [])[1];
    const val = (tag.match(/\bcontent\s*=\s*"([^"]*)"/i) || tag.match(/\bcontent\s*=\s*'([^']*)'/i) || [])[1];
    if (key && val != null && !(key in out)) out[key.toLowerCase()] = decodeEntities(val).trim();
  }
  return out;
}

function jsonLd(html) {
  const out = [];
  for (const m of html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      out.push(JSON.parse(m[1]));
    } catch {
      /* ignore broken blocks */
    }
  }
  return out;
}

function embedCaption(html) {
  const m = html.match(/<div class=["']Caption["'][^>]*>([\s\S]*?)<div class=["']CaptionComments/i) ||
    html.match(/<div class=["']Caption["'][^>]*>([\s\S]*?)<\/div>\s*<\/div>/i);
  if (!m) return '';
  return stripTags(m[1].replace(/<a class=["']CaptionUsername["'][^>]*>[\s\S]*?<\/a>/i, ''));
}

// numbers sometimes sit in inline JSON on the embed page (escaped or not)
function inlineNumbers(html) {
  const t = html.replace(/\\"/g, '"');
  const n = (re) => {
    const m = t.match(re);
    return m ? Number(m[1]) : null;
  };
  const ts = n(/"taken_at_timestamp"\s*:\s*(\d{9,11})/);
  return {
    views: n(/"video_view_count"\s*:\s*(\d+)/) ?? n(/"video_play_count"\s*:\s*(\d+)/),
    likes: n(/"edge_liked_by"\s*:\s*\{\s*"count"\s*:\s*(\d+)/) ?? n(/"edge_media_preview_like"\s*:\s*\{\s*"count"\s*:\s*(\d+)/),
    comments: n(/"edge_media_to_comment"\s*:\s*\{\s*"count"\s*:\s*(\d+)/) ?? n(/"edge_media_to_parent_comment"\s*:\s*\{\s*"count"\s*:\s*(\d+)/),
    posted_at: ts ? new Date(ts * 1000).toISOString().slice(0, 10) : null,
    handle: (t.match(/"owner"\s*:\s*\{[^}]*?"username"\s*:\s*"([A-Za-z0-9._]{1,30})"/) || [])[1] || null,
  };
}

const parseCount = (s) => {
  if (!s) return null;
  const m = String(s).replace(/,/g, '').match(/^([\d.]+)\s*([KkMm]?)$/);
  if (!m) return null;
  const mult = { k: 1e3, m: 1e6 }[m[2].toLowerCase()] || 1;
  return Math.round(parseFloat(m[1]) * mult);
};

// og:description usually reads: `1,234 likes, 56 comments - handle on March 3, 2025: "caption..."`
export function parseOgDescription(desc) {
  const out = { likes: null, comments: null, handle: null, posted_at: null, caption: null };
  if (!desc) return out;
  const m = desc.match(/^([\d.,]+[KkMm]?)\s+likes?,\s*([\d.,]+[KkMm]?)\s+comments?\s*[-–]\s*([A-Za-z0-9._]+)\s+on\s+([A-Za-z]+ \d{1,2}, \d{4})\s*:\s*([\s\S]*)$/);
  if (m) {
    out.likes = parseCount(m[1]);
    out.comments = parseCount(m[2]);
    out.handle = m[3];
    const d = new Date(`${m[4]} UTC`);
    out.posted_at = Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10);
    out.caption = m[5].trim().replace(/^["“]/, '').replace(/["”]\.?$/, '').trim();
  }
  return out;
}

// -> { url, shortcode, ok, text, facts:{likes,comments,views,posted_at,handle,caption}, error? }
export async function fetchReel({ url, shortcode }) {
  const pages = await Promise.allSettled([
    fetchPage(`https://www.instagram.com/reel/${shortcode}/`),
    fetchPage(`https://www.instagram.com/p/${shortcode}/embed/captioned/`),
  ]);
  const [main, embed] = pages.map((p) => (p.status === 'fulfilled' ? p.value : { ok: false, html: '', error: p.reason }));

  const meta = main.ok ? metaTags(main.html) : {};
  const ld = main.ok ? jsonLd(main.html) : [];
  const og = parseOgDescription(meta['og:description'] || meta.description);
  const cap = embed.ok ? embedCaption(embed.html) : '';
  const nums = embed.ok ? inlineNumbers(embed.html) : {};
  const nums2 = main.ok ? inlineNumbers(main.html) : {};

  const facts = {
    likes: og.likes ?? nums.likes ?? nums2.likes ?? null,
    comments: og.comments ?? nums.comments ?? nums2.comments ?? null,
    views: nums.views ?? nums2.views ?? null,
    posted_at: og.posted_at ?? nums.posted_at ?? nums2.posted_at ?? null,
    handle: og.handle ?? nums.handle ?? nums2.handle ?? null,
    caption: cap || og.caption || null,
  };

  const lines = [];
  if (meta['og:title']) lines.push(`og:title: ${meta['og:title']}`);
  if (meta['og:description']) lines.push(`og:description: ${meta['og:description']}`);
  else if (meta.description) lines.push(`description: ${meta.description}`);
  if (meta['og:type']) lines.push(`og:type: ${meta['og:type']}`);
  if (meta['article:published_time']) lines.push(`published: ${meta['article:published_time']}`);
  if (cap) lines.push(`embed caption: ${cap}`);
  for (const [k, v] of Object.entries(nums)) if (v != null) lines.push(`embed ${k}: ${v}`);
  for (const block of ld) lines.push(`json-ld: ${JSON.stringify(block).slice(0, 2500)}`);

  const text = lines.join('\n').slice(0, MAX_TEXT_PER_REEL);
  const ok = Boolean(cap || meta['og:description'] || meta['og:title'] || ld.length);
  const error = ok ? null : describeFailure(main, embed);
  return { url, shortcode, ok, text, facts, error };
}

function describeFailure(main, embed) {
  const e = main.error || embed.error;
  if (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) return 'instagram took too long to answer';
  if (main.login_wall || embed.login_wall) return 'instagram asked for a login, so we could not read it';
  if (e) return 'could not reach instagram';
  if (main.status === 404 || embed.status === 404) return 'that reel was not found. is it public?';
  if (main.ok || embed.ok) return 'instagram showed an empty page or a login wall (private, deleted, or blocked for us)';
  return `instagram answered ${main.status || embed.status || 'with nothing we could read'}`;
}

// dedupe by shortcode, keep order
export function parseUrls(urls, { min = 3, max = 5 } = {}) {
  if (!Array.isArray(urls)) throw bad('send urls as a list of reel links');
  const seen = new Set();
  const out = [];
  for (const u of urls) {
    if (u === '' || u == null) continue;
    const r = parseReelUrl(u);
    if (seen.has(r.shortcode)) continue;
    seen.add(r.shortcode);
    out.push(r);
  }
  if (out.length < min) throw bad(`add at least ${min} different reels (you sent ${out.length})`);
  if (out.length > max) throw bad(`${max} reels at most (you sent ${out.length})`);
  return out;
}
