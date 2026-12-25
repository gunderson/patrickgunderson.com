import test from 'node:test';
import assert from 'node:assert/strict';
import {chances,Competition} from '../public/dotpress/core/generation.mjs';
import {DrawingHistory,selectPlot} from '../public/dotpress/core/history.mjs';
import {PigmentSurface} from '../public/dotpress/core/pigment.mjs';
import {commonMachine,checkMachine,controllerY,gcode,motionRoute,planPlot,poseAt,workZ} from '../public/dotpress/core/plotter.mjs';
import * as pen from '../public/dotpress/systems/pen.mjs';
import * as dots from '../public/dotpress/systems/dots.mjs';

const page={w:40,h:32,left:2,right:2,top:2,bottom:2,minR:1,maxR:3,resolution:40,batch:2,candidates:3};
const black={id:1,color:'#000000',density:.4};
const cyan={id:2,color:'#00ffff',density:.3};
const layers=[black,cyan];
const machine={...commonMachine,...dots.machineSettings};
const context={page,layers,machine,system:dots};

function surface(coverage=dots.coverage) {
  const ctx={
    createImageData:(w,h)=>({data:new Uint8ClampedArray(w*h*4)}),
    putImageData(){}
  };
  return new PigmentSurface({getContext:()=>ctx},{
    page,layers,paper:'#ffffff',coverage,target:new Uint8ClampedArray(page.w*page.h*4)
  });
}

test('Ink percentages sum to 100% and zero density excludes an ink',()=>{
  const inks=[black,cyan,{...black,density:0}];
  assert.deepEqual(chances(inks,1,333),[667,333,0]);
  assert.equal(chances(inks).reduce((a,b)=>a+b),1000);
});

