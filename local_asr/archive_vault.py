"""Write local snapshots only inside the four configured vault folders."""
import datetime as dt
import hashlib
import json
import re
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit, parse_qs

VAULT = Path(__file__).resolve().parent.parent / "都到碗里来资料库"
PLATFORMS = {"bilibili": "B站", "douyin": "抖音", "xiaohongshu": "小红书"}
CDNS = ("hdslb.com", "xhscdn.com", "douyinpic.com", "douyin.com", "byteimg.com", "douyinstatic.com")


def folder(root, name):
    directory = root / name
    if not root.is_dir() or directory.resolve().parent != root.resolve() or directory.is_symlink() or directory.is_junction():
        raise ValueError("请检查 Obsidian 库目录")
    directory.mkdir(exist_ok=True)
    return directory


def label(value, size):
    return re.sub(r'[\x00-\x1f\\/:*?"<>|#^\[\]{}]', "_", str(value or ""))[:size].strip(" ._")


def markdown(value):
    return re.sub(r'([\\\[\]<>*`_])', r'\\\1', str(value or "").replace("\r", "").strip()).replace("\n", "  \n")


def source_url(url, platform):
    u = urlsplit(url)
    if u.scheme != "https" or not (u.hostname or "").endswith(("."+platform+".com",)) and u.hostname != platform+".com":
        raise ValueError("作品链接与平台不符")
    query = parse_qs(u.query)
    safe = "&".join(k+"="+query[k][0] for k in ("p", "modal_id", "note_id") if k in query and query[k][0].isalnum())
    return urlunsplit(("https", u.hostname, u.path, safe, ""))


def picture(url, platform):
    import requests
    u = urlsplit(url)
    if u.scheme not in ("https","http") or not (u.hostname or "").endswith(tuple("."+h for h in CDNS)) or u.username or u.port:
        raise ValueError("非平台图片")
    headers = {"Referer":"https://www."+platform+".com/", "User-Agent":"Mozilla/5.0"}
    with requests.get(u._replace(scheme="https").geturl(), headers=headers, stream=True, timeout=(4,10), allow_redirects=False) as r:
        if r.status_code != 200:
            raise ValueError("图片不可用")
        data = bytearray()
        for chunk in r.iter_content(65536):
            data.extend(chunk)
            if len(data) > 16*1024*1024:
                raise ValueError("图片过大")
    for signature, ext in [(b"\xff\xd8\xff","jpg"), (b"\x89PNG\r\n\x1a\n","png"), (b"GIF8","gif")]:
        if data.startswith(signature):
            return data, ext
    if data[:4]==b"RIFF" and data[8:12]==b"WEBP":
        return data,"webp"
    raise ValueError("图片格式不支持")


def create(path, data):
    with path.open("xb") as out:
        try:
            out.write(data)
            out.flush()
        except Exception:
            out.close()
            path.unlink(missing_ok=True)
            raise


def archive(item, root=VAULT, fetch=picture):
    platform = item["platform"]
    name = PLATFORMS[platform]
    url = source_url(item["url"],platform)
    image_post = item.get("contentType") == "image"
    kind = "图文笔记" if image_post else "视频字幕"
    main, replies, assets = (folder(root,k) for k in (kind,"评论区","附件图片"))
    rows = item.get("rows") or []
    title, author = item.get("title") or "未命名", item.get("author") or "未知作者"
    date = item.get("date") or ""
    ident = label(item.get("id"),36) or hashlib.sha256(url.encode()).hexdigest()[:12]
    stem = "【"+name+"】"+"—".join(filter(None,[label(author,18),label(date,10),label(title,48),ident]))
    meta = dict(platform=name, author=author, title=title, source=url, published=date or None,
                type=kind, tags=[name,kind], keywords=item.get("tags") or [])
    def header(info):
        return "---\n"+"".join(k+": "+json.dumps(v,ensure_ascii=False)+"\n" for k,v in info.items())+"---\n\n"
    pictures = {}
    def embed(link):
        if link not in pictures:
            try:
                raw, ext = fetch(link,platform)
                file = assets / (hashlib.sha256(raw).hexdigest()+"."+ext)
                if not file.exists():
                    try:
                        create(file,raw)
                    except FileExistsError:
                        pass
                if file.is_symlink() or file.read_bytes()!=raw:
                    raise ValueError("附件冲突")
                pictures[link]="![[附件图片/"+file.name+"]]"
            except Exception:
                pictures[link]=None
        return pictures[link] or "（图片未下载，请查看原作品）"

    body = [header(meta)+"# "+markdown(title),markdown(author)+" · [打开原作品](<"+url+">)"]
    if item.get("description"):
        body += ["## "+("正文" if image_post else "简介"),markdown(item["description"])]
    for link in dict.fromkeys(item.get("photos") or []):
        body.append(embed(link))
    if not image_post and item.get("subtitle"):
        body.append("> [!quote]- 展开字幕\n"+ "\n".join("> "+line for line in markdown(item["subtitle"]).splitlines()))
    lines = []
    floor = 0
    for row in rows:
        child = row.get("isReply")
        if not child:
            floor += 1
        prefix = "    - ↳ " if child else str(floor)+". "
        info = " · ".join(str(x) for x in (row.get("time"),"赞 "+str(row["likes"]) if row.get("likes") else "") if x)
        who = markdown(row.get("user") or "匿名")
        if row.get("replyTo"):
            who += " → "+markdown(row["replyTo"])
        indent = "        " if child else "    "
        lines.append(prefix+"**"+who+"** "+markdown(info)+"  \n"+indent+markdown(row.get("text")).replace("\n","\n"+indent))
        for link in row.get("images") or []:
            lines.append(indent+embed(link))
    for i in range(1,10001):
        base = stem + ("" if i==1 else f" ({i})")
        note = main / (base+".md")
        discussion = replies / (base+"—评论.md")
        files = {}
        content = body.copy()
        if rows:
            content.insert(2,f"[[评论区/{discussion.stem}|查看 {len(rows)} 条评论]]")
            front = header(dict(meta,type="评论区",count=len(rows),tags=[name,"评论区"]))
            files[discussion] = (front+"# "+markdown(title)+" · 评论区\n\n[["+kind+"/"+base+"|返回作品]]\n\n"+"\n".join(lines)+"\n").encode()
        files[note] = ("\n\n".join(content)+"\n").encode()
        duplicate = all(p.is_file() and not p.is_symlink() and p.read_bytes()==data for p,data in files.items())
        if not duplicate:
            if any(p.exists() or p.is_symlink() for p in files):
                continue
            created = []
            try:
                for path,data in files.items():
                    create(path,data)
                    created.append(path)
            except Exception as error:
                for path in created:
                    path.unlink(missing_ok=True)
                if isinstance(error,FileExistsError):
                    continue
                raise
        return dict(ok=True,path=str(note),duplicate=duplicate,comments=len(rows),
                    pictures=sum(bool(v) for v in pictures.values()),failed=sum(v is None for v in pictures.values()))
    raise ValueError("同名文件太多")
