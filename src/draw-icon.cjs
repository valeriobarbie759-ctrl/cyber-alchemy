// Original icon geometry, coordinates on a 128 unit canvas.
const fs=require("node:fs"), z=require("node:zlib")
function pixel(x,y){
  const disc=(a,b,r)=>Math.hypot(x-a,y-b)<r
  const box=(a,b,w,h,r)=>Math.hypot(Math.max(Math.abs(x-a)-w/2+r,0),Math.max(Math.abs(y-b)-h/2+r,0))<=r
  const cream=[255,252,235],amber=[255,193,74],mint=[87,230,182]
  if(!box(64,64,128,128,30))return [0,0,0,0]
  let color=[13,65+Math.round(42*(1-y/128)),78+Math.round(38*(1-y/128))]
  if(disc(62,17,5)||disc(45,49,4)||disc(100,52,4))color=mint
  // tilted play glyph
  const u=(x-35)*.94+(y-30)*.34,v=(y-30)*.94-(x-35)*.34
  if(u>=-10&&u<=15&&Math.abs(v)<(15-u)*.61)color=amber
  // falling speech bubble
  if(box(82,33,35,24,8)||(x>70&&x<83&&y>=42&&y<53-(x-70)))color=cream
  if(disc(76,33,3)||disc(87,33,3))color=[15,94,105]
  if(box(64,107,43,9,4))color=amber
  if((y>67&&((x-64)/46)**2+((y-66)/39)**2<1)||box(64,66,102,10,5))color=cream
  if(y>71&&disc(64,64,42)&&!disc(59,58,44))color=[184,240,219]
  if(disc(64,54,5))color=amber
  return [...color,255]
}
function word(x){const b=Buffer.alloc(4);b.writeUInt32BE(x>>>0);return b}
function chunk(tag,bytes){const body=Buffer.concat([Buffer.from(tag),bytes]);return Buffer.concat([word(bytes.length),body,word(z.crc32(body))])}
for(const n of [16,32,48,128]){
  const raw=[]
  for(let y=0;y<n;y++){
    raw.push(0)
    for(let x=0;x<n;x++){
      let sum=[0,0,0,0]
      for(let i=0;i<8;i++)for(let j=0;j<8;j++){
        const c=pixel((x+(i+.5)/8)*128/n,(y+(j+.5)/8)*128/n)
        for(let k=0;k<4;k++)sum[k]+=c[k]
      }
      raw.push(...sum.map((v,k)=>Math.round(k===3?v/64:sum[3]?v*255/sum[3]:0)))
    }
  }
  fs.writeFileSync("images/logo/logo-"+n+".png",Buffer.concat([Buffer.from("89504e470d0a1a0a","hex"),
    chunk("IHDR",Buffer.concat([word(n),word(n),Buffer.from([8,6,0,0,0])])),
    chunk("IDAT",z.deflateSync(Buffer.from(raw))),chunk("IEND",Buffer.alloc(0))]))
}
