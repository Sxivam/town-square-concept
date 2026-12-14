// GET /api/me (x-creator-token) -> {creator, intake:{reels[],profile}|null, submissions[], posts[], earnings}
import { route } from '../_lib/http.js';
import { getDb, submissionsWithChecks, latestIntake } from '../_lib/db.js';
import { requireCreator, publicCreator } from '../_lib/auth.js';
import { earningsForCreator } from '../_lib/earnings.js';

export default route({
  GET: async (req) => {
    const db = await getDb();
    const creator = await requireCreator(req, db);
    const [intake, { subs, posts, earnings }] = await Promise.all([
      latestIntake(db, creator.id),
      earningsForCreator(db, creator, { submissionsWithChecks }),
    ]);
    return { creator: publicCreator(creator), intake, submissions: subs, posts, earnings };
  },
});
