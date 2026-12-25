// Dotpress · Patrick Gunderson's Genetic Portrait
// Based on https://codepen.io/gunderson/pen/pomgqXL
import {box,canvasSize,clamp,inkName,mm,names,padded,rgb} from './core/page.mjs';
import {DrawingHistory,selectPlot} from './core/history.mjs';
import {Competition,chances} from './core/generation.mjs';
import {PigmentSurface,linearColor,swatchColor} from './core/pigment.mjs';
import {controllerY,commonMachine,numericFields,checkMachine,workZ,travelHeight,paperHeight,sweepZ,parkHeight,
  sweeps,planPlot,poseAt,gcode as encodeGcode,motionRoute as buildMotion} from './core/plotter.mjs';
import {zipFiles} from './core/archive.mjs';
import * as dauber from './systems/dots.mjs';
import * as pen from './systems/pen.mjs';
import {penChart} from './systems/pen-chart.mjs';

let system=dauber;
const unitName=()=>system===pen?'stroke':'dot';
const unitPlural=()=>unitName()+'s';


// === Defaults and run state ===============================================

const $ = id => document.getElementById(id);
const portrait = './assets/default-portrait.png';
const defaults = {w:318.5,h:318.5,top:12,right:12,bottom:12,left:12,minR:1.5,maxR:6,candidates:8,batch:2,resolution:1024};
const margins = ['top','bottom','left','right'];
const sizes = ['w','h', ...margins];
const generation = ['candidates','batch','minR','maxR','resolution'];
const hex = /^#[0-9a-f]{6}$/i;
const count = n => n.toLocaleString('en-US');
const quantity = (n,word,plural=word+'s') => count(n)+' '+(n===1?word:plural);
const layerLimit = 32;
let nextId = 1;
const ink = (color,density=0.30) => ({id:nextId++,color,density});
let layers = [ink('#000000'),ink('#ff00ff'),ink('#00ffff'),ink('#ffff00')];
let page = {...defaults}, paper = '#ffffff', linked = true;
// Save both the UTC instant and the original local clock label. Pausing
// does not change the run identity, nor does opening an exported SVG.
function newRun() {
  const now=new Date(),stamp=new Date(now.getTime()-60000*now.getTimezoneOffset()).toISOString();
  return {started:now.toISOString(),label:stamp.slice(0,-1).replaceAll('-','').replaceAll(':','').replace(/[T.]/g,'-')};
}
let run=null, activeMs=0, resumedAt=0, timelineMs=0;
const savedRun=r=>r && typeof r.started==='string' && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(r.started) &&
  Number.isFinite(Date.parse(r.started)) && typeof r.label==='string' && /^\d{8}-\d{6}-\d{3}$/.test(r.label) ? {started:r.started,label:r.label}:null;
let drawing=new DrawingHistory(), target, source, referenceName, unpaired = false;
let screen, trial, mode = 'print', running = false, loaded = false, dirty = false;
let sampleTime = 0, lastCount = 0, lastStats = 0, pendingImage = 0;
let playback, sequence, plan, playing = false, lastTick = 0;
let zoom = 1, noticeTimer;
let camCursor=0;


// === Page validation, presets and margins =================================

function check(p) {
  const b = box(p);
  if (Object.keys(defaults).some(k=>!Number.isFinite(p[k]))) return 'Enter a value for every field.';
  if (!Number.isInteger(p.resolution) || p.resolution<128 || p.resolution>4096) return 'Use a render size of 128–4096 whole pixels.';
  if (p.w<1 || p.h<1 || p.w>5000 || p.h>5000 || margins.some(k=>p[k]<0)) return 'Use a 1–5000 mm page and nonnegative margins.';
  if (p.minR<0.01 || p.maxR<p.minR) return 'Use radii of at least 0.01 mm, with max ≥ min.';
  if (!p.pen && 2*p.maxR>Math.min(b.w,b.h)) return 'The largest dot must fit inside the margins.';
  if (!Number.isInteger(p.candidates) || p.candidates<1 || p.candidates>256 ||
      !Number.isInteger(p.batch) || p.batch<1 || p.batch>64) return 'Use 1–256 candidates and 1–64 marks per generation.';
  if (p.pen) return pen.checkPage(p);
}

// Stock sizes are paper dimensions; margins are applied separately.
const stock=[
  ['Squares trimmed from larger sheets',25.4,[
    ['8 × 10',8,8],['Letter',8.5,8.5],['11 × 14',10,10],['Tabloid',11,11],['Arch B',12,12],
    ['Super B',13,13],['16 × 20',16,16],['ANSI C',17,17],['Arch C',18,18],['20 × 24',20,20],
    ['ANSI D',22,22],['Arch D',24,24],['30 × 40',30,30],['32 × 40',32,32],['ANSI E',34,34],['Arch E',36,36]
  ]],
  ['US paper',1,[
    ['Letter',215.9,279.4],['Legal',215.9,355.6],['Tabloid',279.4,431.8],
    ['Super B',330.2,482.6],['ANSI C',431.8,558.8],['ANSI D',558.8,863.6],['ANSI E',863.6,1117.6]
  ]],
  ['ISO paper',1,[
    ['A4',210,297],['A3',297,420],['A2',420,594],['A1',594,841],['A0',841,1189]
  ]],
  ['Photos and fine art',25.4,[
    ['',8,10],['',8,12],['',11,14],['',16,20],['',16,24],['',20,24],
    ['',20,30],['',24,30],['',24,32],['',30,40],['',32,40]
  ]],
  ['Architectural and poster',25.4,[
    ['Arch A',9,12],['Arch B',12,18],['Arch C',18,24],['Arch D',24,36],['Arch E1',30,42],['Arch E',36,48],['',36,54],['',36,60]
  ]]
];
let lockedRatio=null;
function paperPresets() {
  for (const [label,factor,items] of stock) {
    const group=document.createElement('optgroup');
    group.label=label;
    for (const [name,w,h] of items) {
      const metric=label==='ISO paper';
      const units=metric?' mm':' in', divisor=metric || factor===25.4?1:25.4;
      const size=mm(w/divisor)+' × '+mm(h/divisor)+units;
      const opt=new Option(w===h ? size+' · from '+name : (name?name+' · ':'')+size,mm(w*factor)+','+mm(h*factor));
      group.append(opt);
    }
    $('paperSize').append(group);
  }
  $('paperSize').onchange=()=>{
    if (!$('paperSize').value) return;
    const [w,h]=$('paperSize').value.split(',').map(Number);
    const landscape=Number($('w').value)>Number($('h').value);
    $('w').value=landscape ? h : w;
    $('h').value=landscape ? w : h;
    lockPaper();
    validatePage();
  };
  $('rotate').onclick=()=>{
    const w=$('w').value;
    $('w').value=$('h').value;
    $('h').value=w;
    lockPaper();
    validatePage();
  };
  $('lockRatio').onchange=()=>{lockPaper(); stagedEdit();};
}
function lockPaper() {
  const ratio=$('w').valueAsNumber/$('h').valueAsNumber;
  if (!Number.isFinite(ratio) || ratio<=0) $('lockRatio').checked=false;
  lockedRatio=$('lockRatio').checked ? ratio : null;
  let label=lockedRatio ? mm(ratio)+':1' : 'Free';
  for (let d=1;lockedRatio && d<=100;d++) {
    const n=Math.round(ratio*d);
    if (Math.abs(ratio*d-n)<1e-6) {label=n+':'+d; break;}
  }
  $('ratioValue').textContent=label;
}
function showArea(p) {
  const b=box(p);
  $('printArea').textContent=b.w>0 && b.h>0 ? mm(b.w)+' × '+mm(b.h)+' mm' : '—';
  const [width,height]=canvasSize(p);
  $('raster').textContent=check(p)?'—':width+' × '+height;
  $('rasterNote').textContent='Longest side, 128–4096 px. '+(p.resolution>2048?'High memory use. ':'')+'Changes start a new run. Mark sizes stay in mm.';
  const key=Math.min(p.w,p.h)+','+Math.max(p.w,p.h);
  $('paperSize').value=Array.from($('paperSize').options).some(o=>o.value===key)?key:'';
}

// === Plotter profile and Z coordinates ====================================


const machineDefaults={...commonMachine,...dauber.machineSettings,...pen.machineSettings};
const numericSettings=numericFields(machineDefaults);
let machine={...machineDefaults};
function displayMachine() {
  const m=machine;
  for (const k of numericSettings) $(k).value=m[k];
  $('fan').value=m.fan;
  $('sweep').checked=m.sweep;
  $('origin').value=m.origin;
  $('dwellUnit').value=m.dwellUnit;
  $('park').checked=m.park;
  showMachine(m);
}
function showMachine(m) {
  $('bedZ').textContent=Number.isFinite(m.blockHeight)?paperHeight(m)+' mm':'—';
  $('sweepSettings').hidden=!m.sweep;
  $('sweepZ').textContent=Number.isFinite(sweepZ(m))?sweepZ(m)+' mm':'—';
  const b=box(page);
  const sweepSeconds=60*(b.w*m.sweepRows+b.h*(1-1/m.sweepRows))/m.sweepFeed;
  $('sweepEstimate').textContent=!sweeps(m)?'Select a fan output and a positive wait to enable motion.':
    machineError?'Check settings before sweeping.':'At least '+mm(Math.max(m.dryTime,sweepSeconds))+' s per interval, plus positioning as needed.';
  $('dwellRow').hidden=!m.dwell && !m.dryTime && m.fan==='off';
  $('dryNote').textContent=m.fan==='off' ? 'Zero disables drying waits. The fan stays off unless you select an output.' :
    'Gen 1 Buildbotics · '+m.fan+' on, '+m.fan+'.1 off. Only active during drying waits. Verify an unused isolated output with the fan disconnected.';
  $('dryNote').classList.toggle('error',m.fan!=='off');
  $('parking').hidden=$('parkReadout').hidden=!m.park;
  $('parkValue').textContent=Number.isFinite(parkHeight(m))?parkHeight(m)+' mm':'—';
  const heights=penDraft?($('penTip').value==='flex'?[m.penZ,m.flexZ]:[m.penZ]):[m.zSmall,m.zLarge];
  $('contactValues').textContent=heights.map(z=>Number.isFinite(workZ(m,z))?workZ(m,z):'—').join(' → ')+' mm';
  $('travelZ').textContent=Number.isFinite(travelHeight(m))?travelHeight(m)+' mm':'—';
  $('profileNote').textContent=machineError || (penDraft?'Check the mounted pen, paper zero and clearance before plotting.':'Lift, park and fan clearance use the same paper zero as the marks. Confirm machine travel limits before plotting.');
  $('profileNote').classList.toggle('error',!!machineError);
}
function changeMachine() {
  const m={...machine};
  for (const k of numericSettings) {
    if ((!$('park').checked && ['parkX','parkY','parkZ'].includes(k) && !Number.isFinite($(k).valueAsNumber)) || (!$('sweep').checked && k.startsWith('sweep'))) {
      $(k).value=m[k];
      continue;
    }
    const n=$(k).valueAsNumber;
    m[k]=k==='columns'?n:mm(n);
  }
  m.fan=$('fan').value;
  m.sweep=$('sweep').checked;
  m.origin=$('origin').value;
  m.dwellUnit=$('dwellUnit').value;
  m.park=$('park').checked;
  if (penDraft && $('penTip').value!=='flex') m.flexZ=Math.min(m.penZ,m.flexZ);
  machineError=checkMachine(m,penDraft?pen:dauber) || '';
  if (!machineError) {
    machine=m;
    if (penDraft && $('penTip').value!=='flex') $('flexZ').value=m.flexZ;
  }
  showMachine(m);
  stagedEdit();
}
function openControls(section,focus) {
  if (!loaded) return;
  if (running) setRunning(false);
  if (mode==='plot') setMode('print');
  if (matchMedia('(max-width:670px)').matches) document.body.classList.add('menu');
  $(section).scrollIntoView({block:'start'});
  $(focus).focus({preventScroll:true});
}

// === Candidate thumbnails =================================================

// Sample a complete competition periodically. Each thumbnail includes the
// current print and its actual trial composite, even when the ink is buried.
let candidatePage=0, sampleAfter=0, previews=true, imageBuffer, previewBuffer;
const poolSize=8;
function poolLayout() {
  $('pool').hidden=!running || !previews;
  $('togglePool').setAttribute('aria-pressed',previews);
  $('togglePool').hidden=!running;
  if ($('pool').hidden) return;
  const pages=Math.ceil(page.candidates/poolSize);
  candidatePage=clamp(candidatePage,0,pages-1);
  const start=candidatePage*poolSize;
  $('trialCount').textContent=page.candidates;
  $('trialPager').hidden=pages<=1;
  $('prevTrials').disabled=!candidatePage;
  $('nextTrials').disabled=candidatePage===pages-1;
  $('trialPage').textContent=(candidatePage+1)+' / '+pages;
  $('trialGrid').replaceChildren();
  $('outcome').textContent='';
  $('otherWinner').hidden=true;
  for (let i=start;i<Math.min(start+poolSize,page.candidates);i++) {
    const fig=document.createElement('figure'), thumb=document.createElement('canvas'), label=document.createElement('figcaption');
    thumb.width=Math.max(1,Math.round(screen.w*200/Math.max(screen.w,screen.h)));
    thumb.height=Math.max(1,Math.round(screen.h*200/Math.max(screen.w,screen.h)));
    label.textContent=padded(i+1);
    thumb.setAttribute('aria-label','Candidate '+(i+1));
    fig.append(thumb,label);
    $('trialGrid').append(fig);
  }
  sampleAfter=0;
  trial=null;
}
// Keep the rows from one competition together. Prefer actual improvements,
// then show a rejected batch if no improvement arrives for a while.
function drawCandidate(fig,index,dots,won) {
  const thumb=fig.firstElementChild;
  if (fig===$('otherWinner')) {
    const first=$('trialGrid').firstElementChild.firstElementChild;
    thumb.width=first.width;
    thumb.height=first.height;
    thumb.setAttribute('aria-label','Winning candidate '+(index+1));
  }
  const regions=[];
  for (const dot of dots) {
    screen.stamp(dot,true);
    regions.push(system.bounds(screen,dot));
  }
  screen.composite(true,previewBuffer.data);
  const ctx=thumb.getContext('2d');
  const buffer=imageBuffer.getContext('2d');
  for (const rect of regions) buffer.putImageData(previewBuffer,0,0,...rect);
  ctx.drawImage(imageBuffer,0,0,thumb.width,thumb.height);
  for (const rect of regions) {
    buffer.putImageData(screen.image,0,0,...rect);
    const [left,top,width,height]=rect;
    for (let row=top;row<top+height;row++) {
      const i=(row*screen.w+left)*4;
      previewBuffer.data.set(screen.image.data.subarray(i,i+width*4),i);
    }
  }
  for (const d of dots) system.highlight(ctx,d,page,won);
  fig.classList.toggle('winner',won);
  fig.lastChild.textContent=padded(index+1)+(won?' ✓':'');
  fig.title='Candidate '+(index+1)+' · '+dots.map(d=>inkName(layers.find(l=>l.id===d.ink))).join(', ');
  if (won && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    fig.animate([{transform:'scale(1.045)'},{transform:'scale(1)'}],{duration:125,easing:'ease-out'});
  }
}
function previewEnd({winner,samples,best}) {
  const now=performance.now();
  if (!best && sampleAfter && now<sampleAfter+350) return;
  if (!imageBuffer || imageBuffer.width!==screen.w || imageBuffer.height!==screen.h) {
    imageBuffer=document.createElement('canvas');
    imageBuffer.width=screen.w;
    imageBuffer.height=screen.h;
    previewBuffer=imageBuffer.getContext('2d').createImageData(screen.w,screen.h);
  }
  // One snapshot per displayed competition. Patch only candidate regions.
  previewBuffer.data.set(screen.image.data);
  imageBuffer.getContext('2d').putImageData(screen.image,0,0);
  const start=candidatePage*poolSize;
  Array.from($('trialGrid').children).forEach((fig,i)=>{
    drawCandidate(fig,start+i,samples[i],start+i===winner);
  });
  const extra=$('otherWinner');
  extra.hidden=winner<0 || (winner>=start && winner<start+samples.length);
  if (!extra.hidden) drawCandidate(extra,winner,best,true);
  $('outcome').classList.toggle('accepted',winner>=0);
  $('outcome').textContent='Gen '+count(drawing.iterations)+(winner<0?' · No gain':' · #'+padded(winner+1)+' won');
  sampleAfter=now+120;
}

