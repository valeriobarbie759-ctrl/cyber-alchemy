globalThis.BowlScanner=({activeCommentTab,sourceKey,SBDiag})=>{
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
          // 扩展重载后页面仍有旧标记，脚本中的序号却会重置。避免两个节点共用定位 ID。
          if (id && /^blc_\d{1,10}$/.test(id))window.__bowlCmtSeq=Math.max(window.__bowlCmtSeq,Number(id.slice(4))+1);
          if (!id || (nodes.has(id) && nodes.get(id)!==el)) {
            do {id = "blc_" + window.__bowlCmtSeq++;} while(nodes.has(id));
            el.setAttribute("data-sb-cmt-id", id);
          }
          nodes.set(id,el);
          return id;
        };

        // 先读取当前页，再操作网页。以楼内回复变化确认翻页。
        const boxes=new Map(),owners=new Map(),pagers=new Map(),activePages=new Map();
        const biliRoot=document.querySelector("bili-comments")?.shadowRoot;
        let confirmed=0,tailCheck=null,obscured=0;
        const gate=plat==="douyin" && Array.from(document.querySelectorAll(
          'iframe[src*="captcha"],iframe[src*="/verify/"],[id*="captcha"],[class*="captcha"],[role="dialog"]'
        )).find(el=>el.getClientRects().length && getComputedStyle(el).visibility!=="hidden" &&
          (el.matches('iframe,[id*="captcha"],[class*="captcha"]') || /安全验证|请完成验证|拖动滑块/.test(el.textContent)));
        const notice=gate?"页面需要验证，已暂停自动操作":"";
        // Distinguish a site-supplied end marker from a scroll area that simply stopped growing.
        const dyList=plat==="douyin" && document.querySelector('[data-e2e="comment-list"]');
        const noMore=!!dyList && /(?:暂时没有更多(?:评论)?了?|没有更多(?:的)?(?:评论|内容)?了?|已(?:经)?到底了|到底啦|已展示全部评论|已加载全部评论)[~～！!。.…]*$/.test(
          (dyList.textContent||"").slice(-100).replace(/\s/g,""));
        const replyControl=/^(?:展开|查看)(?:更多|全部|剩余)?(?:\d+条)?回复$/;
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
          if(plat==="douyin" && results.length){
            const sc=scroller();
            if(sc?.clientHeight){
              const end=sc.scrollHeight-sc.clientHeight-sc.scrollTop<=3;
              tailCheck={end,noMore,retried:!!state.retried};
            }
          }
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
              // 小红书只保留当前窗口附近的评论。重复采集时先回到评论起点。
              if(plat==="xiaohongshu" && !state.started && sc.clientHeight) {
                state.started=true;
                const head=document.querySelector(".comments-container");
                if(head && head!==sc && sc.contains(head)){
                  const offset=head.getBoundingClientRect().top-sc.getBoundingClientRect().top;
                  sc.scrollTop=Math.max(0,before+offset);
                }else sc.scrollTop=0;
                if(Math.abs(sc.scrollTop-before)>2){moved=true;return;}
              }
              const list=biliRoot?.querySelectorAll("bili-comment-thread-renderer");
              const tail=list?.[list.length-1];
              // B 站右侧推荐流可能远长于评论区，滚动到页面底端会越过加载哨兵。
              if(tail?.scrollIntoView){
                const repeat=state.tail===tail;
                state.tail=tail;
                tail.scrollIntoView({block:repeat?"start":"center",behavior:"instant"});
                if(repeat)sc.scrollTop+=Math.round(sc.clientHeight*0.4);
              }
              else if(plat==="xiaohongshu" && sc.clientHeight){
                const last=document.querySelector(".comments-container .parent-comment:last-child");
                const edge=last?.getBoundingClientRect().bottom-sc.getBoundingClientRect().top;
                const step=edge>sc.clientHeight?edge-sc.clientHeight*0.25:sc.clientHeight*0.85;
                sc.scrollTop=Math.min(sc.scrollHeight,before+step);
              }else if(plat==="douyin" && tailCheck?.end && !noMore && !state.retried &&
                before>0 && state.lastSize===results.length && (!siteTotal || results.length<siteTotal)){
                // Re-enter the loading area once if the bottom stalled without an explicit end.
                state.retried=true;
                sc.scrollTop=Math.max(0,before-sc.clientHeight);
              }else sc.scrollTop=sc.scrollHeight;
              state.lastSize=results.length;
              moved=Math.abs(before-sc.scrollTop)>2;
            }
            return;
          }
          if(plat==="douyin"){
            const stats=state.replyStats??={responded:0,unconfirmed:0,requested:0,other:0};
            stats.other=0;
            if(tailCheck)tailCheck.replies=stats;
            if(state.pending){
              const p=state.pending;
              const grew=results.some(r=>r.isReply && !p.before.has(r.dyNode));
              if(grew)stats.responded++;
              else if(time-p.at<3200){waiting++;return;}
              else stats.unconfirmed++;
              state.pending=null;
            }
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
          const controls=[],secondary=new Set();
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
              if(plat==="douyin" && /^(?:展开更多|查看更[多早]|展开\d+条|查看更多\d+条|更多回复|加载更多回复|再展开\d+条回复)$/.test(label) &&
                 visible(el) && !Array.from(el.children).some(c=>clean(c.textContent).replace(/\s/g,"")===label))secondary.add(el);
              const direct=!!desired && !!pager && pager.contains(el) && label===String(desired);
              if(plan.targets && !bili){
                const wrapper=el.closest(".parent-comment")||el.closest('[data-e2e="comment-item"]')||root;
                const node=wrapper.matches("[data-sb-cmt-id]")?wrapper:wrapper.querySelector("[data-sb-cmt-id]");
                if(!Object.hasOwn(plan.targets,node?.getAttribute("data-sb-cmt-id")))continue;
              }
              const next=direct||bili && /^(下一页|下页)$/.test(label);
              const back=bili && !state.forward.has(root) && /^(上一页|上页)$/.test(label);
              const more=bili && (el.id==="view-more" || /^(共\d+条回复[，,]?)?点击查看$/.test(label));
              if(!next && !back && !more && !replyControl.test(label))continue;
              let btn=el.closest("button,[role=button],.show-more,.expand-replies")||el;
              if(!visible(btn) || acted.has(btn))continue;
              if(next) pagerCount++;
              acted.add(btn);
              controls.push({root,btn,next,back,label,direct});
            }
          }
          // 每楼每轮最多一次。翻页优先，等待回复内容实际变化后才能继续。
          if(plat==="douyin")state.replyStats.other=secondary.size;
          const clicked=new Set();
          for(const {root,btn,next,back,label} of controls.sort((a,b)=>Number(b.direct)-Number(a.direct)||Number(b.back)-Number(a.back)||Number(b.next)-Number(a.next))) {
            if(expanded>=(plat==="douyin"?1:3))break;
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
              else {obscured++;continue;}
            } else btnClick(btn);
            function btnClick(node) {
              if(!node.isConnected || typeof node.click!=="function")return;
              if(next || (!back && plat==="bilibili"))state.forward.add(root);
              state.seen.set(key,{sig:signature,next:next||back,at:time,attempt:last?.sig===signature?last.attempt+1:1});
              if(next && plat==="bilibili" && boxes.has(owner))owner.__bowlPending={sig:signature,page:/^\d+$/.test(label)?Number(label):activePages.get(owner)+1};
              if(plat==="douyin"){
                state.pending={at:time,before:new Set(results.filter(r=>r.isReply).map(r=>r.dyNode))};
                if(!last)state.replyStats.requested+=Number(label.match(/(\d+)条/)?.[1]||0);
              }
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
          const mounted=window.__bowlDyNodes??=new WeakMap();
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
              if (numRe.test(line)) {
                // 正文中的时间戳、楼号等也可能只有数字。点赞数在发布时间后。
                if (!time && user && i>0 && rawLines.slice(i+1).some(x=>timeRe.test(x))) bodyLines.push(line);
                else if (!likes) likes = line;
                continue;
              }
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
              if (t && (t === user || t === replyTo || t === time || numRe.test(t) || actionRe.test(t))) continue;
              if(imgCount && n.closest('a[href*="/user/"],button,[role=button]'))continue;
              if(!t && imgCount) {
                // 纯表情的 textContent 为空，不能当作空昵称排除。避开头像、徽章和工具栏。
                if(richText)continue;
                const icons=Array.from(n.querySelectorAll("img"));
                if(!icons.every(img=>!img.closest('a[href*="/user/"],button,[role=button]') &&
                  (/emoji|emoticon|sticker/i.test([img.className,img.src].join(" ")) ||
                    /^\[.+\]$/.test(img.alt||""))))continue;
              }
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
            // 页面重新加载时旧节点失效，改用平台编号或内容匹配。
            if(!mounted.has(el))mounted.set(el,crypto.randomUUID());
            results.push({
              domId,dyNode:mounted.get(el),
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
              const rootStart=results.length;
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
              if(results.length===rootStart)continue;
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
              const main=results[rootStart];
              if(main && th.getAttribute("data-rpid"))main.siteId=th.getAttribute("data-rpid");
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
            const fold=Array.from(wrapper.querySelectorAll("button,span,div")).find(n=>
              n.children.length<4 && n.getClientRects().length && replyControl.test(clean(n.textContent).replace(/\s/g,"")))
            row.folded=!!fold;
            if(fold)row.foldCount=Number(clean(fold.textContent).replace(/\s/g,"").match(/(\d+)条/)?.[1]||0);
          }
          if(plat==="bilibili" && el) {
            row.biliTextKey=true;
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
        if(plan && !notice)action();
        return {
          siteTotal,moved,pageClicks,confirmed,waiting,blocked,obscured,notice,pagerCount,tailCheck,hidden:document.hidden,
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
          hasBiliRoot:!!biliRoot,candidates, expanded, items: results,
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

  async function collectThread({tab, limit, cancelled, progress, receive, count,repair,afterScan}) {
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
      if(data.notice){
        SBDiag.warn("评论采集",data.notice+"，已保留可读内容。");
        return {last,pages,reason:data.notice};
      }
      if(afterScan)await afterScan(total,empty,rounds,data,plan.phase);
      const growth=total>previous;
      previous=total;
      pages+=data.confirmed||0;
      const loading=plan.phase==="roots";
      still=growth || data.moved || data.expanded || data.waiting ? 0 : still+1;
      failed=data.blocked||data.tailCheck?.replies?.unconfirmed||0;
      empty=total?0:empty+1;
      rounds=growth || data.confirmed || (data.platform==="douyin" && data.expanded) ? 0 : rounds+1;
      const state=(repair?"正在补抓 · 确认翻页 "+pages+" 次":loading?"① 加载主楼":"② 展开回复 · 确认翻页 "+pages+" 次")+" · 已收集 "+total;
      progress(data.hold || state);
      if(limit && total>=limit) return {last,pages,reason:"已达上限"};
      if(data.hold){still=rounds=0;}
      else if(loading && (still>=3 || rounds>=5) && (total || empty>=8)) {
        plan.phase="replies";
        still=rounds=0;
      } else if(!loading && (still>=3 || rounds>=18)) {
        if(data.obscured){
          SBDiag.warn("评论采集","回复按钮被遮挡或不在可点击区域，已保留可读内容。");
          return {last,pages,reason:"回复按钮被遮挡或不在可点击区域"};
        }
        if(failed || rounds>=18) SBDiag.warn("评论翻页","部分展开或下一页无响应，已保留采集结果，请核对页面差额。");
        return {last,pages,reason:failed||rounds>=18?"部分翻页未响应":total?"未发现更多可操作项":"未读到评论"};
      }
      await new Promise(resolve=>setTimeout(resolve,loading?1050:900));
    }
    return {last,pages,reason:"已停止"};
  }

  return {scrapeActiveComments,collectThread};
};
