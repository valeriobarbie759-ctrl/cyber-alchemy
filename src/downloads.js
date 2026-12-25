// Shared by the panel and the standalone subtitle reader.
(() => {
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
  function safePath(path) {
    const parts=String(path).split("/").map(part=>{
      const name=part.replace(/[\x00-\x1f\\:*?"<>|]/g,"_").trim().replace(/[. ]+$/,"")
      if(!name)throw Error("下载目录或文件名为空，请检查导出设置")
      return /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(name)?"_"+name:name
    })
    return parts.join("/")
  }
  function verify(target,actual) {
    const full=actual.replaceAll("\\","/").normalize("NFC")
    const parts=target.normalize("NFC").split("/")
    const wanted=parts.pop(),base=full.split("/").pop()
    const unique=base.replace(/ \(\d+\)(?=\.[^.]+$)/,"")
    if((base!==wanted&&unique!==wanted)||!("/"+full).endsWith("/"+[...parts,base].join("/"))){
      const err=new Error("浏览器实际保存为「"+base+"」，预期「"+target+"」。请检查下载管理扩展或另存为设置。")
      err.renamed=true
      throw err
    }
    return [...parts,base].join("/")
  }
  async function download(payload,path) {
    const filename=safePath(path)
    const file=typeof payload!=="string" && new File([payload],filename.split("/").pop(),{type:payload.type})
    if(file && file.size<32*1024*1024 && chrome.runtime?.sendNativeMessage){
      const data=await new Promise((resolve,reject)=>{
        const reader=new FileReader()
        reader.onload=()=>resolve(reader.result.split(",")[1])
        reader.onerror=()=>reject(reader.error)
        reader.readAsDataURL(file)
      })
      const response=await chrome.runtime.sendNativeMessage("com.doudaowanli.local",{action:"exportFile",filename,data}).catch(()=>null)
      if(response?.ok && response.path){
        verify(filename,response.path)
        return response.path
      }
      globalThis.SBDiag?.warn("本机导出","本机写入不可用，已改用浏览器下载。")
    }
    const url=file?URL.createObjectURL(file):payload
    let id,finished=false
    try{
      id=await chrome.downloads.download({url,filename,conflictAction:"uniquify",saveAs:false})
      if(!Number.isInteger(id))throw Error("浏览器未创建下载任务")
      const start=Date.now()
      while(Date.now()-start<120000){
        const [item]=await chrome.downloads.search({id})
        if(item?.state==="complete"){
          finished=true
          if(!item.filename)throw Error("文件已下载，浏览器未返回保存位置")
          try{return verify(filename,item.filename)}
          catch(error){
            if(file && typeof globalThis.showSaveFilePicker==="function"){
              error.saveCopy=async()=>{
                const handle=await globalThis.showSaveFilePicker({suggestedName:file.name})
                const writer=await handle.createWritable()
                try{await writer.write(file);await writer.close()}
                catch(e){await writer.abort().catch(()=>{});throw e}
                return handle.name
              }
            }
            throw error
          }
        }
        if(item?.state==="interrupted"){
          finished=true
          throw Error(item.error==="USER_CANCELED"?"已取消下载":"下载中断 · "+(item.error||"请检查下载记录"))
        }
        await wait(180)
      }
      throw Error("下载尚未完成，请查看浏览器下载记录")
    }finally{
      if(file){
        if(finished||id===undefined)URL.revokeObjectURL(url)
        else setTimeout(()=>URL.revokeObjectURL(url),300000)
      }
    }
  }
  function report(node,error){
    node.textContent=error.message||"下载失败"
    if(!error.saveCopy)return
    const btn=document.createElement("button")
    btn.type="button"
    btn.className="btn"
    btn.textContent="按原名另存一份"
    btn.onclick=async()=>{
      btn.disabled=true
      try{const name=await error.saveCopy();node.textContent="已另存为 "+name}
      catch(e){if(e.name!=="AbortError")btn.title=e.message;btn.disabled=false}
    }
    node.append(btn)
  }
  globalThis.BowlDownloads={download,verify,safePath,report}
})()