// === Reference image and print reconstruction =============================

function drawTarget() {
  const [w,h]=canvasSize(page), c=$('reference'), b=box(page);
  c.width=w; c.height=h;
  const ctx=c.getContext('2d',{willReadFrequently:true});
  ctx.fillStyle=paper;
  ctx.fillRect(0,0,w,h);
  const scale=Math.min(b.w/source.width,b.h/source.height);
  const dw=source.width*scale, dh=source.height*scale;
  ctx.imageSmoothingQuality='high';
  ctx.drawImage(source,(b.x+(b.w-dw)/2)*w/page.w,(b.y+(b.h-dh)/2)*h/page.h,dw*w/page.w,dh*h/page.h);
  target=ctx.getImageData(0,0,w,h).data;
  drawThumb();
}
function drawThumb() {
  const img=pendingSource?.image || source, name=pendingSource?.name || referenceName;
  const thumb=$('thumb').getContext('2d');
  const s=Math.min(132/img.width,132/img.height);
  thumb.fillStyle=draft.paper; thumb.fillRect(0,0,132,132);
  thumb.drawImage(img,(132-img.width*s)/2,(132-img.height*s)/2,img.width*s,img.height*s);
  $('sourceName').textContent=name;
  $('restore').hidden=name==='Default portrait';
}

function createSurface(canvas,evaluate=false) {
  return new PigmentSurface(canvas,{page,layers,paper,coverage:system.coverage,target:evaluate?target:null});
}
function rebuild() {
  trial=null;
  imageBuffer=previewBuffer=screen=null;
  showMachine(machine);
  $('markLabel').textContent=page.pen?'Strokes':'Dots';
  $('drawLegend').hidden=!page.pen;
  $('reset').title=page.pen?'Reset strokes':'Reset dots';
  $('reset').setAttribute('aria-label',$('reset').title);
  drawTarget();
  screen=createSurface($('art'),true);
  for (let i=0;i<drawing.cursor;i++) screen.stamp(drawing.marks[i]);
  screen.composite();
  screen.paint();
  dirty=false;
  layout();
  stats();
  timeline();
  poolLayout();
  if (!running) drawRibbon();
}
function reset() {
  run=null;
  activeMs=timelineMs=0;
  drawing=new DrawingHistory();
  mixedHistory=hasPerDotDensities=false;
  unpaired=false;
  setMode('print');
  rebuild();
}

// === Ink probabilities and Monte Carlo generation =========================

function compete() {
  trial??=new Competition(page,layers,system.propose,previews && performance.now()>=sampleAfter);
  if (!trial.picker.active.length) {
    setRunning(false);
    notice('Increase at least one pigment density to generate marks.');
    return;
  }
  if (!trial.evaluate(screen,candidatePage*poolSize,poolSize)) return;
  drawing.iterations++;
  if (trial.samples) previewEnd(trial);
  if (trial.best) {
    trial.commit(screen,drawing,mm(activeMs+performance.now()-resumedAt));
    dirty=true;
  }
  trial=null;
}
function stats() {
  $('dotCount').textContent=count(drawing.cursor);
  $('genCount').textContent=count(drawing.attempts);
  $('accepted').textContent=count(drawing.step);
  if (screen) $('match').textContent=unpaired ? '—' : (100*(1-Math.sqrt(Math.max(0,screen.error)/(screen.w*screen.h*3))/255)).toFixed(2)+'%';
  $('reset').disabled=running || (!drawing.marks.length && !drawing.iterations);
  document.querySelector('[data-mode="pattern"]').disabled=!loaded;
  $('export').disabled=!loaded || mode==='pattern';
  document.querySelector('[data-mode="plot"]').disabled=document.querySelector('[data-mode="motion"]').disabled=!drawing.cursor;
}
function frame(now) {
  if (running) {
    const until=performance.now()+9;
    do { compete(); } while (running && performance.now()<until);
    if (dirty) { screen.paint(); dirty=false; }
    if (now-lastStats>150) { stats(); lastStats=now; }
    if (now-sampleTime>750) {
      $('rate').textContent=count(Math.round((drawing.iterations-lastCount)*1000/(now-sampleTime)))+' gen/s';
      sampleTime=now;
      lastCount=drawing.iterations;
    }
  } else if (playing) {
    tick(clamp(now-lastTick,0,150));
    lastTick=now;
  }
  requestAnimationFrame(frame);
}

// === 3D motion preview and orbit controls =================================

const plotContext=()=>({page,machine,layers,system});
const plotPlan=marks=>planPlot(marks,plotContext());
const gcode=job=>encodeGcode(job,plotContext());
const motionRoute=jobs=>buildMotion(jobs,plotContext());
let plotClock=null, motion=null, head=null;
function homeCamera() {return {angle:0.53,elevation:0.75,zoom:1,dx:0,dy:0};}
let camera=homeCamera();
const motionClock=s=>Math.floor(s/3600)+':'+padded(Math.floor(s/60)%60)+':'+padded(Math.floor(s)%60)+'.'+Math.floor(s*10)%10;
function redrawMotion() {
  if (!motion || !head) return;
  const c=$('motionCanvas'), scale=Math.min(devicePixelRatio||1,2);
  const w=Math.round(c.clientWidth*scale), h=Math.round(c.clientHeight*scale);
  if (!w || !h) return;
  if (c.width!==w || c.height!==h) {c.width=w;c.height=h;}
  paintMachine(c,playback,motion,head,$('showPath').checked,!$('margin').hidden);
  const gap=mm(head.z+machine.blockHeight);
  $('calibration').textContent=(gap<0 ? 'Compression '+(-gap) : 'Clearance '+gap)+' mm · Paper Z '+paperHeight(machine)+' mm';
  $('motionMove').textContent=head.kind+(head.fan && head.fan!=='off'?' · Fan on':'');
  $('motionFeed').textContent=head.feed ? count(head.feed)+' mm/min' : head.kind==='Dwell'?machine.dwell+' ms':head.kind==='Drying'?head.remaining.toFixed(1)+' s left':'Overlay '+(head.overlay+1);
  $('motionSwatch').style.background=head.job.l.color;
  $('xyz').textContent=['x','y','z'].map(k=>k.toUpperCase()+' '+head[k].toFixed(2)).join('  ')+' mm';
  $('motionTime').textContent=motionClock(head.t)+' / '+motionClock(motion.duration);
  document.querySelector('.motionLegend').hidden=!$('showPath').checked;
  $('fit').textContent=camera.zoom===1?'Fit':Math.round(camera.zoom*100)+'%';
  $('minus').disabled=camera.zoom<=0.5;
  $('plus').disabled=camera.zoom>=14;
}

// Only the work-zero reference controls paper height.
function trailControls() {
  const el=$('trailWidth');
  el.style.setProperty('--amount',100*(el.valueAsNumber-Number(el.min))/(el.max-el.min)+'%');
  $('trailValue').value=el.valueAsNumber.toFixed(1)+' px';
  $('fullTrail').disabled=el.disabled=!$('showPath').checked;
  $('trailScope').disabled=el.disabled || !$('fullTrail').checked;
  $('guides').disabled=!!motion && !$('showPaper').checked;
}
function updateTrails() {
  trailControls();
  if (motion) redrawMotion();
  else if (mode==='plot') travel();
  saveSettings();
}
$('trailWidth').oninput=updateTrails;
$('showPaper').onchange=$('trailScope').onchange=$('fullTrail').onchange=updateTrails;

// Cache completed moves for each projected trail. Rebuild on a scrub
// backwards, new pass, view change or zoom. Draw the active move separately.
const trailCache=new WeakMap();
function motionTrail(ctx,path,at,projectPoint,pen,width,scope,key) {
  const {moves}=path, canvas=ctx.canvas;
  const first=scope==='all'?1:path.starts.get(at.job);
  if (scope==='short') {
    for (let i=Math.max(first,at.index-86);i<at.index;i++) stroke(ctx,moves[i-1],moves[i],projectPoint(moves[i]));
    stroke(ctx,moves[at.index-1],moves[at.index],pen);
    return;
  }
  let cache=trailCache.get(canvas);
  if (!cache || cache.path!==path || cache.key!==key || cache.first!==first || cache.index>at.index) {
    const buffer=cache?.buffer || document.createElement('canvas');
    buffer.width=canvas.width;
    buffer.height=canvas.height;
    cache={path,key,buffer,first,index:first};
    trailCache.set(canvas,cache);
  }
  function stroke(context,a,b,p) {
    if (b.kind==='Dwell' || b.kind==='Drying') return;
    context.beginPath();
    context.moveTo(...projectPoint(a)); context.lineTo(...p);
    context.strokeStyle=b.kind==='Draw'?'#d1f777':a.z===b.z?'#20bfe9':'#ff723e';
    context.lineWidth=width;
    context.lineCap='round';
    context.stroke();
  }
  const layer=cache.buffer.getContext('2d');
  while (cache.index<at.index) {
    const i=cache.index++;
    stroke(layer,moves[i-1],moves[i],projectPoint(moves[i]));
  }
  ctx.drawImage(cache.buffer,0,0);
  stroke(ctx,moves[at.index-1],moves[at.index],pen);
}

// Show the active stroke up to the tool center without committing it.
function liveInk(surface,pose) {
  if (!page.pen || pose.kind!=='Draw') return surface.image;
  const marks=pose.job.marks,mark=marks[pose.completed-marks[0].first];
  if (!mark) return surface.image;
  return surface.preview({...mark,u:pose.x,v:machine.origin==='bottom'?page.h-pose.y:pose.y});
}

function paintMachine(canvas,art,path,at,trace,guides=false,showPaper=$('showPaper').checked,scope=$('fullTrail').checked?$('trailScope').value:'short') {
  const ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true}), W=canvas.width,H=canvas.height;
  const unit=Math.min(W,H)/640, m=machine, {angle,elevation,dx,dy}=camera;
  const c=Math.cos(angle),s=Math.sin(angle),v=Math.sin(elevation),k=Math.cos(elevation);
  const h=paperHeight(m), exaggeration=Number($('zScale').value);
  const paperY=y=>m.origin==='bottom'?page.h-y:y;
  const x0=Math.min(0,m.park?m.parkX:0),x1=Math.max(page.w,m.park?m.parkX:0);
  const y0=Math.min(0,m.park?paperY(m.parkY):0),y1=Math.max(page.h,m.park?paperY(m.parkY):0);
  const top=Math.max(0,m.park?parkHeight(m):h,travelHeight(m),sweeps(m)?sweepZ(m):h)-h;
  const depth=page.pen?-Math.min(0,m.penZ,m.flexZ):-Math.min(0,m.zSmall,m.zLarge);
  const extentX=(x1-x0)*Math.abs(c)+(y1-y0)*Math.abs(s);
  const extentY=((x1-x0)*Math.abs(s)+(y1-y0)*Math.abs(c))*v+(top+depth)*k*exaggeration;
  // Perspective projection shared by the bed, stylus, path and XYZ guide.
  const distance=1.65*Math.hypot(x1-x0,y1-y0,(top+depth)*exaggeration);
  const scale=Math.min(W*0.79/extentX,H*0.66/extentY)*camera.zoom;
  const cx=W*(0.5+dx),cy=H*(0.535+dy)+(top-depth)*scale*k*exaggeration/2;
  function project(x,y,z=h) {
    x-=(x0+x1)/2; y-=(y0+y1)/2;
    const q=x*s+y*c,dz=(z-h)*exaggeration;
    const f=scale/Math.max(0.03,1-(q*k+dz*v)/distance);
    return [cx+(x*c-y*s)*f,cy+(q*v-dz*k)*f];
  }
  const point=p=>project(p.x,paperY(p.y),p.z);
  const a=project(0,0),b=project(page.w,0),d=project(0,page.h),e=project(page.w,page.h);
  ctx.save();
  ctx.fillStyle='#181817';
  ctx.fillRect(0,0,W,H);
  ctx.lineCap='round'; ctx.lineJoin='round';
  const line=(p,q,color,width)=>{
    ctx.beginPath(); ctx.moveTo(...p); ctx.lineTo(...q);
    ctx.strokeStyle=color;ctx.lineWidth=width*unit;ctx.stroke();
  };
  const disc=(p,r,color)=>{
    ctx.beginPath();ctx.arc(...p,r*unit,0,Math.PI*2);ctx.fillStyle=color;ctx.fill();
  };
  // Work table grid and the real ink composite on the paper plane.
  const grid=10**Math.floor(Math.log10(Math.max(page.w,page.h)/8));
  const pitch=grid*Math.ceil(Math.max(page.w,page.h)/(grid*16));
  for (let j=-8;j<=24;j++) {
    const p=pitch*j;
    line(project(p,-8*pitch),project(p,24*pitch),'#31312f',0.8);
    line(project(-8*pitch,p),project(24*pitch,p),'#31312f',0.8);
  }
  if (showPaper) {
    // The ink composite sits at a fixed machine height, even on a job
    // whose programmed contact points all lie above or below that height.
    ctx.save();
    ctx.beginPath();ctx.moveTo(...a);for (const p of [b,e,d]) ctx.lineTo(...p);ctx.closePath();
    ctx.shadowColor='#090907bd';ctx.shadowBlur=18*unit;ctx.shadowOffsetY=9*unit;
    ctx.fillStyle='#67665f';ctx.fill();ctx.restore();
    for (const [p,q] of [[a,b],[b,e],[e,d],[d,a]]) line([p[0],p[1]+1.4*unit],[q[0],q[1]+1.4*unit],'#898981',2.7);
    ctx.save();
    // Inverse-project the paper on scanlines so the dot centers follow
    // the same pinhole camera as the tool at every orbit and zoom.
    const left=Math.max(0,Math.floor(Math.min(a[0],b[0],d[0],e[0]))),right=Math.min(W,Math.ceil(Math.max(a[0],b[0],d[0],e[0])));
    const first=Math.max(0,Math.floor(Math.min(a[1],b[1],d[1],e[1]))),last=Math.min(H,Math.ceil(Math.max(a[1],b[1],d[1],e[1])));
    if (right>left && last>first) {
      const raster=ctx.getImageData(left,first,right-left,last-first);
      const dest=new Uint32Array(raster.data.buffer), pixels=new Uint32Array(liveInk(art,at).data.buffer);
      for (let row=first;row<last;row++) {
        const delta=row+0.5-cy;
        const q=delta/(scale*v+delta*k/distance);
        const step=(1-q*k/distance)/scale;
        const start=(left+0.5-cx)*step;
        let u=((x0+x1)/2+c*start+s*q)*art.sx, w=((y0+y1)/2-s*start+c*q)*art.sy;
        const du=c*step*art.sx,dw=-s*step*art.sy;
        for (let col=left,i=(row-first)*(right-left);col<right;col++,i++,u+=du,w+=dw) {
          if (u>=0 && u<art.w && w>=0 && w<art.h) dest[i]=pixels[(w|0)*art.w+(u|0)];
        }
      }
      ctx.putImageData(raster,left,first);
    }
    if (guides) {
      const {x,y,w,h:bh}=box(page);
      ctx.strokeStyle=rgb(paper).reduce((n,z)=>n+z,0)>382?'#18181777':'#ffffff90';
      ctx.lineWidth=unit;ctx.setLineDash([4*unit,4*unit]);
      ctx.beginPath();ctx.moveTo(...project(x,y));ctx.lineTo(...project(x+w,y));
      ctx.lineTo(...project(x+w,y+bh));ctx.lineTo(...project(x,y+bh));ctx.closePath();ctx.stroke();
    }
    ctx.restore();
  }
  // Dashed outline of the configured Z 0 reference plane.
  const corners=[[0,0],[page.w,0],[page.w,page.h],[0,page.h]];
  const reference=corners.map(([x,y])=>project(x,y,0));
  ctx.setLineDash([4*unit,4*unit]);
  if (h!==0) reference.forEach((p,i)=>{
    line(p,reference[(i+1)%4],'#818c92ab',0.9);
    if (showPaper) line(p,[a,b,e,d][i],'#818c92a0',0.85);
  });
  ctx.setLineDash([]);
  const pos=point(at), ground=project(at.x,paperY(at.y));
  if (trace) {
    const width=$('trailWidth').valueAsNumber*(canvas===orbit?W/orbit.clientWidth:unit);
    const key=[W,H,angle,elevation,exaggeration,cx,cy,scale,width].join(',');
    motionTrail(ctx,path,at,point,pos,width,scope,key);
  }
  // XYZ work origin follows the configured Y convention.
  const origin=project(0,paperY(0),0);
  const len=unit*33/scale;
  ctx.font='bold '+Math.max(10,12*unit)+'px ui-monospace,monospace';
  ctx.textAlign='center';ctx.textBaseline='middle';
  for (const [label,p,color] of [['X',project(len,paperY(0),0),'#ff825c'],['Y',project(0,paperY(len),0),'#63da9f'],['Z',project(0,paperY(0),len/exaggeration),'#65bdfc']]) {
    line(origin,p,'#191917bb',4);line(origin,p,color,2);
    const x=p[0]+(p[0]-origin[0])*0.32,y=p[1]+(p[1]-origin[1])*0.32;
    ctx.strokeStyle='#151514';ctx.lineWidth=3*unit;ctx.strokeText(label,x,y);
    ctx.fillStyle=color;ctx.fillText(label,x,y);
  }
  disc(origin,3.5,'#181817');disc(origin,2,'#fafaf5');
  // A pen with its tip fixed to the interpolated tool center point.
  if (showPaper) {
    ctx.beginPath();ctx.ellipse(...ground,11*unit,11*unit*v,0,0,Math.PI*2);
    ctx.fillStyle='#0c0c0c40';ctx.fill();
  }
  const color=at.job.l.color;
  const tipAbove=project(at.x,paperY(at.y),at.z+1/exaggeration);
  const penScale=unit*clamp(1+(pos[1]-cy)/(scale*distance)*k/Math.max(0.2,v),0.65,1.45);
  ctx.translate(...pos);ctx.rotate(Math.atan2(tipAbove[0]-pos[0],pos[1]-tipAbove[1]));ctx.scale(penScale,penScale);
  const height=74*k+9;
  const metal=ctx.createLinearGradient(-9,0,9,0);
  ['#252522','#b4b5b0','#f4f4ed','#969893','#43443f','#696964'].forEach((tone,i)=>metal.addColorStop(i/5,tone));
  ctx.strokeStyle='#111110';ctx.lineWidth=1.4;
  ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(-8,-15*k-3);ctx.lineTo(-8,-height);ctx.lineTo(8,-height);ctx.lineTo(8,-15*k-3);ctx.closePath();
  ctx.fillStyle=metal;ctx.fill();ctx.stroke();
  ctx.fillStyle='#252524';ctx.fillRect(-8,-height+3,16,16);
  ctx.fillStyle=color;ctx.fillRect(-7,-height+6,14,10);
  ctx.beginPath();ctx.ellipse(0,-height,8,8*v,0,0,Math.PI*2);ctx.fill();ctx.stroke();
  ctx.beginPath();ctx.arc(0,0,3.5,0,Math.PI*2);ctx.fill();ctx.stroke();
  ctx.restore();
}

