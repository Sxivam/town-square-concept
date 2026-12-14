// GET /api/ig/callback?code&state   (Facebook redirects the browser here; IG_REDIRECT_URI must point at this route)
//   verify state + cookie nonce -> code -> short-lived Facebook user token -> ~60-day token -> granted permissions
//   -> /me/accounts: the Instagram professional account linked to one of the person's Pages (the one matching the
//      creator's handle, else the first) -> store the token encrypted in ig_accounts with ig_user_id, page_id, expires_at
//   -> sync the last 25 media (+ reel insights) into intake_reels (source 'ig_api')
//   -> 302 /operator?ig=connected   or   /operator?ig=error&why=<denied|expired|bad_state|signin|exchange|permissions|
//      no_ig_business_account|sync|server|off>
import { route, redirect, isHttps, readCookie } from '../../_lib/http.js';
import { getDb } from '../../_lib/db.js';
import {
  igMode, readState, exchangeCode, longLivedToken, fetchGrantedPermissions, fetchPages, pickIgAccount, mockAccount,
  IG_PERMISSIONS, STATE_COOKIE,
} from '../../_lib/igapi.js';
import { saveAccount, syncReels } from '../../_lib/igstore.js';
import { back } from './start.js';

const CODE = /^[A-Za-z0-9_.\-#]{4,1024}$/;
// without these we cannot find or read the Instagram account (Meta lists pages_read_engagement as required for IG media reads)
const NEEDED = ['instagram_basic', 'pages_show_list', 'pages_read_engagement'];

export default route({
  GET: async (req, res) => {
    const t0 = Date.now();
    const clear = `${STATE_COOKIE}=; Path=/api/ig; Max-Age=0; HttpOnly; SameSite=Lax${isHttps(req) ? '; Secure' : ''}`;
    const out = (status, why) => redirect(res, back(status, why), { cookies: [clear] });
    const q = req.query || {};
    try {
      const mode = igMode();
      if (mode === 'off') return out('error', 'off');
      if (q.error) return out('error', q.error === 'access_denied' ? 'denied' : 'exchange'); // cancelled in the Facebook dialog
      // Facebook Login for Business can also come back with only error_code/error_message (bad config, app not live for this person)
      if (q.error_code && !q.code) {
        console.warn('[ig/callback] facebook error_code:', String(q.error_code).slice(0, 20));
        return out('error', 'exchange');
      }

      let st;
      try {
        st = readState(q.state);
      } catch (e) {
        return out('error', e.why === 'expired' ? 'expired' : 'bad_state');
      }
      const nonce = readCookie(req, STATE_COOKIE);
      if (!nonce || nonce !== st.nonce) return out('error', 'bad_state'); // started in another browser, or replayed

      const code = typeof q.code === 'string' ? q.code.replace(/#_=?_?$/, '') : '';
      if (!CODE.test(code)) return out('error', 'exchange');
      if (mode === 'mock' && !code.startsWith('mock_')) return out('error', 'exchange');

      const db = await getDb();
      const creator = await db.get('creators', st.creatorId);
      if (!creator) return out('error', 'signin');

      // ---- token + Instagram account ----
      let token, expires_at, permissions, profile;
      if (mode === 'mock') {
        token = `mock-${code}`;
        expires_at = new Date(Date.now() + 60 * 86400000).toISOString();
        permissions = IG_PERMISSIONS.slice();
        profile = { ...mockAccount(creator), page_id: null, page_name: null, picked_by: 'handle', ig_count: 1 };
      } else {
        let pages;
        try {
          const short = await exchangeCode(code);
          ({ token, expires_at } = await longLivedToken(short.token));
          try {
            permissions = await fetchGrantedPermissions(token);
          } catch (err) {
            console.warn('[ig/callback] permissions check failed:', err && err.status, err && err.code);
            permissions = IG_PERMISSIONS.slice(); // the configuration asked for these; Graph calls below will tell us if not
          }
          if (NEEDED.some((p) => !permissions.includes(p))) return out('error', 'permissions');
          pages = await fetchPages(token);
        } catch (err) {
          console.warn('[ig/callback] exchange failed:', err && err.status, err && err.code, err && err.message);
          return out('error', 'exchange');
        }
        const pick = pickIgAccount(pages, creator.handle);
        if (!pick) return out('error', 'no_ig_business_account');
        profile = { ...pick, account_type: 'PROFESSIONAL' }; // instagram_business_account is always a business or creator account
        console.info('[ig/callback] picked', pick.picked_by, 'of', pick.ig_count, 'instagram account(s)');
      }

      const account = await saveAccount(db, creator, { ...profile, token, expires_at, permissions, mock: mode === 'mock' });

      // ---- first sync. A failure here keeps the connection; the room can sync again ----
      try {
        await syncReels(db, creator, account, { token, deadline: t0 + 40_000 });
      } catch (err) {
        console.warn('[ig/callback] sync failed:', err && err.status, err && err.code, err && err.message);
        return out('error', 'sync');
      }
      return out('connected');
    } catch (err) {
      console.error('[ig/callback]', err && err.message);
      return out('error', 'server');
    }
  },
});
