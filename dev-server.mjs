#!/usr/bin/env node
// Zero-dependency local server that behaves like the Vercel deploy:
//   - static files with cleanUrls (/ugc -> ugc.html, /ugc.html -> 308 /ugc) and trailingSlash:false
//   - /api/* -> api/<path>.js default export, with Vercel-style req.body / req.query / res.status().json()
// Usage: node dev-server.mjs   (PORT env, default 3000). Loads .env.local / .env if present.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
process.chdir(ROOT); // api code reads data/ from process.cwd(), like on Vercel

for (const f of ['.env.local', '.env']) {
  const p = path.join(ROOT, f);
  if (fs.existsSync(p) && typeof process.loadEnvFile === 'function') process.loadEnvFile(p);
}

const PORT = Number(process.env.PORT) || 3000;
const MAX_BODY = 10 * 1024 * 1024; // the api enforces Vercel's 4.5MB itself; this only guards the dev box

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp',
  '.avif': 'image/avif', '.ico': 'image/x-icon', '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.mp3': 'audio/mpeg', '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8', '.xml': 'application/xml', '.pdf': 'application/pdf', '.webmanifest': 'application/manifest+json',
};

// never served as static files (Vercel would not expose function sources or secrets either)
const BLOCKED = [/^\/\./, /\/\.[^/]*/, /^\/node_modules(\/|$)/, /^\/api(\/|$)/, /^\/dev-server\.mjs$/, /^\/package(-lock)?\.json$/, /^\/supabase(\/|$)/];

function vercelify(req, res, url) {
  req.query = Object.fromEntries(url.searchParams);
  req.cookies = Object.fromEntries(
    (req.headers.cookie || '').split(';').map((c) => c.trim().split('=')).filter((p) => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]),
  );
  res.status = (code) => { res.statusCode = code; return res; };
  res.json = (obj) => {
    if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(obj));
    return res;
  };
  res.send = (b) => {
    if (b !== null && typeof b === 'object' && !Buffer.isBuffer(b)) return res.json(b);
    if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', Buffer.isBuffer(b) ? 'application/octet-stream' : 'text/html; charset=utf-8');
    res.end(b);
    return res;
  };
  res.redirect = (a, b) => { const [code, loc] = typeof a === 'number' ? [a, b] : [307, a]; res.writeHead(code, { Location: loc }).end(); return res; };
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) { reject(Object.assign(new Error('too big'), { code: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function parseBody(buf, type) {
  if (!buf.length) return undefined;
  const t = (type || '').split(';')[0].trim().toLowerCase();
  if (t === 'application/json' || t.endsWith('+json')) return JSON.parse(buf.toString('utf8')); // throws -> 400
  if (t === 'application/x-www-form-urlencoded') return Object.fromEntries(new URLSearchParams(buf.toString('utf8')));
  if (t.startsWith('text/')) return buf.toString('utf8');
  return buf;
}

function sendJSON(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

async function handleApi(req, res, url) {
  const rel = url.pathname.replace(/^\/api\/?/, '').replace(/\/$/, '').replace(/\.js$/, '');
  if (!rel || !/^[a-z0-9-]+(\/[a-z0-9-]+)*$/i.test(rel) || rel.split('/').some((s) => s.startsWith('_'))) {
    return sendJSON(res, 404, { error: 'no such api route' });
  }
  // like Vercel: every /api/* is rewritten to the single router function (see vercel.json)
  const file = path.join(ROOT, 'api', 'router.js');

  try {
    const buf = ['GET', 'HEAD'].includes(req.method) ? Buffer.alloc(0) : await readBody(req);
    try {
      req.body = parseBody(buf, req.headers['content-type']);
    } catch {
      return sendJSON(res, 400, { error: 'that body is not valid JSON' });
    }
  } catch (err) {
    return sendJSON(res, err.code === 413 ? 413 : 400, { error: err.code === 413 ? 'request body too large' : 'could not read the request' });
  }

  vercelify(req, res, url);
  req.query = Object.assign({}, req.query, { route: rel });
  try {
    // re-import when the route file changes (shared _lib modules stay cached until restart)
    const mod = await import(`${pathToFileURL(file).href}?v=${fs.statSync(file).mtimeMs}`);
    if (typeof mod.default !== 'function') return sendJSON(res, 500, { error: `${rel}.js has no default export` });
    await mod.default(req, res);
    if (!res.writableEnded) res.end();
  } catch (err) {
    console.error(`[api] ${req.method} ${url.pathname}`, err);
    if (!res.headersSent) sendJSON(res, 500, { error: 'function crashed' });
    else if (!res.writableEnded) res.end();
  }
}

function serveFile(req, res, file, status = 200) {
  const stat = fs.statSync(file);
  res.writeHead(status, {
    'Content-Type': TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream',
    'Content-Length': stat.size,
    'Cache-Control': 'no-cache',
  });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };

function handleStatic(req, res, url) {
  if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405, { Allow: 'GET, HEAD' }).end(); return; }
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { res.writeHead(400).end('bad path'); return; }
  if (pathname.includes('\0')) { res.writeHead(400).end('bad path'); return; }

  // trailingSlash: false
  if (pathname.length > 1 && pathname.endsWith('/')) {
    res.writeHead(308, { Location: pathname.replace(/\/+$/, '') + url.search }).end();
    return;
  }
  // cleanUrls: /x.html and /x/index.html redirect to /x
  if (/\.html$/.test(pathname)) {
    const clean = pathname.replace(/(\/index)?\.html$/, '') || '/';
    res.writeHead(308, { Location: clean + url.search }).end();
    return;
  }
  if (BLOCKED.some((re) => re.test(pathname))) return notFound(req, res);

  const abs = path.resolve(ROOT, `.${pathname}`);
  if (abs !== ROOT && !abs.startsWith(ROOT + path.sep)) return notFound(req, res);

  for (const candidate of [abs, `${abs}.html`, path.join(abs, 'index.html')]) {
    if (isFile(candidate)) return serveFile(req, res, candidate);
  }
  notFound(req, res);
}

function notFound(req, res) {
  const page = path.join(ROOT, '404.html');
  if (isFile(page)) return serveFile(req, res, page, 404);
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('not found');
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const t0 = Date.now();
  res.on('finish', () => {
    if (url.pathname.startsWith('/api/')) console.log(`${req.method} ${url.pathname} ${res.statusCode} ${Date.now() - t0}ms`);
  });
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return handleApi(req, res, url);
  return handleStatic(req, res, url);
});

server.listen(PORT, () => {
  const db = process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY ? 'live' : 'mock';
  const claude = process.env.ANTHROPIC_API_KEY ? 'live' : 'mock';
  console.log(`town square on http://localhost:${PORT}  (db: ${db}, claude: ${claude})`);
});
