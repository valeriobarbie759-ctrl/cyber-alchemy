import {parts} from "./subtitles.js"

// Resolve the part again before reading the snapshot. Never fall back to P1.
export async function snapshot(item, lookup=parts, request=fetch){
  if(item.platform!=="bilibili" || !/^BV[0-9A-Za-z]{10}-P[1-9]\d*$/.test(item.id))
    throw Error("作品编号异常，跳过弹幕")
  const info=await lookup(item.url)
  const part=info.list.find(p=>p.page===info.page)
  if(!part || part.bvid+"-P"+part.page!==item.id || !Number.isSafeInteger(part.cid) || part.cid<1 ||
    (item.cid && Number(item.cid)!==part.cid) || (!item.cid && (item.srt||item.subtitle||item.media)))
    throw Error("无法确认字幕和弹幕属于同一分 P，请重新添加作品")
  const r=await request("https://api.bilibili.com/x/v1/dm/list.so?oid="+part.cid,{
    credentials:"include",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(12000)})
  if(!r.ok){
    const blocked=[401,403,412,429].includes(r.status)
    throw Object.assign(Error("弹幕请求 HTTP "+r.status+(blocked?"，本批停止请求弹幕":"")),{blocked})
  }
  const max=4*1024*1024
  if(Number(r.headers.get("content-length"))>max)throw Error("弹幕响应过大")
  if((r.headers.get("content-type")||"").includes("text/html"))
    throw Object.assign(Error("弹幕接口返回网页，本批停止请求弹幕"),{blocked:true})
  const reader=r.body.getReader()
  let bytes="",size=0
  for(;;){
    const {done,value}=await reader.read()
    if(done)break
    if((size+=value.length)>max){await reader.cancel();throw Error("弹幕响应过大")}
    for(let i=0;i<value.length;i+=16384)bytes+=String.fromCharCode(...value.subarray(i,i+16384))
  }
  if(!bytes)throw Error("弹幕响应为空")
  return {id:item.id,cid:part.cid,bytes:btoa(bytes)}
}
