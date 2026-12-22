var TAU=Math.PI*2;
function clamp(value,min,max){return value<min?min:value>max?max:value}
function lerp(a,b,t){return a+(b-a)*t}
function smoothstep(edge0,edge1,value){let t=clamp((value-edge0)/(edge1-edge0),0,1);return t*t*(3-2*t)}
function wrapAngle(angle){let a=angle%TAU;if(a>Math.PI)a-=TAU;else if(a<=-Math.PI)a+=TAU;return a}
function angleDelta(from,to){return wrapAngle(to-from)}
function damp(current,target,rate,dt){return current+(target-current)*(1-Math.exp(-rate*dt))}
function createRng(seed){let state=Math.floor(seed)>>>0||2654435769,next=()=>{state=state+1831565813>>>0;let t=state;return t=Math.imul(t^t>>>15,t|1),t^=t+Math.imul(t^t>>>7,t|61),((t^t>>>14)>>>0)/4294967296};return next.range=(lo,hi)=>lo+(hi-lo)*next(),next.int=(lo,hi)=>Math.floor(lo+(hi-lo+1)*next()),next.chance=(p)=>next()<p,next.pick=(list)=>list[Math.floor(next()*list.length)],next.weighted=(weights)=>{let total=0;for(let key of Object.keys(weights))total+=Math.max(0,weights[key]);let roll=next()*total;for(let key of Object.keys(weights))if(roll-=Math.max(0,weights[key]),roll<=0)return key;return Object.keys(weights)[0]},next}
function hexRgb(hex){let h=hex.replace("#",""),v=h.length===3?h.split("").map((c)=>c+c).join(""):h,n=parseInt(v,16);return[n>>16&255,n>>8&255,n&255]}
function shade(hex,amt){let[r,g,b]=hexRgb(hex),t=amt<0?0:255,k=Math.abs(amt),mix=(c)=>Math.round(c+(t-c)*k);return`rgb(${mix(r)},${mix(g)},${mix(b)})`}
function alpha(hex,a){let[r,g,b]=hexRgb(hex);return`rgba(${r},${g},${b},${a})`}
export{TAU,alpha,angleDelta,clamp,createRng,damp,hexRgb,lerp,shade,smoothstep,wrapAngle};