function orbitZoom(value) {
  camera.zoom=clamp(value,0.5,14);
  if (value===1) camera.dx=camera.dy=0;
  redrawMotion();
}
const orbit=$('motionCanvas');
let drag=null;
orbit.onpointerdown=e=>{
  orbit.setPointerCapture(e.pointerId);
  drag={id:e.pointerId,x:e.clientX,y:e.clientY,pan:e.shiftKey || e.button===1,view:{...camera}};
};
orbit.onpointermove=e=>{
  if (!drag || drag.id!==e.pointerId) return;
  const x=e.clientX-drag.x,y=e.clientY-drag.y;
  if (drag.pan) {
    camera.dx=drag.view.dx+x/orbit.clientWidth;
    camera.dy=drag.view.dy+y/orbit.clientHeight;
  } else {
    camera.angle=drag.view.angle-x*0.009;
    camera.elevation=clamp(drag.view.elevation-y*0.007,0.07,1.54);
  }
  redrawMotion();
};
orbit.onlostpointercapture=()=>{drag=null;};
orbit.onwheel=e=>{e.preventDefault();orbitZoom(camera.zoom*Math.exp(-e.deltaY*0.0018));};
$('resetCamera').onclick=orbit.ondblclick=()=>{camera=homeCamera();redrawMotion();};
$('zScale').onchange=()=>{redrawMotion();saveSettings();};
new ResizeObserver(redrawMotion).observe(orbit);

// === ZIP archives and download names ======================================

// Uncompressed ZIP, one controller-ready file per nonempty ink.
const archiveName=file=>'dotpress-'+run.label+'-'+file;
const archive=(jobs,content=gcode)=>zipFiles(jobs,content,archiveName);
const exportCounts=new Map();
function downloadName(name) {
  run??=newRun();
  const key='dotpress.downloads.'+run.label;
  let serial=exportCounts.get(key)||0;
  try {serial=Math.max(serial,parseInt(localStorage.getItem(key),10)||0);} catch {}
  serial++;
  exportCounts.set(key,serial);
  try {localStorage.setItem(key,String(serial));} catch {}
  return 'dotpress-'+run.label+'-'+String(serial).padStart(3,'0')+'-'+name.replace(/^dotpress-/,'');
}
function save(name,blob,filename=downloadName(name)) {
  const a=document.createElement('a');
  a.href=URL.createObjectURL(blob);
  a.download=filename;
  document.body.append(a);
  a.click(); a.remove();
  setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}
const plain = str => new Blob([str],{type:'text/plain;charset=utf-8'});

// === OBJ paths and motion data ============================================

// OBJ uses machine coordinates, independent of camera and display settings.
// The companion timeline keeps stationary intervals as well as XYZ moves.
let geometry=null;
function pathGroups(path,limit) {
  const groups=[];
  for (let i=1;i<path.moves.length;i++) {
    const a=path.moves[i-1], b=path.moves[i];
    if (a.t>=limit) break;
    let group=groups[groups.length-1];
    if (!group || group.job!==b.job) {
      group={job:b.job,file:b.job.file.replace(/\.gcode$/,'.obj'),points:[{x:a.x,y:a.y,z:a.z,t:a.t,kind:'Start'}]};
      groups.push(group);
    }
    if (b.t<=limit) group.points.push(b);
    else {
      const p=poseAt(path,limit);
      group.points.push({...b,x:p.x,y:p.y,z:p.z,t:limit,partial:true});
    }
  }
  return groups;
}
function objOptions() {
  const units=$('objUnits').value;
  return {units,scale:units==='m'?0.001:1,mesh:$('objFormat').value==='mesh',diameter:$('tubeSize').valueAsNumber};
}
const decimal=n=>Number(n.toFixed(9));
function objText(group,options) {
  const {points,job}=group, {units,scale,mesh,diameter}=options;
  const lines=['# Dotpress '+inkName(job.l)+' '+job.l.color,'# Machine XYZ in '+units+' · Z up · paper Z '+decimal(paperHeight(machine)*scale),
    '# XY zero at '+(machine.origin==='bottom'?'lower':'upper')+' left','o Ink_'+job.number+'_'+job.l.color.slice(1)];
  let index=0;
  const vertex=(x,y,z)=>{
    lines.push('v '+[x,y,z].map(n=>decimal(n*scale)).join(' '));
    return ++index;
  };
  if (!mesh) vertex(points[0].x,points[0].y,points[0].z);
  for (let i=1;i<points.length;i++) {
    const a=points[i-1],b=points[i];
    const x=b.x-a.x,y=b.y-a.y,z=b.z-a.z,len=Math.hypot(x,y,z);
    if (!len) continue;
    if (!mesh) {
      const j=vertex(b.x,b.y,b.z);
      lines.push('l '+(j-1)+' '+j);
      continue;
    }
    // A return lift retraces the plunge. Avoid coincident tube faces.
    if (b.kind==='Lift') continue;
    const r=diameter/2,n=6,base=index+1;
    const u=z?[1,0,0]:[-y/len,x/len,0], v=z?[0,Math.sign(z),0]:[0,0,1];
    for (const p of [a,b]) for (let j=0;j<n;j++) {
      const angle=j*2*Math.PI/n,dx=r*Math.cos(angle),dy=r*Math.sin(angle);
      vertex(p.x+dx*u[0]+dy*v[0],p.y+dx*u[1]+dy*v[1],p.z+dx*u[2]+dy*v[2]);
    }
    const face=(i,j,k)=>lines.push('f '+i+' '+j+' '+k);
    for (let j=0;j<n;j++) {
      const p=base+j,q=base+(j+1)%n;
      face(p,q,q+n);face(p,q+n,p+n);
      if (j>0 && j<n-1) {
        face(base,q,p);face(base+n,p+n,q+n);
      }
    }
  }
  return lines.join('\n')+'\n';
}
function motionData(options) {
  const {units,scale}=options, convert=n=>decimal(n*scale);
  const data={version:1,run,units,seconds:'From job start, excluding ink changes and acceleration',
    axes:{x:'right',y:machine.origin==='bottom'?'up the page':'down the page',z:'up from work zero'},
    paper:{width:convert(page.w),height:convert(page.h),z:convert(paperHeight(machine)),color:paper},
    origin:machine.origin==='bottom'?'lower-left':'upper-left',
    passes:geometry.map(({job,file,points})=>({file:archiveName(file),ink:job.l.color,name:inkName(job.l),
      moves:points.map(p=>({t:decimal(p.t),x:convert(p.x),y:convert(p.y),z:convert(p.z),action:p.kind,
        feedPerMinute:p.feed?convert(p.feed):undefined,overlay:p.overlay===undefined?undefined:p.overlay+1,fan:p.fan,partial:p.partial}))}))};
  return JSON.stringify(data);
}
function refreshGeometry() {
  const options=objOptions(), {mesh,diameter}=options;
  const valid=Number.isFinite(diameter) && diameter>=0.01 && diameter<=20;
  $('tubeSize').disabled=!mesh;
  if (valid) $('tubeSize').defaultValue=diameter;
  const blocked=mesh && !valid;
  $('objNote').textContent=blocked?'Use a diameter between 0.01 and 20 mm.':mesh?
    'Solid segments for rendering. The mesh draws overlapping plunge and lift segments once.':
    'Ordered line segments preserve the full path. Choose Tube mesh for apps that only import faces.';
  $('objNote').classList.toggle('error',blocked);
  $('objZip').disabled=blocked;
  for (const el of $('objFiles').children) el.disabled=blocked;
}
function openGeometry(snapshot,clip) {
  const path=plotClock || motionRoute(snapshot.jobs);
  geometry=pathGroups(path,clip && plotClock ? head.t : path.duration);
  $('objSummary').textContent=quantity(geometry.length,'ink path')+' · '+mm(geometry.at(-1).points.at(-1).t)+' seconds · Z up';
  $('objFiles').replaceChildren();
  for (const item of geometry) {
    const row=document.createElement('button'), swatch=document.createElement('i'),title=document.createElement('span');
    row.className='fileRow';swatch.style.background=item.job.l.color;
    title.textContent=quantity(item.points.length-1,'move');
    row.append(swatch,item.file,title,icon('download'));
    row.onclick=()=>save(item.file,plain(objText(item,objOptions())));
    $('objFiles').append(row);
  }
  refreshGeometry();
  $('objDialog').showModal();
}
$('objZip').onclick=()=>{
  const options=objOptions();
  const items=[...geometry,{file:'motion.json'}];
  save('dotpress-'+options.units+'-'+(options.mesh?'mesh':'lines')+'-paths.zip',archive(items,item=>item.job?objText(item,options):motionData(options)));
};
$('objBack').onclick=()=>$('objDialog').close();
$('objDialog').onclose=()=>{
  $('objFiles').replaceChildren(); geometry=null;
  $('tubeSize').value=$('tubeSize').defaultValue;
};
$('objUnits').onchange=$('objFormat').onchange=$('tubeSize').oninput=()=>{refreshGeometry();saveSettings();};

// === SVG project files and settings validation ============================

// SVG paint order is physical layer order. data-order reconstructs the
// independent Monte Carlo acceptance order, and data-step groups each batch.
function svgFile(dots,image) {
  const meta={...printSettings(),...viewSettings(),run,iterations:drawing.attempts};
  if (page.pen) {
    meta.version=2;
    meta.system='pen';
  }
  meta.machine=projectMachine(machine,system);
  // Retain the v1 fallback for earlier readers of the hidden vector geometry.
  meta.layers=layers.map(l=>({...l,opacity:l.density}));
  if ($('includeSource').checked && !unpaired) meta.reference=source.toDataURL('image/png');
  const parts=['<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="'+page.w+'mm" height="'+page.h+'mm" viewBox="0 0 '+page.w+' '+page.h+'">\n',
    '<title>Dotpress · Genetic Portrait</title>\n',
    '<metadata id="dotpress">'+JSON.stringify(meta).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')+'</metadata>\n',
    '<desc>Finite pigment layers. The visible PNG preserves appearance. Hidden ink groups contain editable '+unitName()+' geometry for replay.</desc>\n',
    '<image id="pigment-render" width="'+page.w+'" height="'+page.h+'" preserveAspectRatio="none" xlink:href="'+image.toDataURL('image/png')+'"/>\n',
    '<g id="dotpress-geometry" display="none">\n',
    '<rect width="100%" height="100%" fill="'+paper+'"/>\n'];
  for (const l of layers.slice().reverse()) {
    parts.push('<g id="ink-'+l.id+'" fill="'+l.color+'">\n');
    system.writeLayer(parts,dots,l);
    parts.push('</g>\n');
  }
  parts.push('</g>\n</svg>\n');
  return new Blob([parts.join('')],{type:'image/svg+xml;charset=utf-8'});
}
function readSvg(text) {
  // Only read scalar values. Never import or display nodes from an opened file.
  const fail=()=>{throw Error('Choose an unmodified SVG saved by Dotpress.');};
  if (/<!DOCTYPE|<!ENTITY/i.test(text)) fail();
  const doc=new DOMParser().parseFromString(text,'image/svg+xml');
  const root=doc.documentElement;
  if (root.localName!=='svg' || doc.querySelector('parsererror')) fail();
  let raw;
  try { raw=JSON.parse(doc.getElementById('dotpress').textContent); } catch { fail(); }
  const settings=parseSettings(raw,fail);
  const reader=settings.p.pen?pen:dauber;
  if (reader===dauber && root.getElementsByTagName('line').length) fail();
  const dots=reader.readMarks(root,settings,raw.iterations,fail);
  let steps=0,previousMs=0;
  for (const d of dots) {
    if (d.ms<previousMs || (d.step===steps && d.ms!==previousMs)) fail();
    previousMs=d.ms;
    if (d.step<steps || d.step>steps+1) fail();
    steps=d.step;
  }
  if (!Number.isSafeInteger(raw.iterations) || raw.iterations<steps) fail();
  return {...settings,run:savedRun(raw.run),dots,steps,reference:raw.reference,iterations:raw.iterations};
}

