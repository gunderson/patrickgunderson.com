export const names = {'#000000':'Black','#00ffff':'Cyan','#ff00ff':'Magenta','#ffff00':'Yellow','#ffffff':'White'};
export const inkName = layer => names[layer.color] || layer.color.toUpperCase();
export const rgb = color => [1,3,5].map(i => parseInt(color.slice(i,i+2),16));
export const clamp = (x,min,max) => Math.max(min,Math.min(max,x));
export const mm = n => Number(n.toFixed(3));
export const padded = n => String(n).padStart(2,'0');
export const canvasSize = (p) => {
  const s = p.resolution/Math.max(p.w,p.h);
  return [Math.max(1,Math.round(p.w*s)), Math.max(1,Math.round(p.h*s))];
};
export const box = (p) => ({x:p.left,y:p.top,w:p.w-p.left-p.right,h:p.h-p.top-p.bottom});
