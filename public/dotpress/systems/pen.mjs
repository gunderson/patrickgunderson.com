import {box,clamp,mm} from '../core/page.mjs';
import {controllerY,workZ} from '../core/plotter.mjs';

export const defaults={tip:'ball',width:0.4,angle:30,pressure:75,min:5,max:20,
  directions:8,custom:'0, 45, 90, 135',rotation:0,grid:0,match:false};
export const machineSettings={dwell:0,penZ:0,flexZ:0,drawFeed:1200};
export function checkMachine(m) {
  if (m.dwell<0) return 'Use a nonnegative end dwell.';
  if (m.drawFeed<0.001) return 'Use a positive pen drawing feed.';
  if (Math.max(m.penZ,m.flexZ)>=m.lift) return 'Set lift above both pen contact heights.';
  if (m.flexZ>m.penZ) return 'Full pressure Z must be at or below contact Z.';
}

const rad=Math.PI/180;
export function angles(p) {
  return p.directions?Array.from({length:p.directions},(_,i)=>360*i/p.directions):
    p.custom.trim().split(/[,\s]+/).filter(Boolean).map(Number);
}
export function widthAt(p,a,pressure) {
  const across=Math.abs(Math.sin(a-p.angle*rad));
  if (p.tip==='chisel') return p.width*(0.2+0.8*across);
  if (p.tip==='flex') return p.width*(1+3*pressure*across);
  return p.width;
}
export function checkPage(page) {
  const p=page.pen,b=box(page);
  if (!p || !['ball','chisel','flex'].includes(p.tip) || ![0,3,4,6,8,12,16].includes(p.directions) ||
      typeof p.match!=='boolean' || typeof p.custom!=='string' || p.custom.length>512 ||
      ![p.width,p.angle,p.pressure,p.min,p.max,p.rotation,p.grid].every(Number.isFinite)) return 'Check pen settings.';
  const list=angles(p);
  if (!list.length || list.length>64 || list.some(a=>!Number.isFinite(a)||Math.abs(a)>360)) return 'Enter up to 64 angles between −360° and 360°.';
  if (p.width<0.05 || p.width>5 || p.pressure<0 || p.pressure>100 || Math.max(Math.abs(p.angle),Math.abs(p.rotation))>360)
    return 'Use a 0.05–5 mm nib, 0–100% pressure and angles within ±360°.';
  if (p.min<0.1 || p.max<p.min) return 'Set lengths of at least 0.1 mm with max ≥ min.';
  if (p.grid<0 || (p.grid>0 && p.grid<0.01)) return 'Use zero or a grid of at least 0.01 mm.';
  const pitch=p.match?p.width:p.grid;
  // Reserve room for a complete stroke even at peak pressure. A snapped
  // start must exist for each heading. Endpoints never snap or get clipped.
  for (const heading of list) {
    const a=(heading+p.rotation)*rad, width=widthAt(p,a,p.pressure/100);
    for (const [size,delta] of [[b.w,p.max*Math.cos(a)],[b.h,p.max*Math.sin(a)]]) {
      const lo=width/2-Math.min(delta,0),hi=size-width/2-Math.max(delta,0);
      if (lo>hi+1e-9) return 'Reduce maximum length or increase the printable area.';
      if (pitch && Math.ceil(lo/pitch)>Math.floor(hi/pitch)) return 'Reduce grid spacing or maximum length to fit every direction.';
    }
  }
}

const headings=new WeakMap();
export function propose(page,ink,random) {
  const p=page.pen,b=box(page),pitch=p.match?p.width:p.grid;
  if (!headings.has(p)) headings.set(p,angles(p).map(d=>(d+p.rotation)*rad));
  const list=headings.get(p),a=list[Math.floor(random()*list.length)];
  const distance=p.min+random()*(p.max-p.min);
  const dx=distance*Math.cos(a),dy=distance*Math.sin(a);
  const pressure=p.tip==='flex'?random()*p.pressure/100:0;
  const width=widthAt(p,a,pressure);
  function origin(size,delta) {
    const lo=width/2-Math.min(delta,0),hi=size-width/2-Math.max(delta,0);
    if (!pitch) return lo+random()*(hi-lo);
    const first=Math.ceil(lo/pitch),last=Math.floor(hi/pitch);
    return (first+Math.floor(random()*(last-first+1)))*pitch;
  }
  const x=b.x+origin(b.w,dx),y=b.y+origin(b.h,dy);
  return {ink:ink.id,x,y,u:x+dx,v:y+dy,width,pressure};
}

