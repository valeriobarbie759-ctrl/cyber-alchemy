(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  $("checkVault").onclick=async()=>{
    let status="未连接，请检查原生主机注册与扩展 ID";
    try {
      const result=await chrome.runtime.sendNativeMessage("com.doudaowanli.local",{action:"vaultStatus"});
      if (result?.vault) status=result.ok ? result.vault+(result.package?" · 已连接作品归档服务":" · 请更新本机服务") : "请检查归档库路径";
    } catch {}
    $("vaultState").textContent=status;
  };
  const buttons = [$("archiveList"), $("archiveCurrent")];
  function identify(platform, url) {
    if (!url) return "";
    const u = new URL(url);
    if (!["douyin","xiaohongshu","bilibili"].includes(platform) ||
        u.protocol !== "https:" || !("."+u.hostname).endsWith("."+platform+".com")) return "";
    const id = u.searchParams.get("modal_id") || u.searchParams.get("note_id") ||
      u.pathname.match(/\/(?:video|note|explore|discovery\/item)\/([a-zA-Z0-9]+)/)?.[1];
    if (!id) return "";
    return platform === "bilibili" ? id+"-P"+(u.searchParams.get("p") || 1) : platform+"_"+id;
  }
  function videoURL(v) {
    return v.platform==="bilibili" ? "https://www.bilibili.com/video/"+v.bvid+"?p="+(v.page||1) : v.sourceUrl;
  }
  function assemble(v, thread) {
    const m = thread?.meta || {};
    const platform = v?.platform || m.platform;
    const url = v ? videoURL(v) : m.url;
    const id = identify(platform,url);
    if (!id) throw Error("请打开具体作品后再归档");
    return {
      platform,url,id,cid:v?.cid, siteTotal:m.siteTotal||v?.replyTotal||0,title:v?.title || m.title, author:v?.author || m.author,
      contentType:v?.contentType || m.contentType, tags:v?.tags || [],
      date:v?.date, description:v?.description || m.desc, subtitle:v?.subtitle || "",
      transcriptSource:v?.subtitle?v.transcriptSource:null,srt:v?.srt||"", cover:v?.cover||"",
      photos:v?.photos?.length ? v.photos : m.photos,
      raw:thread?.raw ?? thread?.rows?.length, rows:thread?.rows || []
    };
  }
  const include=$("includeCommentsCb"), stop=$("cancelBundle");
  include.addEventListener("change",()=>{
    $("bundleHint").classList.toggle("hidden",!include.checked);
    $("bundleLimit").disabled=!include.checked;
  });
  $("bundleLimit").disabled=!include.checked;
  let cancel=false;
  stop.onclick=()=>{cancel=true;stop.disabled=true;};
  async function run(current) {
    const refresh=!current && include.checked;
    cancel=false;
    stop.disabled=false;
    stop.classList.toggle("hidden",current);
    const scope=$("archiveScope").value,video=!current && $("saveVideo").checked;
    const danmaku=!current && $("includeDanmaku").checked;
    let paused=false;
    const controls=[$("archiveScope"),$("saveVideo"),$("includeDanmaku")];
    controls.forEach(el=>el.disabled=true);

    include.disabled=true;
    const limit=Number($("bundleLimit").value)||0;
    const mode=$("cmtImgModeSelect").value;
    let submitted=0;
    const message = $(current?"archiveCurrentMsg":"archiveListMsg");
    buttons.forEach(b=>b.disabled=true);
    try {
      message.textContent="采集网页中，请保持侧栏打开";
      if(!current)await window.SBPrepare(()=>cancel,text=>{message.textContent=text},scope);
      if(cancel){message.textContent="已停止";return}
      const pool = window.BowlWorks().filter(v=>current||!scope||scope==="all"||scope===v.bvid+":"+v.page);
      const threads = window.SBThreads();
      const key = t=>identify(t.meta.platform,t.meta.url);
      const matches = v=>identify(v.platform,videoURL(v));
      let jobs;
      if (current) {
        const t=threads[0];
        if (!t?.rows.length) throw Error("请先采集评论");
        jobs=[assemble(pool.find(v=>matches(v)===key(t)),t)];
      } else {
        jobs=pool.filter(v=>matches(v))
          .map(v=>assemble(v,null));
        if (!jobs.length) throw Error("请添加要归档的作品");
      }
      let ok=0,error="";
      for (const item of jobs) {
        if(cancel)break;
        message.textContent="采集网页中，请保持侧栏打开 · "+(++ok)+" / "+jobs.length;
        try {
          item.collect=current || refresh;
          if(refresh) {
            const match=url=>identify(item.platform,url)===item.id;
            const cached=threads.find(t=>key(t)===item.id && t.rows.length);
            try {
              const fresh=await window.SBRefreshThread({url:item.url,platform:item.platform,match,cached,
                progress:state=>{message.textContent=ok+"/"+jobs.length+" · "+state;},
                cancelled:()=>cancel,limit,mode,siteTotal:item.siteTotal});
              if(cancel)break;
              item.rows=fresh.rows;
              item.description=item.description || fresh.meta?.desc;
              if(!item.photos?.length)item.photos=fresh.meta?.photos;
              item.incomplete=!!fresh.warning;
              item.limited=!!fresh.limited;
              item.raw=fresh.raw;
              item.siteTotal=fresh.siteTotal||item.siteTotal;

            } catch {

              item.incomplete=true;
              item.rows=cached?.rows || [];
              item.raw=cached?.raw ?? item.rows.length;
              SBDiag.warn("归档评论","自动采集失败，已尝试使用同一作品的缓存。");
            }
          }
          if(cancel)break;
          item.saveVideo=video && item.contentType!=="image";
          item.transcribe=!current && item.contentType!=="image" && !item.subtitle;
          if(item.saveVideo||item.transcribe){
            message.textContent="正在获取视频信息 "+ok+"/"+jobs.length;
            try{item.media=await window.SBPackageMedia(item,()=>cancel)}
            catch{item.media=null}
          }
          if(cancel)break;
          if(danmaku && item.platform==="bilibili" && item.contentType!=="image"){
            if(paused)item.dmWarning="本批弹幕已暂停，其他资料照常归档";
            else {
              message.textContent="核对分 P 并读取弹幕 "+ok+"/"+jobs.length;
              try{item.dmPacket=await window.SBDanmaku(item)}
              catch(e){
                paused=!!e.blocked||e.kind==="restricted";
                item.dmWarning=paused||e.kind||e.constructor===Error?e.message:"弹幕请求失败，请检查网络";
                SBDiag.warn("B站弹幕",item.dmWarning);
              }
            }
          }
          if(cancel)break;
          message.textContent="提交到电脑 "+ok+"/"+jobs.length+" · 请保持侧栏打开";
          const res=await chrome.runtime.sendNativeMessage("com.doudaowanli.local",{action:"enqueue",item});
          if(!res?.ok||!res.id)throw Error(res?.error||"请更新本机任务服务");
          if(res.dmWarning)SBDiag.warn("B站弹幕",res.dmWarning);
          if(res.dmPause)paused=true;
          if(item.dmPacket&&!res.dmHandled)SBDiag.warn("B站弹幕","请更新本机服务后再收集弹幕");
          submitted++;
          window.SBBoard?.sync();
        } catch (e) {
          error=e.message || "请检查本地主机注册";
          SBDiag.warn("Obsidian","本地写入失败，请检查库目录、扩展 ID 和本地主机注册。");
          item.failed=true;
        }
      }

      message.textContent=(cancel?"已停止采集 · ":"")+"电脑已接手 "+submitted+"/"+jobs.length+
        (error?" · "+error:"")+(submitted===jobs.length?" · 可关闭侧栏，进度见任务看板":"");
      if(submitted && !cancel && !error)window.SBBoard?.open();
    } catch(e) { message.textContent=e.message; }
    finally { controls.forEach(el=>el.disabled=false);stop.classList.add("hidden");include.disabled=false;buttons.forEach(b=>b.disabled=false); }
  }
  buttons.forEach((b,i)=>b.addEventListener("click",()=>run(i===1)));
})();
