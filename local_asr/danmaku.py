"""Current Bilibili danmaku pool. The network request stays in the extension."""
import base64
import hashlib
import json
import re
import zlib
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from xml.etree import ElementTree as ET

from archive_vault import create, folder, markdown
from pulse_store import safe

LIMIT = 12 * 1024 * 1024
SNAP = re.compile(r"对照-(\d{6})-(\d+)-([0-9a-f]{16})\.json")
BAD = "弹幕格式变化或数据损坏，请核对接口"
BLOCK = "弹幕访问受限，本批已停止请求弹幕"


def unpack(data):
    if not data or len(data) > 4*1024*1024:
        raise ValueError()
    if not data.lstrip(b"\xef\xbb\xbf \r\n\t").startswith((b"<", b"{")):
        for mode in (-15, 15, 31):
            try:
                inflator = zlib.decompressobj(mode)
                raw = inflator.decompress(data, LIMIT+1)
                if inflator.eof and not inflator.unused_data and len(raw) <= LIMIT:
                    data = raw
                    break
            except zlib.error:
                pass
        else:
            raise ValueError()
    text = data.decode("utf-8-sig").strip()
    if text.startswith("{"):
        if str(json.loads(text).get("code")) in {"-352","-403","-412","-509","-101"}:
            raise PermissionError()
        raise ValueError()
    if "<!" in text.upper() or "\0" in text:
        raise ValueError()
    return ET.fromstring(text)


def prepare(item):
    """Only normalized public fields go to disk. Discard the XML and sender hash."""
    if item.get("platform") != "bilibili":
        return None
    if item.get("dmWarning"):
        return {"warning": str(item["dmWarning"])[:140]}
    if "dmPacket" not in item:
        return None
    try:
        packet = item["dmPacket"]
        cid = packet["cid"]
        if (type(cid) is not int or cid <= 0 or packet["id"] != item["id"] or
                not re.fullmatch(r"BV[A-Za-z0-9]{10}-P[1-9]\d*", item["id"]) or
                item.get("cid") not in (None, 0, cid)):
            return {"warning":"弹幕分 P 不一致，已隔离"}
        root = unpack(base64.b64decode(packet["bytes"], validate=True))
        if root.tag != "i" or len(root.findall("chatid")) != 1:
            return {"warning": BAD}
        if root.findtext("chatid").strip() != str(cid):
            return {"warning":"弹幕返回了其他 CID，未混入当前分 P"}
        comments = {}
        skipped = 0
        for d in root.findall("d"):
            p = d.get("p","").split(",")
            text = d.text or ""
            if (len(p)<8 or not re.fullmatch(r"[1-9]\d{0,24}",p[7]) or
                    not re.fullmatch(r"\d{1,7}(?:\.\d{1,12})?",p[0]) or not text.strip() or len(d)):
                skipped += 1
                continue
            at = int((Decimal(p[0])*1000).to_integral_value(rounding=ROUND_HALF_UP))
            if not 0 <= at < 3600000000:
                skipped += 1
                continue
            row = dict(id=p[7], atMs=at, text=text)
            if comments.setdefault(p[7],row) != row:
                skipped += 1
        warning = f"弹幕字段异常或编号冲突，跳过 {skipped} 条" if skipped else ""
        if not comments:
            return {"warning": BAD if skipped else "本次未读到可见弹幕，未覆盖旧记录"}
        return dict(cid=cid, comments=list(comments.values()), warning=warning)
    except PermissionError:
        return {"warning":BLOCK}
    except (TypeError, ValueError, KeyError, AttributeError, InvalidOperation, ET.ParseError, RecursionError):
        return {"warning":BAD}


def millis(s):
    match = re.fullmatch(r"(?:(\d{1,3}):)?([0-5]\d):([0-5]\d)[,.](\d{1,3})",s.strip())
    if not match:
        raise ValueError()
    h,m,sec,ms = match.groups()
    return ((int(h or 0)*60+int(m))*60+int(sec))*1000+int(ms.ljust(3,"0"))


def parse_srt(srt):
    cues = []
    for block in re.split(r"\n[ \t]*\n+",srt.lstrip("\ufeff").replace("\r\n","\n").strip()):
        lines = block.splitlines()
        if lines and lines[0].strip().isdigit():
            lines.pop(0)
        if len(lines)<2:
            raise ValueError()
        start,end = map(millis,lines[0].split("-->"))
        text = "\n".join(lines[1:]).strip()
        if not text or start >= end or end >= 3600000000:
            raise ValueError()
        cues.append([start,end,text])
    return cues


def clock(t):
    return (f"{t//3600000:02d}:" if t>=3600000 else "")+f"{t//60000%60:02d}:{t//1000%60:02d}.{t%1000:03d}"


