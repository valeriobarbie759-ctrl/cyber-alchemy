// 都到碗里来 - 独立评论区模块
// 修复：
// 1. B站过滤个性装扮/头像框/粉丝牌（只留真实评论图片）
// 2. B站读取真实子回复用户名 + 账号等级 LV0~LV6 徽章
// 3. 保留长评论换行格式（white-space: pre-wrap）
// 4. 楼中楼始终严格归组到对应主楼下方，不再乱跑
// 5. 自动加载穿透 Shadow DOM，点击 B站「共X条回复，点击查看」与「下一页」
// 6. 侧边栏拖放图钉或单击点选，网页不常驻按钮

(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const tabMainBtn = $("tabMainBtn");
  const tabCommentBtn = $("tabCommentBtn");
  const mainTabView = $("mainTabView");
  const commentTabView = $("commentTabView");
  const commentTabCount = $("commentTabCount");

  const syncBtn = $("cmtSyncBtn");
  const autoBtn = $("cmtAutoBtn");
  const stopBtn = $("cmtStopBtn");
  const clearBtn = $("cmtClearBtn");
  const topBtn = $("cmtTopBtn");
  const botBtn = $("cmtBotBtn");
  const limitSelect = $("cmtLimitSelect");
  const statusText = $("cmtStatusText");
  const listEl = $("cmtList");
  const formatSelect = $("cmtFormatSelect");
  const imgModeSelect = $("cmtImgModeSelect");
  const saveEmojisCb = $("cmtSaveEmojisCb");
  const pickedCountEl = $("cmtPickedCount");
  const exportBtn = $("cmtExportBtn");

  if (!tabMainBtn || !tabCommentBtn || !listEl) return;

  // 侧栏保持打开时，按标签和作品分开保存已采集内容。
  const collections = new Map();
  let currentSource = "";
  let syncSeq = 0;
  function switchSource(source) {
    if (source === currentSource) return false;
    if (currentSource && commentsMap.size) collections.set(currentSource, {
      commentsMap, commentsOrder, pickedImages, emojiAssets, pageMeta
    });
    const cached = collections.get(source);
    collections.delete(source);
    commentsMap = cached?.commentsMap || new Map();
    commentsOrder = cached?.commentsOrder || [];
    pickedImages = cached?.pickedImages || new Set();
    emojiAssets = cached?.emojiAssets || new Map();
    pageMeta = cached?.pageMeta || { title: "评论区", url: "" };
    $("auditPanel").hidden=true;
    currentSource = source;
    lastFocusedDomId = "";
    if (!pinToken) pinHint.textContent = "拖到网页评论上松手，或单击后点选";
    listEl.scrollTop = 0;
    return true;
  }
  function sourceKey(tabId, url) {
    const u = new URL(url);
    const id = u.searchParams.get("modal_id") || u.searchParams.get("note_id")
      || u.pathname.match(/\/(?:video|note|explore|discovery\/item)\/([^/]+)/)?.[1] || u.pathname;
    return [tabId, u.hostname, id, u.searchParams.get("p") || "1"].join("|");
  }
  let commentsMap = new Map();
  let commentsOrder = [];
  let pickedImages = new Set();
  let emojiAssets = new Map();
  let currentFilter = "all";
  let syncOn = true;
  let syncTimer = null;
  let autoTimer = null;
  let lastFocusedDomId = "";
  let pageMeta = { platform: "bilibili", title: "评论区", author: "", desc: "", url: "" };

  function esc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function cleanFile(s, maxLen = 60) {
    return (
      String(s || "")
        .replace(/[\\/:*?"<>|\r\n\t]+/g, "_")
        .replace(/\s+/g, " ")
        .replace(/^[\s._-]+|[\s._-]+$/g, "")
        .slice(0, maxLen) || "comments"
    );
  }

  function todayStr() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  const downloadUrl=BowlDownloads.download;
  function downloadText(text,filename,mime){
    return downloadUrl(new Blob([text],{type:mime}),filename);
  }

  function updateStats() {
    const total = commentsOrder.length;
    const replies = commentsOrder.filter((k) => commentsMap.get(k)?.isReply).length;
    const roots = total - replies;
    const withImg = commentsOrder.filter((k) => (commentsMap.get(k)?.images?.length || 0) > 0).length;
    const ignored=commentsOrder.filter(k=>SBRows.plainMention(commentsMap.get(k))).length;
    const site=pageMeta.siteTotal;
    const compare=site ? (pageMeta.siteOrigin==="api"?" · 平台 ":" · 页面 ")+site+" · 差 "+(Number(site)-total) : "";
    statusText.textContent="已收集 "+total+compare+"（主评 "+roots+" · 回复 "+replies+" · 含图 "+withImg+"）";
    $("cmtExcluded").textContent="纯 @ "+ignored+" 条不导出 · 可导出 "+(total-ignored)+" 条";
    commentTabCount.textContent = String(total);
    commentTabCount.classList.toggle("hidden", total === 0);
    pickedCountEl.textContent = String(pickedImages.size);
    if(!$("auditPanel").hidden) renderAudit();
  }

  function repairGaps(id){
    if(autoTimer)return;
    const initial=SBRows.audit(commentsMap).gaps.filter(g=>!id||id===g.id);
    if(!initial.length)return;
    const wanted=new Set(initial.map(g=>g.id));
    startAuto(()=>Object.fromEntries(SBRows.audit(commentsMap).gaps.filter(g=>wanted.has(g.id)).map(g=>[g.domId,g.pages])));
  }
  let lastReport="";
  function renderAudit(){
    const {gaps,missing,known}=SBRows.audit(commentsMap);
    const panel=$("auditList"),site=Number(pageMeta.siteTotal);
    const rest=site-commentsMap.size-missing;
    const unknown=site?(rest>0?"另有 "+rest+" 条差额待查":rest<0?"统计口径有出入":"无其他差额"):"网页未提供精确总数";
    $("auditSummary").textContent=gaps.length+" 楼待核对 · 已定位缺口 "+missing+" 条";
    $("repairAll").disabled=!gaps.length||!!autoTimer;
    const report=JSON.stringify([gaps,known,unknown,!!autoTimer]);
    if(lastReport===report)return;
    lastReport=report;
    const scroll=panel.scrollTop;
    panel.replaceChildren();
    const hint=document.createElement("p");
    hint.textContent=unknown+"。已读到 "+known+" 楼回复总数。"+(gaps.length?"":"未发现可补抓楼层，可继续加载主楼。");
    panel.append(hint);
    for(const g of gaps){
      const row=document.createElement("div"),name=document.createElement("span");
      row.className="auditRow";
      name.textContent="第 "+g.floor+" 楼 · "+g.user+" · "+(g.expected?g.have+"/"+g.expected+" 条":"已收 "+g.have+" 条")+
        (g.pages.length?" · 待查第 "+g.pages.slice(0,6).join("、")+" 页":"");
      row.append(name);
      for(const [label,action] of [["定位",()=>jumpToCommentOnPage(g.domId)],["补抓",()=>repairGaps(g.id)]]){
        const btn=document.createElement("button");
        btn.textContent=label;
        btn.className="btn btn-sm btn-soft";
        btn.disabled=!!autoTimer;
        btn.onclick=action;
        row.append(btn);
      }
      panel.append(row);
    }
    panel.scrollTop=scroll;
  }
  $("auditBtn").onclick=async()=>{
    if(autoTimer)return;
    const tab=await activeCommentTab();
    if(!tab){pinHint.textContent="请先打开作品页";return;}
    await tickSync(false);
    if(sourceKey(tab.id,tab.url)!==currentSource){pinHint.textContent="无法核对当前页，请刷新";return;}
    if(pageMeta.platform==="bilibili" && (!pageMeta.siteTotal || pageMeta.siteOrigin==="api")){
      const bv=new URL(tab.url).pathname.match(/^\/video\/(BV[a-zA-Z0-9]{10})/)?.[1];
      const source=currentSource;
      if(bv)try{
        const {query}=await import("./bili/subtitles.js");
        const result=await query("web-interface/view?bvid="+bv);
        if(source!==currentSource)return;
        if(result.bvid===bv && Number.isSafeInteger(result.stat?.reply)){
          pageMeta.siteOrigin="api";
          pageMeta.siteTotal=result.stat.reply;
          updateStats();
        }
      }catch{ /* A local gap report still works without a platform count. */ }
    }
    const panel=$("auditPanel");
    panel.hidden=false;
    panel.open=true;
    renderAudit();
  };
  $("repairAll").onclick=()=>repairGaps();

  function renderBodyWithEmojis(item) {
    const raw = String(item.text || "");
    if (!item.emojiMap || !Object.keys(item.emojiMap).length) return esc(raw);
    return esc(raw).replace(/\[([^\[\]]{1,16})\]/g, (full, name) => {
      const url = item.emojiMap[name] || item.emojiMap[`[${name}]`];
      if (!url) return full;
      return `<img class="cmt-emoji" src="${esc(url)}" alt="${esc(full)}" title="${esc(full)}" />`;
    });
  }

  function focusCardInPanel(domId) {
    if (!domId) return;
    const card = listEl.querySelector(`.cmt-item[data-dom-id="${CSS.escape(domId)}"]`);
    if (!card && currentFilter !== "all") {
      document.querySelector('.fpill[data-filter="all"]').click();
      return focusCardInPanel(domId);
    }
    if (!card) {
      statusText.textContent = "没有找到这条评论，请等评论加载后再试";
      return;
    }
    pinHint.textContent = "已定位 · " + card.innerText.trim().split("\n")[0].slice(0, 18);
    card.scrollIntoView({ behavior: "smooth", block: "center" });
    card.classList.add("cmt-flash");
    setTimeout(() => card.classList.remove("cmt-flash"), 1600);
  }

  async function jumpToCommentOnPage(domId) {
    if (!domId) return;
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id || sourceKey(tab.id, tab.url) !== currentSource) {
        statusText.textContent = "请切回原作品再定位，或恢复监听";
        return;
      }
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        args: [domId],
        func: (id) => {
          const findDeep = (root) => {
            const direct = root.querySelector?.(`[data-sb-cmt-id="${id}"]`);
            if (direct) return direct;
            const all = root.querySelectorAll?.("*") || [];
            for (const el of all) {
              if (el.shadowRoot) {
                const hit = findDeep(el.shadowRoot);
                if (hit) return hit;
              }
            }
            return null;
          };
          const el = findDeep(document);
          if (!el) return;
          el.scrollIntoView({ behavior: "smooth", block: "center" });
          const oldOutline = el.style.outline;
          const oldBg = el.style.backgroundColor;
          el.style.outline = "2px solid #fb7299";
          el.style.backgroundColor = "rgba(251, 114, 153, 0.16)";
          setTimeout(() => {
            el.style.outline = oldOutline;
            el.style.backgroundColor = oldBg;
          }, 1800);
        }
      });
    } catch {}
  }

  function renderList(scrollBottom = false) {
    updateStats();
    const keys = commentsOrder.filter((k) => {
      const c = commentsMap.get(k);
      if (!c) return false;
      if (currentFilter === "images") return (c.images?.length || 0) > 0;
      if (currentFilter === "text") return (c.images?.length || 0) === 0;
      return true;
    });

    if (!keys.length) {
      listEl.innerHTML = `<div class="empty-cell">${
        commentsOrder.length ? "当前筛选下没有匹配的评论" : "切到抖音 / 小红书 / B站评论区并下滑，或点「自动加载」，这里会实时同步显示"
      }</div>`;
      return;
    }

    let floorNo = 0;
    const html = keys
      .map((k) => {
        const c = commentsMap.get(k);
        if (!c.isReply) floorNo++;
        const lvHtml = c.level !== undefined && c.level !== null && c.level !== ""
          ? `<span class="cmt-lv cmt-lv-${esc(c.level)}">LV${esc(c.level)}</span>`
          : "";
        const likesHtml = c.likes ? `<span class="cmt-like">❤️ ${esc(c.likes)}</span>` : "";
        const meta = [c.time ? esc(c.time) : "", likesHtml].filter(Boolean).join(" · ");
        const imgsHtml = (c.images || [])
          .map((u) => {
            const checked = pickedImages.has(u) ? "checked" : "";
            const isGif = /\.gif(\?|$)/i.test(u);
            return `<div class="cmt-img-wrap">
              <input type="checkbox" class="cmt-img-pick" data-url="${esc(u)}" title="勾选导出此图" ${checked} />
              <img src="${esc(u)}" class="cmt-img-thumb" data-url="${esc(u)}" loading="lazy" title="点击直接下载此图" />
              <button type="button" class="cmt-img-dl" data-url="${esc(u)}">${isGif ? "GIF⬇" : "⬇"}</button>
            </div>`;
          })
          .join("");

        const bodyHtml = c.text ? renderBodyWithEmojis(c) : (c.images?.length ? "" : '<span class="hint">（无文字内容）</span>');

        return `<div class="cmt-item ${c.isReply ? "is-reply" : ""}" data-dom-id="${esc(c.domId || "")}" title="点击定位到网页对应评论">
          <div class="cmt-head">
            <span>
              <span class="cmt-user">${c.isReply ? "↳ " : `${floorNo}. `}${esc(c.user || "匿名")}</span>${lvHtml}
              ${c.replyTo ? `<span class="cmt-reply-to"> ▸ ${esc(c.replyTo)}</span>` : ""}
            </span>
            <span class="cmt-meta">${meta}</span>
          </div>
          ${bodyHtml ? `<div class="cmt-body">${bodyHtml}</div>` : ""}
          ${imgsHtml ? `<div class="cmt-imgs">${imgsHtml}</div>` : ""}
        </div>`;
      })
      .join("");
    listEl.innerHTML = html;

    listEl.querySelectorAll(".cmt-item").forEach((card) => {
      card.addEventListener("click", (e) => {
        if (e.target.closest(".cmt-img-wrap")) return;
        jumpToCommentOnPage(card.dataset.domId);
      });
    });

    listEl.querySelectorAll(".cmt-img-pick").forEach((cb) => {
      cb.addEventListener("change", function (e) {
        e.stopPropagation();
        const u = this.dataset.url;
        if (this.checked) pickedImages.add(u);
        else pickedImages.delete(u);
        pickedCountEl.textContent = String(pickedImages.size);
      });
    });

    const onSingleDownload = async (u, e) => {
      if (e) e.stopPropagation();
      const ext = /\.gif(\?|$)/i.test(u) ? "gif" : /\.webp(\?|$)/i.test(u) ? "webp" : /\.png(\?|$)/i.test(u) ? "png" : "jpg";
      const fname = `B站字幕/评论图片/${cleanFile(pageMeta.platform + "_" + Date.now(), 40)}.${ext}`;
      try {
        await downloadUrl(u, fname);
        pickedImages.add(u);
        pickedCountEl.textContent = String(pickedImages.size);
      } catch (err) {
        statusText.textContent = "图片下载失败: " + (err.message || "");
      }
    };
    listEl.querySelectorAll(".cmt-img-thumb, .cmt-img-dl").forEach((el) => {
      el.addEventListener("click", (e) => onSingleDownload(el.dataset.url, e));
    });

    if (scrollBottom) {
      listEl.scrollTop = listEl.scrollHeight;
    }
  }

  chrome.runtime.onMessage.addListener((msg, sender) => {
    if (msg && msg.action === "focusComment" && pinToken) {
      if (msg.token !== pinToken || sender.tab?.id !== pinTab) return;
      cancelPin();
      if (!msg.domId) {
        if (msg.missed) pinHint.textContent = "未选中评论，请拖到评论正文上";
        return;
      }
      tickSync(false).then(() => focusCardInPanel(msg.domId));
    }
  });

  const pin = $("cmtPin");
  const pinHint = $("cmtPinHint");
  let pinToken, pinTab, pinTimeout;
  async function activeCommentTab() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab?.id && /^https:\/\/(?:[\w-]+\.)*(douyin|xiaohongshu|bilibili)\.com\//i.test(tab.url) ? tab : null;
  }

  // 在网页隔离环境运行。只在本次操作期间拦截拖放或点选。
  function pagePin(token, mode) {
    if (mode === "cancel") {
      if (window.__bowlPicker?.token === token) window.__bowlPicker.end();
      return;
    }
    window.__bowlPicker?.end();
    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    let target, mark, timer;
    const end = () => {
      controller.abort();
      chrome.runtime.onMessage.removeListener(track);
      clearTimeout(timer);
      mark?.cancel();
      delete window.__bowlPicker;
    };
    window.__bowlPicker = { token, end };
    timer = setTimeout(end, 60000);
    const finish = (domId, missed = false) => {
      end();
      chrome.runtime.sendMessage({ action: "focusComment", token, domId, missed }).catch(() => {});
    };
    const point = e => highlight(e.composedPath().find(n => n.hasAttribute?.("data-sb-cmt-id")));
    const highlight = el => {
      if (el !== target) {
        mark?.cancel();
        target = el;
        mark = el?.animate([{ outline: "2px solid #fb7299", backgroundColor: "#fb729922" }], { duration: 1, fill: "forwards" });
      }
      return el?.getAttribute("data-sb-cmt-id");
    };
    const choose = e => {
      e.preventDefault();
      e.stopImmediatePropagation();
      finish(point(e));
    };
    // 侧栏和页面底边对齐。用物理像素换算缩放，递归命中开放的 Shadow DOM。
    const track = msg => {
      if (msg.action !== "pinMove" || msg.token !== token) return;
      const scale = msg.dpr / devicePixelRatio;
      const leftPanel = msg.panelX < window.screenX + outerWidth / 2;
      const x = leftPanel ? (msg.x - msg.width - 8) * scale : innerWidth + (msg.x + 8) * scale;
      const y = innerHeight - msg.bottom * scale;
      let node = document.elementFromPoint(x, y);
      while (node?.shadowRoot) {
        const inner = node.shadowRoot.elementFromPoint(x, y);
        if (!inner || inner === node) break;
        node = inner;
      }
      while (node && !node.hasAttribute("data-sb-cmt-id")) node = node.parentElement || node.getRootNode().host;
      const id = highlight(node);
      if (msg.drop) finish(id, !id);
    };
    if (mode === "drag") {
      chrome.runtime.onMessage.addListener(track);
    } else {
      window.addEventListener("pointermove", point, options);
      window.addEventListener("click", choose, options);
    }
    window.addEventListener("keydown", e => {
      if (e.key === "Escape") finish();
    }, options);
  }

  function cancelPin() {
    clearTimeout(pinTimeout);
    if (pinTab) chrome.scripting.executeScript({
      target: { tabId: pinTab }, func: pagePin, args: [pinToken, "cancel"]
    }).catch(() => {});
    pinToken = pinTab = null;
    pin.setAttribute("aria-pressed", "false");
    pinHint.textContent = "拖到网页评论上松手，或单击后点选";
  }

  async function startPin(mode) {
    cancelPin();
    stopAuto();
    const token = pinToken = crypto.randomUUID();
    pin.setAttribute("aria-pressed", "true");
    pinHint.textContent = mode === "drag" ? "移到评论上，出现粉框后松手" : "点击网页评论定位 · Esc 取消";
    pinTimeout = setTimeout(cancelPin, 60000);
    try {
      const tab = await activeCommentTab();
      if (pinToken !== token) return;
      if (!tab) throw Error();
      pinTab = tab.id;
      await chrome.scripting.executeScript({ target: { tabId: pinTab }, func: pagePin, args: [token, mode] });
      if (!syncOn && pinToken === token) tickSync(false);
    } catch {
      if (pinToken !== token) return;
      cancelPin();
      pinHint.textContent = "请先打开 B站、抖音或小红书评论区";
    }
  }
  let gesture, dragged = false;
  pin.addEventListener("pointerdown", e => {
    if (e.button !== 0 || !e.isPrimary) return;
    dragged = false;
    pin.setPointerCapture(e.pointerId);
    gesture = { id: e.pointerId, x: e.clientX, y: e.clientY, panelX: e.screenX - e.clientX };
  });
  function movePin(e, drop) {
    const g = gesture;
    if (!g || e.pointerId !== g.id) return;
    if (!g.ready && Math.hypot(e.clientX - g.x, e.clientY - g.y) >= 5) {
      dragged = true;
      g.ready = startPin("drag");
      g.token = pinToken;
    }
    if (drop) gesture = null;
    if (!g.ready) return;
    const msg = { action: "pinMove", token: g.token, x: e.clientX, bottom: innerHeight - e.clientY,
      width: innerWidth, panelX: g.panelX, dpr: devicePixelRatio, drop };
    g.ready.then(() => {
      if (pinTab && pinToken === g.token) chrome.tabs.sendMessage(pinTab, msg).catch(() => {
        if (drop && pinToken === g.token) cancelPin();
      });
    });
  }
  pin.addEventListener("pointermove", e => movePin(e, false));
  pin.addEventListener("pointerup", e => {
    movePin(e, true);
  });
  pin.addEventListener("pointercancel", () => { gesture = null; cancelPin(); });
  pin.addEventListener("click", e => {
    if (!e.detail || !dragged) pinToken ? cancelPin() : startPin("click");
    dragged = false;
  });
  document.addEventListener("keydown", e => { if (pinToken && e.key === "Escape") cancelPin(); });
  window.addEventListener("pagehide", cancelPin);
  chrome.tabs.onActivated.addListener(({ tabId }) => {
    ++syncSeq;
    stopAuto();
    if (pinTab && tabId !== pinTab) cancelPin();
    if (syncOn && !commentTabView.classList.contains("hidden")) tickSync(false);
  });

  const {scrapeActiveComments,collectThread}=BowlScanner({activeCommentTab,sourceKey,SBDiag});
  // 关键修复：按网页真实 DOM 顺序合并，确保新展开的楼中楼永远紧跟在自己的主楼下面！
  function mergeComments(data) {
    if (!data) return false;
    pageMeta = {
      platform: data.platform,
      title: data.title || "评论区",
      author: data.author || "",
      siteTotal:data.siteTotal || pageMeta.siteTotal || 0,
      siteOrigin:data.siteTotal?"page":pageMeta.siteOrigin,
      desc: data.desc || "",
      photos:data.isPhoto ? data.photos : [], contentType:data.isPhoto?"image":"video",
      url: data.url || ""
    };
    const items = data.items || [];
    if (!items.length) return false;

    for(const item of items) for(const [name,url] of Object.entries(item.emojiMap || {})) {
      if(url && !emojiAssets.has(name))emojiAssets.set(name,url);
    }
    const changed=SBRows.merge(commentsMap,items);
    if(changed) commentsOrder=SBRows.order(commentsMap);
    return changed;
  }

  async function tickSync(doAuto = false) {
    try {
      const seq = ++syncSeq;
      const data = await scrapeActiveComments();
      if (seq !== syncSeq || !data) return;
      SBDiag.comments(data,doAuto, data.source===currentSource ? commentsOrder.length : 0);
      data.items = (Array.isArray(data.items) ? data.items : []).filter(x=>x && typeof x === "object").map(x=>({
        ...x, text: typeof x.text==="string"?x.text:"", images:Array.isArray(x.images)?x.images.filter(i=>typeof i==="string"):[]
      })).filter(x=>x.text || x.images.length);
      const changed = switchSource(data.source);
      if (mergeComments(data) || changed) {
        renderList(doAuto);
      }
      if (!doAuto && data?.activeDomId && data.activeDomId !== lastFocusedDomId) {
        lastFocusedDomId = data.activeDomId;
        const card = listEl.querySelector(`.cmt-item[data-dom-id="${CSS.escape(data.activeDomId)}"]`);
        if (card) card.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }
    } catch (err) {
      SBDiag.warn("评论采集", "读取页面失败，请核对页面权限及评论解析规则。已有评论仍可导出。");
      if (doAuto) { stopAuto(); pinHint.textContent = "加载中断，请刷新网页再试"; console.warn(err); }
    }
  }

  function startSyncLoop() {
    if (syncTimer) return;
    syncOn = true;
    syncBtn.textContent = "● 实时监听中（你滑我收）";
    syncBtn.className = "btn btn-sm btn-success grow";
    syncTimer = setInterval(() => {
      if (!commentTabView.classList.contains("hidden") && syncOn && !autoTimer) tickSync(false);
    }, 1000);
  }

  function stopSyncLoop() {
    syncOn = false;
    if (syncTimer) { clearInterval(syncTimer); syncTimer = null; }
    syncBtn.textContent = "○ 监听已暂停（点击恢复）";
    syncBtn.className = "btn btn-sm btn-soft grow";
  }

  async function startAuto(repair=null) {
    if(autoTimer)return;
    const token=autoTimer={};
    $("auditBtn").disabled=true;
    ++syncSeq;
    autoBtn.classList.add("hidden");
    stopBtn.classList.remove("hidden");
    let end="";
    try {
      const tab=await activeCommentTab();
      if(!tab)throw Error("请先打开作品页");
      if(repair && sourceKey(tab.id,tab.url)!==currentSource)throw Error("请回到原作品");
      const before=commentsMap.size;
      const result=await collectThread({
        tab,repair,limit:repair?0:Number(limitSelect.value),cancelled:()=>autoTimer!==token,
        count:()=>commentsMap.size,
        progress:state=>{pinHint.textContent=state;},
        receive:data=>{
          const changed=switchSource(data.source);
          SBDiag.comments(data,true,commentsMap.size);
          if(mergeComments(data)||changed) renderList(false);
          else updateStats();
        }
      });
      end=(repair?"补抓新增 "+(commentsMap.size-before)+" 条 · ":"")+result.reason+" · 确认翻页 "+result.pages+" 次";
    } catch(e) {
      end="加载中断 · "+e.message;
      SBDiag.warn("评论采集","页面已变化或无法继续加载，请核对当前作品。");
    } finally {
      if(autoTimer===token){stopAuto();pinHint.textContent=end;}
    }
  }

  function stopAuto() {
    if(autoTimer)pinHint.textContent="已停止 · 保留已采集评论";
    autoTimer=null;
    $("auditBtn").disabled=false;
    autoBtn.classList.remove("hidden");
    stopBtn.classList.add("hidden");
    updateStats();
  }

  // 独立快照，归档不会清空手动采集结果。只处理匹配的详情页。
  window.SBRefreshThread=async ({url,platform,match,cached,progress,cancelled,limit,mode,siteTotal=0})=>{
    const map=new Map();
    const selected=new Set((cached?.rows||[]).flatMap(c=>c.images||[]));
    const [origin]=await chrome.tabs.query({active:true,currentWindow:true});
    const original=await activeCommentTab();
    let owned,tab=original, latest, outcome, warning="", foreground=false, taken=false, knownTotal=siteTotal;
    const activated=info=>{
      if(!owned)return;
      if(info.tabId===owned.id && !foreground)taken=true;
      if(info.windowId===owned.windowId && info.tabId!==owned.id)foreground=false;
    };
    async function reveal(){
      if(!owned || foreground || taken || !origin || cancelled())return;
      const from=await chrome.tabs.get(origin.id).catch(()=>null);
      const target=await chrome.tabs.get(owned.id).catch(()=>null);
      if(!from?.active || from.url!==origin.url || !target || target.active ||
         target.windowId!==from.windowId || !match(target.url))return;
      foreground=true;
      progress("后台暂未加载评论，正在显示静音临时页…");
      await chrome.tabs.update(owned.id,{active:true});
    }
    async function restore(){
      if(!foreground)return;
      const now=await chrome.tabs.get(owned.id).catch(()=>null);
      const from=await chrome.tabs.get(origin.id).catch(()=>null);
      if(now?.active && from && from.url===origin.url && from.windowId===now.windowId && match(now.url)){
        await chrome.tabs.update(origin.id,{active:true}).catch(()=>{});
      }
      foreground=false;
    }
    const receive=data=>{
      if(!match(data.url)) throw Error("作品编号不符");
      SBDiag.comments(data,true,map.size);
      latest=data;
      knownTotal=data.siteTotal||knownTotal||siteTotal;
      SBRows.merge(map,data.items);
    };
    try {
      if(!tab || !match(tab.url)) {
        owned=await chrome.tabs.create({url:"about:blank",active:false});
        chrome.tabs.onActivated.addListener(activated);
        await chrome.tabs.update(owned.id,{muted:true});
        await chrome.tabs.update(owned.id,{url});
        tab=null;
        for(let i=0;i<25 && !cancelled();i++){
          await new Promise(r=>setTimeout(r,500));
          const t=await chrome.tabs.get(owned.id);
          if(taken || (t.active && !foreground))throw Error("临时标签已被接管");
          if(i===9)await reveal();
          if(t.status==="complete" && match(t.url)){tab=t;break;}
        }
        if(!tab)throw Error("作品页未就绪");
      }
      let warmed=foreground,waits=0;
      const scan=()=>collectThread({tab,limit,progress,cancelled,receive,count:()=>map.size,
        afterScan:async(total,empty,rounds,data,phase)=>{
          if(taken)throw Error("临时标签已被接管");
          if(!owned)return;
          if(phase==="replies"){if(foreground && platform==="bilibili")await restore();return;}
          if(!warmed && ((!total && empty>=1) || (rounds>=1 && (!knownTotal||total<knownTotal)))){
            await reveal();
            warmed=foreground;
            if(foreground)data.waiting=true;
          }
          if(foreground && data.hidden && waits++<20){
            data.hold="等待评论页可见，请保持 Chrome 窗口可见 · 已收集 "+total;
          }
        }});
      outcome=await scan();
      // 只重试仍属于本任务、未被用户接管且仍指向同一作品的临时页。
      if(!cancelled() && owned && !taken && !foreground && !map.size &&
         knownTotal>0 && !latest?.restricted && !latest?.notice && !latest?.candidates){
        const target=await chrome.tabs.get(owned.id).catch(()=>null);
        if(target && !target.active && !taken && match(target.url)){
          progress("未读到评论，正在重试静音临时页（1/1）");
          await chrome.tabs.reload(owned.id);
          for(let i=0;i<20 && !cancelled() && !taken;i++){
            await new Promise(r=>setTimeout(r,500));
            const fresh=await chrome.tabs.get(owned.id).catch(()=>null);
            if(!fresh || !match(fresh.url) || fresh.active)break;
            if(fresh.status==="complete"){
              tab=fresh;
              warmed=false;
              outcome=await scan();
              break;
            }
          }
        }
      }
      if(!map.size && latest)warning=latest.candidates?"评论节点未能解析":latest.hasBiliRoot?"评论组件未返回内容":"未发现评论组件";
      if(!warning && (!map.size || latest?.restricted || latest?.notice || latest?.obscured || outcome.reason.includes("未响应") ||
          (knownTotal && map.size!==knownTotal && outcome.reason!=="已达上限"))) warning=outcome.reason;
    } catch(e){warning=e.message;}
    finally {
      if(owned) {
        await restore();
        chrome.tabs.onActivated.removeListener(activated);
        const t=await chrome.tabs.get(owned.id).catch(()=>null);
        if(!taken && t && !t.active && (match(t.url)||t.url==="about:blank"))await chrome.tabs.remove(owned.id).catch(()=>{});
      }
    }
    const rows=SBRows.order(map).map(k=>map.get(k)).filter(c=>!SBRows.plainMention(c)).map(c=>({
      ...SBRows.context(map,c),siteId:c.siteId,user:c.user,replyTo:c.replyTo,time:c.time,likes:c.likes,text:c.text,isReply:c.isReply,
      emojiMap:c.emojiMap||{},images:(c.images||[]).filter(u=>mode==="all" || (mode==="picked" && selected.has(u)))
    }));
    if(warning){
      const reason=/^(作品页未就绪|临时标签已被接管|作品编号不符|页面或作品已切换|未读到评论|未发现评论组件|评论组件未返回内容|评论节点未能解析|部分翻页未响应|页面需要验证，已暂停自动操作|回复按钮被遮挡或不在可点击区域)$/.test(warning)?warning:
        knownTotal ? "页面标注 "+knownTotal+" 条，收集 "+map.size+" 条" :
        /permission|access|权限/i.test(warning)?"无法访问评论页":"未能确认全部回复";
      SBDiag.warn("归档评论",reason+"，已保留可读取的数据。");
    }
    const meta=latest?{platform,url,title:latest.title,author:latest.author,desc:latest.desc,photos:latest.isPhoto?latest.photos:[]}:cached?.meta;
    return {meta,rows:map.size?rows:(cached?.rows||[]),warning,siteTotal:knownTotal,raw:map.size || cached?.raw || cached?.rows?.length || 0,limited:outcome?.reason==="已达上限"};
  };

  window.SBThreads = () => {
    const mode = imgModeSelect.value;
    return [{commentsMap,commentsOrder,pickedImages,pageMeta}, ...collections.values()]
      .map(t=>({meta:t.pageMeta, raw:t.commentsOrder.length, rows:t.commentsOrder.map(k=>t.commentsMap.get(k)).filter(c=>c && !SBRows.plainMention(c)).map(c=>({
        ...SBRows.context(t.commentsMap,c),siteId:c.siteId,user:c.user,text:c.text,isReply:c.isReply,replyTo:c.replyTo,time:c.time,likes:c.likes,
        emojiMap:c.emojiMap||{},images:(c.images||[]).filter(u=>mode==="all" || (mode==="picked" && t.pickedImages.has(u)))
      }))}));
  };
  async function exportComments() {
    if (!commentsOrder.length) {
      statusText.textContent = "还没有收集到任何评论";
      return;
    }
    const fmt = formatSelect.value;
    const imgMode = imgModeSelect.value;
    const platName = pageMeta.platform === "douyin" ? "抖音" : pageMeta.platform === "xiaohongshu" ? "小红书" : "B站";
    const baseName = `【评论】【${platName}】—${cleanFile(pageMeta.author || "未知", 18)}—${cleanFile(pageMeta.title, 42)}.${fmt}`;
    const fullPath = `B站字幕/评论区/${baseName}`;

    const rows = commentsOrder.map(k=>commentsMap.get(k)).filter(c=>c && !SBRows.plainMention(c)).map(c=>{
      const row={...c,...SBRows.context(commentsMap,c)};
      if(row.rootMissing)delete row.parentKey;
      return row;
    });
    if(!rows.length){statusText.textContent="全部为纯 @，没有可导出的评论";return;}
    let content = "";
    let floorNo = 0;

    if (fmt === "json") {
      content = JSON.stringify({ ...pageMeta, collected:commentsMap.size, excludedMentions:commentsMap.size-rows.length, count: rows.length, comments: rows }, null, 2);
    } else if (fmt === "md") {
      const lines = [
        "---",
        `platform: ${platName}`,
        `author: "${(pageMeta.author || "").replace(/"/g, "'")}"`,
        `date: ${todayStr()}`,
        `type: 评论区`,
        `count: ${rows.length}`,
        `url: ${pageMeta.url}`,
        "tags:",
        `  - ${platName}`,
        "  - 评论区",
        "---",
        "",
        `# ${pageMeta.title}`,
        "",
        pageMeta.url ? `> 原链接：${pageMeta.url}` : "",
        pageMeta.author ? `> 作者：${pageMeta.author}` : "",
        pageMeta.desc ? `\n## 简介 / 正文\n\n${pageMeta.desc}\n` : "",
        `## 评论区（共 ${rows.length} 条）`,
        ""
      ];
      rows.forEach((c) => {
        if (!c.isReply) floorNo++;
        const prefix = c.rootMissing ? "\n- ↳ （"+c.rootLabel+"）" : c.isReply ? "  - ↳ " : `${floorNo}. `;
        const lv = c.level !== undefined && c.level !== "" ? ` \`LV${c.level}\`` : "";
        const reply = c.replyTo ? ` ▸ **${c.replyTo}**` : "";
        const meta = [c.time, c.likes ? `❤️ ${c.likes}` : ""].filter(Boolean).join(" · ");
        lines.push(`${prefix}**${c.user}**${lv}${reply}${meta ? `（${meta}）` : ""}：${c.text}`);
        if (imgMode !== "none") {
          (c.images || []).forEach((u) => {
            if (imgMode === "all" || pickedImages.has(u)) lines.push(`   ![图片](${u})`);
          });
        }
      });
      content = lines.filter((l) => l !== undefined).join("\n");
    } else {
      const lines = [
        `${pageMeta.title}（${platName} · 共 ${rows.length} 条评论）`,
        pageMeta.author ? `作者：${pageMeta.author}` : "",
        pageMeta.url ? `链接：${pageMeta.url}` : "",
        pageMeta.desc ? `简介：${pageMeta.desc}` : "",
        "========================================",
        ""
      ].filter(Boolean);
      rows.forEach((c) => {
        if (!c.isReply) floorNo++;
        const prefix = c.rootMissing ? "\n↳ （"+c.rootLabel+"）" : c.isReply ? "    ↳ " : `${floorNo}. `;
        const lv = c.level !== undefined && c.level !== "" ? `[LV${c.level}]` : "";
        const reply = c.replyTo ? ` ▸ ${c.replyTo}` : "";
        const meta = [c.time, c.likes ? `❤️${c.likes}` : ""].filter(Boolean).join(" · ");
        const imgTag = imgMode !== "none" && (c.images || []).length
          ? " " + c.images.map((u) => (/\.gif(\?|$)/i.test(u) ? "[GIF]" : "[图片]")).join(" ")
          : "";
        lines.push(`${prefix}${c.user}${lv}${reply}${meta ? `（${meta}）` : ""}：${c.text}${imgTag}`);
      });
      content = lines.join("\n");
    }

    const mime = fmt === "json" ? "application/json;charset=utf-8" : fmt === "md" ? "text/markdown;charset=utf-8" : "text/plain;charset=utf-8";
    const savedPath=await downloadText(content, fullPath, mime);

    const urlsToDl = new Set();
    if (imgMode === "picked") pickedImages.forEach((u) => urlsToDl.add(u));
    else if (imgMode === "all") rows.forEach((c) => (c.images || []).forEach((u) => urlsToDl.add(u)));
    let dlCount = 0,failed=0;
    for (const u of urlsToDl) {
      dlCount++;
      const ext = /\.gif(\?|$)/i.test(u) ? "gif" : /\.webp(\?|$)/i.test(u) ? "webp" : /\.png(\?|$)/i.test(u) ? "png" : "jpg";
      await downloadUrl(u, `B站字幕/评论图片/${cleanFile(pageMeta.platform, 12)}_${dlCount}.${ext}`).catch(() => {failed++});
    }

    if (saveEmojisCb.checked && emojiAssets.size > 0) {
      for (const [name, u] of emojiAssets.entries()) {
        const ext = /\.gif(\?|$)/i.test(u) ? "gif" : /\.webp(\?|$)/i.test(u) ? "webp" : "png";
        await downloadUrl(u, `B站字幕/评论表情/${pageMeta.platform}_${cleanFile(name, 20)}.${ext}`).catch(() => {failed++});
      }
    }

    statusText.textContent = `已导出 ${rows.length} 条评论 · ${savedPath}${failed?" · "+failed+" 个附件待核对":""}`;
  }

  tabMainBtn.addEventListener("click", () => {
    tabMainBtn.classList.add("active");
    tabCommentBtn.classList.remove("active");
    mainTabView.classList.remove("hidden");
    cancelPin();
    commentTabView.classList.add("hidden");
    stopAuto();
  });

  tabCommentBtn.addEventListener("click", () => {
    tabCommentBtn.classList.add("active");
    tabMainBtn.classList.remove("active");
    commentTabView.classList.remove("hidden");
    mainTabView.classList.add("hidden");
    tickSync(false);
    if (syncOn) startSyncLoop();
  });

  syncBtn.addEventListener("click", () => {
    if (syncOn) stopSyncLoop();
    else { startSyncLoop(); tickSync(false); }
  });

  autoBtn.addEventListener("click", ()=>startAuto());
  stopBtn.addEventListener("click", stopAuto);
  topBtn?.addEventListener("click", () => { listEl.scrollTo({ top: 0, behavior: "smooth" }); });
  botBtn?.addEventListener("click", () => { listEl.scrollTo({ top: listEl.scrollHeight, behavior: "smooth" }); });
  clearBtn.addEventListener("click", () => {
    stopAuto();
    $("auditPanel").hidden=true;
    commentsMap.clear();
    commentsOrder = [];
    pickedImages.clear();
    emojiAssets.clear();
    lastFocusedDomId = "";
    renderList();
  });

  document.querySelectorAll(".fpill[data-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".fpill[data-filter]").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      currentFilter = btn.dataset.filter || "all";
      renderList();
    });
  });

  exportBtn.addEventListener("click",async()=>{
    exportBtn.disabled=true;
    try{$("archiveCurrentMsg").textContent="";await exportComments()}
    catch(e){
      BowlDownloads.report($("archiveCurrentMsg"),e);
      SBDiag.warn("下载",e.renamed?"评论文件名或目录被更改，请查看浏览器下载记录":"评论导出未完成，请查看下载记录");
    }finally{exportBtn.disabled=false}
  });
})();
