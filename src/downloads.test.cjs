const assert=require("node:assert/strict")
require("./downloads.js")
const {download,verify,safePath}=BowlDownloads
const target="B站字幕/评论区/作品.txt"
assert.equal(safePath("con/标:题.txt"),"_con/标_题.txt")
assert.throws(()=>safePath("../abc.txt"))
assert.equal(verify("作品.txt","D:\\xz\\作品.txt"),"作品.txt")
assert.throws(()=>verify(target,"D:/xz/作品.txt"),{renamed:true})
let url,item,calls=0
global.chrome={downloads:{
  async download(opts){
    assert.equal(opts.filename,target)
    assert.equal(opts.conflictAction,"uniquify")
    assert.equal(opts.saveAs,false)
    url=opts.url
    assert.ok(url.startsWith("blob:"))
    assert.equal(await (await fetch(url)).text(),"测试")
    return 101
  },
  async search({id}){
    assert.equal(id,101)
    return [calls++?item:{state:"in_progress"}]
  }
}}
async function test(){
  const run=()=>download(new Blob(["测试"]),target)
  item={state:"complete",filename:"D:\\xz\\B站字幕\\评论区\\作品 (1).txt"}
  assert.equal(await run(),"B站字幕/评论区/作品 (1).txt")
  await assert.rejects(fetch(url))
  item.filename="D:/xz/下载 (5).txt"
  let written
  global.showSaveFilePicker=async({suggestedName})=>({name:suggestedName,createWritable:async()=>({
    async write(f){written=await f.text()},async close(){}
  })})
  let err
  try{await run()}catch(e){err=e}
  assert.ok(err.renamed)
  assert.equal(await err.saveCopy(),"作品.txt")
  assert.equal(written,"测试")
  item={state:"interrupted",error:"USER_CANCELED"}
  await assert.rejects(run(),/取消/)
  global.FileReader=class{
    async readAsDataURL(file){this.result="data:;base64,"+Buffer.from(await file.arrayBuffer()).toString("base64");this.onload()}
  }
  chrome.runtime={sendNativeMessage:async(host,msg)=>{
    assert.equal(msg.action,"exportFile")
    assert.equal(Buffer.from(msg.data,"base64").toString(),"测试")
    return {ok:true,path:"D:/xz/"+msg.filename}
  }}
  assert.equal(await run(),"D:/xz/"+target)
  console.log("download naming and recovery OK")
}
test().catch(e=>{console.error(e);process.exitCode=1})
