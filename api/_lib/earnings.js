// Earnings math. Every number comes from data/pay-config.json (pay.ugc); nothing is hardcoded here.
//   base       : track base_per_reel for each submission with verdict pass AND review approved AND a post url
//   view_pay   : per post, pay_per_1000_views for each 1,000 views, counting at most max_paid_views
//   ad_share   : ad_spend_share * post.ad_spend
//   referral   : referral_per_creator * creators whose ref == this creator's handle AND who have an approved, passed reel
//   pending    : what is on the way but not earned yet (passed but not approved or not posted, or posts on unapproved reels)
import { readPay } from './config.js';

const cents = (n) => Math.round((Number(n) || 0) * 100) / 100;

// pay for views on one post: pro rata, so 500 views pay half the 1,000-view rate. Views past max_paid_views pay nothing.
export function viewPay(views, ugc) {
  const cap = Number(ugc.max_paid_views) || Infinity;
  const counted = Math.min(Math.max(Number(views) || 0, 0), cap);
  return cents((counted / 1000) * (Number(ugc.pay_per_1000_views) || 0));
}

// submissions: rows with .posts (see db.submissionsWithChecks). posts: all of the creator's posts.
export function computeEarnings({ creator, submissions, posts, referrals = 0, pay = readPay() }) {
  const ugc = pay.ugc;
  const rate = (ugc.tracks[creator.track] || {}).base_per_reel || 0;
  const items = [];
  let base = 0, views = 0, adShare = 0, pending = 0;

  const subById = new Map(submissions.map((s) => [s.id, s]));
  const isPaid = (s) => s && s.verdict === 'pass' && s.review_status === 'approved';
  // can still turn into money: passed the check and not sent back or rejected (same rule as base pending below)
  const canPay = (s) => s && s.verdict === 'pass' && s.review_status !== 'rejected' && s.review_status !== 'changes';

  for (const s of submissions) {
    const live = posts.filter((p) => p.submission_id === s.id && p.url);
    if (isPaid(s) && live.length) {
      base += rate;
      items.push({ kind: 'base', submission_id: s.id, amount: rate, label: `base for an approved reel (${s.format_id})` });
    } else if (canPay(s)) {
      pending += rate;
      items.push({
        kind: 'pending', submission_id: s.id, amount: rate,
        label: s.review_status === 'approved' ? 'approved: add your post link to get paid' : 'passed the check: waiting for review',
      });
    }
  }

  for (const p of posts) {
    const bonus = viewPay(p.views, ugc);
    const share = cents((ugc.ad_spend_share || 0) * (Number(p.ad_spend) || 0));
    const sub = subById.get(p.submission_id);
    const paid = isPaid(sub);
    if (paid) {
      views += bonus;
      adShare += share;
    } else if (canPay(sub)) {
      pending += bonus + share;
    } else {
      continue; // post on a take that failed the check or was rejected: never payable, so not "pending" either
    }
    if (bonus) items.push({ kind: paid ? 'view_pay' : 'pending', post_id: p.id, amount: bonus, label: `${Number(p.views || 0).toLocaleString('en-US')} views` });
    if (share) items.push({ kind: paid ? 'ad_share' : 'pending', post_id: p.id, amount: share, label: 'share of ad spend' });
  }

  const referral = (ugc.referral_per_creator || 0) * (Number(referrals) || 0);
  if (referral) items.push({ kind: 'referral', amount: referral, label: `${referrals} creator${referrals === 1 ? '' : 's'} from your link` });

  const out = { base: cents(base), view_pay: cents(views), ad_share: cents(adShare), referral: cents(referral) };
  out.total = cents(out.base + out.view_pay + out.ad_share + out.referral);
  out.pending = cents(pending);
  out.currency = pay.currency || 'USD';
  out.payout_day = ugc.payout_day || null;
  out.payout_min = ugc.payout_min ?? null;
  out.items = items;
  return out;
}

// convenience: load everything for one creator and compute
export async function earningsForCreator(db, creator, { submissionsWithChecks }) {
  const [subs, posts, referrals] = await Promise.all([
    submissionsWithChecks(db, { eq: { creator_id: creator.id } }),
    db.list('posts', { eq: { creator_id: creator.id } }),
    qualifiedReferrals(db, creator.handle),
  ]);
  return { subs, posts, earnings: computeEarnings({ creator, submissions: subs, posts, referrals }) };
}

// a referral pays only once the referred creator has a reel that passed the check and was approved,
// so signing up fake accounts with your link earns nothing
export async function qualifiedReferrals(db, handle) {
  if (!handle) return 0;
  const refs = await db.list('creators', { eq: { ref: handle }, limit: 500 });
  let n = 0;
  for (const c of refs) {
    const subs = await db.list('submissions', { eq: { creator_id: c.id }, limit: 50 });
    if (subs.some((s) => s.verdict === 'pass' && s.review_status === 'approved')) n++;
  }
  return n;
}
