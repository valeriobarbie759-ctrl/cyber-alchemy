import assert from "node:assert/strict"
import {parse,collect,prepare,resolve,resetHistory} from "./sources.js"
import {compare} from "./compare.js"
const bv="BV1000000001",space="https://space.bilibili.com/42",video="https://www.bilibili.com/video/"+bv
for(const [link,type] of [[video,"video"],[space,"user"],[space+"/favlist?fid=45","favorite"],
  [space+"/lists/7?type=series","collection"],["https://search.bilibili.com/all?keyword=a","search"],
  ["https://www.bilibili.com/history","history"],["https://evilbilibili.com/history",undefined]]){
  assert.equal(parse(link)?.type,type)
}
const history="https://www.bilibili.com/history"
const seen=[]
globalThis.fetch=async url=>{
  const u=new URL(url),q=u.searchParams
  let data
  if(u.pathname.endsWith("/cursor")){
    const page=q.has("max")?1:2
    seen.push(page)
    data={list:[{title:"同名",history:{bvid:bv,page,cid:page*10,business:"archive"}},{history:{business:"live"}}],cursor:{max:5,view_at:10,business:"archive"}}
  }else if(u.pathname.endsWith("/view")){
    data={bvid:bv,aid:123,title:"同名",pages:[{page:1,cid:10},{page:2,cid:20}]}
  }else if(u.pathname.endsWith("/v2")){
    const cid=Number(q.get("cid"))
    data={cid,subtitle:{subtitles:[{lan:"zh",subtitle_url:"//aisubtitle.hdslb.com/"+cid}]}}
  }else if(u.hostname==="aisubtitle.hdslb.com")return Response.json({body:[{from:0,to:1,content:u.pathname}]})
  else if(u.pathname.includes("seasons_archives_list")){
    const n=Number(q.get("page_num"))
    data={archives:[{bvid:n===1?bv:"BV1000000002"}],page:{total:31}}
  }else throw Error("unexpected")
  return Response.json({code:0,data})
}
const list=[],add=x=>list.push({...x,trackCache:{}}),progress=()=>{}
await collect("history",history,add,progress)
await collect("history",history,add,progress)
resetHistory()
assert.deepEqual(seen,[2,1])
assert.equal(list.length,2)
await Promise.all(list.map(prepare))
assert.deepEqual(list.map(v=>v.subtitleText),["/20","/10"])
await assert.rejects(resolve({bvid:bv,page:2,cid:10}),/分 P/)
await collect("selection",video,add,progress)
assert.deepEqual(list.slice(2).map(v=>v.page),[1,2])
await collect("collection",space+"/lists/4?type=season",add,progress)
assert.equal(list.length,6)
const cues=[{from:0,to:2,content:"你好！ B站"}],chunks=[{from:0,to:2,text:"你好b站"}]
assert.equal(compare(cues,chunks,2).score,1)
assert.throws(()=>compare(cues,chunks,100),/时长/)
console.log("入口识别、历史续页、分 P、合集分页、音频对照通过")
