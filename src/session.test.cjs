const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm")
const slice=(f,a,b)=>{
  const s=fs.readFileSync(f,"utf8")
  assert.ok(s.indexOf(b)>s.indexOf(a)&&s.indexOf(a)>=0)
  return s.slice(s.indexOf(a),s.indexOf(b))
}
async function test(){
  const updates=[]
  const parser=vm.createContext({TextDecoderStream,progress:(n,message)=>updates.push({n,message})})
  vm.runInContext(slice("background.js","async function readProgress(","async function transcribe("),parser)
  const frames=[{step:"download"},{step:"convert"},{step:"asr",seconds:25,duration:51,done:1,total:3},{success:true,text:"中文"}]
  const bytes=new TextEncoder().encode(frames.map(e=>JSON.stringify(e)+"\n").join(""))
  const r=new Response(new ReadableStream({start(c){for(const b of bytes)c.enqueue(Uint8Array.of(b));c.close()}}),
      {headers:{"Content-Type":"application/x-ndjson"}})
  assert.equal((await parser.readProgress(r)).text,"中文")
  assert.match(updates[2].message,/49%.*0:25.*0:51.*1\/3/)
  assert.equal((await parser.readProgress(Response.json({success:true}))).success,true)
  const bvid="BV1000000003",cid=123,request={bvid,cid}
  const page={cid,duration:100},view={bvid,pages:[page],rights:{is_upower_exclusive:1}}
  const data={dash:{duration:100,audio:[{baseUrl:"https://example.bilivideo.com/example"}]}}
  const ctx=vm.createContext({URL,URLSearchParams,query:async path=>path.startsWith("web-interface/view")?view:data})
  vm.runInContext(slice("background.js","async function audio(","async function transcribe("),ctx)
  assert.equal((await ctx.audio(request)).duration,100)
  data.is_preview=1
  await assert.rejects(ctx.audio(request),/试看/)
  data.is_preview=0
  data.is_drm=true
  await assert.rejects(ctx.audio(request),/保护/)
  data.is_drm=false
  data.dash.duration=30
  await assert.rejects(ctx.audio(request),/时长/)
  delete data.dash.duration
  await assert.rejects(ctx.audio(request),/时长/)
  data.dash.audio=[]
  await assert.rejects(ctx.audio(request),/充电作品/)
  let result={code:0,data:{isLogin:true,uname:"测试",mid:123}},listener
  const ui={biliLogin:{},biliAccount:{}}
  const session=vm.createContext({AbortSignal,chrome:{cookies:{onChanged:{addListener:f=>listener=f}}},
    $:id=>ui[id],SBDiag:{warn(){}},clearTimeout,setTimeout:f=>f(),
    fetch:async(url,opts)=>{assert.equal(opts.credentials,"include");assert.equal(opts.cache,"no-store");return {ok:true,json:async()=>result}}})
  vm.runInContext(slice("script.js","let loginCheck=",'$("cookieClearBtn").onclick'),session)
  await ui.biliLogin.onclick()
  assert.match(ui.biliAccount.textContent,/Cookie 有效.*测试.*123/)
  result={code:-101}
  listener({cookie:{domain:".bilibili.com",name:"SESSDATA"}})
  await new Promise(resolve=>setImmediate(resolve))
  assert.match(ui.biliLogin.textContent,/未登录/)
  result={code:-412}
  await ui.biliLogin.onclick()
  assert.match(ui.biliLogin.textContent,/未知/)
  console.log("登录状态、账号变更、充电完整音轨、试看与受保护音轨模拟测试通过")
}
test().catch(e=>{console.error(e);process.exitCode=1})