function projectMachine(profile,owner) {
  const fields={...commonMachine,...owner.machineSettings};
  return Object.fromEntries(Object.keys(fields).map(k=>[k,profile[k]]));
}
function parseSettings(raw,fail) {
  const isPen=raw?.version===2 && raw.system==='pen';
  if (!isPen && (raw?.version!==1 || raw.system || raw.page?.pen)) fail();
  if (!raw || !raw.page || !Array.isArray(raw.layers) || !raw.layers.length ||
      raw.layers.length>layerLimit || typeof raw.paper!=='string' || !hex.test(raw.paper)) fail();
  const p=Object.fromEntries(Object.keys(defaults).map(k=>[k,raw.page[k]]));
  if (raw.page.resolution===undefined) p.resolution=1024;
  if (isPen) {
    if (!raw.page.pen || raw.zBasis!=='paper') fail();
    p.pen=Object.fromEntries(penFields.map(k=>[k,raw.page.pen[k]]));
  }
  if (check(p)) fail();
  const ids=new Set();
  const inks=raw.layers.map(l=>{
    const density=l?.density??l?.opacity; // Legacy 0–1 opacity migrates at the same slider position.
    if (!l || !Number.isSafeInteger(l.id) || l.id<1 || l.id>1e9 || ids.has(l.id) ||
        typeof l.color!=='string' || !hex.test(l.color) ||
        !Number.isFinite(density) || density<0 || density>1) fail();
    ids.add(l.id);
    const entry={id:l.id,color:l.color.toLowerCase(),density};
    if (l.chance!==undefined) {
      if (!Number.isInteger(l.chance) || l.chance<0 || l.chance>1000) fail();
      entry.chance=l.chance;
    }
    return entry;
  });
  if (inks.some(l=>l.chance!==undefined) && inks.some(l=>l.chance===undefined)) fail();
  if (raw.zBasis!==undefined && raw.zBasis!=='paper') fail();
  const profile=Object.fromEntries(Object.entries(machineDefaults).map(([k,v])=>[k,raw.machine?.[k]??v]));
  // Legacy save files used absolute work Z for dots/park, and a lift
  // distance from the shallowest contact. Keep the original machine moves.
  if (!raw.zBasis && raw.machine) {
    const old=raw.machine,h=profile.blockHeight;
    profile.zSmall=mm((old.zSmall??-10)+h);
    profile.zLarge=mm((old.zLarge??-13)+h);
    profile.parkZ=mm((old.parkZ??0)+h);
    profile.lift=mm(Math.max(profile.zSmall,profile.zLarge)+(old.lift??4));
    profile.sweepHeight=old.sweepHeight??10;
  }
  if (checkMachine(profile,isPen?pen:dauber)) fail();
  // Inactive settings can come from browser preferences. Do not import
  // unchecked machine fields supplied by an unrelated project.
  const inactive=isPen?dauber:pen;
  if (checkMachine(profile,inactive)) {
    for (const [key,value] of Object.entries(inactive.machineSettings)) {
      if (key!=='dwell') profile[key]=value;
    }
  }
  return {p,inks,profile,paper:raw.paper.toLowerCase(),locked:raw.locked!==false,
    previews:raw.previews!==false,guides:raw.guides!==false,travel:raw.travel!==false,
    everyStep:raw.everyStep===true,movieTrace:raw.movieTrace!==false,
    fullTrail:raw.fullTrail!==false,showPaper:raw.showPaper!==false,trailScope:raw.trailScope==='all'?'all':'pass',
    trailWidth:Number.isFinite(raw.trailWidth)?clamp(raw.trailWidth,0.1,3):0.6,
    objFormat:raw.objFormat==='mesh'?'mesh':'lines',objUnits:raw.objUnits==='m'?'m':'mm',
    tubeSize:Number.isFinite(raw.tubeSize)?clamp(raw.tubeSize,0.01,20):0.3,
    zScale:['1','3','6','12'].includes(raw.zScale)?raw.zScale:'3',
    movieLength:Number.isInteger(raw.movieLength) && raw.movieLength>=1 && raw.movieLength<=300 ? raw.movieLength:12,
    movieRate:[24,30,60].includes(raw.movieRate)?raw.movieRate:30,
    speed:Array.from($('speed').options).some(o=>o.value===raw.playbackRate)?raw.playbackRate:
      ['0.25','1','5','20','100','500'].includes(raw.motionSpeed)?raw.motionSpeed:'5',
    linked:raw.linked!==false && margins.every(k=>p[k]===p.top)};
}

// === Video rendering and encoding =========================================

// On-demand export. The selected dots have two independent orders.
// No movie frames are captured during generation.
let movieJobs=null, movieRoute=null, movieMotion=null;
let movieDots=null, movieRun=null, movieFile=null, movieURL=null;
const waitForMovie=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function checkMovie(signal) {
  if (signal.aborted) throw new DOMException('Canceled','AbortError');
}
function releaseMovie() {
  const player=$('moviePreview');
  player.pause();
  player.hidden=true;
  player.removeAttribute('src');
  player.load();
  if (movieURL) URL.revokeObjectURL(movieURL);
  movieURL=movieFile=null;
  $('movieCanvas').hidden=false;
  $('movieSave').hidden=true;
  $('movieRender').className='primary';
  $('movieRender').replaceChildren(icon('film'),'Render video');
}
function movieOptions() {
  const fps=Number($('movieRate').value),every=$('movieEvery').checked,order=$('movieOrder').value;
  const dots=order==='generation'?movieDots:movieRoute;
  const steps=order==='generation'?dots[dots.length-1].step:dots.length;
  const seconds=every?steps/fps:$('movieLength').valueAsNumber;
  return {seconds,fps,steps,frames:every?steps:seconds*fps,every,order,dots,trace:$('moviePath').checked};
}
function fixedDuration() {
  const el=$('movieLength');
  el.disabled=false;
  el.min=1;el.max=300;el.step=1;
  el.value=el.defaultValue;
}
function refreshMovieOptions() {
  const input=$('movieLength');
  if (!$('movieEvery').checked && input.disabled) fixedDuration();
  const {seconds,fps,frames,every,order}=movieOptions();
  const valid=every || Number.isInteger(seconds) && seconds>=1 && seconds<=300;
  if (every) {
    input.disabled=true;
    input.removeAttribute('max');
    input.min=0;input.step='any';
    input.value=mm(seconds);
  } else if (valid) input.defaultValue=String(seconds);
  $('moviePathRow').hidden=order==='generation';
  $('moviePaperRow').hidden=order!=='motion';
  $('movieFullRow').hidden=order==='generation' || !$('moviePath').checked;
  $('movieScopeRow').hidden=$('movieFullRow').hidden || !$('movieFull').checked;
  const [w,h]=movieSize();
  const passes=movieJobs.length;
  $('movieSummary').textContent=quantity(movieDots.length,unitName())+' · '+(order==='generation'?
    quantity(movieDots[movieDots.length-1].step,'accepted generation'):quantity(passes,'ink pass','ink passes'))+' · '+w+' × '+h+' px';
  const precise=window.VideoEncoder && window.VideoFrame;
  const problem=!valid?'Enter a whole number of seconds from 1 to 300.':
    every && !precise?'Every step needs a frame encoder. Try this page in Chrome, or turn off Every step.':
    order!=='generation' && machineError?'Fix the G-code settings to export this route.':'';
  $('movieRender').disabled=!!problem;
  $('movieInfo').classList.toggle('error',!!problem);
  const step=order==='generation'?'accepted generation':'plotted '+unitName();
  $('movieInfo').textContent=problem || quantity(frames,'frame')+' at '+fps+' fps. '+
    (every?'One frame per '+step+'.'+(order==='motion'?' Turn off Every step to see travel between marks.':''):
    order==='motion'?'Samples the motion by estimated travel, contact and dwell time.':'Frames can combine multiple steps. All selected marks are included.');
  return !problem;
}
function movieSize() {
  // H.264 4:2:0 expects even dimensions. Pad by at most one paper pixel.
  return $('movieOrder').value==='motion'?[1280,720]:canvasSize(page).map(side=>side+side%2);
}
function showMovieStill() {
  const canvas=$('movieCanvas'), [w,h]=movieSize();
  canvas.width=w;canvas.height=h;
  if ($('movieOrder').value==='motion' && !movieMotion) movieMotion=motionRoute(movieJobs);
  const options=movieOptions();
  // Show the final frame even while a duration edit is incomplete.
  options.frames=options.every?options.steps:2;
  replayFrames(options.dots,options)(options.frames-1,true);
}
function openMovie(dots,jobs) {
  movieDots=dots;
  movieJobs=jobs;
  movieRoute=jobs.flatMap(j=>j.marks);
  movieMotion=plotClock;
  $('moviePaper').checked=$('showPaper').checked;
  $('movieFull').checked=$('fullTrail').checked;
  $('movieScope').value=$('trailScope').value;
  $('movieOrder').value=motion?'motion':mode==='plot'?'plot':'generation';
  $('movieProgress').hidden=true;
  $('movieRender').hidden=false;
  $('movieCancel').hidden=true;
  $('movieControls').disabled=false;
  refreshMovieOptions();
  showMovieStill();
  $('movieDialog').showModal();
}
function replayFrames(dots,options) {
  const canvas=$('movieCanvas'),ctx=canvas.getContext('2d',{alpha:false,willReadFrequently:true});
  const surface=createSurface(document.createElement('canvas'));
  const {steps,frames,every,order,trace}=options;
  // A time-based 3D clip may stop between contacts, including mid-park.
  // Keep the original path and interpolate through that exact instant.
  const limit=order==='motion' && plotClock && !$('allPasses').checked ? head.t : movieMotion?.duration;
  const hold=every?0:Math.round(Math.min(options.fps*0.5,frames*0.1));
  const last=Math.max(1,frames-hold-1);
  let cursor=0;
  ctx.fillStyle=paper;
  ctx.fillRect(0,0,canvas.width,canvas.height);
  return (index,still=false)=>{
    const progress=Math.min(1,index/last);
    const end=every?index+1:Math.floor(steps*progress);
    const pose=order==='motion'?poseAt(movieMotion,every?movieMotion.contacts[end]:limit*progress):null;
    if (order==='generation') {
      while (cursor<dots.length && dots[cursor].step<=end) surface.stamp(dots[cursor++]);
    } else {
      const to=pose?pose.completed:end;
      while (cursor<to) surface.stamp(dots[cursor++]);
    }
    surface.composite();
    if (pose) {
      paintMachine(canvas,surface,movieMotion,pose,trace,false,$('moviePaper').checked,$('movieFull').checked?$('movieScope').value:'short');
    } else {
      ctx.putImageData(surface.image,0,0);
      if (order==='plot' && trace) tracePath(ctx,dots,cursor,surface.sx,surface.sy,$('movieFull').checked?$('movieScope').value:'short');
    }
    if (still) return;
    $('movieProgress').value=(index+1)/frames;
    if (index%5===0 || index===frames-1) {
      $('movieInfo').textContent='Rendering '+count(index+1)+' / '+count(frames)+' frames · '+count(cursor)+ ' '+unitPlural();
    }
  };
}

// One silent, constant-frame-rate AVC track. WebCodecs supplies length-
// prefixed samples and the decoder configuration. Write an ISO BMFF file
// with its index before the media so playback can start immediately.
function packMovie(width,height,fps,config,samples) {
  const text=s=>new TextEncoder().encode(s);
  const zero=n=>new Uint8Array(n);
  const u16=n=>Uint8Array.of(n>>>8,n);
  const u32=n=>Uint8Array.of(n>>>24,n>>>16,n>>>8,n);
  const join=(...parts)=>{
    const data=zero(parts.reduce((n,p)=>n+p.byteLength,0));
    let at=0;
    for (const p of parts) {data.set(p,at);at+=p.byteLength;}
    return data;
  };
  const box=(name,...parts)=>join(u32(8+parts.reduce((n,p)=>n+p.byteLength,0)),text(name),...parts);
  const full=(name,flags,...parts)=>box(name,u32(flags),...parts);
  const table=nums=>{
    const bytes=zero(4*nums.length), view=new DataView(bytes.buffer);
    nums.forEach((n,i)=>view.setUint32(i*4,n));
    return bytes;
  };
  const n=samples.length, duration=n*1000, clock=fps*1000;
  const identity=table([65536,0,0,0,65536,0,0,0,0x40000000]);
  const types=box('ftyp',text('isom'),u32(512),text('isomiso2avc1mp41'));
  const mvhd=full('mvhd',0,zero(8),u32(clock),u32(duration),u32(65536),u16(256),zero(10),identity,zero(24),u32(2));
  const tkhd=full('tkhd',7,zero(8),u32(1),zero(4),u32(duration),zero(16),identity,u32(width*65536),u32(height*65536));
  const mdhd=full('mdhd',0,zero(8),u32(clock),u32(duration),u16(0x55c4),zero(2));
  const hdlr=full('hdlr',0,zero(4),text('vide'),zero(12),text('Dotpress'),zero(1));
  const dinf=box('dinf',full('dref',0,u32(1),full('url ',1)));
  const avc=box('avc1',zero(6),u16(1),zero(16),u16(width),u16(height),
    u32(72*65536),u32(72*65536),zero(4),u16(1),zero(32),u16(24),u16(65535),box('avcC',config));
  const sizes=samples.map(s=>s.bytes.length);
  const keys=samples.map((s,i)=>s.key?i+1:0).filter(Boolean);
  const index=offset=>{
    const stbl=box('stbl',
      full('stsd',0,u32(1),avc),
      full('stts',0,table([1,n,1000])),
      full('stss',0,u32(keys.length),table(keys)),
      full('stsc',0,table([1,1,n,1])),
      full('stsz',0,zero(4),u32(n),table(sizes)),
      full('stco',0,u32(1),u32(offset)));
    const minf=box('minf',full('vmhd',1,zero(8)),dinf,stbl);
    return box('moov',mvhd,box('trak',tkhd,box('mdia',mdhd,hdlr,minf)));
  };
  const moov=index(types.length+index(0).length+8);
  const header=join(u32(8+sizes.reduce((a,b)=>a+b,0)),text('mdat'));
  return new Blob([types,moov,header,...samples.map(s=>s.bytes)],{type:'video/mp4'});
}

async function encodeMovie(dots,options,signal) {
  const {fps,frames}=options, canvas=$('movieCanvas');
  const {width,height}=canvas;
  const blocks=Math.ceil(width/16)*Math.ceil(height/16);
  const level=blocks<=8704 && Math.max(width,height)<=4096?'2a':blocks<=36864?'34':'3c';
  const config={codec:'avc1.4200'+level,width,height,bitrate:Math.round(9000000*fps/30),
    framerate:fps,latencyMode:'realtime',avc:{format:'avc'}};
  if (!(await VideoEncoder.isConfigSupported(config)).supported) throw Error('AVC unavailable');
  checkMovie(signal);
  const samples=[];
  let description=null,failed=null;
  const stamp=i=>Math.round(i*1000000/fps);
  const encoder=new VideoEncoder({
    output(chunk,meta) {
      if (meta?.decoderConfig?.description) description=new Uint8Array(meta.decoderConfig.description);
      if (Math.abs(chunk.timestamp-stamp(samples.length))>1) failed=Error('Unexpected frame timing.');
      const bytes=new Uint8Array(chunk.byteLength);
      chunk.copyTo(bytes);
      samples.push({key:chunk.type==='key',bytes});
    },
    error(error) {failed=error;}
  });
  const close=()=>{if (encoder.state!=='closed') encoder.close();};
  signal.addEventListener('abort',close,{once:true});
  try {
    encoder.configure(config);
    const draw=replayFrames(dots,options);
    let lastYield=performance.now();
    for (let i=0;i<frames;i++) {
      // Limit outstanding work even when a hardware encoder has its own queue.
      while (encoder.encodeQueueSize>3 || performance.now()-lastYield>20) {
        await waitForMovie(4);
        lastYield=performance.now();
        checkMovie(signal);
        if (failed) throw failed;
      }
      checkMovie(signal);
      if (failed) throw failed;
      draw(i);
      const frame=new VideoFrame(canvas,{timestamp:stamp(i),duration:stamp(i+1)-stamp(i)});
      try {encoder.encode(frame,{keyFrame:i%(fps*2)===0});}
      finally {frame.close();}
    }
    await encoder.flush();
    checkMovie(signal);
    if (failed || !description || samples.length!==frames || !samples[0].key) throw failed || Error('Incomplete video.');
    return packMovie(width,height,fps,description,samples);
  } finally {
    signal.removeEventListener('abort',close);
    close();
  }
}

