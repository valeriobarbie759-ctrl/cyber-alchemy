// Compare the same language. This measures agreement, not transcription accuracy.
const normalize=s=>s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]/gu,"")
function similarity(a,b){
  if(!a.length || !b.length)return 0
  const row=Uint32Array.from({length:b.length+1},(_,i)=>i)
  for(let i=1;i<=a.length;i++){
    let prev=row[0]++
    for(let j=1;j<=b.length;j++){
      const old=row[j]
      row[j]=Math.min(old+1,row[j-1]+1,prev+(a[i-1]===b[j-1]?0:1))
      prev=old
    }
  }
  return 1-row[b.length]/Math.max(a.length,b.length)
}
export function compare(cues,chunks,duration,actual){
  if(!chunks?.length || !cues.length)throw Error("缺少可核对的分段")
  const end=actual??chunks.at(-1).to
  if(!Number.isFinite(end)||duration && Math.abs(duration-end)>3)throw Error("转写与分 P 时长不符，无法核对")
  const a=normalize(cues.map(c=>c.content).join("")),b=normalize(chunks.map(c=>c.text).join(""))
  if(!a.length || !b.length)throw Error("有效文字不足")
  const windows=chunks.map((chunk,i)=>{
    const text=cues.filter(c=>{
      const mid=(c.from+c.to)/2
      return mid>=chunk.from && (mid<chunk.to || i===chunks.length-1)
    }).map(c=>c.content).join("")
    return {start:chunk.from,stop:chunk.to,text,asr:chunk.text,score:similarity(normalize(text),normalize(chunk.text))}
  })
  const score=a.length*b.length<=50000000?similarity(a,b):null
  return {score,windows,source:a.length,asr:b.length,end}
}
