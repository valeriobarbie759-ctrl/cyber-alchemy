const assert=require("node:assert/strict"),fs=require("node:fs"),vm=require("node:vm")
const nodes={}
function node(){
  const classes=new Set()
  return {classList:{add:v=>classes.add(v),remove:v=>classes.delete(v),contains:v=>classes.has(v),toggle:(v,b)=>b?classes.add(v):classes.delete(v)},
    addEventListener(){},click(){this.onclick?.()},children:[],append(...children){this.children.push(...children)},
    replaceChildren(...children){this.children=children},setAttribute(){}}
}
const html=fs.readFileSync("sidepanel.html","utf8")
const document={getElementById(id){assert.ok(html.includes('id="'+id+'"'),id);return nodes[id]??=node()},createElement:node,addEventListener(){}}
const job={id:"1",state:"running",created:10,title:"标题",detail:"转写中",progress:42}
const chrome={runtime:{sendNativeMessage:async()=>({ok:true,jobs:[job],active:job.state==="running"?1:0})}}
const window={}
async function run(){
  vm.runInNewContext(fs.readFileSync("board.js","utf8"),{document,window,chrome,setTimeout(){},clearTimeout(){}})
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(nodes.taskCount.textContent,"1")
  assert.equal(nodes.boardJobs.children[0].children[2].value,42)
  Object.assign(job,{state:"done",progress:null,result:{relative:"作品/链接.md",vault:"测试库"}})
  await window.SBBoard.sync()
  assert.equal(nodes.taskCount.textContent,"0")
  assert.match(nodes.boardJobs.children[0].children.at(-1).href,/^obsidian:\/\/open/)
  chrome.runtime.sendNativeMessage=async(host,msg)=>{
    assert.equal(msg.action,"upgradeDiscussion")
    return {ok:true,done:4,upgraded:2,skipped:1,custom:true}
  }
  await nodes.upgradeDiscussion.onclick()
  assert.match(nodes.upgradeResult.textContent,/4 份摘要 · 补入口 2 · 跳过 1 · 保留自定义首页/)
  assert.equal(nodes.upgradeDiscussion.disabled,false)
  console.log("看板从本机进度同步到完成，归档链接通过")
}
run().catch(e=>{console.error(e);process.exitCode=1})
