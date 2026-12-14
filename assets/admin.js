/* Town Square ops console. Talks only to this site's own /api. The admin token lives in sessionStorage
   for this tab and goes out as x-admin-token. No keys in here. Every value from the API is escaped. */
(function(){
  'use strict';
  const TOKEN_KEY='ts-admin-token';
  const $=id=>document.getElementById(id);
  const S={config:null,pay:null,brief:null,creators:[],subs:[],posts:[],view:'queue',qFilter:'waiting',track:'all',search:''};

  /* ---------- escaping and safe links ---------- */
  const esc=v=>String(v==null?'':v).replace(/[&<>"'`=]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;','`':'&#96;','=':'&#61;'}[c]));
  function safeUrl(u){
    if(typeof u!=='string') return '';
    u=u.trim(); if(!u) return '';
    if(!/^https?:\/\//i.test(u)) u='https://'+u.replace(/^\/+/,'');
    try{ const x=new URL(u); return (x.protocol==='https:'||x.protocol==='http:')?x.href:''; }catch(e){ return ''; }
  }
  const link=(u,text)=>{ const s=safeUrl(u); return s?`<a class="h-link" href="${esc(s)}" target="_blank" rel="noopener noreferrer nofollow">${esc(text||s.replace(/^https?:\/\/(www\.)?/,''))}</a>`:esc(text||u||''); };
  const PROFILE={instagram:h=>'https://www.instagram.com/'+h+'/',tiktok:h=>'https://www.tiktok.com/@'+h,x:h=>'https://x.com/'+h,youtube:h=>'https://www.youtube.com/@'+h,linkedin:h=>'https://www.linkedin.com/in/'+h+'/'};
  function handleLink(c){
    const h=String(c&&c.handle||'').trim(); if(!h) return '<span class="dim">no handle</span>';
    if(/^https?:\/\//i.test(h)||/\.(com|net|io|co)\//i.test(h)) return link(h,h.replace(/^https?:\/\/(www\.)?/,'').slice(0,40));
    const bare=h.replace(/^@/,'');
    if(!/^[A-Za-z0-9._-]{1,60}$/.test(bare)) return esc(h);
    const plats=Array.isArray(c.platforms)?c.platforms.map(p=>String(p).toLowerCase()):[];
    const p=plats.find(x=>PROFILE[x])||'instagram';
    return link(PROFILE[p](encodeURIComponent(bare)),'@'+bare);
  }

  /* ---------- formatting ---------- */
  const n0=v=>Number.isFinite(+v)?Math.round(+v).toLocaleString('en-US'):'0';
  const money=v=>{ v=+v||0; const cents=Math.round(v*100)%100!==0; return '$'+v.toLocaleString('en-US',{minimumFractionDigits:cents?2:0,maximumFractionDigits:2}); };
  const pct=v=>Math.round(v*100)+'%';
  const ts=r=>{ const t=Date.parse(r&&(r.created_at||r.submitted_at||r.posted_at||r.updated_at)||''); return Number.isFinite(t)?t:0; };
  function ago(t){ if(!t) return ''; const d=(Date.now()-t)/1000; if(d<90) return 'just now'; if(d<3600) return Math.round(d/60)+' min ago'; if(d<86400) return Math.round(d/3600)+' h ago'; return Math.round(d/86400)+' d ago'; }
  const mmss=s=>{ s=+s; if(!Number.isFinite(s)) return ''; return Math.floor(s/60)+':'+String(Math.floor(s%60)).padStart(2,'0'); };
  function toast(t){ const el=document.createElement('div'); el.className='toast'; el.setAttribute('role','status'); el.textContent=t; document.body.appendChild(el); setTimeout(()=>el.remove(),2600); }

  /* ---------- lookups from the brief ---------- */
  const formats=()=>(S.brief&&Array.isArray(S.brief.formats))?S.brief.formats:[];
  const personas=()=>(S.brief&&Array.isArray(S.brief.personas))?S.brief.personas:[];
  const fmtName=id=>{ const f=formats().find(x=>x.id===id); return f?f.name:(id||'no format'); };
  const personaLabel=id=>{ const p=personas().find(x=>x.id===id); return p?p.label:(id||'no persona'); };
  const TRACK={operator:{t:'operator',c:'lilac',fill:'#c9b6e6'},genz:{t:'gen z',c:'sky',fill:'#a9c8ea'}};
  const trackChip=t=>`<span class="chip ${TRACK[t]?TRACK[t].c:''}">${esc(TRACK[t]?TRACK[t].t:(t||'no track'))}</span>`;

  /* ---------- shape helpers (defensive: rows may come flat or nested) ---------- */
  const creatorById=id=>S.creators.find(c=>c.id===id)||null;
  const creatorOf=s=>(s&&s.creator&&typeof s.creator==='object')?s.creator:creatorById(s&&(s.creator_id||s.creatorId));
  const checkOf=s=>(s&&s.check&&typeof s.check==='object')?s.check:(s||{});
  const verdictOf=s=>{ const c=checkOf(s); return c.verdict||s.verdict||''; };
  const scoreOf=s=>{ const c=checkOf(s); const v=c.score_0_100!=null?c.score_0_100:s.score_0_100; return v==null?null:+v; };
  const DECISIONS=['approved','changes','rejected'];
  function decisionOf(s){
    const d=s&&(s.review_status||s.decision||s.review_decision||s.admin_decision||(s.review&&s.review.decision));
    if(DECISIONS.includes(d)) return d;
    return DECISIONS.includes(s&&s.status)?s.status:'';
  }
  const noteOf=s=>s&&(s.review_note||s.note||s.admin_note||(s.review&&s.review.note))||'';
  const intakeOf=c=>{ const i=c&&(c.intake||c.intake_profile); const p=i&&(i.profile||i); return p||{}; };
  const intakeScore=c=>{ const p=intakeOf(c); const v=p.score_0_100!=null?p.score_0_100:(c&&(c.intake_score!=null?c.intake_score:c.score_0_100)); return v==null?null:+v; };
  const bestFit=c=>{ const p=intakeOf(c); const b=p.best_fit_formats||(c&&c.best_fit_formats); return Array.isArray(b)?b:[]; };
  const normHandle=h=>String(h||'').trim().toLowerCase().replace(/^@/,'');

  /* ---------- earnings math, straight from pay-config.ugc ---------- */
  function ugc(){ return (S.pay&&S.pay.ugc)||null; }
  function milestonesFor(views){
    const u=ugc(); if(!u) return 0;
    const hit=(u.cpm_milestones||[]).filter(m=>(+views||0)>=m.views);
    if(!hit.length) return 0;
    return u.milestones_cumulative===false?Math.max(...hit.map(m=>m.bonus)):hit.reduce((a,m)=>a+m.bonus,0);
  }
  function nextMilestone(views){
    const u=ugc(); if(!u) return null;
    return (u.cpm_milestones||[]).slice().sort((a,b)=>a.views-b.views).find(m=>(+views||0)<m.views)||null;
  }
  const subById=id=>S.subs.find(s=>s.id===id)||null;
  function baseEligible(sub){ return !!sub && verdictOf(sub)==='pass' && decisionOf(sub)==='approved'; }
  function basePer(creator){ const u=ugc(); const t=u&&creator&&u.tracks&&u.tracks[creator.track]; return t?(+t.base_per_reel||0):0; }
  // base counts once per submission, on the first post with a url
  function basePostIds(){
    const seen=new Set(), ids=new Set();
    S.posts.slice().sort((a,b)=>ts(a)-ts(b)).forEach(p=>{
      if(!p.url||!p.submission_id||seen.has(p.submission_id)) return;
      const sub=subById(p.submission_id); if(!baseEligible(sub)) return;
      seen.add(p.submission_id); ids.add(p.id);
    });
    return ids;
  }
  function postCreator(p){ if(p.creator&&typeof p.creator==='object') return p.creator; const sub=subById(p.submission_id); return creatorById(p.creator_id)||(sub&&creatorOf(sub)); }
  function postEarnings(p,baseIds){
    const u=ugc()||{}; const c=postCreator(p);
    const base=baseIds.has(p.id)?basePer(c):0;
    const ms=milestonesFor(p.views);
    const ad=(+u.ad_spend_share||0)*(+p.ad_spend||0);
    // same rule as the server (api/_lib/earnings.js): milestones and ad share only count once the reel passed and was approved
    const paid=baseEligible(subById(p.submission_id));
    return {base,milestones:ms,ad_share:ad,paid,total:paid?base+ms+ad:0};
  }
  function creatorStats(c){
    const baseIds=basePostIds();
    const subs=S.subs.filter(s=>{ const x=creatorOf(s); return x&&x.id===c.id; });
    const posts=S.posts.filter(p=>{ const x=postCreator(p); return x&&x.id===c.id; });
    let total=posts.reduce((a,p)=>a+postEarnings(p,baseIds).total,0);
    const h=normHandle(c.handle); const u=ugc();
    const refs=h?S.creators.filter(o=>o.id!==c.id&&normHandle(o.ref)===h).length:0;
    total+=refs*((u&&+u.referral_per_creator)||0);
    return {subs:subs.length,posts:posts.length,refs,total};
  }

  /* ---------- api ---------- */
  const getToken=()=>{ try{ return sessionStorage.getItem(TOKEN_KEY)||''; }catch(e){ return ''; } };
  const setToken=t=>{ try{ t?sessionStorage.setItem(TOKEN_KEY,t):sessionStorage.removeItem(TOKEN_KEY); }catch(e){} };
  class AuthError extends Error{}
  async function api(path,opts){
    opts=opts||{};
    const headers={'accept':'application/json'};
    if(opts.admin!==false) headers['x-admin-token']=getToken();
    if(opts.body!==undefined) headers['content-type']='application/json';
    let r;
    try{ r=await fetch(path,{method:opts.method||'GET',headers,body:opts.body!==undefined?JSON.stringify(opts.body):undefined,cache:'no-store',credentials:'same-origin'}); }
    catch(e){ throw new Error('could not reach the api. check your connection.'); }
    let data=null; try{ data=await r.json(); }catch(e){}
    if(r.status===401||r.status===403) throw new AuthError((data&&data.error)||'that token was not accepted.');
    if(!r.ok) throw new Error((data&&data.error)||('the api said '+r.status));
    return data||{};
  }

  /* ---------- boot ---------- */
  async function boot(){
    try{ S.config=await api('/api/config',{admin:false}); }
    catch(e){ S.config=null; }
    S.pay=S.config&&S.config.pay||null; S.brief=S.config&&S.config.brief||null;
    if(!S.pay){ try{ const r=await fetch('/data/pay-config.json',{cache:'no-store'}); if(r.ok) S.pay=await r.json(); }catch(e){} }
    mockBanner();
    $('boot').hidden=true;
    if(!getToken()) return showGate();
    await load();
  }
  function mockBanner(){
    const c=S.config, bits=[];
    if(!c) bits.push('could not read /api/config. pay numbers come from data/pay-config.json and the mode is unknown.');
    else{
      if(c.mode==='mock') bits.push('mock mode: no database is connected. data sits in memory and a temp file and can vanish on any deploy.');
      if(c.claude==='mock') bits.push('claude is in mock mode: brief checks and intake are canned.');
    }
    if(!S.pay) bits.push('pay-config is missing, so earnings show as $0.');
    $('mock').hidden=!bits.length; $('mock').textContent=bits.join(' ');
  }
  function showGate(msg){
    $('app').hidden=true; $('gate').hidden=false; $('boot').hidden=true;
    $('refresh').hidden=true; $('signout').hidden=true; $('who').textContent='signed out';
    $('gate-msg').textContent=msg||'';
    const hint=$('gate-hint');
    if(S.config&&S.config.mode==='mock'){ hint.hidden=false; hint.textContent='mock mode: the demo token from the contract works here. never use it in live.'; }
    else hint.hidden=true;
    $('tok').value=''; setTimeout(()=>$('tok').focus(),30);
  }
  $('gate-f').addEventListener('submit',async e=>{
    e.preventDefault();
    const t=$('tok').value.trim(); if(!t) return;
    setToken(t); $('gate-msg').textContent='checking';
    await load();
  });
  $('signout').addEventListener('click',()=>{ setToken(''); S.creators=[];S.subs=[];S.posts=[]; showGate('token forgotten for this tab.'); });
  $('refresh').addEventListener('click',()=>load(true));

  async function load(quiet){
    try{
      const d=await api('/api/admin/queue');
      S.creators=Array.isArray(d.creators)?d.creators:[];
      S.subs=Array.isArray(d.submissions)?d.submissions:[];
      S.posts=Array.isArray(d.posts)?d.posts:[];
      // creators nested in submissions but missing from the list still count
      S.subs.forEach(s=>{ const c=s.creator; if(c&&typeof c==='object'&&c.id&&!creatorById(c.id)) S.creators.push(c); });
      $('gate').hidden=true; $('app').hidden=false;
      $('refresh').hidden=false; $('signout').hidden=false; $('who').textContent='signed in as ops';
      render();
      loadUnread();
      if(quiet) toast('refreshed');
    }catch(e){
      if(e instanceof AuthError){ setToken(''); showGate(e.message); return; }
      if($('app').hidden){ showGate(e.message); setToken(''); }
      else toast(e.message);
    }
  }

  /* ---------- tabs ---------- */
  $('tabs').addEventListener('click',e=>{ const b=e.target.closest('[data-view]'); if(!b) return; S.view=b.dataset.view; renderView(); });

  function render(){ renderKpis(); renderView(); }
  function renderView(){ ({queue:renderQueue,creators:renderCreators,posts:renderPosts,mix:renderMix,unread:renderUnread}[S.view]||renderQueue)(); }

  function waiting(){ return S.subs.filter(s=>!decisionOf(s)); }
  function renderKpis(){
    const baseIds=basePostIds();
    const owed=S.posts.reduce((a,p)=>a+postEarnings(p,baseIds).total,0)+S.creators.reduce((a,c)=>a+creatorStats(c).refs,0)*((ugc()&&+ugc().referral_per_creator)||0);
    const views=S.posts.reduce((a,p)=>a+(+p.views||0),0);
    const k=[['waiting for review',n0(waiting().length)],['creators',n0(S.creators.length)],['live posts',n0(S.posts.length)],['views tracked',n0(views)],['earned so far',money(owed)]];
    $('kpis').innerHTML=k.map(([l,v],i)=>`<div class="card ${i===4?'hero-ring':'quiet'}"><span class="label">${esc(l)}</span><div class="num">${esc(v)}</div></div>`).join('');
    const qb=document.querySelector('[data-view=queue]'); if(qb) qb.textContent='queue ('+waiting().length+')';
  }

  /* ---------- 1. queue ---------- */
  const VERDICT={pass:'ok',fix:'wait',reject:'no'};
  const RULE={pass:'ok',fix:'wait',fail:'no'};
  const DEC={approved:['ok','approved'],changes:['wait','changes asked'],rejected:['no','rejected']};
  function framesHtml(s){
    const c=checkOf(s);
    const fr=Array.isArray(s.frames)?s.frames:(Array.isArray(c.frames)?c.frames:[]);
    const imgs=fr.map(f=>{
      const o=typeof f==='string'?{data:f}:(f||{});
      let src='';
      if(typeof o.url==='string'){ const u=o.url.trim(); if(/^https:\/\//i.test(u)) src=safeUrl(u); else if(/^\/[A-Za-z0-9/_.-]+$/.test(u)) src=u; }
      else if(typeof o.data==='string'){
        const d=o.data.replace(/^data:image\/jpeg;base64,/,'');
        if(d.length<1.5e6&&/^[A-Za-z0-9+/]+=*$/.test(d)) src='data:image/jpeg;base64,'+d;
      }
      if(!src) return '';
      const t=o.t!=null?mmss(o.t):'';
      return `<figure><img src="${esc(src)}" alt="frame${t?' at '+esc(t):''}" loading="lazy" decoding="async">${t?`<figcaption>${esc(t)}</figcaption>`:''}</figure>`;
    }).filter(Boolean);
    if(!imgs.length) return '<p class="small dim" style="margin:0">No frames came back with this one. Watch the video before saying yes.</p>';
    return `<div class="frames">${imgs.join('')}</div>`;
  }
  function rulesHtml(c){
    const rules=Array.isArray(c.rules)?c.rules:[];
    if(!rules.length) return '<p class="small dim" style="margin:0">No rule rows returned.</p>';
    return `<div class="tw"><table class="rules"><tr><th>status</th><th>rule</th><th>note</th></tr>${rules.map(r=>`<tr><td><span class="st ${RULE[r.status]||''}">${esc(r.status||'?')}</span></td><td><span class="rid">${esc(r.id||'')}</span> ${esc(r.text||'')}</td><td>${esc(r.note||'')}${r.at_sec!=null&&r.at_sec!==''?` <span class="dim">at ${esc(mmss(r.at_sec))}</span>`:''}</td></tr>`).join('')}</table></div>`;
  }
  function queueCard(s){
    const cr=creatorOf(s)||{}; const c=checkOf(s); const v=verdictOf(s); const sc=scoreOf(s); const d=decisionOf(s);
    const tx=String(s.transcript||c.transcript||'').trim();
    const excerpt=tx.length>420?tx.slice(0,420).replace(/\s+\S*$/,'')+' ...':tx;
    const fixes=Array.isArray(c.fixes)?c.fixes.filter(Boolean):[];
    const dur=s.duration_sec!=null?mmss(s.duration_sec):'';
    return `<article class="card quiet q-card" data-sub="${esc(s.id)}">
      <div class="q-head">
        <div>
          <div class="q-meta">${trackChip(cr.track)}<span class="chip">${esc(personaLabel(cr.persona))}</span><b>${esc(cr.name||'unknown creator')}</b> ${handleLink(cr)}</div>
          <div class="q-sub" style="margin-top:4px">${esc(fmtName(s.format_id))} · ${esc(s.angle_title||'no angle')}${dur?' · '+esc(dur):''}${ts(s)?' · '+esc(ago(ts(s))):''}${cr.role?' · '+esc(cr.role):''}${cr.company?' at '+esc(cr.company):''}</div>
        </div>
        <div class="q-meta">${c.mock?'<span class="st">mock check</span>':''}<span class="st ${VERDICT[v]||''}">${esc(v?'brief check: '+v:'not checked')}</span>${sc!=null&&Number.isFinite(sc)?`<span class="q-score" title="score out of 100">${esc(Math.round(sc))}</span>`:''}${d?`<span class="st ${DEC[d][0]}">${esc(DEC[d][1])}</span>`:''}</div>
      </div>
      <div>
        ${c.summary?`<p class="small" style="margin:0 0 10px;color:var(--ink)">${esc(c.summary)}</p>`:''}
        <span class="label">frames</span>${framesHtml(s)}
        <span class="label tx-l">transcript</span>${tx?`<p class="tx">${esc(excerpt)}</p>${tx.length>420?`<details><summary class="small dim" style="cursor:pointer">full transcript</summary><p class="tx" style="margin-top:6px">${esc(tx)}</p></details>`:''}`:'<p class="small dim" style="margin:0">No transcript.</p>'}
        ${s.caption_draft?`<span class="label tx-l">caption draft</span><p class="tx">${esc(s.caption_draft)}</p>`:''}
        ${s.video_path?`<p class="small dim" style="margin:8px 0 0;overflow-wrap:anywhere">video: ${esc(s.video_path)}</p>`:''}
      </div>
      <div>
        <span class="label">every rule</span>${rulesHtml(c)}
        ${fixes.length?`<span class="label tx-l">fixes the check suggested</span><ul class="dots small">${fixes.map(f=>`<li>${esc(typeof f==='string'?f:JSON.stringify(f))}</li>`).join('')}</ul>`:''}
        ${c.suggested_caption?`<span class="label tx-l">suggested caption</span><p class="tx">${esc(c.suggested_caption)}</p>`:''}
        <div class="q-act" style="margin-top:12px">
          ${d&&noteOf(s)?`<p class="small" style="margin:0 0 8px">last note: ${esc(noteOf(s))}</p>`:''}
          <label for="note-${esc(s.id)}">note to the creator</label>
          <textarea id="note-${esc(s.id)}" maxlength="1000" placeholder="needed for changes or a no. say what to fix and where."></textarea>
          <div class="row"><button class="btn sm ok" data-act="approved">approve</button><button class="btn sm" data-act="changes">ask for changes</button><button class="btn sm no" data-act="rejected">reject</button></div>
          <p class="msg" role="status"></p>
        </div>
      </div>
    </article>`;
  }
  function renderQueue(){
    const list=(S.qFilter==='waiting'?waiting():S.subs.slice()).sort((a,b)=>ts(b)-ts(a));
    const seg=(k,t)=>`<button class="chip seg" data-q="${k}" aria-pressed="${S.qFilter===k}">${esc(t)}</button>`;
    $('v-queue').innerHTML=`<div class="toolbar">${seg('waiting','waiting ('+waiting().length+')')}${seg('all','everything ('+S.subs.length+')')}<span class="small dim">newest first</span></div>`+
      (list.length?list.map(queueCard).join(''):`<div class="card quiet empty">${S.qFilter==='waiting'?'Inbox zero. Nothing is waiting for a review.':'No submissions yet.'}</div>`);
  }
  $('v-queue').addEventListener('click',async e=>{
    const seg=e.target.closest('[data-q]'); if(seg){ S.qFilter=seg.dataset.q; renderQueue(); return; }
    const b=e.target.closest('[data-act]'); if(!b) return;
    const card=b.closest('[data-sub]'); const id=card.dataset.sub; const decision=b.dataset.act;
    const ta=card.querySelector('textarea'); const msg=card.querySelector('.msg'); const note=ta.value.trim();
    if(decision!=='approved'&&!note){ msg.className='msg err'; msg.textContent='add a note so they know what to change.'; ta.focus(); return; }
    card.querySelectorAll('[data-act]').forEach(x=>x.disabled=true); msg.className='msg'; msg.textContent='saving';
    try{
      const body={submission_id:id,decision}; if(note) body.note=note;
      const d=await api('/api/admin/review',{method:'POST',body});
      const i=S.subs.findIndex(s=>s.id===id);
      if(i>-1){
        const prev=S.subs[i]; const next=Object.assign({},prev,d&&d.submission||{});
        if(!next.creator&&prev.creator) next.creator=prev.creator;
        if(!next.check&&prev.check) next.check=prev.check;
        if(!decisionOf(next)) next.decision=decision;
        S.subs[i]=next;
      }
      toast({approved:'approved.',changes:'sent back with your note.',rejected:'rejected with your note.'}[decision]);
      renderKpis(); renderQueue();
    }catch(err){
      if(err instanceof AuthError){ setToken(''); showGate(err.message); return; }
      msg.className='msg err'; msg.textContent=err.message; card.querySelectorAll('[data-act]').forEach(x=>x.disabled=false);
    }
  });

  /* ---------- 2. creators ---------- */
  function renderCreators(){
    const q=S.search.trim().toLowerCase();
    const rows=S.creators.filter(c=>S.track==='all'||c.track===S.track).filter(c=>{
      if(!q) return true;
      return [c.name,c.handle,c.persona,personaLabel(c.persona),c.role,c.company,c.email].some(x=>String(x||'').toLowerCase().includes(q));
    }).map(c=>({c,st:creatorStats(c)})).sort((a,b)=>b.st.total-a.st.total||ts(b.c)-ts(a.c));
    const seg=(k,t)=>`<button class="chip seg" data-t="${k}" aria-pressed="${S.track===k}">${esc(t)}</button>`;
    const head=`<div class="toolbar">${seg('all','all')}${seg('operator','operators')}${seg('genz','gen z')}<input type="search" id="c-q" placeholder="search name, handle, persona, company" value="${esc(S.search)}" aria-label="search creators"><span class="small dim">${rows.length} of ${S.creators.length}</span></div>`;
    const table=rows.length?`<div class="card quiet"><div class="tw"><table><tr><th>creator</th><th>track</th><th>persona</th><th class="n">intake</th><th>best fit</th><th class="n">subs</th><th class="n">posts</th><th class="n">earned</th></tr>${rows.map(({c,st})=>{
      const sc=intakeScore(c);
      return `<tr><td><b>${esc(c.name||'no name')}</b><div class="small">${handleLink(c)}</div>${c.role||c.company?`<div class="small dim">${esc([c.role,c.company].filter(Boolean).join(' at '))}</div>`:''}</td><td>${trackChip(c.track)}</td><td>${esc(personaLabel(c.persona))}</td><td class="n">${sc!=null&&Number.isFinite(sc)?esc(Math.round(sc)):'<span class="dim">none</span>'}</td><td>${bestFit(c).map(f=>`<span class="chip" style="margin:0 4px 4px 0">${esc(fmtName(f))}</span>`).join('')||'<span class="dim">no intake</span>'}</td><td class="n">${n0(st.subs)}</td><td class="n">${n0(st.posts)}</td><td class="n"><b>${esc(money(st.total))}</b>${st.refs?`<div class="small dim">${st.refs} referred</div>`:''}</td></tr>`;
    }).join('')}</table></div></div>`:'<div class="card quiet empty">No creators match.</div>';
    $('v-creators').innerHTML=head+table;
  }
  $('v-creators').addEventListener('click',e=>{ const b=e.target.closest('[data-t]'); if(!b) return; S.track=b.dataset.t; renderCreators(); });
  let qT;
  $('v-creators').addEventListener('input',e=>{
    if(e.target.id!=='c-q') return; S.search=e.target.value;
    clearTimeout(qT); qT=setTimeout(()=>{ const pos=e.target.selectionStart; renderCreators(); const i=$('c-q'); i.focus(); try{ i.setSelectionRange(pos,pos); }catch(x){} },180);
  });

  /* ---------- 3. live posts ---------- */
  function windowNote(p){
    const u=ugc(); const t=ts(p); if(!u||!t||!u.milestone_window_days) return '';
    const end=t+u.milestone_window_days*864e5; const left=Math.ceil((end-Date.now())/864e5);
    return left>0?`milestone window: ${left} day${left===1?'':'s'} left`:'milestone window closed';
  }
  function renderPosts(){
    const baseIds=basePostIds(); const u=ugc()||{};
    const posts=S.posts.slice().sort((a,b)=>ts(b)-ts(a));
    if(!posts.length){ $('v-posts').innerHTML='<div class="card quiet empty">No live posts yet. They show up once a creator pastes a post link.</div>'; return; }
    $('v-posts').innerHTML=`<p class="small dim" style="margin:0 0 10px">Base ${esc(money((u.tracks&&u.tracks.operator&&u.tracks.operator.base_per_reel)||0))} operator, ${esc(money((u.tracks&&u.tracks.genz&&u.tracks.genz.base_per_reel)||0))} gen z, once per approved reel that passed the check. Milestones ${u.milestones_cumulative===false?'pay the top tier reached':'stack'}. Ad share ${esc(pct(+u.ad_spend_share||0))} of spend.</p>`+
    posts.map(p=>{
      const c=postCreator(p)||{}; const sub=subById(p.submission_id); const e=postEarnings(p,baseIds); const nx=nextMilestone(p.views);
      const why=baseIds.has(p.id)?'':(!sub?'no matching submission':!baseEligible(sub)?(verdictOf(sub)!=='pass'?'check did not pass':'not approved yet'):'base counted on an earlier post');
      return `<article class="card quiet p-card" data-post="${esc(p.id)}">
        <div>
          <div class="q-meta">${trackChip(c.track)}<b>${esc(c.name||'unknown creator')}</b> ${handleLink(c)}</div>
          <p class="small" style="margin:6px 0 0">${link(p.url,(p.url||'no url').replace(/^https?:\/\/(www\.)?/,'').slice(0,60))}</p>
          <p class="small dim" style="margin:4px 0 0">${esc(p.platform||'')}${sub?' · '+esc(fmtName(sub.format_id)):''}${ts(p)?' · posted '+esc(ago(ts(p))):''}</p>
          <p class="small dim" style="margin:4px 0 0">${esc(windowNote(p))}</p>
        </div>
        <form class="p-form" novalidate>
          <div class="field"><label for="pv-${esc(p.id)}">views</label><input id="pv-${esc(p.id)}" name="views" type="number" min="0" step="1" inputmode="numeric" value="${esc(p.views!=null?p.views:'')}"></div>
          <div class="field"><label for="pa-${esc(p.id)}">ad spend (usd)</label><input id="pa-${esc(p.id)}" name="ad_spend" type="number" min="0" step="0.01" inputmode="decimal" value="${esc(p.ad_spend!=null?p.ad_spend:'')}"></div>
          <button class="btn sm hero">save numbers</button><p class="msg" role="status"></p>
        </form>
        <div>
          <table class="earn"><tr><td>base</td><td class="n">${esc(money(e.base))}</td></tr>${why?`<tr><td colspan="2" class="small dim">${esc(why)}</td></tr>`:''}<tr><td>milestones</td><td class="n">${esc(money(e.milestones))}</td></tr><tr><td>ad share</td><td class="n">${esc(money(e.ad_share))}</td></tr><tr class="tot"><td>total</td><td class="n">${esc(money(e.total))}</td></tr></table>
          <p class="small" style="margin:8px 0 0">${nx?`next: <b>${esc(n0(nx.views))} views</b> for +${esc(money(nx.bonus))}, ${esc(n0(nx.views-(+p.views||0)))} to go`:'every milestone hit'}</p>
          ${nx?`<div class="meter" style="margin-top:6px"><span style="width:${Math.min(100,Math.max(0,((+p.views||0)/nx.views)*100)).toFixed(1)}%"></span></div>`:''}
        </div>
      </article>`;
    }).join('');
  }
  $('v-posts').addEventListener('submit',async e=>{
    const f=e.target.closest('.p-form'); if(!f) return; e.preventDefault();
    const card=f.closest('[data-post]'); const id=card.dataset.post; const msg=f.querySelector('.msg');
    const vRaw=f.elements.views.value.trim(), aRaw=f.elements.ad_spend.value.trim();
    const body={post_id:id};
    if(vRaw!==''){ const v=Number(vRaw); if(!Number.isFinite(v)||v<0){ msg.className='msg err'; msg.textContent='views must be 0 or more.'; return; } body.views=Math.round(v); }
    if(aRaw!==''){ const a=Number(aRaw); if(!Number.isFinite(a)||a<0){ msg.className='msg err'; msg.textContent='ad spend must be 0 or more.'; return; } body.ad_spend=Math.round(a*100)/100; }
    if(!('views' in body)&&!('ad_spend' in body)){ msg.className='msg err'; msg.textContent='nothing to save.'; return; }
    const btn=f.querySelector('button'); btn.disabled=true; msg.className='msg'; msg.textContent='saving';
    try{
      const d=await api('/api/admin/metrics',{method:'POST',body});
      const i=S.posts.findIndex(p=>p.id===id);
      if(i>-1){ const prev=S.posts[i]; S.posts[i]=Object.assign({},prev,d&&d.post||{},(d&&d.post)?{}:{views:body.views!=null?body.views:prev.views,ad_spend:body.ad_spend!=null?body.ad_spend:prev.ad_spend}); if(!S.posts[i].creator&&prev.creator) S.posts[i].creator=prev.creator; }
      toast('numbers saved.'); renderKpis(); renderPosts();
    }catch(err){
      if(err instanceof AuthError){ setToken(''); showGate(err.message); return; }
      msg.className='msg err'; msg.textContent=err.message; btn.disabled=false;
    }
  });

  /* ---------- 4. mix (inline svg bars, no libraries) ---------- */
  function bars(items,o){
    o=Object.assign({w:440,label:130,row:30,max:null,fmt:v=>n0(v)},o||{});
    if(!items.length) return '<p class="small dim" style="margin:0">Nothing to draw yet.</p>';
    const max=o.max!=null?o.max:Math.max(1,...items.map(i=>i.v));
    const plot=o.w-o.label-104; const h=items.length*o.row;
    return `<svg viewBox="0 0 ${o.w} ${h}" role="img" aria-label="${esc(o.aria||'bar chart')}">${items.map((it,i)=>{
      const y=i*o.row; const bw=Math.max(it.v>0?2:0,(it.v/max)*plot);
      return `<g><title>${esc(it.l)}: ${esc(it.tip||o.fmt(it.v,it))}</title><text x="${o.label-10}" y="${y+o.row/2+4}" text-anchor="end">${esc(it.l.length>18?it.l.slice(0,17)+'…':it.l)}</text>
        <rect x="${o.label}" y="${y+6}" width="${plot}" height="${o.row-12}" rx="5" fill="#eeeee9"/>
        <rect x="${o.label}" y="${y+6}" width="${bw.toFixed(1)}" height="${o.row-12}" rx="5" fill="${esc(it.fill||'#1c1b1b')}"/>
        <text class="v" x="${(o.label+plot+8)}" y="${y+o.row/2+4}">${esc(o.fmt(it.v,it))}</text></g>`;
    }).join('')}</svg>`;
  }
  function renderMix(){
    const by=k=>S.creators.filter(c=>c.track===k).length;
    const other=S.creators.filter(c=>!TRACK[c.track]).length;
    const trackItems=[{l:'operators',v:by('operator'),fill:TRACK.operator.fill},{l:'gen z',v:by('genz'),fill:TRACK.genz.fill}];
    if(other) trackItems.push({l:'no track',v:other,fill:'#c8c8c0'});
    const total=S.creators.length||1;
    const pc={}; S.creators.forEach(c=>{ const k=c.persona||'none'; pc[k]=(pc[k]||0)+1; });
    const known=personas().map(p=>p.id);
    const personaItems=Object.keys(pc).sort((a,b)=>pc[b]-pc[a]||known.indexOf(a)-known.indexOf(b)).map(k=>{ const p=personas().find(x=>x.id===k); return {l:k==='none'?'no persona':personaLabel(k),v:pc[k],fill:p&&TRACK[p.track]?TRACK[p.track].fill:'#a8c08a'}; });
    const fids=formats().map(f=>f.id); S.subs.forEach(s=>{ if(s.format_id&&!fids.includes(s.format_id)) fids.push(s.format_id); });
    const passItems=fids.map(id=>{
      const checked=S.subs.filter(s=>s.format_id===id&&verdictOf(s)); const pass=checked.filter(s=>verdictOf(s)==='pass').length;
      return {l:fmtName(id),v:checked.length?pass/checked.length:0,n:checked.length,p:pass,fill:'#a8c08a'};
    });
    const apprItems=fids.map(id=>{
      const dec=S.subs.filter(s=>s.format_id===id&&decisionOf(s)); const ok=dec.filter(s=>decisionOf(s)==='approved').length;
      return {l:fmtName(id),v:dec.length?ok/dec.length:0,n:dec.length,p:ok,fill:'#f3cf5f'};
    });
    const rateFmt=(v,it)=>it.n?`${pct(v)} (${it.p} of ${it.n})`:'none yet';
    $('v-mix').innerHTML=`<div class="grid mix">
      <div class="card quiet"><h4>operators vs gen z</h4>${bars(trackItems,{aria:'creators by track',fmt:v=>`${n0(v)} · ${pct(v/total)}`})}</div>
      <div class="card quiet"><h4>personas</h4>${bars(personaItems,{aria:'creators by persona'})}</div>
      <div class="card quiet"><h4>brief check pass rate by format</h4>${bars(passItems,{aria:'pass rate by format',max:1,fmt:rateFmt})}<p class="small dim" style="margin:8px 0 0">Share of checked submissions with a pass verdict.</p></div>
      <div class="card quiet"><h4>approval rate by format</h4>${bars(apprItems,{aria:'approval rate by format',max:1,fmt:rateFmt})}<p class="small dim" style="margin:8px 0 0">Share of reviewed submissions the team approved.</p></div>
    </div>`;
  }

  /* ---------- 5. can't read: reels Instagram hid from our server ---------- */
  // GET /api/admin/unreadable lists them; a teammate reads each one in a logged-in browser and sends the
  // numbers to POST /api/admin/enrich, by hand below or with tools/ig-enrich.mjs through their own Chrome.
  S.unread=null; S.unreadErr='';
  async function loadUnread(){
    try{ const d=await api('/api/admin/unreadable'); S.unread=Array.isArray(d)?d:[]; S.unreadErr=''; }
    catch(e){
      if(e instanceof AuthError){ setToken(''); showGate(e.message); return; }
      S.unreadErr=e.message;
    }
    unreadTab(); if(S.view==='unread') renderUnread();
  }
  function unreadTab(){ const b=document.querySelector('[data-view=unread]'); if(b) b.textContent="can't read"+(Array.isArray(S.unread)?' ('+S.unread.length+')':''); }
  const scriptCmd=()=>`node tools/ig-enrich.mjs --base ${location.origin} --admin-token "$ADMIN_TOKEN" --limit 10`;
  function unreadCard(r){
    const id=esc(r.shortcode);
    const cr=creatorById(r.creator_id)||{handle:r.handle};
    return `<article class="card quiet u-card" data-code="${id}">
      <div>
        <div class="q-meta"><b>${handleLink(cr)}</b>${ts(r)?`<span class="small dim">${esc(ago(ts(r)))}</span>`:''}</div>
        <p class="small" style="margin:6px 0 0">${link(r.url,'instagram.com/reel/'+r.shortcode)}</p>
        <p class="small dim" style="margin:4px 0 0">Open it while logged in to Instagram and copy what you see.</p>
      </div>
      <form class="u-form" novalidate>
        <div class="field"><label for="uc-${id}">caption</label><textarea id="uc-${id}" name="caption" maxlength="2200" placeholder="paste the caption as written"></textarea></div>
        <div class="u-nums">
          <div class="field"><label for="ul-${id}">likes</label><input id="ul-${id}" name="likes" type="text" inputmode="numeric" placeholder="1.2K" autocomplete="off"></div>
          <div class="field"><label for="uv-${id}">views</label><input id="uv-${id}" name="views" type="text" inputmode="numeric" placeholder="48K" autocomplete="off"></div>
          <div class="field"><label for="ucm-${id}">comments</label><input id="ucm-${id}" name="comments" type="text" inputmode="numeric" placeholder="optional" autocomplete="off"></div>
          <div class="field"><label for="ud-${id}">posted</label><input id="ud-${id}" name="posted_at" type="date"></div>
        </div>
        <button class="btn sm hero">save and re-run the profile</button><p class="msg" role="status"></p>
      </form>
    </article>`;
  }
  function renderUnread(){
    const list=Array.isArray(S.unread)?S.unread:[];
    const head=`<div class="card quiet" style="margin-bottom:14px">
      <h4 style="margin-top:0">reels our server can't read</h4>
      <p class="small" style="margin:0 0 10px">Instagram shows our server an empty page for these, so the creator's profile was built from almost nothing. Read them in a browser that is logged in to Instagram: type the numbers in below, or let the script read them through your Chrome. Either way the creator's profile is re-run with the real captions.</p>
      <div class="toolbar"><button class="btn sm" id="u-copy" ${list.length?'':'disabled'}>copy all links</button><button class="btn sm ghost" id="u-reload">reload list</button><span class="small dim">${S.unread==null?'loading':list.length+' reel'+(list.length===1?'':'s')+', newest first'}</span></div>
      <span class="label">or run the script from the project folder (Chrome open, logged in, remote debugging on)</span>
      <pre class="tx u-cmd" id="u-cmd">${esc(scriptCmd())}</pre><button class="btn sm ghost" id="u-cmd-copy">copy command</button>
      <p class="small dim" style="margin:8px 0 0">Set ADMIN_TOKEN in that terminal first, or paste the token in place of "$ADMIN_TOKEN". Add --dry-run to only print what it reads. It reads one reel every 8 to 15 seconds and stops at any login wall or challenge. Keep --limit low: an account that reads too fast can get flagged by Instagram. Setup: docs/SETUP.md, "Reading reels through our Chrome".</p>
    </div>`;
    const body=S.unreadErr?`<div class="card quiet empty">${esc(S.unreadErr)}</div>`
      :S.unread==null?'<div class="card quiet empty">loading</div>'
      :list.length?list.map(unreadCard).join(''):'<div class="card quiet empty">Every intake reel is readable. Nothing to do here.</div>';
    $('v-unread').innerHTML=head+body;
  }
  function copyText(btn,text){
    if(window.TS&&typeof TS.copy==='function') return TS.copy(btn,text);
    if(navigator.clipboard) navigator.clipboard.writeText(text).then(()=>toast('copied')).catch(()=>toast('could not copy'));
  }
  // "1.2K", "48,300", "3M" -> integer; '' -> undefined; anything else -> NaN
  function countIn(v){
    v=String(v||'').replace(/[,\s]/g,''); if(!v) return undefined;
    const m=v.match(/^(\d+(?:\.\d+)?)([kKmM]?)$/); if(!m) return NaN;
    return Math.round(parseFloat(m[1])*({k:1e3,m:1e6}[m[2].toLowerCase()]||1));
  }
  $('v-unread').addEventListener('click',e=>{
    if(e.target.id==='u-copy'){ copyText(e.target,(S.unread||[]).map(r=>r.url).join('\n')); }
    else if(e.target.id==='u-cmd-copy'){ copyText(e.target,scriptCmd()); }
    else if(e.target.id==='u-reload'){ S.unread=null; renderUnread(); loadUnread(); }
  });
  $('v-unread').addEventListener('submit',async e=>{
    const f=e.target.closest('.u-form'); if(!f) return; e.preventDefault();
    const card=f.closest('[data-code]'); const code=card.dataset.code; const msg=f.querySelector('.msg');
    const item={shortcode:code};
    const cap=f.elements.caption.value.trim(); if(cap) item.caption=cap;
    for(const k of ['likes','views','comments']){
      const n=countIn(f.elements[k].value);
      if(Number.isNaN(n)){ msg.className='msg err'; msg.textContent=k+' should be a number like 1200 or 1.2K.'; f.elements[k].focus(); return; }
      if(n!==undefined) item[k]=n;
    }
    if(f.elements.posted_at.value) item.posted_at=f.elements.posted_at.value;
    if(Object.keys(item).length<2){ msg.className='msg err'; msg.textContent='type at least the caption or one number.'; return; }
    const btn=f.querySelector('button'); btn.disabled=true; msg.className='msg'; msg.textContent='saving and re-running the profile';
    try{
      const d=await api('/api/admin/enrich',{method:'POST',body:{items:[item]}});
      S.unread=(S.unread||[]).filter(r=>r.shortcode!==code);
      toast(d.updated?('saved. '+(d.creators_reprofiled?'profile re-run'+(d.mock?' (mock)':'')+'.':'profile not re-run (older intake).')):'no reel with that code any more.');
      if(d.reprofile_errors&&d.reprofile_errors.length) toast('saved, but the profile did not re-run: '+d.reprofile_errors[0].error);
      unreadTab(); renderUnread(); load();
    }catch(err){
      if(err instanceof AuthError){ setToken(''); showGate(err.message); return; }
      msg.className='msg err'; msg.textContent=err.message; btn.disabled=false;
    }
  });

  boot();
})();
