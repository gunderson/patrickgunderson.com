import {canvasSize,clamp,rgb} from './page.mjs';

// === Pigment optics =======================================================

// Pigment model. These dimensionless scales describe one dauber impression,
// not measured paint constants. R-infinity is always the picker color.
const optical = Object.freeze({
  scatterChroma:0.14, scatterNeutral:0.43, scatterWhite:2.15,
  absorption:2.35, blackAbsorption:1.55, response:1.45,
  dryBuildup:3
});
const linear = Float64Array.from({length:256},(_,i)=>{
  const s=i/255;
  return s<=0.04045?s/12.92:((s+0.055)/1.055)**2.4;
});
// Encode with a linear-light LUT. Resolve every 8-bit code exactly at the endpoints.
const sRGB = Uint8Array.from({length:65536},(_,i)=>{
  const y=i/65535;
  return Math.round(255*(y<=0.0031308?12.92*y:1.055*y**(1/2.4)-0.055));
});
const displayByte=x=>sRGB[Math.round(clamp(x,0,1)*65535)];
export const linearColor=color=>rgb(color).map(v=>linear[v]);

// Scale K and S together to bound the absorbing power of very dark channels.
// The common denominator preserves K/S = (1-q)^2 / (2q), including the
// pure absorber (q=0) and conservative scatterer (q=1) limits.
function preparePigment(color,density) {
  const target=linearColor(color), lo=Math.min(...target), hi=Math.max(...target);
  const neutral=1-(hi-lo);
  const scatter=optical.scatterChroma+(optical.scatterNeutral-optical.scatterChroma)*neutral*neutral+
    (optical.scatterWhite-optical.scatterNeutral)*lo;
  const absorb=optical.blackAbsorption+(optical.absorption-optical.blackAbsorption)*hi;
  const d=clamp(density,0,1);
  const channels=target.map(q=>{
    const loss=(1-q)**2, norm=2*q*absorb+loss*scatter;
    const K=absorb*loss*scatter/norm, S=2*q*scatter*absorb/norm;
    return {q,K,S,rate:Math.sqrt(K*(K+2*S))};
  });
  return {channels,d,x:d===1?0:d**optical.response/(1-d),gain:optical.dryBuildup*d*hi};
}
function slab(mat,n) {
  // A uniform, nonabsorbing slab approaches white very slowly. Approximate
  // the extra hiding power of dried coats with increasing effective optical
  // thickness. First impressions and absorbing black stay unchanged.
  // Use one thickness for all channels, without changing the target color.
  const X=mat.x*n*(1+mat.gain*(n-1)/2);
  const values=new Float64Array(6);
  for (let c=0;c<3;c++) {
    const {q,K,S,rate}=mat.channels[c];
    let R,T2;
    if (mat.d===0 || n===0) {R=0; T2=1;}
    else if (mat.d===1) {R=q; T2=0;}
    else if (S===0) {R=0; T2=Math.exp(-2*K*X);}
    else if (K===0) {R=S*X/(1+S*X); T2=1/(1+S*X)**2;}
    else {
      // Same finite slab as sinh/cosh, divided by exp(u). No large exponentials.
      const u=rate*X, loss=-Math.expm1(-2*u);
      const gap=(1-q)*(1+q), den=gap+q*q*loss;
      R=q*loss/den;
      T2=Math.exp(-2*u)*(gap/den)**2;
    }
    values[c]=clamp(R,0,1);
    values[c+3]=clamp(T2,0,(1-values[c])**2);
  }
  return values;
}
function coating(color,density) {
  return slab(preparePigment(color,density),1);
}
function over(B,R,T2) {
  return T2===0?R:R+T2*B/Math.max(1e-15,1-R*B);
}
// Evaluate each depth directly to avoid cumulative rounding near white.
// Prepare common counts up front. Cache unusually deep stacks on demand.
const pigmentCache=new Map();
function pigment(color,density) {
  const key=color+'/'+density;
  let material=pigmentCache.get(key);
  if (!material) {
    material=preparePigment(color,density);
    material.table=Array.from({length:33},(_,n)=>slab(material,n));
    material.deep=new Map();
    if (pigmentCache.size>=128) pigmentCache.delete(pigmentCache.keys().next().value);
    pigmentCache.set(key,material);
  }
  return material;
}
function deepCoat(mat,n) {
  let layer=mat.deep.get(n);
  if (!layer) {
    layer=slab(mat,n);
    if (mat.deep.size>=2048) mat.deep.delete(mat.deep.keys().next().value);
    mat.deep.set(n,layer);
  }
  return layer;
}

