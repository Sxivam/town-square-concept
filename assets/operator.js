/* Operator UGC creator room. Talks to /api (see docs/CONTRACT.md). No frameworks, no keys.
   Every string from the user or the API goes through esc() before it touches innerHTML. */
(function(){
  'use strict';
  const TS = window.TS || {};
  const $ = s => document.querySelector(s);
  const esc = v => String(v == null ? '' : v).replace(/[&<>"'`]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;','`':'&#96;'}[c]));
  const arr = v => Array.isArray(v) ? v : [];
  const num = v => { const n = Number(v); return isFinite(n) ? n : 0; };
  const has = v => v !== undefined && v !== null && v !== '';
  const safeUrl = u => { try { const x = new URL(String(u)); return /^https?:$/.test(x.protocol) ? x.href : ''; } catch (e) { return ''; } };
  const store = (k, v) => { try { if (v === undefined) return JSON.parse(localStorage.getItem('ts-' + k) || 'null'); if (v === null) localStorage.removeItem('ts-' + k); else localStorage.setItem('ts-' + k, JSON.stringify(v)); } catch (e) { return null; } };
  const fmtInt = n => Math.round(num(n)).toLocaleString('en-US');
  const mmss = s => { s = Math.max(0, num(s)); const m = Math.floor(s / 60), r = Math.floor(s % 60); return m + ':' + String(r).padStart(2, '0'); };
  const MAX_BYTES = 200 * 1024 * 1024;
  const MAX_FRAMES = 20;
  const PLATFORMS = [['instagram','instagram'],['tiktok','tiktok'],['linkedin','linkedin'],['youtube','youtube'],['x','x']];
  const TEAM = ['just me','2-10','11-50','51-200','201-1,000','1,000+'];
  const LOCK = '<svg viewBox="0 0 12 12" aria-hidden="true"><rect x="2" y="5.2" width="8" height="6" rx="1.3" fill="currentColor"/><path d="M3.9 5.4V3.8a2.1 2.1 0 0 1 4.2 0v1.6" stroke="currentColor" stroke-width="1.3" fill="none"/></svg>';

  const S = {
    cfg: null, auth: store('ugc'), me: null, step: 1,
    links: [], bad: [], intake: null, intakeOpen: false,
    angleKey: null, file: null, url: null, duration: 0, frames: [], framesFor: null,
    check: null, busy: false, lastShoot: { script: '', cap: '' },
    ig: null, igSel: [], igFlash: null, igBusy: false, fill: {}
  };
  if (S.auth && !S.auth.token) S.auth = null;

  /* ---------- small ui helpers ---------- */
  function buddy(mouth){ const el = $('#op-buddy'); if (el && TS.buddy) el.innerHTML = TS.buddy({ color:'sky', ears:'point', size:64, mouth: mouth || 'smile', label:'your sky buddy' }); }
  function money(n){
    const cur = (S.cfg && S.cfg.pay && S.cfg.pay.currency) || 'USD';
    const v = num(n), cents = Math.abs(v % 1) > 0.004;
    try { return new Intl.NumberFormat('en-US', { style:'currency', currency:cur, minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 }).format(v); }
    catch (e) { return cur + ' ' + v.toFixed(cents ? 2 : 0); }
  }
  function pct(x){ return Math.round(num(x) * 100) + '%'; }
  function ugcPay(){ return (S.cfg && S.cfg.pay && S.cfg.pay.ugc) || null; }
  function brief(){ return (S.cfg && S.cfg.brief) || null; }
  function formats(){ return arr(brief() && brief().formats); }
  function fmtById(id){ return formats().find(f => f.id === id) || null; }
  function fmtName(id){ const f = fmtById(id); return f ? f.name : (id || 'format'); }
  function creator(){ return (S.me && S.me.creator) || null; }
  function persona(){
    const c = creator(); const ps = arr(brief() && brief().personas);
    return (c && ps.find(p => p.id === c.persona)) || (c && ps.find(p => p.track === c.track)) || null;
  }
  function angleFor(f, p){ const a = p && p.angles && p.angles[f.id]; return a || { title: f.name, prompt: f.one_line, hook_examples: arr(f.hooks).slice(0, 3) }; }
  function milestones(){ const p = ugcPay(); return arr(p && p.cpm_milestones).slice().sort((a, b) => num(a.views) - num(b.views)); }

  /* ---------- api ---------- */
  function apiError(kind, status, msg){ const e = new Error(msg || kind); e.kind = kind; e.status = status || 0; e.serverMsg = msg || ''; return e; }
  async function api(path, o){
    o = o || {};
    const ctl = new AbortController(); const tm = setTimeout(() => ctl.abort(), o.timeout || 20000);
    const headers = { 'accept': 'application/json' };
    if (o.body !== undefined) headers['content-type'] = 'application/json';
    if (o.auth !== false && S.auth && S.auth.token) headers['x-creator-token'] = S.auth.token;
    try {
      let res;
      try { res = await fetch(path, { method: o.method || 'GET', headers, body: o.body !== undefined ? JSON.stringify(o.body) : undefined, signal: ctl.signal, cache: 'no-store' }); }
      catch (e) { throw apiError(e && e.name === 'AbortError' ? 'timeout' : 'network'); }
      let text = '';
      try { text = await res.text(); } catch (e) { throw apiError(e && e.name === 'AbortError' ? 'timeout' : 'network', res.status); }
      let data = null; try { data = text ? JSON.parse(text) : null; } catch (e) {}
      if (!res.ok) throw apiError('http', res.status, data && typeof data.error === 'string' ? data.error : '');
      if (!data || typeof data !== 'object') throw apiError('json', res.status);
      return data;
    } finally { clearTimeout(tm); }
  }
  function friendly(e, doing){
    const s = (e && e.status) || 0, m = e && e.serverMsg;
    if (e && e.kind === 'timeout') return 'That took too long' + (doing ? ' while ' + doing : '') + '. It might just be busy, so give it another go.';
    if (e && e.kind === 'network') return 'We could not reach Town' + (doing ? ' while ' + doing : '') + '. Check your connection and try again.';
    if (e && e.kind === 'video') return e.message;
    if (e && e.kind === 'upload') return 'Your video did not finish uploading (' + (s || 'no answer') + '). Try again, ideally on wifi.';
    if (s === 401 || s === 403) return 'We could not match your sign-in. This happens when the demo server restarts. Start over to get a fresh one.';
    if (s === 413) return 'That was too big to send. Try a shorter clip, or fewer reels.';
    if (s === 429) return 'Lots of people at once. Wait a few seconds and try again.';
    if (m) return m.charAt(0).toUpperCase() + m.slice(1);
    if (e && e.kind === 'json') return 'We got an odd answer back' + (doing ? ' while ' + doing : '') + '. Try again.';
    if (s >= 500) return 'Something broke on our side' + (doing ? ' while ' + doing : '') + '. Try again in a moment.';
    return 'Something went wrong' + (doing ? ' while ' + doing : '') + '. Try again.';
  }
  function showError(box, e, retry, doing){
    if (typeof box === 'string') box = $(box);
    if (!box) return;
    const authFail = e && (e.status === 401 || e.status === 403);
    box.innerHTML = '<div class="op-err" role="alert"><p>' + esc(friendly(e, doing)) + '</p>' +
      (retry ? '<button class="btn sm" type="button" data-retry>try again</button>' : '') +
      (authFail ? '<button class="btn sm ghost" type="button" data-restart>start over</button>' : '') + '</div>';
    const r = box.querySelector('[data-retry]'); if (r) r.addEventListener('click', () => { box.innerHTML = ''; retry(); });
    const x = box.querySelector('[data-restart]'); if (x) x.addEventListener('click', signOut);
    buddy('flat');
  }
  function clearError(box){ if (typeof box === 'string') box = $(box); if (box) box.innerHTML = ''; }

  /* ---------- steps + progress strip ---------- */
  const STEPS = [
    { n:1, id:'join',    t:'join' },
    { n:2, id:'reels',   t:'show us your best' },
    { n:3, id:'angles',  t:'pick your angles' },
    { n:4, id:'shoot',   t:'shoot and submit' },
    { n:5, id:'check',   t:'brief check' },
    { n:6, id:'post',    t:'post it' },
    { n:7, id:'tracker', t:'your tracker' }
  ];
  function subs(){ return arr(S.me && S.me.submissions).map(normSub).filter(s => s.id); }
  function posts(){ return arr(S.me && S.me.posts); }
  function normSub(s){
    s = s || {}; const c = (s.check && typeof s.check === 'object') ? s.check : {};
    return {
      id: s.id || s.submission_id || c.submission_id, format_id: s.format_id || c.format_id, angle_title: s.angle_title || c.angle_title,
      verdict: s.verdict || c.verdict, score: has(s.score_0_100) ? s.score_0_100 : c.score_0_100,
      decision: s.review_status || s.decision || (s.review && s.review.decision) || '',
      note: s.review_note || s.note || (s.review && s.review.note) || '',
      created_at: s.created_at, suggested_caption: s.suggested_caption || c.suggested_caption || '', raw: s
    };
  }
  // demo checks never fully pass, so in demo mode a "fix" take can still walk through step six
  function demoChecks(){ return !!(S.cfg && S.cfg.claude === 'mock'); }
  function canPost(v){ return v === 'pass' || (demoChecks() && v === 'fix'); }
  // brief rules carry the reviewer's test after "Check:"; show it quieter
  function ruleHtml(t){
    const m = String(t || '').match(/^([\s\S]*?)\s*Check:\s*([\s\S]*)$/);
    return m ? esc(m[1]) + '<span class="op-how">how we check: ' + esc(m[2]) + '</span>' : esc(t);
  }
  function postFor(id){ return posts().find(p => p.submission_id === id) || null; }
  function postable(){
    const list = subs().filter(s => canPost(s.verdict) && s.decision !== 'rejected' && !postFor(s.id));
    if (S.check && canPost(S.check.verdict) && S.check.submission_id && !postFor(S.check.submission_id) && !list.some(s => s.id === S.check.submission_id))
      list.unshift({ id: S.check.submission_id, format_id: S.check.format_id, angle_title: S.check.angle_title, verdict: S.check.verdict, suggested_caption: S.check.suggested_caption });
    return list;
  }
  function reachable(n){
    if (n === 1) return true;
    if (!S.auth) return false;
    if (n === 2 || n === 7) return true;
    if (n === 3 || n === 4) return !!S.intake;
    if (n === 5) return !!S.check;
    if (n === 6) return postable().length > 0;
    return false;
  }
  function doneStep(n){
    if (n === 1) return !!S.auth;
    if (n === 2) return !!S.intake;
    if (n === 3) return !!S.angleKey || subs().length > 0;
    if (n === 4 || n === 5) return subs().length > 0 || !!S.check;
    if (n === 6) return posts().length > 0;
    return false;
  }
  function drawStrip(){
    $('#op-strip').innerHTML = STEPS.map(s => {
      const now = s.n === S.step, ok = reachable(s.n);
      const cls = now ? 'now' : (doneStep(s.n) ? 'done' : '');
      return '<li><button type="button" class="' + cls + '" data-step="' + s.n + '"' + (ok ? '' : ' disabled') + (now ? ' aria-current="step"' : '') +
        ' aria-label="step ' + s.n + ': ' + esc(s.t) + (doneStep(s.n) ? ', done' : '') + (ok ? '' : ', not open yet') + '"><span class="seg"></span><span class="t">' + s.n + '. ' + esc(s.t) + '</span></button></li>';
    }).join('');
    const cur = STEPS[S.step - 1];
    $('#op-where').textContent = 'Step ' + cur.n + ' of 7: ' + cur.t + '.';
  }
  $('#op-strip').addEventListener('click', e => { const b = e.target.closest('[data-step]'); if (b && !b.disabled) go(+b.dataset.step); });

  const RENDER = {};
  function go(n, opt){
    opt = opt || {};
    if (!reachable(n)) n = S.auth ? 2 : 1;
    S.step = n;
    STEPS.forEach(s => { $('#op-' + s.id).hidden = s.n !== n; });
    drawStrip(); buddy();
    try { history.replaceState(null, '', location.pathname + location.search + '#' + STEPS[n - 1].id); } catch (e) {}
    const fn = RENDER[STEPS[n - 1].id]; if (fn) fn();
    if (opt.focus !== false) {
      const h = $('#op-' + STEPS[n - 1].id + ' h2');
      const top = $('.op-strip').getBoundingClientRect().top + window.scrollY - 70;
      if (window.scrollY > top) window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
      if (h) h.focus({ preventScroll: true });
    }
  }

  function signOut(){ store('ugc', null); store('ugc-check', null); S.auth = null; S.me = null; S.intake = null; S.check = null; location.href = location.pathname + location.search; }
  $('#op-out').addEventListener('click', () => { if (confirm('Start over? This browser forgets your creator room. Anything already sent to Town stays there.')) signOut(); });

  /* ---------- boot ---------- */
  async function boot(){
    buddy('o'); drawStrip();
    // back from /api/ig/callback: ?ig=connected or ?ig=error&why=...  Read it once, then drop it from the address bar.
    try {
      const q = new URLSearchParams(location.search), st = q.get('ig');
      if (st === 'connected' || st === 'error') {
        S.igFlash = { status: st, why: String(q.get('why') || '').replace(/[^a-z_]/g, '').slice(0, 30) };
        S.intakeOpen = true;
        q.delete('ig'); q.delete('why');
        const qs = q.toString();
        history.replaceState(null, '', location.pathname + (qs ? '?' + qs : '') + '#reels');
      }
    } catch (e) {}
    const box = $('#op-boot');
    box.innerHTML = '<p class="small dim">opening your room<span class="op-dots"></span></p>';
    try { S.cfg = await api('/api/config', { auth:false, timeout:15000 }); }
    catch (e) { box.innerHTML = ''; showError(box, e, boot, 'opening your room'); return; }
    box.innerHTML = '';
    if (S.cfg.mode === 'mock' || S.cfg.claude === 'mock') {
      const d = $('#op-demo'); d.hidden = false;
      const bits = []; if (S.cfg.mode === 'mock') bits.push('your data lives in a demo store'); if (S.cfg.claude === 'mock') bits.push('checks use sample answers');
      d.textContent = 'demo mode: nothing is saved for real. ' + bits.join(', ') + '.';
    }
    if (!brief()) box.innerHTML = '<p class="op-note">The brief has not loaded yet, so formats and personas are missing. You can still join; try refreshing in a minute.</p>';
    const stored = store('ugc-check');
    if (S.auth) {
      $('#op-out').hidden = false;
      const ok = await loadMe(box);
      if (!ok) return;
      if (stored && stored.creator_id === S.auth.creator_id) S.check = stored;
      if (!S.check) { const last = subs().filter(s => s.raw && s.raw.check).pop(); if (last) S.check = Object.assign({ submission_id: last.id, format_id: last.format_id, angle_title: last.angle_title }, last.raw.check); }
    }
    const want = STEPS.find(s => '#' + s.id === location.hash);
    let start = 1;
    if (S.auth) start = !S.intake ? 2 : (subs().length ? 7 : 3);
    if (want && reachable(want.n)) start = want.n;
    go(start, { focus:false });
  }
  async function loadMe(box){
    try {
      const me = await api('/api/me');
      S.me = me; S.intake = me.intake && (arr(me.intake.reels).length || me.intake.profile) ? me.intake : null;
      if (S.auth && me.creator && me.creator.id && !S.auth.creator_id) { S.auth.creator_id = me.creator.id; store('ugc', S.auth); }
      helloLine();
      return true;
    } catch (e) {
      if (e.status === 401 || e.status === 403 || e.status === 404) {
        store('ugc', null); S.auth = null; S.me = null; $('#op-out').hidden = true;
        if (box) box.innerHTML = '<p class="op-note" role="status">We could not find your creator room, which happens when the demo server restarts. Join again below; it takes a minute.</p>';
        go(1, { focus:false });
        return false;
      }
      if (box) showError(box, e, () => boot(), 'loading your room');
      return false;
    }
  }
  function helloLine(){
    const c = creator(); if (!c || !c.name) return;
    $('#op-hello').innerHTML = 'hey ' + esc(String(c.name).split(' ')[0]) + ', <b>let&rsquo;s make one that flies.</b>';
  }

  /* ---------- 1 join ---------- */
  RENDER.join = function(){
    const body = $('#op-join-body');
    if (S.auth && creator()) {
      const c = creator();
      body.innerHTML = '<div class="card hero-ring" style="max-width:620px"><p style="color:var(--ink)">You are in as <b>' + esc(c.name) + '</b>' + (c.handle ? ' (' + esc(atHandle(c.handle)) + ')' : '') + '.</p>' +
        '<div class="op-actions" style="margin-top:6px"><button class="btn hero" type="button" id="op-j-next">keep going</button><button class="btn ghost sm" type="button" id="op-j-out">not you? start over</button></div></div>';
      $('#op-j-next').addEventListener('click', () => go(S.intake ? 3 : 2));
      $('#op-j-out').addEventListener('click', signOut);
      return;
    }
    if (body.dataset.built) return;
    body.dataset.built = '1';
    const tracks = (ugcPay() && ugcPay().tracks) || {};
    const per = t => tracks[t] && has(tracks[t].base_per_reel) ? money(tracks[t].base_per_reel) + ' a reel that passes, plus view bonuses' : '';
    const q = new URLSearchParams(location.search);
    const ref = (q.get('ref') || '').replace(/^@+/, '').replace(/[^\w.\-]/g, '').slice(0, 40);
    body.innerHTML = '<form class="card" id="op-jf" novalidate style="max-width:760px;margin-top:8px">' +
      '<fieldset><legend>which one sounds like you?</legend><div class="op-picks">' +
        '<label class="op-pick"><input type="radio" name="op-track" value="operator" required><b>i run things</b><span>Operator, sales, founder, exec.</span><span class="small dim">' + esc(per('operator')) + '</span></label>' +
        '<label class="op-pick"><input type="radio" name="op-track" value="genz"><b>i make content</b><span>Gen Z creator.</span><span class="small dim">' + esc(per('genz')) + '</span></label>' +
      '</div></fieldset>' +
      '<fieldset id="op-persona-f" hidden><legend>pick the closest persona</legend><div class="op-picks" id="op-personas"></div><p class="op-hint">Your scripts and hook ideas get written for this person.</p></fieldset>' +
      '<div class="op-two">' +
        '<div class="field"><label for="op-name">your name</label><input id="op-name" required autocomplete="name" maxlength="80"></div>' +
        '<div class="field"><label for="op-handle">your main handle</label><input id="op-handle" required autocomplete="off" maxlength="40" placeholder="@yourhandle" aria-describedby="op-handle-h"><p class="op-hint" id="op-handle-h">The one you post from. Your referral link uses it.</p></div>' +
      '</div>' +
      '<div class="field"><label for="op-email">email (optional)</label><input id="op-email" type="email" autocomplete="email" maxlength="120" aria-describedby="op-email-h"><p class="op-hint" id="op-email-h">Only for payout and brief updates. Skip it if you like.</p></div>' +
      '<div id="op-opf" hidden><div class="op-two">' +
        '<div class="field"><label for="op-role">your role</label><input id="op-role" maxlength="80" autocomplete="organization-title" placeholder="Head of sales"></div>' +
        '<div class="field"><label for="op-company">company (optional)</label><input id="op-company" maxlength="80" autocomplete="organization"></div>' +
      '</div><div class="field"><label for="op-team">team size (optional)</label><select id="op-team"><option value="">pick one</option>' + TEAM.map(t => '<option>' + esc(t) + '</option>').join('') + '</select></div></div>' +
      '<fieldset><legend>where do you post?</legend><div class="op-checks">' + PLATFORMS.map(p => '<label><input type="checkbox" name="op-plat" value="' + p[0] + '"' + (p[0] === 'instagram' ? ' checked' : '') + '>' + p[1] + '</label>').join('') + '</div></fieldset>' +
      '<div class="op-two">' +
        '<div class="field"><label for="op-ref">who sent you? (optional)</label><input id="op-ref" maxlength="40" autocomplete="off" placeholder="their handle" value="' + esc(ref) + '"></div>' +
        '<div class="field"><label for="op-why">anything we should know? (optional)</label><input id="op-why" maxlength="280"></div>' +
      '</div>' +
      '<div id="op-jf-err"></div>' +
      '<div class="op-actions"><button class="btn hero" type="submit" id="op-jf-go">open my room</button><span class="small dim">No passwords. Your room lives in this browser.</span></div>' +
    '</form>';
    const form = $('#op-jf');
    form.addEventListener('change', e => { if (e.target.name === 'op-track') pickTrack(e.target.value); });
    form.addEventListener('submit', e => { e.preventDefault(); joinSubmit(); });
  };
  function atHandle(h){ h = String(h || ''); return h.charAt(0) === '@' ? h : '@' + h; }
  function pickTrack(track){
    const ps = arr(brief() && brief().personas).filter(p => p.track === track);
    $('#op-opf').hidden = track !== 'operator';
    $('#op-role').required = track === 'operator';
    const f = $('#op-persona-f'); f.hidden = false;
    $('#op-personas').innerHTML = ps.length ? ps.map((p, i) => '<label class="op-pick"><input type="radio" name="op-persona" value="' + esc(p.id) + '"' + (ps.length === 1 && i === 0 ? ' checked' : '') + '><b>' + esc(p.label) + '</b><span>' + esc(p.who) + '</span></label>').join('')
      : '<p class="op-note">No personas for this track in the brief yet. You can still join.</p>';
  }
  async function joinSubmit(){
    if (S.busy) return;
    const box = $('#op-jf-err'); clearError(box);
    const v = id => ($(id) && $(id).value || '').trim();
    const track = (document.querySelector('input[name="op-track"]:checked') || {}).value;
    const ps = arr(brief() && brief().personas).filter(p => p.track === track);
    const pid = (document.querySelector('input[name="op-persona"]:checked') || {}).value || (ps.length ? '' : track);
    const handle = v('#op-handle').replace(/^@+/, '').toLowerCase();
    const email = v('#op-email');
    const platforms = [...document.querySelectorAll('input[name="op-plat"]:checked')].map(x => x.value);
    const problems = [];
    if (!track) problems.push(['input[name="op-track"]', 'Pick which one sounds like you.']);
    else if (!pid) problems.push(['input[name="op-persona"]', 'Pick the persona closest to you.']);
    if (!v('#op-name')) problems.push(['#op-name', 'Add your name.']);
    if (!/^[a-z0-9._-]{2,40}$/.test(handle)) problems.push(['#op-handle', 'Add your handle: letters, numbers, dots, dashes or underscores.']);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) problems.push(['#op-email', 'That email does not look right. Fix it or leave it empty.']);
    if (track === 'operator' && !v('#op-role')) problems.push(['#op-role', 'Add your role, like "head of sales" or "founder".']);
    if (!platforms.length) problems.push(['input[name="op-plat"]', 'Pick at least one place you post.']);
    if (problems.length) {
      box.innerHTML = '<div class="op-err" role="alert"><p>' + problems.map(p => esc(p[1])).join('<br>') + '</p></div>';
      const first = document.querySelector(problems[0][0]); if (first) first.focus();
      return;
    }
    const per = ps.find(p => p.id === pid);
    const body = {
      name: v('#op-name'), handle, track, persona: pid, platforms,
      role: track === 'operator' ? v('#op-role') : (per ? per.label : 'creator')
    };
    if (email) body.email = email;
    if (track === 'operator') { if (v('#op-company')) body.company = v('#op-company'); if (v('#op-team')) body.team_size = v('#op-team'); }
    if (v('#op-why')) body.why = v('#op-why');
    const ref = v('#op-ref').replace(/^@+/, ''); if (ref) body.ref = ref;
    const btn = $('#op-jf-go'); S.busy = true; btn.disabled = true; btn.textContent = 'opening your room…'; buddy('o');
    try {
      const r = await api('/api/creators', { method:'POST', body, auth:false });
      if (!r.token || !r.creator) throw apiError('json');
      S.auth = { creator_id: r.creator.id, token: r.token }; store('ugc', S.auth); store('ugc-check', null);
      S.me = { creator: r.creator, intake: null, submissions: [], posts: [], earnings: null };
      $('#op-out').hidden = false; helloLine();
      go(2);
    } catch (e) { showError(box, e, joinSubmit, 'opening your room'); }
    finally { S.busy = false; btn.disabled = false; btn.textContent = 'open my room'; }
  }

  /* ---------- 2 reels ---------- */
  const REEL_RE = /^https?:\/\/(?:www\.|m\.)?instagram\.com\/(?:[A-Za-z0-9._]+\/)?(reels?|p|tv)\/([A-Za-z0-9_-]{5,})/i;
  function addLinks(text){
    const parts = String(text || '').split(/[\s,]+/).filter(Boolean);
    let full = false;
    parts.forEach(p => {
      let u = p.trim(); if (!/^https?:\/\//i.test(u) && /instagram\.com/i.test(u)) u = 'https://' + u.replace(/^\/+/, '');
      const m = u.match(REEL_RE);
      if (!m) { if (!S.bad.includes(p)) S.bad.push(p.slice(0, 120)); return; }
      const code = m[2];
      if (S.links.some(l => l.code === code)) return;
      if (S.links.length >= 5) { full = true; return; }
      const kind = /^reels?$/i.test(m[1]) ? 'reel' : m[1].toLowerCase();
      S.links.push({ code, url: 'https://www.instagram.com/' + kind + '/' + code + '/' });
    });
    drawLinks(full);
  }
  function drawLinks(full){
    $('#op-links').innerHTML = S.links.map((l, i) => '<span class="op-link"><span>reel ' + esc(l.code) + '</span><button type="button" data-rm="' + i + '" aria-label="remove reel ' + esc(l.code) + '">&times;</button></span>').join('') +
      S.bad.map((b, i) => '<span class="op-link bad"><span>not a reel link: ' + esc(b.length > 40 ? b.slice(0, 40) + '…' : b) + '</span><button type="button" data-rmbad="' + i + '" aria-label="remove the bad link">&times;</button></span>').join('');
    const n = S.links.length;
    $('#op-link-count').textContent = (n < 3 ? n + ' of 3 needed. ' + (3 - n) + ' more to go.' : n + ' reels ready' + (n < 5 ? ', room for ' + (5 - n) + ' more.' : '. That is the max.')) + (full ? ' We keep the first five.' : '') + (S.bad.length ? ' Links that are not Instagram reels or posts are skipped.' : '');
    $('#op-intake-go').disabled = n < 3 || S.busy;
  }
  $('#op-links').addEventListener('click', e => {
    const a = e.target.closest('[data-rm]'), b = e.target.closest('[data-rmbad]');
    if (a) S.links.splice(+a.dataset.rm, 1); else if (b) S.bad.splice(+b.dataset.rmbad, 1); else return;
    drawLinks(); $('#op-link-in').focus();
  });
  const linkIn = $('#op-link-in');
  $('#op-link-add').addEventListener('click', () => { addLinks(linkIn.value); linkIn.value = ''; linkIn.focus(); });
  linkIn.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addLinks(linkIn.value); linkIn.value = ''; } });
  linkIn.addEventListener('paste', e => { const t = (e.clipboardData || window.clipboardData).getData('text'); if (t) { e.preventDefault(); addLinks(t); linkIn.value = ''; } });
  $('#op-intake').addEventListener('submit', e => { e.preventDefault(); if (linkIn.value.trim()) { addLinks(linkIn.value); linkIn.value = ''; } runIntake(); });

  RENDER.reels = function(){
    const closed = !!S.intake && !S.intakeOpen;
    $('#op-reels-form').hidden = closed; $('#op-ig').hidden = closed; $('#op-or').hidden = closed;
    drawLinks();
    if (S.intake) drawIntake(S.intake); else $('#op-reels-out').innerHTML = '';
    drawIg(); loadIg();
  };

  /* ---------- 2a connect instagram (through Facebook: Instagram API with Facebook Login for Business) ---------- */
  const IG_BTN = 'connect instagram (through facebook)';
  const IG_WHY = {
    off: 'Instagram connect is not switched on yet. Paste your reel links below instead.',
    denied: 'You cancelled on Facebook, so nothing was connected. Try again, or paste links below.',
    expired: 'That took longer than ten minutes, so the sign-in ran out. Press connect again.',
    bad_state: 'We could not match that sign-in to this browser. Open this page in the same browser you started in, then press connect again.',
    signin: 'We could not find your creator room. Refresh the page, or start over.',
    exchange: 'Facebook did not let us finish. During the pilot only invited testers can connect: if you have not accepted your tester invite yet, do that first, or paste links below.',
    permissions: 'Facebook connected, but without the permissions we need to find your Instagram. Press connect again and leave every permission ticked.',
    no_ig_business_account: 'We found no Instagram account we can read. Your Instagram must be a professional account (business or creator) linked to a Facebook Page you manage. Link it in Instagram: settings, then account type and tools (or Accounts Center), then connect again.',
    not_professional: 'Your Instagram must be a professional account (business or creator) linked to a Facebook Page. Switch it in Instagram settings (it is free), then connect again.',
    sync: 'You are connected, but Instagram did not send your reels yet. Press "sync again" in a minute.',
    server: 'Something broke on our side while connecting. Try again in a minute.'
  };
  function igMode(){ return (S.cfg && S.cfg.ig) || 'off'; }
  function cap1(t){ t = String(t || ''); return t.charAt(0).toUpperCase() + t.slice(1); }
  function igNote(html, kind){ $('#op-ig-msg').innerHTML = html ? '<div class="' + (kind === 'err' ? 'op-err' : 'op-note') + '" role="' + (kind === 'err' ? 'alert' : 'status') + '"><p style="margin:0">' + html + '</p></div>' : ''; }
  async function loadIg(){
    if (!S.auth || igMode() === 'off' || S.igBusy) return;
    try { S.ig = await api('/api/ig/reels'); S.igSel = S.igSel.filter(id => arr(S.ig.reels).some(r => r.id === id)); drawIg(); }
    catch (e) { if (S.step === 2) igNote(esc(friendly(e, 'loading your instagram')), 'err'); }
  }
  function drawIg(){
    const box = $('#op-ig-reels'), act = $('#op-ig-act');
    if (!box || !act) return;
    const ig = S.ig || {}, acc = ig.connected ? ig.account || {} : null;
    if (S.igFlash) {
      const f = S.igFlash; S.igFlash = null;
      if (f.status === 'connected') igNote('Connected. Tick your best three to five reels below, then press <b>use these</b>.');
      else igNote(esc(IG_WHY[f.why] || IG_WHY.server), f.why === 'off' || f.why === 'denied' ? '' : 'err');
    }
    if (acc && acc.needs_reconnect) {
      // Facebook sign-ins last about 60 days and cannot be renewed in the background: ask for a fresh connect
      act.innerHTML = '<span class="chip">@' + esc(acc.username || 'instagram') + ': access ran out</span>' +
        '<button class="btn hero sm" type="button" id="op-ig-go">connect again</button><button class="btn ghost sm" type="button" id="op-ig-off">disconnect</button>';
      $('#op-ig-go').addEventListener('click', igConnect);
      $('#op-ig-off').addEventListener('click', igDisconnect);
      if (!$('#op-ig-msg').textContent) igNote(esc(cap1(ig.message || 'your instagram access ran out. connect again to sync new numbers.')) + ' The reels below are from your last sync and still work.');
    } else if (acc) {
      act.innerHTML = '<span class="chip sky">connected: @' + esc(acc.username || 'instagram') + '</span>' +
        '<button class="btn sm" type="button" id="op-ig-sync">sync again</button><button class="btn ghost sm" type="button" id="op-ig-off">disconnect</button>';
      $('#op-ig-sync').addEventListener('click', igSync);
      $('#op-ig-off').addEventListener('click', igDisconnect);
    } else {
      act.innerHTML = '<button class="btn hero" type="button" id="op-ig-go">' + IG_BTN + '</button>';
      $('#op-ig-go').addEventListener('click', igConnect);
    }
    const reels = acc ? arr(ig.reels) : [];
    if (!acc) { box.innerHTML = ''; return; }
    if (!reels.length) { box.innerHTML = '<p class="op-note">No reels came through yet. Press sync again, or paste links below.</p>'; return; }
    const full = S.igSel.length >= 5;
    box.innerHTML = (acc.mock || ig.ig === 'mock' ? '<p class="op-note">Demo: these are sample reels, not a real account.</p>' : '') +
      (acc.insights === false ? '<p class="op-note">You did not share insights, so views, reach and saves are missing. Likes and comments still count.</p>' : '') +
      (acc.ig_count > 1 ? '<p class="op-note">Your Facebook Pages have ' + esc(String(acc.ig_count)) + ' Instagram accounts. We used @' + esc(acc.username || '') + (acc.picked_by === 'handle' ? ', the one that matches your handle.' : ', the first one, because none matched your handle. If that is the wrong one, tell the Town team.') + '</p>' : '') +
      '<ul class="op-igr" aria-label="your synced reels">' + reels.map((r, i) => {
        const on = S.igSel.includes(r.id), thumb = safeUrl(r.thumbnail_url);
        const kind = r.media_product_type === 'REELS' || r.media_type === 'VIDEO' ? 'reel' : 'post';
        const bits = [];
        if (has(r.views)) bits.push('<span><b>' + fmtInt(r.views) + '</b> views</span>');
        if (has(r.likes)) bits.push('<span><b>' + fmtInt(r.likes) + '</b> likes</span>');
        if (has(r.comments)) bits.push('<span><b>' + fmtInt(r.comments) + '</b> comments</span>');
        return '<li><label class="op-igc"><input type="checkbox" value="' + esc(r.id) + '"' + (on ? ' checked' : '') + (!on && full ? ' disabled' : '') + ' aria-label="use ' + esc(kind) + ' ' + (i + 1) + (has(r.views) ? ', ' + esc(fmtInt(r.views)) + ' views' : '') + '">' +
          (thumb ? '<img class="op-igt" src="' + esc(thumb) + '" alt="" loading="lazy" referrerpolicy="no-referrer">' : '<span class="op-igt" aria-hidden="true"></span>') +
          '<span class="row" style="gap:6px"><span class="chip' + (kind === 'reel' ? ' sky' : '') + '">' + kind + '</span>' + (r.posted_at ? '<span class="small dim">' + esc(r.posted_at) + '</span>' : '') + '</span>' +
          '<span class="op-stats">' + (bits.join('') || '<span>no numbers yet</span>') + '</span>' +
          (r.caption ? '<span class="op-igcap">' + esc(r.caption) + '</span>' : '') + '</label></li>';
      }).join('') + '</ul>' +
      '<div class="op-igbar"><span class="small" id="op-ig-count" aria-live="polite"></span><button class="btn hero" type="button" id="op-ig-use">use these</button></div>';
    box.querySelectorAll('.op-igr input').forEach(cb => cb.addEventListener('change', () => {
      const id = cb.value;
      S.igSel = cb.checked ? S.igSel.concat([id]).slice(0, 5) : S.igSel.filter(x => x !== id);
      const isFull = S.igSel.length >= 5;
      box.querySelectorAll('.op-igr input').forEach(x => { x.disabled = !x.checked && isFull; });
      igCount();
    }));
    $('#op-ig-use').addEventListener('click', () => {
      const n = S.igSel.length;
      if (n < 3 || n > 5) { igCount(true); return; }
      sendIntake({ reel_ids: S.igSel.slice() }, 'reading your reels');
    });
    igCount();
  }
  function igCount(nudge){
    const n = S.igSel.length, el = $('#op-ig-count'), b = $('#op-ig-use');
    if (!el || !b) return;
    el.textContent = n < 3 ? n + ' picked. Pick ' + (3 - n) + ' more (three to five).' : n + ' picked' + (n < 5 ? ', room for ' + (5 - n) + ' more.' : '. That is the max.');
    b.disabled = n < 3 || n > 5 || S.busy;
    if (nudge) el.focus && el.focus();
  }
  async function igConnect(){
    if (igMode() === 'off') { igNote(esc(IG_WHY.off)); return; }
    if (!S.auth || !S.auth.token) { igNote(esc(IG_WHY.signin), 'err'); return; }
    const b = $('#op-ig-go'), label = b ? b.textContent : IG_BTN; if (b) { b.disabled = true; b.textContent = 'opening facebook…'; }
    // POST /api/ig/start (token in the header, never in a URL) sets the state cookie and answers {url}:
    // Facebook's login dialog, or the demo callback. Only those two destinations are followed.
    let to = '';
    try {
      const d = await api('/api/ig/start', { method:'POST', body:{} });
      const u = new URL(String(d.url || ''), location.origin);
      const ok = (u.origin === location.origin && u.pathname === '/api/ig/callback') ||
        (u.protocol === 'https:' && u.hostname === 'www.facebook.com' && /^\/v\d{1,3}\.\d\/dialog\/oauth$/.test(u.pathname));
      if (ok) to = u.href;
    } catch (e) {
      if (b) { b.disabled = false; b.textContent = label; }
      igNote(esc(e && e.status === 503 ? IG_WHY.off : friendly(e, 'connecting instagram')), e && e.status === 503 ? '' : 'err');
      return;
    }
    if (!to) { if (b) { b.disabled = false; b.textContent = label; } igNote(esc(IG_WHY.server), 'err'); return; }
    location.assign(to);
  }
  async function igSync(){
    if (S.igBusy) return;
    const b = $('#op-ig-sync'); S.igBusy = true; if (b) { b.disabled = true; b.textContent = 'syncing…'; }
    igNote('Pulling your latest reels and numbers from Instagram<span class="op-dots"></span>');
    try { S.ig = await api('/api/ig/reels', { method:'POST', timeout: 90000 }); S.igSel = S.igSel.filter(id => arr(S.ig.reels).some(r => r.id === id)); igNote('Synced. Numbers are as of now.'); }
    catch (e) {
      igNote(esc(friendly(e, 'syncing your reels')), 'err');
      // 409 reconnect: the Facebook access ran out or was removed. Keep the synced reels, offer connect again.
      if (e.status === 409 && S.ig && S.ig.account) S.ig = Object.assign({}, S.ig, { reconnect: true, account: Object.assign({}, S.ig.account, { needs_reconnect: true }) });
      else if (e.status === 409) S.ig = Object.assign({}, S.ig, { connected: false, account: null, reels: [] });
    }
    finally { S.igBusy = false; drawIg(); }
  }
  async function igDisconnect(){
    if (S.igBusy || !confirm('Disconnect Instagram? We delete the stored access and the synced reels. Reels you already sent stay in your profile.')) return;
    S.igBusy = true;
    try { await api('/api/ig/disconnect', { method:'POST', body:{} }); S.ig = Object.assign({}, S.ig, { connected: false, account: null, reels: [] }); S.igSel = []; igNote('Disconnected. To remove Town from Facebook too: Facebook settings, then Business integrations (or Apps and websites).'); }
    catch (e) { igNote(esc(friendly(e, 'disconnecting')), 'err'); }
    finally { S.igBusy = false; drawIg(); }
  }
  const WAIT_LINES = ['opening your reels', 'reading the captions', 'finding your hooks', 'guessing the formats', 'counting the likes', 'writing your profile'];
  function waitBox(el, lines, title){
    let i = 0;
    el.hidden = false;
    el.innerHTML = '<div class="op-wait" role="status" aria-live="polite">' + (TS.buddy ? TS.buddy({ color:'sky', ears:'point', size:72, mouth:'o', cls:'float', label:'your buddy, reading' }) : '') +
      '<div><h3 style="margin:0 0 4px">' + esc(title) + '</h3><p class="small" style="margin:0" data-line>' + esc(lines[0]) + '<span class="op-dots"></span></p></div></div>';
    const line = el.querySelector('[data-line]');
    const t = setInterval(() => { i = (i + 1) % lines.length; line.innerHTML = esc(lines[i]) + '<span class="op-dots"></span>'; }, 2600);
    return () => { clearInterval(t); el.hidden = true; el.innerHTML = ''; };
  }
  async function runIntake(){
    if (S.busy) return;
    const n = S.links.length;
    if (n < 3 || n > 5) { $('#op-reels-err').innerHTML = '<div class="op-err" role="alert"><p>Add 3 to 5 Instagram reel links first.</p></div>'; linkIn.focus(); return; }
    sendIntake({ urls: S.links.map(l => l.url) }, 'reading your reels');
  }
  // one path for pasted links, synced reels and the "resend with what i typed" fallback
  async function sendIntake(body, doing){
    if (S.busy) return;
    clearError('#op-reels-err');
    S.busy = true; drawLinks(); igCount(); buddy('o');
    const hide = ['#op-reels-form', '#op-ig', '#op-or'];
    hide.forEach(s => { $(s).hidden = true; }); $('#op-reels-out').innerHTML = '';
    const stop = waitBox($('#op-reels-wait'), WAIT_LINES, 'reading your reels');
    try {
      const r = await api('/api/intake', { method:'POST', body, timeout: 120000 });
      if (!r || (!Array.isArray(r.reels) && !r.profile)) throw apiError('json');
      S.intake = r; S.intakeOpen = false; S.fill = {}; S.igSel = []; if (S.me) S.me.intake = r;
      stop(); buddy(); drawStrip(); drawIntake(r);
      const out = $('#op-reels-out'); out.setAttribute('tabindex', '-1'); out.focus({ preventScroll:true });
    } catch (e) {
      stop(); hide.forEach(s => { $(s).hidden = false; });
      if (S.intake) drawIntake(S.intake);
      showError('#op-reels-err', e, () => sendIntake(body, doing), doing);
    } finally { S.busy = false; drawLinks(); igCount(); }
  }
  // "12,400" / "12.4k" / "1.2m" -> 12400; '' -> null; NaN when unreadable
  function parseViews(v){
    const t = String(v || '').trim().toLowerCase().replace(/[\s,]/g, '').replace(/views?$/, '');
    if (!t) return null;
    const m = t.match(/^(\d+(?:\.\d+)?)([km]?)$/);
    return m ? Math.round(parseFloat(m[1]) * (m[2] === 'k' ? 1e3 : m[2] === 'm' ? 1e6 : 1)) : NaN;
  }
  // resend the same reels; for the ones we could not read, send what the creator typed
  function resendTyped(){
    const reels = arr(S.intake && S.intake.reels), urls = [], reel_ids = [], problems = [];
    reels.forEach((r, i) => {
      if (r.source === 'ig_api' && r.id) { reel_ids.push(r.id); return; }
      if (r.source === 'typed') { urls.push({ url: r.url, caption: r.caption || undefined, views: has(r.views) ? r.views : undefined }); return; }
      if (r.ok === false) {
        const cap = (($('#op-fc-' + i) || {}).value || '').trim(), raw = ($('#op-fv-' + i) || {}).value, views = parseViews(raw);
        if (Number.isNaN(views)) { problems.push(['#op-fv-' + i, 'Reel ' + (i + 1) + ': type the views as a number, like 12400 or 12.4k.']); return; }
        if (!cap && views === null) { urls.push(r.url); return; }
        const item = { url: r.url }; if (cap) item.caption = cap.slice(0, 2200); if (views !== null) item.views = views;
        urls.push(item); return;
      }
      urls.push(r.url);
    });
    const box = $('#op-fill-err'); if (box) box.innerHTML = '';
    if (problems.length) { if (box) box.innerHTML = '<div class="op-err" role="alert"><p>' + problems.map(p => esc(p[1])).join('<br>') + '</p></div>'; const f = $(problems[0][0]); if (f) f.focus(); return; }
    const body = {}; if (urls.length) body.urls = urls; if (reel_ids.length) body.reel_ids = reel_ids;
    sendIntake(body, 'reading your reels again');
  }
  function statLine(r){
    const bits = [];
    if (has(r.views)) bits.push('<span><b>' + fmtInt(r.views) + '</b> views</span>');
    if (has(r.likes)) bits.push('<span><b>' + fmtInt(r.likes) + '</b> likes</span>');
    if (has(r.comments)) bits.push('<span><b>' + fmtInt(r.comments) + '</b> comments</span>');
    if (has(r.reach)) bits.push('<span><b>' + fmtInt(r.reach) + '</b> reached</span>');
    if (has(r.shares)) bits.push('<span><b>' + fmtInt(r.shares) + '</b> shares</span>');
    if (has(r.saved)) bits.push('<span><b>' + fmtInt(r.saved) + '</b> saves</span>');
    if (r.posted_at) { const d = new Date(r.posted_at); if (!isNaN(d)) bits.push('<span>posted ' + esc(d.toLocaleDateString('en-US', { month:'short', day:'numeric', year:'numeric' })) + '</span>'); }
    return bits.length ? '<div class="op-stats">' + bits.join('') + '</div>' : '<div class="op-stats"><span>likes not public</span></div>';
  }
  function drawIntake(it){
    const reels = arr(it.reels), p = it.profile || {};
    const recs = arr(p.recommended_angles);
    const score = has(p.score_0_100) ? Math.max(0, Math.min(100, num(p.score_0_100))) : null;
    const list = (title, xs) => arr(xs).length ? '<div><span class="label">' + title + '</span><ul class="dots">' + arr(xs).map(x => '<li>' + esc(x) + '</li>').join('') + '</ul></div>' : '';
    $('#op-reels-out').innerHTML =
      (it.mock ? '<p class="op-note">Sample read: the AI is off in this demo, so this profile is a realistic example, not your real reels.</p>' : '') +
      '<div class="card hero-ring" style="margin:18px 0 20px">' +
        '<div class="row" style="justify-content:space-between;align-items:flex-start"><div style="flex:1 1 300px;min-width:0"><span class="label">your creator profile</span><h3 style="margin-bottom:6px">' + esc(p.voice || 'your voice') + '</h3>' +
        (arr(p.best_fit_formats).length ? '<div class="op-tags"><span class="small dim">best fit:</span>' + arr(p.best_fit_formats).map(id => '<span class="chip sky">' + esc(fmtName(id)) + '</span>').join('') + '</div>' : '') + '</div>' +
        (score !== null ? '<div style="min-width:140px"><span class="label">profile score</span><div class="op-score"><span class="num">' + Math.round(score) + '</span><small>/ 100</small></div><div class="meter" style="margin-top:6px" role="img" aria-label="score ' + Math.round(score) + ' out of 100"><span style="width:' + score + '%;background:var(--sky)"></span></div></div>' : '') + '</div>' +
        '<div class="grid g2" style="margin-top:18px">' + list('strengths', p.strengths) + list('gaps to work on', p.gaps) + '</div>' +
        (recs.length ? '<div style="margin-top:10px"><span class="label">angles we would start with</span><ul class="dots">' + recs.map(a => '<li><b>' + esc(a.title) + '</b> <span class="dim">(' + esc(fmtName(a.format_id)) + ')</span> ' + esc(a.why) + '</li>').join('') + '</ul></div>' : '') +
      '</div>' +
      '<h3>reel by reel</h3><div class="grid g3">' + reels.map((r, i) => {
        const href = safeUrl(r.url);
        if (r.ok === false) {
          const d = S.fill[i] || {};
          return '<div class="card quiet op-reel"><span class="st no">could not read</span><p class="small">' + esc(r.notes || 'This one is private, deleted or not a reel. Swap it for another if you like.') + '</p>' + (href ? '<a class="op-a" href="' + esc(href) + '" target="_blank" rel="noopener noreferrer nofollow">open reel ' + (i + 1) + '</a>' : '') +
            '<div class="op-fill"><p class="small" style="margin:4px 0 0">Instagram hid this one from us. Type what you see on it:</p>' +
            '<label for="op-fc-' + i + '">caption</label><textarea id="op-fc-' + i + '" data-fill="' + i + '" data-k="cap" rows="3" maxlength="2200" placeholder="paste the caption">' + esc(d.cap || '') + '</textarea>' +
            '<label for="op-fv-' + i + '">views</label><input id="op-fv-' + i + '" data-fill="' + i + '" data-k="views" inputmode="decimal" autocomplete="off" maxlength="20" placeholder="like 12400 or 12.4k" value="' + esc(d.views || '') + '"></div></div>';
        }
        const src = r.source === 'ig_api' ? '<span class="chip sage">from your account</span>' : r.source === 'typed' ? '<span class="chip">you typed this</span>' : '';
        return '<div class="card quiet op-reel"><div class="row" style="gap:6px">' + src + (r.format_guess ? '<span class="chip sky">' + esc(fmtById(r.format_guess) ? fmtName(r.format_guess) : r.format_guess) + '</span>' : '') + (r.style ? '<span class="chip">' + esc(r.style) + '</span>' : '') + (has(r.on_camera) ? '<span class="chip">' + (r.on_camera === true ? 'on camera' : r.on_camera === false ? 'off camera' : esc(r.on_camera)) + '</span>' : '') + '</div>' +
          '<span class="label" style="margin:4px 0 0">hook</span><p class="hook">' + esc(r.hook || 'no clear hook found') + '</p>' + statLine(r) +
          (r.notes ? '<p class="small">' + esc(r.notes) + '</p>' : '') +
          (href ? '<a class="op-a" href="' + esc(href) + '" target="_blank" rel="noopener noreferrer nofollow">open reel ' + (i + 1) + '</a>' : '') + '</div>';
      }).join('') + '</div>' +
      (reels.some(r => r.ok === false) ? '<div class="card" style="margin-top:14px;background:#fbecb5"><p style="margin:0;color:var(--ink)">We could not read ' + reels.filter(r => r.ok === false).length + ' of your reels. Type the caption and view count on each one above, then send them again. Your profile gets much sharper.</p>' +
        '<div id="op-fill-err"></div><div class="op-actions" style="margin-top:12px"><button class="btn" type="button" id="op-resend">resend with what i typed</button></div></div>' : '') +
      '<div class="op-actions"><button class="btn hero" type="button" id="op-to-angles">pick my angles</button><button class="btn ghost sm" type="button" id="op-redo">try different reels</button></div>';
    $('#op-to-angles').addEventListener('click', () => go(3));
    $('#op-redo').addEventListener('click', () => { S.intakeOpen = true; ['#op-reels-form', '#op-ig', '#op-or'].forEach(s => { $(s).hidden = false; }); drawIg(); loadIg(); linkIn.focus(); });
    const rs = $('#op-resend'); if (rs) rs.addEventListener('click', resendTyped);
    $('#op-reels-out').querySelectorAll('[data-fill]').forEach(el => el.addEventListener('input', () => {
      const i = el.dataset.fill; S.fill[i] = S.fill[i] || {}; S.fill[i][el.dataset.k] = el.value;
    }));
  }

  /* ---------- 3 angles ---------- */
  function recInfo(fid){
    const p = (S.intake && S.intake.profile) || {};
    const rec = arr(p.recommended_angles).filter(a => a.format_id === fid);
    const best = arr(p.best_fit_formats);
    return { on: best.length ? best.includes(fid) : rec.length > 0, list: rec };
  }
  function ruleList(rules){
    const must = arr(rules).filter(r => r.severity === 'must'), should = arr(rules).filter(r => r.severity !== 'must');
    return (must.length ? '<ul class="op-rules">' + must.map(r => '<li><span class="st hot">must</span><span>' + ruleHtml(r.text) + '</span></li>').join('') + '</ul>' : '') +
      (should.length ? '<ul class="op-rules">' + should.map(r => '<li><span class="st">should</span><span>' + ruleHtml(r.text) + '</span></li>').join('') + '</ul>' : '');
  }
  RENDER.angles = function(){
    const body = $('#op-angles-body');
    const b = brief();
    if (!b || !formats().length) { body.innerHTML = '<p class="op-note">The brief is not loaded yet. Refresh in a minute.</p>'; return; }
    const p = persona();
    const fs = formats().slice().sort((x, y) => (recInfo(y.id).on ? 1 : 0) - (recInfo(x.id).on ? 1 : 0));
    const houses = arr(b.house_styles);
    body.innerHTML = '<p>' + (p ? 'Written for <b>' + esc(p.label) + '</b>. ' : '') + 'Each one has a hook, a beat sheet and the rules we check. The ones marked for you came from your reels.</p>' +
      '<div class="grid g3" style="align-items:start;margin-top:18px">' + fs.map(f => {
        const a = angleFor(f, p), rec = recInfo(f.id), len = arr(f.length_sec);
        const hooks = arr(a.hook_examples).length ? arr(a.hook_examples) : arr(f.hooks).slice(0, 3);
        return '<article class="card op-fmt' + (rec.on ? ' rec' : '') + '" aria-label="' + esc(f.name) + (rec.on ? ', recommended for you' : '') + '">' +
          '<div class="row" style="gap:6px">' + (len.length === 2 ? '<span class="chip">' + esc(len[0]) + '&ndash;' + esc(len[1]) + ' seconds</span>' : '') + (rec.on ? '<span class="chip sky">recommended for you</span>' : '') + '</div>' +
          '<div><h3>' + esc(f.name) + '</h3><p class="small">' + esc(f.one_line) + '</p></div>' +
          rec.list.map(r => '<p class="small" style="color:var(--ink)"><b>Why you:</b> ' + esc(r.why) + '</p>').join('') +
          '<div class="op-angle"><span class="label">your angle</span><h4>' + esc(a.title) + '</h4><p class="small">' + esc(a.prompt) + '</p></div>' +
          (arr(f.beats).length ? '<div><span class="label">beats</span><ol class="op-beats">' + arr(f.beats).map(x => '<li><b>' + esc(x.t) + '</b> ' + esc(x.do) + '</li>').join('') + '</ol></div>' : '') +
          (hooks.length ? '<div><span class="label">hooks you could open with</span><ul class="dots">' + hooks.map(h => '<li>' + esc(h) + '</li>').join('') + '</ul></div>' : '') +
          (f.cta ? '<p class="small"><b>End on:</b> ' + esc(f.cta) + '</p>' : '') +
          (arr(f.rules).length ? '<div><span class="label">the rules we check</span>' + ruleList(f.rules) + '</div>' : '') +
          ((f.why_it_works || arr(f.evidence).length) ? '<details class="op-more"><summary>why it works</summary>' + (f.why_it_works ? '<p class="small">' + esc(f.why_it_works) + '</p>' : '') +
            (arr(f.evidence).length ? '<ul class="dots" style="margin-top:8px">' + arr(f.evidence).map(ev => { const u = safeUrl(ev.url); return '<li class="small">' + (u ? '<a class="op-a" href="' + esc(u) + '" target="_blank" rel="noopener noreferrer nofollow">' + esc(ev.creator || 'example') + '</a>' : '<b>' + esc(ev.creator || 'example') + '</b>') + (ev.product ? ' for ' + esc(ev.product) : '') + (ev.platform ? ' on ' + esc(ev.platform) : '') + (ev.note ? ': ' + esc(ev.note) : '') + '</li>'; }).join('') + '</ul>' : '') + '</details>' : '') +
          '<button class="btn ' + (rec.on ? 'hero' : '') + '" type="button" data-shoot="' + esc(f.id) + '">shoot this one</button></article>';
      }).join('') + '</div>' +
      (arr(b.global_rules).length ? '<div class="card quiet" style="margin-top:20px"><h4>rules for every reel</h4>' + ruleList(b.global_rules) + '</div>' : '') +
      (houses.length ? '<div style="margin-top:30px"><div class="row" style="gap:10px;margin-bottom:6px"><h3 style="margin:0">town house styles</h3><span class="op-lock">' + LOCK + 'proprietary</span></div>' +
        '<p class="small">Our own editing styles, proprietary. Send us your raw take and we edit it into one of these, if you want. You still post it from your handle.</p>' +
        '<div class="op-houses" role="list">' + houses.map(h => '<div class="op-house" role="listitem"><span class="op-lock">' + LOCK + 'town only</span><h4>' + esc(String(h.name || '').replace(/^town house style:\s*/i, '')) + '</h4><p>' + esc(h.one_line) + '</p>' +
          (arr(h.fits).length ? '<div class="op-tags">' + arr(h.fits).map(id => '<span class="chip sky">' + esc(fmtName(id)) + '</span>').join('') + '</div>' : '') + '</div>').join('') + '</div></div>' : '');
    body.querySelectorAll('[data-shoot]').forEach(btn => btn.addEventListener('click', () => { S.angleKey = btn.dataset.shoot + '::0'; go(4); }));
  };

  /* ---------- 4 shoot ---------- */
  function angleOptions(){
    const p = persona(); const out = [];
    formats().forEach(f => {
      out.push({ key: f.id + '::0', format_id: f.id, title: angleFor(f, p).title, label: f.name + ': ' + angleFor(f, p).title });
      recInfo(f.id).list.forEach((r, i) => { if (r.title && r.title !== angleFor(f, p).title) out.push({ key: f.id + '::r' + i, format_id: f.id, title: r.title, label: f.name + ': ' + r.title + ' (from your reels)' }); });
    });
    return out;
  }
  function currentAngle(){ const o = angleOptions(); return o.find(x => x.key === S.angleKey) || o[0] || null; }
  RENDER.shoot = function(){
    const opts = angleOptions(), sel = $('#op-angle');
    if (!opts.length) { sel.innerHTML = '<option value="">brief not loaded yet</option>'; }
    else {
      if (!opts.some(o => o.key === S.angleKey)) S.angleKey = opts[0].key;
      sel.innerHTML = opts.map(o => '<option value="' + esc(o.key) + '"' + (o.key === S.angleKey ? ' selected' : '') + '>' + esc(o.label) + '</option>').join('');
    }
    $('#op-max-mb').textContent = Math.round(MAX_BYTES / 1048576);
    angleSummary();
    if (!$('#op-script').value && S.lastShoot.script) $('#op-script').value = S.lastShoot.script;
    if (!$('#op-capdraft').value && S.lastShoot.cap) $('#op-capdraft').value = S.lastShoot.cap;
  };
  function angleSummary(){
    const a = currentAngle(); const el = $('#op-angle-sum');
    if (!a) { el.textContent = ''; return; }
    const f = fmtById(a.format_id) || {}; const len = arr(f.length_sec);
    el.textContent = (len.length === 2 ? 'Aim for ' + len[0] + ' to ' + len[1] + ' seconds. ' : '') + (arr(f.beats)[0] ? 'Open with: ' + arr(f.beats)[0].do : '');
  }
  $('#op-angle').addEventListener('change', e => { S.angleKey = e.target.value; angleSummary(); });
  $('#op-take-back').addEventListener('click', () => go(3));
  function extOf(name){ const m = String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/); return m ? m[1] : ''; }
  function typeOf(file){
    if (/^video\/(mp4|quicktime|webm)$/.test(file.type)) return file.type;
    return { mp4:'video/mp4', m4v:'video/mp4', mov:'video/quicktime', webm:'video/webm' }[extOf(file.name)] || '';
  }
  $('#op-file').addEventListener('change', e => {
    const f = e.target.files && e.target.files[0]; const msg = $('#op-file-msg');
    clearError('#op-take-err');
    if (!f) return;
    const type = typeOf(f);
    if (!type) { msg.textContent = 'That is not an mp4, mov or webm file. Export it as mp4 and pick it again.'; e.target.value = ''; return; }
    if (f.size > MAX_BYTES) { msg.textContent = 'That file is ' + Math.round(f.size / 1048576) + 'MB. The limit is ' + Math.round(MAX_BYTES / 1048576) + 'MB, so export a smaller copy (1080p is plenty).'; e.target.value = ''; return; }
    setFile(f);
    msg.textContent = f.name.slice(0, 60) + ', ' + (f.size / 1048576).toFixed(1) + 'MB. Looks good.';
  });
  function setFile(f){
    if (S.url) { try { URL.revokeObjectURL(S.url); } catch (e) {} }
    S.file = f; S.url = URL.createObjectURL(f); S.frames = []; S.framesFor = null; S.duration = 0;
    const pv = $('#op-preview'); pv.src = S.url; $('#op-preview-card').hidden = false;
    $('#op-frames').innerHTML = ''; $('#op-work').hidden = true;
  }
  function work(label, msg, p){
    $('#op-work').hidden = false; $('#op-work-label').textContent = label;
    $('#op-work-msg').textContent = msg || '';
    const pr = $('#op-prog'), bar = $('#op-prog-bar');
    if (p === null || p === undefined) { pr.hidden = true; return; }
    pr.hidden = false; const v = Math.round(Math.max(0, Math.min(1, p)) * 100);
    if (bar.getAttribute('aria-valuenow') !== String(v)) { bar.setAttribute('aria-valuenow', v); bar.firstElementChild.style.width = v + '%'; }
  }
  function drawFrames(scan){
    const ol = $('#op-frames');
    ol.classList.toggle('scan', !!scan);
    ol.innerHTML = S.frames.map((f, i) => '<li style="--i:' + i + '"><img alt="frame at ' + f.t.toFixed(1) + ' seconds" src="data:image/jpeg;base64,' + f.data + '">' + mmss(f.t) + '.' + Math.floor((f.t % 1) * 10) + '</li>').join('');
  }
  function once(el, ev, ms){
    return new Promise((res, rej) => {
      let t;
      const ok = () => { cl(); res(true); };
      const bad = () => { cl(); rej(apiError('video', 0, 'Your browser could not open this video. If it is a mov from an iPhone, export it as mp4 (most compatible) and try again.')); };
      function cl(){ el.removeEventListener(ev, ok); el.removeEventListener('error', bad); clearTimeout(t); }
      el.addEventListener(ev, ok); el.addEventListener('error', bad);
      t = setTimeout(() => { cl(); res(false); }, ms);
    });
  }
  async function extractFrames(){
    const v = $('#op-grab'); v.muted = true; v.playsInline = true;
    v.src = S.url; v.load();
    if (!(await once(v, 'loadedmetadata', 20000))) throw apiError('video', 0, 'Your video took too long to open. Try a shorter or smaller file.');
    let d = v.duration;
    if (!isFinite(d) || !d) { // some webm files only learn their length after a far seek
      v.currentTime = 1e7; await once(v, 'durationchange', 6000); d = v.duration; v.currentTime = 0; await once(v, 'seeked', 4000);
    }
    if (!isFinite(d) || !d) throw apiError('video', 0, 'We could not tell how long this video is. Export it as mp4 and try again.');
    if (v.readyState < 2) await once(v, 'loadeddata', 15000);
    const w0 = v.videoWidth, h0 = v.videoHeight;
    if (!w0 || !h0) throw apiError('video', 0, 'This file has no picture we can read. Export it as mp4 and try again.');
    // longest side <= 640px (contract), so 20 vertical frames stay well under Vercel's 4.5MB body limit
    const sc = Math.min(1, 640 / Math.max(w0, h0)), W = Math.round(w0 * sc), H = Math.round(h0 * sc);
    const cv = $('#op-canvas'); cv.width = W; cv.height = H; const ctx = cv.getContext('2d');
    const hook = [0.5, 2].filter(t => t < d - 0.05);
    const n = Math.max(1, MAX_FRAMES - hook.length), even = [];
    for (let i = 0; i < n; i++) even.push(d * (i + 0.5) / n);
    let times = hook.concat(even).map(t => Math.min(Math.max(0, t), Math.max(0, d - 0.05))).sort((a, b) => a - b);
    times = times.filter((t, i) => i === 0 || t - times[i - 1] >= 0.2).slice(0, MAX_FRAMES);
    const frames = [];
    for (let i = 0; i < times.length; i++) {
      const t = times[i];
      v.currentTime = t;
      const ok = await once(v, 'seeked', 8000);
      if (!ok) continue;
      ctx.drawImage(v, 0, 0, W, H);
      const url = cv.toDataURL('image/jpeg', 0.7);
      frames.push({ t: Math.round(t * 10) / 10, data: url.slice(url.indexOf(',') + 1) });
      S.frames = frames; drawFrames(false);
      work('grabbing frames', 'Frame ' + (i + 1) + ' of ' + times.length + '. This stays on your device until you send it.', (i + 1) / times.length);
    }
    v.removeAttribute('src'); v.load();
    if (frames.length < 3) throw apiError('video', 0, 'We could only grab ' + frames.length + ' frames from this video. Export it as mp4 and try again.');
    return { frames, duration: d };
  }
  function putFile(url, file, type, onProg){
    return new Promise((res, rej) => {
      const x = new XMLHttpRequest();
      x.open('PUT', url); x.setRequestHeader('content-type', type); x.timeout = 20 * 60 * 1000;
      x.upload.onprogress = e => { if (e.lengthComputable) onProg(e.loaded / e.total); };
      x.onload = () => (x.status >= 200 && x.status < 300) ? res() : rej(apiError('upload', x.status));
      x.onerror = () => rej(apiError('network'));
      x.ontimeout = () => rej(apiError('timeout'));
      x.send(file);
    });
  }
  $('#op-take').addEventListener('submit', e => { e.preventDefault(); submitTake(); });
  async function submitTake(){
    if (S.busy) return;
    const errBox = $('#op-take-err'); clearError(errBox);
    const a = currentAngle(), script = $('#op-script').value.trim(), cap = $('#op-capdraft').value.trim();
    S.lastShoot = { script, cap };
    const problems = [];
    if (!a) problems.push(['#op-angle', 'Pick an angle first.']);
    if (!S.file) problems.push(['#op-file', 'Pick your video file.']);
    if (script.length < 20) problems.push(['#op-script', 'Paste what you said in the video (at least a sentence or two).']);
    if (problems.length) { errBox.innerHTML = '<div class="op-err" role="alert"><p>' + problems.map(p => esc(p[1])).join('<br>') + '</p></div>'; const f = $(problems[0][0]); if (f) f.focus(); return; }
    const btn = $('#op-take-go'); S.busy = true; btn.disabled = true; buddy('o');
    let stage = 'grabbing frames from your video';
    try {
      if (S.framesFor !== S.file || !S.frames.length) {
        work('grabbing frames', 'Opening your video…', 0);
        const r = await extractFrames(); S.frames = r.frames; S.duration = r.duration; S.framesFor = S.file;
      }
      const f = fmtById(a.format_id), len = arr(f && f.length_sec);
      stage = 'getting an upload link';
      work('uploading', 'Getting an upload link…', 0);
      const type = typeOf(S.file);
      const fname = S.file.name.replace(/[^A-Za-z0-9._-]+/g, '_').slice(-80) || ('take.' + (extOf(S.file.name) || 'mp4'));
      const up = await api('/api/upload-url', { method:'POST', body:{ filename: fname, content_type: type } });
      let uploaded = false;
      if (up.signed_url && safeUrl(up.signed_url)) {
        stage = 'uploading your video';
        let last = -1;
        await putFile(up.signed_url, S.file, type, p => { const v = Math.floor(p * 100); if (v !== last) { last = v; work('uploading', 'Uploading your video: ' + v + '%', p); } });
        uploaded = true;
      }
      stage = 'checking your take';
      drawFrames(true);
      work('checking against the brief', (uploaded ? 'Uploaded. ' : '') + 'Watching your frames and reading your script. Usually under a minute.' + (len.length === 2 && (S.duration < len[0] - 1 || S.duration > len[1] + 1) ? ' Heads up: your video is ' + Math.round(S.duration) + 's and this format aims for ' + len[0] + ' to ' + len[1] + 's.' : ''), null);
      const body = { format_id: a.format_id, angle_title: a.title, transcript: script, frames: S.frames, duration_sec: Math.round(S.duration * 10) / 10 };
      if (uploaded && up.path) body.video_path = up.path;
      if (cap) body.caption_draft = cap;
      const r = await api('/api/check', { method:'POST', body, timeout: 180000 });
      if (!r || !r.verdict) throw apiError('json');
      S.check = Object.assign({}, r, { format_id: a.format_id, angle_title: a.title, angle_key: a.key, creator_id: S.auth && S.auth.creator_id, at: Date.now() });
      store('ugc-check', S.check);
      if (S.me) { S.me.submissions = arr(S.me.submissions).filter(s => (s.id || s.submission_id) !== r.submission_id).concat([{ id: r.submission_id, format_id: a.format_id, angle_title: a.title, verdict: r.verdict, score_0_100: r.score_0_100, suggested_caption: r.suggested_caption, created_at: new Date().toISOString() }]); }
      drawFrames(false); $('#op-work').hidden = true;
      go(5);
    } catch (e) {
      drawFrames(false);
      work('stopped', '', null);
      showError(errBox, e, submitTake, stage);
    } finally { S.busy = false; btn.disabled = false; }
  }

  /* ---------- 5 check ---------- */
  RENDER.check = function(){
    const c = S.check, body = $('#op-check-body');
    if (!c) { body.innerHTML = '<p class="op-note">No check yet. Shoot one first.</p>'; return; }
    const v = ['pass', 'fix', 'reject'].includes(c.verdict) ? c.verdict : 'fix';
    const head = { pass:'it passes. post it.', fix:'so close. a few fixes.', reject:'this one misses the brief.' }[v];
    const sub = { pass:'Nice work. Post it with the label on and paste the link in step six.', fix:'Fix the items below, then resubmit. Same angle, same brief.', reject:'Try a fresh take or a different angle. The notes below say why.' }[v];
    const st = s => s === 'pass' ? '<span class="st ok">pass</span>' : s === 'fail' ? '<span class="st no">fail</span>' : '<span class="st wait">fix</span>';
    const canSeek = !!S.url;
    const score = has(c.score_0_100) ? Math.round(Math.max(0, Math.min(100, num(c.score_0_100)))) : null;
    const rules = arr(c.rules).slice().sort((x, y) => ({ fail:0, fix:1, pass:2 }[x.status] ?? 1) - ({ fail:0, fix:1, pass:2 }[y.status] ?? 1));
    body.innerHTML =
      '<div class="op-verdict v-' + v + '" role="status">' + (TS.buddy ? TS.buddy({ color: v === 'pass' ? 'sage' : v === 'fix' ? 'hero' : 'clay', ears:'point', size:70, mouth: v === 'pass' ? 'smile' : v === 'fix' ? 'o' : 'flat', label:'buddy' }) : '') +
        '<div style="flex:1 1 240px;min-width:0"><span class="label">' + esc(fmtName(c.format_id)) + ': ' + esc(c.angle_title || '') + '</span><h2 class="cap" style="font-size:clamp(26px,3.4vw,36px)">' + head + '</h2><p>' + sub + '</p></div>' +
        (score !== null ? '<div class="num" aria-label="score ' + score + ' out of 100">' + score + '<span class="small dim" style="font-family:var(--sans)"> / 100</span></div>' : '') + '</div>' +
      (c.mock ? '<p class="op-note">Sample check: the AI is off in this demo, so these notes are an example, not a read of your video.</p>' : '') +
      (c.summary ? '<p style="color:var(--ink);max-width:70ch">' + esc(c.summary) + '</p>' : '') +
      '<div class="grid g2" style="align-items:start;margin-top:14px">' +
        '<div class="card quiet"><h3>the brief, rule by rule</h3>' + (rules.length ? '<ul class="op-rulelist">' + rules.map(r =>
          '<li>' + st(r.status) + '<div><p class="rt">' + ruleHtml(r.text || r.id) + '</p>' + (r.note ? '<p class="dim">' + esc(r.note) + '</p>' : '') + '</div>' +
          (has(r.at_sec) && isFinite(Number(r.at_sec)) ? '<button class="op-ts" type="button" data-seek="' + num(r.at_sec) + '"' + (canSeek ? '' : ' disabled title="your preview is gone after a reload"') + ' aria-label="jump to ' + mmss(r.at_sec) + ' in your video">' + mmss(r.at_sec) + '</button>' : '<span></span>') + '</li>').join('') + '</ul>' : '<p class="small">No rule notes came back.</p>') + '</div>' +
        '<div>' +
          (canSeek ? '<div class="card quiet" style="margin-bottom:14px"><span class="label">your take</span><video id="op-check-video" class="op-video" controls playsinline preload="metadata" src="' + esc(S.url) + '" aria-label="your video, click a timestamp to jump"></video></div>' : '') +
          (arr(c.fixes).length ? '<div class="card" style="margin-bottom:14px;background:#fbecb5"><h3>what to change</h3><ol class="steps">' + arr(c.fixes).map(x => '<li>' + esc(x) + '</li>').join('') + '</ol></div>' : '') +
          (c.suggested_caption ? '<div class="card quiet"><h3>suggested caption</h3><div class="op-cap" id="op-capout">' + esc(c.suggested_caption) + '</div><button class="btn sm" type="button" id="op-cap-copy">copy caption</button></div>' : '') +
        '</div></div>' +
      '<div class="op-actions">' +
        (v === 'pass' ? '<button class="btn hero" type="button" id="op-to-post">post it</button>' : '<button class="btn hero" type="button" id="op-resub">fix and resubmit</button>') +
        (v === 'reject' ? '<button class="btn" type="button" id="op-other">pick another angle</button>' : '') +
        (v === 'fix' && demoChecks() && c.submission_id && !postFor(c.submission_id) ? '<button class="btn ghost sm" type="button" id="op-demo-post">demo: post it anyway</button>' : '') +
        (v === 'pass' ? '<button class="btn ghost sm" type="button" id="op-resub">shoot another</button>' : '') +
      '</div>';
    body.querySelectorAll('[data-seek]').forEach(b => b.addEventListener('click', () => {
      const vid = $('#op-check-video'); if (!vid) return;
      const t = num(b.dataset.seek); vid.currentTime = t; vid.scrollIntoView({ block:'nearest', behavior:'smooth' }); vid.focus({ preventScroll:true });
    }));
    const cc = $('#op-cap-copy'); if (cc) cc.addEventListener('click', () => copy(cc, c.suggested_caption));
    const tp = $('#op-to-post'); if (tp) tp.addEventListener('click', () => go(6));
    const dp = $('#op-demo-post'); if (dp) dp.addEventListener('click', () => go(6));
    const rs = $('#op-resub'); if (rs) rs.addEventListener('click', () => { if (c.angle_key) S.angleKey = c.angle_key; else { const o = angleOptions().find(x => x.format_id === c.format_id && x.title === c.angle_title) || angleOptions().find(x => x.format_id === c.format_id); if (o) S.angleKey = o.key; } go(4); });
    const ot = $('#op-other'); if (ot) ot.addEventListener('click', () => go(3));
  };
  function copy(btn, text){
    if (TS.copy) return TS.copy(btn, text);
    try { navigator.clipboard.writeText(text); btn.textContent = 'copied'; } catch (e) {}
  }

  /* ---------- 6 post ---------- */
  const HOSTS = { instagram:/(^|\.)instagram\.com$/, tiktok:/(^|\.)tiktok\.com$/, linkedin:/(^|\.)linkedin\.com$/, youtube:/(^|\.)(youtube\.com|youtu\.be)$/, x:/(^|\.)(x\.com|twitter\.com)$/ };
  function platformOf(u){ try { const h = new URL(u).hostname.toLowerCase(); return Object.keys(HOSTS).find(k => HOSTS[k].test(h)) || ''; } catch (e) { return ''; } }
  RENDER.post = function(){
    const list = postable(), body = $('#op-post-body');
    if (!list.length) { body.innerHTML = '<p class="op-note">Nothing waiting to post. A take needs to pass the brief check first.</p>'; return; }
    const first = list[0];
    const capOf = s => s.suggested_caption || (S.check && S.check.submission_id === s.id ? S.check.suggested_caption : '') || '';
    body.innerHTML = '<div class="grid g2" style="align-items:start;margin-top:10px">' +
      '<div class="card quiet"><h3>before you hit share</h3><ol class="steps">' +
        '<li><b>Turn on the paid partnership label.</b> On Instagram: advanced settings, then "add paid partnership label". On TikTok: the content disclosure toggle. On LinkedIn, X and YouTube: add "#ad" or "paid partnership with Town" at the start of the caption.</li>' +
        '<li><b>Tag <code>@town</code></b> in the caption and on the video if the app lets you.</li>' +
        '<li><b>Use your caption.</b> Your own words are fine, keep the hook and the tag.</li>' +
        '<li><b>Keep it public</b> while views count toward bonuses' + (ugcPay() && ugcPay().milestone_window_days ? ' (the first ' + esc(ugcPay().milestone_window_days) + ' days)' : '') + '.</li>' +
      '</ol><div id="op-post-cap"></div></div>' +
      '<form class="card" id="op-pf" novalidate><h3>paste the live link</h3>' +
        (list.length > 1 ? '<div class="field"><label for="op-psub">which take?</label><select id="op-psub">' + list.map(s => '<option value="' + esc(s.id) + '">' + esc(fmtName(s.format_id) + ': ' + (s.angle_title || 'take')) + '</option>').join('') + '</select></div>' : '<p class="small">For <b>' + esc(fmtName(first.format_id)) + ': ' + esc(first.angle_title || 'your take') + '</b>.</p>') +
        '<div class="field"><label for="op-purl">link to the live post</label><input id="op-purl" type="url" inputmode="url" required autocomplete="off" placeholder="https://www.instagram.com/reel/..."></div>' +
        '<div class="field"><label for="op-pplat">platform</label><select id="op-pplat">' + PLATFORMS.map(p => '<option value="' + p[0] + '">' + p[1] + '</option>').join('') + '</select></div>' +
        '<label class="row" style="gap:10px;font-weight:400;margin-bottom:14px;flex-wrap:nowrap"><input type="checkbox" id="op-plabel" style="width:18px;height:18px;flex:none"> the paid partnership label is on and @town is tagged</label>' +
        '<div id="op-pf-err"></div><button class="btn hero" type="submit" id="op-pf-go">add to my tracker</button></form></div>';
    const drawCap = () => {
      const id = $('#op-psub') ? $('#op-psub').value : first.id; const s = list.find(x => x.id === id) || first; const cap = capOf(s);
      $('#op-post-cap').innerHTML = cap ? '<span class="label" style="margin-top:14px">your caption</span><div class="op-cap">' + esc(cap) + '</div><button class="btn sm" type="button" id="op-pcap-copy">copy caption</button>' : '';
      const b = $('#op-pcap-copy'); if (b) b.addEventListener('click', () => copy(b, cap));
    };
    drawCap(); if ($('#op-psub')) $('#op-psub').addEventListener('change', drawCap);
    $('#op-purl').addEventListener('input', e => { const p = platformOf(e.target.value.trim()); if (p) $('#op-pplat').value = p; });
    $('#op-pf').addEventListener('submit', e => { e.preventDefault(); submitPost(list); });
  };
  async function submitPost(list){
    if (S.busy) return;
    const box = $('#op-pf-err'); clearError(box);
    const id = $('#op-psub') ? $('#op-psub').value : list[0].id;
    const url = $('#op-purl').value.trim(), platform = $('#op-pplat').value;
    const href = safeUrl(url), host = platformOf(url);
    let msg = '';
    if (!href) msg = 'Paste the full link, starting with https://';
    else if (!host) msg = 'Paste the live link from Instagram, TikTok, LinkedIn, YouTube or X.';
    else if (host !== platform) msg = 'That link looks like ' + host + ', but you picked ' + platform + '. Switch one of them.';
    else if (!$('#op-plabel').checked) msg = 'Tick the box once the paid partnership label is on. Base pay depends on it.';
    if (msg) { box.innerHTML = '<div class="op-err" role="alert"><p>' + esc(msg) + '</p></div>'; return; }
    const btn = $('#op-pf-go'); S.busy = true; btn.disabled = true; buddy('o');
    try {
      const r = await api('/api/posts', { method:'POST', body:{ submission_id: id, url: href, platform } });
      if (S.me) S.me.posts = arr(S.me.posts).concat([r.post || { submission_id: id, url: href, platform, views: 0, ad_spend: 0 }]);
      go(7);
    } catch (e) { showError(box, e, () => submitPost(list), 'saving your link'); }
    finally { S.busy = false; btn.disabled = false; }
  }

  /* ---------- 7 tracker ---------- */
  function msBonus(views){ return milestones().filter(m => num(views) >= num(m.views)).reduce((a, m) => a + num(m.bonus), 0); }
  function trackBase(){ const p = ugcPay(), c = creator(); const t = p && c && p.tracks && p.tracks[c.track]; return t ? num(t.base_per_reel) : 0; }
  // mirrors the server rule: money is confirmed once the take passed, Town approved it and it is live; before that it is pending
  function estEarned(s, post){
    const p = ugcPay() || {};
    if (s.decision === 'rejected' || s.decision === 'changes' || s.verdict !== 'pass') return { v: 0, pending: false };
    const extra = post ?msBonus(post.views) + num(p.ad_spend_share) * num(post.ad_spend) : 0;
    const base = s.verdict === 'pass' ? trackBase() : 0;
    return { v: base + extra, pending: !(s.verdict === 'pass' && s.decision === 'approved' && post && post.url) };
  }
  function reviewChip(d){
    if (d === 'approved') return '<span class="st ok">approved</span>';
    if (d === 'changes') return '<span class="st wait">changes asked</span>';
    if (d === 'rejected') return '<span class="st no">not approved</span>';
    return '<span class="st">waiting for review</span>';
  }
  function verdictChip(v){ return v === 'pass' ? '<span class="st ok">passed</span>' : v === 'fix' ? '<span class="st wait">needs fixes</span>' : v === 'reject' ? '<span class="st no">missed brief</span>' : '<span class="st">checking</span>'; }
  RENDER.tracker = function(){ drawTracker(); refreshMe(); };
  $('#op-refresh').addEventListener('click', refreshMe);
  async function refreshMe(){
    const btn = $('#op-refresh'); btn.disabled = true; btn.textContent = 'refreshing…';
    clearError('#op-track-err');
    try { const me = await api('/api/me'); S.me = me; if (me.intake) S.intake = me.intake; drawStrip(); if (S.step === 7) drawTracker(); }
    catch (e) { showError('#op-track-err', e, refreshMe, 'loading your tracker'); }
    finally { btn.disabled = false; btn.textContent = 'refresh'; }
  }
  function drawTracker(){
    const e = (S.me && S.me.earnings) || {}, p = ugcPay() || {};
    // server: total = confirmed money; pending = on the way (not inside total)
    const total = num(e.total), pending = num(e.pending), both = total + pending;
    const ss = subs(), ps = posts();
    $('#op-kpis').innerHTML =
      '<div class="card hero-ring"><span class="label">earned, confirmed</span><div class="num">' + money(total) + '</div>' + (p.payout_day ? '<p class="small dim" style="margin:6px 0 0">paid on ' + esc(p.payout_day) + 's' + (has(p.payout_min) ? ' once over ' + money(p.payout_min) : '') + '</p>' : '') + '</div>' +
      '<div class="card quiet"><span class="label">pending</span><div class="num">' + money(pending) + '</div><p class="small dim" style="margin:6px 0 0">waiting for review or a post link</p></div>' +
      '<div class="card quiet"><span class="label">confirmed + pending</span><div class="num">' + money(both) + '</div></div>' +
      '<div class="card quiet"><span class="label">videos live</span><div class="num">' + ps.length + '</div><p class="small dim" style="margin:6px 0 0">' + ss.length + ' checked so far</p></div>';

    // videos
    const vbox = $('#op-t-videos');
    if (!ss.length && !ps.length) vbox.innerHTML = '<div class="card quiet"><p style="margin:0">No videos yet. Your first one is a few minutes away.</p><div class="op-actions"><button class="btn hero" type="button" data-go="' + (S.intake ? 4 : 2) + '">' + (S.intake ? 'shoot one' : 'start with your reels') + '</button></div></div>';
    else {
      const rows = ss.slice().reverse().map(s => {
        const post = postFor(s.id), ern = estEarned(s, post), href = post && safeUrl(post.url);
        return '<tr><td><b>' + esc(s.angle_title || 'your take') + '</b><div class="small dim">' + esc(fmtName(s.format_id)) + (s.created_at && !isNaN(new Date(s.created_at)) ? ', ' + esc(new Date(s.created_at).toLocaleDateString('en-US', { month:'short', day:'numeric' })) : '') + '</div>' + (s.note ? '<div class="small">' + esc(s.note) + '</div>' : '') + '</td>' +
          '<td>' + verdictChip(s.verdict) + (has(s.score) ? ' <span class="small dim">' + Math.round(num(s.score)) + '</span>' : '') + '</td><td>' + reviewChip(s.decision) + '</td>' +
          '<td>' + (href ? '<a class="op-a" href="' + esc(href) + '" target="_blank" rel="noopener noreferrer nofollow">' + esc(post.platform || 'live') + '</a>' : (canPost(s.verdict) && s.decision !== 'rejected' ? '<button class="btn sm" type="button" data-go="6">add link</button>' : '<span class="dim">not live</span>')) + '</td>' +
          '<td class="n">' + (post ? fmtInt(post.views) : '&ndash;') + '</td><td class="n">' + (post ? money(post.ad_spend) : '&ndash;') + '</td><td class="n">' + money(ern.v) + (ern.v && ern.pending ? '<div class="small dim">pending</div>' : '') + '</td></tr>';
      }).join('');
      vbox.innerHTML = '<div class="card quiet"><div class="tw"><table><caption class="vh">your videos</caption><thead><tr><th scope="col">video</th><th scope="col">brief check</th><th scope="col">review</th><th scope="col">post</th><th scope="col" class="n">views</th><th scope="col" class="n">ad spend</th><th scope="col" class="n">earned</th></tr></thead><tbody>' + rows + '</tbody></table></div>' +
        '<p class="small dim" style="margin:12px 0 0">Earned per video is worked out from the pay rules. It turns from pending to confirmed once the take passes, Town approves it and the post link is in. Views and ad spend update when we sync.</p></div>';
    }

    // earnings
    const ms = milestones();
    const postCards = ps.map(post => {
      const v = num(post.views), next = ms.find(m => num(m.views) > v), prevM = ms.filter(m => num(m.views) <= v).pop();
      const lo = prevM ? num(prevM.views) : 0, hi = next ? num(next.views) : lo, frac = next ? (v - lo) / Math.max(1, hi - lo) : 1;
      const s = ss.find(x => x.id === post.submission_id) || {};
      const href = safeUrl(post.url);
      return '<div class="card quiet"><div class="row" style="justify-content:space-between"><b style="font-weight:500">' + esc(s.angle_title || fmtName(s.format_id) || 'your post') + '</b>' + (href ? '<a class="op-a" href="' + esc(href) + '" target="_blank" rel="noopener noreferrer nofollow">open</a>' : '') + '</div>' +
        '<div class="op-stats" style="margin-top:6px"><span><b>' + fmtInt(v) + '</b> views</span><span>bonuses so far <b>' + money(msBonus(v)) + '</b></span></div>' +
        '<div class="op-ms"><div class="meter" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.round(frac * 100) + '" aria-label="progress to the next view milestone"><span style="width:' + Math.round(Math.min(1, frac) * 100) + '%"></span></div>' +
        '<p class="dim">' + (next ? fmtInt(hi - v) + ' views to ' + fmtInt(hi) + ', which adds ' + money(next.bonus) : (ms.length ? 'every milestone hit. legend.' : '')) + '</p></div></div>';
    }).join('');
    const refCount = num(p.referral_per_creator) ? Math.round(num(e.referral) / num(p.referral_per_creator)) : 0;
    $('#op-t-earn').innerHTML = '<div class="grid g2" style="align-items:start"><div class="card hero-ring"><h3>where it comes from</h3><ul class="op-break">' +
      '<li><span>Base pay for passed, approved, live reels</span><b>' + money(e.base) + '</b></li>' +
      '<li><span>View milestones</span><b>' + money(e.milestones) + '</b></li>' +
      '<li><span>' + (has(p.ad_spend_share) ? pct(p.ad_spend_share) + ' of ad spend' : 'ad spend share') + '</span><b>' + money(e.ad_share) + '</b></li>' +
      '<li><span>Referrals' + (refCount ? ' (' + refCount + ')' : '') + '</span><b>' + money(e.referral) + '</b></li>' +
      '<li class="tot"><span>Confirmed total</span><b>' + money(total) + '</b></li>' +
      '<li><span>Pending, on the way</span><b>' + money(pending) + '</b></li></ul>' +
      '<div style="margin-top:16px"><span class="label">confirmed vs pending</span><div class="meter" role="img" aria-label="' + money(total) + ' confirmed, ' + money(pending) + ' pending"><span style="width:' + (both ? Math.round(total / both * 100) : 0) + '%;background:var(--sage)"></span></div><p class="small" style="margin:6px 0 0"><span class="sw" style="background:var(--sage)"></span>' + money(total) + ' confirmed &nbsp; <span class="sw" style="background:var(--panel-2)"></span>' + money(pending) + ' pending</p></div>' +
      (arr(e.items).length ? '<details class="op-more" style="margin-top:14px"><summary>line by line</summary><ul class="op-break">' + arr(e.items).map(it => '<li><span>' + esc(it.label || it.kind) + (it.kind === 'pending' ? ' <span class="st wait">pending</span>' : '') + '</span><b>' + money(it.amount) + '</b></li>').join('') + '</ul></details>' : '') +
      '</div>' +
      '<div><h3>view milestones per post</h3>' + (postCards || '<p class="small">Once a post is live, its progress to the next bonus shows here.</p>') + '</div></div>';
    $('#op-t-earn').querySelectorAll('.card.quiet + .card.quiet').forEach(c => c.style.marginTop = '12px');

    // pay rules, straight from pay-config
    const tr = p.tracks || {};
    $('#op-t-rules').innerHTML = '<div class="grid g2" style="align-items:start"><div class="card"><h3>the pay</h3><ul class="dots">' +
      Object.keys(tr).map(k => '<li><b>' + money(tr[k].base_per_reel) + ' a reel</b> for ' + esc(tr[k].label || k) + (creator() && creator().track === k ? ' <span class="chip sky">you</span>' : '') + (has(tr[k].min_reels_month) ? '. Aim for ' + esc(tr[k].min_reels_month) + ' a month.' : '') + '</li>').join('') +
      (p.base_paid_when ? '<li>Base pay lands when the ' + esc(p.base_paid_when) + '.</li>' : '') +
      (num(p.ad_spend_share) ? '<li><b>' + pct(p.ad_spend_share) + ' of ad spend.</b> ' + esc(p.ad_spend_note || '') + '</li>' : '') +
      (has(p.referral_per_creator) ? '<li><b>' + money(p.referral_per_creator) + '</b> for each creator who joins with your link.</li>' : '') +
      (p.payout_day ? '<li>Payouts every ' + esc(p.payout_day) + (has(p.payout_min) ? ', once you are over ' + money(p.payout_min) : '') + '.</li>' : '') +
      '</ul></div>' +
      '<div class="card quiet"><h3>view milestones</h3><p class="small">' + (p.milestones_cumulative ? 'They stack: every milestone a post passes pays, not just the top one.' : 'You get the highest milestone a post reaches.') + (p.milestone_window_days ? ' Views count for the first ' + esc(p.milestone_window_days) + ' days.' : '') + '</p>' +
      (ms.length ? '<div class="tw"><table><thead><tr><th scope="col">views</th><th scope="col" class="n">bonus</th>' + (p.milestones_cumulative ? '<th scope="col" class="n">running total</th>' : '') + '</tr></thead><tbody>' +
        ms.map((m, i) => '<tr><td>' + fmtInt(m.views) + '</td><td class="n">+' + money(m.bonus) + '</td>' + (p.milestones_cumulative ? '<td class="n">' + money(ms.slice(0, i + 1).reduce((a, x) => a + num(x.bonus), 0)) + '</td>' : '') + '</tr>').join('') + '</tbody></table></div>' : '<p class="small">No milestones set.</p>') +
      '</div></div>';

    // referral
    const c = creator() || {};
    const link = location.origin + location.pathname.replace(/\.html$/, '') + '?ref=' + encodeURIComponent(String(c.handle || '').replace(/^@+/, ''));
    $('#op-t-ref').innerHTML = '<div class="card hero-ring" style="max-width:720px"><h3>your link</h3><p>Send it to a friend who runs a team or makes good content. When they join with it, you get ' + (has(p.referral_per_creator) ? '<b>' + money(p.referral_per_creator) + '</b>' : 'a referral bonus') + '.</p>' +
      (c.handle ? '<code class="op-reflink" id="op-ref-link">' + esc(link) + '</code><button class="btn sm" type="button" id="op-ref-copy">copy link</button>' : '<p class="op-note">Your handle is missing, so we cannot make a link yet.</p>') +
      '<div class="grid g3" style="margin-top:18px"><div><div class="num">' + refCount + '</div><p class="small">creators joined from your link</p></div><div><div class="num">' + money(e.referral) + '</div><p class="small">earned from referrals</p></div></div></div>';
    const rc = $('#op-ref-copy'); if (rc) rc.addEventListener('click', () => copy(rc, link));
    document.querySelectorAll('#op-tracker [data-go]').forEach(b => b.addEventListener('click', () => go(+b.dataset.go)));
  }

  boot();
})();
