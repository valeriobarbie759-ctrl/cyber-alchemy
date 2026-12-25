/* Offline time alignment. The source stays untouched when the subtitle track changes. */
const BowlTime=(()=>{
  const validTime=t=>Number.isSafeInteger(t)&&t>=0&&t<3600000000
  const str=s=>typeof s==="string"&&s.trim()
  const check=(ok,why)=>{if(!ok)throw Error(why)}
  function clock(t){
    const pad=n=>String(Math.floor(n)).padStart(2,"0")
    return (t>=3600000?pad(t/3600000)+":":"")+pad(t/60000%60)+":"+pad(t/1000%60)+"."+String(t%1000).padStart(3,"0")
  }
  function parseTime(s){
    const m=/^(?:(\d{1,3}):)?([0-5]\d):([0-5]\d)(?:[,.](\d{1,3}))?$/.exec(s.trim())
    check(m,"请输入分:秒.毫秒或时:分:秒.毫秒")
    return ((Number(m[1]||0)*60+Number(m[2]))*60+Number(m[3]))*1000+Number((m[4]||"").padEnd(3,"0"))
  }
  function parseSrt(text){
    return text.replace(/^\uFEFF/,"").replace(/\r\n?/g,"\n").trim().split(/\n[ \t]*\n+/).map((block,i)=>{
      const lines=block.split("\n")
      if(/^\d+$/.test(lines[0].trim()))lines.shift()
      const parts=lines.shift().split("-->")
      const msg="第 "+(i+1)+" 段 SRT 时间或正文无效"
      check(parts.length===2&&str(lines.join("")),msg)
      const start=parseTime(parts[0]),end=parseTime(parts[1])
      check(end>start,msg)
      return [start,end,lines.join("\n").trim()]
    })
  }
  function normalize(raw){
    check(str(raw?.workId)&&str(raw.mediaVersion),"需要作品标识 workId 和剪辑版本 mediaVersion")
    const tracks=raw.tracks??{}
    check(typeof tracks==="object"&&!Array.isArray(tracks),"字幕轨必须按名称保存")
    for(const [name,track] of Object.entries(tracks)){
      check(str(name)&&Array.isArray(track),"无效的字幕轨")
      track.forEach((c,i)=>check(Array.isArray(c)&&validTime(c[0])&&validTime(c[1])&&c[1]>c[0]&&str(c[2]),
        name+" 第 "+(i+1)+" 句时间或正文无效"))
    }
    const comments=raw.comments??raw.cases,notes=raw.notes??(raw.note?[raw.note]:[])
    check(Array.isArray(comments)&&Array.isArray(notes),"需要 comments 和 notes 数组")
    for(const [list,kind] of [[comments,"弹幕"],[notes,"批注"]])list.forEach((r,i)=>{
      check(validTime(r?.atMs)&&str(r.text)&&(kind==="批注"||str(r.id))&&
        (!Object.hasOwn(r,"workId")||str(r.workId))&&(!Object.hasOwn(r,"mediaVersion")||str(r.mediaVersion)),
        "第 "+(i+1)+" 条"+kind+"格式无效，请检查毫秒位置、文本和字符串编号")
    })
    return {workId:raw.workId,mediaVersion:raw.mediaVersion,title:str(raw.title)||raw.workId,tracks,comments,notes}
  }
  function align(raw,trackName){
    const src=normalize(raw)
    if(trackName===undefined)trackName=Object.keys(src.tracks)[0]??""
    check(trackName===""||Object.hasOwn(src.tracks,trackName),"找不到所选字幕轨")
    const cues=(trackName?src.tracks[trackName]:[]).map(([start,end,text],i)=>({
      start,end,text,index:i+1,kind:"cue",events:[]
    })).sort((a,b)=>a.start-b.start)
    const stats={comments:0,notes:0,duplicates:0,other:0,gaps:0,overlaps:0}
    const seen=new Map(),events=[],labels=[]
    function collect(r,note,i){
      if((r.workId??src.workId)!==src.workId||(r.mediaVersion??src.mediaVersion)!==src.mediaVersion){
        stats.other++
        if(!note)labels[i]="其他来源"
        return
      }
      if(!note){
        const prev=seen.get(r.id)
        if(prev){
          check(prev.text===r.text&&prev.atMs===r.atMs,"弹幕编号冲突，请核对第 "+(i+1)+" 条原始数据")
          labels[i]="重复"
          stats.duplicates++
          return
        }
        seen.set(r.id,r)
      }
      stats[note?"notes":"comments"]++
      events.push({atMs:r.atMs,text:r.text,note,sourceIndex:i})
    }
    src.comments.forEach((r,i)=>collect(r,false,i))
    src.notes.forEach((r,i)=>collect(r,true,i))
    events.sort((a,b)=>a.atMs-b.atMs)
    let pos=0,active=[],last
    const rows=[...cues]
    // Sweep [start,end). Ambiguous records appear once, with all candidate numbers.
    for(const e of events){
      while(pos<cues.length&&cues[pos].start<=e.atMs)active.push(cues[pos++])
      active=active.filter(c=>c.end>e.atMs)
      const hits=active.map(c=>c.index)
      const label=hits.length===1?String(hits[0]):hits.length?"重叠":"空档"
      if(!e.note)labels[e.sourceIndex]=label
      if(hits.length===1){
        active[0].events.push(e)
        last=null
      }else{
        const kind=!cues.length?"plain":hits.length?"overlap":"gap"
        if(kind==="overlap")stats.overlaps++
        if(kind==="gap")stats.gaps++
        const group=pos+"|"+hits.join(",")
        if(last?.group!==group || last.events.length>=100){
          last={kind,group,start:e.atMs,events:[],text:kind==="plain"?"按播放时间查看":
            kind==="gap"?"字幕空档":"重叠时段 · 候选 "+hits.map(i=>"第 "+i+" 句").join("、")}
          rows.push(last)
        }
        last.events.push(e)
      }
    }
    rows.sort((a,b)=>a.start-b.start)
    return {src,rows,labels,stats,trackName}
  }
  function counts(row){
    const notes=row.events.filter(e=>e.note).length,n=row.events.length-notes
    return [n?n+" 条弹幕":"",notes?notes+" 条批注":""].filter(Boolean).join(" · ")
  }
  function report({stats:s}){
    return [s.comments+" 条弹幕",s.notes+" 条批注",s.duplicates&&"已去重 "+s.duplicates+" 条",
      s.other&&"已隔离其他来源 "+s.other+" 条"].filter(Boolean).join(" · ")
  }
  function md(s){
    return s.replace(/\s+/g," ").trim().replace(/([\\\x60*_[\]<>!#|~^$])/g,"\\$1")
  }
  function markdown(view){
    const {src,rows,trackName}=view
    const lines=["# "+md(src.title),"",md(src.workId)+" · "+md(src.mediaVersion)+" · "+md(trackName==="original"?"原字幕":trackName==="revised"?"重新切句":trackName||"无时间轴"),
      "",report(view),"","> 按播放时间对照。弹幕与同一时刻的字幕可能谈论不同内容。",""]
    for(const r of rows){
      lines.push("**"+clock(r.start)+(r.end?" – "+clock(r.end):"")+"**　"+(r.index?"第 "+r.index+" 句　":"")+md(r.text),"")
      if(!r.events.length)continue
      lines.push("> [!quote]"+(r.kind==="plain"?"+":"-")+" "+counts(r))
      for(const e of r.events)lines.push(">","> "+clock(e.atMs)+"　**"+(e.note?"我的批注":"弹幕")+"**　"+md(e.text))
      lines.push("")
    }
    return lines.join("\n")
  }
  return {align,normalize,markdown,parseSrt,parseTime,clock,report,counts}
})()
if(typeof module!=="undefined")module.exports=BowlTime
