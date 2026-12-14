// Creator tokens (random, only a sha256 hash is stored) and the admin token check.
import crypto from 'node:crypto';
import { HttpError } from './http.js';
import { dbMode } from './config.js';

export const newToken = () => crypto.randomBytes(24).toString('base64url');
export const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

function header(req, name) {
  const v = req.headers[name];
  return Array.isArray(v) ? v[0] : v;
}

export async function requireCreator(req, db) {
  const token = header(req, 'x-creator-token');
  if (!token || typeof token !== 'string' || token.length < 20 || token.length > 200) {
    throw new HttpError(401, 'sign in first: this needs your creator token.');
  }
  const creator = await db.findOne('creators', 'token_hash', hashToken(token));
  if (!creator) throw new HttpError(401, 'that creator token is not valid any more. join again from /join.');
  return creator;
}

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export function requireAdmin(req) {
  // mock mode falls back to "town-admin" so the demo works; live mode must set ADMIN_TOKEN
  const expected = process.env.ADMIN_TOKEN || (dbMode() === 'mock' ? 'town-admin' : null);
  if (!expected) throw new HttpError(503, 'admin is switched off: set ADMIN_TOKEN on the server.');
  const got = header(req, 'x-admin-token');
  if (!got || !safeEqual(got, expected)) throw new HttpError(401, 'admin token missing or wrong.');
  return true;
}

// what the browser may see about a creator
export function publicCreator(c) {
  if (!c) return null;
  const { token_hash, ...rest } = c;
  return rest;
}
