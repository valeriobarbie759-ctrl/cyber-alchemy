"""Local-only writer. Browser supplies structured records, never destination paths."""
import base64
import hashlib
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from pulse_store import card, locked_append, safe
from discussion_view import identity, embed as discussion_embed, update_view
from library_view import home, metadata, work_dir, discussion_lines
from archive_vault import VAULT, PLATFORMS, create, folder, label, markdown, picture, source_url

MEDIA_HOSTS = {
    "bilibili": ("bilivideo.com", "bilivideo.cn", "bilibili.com"),
    "douyin": ("douyin.com", "douyinvod.com", "douyincdn.com", "bytecdn.cn", "zjcdn.com", "bytevcloud.com"),
    "xiaohongshu": ("xiaohongshu.com", "xhscdn.com"),
}


def fetch_stream(urls, platform, path):
    import requests
    for link in urls[:4]:
        try:
            u = urlsplit(link)
            if (u.scheme != "https" or u.username is not None or u.port or
                    not any(("."+u.hostname).endswith("."+h) for h in MEDIA_HOSTS[platform])):
                continue
            headers = {"Referer": f"https://www.{platform}.com/", "User-Agent": "Mozilla/5.0"}
            with requests.get(link, headers=headers, timeout=(5, 25), allow_redirects=False, stream=True) as r:
                if r.status_code != 200:
                    continue
                with path.open("wb") as out:
                    for block in r.iter_content(512*1024):
                        out.write(block)
                        if out.tell() > 8*1024**3:
                            raise ValueError("单轨超过 8 GB")
                if path.stat().st_size:
                    return
        except (requests.RequestException, ValueError):
            continue
    raise ValueError("没有可直接保存的完整媒体流")


def store_video(spec, platform, target, fetch=fetch_stream):
    duration = float(spec.get("duration") or 0)
    if not 0 < duration < 86400:
        raise ValueError("视频时长未确认")
    with tempfile.TemporaryDirectory(dir=target.parent) as tmp:
        inputs = []
        for index, urls in enumerate([spec["video"]] + ([spec["audio"]] if spec.get("audio") else [])):
            part = Path(tmp) / f"{index}.mp4"
            fetch(urls, platform, part)
            inputs += ["-protocol_whitelist", "file", "-f", "mov", "-i", str(part)]
        result = Path(tmp) / "output.mp4"
        opts = dict(stderr=subprocess.PIPE, timeout=900, creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
        subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-xerror", *inputs,
                        "-map", "0:v:0", "-map", "1:a:0" if spec.get("audio") else "0:a:0",
                        "-map_metadata", "-1", "-c", "copy", str(result)], check=True, **opts)
        probe = json.loads(subprocess.check_output(["ffprobe", "-v", "error", "-show_entries",
                           "stream=codec_type,duration", "-of", "json", str(result)], **opts))
        tracks = {s["codec_type"]: float(s["duration"]) for s in probe["streams"]}
        if not all(abs(tracks[k]-duration) <= min(3, duration*0.1) for k in ("video","audio")):
            raise ValueError("视频或音频时长不符")
        os.link(result, target)  # atomic publication, never replace an existing file


def package(item, root=VAULT, fetch=picture, video_writer=store_video, report=lambda *args: None):
    result = _write_work(item, root, fetch, video_writer, report)
    dm = item.get("danmaku")
    if not dm or item["platform"]!="bilibili":
        return result
    if dm.get("warning"):
        result["warnings"].append(dm["warning"])
    if not dm.get("comments"):
        return result
    try:
        from danmaku import store
        report("对照分 P 字幕与弹幕")
        directory = Path(result["path"]).parent
        primary = card(directory)
        if not primary:
            raise ValueError()
        info = store(item,directory,primary,result["warnings"])
        result.update(dmReceived=info["received"],dmTotal=info["total"],dmAdded=info["added"])
        if info["new"]:
            result["duplicate"]=False
        warning = update_view(directory)
        if warning and warning not in result["warnings"]:
            result["warnings"].append(warning)
    except Exception:
        result["warnings"].append("弹幕对照未保存，请核对编号、历史快照或目录权限。其他资料已保留")
    return result


