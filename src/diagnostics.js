/* 检查实际使用到的数据。诊断只记录固定字段名和计数，不保存内容或地址。 */
(() => {
  "use strict";
  const names = {
    transcribeAudio: "B站转写", transcribeMedia: "媒体转写"
  };
  const platforms = {douyin:"抖音", xiaohongshu:"小红书", bilibili:"B站"};
  const text = v => typeof v === "string" && !!v.trim();
  const list = Array.isArray;
  const history = new Map();
  const key = "bowlDiagnosticsV1";
  const $ = id => document.getElementById(id);
  const version = chrome.runtime.getManifest().version;
  function report() {
    return ["都到碗里来 v" + version + " · 本机诊断", ...Array.from(history.values()).reverse().map(
      x => new Date(x.time).toLocaleString() + "  " + x.area + " · " + x.issue
    )].join("\n");
  }
  function render() {
    $("diagTitle").textContent = history.size ? "⚠ 有 " + history.size + " 项提醒 · 查看诊断" : "接口与识别诊断";
    $("diagBox").classList.toggle("warn", !!history.size);
    $("diagLog").textContent = history.size ? report() : "使用时自动检查。暂无记录，未使用的功能尚未检测。";
  }
  function save() {
    render();
    chrome.storage.local.set({[key]:{version,rows:[...history.values()]}}).catch(()=>{});
  }
  function warn(area,issue) {
    try {
      const id = area + issue;
      if (history.has(id)) return;
      history.set(id,{area,issue,time:Date.now()});
      if (history.size > 24) history.delete(history.keys().next().value);
      save();
    } catch {} // 诊断存储失败不影响业务
  }
  const fail = () => ({success:false, message:"返回格式不兼容，请查看诊断"});
  function response(action,r) {
    const area = names[action];
    if (!area) return r;
    const issue = field => warn(area,field + " 格式异常，请检查接口映射。已保留可读数据。");
    if (!r || typeof r.success !== "boolean") {
      issue("success");
      if (!r || typeof r !== "object" || r.success === 0 || r.success === "false") return fail();
      r = {...r,success:true};
    }
    if (r.bodyDrift) issue("body[].content / from / to");
    if (r.drift) issue("data.subtitle.subtitles / subtitle_url");
    if (!r.success) {
      if (r.blockReason || /没有可用字幕|没有字幕|字幕内容为空/.test(r.message)) return r;
      if (/解析|格式|cid失败|返回异常|JSON|undefined|not a function/i.test(r.message)) issue("响应结构");
      else if (/登录|cookie|401|403|权限/i.test(r.message)) warn(area,"访问受限，请检查登录状态或权限。");
      else warn(area,"本次请求失败，请检查网络、服务或链接有效期后重试。");
      return r;
    }
    if (action.startsWith("transcribe")) {
      if (!text(r.text) || !text(r.srtContent)) issue("text / srtContent");
      const plain = text(r.text) ? r.text : (list(r.chunks)?r.chunks:[]).map(x=>x?.text).filter(text).join("\n");
      const srt = text(r.srtContent) ? r.srtContent : "";
      return plain || srt ? {...r,text:plain,srtContent:srt} : fail();
    }
    return r;
  }
  function page(platform, mode, rows) {
    const area = platforms[platform]+"作品";
    if (!list(rows) || !rows.length) {
      warn(area,"未读到作品。请确认页面已加载、已登录且选对页面，再检查识别规则。");
      return [];
    }
    const good = rows.filter(x=>text(x?.id));
    if (good.length !== rows.length || good.some(x=>!text(x.title) || x.id===x.title || !text(x.author)))
      warn(area,"id / title / author 缺失，请核对页面识别规则。");
    if (mode==="video" && good.some(x=>x.contentType==="video" && !x.mediaUrls?.length))
      warn(area,"未识别媒体链接，请先播放再试。如仍失败，请检查视频识别规则。");
    return good;
  }
  let lastSource, misses=0, stalled=0, lastCount=0;
  function comments(d,auto,total) {
    const area = platforms[d.platform]+"评论";
    if (lastSource!==d.source) {
      lastSource=d.source;
      misses=stalled=lastCount=0;
    }
    const rows = list(d.items)?d.items:[];
    if (!list(d.items) || rows.some(x=>!text(x?.domId) || typeof x.text!=="string" || !list(x.images)))
      warn(area,"items / domId / text / images 异常，请检查评论字段。");
    if (d.restricted) warn(area,"页面提示登录后才能查看更多评论，已保留当前可见部分。");
    const lost = d.candidates>0 && rows.length < d.candidates*0.6;
    const missing = rows.length>=3 && rows.filter(x=>!text(x?.user)||/^(B站|抖音|小红书)用户$/.test(x.user)).length >= rows.length/2;
    const empty = !rows.length && d.hasComments && !d.restricted;
    misses = lost || missing || empty ? misses+1 : 0;
    if (misses>=3) warn(area,missing?"多条作者名缺失，请检查作者选择器。":"连续多次发现评论但正文识别不足，请检查评论节点及正文选择器。");
    stalled = auto && d.expanded && total===lastCount ? stalled+1 : 0;
    lastCount=total;
    if (stalled>=3) warn(area,"多次点击展开后无新增，请检查加载速度、权限或回复按钮。");
  }
  globalThis.SBDiag = {warn, response, page, comments};
  let cleared=false;
  $("diagClear").onclick=()=>{cleared=true;history.clear();save();};
  $("diagCopy").onclick=async()=>{
    try {await navigator.clipboard.writeText(report());$("diagCopy").textContent="已复制";}
    catch {const range=document.createRange();range.selectNodeContents($("diagLog"));const sel=getSelection();sel.removeAllRanges();sel.addRange(range);$("diagCopy").textContent="请按 Ctrl+C";}
    setTimeout(()=>$("diagCopy").textContent="复制报告",2000);
  };
  render();
  chrome.storage.local.get(key).then(data=>{
    const old=data[key];
    if (cleared || old?.version!==version || !list(old.rows)) return;
    for(const x of old.rows) if(history.size<24 && !history.has(x.area+x.issue)) history.set(x.area+x.issue,x);
    render();
  }).catch(()=>{});
})();
