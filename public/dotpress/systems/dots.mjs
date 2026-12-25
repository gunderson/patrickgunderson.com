import {box,clamp,mm} from '../core/page.mjs';
import {workZ} from '../core/plotter.mjs';

export const machineSettings={zSmall:0,zLarge:-3,dwell:0,columns:0,spacing:1.1};
export function checkMachine(m) {
  if (m.dwell<0 || m.spacing<0 || !Number.isInteger(m.columns) || m.columns<0 || m.columns>2048) return 'Use nonnegative dwell and spacing and 0–2048 columns.';
  if (Math.max(m.zSmall,m.zLarge)>=m.lift) return 'Set lift above both dot heights.';
}

// Artwork coordinates stay in mm. Plot-order marks keep their original
// artwork positions even when controller coordinates are rounded.
export function propose(page,ink,random) {
  const b=box(page),r=page.minR+random()*(page.maxR-page.minR);
  return {ink:ink.id,x:b.x+r+random()*(b.w-2*r),y:b.y+r+random()*(b.h-2*r),r};
}

export function coverage(surface,dot,dest,variant) {
  // Only machine travel is rounded to controller precision.
  const cx=(dot.artX??dot.x)*surface.sx, cy=(dot.artY??dot.y)*surface.sy, r=dot.r*(surface.sx+surface.sy)*0.5;
  const outer=r+0.5, inner=Math.max(0,r-0.5)**2, edge=outer*outer;
  const left=Math.max(0,Math.floor(cx-outer)), right=Math.min(surface.w,Math.ceil(cx+outer));
  const top=Math.max(0,Math.floor(cy-outer)), bottom=Math.min(surface.h,Math.ceil(cy+outer));
  for (let y=top;y<bottom;y++) {
    const dy2=(y+0.5-cy)**2;
    for (let x=left,p=y*surface.w+left;x<right;x++,p++) {
      const d2=dy2+(x+0.5-cx)**2;
      if (d2>=edge) continue;
      surface.cover(dest,p,d2<inner?1:Math.min(2*r,outer-Math.sqrt(d2)),variant);
    }
  }
}

// Build the plot route on copies. Use alternating columns as in the source,
// but put nearby dots on later passes even across column boundaries.
function route(dots,page,machine) {
  let largest=0;
  for (const d of dots) largest=Math.max(largest,d.r);
  const cell=Math.max(largest*2*machine.spacing,0.001);
  const bands=machine.columns || clamp(Math.round(Math.sqrt(dots.length*page.w/page.h)),1,128);
  const band=d=>Math.min(bands-1,Math.floor(d.x/page.w*bands));
  const snake=(a,b)=>band(a)-band(b) || (band(a)%2 ? b.y-a.y : a.y-b.y);
  if (!machine.spacing) return dots.slice().sort(snake);
  const grid=new Map(), passes=[];
  const stride=Math.ceil(page.w/cell)+3;
  for (const d of dots.slice().sort(snake)) {
    const x=Math.floor(d.x/cell),y=Math.floor(d.y/cell),key=y*stride+x;
    const used=new Set();
    for (let j=-1;j<=1;j++) for (let i=-1;i<=1;i++) {
      const neighbors=grid.get(key+j*stride+i);
      if (!neighbors) continue;
      for (const q of neighbors) {
        if ((d.x-q.x)**2+(d.y-q.y)**2<(machine.spacing*(d.r+q.r))**2) used.add(q.pass);
      }
    }
    let pass=0;
    while (used.has(pass)) pass++;
    const copy={...d,pass};
    if (!grid.has(key)) grid.set(key,[]);
    grid.get(key).push(copy);
    (passes[pass] ||= []).push(copy);
  }
  return passes.flat();
}

// A uniform radius scale across inks, including larger dots from old saves.
export function preparePlot(marks,page,machine) {
  let lo=page.minR,hi=page.maxR;
  for (const d of marks) {
    lo=Math.min(lo,d.r);
    hi=Math.max(hi,d.r);
  }
  return {
    settings:{lo,hi},
    arrange:group=>route(group,page,machine),
    depth:d=>workZ(machine,machine.zSmall+(machine.zLarge-machine.zSmall)*(hi>lo?(d.r-lo)/(hi-lo):0))
  };
}

// Completion is explicit. A stroke can instead complete on its final XY move.
export function* draw(mark,machine) {
  yield {kind:'Plunge',z:mark.z,feed:machine.plunge,complete:true};
  if (machine.dwell) yield {kind:'Dwell',wait:machine.dwell};
}

export function bounds(screen,dot) {
  const pad=dot.r*(screen.sx+screen.sy)/2+1;
  const x=dot.x*screen.sx,y=dot.y*screen.sy;
  const left=Math.max(0,Math.floor(x-pad)),top=Math.max(0,Math.floor(y-pad));
  return [left,top,Math.min(screen.w,Math.ceil(x+pad))-left,Math.min(screen.h,Math.ceil(y+pad))-top];
}

export function highlight(ctx,d,page,won) {
  const thumb=ctx.canvas;
  const x=d.x*thumb.width/page.w,y=d.y*thumb.height/page.h,r=Math.max(7,d.r*thumb.width/page.w+3);
  ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);
  ctx.strokeStyle='#111b';ctx.lineWidth=4;ctx.stroke();
  ctx.strokeStyle=won?'#d1f777':'#fff';ctx.lineWidth=won?2.5:1.6;ctx.stroke();
}

export function writeLayer(parts,dots,l) {
  dots.forEach((d,i)=>{
    if (d.ink===l.id) parts.push('  <circle cx="'+d.x+'" cy="'+d.y+'" r="'+d.r+'" data-density="'+(d.density??l.density)+'" fill-opacity="'+(d.density??l.density)+'" data-order="'+i+'" data-step="'+d.step+'" data-attempt="'+d.attempt+'" data-ms="'+d.ms+'"/>\n');
  });
}

export function readMarks(root,settings,iterations,fail) {
  const ids=new Map(settings.inks.map(l=>[l.id,l.density])), b=box(settings.p);
  const circles=root.getElementsByTagName('circle');
  const dots=new Array(circles.length);
  for (const node of circles) {
    const l=node.parentElement;
    const number=k=>node.hasAttribute(k) ? Number(node.getAttribute(k)) : NaN;
    const id=Number(l.id.replace(/^ink-/,''));
    const x=number('cx'),y=number('cy'),r=number('r'),a=number(node.hasAttribute('data-density')?'data-density':'fill-opacity');
    const order=number('data-order'),step=number('data-step');
    if (!ids.has(id) || !Number.isInteger(order) || order<0 || order>=dots.length || dots[order] ||
        !Number.isInteger(step) || step<1 || ![x,y,r,a].every(Number.isFinite) || r<=0 || a<0 || a>1 ||
        x-r<b.x-1e-7 || x+r>b.x+b.w+1e-7 || y-r<b.y-1e-7 || y+r>b.y+b.h+1e-7) fail();
    const attempt=node.hasAttribute('data-attempt') ? number('data-attempt') : step;
    if (!Number.isSafeInteger(attempt) || attempt<step || attempt>iterations) fail();
    const ms=node.hasAttribute('data-ms')?number('data-ms'):mm(step*1000/30);
    if (!Number.isFinite(ms) || ms<0) fail();
    dots[order]={ink:id,x,y,r,step,attempt,ms};
    if (a!==ids.get(id)) dots[order].density=a;
  }
  return dots;
}
