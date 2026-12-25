import {widthAt,coverage} from './pen.mjs';
import {PigmentSurface,linearColor} from '../core/pigment.mjs';

// Coordinates are paper mm. The centerline SVG and G-code use the same
// ordered marks. Labels and direction cues only appear in the guide.
export function penChart(pen,ink,selected,paper) {
 const paths=[],labels=[],hex=ink.color,percent=Number((ink.density*100).toFixed(2));
 const tip=['ball','chisel','flex'].indexOf(pen.tip);
 const name=['Ballpoint','Fixed chisel','Flex nib'][tip];
 const pi=Math.PI,tilt=pen.angle*pi/180,nibWidth=pen.width,power=pen.pressure/100;
 const [r,g,b]=linearColor(paper);
 const label=r*.2126+g*.7152+b*.0722>.18?'#213e36':'#f7f7f0';
 function text(x,y,str,size=3,anchor='start',bold=false){
   labels.push('<text x="'+x+'" y="'+y+'" font-family="Arial,sans-serif" font-size="'+size+'" font-weight="'+(bold?600:400)+'" text-anchor="'+anchor+'" fill="'+label+'">'+str+'</text>')
 }
 function line(x,y,u,v,p=0){
   paths.push({ink:ink.id,x,y,u,v,pressure:p,width:widthAt(pen,Math.atan2(v-y,u-x),p)})
 }
 function heading(y,id,title,note){
   text(8,y,id+'   '+title,3.7,'start',true);text(192,y,note,2.8,'end')
 }
 text(8,10,'Pen test   /   '+name,5.4,'start',true)
 text(192,10,'INK '+(selected+1)+'    '+hex.toUpperCase()+'    '+percent+'%',3.7,'end',true)
 text(8,16,'Nib '+nibWidth+' mm'+(tip?'    /    '+pen.angle+'° fixed orientation':'')+'    /    200 × 200 mm    /    Plot at actual size')
 heading(25,'01','Direction','From the dot, clockwise from right')
 for(let i=0;i<8;i++){
   let a=i*pi/4,x=19+i*23,y=38,dx=7*Math.cos(a),dy=7*Math.sin(a)
   line(x-dx,y-dy,x+dx,y+dy)
   labels.push('<circle cx="'+(x-10.5*Math.cos(a))+'" cy="'+(y-10.5*Math.sin(a))+'" r=".65" fill="'+label+'"/>')
   text(x,53,i*45+'°',3,'middle')
 }
 heading(63,'02','Overdraw','Repeated passes along the same line')
 ;[1,2,3,4,6].forEach((n,i)=>{
   let x=26+i*37
   for(let j=0;j<n;j++)line(x-12,72,x+12,72)
   text(x,81,n+'×',3,'middle')
 })
 heading(92,'03','Hatching','Center spacing in nib widths')
 ;[.5,1,1.5,2,3].forEach((mult,i)=>{
   let x=26+i*37,spacing=mult*nibWidth,half=Math.floor(11/spacing)
   for(let j=-half;j<=half;j++)line(x+j*spacing,99,x+j*spacing,116)
   text(x,124,mult+'×',3.2,'middle',true)
   text(x,129,Number(spacing.toFixed(3))+' mm',2.8,'middle')
 })
 heading(140,'04','Starts and stops','Stroke length in mm')
 ;[1,2,5,10,20,40].forEach((length,i)=>{
   let x=[15,34,55,80,115,169][i]
   line(x-length/2,149,x+length/2,149)
   text(x,158,String(length),3,'middle')
 })
 if(tip===2){
   heading(164,'05','Flex response','Relative pressure · check contact and full pressure Z')
   for(let i=0;i<5;i++){
     const x=26+i*37,p=power*i/4,a=tilt+pi/2,dx=5*Math.cos(a),dy=5*Math.sin(a)
     line(x-dx,180-dy,x+dx,180+dy,p)
     text(x,198,Number((100*p).toFixed(2))+'%',3,'middle')
   }
 }else{
   heading(168,'05','Crosshatch','Two, three and four directions')
   for(let i=0;i<3;i++){
     let x=38+i*62
     for(let j=0;j<i+2;j++){
       let a=[0,pi/2,pi/4,-pi/4][j],c=Math.cos(a),s=Math.sin(a)
       for(let k=-3;k<=3;k++){
         let b=k*1.8
         line(x-7*c-b*s,182-7*s+b*c,x+7*c-b*s,182+7*s+b*c)
       }
     }
     text(x,197,(i+2)+' axes',2.9,'middle')
   }
 }
 const frame='<svg xmlns="http://www.w3.org/2000/svg" width="200mm" height="200mm" viewBox="0 0 200 200">';
 // Use the same pigment model as the artwork, including overdraw.
 const canvas=document.createElement('canvas');
 const surface=new PigmentSurface(canvas,{page:{w:200,h:200,resolution:1200},layers:[ink],paper,coverage});
 for(const mark of paths) surface.stamp(mark);
 surface.composite();
 surface.paint();
 const guide=frame+'<image width="200" height="200" href="'+canvas.toDataURL()+'"/>'+labels.join('')+'</svg>';
 const plot=frame+'<g fill="none" stroke="'+hex+'" stroke-width="0.15">'+paths.map(m=>
   '<path d="M'+m.x+' '+m.y+' L'+m.u+' '+m.v+'" data-pressure="'+m.pressure+'"/>').join('')+'</g></svg>';
 return {guide,plot,paths};
}
