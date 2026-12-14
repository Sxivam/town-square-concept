// POST /api/intake (x-creator-token), 3..5 reels in total from any mix of:
//   {urls:[ "https://www.instagram.com/reel/..." | {url, caption?, views?} ]}   pasted links; caption/views are what the
//                                                                              creator typed for a link we could not read
//   {reel_ids:[uuid]}                                                          reels synced with "connect instagram"
//   -> {reels:[{id, url, shortcode, ok, source, caption, hook, format_guess, on_camera, style, likes?, comments?, views?,
//               reach?, shares?, saved?, posted_at?, notes}],
//       profile:{voice, strengths[], gaps[], best_fit_formats[], recommended_angles[{format_id,title,why}], score_0_100}, mock?}
// Synced and typed reels are never fetched from instagram.com: their real numbers and captions go straight to Haiku.
import crypto from 'node:crypto';
import { route, body, bad, str, num, uuid } from '../_lib/http.js';
import { readBrief } from '../_lib/config.js';
import { getDb } from '../_lib/db.js';
import { requireCreator } from '../_lib/auth.js';
import { parseReelUrl, fetchReel } from '../_lib/instagram.js';
import { profileIntake } from '../_lib/claude.js';

const MIN = 3;
const MAX = 5;

// -> [{url, shortcode, typed:{caption, views}|null}]
function parseLinkItems(urls) {
  if (urls === undefined || urls === null) return [];
  if (!Array.isArray(urls)) throw bad('send urls as a list of reel links');
  const out = [];
  urls.forEach((u, i) => {
    if (u === '' || u == null) return;
    const raw = typeof u === 'object' && !Array.isArray(u) ? u : { url: u };
    const r = parseReelUrl(raw.url);
    const caption = str(raw.caption, `urls[${i}].caption`, { max: 2200 });
    const views = num(raw.views, `urls[${i}].views`, { min: 0, max: 1e11 });
    out.push({ ...r, typed: caption || views !== null ? { caption, views: views === null ? null : Math.round(views) } : null });
  });
  return out;
}

function parseIds(ids) {
  if (ids === undefined || ids === null) return [];
  if (!Array.isArray(ids)) throw bad('send reel_ids as a list');
  if (ids.length > MAX) throw bad(`${MAX} reels at most (you sent ${ids.length})`);
  return [...new Set(ids.map((x, i) => uuid(x, `reel_ids[${i}]`)))];
}

// the text Haiku reads for a reel we did not fetch
function apiText(r) {
  const lines = [`source: ${r.source === 'ig_api' ? "the creator's own account via the official instagram api (exact numbers)" : 'typed in by the creator (we could not read the page)'}`];
  if (r.media_product_type || r.media_type) lines.push(`type: ${r.media_product_type || r.media_type}`);
  lines.push(r.caption ? `caption: ${r.caption}` : 'caption: (not available)');
  for (const k of ['views', 'likes', 'comments', 'reach', 'shares', 'saved', 'total_interactions']) if (r[k] != null) lines.push(`${k}: ${r[k]}`);
  if (r.posted_at) lines.push(`posted: ${r.posted_at}`);
  return lines.join('\n');
}

const facts = (r) => ({
  likes: r.likes ?? null, comments: r.comments ?? null, views: r.views ?? null, posted_at: r.posted_at ?? null,
  handle: null, caption: r.caption || null,
});

export default route({
  POST: async (req) => {
    const b = body(req);
    // validate everything before touching the db or the network
    const links = parseLinkItems(b.urls);
    const ids = parseIds(b.reel_ids);
    const total = links.length + ids.length;
    if (total < MIN) throw bad(`add at least ${MIN} different reels (you sent ${total})`);
    if (total > MAX) throw bad(`${MAX} reels at most (you sent ${total})`);

    const db = await getDb();
    const creator = await requireCreator(req, db);
    const brief = readBrief();

    // synced reels: must be this creator's and come from the instagram api
    const rows = ids.length ? await db.list('intake_reels', { in: { id: ids }, eq: { creator_id: creator.id }, limit: MAX }) : [];
    const byId = new Map(rows.filter((r) => r.source === 'ig_api').map((r) => [r.id, r]));
    const missing = ids.filter((id) => !byId.has(id));
    if (missing.length) throw bad('some of those synced reels are gone. connect instagram again or pick others.');

    const seen = new Set();
    const items = [];
    for (const id of ids) {
      const r = byId.get(id);
      if (seen.has(r.shortcode)) continue;
      seen.add(r.shortcode);
      items.push({ kind: 'api', row: r });
    }
    for (const l of links) {
      if (seen.has(l.shortcode)) continue;
      seen.add(l.shortcode);
      items.push({ kind: l.typed ? 'typed' : 'fetch', link: l });
    }
    if (items.length < MIN) throw bad(`add at least ${MIN} different reels (you sent ${items.length})`);

    // a failed fetch is ok:false and Haiku profiles from the rest
    const fetched = await Promise.all(
      items.map(async (it) => {
        if (it.kind === 'api') {
          const r = it.row;
          const extra = {
            source: 'ig_api', ig_media_id: r.ig_media_id || null, media_type: r.media_type || null,
            media_product_type: r.media_product_type || null, thumbnail_url: r.thumbnail_url || null,
            reach: r.reach ?? null, shares: r.shares ?? null, saved: r.saved ?? null, total_interactions: r.total_interactions ?? null,
            metrics_at: r.metrics_at || null,
          };
          return { url: r.url, shortcode: r.shortcode, ok: true, text: apiText(r), facts: facts(r), error: null, extra };
        }
        const l = it.link;
        if (it.kind === 'typed') {
          const r = { source: 'typed', caption: l.typed.caption, views: l.typed.views };
          return { url: l.url, shortcode: l.shortcode, ok: true, text: apiText(r), facts: facts(r), error: null, extra: { source: 'typed' } };
        }
        const f = await fetchReel(l).catch((err) => ({
          ...l, ok: false, text: '', error: 'could not reach instagram',
          facts: { likes: null, comments: null, views: null, posted_at: null, handle: null, caption: null },
          _err: err && err.message,
        }));
        return { ...f, extra: { source: 'link' } };
      }),
    );

    const result = await profileIntake({ reels: fetched, brief, creator });
    const reels = result.reels.map((r, i) => ({ ...r, ...fetched[i].extra }));

    const batch_id = crypto.randomUUID();
    const saved = await db.insertMany(
      'intake_reels',
      reels.map((r, i) => ({ creator_id: creator.id, batch_id, position: i, ...r })),
    );
    await db.insert('intake_profiles', {
      creator_id: creator.id, batch_id, ...result.profile, model: result.model, mock: !!result.mock,
    });

    const out = reels.map((r, i) => ({ id: (saved[i] && saved[i].id) || null, ...r }));
    return { reels: out, profile: result.profile, ...(result.mock ? { mock: true } : {}) };
  },
});
