// D-srv: the `chrome.runtime` the built content script sees inside the page (isolated world "finorch"). Messages to the
// host go through the CDP binding `__fhSend` (exposed only in that world, so the page's own scripts cannot call it);
// messages from the host arrive through `__fhDeliver` (Runtime.evaluate) and are answered by the content script's own
// listeners exactly as chrome.tabs.sendMessage would. The content script and its gates are the extension's, unchanged.
export const WORLD = "finorch";
export const BINDING = "__fhSend";

export function pageShim(extId: string): string {
  return `(()=>{if(globalThis.__fhShim)return;globalThis.__fhShim=1;
const id=${JSON.stringify(extId)};const ls=[];const pend=new Map();let n=0;
globalThis.chrome={runtime:{id,
onMessage:{addListener:f=>{ls.push(f)},removeListener:f=>{const i=ls.indexOf(f);if(i>=0)ls.splice(i,1)},hasListener:f=>ls.includes(f)},
sendMessage:(m)=>new Promise((res)=>{const k=++n;pend.set(k,res);${BINDING}(JSON.stringify({k,m}));}),
getURL:(p)=>"chrome-extension://"+id+"/"+p}};
globalThis.__fhReply=(k,j)=>{const r=pend.get(k);pend.delete(k);if(r)r(j===null||j===undefined?undefined:JSON.parse(j));};
globalThis.__fhDeliver=(m)=>new Promise((res)=>{let done=false;let wait=false;const resp=(v)=>{if(!done){done=true;res(v)}};
for(const f of ls){try{if(f(m,{id,url:location.href},resp)===true)wait=true}catch(e){}}if(!wait&&!done)res(undefined)});
})();`;
}
