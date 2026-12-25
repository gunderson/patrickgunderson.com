// Allocate in tenths of a percent. Largest remainders make the displayed
// totals exact, and the picker uses those same 1,000 tickets.
export function chances(inks, fixed=-1, amount=0, basis=null) {
  const active=inks.some(l=>l.density>0);
  const ids=inks.map((_,i)=>i).filter(i=>!active || inks[i].density>0);
  const result=inks.map(()=>0);
  if (ids.length===1) {result[ids[0]]=1000;return result;}
  const rest=ids.filter(i=>i!==fixed);
  if (fixed>=0) result[fixed]=amount;
  const weights=rest.map((i,k)=>basis ? basis[i] : inks[i].chance ?? (k+1)**1.25);
  let sum=weights.reduce((a,b)=>a+b,0);
  if (!sum) {weights.fill(1);sum=rest.length;}
  let left=1000-amount;
  const fractions=rest.map((i,k)=>{
    const exact=(1000-amount)*weights[k]/sum;
    result[i]=Math.floor(exact);
    left-=result[i];
    return {i,remainder:exact-result[i]};
  });
  fractions.sort((a,b)=>b.remainder-a.remainder);
  for (let k=0;k<left;k++) result[fractions[k].i]++;
  return result;
}
// A run owns an immutable array of layers. Build its picker just once.
const pickers=new WeakMap();
function inkPicker(inks) {
  if (!pickers.has(inks)) {
    const odds=chances(inks);
    const active=inks.filter((l,i)=>l.density>0 && odds[i]);
    const tickets=[];
    inks.forEach((l,i)=>{for(let j=0;j<odds[i];j++) tickets.push(l);});
    pickers.set(inks,{active,tickets});
  }
  return pickers.get(inks);
}

// One call evaluates one candidate. The caller can yield between candidates,
// keep a partial trial on pause, or discard it when settings change.
export class Competition {
  constructor(page,layers,propose,sample,random=Math.random) {
    this.page=page;
    this.propose=propose;
    this.random=random;
    this.samples=sample?[]:null;
    this.winner=-1;
    this.left=page.candidates;
    this.delta=0;
    this.best=null;
    this.picker=inkPicker(layers);
  }
  evaluate(surface,first=0,size=0) {
    const marks=[],{page,random}=this;
    for (let i=0;i<page.batch;i++) {
      const ink=this.picker.tickets[Math.floor(random()*1000)];
      const mark=this.propose(page,ink,random);
      marks.push(mark);
      surface.stamp(mark,true);
    }
    const index=page.candidates-this.left,local=index-first;
    if (this.samples && local>=0 && local<size) this.samples[local]=marks;
    const delta=surface.composite(true);
    if (delta<this.delta) {this.delta=delta;this.best=marks;this.winner=index;}
    return --this.left===0;
  }
  commit(surface,history,ms) {
    if (!this.best) return false;
    history.append(this.best,ms);
    for (const mark of this.best) surface.stamp(mark);
    surface.composite();
    return true;
  }
}