// Older browsers may only offer a real-time canvas recorder.
async function recordMovie(dots,options,signal) {
  const canvas=$('movieCanvas'), {fps,frames}=options;
  if (!window.MediaRecorder || !canvas.captureStream) throw Error('This browser has no video encoder. Try the standalone page in Chrome.');
  const mimeType=['video/mp4;codecs=avc1.42002a','video/webm;codecs=vp8','video/webm','video/mp4']
    .find(type=>MediaRecorder.isTypeSupported(type));
  if (!mimeType) throw Error('This browser has no compatible video format.');
  const draw=replayFrames(dots,options);
  const stream=canvas.captureStream(fps);
  let recorder;
  const stop=()=>{if (recorder && recorder.state!=='inactive') recorder.stop();};
  try {
    recorder=new MediaRecorder(stream,{mimeType,videoBitsPerSecond:9000000});
    const parts=[];
    let failure=null;
    const stopped=new Promise(resolve=>{
      recorder.ondataavailable=e=>{if (e.data.size) parts.push(e.data);};
      recorder.onerror=e=>{failure=e.error || Error('Recording failed.');resolve();};
      recorder.onstop=resolve;
    });
    signal.addEventListener('abort',stop,{once:true});
    draw(0);
    recorder.start(1000);
    const start=performance.now();
    for (let i=0;i<frames;i++) {
      checkMovie(signal);
      if (failure) throw failure;
      if (i) draw(i);
      await waitForMovie(Math.max(1,start+(i+1)*1000/fps-performance.now()));
    }
    stop();
    await stopped;
    checkMovie(signal);
    if (failure || !parts.length) throw failure || Error('Recording returned no data.');
    return new Blob(parts,{type:mimeType.split(';')[0]});
  } finally {
    signal.removeEventListener('abort',stop);
    stop();
    stream.getTracks().forEach(track=>track.stop());
  }
}

async function renderMovie() {
  if (!movieDots?.length || movieRun || !refreshMovieOptions()) return;
  releaseMovie();
  const controller=new AbortController();
  movieRun=controller;
  const signal=controller.signal, options=movieOptions(), dots=options.dots;
  $('movieControls').disabled=true;
  $('movieProgress').hidden=false;
  $('movieProgress').value=0;
  $('movieCancel').hidden=false;
  $('movieRender').hidden=true;
  $('movieInfo').textContent='Preparing video…';
  try {
    let file, timed=false;
    if (window.VideoEncoder && window.VideoFrame) {
      try {file=await encodeMovie(dots,options,signal);}
      catch (error) {
        checkMovie(signal);
        if (options.every) throw Error('This encoder could not write every frame. Try another frame rate or Chrome. '+error.message);
        console.warn('Using the browser recorder for this video.',error.message);
      }
    }
    if (!file) {
      timed=true;
      file=await recordMovie(dots,options,signal);
    }
    checkMovie(signal);
    movieFile=file;
    movieURL=URL.createObjectURL(file);
    const type=file.type==='video/mp4'?'MP4':'WebM';
    $('moviePreview').src=movieURL;
    $('moviePreview').hidden=false;
    $('movieCanvas').hidden=true;
    $('movieInfo').textContent=type+' · '+(file.size/1048576).toFixed(2)+' MB · '+
      (timed?'Recorded in real time at the browser’s available frame rate.':quantity(options.frames,'frame')+' · '+mm(options.seconds)+' s · '+options.fps+' fps');
    $('movieSave').replaceChildren(icon('download'),'Save '+type);
    $('movieSave').hidden=false;
    $('movieRender').className='button';
    $('movieRender').replaceChildren(icon('film'),'Render again');
    $('moviePreview').play().catch(()=>{});
  } catch (error) {
    if (movieRun!==controller) return;
    showMovieStill();
    $('movieInfo').classList.toggle('error',!signal.aborted);
    $('movieInfo').textContent=signal.aborted?'Render canceled. Your print is unchanged.':error.message;
  } finally {
    if (movieRun===controller) {
      movieRun=null;
      $('movieControls').disabled=false;
      $('movieCancel').hidden=true;
      $('movieProgress').hidden=true;
      $('movieRender').hidden=false;
    }
  }
}
function movieChanged(event) {
  if (movieRun) return;
  if (movieFile) releaseMovie();
  if (refreshMovieOptions()) saveSettings();
  if (['movieOrder','moviePath','movieEvery','moviePaper','movieFull','movieScope'].includes(event.target.id)) showMovieStill();
}
$('movieRender').onclick=renderMovie;
$('movieLength').oninput=movieChanged;
for (const id of ['movieRate','movieEvery','movieOrder','moviePath','movieScope','movieFull','moviePaper']) $(id).onchange=movieChanged;
$('movieSave').onclick=()=>{
  const prefix={generation:'dotpress-',plot:'dotpress-gcode-',motion:'dotpress-3d-'};
  if (movieFile) save(prefix[$('movieOrder').value]+movieDots.length+(movieFile.type==='video/mp4'?'.mp4':'.webm'),movieFile);
};
$('movieCancel').onclick=()=>movieRun?.abort();
$('movieBack').onclick=()=>$('movieDialog').close();
$('movieDialog').onclose=()=>{
  movieRun?.abort();
  movieRun=movieDots=movieJobs=movieRoute=movieMotion=null;
  trailCache.delete($('movieCanvas'));
  fixedDuration();
  releaseMovie();
  $('movieCanvas').width=$('movieCanvas').height=1;
};

// === Export dialog and playhead selection =================================

function openExport() {
  flushMaterials();
  const resume=running;
  run??=newRun();
  $('runTime').textContent='Run · '+run.label;
  setRunning(false);
  setPlaying(false);
  // Generation exports use exactly the selected prefix. A paused machine
  // preview can also export its partial route, with a full-job option.
  const partial=!!plotClock && head.t<plotClock.duration;
  $('exportNotice').hidden=!settingsChanged;
  $('exportNotice').textContent=originalMaterials?'Export uses the current marks with the previewed inks and paper. Run starts a new print.':'Export uses the current marks and plotter settings. Pending changes apply on the next run.';
  $('allLabel').hidden=!partial;
  $('allPasses').checked=false;
  $('allPasses').onchange=()=>renderExport(partial);
  $('includeSource').disabled=unpaired;
  $('includeSource').checked=!unpaired && embedReference;
  $('includeSource').onchange=event=>{
    if (event) {embedReference=$('includeSource').checked;saveSettings();}
    $('svgNote').textContent='SVG shows a rendered PNG with hidden, editable vector '+unitPlural()+'. '+($('includeSource').checked
      ? 'The reference is included for resuming.'
      : 'Load the reference separately to resume generation.');
  };
  $('includeSource').onchange();
  $('exports').onclose=()=>{
    $('videoExport').onclick=$('objExport').onclick=null;
    if (resume) setRunning(true);
  };
  renderExport(partial);
  $('exports').showModal();
}
function renderExport(partial) {
  const limit=partial && !$('allPasses').checked?camCursor:null;
  const selectedMarks=drawing.prefix();
  const route=mode==='plot'?plan:plotPlan(selectedMarks);
  const {selected,snapshot}=selectPlot(selectedMarks,route,limit);
  const length=selected.length;
  $('summary').textContent=quantity(length,unitName())+' · '+page.w+' × '+page.h+' mm · '+quantity(snapshot.jobs.length,'ink pass','ink passes');
  const profileError=machineError || checkMachine(machine,system);
  $('zip').disabled=!length || !!profileError;
  $('objExport').disabled=!!profileError || (!length && !(plotClock && head.t>0));
  $('objExport').onclick=()=>openGeometry(snapshot,partial && !$('allPasses').checked);
  $('videoExport').disabled=!length;
  $('videoExport').onclick=()=>openMovie(selected,snapshot.jobs);
  $('files').replaceChildren();
  for (const job of snapshot.jobs) {
    const row=document.createElement('button');
    row.className='fileRow';
    const swatch=document.createElement('i'), dots=document.createElement('span');
    swatch.style.background=job.l.color;
    dots.textContent=quantity(job.marks.length,unitName());
    row.append(swatch,job.file,dots,icon('download'));
    row.disabled=!!profileError;
    row.onclick=()=>save(job.file,plain(gcode(job)));
    $('files').append(row);
  }
  const m=machine;
  $('machine').textContent='Check calibration before plotting. '+(m.origin==='bottom'?'Lower-left':'Upper-left')+' origin, absolute mm, paper Z '+paperHeight(m)+', travel Z '+travelHeight(m)+'. '+
    (page.pen ? 'Pen Z '+workZ(m,m.penZ)+(page.pen.tip==='flex'?' to '+workZ(m,m.flexZ):'')+' mm · drawing '+m.drawFeed+' mm/min.' :
    snapshot.lo===snapshot.hi ? 'Contact Z '+workZ(m,m.zSmall)+'.' : 'Radius '+mm(snapshot.lo)+'–'+mm(snapshot.hi)+' mm maps to Z '+workZ(m,m.zSmall)+' through '+workZ(m,m.zLarge)+'.')+
    ' Travel / plunge / retract '+[m.travelFeed,m.plunge,m.retract].join(' / ')+' mm/min.'+
    (m.dwell?' Dwell '+m.dwell+' ms (G4 P in '+m.dwellUnit+').':'')+
    (m.park?' Park X'+m.parkX+' Y'+m.parkY+' Z'+parkHeight(m)+'.':' No parking move.');
  const waits=snapshot.jobs.reduce((n,j)=>n+(j.marks[j.marks.length-1]?.pass||0),0);
  $('machine').textContent+=' '+quantity(waits,'overlay change')+' · '+m.dryTime+' s each.'+
    (m.dryTime && waits && m.fan!=='off'?' Fan '+m.fan+' / '+m.fan+'.1 during drying. Verify the output before plotting.':'');
  if (sweeps(m) && waits) $('machine').textContent+=' Full drying sweep · '+m.sweepRows+' rows at Z '+sweepZ(m)+' mm, '+m.sweepFeed+' mm/min. Wait is a minimum.';
  if (profileError) $('machine').textContent='Fix the plotter settings to enable G-code downloads. '+profileError;
  $('zip').onclick=()=>save('dotpress-'+length+'-'+unitPlural()+'-gcode.zip',archive(snapshot.jobs));
  const image=partial && !$('allPasses').checked ? $('playback') : $('art');
  $('svg').onclick=()=>save('dotpress-'+length+'-'+unitPlural()+'.svg',svgFile(selected,image));
  $('png').onclick=()=> {
    const filename=downloadName(length+'-'+unitPlural()+'.png');
    image.toBlob(blob=>save(null,blob,filename));
  };
}

// === Timeline cursors =====================================================

// A single generation cursor controls the print, fitness, branch and exports.
// The optimized route has its own preview cursor and never reorders history.
const position = () => mode==='plot' ? camCursor : drawing.step;
const extent = () => mode==='plot' ? sequence.length : drawing.wins;

// === Pigment test pattern =================================================

function drawPattern() {
  if (mode!=='pattern') return;
  updatePenSheet();
  const board=$('swatches'), base=linearColor(draft.paper);
  const light=base[0]*0.2126+base[1]*0.7152+base[2]*0.0722>0.18;
  board.style.backgroundColor=draft.paper;
  board.style.color=light?'#131311':'#ffffff';
  $('patternPaper').textContent=draft.paper.toUpperCase();
  $('patternChip').style.backgroundColor=draft.paper;
  while (board.children.length>draft.layers.length) board.lastChild.remove();
  draft.layers.forEach((ink,index)=>{
    let row=board.children[index];
    if (!row) {
      row=document.createElement('div');
      row.className='patternRow';
      row.setAttribute('role','group');
      row.innerHTML='<div class="inkLabel"><strong></strong><span></span></div>';
      for (let i=0;i<=11;i++) {
        const cell=document.createElement(i===11?'div':'button');
        cell.className=i===11?'sample actual':'sample';
        cell.innerHTML='<i></i><span></span>';
        if (i!==11) {
          cell.lastChild.textContent=(10*i)+'%';
          cell.onclick=()=>{
            const slider=$('inks').children[index].querySelector('input[type=range]');
            slider.value=i*10;
            slider.dispatchEvent(new Event('input',{bubbles:true}));
          };
        }
        row.append(cell);
      }
      board.append(row);
    }
    // A slider drag updates just its own row, even in a long palette.
    const recipe=draft.paper+ink.color+'/'+ink.density;
    if (row.dataset.recipe===recipe) return;
    row.dataset.recipe=recipe;
    const name=names[ink.color] || 'Ink '+(index+1);
    row.setAttribute('aria-label',name+' · '+ink.color);
    const title=row.firstChild;
    title.firstChild.textContent=name;
    title.lastChild.textContent=ink.color.toUpperCase();
    for (let i=0;i<=11;i++) {
      const current=i===11, cell=row.children[i+1], d=current?ink.density:i/10;
      const swatch=swatchColor(base,ink.color,d), percent=mm(d*100)+'%';
      cell.firstChild.style.backgroundColor=swatch;
      cell.firstChild.classList.toggle('blank',swatch===draft.paper);
      cell.title=name+' · '+percent+' · '+swatch.toUpperCase();
      if (current) {
        cell.lastChild.textContent=percent;
        cell.setAttribute('aria-label',name+' current density '+percent);
      } else {
        cell.setAttribute('aria-pressed',ink.density===d);
        cell.setAttribute('aria-label','Set '+name+' pigment density to '+percent);
      }
    }
  });
}

// === View modes and playback ==============================================

