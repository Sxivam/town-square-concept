#!/usr/bin/env node
// ig-enrich: read the reels our server could not read, through a teammate's own logged-in Chrome.
//
// Instagram shows logged-out servers an empty page. A logged-in Chrome sees the caption, likes, views and
// date. This script asks the API which intake reels are unreadable (GET /api/admin/unreadable), opens each
// one in a NEW tab in that Chrome, reads the page (meta tags, embedded JSON, visible text), closes the tab,
// waits 8-15 seconds, and sends what it read to POST /api/admin/enrich.
//
// Read-only and slow on purpose. It never clicks, likes, follows, comments or sends DMs: the only things it
// does in Chrome are open a tab, load the reel's URL, read the page and close the tab. If Instagram shows a
// login wall or a challenge, it stops and says so. It never tries to get around one.
//
// Needs Node 22+ (global WebSocket and fetch; built for Node 25), no npm packages, and a Chrome with remote
// debugging on (see docs/SETUP.md, "Reading reels through our Chrome").
//
//   node tools/ig-enrich.mjs --admin-token "$ADMIN_TOKEN"                  # local dev server
//   node tools/ig-enrich.mjs --base https://<site> --admin-token "$ADMIN_TOKEN" --limit 10
//   node tools/ig-enrich.mjs --admin-token town-admin --dry-run           # read and print, send nothing
//
// Exit codes: 0 done, 1 usage or API problem, 2 Chrome not reachable, 3 stopped at a login wall or challenge.
import { parseArgs } from 'node:util';
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';

const HELP = `ig-enrich: read unreadable intake reels through your logged-in Chrome

usage: node tools/ig-enrich.mjs --admin-token <token> [--base <url>] [--limit <n>] [--dry-run] [--port <n>]

  --base         the site whose API to use (default http://localhost:3000)
  --admin-token  the ops admin token (or set ADMIN_TOKEN in the environment)
  --limit        how many reels to read this run (default 20, at most 50). keep it low.
  --dry-run      read the reels and print what was found. sends nothing to the API.
  --port         Chrome's remote debugging port (default 9222)
  --help         this text

Chrome must already be running with remote debugging on, and logged in to Instagram.
See docs/SETUP.md, "Reading reels through our Chrome".`;

const PAUSE_MIN_MS = 8000;
const PAUSE_MAX_MS = 15000;
const LOAD_TIMEOUT_MS = 30000;
const MAX_LIMIT = 50;

// ---------------- args ----------------
let args;
try {
  args = parseArgs({
    options: {
      base: { type: 'string', default: 'http://localhost:3000' },
      'admin-token': { type: 'string' },
      limit: { type: 'string', default: '20' },
      'dry-run': { type: 'boolean', default: false },
      port: { type: 'string', default: '9222' },
      help: { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
  }).values;
} catch (err) {
  console.error(`ig-enrich: ${err.message}\n\n${HELP}`);
  process.exit(1);
}
if (args.help) {
  console.log(HELP);
  process.exit(0);
}

function fail(msg, code = 1) {
  console.error(`\nig-enrich: ${msg}\n`);
  process.exit(code);
}

const DRY = args['dry-run'];
const TOKEN = args['admin-token'] || process.env.ADMIN_TOKEN || '';
const LIMIT = Number(args.limit);
const PORT = Number(args.port);
if (!TOKEN) fail('add --admin-token <token> (or set ADMIN_TOKEN). in mock mode the demo token is town-admin.');
if (!Number.isInteger(LIMIT) || LIMIT < 1) fail('--limit should be a whole number, 1 or more');
if (LIMIT > MAX_LIMIT) fail(`--limit ${LIMIT} is too many for one run. ${MAX_LIMIT} at most, and 10 to 20 is kinder to the account doing the reading.`);
if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) fail('--port should be a port number');

let BASE;
try {
  BASE = new URL(args.base);
  if (!['http:', 'https:'].includes(BASE.protocol)) throw new Error('protocol');
} catch {
  fail(`--base should be a site address like http://localhost:3000 (got "${args.base}")`);
}
BASE = BASE.origin;
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(BASE).hostname);
if (!LOCAL && !BASE.startsWith('https:')) fail('use https for a remote --base, so the admin token is not sent in the clear');

