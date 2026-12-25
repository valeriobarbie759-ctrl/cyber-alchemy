(() => {
  const $=id=>document.getElementById(id)
  const board=$("boardView"),tab=$("tabBoardBtn"),status=$("boardStatus"),list=$("boardJobs")
  const labels={queued:"等待中",running:"处理中",done:"已完成",failed:"失败",partial:"需核对",cancelled:"已取消"}
  const host="com.doudaowanli.local"
  let timer,busy=false,again=false,previous="",active=0
  function node(tag,text,cls=""){
    const n=document.createElement(tag)
    n.className=cls
    n.textContent=text
    return n
  }
  function card(j){
    const item=node("article","","taskCard "+j.state)
    const top=node("div","","row")
    top.append(node("strong",labels[j.state]),node("span",j.platform,"grow"),node("time",new Date(j.created*1000).toLocaleString("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"})))
    item.append(top,node("h4",j.title))
    if(Number.isFinite(j.progress)){
      const bar=node("progress","")
      bar.max=100
      bar.value=j.progress
      bar.setAttribute("aria-label","音频转写进度")
      item.append(bar)
    }
    item.append(node("div",(Number.isFinite(j.progress)?j.progress+"% · ":"")+j.detail,"taskDetail"))
    if(j.result?.relative){
      const a=node("a",j.result.added?"打开讨论更新 ↗":"打开作品主页面 ↗")
      a.href="obsidian://open?vault="+encodeURIComponent(j.result.vault)+"&file="+encodeURIComponent(j.result.relative)
      a.title=j.result.path
      a.target="_blank"
      a.rel="noopener"
      item.append(a)
    }
    if(j.state==="queued" || (j.state==="failed"&&j.available)){
      const b=node("button",j.state==="queued"?"取消排队":"重试","btn btn-sm btn-outline")
      b.onclick=()=>command(j.state==="queued"?"cancel":"retry",j.id)
      item.append(b)
    }
    return item
  }
  async function command(action,id){
    try{
      const res=await chrome.runtime.sendNativeMessage(host,{action,id})
      if(!res?.ok)throw Error()
      if(action==="home")status.textContent="已请求打开 Obsidian 作品首页"
      else if(action==="desktop")status.textContent="已请求打开电脑端看板"
      else sync()
    }catch{status.textContent="操作未完成，请刷新并检查本机服务"}
  }
  async function sync(){
    if(busy){again=true;return}
    busy=true
    clearTimeout(timer)
    try{
      const res=await chrome.runtime.sendNativeMessage(host,{action:"board"})
      if(!res?.ok||!Array.isArray(res.jobs))throw Error()
      active=res.active
      $("taskCount").textContent=String(active)
      $("taskCount").classList.toggle("hidden",!active)
      status.textContent=active?"电脑处理中 · "+active+" 项未完成。已提交的任务可关闭侧栏。":"已同步 · 最近 "+res.jobs.length+" 项归档任务"
      const current=JSON.stringify(res.jobs)
      if(previous!==current){
        previous=current
        list.replaceChildren(...res.jobs.map(card))
        if(!res.jobs.length)list.append(node("p","暂无归档任务。在作品页点「收集并炼丹」后，电脑处理进度会出现在这里。","hint"))
      }
    }catch{
      status.textContent="未连接到本机任务中心。请检查本机服务注册及版本。"
      $("taskCount").classList.add("hidden")
      active=0
    }finally{
      busy=false
      if(again){again=false;sync()}
      else if(!document.hidden && (active||!board.classList.contains("hidden")))timer=setTimeout(sync,active?2000:12000)
    }
  }
  function open(){
    $("tabMainBtn").click()
    $("mainTabView").classList.add("hidden")
    $("tabMainBtn").classList.remove("active")
    board.classList.remove("hidden")
    tab.classList.add("active")
    sync()
  }
  for(const id of ["tabMainBtn","tabCommentBtn"])$(id).addEventListener("click",()=>{
    tab.classList.remove("active")
    board.classList.add("hidden")
  })
  tab.onclick=open
  $("upgradeDiscussion").onclick=async()=>{
    const button=$("upgradeDiscussion"),result=$("upgradeResult")
    button.disabled=true
    result.textContent="正在检查本机资料库…"
    try{
      const r=await chrome.runtime.sendNativeMessage(host,{action:"upgradeDiscussion"})
      if(!r?.ok||!Number.isInteger(r.done))throw Error()
      result.textContent="已生成 "+r.done+" 份摘要 · 补入口 "+r.upgraded+" · 跳过 "+r.skipped+
        (r.custom?" · 保留自定义首页":"")+(r.skipped?" · 请核对模板及手动编辑的摘要":"")
    }catch{
      result.textContent="未完成，请检查本机服务版本及资料库权限。"
    }finally{button.disabled=false}
  }
  $("openHome").onclick=()=>command("home")
  $("openDesktop").onclick=()=>command("desktop")
  $("refreshBoard").onclick=sync
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)sync()})
  window.SBBoard={sync,open}
  sync()
})()
