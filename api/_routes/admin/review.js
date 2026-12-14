// POST /api/admin/review {submission_id, decision:"approved"|"changes"|"rejected", note?} (x-admin-token) -> {submission}
import { route, body, str, uuid, oneOf, HttpError } from '../../_lib/http.js';
import { getDb, submissionsWithChecks } from '../../_lib/db.js';
import { requireAdmin, publicCreator } from '../../_lib/auth.js';

export default route({
  POST: async (req) => {
    requireAdmin(req);
    const b = body(req);
    const submission_id = uuid(b.submission_id, 'submission_id');
    const decision = oneOf(b.decision, 'decision', ['approved', 'changes', 'rejected']);
    const note = str(b.note, 'note', { max: 2000 });
    if (decision !== 'approved' && !note) {
      // the program promises a reason with every no
      throw new HttpError(400, 'add a note: every no comes with a reason.');
    }

    const db = await getDb();
    const existing = await db.get('submissions', submission_id);
    if (!existing) throw new HttpError(404, 'no submission with that id');

    await db.insert('reviews', { submission_id, decision, note, reviewer: 'admin' });
    await db.update('submissions', submission_id, {
      review_status: decision,
      review_note: note,
      reviewed_at: new Date().toISOString(),
    });
    const [submission] = await submissionsWithChecks(db, { eq: { id: submission_id }, limit: 1 });
    const creator = await db.get('creators', submission.creator_id);
    return { submission: { ...submission, creator: publicCreator(creator) } };
  },
});