// ---------------- the site's API ----------------
async function api(pathname, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(`${BASE}${pathname}`, {
      method,
      headers: { accept: 'application/json', 'x-admin-token': TOKEN, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(90000),
    });
  } catch (err) {
    throw new Error(
      LOCAL
        ? `could not reach ${BASE}. is the dev server running? (node dev-server.mjs)`
        : `could not reach ${BASE} (${err.cause && err.cause.code ? err.cause.code : err.message})`,
    );
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    /* not JSON */
  }
  if (res.status === 401) throw new Error(`the API did not accept that admin token (${(data && data.error) || 401})`);
  if (!res.ok) throw new Error(`${method} ${pathname} said ${res.status}: ${(data && data.error) || 'no details'}`);
  return data;
}

// ---------------- finding Chrome ----------------
function chromeDirs() {
  const home = os.homedir();
  const dirs = [];
  if (process.env.CHROME_USER_DATA_DIR) dirs.push(process.env.CHROME_USER_DATA_DIR);
  if (process.platform === 'darwin') {
    for (const n of ['Google/Chrome', 'Google/Chrome Beta', 'Google/Chrome Canary', 'Chromium']) {
      dirs.push(path.join(home, 'Library', 'Application Support', n));
    }
  } else if (process.platform === 'win32') {
    const local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    dirs.push(path.join(local, 'Google', 'Chrome', 'User Data'));
  } else {
    dirs.push(path.join(home, '.config', 'google-chrome'), path.join(home, '.config', 'chromium'));
  }
  return dirs;
}

