// Node 24+. No npm install, network access, private credentials or model files needed.
const fs=require("node:fs"),path=require("node:path"),{execFileSync}=require("node:child_process")
const zip=require("./src/jszip.min.js"),{stripTypeScriptTypes}=require("node:module")
process.chdir(__dirname)
const source="src",release="../都到碗里来-发布",upload="../都到碗里来-上传包"
const manifest=JSON.parse(fs.readFileSync("src/manifest.template.json","utf8"))
const version=manifest.version
if(!/^\d+\.\d+\.\d+$/.test(version))throw Error("版本号无效")
const browser=["manifest.json","timeline.html","timeline.js","timeline-ui.js","timeline-sample.js","board.js","archive.js","background.js","batch-media.js","comment-rows.js",
  "comments.js","comment-scan.js","pulse.js","pulse-worker.js","pulse-panel.js","downloads.js","diagnostics.js","jszip.min.js","script.js","sidepanel.css","sidepanel.html",
  "bili/danmaku.js","bili/compare.js","bili/lab.html","bili/lab.js","bili/sources.js","bili/subtitles.js",
  ...Object.values(manifest.icons)]
const native=["danmaku.py","discussion_view.py","pulse_store.py","library_view.py","task_center.py","desktop.py","打开任务看板.bat","work_package.py","archive_vault.py","batch_folder.py","native_host.bat","native_host.py","register_host.ps1",
  "server.py","start_asr.bat","批量转文件夹.bat","注册自动启动.bat"]
const tests=["startup.test.mjs","bili/danmaku.test.mjs","timeline.test.cjs","pulse.test.cjs","board.test.cjs","session.test.cjs","downloads.test.cjs","workflow.test.cjs","diagnostics.test.cjs","comment-rows.test.cjs","bili/sources.test.mjs","bili/subtitles.test.mjs"]
function write(f,bytes){
  fs.mkdirSync(path.dirname(f),{recursive:true})
  fs.writeFileSync(f,bytes)
}
function run(file){
  execFileSync(process.execPath,[file],{cwd:source,stdio:"inherit"})
}
async function pack(name,files){
  const z=new zip()
  for(const [f,b] of files){
    if(/(^|\/)(?:\.venv|models|__pycache__|.*\.log|com\.doudaowanli\.local\.json)(\/|$)/i.test(f))throw Error(f)
    z.file(f,b)
  }
  const data=await z.generateAsync({type:"nodebuffer",compression:"DEFLATE"})
  const check=await zip.loadAsync(data,{checkCRC32:true})
  for(const [f,b] of files)if(!(await check.file(f).async("nodebuffer")).equals(b))throw Error(f)
  write(upload+"/都到碗里来-v"+version+"-"+name+".zip",data)
  console.log(name,files.size,"files",data.length,"bytes")
}
async function build(){
  const compiled=stripTypeScriptTypes(fs.readFileSync("src/bili/subtitles.ts","utf8"),{mode:"strip"})
  write("src/bili/subtitles.js",compiled)
  fs.mkdirSync("src/images/logo",{recursive:true})
  run("draw-icon.cjs")
  const sample=JSON.parse(fs.readFileSync("弹幕时间轴验收样例.json","utf8"))
  const demo=require("./src/timeline.js").normalize({...sample,title:"深蹲练习 · 两个机位的对照"})
  demo.comments=demo.comments.map(({expected,...row})=>row)
  write("src/timeline-sample.js","const BowlSample="+JSON.stringify(demo).replaceAll("<","\\u003c")+";\n")
  for(const t of tests)run(t)
  const runtime=new Map(),dev=new Map(),host=new Map()
  for(const f of browser){
    const from=f==="manifest.json"?"manifest.template.json":f
    let buf=fs.readFileSync("src/"+from)
    if(f==="sidepanel.html"){
      buf=Buffer.from(buf.toString().replace(/(id="versionBadge"[^>]*>v)[\d.]+/,"$1"+version))
    }
    if(f.endsWith(".js"))execFileSync(process.execPath,["--check","src/"+from],{stdio:"inherit"})
    runtime.set(f,buf)
    if(!f.startsWith("images/")&&f!=="bili/subtitles.js")dev.set("src/"+from,buf)
  }
  // The desktop reader is a portable file. Browser extensions use external scripts under MV3.
  const standalone=runtime.get("timeline.html").toString().replace(
    /<script src="(timeline(?:-sample|-ui)?\.js)"><\/script>/g,
    (_,file)=>"<script>"+runtime.get(file).toString().replace(/<\/script/gi,"<\\/script")+"</script>")
  if(standalone.includes("<script src="))throw Error("离线阅读器仍依赖外部文件")
  host.set("弹幕对照.html",Buffer.from(standalone))
  for(const f of native){
    const buf=fs.readFileSync("local_asr/"+f)
    host.set(f,buf)
    dev.set("local_asr/"+f,buf)
  }
  for(const f of ["README.md","资料联动设计.md","弹幕时间轴验收样例.json","src/timeline-cli.cjs","build.cjs","local_asr/test_danmaku.py","local_asr/test_discussion_view.py","local_asr/test_brain_bridge.py","local_asr/test_pulse.py","local_asr/test_archive.py","local_asr/test_package.py","local_asr/test_tasks.py","src/bili/subtitles.ts","src/draw-icon.cjs",...tests.map(t=>"src/"+t)])dev.set(f,fs.readFileSync(f))
  for(const [f,buf] of runtime)write(release+"/浏览器扩展/"+f,buf)
  for(const [f,buf] of host)write(release+"/本机服务/"+f,buf)
  write(release+"/README.md",dev.get("README.md"))
  const full=new Map([["README.md",dev.get("README.md")]])
  for(const [f,buf] of runtime)full.set("浏览器扩展/"+f,buf)
  for(const [f,buf] of host)full.set("本机服务/"+f,buf)
  await pack("浏览器扩展",runtime)
  await pack("完整发布",full)
  await pack("开发源码",dev)
}
build().catch(e=>{console.error(e);process.exitCode=1})


