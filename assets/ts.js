/* The plan page: sections reveal on scroll, and headings get sentence case. */
(function(){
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