function setMode(next) {
  flushMaterials();
  setPlaying(false);
  const orbiting=next==='motion', switching=mode==='plot' && (next==='plot' || orbiting);
  const lastTime=switching ? head.t : 0;
  mode=orbiting?'plot':next;
  const plotting=mode==='plot';
  trailCache.delete(orbit);
  trailCache.delete($('travel'));
  plotClock=motion=head=null;
  $('motionDesk').hidden=$('motionTools').hidden=!orbiting;
  const pattern=mode==='pattern';
  $('viewport').hidden=$('dimensions').hidden=orbiting || pattern;
  $('pattern').hidden=!pattern;
  document.querySelector('.viewTools').hidden=pattern;
  $('export').title=pattern?'Return to Artwork to export your print':'Export';
  if (pattern) drawPattern();
  document.querySelectorAll('[data-mode]').forEach(el=>el.setAttribute('aria-pressed',el.dataset.mode===next));
  $('art').hidden=mode!=='print';
  $('reference').hidden=mode!=='source';
  $('paperToggle').hidden=!orbiting;
  $('playback').hidden=$('travel').hidden=$('trailBar').hidden=$('trackTitle').hidden=!plotting;
  $('timelineTitle').hidden=plotting;
  $('reset').hidden=plotting || pattern;
  playback=sequence=plan=null;
  if (plotting) {
    plan=plotPlan(drawing.prefix());
    sequence=plan.jobs.flatMap(job=>job.marks);
    playback=createSurface($('playback'));
    $('travel').width=playback.w;
    $('travel').height=playback.h;
    camCursor=0;
    playback.paint();
    plotClock=motionRoute(plan.jobs);
    motion=orbiting?plotClock:null;
    head=poseAt(plotClock,0);
  }
  trailControls();
  setRunning(!plotting && !pattern && running);
  if (plotting) {
    seekTime(lastTime);
    if (!switching) setPlaying(true);
  }
  layout();
}
function setPlaying(value) {
  playing=value;
  lastTick=performance.now();
  $('play').replaceChildren(icon(value?'pause':'play'));
  $('play').setAttribute('aria-label',value?'Pause playback':'Play');
  $('play').title=value?'Pause playback':'Play';
  $('status').textContent=motion?'3D motion':mode==='plot' ? 'G-code preview' : running ? 'Running' : playing ? 'Replaying' : 'Paused';
}
// The strip represents the inks deposited over time. It is independent of
// the plotted artwork and never appears in an exported image.
function drawRibbon() {
  const canvas=$('stripes'), ctx=canvas.getContext('2d');
  const total=extent(), colors=new Map(layers.map(l=>[l.id,l.color]));
  ctx.clearRect(0,0,canvas.width,canvas.height);
  if (!total) return;
  const n=Math.min(total,canvas.width);
  for (let i=0;i<n;i++) {
    const at=plotClock ? Math.min(total-1,poseAt(plotClock,plotClock.duration*i/n).completed) : Math.floor(i*total/n);
    const from=mode==='plot'?at:at ? drawing.ends[at-1] : 0;
    const to=mode==='plot'?at+1:drawing.ends[at];
    const list=mode==='plot'?sequence:drawing.marks;
    for (let j=from;j<to;j++) {
      const h=canvas.height/(to-from);
      ctx.fillStyle=colors.get(list[j].ink);
      ctx.fillRect(Math.floor(i*canvas.width/n),Math.floor(h*(j-from)),Math.ceil(canvas.width/n),Math.ceil(h));
    }
  }
}
function timeline() {
  $('transport').hidden=running || !loaded || mode==='pattern';
  if ($('transport').hidden) return;
  const plotting=mode==='plot',at=position(),total=extent();
  const length=plotting?plotClock.duration:total, mark=plotting?head.t:at;
  $('seek').step=plotting?'any':'1';
  $('seek').max=length || 1;
  $('seek').value=mark;
  $('ribbon').style.setProperty('--head',(100*mark/(length||1))+'%');
  $('restart').disabled=$('prev').disabled=mark===0;
  $('next').disabled=$('end').disabled=mark>=length;
  $('play').disabled=$('seek').disabled=!total;
  $('frameNo').max=total;
  if (document.activeElement!==$('frameNo')) $('frameNo').value=at;
  $('totalSteps').textContent='of '+count(total);
  if (plotting) {
    $('trackTitle').textContent='Pass '+head.job.number+' · '+inkName(head.job.l);
    $('trackTitle').title=motionClock(head.t)+' / '+motionClock(plotClock.duration);
    if (!motion) $('status').textContent=head.kind+' · '+motionClock(head.t);
    $('position').textContent=count(at)+' / '+count(total)+ ' '+unitPlural();
  } else {
    $('position').textContent=count(drawing.cursor)+' / '+count(drawing.marks.length)+ ' '+unitPlural();
  }
  editStatus();
}
function seekTime(t) {
  const pose=poseAt(plotClock,clamp(t,0,plotClock.duration));
  seek(pose.completed,pose);
}
function seek(offset,pose=null) {
  flushMaterials();
  if (mode==='source' || mode==='pattern') setMode('print');
  const end=clamp(Math.round(offset),0,extent());
  if (mode==='plot') {
    if (end!==camCursor) {
      if (end<camCursor) { playback.clear(); camCursor=0; }
      while (camCursor<end) playback.stamp(sequence[camCursor++]);
      playback.composite();
      playback.paint();
    }
    head=pose || poseAt(plotClock,end===extent()?plotClock.duration:plotClock.contacts[end]);
    if (motion) redrawMotion();
    else travel();
  } else {
    drawing.seek(end,screen);
    if (pose===null) timelineMs=drawing.time;
    trial=null;
  }
  if (plotClock?head.t>=plotClock.duration:end===extent()) setPlaying(false);
  stats();
  timeline();
}
function tick(elapsed) {
  const advance=elapsed*Number($('speed').value);
  if (plotClock) {
    seekTime(head.t+advance/1000);
    return;
  }
  // New runs store active elapsed time for every accepted generation.
  timelineMs+=advance;
  const next=drawing.advanceTo(timelineMs);
  if (next!==drawing.step) seek(next,true);
}
function travel() {
  const c=$('travel'), ctx=c.getContext('2d');
  ctx.clearRect(0,0,c.width,c.height);
  if (!plotClock || !head) return;
  if (page.pen && head.kind==='Draw') ctx.putImageData(liveInk(playback,head),0,0);
  if (!$('showPath').checked) return;
  // Follow the same trajectory as the 3D view, including fan sweeps,
  // drying waits and the final park movement.
  const project=p=>[p.x*playback.sx,(machine.origin==='bottom'?page.h-p.y:p.y)*playback.sy];
  const xy=project(head),ratio=c.width/Math.max(1,c.clientWidth);
  const scope=$('fullTrail').checked?$('trailScope').value:'short';
  const width=$('trailWidth').valueAsNumber*ratio;
  motionTrail(ctx,plotClock,head,project,xy,width,scope,String(width));
  if (head.t<plotClock.duration) {
    ctx.beginPath();ctx.arc(...xy,4*ratio,0,2*Math.PI);
    ctx.fillStyle=head.fan && head.fan!=='off'?'#8ddd35':'#ff743c';ctx.fill();
  }
}
function tracePath(ctx,sequence,camCursor,sx,sy,scope=$('fullTrail').checked?$('trailScope').value:'short') {
  if (!camCursor) return;
  const end=sequence[camCursor-1], c=ctx.canvas;
  ctx.save();
  ctx.beginPath();
  for (let i=scope==='all'?0:scope==='short'?Math.max(end.first,camCursor-36):end.first;i<camCursor;i++) {
    const d=sequence[i];
    if (scope==='short' && i===camCursor-36 && i>d.first) {
      const prev=sequence[i-1];
      ctx.moveTo((prev.u??prev.x)*sx,(prev.v??prev.y)*sy);
    }
    if (i===d.first) {
      const a=sequence[i-1];
      const x=i?(machine.park?machine.parkX:(a.u??a.x)):0;
      const y=i?(machine.park?machine.parkY:(page.pen?controllerY(a.v,page,machine):a.gy)):0;
      ctx.moveTo(x*sx,machine.origin==='bottom'?c.height-y*sy:y*sy);
    }
    ctx.lineTo(d.x*sx,d.y*sy);
    if (page.pen) ctx.lineTo(d.u*sx,d.v*sy);
    if (machine.park && (i===sequence.length-1 || sequence[i+1].ink!==d.ink)) {
      ctx.lineTo(machine.parkX*sx,machine.origin==='bottom'?c.height-machine.parkY*sy:machine.parkY*sy);
    }
  }
  ctx.lineWidth=$('trailWidth').valueAsNumber*(c===$('travel')?c.width/Math.max(1,c.clientWidth):Math.max(c.width,c.height)/1024);
  ctx.lineJoin='round';ctx.strokeStyle='#ff743c';ctx.stroke();
  if (camCursor<sequence.length) {
    ctx.beginPath();ctx.arc((end.u??end.x)*sx,(end.v??end.y)*sy,4,0,2*Math.PI);
    ctx.fillStyle='#ff743c';ctx.fill();
  }
  ctx.restore();
}

// === Icons, dialogs and viewport layout ===================================

const shapes={
  swatches:'M2 4h20v16H2zM7 4v16M12 4v16M17 4v16M2 12h20',
  cube:'M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10',
  film:'M3 5h18v14H3zM3 9h4m-4 6h4M17 9h4m-4 6h4M7 5v14M17 5v14',
  rotate:'M5 3h10v14H5zM8 21h12V10M18 3l3 3-3 3',
  grid:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  first:'M5 5v14M19 5L9 12l10 7z', last:'M19 5v14M5 5l10 7-10 7z',
  prev:'M16 5l-8 7 8 7', next:'M8 5l8 7-8 7',
  x:'M6 6l12 12M6 18L18 6', plus:'M5 12h14M12 5v14',minus:'M5 12h14',
  up:'M6 15l6-6 6 6', down:'M6 9l6 6 6-6',
  reset:'M3 4v6h6M4 9a8.5 8.5 0 1 1 .5 7',
  upload:'M12 16V3M7 8l5-5 5 5M4 15v5h16v-5',
  download:'M12 3v12M7 10l5 5 5-5M4 16v5h16v-5',
  folder:'M3 19V5h7l2 3h9v11zM3 11h18',
  layers:'M2 8l10-5 10 5-10 5zM2 12l10 5 10-5M2 16l10 5 10-5',
  image:'M3 4h18v16H3zM3 17l5-5 4 4 4-6 5 6M8 8h.3',
  route:'M5 9a3 3 0 1 0 0-6 3 3 0 1 0 0 6M19 21a3 3 0 1 0 0-6 3 3 0 1 0 0 6M8 6h9a3 3 0 0 1 0 6H7a3 3 0 0 0 0 6h9',
  pause:'M7 5h3v14H7zM14 5h3v14h-3z',play:'M7 4l12 8-12 8z',
  guide:'M3 8V3h5M16 3h5v5M21 16v5h-5M8 21H3v-5M8 8h8v8H8z',
  link:'M9 15l6-6M7 11l-2 2a4 4 0 0 0 6 6l2-2M11 7l2-2a4 4 0 0 1 6 6l-2 2',
  sliders:'M3 7h5m4 0h9M8 4h4v6H8zM3 17h10m4 0h4m-8-3h4v6h-4z'
};
function icon(name) {
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 24 24');
  svg.setAttribute('aria-hidden','true');
  const path=document.createElementNS(svg.namespaceURI,'path');
  path.setAttribute('d',shapes[name]);
  path.setAttribute('fill',['pause','play'].includes(name)?'currentColor':'none');
  path.setAttribute('stroke','currentColor');
  path.setAttribute('stroke-width','1.8');
  path.setAttribute('stroke-linecap','round');
  path.setAttribute('stroke-linejoin','round');
  svg.append(path);
  return svg;
}
function notice(text) {
  clearTimeout(noticeTimer);
  $('message').textContent=text;
  $('message').hidden=false;
  noticeTimer=setTimeout(()=>$('message').hidden=true,4300);
}
function ask(title,description,action) {
  const modal=$('confirm');
  $('question').textContent=title;
  $('explain').textContent=description;
  $('proceed').textContent=action;
  modal.returnValue='cancel';
  return new Promise(resolve=>{
    modal.onclose=()=>resolve(modal.returnValue==='ok');
    modal.showModal();
  });
}
function setRunning(on) {
  const next=on && loaded && mode!=='plot', now=performance.now();
  if (running && !next) {
    activeMs+=now-resumedAt;
    timelineMs=drawing.time;
  }
  if (!running && next) {
    if (!run || !drawing.iterations && !drawing.marks.length) run=newRun();
    resumedAt=now;
  }
  running=next;
  setPlaying(false);
  editStatus();
  $('status').classList.toggle('active',running);
  $('rate').textContent='';
  lastCount=drawing.iterations;
  sampleTime=performance.now();
  stats();
  timeline();
  if (!running) drawRibbon();
  poolLayout();
}
function layout() {
  if (motion) {redrawMotion();return;}
  const view=$('viewport');
  const pad=window.innerHeight<=510?24:48;
  const scale=Math.max(0.01,Math.min((view.clientWidth-pad)/page.w,(view.clientHeight-pad)/page.h))*zoom;
  $('sheet').style.width=page.w*scale+'px';
  $('sheet').style.height=page.h*scale+'px';
  for (const k of margins) $('margin').style[k]=100*page[k]/(k==='top'||k==='bottom'?page.h:page.w)+'%';
  $('dimensions').textContent=page.w+' × '+page.h+' mm';
  $('fit').textContent=zoom===1?'Fit':Math.round(zoom*100)+'%';
  $('minus').disabled=zoom<=0.5;
  $('plus').disabled=zoom>=8;
  if (mode==='plot') travel();
}
function changeZoom(value) {
  if (motion) {orbitZoom(value);return;}
  zoom=clamp(value,0.5,8);
  layout();
  const v=$('viewport');
  v.scrollTo((v.scrollWidth-v.clientWidth)/2,(v.scrollHeight-v.clientHeight)/2);
}

// === Ink controls and chance sliders ======================================

function fillRange(el) {
  el.style.setProperty('--amount',100*el.value/el.max+'%');
}
function updateInks() {
  refreshInks();
  stagedEdit();
}
function move(i,by) {
  const inks=draft.layers;
  [inks[i+by],inks[i]]=[inks[i],inks[i+by]];
  updateInks();
}
function removeInk(l) {
  draft.layers=draft.layers.filter(v=>v!==l);
  updateInks();
}
let chanceEdit=null;
function showChances(keepBasis=false) {
  if (!keepBasis) chanceEdit=null;
  const inks=draft.layers, odds=chances(inks);
  const count=inks.filter(l=>l.density>0).length;
  $('autoChance').disabled=inks[0].chance===undefined;
  $('inks').querySelectorAll('.chance').forEach((el,i)=>{
    el.value=odds[i]/10;
    el.disabled=count<2 || !inks[i].density;
    el.nextElementSibling.value=el.value+'%';
    el.setAttribute('aria-valuetext',el.value+'%');
    fillRange(el);
  });
}
$('autoChance').onclick=()=>{
  draft.layers.forEach(l=>delete l.chance);
  showChances();
  stagedEdit();
};
function refreshInks() {
  const {paper,layers}=draft;
  $('inks').replaceChildren();
  $('paper').value=paper;
  $('paperValue').textContent=paper.toUpperCase();
  $('add').disabled=layers.length>=layerLimit;
  layers.forEach((l,i)=>{
    const row=document.createElement('div');
    row.className='ink';
    row.innerHTML='<input type="color"><div><div class="line"><strong></strong></div><div class="density"><span>Density</span><input type="range" min="0" max="100" step="1"><output></output></div><div class="density"><span>Chance</span><input class="chance" type="range" min="0" max="100" step="0.1"><output></output></div></div>';
    const [color,density,chance]=row.querySelectorAll('input'), value=row.querySelector('output');
    const title=row.querySelector('strong'), group=row.querySelector('.line');
    const name=inkName(l);
    color.value=l.color;
    color.title='Change '+name+' · '+l.color;
    color.setAttribute('aria-label','Ink '+(i+1)+' color');
    color.oninput=()=>{title.textContent=color.value.toUpperCase();l.color=color.value;stagedEdit();};
    color.onchange=()=>{l.color=color.value; updateInks();};
    title.textContent=name;
    density.value=Math.round(l.density*100);
    density.setAttribute('aria-label',name+' Pigment Density');
    density.title='Pigment Density';
    density.oninput=event=>{
      value.value=density.value+'%';
      density.setAttribute('aria-valuetext',value.value);
      fillRange(density);
      if (event) {l.density=density.valueAsNumber/100;showChances();stagedEdit();}
    };
    density.oninput();
    chance.setAttribute('aria-label',name+' candidate chance');
    chance.title='Chance of proposing this ink for each mark';
    // Hold the original proportions through repeated key presses and
    // drags on one slider, including a round trip through 100%.
    chance.oninput=()=>{
      if (chance.disabled) return;
      if (chanceEdit?.input!==chance) chanceEdit={input:chance,basis:chances(layers)};
      const odds=chances(layers,i,Math.round(chance.valueAsNumber*10),chanceEdit.basis);
      layers.forEach((v,k)=>{v.chance=odds[k];});
      showChances(true);
      stagedEdit();
    };
    const button=(glyph,desc,disabled,fn)=>{
      const btn=document.createElement('button');
      btn.className='icon'; btn.disabled=disabled; btn.title=desc;
      btn.setAttribute('aria-label',desc);
      btn.append(icon(glyph)); btn.onclick=fn;
      group.append(btn);
    };
    button('up','Move '+name+' up',i===0,()=>move(i,-1));
    button('down','Move '+name+' down',i===layers.length-1,()=>move(i,1));
    button('x','Remove '+name,layers.length===1,()=>removeInk(l));
    $('inks').append(row);
  });
  showChances();
}

// The draft controls can describe a new generator while the current
// artwork still owns its renderer, history, preview and export format.
let penDraft=false,rememberedPen={...pen.defaults};
const penFields=Object.keys(pen.defaults);
const penField=k=>$('pen'+k[0].toUpperCase()+k.slice(1));
function readPen() {
  return Object.fromEntries(penFields.map(k=>{
    const input=penField(k);
    return [k,input.type==='checkbox'?input.checked:input.type==='number'?input.valueAsNumber:
      typeof pen.defaults[k]==='number'?Number(input.value):input.value];
  }));
}
function fillPen(p) {
  for (const k of penFields) {
    const input=penField(k);
    if (input.type==='checkbox') input.checked=p[k];
    else input.value=p[k];
  }
}
function penControls() {
  const tip=$('penTip').value,flex=tip==='flex';
  $('penAngle').disabled=tip==='ball';
  $('dotsMode').setAttribute('aria-pressed',!penDraft);
  $('penMode').setAttribute('aria-pressed',penDraft);
  $('penControls').hidden=$('penMachine').hidden=$('penZNote').hidden=!penDraft;
  $('dotRoute').hidden=penDraft;
  for (const k of ['minR','maxR','zSmall','zLarge']) $(k).closest('.numberField').hidden=penDraft;
  $('penAngle').closest('.numberField').hidden=tip==='ball';
  $('flexZ').closest('.numberField').hidden=$('pressureControl').hidden=!flex;
  $('pressureValue').value=$('penPressure').value+'%';
  fillRange($('penPressure'));
  $('nibHint').textContent=flex?'Resting width. Each stroke samples pressure up to the peak.':
    tip==='chisel'?'Broad edge at a fixed angle to the paper.':'One round nib width for every ink.';
  $('angleList').hidden=$('penDirections').value!=='0';
  const matched=$('penMatch').checked;
  if (matched) $('penGrid').value=$('penWidth').value;
  if (tip==='ball' && !Number.isFinite($('penAngle').valueAsNumber)) $('penAngle').value=rememberedPen.angle;
  $('penGrid').disabled=matched;
  $('penGrid').closest('.stepper').querySelectorAll('button').forEach(button=>button.disabled=matched);
  $('gridHelp').textContent=matched?'Start spacing follows nib width.':'0 is free placement. Only starting points snap to the grid.';
  $('penZNote').textContent=flex?'Set contact and full pressure Z from physical tests. Equal values give constant Z.':'Set contact Z and drawing feed for the mounted pen.';
}
function chooseSystem(usePen) {
  if (penDraft===usePen || mode==='plot' || !loaded) return;
  setRunning(false);
  penDraft=usePen;
  machineError=checkMachine(machine,penDraft?pen:dauber)||'';
  displayMachine();
  // A field left blank in a hidden set of controls must not block the other system.
  if (penDraft) {
    for (const k of ['minR','maxR']) $(k).value=draft.page[k];
  }
  if (penDraft && !page.pen && readPen().max===pen.defaults.max && check(formPage())) {
    // Small custom pages may need shorter initial marks.
    const area=box(draft.page);
    const limit=Math.max(0.1,Math.floor(Math.min(area.w,area.h)*4)/10);
    $('penMax').value=Math.min(limit,pen.defaults.max);
    $('penMin').value=Math.min(limit,pen.defaults.min);
  }
  validatePage();
  showMachine(machine);
  refreshInks();
  document.querySelector('#sidebar .scroll').scrollTop=0;
}
$('dotsMode').onclick=()=>chooseSystem(false);
$('penMode').onclick=()=>chooseSystem(true);
$('penTest').onclick=()=>{setMode('pattern');document.body.classList.remove('menu');};
for (const k of penFields) penField(k).oninput=penField(k).onchange=()=>{
  validatePage();
  showMachine(machine);
};

