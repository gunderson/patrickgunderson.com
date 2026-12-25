// Chronological marks and physical plot order are independent. Only a
// confirmed branch discards the future. A playhead selection is a copy.
function reindex(marks) {
  let previous=0,step=0,index=0;
  const ends=[];
  for (const mark of marks) {
    if (mark.step!==previous) {previous=mark.step; step++;}
    mark.step=step;
    ends[step-1]=++index;
  }
  return ends;
}

export class DrawingHistory {
  constructor(marks=[],iterations=0) {
    this.marks=marks;
    this.ends=reindex(marks);
    this.cursor=marks.length;
    this.iterations=iterations;
  }
  get wins() {return this.ends.length;}
  get step() {return this.marks[this.cursor-1]?.step??0;}
  get attempts() {
    return this.cursor===this.marks.length?this.iterations:this.marks[this.cursor-1]?.attempt??0;
  }
  get time() {return this.marks[this.cursor-1]?.ms??0;}
  prefix() {return this.marks.slice(0,this.cursor);}
  append(batch,ms) {
    if (this.cursor!==this.marks.length) throw new Error('Branch before appending to an earlier generation');
    for (const mark of batch) {
      mark.step=this.wins+1;
      mark.attempt=this.iterations;
      mark.ms=ms;
      this.marks.push(mark);
    }
    this.cursor=this.marks.length;
    this.ends.push(this.cursor);
  }
  branch() {
    this.iterations=this.attempts;
    this.ends.length=this.step;
    this.marks.length=this.cursor;
  }
  seek(step,surface) {
    const to=step?this.ends[step-1]:0;
    if (to<this.cursor) {surface.clear();this.cursor=0;}
    while (this.cursor<to) surface.stamp(this.marks[this.cursor++]);
    surface.composite();
    surface.paint();
  }
  // Playback time is active generation time, excluding pauses.
  advanceTo(ms) {
    let lo=this.step,hi=this.wins;
    while (lo<hi) {
      const mid=Math.ceil((lo+hi)/2);
      if (this.marks[this.ends[mid-1]-1].ms<=ms) lo=mid;
      else hi=mid-1;
    }
    return lo;
  }
}

// Trim a physical route without re-optimizing it. Rebuild the acceptance
// order on copies for SVG and generation-order movies.
export function selectPlot(selected,plan,limit=null) {
  if (limit===null) return {selected,snapshot:plan};
  const jobs=[],orders=new Set();
  for (const job of plan.jobs) {
    if (!limit) break;
    const marks=job.marks.slice(0,limit);
    jobs.push({...job,marks});
    limit-=marks.length;
    for (const mark of marks) orders.add(mark.order);
  }
  selected=selected.filter((_,i)=>orders.has(i)).map(mark=>({...mark}));
  reindex(selected);
  return {selected,snapshot:{...plan,jobs}};
}