def _write_work(item, root, fetch, video_writer, report):
    platform = item["platform"]
    name = PLATFORMS[platform]
    url = source_url(item["url"], platform)
    ident = str(item["id"])
    if not re.fullmatch(r"[a-zA-Z0-9_-]{1,80}",ident):
        raise ValueError("作品编号无效")
    parsed=urlsplit(url)
    params=parse_qs(parsed.query)
    path_id=re.search(r"/(?:video|note|explore|discovery/item)/([A-Za-z0-9]+)(?:/|$)",parsed.path)
    code=(params.get("modal_id") or params.get("note_id") or [path_id[1] if path_id else ""])[0]
    expected=(code+"-P"+params.get("p",["1"])[0]) if platform=="bilibili" else platform+"_"+code
    if not code or expected!=ident:
        raise ValueError("来源地址和作品编号不一致，未写入")
    key = name+"—"+ident
    title = item.get("title") or "未命名作品"
    home(root)
    directory = work_dir(root,key,title)
    prefix = "作品/"+directory.name+"/"
    author = item.get("author") or "未知作者"
    date = item.get("date") or ""
    stem = "00 作品—"+label(title,48)
    image = item.get("contentType") == "image"
    rows = item.get("rows") or []
    files = {}
    warnings = []
    images = {}
    media = None
    if item.get("saveVideo") and not image:
        try:
            report("下载视频并合并音画")
            library = folder(root.parent,"都到碗里来媒体库")
            target = library / (key+".mp4")
            if target.is_symlink():
                raise ValueError()
            if not target.exists():
                video_writer(item.get("media") or {},platform,target)
            if not target.is_file() or not target.stat().st_size:
                raise ValueError()
            media = target
        except Exception:
            warnings.append("视频未保存，请查看原作品或检查媒体权限、ffmpeg 和磁盘空间")

    report("整理文案与评论")
    def embed(link):
        if link not in images:
            try:
                report(f"保存图片 · 第 {len(images)+1} 张")
                data, ext = fetch(link,platform)
                assets = folder(directory, "图片")
                path = assets / (hashlib.sha256(data).hexdigest()[:24]+"."+ext)
                if not path.exists():
                    create(path,data)
                if path.is_symlink() or path.read_bytes()!=data:
                    raise ValueError()
                images[link] = "![["+prefix+"图片/"+path.name+"]]"
            except Exception:
                images[link] = None
        return images[link] or "（图片未保存）"

    body = ["# "+markdown(title), " · ".join(filter(None,[name, markdown(author), markdown(date),
            "[原作品](<"+url+">)"]))]
    if media:
        body.append("[▶ 播放本地视频](<"+media.as_uri()+">)")
    cover=embed(item["cover"]) if item.get("cover") else None
    if cover:
        body.append(cover)
    if item.get("description"):
        body += ["## "+("正文" if image else "简介"),markdown(item["description"])]
    for photo in dict.fromkeys(item.get("photos") or []):
        body.append(embed(photo))
    if not image:
        if not item.get("subtitle"):
            warnings.append(item.get("transcriptWarning") or "文案未获取")
        body += ["## 视频文案", markdown(item.get("subtitle")) or "本次未取得文案。"]
    if not cover and item.get("photos"):
        cover=embed(item["photos"][0])
    comments=discussion_lines(rows,root,platform,fetch,embed,report)
    site_total=int(item.get("siteTotal") or 0)
    raw=int(item.get("raw") if item.get("raw") is not None else len(rows))
    counts=""
    if item.get("collect"):
        counts=(f"平台 {site_total} · " if site_total else "平台总数未知 · ")+f"采集 {raw} · 保留 {len(rows)}"
    if counts and site_total and site_total!=raw and not item.get("limited"):
        warnings.append(f"采集比平台{'多' if raw>site_total else '少'} {abs(raw-site_total)} 条，请核对")
    elif item.get("incomplete"):
        warnings.append("评论可能未收全")
    if counts and not rows:
        body.insert(2,"> 评论 · "+counts)
    if item.get("limited"):
        warnings.append("评论已达采集上限")
    if item.get("collect") and not rows:
        warnings.append("本次未取得可归档评论")
    if warnings:
        body.insert(2,"> "+" · ".join(warnings))
    report("生成 Markdown 主页面与双链")
    personal = directory / "我的笔记.md"
    if not personal.exists():
        create(personal,"# 我的笔记\n\n## 我的想法\n\n\n## 相关作品\n\n\n## AI 对话\n\n".encode())
    if personal.is_symlink() or not personal.is_file():
        raise ValueError("笔记路径冲突")
    # Keep structured, portable data alongside the human-readable page.
    record = dict(schema=1, platform=platform, id=ident, source=url, title=title,
                  author=author, published=date, description=item.get("description") or "",
                  transcript=item.get("subtitle") or "", transcriptSource=item.get("transcriptSource"),
                  comments=[{k:r[k] for k in ("siteId","threadRef","rootMissing","rootLabel","user","replyTo","time","likes","isReply","text") if k in r} for r in rows],
                  collected=item.get("raw"), platformTotal=site_total or None, limited=bool(item.get("limited")), warnings=warnings,
                  media=media.name if media else None)
    primary=card(directory)
    increment=None
    if primary:
        # Keep the canonical note and personal edits. A partial read may only add information.
        old=[]
        for f in directory.glob("作品数据*.json"):
            if not safe(f) or not re.fullmatch(r"作品数据( \(\d+\))?\.json",f.name):
                continue
            previous=json.loads(f.read_text("utf8"))
            if (previous["platform"],previous["id"])!=(platform,ident):
                raise ValueError("作品编号冲突")
            old.append(previous)
        if not old:
            raise ValueError("缺少原作品数据，保留原文件")
        # If only comments changed, append the difference to the same log as the timer.
        new_material=any(record[k] and all(prior.get(k)!=record[k] for prior in old)
                         for k in ("transcript","description","media","title"))
        has_images=bool(item.get("photos") or any(row.get("images") for row in rows))
        if item.get("srt") and not any(safe(p) and p.is_file() and p.read_bytes()==item["srt"].encode()
                                      for p in directory.glob("时间轴*.srt")):
            new_material=True
        if cover and cover.startswith("![[") and not any(
                safe(p) and p.is_file() and cover in p.read_text("utf8")
                for p in directory.glob("00 作品*.md")):
            new_material=True
        if (rows or site_total) and len(rows)<=10000 and not (new_material or has_images):
            increment=locked_append(root,dict(key=key,rows=record["comments"],platformTotal=site_total or None,
                                             raw=raw,pending=bool(item.get("incomplete") or item.get("limited"))))
            if increment.get("viewWarning"):
                warnings.append(increment["viewWarning"])
        if not new_material and not has_images and len(rows)<=10000:
            added=increment["added"] if increment else 0
            destination=directory/"讨论更新.md" if added else primary
            return dict(ok=True,path=str(destination),relative=prefix+destination.name,vault=root.name,
                        duplicate=not added,added=added,counts=counts,comments=len(rows),warnings=warnings,
                        video=bool(media),pictures=sum(bool(t) for t in images.values()),
                        failed=sum(t is None for t in images.values()))

    for i in range(1,10001):
        suffix = "" if i==1 else f" ({i})"
        note = directory / (stem+suffix+".md")
        discussion = directory / ("评论区"+suffix+".md")
        srt = directory / ("时间轴"+suffix+".srt")
        content = body.copy()
        header=metadata(title+suffix,author,name,date,len(rows),cover,identity(platform,ident))
        if primary and note!=primary:
            header="[["+prefix+primary.stem+"|返回原作品]]\n\n"
        content[0]=header+"[[00 首页.base|‹ 回到首页]]\n\n"+content[0]
        files = {directory/("作品数据"+suffix+".json"):json.dumps(record,ensure_ascii=False,indent=2).encode()}
        if item.get("srt"):
            files[srt] = item["srt"].encode()
            content.append("[["+prefix+srt.name+"|时间轴字幕]]")
        if rows:
            link = prefix+discussion.stem
            count = counts or f"{len(rows)} 条评论"
            content.insert(2,"[["+link+"|"+count+"]]")
            content += ["## 讨论","> [!example]- 展开讨论 · "+count+"\n> ![["+link+"]]"]
            files[discussion] = ("# "+markdown(title)+" · 评论区\n\n[["+prefix+note.stem+"|返回作品]]\n\n"+("> "+counts+"\n\n" if counts else "")+comments+"\n").encode()
        if not primary or note==primary:
            content.append(discussion_embed(prefix))
        content += ["## 学习记录","[["+prefix+"我的笔记|编辑笔记]]\n\n![["+prefix+"我的笔记]]"]
        files[note] = ("\n\n".join(content)+"\n").encode()
        duplicate = all(p.is_file() and not p.is_symlink() and p.read_bytes()==data for p,data in files.items())
        if not duplicate:
            if any(p.exists() or p.is_symlink() for p in files):
                continue
            created = []
            try:
                for p,data in files.items():
                    create(p,data)
                    created.append(p)
            except Exception:
                for p in created:
                    p.unlink(missing_ok=True)
                raise
        if not primary:
            warning=update_view(directory,total=site_total or None,raw=raw,pending=bool(item.get("incomplete") or item.get("limited")))
            if warning:
                warnings.append(warning)
        return dict(ok=True, path=str(note), relative=prefix+note.name, vault=root.name,
                    duplicate=duplicate, counts=counts, comments=len(rows), warnings=warnings, video=bool(media),
                    pictures=sum(bool(t) for t in images.values()), failed=sum(t is None for t in images.values()))
    raise ValueError("同名版本过多")


def export_file(msg, root=None):
    if root is None:
        import winreg
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, r"Software\Microsoft\Windows\CurrentVersion\Explorer\User Shell Folders") as k:
            root = Path(os.path.expandvars(winreg.QueryValueEx(k,"{374DE290-123F-4565-9164-39C4925E467B}")[0]))
    parts = msg["filename"].split("/")
    if not root.is_dir() or len(parts)>4 or any(not p or len(p)>190 or p!=p.strip(" .") or
           re.search(r'[\\:*?"<>|\x00-\x1f]',p) or os.path.isreserved(p) for p in parts):
        raise ValueError("文件名无效")
    for part in parts[:-1]:
        root=folder(root,part)
    name=Path(parts[-1])
    if name.suffix.lower() not in {".txt",".srt",".md",".json",".doc",".zip"}:
        raise ValueError("导出格式不支持")
    data=base64.b64decode(msg["data"],validate=True)
    for i in range(10000):
        path=root/(name.stem+(" ("+str(i)+")" if i else "")+name.suffix)
        try:
            create(path,data)
            return dict(ok=True,path=str(path))
        except FileExistsError:
            continue
    raise ValueError("同名文件过多")
