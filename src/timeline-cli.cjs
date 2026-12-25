const fs=require("node:fs")
const {align,markdown,report}=require("./timeline.js")
try{
  const [file,destination,track]=process.argv.slice(2)
  if(!file||!destination)throw Error("用法：node src/timeline-cli.cjs 输入.json 输出.md [字幕轨名]")
  const raw=JSON.parse(fs.readFileSync(file,"utf8").replace(/^\uFEFF/,""))
  const result=align(raw,track)
  fs.writeFileSync(destination,markdown(result),{flag:"wx"})
  console.log(report(result))
}catch(e){
  console.error(e.code==="EEXIST"?"输出文件已存在，请另选文件名":e.message)
  process.exitCode=1
}
