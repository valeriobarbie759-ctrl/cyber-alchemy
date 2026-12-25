type Part = { bvid:string, aid:number, page:number, cid:number, title:string, duration:number }
type Track = { part:Part, language:string, name:string, url:string }
type Cue = { from:number, to:number, content:string }
export class SubtitleError extends Error {
  kind:string
  constructor(kind:string, message:string) { super(message); this.kind=kind }
}
function fail(message:string):never { throw new SubtitleError("failed",message) }
function denied():never { throw new SubtitleError("restricted","访问受限，请确认当前浏览器已登录且能观看该分 P") }
function object(value:unknown):Record<string,unknown> {
  if (!value || typeof value!=="object" || Array.isArray(value)) fail("接口返回格式变化")
  return value as Record<string,unknown>
}
function positive(x:unknown):number {
  if(typeof x!=="number" || !Number.isSafeInteger(x) || x<1) fail("分 P 标识异常")
  return x
}
export function target(input:string) {
  let bv=input.trim(), page=1
  if(/^https:\/\//i.test(bv)){
    const u=new URL(bv)
    if(!/^(www\.|m\.)?bilibili\.com$/.test(u.hostname)) fail("请使用 B 站视频链接")
    bv=u.pathname.match(/^\/video\/([^/]+)\/?$/)?.[1] || ""
    page=positive(Number(u.searchParams.get("p")??1))
  }
  if(!/^(?:BV[a-zA-Z0-9]{10}|av[0-9]+)$/.test(bv)) fail("请输入完整 BV 号或视频链接")
  return {bv,page}
}
async function json(url:string, api:boolean):Promise<unknown> {
  try {
    const r=await fetch(url,{cache:api?"no-store":"default",credentials:api?"include":"omit",redirect:"error",signal:AbortSignal.timeout(12000)})
    if([401,403,412,429].includes(r.status)) denied()
    if(!r.ok) fail("请求失败 HTTP "+r.status)
    return await r.json()
  } catch(e) {
    if(e instanceof SubtitleError)throw e
    fail("请求超时、网络异常或响应不是 JSON")
  }
}
export async function query(path:string) {
  const v=object(await json("https://api.bilibili.com/x/"+path,true))
  if([-101,-102,-104,-111,-352,-403,-412,-509,6002003].includes(Number(v.code))) denied()
  if(v.code!==0) fail("接口返回异常 "+String(v.code))
  return object(v.data)
}
export async function parts(input:string) {
  const {bv:id,page}=target(input)
  const v=await query("web-interface/view?"+(id.startsWith("av")?"aid="+id.slice(2):"bvid="+id))
  const bv=String(v.bvid)
  if(!/^BV[a-zA-Z0-9]{10}$/.test(bv) || (id!==bv && id!=="av"+v.aid) || !Array.isArray(v.pages) || !v.pages.length)fail("作品或分 P 信息不匹配")
  const list:Part[]=v.pages.map((item:unknown)=>{
    const p=object(item)
    return {bvid:bv,aid:positive(v.aid),page:positive(p.page),cid:positive(p.cid),title:String(p.part||v.title||bv),
      duration:typeof p.duration==="number"?p.duration:0}
  })
  for(const key of ["page","cid"] as const)
    if(new Set(list.map(p=>p[key])).size!==list.length)fail("分 P 信息重复")
  if(!list.some(p=>p.page===page)) fail("作品中找不到 P"+page)
  const owner=object(v.owner??{})
  return {list,page,replyTotal:Number((v.stat as Record<string,unknown> | undefined)?.reply)||0,cover:String(v.pic||""),title:String(v.title||bv),description:String(v.desc||""),author:String(owner.name||""),mid:Number(owner.mid)||0,publishDate:Number(v.pubdate)||0}
}
export async function tracks(part:Part):Promise<Track[]> {
  // Do not fall back to player/v2. It returned unrelated tracks even with a matching CID.
  const player=await query("player/wbi/v2?aid="+positive(part.aid)+"&cid="+positive(part.cid))
  if(player.cid!==part.cid || (player.aid!=null && player.aid!==part.aid) ||
    (player.bvid!=null && player.bvid!==part.bvid))fail("播放器返回了其他作品或分 P，已停止")
  if(player.need_login_subtitle===true) denied()
  const rows=object(player.subtitle).subtitles
  if(!Array.isArray(rows))fail("字幕列表字段变化")
  if(!rows.length)throw new SubtitleError("empty","该分 P 没有可用字幕，可在主面板使用 SenseVoice 转写")
  const list:Track[]=[]
  for(const item of rows){
    const t=object(item)
    if(typeof t.lan!=="string" || typeof t.subtitle_url!=="string")fail("字幕轨字段变化")
    if(!t.subtitle_url)continue
    const u=new URL(t.subtitle_url.replace(/^\/\//,"https://"))
    if(u.protocol!=="https:" || u.username || u.password || u.port ||
      !/^(?:aisubtitle\.hdslb\.com|(?:[\w-]+\.)+bilibili\.com|(?:[\w-]+\.)+bilivideo\.com)$/.test(u.hostname))
      fail("字幕地址不在已支持的域名内")
    list.push({part,language:t.lan,name:String(t.lan_doc||t.lan),url:u.href})
  }
  if(!list.length)denied()
  const rank=(t:Track)=>/^zh(-CN|-Hans)?$/i.test(t.language)?0:/zh/i.test(t.language)?1:2
  return list.sort((a,b)=>rank(a)-rank(b))
}
function clock(seconds:number) {
  const ms=Math.round(seconds*1000)
  const pad=(v:number,n=2)=>String(Math.floor(v)).padStart(n,"0")
  return pad(ms/3600000)+":"+pad(ms/60000%60)+":"+pad(ms/1000%60)+","+pad(ms%1000,3)
}
export async function read(track:Track){
  const body=object(await json(track.url,false)).body
  if(!Array.isArray(body)||!body.length)fail("字幕正文为空或格式变化")
  const cues:Cue[]=body.map((item:unknown)=>{
    const {from,to,content}=object(item)
    if(typeof from!=="number"||typeof to!=="number"||!Number.isFinite(from)||!Number.isFinite(to)||
      from<0 || to<=from || typeof content!=="string")fail("字幕时间或正文格式变化")
    return {from,to,content:content.trim().replace(/\r?\n\s*\n/g,"\n")}
  }).filter(c=>c.content)
  if(!cues.length)fail("字幕内容为空")
  if(track.part.duration>0 && cues.some(c=>c.to>track.part.duration+10))
    fail("字幕时间超出该分 P 时长，已暂停导出，请核对播放器")
  const {bvid,page,cid}=track.part
  const id=bvid+"-P"+page
  const filename=id+"-"+cid+"-"+track.language.replace(/[^\w-]/g,"_")
  const txt=cues.map(c=>c.content).join("\n")
  const srt=cues.map((c,i)=>[i+1,clock(c.from)+" --> "+clock(c.to),c.content].join("\n")).join("\n\n")
  return {id,filename,txt,srt,cues,count:cues.length}
}

