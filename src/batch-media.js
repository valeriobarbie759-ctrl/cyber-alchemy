// Each job owns one muted, inactive tab. Never navigate the user's source tab.
(() => {
  "use strict";
  const wait = ms => new Promise(resolve=>setTimeout(resolve,ms));
  function sameWork(v,href) {
    try {
      const u = new URL(href);
      if (u.protocol!=="https:" || u.username || u.password || u.port ||
          !["douyin","xiaohongshu"].includes(v.platform) ||
          !("."+u.hostname).endsWith("."+v.platform+".com")) return false;
      const id = u.searchParams.get("modal_id") || u.pathname.match(/\/(?:video|explore|discovery\/item)\/([a-zA-Z0-9]+)(?:\/|$)/)?.[1];
      return !!id && v.bvid===v.platform+"_"+id;
    } catch {return false;}
  }
  function media(platform,href) {
    try {
      const u=new URL(href);
      const domains=platform==="douyin"?["douyin.com","douyinvod.com","douyincdn.com","bytecdn.cn","zjcdn.com","douyinpic.com","bytevcloud.com"]:["xiaohongshu.com","xhscdn.com"];
      return /^https?:$/.test(u.protocol) && !u.username && !u.password && !u.port &&
        domains.some(domain=>("."+u.hostname).endsWith("."+domain)) &&
        !/\.(?:jpe?g|webp|png|gif|svg|m3u8|m4s)(?:$|[?#])/i.test(href);
    } catch {return false;}
  }

  function probe(platform,expected) {
    const root = platform==="xiaohongshu" ? document.querySelector(".note-container, #noteContainer") :
      document.querySelector('[data-e2e="feed-active-video"],[data-e2e="video-detail"]');
    const all = [...document.querySelectorAll("video")];
    const visible = all.filter(el=>{
      const r=el.getBoundingClientRect();
      return r.width>80 && r.height>80 && r.bottom>0 && r.top<innerHeight && r.left<innerWidth && r.right>0;
    });
    const ready = all.filter(el=>Number.isFinite(el.duration) && el.duration>0);
    const video=visible.find(el=>root?.contains(el)) || visible.sort((a,b)=>b.clientWidth*b.clientHeight-a.clientWidth*a.clientHeight)[0] || root?.querySelector("video") || (ready.length===1 ? ready[0] : all[0]);
    const urls=[];
    if (video) {
      video.muted=true;
      if (video.readyState<2 && video.paused) video.play().catch(()=>{});
      urls.push(video.currentSrc,video.src,...[...video.querySelectorAll("source")].map(el=>el.src));
    }
    const entries=performance.getEntriesByType("resource").filter(e=>{
      const link=e.name;
      return /^https?:/.test(link) && (["video","audio"].includes(e.initiatorType) ||
        /\/video\/tos\/|\/video\/play\/?\?|\.(mp4|m4a)(\?|$)|mime_type=(audio|video)|\/stream\//i.test(link));
    });
    // 仅限独立作品页。预加载多个作品时不猜测归属。
    const groups=new Map();
    for (const entry of entries) {
      const u=new URL(entry.name);
      const key=u.searchParams.get("video_id") || u.searchParams.get("vid") || u.pathname;
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(u.href);
    }
    const duration=Number.isFinite(video?.duration) ? video.duration : 0;
    if (!urls.some(x=>/^https?:/.test(x)) && (duration>0 || expected>0) && visible.length<=1) {
      const audio = entries.filter(e=>/mime_type=audio|\.m4a|audio_mp4|audio%2f/i.test(e.name));
      // 分离音轨通常带音频标志或较低码率；仅保留最先加载的少量候选。
      const rate=e=>Number(new URL(e.name).searchParams.get("br")) || Infinity;
      const options=[...entries].sort((a,b)=>rate(a)-rate(b));
      const seen=new Set();
      for (const e of [...audio,...options]) {
        const u=new URL(e.name);
        const key=u.pathname+"|"+u.searchParams.get("mime_type")+"|"+u.searchParams.get("br");
        if(seen.has(key))continue;
        seen.add(key);
        urls.push(u.href);
        if(seen.size>=3)break;
      }
    }
    return {href:location.href,duration,urls:[...new Set(urls.filter(Boolean))],
      detail:"播放器 "+all.length+" · 可见 "+visible.length+" · 秒 "+Math.round(duration)+" · 媒体组 "+groups.size+" · 直链 "+urls.filter(x=>/^https?:/.test(x)).length};
  }

  async function resolve(v, stopped) {
    if (!sameWork(v,v.sourceUrl)) throw Error("作品地址无法核对，请从详情页重新添加");
    const [original]=await chrome.tabs.query({active:true,currentWindow:true});
    const {id}=await chrome.tabs.create({url:"about:blank",active:false});
    let release=true, foreground=false, detail="页面未加载";
    const target = v.platform==="douyin" ? "https://www.douyin.com/video/"+v.bvid.slice(7) : v.sourceUrl;
    const activated=info=>{if(info.tabId===id && !foreground)release=false;};
    chrome.tabs.onActivated.addListener(activated);
    try {
      await chrome.tabs.update(id,{muted:true});
      await chrome.tabs.update(id,{url:target});
      for(let i=0;i<20 && !stopped();i++) {
        await wait(750);
        if (!release) throw Error("测试标签已被接管，已跳过");
        const tab=await chrome.tabs.get(id);
        if (tab.active && !foreground) {release=false;throw Error("标签已被接管");}
        if (foreground && !tab.active) throw Error("切换了标签，已跳过");
        if (i===6 && original && sameWork(v,tab.url)) {
          const from=await chrome.tabs.get(original.id).catch(()=>null);
          if (!from?.active) throw Error("已切换标签，暂停读取");
          foreground=true;
          await chrome.tabs.update(id,{active:true});
          continue;
        }
        if (tab.url==="about:blank" || !tab.url) continue;
        if (!sameWork(v,tab.url)) throw Error("作品链接已跳转，请检查登录或链接有效期");
        const result=await chrome.scripting.executeScript({target:{tabId:id},func:probe,args:[v.platform,v.expectedDuration||0]}).catch(()=>[]);
        const page=result[0]?.result;
        if (!page || !sameWork(v,page.href)) continue;
        detail=page.detail;
        const urls=page.urls.filter(u=>media(v.platform,u));
        if (urls.length) {v.expectedDuration=page.duration||v.expectedDuration||0;return urls;}
      }
      throw Error(stopped()?"已停止":"未识别可用视频流（"+detail+"）");
    } finally {
      chrome.tabs.onActivated.removeListener(activated);
      if (foreground && release) {
        const now=await chrome.tabs.get(id).catch(()=>null);
        if (now?.active && sameWork(v,now.url)) await chrome.tabs.update(original.id,{active:true}).catch(()=>{});
      }
      const tab=await chrome.tabs.get(id).catch(()=>null);
      if(release && tab && !tab.active) await chrome.tabs.remove(id).catch(()=>{});
    }
  }
  globalThis.BowlMedia = {sameWork,media,resolve};
})();
