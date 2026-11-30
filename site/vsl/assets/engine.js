/* Motor das cenas da VSL do CAIYUAN.
   O capítulo define antes: TIMING (timing.json da narração), SUB (frases), LOC (locale), CUR (moeda).
   Modo embed (?embed=1): o player da página controla o tempo com OPENER.seek(t) a partir do áudio.
   Sem embed: toca sozinho com o próprio áudio (para teste). */
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
const W=1920,H=1080,Q=new URLSearchParams(location.search),EMBED=Q.has('embed');
const LITE=Q.has('lite')||(!Q.has('full')&&(matchMedia('(pointer:coarse)').matches||Math.min(innerWidth,innerHeight)<500));
const ZH=/^zh/.test(document.documentElement.lang);
document.documentElement.classList.toggle('lite',LITE);document.documentElement.classList.toggle('zh',ZH);
if(Q.has('nosub'))document.documentElement.classList.add('nosub');
function fit(){const s=Math.min(innerWidth/W,innerHeight/H);$('#stage').style.transform=`translate(-50%,-50%) scale(${s})`;}addEventListener('resize',fit);fit();
const P=TIMING.paragraphs,S=(p,s=0)=>P[p].sentences[s].start,E=(p,s)=>{const q=P[p].sentences;return q[s===undefined?q.length-1:s].end;};
const DUR=TIMING.duration+.8;
const spread=(p,s,n,i,f=.8)=>S(p,s)+i*(E(p,s)-S(p,s))*f/Math.max(1,n);
/* desfoque de movimento (desligado no modo leve) */
const defs=$('#filters defs');let fc=0;
function makeBlur(){const id='mb'+(fc++),NS='http://www.w3.org/2000/svg';const f=document.createElementNS(NS,'filter');f.id=id;f.setAttribute('x','-70%');f.setAttribute('y','-70%');f.setAttribute('width','240%');f.setAttribute('height','240%');const g=document.createElementNS(NS,'feGaussianBlur');g.setAttribute('stdDeviation','0 0');f.appendChild(g);defs.appendChild(f);return{url:`url(#${id})`,node:g};}
function blurTween(tl,t,at,from,to,dur,{ease='power3.out',ax=1,ay=.08}={}){if(LITE)return;const b=makeBlur(),o={v:from};tl.set(t,{filter:b.url},at);tl.to(o,{v:to,duration:dur,ease,onUpdate(){b.node.setAttribute('stdDeviation',`${(o.v*ax).toFixed(2)} ${(o.v*ay).toFixed(2)}`);}},at);tl.set(t,{filter:'none'},at+dur);}
const VERT={ax:.1,ay:1},HORZ={ax:1,ay:.1};
/* quebra as frases em palavras (chinês: por caractere) */
$$('.line').forEach(el=>{const out=[];const word=t=>{if(/^[.,!?;:。?!,、:;]+$/.test(t)&&out.length){out[out.length-1].appendChild(document.createTextNode(t));return;}const s=document.createElement('span');s.className='w';s.textContent=t;out.push(s);};
  el.childNodes.forEach(n=>{if(n.nodeType===3){if(ZH)[...n.textContent.replace(/\s+/g,'')].forEach(word);else n.textContent.split(/\s+/).filter(Boolean).forEach(word);}
  else{const s=document.createElement('span');s.className='w';s.appendChild(n.cloneNode(true));out.push(s);}});el.textContent='';out.forEach(s=>el.appendChild(s));});
