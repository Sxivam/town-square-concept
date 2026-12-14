// GET /api/admin/queue (x-admin-token) -> {creators[], submissions[] (with creator + check), posts[]}
// creators carry their earnings; submissions are newest first, pending review ones first.
import { route } from '../../_lib/http.js';
import { getDb, submissionsWithChecks } from '../../_lib/db.js';
import { requireAdmin, publicCreator } from '../../_lib/auth.js';
import { computeEarnings } from '../../_lib/earnings.js';
import { readPay } from '../../_lib/config.js';

export default route({
  GET: async (req) => {
    requireAdmin(req);
    const db = await getDb();
    const pay = readPay();
    const [creators, submissions, posts, profiles] = await Promise.all([
      db.list('creators', { limit: 500 }),
      submissionsWithChecks(db, { limit: 500 }),
      db.list('posts', { limit: 1000 }),
      db.list('intake_profiles', { limit: 2000 }),
    ]);
    const latestProfile = {};
    for (const p of profiles) if (!latestProfile[p.creator_id]) latestProfile[p.creator_id] = p; // newest first

    const byId = new Map(creators.map((c) => [c.id, publicCreator(c)]));
    const refCounts = {};
    const qualified = new Set(submissions.filter((s) => s.verdict === 'pass' && s.review_status === 'approved').map((s) => s.creator_id));
    for (const c of creators) if (c.ref && qualified.has(c.id)) refCounts[c.ref] = (refCounts[c.ref] || 0) + 1;

    const creatorsOut = creators.map((c) => ({
      ...publicCreator(c),
      intake_profile: latestProfile[c.id] || null,
      earnings: computeEarnings({
        creator: c,
        submissions: submissions.filter((s) => s.creator_id === c.id),
        posts: posts.filter((p) => p.creator_id === c.id),
        referrals: refCounts[c.handle] || 0,
        pay,
      }),
    }));

    const order = { pending: 0, changes: 1, approved: 2, rejected: 3 };
    const subsOut = submissions
      .map((s) => ({ ...s, creator: byId.get(s.creator_id) || null }))
      .sort((a, b) => (order[a.review_status] ?? 9) - (order[b.review_status] ?? 9) || (a.created_at < b.created_at ? 1 : -1));

    const postsOut = posts.map((p) => {
      const c = byId.get(p.creator_id);
      return { ...p, creator: c ? { id: c.id, name: c.name, handle: c.handle, track: c.track } : null };
    });

    return { creators: creatorsOut, submissions: subsOut, posts: postsOut };
  },
});
