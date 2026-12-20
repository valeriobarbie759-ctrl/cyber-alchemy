const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const ui = {};
const local = { get:async()=>({}), set:async()=>{} };
const ctx = vm.createContext({
  chrome:{runtime:{getManifest:()=>({version:"test"})}, storage:{local}},
  document:{getElementById:id=>ui[id] ||= {classList:{toggle(){}}}},
  formatTime:String
});
vm.runInContext(fs.readFileSync(__dirname+"/diagnostics.js","utf8"),ctx);
const d=ctx.SBDiag;
const empty={items:[],platform:"xiaohongshu",source:"x"};
for(let n=0;n<5;n++) d.comments(empty,false,0);
assert.match(ui.diagLog.textContent,/暂无记录/);
const bad={...empty, candidates:5};
for(let n=0;n<2;n++) d.comments(bad,false,0);
assert.match(ui.diagLog.textContent,/暂无记录/);
for(let n=0;n<10;n++) d.comments(bad,false,0);
assert.match(ui.diagTitle.textContent,/1 项/);
assert.equal(d.response("transcribeAudio",{success:true,chunks:[null,{text:"secret123"}]}).text,"secret123");
assert.equal(d.response("transcribeAudio",{success:true}).success,false);
assert.equal(d.response("transcribeMedia",{success:true,text:"ok",srtContent:"ok"}).text,"ok");
assert.equal(d.page("xiaohongshu","video",[null,{id:"1",title:"t",author:"a",contentType:"image"}]).length,1);
assert.doesNotMatch(ui.diagLog.textContent,/secret123/);
ui.diagClear.onclick();
assert.match(ui.diagLog.textContent,/暂无记录/);
console.log("诊断回归测试通过");