def plain(s):
    return markdown(" ".join(str(s).split())).replace("|",r"\|").replace("$",r"\$").replace("#",r"\#")


def render(data, back):
    cues = data["tracks"].get("original",[])
    rows = [[start, f"第 {i} 句　"+plain(text), []] for i,(start,end,text) in enumerate(cues,1)]
    order = sorted(range(len(cues)),key=lambda i:cues[i][0])
    active, pos, last = [], 0, None
    for row in data["comments"]:
        t = row["atMs"]
        while pos<len(order) and cues[order[pos]][0]<=t:
            active.append(order[pos])
            pos+=1
        active = [i for i in active if t<cues[i][1]]
        if len(active)==1:
            rows[active[0]][2].append(row)
            last=None
        else:
            group=(pos,tuple(active))
            if group!=last or len(rows[-1][2])>=100:
                label="按播放时间查看" if not cues else "字幕空档"
                if active:
                    label="重叠时段 · 候选 "+"、".join(f"第 {i+1} 句" for i in active)
                rows.append([t,label,[]])
                last=group
            rows[-1][2].append(row)
    lines = [f"# {plain(data['title'])} · 弹幕对照","",f"[[{back}|‹ 返回作品]]　{data['workId']} · {data['mediaVersion']}",
             "",f"累计保留 {len(data['comments'])} 条 · 可见快照，不代表全部历史弹幕。",
             "","> 按播放位置对照，不推断弹幕在回应哪句话。用离线阅读页打开同名 JSON 可搜索和添加批注。",""]
    for at,label,events in sorted(rows,key=lambda r:r[0]):
        lines += [f"**{clock(at)}**　{label}",""]
        if events:
            sign = "-" if cues else "+"
            lines.append(f"> [!quote]{sign} {len(events)} 条弹幕")
            for e in events:
                lines.extend([">",f"> {clock(e['atMs'])}　{plain(e['text'])}"])
            lines.append("")
    return "\n".join(lines).encode()


def snapshots(directory):
    sub = directory/"弹幕"
    if not safe(sub) or not sub.is_dir():
        return []
    return sorted([p for p in sub.glob("对照-*.json") if SNAP.fullmatch(p.name) and safe(p) and p.is_file()
                   and safe(p.with_suffix(".md")) and p.with_suffix(".md").is_file()],reverse=True)


def store(item, directory, primary, warnings):
    dm = item["danmaku"]
    cid = dm["cid"]
    work = "work:bilibili:"+item["id"]
    version = f"cid-{cid}"
    sub = folder(directory,"弹幕")
    files = snapshots(directory)
    latest = next((p for p in files if SNAP.fullmatch(p.name)[2]==str(cid)),None)
    previous = {}
    if latest:
        raw = latest.read_bytes()
        if hashlib.sha256(raw).hexdigest()[:16]!=SNAP.fullmatch(latest.name)[3]:
            raise ValueError()
        previous=json.loads(raw)
        if (previous["workId"],previous["mediaVersion"])!=(work,version):
            raise ValueError()
    merged = {e["id"]:e for e in previous.get("comments",[])}
    added = -len(merged)
    for e in dm["comments"]:
        if merged.setdefault(e["id"],e)!=e:
            raise ValueError()
    added += len(merged)
    tracks = previous.get("tracks",{})
    if item.get("srt"):
        try:
            tracks = {"original":parse_srt(item["srt"])}
        except ValueError:
            warnings.append("字幕时间格式异常，保留已有时间轴或按播放位置列出弹幕")
    data = dict(workId=work,mediaVersion=version,title=item.get("title") or item["id"],tracks=tracks,
                comments=sorted(merged.values(),key=lambda e:(e["atMs"],e["id"])),notes=[])
    blob = json.dumps(data,ensure_ascii=False,separators=(",",":")).encode()
    if len(blob)>32*1024**2:
        raise ValueError()
    digest = hashlib.sha256(blob).hexdigest()[:16]
    new = not latest or SNAP.fullmatch(latest.name)[3]!=digest
    if new:
        seq = int(SNAP.fullmatch(files[0].name)[1])+1 if files else 1
        if seq>999999:
            raise ValueError()
        latest = sub/f"对照-{seq:06d}-{cid}-{digest}.json"
        page = render(data,"作品/"+directory.name+"/"+primary.stem)
        create(latest,blob)
        try:
            create(latest.with_suffix(".md"),page)
        except Exception:
            latest.unlink(missing_ok=True)
            raise
    return dict(new=new,added=added,received=len(dm["comments"]),total=len(merged),page=latest.with_suffix(".md"))
