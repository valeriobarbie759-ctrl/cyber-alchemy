import assert from "node:assert/strict"
import {parts,tracks,read} from "./subtitles.js"
const bv="BV1000000001"
const rows=[{page:1,cid:287639008},{page:2,cid:325919138}]
const view={bvid:bv,aid:1,pages:rows,cid:rows[0].cid}
let mode=""
globalThis.fetch=async (url,opts)=>{
  const u=new URL(url),cid=Number(u.searchParams.get("cid"))
  if(u.hostname==="aisubtitle.hdslb.com"){
    assert.equal(opts.credentials,"omit")
    return Response.json({body:[{from:59.9999,to:61.25,content:u.pathname}]})
  }
  assert.equal(opts.credentials,"include")
  if(u.pathname.endsWith("/view"))return Response.json({code:0,data:view})
  if(mode==="403")return new Response(null,{status:403})
  const subs=[{lan:"zh-CN",subtitle_url:"//aisubtitle.hdslb.com/"+cid}]
  return Response.json({code:0,data:{cid:mode==="wrong"?rows[0].cid:cid,
    need_login_subtitle:mode==="login",subtitle:{subtitles:mode==="bad"?{}:mode?[]:subs}}})
}
const {list,page}=await parts("https://www.bilibili.com/video/"+bv+"/?p=2")
assert.equal(page,2)
const results=await Promise.all(list.map(async p=>read((await tracks(p))[0])))
for(const [i,data] of results.entries()){
  assert.equal(data.id,bv+"-P"+(i+1))
  assert.equal(data.txt,"/"+rows[i].cid)
  assert.match(data.srt,/00:01:00,000 --> 00:01:01,250/)
}
for(const [value,kind] of Object.entries({login:"restricted","403":"restricted",empty:"empty",bad:"failed",wrong:"failed"})){
  mode=value
  await assert.rejects(tracks(list[1]),{kind})
}
await assert.rejects(parts("https://www.bilibili.com/video/"+bv+"?p=3"),{kind:"failed"})
console.log("分 P、并行隔离、SRT、无字幕、登录限制、错页及字段异常通过")
