"""Derived Obsidian views. Never edit a work snapshot during a comment sync."""
import hashlib
import json
import os
import re
import tempfile
from urllib.parse import quote

from archive_vault import PLATFORMS, create, folder
from pulse_store import SIGN, UPDATE, card, entries, safe

PATH = "动态/讨论摘要"
ANCHOR = "## 近期讨论"
ERROR = "讨论摘要未更新，请检查同名文件、手动修改或目录权限"
ROW = re.compile(r"^<!-- row:[0-9a-f]{64} -->$", re.M)
BATCH = re.compile(r"^## (\d{4}-\d\d-\d\d \d\d:\d\d) · 补入 (\d+) 条$", re.M)


def embed(prefix):
    return ANCHOR + "\n\n![[" + prefix + PATH + "#动态]]"


def identity(platform, ident):
    return "work:" + quote(platform, safe="") + ":" + quote(ident, safe="")


def regular(path):
    return safe(path) and path.is_file() and path.stat().st_nlink == 1


def replace_owned(path, before, after):
    if before == after:
        return
    if before is None:
        create(path, after)
        return
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        temp = f.name
        f.write(after)
    try:
        if not regular(path) or path.read_bytes() != before:
            raise ValueError("文件已变更")
        os.replace(temp, path)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)


def read_view(path, key):
    if not path.exists() and safe(path):
        return None, {}
    if not regular(path):
        raise ValueError(ERROR)
    data = path.read_bytes()
    body, sep, checksum = data.rpartition(b"<!-- bowl-view:1 ")
    if not sep or checksum != hashlib.sha256(body).hexdigest().encode() + b" -->\n":
        raise ValueError(ERROR)
    meta = dict((k, json.loads(v)) for k, v in
                (line.split(": ", 1) for line in body.decode().split("\n---\n", 1)[0].splitlines()[1:]))
    if meta.get("作品标识") != key:
        raise ValueError(ERROR)
    return data, meta


def recent(log):
    # Only preview text written in the quoted comment body, never machine markers.
    matches = list(ROW.finditer(log))[-3:]
    for i,match in reversed(list(enumerate(matches))):
        end = matches[i+1].start() if i+1 < len(matches) else len(log)
        chunk = log[match.end():min(end, match.end()+1500)]
        body = re.search(r"^> (.+)$", chunk, re.M)
        author = re.search(r"^(↳[^\n]*?)?\*\*([^\n]+?)\*\* · ",chunk,re.M)
        if body:
            text = body[1].strip()
            name = ("回复 · " if author[1] else "")+author[2][:28] if author else "评论"
            yield "> **" + name + "**　" + text[:96] + ("…" if len(text)>96 else "") + "\n"