test('Scoring does not paint candidates, committing and replaying yield identical pixels',()=>{
  const screen=surface(),history=new DrawingHistory();
  const blank=screen.image.data.slice(),initial=screen.error;
  let seed=1234;
  const random=()=> (seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296;
  const trial=new Competition(page,layers,dots.propose,true,random);
  for (let i=1;i<=page.candidates;i++) {
    assert.equal(trial.evaluate(screen,0,3),i===page.candidates);
    assert.deepEqual(screen.image.data,blank);
    assert.equal(screen.error,initial);
  }
  history.iterations++;
  trial.commit(screen,history,20);
  assert.equal(history.cursor,page.batch);
  assert.equal(history.wins,1);
  assert.equal(screen.error,initial+trial.delta);
  assert.ok(screen.error<initial);
  const pixels=screen.image.data.slice();
  history.seek(0,screen);
  assert.deepEqual(screen.image.data,blank);
  history.seek(1,screen);
  assert.deepEqual(screen.image.data,pixels);
  screen.recolor({layers:[{...black,density:0},{...cyan,density:0}],paper:'#ffffff',target:screen.target},false);
  assert.deepEqual(screen.image.data,blank);
});

test('Playhead, physical route and branching preserve distinct orders',()=>{
  const history=new DrawingHistory(),art=surface();
  for (let i=1;i<=3;i++) {
    history.iterations=i*2;
    history.append([{ink:1,x:5*i,y:5,r:1},{ink:2,x:5*i,y:12,r:1}],10*i);
  }
  history.seek(0,art);
  assert.equal(history.advanceTo(19),1);
  history.seek(2,art);
  assert.equal(history.attempts,4);
  const marks=history.prefix(),plan=planPlot(marks,context);
  assert.deepEqual(plan.jobs.map(j=>j.l.id),[2,1]);
  assert.equal(selectPlot(marks,plan).selected.length,4);
  const clip=selectPlot(marks,plan,1);
  assert.equal(clip.snapshot.jobs.length,1);
  assert.equal(clip.selected.length,1);
  assert.equal(clip.selected[0].ink,2);
  assert.equal(clip.selected[0].step,1);
  assert.equal(history.marks.length,6);
  assert.ok(history.marks.every(mark=>!('order' in mark)));
  assert.throws(()=>history.append([{}],40),/Branch/);
  history.branch();
  assert.deepEqual(history.ends,[2,4]);
  assert.equal(history.iterations,4);
  assert.equal(history.time,20);
});

test('Dauber commands keep the original origin, radius calibration, drying and parking',()=>{
  const config={...context,machine:{...machine,dwell:125,dryTime:5,fan:'M7'}};
  assert.equal(checkMachine(config.machine,dots),undefined);
  assert.ok(checkMachine({...machine,zLarge:machine.lift},dots));
  const {jobs}=planPlot([{ink:1,x:4,y:6,r:1},{ink:1,x:4,y:7,r:3}],config);
  assert.equal(jobs[0].file,'01-black.gcode');
  assert.equal(gcode(jobs[0],config),[
    '; Dotpress 01 Black #000000','; Page 40 x 32 mm, lower-left XY origin',
    '; Paper Z -10 mm. Confirm work zero, Z travel and ink before running',
    'G21','G90','G94','G01 Z4 F12000','; Overlay 1 left to right',
    'G01 X4 Y26 Z4 F12000','G01 Z-10 F1200','G4 P0.125','G01 Z4 F12000',
    'M7','G4 P5','M7.1','; Overlay 2 left to right',
    'G01 X4 Y25 Z4 F12000','G01 Z-13 F1200','G4 P0.125','G01 Z4 F12000',
    'G01 Z4 F12000','G01 X0 Y0 F12000',''
  ].join('\n'));
  const path=motionRoute(jobs,config);
  assert.deepEqual(path.moves.filter(m=>m.kind==='Plunge').map(m=>m.t),path.contacts.slice(1));
  assert.equal(poseAt(path,path.duration).completed,2);
});

// A minimal horizontal pen fixture exercises non-circular coverage and XY
// contact moves. This is a contract test, not a calibrated machine profile.
test('A line finishes at its endpoint and shares the ink, motion and G-code pipeline',()=>{
  const pen={
    machineSettings:{drawFeed:300},
    checkMachine:m=>m.drawFeed>0?undefined:'Invalid drawing feed',
    propose:(page,ink)=>({ink:ink.id,x:4,y:5,endX:14}),
    coverage(surface,mark,dest,variant) {
      for (let x=mark.x;x<mark.endX;x++) surface.cover(dest,mark.y*surface.w+x,1,variant);
    },
    preparePlot:(marks,page,m)=>({arrange:group=>group,depth:()=>workZ(m,0)}),
    *draw(mark,m,page) {
      yield {kind:'Plunge',z:mark.z,feed:m.plunge};
      yield {kind:'Draw',x:mark.endX,y:controllerY(mark.y,page,m),feed:m.drawFeed,complete:true};
    }
  };
  const config={page:{...page,batch:1,candidates:1},layers:[black],system:pen,machine:{...commonMachine,...pen.machineSettings}};
  const history=new DrawingHistory(),art=surface(pen.coverage);
  const trial=new Competition(config.page,config.layers,pen.propose,false);
  assert.ok(trial.evaluate(art));
  history.iterations++;
  trial.commit(art,history,10);
  assert.ok(art.image.data[(5*page.w+8)*4]<255);
  assert.equal(art.image.data[(6*page.w+8)*4],255);
  assert.equal(checkMachine(config.machine,pen),undefined);
  const {jobs}=planPlot(history.prefix(),config);
  const path=motionRoute(jobs,config);
  const plunge=path.moves.find(m=>m.kind==='Plunge');
  assert.equal(plunge.completed,0);
  assert.ok(Math.abs(path.contacts[1]-plunge.t-2)<1e-10);
  assert.ok(Math.abs(poseAt(path,plunge.t+1).x-9)<1e-10);
  assert.equal(poseAt(path,path.contacts[1]).completed,1);
  assert.match(gcode(jobs[0],config),/G01 Z-10 F1200\nG01 X14 Y27 F300\nG01 Z4 F12000/);
});


test('Pen coverage follows paper coordinates on a rectangular canvas, including temporary strokes',()=>{
  const s=surface(pen.coverage);
  const line={ink:black.id,x:28.5,y:6.5,u:37.5,v:6.5,width:1,pressure:0};
  const at=(x,y)=>(y*page.w+x)*4;
  const preview=s.preview({...line,u:32.5}).data;
  assert.ok(preview[at(31,6)]<255);
  assert.equal(preview[at(36,6)],255);
  assert.equal(s.image.data[at(31,6)],255);
  s.stamp(line);s.stamp({...line,u:28.5,v:27.5});s.composite();
  assert.ok(s.image.data[at(28,26)]<255);
  assert.ok(s.image.data[at(36,6)]<255);
  assert.equal(s.image.data[at(6,28)],255);
  assert.equal(s.image.data[at(31,7)],255);
});

test('Grid applies to pen starts only, lengths and headings stay in bounds',()=>{
  let seed=13;
  const random=()=> (seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296;
  for (const config of [{},{tip:'flex',grid:2},{tip:'chisel',directions:0,custom:'25, 155',rotation:5,min:9,max:9,match:true}]) {
    const p={...page,pen:{...pen.defaults,...config}};
    assert.equal(pen.checkPage(p),undefined);
    const pitch=p.pen.match?p.pen.width:p.pen.grid;
    for (let i=0;i<300;i++) {
      const {x,y,u,v,width}=pen.propose(p,cyan,random);
      const a=Math.atan2(v-y,u-x),length=Math.hypot(v-y,u-x);
      assert.ok(pen.angles(p.pen).some(d=>Math.cos(a-(p.pen.rotation+d)*Math.PI/180)>1-1e-9));
      assert.ok(length>=p.pen.min-1e-8 && length<=p.pen.max+1e-8);
      assert.ok(Math.min(x,u)>=p.left+width/2-1e-8 && Math.max(x,u)<=p.w-p.right-width/2+1e-8);
      assert.ok(Math.min(y,v)>=p.top+width/2-1e-8 && Math.max(y,v)<=p.h-p.bottom-width/2+1e-8);
      if (pitch) for (const n of [(x-p.left)/pitch,(y-p.top)/pitch]) assert.ok(Math.abs(n-Math.round(n))<1e-8);
    }
  }
  for (const invalid of [{min:26,max:8},{directions:0,custom:'bad'},{grid:100},{width:0}])
    assert.ok(pen.checkPage({...page,pen:{...pen.defaults,...invalid}}));
});

test('Pen commands preserve direction, pressure Z, drawing feed and endpoint under both origins',()=>{
  for (const origin of ['top','bottom']) {
    const profile={...commonMachine,...pen.machineSettings,penZ:-.1,flexZ:-.5,drawFeed:750,origin};
    const settings={page:{...page,pen:{...pen.defaults,tip:'flex'}},machine:profile,layers,system:pen};
    const mark={ink:1,x:22,y:5,u:12,v:15,width:1.2,pressure:.75};
    const {jobs}=planPlot([mark],settings),output=gcode(jobs[0],settings);
    assert.ok(output.includes('G01 X22 Y'+(origin==='top'?5:27)+' Z4 F12000\nG01 Z-10.4 F1200\nG01 X12 Y'+(origin==='top'?15:17)+' F750\nG01 Z4 F12000'));
    const path=motionRoute(jobs,settings);
    assert.equal(path.contacts[1],path.moves.find(move=>move.kind==='Draw').t);
    assert.equal(poseAt(path,path.contacts[1]-.001).completed,0);
    assert.equal(poseAt(path,path.contacts[1]).completed,1);
    assert.ok(checkMachine({...profile,drawFeed:0},pen));
    assert.ok(checkMachine({...profile,flexZ:1},pen));
  }
});

test('Pen calibration preserves direction, overlapping marks and order',()=>{
  const config={page:{...page,calibration:true},machine:{...commonMachine,...pen.machineSettings},system:pen,layers};
  const line={ink:1,x:32,y:4,u:8,v:5,width:.5,pressure:0};
  const marks=[line,line,{...line,x:3,u:8}];
  const {jobs}=planPlot(marks,config);
  assert.deepEqual(jobs[0].marks.map(m=>m.order),[0,1,2]);
  assert.deepEqual(jobs[0].marks.map(m=>m.x),[32,32,3]);
  assert.equal(motionRoute(jobs,config).contacts.length,4);
});

test('Ballpoint, fixed chisel and flex nib have distinct directional widths',()=>{
  const p={...pen.defaults,width:1,angle:0};
  assert.equal(pen.widthAt(p,Math.PI/2,1),1);
  p.tip='chisel';
  assert.equal(pen.widthAt(p,0,0),.2);
  assert.equal(pen.widthAt(p,Math.PI/2,0),1);
  p.tip='flex';
  assert.equal(pen.widthAt(p,0,1),1);
  assert.equal(pen.widthAt(p,Math.PI/2,.5),2.5);
});