function portOpen(port) {
  return new Promise((resolve) => {
    const s = net.connect({ host: '127.0.0.1', port });
    const done = (v) => {
      s.destroy();
      resolve(v);
    };
    s.setTimeout(1500, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });
}

// -> { ws, how } or null
async function findChrome(port) {
  if (!(await portOpen(port))) return null;
  // 1. Chrome started with --remote-debugging-port: the HTTP endpoint names the browser websocket
  try {
    const r = await fetch(`http://127.0.0.1:${port}/json/version`, { signal: AbortSignal.timeout(3000) });
    if (r.ok) {
      const j = await r.json();
      if (j && typeof j.webSocketDebuggerUrl === 'string') return { ws: j.webSocketDebuggerUrl, how: `--remote-debugging-port ${port}` };
    }
  } catch {
    /* fall through */
  }
  // 2. remote debugging switched on from chrome://inspect/#remote-debugging (newer Chrome): no HTTP endpoint,
  //    Chrome writes the port and the websocket path to DevToolsActivePort in its profile folder
  for (const dir of chromeDirs()) {
    try {
      const [p, wsPath] = fs.readFileSync(path.join(dir, 'DevToolsActivePort'), 'utf8').split(/\r?\n/);
      if (Number(p) === port && /^\/devtools\/browser\/[\w-]+$/.test((wsPath || '').trim())) {
        return { ws: `ws://127.0.0.1:${port}${wsPath.trim()}`, how: `DevToolsActivePort in ${dir}` };
      }
    } catch {
      /* not this one */
    }
  }
  return 'port-open';
}

const NO_CHROME = (port) => `Chrome is not answering on 127.0.0.1:${port}, so there is nothing to read the reels with.

  1. Open the Chrome where you are logged in to Instagram.
  2. Turn on remote debugging. Either:
       - go to chrome://inspect/#remote-debugging and switch it on (newer Chrome, keeps your normal profile), or
       - quit Chrome fully (cmd+Q) and start it again from Terminal with the flag:
           open -na "Google Chrome" --args --remote-debugging-port=${port}
         (recent Chrome ignores this flag on the default profile; docs/SETUP.md explains what to do then)
  3. Run this script again.

Full steps and the risks: docs/SETUP.md, "Reading reels through our Chrome".`;

// ---------------- a tiny CDP client over the global WebSocket ----------------
class CDP {
  static connect(url, timeoutMs) {
    return new Promise((resolve, reject) => {
      let ws;
      try {
        ws = new WebSocket(url);
      } catch (err) {
        reject(err);
        return;
      }
      const t = setTimeout(() => {
        try {
          ws.close();
        } catch {
          /* ignore */
        }
        reject(new Error('timed out waiting for Chrome to accept the connection'));
      }, timeoutMs);
      ws.addEventListener('open', () => {
        clearTimeout(t);
        resolve(new CDP(ws));
      }, { once: true });
      ws.addEventListener('error', () => {
        clearTimeout(t);
        reject(new Error('Chrome refused the debugging connection'));
      }, { once: true });
    });
  }

  constructor(ws) {
    this.ws = ws;
    this.seq = 0;
    this.pending = new Map();
    this.listeners = new Set();
    this.closed = false;
    ws.addEventListener('message', (ev) => this.onMessage(ev));
    ws.addEventListener('close', () => {
      this.closed = true;
      for (const p of this.pending.values()) p.reject(new Error('Chrome closed the debugging connection'));
      this.pending.clear();
    });
  }

  onMessage(ev) {
    let m;
    try {
      m = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString('utf8'));
    } catch {
      return;
    }
    if (m.id && this.pending.has(m.id)) {
      const p = this.pending.get(m.id);
      this.pending.delete(m.id);
      clearTimeout(p.timer);
      if (m.error) p.reject(new Error(`${p.method}: ${m.error.message}`));
      else p.resolve(m.result || {});
    } else if (m.method) {
      for (const l of this.listeners) l(m);
    }
  }

  send(method, params = {}, sessionId, timeoutMs = 30000) {
    if (this.closed) return Promise.reject(new Error('Chrome closed the debugging connection'));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} timed out`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, method, timer });
      this.ws.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });
  }

  // resolves with the first matching event, or null after timeoutMs
  waitFor(pred, timeoutMs) {
    return new Promise((resolve) => {
      const l = (m) => {
        if (pred(m)) {
          clearTimeout(t);
          this.listeners.delete(l);
          resolve(m);
        }
      };
      const t = setTimeout(() => {
        this.listeners.delete(l);
        resolve(null);
      }, timeoutMs);
      this.listeners.add(l);
    });
  }

  close() {
    try {
      this.ws.close();
    } catch {
      /* ignore */
    }
  }
}

// ---------------- what runs inside the reel tab (read-only) ----------------
// Serialised with toString(), so it must not use anything from this file.
function READ_PAGE(code) {
  const out = { href: location.href, wall: null, notFound: false, found: false, data: {}, from: [] };
  const path = location.pathname;
  const head = ((document.body && document.body.innerText) || '').slice(0, 4000);
  if (/\/accounts\/login/.test(path)) out.wall = 'login';
  else if (/\/(challenge|checkpoint)\b/.test(path) || /\/accounts\/(suspended|disabled)/.test(path)) out.wall = 'challenge';
  else if (document.querySelector('input[name="password"]')) out.wall = 'login';
  else if (/please wait a few minutes before you try again|we restrict certain activity|suspicious activity|confirm it.?s you|help us confirm/i.test(head)) out.wall = 'challenge';
  if (out.wall) return out;
  if (/sorry, this page isn.?t available|the link you followed may be broken/i.test(head)) {
    out.notFound = true;
    return out;
  }

  const count = (v) => {
    if (typeof v === 'number') return Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
    const m = String(v || '').replace(/,/g, '').trim().match(/^([\d.]+)\s*([KkMm]?)$/);
    if (!m) return null;
    const n = parseFloat(m[1]) * ({ k: 1e3, m: 1e6 }[m[2].toLowerCase()] || 1);
    return Number.isFinite(n) ? Math.round(n) : null;
  };
  const day = (v) => {
    const t = typeof v === 'number' ? v * 1000 : Date.parse(v);
    return Number.isFinite(t) && t > 0 ? new Date(t).toISOString().slice(0, 10) : null;
  };
  const d = out.data;
  const put = (k, v, from) => {
    if (v == null || v === '' || d[k] != null) return;
    d[k] = v;
    if (!out.from.includes(from)) out.from.push(from);
  };

  // 1. embedded JSON: the media object whose code is this reel
  let media = null;
  for (const s of document.querySelectorAll('script[type="application/json"]')) {
    const t = s.textContent || '';
    if (!t.includes(code)) continue;
    let root;
    try {
      root = JSON.parse(t);
    } catch {
      continue;
    }
    const stack = [root];
    let steps = 0;
    while (stack.length && steps++ < 400000) {
      const o = stack.pop();
      if (!o || typeof o !== 'object') continue;
      if (!Array.isArray(o) && (o.code === code || o.shortcode === code) &&
        ('like_count' in o || 'taken_at' in o || 'caption' in o || 'play_count' in o || 'edge_media_preview_like' in o || 'taken_at_timestamp' in o)) {
        media = o;
        break;
      }
      for (const k in o) if (o[k] && typeof o[k] === 'object') stack.push(o[k]);
    }
    if (media) break;
  }
  if (media) {
    const cap = (media.caption && media.caption.text) ||
      (media.edge_media_to_caption && media.edge_media_to_caption.edges && media.edge_media_to_caption.edges[0] && media.edge_media_to_caption.edges[0].node.text);
    put('caption', cap, 'json');
    put('likes', count(media.like_count ?? (media.edge_media_preview_like || {}).count ?? (media.edge_liked_by || {}).count), 'json');
    put('comments', count(media.comment_count ?? (media.edge_media_to_comment || {}).count), 'json');
    put('views', count(media.play_count ?? media.ig_play_count ?? media.view_count ?? media.video_view_count ?? media.video_play_count), 'json');
    put('posted_at', day(media.taken_at ?? media.taken_at_timestamp), 'json');
    put('author', (media.user && media.user.username) || (media.owner && media.owner.username), 'json');
  }

  // 2. meta tags. og:description reads `1,234 likes, 56 comments - handle on March 3, 2025: "caption"`
  const meta = (k) => {
    const el = document.querySelector(`meta[property="${k}"],meta[name="${k}"]`);
    return el ? el.getAttribute('content') : null;
  };
  const og = meta('og:description') || meta('description');
  const m = og && og.match(/^([\d.,]+[KkMm]?)\s+likes?,\s*([\d.,]+[KkMm]?)\s+comments?\s*[-–]\s*([A-Za-z0-9._]+)\s+on\s+([A-Za-z]+ \d{1,2}, \d{4})\s*:\s*([\s\S]*)$/);
  if (m) {
    // a logged-in page's og:description says "0 likes, 0 comments" even on posts with likes
    // (seen 7 Dec 2026), so a zero from the meta tag means "unknown", not zero
    if (count(m[1])) put('likes', count(m[1]), 'meta');
    if (count(m[2])) put('comments', count(m[2]), 'meta');
    put('author', m[3], 'meta');
    put('posted_at', day(`${m[4]} UTC`), 'meta');
    put('caption', m[5].trim().replace(/^["“]/, '').replace(/["”]\.?$/, '').trim(), 'meta');
  }

  // 3. the visible page
  const main = document.querySelector('main') || document.body;
  if (main) {
    const time = main.querySelector('time[datetime]');
    if (time) put('posted_at', day(time.getAttribute('datetime')), 'page');
    const h1 = main.querySelector('h1');
    if (h1 && h1.innerText.trim()) put('caption', h1.innerText.trim(), 'page');
    const txt = (main.innerText || '').slice(0, 20000);
    const likes = txt.match(/(?:^|\n)\s*([\d.,]+[KkMm]?)\s+likes?\s*(?:\n|$)/);
    if (likes) put('likes', count(likes[1]), 'page');
    const views = txt.match(/(?:^|\n)\s*([\d.,]+[KkMm]?)\s+(?:views|plays)\s*(?:\n|$)/);
    if (views) put('views', count(views[1]), 'page');
  }

  if (typeof d.caption === 'string') d.caption = d.caption.slice(0, 2200);
  out.found = ['caption', 'likes', 'comments', 'views', 'posted_at'].some((k) => d[k] != null);
  return out;
}

const sleep = (ms, signal) =>
  new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    if (signal) signal.addEventListener('abort', () => {
      clearTimeout(t);
      resolve();
    }, { once: true });
  });

let openTab = null; // closed on ctrl+c too

async function readReel(cdp, reel) {
  const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
  openTab = targetId;
  try {
    const { sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    await cdp.send('Page.enable', {}, sessionId);
    const loaded = cdp.waitFor((e) => e.sessionId === sessionId && e.method === 'Page.loadEventFired', LOAD_TIMEOUT_MS);
    const nav = await cdp.send('Page.navigate', { url: reel.url }, sessionId);
    if (nav.errorText) return { error: `Chrome could not open it (${nav.errorText})` };
    await loaded;
    // Instagram fills the page in after load: look a few times, then give up on this reel
    let r = null;
    for (let i = 0; i < 6; i++) {
      await sleep(i === 0 ? 3500 : 1500);
      const ev = await cdp.send(
        'Runtime.evaluate',
        { expression: `(${READ_PAGE.toString()})(${JSON.stringify(reel.shortcode)})`, returnByValue: true },
        sessionId,
      );
      if (ev.exceptionDetails) return { error: 'the page script failed to read it' };
      r = ev.result && ev.result.value;
      if (!r || r.wall || r.notFound) break;
      if (r.found && r.data.caption != null && (r.data.likes != null || r.data.views != null)) break;
    }
    return r || { error: 'the page came back empty' };
  } finally {
    await cdp.send('Target.closeTarget', { targetId }).catch(() => {});
    openTab = null;
  }
}

// ---------------- main ----------------
async function main() {
  const chrome = await findChrome(PORT);
  if (!chrome) fail(NO_CHROME(PORT), 2);
  if (chrome === 'port-open') {
    fail(`something is listening on 127.0.0.1:${PORT}, but it does not look like Chrome's debugging endpoint
(no /json/version and no DevToolsActivePort file for that port). if Chrome uses a custom profile folder,
set CHROME_USER_DATA_DIR to it. see docs/SETUP.md, "Reading reels through our Chrome".`, 2);
  }

  let list;
  try {
    list = await api('/api/admin/unreadable');
  } catch (err) {
    fail(err.message);
  }
  if (!Array.isArray(list)) fail('the API sent back something that is not a list of reels');
  const reels = list.filter((r) => r && /^[A-Za-z0-9_-]{5,40}$/.test(String(r.shortcode || ''))).slice(0, LIMIT)
    .map((r) => ({ ...r, url: `https://www.instagram.com/reel/${r.shortcode}/` })); // never open any other address
  if (!reels.length) {
    console.log('nothing to read: every intake reel is readable.');
    return 0;
  }
  console.log(`${list.length} unreadable reel${list.length === 1 ? '' : 's'}; reading ${reels.length} through Chrome (${chrome.how}).`);
  console.log(DRY ? 'dry run: nothing will be sent to the API.' : `results go to ${BASE}/api/admin/enrich after each creator.`);
  console.log('if Chrome asks whether to allow remote debugging, click Allow in Chrome.');

  let cdp;
  try {
    cdp = await CDP.connect(chrome.ws, 60000);
  } catch (err) {
    fail(`${err.message}. is remote debugging still on, and did you allow the connection in Chrome?`, 2);
  }

  const stop = new AbortController();
  let interrupted = false;
  process.on('SIGINT', () => {
    if (interrupted) process.exit(130);
    interrupted = true;
    console.log('\nstopping after this reel (ctrl+c again to quit now).');
    stop.abort();
    if (openTab) cdp.send('Target.closeTarget', { targetId: openTab }).catch(() => {});
  });

  const sent = { updated: 0, creators_reprofiled: 0 };
  let pending = [];
  let read = 0;
  let exitCode = 0;
  const flush = async () => {
    if (!pending.length) return;
    const items = pending;
    pending = [];
    if (DRY) {
      console.log(`  would send ${items.length} item${items.length === 1 ? '' : 's'}:\n${JSON.stringify({ items }, null, 2).replace(/^/gm, '    ')}`);
      return;
    }
    try {
      const r = await api('/api/admin/enrich', { method: 'POST', body: { items } });
      sent.updated += r.updated || 0;
      sent.creators_reprofiled += r.creators_reprofiled || 0;
      console.log(`  saved: ${r.updated} row${r.updated === 1 ? '' : 's'} updated, ${r.creators_reprofiled} profile${r.creators_reprofiled === 1 ? '' : 's'} re-run${r.not_found && r.not_found.length ? `, not found: ${r.not_found.join(', ')}` : ''}`);
      if (r.reprofile_errors) for (const e of r.reprofile_errors) console.log(`  profile not re-run for ${e.creator_id}: ${e.error}`);
    } catch (err) {
      console.error(`  could not save (${err.message}). what was read:\n${JSON.stringify({ items }, null, 2)}`);
      exitCode = 1;
    }
  };

  try {
    for (let i = 0; i < reels.length; i++) {
      if (stop.signal.aborted) break;
      const reel = reels[i];
      process.stdout.write(`[${i + 1}/${reels.length}] ${reel.handle ? `@${reel.handle} ` : ''}${reel.url} ... `);
      let r;
      try {
        r = await readReel(cdp, reel);
      } catch (err) {
        r = { error: err.message };
      }
      if (r.wall) {
        console.log(r.wall === 'login' ? 'login wall.' : 'challenge page.');
        console.error(
          r.wall === 'login'
            ? '\nInstagram is asking this Chrome to log in. Log in to Instagram in this Chrome by hand, then run the script again.\nStopping here. Nothing was done to get around it.'
            : '\nInstagram showed a challenge or a "try again later" page. Stop reading for today: finish the check in Chrome by hand if it asks,\nand give the account a long break before the next run (and use a lower --limit). Stopping here.',
        );
        exitCode = 3;
        break;
      }
      if (r.notFound) console.log('not available (deleted, private, or the link is wrong). skipped.');
      else if (r.error) console.log(`skipped: ${r.error}`);
      else if (!r.found) console.log('opened, but found nothing to read. skipped.');
      else {
        read++;
        const d = r.data;
        const bits = [d.likes != null && `${d.likes} likes`, d.views != null && `${d.views} views`, d.comments != null && `${d.comments} comments`, d.posted_at, d.author && `@${d.author}`, d.caption && `"${d.caption.slice(0, 40).replace(/\s+/g, ' ')}${d.caption.length > 40 ? '…' : ''}"`].filter(Boolean);
        console.log(`read (${r.from.join(', ')}): ${bits.join(', ')}`);
        pending.push({
          shortcode: reel.shortcode,
          ...Object.fromEntries(Object.entries(d).filter(([, v]) => v != null)),
          notes: `read in the team's logged-in chrome on ${new Date().toISOString().slice(0, 10)}.`,
        });
      }
      const last = i === reels.length - 1;
      if (last || reels[i + 1].creator_id !== reel.creator_id || pending.length >= 25) await flush();
      if (!last && !stop.signal.aborted) await sleep(PAUSE_MIN_MS + Math.random() * (PAUSE_MAX_MS - PAUSE_MIN_MS), stop.signal);
    }
  } finally {
    await flush();
    cdp.close();
  }

  console.log(`\ndone: read ${read} of ${reels.length}.${DRY ? ' dry run, nothing sent.' : ` ${sent.updated} rows updated, ${sent.creators_reprofiled} profiles re-run.`}`);
  return exitCode;
}

main().then(
  (code) => process.exit(code || 0),
  (err) => fail(err && err.message ? err.message : String(err)),
);