const tl=gsap.timeline({paused:true}),rig=$('#world');
const say=(sel,at,{dur=.55,st}={})=>{const el=$(sel),ws=$$('.w',el);st=st??(ZH?.03:.07);tl.set(el,{opacity:1},at);tl.fromTo(ws,{opacity:0,yPercent:60,scaleY:1.25},{opacity:1,yPercent:0,scaleY:1,duration:dur,ease:'power4.out',stagger:st,immediateRender:false},at);blurTween(tl,el,at,22,0,dur+st*ws.length,VERT);$$('.hl i',el).forEach((h,i)=>tl.fromTo(h,{scaleX:0},{scaleX:1,duration:.45,ease:'power3.out',immediateRender:false},at+st*ws.length+.15+i*.2));};
const unsay=(sel,at)=>{const el=$(sel);tl.to($$('.w',el),{opacity:0,yPercent:-50,duration:.3,ease:'power2.in',stagger:ZH?.008:.015},at);blurTween(tl,el,at,0,30,.4,{ease:'power2.in',...VERT});tl.set(el,{opacity:0},at+.5);};
const fly=(sel,at,from={x:0,y:80,rotate:0,scale:1.04},dur=.8)=>{tl.fromTo(sel,{opacity:0,...from},{opacity:1,x:0,y:0,rotate:0,scale:1,duration:dur,ease:'power4.out',immediateRender:false},at);blurTween(tl,sel,at,30,0,dur*.7,Math.abs(from.x||0)>Math.abs(from.y||0)?HORZ:VERT);};
const pop=(sel,at,rot=0,dur=.5)=>tl.fromTo(sel,{opacity:0,scale:.4,rotate:rot*3},{opacity:1,scale:1,rotate:rot,duration:dur,ease:'back.out(2)',immediateRender:false},at);
const out=(sel,at,dur=.3)=>tl.to(sel,{opacity:0,duration:dur,ease:'power2.in'},at);
const fadeIn=(sel,at,dur=.5)=>tl.fromTo(sel,{opacity:0},{opacity:1,duration:dur,immediateRender:false},at);
const stampIn=(sel,at,rot=-6)=>tl.fromTo(sel,{opacity:0,scale:1.8,rotate:rot},{opacity:1,scale:1,rotate:rot,duration:.35,ease:'back.out(2.2)',immediateRender:false},at);
const money=v=>(v<0?'− ':'')+CUR+Math.round(Math.abs(v)).toLocaleString(LOC);
$$('[data-m]').forEach(el=>{const v=+el.dataset.m;el.textContent=(v>0&&'plus' in el.dataset?'+ ':'')+money(v)+(el.dataset.s||'');});
const count=(sel,from,to,at,dur=1,f=money,ease='power3.out')=>{const o={v:from};tl.set(sel,{textContent:f(from)},0);tl.to(o,{v:to,duration:dur,ease,onUpdate(){$(sel).textContent=f(o.v);}},at);};
/* câmera */
const C={x:960,y:540,z:1};function applyCam(){rig.style.transform=`translate(${960-C.x*C.z}px,${540-C.y*C.z}px) scale(${C.z})`;}
const look=(at,x,y,z,dur=1.4,ease='sine.inOut')=>tl.to(C,{x,y,z,duration:dur,ease,onUpdate:applyCam},at);
const into=(at,x,y,z)=>tl.to(C,{x,y,z,duration:.85,ease:'power2.in',onUpdate:applyCam},at-.85);
const settle=(at,x,y,z)=>tl.to(C,{x,y,z,duration:1.1,ease:'power3.out',onUpdate:applyCam},at);
const travel=(at,x,y=540,z=1)=>{into(at,(C._x??960)+(x-(C._x??960))*.45,y,1.25);settle(at,x,y,z);C._x=x;};
const breath=(a,b,z)=>tl.to(C,{z,duration:Math.max(.2,b-a),ease:'sine.inOut',onUpdate:applyCam},a);
const camAt=(x,y=540,z=1)=>{tl.set(C,{x,y,z,onUpdate:applyCam},0);C._x=x;};
/* fundo sempre vivo */
tl.to('#o1',{x:500,y:200,duration:DUR,ease:'sine.inOut'},0);tl.to('#o2',{x:-600,y:-300,duration:DUR,ease:'sine.inOut'},0);
/* legenda */
const sub=$('#sub');let cur=-1;const SS=[];P.forEach((p,pi)=>p.sentences.forEach((s,si)=>SS.push([s.start,s.end+.25,SUB[pi][si]])));
function subs(t){let k=-1;for(let i=0;i<SS.length;i++)if(t>=SS[i][0]&&t<SS[i][1])k=i;if(k!==cur){cur=k;sub.textContent=k<0?'':SS[k][2];sub.style.opacity=k<0?0:1;}}
function finish(){
  /* luz vazando a cada troca de cena (efeito de transição) */
  if(!LITE)P.forEach((p,i)=>{if(!i)return;const at=Math.max(0,p.start-.55);
    tl.fromTo('#leak i',{xPercent:-120,opacity:0},{xPercent:230,opacity:1,duration:1.15,ease:'power2.inOut',immediateRender:false},at);
    tl.to('#leak i',{opacity:0,duration:.35},at+.8);
    tl.fromTo('#leak b',{xPercent:-150,opacity:0},{xPercent:450,opacity:1,duration:.9,ease:'power3.inOut',immediateRender:false},at+.12);
    tl.to('#leak b',{opacity:0,duration:.25},at+.75);});
  tl.to({},{duration:.01},DUR);
  const vo=$('#vo');let audioOn=false;
  function start(){tl.play(0);if(vo&&vo.getAttribute('src')){vo.currentTime=0;vo.play().then(()=>audioOn=true).catch(()=>{});}}
  if(!EMBED)gsap.ticker.add(()=>subs(tl.time()));
  window.OPENER={W,H,DURATION:DUR,tl,ready:false,
    seek(t){tl.pause(Math.max(0,Math.min(t,DUR)),false);applyCam();subs(tl.time());},
    play:start,setSub(on){document.documentElement.classList.toggle('nosub',!on);}};
  if(!EMBED){tl.eventCallback('onComplete',()=>{if(!Q.has('once'))start();});
    gsap.ticker.add(()=>{if(!audioOn||tl.paused())return;if(Math.abs(vo.currentTime-tl.time())>.12)vo.currentTime=tl.time();});
    addEventListener('keydown',e=>{if(e.code==='Space'){e.preventDefault();tl.paused()?tl.play():tl.pause();}});}
  document.fonts.ready.then(()=>{OPENER.seek(0);window.OPENER.ready=true;
    if(EMBED||Q.has('clean'))return;
    const go=()=>{removeEventListener('pointerdown',go);start();};addEventListener('pointerdown',go);tl.play(0);});
}
