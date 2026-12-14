/* Town Square concept: original storybook illustrations, drawn in code.
   Ink line + loose watercolour wash. Nothing here is Town's artwork. */
(function(){
  const INK='#2b2622';
  const P={yellow:'#f2c858',orange:'#e69a63',clay:'#d98a66',sage:'#a8bd92',leaf:'#8fae7c',sky:'#a9c9dd',
    cream:'#f5ead2',stone:'#ddd6c6',wood:'#d9b98c',blush:'#ef8f7e',brown:'#8a5a3c',white:'#fffdf7',hair:'#6b4a35'};

  // shared filters, injected once
  if(!document.getElementById('il-defs')){
    const d=document.createElement('div');
    d.innerHTML=`<svg id="il-defs" width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
      <filter id="il-ink" x="-10%" y="-10%" width="120%" height="120%"><feTurbulence type="fractalNoise" baseFrequency=".035" numOctaves="2" seed="4" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="3.2"/></filter>
      <filter id="il-wash" x="-15%" y="-15%" width="130%" height="130%"><feTurbulence type="fractalNoise" baseFrequency=".018" numOctaves="3" seed="9" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale="11" result="d"/><feGaussianBlur in="d" stdDeviation=".7"/></filter>
    </defs></svg>`;
    document.body.appendChild(d.firstChild);
  }

  const w=(d,f,o)=>`<path d="${d}" fill="${f}" opacity="${o||.82}"/>`;
  const dot=(x,y,r)=>`<circle cx="${x}" cy="${y}" r="${r||2.6}" fill="${INK}" stroke="none"/>`;
  // one drawing unit: washes sit slightly off-register under the ink
  const unit=(wash,line,attr)=>`<g ${attr||''}><g filter="url(#il-wash)" transform="translate(2.5 2)">${wash}</g><g filter="url(#il-ink)" fill="none" stroke="${INK}" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">${line}</g></g>`;
  const rect=(x,y,W,H)=>`M${x} ${y}h${W}v${H}h${-W}Z`;
  const circ=(x,y,r)=>`M${x-r} ${y}a${r} ${r} 0 1 0 ${2*r} 0a${r} ${r} 0 1 0 ${-2*r} 0Z`;

  // things the helpers carry, drawn around 0,0
  const ITEMS={
    calendar:[w(rect(-16,-16,32,30),P.white,.95)+w(rect(-16,-16,32,9),P.clay),
      `<path d="${rect(-16,-16,32,30)}M-16 -7h32M-8 -20v7M8 -20v7"/>${dot(-8,0,1.6)}${dot(0,0,1.6)}${dot(8,0,1.6)}${dot(-8,8,1.6)}${dot(0,8,1.6)}`],
    envelope:[w(rect(-19,-12,38,25),P.white,.95),`<path d="${rect(-19,-12,38,25)}M-19 -12L0 4L19 -12"/>`],
    clipboard:[w(rect(-14,-18,28,36),P.wood)+w(rect(-10,-12,20,27),P.white,.95),
      `<path d="${rect(-14,-18,28,36)}M-6 -21h12v6h-12ZM-7 -5h14M-7 2h14M-7 9h9"/>`],
    can:[w('M-14 -8h24v22h-24Z',P.sky),`<path d="M-14 -8h24v22h-24ZM10 -2L26 -14M23 -18l7 6M-14 -3c-12 -2 -12 14 0 12"/>`],
    letters:[w(rect(-18,-4,36,10),P.white,.95)+w(rect(-15,-13,34,10),P.cream,.95)+w(rect(-17,-22,33,10),P.white,.95),
      `<path d="${rect(-18,-4,36,10)}${rect(-15,-13,34,10)}${rect(-17,-22,33,10)}"/>`],
    flower:[w(circ(0,-10,9),P.yellow),`<path d="M0 16V-1M0 8c6 -1 8 -5 8 -8${circ(0,-10,9)}"/>${dot(0,-10,3)}`]
  };
  const BODY={
    round:'M0 -30C22 -30 32 -10 30 8C28 24 16 28 0 28C-16 28 -28 24 -30 8C-32 -10 -22 -30 0 -30Z',
    tall:'M0 -40C18 -40 24 -18 24 4C24 22 14 28 0 28C-14 28 -24 22 -24 4C-24 -18 -18 -40 0 -40Z',
    pear:'M0 -28C14 -28 18 -14 22 0C28 18 18 28 0 28C-18 28 -28 18 -22 0C-18 -14 -14 -28 0 -28Z',
    wide:'M0 -22C26 -22 38 -8 36 8C34 22 18 28 0 28C-18 28 -34 22 -36 8C-38 -8 -26 -22 0 -22Z',
    bean:'M-4 -30C18 -32 30 -14 28 6C26 22 14 28 -2 28C-18 28 -28 20 -28 6C-28 -12 -20 -29 -4 -30Z'
  };
  // a small round helper creature: x,y is where its feet stand
  function helper(x,y,s,o){
    o=Object.assign({shape:'round',fill:P.cream,scarf:P.orange,item:null,delay:0,flip:false,ears:true},o);
    const top={round:-30,tall:-40,pear:-28,wide:-22,bean:-30}[o.shape], it=o.item&&ITEMS[o.item], iy=top-24;
    const ey=top+20;
    let wash=w(BODY[o.shape],o.fill,.95)+w('M-23 10Q0 20 23 10L23 18Q0 28 -23 18Z',o.scarf)+w('M16 15l12 15l-10 2Z',o.scarf)
      +`<circle cx="-15" cy="${ey+9}" r="4.5" fill="${P.blush}" opacity=".55"/><circle cx="15" cy="${ey+9}" r="4.5" fill="${P.blush}" opacity=".55"/>`;
    let line=`<path d="${BODY[o.shape]}M-23 10Q0 20 23 10M-23 18Q0 28 23 18M16 16l12 14l-10 2ZM-14 29c-2 5 -10 5 -11 1M14 29c2 5 10 5 11 1M-4 ${ey+7}Q0 ${ey+11} 4 ${ey+7}"/>`
      +dot(-8,ey)+dot(8,ey);
    if(o.ears&&!it) line+=`<path d="M-17 ${top+8}c-7 -8 -1 -15 6 -9M17 ${top+8}c7 -8 1 -15 -6 -9"/>`;
    if(it){
      wash+=`<g transform="translate(0 ${iy})">${it[0]}</g>`;
      line+=`<path d="M-17 ${top+7}L-13 ${iy+17}M17 ${top+7}L13 ${iy+17}"/><g transform="translate(0 ${iy})">${it[1]}</g>`;
    } else line+=`<path d="M-27 2c-7 4 -9 11 -6 16M27 2c8 -6 14 -12 12 -20"/>`;
    return `<g transform="translate(${x} ${y-32*s}) scale(${o.flip?-s:s} ${s})"><g class="il-bob" style="animation-delay:${o.delay}s">${unit(wash,line)}</g></g>`;
  }
  // sunflower: x,y is the foot of the stem
  function sun(x,y,h,delay){
    return `<g transform="translate(${x} ${y})"><g class="il-sway" style="animation-delay:${delay}s">${unit(
      w(circ(0,-h,11),P.yellow,.9)+w('M0 -18c9 -6 15 -3 16 2c-6 4 -12 3 -16 -2Z',P.leaf)+w('M0 -30c-9 -6 -15 -3 -16 2c6 4 12 3 16 -2Z',P.leaf),
      `<path d="M0 0C-2 ${-h/2} 2 ${-h*.7} 0 ${-h+11}M0 -18c9 -6 15 -3 16 2c-6 4 -12 3 -16 -2M0 -30c-9 -6 -15 -3 -16 2c6 4 12 3 16 -2"/>
       <path d="${circ(0,-h,11)}" stroke-dasharray="5 3"/><circle cx="0" cy="${-h}" r="4.5" fill="${P.brown}" stroke="none"/>`)}</g></g>`;
  }
  function tree(x,y,r,delay){
    return `<g transform="translate(${x} ${y})"><g class="il-sway slow" style="animation-delay:${delay}s">${unit(
      w(circ(0,-r-34,r),'#fdfdfc',1)+w(circ(0,-r-34,r),P.sage,.8)+w(circ(-r*.55,-r-18,r*.62),P.leaf,.6)+w(circ(r*.6,-r-22,r*.58),P.sage,.7),
      `<path d="M-5 0C-4 -18 -6 -28 -3 -40M6 0C5 -16 7 -28 4 -40M0 -38c-6 -10 -14 -12 -20 -16M2 -38c6 -12 14 -14 18 -20"/>
       <path d="${circ(0,-r-34,r)}M${-r*.5} ${-r-40}q${r*.2} -${r*.3} ${r*.5} -${r*.1}M${r*.1} ${-r-12}q${r*.25} -${r*.25} ${r*.5} 0M${-r*.2} ${-r-70}q${r*.2} -${r*.2} ${r*.45} 0"/>`)}</g></g>`;
  }
  function cloud(x,y,s,cls){
    return `<g transform="translate(${x} ${y}) scale(${s})"><g class="il-drift ${cls||''}">${unit(
      w('M-40 8c-14 0 -14 -18 0 -18c2 -14 24 -16 30 -4c10 -8 26 0 22 12c12 0 12 12 0 12Z',P.sky,.45),
      `<path d="M-40 8c-14 0 -14 -18 0 -18c2 -14 24 -16 30 -4c10 -8 26 0 22 12c12 0 12 12 0 10"/>`)}</g></g>`;
  }
  function house(x,wd,ht,roofH,door,o){
    // x = left wall, base at y=320
    o=o||{}; const b=320, t=b-ht, cx=x+wd/2, dw=38, dh=o.dh||68, dx=cx-dw/2+(o.dOff||0);
    const doorP=`M${dx} ${b}V${b-dh+16}q0 -16 ${dw/2} -16q${dw/2} 0 ${dw/2} 16V${b}Z`;
    let wash=w(rect(x,t,wd,ht)+`M${x-16} ${t+4}L${cx} ${t-roofH}L${x+wd+16} ${t+4}Z`,'#fdfdfc',1)+w(rect(x,t,wd,ht),o.wall||P.cream,.9)+w(`M${x-16} ${t+4}L${cx} ${t-roofH}L${x+wd+16} ${t+4}Z`,o.roof||P.clay,.92)+w(doorP,door,.95);
    let line=`<path d="M${x} ${t+2}V${b}M${x+wd} ${t+2}V${b}M${x-16} ${t+4}L${cx} ${t-roofH}L${x+wd+16} ${t+4}Z${doorP}"/>`+dot(dx+dw-9,b-dh/2+4,2);
    // roof tiles
    for(let i=1;i<4;i++){ const yy=t+4-(roofH*i/4), half=(wd/2+16)*(1-i/4); line+=`<path d="M${cx-half+6} ${yy}q8 6 16 0" opacity=".7"/><path d="M${cx+half-22} ${yy}q8 6 16 0" opacity=".7"/>`; }
    (o.wins||[]).forEach(([wx,wy,ww,wh])=>{ wash+=w(rect(x+wx,t+wy,ww,wh),P.sky,.75); line+=`<path d="${rect(x+wx,t+wy,ww,wh)}M${x+wx+ww/2} ${t+wy}v${wh}M${x+wx} ${t+wy+wh/2}h${ww}M${x+wx-4} ${t+wy+wh+3}h${ww+8}"/>`; });
    if(o.round){ wash+=w(circ(cx,t-roofH*.42,10),P.sky,.75); line+=`<path d="${circ(cx,t-roofH*.42,10)}"/>`; }
    if(o.chim){ wash+=w(rect(x+wd-40,t-roofH*.72,16,30),P.stone); line+=`<path d="M${x+wd-40} ${t-roofH*.42}v-22h16v32"/>`; }
    return unit(wash,line);
  }
  const svg=(vb,label,body)=>`<svg class="il" viewBox="0 0 ${vb}" role="img" aria-label="${label}" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;

  const SCENES={
    // a small square with three houses, one door per programme
    doors:()=>svg('800 380','Illustration: a small town square with three houses, one with a blue door, one orange, one green',
      cloud(170,60,1,'')+cloud(640,44,.8,'b')
      +unit(w('M70 332c60 -22 600 -22 660 0c-40 26 -620 26 -660 0Z',P.stone,.7),
        `<path d="M150 338q10 -7 20 0M210 348q10 -7 20 0M290 340q10 -7 20 0M370 350q10 -7 20 0M450 341q10 -7 20 0M530 349q10 -7 20 0M610 339q10 -7 20 0M250 356q10 -7 20 0M490 357q10 -7 20 0"/>`)
      +tree(262,236,50,0)+tree(430,196,58,.8)+tree(596,240,46,1.5)
      +house(176,150,128,62,P.sky,{wins:[[18,26,26,28]],chim:true,dOff:22})
      +house(336,134,162,74,P.orange,{wins:[[12,30,22,30],[100,30,22,30]],round:true,dh:76,wall:'#f8f0dc',roof:'#cf7f5c'})
      +house(480,150,118,58,P.leaf,{wins:[[104,24,26,26]],dOff:-20,roof:'#dd9470'})
      // lamp post
      +unit(`<circle cx="118" cy="204" r="20" fill="${P.yellow}" opacity=".5" class="il-glow"/>`+w(rect(110,194,16,22),P.yellow,.9),
        `<path d="M118 322V216M110 194h16v22h-16ZM106 194h24M112 194l6 -10l6 10M108 322h20"/>`)
      +sun(146,324,54,0)+sun(164,326,40,.5)+sun(652,324,58,.3)+sun(674,326,42,.9)+sun(696,324,50,1.3)
      +helper(318,334,.62,{fill:P.yellow,scarf:P.clay,item:'letters',delay:.2})
      +helper(742,340,.5,{shape:'pear',item:'flower',delay:.9,flip:true})),

    // a creator filming their desk, a helper bringing the post
    desk:()=>svg('640 400','Illustration: a creator films their desk with a phone on a tripod while a small helper carries a stack of letters',
      // desk top
      unit(w('M60 292h520l44 62h-608Z',P.wood,.75),`<path d="M60 292h520M16 354h608M60 292l-44 62M580 292l44 62"/>`)
      // person
      +unit(w('M150 300c-6 -52 12 -92 62 -96c50 4 70 42 66 96Z',P.sage,.92)+w('M262 226c20 6 40 4 58 -6l6 16c-22 12 -46 14 -68 6Z',P.sage,.92)
          +w(circ(212,170,36),'#fdfdfc',1)+w(circ(212,170,36),'#f6dcc4',.95)
          +w('M176 164c-6 -34 20 -52 44 -46c22 -4 36 16 30 40c-12 -14 -30 -20 -50 -16c-10 2 -18 10 -24 22Z',P.hair,.9)
          +w(circ(330,226,8),'#f6dcc4',.95)
          +`<circle cx="194" cy="182" r="6" fill="${P.blush}" opacity=".55"/><circle cx="232" cy="182" r="6" fill="${P.blush}" opacity=".55"/>`,
        `<path d="M150 300c-6 -52 12 -92 62 -96c50 4 70 42 66 96M262 226c20 6 40 4 58 -6M258 248c22 8 46 6 68 -6M170 250c-4 16 -4 32 -2 48"/>
         <path d="${circ(212,170,36)}M176 164c-6 -34 20 -52 44 -46c22 -4 36 16 30 40c-12 -14 -30 -20 -50 -16c-10 2 -18 10 -24 22M194 172q5 -5 10 0M222 172q5 -5 10 0M204 188q8 7 16 0${circ(330,226,8)}"/>`)
      // phone on tripod
      +unit(w('M318 208h46v30h-46Z','#3a3531',.9)+`<circle cx="356" cy="215" r="3" fill="${P.blush}" class="il-glow"/>`,
        `<path d="M318 208h46v30h-46ZM341 238v14M341 252l-22 40M341 252l2 40M341 252l24 40"/>`)
      // mug + steam
      +unit(w('M92 250h34v38h-34Z',P.yellow,.9),`<path d="M92 250h34v38h-34ZM126 258c14 0 14 20 0 20"/><path class="il-steam" d="M102 240c-5 -8 5 -12 0 -20M116 240c-5 -8 5 -12 0 -20"/>`)
      // notebook
      +unit(w('M176 312l62 -6l62 6l10 28l-72 -6l-72 6Z',P.white,.95),`<path d="M176 312l62 -6l62 6l10 28l-72 -6l-72 6ZM238 306v28M192 318l34 -3M190 326l36 -3M252 315l34 3M252 323l36 3"/>`)
      // plant
      +`<g transform="translate(556 288)"><g class="il-sway slow">${unit(w('M-16 -34h32l-6 34h-20Z',P.clay,.9)+w('M0 -34c-18 -8 -26 -26 -22 -40c14 4 22 20 22 40Z',P.leaf)+w('M0 -34c16 -10 24 -30 18 -46c-14 8 -20 26 -18 46Z',P.sage)+w('M0 -34c-4 -20 0 -44 -4 -58c-10 14 -8 40 4 58Z',P.leaf,.7),
          `<path d="M-16 -34h32l-6 34h-20ZM0 -34c-18 -8 -26 -26 -22 -40c14 4 22 20 22 40M0 -34c16 -10 24 -30 18 -46c-14 8 -20 26 -18 46M0 -34c-4 -20 0 -44 -4 -58"/>`)}</g></g>`
      +helper(452,294,1,{item:'letters',delay:.3,flip:true})
      // pencil
      +unit(w('M400 332l70 6l-1 7l-70 -6Z',P.yellow,.9),`<path d="M400 332l70 6l-1 7l-70 -6ZM470 338l10 5l-11 2"/>`)),

    // a partner holding a door open for a parade of helpers
    parade:()=>svg('760 380','Illustration: a partner holds a door open while five small helpers walk through carrying a calendar, an envelope, a clipboard, a watering can and a flower',
      cloud(560,54,.9,'')
      +unit(w('M30 330c80 -16 620 -16 700 0c-50 20 -650 20 -700 0Z',P.stone,.6),`<path d="M300 342q10 -6 20 0M400 348q10 -6 20 0M520 342q10 -6 20 0M640 348q10 -6 20 0M180 346q10 -6 20 0"/>`)
      // door frame and open door
      +unit(w('M96 96h104v232h-104Z',P.yellow,.35)+w('M40 110l56 -14v232l-56 16Z',P.sage,.95)+w('M88 84h120v14h-120Z',P.clay,.9),
        `<path d="M96 328V96h104v232M88 84h120v14h-120ZM40 110l56 -14v232l-56 16ZM50 132l36 -8v84l-36 8ZM50 232l36 -8v76l-36 10Z"/>`+dot(82,222,3))
      // partner
      +unit(w('M222 318c-8 -60 0 -112 36 -116c36 4 44 56 36 116Z',P.clay,.92)+w('M232 222c-40 -6 -84 -8 -124 -8l0 16c40 2 84 4 124 12Z',P.clay,.92)
          +w(circ(258,176,30),'#fdfdfc',1)+w(circ(258,176,30),'#f1cfb2',.95)+w(circ(102,222,8),'#f1cfb2',.95)
          +w('M228 174c-6 -30 14 -44 34 -40c20 -2 32 14 26 36c-10 -14 -30 -20 -44 -14c-8 3 -12 10 -16 18Z','#3f3430',.9)
          +`<circle cx="244" cy="186" r="5" fill="${P.blush}" opacity=".55"/><circle cx="274" cy="186" r="5" fill="${P.blush}" opacity=".55"/>`,
        `<path d="M222 318c-8 -60 0 -112 36 -116c36 4 44 56 36 116M244 318v14h-14M272 318v14h14M232 222c-40 -6 -84 -8 -122 -8M232 242c-40 -8 -84 -10 -122 -12${circ(102,222,8)}M290 230c16 -10 26 -26 28 -46"/>
         <path d="${circ(258,176,30)}M228 174c-6 -30 14 -44 34 -40c20 -2 32 14 26 36c-10 -14 -30 -20 -44 -14c-8 3 -12 10 -16 18M250 188q8 7 16 0"/>${dot(248,176,2.4)}${dot(268,176,2.4)}`+w(circ(318,180,7),'#f1cfb2',.95))
      +helper(372,336,.98,{item:'calendar',delay:0,flip:true})
      +helper(458,340,.86,{shape:'tall',fill:P.yellow,scarf:P.clay,item:'envelope',delay:.25,flip:true})
      +helper(538,336,.92,{shape:'wide',item:'clipboard',scarf:P.leaf,delay:.5,flip:true})
      +helper(622,340,.84,{shape:'pear',fill:P.sky,scarf:P.orange,item:'can',delay:.75,flip:true})
      +helper(696,338,.68,{shape:'bean',fill:P.sage,scarf:P.yellow,item:'flower',delay:1,flip:true}))
  };

  window.TS=window.TS||{};
  TS.illo=name=>SCENES[name]?SCENES[name]():'';
  // painted versions (made by Shivam with Canva's image generator); the drawn scenes above stay as a fallback
  const ART={doors:['three-doors','A small cobbled town square with three cottages, one with a blue door, one orange, one green',2720,1536],
    desk:['creator-at-desk','A creator films their desk with a phone on a tripod while a small round helper in a scarf carries letters',2336,1760],
    parade:['partner-parade','A partner holds a door open while a parade of small round helpers walks through',2336,1760]};
  document.querySelectorAll('[data-illo]').forEach(el=>{ const a=ART[el.dataset.illo]; el.classList.add('il-wrap');
    if(!a){ el.innerHTML=TS.illo(el.dataset.illo); return; }
    const img=new Image(); img.className='il-art'+(el.dataset.illo==='parade'?' framed':''); img.alt='Illustration: '+a[1]; img.width=a[2]; img.height=a[3]; img.decoding='async';
    img.onerror=()=>{ el.innerHTML=TS.illo(el.dataset.illo); }; img.src='assets/illo/'+a[0]+'.jpg'; el.appendChild(img); });
})();