// Scan across the short axis of the stroke. Each pixel is visited once
// so long diagonals cost roughly the same as a horizontal line.
export function coverage(s,d,dest,variant) {
  const x=(d.artX??d.x)*s.sx,y=(d.artY??d.y)*s.sy,u=d.u*s.sx,v=d.v*s.sy;
  const steep=Math.abs(v-y)>Math.abs(u-x);
  const a=steep?y:x,b=steep?x:y,c=steep?v:u,e=steep?u:v;
  const da=c-a,db=e-b,len2=da*da+db*db;
  if (!len2) return;
  const r=d.width*(s.sx+s.sy)*0.25,outer=r+0.5,reach=outer*Math.sqrt(len2)/Math.abs(da);
  const first=Math.max(0,Math.floor(Math.min(a,c)-outer));
  const last=Math.min(steep?s.h:s.w,Math.ceil(Math.max(a,c)+outer));
  for (let i=first;i<last;i++) {
    const di=i+0.5-a,center=b+di*db/da;
    const start=Math.max(0,Math.floor(center-reach)),end=Math.min(steep?s.w:s.h,Math.ceil(center+reach));
    for (let j=start;j<end;j++) {
      const dj=j+0.5-b,t=clamp((di*da+dj*db)/len2,0,1);
      const distance=Math.sqrt((di-t*da)**2+(dj-t*db)**2);
      // Difference of the two filtered edges conserves subpixel nib widths.
      const fraction=clamp(outer-distance,0,1)-clamp(0.5-r-distance,0,1);
      if (fraction>0) s.cover(dest,steep?i*s.w+j:j*s.w+i,fraction,variant);
    }
  }
}
export function bounds(s,d) {
  const pad=d.width*(s.sx+s.sy)/4+1;
  const left=Math.max(0,Math.floor(Math.min(d.x,d.u)*s.sx-pad));
  const top=Math.max(0,Math.floor(Math.min(d.y,d.v)*s.sy-pad));
  return [left,top,Math.min(s.w,Math.ceil(Math.max(d.x,d.u)*s.sx+pad))-left,
    Math.min(s.h,Math.ceil(Math.max(d.y,d.v)*s.sy+pad))-top];
}
export function highlight(ctx,d,page,won) {
  const sx=ctx.canvas.width/page.w,sy=ctx.canvas.height/page.h;
  ctx.beginPath();ctx.moveTo(d.x*sx,d.y*sy);ctx.lineTo(d.u*sx,d.v*sy);
  ctx.strokeStyle='#111b';ctx.lineWidth=4;ctx.stroke();
  ctx.strokeStyle=won?'#d1f777':'#fff';ctx.lineWidth=won?2.5:1.6;ctx.stroke();
}

// Snake through bands of starting points without reversing any stroke.
// Calibration intentionally keeps the prescribed direction and pass order.
export function preparePlot(marks,page,machine) {
  return {
    arrange(group) {
      if (page.calibration) return group;
      const bands=clamp(Math.round(Math.sqrt(group.length*page.w/page.h)),1,128);
      const band=d=>Math.floor(d.x/page.w*bands);
      return group.sort((a,b)=>band(a)-band(b) || (band(a)%2?b.y-a.y:a.y-b.y));
    },
    depth:d=>workZ(machine,machine.penZ+(machine.flexZ-machine.penZ)*d.pressure)
  };
}
export function* draw(d,m,page) {
  yield {kind:'Plunge',z:d.z,feed:m.plunge};
  yield {kind:'Draw',x:mm(d.u),y:controllerY(d.v,page,m),feed:m.drawFeed,complete:true};
  if (m.dwell) yield {kind:'Dwell',wait:m.dwell};
}
export function writeLayer(parts,marks,ink) {
  marks.forEach((d,i)=>{
    if (d.ink!==ink.id) return;
    const density=d.density??ink.density;
    parts.push('  <line x1="'+d.x+'" y1="'+d.y+'" x2="'+d.u+'" y2="'+d.v+'" stroke="'+ink.color+
      '" stroke-width="'+d.width+'" stroke-linecap="round" stroke-opacity="'+density+'" data-pressure="'+d.pressure+
      '" data-order="'+i+'" data-step="'+d.step+'" data-attempt="'+d.attempt+'" data-ms="'+d.ms+'"/>\n');
  });
}
export function readMarks(root,settings,iterations,fail) {
  const b=box(settings.p),inks=new Map(settings.inks.map(l=>[l.id,l.density]));
  const lines=root.getElementsByTagName('line'),marks=new Array(lines.length);
  if (root.getElementsByTagName('circle').length) fail();
  for (const el of lines) {
    const n=k=>el.hasAttribute(k)?Number(el.getAttribute(k)):NaN;
    const ink=Number(el.parentElement.id.replace(/^ink-/,'')),order=n('data-order');
    const x=n('x1'),y=n('y1'),u=n('x2'),v=n('y2'),width=n('stroke-width'),pressure=n('data-pressure');
    const density=n('stroke-opacity'),step=n('data-step'),attempt=n('data-attempt'),ms=n('data-ms');
    if (!inks.has(ink)||!Number.isInteger(order)||order<0||order>=lines.length||marks[order]||
        ![x,y,u,v,width,pressure,density,ms].every(Number.isFinite)||ms<0||pressure<0||pressure>1||
        density<0||density>1||width<=0||width>20||Math.hypot(u-x,v-y)<0.099999||
        Math.min(x,u)<b.x+width/2-1e-7||Math.max(x,u)>b.x+b.w-width/2+1e-7||
        Math.min(y,v)<b.y+width/2-1e-7||Math.max(y,v)>b.y+b.h-width/2+1e-7||
        !Number.isInteger(step)||step<1||!Number.isSafeInteger(attempt)||attempt<step||attempt>iterations) fail();
    marks[order]={ink,x,y,u,v,width,pressure,step,attempt,ms};
    if (density!==inks.get(ink)) marks[order].density=density;
  }
  return marks;
}
