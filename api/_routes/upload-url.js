// POST /api/upload-url {filename, content_type} (x-creator-token) -> {path, signed_url|null, token|null, mode}
// Live: a one-time signed upload URL into the private "ugc-videos" bucket (PUT the file to it).
// Mock: signed_url is null and the browser skips the upload.
import crypto from 'node:crypto';
import { route, body, bad, str } from '../_lib/http.js';
import { getDb } from '../_lib/db.js';
import { requireCreator } from '../_lib/auth.js';

const TYPES = { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm', 'video/x-m4v': 'm4v' };

export default route({
  POST: async (req) => {
    const b = body(req);
    const filename = str(b.filename, 'filename', { required: true, max: 200 });
    const contentType = str(b.content_type, 'content_type', { required: true, max: 60 }).toLowerCase();
    if (!TYPES[contentType]) throw bad('send a video: mp4, mov or webm');

    const db = await getDb();
    const creator = await requireCreator(req, db);

    const stem = filename.replace(/\.[^.]*$/, '').toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'reel';
    const path = `${creator.id}/${Date.now()}-${crypto.randomBytes(4).toString('hex')}-${stem}.${TYPES[contentType]}`;
    const { signed_url, token } = await db.signedUploadUrl(path);
    return { path, signed_url, token, mode: db.mode };
  },
});
