"""Read archived work metadata. Only write to a separate append-only discussion note."""
import datetime as dt
import hashlib
import json
import re
from archive_vault import VAULT, PLATFORMS, markdown

UPDATE = "讨论更新.md"
SIGN = "<!-- bowl-pulse:1 -->"


def safe(path):
    return not path.is_symlink() and not path.is_junction() and path.resolve() == path.absolute()


def entries(root, wanted=None):
    works = root / "作品"
    if not safe(works) or not works.is_dir():
        return
    for folder in works.iterdir():
        marker = folder / ".work-id"
        if not safe(folder) or not safe(marker) or not marker.is_file():
            continue
        key = marker.read_text("utf8").strip()
        if wanted and key != wanted:
            continue
        sources = [f for f in folder.glob("作品数据*.json")
                   if re.fullmatch(r"作品数据( \(\d+\))?\.json", f.name) and safe(f) and f.is_file()]
        for f in sorted(sources, key=lambda p:p.stat().st_mtime_ns, reverse=True):
            try:
                data = json.loads(f.read_text("utf8"))
                platform, ident = data["platform"], data["id"]
                if key != PLATFORMS[platform]+"—"+ident or not re.fullmatch(r"[\w-]{1,80}", ident):
                    continue
                total = data.get("platformTotal")
                title = str(data["title"])[:125]
                update = folder / UPDATE
                note = update.relative_to(root).as_posix() if safe(update) and update.is_file() else None
                yield dict(key=key, platform=platform, id=ident, title=title,
                           baseline=total if type(total) is int and total>=0 else None,
                           archived=int(f.stat().st_mtime*1000), note=note), folder, sources
                break
            except (ValueError, TypeError, KeyError, OSError):
                continue


def fingerprint(row):
    # Historical archives have neither stable IDs nor reliable absolute times.
    values = [row.get("user"), row.get("text"), bool(row.get("isReply")), row.get("replyTo")]
    raw = json.dumps([str(v or "").strip() for v in values],ensure_ascii=False)
    return hashlib.sha256(raw.encode()).hexdigest()


def card(folder):
    # Keep handwritten pages and the original gallery link intact.
    pages=[f for f in folder.glob("00 作品*.md") if safe(f) and f.is_file()]
    for f in sorted(pages, key=lambda f:f.stat().st_ctime_ns):
        with f.open(encoding="utf-8-sig") as source:
            meta=source.read(8192).split("\n---",1)[0]
            if meta.startswith("---\n") and re.search(r"^作品名:",meta,re.M):
                return f
    return None


def scoped_fingerprint(row):
    digest=fingerprint(row)
    thread=row.get("threadRef")
    if row.get("isReply") and thread:
        return hashlib.sha256(("thread:"+str(thread)+"|"+digest).encode()).hexdigest()
    return digest


def comment_code(row):
    site=str(row.get("siteId") or "")
    if re.fullmatch(r"[a-zA-Z0-9_-]{1,100}",site):
        return hashlib.sha256(("site:"+site+"|"+fingerprint(row)).encode()).hexdigest()
    return scoped_fingerprint(row)


def append(root, msg):
    key = msg["key"]
    [(info, folder, sources)] = list(entries(root,key))
    target = folder / UPDATE
    if not safe(target) or (target.exists() and (not target.is_file() or target.stat().st_nlink!=1)):
        raise ValueError("unsafe destination")
    previous = target.read_text("utf8") if target.exists() else ""
    if target.exists() and not previous.startswith(SIGN+"\n"):
        raise ValueError("note belongs to user")
    seen = set(re.findall(r"^<!-- row:([0-9a-f]{64}) -->$",previous,re.M))
    aliases=set(re.findall(r"^<!-- fallback:([0-9a-f]{64}) -->$",previous,re.M))
    for f in sources:
        source=json.loads(f.read_text("utf8"))
        if source["id"]!=info["id"] or source["platform"]!=info["platform"]:
            raise ValueError("work mismatch")
        seen.update(comment_code(c) for c in source["comments"])
        aliases.update(scoped_fingerprint(c) for c in source["comments"])
    rows=msg["rows"]
    if not isinstance(rows,list) or len(rows)>10000:
        raise ValueError("invalid rows")
    chunks=[]
    for row in rows:
        code=comment_code(row)
        fallback=scoped_fingerprint(row)
        legacy=fingerprint(row)
        if (code in seen or fallback in seen or legacy in seen or
                (not row.get("siteId") and (fallback in aliases or legacy in aliases)) or
                not str(row.get("text") or "").strip()):
            continue
        seen.add(code)
        aliases.add(fallback)
        author=markdown(row.get("user") or "匿名").replace("\n"," ")
        content=markdown(row["text"]).replace("\n","\n> ")
        prefix="↳ " if row.get("isReply") else ""
        if row.get("isReply") and row.get("rootLabel"):
            prefix+="（"+markdown(row["rootLabel"]).replace("\n"," ")+"） "
        stamp=markdown(row.get("time")).replace("\n"," ")
        chunks.append(f"<!-- row:{code} -->\n<!-- fallback:{fallback} -->\n{prefix}**{author}** · {stamp}\n\n> {content}\n")
    if chunks:
        header=""
        if not previous:
            page=card(folder)
            if not page:
                raise ValueError("missing primary page")
            link=page.relative_to(root).with_suffix("").as_posix()
            header=SIGN+"\n# 讨论更新\n\n[["+link+"|返回作品]]\n\n已有归档之外首次读到的文字，可能包含以前未展开的回复。\n"
        stamp=dt.datetime.now().strftime("%Y-%m-%d %H:%M")
        block=header+f"\n## {stamp} · 补入 {len(chunks)} 条\n\n"+"\n".join(chunks)+"\n"
        with target.open("a" if previous else "x",encoding="utf8",newline="\n") as fh:
            fh.write(block)
    from discussion_view import update_view
    warning=update_view(folder,total=msg.get("platformTotal"),raw=msg.get("raw"),pending=msg.get("pending"))
    return dict(ok=True,added=len(chunks),viewWarning=warning,note=target.relative_to(root).as_posix() if target.exists() else None)


def handle(msg,root=VAULT):
    if msg["action"]=="upgradeDiscussion":
        from discussion_view import upgrade
        return upgrade(root)
    if msg["action"]=="watchLibrary":
        return dict(ok=True,vault=root.name,works=[i for i,_,_ in entries(root)])
    if msg["action"]!="watchAppend" or not msg.get("key"):
        raise ValueError("unknown request")
    return locked_append(root,msg)


def locked_append(root,msg):
    from task_center import db
    # Serialize updates from Chrome and Edge.
    with db() as connection:
        connection.execute("BEGIN IMMEDIATE")
        return append(root,msg)
