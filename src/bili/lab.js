import {parts,tracks,read,SubtitleError} from "./subtitles.js"
const el=id=>document.getElementById(id)
const input=el("bv"),part=el("part"),lang=el("lang")
let pages=[],languages=[],output,seq=0
function fill(select,labels){
  select.replaceChildren(...labels.map((name,i)=>new Option(name,String(i))))
  select.disabled=!labels.length
}
function reset(level){
  ++seq
  if(level===0){pages=[]; fill(part,[]);el("next").disabled=true}
  if(level<=1){languages=[]; fill(lang,[])}
  el("report").textContent=""
  el("diff").hidden=el("verify").disabled=true
  output=null
  el("txt").disabled=el("srt").disabled=true
  el("preview").textContent=""
  el("result").textContent="等待读取"
  return seq
}
async function run(level){
  const id=reset(level)
  el("result").textContent="正在读取…"
  try{
    if(!level){
      const {list,page}=await parts(input.value)
      if(id!==seq)return
      pages=list
      fill(part,list.map(p=>"P"+p.page+" · "+p.title))
      part.selectedIndex=list.findIndex(p=>p.page===page)
    }
    const p=pages[part.selectedIndex]
    el("next").disabled=part.selectedIndex+1>=pages.length
    if(level<=1){
      const list=await tracks(p)
      if(id!==seq)return
      languages=list
      fill(lang,list.map(t=>t.name))
    }
    const track=languages[lang.selectedIndex]
    const data=await read(track)
    if(id!==seq)return
    output=data
    el("verify").disabled=busy
    el("result").textContent=data.id+" · CID "+p.cid+" · "+track.name+" · "+data.count+" 段"
    el("preview").textContent=data.srt
    el("txt").disabled=el("srt").disabled=false
  }catch(e){
    if(id!==seq)return
    const msg=e instanceof SubtitleError?e.message:"地址或响应格式异常"
    el("result").textContent=(e.kind==="failed"||!e.kind?"读取失败 · ":"")+msg
  }
}
input.oninput=()=>reset(0)
document.querySelector("form").onsubmit=e=>{e.preventDefault();run(0)}
part.onchange=()=>run(1)
el("next").onclick=()=>{part.selectedIndex++;run(1)}
lang.onchange=()=>run(2)
for(const fmt of ["txt","srt"])el(fmt).onclick=async()=>{
  const data=output
  if(!data)return
  const url=URL.createObjectURL(new Blob([data[fmt]],{type:"text/plain;charset=utf-8"}))
  try{
    const filename=data.filename+"."+fmt
    const download=await chrome.downloads.download({url,filename:"B站字幕/"+filename,conflictAction:"uniquify"})
    const check=async()=>{
      const [item]=await chrome.downloads.search({id:download})
      if(item?.state==="in_progress")return setTimeout(check,500)
      if(data===output)el("result").textContent=item?.state==="complete"?"已保存 "+filename:"下载中断"
      URL.revokeObjectURL(url)
    }
    await check()
  }catch{
    URL.revokeObjectURL(url)
    if(data===output)el("result").textContent="下载失败，请检查下载设置"
  }
}
import {compare} from "./compare.js"
let busy=false
const pct=n=>(100*n).toFixed(1)+"%"
el("verify").onclick=async()=>{
  if(!output||busy)return
  const data=output,p=pages[part.selectedIndex]
  busy=el("verify").disabled=true
  el("diff").hidden=true
  el("report").textContent="正在获取本分 P 音轨并使用 SenseVoice 转写…"
  try{
    const r=await chrome.runtime.sendMessage({action:"transcribeAudio",bvid:p.bvid,cid:p.cid})
    if(output!==data)return
    if(!r?.success)throw Error("转写失败，请在侧栏检查本地服务与视频播放权限")
    const m=compare(data.cues,r.chunks,p.duration,r.duration)
    el("report").textContent=(m.score===null?"长视频仅分段核对":"全文相似度 "+pct(m.score))+
      " · 字幕 "+m.source+" 字 · 转写 "+m.asr+" 字 · "+m.end.toFixed(1)+" 秒 · "+m.windows.length+" 段。仅供核对，不代表准确率。"
    el("segments").textContent=m.windows.map(w=>Math.round(w.start)+"–"+Math.round(w.stop)+" 秒 · "+pct(w.score)+"\n字幕  "+w.text+"\n转写  "+w.asr).join("\n\n")
    el("diff").hidden=false
  }catch(e){
    if(output===data)el("report").textContent=e.message
  }finally{
    busy=false
    el("verify").disabled=!output
  }
}
