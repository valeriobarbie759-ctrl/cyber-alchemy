import * as Bili from "./bili/sources.js"
import {snapshot} from "./bili/danmaku.js"
window.SBDanmaku = snapshot;
// 都到碗里来 (SenseVoice 本地极速版) - 简洁版侧边栏逻辑

(() => {
  "use strict";

  const $ = (id) => document.getElementById(id);

  const els = {
    asrStatusPill: $("asrStatusPill"),
    asrStatusText: $("asrStatusText"),
    urlTypeSelect: $("urlTypeSelect"),
    urlInput: $("urlInput"),
    getPageUrlBtn: $("getPageUrlBtn"),
    addBtn: $("addBtn"),

    batchGetSubtitleBtn: $("batchGetSubtitleBtn"),
    transcribeAudioBtn: $("transcribeAudioBtn"),
    noSubBadge: $("noSubBadge"),
    clearTableBtn: $("clearTableBtn"),

    progressWrap: $("progressWrap"),
    progressFill: $("progressFill"),
    progressText: $("progressText"),

    totalCount: $("totalCount"),
    doneCount: $("doneCount"),
    videoTableBody: $("videoTableBody"),

    formatSelect: $("formatSelect"),
    exportModeSelect: $("exportModeSelect"),
    fileNameSelect: $("fileNameSelect"),
    sortOrderSelect: $("sortOrderSelect"),
    subFolderInput: $("subFolderInput"),
    filenamePreview: $("filenamePreview"),
    exportTableBtn: $("exportTableBtn"),
    toast: $("toast")
  };

  let videos = [];
  window.BowlWorks = () => videos.map(v=>({
    platform:v.platform,bvid:v.bvid,page:v.page,title:v.title,author:v.author,
    sourceUrl:v.sourceUrl, contentType:v.contentType,description:v.description,tags:v.tags,
    cid:v.cid,replyTotal:v.replyTotal,cover:v.cover,srt:v.srtContent,transcriptSource:v.isTranscribed?'SenseVoice':'平台字幕',comments:v.comments,photos:v.photos,date:v.publishDate?fmtDate(v.publishDate):"",
    subtitle:isReady(v) && v.contentType!=="image" ? formatBody(v,"txt") : ""
  }));
  let toastTimer = null;

  const PLACEHOLDERS = {
    video: "粘贴视频链接 (BV/av/b23.tv)...",
    user: "粘贴 UP主主页链接...",
    favorite: "粘贴收藏夹链接...",
    collection: "粘贴合集链接...",
    selection: "粘贴含分P的视频链接...",
    history: "B站历史，每次添加最近 30 条",
    search: "切换到搜索页后点“当前页”",
    auto: "支持 B站 / 抖音 / 小红书链接...",
    douyin_video: "打开抖音视频页后点“当前页”",
    douyin_list: "打开抖音主页/合集（下滑加载更多）后点添加",
    xhs_video: "打开小红书视频笔记页后点“当前页”",
    xhs_list: "打开小红书主页/收藏（下滑加载更多）后点添加"
  };

  // ---------- 工具 ----------
  function toast(msg, type = "") {
    els.toast.textContent = msg;
    els.toast.className = `toast ${type}`;
    els.toast.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => els.toast.classList.add("hidden"), 2800);
  }

  function showProgress(pct, text) {
    els.progressWrap.classList.remove("hidden");
    els.progressFill.style.width = `${Math.max(0, Math.min(100, Math.round(pct)))}%`;
    els.progressText.textContent = text;
  }

  function hideProgress() {
    els.progressWrap.classList.add("hidden");
  }

  function sendMsg(payload) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(payload, (res) => {
        if (chrome.runtime.lastError) {
          SBDiag.warn("扩展通信", "后台未响应，当前项失败，请重试或重载扩展。");
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        try { resolve(SBDiag.response(payload.action, res) || {}); }
        catch { SBDiag.warn("扩展通信", "响应检查异常，已继续使用原始结果。"); resolve(res || {}); }
      });
    });
  }

  function fmtDate(ts) {
    if (!ts) return "-";
    const d = new Date(Number(ts) * 1000);
    if (Number.isNaN(d.getTime())) return "0000-00-00";
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  }

  function cleanName(name, maxLen = 70) {
    return (
      String(name || "")
        .replace(/[\\/:*?"<>|\r\n\t]+/g, "_")
        .replace(/\s+/g, " ")
        .replace(/^[\s._-]+|[\s._-]+$/g, "")
        .slice(0, maxLen) || "untitled"
    );
  }

  function esc(s) {
    return String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  // ---------- 状态检测 ----------
  async function checkAsrStatus() {
    try {
      const res = await fetch("http://127.0.0.1:18765/health");
      if (res.ok) {
        const state = await res.json().catch(()=>null);
        if (state?.ok !== true || typeof state.model !== "string")
          SBDiag.warn("本地转写", "健康检查 ok / model 异常，请核对本地服务版本。");
        if (state?.ok === false || !state) throw Error("未就绪");
        els.asrStatusPill.className = "pill pill-ok";
        els.asrStatusText.textContent = "转写就绪";
        return true;
      }
    } catch {}
    els.asrStatusPill.className = "pill pill-warn";
    els.asrStatusText.textContent = "转写待启动";
    return false;
  }

  // ---------- 偏好持久化 ----------
  function getMetaFields() {
    return Array.from(document.querySelectorAll(".meta-cb:checked")).map((cb) => cb.value);
  }

  function savePrefs() {
    chrome.storage.local.set({
      defaultFormat: els.formatSelect.value,
      defaultExportMode: els.exportModeSelect.value,
      defaultFileNameFormat: els.fileNameSelect.value,
      defaultSortOrder: els.sortOrderSelect.value,
      defaultSubFolder: els.subFolderInput.value.trim(),
      defaultMetaFields: getMetaFields()
    });
    updatePreview();
  }

  async function loadPrefs() {
    const d = await chrome.storage.local.get([
      "defaultFormat",
      "defaultExportMode",
      "defaultFileNameFormat",
      "defaultSortOrder",
      "defaultSubFolder",
      "defaultMetaFields"
    ]);
    if (d.defaultFormat) els.formatSelect.value = d.defaultFormat;
    if (d.defaultExportMode) els.exportModeSelect.value = d.defaultExportMode;
    if (d.defaultFileNameFormat) els.fileNameSelect.value = d.defaultFileNameFormat;
    if (d.defaultSortOrder) els.sortOrderSelect.value = d.defaultSortOrder;
    if (typeof d.defaultSubFolder === "string") els.subFolderInput.value = d.defaultSubFolder;
    if (Array.isArray(d.defaultMetaFields)) {
      document.querySelectorAll(".meta-cb").forEach((cb) => {
        cb.checked = d.defaultMetaFields.includes(cb.value);
      });
    }
    updatePreview();
    checkAsrStatus();
  }

  // ---------- 命名与排序 ----------
  function buildFileName(video, ext) {
    const typeTag = video.contentType === "image" ? "【图文】" : "";
    const author = cleanName(video.author || "未知UP主", 30);
    const title = cleanName(video.title || video.bvid || "视频", 65);
    const date = fmtDate(video.publishDate);
    const sep = "—";
    const fmt = els.fileNameSelect.value;
    switch (fmt) {
      case "author-title-date": return `${typeTag}【${author}】${sep}${title}${sep}【${date}】.${ext}`;
      case "title-author-date": return `${title}${sep}【${author}】${sep}【${date}】.${ext}`;
      case "date-title": return `【${date}】${sep}${title}.${ext}`;
      case "title-date": return `${title}${sep}【${date}】.${ext}`;
      case "author-date-title":
      default: return `${typeTag}【${author}】${sep}【${date}】${sep}${title}.${ext}`;
    }
  }

  function updatePreview() {
    const ext = els.formatSelect.value;
    const sample = { author: "UP主", title: "视频标题", publishDate: Math.floor(new Date("2026-01-21").getTime() / 1000) };
    const name = buildFileName(sample, ext);
    const folder = exportFolder();
    els.filenamePreview.textContent =
      els.exportModeSelect.value === "zip"
        ? `都到碗里来.zip → ${name}`
        : folder
        ? `${folder}/${name}`
        : name;
  }

  function sortForExport(list) {
    const mode = els.sortOrderSelect.value;
    const arr = list.slice();
    if (mode === "table") return arr;
    const dir = mode === "author-date-desc" ? -1 : 1;
    arr.sort((a, b) => {
      const ac = String(a.author || "").localeCompare(String(b.author || ""), "zh-CN");
      if (ac !== 0) return ac;
      const dd = (Number(a.publishDate) || 0) - (Number(b.publishDate) || 0);
      if (dd !== 0) return dd * dir;
      return (Number(a.page) || 0) - (Number(b.page) || 0);
    });
    return arr;
  }

  // ---------- 字幕格式转换 ----------
  function rawToTxt(raw) {
    const out = [];
    for (const line of String(raw || "").split("\n")) {
      const t = line.trim();
      if (!t || /^\d+$/.test(t) || t.includes(" --> ")) continue;
      if (out[out.length - 1] !== t) out.push(t);
    }
    return out.join("\n").trim();
  }

  function rawToSrt(raw) {
    const lines = String(raw || "").split("\n");
    let out = "";
    let idx = 1;
    for (let i = 0; i < lines.length; i++) {
      const t = lines[i].trim();
      if (!t.includes(" --> ")) continue;
      const parts = t.split(" --> ");
      const ts = parts.length === 2 ? `${parts[0].replace(".", ",")} --> ${parts[1].replace(".", ",")}` : t;
      const body = [];
      for (let j = i + 1; j < lines.length; j++) {
        const next = lines[j].trim();
        if (!next || next.includes(" --> ") || /^\d+$/.test(next)) break;
        body.push(next);
        i = j;
      }
      if (body.length) {
        out += `${idx}\n${ts}\n${body.join("\n")}\n\n`;
        idx++;
      }
    }
    return out.trim();
  }

  function formatBody(v, fmt) {
    if (v.isTranscribed || v.direct) {
      if (fmt === "srt" && v.srtContent) return v.srtContent;
      if (fmt === "md") return `# ${v.title}\n\n${v.subtitleText}\n`;
      return v.subtitleText;
    }
    if (fmt === "srt") return rawToSrt(v.subtitleText);
    const txt = rawToTxt(v.subtitleText);
    return fmt === "md" ? `# ${v.title}\n\n${txt}\n` : txt;
  }

  function prependMeta(text, v, fmt) {
    const fields = getMetaFields();
    if (!fields.length) return text;
    const rows = [];
    for (const f of fields) {
      if (f === "title" && v.title) rows.push(`视频标题：${v.title}`);
      if (f === "author" && v.author) rows.push(`视频作者：${v.author}`);
      if (f === "publishDate" && v.publishDate) rows.push(`发布日期：${fmtDate(v.publishDate)}`);
      if (f === "link" && v.platform!=="bilibili") rows.push("作品链接："+v.sourceUrl.split("?")[0]);
      else if (f === "link" && v.bvid) rows.push(`视频链接：https://www.bilibili.com/video/${v.bvid}${v.page > 1 ? `?p=${v.page}` : ""}`);
      if (f === "tags" && v.tags?.length) rows.push(`视频标签：${v.tags.map((t) => `#${t}`).join(" ")}`);
      if (f === "description" && v.description) rows.push(`视频简介：${String(v.description).trim()}`);
    }
    let out = text;
    if (rows.length) {
      out = rows.join("\n") + (fmt === "md" ? "\n\n---\n\n" : "\n\n---\n正文内容\n---\n\n") + out;
    }
    return out;
  }

  // ---------- 表格 ----------
  function isReady(v) {
    return v && v.status === "ok" && Boolean(v.subtitleText);
  }

  function renderTable() {
    const scope=$("archiveScope"),before=scope.value
    scope.replaceChildren(new Option("全部作品（"+videos.length+"）","all"),...videos.map((v,i)=>new Option((i+1)+". "+v.title,v.bvid+":"+v.page)))
    scope.classList.toggle("hidden",videos.length<2)
    if([...scope.options].some(o=>o.value===before))scope.value=before
    els.totalCount.textContent = String(videos.length);
    els.doneCount.textContent = String(videos.filter(isReady).length);
    const noSubCount = videos.filter((v) => v.contentType!=="image" && v.status === "none").length;
    els.noSubBadge.textContent = String(noSubCount);
    els.noSubBadge.classList.toggle("hidden", noSubCount === 0);

    const tbody = els.videoTableBody;
    tbody.innerHTML = "";
    if (!videos.length) {
      tbody.innerHTML = '<tr><td colspan="7" class="empty-cell">从网页添加作品，或粘贴链接开始</td></tr>';
      return;
    }

    videos.forEach((v, i) => {
      const tr = document.createElement("tr");
      const vUrl = v.sourceUrl || `https://www.bilibili.com/video/${v.bvid}${v.page > 1 ? `?p=${v.page}` : ""}`;
      const aUrl = v.platform === "bilibili" && v.mid ? `https://space.bilibili.com/${v.mid}` : "#";

      let st = '<span class="st-idle">未获取</span>';
      if (v.status === "loading") st = '<span class="st-loading">处理中</span>';
      else if (v.status === "ok") st = `<span class="st-ok">${v.contentType === "image" ? "已提取" : v.isTranscribed ? "已转写" : "已获取"}</span>`;
      else if (v.status === "none") st = '<span class="st-err">无字幕</span>';
      else if (v.status === "blocked") st = '<span class="st-err">访问受限</span>';
      else if (v.status === "error") st = `<span class="st-err" title="${esc(v.errMsg)}">失败</span>`;

      let lang = '<span class="st-idle">-</span>';
      if (v.tracks?.length) {
        lang = `<select class="lang-sel" data-i="${i}">${v.tracks
          .map((t) => `<option value="${esc(t.trackId)}" ${t.trackId === v.selectedTrackId ? "selected" : ""}>${esc(t.lan_doc)}</option>`)
          .join("")}</select>`;
      } else if (v.contentType === "image") {
        lang = '<span class="tag-img">图文</span>';
      } else if (v.isTranscribed) {
        lang = '<span class="tag-vid">转写</span>';
      } else if (v.platform && v.platform !== "bilibili") {
        lang = '<span class="tag-vid">视频</span>';
      }

      tr.innerHTML = `
        <td>${i + 1}</td>
        <td class="cell-title" title="${esc(v.title)}"><a href="${vUrl}" target="_blank">${esc(v.title)}</a></td>
        <td class="cell-author" title="${esc(v.author)}"><a href="${aUrl}" target="_blank">${esc(v.author)}</a></td>
        <td>${fmtDate(v.publishDate)}</td>
        <td>${st}</td>
        <td>${lang}</td>
        <td>
          ${isReady(v) ? `<button class="row-btn copy-btn" data-i="${i}" title="复制纯文本">📋</button>` : ""}
          <button class="row-btn del-btn" data-i="${i}" title="移除">🗑️</button>
        </td>
      `;
      tbody.appendChild(tr);
    });

    tbody.querySelectorAll(".lang-sel").forEach((sel) => {
      sel.addEventListener("change", async function () {
        const v = videos[Number(this.dataset.i)];
        const track = v?.tracks?.find((t) => t.trackId === this.value);
        if (!v || !track) return;
        this.disabled=true;
        try{
          await Bili.choose(v,track);
          toast("已切换到 "+track.name,"ok");
        } catch(e){
          this.value=v.selectedTrackId;
          toast(e.message,"err");
        } finally {this.disabled=false;}
      });
    });

    tbody.querySelectorAll(".copy-btn").forEach((b) => {
      b.addEventListener("click", async function () {
        const v = videos[Number(this.dataset.i)];
        if (!v) return;
        await navigator.clipboard.writeText(prependMeta(formatBody(v, "txt"), v, "txt"));
        toast("已复制纯文本", "ok");
      });
    });

    tbody.querySelectorAll(".del-btn").forEach((b) => {
      b.addEventListener("click", function () {
        videos.splice(Number(this.dataset.i), 1);
        renderTable();
      });
    });
  }

  function addItem(item) {
    if (!item?.bvid) return false;
    if (videos.some((v) => (v.bvid === item.bvid && v.page === (item.page||1)))) {
      return false;
    }
    videos.push({
      platform: item.platform || "bilibili",
      sourceUrl: item.url || "",
      replyTotal:item.replyTotal||0,
      cover:item.cover || "",
      photos:item.photos || [],
      expectedDuration:item.expectedDuration||0,
      mediaUrls: Array.isArray(item.mediaUrls) ? item.mediaUrls : [],
      contentType: item.contentType || "video",
      comments: Array.isArray(item.comments) ? item.comments : [],
      bvid: item.bvid || item.id,
      aid: item.aid || 0,
      cid: item.cid || 0,
      page: item.page || 1,
      part:item.duration && item.cid ? item : null,
      title: item.title || item.bvid,
      author: item.author || "未知UP主",
      mid: item.mid || item.full_data?.owner?.mid || 0,
      publishDate: item.publishDate || 0,
      tags: Array.isArray(item.tags) ? item.tags : [],
      description: item.description || "",
      status: "idle",
      subtitleText: "",
      srtContent: "",
      isTranscribed: false,
      tracks: [],
      selectedTrackId: "",
      trackCache: {},
      errMsg: ""
    });
    return true;
  }

  // ---------- URL 解析与添加 ----------
  function detectType(raw) {
    const s = String(raw || "");
    if (/douyin\.com/i.test(s)) {
      if (/\/user\/|\/collection\/|\/search\//i.test(s) && !/modal_id=\d+/i.test(s)) return "douyin_list";
      if (/\/video\/\d+|\/note\/\d+|modal_id=\d+|recommend=1|\/jingxuan|\/follow|\/friend|^https?:\/\/(www\.)?douyin\.com\/?(\?.*)?$/i.test(s)) return "douyin_video";
      return "douyin_list";
    }
    if (/xiaohongshu\.com|xhslink\.com/i.test(s)) {
      if (/\/explore\/[0-9a-f]+|\/discovery\/item\/[0-9a-f]+/i.test(s)) return "xhs_video";
      return "xhs_list";
    }
    const kind=Bili.parse(s)?.type;
    return kind==="short"?"video":kind||null;
  }

  async function collectFromActiveTab(platform, mode) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error("未找到当前标签页");
    const injected = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      args: [platform, mode],
      func: (plat, m) => {
        const clean = (t) => String(t || "").replace(/\s+/g, " ").trim();
        const pageUrl = location.href;

        const parseRelDate = (txt) => {
          const t = clean(txt);
          const now = Date.now();
          let ms = 0;
          let r;
          if ((r = t.match(/(\d+)\s*分钟前/))) ms = Number(r[1]) * 60e3;
          else if ((r = t.match(/(\d+)\s*小时前/))) ms = Number(r[1]) * 3600e3;
          else if ((r = t.match(/(\d+)\s*天前/))) ms = Number(r[1]) * 86400e3;
          else if ((r = t.match(/(\d+)\s*周前/))) ms = Number(r[1]) * 7 * 86400e3;
          else if ((r = t.match(/(\d+)\s*个月前/))) ms = Number(r[1]) * 30 * 86400e3;
          else if ((r = t.match(/(\d+)\s*年前/))) ms = Number(r[1]) * 365 * 86400e3;
          else if ((r = t.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) {
            const d = new Date(Number(r[1]), Number(r[2]) - 1, Number(r[3]));
            return Number.isNaN(d.getTime()) ? 0 : Math.floor(d.getTime() / 1000);
          } else {
            return 0;
          }
          return Math.floor((now - ms) / 1000);
        };

        // 收集当前页面真实媒体 URL
        const mediaUrls = [];
        const addUrl = (u) => {
          if (u && /^https?:\/\//i.test(u) && !u.startsWith("blob:") && !mediaUrls.includes(u)) {
            mediaUrls.push(u);
          }
        };

        const activeRoot = plat === "douyin"
          ? (document.querySelector('[data-e2e="feed-active-video"]') || document)
          : document;

        // 优先取视口内正在播放的视频
        const videos = Array.from(activeRoot.querySelectorAll("video"));
        let bestVideo = null;
        let bestScore = -1;
        for (const v of videos) {
          const rect = v.getBoundingClientRect();
          const vis = Math.max(0, Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0));
          const score = (v.paused ? 0 : 10000) + vis;
          if (score > bestScore && rect.width > 50 && rect.height > 50) {
            bestScore = score;
            bestVideo = v;
          }
        }
        if (bestVideo) {
          addUrl(bestVideo.currentSrc);
          addUrl(bestVideo.src);
          bestVideo.querySelectorAll("source").forEach((s) => addUrl(s.src));
        }
        if (m === "video") {
          let title = clean(document.title).replace(/\s*-\s*(抖音|小红书).*$/i, "");
          let author = plat === "douyin" ? "抖音博主" : "小红书博主";
          let pubDate = 0;

          if (plat === "douyin") {
            const root = activeRoot;
            const aEl = root.querySelector('[data-e2e="video-author-uniqueid"], [data-e2e="feed-video-nickname"], [data-e2e="user-title"], a[href*="/user/"] span');
            if (aEl && clean(aEl.textContent)) author = clean(aEl.textContent).replace(/^@/, "");
            const tEl = root.querySelector('[data-e2e="video-desc"], [data-e2e="detail-video-title"], h1');
            if (tEl && clean(tEl.textContent)) title = clean(tEl.textContent).slice(0, 80);
            const dEl = root.querySelector('[data-e2e="detail-video-publish-time"], span');
            if (dEl) pubDate = parseRelDate(root.innerText.slice(0, 400));
            if (author === "抖音博主") {
              const atMatch = (root.innerText || "").match(/@([^\s·\n]{1,24})/);
              if (atMatch) author = atMatch[1];
            }
          } else {
            const aEl = document.querySelector(".author-wrapper .username, .info .name, .author .name");
            if (aEl && clean(aEl.textContent)) author = clean(aEl.textContent);
            const tEl = document.querySelector("#detail-title, .note-content .title, #detail-desc");
            if (tEl && clean(tEl.textContent)) title = clean(tEl.textContent).slice(0, 80);
            const dEl = document.querySelector(".bottom-container .date, .date");
            if (dEl) pubDate = parseRelDate(dEl.textContent);
          }

          // 提取正文/简介、标签、可见评论，并区分图文 vs 视频
          let desc = "";
          const tags = [];
          const comments = [];
          let isImagePost = false;

          if (plat === "xiaohongshu") {
            const descEl = document.querySelector("#detail-desc, .note-content .desc, .desc");
            if (descEl) desc = clean(descEl.textContent);
            document.querySelectorAll('#detail-desc a.tag, .note-content a.tag, a[href*="/search_result"]').forEach((t) => {
              const txt = clean(t.textContent).replace(/^#/, "");
              if (txt && !tags.includes(txt) && tags.length < 15) tags.push(txt);
            });
            document.querySelectorAll(".comment-item, .parent-comment .content, .comment-inner .content").forEach((c) => {
              const user = clean(c.querySelector(".author .name, .name")?.textContent || "");
              const body = clean(c.querySelector(".content, .note-text")?.textContent || (c.matches?.(".content") ? c.textContent : ""));
              if (body && comments.length < 30) {
                const line = user ? user + "：" + body : body;
                if (!comments.includes(line)) comments.push(line);
              }
            });
            const hasVideoEl = Boolean(document.querySelector(".note-container video, .player-container video"));
            const hasImageSlider = Boolean(document.querySelector(".note-slider-img, .swiper-slide img, .img-container img, .media-container img"));
            isImagePost = !hasVideoEl && hasImageSlider;
          } else {
            const descEl = activeRoot.querySelector('[data-e2e="video-desc"], [data-e2e="detail-video-title"]');
            if (descEl) desc = clean(descEl.textContent);
            document.querySelectorAll('[data-e2e="comment-item"], .comment-mainContent').forEach((c) => {
              const txt = clean(c.textContent);
              if (txt && comments.length < 30 && !comments.includes(txt)) comments.push(txt.slice(0, 200));
            });
            isImagePost = /\/note\//i.test(pageUrl) && mediaUrls.length === 0;
          }

          const idMatch = pageUrl.match(/(?:modal_id=|video\/|note\/|explore\/|item\/)([0-9a-zA-Z]+)/);
          const itemId = idMatch ? plat + "_" + idMatch[1] : plat + "_" + clean(title).slice(0, 20);
          return [{
            platform: plat,
            contentType: isImagePost ? "image" : "video",
            photos: isImagePost ? Array.from(activeRoot.querySelectorAll(plat==="xiaohongshu"
              ? ".note-container .swiper-slide img, .note-container .note-slider-img, .note-container .img-container img"
              : '.swiper-slide img, [data-e2e="detail-photo"] img')).map(img=>img.currentSrc || img.src).filter(u=>/^https?:/.test(u)) : [],
            cover:!isImagePost?bestVideo?.poster||'':'',
            id: itemId,
            expectedDuration:Number.isFinite(bestVideo?.duration)?bestVideo.duration:0,
            url: pageUrl,
            title: title || itemId,
            author,
            description: desc,
            tags,
            comments,
            mediaUrls,
            publishDate: pubDate
          }];
        }

        // 主页 / 推荐列表收集
        const items = [];
        const seen = new Set();
        const pageAuthorEl = plat === "douyin"
          ? document.querySelector('h1, [data-e2e="user-title"]')
          : document.querySelector(".user-name, .info .name");
        const pageAuthor = clean(pageAuthorEl?.textContent) || (plat === "douyin" ? "抖音博主" : "小红书博主");

        if (plat === "xiaohongshu") {
          const cards = document.querySelectorAll('section.note-item, .note-item, [class*="note-item"]');
          const targets = cards.length ? Array.from(cards) : Array.from(document.querySelectorAll('a[href*="/explore/"], a[href*="/discovery/item/"]'));
          for (const node of targets) {
            const a = node.matches && node.matches('a[href*="/explore/"], a[href*="/discovery/item/"]')
              ? node
              : node.querySelector('a[href*="/explore/"], a[href*="/discovery/item/"]');
            if (!a) continue;
            const href = a.href || "";
            const mId = href.match(/(?:explore\/|item\/)([0-9a-zA-Z]+)/);
            if (!mId || seen.has(mId[1])) continue;
            seen.add(mId[1]);

            const card = node.closest ? (node.closest('section.note-item, .note-item, [class*="note-item"]') || node) : node;
            const titleEl = card.querySelector('.footer .title span, a.title span, .title span, .title, a.title');
            const imgEl = card.querySelector("img");
            const authorEl = card.querySelector('.author .name, .author-wrapper .name, .name');
            const title = clean(titleEl?.textContent || imgEl?.alt || a.getAttribute("title") || "").slice(0, 80) || mId[1];
            const author = clean(authorEl?.textContent) || pageAuthor;

            const hasPlayIcon = Boolean(card.querySelector('.play-icon, [class*="play-icon"], svg.play-icon, .video-icon'));
            items.push({
              platform: plat,
              contentType: hasPlayIcon ? "video" : "image",
              id: plat + "_" + mId[1],
              url: href,
              title,
              author,
              mediaUrls: [],
              publishDate: 0
            });
          }
          return items;
        }

        // 抖音主页 / 合集卡片
        document.querySelectorAll('a[href*="/video/"]').forEach((a) => {
          const href = a.href || "";
          const mId = href.match(/video\/([0-9a-zA-Z]+)/);
          if (!mId || seen.has(mId[1])) return;
          seen.add(mId[1]);
          const title = clean(a.textContent || a.querySelector("img")?.alt || a.getAttribute("title") || mId[1]).slice(0, 80);
          items.push({
            platform: plat,
            id: plat + "_" + mId[1],
            url: href,
            title: title || mId[1],
            author: pageAuthor,
            mediaUrls: [],
            publishDate: 0
          });
        });
        return items;
      }
    });
    return SBDiag.page(platform, mode, injected?.[0]?.result);
  }

  async function handleAdd() {
    const url = els.urlInput.value.trim();
    let type = els.urlTypeSelect.value;
    if (type === "auto") {
      const detected = detectType(url);
      if (detected) {
        type = detected;

      } else {
        type = "video";
      }
    }
    els.addBtn.disabled=els.clearTableBtn.disabled=true;
    stopRequested=false;
    if(["user","collection","favorite"].includes(type)){
      stopQueue.disabled=false;
      stopQueue.textContent="停止读取";
      stopQueue.classList.remove("hidden");
    }
    $("sourceNote").textContent="";
    try {
            if (type === "douyin_video" || type === "douyin_list" || type === "xhs_video" || type === "xhs_list") {
        const plat = type.startsWith("douyin") ? "douyin" : "xiaohongshu";
        const mode = type.endsWith("video") ? "video" : "list";
        showProgress(50, "正在从当前页面收集" + (plat === "douyin" ? "抖音" : "小红书") + (mode === "video" ? "视频..." : "列表..."));
        const items = await collectFromActiveTab(plat, mode);
        if (!items.length) {
          throw new Error("未找到可收集的视频，请确认已打开对应" + (plat === "douyin" ? "抖音" : "小红书") + "页面（主页可下滑加载更多后再点添加）");
        }
        let added = 0;
        for (const it of items) {
          if (addItem({ ...it, bvid: it.id })) {
            const cur = videos[videos.length - 1];
            if (it.contentType === "image" && (it.description || it.tags?.length)) {
              const parts = [];
              if (it.title) parts.push("标题：" + it.title);
              if (it.author) parts.push("作者：" + it.author);
              if (it.description) parts.push("\n" + it.description);
              if (Array.isArray(it.tags) && it.tags.length) parts.push("\n标签：" + it.tags.map((t) => "#" + t).join(" "));
              cur.subtitleText = parts.join("\n");
              cur.isTranscribed = true;
              cur.status = "ok";
            } else {
              cur.status = "none";
            }
            added++;
          }
        }
        renderTable();
        toast("已添加 " + added + " 个" + (plat === "douyin" ? "抖音" : "小红书") + "视频，直接点「批量转写」即可", "ok");
        return;
      }

      let added=0;
      const link=url || (type==="history"?"https://www.bilibili.com/history":"");
      if(!link)throw Error("请先粘贴链接或点「当前页」");
      if(Bili.parse(link)?.type==="short")throw Error("请先打开短链接，跳转后点「当前页」");
      const note=await Bili.collect(type,link,row=>{if(addItem(row))added++},page=>{
        showProgress(Math.min(95,page*10),"正在读取列表第 "+page+" 页");
      },()=>stopRequested);
      renderTable();
      const msg="添加 "+added+" 项"+(note?" · "+note:"");
      $("sourceNote").textContent=msg;
      if(note && /中断|不可用|结构/.test(note))SBDiag.warn("B站列表",note);
      toast(msg,"ok");
    } catch (e) {
      $("sourceNote").textContent=e.message;
      if(e.kind==="failed")SBDiag.warn("B站列表",e.message);
      toast(e.message || "添加失败", "err");
    } finally {
      hideProgress();
      stopQueue.classList.add("hidden");
      els.addBtn.disabled=els.clearTableBtn.disabled=false;
    }
  }

  // ---------- 批量获取字幕 ----------
  async function handleBatchFetch(selection=videos) {
    if (!selection.length) return toast("请先添加视频", "err");
    if(els.addBtn.disabled)return toast("请等待添加完成");
    els.batchGetSubtitleBtn.disabled=els.addBtn.disabled=els.clearTableBtn.disabled=els.videoTableBody.inert=true;
    let ok = 0, noSub = 0;
    try {
      for (let i = 0; i < selection.length; i++) {
        const v = selection[i];
        if (isReady(v)) { ok++; continue; }
        if (v.platform && v.platform !== "bilibili") { v.status = "none"; noSub++; continue; }
        v.status = "loading";
        renderTable();
        showProgress((i / selection.length) * 100, `获取字幕 (${i + 1}/${selection.length})：${v.title.slice(0, 16)}`);
        try {
          await Bili.prepare(v);
          ok++;
        } catch(e) {
          v.status=e.kind==="restricted"?"blocked":e.kind==="empty"?"none":"error";
          v.errMsg=e.message;
          if(v.status==="none")noSub++;
          if(v.status==="error")SBDiag.warn("B站字幕",e.kind?e.message:"读取失败，请检查字幕接口");
        }
        renderTable();
        await sleep(150);
      }
      showProgress(100, `完成：已获取 ${ok} 个${noSub ? `，无字幕 ${noSub} 个` : ""}`);
      toast(`获取完成：${ok} 个成功${noSub ? `，${noSub} 个无字幕` : ""}`, "ok");
    } finally {
      els.batchGetSubtitleBtn.disabled=els.addBtn.disabled=els.clearTableBtn.disabled=els.videoTableBody.inert=false;
    }
  }

  // ---------- 本地 SenseVoice 转写无字幕 ----------
  let transcribing=false, stopRequested=false;
  const stopQueue=$("stopQueue");
  stopQueue.onclick=()=>{stopRequested=true;stopQueue.disabled=true;stopQueue.textContent="正在停止…";};
  async function handleTranscribe(selection=videos) {
    if (transcribing || els.batchGetSubtitleBtn.disabled || els.addBtn.disabled) return toast("请等待当前任务结束");
    const targets = selection.filter(v=>v.contentType!=="image" && ["none","idle","error","blocked"].includes(v.status));
    if (!targets.length) return toast("没有需要转写的视频");

    transcribing=true;
    stopRequested=false;
    stopQueue.disabled=false;
    stopQueue.textContent="停止队列";
    stopQueue.classList.remove("hidden");
    const locked=[els.transcribeAudioBtn,els.batchGetSubtitleBtn,els.addBtn,els.clearTableBtn];
    locked.forEach(b=>b.disabled=true);
    els.videoTableBody.inert=true;
    let done=0;
    let ok = 0;
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      for (let i = 0; i < targets.length; i++) {
        if(stopRequested) break;
        const v = targets[i];
        const previous=v.status;
        v.status = "loading";
        renderTable();
        showProgress((i / targets.length) * 100, `转写中 (${i + 1}/${targets.length})：${v.title.slice(0, 14)}`);
        try {
          if (!v.platform || v.platform==="bilibili") await Bili.resolve(v);
          let res;
          if (v.platform && v.platform !== "bilibili") {
            const sendMedia = async urls => {
              let last;
              for (const link of urls) {
                last=await sendMsg({action:"transcribeMedia",platform:v.platform,id:v.bvid,title:v.title,mediaUrl:link,mediaUrls:[link]});
                if (last.success && v.expectedDuration && (!Number.isFinite(last.duration) || Math.abs(last.duration-v.expectedDuration)>1.5)) {
                  last={success:false,message:"音频时长不符"};
                }
                if (last.success) {v.mediaUrls=[link];break;}
                if (stopRequested || !/音频时长|ffmpeg|下载|媒体流|转码|403|404|410/i.test(last.message)) break;
              }
              if (last?.message==="音频时长不符") {
                v.mediaUrls=[];
                SBDiag.warn("媒体匹配","转写音频与页面时长不一致，已跳过以免串片。");
              }
              return last;
            };
            let urls = v.mediaUrls.filter(u=>BowlMedia.media(v.platform,u));
            if (urls.length) res=await sendMedia(urls);
            const expired = res && !res.success && /403|404|410|过期|下载|媒体流/.test(res.message);
            if ((!urls.length || expired) && !stopRequested) {
              showProgress(100*i/targets.length,"正在读取作品 "+(i+1)+"/"+targets.length+" · 请保持侧栏打开");
              urls=await BowlMedia.resolve(v,()=>stopRequested);
              if (stopRequested) { v.status=previous;renderTable();break; }
              v.mediaUrls=urls;
              res=await sendMedia(urls);
            }
          } else {
            res = await sendMsg({ action: "transcribeAudio", bvid: v.bvid, cid: v.cid, tabId: tab?.id || null });
          }
          if (res.success && (res.text || res.srtContent)) {
            v.subtitleText = res.text || res.srtContent;
            v.srtContent = res.srtContent || "";
            v.isTranscribed = true;
            v.status = "ok";
            ok++;
            checkAsrStatus();
          } else {
            v.status = "error";
            v.errMsg = res.message || "转写失败";
            toast(v.errMsg, "err");
          }
        } catch (err) {
          v.status = "error";
          if(stopRequested && err.message==="已停止") {v.status=previous;renderTable();break;}
          v.errMsg = err.message || "转写失败";
          SBDiag.warn("转写任务", "单项处理失败，已继续处理其他作品。");
        }
        done++;
        renderTable();
      }
      showProgress(100, (stopRequested?"已停止":"转写完成")+" · 成功 "+ok+" · 失败 "+(done-ok)+" · 未处理 "+(targets.length-done));
      if (ok > 0) toast(`成功转写 ${ok} 个视频`, "ok");
    } finally {
      transcribing=false;
      stopQueue.classList.add("hidden");
      locked.forEach(b=>b.disabled=false);
      els.videoTableBody.inert=false;
    }
  }

  // ---------- 导出（默认直出单个 TXT） ----------
  window.SBPrepare=async(cancelled,report,scope)=>{
    if(transcribing||els.addBtn.disabled||els.batchGetSubtitleBtn.disabled)throw Error("请等待当前任务结束")
    if(!videos.length && !els.urlInput.value.trim() && els.urlTypeSelect.value==="auto"){
      const [tab]=await chrome.tabs.query({active:true,currentWindow:true})
      if(!tab?.url||!["video","douyin_video","xhs_video"].includes(detectType(tab.url)))throw Error("请打开具体作品或添加链接")
      els.urlInput.value=tab.url
    }
    if(!videos.length)await handleAdd()
    if(stopRequested && !videos.length)throw Error("已停止")
    if(!videos.length)throw Error("请先添加作品或填写作品链接")
    if(cancelled())return
    const selected=videos.filter(v=>!scope||scope==="all"||scope===v.bvid+":"+v.page)
    if(selected.some(v=>v.platform==="bilibili"&&!isReady(v))){
      report("正在读取平台字幕")
      await handleBatchFetch(selected)
    }
  }
  window.SBPackageMedia=async(item,cancelled)=>{
    const v=videos.find(v=>v.platform===item.platform && (item.platform==="bilibili"?v.bvid+"-P"+v.page:v.bvid)===item.id)
    if(!v)throw Error("未匹配作品")
    if(v.platform==="bilibili"){
      await Bili.resolve(v)
      const result=await chrome.runtime.sendMessage({action:"packageMedia",bvid:v.bvid,cid:v.cid})
      if(!result?.urls?.length)throw Error("无可用音轨")
      return {video:item.saveVideo?result.video:[],audio:result.urls,duration:result.duration}
    }
    const urls=v.mediaUrls?.length?v.mediaUrls:await BowlMedia.resolve(v,cancelled)
    return {video:urls.filter(u=>BowlMedia.media(v.platform,u)),duration:v.expectedDuration}
  }

  function ensureUnique(name, used) {
    if (!used.has(name)) { used.add(name); return name; }
    const dot = name.lastIndexOf(".");
    const base = dot >= 0 ? name.slice(0, dot) : name;
    const ext = dot >= 0 ? name.slice(dot) : "";
    let n = 2;
    while (used.has(`${base}-${n}${ext}`)) n++;
    const u = `${base}-${n}${ext}`;
    used.add(u);
    return u;
  }

  function exportFolder(){
    const value=els.subFolderInput.value.trim();
    return value?cleanName(value,40):"";
  }

  const downloadBlob=BowlDownloads.download;

  async function handleExport() {
    $("sourceNote").textContent="";
    const ready = videos.filter(isReady);
    if (!ready.length) return toast("没有可导出的字幕", "err");

    const fmt = els.formatSelect.value;
    const mode = els.exportModeSelect.value;
    const folder = exportFolder();
    const sorted = sortForExport(ready);
    const used = new Set();
    const mime =
      fmt === "md" ? "text/markdown;charset=utf-8" :
      fmt === "doc" ? "application/msword;charset=utf-8" :
      fmt === "srt" ? "application/x-subrip;charset=utf-8" :
      "text/plain;charset=utf-8";

    els.exportTableBtn.disabled = true;
    try {
      const files = sorted.map((v) => {
        const fileName = ensureUnique(buildFileName(v, fmt), used);
        let body = fmt==="srt" ? formatBody(v,fmt) : prependMeta(formatBody(v, fmt), v, fmt);
        if (fmt === "doc") {
          body = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(v.title)}</title></head><body style="font-family:'Microsoft YaHei',sans-serif;line-height:1.6;">${esc(body).replace(/\n/g, "<br/>")}</body></html>`;
        }
        return { fileName, body };
      });

      if (mode === "zip") {
        const zip = new JSZip();
        files.forEach((f) => zip.file(f.fileName, f.body));
        const blob = await zip.generateAsync({ type: "blob" });
        const zName = folder ? `${folder}/都到碗里来_${fmtDate(Date.now() / 1000)}.zip` : `都到碗里来_${fmtDate(Date.now() / 1000)}.zip`;
        const saved=await downloadBlob(blob, zName);
        toast(`已保存 ${saved}（${files.length} 个文件）`, "ok");
      } else {
        let actual;
        for (const f of files) {
          actual=await downloadBlob(new Blob([f.body], { type: mime }), folder ? `${folder}/${f.fileName}` : f.fileName);
          if (files.length > 1) await sleep(100);
        }
        toast(files.length === 1 ? `已导出：${actual}` : `已逐个导出 ${files.length} 个 ${fmt.toUpperCase()} 文件`, "ok");
      }
      showProgress(100, `导出完成（${files.length} 个）`);
    } catch (e) {
      BowlDownloads.report($("sourceNote"),e);
      SBDiag.warn("下载",e.renamed?"文件名或子目录被更改，请核对浏览器下载记录":"未确认导出完成，请查看下载记录");
      toast(e.message || "导出失败", "err");
    } finally {
      els.exportTableBtn.disabled = false;
    }
  }

  // ---------- 进度监听 ----------
  chrome.runtime.onMessage.addListener((msg) => {
    if (transcribing && msg?.action === "transcribeProgress" && msg.message) {
      showProgress(msg.progress || 40, msg.message);
    }
  });

  // ---------- 事件 ----------
  els.asrStatusPill.addEventListener("click", async () => {
    const ok = await checkAsrStatus();
    toast(ok ? "本地 SenseVoice 转写服务运行中" : "转写服务待启动（点转写会自动尝试拉起，或先注册一次）", ok ? "ok" : "");
  });

  // Check the browser session without copying login credentials.
  let loginCheck=0,loginTimer
  async function checkBiliLogin(){
    const seq=++loginCheck,button=$("biliLogin")
    let label="B站 · 未知",detail="登录状态检测失败，点击重试。其他功能仍可使用。",level="warn"
    try{
      const response=await fetch("https://api.bilibili.com/x/web-interface/nav",{
        credentials:"include",cache:"no-store",redirect:"error",signal:AbortSignal.timeout(8000)
      })
      if(!response.ok)throw Error()
      const {code,data}=await response.json()
      if(code===0 && data?.isLogin===true){
        const name=String(data.uname||"已登录").trim()
        label="B站 · "+name
        detail="Cookie 有效 · "+name+(Number.isSafeInteger(data.mid)?"（UID "+data.mid+"）":"")+"。会员与充电作品权限按单个作品核对。"
        level="ok"
      }else if(code===-101 || (code===0 && data?.isLogin===false)){
        label="B站 · 未登录"
        detail="当前配置未登录 B 站或 Cookie 已失效，请在同一浏览器配置中登录后刷新。"
      }else throw Error()
    }catch{
      if(seq===loginCheck)SBDiag.warn("B站登录","登录接口暂时无法确认状态，其他任务仍可继续。")
    }
    if(seq!==loginCheck)return
    button.textContent=label
    button.className="pill pill-"+level
    button.title=detail+" 点击刷新"
    $("biliAccount").textContent=detail
  }
  $("biliLogin").onclick=checkBiliLogin
  chrome.cookies.onChanged.addListener(({cookie})=>{
    if(cookie.name!=="SESSDATA"||!/(^|\.)bilibili\.com$/i.test(cookie.domain))return
    ++loginCheck
    clearTimeout(loginTimer)
    loginTimer=setTimeout(checkBiliLogin,600)
  })
  checkBiliLogin()

  $("cookieClearBtn").onclick=async()=>{
    await chrome.storage.local.remove("bilibiliCookie");
    toast("已清除扩展内的旧凭据，网站登录不受影响","ok");
  };
  els.urlTypeSelect.addEventListener("change", () => {
    els.urlInput.placeholder = PLACEHOLDERS[els.urlTypeSelect.value] || "粘贴 B站链接...";
  });

  els.getPageUrlBtn.addEventListener("click", async () => {
    const [res] = await chrome.tabs.query({active:true,currentWindow:true});
    if (!res?.url) return toast("未能读取当前页面网址", "err");
    els.urlInput.value = res.url;
    const t = detectType(res.url);
    if (t) {
      if(t!=="video" || els.urlTypeSelect.value!=="selection")els.urlTypeSelect.value = t;
      els.urlInput.placeholder = PLACEHOLDERS[t];
    }
    toast("已读取当前页面", "ok");
  });

  els.urlInput.addEventListener("input",()=>{
    if(els.urlTypeSelect.value!=="selection" || detectType(els.urlInput.value)!=="video")els.urlTypeSelect.value="auto";
    Bili.resetHistory();
  });
  els.addBtn.addEventListener("click", handleAdd);
  els.batchGetSubtitleBtn.addEventListener("click", ()=>handleBatchFetch());
  els.transcribeAudioBtn.addEventListener("click", ()=>handleTranscribe());
  els.clearTableBtn.addEventListener("click", () => {
    videos = [];
    Bili.resetHistory();
    $("sourceNote").textContent="";
    hideProgress();
    renderTable();
  });

  [els.formatSelect, els.exportModeSelect, els.fileNameSelect, els.sortOrderSelect, els.subFolderInput].forEach((el) => {
    el.addEventListener("change", savePrefs);
    el.addEventListener("input", savePrefs);
  });
  document.querySelectorAll(".meta-cb").forEach((cb) => cb.addEventListener("change", savePrefs));
  els.exportTableBtn.addEventListener("click", handleExport);

  const __vb = document.getElementById("versionBadge");
  if (__vb && chrome.runtime?.getManifest) {
    __vb.textContent = "v" + chrome.runtime.getManifest().version;
  }
  loadPrefs();
})();
