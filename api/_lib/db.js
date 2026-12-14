// One tiny table API, two adapters:
//   live : Supabase (service role key, server only). Used when SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are set.
//   mock : in memory, mirrored to /tmp/ts-ugc-mock.json (MOCK_DB_PATH). Demo only: on Vercel each instance has its own /tmp.
//
// Adapter surface (all async):
//   insert(table,row) insertMany(table,rows) update(table,id,patch) get(table,id) findOne(table,col,val)
//   list(table,{eq,in,order,asc,limit}) count(table,{eq}) removeWhere(table,{eq}) signedUploadUrl(path)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { HttpError } from './http.js';
import { dbMode } from './config.js';

export const TABLES = ['creators', 'intake_reels', 'intake_profiles', 'submissions', 'checks', 'posts', 'reviews', 'ig_accounts'];
export const BUCKET = 'ugc-videos';
const UNIQUE = { creators: ['handle', 'token_hash'], posts: ['url'], ig_accounts: ['creator_id'] };
const TOUCH_UPDATED = new Set(['creators', 'submissions', 'posts', 'ig_accounts']);

let cached = null;
let cachedKey = null;

export async function getDb() {
  const mode = dbMode();
  const key = mode === 'live' ? `live:${process.env.SUPABASE_URL}` : `mock:${mockPath()}`;
  if (cached && cachedKey === key) return cached;
  cached = mode === 'live' ? await liveAdapter() : mockAdapter();
  cachedKey = key;
  return cached;
}

// ---------------- live (Supabase) ----------------
async function liveAdapter() {
  const { createClient } = await import('@supabase/supabase-js');
  const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });

  const fail = (table, error) => {
    if (error && error.code === '23505') throw new HttpError(409, conflictMessage(table, error.message));
    console.error(`[db:${table}]`, error);
    throw new HttpError(500, 'the database said no. try again in a minute.');
  };

  const applyFilters = (q, { eq, in: inn } = {}) => {
    for (const [k, v] of Object.entries(eq || {})) q = v === null ? q.is(k, null) : q.eq(k, v);
    for (const [k, v] of Object.entries(inn || {})) q = q.in(k, v.length ? v : ['00000000-0000-0000-0000-000000000000']);
    return q;
  };

  return {
    mode: 'live',
    async insert(table, row) {
      const { data, error } = await sb.from(table).insert(row).select().single();
      if (error) fail(table, error);
      return data;
    },
    async insertMany(table, rows) {
      if (!rows.length) return [];
      const { data, error } = await sb.from(table).insert(rows).select();
      if (error) fail(table, error);
      return data;
    },
    async update(table, id, patch) {
      const p = TOUCH_UPDATED.has(table) ? { ...patch, updated_at: new Date().toISOString() } : patch;
      const { data, error } = await sb.from(table).update(p).eq('id', id).select().maybeSingle();
      if (error) fail(table, error);
      return data;
    },
    async get(table, id) {
      const { data, error } = await sb.from(table).select('*').eq('id', id).maybeSingle();
      if (error) fail(table, error);
      return data;
    },
    async findOne(table, col, val) {
      const { data, error } = await sb.from(table).select('*').eq(col, val).limit(1).maybeSingle();
      if (error) fail(table, error);
      return data;
    },
    async list(table, opts = {}) {
      let q = applyFilters(sb.from(table).select('*'), opts);
      q = q.order(opts.order || 'created_at', { ascending: !!opts.asc }).limit(opts.limit || 500);
      const { data, error } = await q;
      if (error) fail(table, error);
      return data || [];
    },
    async count(table, opts = {}) {
      const { count, error } = await applyFilters(sb.from(table).select('id', { count: 'exact', head: true }), opts);
      if (error) fail(table, error);
      return count || 0;
    },
    // delete rows matching every eq filter; refuses to run without one (never a whole-table delete)
    async removeWhere(table, opts = {}) {
      if (!opts.eq || !Object.keys(opts.eq).length) throw new Error('removeWhere needs an eq filter');
      const { error } = await applyFilters(sb.from(table).delete(), { eq: opts.eq });
      if (error) fail(table, error);
      return true;
    },
    async signedUploadUrl(objectPath) {
      const { data, error } = await sb.storage.from(BUCKET).createSignedUploadUrl(objectPath);
      if (error) {
        console.error('[storage]', error);
        throw new HttpError(502, 'could not get an upload link from storage. try again.');
      }
      return { signed_url: data.signedUrl, token: data.token };
    },
  };
}

// ---------------- mock (memory + /tmp JSON) ----------------
function mockPath() {
  return process.env.MOCK_DB_PATH || '/tmp/ts-ugc-mock.json';
}

