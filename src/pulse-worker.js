import "./pulse.js"
import "./comment-rows.js"
import "./comment-scan.js"
import {query} from "./bili/subtitles.js"

const {identify,urlFor,sample,labels}=BowlPulse
const {collectThread,scrapeActiveComments}=BowlScanner({
  sourceKey:()=>"",SBDiag:{warn(){}}
})
const name="bowl-comment-pulse"
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
let running=false,progress="",stop=false
const native=async msg=>{
  const res=await chrome.runtime.sendNativeMessage("com.doudaowanli.local",msg).catch(()=>null)
  if(!res?.ok)throw Error("本机服务未连接或笔记不可写")
  return res
}
const config=async()=>{
  const {watchPrefs={}}=await chrome.storage.local.get("watchPrefs")
  return {hours:watchPrefs.hours||0,threshold:watchPrefs.threshold||10,auto:!!watchPrefs.auto}
}
async function alarm(hours){
  const a=await chrome.alarms.get(name)
  if(hours && a?.periodInMinutes!==hours*60)
    await chrome.alarms.create(name,{periodInMinutes:hours*60,delayInMinutes:hours*60})
  if(!hours && a)await chrome.alarms.clear(name)
}
async function status(){
  const {watchState={},watchReport=""}=await chrome.storage.local.get(["watchState","watchReport"])
  const prefs=await config()
  const a=await chrome.alarms.get(name)
  return {ok:true,prefs,state:watchState,running,report:running?progress:watchReport,next:a?.scheduledTime}
}
async function inspect(tab,work){
  const [{result}={}]=await chrome.scripting.executeScript({target:{tabId:tab.id},args:[work.platform],func:platform=>{
    const text=el=>(el?.textContent||"").replace(/[,\s]/g,"")
    const scope=platform==="douyin"?document.querySelector('[data-e2e="comment-list"]'):
      document.querySelector(".note-container .comments-container,.comments-container,.note-scroller")
    const header=text(scope).slice(0,120).match(/^(?:共(\d+)条评论|全部评论[（(](\d+)[）)]|评论[（(](\d+)[）)])/)
    const label=platform==="douyin"?document.querySelector('[data-e2e="feed-active-video"] [data-e2e="feed-comment-count"],[data-e2e="detail-comment-count"],[data-e2e="feed-active-video"] [data-e2e="feed-comment-icon"]') :
      document.querySelector('.note-container .interact-container .chat-wrapper .count,.interact-container .chat-wrapper .count')
    const value=header?.slice(1).find(Boolean) || text(label)
    return {url:location.href,count:/^\d+$/.test(value)?Number(value):null}
  }})
  if(identify(result?.url)?.key!==work.key)throw Error("作品页不匹配")
  return result.count
}
// Only explicit actions may bring a tab forward. Never follow the user to another tab.
async function visibleScan(tab,origin,scan,activating=()=>{}){
  if(!origin || origin.id===tab.id || origin.windowId!==tab.windowId)return scan()
  const [from,target]=await Promise.all([chrome.tabs.get(origin.id),chrome.tabs.get(tab.id)])
  if(!from.active || from.url!==origin.url || target.windowId!==from.windowId || target.url!==tab.url || stop)
    throw Error("作品或当前标签已切换")
  let left=false
  const changed=info=>{if(info.windowId===origin.windowId && info.tabId!==tab.id)left=true}
  chrome.tabs.onActivated.addListener(changed)
  try{
    activating()
    await chrome.tabs.update(tab.id,{active:true})
    return await scan()
  }finally{
    const [now,back]=await Promise.all([tab.id,origin.id].map(id=>chrome.tabs.get(id).catch(()=>null)))
    chrome.tabs.onActivated.removeListener(changed)
    if(!left && now?.active && now.url===tab.url && back && back.url===origin.url &&
       back.windowId===origin.windowId && now.windowId===back.windowId)
      await chrome.tabs.update(back.id,{active:true}).catch(()=>{})
  }
}
async function temporary(work,fn,open,origin){
  let url=urlFor(work)
  // A currently open note may require the original navigation parameters. Never persist them.
  if(work.platform==="xiaohongshu" && open && identify(open.url)?.key===work.key){
    const live=new URL(open.url)
    if(live.origin==="https://www.xiaohongshu.com" && !live.username && !live.password &&
       ["/explore/","/discovery/item/"].some(p=>live.pathname===p+work.id.slice("xiaohongshu_".length)))url=open.url
  }
  const t=await chrome.tabs.create({url:"about:blank",active:false})
  const redirected=tab=>work.platform==="xiaohongshu" && tab?.url?.startsWith("https://www.xiaohongshu.com/404")
  let taken=false,activating=false
  const on=info=>{
    if(info.tabId!==t.id)return
    if(activating)activating=false
    else taken=true
  }
  chrome.tabs.onActivated.addListener(on)
  try{
    await chrome.tabs.update(t.id,{muted:true})
    if(taken)throw Error("临时页已接管")
    await chrome.tabs.update(t.id,{url})

    for(let i=0;i<24&&!stop&&!taken;i++){
      await sleep(600)
      const page=await chrome.tabs.get(t.id)
      if(redirected(page))throw Error("请从小红书正常打开该笔记后重试")
      if(page.status==="complete" && identify(page.url)?.key===work.key && !page.active)
        return await visibleScan(page,origin,()=>fn(page,()=>taken||stop),()=>{activating=true})
    }
    throw Error("请打开对应作品后再检测")
  }finally{
    chrome.tabs.onActivated.removeListener(on)
    const page=await chrome.tabs.get(t.id).catch(()=>null)
    if(!taken&&page&&!page.active&&(page.url==="about:blank"||redirected(page)||identify(page.url)?.key===work.key))
      await chrome.tabs.remove(t.id).catch(()=>{})
  }
}
async function total(work,open){
  if(work.platform==="bilibili"){
    const bv=work.id.split("-P")[0]
    const data=await query("web-interface/view?bvid="+bv)
    if(data.bvid!==bv)throw Error("作品页不匹配")
    return data.stat?.reply
  }
  if(open)return inspect(open,work)
  return temporary(work,async(tab,cancelled)=>{
    for(let i=0;i<6&&!cancelled();i++){
      const n=await inspect(tab,work)
      if(n!=null)return n
      await sleep(800)
    }
    throw Error("仅显示约数或需打开作品")
  })
}
async function readDiscussion(work,tab,cancelled,preview=false){
  const map=new Map(),start=Date.now(),limit=preview?300:10000
  let expanded=0,initial=null,blocked=0
  const outcome=await collectThread({tab,limit,count:()=>map.size,
    cancelled:()=>cancelled()||Date.now()-start>(preview?90000:150000),
    receive:data=>{
      if(identify(data.url)?.key!==work.key||data.restricted)throw Error("作品变化或受限")
      SBRows.merge(map,data.items)
      initial??=map.size
      expanded+=data.expanded||0
      blocked=(data.blocked||0)+(data.tailCheck?.replies?.unconfirmed||0)
    },progress:text=>{progress=(preview?"试采 · ":"同步 · ")+text}})
  return {map,outcome,initial,expanded,blocked}
}
function foldSummary(map){
  const rows=[...map.values()].filter(c=>c.folded)
  const n=rows.reduce((sum,c)=>sum+(c.foldCount||0),0)
  return rows.length?"仍折叠 "+rows.length+" 楼"+(n?"（标注 "+n+" 条）":""):""
}
function auditScan(map,outcome,n){
  const last=outcome.last,tail=last?.tailCheck
  const folded=[...map.values()].filter(c=>c.folded).length
  const skipped=Math.max(0,(last?.candidates||0)-(last?.items?.length||0))
  const reasons=[]
  if(n==null)reasons.push("总数未知")
  else if(n!==map.size)reasons.push(n>map.size?"少 "+(n-map.size):"多 "+(map.size-n))
  if(last?.siteTotal && last.siteTotal!==n)reasons.push("页面总数变化")
  if(last?.notice)reasons.push(last.notice)
  if(last?.obscured)reasons.push("按钮不可点击 "+last.obscured)
  if(skipped)reasons.push("未解析 "+skipped)
  if(folded)reasons.push(foldSummary(map))
  if(outcome.reason.includes("未响应")||last?.blocked)reasons.push("展开未响应")
  if(map.size>10000)reasons.push("超过同步上限")
  const stats=tail?.replies
  if(stats?.other)reasons.push("待核实的更多入口 "+stats.other)
  const tailText=tail?(tail.noMore?"页面提示已到底":tail.end?"已滚到底，未见结束提示":"未滚到底")+
    (tail.retried?" · 已重试加载":"")+
    (stats?.requested?"\n展开按钮标注 "+stats.requested+" 条":"")+
    (stats?.responded?" · 观察到回复增加 "+stats.responded+" 次":""):""
  return {complete:!reasons.length,detail:reasons.join(" · ")||"条数一致",tailText}
}
async function previewTab(key,id){
  const [origin]=await chrome.tabs.query({active:true,currentWindow:true})
  const tab=await chrome.tabs.get(id)
  const w=identify(tab.url)
  if(!w||w.key!==key||tab.discarded)throw Error("作品已切换")
  const {map,outcome,initial,expanded,blocked}=await visibleScan(tab,origin,()=>readDiscussion(w,tab,()=>stop,true))
  const n=outcome.last?.siteTotal||await total(w,tab).catch(()=>null)
  const {detail,tailText}=auditScan(map,outcome,n)
  const replies=[...map.values()].filter(row=>row.isReply).length
  const status=stop?"已停止":outcome.reason==="已停止"?"已超时":outcome.reason
  return "试采 "+(initial??0)+" → "+map.size+" · 主评 "+(map.size-replies)+" · 回复 "+replies+
    "\n平台 "+(n??"未知")+" · "+detail+" · 末次可读 "+(outcome.last?.items.length??0)+
    (tailText?"\n"+tailText:"")+
    "\n点击 "+expanded+" 次 · 未响应 "+blocked+" · "+status
}
async function syncComments(work,n,open,origin){
  const {map,outcome:result}=await temporary(work,async(tab,cancelled)=>{
    const scan=await readDiscussion(work,tab,cancelled)
    if(cancelled()||scan.outcome.reason==="已停止")throw Error("同步已停止或超时")
    return scan
  },open,origin)
  if(result.last?.notice)throw Error(result.last.notice)
  if(!map.size||stop)throw Error("没有读到评论，请从作品页采集")
  const rows=SBRows.order(map).slice(0,10000).map(k=>map.get(k)).filter(c=>c.text&&!SBRows.plainMention(c))
    .map(c=>({...SBRows.context(map,c),siteId:c.siteId,user:c.user,text:c.text,isReply:c.isReply,replyTo:c.replyTo,time:c.time}))
  const {complete,detail,tailText}=auditScan(map,result,n)
  const res=await native({action:"watchAppend",key:work.key,rows,platformTotal:result.last?.siteTotal||n,
    raw:map.size,pending:!complete})
  return {...res,complete,detail:[detail,tailText].filter(Boolean).join(" · "),raw:map.size}
}
async function trial(){
  const tabs=await chrome.tabs.query({currentWindow:true})
  const lines=[]
  for(const tab of tabs){
    const w=identify(tab.url)
    if(!w||tab.discarded||stop)continue
    try{
      const data=await scrapeActiveComments(null,tab)
      if(!data||identify(data.url)?.key!==w.key)throw Error()
      const count=await total(w,tab).catch(()=>null)
      const unique=new Map()
      SBRows.merge(unique,data.items)
      const note=[foldSummary(unique),data.notice].filter(Boolean).join(" · ")
      lines.push({id:data.notice?null:tab.id,key:w.key,title:labels[w.platform]+" · "+tab.title.slice(0,16),counts:"初读平台 "+(count??"未知")+" · 可读 "+data.items.length+(unique.size===data.items.length?"":" · 去重后 "+unique.size)+(note?" · "+note:"")})
    }catch{lines.push({title:labels[w.platform],counts:"无法读取"})}
  }
  return lines.length?lines:"请先打开一个作品详情页"
}
async function run(mode,key,tabId){
  if(running)return
  running=true
  stop=false
  progress="正在读取作品…"
  const testing=mode==="trial"||mode==="expand"
  let report=testing?"试读失败，请重新打开作品":"检测失败，请检查本机服务"
  try{
    if(mode==="trial"){report=await trial();return}
    if(mode==="expand"){
      const saved=(await chrome.storage.session.get("pulseTrial")).pulseTrial
      const item=Array.isArray(saved)&&saved.find(t=>t.id===tabId&&t.key===key)
      if(!item)return
      try{item.result=await previewTab(key,tabId)}
      catch{item.result="试采未完成，请检查作品是否切换或受限"}
      report=saved
      return
    }
    await chrome.storage.session.remove("pulseTrial")
    const [origin]=mode==="sync"?await chrome.tabs.query({active:true,currentWindow:true}):[]
    const {works,vault}=await native({action:"watchLibrary"})
    if(!Array.isArray(works))throw Error()
    const prefs=await config()
    if(mode==="timer"&&!prefs.hours){report="定时检测已关闭";return}
    const {watchState={}}=await chrome.storage.local.get("watchState")
    const tabs=await chrome.tabs.query({})
    const list=works.filter(w=>!key||w.key===key)
    let good=0,failed=0,added=0
    for(const [i,w] of list.entries()){
      if(stop || (mode==="timer"&&!(await config()).hours)) {stop=true;break}
      progress="正在检查 "+(i+1)+" / "+list.length
      let s=watchState[w.key]||{}
      try{
        const open=tabs.find(t=>!t.discarded&&identify(t.url)?.key===w.key)
        const count=await total(w,open)
        s=sample(s,w,count,Date.now())
        if(!stop&&(mode==="sync"||(mode==="timer"&&prefs.auto&&s.delta>=prefs.threshold&&(await config()).auto))){
          const out=await syncComments(w,count,open,origin)
          added+=out.added
          s.lastSync="读到 "+out.raw+" · 补入 "+out.added+(out.complete?"":" · 待核对 · "+out.detail)
          if(out.viewWarning)s.lastSync+=" · "+out.viewWarning
          s.synced=Date.now()
          s.pending=!out.complete
          if(out.complete){s.base=count;s.delta=0}
          if(out.note)w.note=out.note
        }
        if(s.pending)failed++
        else good++
      }catch(e){
        failed++
        s.error=/^(页面需要验证|作品|临时|请打开|请从小红书|仅显示|平台未|同步已|没有读到|本机服务)/.test(e.message)?e.message:"读取失败，请检查登录和页面"
      }
      watchState[w.key]={...s,title:w.title,vault,note:w.note}
      await chrome.storage.local.set({watchState})
      if(i+1<list.length&&!stop)await sleep(900)
    }
    if(!key&&!stop){
      const keys=new Set(works.map(w=>w.key))
      for(const k of Object.keys(watchState))if(!keys.has(k))delete watchState[k]
      await chrome.storage.local.set({watchState})
    }
    report=(stop?"已停止 · ":"")+(list.length?"成功 "+good+" · 需核对 "+failed+" · 补入 "+added:"未找到已归档作品")
  }finally{
    try{
      if(testing)await chrome.storage.session.set({pulseTrial:report})
      else await chrome.storage.local.set({watchReport:report})
    }finally{running=false}
  }
}
async function request(msg){
  if(msg.mode==="prefs"){
    const {hours,threshold,auto}=msg
    if(![0,6,12,24,72].includes(hours)||![5,10,20,50,100].includes(threshold))throw Error()
    await chrome.storage.local.set({watchPrefs:{hours,threshold,auto:!!auto&&!!hours}})
    await alarm(hours)
  }else if(msg.mode==="stop")stop=true
  else if(["check","trial","expand","sync"].includes(msg.mode)&&!running){
    if(msg.mode==="sync"&&!msg.key)throw Error()
    run(msg.mode,msg.key,msg.tabId).catch(()=>{})
  }
  return {...await status(),trial:(await chrome.storage.session.get("pulseTrial")).pulseTrial}
}
chrome.runtime.onMessage.addListener((msg,sender,send)=>{
  if(msg?.action!=="pulse"||sender.id!==chrome.runtime.id||sender.url!==chrome.runtime.getURL("sidepanel.html"))return
  request(msg).then(send,()=>send({ok:false}))
  return true
})
chrome.alarms.onAlarm.addListener(a=>{if(a.name===name)run("timer").catch(()=>{})})
const restore=()=>config().then(p=>alarm(p.hours))
chrome.runtime.onStartup.addListener(restore)
chrome.runtime.onInstalled.addListener(restore)
