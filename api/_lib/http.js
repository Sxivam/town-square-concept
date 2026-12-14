// Small HTTP helpers shared by every /api route.
// Works on Vercel Node functions (req.body parsed, res.status().json()) and in dev-server.mjs, which mimics them.

export class HttpError extends Error {
  constructor(status, message, extra) {
    super(message);
    this.status = status;
    this.extra = extra || null;
  }
}

export const bad = (msg) => new HttpError(400, msg);

// 4.5 MB: Vercel's request body limit for functions. We enforce it ourselves too so dev matches prod.
export const MAX_BODY_BYTES = Math.floor(4.5 * 1024 * 1024);

export function send(res, status, obj) {
  if (res.headersSent || res.writableEnded) return;
  res.setHeader('Cache-Control', 'no-store');
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    res.status(status).json(obj);
  } else {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify(obj));
  }
}

// route({ GET: fn, POST: fn }) -> Vercel handler. fn(req, res) returns the JSON body (status 200),
// or throws HttpError for a clean 4xx/5xx {error}.
export function route(methods) {
  return async function handler(req, res) {
    const fn = methods[req.method];
    if (!fn) {
      res.setHeader('Allow', Object.keys(methods).join(', '));
      return send(res, 405, { error: `use ${Object.keys(methods).join(' or ')} here` });
    }
    try {
      const out = await fn(req, res);
      if (out !== undefined) send(res, out.__status || 200, stripStatus(out));
    } catch (err) {
      if (err instanceof HttpError) {
        return send(res, err.status, { error: err.message, ...(err.extra || {}) });
      }
      console.error('[api]', req.method, req.url, err);
      send(res, 500, { error: 'something broke on our side. try again in a minute.' });
    }
  };
}

function stripStatus(out) {
  if (out && typeof out === 'object' && '__status' in out) {
    const { __status, ...rest } = out;
    return rest;
  }
  return out;
}

// 302 for browser-navigation routes (Instagram connect). no-referrer so query strings never travel on.
export function redirect(res, location, { cookies = [] } = {}) {
  if (res.headersSent || res.writableEnded) return;
  res.statusCode = 302;
  res.setHeader('Location', location);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (cookies.length) res.setHeader('Set-Cookie', cookies);
  res.end();
}

export function isHttps(req) {
  const p = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  return p === 'https' || !!(req.socket && req.socket.encrypted);
}

export function readCookie(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return null;
}

export function created(obj) {
  return { __status: 201, ...obj };
}

// Read the JSON body. Vercel already parsed it when content-type is application/json;
// a string body (e.g. text/plain from sendBeacon) is parsed here.
export function body(req) {
  let b;
  try {
    b = req.body;
  } catch {
    throw bad('that body is not valid JSON');
  }
  if (b === undefined || b === null || b === '') return {};
  if (Buffer.isBuffer(b)) b = b.toString('utf8');
  if (typeof b === 'string') {
    try {
      b = JSON.parse(b);
    } catch {
      throw bad('that body is not valid JSON');
    }
  }
  if (typeof b !== 'object' || Array.isArray(b)) throw bad('send a JSON object');
  return b;
}

export function assertBodySize(req, max = MAX_BODY_BYTES) {
  const len = Number(req.headers['content-length'] || 0);
  if (len > max) throw new HttpError(413, `that upload is too big (${mb(len)}). keep it under ${mb(max)}: fewer or smaller frames.`);
}

export const mb = (n) => `${(n / 1024 / 1024).toFixed(1)}MB`;

// ---- tiny validators ----
export function str(v, name, { max = 500, required = false, min = 0 } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) throw bad(`${name} is missing`);
    return null;
  }
  if (typeof v !== 'string' && typeof v !== 'number') throw bad(`${name} should be text`);
  const s = String(v).replace(/\u0000/g, '').trim();
  if (required && !s) throw bad(`${name} is missing`);
  if (s.length < min) throw bad(`${name} is too short`);
  if (s.length > max) throw bad(`${name} is too long (max ${max} characters)`);
  return s || null;
}

export function num(v, name, { min = -Infinity, max = Infinity, required = false } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) throw bad(`${name} is missing`);
    return null;
  }
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n)) throw bad(`${name} should be a number`);
  if (n < min || n > max) throw bad(`${name} should be between ${min} and ${max}`);
  return n;
}

export function oneOf(v, name, allowed, { required = true } = {}) {
  if (v === undefined || v === null || v === '') {
    if (required) throw bad(`${name} is missing`);
    return null;
  }
  if (!allowed.includes(v)) throw bad(`${name} should be one of: ${allowed.join(', ')}`);
  return v;
}

export function uuid(v, name) {
  if (typeof v !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) {
    throw bad(`${name} should be an id`);
  }
  return v.toLowerCase();
}

export function normHandle(v) {
  if (v === undefined || v === null) return null;
  let s = String(v).trim();
  if (/^(https?:\/\/)?(www\.|m\.)?[a-z0-9-]+\.[a-z.]+\//i.test(s)) {
    // a profile URL: keep the last path segment (instagram.com/name, tiktok.com/@name, linkedin.com/in/name)
    const parts = s.replace(/[?#].*$/, '').split('/').filter(Boolean);
    s = parts[parts.length - 1] || '';
  }
  s = s.replace(/^@+/, '').toLowerCase();
  return s || null;
}
