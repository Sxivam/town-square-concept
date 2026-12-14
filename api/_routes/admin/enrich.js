// POST /api/admin/enrich (x-admin-token)
//   {items:[{shortcode, caption?, likes?, comments?, views?, posted_at?, author?, notes?}]}  (1..50 items)
//   -> {updated, creators_reprofiled, not_found[], reprofile_errors?[], mock?}
//
// For reels our server could not read (Instagram shows logged-out servers an empty page). A teammate reads
// them in a logged-in browser, by hand in /admin or with tools/ig-enrich.mjs, and sends the numbers here.
// Every intake_reels row with that shortcode (except official-API 'ig_api' rows) is filled in (ok true, source 'chrome'), then the Haiku intake
// profile is re-run for each creator whose LATEST intake batch changed, using the now-filled reels.
// Older batches are updated but not re-profiled: a new profile on an old batch would replace the newer one.
import { route, body, bad, str, num, normHandle, HttpError } from '../../_lib/http.js';
import { getDb } from '../../_lib/db.js';
import { requireAdmin } from '../../_lib/auth.js';
import { readBrief } from '../../_lib/config.js';
import { profileIntake } from '../../_lib/claude.js';

const CODE = /^[A-Za-z0-9_-]{5,40}$/;
const MAX_ITEMS = 50;
const MAX_REPROFILE = 8; // each is one Haiku call, run in parallel inside the 60s function budget
const MAX_CAPTION = 2200; // Instagram's own caption limit

// live databases made before intake_reels had `source` / `author` columns: fall back to the base columns once
let extraColumns = true;

function postedAt(v, i) {
  const s = str(v, `items[${i}].posted_at`, { max: 40 });
  if (!s) return null;
  const t = /^\d{9,11}$/.test(s) ? Number(s) * 1000 : Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00Z` : s);
  if (!Number.isFinite(t)) throw bad(`items[${i}].posted_at should be a date like 2026-11-30`);
  const d = new Date(t);
  if (d.getUTCFullYear() < 2010 || t > Date.now() + 2 * 864e5) throw bad(`items[${i}].posted_at is out of range`);
  return d.toISOString().slice(0, 10);
}

const count = (v, name) => {
  const n = num(v, name, { min: 0, max: 1e12 });
  return n == null ? null : Math.round(n);
};

function parseItem(raw, i) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw bad(`items[${i}] should be an object`);
  const shortcode = str(raw.shortcode, `items[${i}].shortcode`, { required: true, max: 40 });
  if (!CODE.test(shortcode)) throw bad(`items[${i}].shortcode is not an instagram shortcode`);
  if (raw.caption != null && typeof raw.caption !== 'string') throw bad(`items[${i}].caption should be text`);
  const caption = raw.caption == null ? null : str(raw.caption.slice(0, MAX_CAPTION), `items[${i}].caption`, { max: MAX_CAPTION });
  const author = normHandle(typeof raw.author === 'string' ? raw.author.slice(0, 200) : null);
  const item = {
    shortcode,
    caption,
    likes: count(raw.likes, `items[${i}].likes`),
    comments: count(raw.comments, `items[${i}].comments`),
    views: count(raw.views, `items[${i}].views`),
    posted_at: postedAt(raw.posted_at, i),
    author: author && /^[a-z0-9._]{1,30}$/.test(author) ? author : null, // odd handles are dropped, not fatal
    notes: str(raw.notes, `items[${i}].notes`, { max: 500 }),
  };
  if ([item.caption, item.likes, item.comments, item.views, item.posted_at].every((x) => x == null)) {
    throw bad(`items[${i}] (${shortcode}) has nothing to save: send a caption, likes, comments, views or posted_at`);
  }
  return item;
}

async function updateReel(db, id, patch) {
  if (db.mode !== 'live' || extraColumns) {
    try {
      return await db.update('intake_reels', id, patch);
    } catch (err) {
      if (db.mode !== 'live' || !(err instanceof HttpError) || err.status !== 500) throw err;
      extraColumns = false; // most likely the columns are missing: see docs/SETUP.md, "Reading reels through our Chrome"
      console.warn('[enrich] intake_reels update failed with source/author, retrying without them');
    }
  }
  const { source, author, ...rest } = patch;
  if (author) rest.notes = [rest.notes, `posted by @${author}`].filter(Boolean).join(' · ');
  return db.update('intake_reels', id, rest);
}

// a stored intake_reels row -> the shape profileIntake() takes (what fetchReel() returns)
function toProfilerReel(row) {
  const chrome = row.source === 'chrome';
  const lines = [];
  if (row.ok) {
    lines.push(chrome ? 'read by our team in a logged-in browser (the public page was empty for our server)' : 'read earlier from the public page');
    if (row.caption) lines.push(`caption: ${row.caption}`);
    if (row.likes != null) lines.push(`likes: ${row.likes}`);
    if (row.comments != null) lines.push(`comments: ${row.comments}`);
    if (row.views != null) lines.push(`views: ${row.views}`);
    if (row.posted_at) lines.push(`posted: ${row.posted_at}`);
    if (row.author) lines.push(`posted by: @${row.author}`);
    if (chrome && row.notes) lines.push(`team note: ${row.notes}`);
    if (!chrome && row.hook) lines.push(`earlier read of the hook: ${row.hook}`);
  }
  return {
    url: row.url || `https://www.instagram.com/reel/${row.shortcode}/`,
    shortcode: row.shortcode,
    ok: !!row.ok,
    text: lines.join('\n').slice(0, 6000),
    facts: {
      likes: row.likes ?? null,
      comments: row.comments ?? null,
      views: row.views ?? null,
      posted_at: row.posted_at ?? null,
      handle: row.author ?? null,
      caption: row.caption ?? null,
    },
    error: row.ok ? null : String(row.notes || 'instagram showed an empty page').replace(/^could not read this one:\s*/i, '').slice(0, 200),
  };
}

