"""Title-based folders and a native Obsidian Bases gallery."""
import hashlib
import json
import os
import re
from pathlib import Path
from urllib.parse import urlsplit
from archive_vault import create, folder, label, markdown

HOME = "00 首页.base"
CARD = """filters:
  and:
    - file.inFolder("作品")
    - file.ext == "md"
    - note.作品名
formulas:
  标题: 'link(file.path, note.作品名)'
  来源: 'note.作者 + "  ·  " + note.平台'
  信息: 'note.发布时间 + "  ·  " + note.讨论'
views:
"""
for view, order, size in [("最近收集","file.ctime",336),("大图浏览","file.ctime",480),("紧凑网格","file.ctime",224),("最新发布","note.发布时间",336)]:
    CARD += f"""  - type: cards
    name: {view}
    image: note.封面
    imageFit: contain
    imageAspectRatio: 0.5625
    cardSize: {size}
    order:
      - formula.标题
      - formula.来源
      - formula.信息
    sort:
      - property: {order}
        direction: DESC
"""


CARD += """  - type: table
    name: 作品清单
    order:
      - formula.标题
      - note.作者
      - note.平台
      - note.发布时间
      - note.讨论
    sort:
      - property: file.ctime
        direction: DESC
"""


# Preserve exact legacy bytes to recognize untouched galleries during explicit upgrades.
OLD_CARD = CARD
CARD = CARD.replace("  信息: 'note.发布时间 + \"  ·  \" + note.讨论'", """  统计: 'if(note.作品标识, file(file.folder + "/动态/讨论摘要.md").properties.讨论概览, note.讨论)'
  信息: 'note.发布时间 + "  ·  " + formula.统计'
  最近补入: 'if(note.作品标识, file(file.folder + "/动态/讨论摘要.md").properties.最近补入, "")'""").replace(
    "      - note.讨论\n", "      - formula.统计\n      - formula.最近补入\n")


def home(root):
    target=root/HOME
    if not target.exists():
        try:
            create(target,CARD.encode())
        except FileExistsError:
            pass
    return target


def work_dir(root,key,title):
    parent=folder(root,"作品")
    for entry in parent.iterdir():
        marker=entry/".work-id"
        if (entry.is_dir() and not entry.is_symlink() and not entry.is_junction()
                and marker.is_file() and not marker.is_symlink() and marker.stat().st_size < 256
                and marker.read_text("utf8")==key):
            return entry
    base=label(title,55).replace("|"," ").strip() or "未命名作品"
    if os.path.isreserved(base):
        base="_"+base
    for n in range(1,10000):
        candidate=parent/(base if n==1 else f"{base} ({n})")
        try:
            candidate.mkdir()
        except FileExistsError:
            continue
        create(candidate/".work-id",key.encode())
        return candidate
    raise ValueError("同名作品过多")


def metadata(title,author,name,date,count,cover,key):
    props={"作品名":title, "作者":author, "平台":name, "发布时间":date or "日期未知","讨论":f"{count} 条评论"}
    props["作品标识"]=key
    if cover and cover.startswith("![["):
        props["封面"]=cover[1:]
    return "---\n"+"".join(k+": "+json.dumps(v,ensure_ascii=False)+"\n" for k,v in props.items())+"---\n\n"


def discussion_lines(rows,root,platform,fetch,embed,report):
    cache={}
    def emoji(raw,src):
        if not isinstance(src,str) or not src:
            return markdown(raw)
        path=urlsplit(src).path
        key=hashlib.sha256((platform+"|"+urlsplit(src).netloc+"|"+path).encode()).hexdigest()[:24]
        if key not in cache:
            cache[key]=None
            try:
                library=folder(folder(root,"作品"),"表情素材")
                saved=next((p for p in library.glob(key+".*") if p.suffix in {".png",".webp",".gif",".jpg"} and p.is_file() and not p.is_symlink()),None)
                if not saved and len(cache)<=128:
                    report(f"缓存平台表情 · 第 {len(cache)} 个")
                    data,ext=fetch(src,platform)
                    if len(data)>1024*1024:
                        raise ValueError()
                    saved=library/(key+"."+ext)
                    create(saved,data)
                if saved:
                    cache[key]="![[作品/表情素材/"+saved.name+"|22]]"
            except Exception:
                pass
        return cache[key] or markdown(raw)

    def text(row):
        value=str(row.get("text") or "")
        assets=row.get("emojiMap") or {}
        if not assets:
            return markdown(value)
        parts=re.split(r"(\[[^][\n]{1,60}\])",value)
        return "".join(emoji(p,assets.get(p[1:-1]) or assets.get(p)) if i%2 else
                       markdown("§"+p+"§")[1:-1] for i,p in enumerate(parts))

    def render(row,reply=False):
        user=markdown(row.get("user") or "匿名")
        head="**"+user+"**"
        if row.get("rootMissing"):
            head="↳ （"+markdown(row.get("rootLabel") or "未读到原主评")+"） "+head
        if row.get("replyTo"):
            head+="　↪ "+markdown(row["replyTo"])
        if row.get("likes"):
            head+="　👍 "+markdown(row["likes"])
        if row.get("time"):
            head+="　*"+markdown(row["time"])+"*"
        block=head+"\n\n"+text(row)
        for link in row.get("images") or []:
            block+="\n\n"+embed(link)
        return block

    groups=[]
    for row in rows:
        if row.get("isReply") and not row.get("rootMissing") and groups and not groups[-1][0].get("isReply"):
            groups[-1].append(row)
        else:
            groups.append([row])
    blocks=[]
    for n,group in enumerate(groups,1):
        block=render(group[0])
        if len(group)>1:
            replies="\n\n".join(render(row,True) for row in group[1:])
            block+="\n\n> [!quote]- 💬 "+str(len(group)-1)+" 条回复\n"+ "\n".join("> "+line for line in replies.split("\n"))
        blocks.append(block)
    return "\n\n---\n\n".join(blocks)
