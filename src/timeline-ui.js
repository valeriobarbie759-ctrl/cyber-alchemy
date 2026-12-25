(()=>{
  const $=id=>document.getElementById(id)
  const el=(tag,text="",cls="")=>Object.assign(document.createElement(tag),{textContent:text,className:cls})
  const {align,parseSrt,parseTime,clock,report,markdown,counts}=BowlTime
  const labels=new Map([["original","原字幕"],["revised","重新切句"],["","仅看时间轴"]])
  let view,sample=false,dirty=false,page=0,open=false,revision=0
  const size=80
  function group(row){
    const active=!!row.events.length
    const box=el(active?"details":"div","",row.kind)
    const head=el(active?"summary":"div","","head")
    const time=el("time",clock(row.start))
    if(row.index)time.title="第 "+row.index+" 句 · 至 "+clock(row.end)
    head.append(time,el("span",row.text,"words"),el("span",counts(row),"label"))
    box.append(head)
    if(active){
      function fill(){
        if(!box.open||box.children.length>1)return
        const content=el("div","","entries")
        for(const e of row.events){
          const line=el("div","","entry"+(e.note?" mine":""))
          line.append(el("time",clock(e.atMs)),el("b",e.note?"我的批注":"弹幕"),el("span",e.text))
          content.append(line)
        }
        box.append(content)
      }
      box.ontoggle=fill
      box.open=open||row.kind==="plain"||Boolean($("search").value.trim())
      fill()
    }
    return box
  }
  function render(){
    const term=$("search").value.trim().toLowerCase()
    const rows=term?view.rows.filter(r=>r.text.toLowerCase().includes(term)||r.events.some(e=>e.text.toLowerCase().includes(term))):view.rows
    const pages=Math.ceil(rows.length/size)
    page=Math.min(page,Math.max(0,pages-1))
    const chunk=rows.slice(page*size,(page+1)*size)
    $("list").replaceChildren(...(chunk.length?chunk.map(group):[el("p",term?"没有匹配的内容。":"当前来源没有可显示的条目。")]))
    $("page").hidden=pages<=1
    $("number").textContent=(page+1)+" / "+pages
    $("prev").disabled=page===0
    $("next").disabled=page+1>=pages
    syncToggle()
  }
  function syncToggle(){
    const boxes=$("list").querySelectorAll("details")
    $("expand").disabled=!boxes.length
    $("expand").textContent=[...boxes].some(b=>!b.open)?"展开本页":"收起本页"
  }
  function load(data,name,demo=false){
    const next=align(data,name)
    revision++
    view=next;sample=demo;page=0;open=false
    const src=view.src
    $("title").textContent=src.title
    $("source").textContent=(sample?"虚构示例　/　":"")+src.workId+"　/　"+src.mediaVersion
    $("stats").textContent=report(view)
    $("track").replaceChildren(...[...Object.keys(src.tracks),""].map(k=>new Option(labels.get(k)??k,k)))
    $("track").value=view.trackName
    $("status").textContent=""
    render()
  }
  function save(text,suffix){
    const url=URL.createObjectURL(new Blob([text],{type:"application/octet-stream"}))
    const a=el("a")
    a.download="弹幕对照-"+view.src.title.replace(/[\\/:*?"<>|\u0000-\u001f]/g,"_").slice(0,65)+suffix
    a.href=url
    document.body.append(a);a.click();a.remove()
    setTimeout(()=>URL.revokeObjectURL(url),30000)
    $("status").textContent="已请求保存 "+a.download+"，请核对下载记录。"
  }
  $("save").onclick=()=>save(markdown(view),".md")
  $("json").onclick=()=>{save(JSON.stringify(view.src,null,2),".json");dirty=false}
  $("track").onchange=()=>load(view.src,$("track").value,sample)
  $("search").oninput=()=>{page=0;render()}
  $("list").addEventListener("toggle",syncToggle,true)
  $("expand").onclick=()=>{
    const boxes=[...$("list").querySelectorAll("details")]
    open=boxes.some(box=>!box.open)
    boxes.forEach(box=>box.open=open)
    syncToggle()
  }
  for(const [id,d] of [["prev",-1],["next",1]])$(id).onclick=()=>{
    page+=d;render();$("track").scrollIntoView({block:"center"})
  }
  $("write").onclick=()=>{
    $("noteForm").hidden=!$("noteForm").hidden
    if(!$("noteForm").hidden)$("time").focus()
  }
  $("noteForm").onsubmit=event=>{
    event.preventDefault()
    try{
      const note={atMs:parseTime($("time").value),text:$("note").value.trim()}
      if(!note.text)throw Error("请先填写批注")
      $("search").value=""
      load({...view.src,notes:[...view.src.notes,note]},view.trackName,sample)
      dirty=true
      const index=view.rows.findIndex(r=>r.events.some(e=>e.note&&e.sourceIndex===view.src.notes.length-1))
      page=Math.floor(index/size);render()
      const box=$("list").children[index%size]
      box.open=true
      $("note").value="";$("noteForm").hidden=true
      $("status").textContent="已加入 "+clock(note.atMs)+" 的批注，请保存数据 JSON 以便下次继续编辑。"
      box.scrollIntoView({block:"nearest"})
    }catch(e){$("status").textContent=e.message}
  }
  $("open").onclick=()=>$("file").click()
  $("srt").onclick=()=>$("sub").click()
  for(const id of ["file","sub"])$(id).onchange=async()=>{
    const file=$(id).files[0],snapshot=revision
    $(id).value=""
    if(!file)return
    try{
      if(file.size>32*1024*1024)throw Error("单个输入文件请控制在 32 MiB 以内")
      const text=await file.text()
      if(revision!==snapshot)throw Error("当前作品已变化，请重新选择文件")
      if(id==="file"){
        if(dirty&&!confirm("当前改动尚未导出为 JSON。确定切换作品？"))return
        const data=JSON.parse(text.replace(/^\uFEFF/,""))
        $("search").value=""
        load(data)
        dirty=false;$("noteForm").hidden=true;$("time").value=$("note").value=""
      }else{
        const track=parseSrt(text),src=view.src
        const part=file.name.match(/(BV[A-Za-z0-9]{10}-P\d+)(?!\d)/i)?.[1]
        if(part&&"work:bilibili:"+part!==src.workId)throw Error("文件名中的视频或分 P 与当前作品不符")
        if(!confirm("请确认文件 "+file.name+" 属于当前作品和同一剪辑。\n"+src.workId+" · "+src.mediaVersion))return
        let name=file.name,n=1
        while(Object.hasOwn(src.tracks,name))name=file.name+" ("+(++n)+")"
        load({...src,tracks:{...src.tracks,[name]:track}},name,sample)
        dirty=true;$("status").textContent="已添加字幕版本。原始字幕和批注保留，请保存数据 JSON。"
      }
    }catch(e){$("status").textContent=e instanceof SyntaxError?"JSON 格式错误，请检查文件":e.message}
  }
  window.addEventListener("beforeunload",e=>{if(dirty){e.preventDefault();e.returnValue=true}})
  load(BowlSample,undefined,true)
})()