// Calibration files are separate from the artwork and never enter history.
let testKey='',sheet;
$('testInk').onchange=drawPattern;
function updatePenSheet() {
  $('penSheet').hidden=!penDraft;
  if (!penDraft) return;
  const list=$('testInk'),id=Number(list.value);
  list.replaceChildren(...draft.layers.map((l,i)=>new Option((i+1)+' · '+inkName(l),l.id)));
  if (draft.layers.some(l=>l.id===id)) list.value=id;
  const ink=draft.layers[list.selectedIndex],p=draft.page;
  const invalid=pageError || !p.pen;
  $('testGuide').disabled=$('testPaths').disabled=!!invalid;
  const area=box(p),fits=area.w>=200 && area.h>=200;
  $('testCode').disabled=!!(invalid || machineError || !fits);
  $('testCaption').textContent=pageError || machineError || (!fits?
    'The 200 × 200 mm test needs a larger print area for G-code. Plot SVG contains the unscaled centerlines.':
    '200 × 200 mm, centered inside your margins. Plot SVG contains ordered centerlines. Preserve duplicates. G-code uses your current Z and feed settings. Verify clearance before plotting.'+
    (p.pen.tip!=='flex'?'':machine.flexZ===machine.penZ?' Contact and full pressure Z are equal. The machine will draw at constant Z.':' Only G-code applies pressure changes.'));
  $('testPreview').hidden=!!invalid;
  if (invalid) return;
  const key=JSON.stringify([p.pen,ink,list.selectedIndex,draft.paper]);
  if (key!==testKey) {
    sheet=penChart(p.pen,ink,list.selectedIndex,draft.paper);
    $('testPreview').innerHTML=sheet.guide;
    testKey=key;
  }
  const name='pen-test-'+(list.selectedIndex+1);
  for (const [button,type] of [['testGuide','guide'],['testPaths','plot']]) {
    $(button).onclick=()=>save(name+'-'+type+'.svg',new Blob([sheet[type]],{type:'image/svg+xml'}));
  }
  $('testCode').onclick=()=>{
    const dx=area.x+(area.w-200)/2,dy=area.y+(area.h-200)/2;
    const marks=sheet.paths.map(d=>({...d,x:d.x+dx,y:d.y+dy,u:d.u+dx,v:d.v+dy}));
    const context={page:{...p,calibration:true},machine,layers:[ink],system:pen};
    const [job]=planPlot(marks,context).jobs;
    save(name+'.gcode',plain(encodeGcode(job,context)));
  };
}

// === Draft settings and paused edits ======================================

// The active print and draft share one plotter profile. A paused edit to
// that profile changes the next route/export without modifying the dots.
let draft, pendingSource=null, settingsChanged=false, pageError='', machineError='';
let activeFlags={locked:true,linked:true}, mixedHistory=false, hasPerDotDensities=false;
const copySettings=value=>JSON.parse(JSON.stringify(value));

function editStatus() {
  const plotting=mode==='plot';
  const frozen=running || plotting || !loaded;
  $('tools').disabled=frozen;
  $('penMode').disabled=$('dotsMode').disabled=plotting || !loaded;
  $('defaults').disabled=frozen;
  $('load').disabled=running || !loaded;
  $('reset').disabled=running || (!drawing.marks.length && !drawing.iterations);
  $('run').disabled=!loaded || (!running && !plotting && !!(pageError || machineError));
  const message=running ? 'Pause to edit settings.' : plotting ? 'Return to artwork to edit settings.' :
    pageError || machineError || (settingsChanged ? (penDraft!==!!page.pen?'Run starts a new '+(penDraft?'pen':'dot')+' print.':'Run starts a new print.') :
    mixedHistory ? 'Mixed settings in SVG. Run starts a new print.' : 'G-code edits keep the current print.');
  $('editStatus').hidden=!message || !loaded;
  $('editNote').textContent=message;
  $('editStatus').classList.toggle('pending',!frozen && settingsChanged);
  $('editStatus').classList.toggle('error',!frozen && !!(pageError || machineError));
  $('undoEdits').hidden=frozen || !(settingsChanged || pageError || machineError);
  const fresh=settingsChanged || mixedHistory;
  const label=running?'Pause':plotting?'Back to artwork':fresh?'Run new print':drawing.cursor<drawing.marks.length?'Run from here':'Run';
  const glyph=running?'pause':plotting?'layers':'play';
  if ($('run').textContent!==label) $('run').replaceChildren(icon(glyph),label);
  $('run').title=running?'Pause generator':plotting?'Return to the selected generation':
    fresh?'Start at generation zero with these settings':drawing.cursor<drawing.marks.length?'Continue here and discard later marks':'Resume generation';
}

function draftSettings() {
  return {version:1,compositing:'km-rgb-v2',zBasis:'paper',page:draft.page,paper:draft.paper,layers:draft.layers,machine,
    locked:$('lockRatio').checked,linked};
}
// While paused, preview the new materials on the same hit maps. The original
// recipe stays available to Revert. Generating under a new recipe starts fresh.
let originalMaterials=null, materialFrame=0, paperDirty=false;
function forgetMaterials() {
  cancelAnimationFrame(materialFrame);
  materialFrame=0; paperDirty=false; originalMaterials=null;
}
function flushMaterials() {
  if (!materialFrame) return;
  cancelAnimationFrame(materialFrame);
  materialFrame=0;
  if (paperDirty) drawTarget();
  screen.recolor({layers,paper,target},paperDirty);
  paperDirty=false;
  drawRibbon();
  stats();
}
function previewMaterials() {
  if (!screen || running || mode==='plot') return;
  const base=originalMaterials || {layers,paper};
  const sameInks=draft.layers.length===base.layers.length && draft.layers.every(l=>screen.byId.has(l.id));
  const show=sameInks && !hasPerDotDensities?draft:base;
  const same=(a,b)=>a.paper===b.paper && a.layers.length===b.layers.length &&
    a.layers.every((l,i)=>l.id===b.layers[i].id && l.color===b.layers[i].color && l.density===b.layers[i].density);
  if (same(show,{layers,paper})) return;
  originalMaterials=same(show,base)?null:base;
  paperDirty ||= paper!==show.paper;
  layers=copySettings(show.layers);
  paper=show.paper;
  trial=null;
  if (!materialFrame) materialFrame=requestAnimationFrame(flushMaterials);
}
function stagedEdit() {
  drawPattern();
  previewMaterials();
  const before={...printSettings(),...originalMaterials};
  settingsChanged=!!pendingSource || JSON.stringify(before)!==JSON.stringify(draftSettings());
  editStatus();
  if (!pageError && !machineError) saveSettings();
}
function fillDraft(config) {
  const {page,paper,layers,locked,linked:linkState}=config;
  draft=copySettings({page,paper,layers,locked,linked:linkState});
  linked=draft.linked;
  nextId=Math.max(...draft.layers.map(l=>l.id))+1;
  penDraft=!!draft.page.pen;
  fillPen(draft.page.pen||rememberedPen);
  for (const k of Object.keys(defaults)) $(k).value=draft.page[k];
  $('lockRatio').checked=draft.locked;
  lockPaper();
  pageError=machineError='';
  validatePage(false);
  displayMachine();
  refreshInks();
  if (source) drawThumb();
}
function undoEdits() {
  pendingSource=null;
  fillDraft({...printSettings(),...originalMaterials});
  stagedEdit();
}
function acceptDraft() {
  forgetMaterials();
  const config=copySettings(draftSettings());
  page=config.page;
  system=page.pen?pen:dauber;
  paper=config.paper;
  layers=config.layers;
  activeFlags={locked:config.locked,linked:config.linked};
  if (pendingSource) {
    source=pendingSource.image;
    referenceName=pendingSource.name;
    pendingSource=null;
  }
  settingsChanged=mixedHistory=false;
  candidatePage=0;
  zoom=1;
  trial=null;
}
function formPage() {
  const p=Object.fromEntries(Object.keys(defaults).map(k=>[k,$(k).valueAsNumber]));
  if (penDraft) p.pen=readPen();
  return p;
}
function validatePage(save=true) {
  penControls();
  const p=formPage();
  pageError=check(p) || '';
  if (!pageError) {
    draft.page=p;
    if (p.pen) rememberedPen={...p.pen};
  }
  $('penError').hidden=!pageError;
  $('penError').textContent=pageError;
  showArea(p);
  $('pageNote').hidden=!pageError;
  $('pageNote').textContent=pageError;
  $('pageNote').classList.toggle('error',!!pageError);
  $('link').checked=linked;
  for (const k of margins) {
    const disabled=linked && k!=='top';
    $(k).disabled=disabled;
    $(k).closest('.stepper').querySelectorAll('button').forEach(b=>b.disabled=disabled);
  }
  if (save) stagedEdit();
}

// === Applying settings and browser preferences ============================

function applyPathSettings(config) {
  $('showPaper').checked=config.showPaper;
  $('fullTrail').checked=config.fullTrail;
  $('trailScope').value=config.trailScope;
  $('trailWidth').value=config.trailWidth;
  $('objUnits').value=config.objUnits;
  $('objFormat').value=config.objFormat;
  $('tubeSize').defaultValue=$('tubeSize').value=config.tubeSize;
  trailControls();
}
function useSettings(saved) {
  forgetMaterials();
  page=saved.p;
  system=page.pen?pen:dauber;
  paper=saved.paper;
  layers=saved.inks;
  machine=saved.profile;
  activeFlags={locked:saved.locked,linked:saved.linked};
  pendingSource=null;
  settingsChanged=mixedHistory=false;
  applyViewSettings(saved);
  fillDraft(printSettings());
}
function applyViewSettings(saved) {
  previews=saved.previews;
  candidatePage=0;
  $('margin').hidden=!saved.guides;
  $('guides').setAttribute('aria-pressed',saved.guides);
  $('showPath').checked=saved.travel;
  applyPathSettings(saved);
  $('speed').value=saved.speed;
  $('movieLength').defaultValue=$('movieLength').value=saved.movieLength;
  $('movieEvery').checked=saved.everyStep;
  $('moviePath').checked=saved.movieTrace;
  $('zScale').value=saved.zScale;
  $('movieRate').value=saved.movieRate;
}

// Persist valid menu settings independently of the active print. The image and accepted dots stay
// in memory until the user explicitly saves a portable SVG.
const prefKey='dotpress.gunderson.settings.v1';
let embedReference=true, storageWarning=false;
function printSettings() {
  return {version:1,compositing:'km-rgb-v2',zBasis:'paper',page,paper,layers,machine,...activeFlags};
}
function viewSettings() {
  return {previews,guides:!$('margin').hidden,travel:$('showPath').checked,playbackRate:$('speed').value,
    everyStep:$('movieEvery').checked,movieTrace:$('moviePath').checked,
    fullTrail:$('fullTrail').checked,showPaper:$('showPaper').checked,trailScope:$('trailScope').value,trailWidth:$('trailWidth').valueAsNumber,
    objFormat:$('objFormat').value,objUnits:$('objUnits').value,tubeSize:Number($('tubeSize').defaultValue),
    zScale:$('zScale').value,
    movieLength:Number($('movieLength').defaultValue),movieRate:Number($('movieRate').value)};
}
function preferences() {
  const prefs={...draftSettings(),...viewSettings(),embedReference};
  if (prefs.page.pen) {prefs.version=2;prefs.system='pen';}
  return prefs;
}
const initialPreferences=JSON.stringify({...printSettings(),...viewSettings(),embedReference});
function storageUnavailable() {
  if (storageWarning) return;
  storageWarning=true;
  $('defaults').title='Browser storage unavailable. Settings last for this session.';
  notice('Browser storage unavailable. Settings will last for this session.');
}
function saveSettings() {
  try { localStorage.setItem(prefKey,JSON.stringify(preferences())); }
  catch { storageUnavailable(); }
}
// Autosave overwrites localStorage as the controls change. Keep the
// original serialized copy independent of those edits and SVG imports.
let openingPreferences=null, defaultSource;
function restorePreferences(json,stage=false) {
  const raw=JSON.parse(json);
  const saved=parseSettings(raw,()=>{throw Error('Invalid saved settings.');});
  // Update unchanged factory preferences once. Imported artwork always
  // keeps its previous physical settings, including custom clearances.
  const m=saved.profile;
  if (!raw.zBasis && m.lift===4 && m.zSmall===0 && m.zLarge===-3 && m.parkZ===10 && m.sweepHeight===10 && !m.sweep) {
    m.lift=m.parkZ=m.sweepHeight=14;
  }
  embedReference=raw.embedReference!==false;
  $('includeSource').checked=embedReference;
  if (stage) {
    // Only the plotter and display settings apply to existing artwork.
    machine=saved.profile;
    applyViewSettings(saved);
    fillDraft({page:saved.p,paper:saved.paper,layers:saved.inks,locked:saved.locked,linked:saved.linked});
    stagedEdit();
  } else useSettings(saved);
}
function loadPreferences() {
  let saved;
  try { saved=localStorage.getItem(prefKey); }
  catch { storageUnavailable(); }
  try {
    restorePreferences(saved || initialPreferences);
    openingPreferences=saved || null;
  } catch {
    restorePreferences(initialPreferences);
    notice('Saved settings could not be read. Using defaults.');
  }
  if (!openingPreferences) {
    $('restoreNote').textContent='No settings were saved when you opened Dotpress. Restore the factory settings and keep your image and marks.';
    $('restoreSettings').textContent='Restore default settings';
  }
}
function resetPreferences() {
  if (running || mode==='plot' || !loaded) return;
  setPlaying(false);
  const dialog=$('resetOptions');
  dialog.returnValue='cancel';
  dialog.showModal();
}
$('resetOptions').onclose=()=>{
  const choice=$('resetOptions').returnValue;
  if (running || mode==='plot' || !loaded) return;
  if (choice==='saved') {
    restorePreferences(openingPreferences || initialPreferences,true);
    notice(settingsChanged?'Settings restored. Run starts a new print.':'Settings restored.');
  } else if (choice==='fresh') {
    pendingImage++;
    source=defaultSource.image;
    referenceName=defaultSource.name;
    rememberedPen={...pen.defaults};
    restorePreferences(initialPreferences);
    camera=homeCamera();
    zoom=1;
    reset();
    document.querySelector('#sidebar .scroll').scrollTop=0;
    try {localStorage.removeItem(prefKey);} catch {storageUnavailable();}
    notice('Factory defaults restored. Press Run to begin.');
  }
};

// === Image and SVG loading ================================================

