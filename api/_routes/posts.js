// POST /api/posts {submission_id, url, platform} (x-creator-token) -> 201 {post}
import { route, body, bad, str, uuid, oneOf, HttpError, created } from '../_lib/http.js';
import { getDb } from '../_lib/db.js';
import { requireCreator } from '../_lib/auth.js';

// canonical host per platform so www / m / bare variants of one post are the same link
const CANON = { 'instagram.com': 'www.instagram.com', 'tiktok.com': 'www.tiktok.com', 'linkedin.com': 'www.linkedin.com', 'youtube.com': 'www.youtube.com', 'twitter.com': 'x.com', 'x.com': 'x.com' };

const HOSTS = {
  instagram: ['instagram.com'],
  tiktok: ['tiktok.com'],
  linkedin: ['linkedin.com'],
  youtube: ['youtube.com', 'youtu.be'],
  x: ['x.com', 'twitter.com'],
};

export default route({
  POST: async (req) => {
    const b = body(req);
    const submission_id = uuid(b.submission_id, 'submission_id');
    const platform = oneOf(b.platform, 'platform', Object.keys(HOSTS));
    let raw = str(b.url, 'url', { required: true, max: 500 });
    if (!/^https?:\/\//i.test(raw)) raw = `https://${raw}`;
    let u;
    try {
      u = new URL(raw);
    } catch {
      throw bad('that post link does not look right');
    }
    const host = u.hostname.toLowerCase().replace(/^(www\.|m\.|vm\.|vt\.)/, '');
    if (!['http:', 'https:'].includes(u.protocol) || !HOSTS[platform].some((h) => host === h || host.endsWith(`.${h}`))) {
      throw bad(`that link is not from ${platform}`);
    }
    u.protocol = 'https:';
    u.hash = '';
    u.port = '';
    // only www / m / bare hosts are folded; short-link hosts (vm.tiktok.com) keep their own paths
    if (CANON[host] && /^(www\.|m\.)?[^.]+\.[a-z]+$/i.test(u.hostname)) u.hostname = CANON[host];
    if (u.pathname.length > 1) u.pathname = u.pathname.replace(/\/+$/, '');
    // tracking params out, keep the rest (youtube needs ?v=)
    for (const k of [...u.searchParams.keys()]) if (/^(utm_|igsh|igshid|si$|s$|t$|ref)/i.test(k)) u.searchParams.delete(k);
    const url = u.toString();

    const db = await getDb();
    const creator = await requireCreator(req, db);
    const sub = await db.get('submissions', submission_id);
    if (!sub || sub.creator_id !== creator.id) throw new HttpError(404, 'we could not find that video in your room');
    if (sub.review_status === 'rejected') throw bad('that video was not approved, so it cannot be posted for pay');

    const post = await db.insert('posts', {
      creator_id: creator.id,
      submission_id,
      url,
      platform,
      views: 0,
      ad_spend: 0,
    });
    return created({ post });
  },
});
