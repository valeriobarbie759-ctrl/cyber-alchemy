(()=>{
  const $=id=>document.getElementById("pulse"+id)
  const date=t=>new Date(t).toLocaleString("zh-CN",{month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"})
  const el=(tag,text="",cls="")=>Object.assign(document.createElement(tag),{textContent:text,className:cls})
  let timer,seq=0
  function card(key,s,threshold,running){
    const box=el("article"), hist=s.hist||[],n=hist.at(-1)?.[1]
    const title=el("strong",key.split("—")[0]+" · "+s.title)
    title.title=s.title
    box.append(title)
    if(hist.length){
      const delta=s.delta>0?"+"+s.delta:String(s.delta)
      const trend=el("div","平台 "+n+" · 较基准 "+delta+" · "+date(s.checked),s.delta>=threshold?"alert":"")
      box.append(trend)
      if(hist.length>1){
        const points=hist.slice(-16),values=points.map(x=>x[1])
        const min=Math.min(...values),range=Math.max(...values)-min
        const series=el("div","","series")
        for(const [t,count] of points){
          const bar=el("i")
          bar.style.height=(range?4+24*(count-min)/range:14)+"px"
          bar.title=date(t)+" · "+count+" 条"
          series.append(bar)
        }
        box.append(series,el("div","最近 "+points.length+" 次 · "+values[0]+" → "+n,"hint"))
      }
    }
    if(s.lastSync)box.append(el("div",date(s.synced)+" · "+s.lastSync,s.pending?"alert":"hint"))
    if(s.error)box.append(el("div",s.error+"，保留上次结果","alert"))
    const actions=el("div","","row")
    const b=el("button","同步评论","btn btn-outline btn-sm")
    b.title="同步时会显示静音临时页，完成后返回。定时检测在后台运行。"
    b.disabled=running
    b.onclick=()=>request("sync",{key})
    actions.append(b)
    if(s.note){
      const a=el("a","打开讨论更新 ↗")
      a.href="obsidian://open?vault="+encodeURIComponent(s.vault)+"&file="+encodeURIComponent(s.note)
      a.target="_blank";a.rel="noopener"
      actions.append(a)
    }
    box.append(actions)
    return box
  }
  function trialCard(t,busy){
    const row=el("article"),top=el("div","","row")
    top.append(el("strong",t.title))
    if(t.id){
      const btn=el("button","展开试采","btn btn-sm btn-outline")
      btn.disabled=busy
      btn.title="切到该页滚动并展开回复，最多约 300 条，不入库"
      btn.onclick=()=>request("expand",{key:t.key,tabId:t.id})
      top.append(btn)
    }
    row.append(top,el("div",t.counts))
    if(t.result)row.append(el("div",t.result,"hint"))
    return row
  }
  async function request(mode="status",opts={}){
    const ticket=++seq
    clearTimeout(timer)
    try{
      const r=await chrome.runtime.sendMessage({action:"pulse",mode,...opts})
      if(ticket!==seq)return
      if(!r?.ok)throw Error()
      $("Hours").value=r.prefs.hours
      $("Threshold").value=r.prefs.threshold
      $("Auto").checked=r.prefs.auto
      $("Auto").disabled=!r.prefs.hours
      $("Check").disabled=$("Trial").disabled=r.running
      $("Stop").hidden=!r.running
      const list=Object.entries(r.state).sort((a,b)=>(b[1].delta||0)-(a[1].delta||0))
      const hot=list.filter(([,s])=>!s.error&&s.delta>=r.prefs.threshold).length
      $("Summary").textContent=r.running?"检测中…":list.length?list.length+" 个作品 · "+hot+" 个达标":"检测已归档作品"
      const samples=Array.isArray(r.trial)?r.trial:[]
      $("Status").textContent=[r.next?"下次检测 "+date(r.next):"",r.running?r.report:samples.length?"展开试采会切到所选页并滚动，结束后返回。约 300 条，不入库。":r.trial||r.report].filter(Boolean).join("\n")
      $("List").replaceChildren(...samples.map(t=>trialCard(t,r.running)),...list.map(([k,s])=>card(k,s,r.prefs.threshold,r.running)))
      if(r.running)timer=setTimeout(()=>request(),1100)
    }catch{$("Status").textContent="无法连接探针，请重新加载扩展"}
  }
  $("Check").onclick=()=>request("check")
  $("Trial").onclick=()=>request("trial")
  $("Stop").onclick=()=>request("stop")
  for(const id of ["Hours","Threshold","Auto"])$(id).onchange=()=>request("prefs",{
    hours:Number($("Hours").value),threshold:Number($("Threshold").value),auto:$("Auto").checked})
  $("").ontoggle=()=>{if($("").open)request()}
  document.getElementById("tabBoardBtn").addEventListener("click",()=>request())
  chrome.storage.onChanged.addListener((changes,area)=>{
    if(area==="local"&&changes.watchReport&&$("").open)request()
  })
  request()
})()
