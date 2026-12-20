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

  function downloadUrl(url, filename) {
    return new Promise((resolve, reject) => {
      const safe = String(filename || "comment_file")
        .replace(/\\/g, "/")
        .replace(/^\/+/, "")
        .replace(/[：:*?"<>|]/g, "_");
      chrome.downloads.download({ url, filename: safe, conflictAction: "uniquify", saveAs: false }, (id) => {
        if (chrome.runtime.lastError) reject(new Error(chrome.runtime.lastError.message));
        else resolve(id);
      });
    });
  }

  async function downloadText(text, filename, mime = "text/plain;charset=utf-8") {
    const blob = new Blob([text], { type: mime });
    const dataUrl = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result || ""));
      r.onerror = () => reject(new Error("编码失败"));
      r.readAsDataURL(blob);
    });
    return downloadUrl(dataUrl, filename);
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

  async function scrapeActiveComments(plan = null, target = null) {
    const tab = target || await activeCommentTab();
    if (!tab) return null;

    const injected = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      args: [plan],
      func: (plan) => {
        const cleanInline = (s) => String(s || "").replace(/[ \t\r]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
        const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();
        const url = location.href;
        if (plan && plan.url !== url) {
          const work = href => {
            const u=new URL(href);
            return [u.origin,u.pathname.replace(/\/$/,""),u.searchParams.get("p")||"1",
              u.searchParams.get("modal_id"),u.searchParams.get("note_id")].join("|");
          };
          if(work(plan.url)!==work(url))return null;
        }
        const plat = /douyin\.com/i.test(url)
          ? "douyin"
          : /xiaohongshu\.com/i.test(url)
          ? "xiaohongshu"
          : "bilibili";

        const queryAllDeep = (selector, root = document, out = []) => {
          if (root.querySelectorAll) {
            root.querySelectorAll(selector).forEach((el) => out.push(el));
            root.querySelectorAll("*").forEach((el) => {
              if (el.shadowRoot) queryAllDeep(selector, el.shadowRoot, out);
            });
          }
          return out;
        };

        window.__bowlCmtSeq = window.__bowlCmtSeq || 1;
        let candidates = 0;
        const nodes = new Map();
        const tagDom = (el) => {
          candidates++;
          let id = el.getAttribute("data-sb-cmt-id");
          if (!id) {
            id = "blc_" + window.__bowlCmtSeq++;
            el.setAttribute("data-sb-cmt-id", id);
          }
          nodes.set(id,el);
          return id;
        };

        // 先读取当前页，再操作网页。以楼内回复变化确认翻页。
        const boxes=new Map(),owners=new Map(),pagers=new Map(),activePages=new Map();
        const biliRoot=document.querySelector("bili-comments")?.shadowRoot;
        let confirmed=0;
        let expanded=0, moved=false, pageClicks=0, waiting=0, blocked=0, pagerCount=0;
        const action = () => {
          const time = Date.now();
          if (window.__bowlScan?.token !== plan.token) window.__bowlScan={token:plan.token,seen:new Map(),forward:new WeakSet()};
          const state=window.__bowlScan;
          const scroller = () => {
            if (plat==="bilibili") return document.scrollingElement;
            const item=document.querySelector(plat==="douyin"?'[data-e2e="comment-item"]':'.parent-comment, .comment-item');
            for(let n=item?.parentElement;n && n!==document.body;n=n.parentElement) {
              if(/auto|scroll/.test(getComputedStyle(n).overflowY) && n.scrollHeight>n.clientHeight+1) return n;
            }
            return document.querySelector(plat==="douyin"?'[data-e2e="comment-list"]':'.note-scroller');
          };
          if (plan.phase==="roots") {
            if (plat==="douyin" && !results.length && !state.opened) {
              const open=document.querySelector('[data-e2e="feed-active-video"] [data-e2e="feed-comment-icon"], [data-e2e="detail-comment-icon"], [data-e2e="feed-comment-icon"]');
              if(open && open.getClientRects().length) {open.click();state.opened=true;moved=true;return;}
            }
            const holder=document.querySelector("bili-comments");
            if(plat==="bilibili" && !results.length && holder) {
              holder.scrollIntoView({block:"start",behavior:"instant"});
              return;
            }
            const sc=scroller();
            if(sc) {
              const before=sc.scrollTop;
              const tail=biliRoot?.querySelector("bili-comment-thread-renderer:last-of-type");
              if(tail && sc.scrollHeight-before-sc.clientHeight<3)tail.scrollIntoView({block:"end",behavior:"instant"});
              else sc.scrollTop=sc.scrollHeight;
              moved=Math.abs(before-sc.scrollTop)>2;
            }
            return;
          }
          const visible=b=>b.getClientRects().length && !b.matches(':disabled,[disabled],[aria-disabled=true],.disabled') && getComputedStyle(b).pointerEvents!=="none";
          for(const [box,last] of state.seen) {
            const sig=boxes.get(box);
            if(last.next && sig && last.sig!==sig) {
              confirmed++;
              last.next=false;
            }
          }
          const roots=plat==="bilibili" ? (boxes.size?[...boxes.keys()]:document.querySelectorAll(".sub-reply-list, .reply-item")) :
            [...document.querySelectorAll(plat==="douyin"?'[data-e2e="comment-list"], [data-e2e="comment-item"]':'.comments-container,.reply-container,.parent-comment,.comment-list-container')];
          const acted=new Set();
          const selectors='button, a, span, div, [role=button], [aria-label], #view-more, bili-text-button, bili-comment-button, li, [title], [part]';
          const controls=[];
          for(const root of roots) {
            const ownerId=owners.get(root);
            if(plan.targets && plat==="bilibili" && !Object.hasOwn(plan.targets,ownerId))continue;
            const desired=plan.targets?.[ownerId]?.find(n=>n!==activePages.get(root));
            if(plan.targets?.[ownerId]?.length && !desired)continue;
            const pager=pagers.get(root);
            const box=root.shadowRoot||root;
            const bili=plat==="bilibili";
            const els=bili?queryAllDeep(selectors,box):Array.from(box.querySelectorAll(selectors));
            for(const el of els) {
              if(el.children.length>6 || el.closest('a[href^="http"],a[href^="/"],.note-text,.reply-content,[contenteditable=true],#contents,bili-comment-reply-renderer,bili-rich-text')) continue;
              const label=clean(el.getAttribute("aria-label")||el.getAttribute("title")||el.textContent).replace(/\s/g,"");
              const direct=!!desired && !!pager && pager.contains(el) && label===String(desired);
              if(plan.targets && !bili){
                const wrapper=el.closest(".parent-comment")||el.closest('[data-e2e="comment-item"]')||root;
                const node=wrapper.matches("[data-sb-cmt-id]")?wrapper:wrapper.querySelector("[data-sb-cmt-id]");
                if(!Object.hasOwn(plan.targets,node?.getAttribute("data-sb-cmt-id")))continue;
              }
              const next=direct||bili && /^(下一页|下页)$/.test(label);
              const back=bili && !state.forward.has(root) && /^(上一页|上页)$/.test(label);
              const more=bili && (el.id==="view-more" || /^(共\d+条回复[，,]?)?点击查看$/.test(label));
              if(!next && !back && !more && !/^(?:展开|查看)(?:更多|全部|剩余)?(?:\d+条)?回复$/.test(label))continue;
              let btn=el.closest("button,[role=button],.show-more,.expand-replies")||el;
              if(!visible(btn) || acted.has(btn))continue;
              if(next) pagerCount++;
              acted.add(btn);
              controls.push({root,btn,next,back,label,direct});
            }
          }
          // 每楼每轮最多一次。翻页优先，等待回复内容实际变化后才能继续。
          const clicked=new Set();
          for(const {root,btn,next,back,label} of controls.sort((a,b)=>Number(b.direct)-Number(a.direct)||Number(b.back)-Number(a.back)||Number(b.next)-Number(a.next))) {
            if(expanded>=3)break;
            const owner=plat==="bilibili"?root:(btn.closest('.parent-comment,[data-e2e="comment-item"],.reply-container')||btn);
            if(clicked.has(owner))continue;
            if(controls.some(c=>c.btn!==btn && btn.contains(c.btn) && c.next===next))continue;
            clicked.add(owner);
            const sr=owner.shadowRoot||owner;
            const signature=plat==="bilibili" ? boxes.get(owner)||clean(sr.textContent).slice(-90) : label+"|"+owner.querySelectorAll(".comment-item,[data-e2e=comment-item]").length;
            const key=owner;
            const last=state.seen.get(key);
            if(last?.sig===signature) {
              if(time-last.at<2400){waiting++;continue;}
              if(last.attempt>=2){blocked++;continue;}
            }
            if(plat!=="bilibili") {
              btn.scrollIntoView({block:"center",behavior:"instant"});
              const rect=btn.getBoundingClientRect();
              const hit=document.elementFromPoint(rect.left+rect.width/2,rect.top+rect.height/2);
              if(hit && btn.contains(hit))btnClick(hit.closest("svg")?.parentElement||hit);
              else {blocked++;continue;}
            } else btnClick(btn);
            function btnClick(node) {
              if(!node.isConnected || typeof node.click!=="function")return;
              if(next || (!back && plat==="bilibili"))state.forward.add(root);
              state.seen.set(key,{sig:signature,next:next||back,at:time,attempt:last?.sig===signature?last.attempt+1:1});
              if(next && plat==="bilibili" && boxes.has(owner))owner.__bowlPending={sig:signature,page:/^\d+$/.test(label)?Number(label):activePages.get(owner)+1};
              node.click();
              expanded++;
              if(next) pageClicks++;
            }
          }
        };

        // 保留换行格式 & 内联小表情
        const parseRichText = (root) => {
          if (!root) return { text: "", emojis: {} };
          const emojis = {};
          const walk = (node) => {
            if (node.nodeType === 3) return node.nodeValue || "";
            if (node.nodeType !== 1) return "";
            const tag = node.tagName;
            if (tag === "IMG") {
              const alt = clean(node.getAttribute("alt") || node.getAttribute("title") || "表情");
              const src = node.currentSrc || node.getAttribute("src") || "";
              const label = alt.startsWith("[") && alt.endsWith("]") ? alt : `[${alt}]`;
              const key = label.slice(1, -1);
              if (src && /^https?:\/\//i.test(src)) emojis[key] = src;
              return label;
            }
            if (tag === "BR") return "\n";
            const isBlock = tag === "P" || tag === "DIV";
            let out = "";
            if (node.shadowRoot) {
              node.shadowRoot.childNodes.forEach((ch) => { out += walk(ch); });
            } else {
              node.childNodes.forEach((ch) => { out += walk(ch); });
            }
            return isBlock ? out + "\n" : out;
          };
          return { text: cleanInline(walk(root)), emojis };
        };

        // 过滤 B站 个性装扮 / 头像框 / 粉丝牌 / 会员图标
        const isJunkBiliImg = (urlStr) => {
          return /\/bfs\/garb\/|\/bfs\/face\/|\/bfs\/pendant\/|\/bfs\/vip\/|\/bfs\/sycp\/|\/bfs\/activity-plat\/|\/bfs\/bangumi\/|\/sailing\/|\/ornament\/|\/medal\/|\/level_|icon-vip/i.test(urlStr);
        };

        const collectImages = (container, skipNested = false) => {
          const imgs = [];
          container.querySelectorAll("img").forEach((img) => {
            if (skipNested && img.closest('[data-e2e="comment-item"]') !== container) return;
            const src = img.currentSrc || img.getAttribute("src") || "";
            if (!src || !/^https?:\/\//i.test(src)) return;
            if (plat === "bilibili" && isJunkBiliImg(src)) return;
            const r = img.getBoundingClientRect();
            const isSmallEmoji = (r.width > 0 && r.width <= 38 && r.height <= 38) || /emoji|face|sticker-sm/i.test(img.className || "");
            if (isSmallEmoji) return;
            if (/avatar|head|user-icon|garb|ornament|pendant|medal|sailing/i.test(img.className || "")) return;
            if (r.width >= 48 || r.height >= 48 || /comment-image|note-img/i.test(img.className || "")) {
              if (!imgs.includes(src)) imgs.push(src);
            }
          });
          return imgs;
        };

        let pageTitle = clean(document.title).replace(/\s*-\s*(抖音|小红书|哔哩哔哩).*$/i, "");
        let pageAuthor = "";
        let pageDesc = "";
        if (plat === "douyin") {
          const descEl = document.querySelector('[data-e2e="video-desc"], [data-e2e="detail-video-title"], h1');
          if (descEl) pageDesc = descEl.textContent.trim();
          const aEl = document.querySelector('[data-e2e="video-author-uniqueid"], [data-e2e="feed-video-nickname"], [data-e2e="user-title"]');
          if (aEl) pageAuthor = clean(aEl.textContent).replace(/^@/, "");
          if (pageDesc) pageTitle = pageDesc.slice(0, 60);
        } else if (plat === "xiaohongshu") {
          const tEl = document.querySelector("#detail-title, .note-content .title");
          if (tEl) pageTitle = clean(tEl.textContent).slice(0, 60);
          const dEl = document.querySelector("#detail-desc, .note-content .desc");
          if (dEl) pageDesc = dEl.textContent.trim();
          const aEl = document.querySelector(".author-wrapper .username, .info .name");
          if (aEl) pageAuthor = clean(aEl.textContent);
        } else {
          const dEl = document.querySelector(".basic-desc-info, #v_desc");
          if (dEl) pageDesc = dEl.textContent.trim();
          const aEl = document.querySelector(".up-name, .up-detail-top .up-name");
          if (aEl) pageAuthor = clean(aEl.textContent);
        }

        const results = [];
        let activeDomId = "";

        if (plat === "douyin") {
          const timeRe = /^(\d+(?:分钟|小时|天|周|个月|年)前(?:\s*·\s*[^\s]{1,10})?|\d{4}-\d{2}-\d{2}(?:\s*·\s*[^\s]{1,10})?|\d{2}-\d{2}(?:\s*·\s*[^\s]{1,10})?|刚刚(?:\s*·\s*[^\s]{1,10})?)$/;
          const numRe = /^\d+(?:\.\d+)?[万亿wW]?$/;
          const actionRe = /^(回复|分享|赞|踩|展开\d*条回复|收起|删除|置顶|作者|…|\.\.\.|📍)$/;

          document.querySelectorAll('[data-e2e="comment-item"]').forEach((el) => {
            const domId = tagDom(el);
            const rect = el.getBoundingClientRect();
            if (!activeDomId && rect.top >= 60 && rect.top <= window.innerHeight * 0.45) {
              activeDomId = domId;
            }
            const clone = el.cloneNode(true);
            clone.querySelectorAll('[data-e2e="comment-item"], [data-e2e="comment-reply-list"], .reply-list, .sb-pin-btn').forEach((n) => n.remove());

            let user = "";
            let replyTo = "";
            const isReply = Boolean(el.parentElement?.closest('[data-e2e="comment-item"], [data-e2e="comment-reply-list"], .reply-list'));

            const userLinks = Array.from(el.querySelectorAll('a[href*="/user/"]'))
              .filter((a) => a.closest('[data-e2e="comment-item"]') === el)
              .map((a) => clean(a.textContent))
              .filter(Boolean);
            const uniqUsers = [];
            for (const u of userLinks) { if (!uniqUsers.includes(u)) uniqUsers.push(u); }
            if (uniqUsers.length >= 1) user = uniqUsers[0];
            if (uniqUsers.length >= 2 && !uniqUsers[1].startsWith("@")) replyTo = uniqUsers[1];

            // 脱离文档的 clone.innerText 会退化为 textContent，丢掉所有布局换行。
            const lines = node => {
              if (node.nodeType === 3) return node.nodeValue;
              if (node.nodeType !== 1 || node.matches("svg,button,[role=button],script,style")) return "";
              if (node.matches("br")) return "\n";
              const text = Array.from(node.childNodes, lines).join("");
              return node.matches("div,p,li,a,time") ? "\n" + text + "\n" : text;
            };
            const rawLines = lines(clone).split(/\n+/).map(clean).filter(Boolean);
            let time = "";
            let likes = "";
            const bodyLines = [];
            for (let i = 0; i < rawLines.length; i++) {
              const line = rawLines[i];
              if (actionRe.test(line) || /^展开\d+条$/.test(line) || /^\.{3}$/.test(line)) continue;
              if (timeRe.test(line)) { if (!time) time = line; continue; }
              if (numRe.test(line)) { if (!likes) likes = line; continue; }
              if (!user && i === 0) {
                if (line.includes("▸") || line.includes("►")) {
                  const ps = line.split(/[▸►]/).map(clean);
                  user = ps[0] || "";
                  replyTo = replyTo || ps[1] || "";
                } else {
                  user = line;
                }
                continue;
              }
              if (line === user || (replyTo && line === replyTo) || line === `${user}${replyTo}`) continue;
              // 清理末尾粘贴进来的 “5天前·广东 5 分享 回复”
              const cleaned = line.trim();
              if (cleaned && cleaned !== user) bodyLines.push(cleaned);
            }

            let richText = bodyLines.join("\n");
            let emojis = {};
            const localNodes = Array.from(el.querySelectorAll("span, div, p")).filter(
              (n) => n.closest('[data-e2e="comment-item"]') === el
            );
            for (const n of localNodes) {
              if (n.querySelectorAll("span, div, p").length > 2) continue;
              const imgCount = n.querySelectorAll("img").length;
              const t = clean(n.textContent);
              if (!t && imgCount === 0) continue;
              if (t === user || t === replyTo || t === time || numRe.test(t) || actionRe.test(t)) continue;
              if (imgCount > 0 && t.length <= 200) {
                const parsed = parseRichText(n);
                if (parsed.text && parsed.text.length >= richText.length * 0.4) {
                  richText = parsed.text;
                  emojis = parsed.emojis;
                  break;
                }
              }
            }

            const images = collectImages(el, true);
            if (!richText && !images.length) return;
            results.push({
              domId,
              user: user || "抖音用户",
              replyTo,
              isReply: isReply || Boolean(replyTo),
              text: richText,
              emojiMap: emojis,
              images,
              time,
              likes: likes || ""
            });
          });
        } else if (plat === "xiaohongshu") {
          document.querySelectorAll(".parent-comment, .comment-item").forEach((el) => {
            if (el.matches(".parent-comment") && el.querySelector(".comment-item:not(.reply-container *)")) return;
            const domId = tagDom(el);
            const isChild = el.classList.contains("comment-item") && Boolean(el.closest(".reply-container"));
            const user = clean(el.querySelector(".author .name, .name")?.textContent || "");
            const contentNode = el.querySelector(".content .note-text, .content");
            const rich = parseRichText(contentNode);
            const time = clean(el.querySelector(".date")?.textContent || "");
            const likes = clean(el.querySelector(".like-wrapper .count")?.textContent || "");
            const images = collectImages(el, false);
            let replyTo = "";
            const rm = rich.text.match(/^回复\s*@?([^：:\s]{1,20})[：:\s]/);
            if (rm) replyTo = rm[1];
            if (!rich.text && !images.length) return;
            results.push({
              domId,
              user: user || "小红书用户",
              replyTo,
              isReply: isChild,
              text: rich.text,
              emojiMap: rich.emojis,
              images,
              time,
              likes: /^\d+/.test(likes) ? likes : ""
            });
          });
        } else {
          // B站新版 Shadow DOM 评论：按主楼 -> 子回复 严格顺序抓取
          const extractBiliUserAndLevel = (sr) => {
            const ui = sr.querySelector("bili-comment-user-info");
            const uiSr = ui?.shadowRoot || sr;
            const user = clean(
              uiSr.querySelector("#user-name a, #user-name")?.textContent ||
              sr.querySelector("#user-name a, #user-name")?.textContent || ""
            );
            let level = "";
            const lvImg = uiSr.querySelector("#user-level img, img[src*='level_']");
            if (lvImg) {
              const m = (lvImg.getAttribute("src") || "").match(/level_(\d)/i) || (lvImg.getAttribute("alt") || "").match(/(\d)/);
              if (m) level = m[1];
            }
            return { user, level };
          };

          const extractBiliPics = (sr) => {
            const pics = [];
            const picBox = sr.querySelector("bili-comment-pictures-renderer");
            const roots = picBox?.shadowRoot ? [picBox.shadowRoot] : [];
            for (const r of roots) {
              queryAllDeep("img", r).forEach((img) => {
                const src = img.currentSrc || img.getAttribute("src") || "";
                if (!src || !/^https?:\/\//i.test(src) || isJunkBiliImg(src)) return;
                if (!pics.includes(src)) pics.push(src);
              });
            }
            return pics;
          };

          const direct=biliRoot?.querySelectorAll("bili-comment-thread-renderer");
          const threads = direct?.length?direct:queryAllDeep("bili-comment-thread-renderer");
          if (threads.length > 0) {
            for (const th of threads) {
              const thSr = th.shadowRoot;
              if (!thSr) continue;
              const mainEl = thSr.querySelector("bili-comment-renderer");
              if (mainEl?.shadowRoot) {
                const sr = mainEl.shadowRoot;
                const domId = tagDom(mainEl);
                const { user, level } = extractBiliUserAndLevel(sr);
                const richEl = sr.querySelector("bili-rich-text");
                const richRoot = richEl?.shadowRoot?.querySelector("#contents") || richEl || sr.querySelector("#content");
                const rich = parseRichText(richRoot);
                const actSr = sr.querySelector("bili-comment-action-buttons-renderer")?.shadowRoot || sr;
                const time = clean(actSr.querySelector("#pubdate")?.textContent || "");
                const likes = clean(actSr.querySelector("#like #count, #count")?.textContent || "");
                const images = extractBiliPics(sr);
                if (rich.text || images.length) {
                  results.push({ domId, user: user || "B站用户", level, replyTo: "", isReply: false, text: rich.text, emojiMap: rich.emojis, images, time, likes: /^\d+/.test(likes) ? likes : "" });
                }
              }
              // 子回复严格跟在主楼后面
              const repliesBox = thSr.querySelector("bili-comment-replies-renderer");
              const firstReply=results.length;
              const subRenderers = repliesBox?.shadowRoot ? queryAllDeep("bili-comment-reply-renderer", repliesBox.shadowRoot) : [];
              for (const sub of subRenderers) {
                const sr = sub.shadowRoot;
                if (!sr) continue;
                const domId = tagDom(sub);
                const { user, level } = extractBiliUserAndLevel(sr);
                const richEl = sr.querySelector("bili-rich-text");
                const richRoot = richEl?.shadowRoot?.querySelector("#contents") || richEl || sr.querySelector("#content");
                const rich = parseRichText(richRoot);
                const actSr = sr.querySelector("bili-comment-action-buttons-renderer")?.shadowRoot || sr;
                const time = clean(actSr.querySelector("#pubdate")?.textContent || "");
                const likes = clean(actSr.querySelector("#like #count, #count")?.textContent || "");
                const images = extractBiliPics(sr);
                let replyTo = "";
                const rm = rich.text.match(/^回复\s*@?([^：:\s]{1,20})[：:\s]/);
                if (rm) replyTo = rm[1];
                if (rich.text || images.length) {
                  results.push({ domId, user: user || "B站用户", level, replyTo, isReply: true, text: rich.text, emojiMap: rich.emojis, images, time, likes: /^\d+/.test(likes) ? likes : "" });
                }
              }
              const main=results[firstReply-1]
              if(repliesBox?.shadowRoot && main && !main.isReply){
                owners.set(repliesBox,main.domId)
                const sr=repliesBox.shadowRoot
                const more=sr.querySelector("#view-more,.view-more")
                const label=clean(more?.parentElement?.textContent||sr.textContent).replace(/\s+/g,"")
                const expected=label.match(/共([\d,]+)条回复/)
                if(expected)main.expected=Number(expected[1].replaceAll(",",""))
                main.folded=!!(more?.getClientRects().length||label.includes("点击查看"))
                const widget=sr.querySelector("bili-pagination,bili-comment-pagination,#pagination,.pagination")
                const pager=widget?.shadowRoot||widget
                if(pager){
                  pagers.set(repliesBox,pager)
                  const caption=clean(pager.textContent).replace(/\s+/g,"")
                  main.pageCount=Number(caption.match(/共(\d+)页/)?.[1])||0
                  const active=pager.querySelector('[aria-current="page"],[aria-current="true"],.active,.current,[active],.is-active,.selected,[selected],[part="active"]')
                  const index=Number(clean(active?.textContent))
                  if(index>0 && index<=main.pageCount)main.activePage=index
                  else if(main.pageCount && !caption.includes("上一页"))main.activePage=1
                  else if(main.pageCount && !caption.includes("下一页"))main.activePage=main.pageCount
                  if(!main.activePage){
                    const nums=[...pager.querySelectorAll("*")].filter(n=>!n.children.length && /^\d+$/.test(n.textContent.trim()) && n.getClientRects().length)
                    const highlighted=nums.filter(n=>/active|current|selected/i.test(n.className+" "+n.getAttribute("part"))||getComputedStyle(n).cursor!=="pointer")
                    const uniqueColor=nums.filter(n=>nums.filter(m=>getComputedStyle(m).color===getComputedStyle(n).color).length===1)
                    const pick=highlighted.length===1?highlighted[0]:uniqueColor.length===1?uniqueColor[0]:null
                    if(pick)main.activePage=Number(pick.textContent.trim())
                  }
                  const sig=results.slice(firstReply).map(r=>JSON.stringify([r.user,r.text,r.images])).join("|")
                  const pending=repliesBox.__bowlPending
                  if(sig && pending && sig!==pending.sig){
                    if(pending.page>0 && pending.page<=main.pageCount)repliesBox.__bowlVerified={sig,page:pending.page}
                    delete repliesBox.__bowlPending
                  }
                  if(repliesBox.__bowlVerified?.sig===sig)main.activePage=repliesBox.__bowlVerified.page
                  if(main.activePage)activePages.set(repliesBox,main.activePage)
                  main.visibleReplies=results.length-firstReply
                }
              }
              if(repliesBox)boxes.set(repliesBox,results.slice(firstReply).map(r=>JSON.stringify([r.user,r.text,r.images])).join("|"));
            }
          } else {
            document.querySelectorAll(".reply-item, .sub-reply-item").forEach((el) => {
              const domId = tagDom(el);
              const isReply = el.classList.contains("sub-reply-item");
              const user = clean(el.querySelector(".user-name, .sub-user-name")?.textContent || "");
              const contentNode = el.querySelector(".reply-content, .sub-reply-content");
              const rich = parseRichText(contentNode);
              const time = clean(el.querySelector(".reply-time, .sub-reply-time")?.textContent || "");
              const likes = clean(el.querySelector(".reply-like span, .sub-reply-like span")?.textContent || "");
              const images = collectImages(el, false);
              let replyTo = "";
              const rm = rich.text.match(/^回复\s*@?([^：:\s]{1,20})[：:\s]/);
              if (rm) replyTo = rm[1];
              if (!rich.text && !images.length) return;
              results.push({ domId, user: user || "B站用户", level: "", replyTo, isReply, text: rich.text, emojiMap: rich.emojis, images, time, likes });
            });
          }
        }

        for(const row of results) {
          const el=nodes.get(row.domId);
          const siteId=el?.getAttribute("data-rpid") || el?.getAttribute("data-comment-id") || el?.id?.match(/^comment-([a-z0-9]{8,})$/i)?.[1];
          if(siteId) row.siteId=siteId;
          if(plat!=="bilibili" && el && !row.isReply){
            const wrapper=el.closest(".parent-comment")||el
            row.folded=Array.from(wrapper.querySelectorAll("button,span,div")).some(n=>
              n.children.length<4 && n.getClientRects().length && /^(?:展开|查看)(?:更多|全部|剩余)?(?:\d+条)?回复$/.test(clean(n.textContent).replace(/\s/g,"")))
          }
          if(plat==="bilibili" && el) {
            const signature=JSON.stringify([row.user,row.text,row.time]);
            if(el.__bowlSignature && el.__bowlSignature!==signature) {
              row.domId="blc_"+window.__bowlCmtSeq++;
              el.setAttribute("data-sb-cmt-id",row.domId);
            }
            el.__bowlSignature=signature;
          }
        }
        let siteTotal=0;
        if(plat==="bilibili") {
          const header=biliRoot?.querySelector("bili-comments-header-renderer, bili-comment-header-renderer, #header") || queryAllDeep("bili-comments-header-renderer, bili-comment-header-renderer")[0];
          const n=header?.shadowRoot?.querySelector("#count,.count") || document.querySelector(".reply-header .total-reply, .total-reply, .reply-header .total");
          const raw=clean(n?.textContent).replace(/,/g,"");
          if(/^\d+$/.test(raw)) siteTotal=Number(raw);
          if(!siteTotal && biliRoot) {
            const head=biliRoot.querySelector("bili-comments-header-renderer, bili-comment-header-renderer, #header, [slot=header]")
            const roots=[head?.shadowRoot,head,biliRoot].filter(Boolean)
            for(const r of roots){
              const num=r.querySelector("#count,#total,.total,.count,#comment-count,[part=count],#comments-count")
              const text=clean(num?.textContent||num?.shadowRoot?.textContent).replace(/[,\s]/g,"")
              const match=text.match(/^(?:评论)?(\d+)$/)
              if(match){siteTotal=Number(match[1]);break}
            }
          }
        } else {
          const container=document.querySelector(plat==="douyin"?'[data-e2e="comment-list"]':".comments-container,.note-scroller");
          const match=container?.textContent?.replace(/[,\s]/g,"").match(/(?:共(\d+)条评论|全部评论[（(](\d+)[）)])/);
          if(match)siteTotal=Number(match[1]||match[2]);
        }
        if(plan)action();
        return {
          siteTotal,moved,pageClicks,confirmed,waiting,blocked,pagerCount,
          platform: plat,
          title: pageTitle,
          author: pageAuthor,
          desc: pageDesc,
          url,
          activeDomId,
          photos: plat==="bilibili" ? [] : Array.from(document.querySelectorAll(plat==="xiaohongshu"
            ? ".note-container .swiper-slide img, .note-container .note-slider-img, .note-container .img-container img"
            : '[data-e2e="feed-active-video"] .swiper-slide img, [data-e2e="detail-photo"] img'))
            .map(img=>img.currentSrc || img.src).filter(u=>/^https?:/.test(u)),
          isPhoto: plat==="xiaohongshu" ? !document.querySelector(".note-container video, .player-container video") : plat==="douyin" && /\/note\//.test(location.pathname),
          candidates, expanded, items: results,
          restricted: plat === "xiaohongshu" && /登录查看全部评论/.test(document.querySelector(".comments-container, .note-scroller")?.textContent || ""),
          hasComments: !results.length && /(?:共|全部评论[（(])\s*[1-9][\d,.万]*\s*(?:条评论|[）)])/.test(
            document.querySelector(".comments-container, [data-e2e=comment-list], .note-scroller, bili-comments")?.textContent?.slice(0,500) || "")
        };
      }
    });
    const data = injected?.[0]?.result;
    if (data) data.source = sourceKey(tab.id, data.url);
    return data || null;
  }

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

  async function collectThread({tab, limit, cancelled, progress, receive, count,repair}) {
    const plan={token:crypto.randomUUID(),url:tab.url,phase:"roots"};
    let still=0, previous=-1, pages=0, failed=0, empty=0, last, rounds=0;
    while(!cancelled()) {
      if(repair){
        plan.phase="replies";
        plan.targets=repair();
        if(!Object.keys(plan.targets).length)return {last,pages,reason:"已核对可识别的缺口"};
      }
      const data=await scrapeActiveComments(plan,tab);
      if(!data) throw Error("页面或作品已切换");
      if(cancelled())break;
      receive(data);
      last=data;
      const total=count();
      const growth=total>previous;
      previous=total;
      pages+=data.confirmed||0;
      const loading=plan.phase==="roots";
      still=growth || data.moved || data.expanded || data.waiting ? 0 : still+1;
      failed=data.blocked;
      empty=total?0:empty+1;
      rounds=growth || data.confirmed ? 0 : rounds+1;
      const state=(repair?"正在补抓 · 确认翻页 "+pages+" 次":loading?"① 加载主楼":"② 展开回复 · 确认翻页 "+pages+" 次")+" · 已收集 "+total;
      progress(state);
      if(limit && total>=limit) return {last,pages,reason:"已达上限"};
      if(loading && (still>=3 || rounds>=5) && (total || empty>=8)) {
        plan.phase="replies";
        still=rounds=0;
      } else if(!loading && (still>=3 || rounds>=18)) {
        if(failed || rounds>=18) SBDiag.warn("评论翻页","部分展开或下一页无响应，已保留采集结果，请核对页面差额。");
        return {last,pages,reason:failed||rounds>=18?"部分翻页未响应":total?"未发现更多可操作项":"未读到评论"};
      }
      await new Promise(resolve=>setTimeout(resolve,loading?1050:900));
    }
    return {last,pages,reason:"已停止"};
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
  window.SBRefreshThread=async ({url,platform,match,cached,progress,cancelled,limit,mode})=>{
    const map=new Map();
    const selected=new Set((cached?.rows||[]).flatMap(c=>c.images||[]));
    const original=await activeCommentTab();
    let owned,tab=original, latest, outcome, warning="";
    const receive=data=>{
      if(!match(data.url)) throw Error("作品编号不符");
      SBDiag.comments(data,true,map.size);
      latest=data;
      SBRows.merge(map,data.items);
    };
    try {
      if(!tab || !match(tab.url)) {
        owned=await chrome.tabs.create({url:"about:blank",active:false});
        await chrome.tabs.update(owned.id,{muted:true});
        await chrome.tabs.update(owned.id,{url});
        tab=null;
        for(let i=0;i<25 && !cancelled();i++){
          await new Promise(r=>setTimeout(r,500));
          const t=await chrome.tabs.get(owned.id);
          if(t.active)throw Error("临时标签已被接管");
          if(t.status==="complete" && match(t.url)){tab=t;break;}
        }
        if(!tab)throw Error("作品页未就绪");
      }
      outcome=await collectThread({tab,limit,progress,cancelled,receive,count:()=>map.size});
      if(!map.size || latest?.restricted || outcome.reason.includes("未响应") ||
          (latest?.siteTotal && map.size!==latest.siteTotal && outcome.reason!=="已达上限")) warning=outcome.reason;
    } catch(e){warning=e.message;}
    finally {
      if(owned) {
        const t=await chrome.tabs.get(owned.id).catch(()=>null);
        if(t && !t.active && (match(t.url)||t.url==="about:blank"))await chrome.tabs.remove(owned.id).catch(()=>{});
      }
    }
    const rows=SBRows.order(map).map(k=>map.get(k)).filter(c=>!SBRows.plainMention(c)).map(c=>({
      user:c.user,replyTo:c.replyTo,time:c.time,likes:c.likes,text:c.text,isReply:c.isReply,
      images:(c.images||[]).filter(u=>mode==="all" || (mode==="picked" && selected.has(u)))
    }));
    if(warning)SBDiag.warn("归档评论","未能确认全部回复，已保留可读取的数据。请检查页面加载和登录状态。");
    const meta=latest?{platform,url,title:latest.title,author:latest.author,desc:latest.desc,photos:latest.isPhoto?latest.photos:[]}:cached?.meta;
    return {meta,rows:map.size?rows:(cached?.rows||[]),warning,raw:map.size,limited:outcome?.reason==="已达上限"};
  };

  window.SBThreads = () => {
    const mode = imgModeSelect.value;
    return [{commentsMap,commentsOrder,pickedImages,pageMeta}, ...collections.values()]
      .map(t=>({meta:t.pageMeta, rows:t.commentsOrder.map(k=>t.commentsMap.get(k)).filter(c=>c && !SBRows.plainMention(c)).map(c=>({
        user:c.user,text:c.text,isReply:c.isReply,replyTo:c.replyTo,time:c.time,likes:c.likes,
        images:(c.images||[]).filter(u=>mode==="all" || (mode==="picked" && t.pickedImages.has(u)))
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

    const rows = commentsOrder.map(k=>commentsMap.get(k)).filter(c=>c && !SBRows.plainMention(c));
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
        const prefix = c.isReply ? "  - ↳ " : `${floorNo}. `;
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
        const prefix = c.isReply ? "    ↳ " : `${floorNo}. `;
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
    await downloadText(content, fullPath, mime);

    const urlsToDl = new Set();
    if (imgMode === "picked") pickedImages.forEach((u) => urlsToDl.add(u));
    else if (imgMode === "all") rows.forEach((c) => (c.images || []).forEach((u) => urlsToDl.add(u)));
    let dlCount = 0;
    for (const u of urlsToDl) {
      dlCount++;
      const ext = /\.gif(\?|$)/i.test(u) ? "gif" : /\.webp(\?|$)/i.test(u) ? "webp" : /\.png(\?|$)/i.test(u) ? "png" : "jpg";
      await downloadUrl(u, `B站字幕/评论图片/${cleanFile(pageMeta.platform, 12)}_${dlCount}.${ext}`).catch(() => {});
    }

    if (saveEmojisCb.checked && emojiAssets.size > 0) {
      for (const [name, u] of emojiAssets.entries()) {
        const ext = /\.gif(\?|$)/i.test(u) ? "gif" : /\.webp(\?|$)/i.test(u) ? "webp" : "png";
        await downloadUrl(u, `B站字幕/评论表情/${pageMeta.platform}_${cleanFile(name, 20)}.${ext}`).catch(() => {});
      }
    }

    statusText.textContent = `已导出 ${rows.length} 条评论${dlCount ? ` + ${dlCount} 张图` : ""} -> ${fullPath}`;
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

  exportBtn.addEventListener("click", exportComments);
})();
