import fs from "node:fs";
import {execFileSync} from "node:child_process";
import assert from "node:assert/strict";
const before=execFileSync("git",["show","a7d3771:src/app.js"],{encoding:"utf8"});
const after=fs.readFileSync("src/app.js","utf8");
for(const size of [2500,25000]){
const items=Array.from({length:size},(_,id)=>({id,relPath:'library/photo'+id,lower:'photo'+id,type:['image','gif','video'][id%3]}));
const map=new Map(items.map(i=>[i.relPath,{rating:(i.id*131%257)%6,tags:[],note:'',hidden:i.id%37===0}]));
const fav=new Set(items.filter(i=>i.id%5===0).map(i=>i.relPath));
const indices=items.map(i=>i.id);
function create(src){
const state={items,groups:[{key:'all',indices}],activeGroupKey:'all',activeFilter:'all',ratingFilter:0,selectedIds:new Set()};
const nodes={};let reads=0;
const rebuild=Function('state','peekCur','favorites','$','resetAndRenderGallery','let filmstripWindowStart,activeGroupLabel={};'+src.slice(src.indexOf("function updateFilterCounts("),src.indexOf("// ---------- Lazy-Loading Virtualized"))+';return rebuildActiveList')(state,p=>{reads++;return map.get(p)},fav,id=>nodes[id]??={},()=>{});
return {run(mode,q=''){state.sortMode=mode;state.searchQuery=q;reads=0;rebuild()},result:()=>[state.activeList,nodes,reads]};
}
const a=create(before),b=create(after);
for(const [mode,q] of [['rating-desc',''],['name-asc','photo2'],['name-asc',''],['type','']]){
const vals=[[],[]];for(let i=0;i<25;i++)for(const k of [i%2,1-i%2]){let t=performance.now();[a,b][k].run(mode,q);if(i>=4)vals[k].push(performance.now()-t)}
assert.deepEqual(a.result().slice(0,2),b.result().slice(0,2));
console.log(size,mode,q,vals.map(v=>v.sort((a,b)=>a-b)[10].toFixed(3)),a.result()[2],b.result()[2])
}
}
