// GET  /api/ig/reels (x-creator-token) -> {ig:"live"|"mock"|"off", connected, reconnect, message|null, account|null,
//                                         reels:[...synced, reels first]}
//      reconnect:true when the Facebook token has expired (about 60 days, no refresh) or was revoked: the synced reels
//      are still listed and usable, but a new sync needs the creator to connect again.
// POST /api/ig/reels (x-creator-token) -> same, after pulling fresh media + numbers from Instagram (sync again)
//      409 {reconnect:true} when the token is expired or revoked (the account is then marked needs_reconnect)
import { route, HttpError } from '../../_lib/http.js';
import { getDb } from '../../_lib/db.js';
import { requireCreator } from '../../_lib/auth.js';
import { igMode, IgError, isDeadToken } from '../../_lib/igapi.js';
import {
  getAccount, publicAccount, publicReel, syncedReels, syncReels, liveToken, reconnectWhy, markReconnect, RECONNECT_TEXT,
} from '../../_lib/igstore.js';

async function view(db, creator, account) {
  const reels = account ? await syncedReels(db, account) : [];
  const why = reconnectWhy(account);
  return {
    ig: igMode(), connected: !!account, reconnect: !!why, message: why ? RECONNECT_TEXT[why] : null,
    account: publicAccount(account), reels: reels.map(publicReel),
  };
}

export default route({
  GET: async (req) => {
    const db = await getDb();
    const creator = await requireCreator(req, db);
    let account = await getAccount(db, creator.id);
    const why = reconnectWhy(account);
    if (why && !account.needs_reconnect) account = await markReconnect(db, account, why); // expired since the last look
    return view(db, creator, account);
  },
  POST: async (req) => {
    const t0 = Date.now();
    const db = await getDb();
    const creator = await requireCreator(req, db);
    if (igMode() === 'off') throw new HttpError(503, 'instagram connect is not switched on yet. paste your links instead.');
    const account = await getAccount(db, creator.id);
    if (!account) throw new HttpError(409, 'connect your instagram first.');
    try {
      const token = await liveToken(db, creator, account);
      const { account: fresh } = await syncReels(db, creator, account, { token, deadline: t0 + 40_000 });
      return view(db, creator, fresh);
    } catch (err) {
      if (err instanceof IgError) {
        console.warn('[ig/reels] sync failed:', err.status, err.code, err.subcode, err.message);
        if (isDeadToken(err)) {
          const why = err.subcode === 463 || /expired/i.test(err.message) ? 'expired' : 'revoked';
          await markReconnect(db, account, why); // keep the synced reels; the room offers connect again
          throw new HttpError(409, RECONNECT_TEXT[why], { reconnect: true });
        }
        throw new HttpError(502, 'instagram did not answer. try again in a minute.');
      }
      throw err;
    }
  },
});
