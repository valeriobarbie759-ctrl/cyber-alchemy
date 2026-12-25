import {parts,query,tracks,read} from "./subtitles.js"

const bv=/^BV[\da-zA-Z]{10}$/
const digits=s=>/^\d+$/.test(s||"")
export function parse(raw){
  const text=raw.trim()
  if(bv.test(text)||/^av\d+$/.test(text))return {type:"video",url:text}
  let u
  try{u=new URL(text.includes("://")?text:"https://"+text)}catch{return null}
  if(!/^https?:$/.test(u.protocol)||u.username||u.password||u.port)return null
  u.protocol="https:"
  const host=u.hostname,path=u.pathname,q=k=>u.searchParams.get(k)
  if(host==="b23.tv")return {type:"short",url:u.href}
  if(!/(^|\.)bilibili\.com$/.test(host))return null
  const mid=path.match(/^\/(\d+)/)?.[1]
  const fid=q("fid")||q("media_id")||path.match(/\/ml(\d+)/)?.[1]
  const season=path.match(/\/lists\/(\d+)/)?.[1]||q("sid")||q("series_id")
  let type
  if(/^\/history(?:\/|$)/.test(path))type="history"
  else if(host==="search.bilibili.com")type="search"
  else if(path.includes("favlist")||fid)type="favorite"
  else if(host==="space.bilibili.com" && mid && season)type="collection"
  else if(host==="space.bilibili.com" && mid)type="user"
  else if(/^\/video\/(?:BV\w{10}|av\d+)\/?$/.test(path))type="video"
  else return null
  return {type,url:u.href,mid,fid,season,series:q("type")==="series"||!!q("series_id")}
}
function item(info,p){
  return {...p,title:info.title+(info.list.length>1?" - P"+p.page+" "+p.title:""),
    replyTotal:info.replyTotal,cover:info.cover,description:info.description,author:info.author,mid:info.mid,publishDate:info.publishDate}
}
export async function resolve(v){
  if(v.part)return v.part
  const info=await parts(v.bvid)
  const p=v.cid?info.list.find(p=>p.cid===v.cid):info.list.find(p=>p.page===v.page)
  if(!p || p.page!==v.page)throw Error("分 P 已变化，请重新添加作品")
  Object.assign(v,item(info,p),{part:p})
  return p
}
export async function prepare(v){
  const p=await resolve(v)
  v.tracks=(await tracks(p)).map((t,i)=>({...t,trackId:String(i),lan_doc:t.name}))
  await choose(v,v.tracks[0])
}
export async function choose(v,track){
  const id=track.trackId
  const data=v.trackCache[id]??await read(track)
  v.trackCache[id]=data
  Object.assign(v,{selectedTrackId:id,subtitleText:data.txt,srtContent:data.srt,isTranscribed:false,direct:true,status:"ok"})
}
export function historyItem(row){
  const h=row.history
  if(h?.business!=="archive"||!bv.test(h.bvid))return null
  const page=Number(h.page||1)
  if(!Number.isSafeInteger(page)||page<1)return null
  return {bvid:h.bvid,page,cid:Number(h.cid)||0,title:row.title+(page>1?" - P"+page:""),author:row.author_name,mid:Number(row.author_mid)||0}
}
function summary(v){
  const bvid=v.bvid||v.bv_id
  if(!bv.test(bvid))return null
  return {bvid,title:v.title,author:v.upper?.name||v.author,mid:Number(v.upper?.mid||v.mid)||0,publishDate:v.pubdate||v.pubtime||v.created}
}
async function visible(source){
  const [tab]=await chrome.tabs.query({active:true,currentWindow:true})
  const current=parse(tab?.url||"")
  if(!current || current.type!==source.type || current.url!==source.url)throw Error("请切到对应列表，点「当前页」再添加")
  const [{result}]=await chrome.scripting.executeScript({target:{tabId:tab.id},args:[tab.url],func:expected=>{
    if(location.href!==expected)return []
    const items=new Map()
    for(const a of document.querySelectorAll('a[href*="/video/"]')){
      const u=new URL(a.href)
      const bvid=u.pathname.match(/^\/video\/(BV[\da-zA-Z]{10})\/?$/)?.[1]
      if(!bvid||!/(^|\.)bilibili\.com$/.test(u.hostname)||!a.getClientRects().length)continue
      const page=Number(u.searchParams.get("p")||1)
      if(!Number.isSafeInteger(page)||page<1)continue
      const key=bvid+"-"+page,title=(a.title||a.textContent||"").trim().slice(0,160)
      if(!items.has(key)||a.title)items.set(key,{bvid,page,title:title||bvid})
    }
    return [...items.values()]
  }})
  if(!result?.length)throw Error("当前页未发现视频，请检查登录和列表加载状态")
  return result
}
let cursor=null
export function resetHistory(){cursor=null}
export async function collect(type,raw,add,progress,stopped=()=>false){
  const src=parse(raw)
  if(!src||src.type!==(type==="selection"?"video":type))throw Error("链接与所选类型不符，请使用自动识别或重新读取当前页")
  if(type==="video"||type==="selection"){
    const info=await parts(src.url)
    for(const p of info.list)if(type==="selection"||info.page===p.page)add(item(info,p))
    return ""
  }
  if(type==="history"){
    const u=new URL(src.url)
    if(u.searchParams.get("keyword")||u.searchParams.get("business")||u.pathname.includes("search")){
      for(const row of await visible(src))add(row)
      return "仅当前页已加载视频"
    }
    const args=new URLSearchParams({ps:"30",type:"archive",...cursor})
    const data=await query("web-interface/history/cursor?"+args)
    if(!Array.isArray(data.list))throw Error("历史列表格式发生变化")
    for(const row of data.list){const v=historyItem(row);if(v)add(v)}
    const c=data.cursor
    const next=c && digits(c.max)&&digits(c.view_at)&&Number(c.view_at)>0?
      {max:String(c.max),view_at:String(c.view_at),business:String(c.business||"archive")}:null
    cursor=data.list.length && JSON.stringify(next)!==JSON.stringify(cursor)?next:null
    return cursor?"再点添加读取更早的 30 条":"已到末尾，下次从最新开始"
  }
  if(type==="search" || type==="favorite"&&!digits(src.fid)){
    for(const row of await visible(src))add(row)
    return "仅当前页已加载视频"
  }
  if(type==="user")return uploads(src,add,progress,stopped)
  let seen=new Set()
  for(let page=1; ;page++){
    if(stopped())return "已停止，保留已读取的内容"
    progress(page)
    let rows,more
    try{
      if(type==="favorite"){
        const d=await query("v3/fav/resource/list?media_id="+src.fid+"&ps=20&pn="+page)
        rows=d.medias;more=d.has_more
      }else if(type==="collection"&&digits(src.season)){
        const d=await query(src.series?
          "series/archives?mid="+src.mid+"&series_id="+src.season+"&pn="+page+"&ps=30":
          "polymer/web-space/seasons_archives_list?mid="+src.mid+"&season_id="+src.season+"&page_num="+page+"&page_size=30")
        rows=d.archives;more=page*30<d.page?.total
      }
      if(!Array.isArray(rows))throw Error("列表格式变化")
    }catch(e){
      if(seen.size)return "列表中断，已保留前 "+(page-1)+" 页，请检查登录或页面结构"
      for(const row of await visible(src))add(row)
      return "接口不可用，仅添加当前页已加载视频"
    }
    const before=seen.size
    for(const row of rows){
      const v=summary(row)
      if(v&&!seen.has(v.bvid)){seen.add(v.bvid);add(v)}
    }
    if(!more||!rows.length)return ""
    if(seen.size===before)return "列表重复或结构变化，已停止"
    await new Promise(r=>setTimeout(r,450))
  }
}

