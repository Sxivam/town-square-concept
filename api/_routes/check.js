// POST /api/check (x-creator-token)
//   {format_id, angle_title, transcript, frames:[{t, data:"<base64 jpeg>"}] (<=20), duration_sec, video_path?, caption_draft?}
//   -> {submission_id, verdict, score_0_100, rules:[{id,text,status,note,at_sec?}], summary, fixes[], suggested_caption, mock?}
// verdict "pass" needs every "must" rule to pass; any must "fail" is "reject"; otherwise "fix".
import { route, body, bad, str, num, assertBodySize, HttpError, MAX_BODY_BYTES, mb } from '../_lib/http.js';
import { requireBrief, rulesFor, angleFor } from '../_lib/config.js';
import { getDb } from '../_lib/db.js';
import { requireCreator } from '../_lib/auth.js';
import { checkVideo } from '../_lib/claude.js';

const MAX_FRAMES = 20;
const MAX_FRAME_B64 = 700_000; // ~512KB jpeg; a 640px frame is usually 40-120KB
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

export default route({
  POST: async (req) => {
    assertBodySize(req);
    const b = body(req);

    // frames first: cheapest way to reject an oversized request
    const framesIn = b.frames == null ? [] : b.frames;
    if (!Array.isArray(framesIn)) throw bad('frames should be a list');
    if (framesIn.length > MAX_FRAMES) throw new HttpError(413, `${framesIn.length} frames is too many. send ${MAX_FRAMES} or fewer.`);
    let total = 0;
    const frames = framesIn.map((f, i) => {
      if (!f || typeof f !== 'object') throw bad(`frame ${i + 1} is empty`);
      const t = num(f.t, `frame ${i + 1} time`, { required: true, min: 0, max: 3600 });
      let data = typeof f.data === 'string' ? f.data : '';
      data = data.replace(/^data:image\/jpe?g;base64,/i, '').replace(/\s+/g, '');
      if (!data || !B64.test(data)) throw bad(`frame ${i + 1} should be base64 jpeg data`);
      if (!data.startsWith('/9j/')) throw bad(`frame ${i + 1} is not a jpeg`);
      if (data.length > MAX_FRAME_B64) throw new HttpError(413, `frame ${i + 1} is too big. scale frames to 640px wide or less.`);
      total += data.length;
      return { t, data };
    });
    if (total > MAX_BODY_BYTES) throw new HttpError(413, `frames add up to ${mb(total)}. keep it under ${mb(MAX_BODY_BYTES)}.`);
    frames.sort((a, b) => a.t - b.t);

    const brief = requireBrief();
    const format_id = str(b.format_id, 'format_id', { required: true, max: 40 });
    const fr = rulesFor(brief, format_id);
    if (!fr) throw bad(`format_id should be one of: ${brief.formats.map((f) => f.id).join(', ')}`);
    if (!fr.rules.length) throw new HttpError(503, 'this format has no rules yet, so it cannot be checked.');

    const angle_title = str(b.angle_title, 'angle_title', { required: true, max: 200 });
    const transcript = str(b.transcript, 'transcript', { max: 20_000 }) || '';
    const duration_sec = num(b.duration_sec, 'duration_sec', { min: 0, max: 3600 });
    const caption_draft = str(b.caption_draft, 'caption_draft', { max: 2200 });
    let video_path = str(b.video_path, 'video_path', { max: 300 });
    if (!frames.length && !transcript) throw bad('send some frames or a transcript to check');

    const db = await getDb();
    const creator = await requireCreator(req, db);
    if (video_path && (!video_path.startsWith(`${creator.id}/`) || video_path.includes('..'))) {
      throw bad('video_path should be the path /api/upload-url gave you');
    }

    const input = { angle_title, transcript, frames, duration_sec, caption_draft };
    const angle = angleFor(brief, creator.persona, format_id);
    const result = await checkVideo({ brief, format: fr.format, rules: fr.rules, angle, input });

    const submission = await db.insert('submissions', {
      creator_id: creator.id,
      format_id,
      angle_title,
      transcript,
      duration_sec,
      video_path: video_path || null,
      caption_draft,
      frame_count: frames.length,
      verdict: result.verdict,
      score_0_100: result.score_0_100,
      review_status: 'pending',
    });
    await db.insert('checks', {
      submission_id: submission.id,
      model: result.model,
      mock: !!result.mock,
      verdict: result.verdict,
      score_0_100: result.score_0_100,
      rules: result.rules,
      summary: result.summary,
      fixes: result.fixes,
      suggested_caption: result.suggested_caption,
      brief_version: Number.isInteger(brief.version) ? brief.version : null,
    });

    return {
      submission_id: submission.id,
      verdict: result.verdict,
      score_0_100: result.score_0_100,
      rules: result.rules,
      summary: result.summary,
      fixes: result.fixes,
      suggested_caption: result.suggested_caption,
      ...(result.mock ? { mock: true } : {}),
    };
  },
});
