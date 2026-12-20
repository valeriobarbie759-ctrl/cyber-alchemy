// Extension worker. Browser login is used on the original platform only.
import {query} from "./bili/subtitles.js"
import "./batch-media.js"

chrome.sidePanel.setPanelBehavior({openPanelOnActionClick:true}).catch(()=>{})
const base="http://127.0.0.1:18765"
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
function progress(progress,message){
  chrome.runtime.sendMessage({action:"transcribeProgress",progress,message}).catch(()=>{})
}
async function ready(){
  try{
    const r=await fetch(base+"/health",{signal:AbortSignal.timeout(1500)})
    return r.ok && (await r.json()).ok===true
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
  if(view.rights?.is_upower_exclusive || view.is_upower_exclusive)throw Error("该作品无法完整转写")
  const args=new URLSearchParams({bvid,cid:String(cid),fnval:"16",fourk:"1"})
  const data=await query("player/wbi/playurl?"+args)
  const streams=data.dash?.audio
  if(!Array.isArray(streams)||!streams.length||data.is_preview)throw Error("没有可用的完整音轨")
  if(page.duration && Math.abs(data.dash.duration-page.duration)>3)throw Error("音轨时长与分 P 不符")
  const urls=streams.sort((a,b)=>b.bandwidth-a.bandwidth).flatMap(t=>[t.baseUrl||t.base_url,...(t.backupUrl||t.backup_url||[])])
  const valid=urls.filter(link=>{
    try{
      const u=new URL(link)
      return u.protocol==="https:"&&!u.username&&!u.password&&!u.port&&/(^|\.)(bilivideo\.com|bilivideo\.cn|bilibili\.com)$/.test(u.hostname)
    }catch{return false}
  })
  if(!valid.length)throw Error("未识别到可信的音频地址")
  return {urls:[...new Set(valid)],duration:page.duration}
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
  progress(45,"正在本机转写…")
  const r=await fetch(base+"/transcribe",{method:"POST",headers:{"Content-Type":"application/json"},
    body:JSON.stringify({platform,bvid:bili?msg.bvid:msg.id,cid:msg.cid,audioUrl:urls[0],audioUrls:urls,cookie})})
  const result=await r.json()
  if(!r.ok||!result.success)throw Error(String(result.message||"本地转写失败").replace(/https?:\/\/\S+/g,"[媒体地址]").slice(0,150))
  if(duration && (!Number.isFinite(result.duration)||Math.abs(result.duration-duration)>3))throw Error("实际音频时长异常，已停止匹配")
  progress(100,"转写完成")
  return result
}
chrome.runtime.onMessage.addListener((msg,sender,send)=>{
  if(sender.id!==chrome.runtime.id||!sender.url?.startsWith(chrome.runtime.getURL(""))||
     !["transcribeAudio","transcribeMedia"].includes(msg?.action))return
  transcribe(msg).then(send,e=>send({success:false,message:e.message}))
  return true
})
