// Connected Instagram accounts (table ig_accounts) and their synced reels (intake_reels rows with source 'ig_api'
// under the account's sync_batch_id). The Facebook user token only ever leaves this module encrypted.
// Facebook user tokens last about 60 days and cannot be refreshed: when one expires or is revoked the account is marked
// needs_reconnect (the synced reels stay) and the room asks the creator to connect again.
import crypto from 'node:crypto';
import {
  encryptToken, decryptToken, fetchMedia, fetchReelInsights, mediaToRow, mockMedia, pool, IgError, INSIGHTS_PERMISSION,
} from './igapi.js';

export const getAccount = (db, creatorId) => db.findOne('ig_accounts', 'creator_id', creatorId);

// what the browser may see
export function publicAccount(a) {
  if (!a) return null;
  const r = reconnectWhy(a);
  return {
    username: a.username, account_type: a.account_type, connected_at: a.connected_at, expires_at: a.expires_at,
    synced_at: a.synced_at || null, insights: !!a.insights, mock: !!a.mock,
    page_name: a.page_name || null, picked_by: a.picked_by || null, ig_count: a.ig_count ?? null,
    needs_reconnect: !!r, reconnect_why: r,
  };
}

// null while the token is usable, else 'expired' | 'revoked'
export function reconnectWhy(a) {
  if (!a || a.mock) return null;
  if (a.needs_reconnect) return a.reconnect_why === 'revoked' ? 'revoked' : 'expired';
  const exp = Date.parse(a.expires_at || '');
  return Number.isFinite(exp) && exp <= Date.now() ? 'expired' : null;
}

export const RECONNECT_TEXT = {
  expired: 'your instagram access ran out (facebook sign-ins last about 60 days). connect again to sync new numbers.',
  revoked: 'facebook no longer lets us read your instagram (the access was removed or your password changed). connect again to sync.',
};

// the token is dead: remember that, keep the synced reels, and let the room offer connect again
export async function markReconnect(db, account, why) {
  const reconnect_why = why === 'revoked' ? 'revoked' : 'expired';
  if (account.needs_reconnect && account.reconnect_why === reconnect_why) return account;
  return (await db.update('ig_accounts', account.id, { needs_reconnect: true, reconnect_why })) || account;
}

export function publicReel(r) {
  return {
    id: r.id, url: r.url, shortcode: r.shortcode, source: r.source || 'ig_api', media_type: r.media_type || null,
    media_product_type: r.media_product_type || null, caption: r.caption || '', thumbnail_url: r.thumbnail_url || null,
    likes: r.likes ?? null, comments: r.comments ?? null, views: r.views ?? null, reach: r.reach ?? null,
    shares: r.shares ?? null, saved: r.saved ?? null, total_interactions: r.total_interactions ?? null, posted_at: r.posted_at || null, mock: !!r.mock,
  };
}

export async function syncedReels(db, account) {
  if (!account || !account.sync_batch_id) return [];
  return db.list('intake_reels', { eq: { batch_id: account.sync_batch_id }, order: 'position', asc: true, limit: 25 });
}

// create or replace the creator's connection. token = the long-lived Facebook user token (stored encrypted only).
export async function saveAccount(db, creator, {
  ig_user_id, username, account_type, page_id, page_name, picked_by, ig_count, token, expires_at, permissions, mock,
}) {
  const now = new Date().toISOString();
  const row = {
    creator_id: creator.id, ig_user_id, username, account_type,
    page_id: page_id || null, page_name: page_name || null, picked_by: picked_by || null,
    ig_count: Number.isFinite(Number(ig_count)) ? Number(ig_count) : null,
    token_enc: encryptToken(token, creator.id),
    expires_at, connected_at: now,
    permissions: (permissions || []).join(','),
    insights: (permissions || []).includes(INSIGHTS_PERMISSION),
    needs_reconnect: false, reconnect_why: null,
    mock: !!mock,
  };
  const old = await getAccount(db, creator.id);
  return old ? db.update('ig_accounts', old.id, row) : db.insert('ig_accounts', row);
}

// Fetch the last 25 media (+ reel insights where allowed) and replace the creator's synced pool.
// deadline: epoch ms after which no new insight calls start (Vercel gives the function 60s).
export async function syncReels(db, creator, account, { token, deadline }) {
  let items;
  if (account.mock) {
    items = mockMedia(creator).map(({ media, ins }) => ({ ...mediaToRow(media, ins, account.username), mock: true }));
  } else {
    const media = await fetchMedia(token, account.ig_user_id);
    const reels = media.filter((m) => m._reel);
    const ins = account.insights
      ? await pool(reels, 5, deadline, (m) => fetchReelInsights(token, m.id))
      : reels.map(() => null);
    const byId = new Map(reels.map((m, i) => [m.id, ins[i]]));
    items = media.map((m) => mediaToRow(m, byId.get(m.id) || null, account.username));
  }
  const batch_id = crypto.randomUUID();
  const rows = await db.insertMany(
    'intake_reels',
    items.map((r, i) => ({ ...r, creator_id: creator.id, batch_id, position: i })),
  );
  const old = account.sync_batch_id;
  const updated = await db.update('ig_accounts', account.id, { sync_batch_id: batch_id, synced_at: new Date().toISOString() });
  if (old && old !== batch_id) await db.removeWhere('intake_reels', { eq: { batch_id: old, creator_id: creator.id } });
  return { account: updated, reels: rows };
}

// the decrypted token. No refresh exists for Facebook user tokens: expired -> IgError 190 (the caller marks needs_reconnect).
export async function liveToken(db, creator, account) {
  if (account.mock) return 'mock-token';
  const why = reconnectWhy(account);
  if (why) throw new IgError(why === 'revoked' ? 'facebook token revoked' : 'facebook token expired', { code: 190, subcode: why === 'expired' ? 463 : null });
  try {
    return decryptToken(account.token_enc, creator.id);
  } catch {
    throw new IgError('stored token could not be read', { code: 190 }); // key rotated or row tampered: reconnect
  }
}

export async function disconnect(db, creator) {
  const a = await getAccount(db, creator.id);
  if (!a) return false;
  if (a.sync_batch_id) await db.removeWhere('intake_reels', { eq: { batch_id: a.sync_batch_id, creator_id: creator.id } });
  await db.removeWhere('ig_accounts', { eq: { creator_id: creator.id } });
  return true;
}
