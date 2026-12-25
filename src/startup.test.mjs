import assert from "node:assert/strict"
import {snapshot} from "./bili/danmaku.js"
const els = new Map()
const node = () => ({value:"",style:{},addListener(){},classList:{toggle(){},add(){},remove(){}},addEventListener(type,fn){this[type]=fn},querySelectorAll:()=>[]})
globalThis.document={getElementById(id){if(!els.has(id))els.set(id,node());return els.get(id)},querySelectorAll:()=>[],createElement:node}
globalThis.window=globalThis
globalThis.BowlDownloads={download(){}}
globalThis.SBDiag={warn(){}}
globalThis.chrome={runtime:{onMessage:node()},cookies:{onChanged:node()},storage:{local:{get:async()=>({})}}}
globalThis.fetch=async()=>({ok:true,json:async()=>({ok:true,model:"test",code:-101})})
await import("./script.js")
await new Promise(resolve=>setImmediate(resolve))
assert.equal(window.SBDanmaku,snapshot)
assert.equal(typeof window.SBPrepare,"function")
assert.equal(typeof els.get("addBtn").click,"function")
assert.deepEqual(window.BowlWorks(),[])
console.log("侧栏模块实际加载、控件绑定和弹幕入口通过")
