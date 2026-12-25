import {box,clamp,inkName,mm,padded} from './page.mjs';

export const commonMachine={lift:14,travelFeed:12000,plunge:1200,retract:12000,
  blockHeight:10,sweep:false,sweepRows:5,sweepFeed:1200,sweepHeight:14,dryTime:0,fan:'off',dwellUnit:'s',origin:'bottom',park:true,parkX:0,parkY:0,parkZ:14};
export const numericFields=profile=>Object.keys(profile).filter(k=>typeof profile[k]==='number');
// Every editable Z is relative to the print surface. Only convert at
// the boundary to the controller, motion preview and geometry exports.
export const workZ=(m,surfaceZ)=>mm(surfaceZ-m.blockHeight);
export const travelHeight=m=>workZ(m,m.lift);
export const paperHeight=m=>workZ(m,0);
export const sweepZ=m=>workZ(m,m.sweepHeight);
export const parkHeight=m=>workZ(m,m.parkZ);
export const sweeps=m=>m.sweep && m.fan!=='off' && m.dryTime>0;
export function checkMachine(m,system) {
  const numericSettings=numericFields({...commonMachine,...system.machineSettings});
  if (numericSettings.some(k=>!Number.isFinite(m[k]) || Math.abs(m[k])>1e6)) return 'Use finite values within ±1,000,000.';
  if (!['top','bottom'].includes(m.origin) || !['s','ms'].includes(m.dwellUnit) || typeof m.park!=='boolean') return 'Invalid origin, dwell or parking mode.';
  if (Math.min(m.travelFeed,m.plunge,m.retract,m.lift)<0.001) return 'Lift and all feed rates must be positive.';
  const issue=system.checkMachine(m);
  if (issue) return issue;
  if (m.dryTime<0 || m.dryTime>86400 || !['off','M7','M8'].includes(m.fan)) return 'Check the fan and wait time (0–86400 s).';
  if (m.fan!=='off' && m.dwellUnit!=='s') return 'Use seconds for the Onefinity Buildbotics fan profile.';
  if (m.blockHeight<0 || travelHeight(m)<=paperHeight(m)) return 'Use a nonnegative zero height and raise travel Z above the paper.';
  if (typeof m.sweep!=='boolean' || !Number.isInteger(m.sweepRows) || m.sweepRows<1 || m.sweepRows>100 || m.sweepFeed<0.001 || m.sweepHeight<0.001) return 'Use 1–100 sweep rows and positive feed and clearance.';
  if (sweeps(m) && sweepZ(m)<travelHeight(m)) return 'Sweep clearance must be at least '+mm(travelHeight(m)+m.blockHeight)+' mm above paper.';
  if (m.park && m.parkZ<m.lift) return 'Park height must be at least as high as lift. Raise park Z or turn parking off.';
}

// Keep the generator's order intact. Only copies enter machine coordinates.
export function planPlot(marks,{layers,page,machine,system}) {
  const prepared=system.preparePlot(marks,page,machine);
  const grouped=new Map(layers.map(l=>[l.id,[]]));
  marks.forEach((mark,order)=>grouped.get(mark.ink).push({...mark,order}));
  const jobs=[];
  let offset=0;
  for (const l of layers.slice().reverse()) {
    const group=grouped.get(l.id);
    if (!group.length) continue;
    const number=padded(jobs.length+1);
    const file=number+'-'+inkName(l).toLowerCase().replace('#','ink-')+'.gcode';
    const routed=prepared.arrange(group).map(mark=>{
      const {x,y}=mark, gy=controllerY(y,page,machine);
      return {...mark,artX:x,artY:y,first:offset,x:mm(x),y:machine.origin==='bottom'?page.h-gy:gy,
        gy,z:prepared.depth(mark),number};
    });
    jobs.push({l,number,file,marks:routed});
    offset+=routed.length;
  }
  return {jobs,...prepared.settings};
}

export const controllerY=(y,page,machine)=>mm(machine.origin==='bottom'?page.h-y:y);

