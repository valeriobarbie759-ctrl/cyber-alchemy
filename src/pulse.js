// Only public work IDs survive a run. Never store signed URLs or page text.
(()=>{
  const labels={bilibili:"B站",douyin:"抖音",xiaohongshu:"小红书"}
  function identify(url){
    let u
    try{u=new URL(url)}catch{return}
    if(u.protocol!=="https:")return
    const platform=Object.keys(labels).find(k=>("."+u.hostname).endsWith("."+k+".com"))
    if(!platform)return
    const path=u.pathname.match(/^\/(?:video|note|explore|discovery\/item)\/([a-zA-Z0-9]+)\/?$/)?.[1]
    let id
    if(platform==="bilibili"){
      const part=u.searchParams.get("p")||"1"
      if(!/^BV[a-zA-Z0-9]{10}$/.test(path)||!/^[1-9]\d*$/.test(part))return
      id=path+"-P"+part
    }else{
      const code=u.searchParams.get(platform==="douyin"?"modal_id":"note_id")||path
      if(!code||!(platform==="douyin"?/^\d{5,24}$/:/^[a-zA-Z0-9]{10,40}$/).test(code))return
      id=platform+"_"+code
    }
    return {platform,id,key:labels[platform]+"—"+id}
  }
  function urlFor(work){
    const [id,page]=work.id.split("-P")
    const url=work.platform==="bilibili"?"https://www.bilibili.com/video/"+id+"?p="+page:
      work.platform==="douyin"?"https://www.douyin.com/video/"+id.slice(7):
      "https://www.xiaohongshu.com/explore/"+id.slice("xiaohongshu_".length)
    if(identify(url)?.key!==work.key)throw Error("作品编号无法识别")
    return url
  }
  function sample(state,work,count,now){
    if(!Number.isSafeInteger(count)||count<0)throw Error("平台未返回准确总数")
    const s={...state,error:"",checked:now}
    const hist=(s.hist||[]).filter(([t])=>now-t<90*86400000)
    if(work.baseline!=null && work.archived<now && now-work.archived<90*86400000 && (!hist.length || hist[0][0]>work.archived))
      hist.unshift([work.archived,work.baseline])
    const last=hist.at(-1)
    if(!last || last[1]!==count || now-last[0]>=3600000)hist.push([now,count])
    s.hist=hist.slice(-360)
    if(s.archived!==work.archived){
      s.archived=work.archived
      s.base=work.baseline??count
    }
    s.base??=count
    s.delta=count-s.base
    return s
  }
  globalThis.BowlPulse={identify,urlFor,sample,labels}
})()
