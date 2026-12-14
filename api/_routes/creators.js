// POST /api/creators {name, handle, email?, track, persona, role, company?, team_size?, platforms[], why?, ref?}
//   -> 201 {creator, token}. The token is shown once; only its hash is stored.
import { route, body, bad, str, oneOf, normHandle, created } from '../_lib/http.js';
import { readPay, readBrief } from '../_lib/config.js';
import { getDb } from '../_lib/db.js';
import { newToken, hashToken, publicCreator } from '../_lib/auth.js';

export const PLATFORMS = ['instagram', 'tiktok', 'linkedin', 'youtube', 'x'];
const HANDLE = /^[a-z0-9._-]{2,60}$/;
const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,190}\.[a-z]{2,24}$/i;

export default route({
  POST: async (req) => {
    const b = body(req);
    const pay = readPay();
    const brief = readBrief();

    const name = str(b.name, 'name', { required: true, max: 80 });
    const handle = normHandle(str(b.handle, 'handle', { required: true, max: 120 }));
    if (!handle || !HANDLE.test(handle)) throw bad('handle should look like @yourname (letters, numbers, dots, dashes)');

    let email = str(b.email, 'email', { max: 254 });
    if (email) {
      email = email.toLowerCase();
      if (!EMAIL.test(email)) throw bad('that email does not look right');
    }

    const track = oneOf(b.track, 'track', Object.keys(pay.ugc.tracks));

    let persona = str(b.persona, 'persona', { max: 60 });
    const personas = (brief && brief.personas) || [];
    if (persona && personas.length && !personas.some((p) => p.id === persona)) {
      throw bad(`persona should be one of: ${personas.map((p) => p.id).join(', ')}`);
    }
    if (!persona && personas.length) {
      // fall back to the first persona of this track so the brief angles still work
      const p = personas.find((x) => x.track === track);
      persona = p ? p.id : null;
    }

    const role = str(b.role, 'role', { required: true, max: 80 });
    const company = str(b.company, 'company', { max: 120 });
    const team_size = str(b.team_size, 'team size', { max: 40 });

    const platformsIn = b.platforms == null ? [] : b.platforms;
    if (!Array.isArray(platformsIn)) throw bad('platforms should be a list');
    const platforms = [...new Set(platformsIn.map((p) => String(p).toLowerCase().trim()))];
    const unknown = platforms.filter((p) => !PLATFORMS.includes(p));
    if (unknown.length) throw bad(`platforms can be: ${PLATFORMS.join(', ')}`);

    const why = str(b.why, 'why', { max: 1000 });
    let ref = normHandle(str(b.ref, 'ref', { max: 120 }));
    if (ref && (!HANDLE.test(ref) || ref === handle)) ref = null;

    const token = newToken();
    const db = await getDb();
    const row = await db.insert('creators', {
      name, handle, email, track, persona, role, company, team_size, platforms, why, ref,
      token_hash: hashToken(token),
      status: 'active',
    });
    return created({ creator: publicCreator(row), token });
  },
});