// All motion consumers use the same absolute machine coordinates, feeds
// and ink transitions. Each system identifies the move that completes a mark.
// Row centers cover the printable rectangle. The first row starts on
// the right, near the preceding overlay's last column. The fan brackets
// one complete raster, with any remaining drying time spent stationary.
function* fanSweep(prev,overlay,page,machine) {
  const m=machine, b=box(page), z=sweepZ(m), base=travelHeight(m);
  if (z>base) yield {kind:'Raise for fan',z,feed:m.retract};
  let x=prev.x,y=prev.gy,elapsed=0;
  const rows=m.sweepRows, legs=[];
  for (let i=0;i<rows;i++) {
    const v=b.y+(i+0.5)*b.h/rows;
    const gy=mm(m.origin==='bottom'?page.h-v:v);
    for (const right of [i%2===0,i%2!==0]) {
      const nx=mm(right?b.x+b.w:b.x);
      const distance=Math.hypot(nx-x,gy-y);
      if (!distance) continue;
      elapsed+=60*distance/m.sweepFeed;
      x=nx;y=gy;
      legs.push({kind:'Fan sweep',x,y,z,feed:m.sweepFeed});
    }
  }
  const rest=mm(Math.max(0,m.dryTime-elapsed));
  if (rest) legs.push({kind:'Drying',wait:rest*1000});
  for (let i=0;i<legs.length;i++) yield {...legs[i],overlay,fan:m.fan,continueFan:i>0,keepFan:i<legs.length-1};
  if (z>base) yield {kind:'Return to travel',z:base,feed:m.plunge};
}
export function* commands(job,{page,machine,system}) {
  const m=machine, z=travelHeight(m);
  yield {kind:'Set height',z,feed:m.retract};
  let overlay=0,prev;
  for (const d of job.marks) {
    if ((d.pass??0)!==overlay) {
      overlay=d.pass;
      if (sweeps(m)) yield* fanSweep(prev,overlay,page,machine);
      else if (m.dryTime) yield {kind:'Drying',wait:m.dryTime*1000,fan:m.fan,overlay};
    }
    yield {kind:'Travel',overlay,x:d.x,y:d.gy,z,feed:m.travelFeed};
    prev=d;
    for (const move of system.draw(d,m,page)) {
      if (move.x!==undefined) prev={x:move.x,gy:move.y};
      yield move;
    }
    yield {kind:'Lift',z,feed:m.retract};
  }
  if (m.park) {
    yield {kind:'Raise to park',z:parkHeight(m),feed:m.retract};
    yield {kind:'Park',x:m.parkX,y:m.parkY,feed:m.travelFeed};
  }
}
export function gcode(job,context) {
  const {machine,page}=context;
  const m=machine;
  const out=['; Dotpress '+job.number+' '+inkName(job.l)+' '+job.l.color,
    '; Page '+page.w+' x '+page.h+' mm, '+(m.origin==='bottom'?'lower-left':'upper-left')+' XY origin',
    '; Paper Z '+paperHeight(m)+' mm. Confirm work zero, Z travel and ink before running','G21','G90','G94'];
  let pass=-1;
  for (const c of commands(job,context)) {
    if (c.kind==='Travel' && pass!==c.overlay) {
      pass=c.overlay;
      out.push('; Overlay '+(pass+1)+' left to right');
    }
    const fan=c.fan && c.fan!=='off';
    if (fan && !c.continueFan) out.push(c.fan);
    if (c.wait) out.push('G4 P'+(m.dwellUnit==='s' ? Number((c.wait/1000).toFixed(6)) : c.wait));
    else out.push('G01'+(c.x===undefined?'':' X'+c.x+' Y'+c.y)+(c.z===undefined?'':' Z'+c.z)+' F'+c.feed);
    if (fan && !c.keepFan) out.push(c.fan+'.1');
  }
  out.push('');
  return out.join('\n');
}

// === Motion timeline ====================================================

// The simulation starts at work XYZ zero before the initial Z move. The
// next file starts where the previous one ended. No acceleration model.
export function motionRoute(jobs,context) {
  const moves=[{x:0,y:0,z:0,t:0,completed:0}], contacts=[0], starts=new Map();
  let t=0,completed=0,overlay=0;
  for (const job of jobs) {
    starts.set(job,moves.length);
    overlay=0;
    for (const c of commands(job,context)) {
      const a=moves[moves.length-1];
      const x=c.x??a.x,y=c.y??a.y,z=c.z??a.z;
      const duration=c.wait ? c.wait/1000 : 60*Math.hypot(x-a.x,y-a.y,z-a.z)/c.feed;
      t+=duration;
      if (c.complete) contacts[++completed]=t;
      if (c.kind==='Travel') overlay=c.overlay;
      if (duration) moves.push({x,y,z,t,completed,job,kind:c.kind,feed:c.feed,fan:c.fan,overlay});
    }
  }
  return {moves,contacts,starts,duration:t};
}
export function poseAt(path,t) {
  const moves=path.moves;
  let low=0, high=moves.length-1;
  while (low+1<high) {
    const mid=Math.floor((low+high)/2);
    if (moves[mid].t<=t) low=mid;
    else high=mid;
  }
  const a=moves[low],b=moves[high],f=clamp((t-a.t)/(b.t-a.t),0,1);
  const done=t>=path.duration;
  return {x:a.x+(b.x-a.x)*f,y:a.y+(b.y-a.y)*f,z:a.z+(b.z-a.z)*f,
    kind:done?'Complete':b.kind,remaining:b.t-t,fan:b.fan,overlay:b.overlay,feed:done?0:b.feed,job:b.job,completed:done?b.completed:a.completed,index:high,t};
}
