// GET /api/admin/unreadable (x-admin-token) -> [{shortcode, url, creator_id, handle, created_at}]
// Intake reels our server could not read (ok:false), newest first, one row per shortcode.
// Only reels in each creator's latest intake count: an older batch no longer feeds their profile.
// A teammate (by hand in /admin, or tools/ig-enrich.mjs through their logged-in Chrome) reads these
// and sends the numbers to POST /api/admin/enrich.
import { route } from '../../_lib/http.js';
import { getDb } from '../../_lib/db.js';
import { requireAdmin } from '../../_lib/auth.js';

const CODE = /^[A-Za-z0-9_-]{5,40}$/;

export default route({
  GET: async (req) => {
    requireAdmin(req);
    const db = await getDb();
    const [reels, profiles, creators] = await Promise.all([
      db.list('intake_reels', { eq: { ok: false }, limit: 1000 }),
      db.list('intake_profiles', { limit: 2000 }),
      db.list('creators', { limit: 2000 }),
    ]);

    const latestBatch = {};
    for (const p of profiles) if (!latestBatch[p.creator_id]) latestBatch[p.creator_id] = p.batch_id; // newest first
    const handleOf = new Map(creators.map((c) => [c.id, c.handle || null]));

    const seen = new Set();
    const out = [];
    for (const r of reels) {
      // a reel with no profile yet (intake still writing) still counts; otherwise only the latest batch
      if (latestBatch[r.creator_id] && latestBatch[r.creator_id] !== r.batch_id) continue;
      if (!CODE.test(String(r.shortcode || '')) || seen.has(r.shortcode)) continue;
      seen.add(r.shortcode);
      out.push({
        shortcode: r.shortcode,
        // rebuilt from the shortcode, never the stored text, so the link is always a plain instagram.com reel
        url: `https://www.instagram.com/reel/${r.shortcode}/`,
        creator_id: r.creator_id,
        handle: handleOf.get(r.creator_id) || null,
        created_at: r.created_at || null,
      });
    }
    return out;
  },
});
