// POST /api/ig/start (x-creator-token) -> {url}   then the room sends the browser to that url (location.assign)
//   live -> url is Facebook's login dialog (Facebook Login for Business, config_id) with a signed, expiring state
//           (creator id + nonce)
//   mock -> url is /api/ig/callback with a fake code
//   off  -> 503
// The state nonce is also set as an HttpOnly cookie (on this same-origin fetch), checked in the callback.
// Why a fetch with a header and not a GET link with ?t=<token>:
//   - the creator token never sits in a URL, so it is not in host request logs or browser history;
//   - another site cannot start a connect in someone's browser for an account it controls (a cross-site page
//     cannot send x-creator-token without a CORS preflight we never allow), so a victim's Facebook/Instagram can't be
//     linked into an attacker's room.
import { route, HttpError, isHttps } from '../../_lib/http.js';
import { getDb } from '../../_lib/db.js';
import { requireCreator } from '../../_lib/auth.js';
import { igMode, makeState, authorizeUrl, STATE_COOKIE } from '../../_lib/igapi.js';

export const back = (status, why) => `/operator?ig=${status}${why ? `&why=${encodeURIComponent(why)}` : ''}#reels`;

export default route({
  POST: async (req, res) => {
    const mode = igMode();
    if (mode === 'off') throw new HttpError(503, 'instagram connect is not switched on yet. paste your links instead.');
    const db = await getDb();
    const creator = await requireCreator(req, db);

    const { state, nonce } = makeState(creator.id);
    res.setHeader(
      'Set-Cookie',
      `${STATE_COOKIE}=${nonce}; Path=/api/ig; Max-Age=600; HttpOnly; SameSite=Lax${isHttps(req) ? '; Secure' : ''}`,
    );
    const url = mode === 'live'
      ? authorizeUrl(state)
      : `/api/ig/callback?code=mock_${nonce.slice(0, 12)}&state=${encodeURIComponent(state)}`;
    return { url };
  },
});
