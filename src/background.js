import "./pulse-worker.js"
// Extension worker. Browser login is used on the original platform only.
import {query} from "./bili/subtitles.js"
import "./batch-media.js"

chrome.sidePanel.setPanelBehavior({openPanelOnActionClick:true}).catch(()=>{})
const base="http://127.0.0.1:18765"
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
function progress(progress,message){
  chrome.runtime.sendMessage({action:"transcribeProgress",progress,message}).catch(()=>{})
}
let streamsProgress=false
async function ready(){
  try{
    const r=await fetch(base+"/health",{signal:AbortSignal.timeout(1500)})
    const health=await r.json()
    streamsProgress=health.streamProgress===true
    return r.ok && health.ok===true
  }catch{return false}
}
async function start(){
  if(await ready())return
  progress(20,"正在启动本地 SenseVoice…")
  const result=await chrome.runtime.sendNativeMessage("com.doudaowanli.local",{action:"start"}).catch(()=>null)
  if(!result?.ok)throw Error("请检查 local_asr 中的自动启动注册")
  for(let n=0;n<30;n++){
    await wait(500)
    if(await ready())return
  }
  throw Error("本地服务启动超时，请检查服务日志")
}
async function audio({bvid,cid}){
  if(!/^BV[\da-zA-Z]{10}$/.test(bvid)||!Number.isSafeInteger(cid)||cid<1)throw Error("作品编号或 CID 无效")
  const view=await query("web-interface/view?bvid="+bvid)
  const page=view.pages?.find(p=>p.cid===cid)
  if(view.bvid!==bvid||!page)throw Error("分 P 不匹配，请重新添加")
  const exclusive=Number(view.rights?.is_upower_exclusive)===1 || Number(view.is_upower_exclusive)===1
  const args=new URLSearchParams({bvid,cid:String(cid),fnval:"16",fourk:"1"})
  const data=await query("player/wbi/playurl?"+args)
  const flagged=value=>value===true||value===1||value==="1"
  if(flagged(data.is_preview)||flagged(data.isPreview))throw Error("仅返回试看内容，请确认当前 B 站账号可完整观看")
  if(flagged(data.is_drm)||data.drm_tech_type>0)throw Error("受保护的音轨不支持直接转写")
  const streams=data.dash?.audio
  if(!Array.isArray(streams)||!streams.length)throw Error(exclusive?"充电作品未返回可用音轨，请确认当前账号的观看权限":"没有可用的完整音轨")
  if(exclusive && !(page.duration>0))throw Error("无法确认充电作品完整时长")
  if(page.duration && !(Number(data.dash.duration)>0))throw Error("无法核对返回音轨的时长")
  if(page.duration && Math.abs(data.dash.duration-page.duration)>3)throw Error("音轨时长与分 P 不符，可能只有试看内容")
  const urls=streams.sort((a,b)=>b.bandwidth-a.bandwidth).flatMap(t=>[t.baseUrl||t.base_url,...(t.backupUrl||t.backup_url||[])])
  const valid=urls.filter(link=>{
    try{
      const u=new URL(link)
      return u.protocol==="https:"&&!u.username&&!u.password&&!u.port&&/(^|\.)(bilivideo\.com|bilivideo\.cn|bilibili\.com)$/.test(u.hostname)
    }catch{return false}
  })
  if(!valid.length)throw Error("未识别到可信的音频地址")
  const video=(Array.isArray(data.dash.video)?data.dash.video:[])
    .filter(t=>!t.drm && !t.drm_info && !t.is_drm)
    .sort((a,b)=>(Number(b.codecid===7)-Number(a.codecid===7))||b.bandwidth-a.bandwidth)
    .flatMap(t=>[t.baseUrl||t.base_url,...(t.backupUrl||t.backup_url||[])]).filter(Boolean)
  return {urls:[...new Set(valid)],duration:page.duration,video,cover:view.pic}
}
async function readProgress(r){
  if(!r.headers.get("content-type")?.includes("application/x-ndjson"))return r.json()
  const reader=r.body.pipeThrough(new TextDecoderStream()).getReader()
  const clock=seconds=>Math.floor(seconds/60)+":"+String(Math.floor(seconds%60)).padStart(2,"0")
  let buffer="",result
  for(;;){
    const {value,done}=await reader.read()
    if(done)break
    const lines=(buffer+value).split("\n")
    buffer=lines.pop()
    for(const line of lines){
      if(!line)continue
      const event=JSON.parse(line)
      if(event.step==="download")progress(25,"正在下载音轨…")
      else if(event.step==="convert")progress(30,"正在转换音频…")
      else if(event.step==="asr"){
        const pct=Math.round(100*event.seconds/event.duration)
        progress(30+69*event.seconds/event.duration,"识别 "+pct+"% · "+clock(event.seconds)+" / "+clock(event.duration)+" · "+event.done+"/"+event.total+" 段")
      }else result=event
    }
  }
  if(!result)throw Error("转写服务连接中断")
  return result
}
async function transcribe(msg){
  const bili=msg.action==="transcribeAudio"
  const platform=bili?"bilibili":msg.platform
  let urls,duration,cookie=""
  if(bili){
    progress(10,"正在读取分 P 音轨…")
    ;({urls,duration}=await audio(msg))
  }else{
    if(!["douyin","xiaohongshu"].includes(platform))throw Error("不支持该平台")
    urls=[...new Set([msg.mediaUrl,...(msg.mediaUrls||[])].filter(link=>link&&BowlMedia.media(platform,link)))]
    if(!urls.length)throw Error("未获取到有效媒体流")
    if(urls.every(link=>link.startsWith("https://")&&("."+new URL(link).hostname).endsWith("."+platform+".com"))){
      const cookies=await chrome.cookies.getAll({url:urls[0]})
      cookie=cookies.map(c=>c.name+"="+c.value).join("; ")
    }
  }
  await start()
  progress(22,streamsProgress?"等待本机服务…":"旧服务转写中 · 重启本机转写服务后可显示分段进度")
  const r=await fetch(base+"/transcribe",{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({streamProgress:true,platform,bvid:bili?msg.bvid:msg.id,cid:msg.cid,audioUrl:urls[0],audioUrls:urls,cookie})})
  const result=await readProgress(r)
  if(!r.ok||!result.success)throw Error(String(result.message||"本地转写失败").replace(/https?:\/\/\S+/g,"[媒体地址]").slice(0,150))
  if(duration && (!Number.isFinite(result.duration)||Math.abs(result.duration-duration)>3))throw Error("实际音频时长异常，已停止匹配")
  progress(100,"转写完成")
  return result
}
chrome.runtime.onMessage.addListener((msg,sender,send)=>{
  if(sender.id!==chrome.runtime.id||!sender.url?.startsWith(chrome.runtime.getURL(""))||
     !["packageMedia","transcribeAudio","transcribeMedia"].includes(msg?.action))return
  const job=msg.action==="packageMedia"?audio(msg):transcribe(msg)
  job.then(send,e=>send({success:false,message:e.message}))
  return true
})