async function reprofile(db, creator, batchId, brief) {
  const rows = await db.list('intake_reels', { eq: { batch_id: batchId }, order: 'position', asc: true, limit: 10 });
  if (!rows.length) return false;
  const result = await profileIntake({ reels: rows.map(toProfilerReel), brief, creator });

  // refresh the per-reel read (hook, format, style); keep the numbers and a teammate's own note
  await Promise.all(
    result.reels.map((r, i) => {
      const row = rows[i];
      if (!row) return null;
      const patch = { hook: r.hook, format_guess: r.format_guess, on_camera: r.on_camera, style: r.style };
      if (!(row.source === 'chrome' && row.notes)) patch.notes = r.notes;
      return db.update('intake_reels', row.id, patch);
    }),
  );
  await db.insert('intake_profiles', {
    creator_id: creator.id, batch_id: batchId, ...result.profile, model: result.model, mock: !!result.mock,
  });
  return { mock: !!result.mock };
}

export default route({
  POST: async (req) => {
    requireAdmin(req);
    const b = body(req);
    if (!Array.isArray(b.items) || !b.items.length) throw bad('send items: a list of {shortcode, caption?, likes?, views?, ...}');
    if (b.items.length > MAX_ITEMS) throw bad(`${MAX_ITEMS} items at most per call (you sent ${b.items.length})`);
    const byCode = new Map();
    b.items.forEach((raw, i) => {
      const it = parseItem(raw, i);
      byCode.set(it.shortcode, { ...(byCode.get(it.shortcode) || {}), ...Object.fromEntries(Object.entries(it).filter(([, v]) => v != null)) });
    });

    const db = await getDb();

    // read everything first, so a request that is too big fails before anything is written
    const matches = new Map();
    // never rows synced through the official Instagram API (source 'ig_api'): their numbers are exact, and
    // relabelling them 'chrome' would also drop them from the creator's "connect instagram" pool (intake only
    // accepts reel_ids whose source is 'ig_api')
    for (const code of byCode.keys()) {
      const rows = await db.list('intake_reels', { eq: { shortcode: code }, limit: 50 });
      matches.set(code, rows.filter((r) => r.source !== 'ig_api'));
    }
    const not_found = [...byCode.keys()].filter((c) => !matches.get(c).length);

    const creatorIds = [...new Set([...matches.values()].flat().map((r) => r.creator_id))];
    const creators = new Map();
    const latestBatch = new Map();
    await Promise.all(
      creatorIds.map(async (id) => {
        const [c, [p]] = await Promise.all([db.get('creators', id), db.list('intake_profiles', { eq: { creator_id: id }, limit: 1 })]);
        if (c) creators.set(id, c);
        if (p) latestBatch.set(id, p.batch_id);
      }),
    );
    const toProfile = new Map(); // creator_id -> latest batch_id that this call touches
    for (const rows of matches.values()) {
      for (const r of rows) if (creators.has(r.creator_id) && latestBatch.get(r.creator_id) === r.batch_id) toProfile.set(r.creator_id, r.batch_id);
    }
    if (toProfile.size > MAX_REPROFILE) {
      throw bad(`these reels belong to ${toProfile.size} creators. send reels from at most ${MAX_REPROFILE} creators per call.`);
    }

    // fill the rows
    let updated = 0;
    for (const [code, it] of byCode) {
      for (const row of matches.get(code)) {
        const c = creators.get(row.creator_id);
        const patch = { ok: true, source: 'chrome' };
        for (const k of ['caption', 'likes', 'comments', 'views', 'posted_at', 'author']) if (it[k] != null) patch[k] = it[k];
        const notes = [it.notes || 'read by the team in a logged-in browser.'];
        if (it.author && c && c.handle && normHandle(c.handle) !== it.author) notes.push(`posted by @${it.author}, not @${normHandle(c.handle)}`);
        patch.notes = notes.join(' ').slice(0, 600);
        if (await updateReel(db, row.id, patch)) updated++;
      }
    }

    // re-run the intake profile for each creator whose latest batch changed
    const brief = readBrief();
    const outcomes = await Promise.allSettled(
      [...toProfile].map(([cid, batch]) => reprofile(db, creators.get(cid), batch, brief)),
    );
    const reprofile_errors = [];
    let creators_reprofiled = 0;
    let mock = false;
    outcomes.forEach((o, i) => {
      const cid = [...toProfile.keys()][i];
      if (o.status === 'fulfilled' && o.value) {
        creators_reprofiled++;
        mock = mock || o.value.mock;
      } else if (o.status === 'rejected') {
        console.error('[enrich] reprofile failed', cid, o.reason);
        reprofile_errors.push({ creator_id: cid, error: o.reason instanceof HttpError ? o.reason.message : 'the profile could not be re-run' });
      }
    });

    return {
      updated,
      creators_reprofiled,
      not_found,
      ...(reprofile_errors.length ? { reprofile_errors } : {}),
      ...(mock ? { mock: true } : {}),
    };
  },
});
