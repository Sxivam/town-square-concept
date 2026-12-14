// One Vercel function for every /api/* route (vercel.json rewrites /api/:path* here).
// Why: separate functions each get their own memory and /tmp, so demo (mock) data written by
// one route would be invisible to the next. One function keeps the demo coherent; live mode is
// unaffected because state lives in Supabase.
import config from './_routes/config.js';
import creators from './_routes/creators.js';
import me from './_routes/me.js';
import intake from './_routes/intake.js';
import uploadUrl from './_routes/upload-url.js';
import check from './_routes/check.js';
import posts from './_routes/posts.js';
import review from './_routes/admin/review.js';
import metrics from './_routes/admin/metrics.js';
import queue from './_routes/admin/queue.js';
import igStart from './_routes/ig/start.js';
import igCallback from './_routes/ig/callback.js';
import igReels from './_routes/ig/reels.js';
import igDisconnect from './_routes/ig/disconnect.js';
import enrich from './_routes/admin/enrich.js';
import unreadable from './_routes/admin/unreadable.js';

const ROUTES = {
  config, creators, me, intake, 'upload-url': uploadUrl, check, posts,
  'admin/review': review, 'admin/metrics': metrics, 'admin/queue': queue,
  'ig/start': igStart, 'ig/callback': igCallback, 'ig/reels': igReels, 'ig/disconnect': igDisconnect,
};
// reading reels through the team's logged-in Chrome (docs/SETUP.md, "Reading reels through our Chrome")
ROUTES['admin/enrich'] = enrich;
ROUTES['admin/unreadable'] = unreadable;

export function resolve(req) {
  let r = req.query && req.query.route;
  if (Array.isArray(r)) r = r.join('/');
  if (!r) r = String(req.url || '').split('?')[0].replace(/^\/api\/?/, '');
  return String(r).replace(/^\/+|\/+$/g, '').replace(/\.js$/, '');
}

export default async function handler(req, res) {
  const fn = ROUTES[resolve(req)];
  if (!fn) return res.status(404).json({ error: 'no such api route' });
  return fn(req, res);
}

export const config_ = { routes: Object.keys(ROUTES) };
