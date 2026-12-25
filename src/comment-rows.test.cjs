const assert=require("node:assert/strict"),vm=require("node:vm"),fs=require("node:fs");
require("./comment-rows.js");
for(const s of ["@某人"," @abc_123 ","@a @b","回复 @用户：@朋友"])assert(SBRows.plainMention(s));
for(const s of ["@某人 正文","@a😀","@a[笑]","回复 @人：内容",{text:"@a",images:["x"]},{text:"@a",emojiMap:{x:"y"}}])assert(!SBRows.plainMention(s));
const src=fs.readFileSync("comments.js","utf8"),scan=fs.readFileSync("comment-scan.js","utf8");
async function run(stuck=false,start=0){
  let page=start,round=0,rootsDone=false,clicks=0,tails=0;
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
  const thread=node({scrollIntoView(){tails++},shadowRoot:node({querySelector:s=>s==="bili-comment-renderer"?main:box})});
  const holder=node({shadowRoot:node({querySelectorAll:()=>[thread]})});
  const document=node({scrollingElement:{scrollTop:0,scrollHeight:3000},querySelector:s=>s==="bili-comments"?holder:null});
  const map=new Map(),url="https://www.bilibili.com/video/BVtest/",counts=[];
  const ctx=vm.createContext({document,window:{},location:{href:url},crypto:{randomUUID:()=>1},sourceKey:()=>1,
    getComputedStyle:()=>({}),Date:{now:()=>round*1000},SBDiag:{warn(){}},setTimeout:f=>f(),
    chrome:{scripting:{executeScript:async({func,args})=>{assert(++round<35);
      if(args[0].phase==="replies"){assert(round>=5);rootsDone=true}
      return [{result:func(...args)}]}}}});
  vm.runInContext(scan.slice(scan.indexOf("  async function scrapeActiveComments"),scan.indexOf("  return {scrapeActiveComments,collectThread}")),ctx);
  const out=await ctx.collectThread({tab:{id:7,url},limit:0,cancelled:()=>false,count:()=>map.size,progress(){},
    receive:d=>{SBRows.merge(map,d.items);counts.push(map.size)}});
  assert(tails>0,"B 站必须滚到评论尾部，而非推荐流底部");
  if(stuck){assert.equal(out.pages,0);assert.match(out.reason,/未响应/);assert.equal(clicks,3)}
  else if(start){assert.equal(out.pages,4);assert.equal(map.size,41);assert.equal(page,4)}
  else {assert.equal(out.pages,3);assert.deepEqual([...new Set(counts)],[3,11,21,31,41]);assert.equal(clicks,4)}
}
run().then(()=>run(true)).then(()=>run(false,2)).then(()=>console.log("两阶段、四页去重、从第二页补抓、无响应重试、纯 @ 过滤通过"));
// Simulate an extension reload: two live elements still carry the same old DOM tag.
async function rescan(){
  const url="https://www.xiaohongshu.com/explore/abcdef0123456789"
  const node=(i,tag)=>({
    id:"comment-12345678"+i,tag,
    matches:()=>false,closest:()=>null,classList:{contains:()=>true},
    getAttribute(k){return k==="data-sb-cmt-id"?this.tag:null},
    setAttribute(k,v){if(k==="data-sb-cmt-id")this.tag=v},
    querySelectorAll:()=>[],
    querySelector:q=>q.startsWith(".content")?{nodeType:3,nodeValue:"同文"}:null
  })
  const els=[node(1,"blc_1"),node(2,"blc_1"),node(3)]
  const document={querySelector:()=>null,querySelectorAll:q=>q===".parent-comment, .comment-item"?els:[]}
  const ctx=vm.createContext({document,window:{},location:{href:url},chrome:{scripting:{
    executeScript:async({func,args})=>[{result:func(...args)}]
  }}})
  vm.runInContext(scan,ctx)
  const scanner=ctx.BowlScanner({sourceKey:()=>""})
  const map=new Map()
  for(let i=0;i<2;i++){
    const {items}=await scanner.scrapeActiveComments(null,{id:2,url})
    assert.equal(new Set(items.map(row=>row.domId)).size,3)
    SBRows.merge(map,items)
    assert.equal(map.size,3)
  }
  console.log("重载后重复定位标记修复、按平台编号去重通过")
}
rescan().catch(e=>{console.error(e);process.exitCode=1})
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