// === Dot coverage, layer compositing and fitness ==========================

// An interior pixel stores a count, independent of the ink formulation.
// Negative cells point to packed boundary records. Full hits remain a count.
// Failed proposals are discarded by rewinding the scratch arena.
class EdgePool {
  constructor() {
    this.used=0;
    this.data=new Int32Array(4096);
    this.fractions=new Float32Array(this.data.buffer);
    this.weights=new Float64Array(16);
  }
  add(state,f,variant) {
    if (f===1 && !variant) {
      if (state>=0) return state+1;
      // Trial records are always private copies, never committed cells.
      this.data[-state]++;
      return state;
    }
    if (this.used+4>=this.data.length) {
      const grown=new Int32Array(this.data.length*2);
      grown.set(this.data); this.data=grown;
      this.fractions=new Float32Array(grown.buffer);
    }
    const data=this.data,i=this.used+1;
    this.used+=4;
    data[i]=state>=0?state:data[-state];
    this.fractions[i+1]=f;
    data[i+2]=Math.min(0,state);
    data[i+3]=variant;
    return -i;
  }
  // Geometric antialiasing averages the linear outputs for covered and
  // uncovered subareas. Two half-covered dots produce 1/4, 1/2, 1/4
  // weights for 0, 1 and 2 hits. No fractional pigment-density shortcut.
  apply(plane,state,trial,r,g,b,out) {
    const data=this.data, mat=plane.material;
    const n=(state<0?data[-state]:state)+(trial<0?data[-trial]:trial);
    let count=0, weights=this.weights;
    weights[0]=1;
    for (let part=0;part<2;part++) {
      for (let j=part?trial:state;j<0;j=data[2-j]) {
        const f=this.fractions[1-j], variant=data[3-j];
        if (variant) {
          // Imported projects can carry different loadings of the same ink.
          const z=plane.variants[variant];
          r+=f*(over(r,z[0],z[3])-r);
          g+=f*(over(g,z[1],z[4])-g);
          b+=f*(over(b,z[2],z[5])-b);
          continue;
        }
        if (++count===weights.length) {
          this.weights=new Float64Array(count*2);
          this.weights.set(weights);weights=this.weights;
        }
        weights[count]=weights[count-1]*f;
        for (let k=count-1;k>0;k--) weights[k]+=f*(weights[k-1]-weights[k]);
        weights[0]*=1-f;
      }
    }
    let R=0,G=0,B=0;
    for (let k=0;k<=count;k++) {
      const z=mat.table[n+k] || deepCoat(mat,n+k), w=weights[k];
      R+=w*over(r,z[0],z[3]);
      G+=w*over(g,z[1],z[4]);
      B+=w*over(b,z[2],z[5]);
    }
    out[0]=R;out[1]=G;out[2]=B;
  }
}
export class PigmentSurface {
  constructor(canvas,{page,layers,paper,coverage,target=null}) {
    this.coverage=coverage;
    this.target=target;
    const evaluate=!!target;
    const [w,h]=canvasSize(page);
    this.w=canvas.width=w;this.h=canvas.height=h;
    this.ctx=canvas.getContext('2d',{alpha:false});
    this.image=this.ctx.createImageData(w,h);
    this.evaluate=evaluate;
    this.sx=w/page.w;this.sy=h/page.h;
    this.edges=new EdgePool();
    this.committed=0;
    this.result=new Float64Array(3);
    this.byId=new Map(layers.map(l=>[l.id,{
      hits:new Int32Array(w*h),test:evaluate?new Int32Array(w*h):null,
      ids:new Map(),variants:[null]
    }]));
    this.seen=new Uint8Array(w*h);
    this.pixels=new Uint32Array(w*h);
    this.n=0;
    this.materials(layers,paper);
    this.clear();
  }
  materials(layers,paper) {
    this.paper=paper;
    this.background=linearColor(paper);
    this.planes=layers.slice().reverse().map(l=>{
      const plane=this.byId.get(l.id);
      plane.ink=l;
      plane.material=pigment(l.color,l.density);
      for (const [d,v] of plane.ids) plane.variants[v]=pigment(l.color,d).table[1];
      return plane;
    });
  }
  clear() {
    for (const p of this.planes) p.hits.fill(0);
    this.edges.used=this.committed=this.n=0;
    const bytes=this.image.data,[r,g,b]=rgb(this.paper);
    this.error=0;
    for (let j=0;j<bytes.length;j+=4) {
      bytes[j]=r;bytes[j+1]=g;bytes[j+2]=b;bytes[j+3]=255;
      if (this.evaluate) this.error+=(r-this.target[j])**2+(g-this.target[j+1])**2+(b-this.target[j+2])**2;
    }
  }
  recolor({layers,paper,target},paperChanged) {
    this.target=target;
    // A single ink edit only changes pixels touched by that ink. This
    // also keeps scrubbing a sparse, high-resolution print inexpensive.
    const old=this.planes.map(p=>p.ink);
    this.materials(layers,paper);
    const changed=this.planes.filter((p,i)=>p.ink.color!==old[i].color ||
      p.ink.density!==old[i].density || p.ink.id!==old[i].id);
    if (!paperChanged && changed.length===1) {
      const hits=changed[0].hits;
      for (let i=0;i<hits.length;i++) if (hits[i]) this.pixels[this.n++]=i;
      this.composite();
    } else this.composite(false,null,true);
    this.paint();
  }
  stamp(mark,testing=false) {
    const plane=this.byId.get(mark.ink), dest=testing?(plane.test??=new Int32Array(this.w*this.h)):plane.hits;
    let variant=0;
    if (mark.density!==undefined && mark.density!==plane.ink.density) {
      variant=plane.ids.get(mark.density);
      if (!variant) {
        variant=plane.variants.push(pigment(plane.ink.color,mark.density).table[1])-1;
        plane.ids.set(mark.density,variant);
      }
    }
    this.coverage(this,mark,dest,variant);
  }
  cover(dest,p,amount,variant) {
    if (amount===1 && !variant && dest[p]>=0) dest[p]++;
    else dest[p]=this.edges.add(dest[p],amount,variant);
    if (!this.seen[p]) {
      this.seen[p]=1;this.pixels[this.n++]=p;
    }
  }
  // All optical math stays linear until the final sRGB display/fitness conversion.
  composite(testing=false,preview=null,all=false) {
    let delta=0;
    const bytes=this.image.data, bg=this.background, planes=this.planes;
    const total=all?this.w*this.h:this.n;
    for (let i=0;i<total;i++) {
      const p=all?i:this.pixels[i], j=p*4;
      this.seen[p]=0;
      let r=bg[0],g=bg[1],b=bg[2];
      for (let k=0;k<planes.length;k++) {
        const plane=planes[k], state=plane.hits[p], trial=testing && plane.test?plane.test[p]:0;
        if (trial) plane.test[p]=0;
        if (state<0 || trial<0) {
          this.edges.apply(plane,state,trial,r,g,b,this.result);
          r=this.result[0];g=this.result[1];b=this.result[2];
        } else if (state+trial) {
          const mat=plane.material, z=mat.table[state+trial] || deepCoat(mat,state+trial);
          r=over(r,z[0],z[3]);g=over(g,z[1],z[4]);b=over(b,z[2],z[5]);
        }
      }
      r=displayByte(r);g=displayByte(g);b=displayByte(b);
      if (this.evaluate) {
        const tr=this.target[j],tg=this.target[j+1],tb=this.target[j+2];
        delta+=(r-tr)**2+(g-tg)**2+(b-tb)**2;
        if (!all) delta-=(bytes[j]-tr)**2+(bytes[j+1]-tg)**2+(bytes[j+2]-tb)**2;
      }
      if (preview) {preview[j]=r;preview[j+1]=g;preview[j+2]=b;}
      if (!testing) {bytes[j]=r;bytes[j+1]=g;bytes[j+2]=b;}
    }
    this.n=0;
    if (testing) this.edges.used=this.committed;
    else {
      this.committed=this.edges.used;
      this.error=all?delta:this.error+delta;
    }
    return delta;
  }
  // Project a temporary mark with the same coverage and pigment as the
  // finished print. Only the completed marks belong to playback exports.
  preview(mark) {
    this.scratch??=this.ctx.createImageData(this.w,this.h);
    this.scratch.data.set(this.image.data);
    this.stamp(mark,true);
    this.composite(true,this.scratch.data);
    return this.scratch;
  }
  paint() {this.ctx.putImageData(this.image,0,0);}
}

// A single full imprint on bare paper. Use the same precomputed transfer,
// linear substrate and final display conversion as the artwork renderer.
export function swatchColor(background,color,density) {
  const z=coating(color,density);
  return '#'+background.map((B,i)=>displayByte(over(B,z[i],z[i+3])).toString(16).padStart(2,'0')).join('');
}
