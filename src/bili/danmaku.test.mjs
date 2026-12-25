import assert from "node:assert/strict"
import {snapshot} from "./danmaku.js"
const bvid="BV1000000001",ids=[287639008,325919138]
const list=ids.map((cid,n)=>({bvid,cid,page:n+1}))
for(const part of [...list,{bvid:"BV1000000002",cid:44523914000,page:1}]){
  const item={platform:"bilibili",id:part.bvid+"-P"+part.page,cid:part.cid,url:"https://www.bilibili.com/video/"+part.bvid+"?p="+part.page}
  const lookup=async url=>({page:Number(new URL(url).searchParams.get("p")),list:part.bvid===bvid?list:[part]})
  const xml="<i><chatid>"+part.cid+"</chatid></i>"
  const packet=await snapshot(item,lookup,async(url,init)=>{
    assert.equal(url,"https://api.bilibili.com/x/v1/dm/list.so?oid="+part.cid)
    assert.equal(init.redirect,"error")
    return new Response(xml)
  })
  assert.equal(atob(packet.bytes),xml)
  assert.equal(packet.cid,part.cid)
  await assert.rejects(snapshot({...item,cid:99},lookup,()=>assert.fail()),/同一分 P/)
  await assert.rejects(snapshot(item,lookup,async()=>new Response("",{status:412})),e=>e.blocked&&e.message.includes("412"))
}
console.log("B 站单 P 与多 P 弹幕路由、错配拦截与 412 模拟通过")