async function verifyNotice(){
  const url="https://www.douyin.com/video/123456789"
  let scans=0,actions=0,warns=0
  const captcha={getClientRects:()=>[1],matches:()=>true}
  const document={querySelectorAll:s=>s.includes("captcha")?[captcha]:[],
    querySelector:s=>s.includes("feed-comment-icon")?{getClientRects:()=>[1],click:()=>actions++}:null}
  const ctx=vm.createContext({window:{},document,location:{href:url},getComputedStyle:()=>({visibility:"visible"}),
    crypto,chrome:{scripting:{executeScript:async({func,args})=>{
      assert.equal(++scans,1)
      return [{result:func(...args)}]
    }}}})
  vm.runInContext(scan,ctx)
  const scanner=ctx.BowlScanner({sourceKey:()=>"",SBDiag:{warn:()=>warns++}})
  const out=await scanner.collectThread({tab:{id:1,url},limit:0,cancelled:()=>false,progress(){},receive(){},count:()=>0})
  assert.match(out.reason,/需要验证/)
  assert.equal(actions,0)
  assert.equal(warns,1)
  console.log("检测到验证界面时停止点击并提示通过")
}
verifyNotice().catch(e=>{console.error(e);process.exitCode=1})
const dyMap=new Map()
const dy=(node,text,user="甲")=>({dyNode:node,user,time:"昨天",text,images:[]})
for(const text of ["文字","文字[笑]","文字[笑]"]){
  SBRows.merge(dyMap,[dy("root",text),{...dy("a","回复","乙"),isReply:true},dy("second","文字[笑]")])
  assert.equal(dyMap.size,3)
  const keys=SBRows.order(dyMap)
  assert.equal(dyMap.get(keys[1]).parentKey,keys[0])
  assert.equal(dyMap.get(keys[0]).text,text)
}
SBRows.merge(dyMap,[dy("root","新的评论","丙")])
assert.equal(dyMap.size,4)
console.log("抖音同节点加载更新、同文异楼与节点复用通过")
const lazy=new Map(), photo={user:"甲",text:"附图",biliTextKey:true};
for(const images of [[],["picture@small"],["picture@large"],[]]) {
  SBRows.merge(lazy,[{...photo,images},{user:"乙",text:"跟帖",isReply:true}]);
}
assert.equal(lazy.size,2);
assert.deepEqual([...lazy.values()][0].images,["picture@large"]);
SBRows.merge(lazy,[{...photo},{...photo}]);
assert.equal(lazy.size,3,"同时可见的两条同文评论不能合并");
const distinct=new Map();
SBRows.merge(distinct,[{...photo,siteId:"1"},{...photo,siteId:"2"}]);
assert.equal(distinct.size,2);

// 模拟后台页不渲染评论，以及用户主动切回自己的标签。
async function hiddenTab(userSwitch,retry=false) {
  const url="https://www.bilibili.com/video/BVtest", actions=[];
  let active=1,listener,shown=false,round=0;
  const tabs={
    query:async()=>[await tabs.get(1)],
    get:async id=>({id,active:active===id,windowId:9,status:"complete",url:id===1?"chrome://extensions":url}),
    create:async opts=>{assert.equal(opts.active,false);return tabs.get(2)},
    update:async(id,props)=>{
      if(props.muted)actions.push("mute");
      if(props.active){active=id;actions.push(id);listener({tabId:id,windowId:9})}
    },
    reload:async id=>{assert.equal(id,2);assert.notEqual(active,id);actions.push("retry")},
    remove:async id=>{assert.equal(id,2);assert.notEqual(active,id);actions.push("close")},
    onActivated:{addListener:f=>listener=f,removeListener:f=>{assert.equal(f,listener);listener=null}}
  };
  const ctx=vm.createContext({window:{},chrome:{tabs},crypto,SBRows,setTimeout:f=>f(),
    SBDiag:{warn(){},comments(){}},activeCommentTab:async()=>null,
    scrapeActiveComments:async plan=>{
      assert(++round<40);
      if(active===2){
        shown=!retry || actions.includes("retry");
        if(userSwitch){active=3;listener({tabId:3,windowId:9})}
      }
      return {url,items:shown?[{user:"甲",text:"正文"},{user:"乙",text:"@甲"}]:[]}
    }});
  vm.runInContext(scan.slice(scan.indexOf("  async function collectThread"),scan.indexOf("  return {scrapeActiveComments,collectThread}"))+
    src.slice(src.indexOf("  window.SBRefreshThread="),src.indexOf("  window.SBThreads =")),ctx);
  const result=await ctx.window.SBRefreshThread({platform:"bilibili",url,match:u=>u===url,progress(){},cancelled:()=>false,siteTotal:2});
  assert.deepEqual(actions,retry?["mute",2,1,"retry",2,1,"close"]:userSwitch?["mute",2,"close"]:["mute",2,1,"close"]);
  assert.equal(listener,null);
  assert.equal(result.raw,2);
  assert.equal(result.rows.length,1);
  assert.equal(result.warning,"");
}
hiddenTab(false).then(()=>hiddenTab(true)).then(()=>hiddenTab(false,true)).then(()=>console.log("后台静音加载、恢复原页、尊重手动切页、先统计后过滤通过"));

const floors=new Map()
SBRows.merge(floors,[
  {siteId:"101",user:"楼主甲",text:"我的想法"},
  {user:"丙",text:"有道理",isReply:true},
  {siteId:"102",user:"楼主乙",text:"@某人"},
  {user:"丙",text:"有道理",isReply:true}
])
const saved=SBRows.order(floors).map(k=>floors.get(k)).filter(c=>!SBRows.plainMention(c))
assert.equal(saved.length,3)
const visible=SBRows.context(floors,saved[1]),hidden=SBRows.context(floors,saved[2])
assert.equal(visible.rootMissing,false)
assert.equal(hidden.rootMissing,true)
assert.notEqual(visible.threadRef,hidden.threadRef)
assert(!JSON.stringify(hidden).includes("@某人"))
assert.equal(SBRows.context(floors,{isReply:true}).rootLabel,"未读到原主评")
