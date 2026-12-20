(() => {
  "use strict";
  const $ = id => document.getElementById(id);
  $("checkVault").onclick=async()=>{
    let status="未连接，请检查原生主机注册与扩展 ID";
    try {
      const result=await chrome.runtime.sendNativeMessage("com.doudaowanli.local",{action:"vaultStatus"});
      if (result?.vault) status=result.ok ? result.vault+" · 已连接，四个目录均存在" : "已连接，请检查四个归档目录";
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
      platform,url,id, title:v?.title || m.title, author:v?.author || m.author,
      contentType:v?.contentType || m.contentType, tags:v?.tags || [],
      date:v?.date, description:v?.description || m.desc, subtitle:v?.subtitle || "",
      photos:v?.photos?.length ? v.photos : m.photos,
      rows:thread?.rows || []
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
    stop.classList.toggle("hidden",!refresh);
    include.disabled=true;
    const limit=Number($("bundleLimit").value)||0;
    const mode=$("cmtImgModeSelect").value;
    let saved=0, incomplete=0, limited=0, raw=0;
    const message = $(current?"archiveCurrentMsg":"archiveListMsg");
    buttons.forEach(b=>b.disabled=true);
    try {
      const pool = window.SBWorks();
      const threads = window.SBThreads();
      const key = t=>identify(t.meta.platform,t.meta.url);
      const matches = v=>identify(v.platform,videoURL(v));
      let jobs;
      if (current) {
        const t=threads[0];
        if (!t?.rows.length) throw Error("请先采集评论");
        jobs=[assemble(pool.find(v=>matches(v)===key(t)),t)];
      } else {
        jobs=pool.filter(v=>matches(v) && (v.subtitle || (v.contentType==="image" && (v.description || v.photos?.length))))
          .map(v=>assemble(v,null));
        if (!jobs.length) throw Error("请先提取字幕、转写或添加图文正文");
      }
      let ok=0, duplicates=0, failed=0, pics=0, replies=0, error="", path="";
      for (const item of jobs) {
        if(cancel)break;
        message.textContent="正在归档 "+(++ok)+" / "+jobs.length;
        try {
          if(refresh) {
            const match=url=>identify(item.platform,url)===item.id;
            const cached=threads.find(t=>key(t)===item.id && t.rows.length);
            try {
              const fresh=await window.SBRefreshThread({url:item.url,platform:item.platform,match,cached,
                progress:state=>{message.textContent=ok+"/"+jobs.length+" · "+state;},
                cancelled:()=>cancel,limit,mode});
              if(cancel)break;
              item.rows=fresh.rows;
              item.description=item.description || fresh.meta?.desc;
              if(!item.photos?.length)item.photos=fresh.meta?.photos;
              if(fresh.warning)incomplete++;
              if(fresh.limited)limited++;
              raw+=fresh.raw;
            } catch {
              incomplete++;
              item.rows=cached?.rows || [];
              SBDiag.warn("归档评论","自动采集失败，已尝试使用同一作品的缓存。");
            }
          }
          if(cancel)break;
          message.textContent="正在写入 "+ok+"/"+jobs.length+" · "+item.rows.length+" 条评论";
          const res = await chrome.runtime.sendNativeMessage("com.doudaowanli.local",{action:"archive", item});
          if (!res?.ok || !res.path) throw Error(res?.error || "本地归档组件未更新");
          saved++;
          duplicates+=Number(res.duplicate);
          failed+=res.failed; pics+=res.pictures; replies+=res.comments; path=res.path;
        } catch (e) {
          error=e.message || "请检查本地主机注册";
          SBDiag.warn("Obsidian","本地写入失败，请检查库目录、扩展 ID 和本地主机注册。");
          item.failed=true;
        }
      }

      if (failed) SBDiag.warn("Obsidian","部分图片未下载，文字已保留，请检查图片链接或网络。");
      const skipped=current?0:pool.length-jobs.length;
      message.textContent=(cancel?"已停止 · ":"")+(incomplete?"评论待核对 "+incomplete+" 篇 · ":"")+(limited?"已达目标 · ":"")+(refresh?"采集 "+raw+" 条 · ":"")+"归档 "+saved+"/"+jobs.length+" 篇 · 评论 "+replies+" · 图片 "+pics+
        (duplicates?" · 已存在 "+duplicates+" 篇":"")+(skipped?" · 跳过未就绪 "+skipped+" 篇":"")+
        (failed?" · 图片失败 "+failed:"")+(error?" · "+error:"")+(current && !jobs[0].subtitle && jobs[0].contentType!=="image"?" · 未附字幕":"");
      message.title=path;
    } catch(e) { message.textContent=e.message; }
    finally { stop.classList.add("hidden");include.disabled=false;buttons.forEach(b=>b.disabled=false); }
  }
  buttons.forEach((b,i)=>b.addEventListener("click",()=>run(i===1)));
})();