function mockAdapter() {
  const file = mockPath();
  let state = Object.fromEntries(TABLES.map((t) => [t, []]));
  try {
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    for (const t of TABLES) if (Array.isArray(saved[t])) state[t] = saved[t];
  } catch {
    /* fresh demo database */
  }

  const save = () => {
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(state));
      fs.renameSync(tmp, file);
    } catch (err) {
      console.warn('[db:mock] could not write', file, err.message); // memory still works
    }
  };
  const clone = (x) => (x == null ? x : structuredClone(x));
  const matches = (row, { eq, in: inn } = {}) =>
    Object.entries(eq || {}).every(([k, v]) => (row[k] ?? null) === v) &&
    Object.entries(inn || {}).every(([k, v]) => v.includes(row[k]));
  const checkUnique = (table, row, selfId) => {
    for (const col of UNIQUE[table] || []) {
      if (row[col] == null) continue;
      if (state[table].some((r) => r.id !== selfId && r[col] === row[col])) {
        throw new HttpError(409, conflictMessage(table, col));
      }
    }
  };
  const make = (table, row) => {
    const now = new Date().toISOString();
    const r = { id: crypto.randomUUID(), created_at: now, ...(TOUCH_UPDATED.has(table) ? { updated_at: now } : {}), ...clone(row) };
    checkUnique(table, r);
    return r;
  };

  return {
    mode: 'mock',
    async insert(table, row) {
      const r = make(table, row);
      state[table].push(r);
      save();
      return clone(r);
    },
    async insertMany(table, rows) {
      const made = [];
      for (const row of rows) {
        const r = make(table, row);
        state[table].push(r);
        made.push(r);
      }
      save();
      return clone(made);
    },
    async update(table, id, patch) {
      const r = state[table].find((x) => x.id === id);
      if (!r) return null;
      const next = { ...r, ...clone(patch), ...(TOUCH_UPDATED.has(table) ? { updated_at: new Date().toISOString() } : {}) };
      checkUnique(table, next, id);
      Object.assign(r, next);
      save();
      return clone(r);
    },
    async get(table, id) {
      return clone(state[table].find((x) => x.id === id) || null);
    },
    async findOne(table, col, val) {
      return clone(state[table].find((x) => x[col] === val) || null);
    },
    async list(table, opts = {}) {
      const key = opts.order || 'created_at';
      const dir = opts.asc ? 1 : -1;
      return clone(
        state[table]
          .filter((r) => matches(r, opts))
          .sort((a, b) => (a[key] > b[key] ? dir : a[key] < b[key] ? -dir : 0))
          .slice(0, opts.limit || 500),
      );
    },
    async count(table, opts = {}) {
      return state[table].filter((r) => matches(r, opts)).length;
    },
    async removeWhere(table, opts = {}) {
      if (!opts.eq || !Object.keys(opts.eq).length) throw new Error('removeWhere needs an eq filter');
      state[table] = state[table].filter((r) => !matches(r, { eq: opts.eq }));
      save();
      return true;
    },
    async signedUploadUrl() {
      return { signed_url: null, token: null };
    },
  };
}

function conflictMessage(table, detail) {
  const d = String(detail || '');
  if (table === 'creators' && d.includes('handle')) return 'that handle already has a room. sign in from the device you joined on, or ask us to reset it.';
  if (table === 'posts' && d.includes('url')) return 'that post link is already in. one link per post.';
  return 'that already exists.';
}

// ---------------- shared reads ----------------

// a submission with its latest check, latest review and posts
export async function submissionsWithChecks(db, opts = {}) {
  const subs = await db.list('submissions', opts);
  if (!subs.length) return [];
  const ids = subs.map((s) => s.id);
  // small sets filter in the query; big ones (admin queue) read the newest rows and filter here,
  // so the PostgREST URL never carries hundreds of ids
  const filter = ids.length <= 80 ? { in: { submission_id: ids }, limit: 2000 } : { limit: 5000 };
  const [checks, reviews, posts] = await Promise.all([
    db.list('checks', filter),
    db.list('reviews', filter),
    db.list('posts', filter),
  ]);
  const latest = (rows, id) => rows.find((r) => r.submission_id === id) || null; // lists are newest first
  return subs.map((s) => ({
    ...s,
    check: latest(checks, s.id),
    review: latest(reviews, s.id),
    posts: posts.filter((p) => p.submission_id === s.id),
  }));
}

export async function latestIntake(db, creatorId) {
  const [profile] = await db.list('intake_profiles', { eq: { creator_id: creatorId }, limit: 1 });
  if (!profile) return null;
  const reels = await db.list('intake_reels', { eq: { batch_id: profile.batch_id }, order: 'position', asc: true, limit: 10 });
  return { reels, profile };
}
