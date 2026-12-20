const assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs");
require("./comment-rows.js");
for(const s of ["@某人"," @abc_123 ","@a @b","回复 @用户：@朋友"])assert(SBRows.plainMention(s));
for(const s of ["@某人 正文","@a😀","@a[笑]","回复 @人：内容",{text:"@a",images:["x"]},{text:"@a",emojiMap:{x:"y"}}])assert(!SBRows.plainMention(s));
const src=fs.readFileSync("comments.js","utf8");
async function run(stuck=false,start=0){
  let page=start,round=0,rootsDone=false,clicks=0;
  const node=opts=>({children:[],getAttribute(k){return this[k]},setAttribute(k,v){this[k]=v},
    querySelector(){return null},querySelectorAll(){return []},closest(){return null},matches(){return false},
    getClientRects(){return [1]},contains(){return false},isConnected:true,...opts});
  const row=text=>node({shadowRoot:node({querySelector:s=>s==="#content"?{nodeType:3,nodeValue:text}:null})});
  const main=row("主楼");
  const control=node({click(){assert(rootsDone);clicks++;if(!page||!stuck)page++}});
  const back=node({textContent:"上一页",click(){assert(rootsDone);clicks++;page--}});
  const box=node({shadowRoot:node({querySelectorAll(s){
    if(s==="bili-comment-reply-renderer")return Array.from({length:page?10:2},(_,i)=>row("评论"+(10*Math.max(0,page-1)+i)));
    if(s.startsWith("button")){
      control.textContent=page?"下一页":"共40条回复，点击查看";
      return [...(page<4?[control]:[]),...(page>1?[back]:[])];
    }
    return [];
  }})});
  const thread=node({shadowRoot:node({querySelector:s=>s==="bili-comment-renderer"?main:box})});
  const holder=node({shadowRoot:node({querySelectorAll:()=>[thread]})});
  const document=node({scrollingElement:{scrollTop:0,scrollHeight:3000},querySelector:s=>s==="bili-comments"?holder:null});
  const map=new Map(),url="https://www.bilibili.com/video/BVtest/",counts=[];
  const ctx=vm.createContext({document,window:{},location:{href:url},crypto:{randomUUID:()=>1},sourceKey:()=>1,
    getComputedStyle:()=>({}),Date:{now:()=>round*1000},SBDiag:{warn(){}},setTimeout:f=>f(),
    chrome:{scripting:{executeScript:async({func,args})=>{assert(++round<35);
      if(args[0].phase==="replies"){assert(round>=5);rootsDone=true}
      return [{result:func(...args)}]}}}});
  vm.runInContext(src.slice(src.indexOf("  async function scrapeActiveComments"),src.indexOf("  async function startAuto")),ctx);
  const out=await ctx.collectThread({tab:{id:7,url},limit:0,cancelled:()=>false,count:()=>map.size,progress(){},
    receive:d=>{SBRows.merge(map,d.items);counts.push(map.size)}});
  if(stuck){assert.equal(out.pages,0);assert.match(out.reason,/未响应/);assert.equal(clicks,3)}
  else if(start){assert.equal(out.pages,4);assert.equal(map.size,41);assert.equal(page,4)}
  else {assert.equal(out.pages,3);assert.deepEqual([...new Set(counts)],[3,11,21,31,41]);assert.equal(clicks,4)}
}
run().then(()=>run(true)).then(()=>run(false,2)).then(()=>console.log("两阶段、四页去重、从第二页补抓、无响应重试、纯 @ 过滤通过"));
const auditMap=new Map()
const main={user:"甲",text:"问题",siteId:"1",domId:"p1",expected:3}
const answer=id=>({siteId:id,isReply:true,text:id,user:"乙"})
SBRows.merge(auditMap,[main,answer("2"),{user:"丙",text:"已齐",expected:1},answer("4")])
assert.equal(SBRows.audit(auditMap).missing,2)
assert.equal(SBRows.audit(auditMap).gaps.length,1)
SBRows.merge(auditMap,[{...main,expected:0,pageCount:2,activePage:1,visibleReplies:2},answer("2"),answer("3")])
assert.deepEqual(SBRows.audit(auditMap).gaps[0].pages,[2])
SBRows.merge(auditMap,[{...main,expected:0,pageCount:2,activePage:2,visibleReplies:1},answer("5")])
assert.equal(SBRows.audit(auditMap).gaps.length,0)
