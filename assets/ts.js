/* Town Square shared kit: crayon filters, buddies, demo session, nav. */
(function(){
  const TS = window.TS = {};
  const C={hero:'#f3cf5f',sky:'#a9c8ea',clay:'#f0a875',sage:'#a8c08a',cream:'#eeeee9'};
  const BELLY={hero:'#fbecb5',sky:'#e3eefa',clay:'#fbdcc6',sage:'#e2ecd5',cream:'#fff'};
  // a blob on two feet: dot eyes, brows, tiny mouth, blush, pale belly. no outlines, no noses.
  TS.buddy=function(o){
    o=Object.assign({color:'hero',ears:'round',mouth:'smile',size:150,wave:false,cls:''},o||{});
    const c=C[o.color], b=BELLY[o.color];
    const ears={round:`<circle cx="62" cy="52" r="17" fill="${c}"/><circle cx="138" cy="52" r="17" fill="${c}"/>`,
      point:`<path d="M48 66 L58 22 L84 54Z" fill="${c}"/><path d="M152 66 L142 22 L116 54Z" fill="${c}"/>`,
      long:`<ellipse cx="66" cy="34" rx="11" ry="30" fill="${c}"/><ellipse cx="134" cy="34" rx="11" ry="30" fill="${c}"/>`,none:''}[o.ears];
    const mouth={smile:'<path d="M91 112 Q100 121 109 112" stroke="#1b1b1f" stroke-width="4" fill="none" stroke-linecap="round"/>',
      o:'<ellipse cx="100" cy="115" rx="6" ry="7" fill="#1b1b1f"/>',
      flat:'<path d="M92 115 H108" stroke="#1b1b1f" stroke-width="4" stroke-linecap="round"/>'}[o.mouth];
    const armR=o.wave?`<ellipse cx="166" cy="96" rx="11" ry="24" fill="${c}" transform="rotate(-38 166 96)"/>`:`<ellipse cx="164" cy="140" rx="11" ry="24" fill="${c}" transform="rotate(-22 164 140)"/>`;
    return `<svg class="buddy ${o.cls}" width="${o.size}" height="${o.size*1.1}" viewBox="0 0 200 220" role="img" aria-label="${o.label||'a cartoon buddy'}">
      ${ears}<ellipse cx="36" cy="140" rx="11" ry="24" fill="${c}" transform="rotate(22 36 140)"/>${armR}
      <ellipse cx="76" cy="204" rx="20" ry="10" fill="${c}"/><ellipse cx="124" cy="204" rx="20" ry="10" fill="${c}"/>
      <path d="M100 40 C150 40 172 86 172 136 C172 182 144 204 100 204 C56 204 28 182 28 136 C28 86 50 40 100 40Z" fill="${c}"/>
      <ellipse cx="100" cy="158" rx="42" ry="38" fill="${b}"/>
      <circle cx="80" cy="94" r="6" fill="#1b1b1f"/><circle cx="120" cy="94" r="6" fill="#1b1b1f"/>
      <path d="M72 80 h14 M114 80 h14" stroke="#1b1b1f" stroke-width="3.5" stroke-linecap="round"/>
      <circle cx="66" cy="110" r="8" fill="#ef8f7e" opacity=".75"/><circle cx="134" cy="110" r="8" fill="#ef8f7e" opacity=".75"/>${mouth}</svg>`;
  };
  document.querySelectorAll('[data-buddy]').forEach(el=>{ el.innerHTML=TS.buddy(JSON.parse(el.dataset.buddy)); });

  // the three doors
  TS.doors={
    ugc:{name:'ugc creators',color:'sky',ears:'point',page:'ugc',one:'make short videos about your day with a townie. paid per video, boosted when one flies.'},
    influencer:{name:'power creators',color:'clay',ears:'long',page:'creators',one:'you already have an audience that trusts you. a quarterly retainer to show them how you really work.'},
    partner:{name:'partners',color:'sage',ears:'round',page:'partners',one:'founder chapters, ea circles and owner groups. put a townie in front of the people who already show up.'}
  };
  // demo session: lives only in this browser. nothing is sent anywhere.
  const KEY='ts-session';
  TS.session=function(){ try{ return JSON.parse(localStorage.getItem(KEY)||'null'); }catch(e){ return null; } };
  TS.signIn=function(s){ try{ localStorage.setItem(KEY,JSON.stringify(s)); }catch(e){} };
  TS.signOut=function(){ try{ localStorage.removeItem(KEY); }catch(e){} location.href='join'; };
  TS.store=function(k,v){ try{ if(v===undefined) return JSON.parse(localStorage.getItem('ts-'+k)||'null'); localStorage.setItem('ts-'+k,JSON.stringify(v)); }catch(e){ return null; } };
  // each portal page calls this. wrong door: you are walked to your own.
  TS.guard=function(role){
    const s=TS.session();
    if(!s){ location.replace('join?as='+role); return null; }
    if(s.role!==role){ location.replace(TS.doors[s.role].page); return null; }
    return s;
  };
  TS.money=n=>'$'+Math.round(n).toLocaleString('en-US');
  TS.code=function(s){ return (s.handle||s.name||'friend').toLowerCase().replace(/[^a-z0-9]/g,'').slice(0,14)||'friend'; };
  TS.portalNav=function(s){
    const d=TS.doors[s.role];
    document.getElementById('nav').innerHTML=`<div class="concept">concept prototype by Shivam Meet. not an official Town site. sample numbers, nothing leaves this browser.</div>
    <div class="nav"><div class="wrap"><a class="brand" href="./">town <i>square</i></a><span class="chip ${d.color}">${d.name}</span>
    <div class="links"><span class="small dim">Hi, ${s.name.replace(/[<>&]/g,'')}</span><button class="btn sm ghost" onclick="TS.signOut()">sign out</button></div></div></div>`;
  };
  TS.copy=function(btn,text){
    const done=()=>{ const o=btn.textContent; btn.textContent='copied'; setTimeout(()=>btn.textContent=o,1200); };
    navigator.clipboard.writeText(text).then(done).catch(()=>{ const r=document.createRange(); const el=btn.previousElementSibling; if(el){ r.selectNodeContents(el); const sel=getSelection(); sel.removeAllRanges(); sel.addRange(r);} });
  };
  TS.tabs=function(root){
    const btns=root.querySelectorAll('[role=tab]');
    btns.forEach(b=>b.addEventListener('click',()=>{ btns.forEach(x=>{ x.setAttribute('aria-selected',x===b); const p=document.getElementById(x.getAttribute('aria-controls')); if(p) p.hidden=x!==b; }); }));
  };
  document.querySelectorAll('.tabs').forEach(t=>TS.tabs(t));
  // scroll reveal: sections rise 28px as they enter, cards in a grid follow 60ms apart
  if('IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches){
    const io=new IntersectionObserver(es=>es.forEach(e=>{ if(e.isIntersecting){ e.target.classList.add('in'); io.unobserve(e.target); } }),{rootMargin:'0px 0px -8% 0px'});
    document.querySelectorAll('section .slip, section h2, section .wrap>p, section .grid>*, section .wrap>.card, section .tabs').forEach(el=>{
      const sib=el.parentElement.classList.contains('grid')?[...el.parentElement.children].indexOf(el):0;
      el.style.setProperty('--d',(sib*0.06)+'s'); el.classList.add('rv'); io.observe(el); });
  }
  const FIX=[[/\btownies\b/g,'Townies'],[/\btownie\b/g,'Townie'],[/\btown\b/g,'Town'],[/\bugc\b/g,'UGC'],[/\bvcs\b/g,'VCs'],[/\bvc\b/g,'VC'],[/\bea\b/g,'EA'],[/\bgtm\b/g,'GTM'],[/\bi\b/g,'I'],[/\blinkedin\b/g,'LinkedIn'],[/\binstagram\b/g,'Instagram'],[/\btiktok\b/g,'TikTok'],[/\bgoogle\b/g,'Google'],[/\bcapafy\b/g,'Capafy'],[/\brevops\b/g,'RevOps'],[/\bor x\b/g,'or X'],[/\band x\b/g,'and X'],[/\b(linkedin|x)$/g,m=>m==='x'?'X':'LinkedIn']];
  const SEL='h1,h2,h3,h4,.btn,label,.slip,.label,.say,th,.st,.chip,.tabs button,option,.brand,td:first-child b,.small b,.nav .links a,h3+p.small';
  function sentence(el){
    const w=document.createTreeWalker(el,NodeFilter.SHOW_TEXT); let first=true,n;
    while(n=w.nextNode()){ let t=n.nodeValue; if(!t.trim()) continue; let o=t; FIX.forEach(f=>o=o.replace(f[0],f[1]));
      if(first){ o=o.replace(/^(\s*)([a-z])/,(m,a,b)=>a+b.toUpperCase()); first=false; }
      if(o!==t) n.nodeValue=o; }
  }
  function run(root){ (root.querySelectorAll?root:document).querySelectorAll(SEL).forEach(sentence); }
  run(document); new MutationObserver(()=>run(document)).observe(document.body,{childList:true,subtree:true});
})();