// A self-contained target for offline use if the hosted portrait is unavailable.
function fallback() {
  const c=document.createElement('canvas');
  c.width=c.height=768;
  const ctx=c.getContext('2d');
  ctx.fillStyle='#f5efdd'; ctx.fillRect(0,0,768,768);
  const colors=['#e55035','#164853','#f4ac24','#4fa5b4'];
  for (let i=0;i<4;i++) {
    const x=223+(i%2)*322,y=222+Math.floor(i/2)*322;
    const g=ctx.createRadialGradient(x-52,y-56,4,x,y,156);
    g.addColorStop(0,'#fff6c7'); g.addColorStop(.52,colors[i]); g.addColorStop(1,'#1e1925');
    ctx.fillStyle=g; ctx.beginPath(); ctx.arc(x,y,156,0,Math.PI*2); ctx.fill();
  }
  return c;
}
function sourceCanvas(img) {
  const scale=Math.min(1,4096/Math.max(img.width,img.height));
  const c=document.createElement('canvas');
  c.width=Math.max(1,Math.round(img.width*scale));
  c.height=Math.max(1,Math.round(img.height*scale));
  const ctx=c.getContext('2d');
  ctx.imageSmoothingQuality='high';
  ctx.drawImage(img,0,0,c.width,c.height);
  return c;
}
async function loadImage(file,initial=false) {
  const token=++pendingImage;
  const url=file ? URL.createObjectURL(file) : portrait;
  let img=new Image(), name=file ? file.name : 'Default portrait';
  if (!file) img.crossOrigin='anonymous';
  try {
    img.src=url;
    if (file) await img.decode();
    else await Promise.race([img.decode(),new Promise((_,reject)=>setTimeout(reject,8500))]);
    if (!img.width || !img.height) throw Error();
  } catch {
    if (token!==pendingImage) return;
    if (file) {notice('Unable to read that image. Try a JPEG, PNG or WebP.'); return;}
    img=fallback(); name='Studio sample';
  } finally {
    if (file) URL.revokeObjectURL(url);
  }
  if (token!==pendingImage) return;
  const image=sourceCanvas(img);
  $('message').hidden=true;
  if (initial) {
    defaultSource={image,name};
    source=image;
    referenceName=name;
    loaded=true;
    reset();
    setRunning(true);
  } else if (unpaired && drawing.marks.length) {
    if (running) return;
    if (!await ask('Pair reference with SVG?','Keep the imported marks and use this reference to resume.','Pair image')) return;
    source=image;
    referenceName=name;
    unpaired=false;
    setMode('print');
    rebuild();
  } else {
    if (running) return;
    pendingSource=!file && referenceName==='Default portrait' ? null : {image,name};
    drawThumb();
    stagedEdit();
  }
  document.body.classList.remove('menu');
}
async function loadSvg(file) {
  if (running) return;
  let saved, embedded;
  try {
    saved=readSvg(await file.text());
    if (saved.reference) {
      if (typeof saved.reference!=='string' || !saved.reference.startsWith('data:image/png;base64,iVBORw0KGgo') ||
          saved.reference.length>100000000) throw Error('Invalid embedded reference.');
      const image=new Image();
      image.src=saved.reference;
      await image.decode();
      embedded=sourceCanvas(image);
    }
  }
  catch (error) { notice(error.message || 'Unable to read this SVG.'); return; }
  if (running) return;
  setRunning(false);
  setPlaying(false);
  if ((drawing.marks.length || settingsChanged) && !await ask('Open saved artwork?','This replaces the current print, page and ink settings with the saved SVG.','Open SVG')) {
    return;
  }
  pendingImage++;
  if (embedded) {source=embedded; referenceName='Saved reference';}
  else if (!source) {source=fallback(); referenceName='Studio sample';}
  loaded=true;
  unpaired=!embedded;
  useSettings(saved);
  run=saved.run || newRun();
  activeMs=saved.dots.at(-1)?.ms||0;
  timelineMs=activeMs;
  drawing=new DrawingHistory(saved.dots,saved.iterations);
  // Older files may have been made with several different configurations.
  // Preserve them for playback, but never append a new batch to a mixed run.
  hasPerDotDensities=drawing.marks.some(d=>d.density!==undefined);
  mixedHistory=hasPerDotDensities || (!page.pen && drawing.marks.some(d=>d.r<page.minR-1e-7 || d.r>page.maxR+1e-7)) ||
    drawing.ends.some((end,i)=>end-(drawing.ends[i-1]||0)!==page.batch);
  zoom=1;
  saveSettings();
  setMode('print');
  rebuild();
  document.body.classList.remove('menu');
  notice(embedded?'SVG restored with pigment rendering. Verify plotter settings before plotting.':'Artwork restored. Load the original reference to resume.');
}

// === Run, resume and reset ================================================

async function toggleRun() {
  flushMaterials();
  document.body.classList.remove('menu');
  if (running) {setRunning(false); return;}
  setPlaying(false);
  if (mode==='plot') {setMode('print'); return;}
  if (pageError || machineError) {notice(pageError || machineError);return;}
  if (!draft.layers.some(l=>l.density>0)) {notice('Increase at least one pigment density to generate marks.');return;}
  if (settingsChanged || mixedHistory) {
    acceptDraft();
    reset();
    saveSettings();
    setRunning(true);
    return;
  }
  if (unpaired) {
    if (!await ask('Continue from this SVG?','New dots will be scored against “'+referenceName+'”. To use another reference, cancel and load an image first.','Continue')) return;
    unpaired=false;
  }
  if (drawing.cursor<drawing.marks.length) {
    if (!await ask('Run from generation '+count(drawing.step)+'?',count(drawing.marks.length-drawing.cursor)+' later marks will be discarded. Cancel to save them first.','Run from here')) return;
    // A branch keeps the prefix timing but starts a distinct run.
    run=newRun();
    activeMs=drawing.time;
    drawing.branch();
    trial=null;
  }
  if (mode==='source' || mode==='pattern') setMode('print');
  setRunning(true);
}
async function startOver() {
  flushMaterials();
  const resume=running;
  setRunning(false);
  if (!drawing.marks.length || await ask('Reset artwork?','Clear every mark and start from the current reference, inks and page.','Reset '+unitPlural())) reset();
  setRunning(resume);
}

// === Numeric controls =====================================================

// Preserve manually entered precision. Arrow keys and buttons add a useful
// increment to the existing value, including fractional paper dimensions.
function setupNumbers() {
  const increments={
    penMin:1,penMax:1,penWidth:0.05,penAngle:5,penRotation:5,penGrid:0.1,penZ:0.05,flexZ:0.05,drawFeed:100,
    minR:0.1,maxR:0.1,top:0.5,bottom:0.5,left:0.5,right:0.5,
    resolution:128,sweepFeed:100,sweepHeight:0.5,blockHeight:0.1,tubeSize:0.1,zSmall:0.1,zLarge:0.1,lift:0.1,parkZ:0.1,dwell:10,
    travelFeed:100,plunge:100,retract:100,spacing:0.1
  };
  document.querySelectorAll('input[type=number]').forEach(input=>{
    const id=input.id, step=increments[id] || 1;
    const label=input.closest('label');
    const name=input.getAttribute('aria-label') || label.firstChild.textContent.trim();
    const wrap=document.createElement('span'), buttons=document.createElement('span');
    wrap.className='stepper';
    buttons.className='stepButtons';
    if (label) {
      const field=document.createElement('div');
      field.className='numberField';
      label.htmlFor=id;
      label.before(field);
      field.append(label,wrap);
    } else input.before(wrap);
    wrap.append(input,buttons);
    input.dataset.increment=step;
    const bump=sign=>{
      if (input.matches(':disabled')) return;
      const min=input.min==='' ? -Infinity : Number(input.min);
      const max=input.max==='' ? Infinity : Number(input.max);
      const value=input.valueAsNumber;
      let next=Number.isFinite(value) ? mm(value+sign*step) : 0;
      if (input.step==='1') next=Math.round(next);
      next=clamp(next,min,max);
      if (value===next) return;
      input.value=next;
      input.dispatchEvent(new Event('input',{bubbles:true}));
      input.dispatchEvent(new Event('change',{bubbles:true}));
    };
    input.addEventListener('keydown',e=>{
      if (!['ArrowUp','ArrowDown'].includes(e.key)) return;
      e.preventDefault();
      bump(e.key==='ArrowUp'?1:-1);
    });
    for (const sign of [1,-1]) {
      const b=document.createElement('button');
      b.type='button';
      b.tabIndex=-1;
      b.append(icon(sign===1?'up':'down'));
      b.title=(sign===1?'Increase ':'Decrease ')+name+' by '+step;
      b.setAttribute('aria-label',b.title);
      // Holding a stepper repeats until release, cancellation or window blur.
      let timer, repeating=false;
      const stop=()=>{clearTimeout(timer);};
      b.onpointerdown=e=>{
        if (e.button!==0 || input.matches(':disabled')) return;
        repeating=false;
        b.setPointerCapture(e.pointerId);
        function repeat() {
          if (input.matches(':disabled') || !b.hasPointerCapture(e.pointerId)) return;
          repeating=true;
          bump(sign);
          timer=setTimeout(repeat,90);
        }
        timer=setTimeout(repeat,420);
      };
      b.onpointerup=b.onpointercancel=b.onlostpointercapture=stop;
      b.onclick=e=>{if (!repeating || !e.detail) bump(sign); repeating=false;};
      window.addEventListener('blur',stop);
      buttons.append(b);
    }
  });
}

// === Event handlers and startup ===========================================

document.querySelectorAll('[data-icon]').forEach(el=>el.prepend(icon(el.dataset.icon)));
document.querySelectorAll('[data-mode]').forEach(el=>{
  el.onclick=()=>{ if (el.dataset.mode!==(motion?'motion':mode)) setMode(el.dataset.mode); };
  el.setAttribute('aria-label',el.textContent);
});
$('openMenu').onclick=()=>document.body.classList.add('menu');
$('closeMenu').onclick=$('shade').onclick=()=>document.body.classList.remove('menu');
$('run').onclick=toggleRun;
$('reset').onclick=startOver;
$('defaults').onclick=resetPreferences;
$('undoEdits').onclick=undoEdits;
$('choose').onclick=()=>$('imageFile').click();
$('restore').onclick=()=>loadImage();
$('load').onclick=()=>$('svgFile').click();
$('export').onclick=openExport;
$('close').onclick=()=>$('exports').close();
$('imageFile').onchange=e=>{const file=e.target.files[0]; e.target.value=''; if (file) loadImage(file);};
$('svgFile').onchange=e=>{const file=e.target.files[0]; e.target.value=''; if (file) loadSvg(file);};
$('paper').oninput=$('paper').onchange=()=>{
  draft.paper=$('paper').value;
  $('paperValue').textContent=draft.paper.toUpperCase();
  drawThumb();
  stagedEdit();
};
$('add').onclick=()=>{
  const options=['#ffffff','#ff5b37','#3159ec','#87bc38','#a265eb'];
  const inks=draft.layers;
  const added=ink(options.find(c=>inks.every(l=>l.color!==c)) || '#808080');
  const custom=inks[0].chance!==undefined;
  const basis=[0,...chances(inks)];
  inks.unshift(added);
  if (custom) {
    const odds=chances(inks,0,Math.round(1000/inks.filter(l=>l.density>0).length),basis);
    inks.forEach((l,i)=>{l.chance=odds[i];});
  }
  updateInks();
};
for (const k of generation) $(k).oninput=$(k).onchange=()=>validatePage();
for (const k of sizes) $(k).oninput=()=>{
  if (lockedRatio && $(k).valueAsNumber>0) {
    if (k==='w') $('h').value=mm($('w').valueAsNumber/lockedRatio);
    if (k==='h') $('w').value=mm($('h').valueAsNumber*lockedRatio);
  }
  if (linked && margins.includes(k)) mirrorMargins();
  validatePage();
};
function mirrorMargins() {
  for (const k of margins) if (k!=='top') $(k).value=$('top').value;
}
$('link').onchange=()=>{
  linked=$('link').checked;
  if (linked) mirrorMargins();
  validatePage();
};
$('guides').onclick=()=>{
  $('margin').hidden=!$('margin').hidden;
  if (motion) redrawMotion();
  $('guides').setAttribute('aria-pressed',!$('margin').hidden);
  saveSettings();
};
$('plus').onclick=()=>changeZoom((motion?camera.zoom:zoom)*Math.SQRT2);
$('minus').onclick=()=>changeZoom((motion?camera.zoom:zoom)/Math.SQRT2);
$('fit').onclick=()=>changeZoom(1);
$('dimensions').onclick=()=>openControls('pageSection','w');
$('togglePool').onclick=()=>{previews=!previews;poolLayout();saveSettings();};
$('prevTrials').onclick=()=>{candidatePage--;poolLayout();};
$('nextTrials').onclick=()=>{candidatePage++;poolLayout();};
$('editMachine').onclick=()=>{
  $('videoExport').onclick=$('objExport').onclick=null;
  $('exports').onclose=null;
  $('exports').close();
  openControls('plotSection',penDraft?'penZ':'zSmall');
};
for (const k of Object.keys(machineDefaults)) $(k).onchange=changeMachine;
for (const k of numericSettings) $(k).oninput=changeMachine;
$('profileReset').onclick=()=>{machine={...machineDefaults};machineError='';displayMachine();stagedEdit();};
$('showPath').onchange=updateTrails;
$('speed').onchange=saveSettings;
$('seek').onkeydown=e=>{
  if (plotClock && ['ArrowRight','ArrowLeft'].includes(e.key)) {
    e.preventDefault();
    (e.key==='ArrowRight'?$('next'):$('prev')).click();
  }
};
$('seek').oninput=()=>{setPlaying(false); plotClock?seekTime($('seek').valueAsNumber):seek($('seek').valueAsNumber);};
$('restart').onclick=()=>{setPlaying(false); seek(0);};
$('prev').onclick=()=>{setPlaying(false); seek(position()-1);};
$('next').onclick=()=>{setPlaying(false); seek(position()+1);};
$('end').onclick=()=>{setPlaying(false); seek(extent());};
$('frameNo').onfocus=()=>setPlaying(false);
$('frameNo').onchange=()=>{
  setPlaying(false);
  const value=$('frameNo').valueAsNumber;
  if (Number.isFinite(value)) seek(value);
  $('frameNo').value=position();
};
$('frameNo').onkeydown=e=>{if (e.key==='Enter') e.target.blur();};
$('play').onclick=()=>{
  if (mode==='source' || mode==='pattern') setMode('print');
  if (plotClock?head.t>=plotClock.duration:position()===extent()) seek(0);
  setPlaying(!playing);
};
window.addEventListener('dragover',e=>{
  if (!e.dataTransfer.types.includes('Files')) return;
  e.preventDefault();
  e.dataTransfer.dropEffect='copy';
  $('drop').textContent=running?'Pause before loading a file':'Drop an image or Dotpress SVG';
  $('drop').hidden=false;
});
window.addEventListener('dragleave',e=>{if (!e.relatedTarget) $('drop').hidden=true;});
window.addEventListener('drop',e=>{
  e.preventDefault();
  $('drop').hidden=true;
  if (document.querySelector('dialog[open]')) return;
  const file=e.dataTransfer.files[0];
  if (!file) return;
  if (running) {notice('Pause before loading an image or SVG.');return;}
  if (mode==='plot') setMode('print');
  if (/\.svg$/i.test(file.name) || file.type==='image/svg+xml') loadSvg(file);
  else if (/^image[/]/.test(file.type) || /\.(png|webp|jpe?g|avif|bmp|gif)$/i.test(file.name)) loadImage(file);
  else notice('Drop an image or a Dotpress SVG.');
});
document.addEventListener('keydown',e=>{
  if (document.querySelector('dialog[open]')) return;
  if (e.key==='Escape') document.body.classList.remove('menu');
  if (e.code!=='Space' || e.repeat || e.target.closest('input,button,select') || !loaded) return;
  e.preventDefault();
  if (mode==='pattern') return;
  if (!running && extent()) $('play').click(); else toggleRun();
});
new ResizeObserver(layout).observe($('viewport'));
setupNumbers();
paperPresets();
loadPreferences();
poolLayout();
stats();
layout();
loadImage(null,true);
requestAnimationFrame(frame);
