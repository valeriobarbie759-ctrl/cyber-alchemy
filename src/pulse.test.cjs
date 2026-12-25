const assert=require("node:assert/strict")
require("./pulse.js")
const {identify,urlFor,sample}=BowlPulse
for(const url of ["https://www.bilibili.com/video/BV1234567890?p=2","https://www.douyin.com/jingxuan?modal_id=123456789","https://www.xiaohongshu.com/explore/abcdef0123456789?xsec_token=mock"]){
  const work=identify(url)
  assert(work)
  assert.deepEqual(identify(urlFor(work)),work)
  assert(!urlFor(work).includes("mock"))
}
assert(!identify("https://notdouyin.com/video/123456"))
const w={baseline:1011,archived:42}
let s=sample({},w,1013,1)
assert.equal(s.delta,2)
s=sample(s,w,1021,2)
assert.equal(s.delta,10)
assert.equal(s.hist.length,2)
for(const n of [NaN,"5",null,-1])assert.throws(()=>sample(s,w,n,3))
assert.equal(sample(s,w,1010,4).delta,-1)
assert.equal(sample({}, {...w,baseline:null},120,1).delta,0)
assert.equal(sample(s,{baseline:1019,archived:50},1021,3).delta,2)
console.log("探针编号、净增基准、负增长和异常数据通过")

const fs=require("node:fs"),vm=require("node:vm")
require("./comment-rows.js")
async function scheduled(source){
  const work=identify(source)
  let gate=false
  Object.assign(work,{baseline:100,archived:Date.now()-86400000,title:"样本"})
  const url=urlFor(work)
  let total=101, appends=0, sent=0, running=0, removed=0, incomplete=false
  const local={watchPrefs:{auto:true,hours:24,threshold:10}}
  const event={addListener(){},removeListener(){}}
  const chrome={
    runtime:{onMessage:event,onStartup:event,onInstalled:event,async sendNativeMessage(h,msg){
      if(msg.action==="watchLibrary")return {ok:true,vault:"测试库",works:[work]}
      assert.equal(msg.action,"watchAppend")
      assert.equal(msg.key,work.key)
      appends++
      sent=msg.rows.length
      return {ok:true,added:1}
    }},
    storage:{local:{get:async()=>structuredClone(local),set:async x=>Object.assign(local,structuredClone(x))},session:{remove:async()=>{}}},
    scripting:{executeScript:async()=>[{result:{url,count:total}}]},
    tabs:{query:async()=>[{id:9,url:source}],create:async opts=>{assert.equal(opts.active,false);running++;return {id:3}},
      get:async()=>({id:3,url,status:"complete",active:false}),update:async(id,options)=>{assert(!options.active)},onActivated:event,
      remove:async()=>{removed++}},
    alarms:{onAlarm:event}
  }
  const ctx=vm.createContext({chrome,BowlPulse,SBRows,URL,
    setTimeout:f=>f(),query:async()=>({bvid:"BV1234567890",stat:{reply:total}}),
    BowlScanner:()=>({collectThread:async({receive})=>{
      const last={url,notice:gate?"页面需要验证，已暂停自动操作":"",
        items:Array.from({length:incomplete?3:total},(_,i)=>({user:"A",text:i?String(i):"@朋友"}))}
      receive(last)
      return {last,reason:last.notice||"未发现更多可操作项"}
    }})})
  vm.runInContext(fs.readFileSync("pulse-worker.js","utf8").replace(/^import .*$/gm,""),ctx)
  const tick=()=>ctx.run("timer"),state=()=>local.watchState[work.key]
  await tick()
  assert.equal(appends,0)
  assert.equal(state().delta,1)
  assert.equal(state().hist.length,2)
  total=110
  await tick()
  assert.equal(appends,1)
  assert.equal(sent,109)
  assert.equal(state().delta,0)
  await tick()
  assert.equal(appends,1)
  total=121
  incomplete=true
  await tick()
  assert.equal(state().delta,11)
  assert.equal(state().pending,true)
  assert.equal(state().base,110)
  assert.match(state().lastSync,/少 118/)
  if(work.platform==="douyin"){
    gate=true
    await tick()
    assert.match(state().error,/页面需要验证/)
    assert.equal(state().base,110)
    assert.equal(appends,2)
    gate=false
  }
  total=null
  await tick()
  assert(state().error)
  assert.equal(state().hist.at(-1)[1],121)
  local.watchPrefs.auto=false
  total=155
  await tick()
  assert.equal(appends,2)
  assert.equal(removed,running)
  console.log(work.platform,"定时净增触发、重复检测、部分同步及异常保留基准通过")
}
async function preview(){
  const url="https://www.xiaohongshu.com/explore/abcdef0123456789?xsec_token=mock"
  const work=identify(url)
  const event={addListener(){},removeListener(){}},listeners=new Set(),changes=[],session={}
  let active=1,switched=false,scans=0,writes=0,other=false
  const tabs={
    get:async id=>({id,windowId:7,active:id===active,title:"样本",url:id===1?"chrome://extensions/":other?"https://example.org":url}),
    query:async opts=>opts.active?[await tabs.get(active)]:[await tabs.get(2)],
    update:async(id,opts)=>{
      assert(opts.active)
      active=id
      changes.push(id)
      for(const f of listeners)f({tabId:id,windowId:7})
    },
    onActivated:{addListener:f=>listeners.add(f),removeListener:f=>listeners.delete(f)}
  }
  const chrome={tabs,runtime:{onMessage:event,onStartup:event,onInstalled:event,sendNativeMessage(){writes++}},
    alarms:{onAlarm:event},scripting:{executeScript:async()=>[{result:{url,count:2}}]},
    storage:{session:{get:async()=>structuredClone(session),set:async x=>Object.assign(session,structuredClone(x))},
      local:{set(){writes++}}}}
  const data=()=>({url,candidates:2,items:[{text:"仅在本次试采",siteId:"1"},{text:"@朋友",isReply:true,siteId:"2"}]})
  const ctx=vm.createContext({chrome,BowlPulse,SBRows,URL,BowlScanner:()=>({
    scrapeActiveComments:async()=>data(),collectThread:async({receive})=>{
      scans++
      assert.equal(active,2)
      const last=data()
      receive(last)
      if(switched)await tabs.update(3,{active:true})
      return {last,reason:"未发现更多可操作项"}
    }})})
  vm.runInContext(fs.readFileSync("pulse-worker.js","utf8").replace(/^import .*$/gm,""),ctx)
  await ctx.run("trial")
  await ctx.run("expand",work.key,2)
  assert.deepEqual(changes,[2,1])
  assert.match(session.pulseTrial[0].result,/主评 1 · 回复 1.*\n平台 2 · 条数一致/)
  assert.doesNotMatch(JSON.stringify(session),/xsec_token|仅在本次试采|@朋友/)
  switched=true
  await ctx.run("expand",work.key,2)
  assert.equal(active,3)
  other=true
  await ctx.run("expand",work.key,2)
  assert.match(session.pulseTrial[0].result,/未完成/)
  assert.equal(scans,2)
  assert.equal(listeners.size,0)
  assert.equal(writes,0)
  console.log("试采不入库、切页返回、用户接管和错页拦截通过")
}
Promise.all(["https://www.bilibili.com/video/BV1234567890",
  "https://www.douyin.com/jingxuan?modal_id=123456789",
  "https://www.xiaohongshu.com/explore/abcdef0123456789?xsec_token=mock"].map(scheduled)).then(preview).catch(e=>{console.error(e);process.exitCode=1})