def refresh(directory, total=None, raw=None, pending=None):
    if not safe(directory):
        raise ValueError(ERROR)
    initial = directory / "作品数据.json"
    marker = directory / ".work-id"
    if not regular(initial) or not regular(marker):
        raise ValueError(ERROR)
    source = json.loads(initial.read_text("utf8"))
    if marker.read_text("utf8").strip() != PLATFORMS[source["platform"]] + "—" + source["id"]:
        raise ValueError(ERROR)
    key = identity(source["platform"], source["id"])
    kept = len(source["comments"])
    target = folder(directory, "动态") / "讨论摘要.md"
    before, old = read_view(target, key)
    history = directory / UPDATE
    log = ""
    if history.exists() or not safe(history):
        if not regular(history):
            raise ValueError(ERROR)
        log = history.read_text("utf8")
        if not log.startswith(SIGN+"\n"):
            raise ValueError(ERROR)
    added = len(ROW.findall(log))
    batches = BATCH.findall(log)
    stamp, batch = batches[-1] if batches else ("", "0")
    if type(total) is not int or total<0:
        total = old.get("平台标注",source.get("platformTotal"))
        raw = old.get("同期实采",source.get("collected"))
        pending = old.get("待核对",bool(pending or source.get("limited")))
    if type(raw) is not int or raw<0:
        raw = None
    pending = bool(pending or (total is not None and raw is not None and total!=raw))
    summary = f"首存 {kept} · 后补 {added}" + (" · 待核对" if pending else "")
    props = {"作品标识":key, "讨论概览":summary,"首存保留":kept,"后续补入":added,
             "最近补入":stamp, "平台标注":total,"同期实采":raw,"待核对":pending}
    lines = ["---", *(k+": "+json.dumps(v,ensure_ascii=False) for k,v in props.items()), "---",
             "", "## 动态", "", "**"+summary+"**"]
    if total is not None:
        lines[-1]+=f"　平台标注 {total}" + (f" · 同期实采 {raw}" if raw is not None else "")
    if source["platform"]=="bilibili":
        from danmaku import snapshots
        views = snapshots(directory)
        if views:
            prefix = "作品/"+directory.name+"/弹幕/"
            lines.extend(["", "[["+prefix+views[0].stem+"|逐句阅读弹幕 ↗]]"])
            if len(views)>1:
                lines.extend(["", "> [!info]- 历史弹幕对照"])
                for path in views[1:]:
                    _,seq,cid,_ = path.stem.split("-")
                    lines.append(f"> - [[{prefix}{path.stem}|第 {int(seq)} 版 · CID {cid}]]")
    if added:
        prefix = "作品/"+directory.name+"/"
        lines.extend(["", f"最近补入 {batch} 条 · {stamp}　[[{prefix}讨论更新|查看全部补入记录 ↗]]",
                      "", *recent(log), "", "> [!example]- 展开全部补入记录",
                      f"> ![[{prefix}讨论更新]]"])
    else:
        lines.extend(["", "还没有补入记录。"])
    body = ("\n".join(lines)+"\n\n").encode()
    output = body + b"<!-- bowl-view:1 " + hashlib.sha256(body).hexdigest().encode() + b" -->\n"
    replace_owned(target, before, output)
    return props


def update_view(directory, **counts):
    try:
        refresh(directory, **counts)
        return ""
    except (ValueError, KeyError, TypeError, OSError, UnicodeError):
        return ERROR


def upgrade_file(path, before, after):
    if before == after:
        return
    copies = folder(path.parent, ".bowl-backups")
    name = hashlib.sha256(before).hexdigest()[:16] + ".bak"
    backup = copies / (path.name + "." + name)
    if not backup.exists():
        create(backup, before)
    if not regular(backup) or backup.read_bytes()!=before:
        raise ValueError("原文件备份失败")
    replace_owned(path, before, after)


def upgrade(root):
    """An explicit, repeatable command. Only touch recognizable generated templates."""
    from library_view import HOME, CARD, OLD_CARD, home
    from task_center import db
    done = upgraded = skipped = 0
    with db() as conn:
        conn.execute("BEGIN IMMEDIATE")
        gallery = home(root)
        if not regular(gallery):
            raise ValueError("首页不是普通文件")
        before = gallery.read_bytes()
        if before == OLD_CARD.encode():
            upgrade_file(gallery, before, CARD.encode())
        custom = gallery.read_bytes()!=CARD.encode()
        for info,directory,_ in entries(root):
            try:
                page = card(directory)
                if not page or not regular(page):
                    raise ValueError(ERROR)
                before = page.read_bytes()
                text = before.decode("utf-8-sig")
                prefix = "作品/"+directory.name+"/"
                block = embed(prefix)
                if block not in text:
                    if (text.count("\n## 学习记录\n")!=1 or "[[00 首页.base|‹ 回到首页]]" not in text
                        or "![["+prefix+"我的笔记]]" not in text
                        or ANCHOR in text or "作品标识:" in text or not text.startswith("---\n作品名:")):
                        raise ValueError(ERROR)
                    key = identity(info["platform"], info["id"])
                    text = text.replace("\n---\n", '\n作品标识: "' + key + '"\n---\n',1)
                    text = text.replace("\n## 学习记录\n", "\n"+block+"\n\n## 学习记录\n", 1)
                    refresh(directory)
                    upgrade_file(page,before,text.encode("utf-8-sig" if before.startswith(b"\xef\xbb\xbf") else "utf8"))
                    upgraded+=1
                else:
                    refresh(directory)
                done+=1
            except (ValueError, KeyError, TypeError, OSError):
                skipped+=1
    return dict(ok=True,done=done,upgraded=upgraded,skipped=skipped,custom=custom)
