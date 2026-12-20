const assert=require("node:assert/strict"),fs=require("fs"),vm=require("vm");
const html=fs.readFileSync("sidepanel.html","utf8");
const ui={};
const $=id=>{assert.ok(html.includes('id="'+id+'"'),id);return ui[id]??={classList:{add(){},remove(){},toggle(){}},addEventListener(k,fn){this[k]=fn}}};
const v={platform:"douyin",sourceUrl:"https://www.douyin.com/video/123",bvid:"douyin_123",title:"作品",status:"none",mediaUrls:[]};
const video="https://a.douyinvod.com/clip.mp4";
const messages=[],closed=[];
const chrome={tabs:{create:async opts=>{assert.equal(opts.active,false);return{id:42}},
 update:async()=>{},get:async()=>({url:v.sourceUrl,active:false}),remove:async id=>closed.push(id),
 onActivated:{addListener(){},removeListener(){}},query:async()=>[{id:7}]},
 scripting:{executeScript:async()=>[{result:{href:v.sourceUrl,urls:[video]}}]},
 runtime:{sendNativeMessage:async(host,msg)=>{messages.push(msg.item);return{ok:true,path:"mock",duplicate:false,comments:msg.item.rows.length,failed:0,pictures:0}}}};
const ctx=vm.createContext({URL,chrome,document:{getElementById:$},window:{},setTimeout:f=>f(),
  videos:[{...v,bvid:"douyin_456"},v,{...v,contentType:"image"},{...v,status:"ok"}],
  els:{transcribeAudioBtn:{},batchGetSubtitleBtn:{},addBtn:{},clearTableBtn:{},videoTableBody:{}},
  $,toast(){},renderTable(){},showProgress(){},checkAsrStatus(){},SBDiag:{warn(){}},
  sendMsg:async msg=>{assert.equal(msg.mediaUrl,video);return {success:true,text:"测试"}}});
(async()=>{
 vm.runInContext(fs.readFileSync("batch-media.js","utf8"),ctx);
 const s=fs.readFileSync("script.js","utf8");
 vm.runInContext(s.slice(s.indexOf("  let transcribing="),s.indexOf("  function ensureUnique")),ctx);
 assert.equal(ctx.BowlMedia.media("douyin","https://evil.test/video.mp4"),false);
 assert.equal(ctx.BowlMedia.sameWork(v,"https://www.douyin.com/video/1234"),false);
 const xhs={platform:"xiaohongshu",bvid:"xiaohongshu_abc"};
 assert(ctx.BowlMedia.sameWork(xhs,"https://www.xiaohongshu.com/explore/abc?xsec_token=opaque"));
 await ctx.handleTranscribe();
 assert.deepEqual(ctx.videos.map(x=>x.status),["error","ok","none","ok"]);
 assert.deepEqual(closed,[42]);
 assert.equal(ctx.els.videoTableBody.inert,false);
 ctx.window.SBWorks=()=>[{...v,subtitle:"测试"}];
 ctx.window.SBThreads=()=>["999","123"].map(text=>({meta:{platform:"douyin",url:"https://www.douyin.com/video/"+text},rows:[{text}]}));
 vm.runInContext(fs.readFileSync("archive.js","utf8"),ctx);
 await $("archiveList").click();
 assert.equal(messages[0].rows.length,0);
 $("includeCommentsCb").checked=true;
 ctx.window.SBRefreshThread=async ({match,cached})=>{
   assert(match(cached.meta.url));
   return {rows:[{text:"fresh"}],raw:1};
 };
 await $("archiveList").click();
 assert.equal(messages[1].rows[0].text,"fresh");
 await $("archiveCurrent").click();
 assert.equal(messages[2].subtitle,"");
 assert.equal(messages[2].rows[0].text,"999");
 console.log("队列顺序、异常续跑、临时标签释放、评论关联通过");
})().catch(e=>{console.error(e);process.exitCode=1})