// Read the author's video tab in an isolated temporary page. The homepage
// also includes recommendations and other media, so never count those as uploads.
async function uploads(src,add,progress,stopped){
  const url="https://space.bilibili.com/"+src.mid+"/upload/video"
  const tmp=await chrome.tabs.create({url,active:false})
  const seen=new Set()
  let page=1,total=0,previous=""
  try{
    while(!stopped()){
      progress(page)
      let data
      for(let poll=0;poll<24&&!stopped();poll++){
        await new Promise(r=>setTimeout(r,500))
        const tab=await chrome.tabs.get(tmp.id)
        if(tab.active)throw Error("临时投稿页已被接管")
        if(!tab.url?.startsWith(url))continue
        const [{result}]=await chrome.scripting.executeScript({target:{tabId:tmp.id},args:[url],func:base=>{
          if(location.origin+location.pathname!==base)return null
          const area=document.querySelector("main,[role=main]")||document.body
          const items=new Map()
          for(const a of area.querySelectorAll('a[href*="/video/BV"]')){
            const u=new URL(a.href)
            const bvid=u.pathname.match(/^\/video\/(BV[\da-zA-Z]{10})\/?$/)?.[1]
            if(!bvid||u.hostname!=="www.bilibili.com")continue
            const title=(a.title||a.textContent||"").trim().slice(0,160)
            if(!items.has(bvid)||a.title||title.length>items.get(bvid).title.length)items.set(bvid,{bvid,title})
          }
          const info=area.innerText.match(/共\s*(\d+)\s*页\s*\/\s*([\d,]+)\s*个/)
          const next=[...area.querySelectorAll("button")].find(b=>b.innerText.trim()==="下一页"&&!b.disabled)
          return {rows:[...items.values()],pages:Number(info?.[1]),total:Number(info?.[2].replaceAll(",","")),next:!!next}
        }})
        if(!result?.rows.length)continue
        const signature=result.rows.map(v=>v.bvid).join()
        if(signature===previous)continue
        if(data?.signature===signature){data=result;previous=signature;break}
        data={...result,signature}
      }
      if(stopped())return "已停止，保留已读取的投稿"
      if(!data||data.signature)throw Error("投稿页未加载完成")
      total=data.total||total
      const before=seen.size
      for(const row of data.rows)if(!seen.has(row.bvid)){
        seen.add(row.bvid)
        add({...row,mid:Number(src.mid)})
      }
      if(!data.next || page>=data.pages || total && seen.size>=total)break
      if(seen.size===before)throw Error("投稿页重复")
      const [{result}]=await chrome.scripting.executeScript({target:{tabId:tmp.id},args:[url],func:base=>{
        if(location.origin+location.pathname!==base)return false
        const next=[...(document.querySelector("main,[role=main]")||document.body).querySelectorAll("button")].find(b=>b.innerText.trim()==="下一页"&&!b.disabled)
        next?.click()
        return !!next
      }})
      if(!result)throw Error("翻页按钮不可用")
      page++
    }
    return total?"投稿 "+seen.size+"/"+total+(seen.size!==total?"，请核对差额":""):"已读取 "+seen.size+" 个投稿，页面未提供总数"
  }catch(e){
    if(seen.size)return "投稿读取中断，已保留 "+seen.size+" 项"
    throw e
  }finally{
    const tab=await chrome.tabs.get(tmp.id).catch(()=>null)
    if(tab&&!tab.active&&(tab.url?.startsWith(url)||tab.pendingUrl===url))await chrome.tabs.remove(tmp.id).catch(()=>{})
  }
}
