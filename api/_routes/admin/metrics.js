// POST /api/admin/metrics {post_id, views?, ad_spend?} (x-admin-token) -> {post, earnings}
// earnings are the post's creator's totals after the update.
import { route, body, bad, num, uuid, HttpError } from '../../_lib/http.js';
import { getDb, submissionsWithChecks } from '../../_lib/db.js';
import { requireAdmin } from '../../_lib/auth.js';
import { earningsForCreator } from '../../_lib/earnings.js';

export default route({
  POST: async (req) => {
    requireAdmin(req);
    const b = body(req);
    const post_id = uuid(b.post_id, 'post_id');
    const views = num(b.views, 'views', { min: 0, max: 1e10 });
    const ad_spend = num(b.ad_spend, 'ad_spend', { min: 0, max: 1e7 });
    if (views == null && ad_spend == null) throw bad('send views, ad_spend, or both');

    const db = await getDb();
    const existing = await db.get('posts', post_id);
    if (!existing) throw new HttpError(404, 'no post with that id');

    const patch = { metrics_updated_at: new Date().toISOString() };
    if (views != null) patch.views = Math.round(views);
    if (ad_spend != null) patch.ad_spend = Math.round(ad_spend * 100) / 100;
    const post = await db.update('posts', post_id, patch);

    const creator = await db.get('creators', post.creator_id);
    const { earnings } = await earningsForCreator(db, creator, { submissionsWithChecks });
    return { post, earnings };
  },
});
