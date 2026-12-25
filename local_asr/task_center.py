"""Per-user local queue. This module does not listen on a network port."""
import json
import os
import sqlite3
import subprocess
import sys
import tempfile
import time
import uuid
from contextlib import contextmanager
from pathlib import Path

BASE = Path(__file__).resolve().parent
HOME = Path(os.environ.get("LOCALAPPDATA", Path.home())) / "DouDaoWanLi" / "tasks"
DB = HOME / "queue.sqlite"
ACTIVE = ("queued", "running")


@contextmanager
def db():
    DB.parent.mkdir(exist_ok=True, parents=True)
    conn = sqlite3.connect(DB, timeout=10)
    try:
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA secure_delete=ON")
        conn.execute("""CREATE TABLE IF NOT EXISTS jobs (
            id TEXT PRIMARY KEY, title TEXT, platform TEXT, state TEXT, detail TEXT,
            progress INTEGER, created REAL, touched REAL, payload TEXT, result TEXT)""")
        with conn:
            yield conn
    finally:
        conn.close()


def submit(item, dm=None):
    from archive_vault import PLATFORMS, source_url
    platform = item["platform"]
    name = PLATFORMS[platform]
    # Do not persist browser cookies or extraneous browser state.
    allowed = "platform id url title author date contentType cover description photos subtitle srt transcriptSource rows raw siteTotal limited incomplete collect media saveVideo transcribe".split()
    clean = {k:item[k] for k in allowed if k in item}
    if dm:
        clean["danmaku"]=dm
    if clean.get("media"):
        clean["media"] = {k:clean["media"].get(k) for k in ("duration","audio","video")}
    clean["url"]=source_url(item["url"],platform)
    payload = json.dumps(clean,ensure_ascii=False)
    now = time.time()
    key = uuid.uuid4().hex
    with db() as c:
        c.execute("BEGIN IMMEDIATE")
        prior = c.execute("SELECT id FROM jobs WHERE state IN ('queued','running') AND payload=?", (payload,)).fetchone()
        if prior:
            return prior["id"]
        c.execute("INSERT INTO jobs VALUES(?,?,?,?,?,?,?,?,?,?)",
                  (key,str(item.get("title") or item["id"])[:150],name,"queued","等待电脑处理",None,now,now,payload,None))
    return key


def snapshot():
    with db() as c:
        now = time.time()
        c.execute("UPDATE jobs SET payload=NULL WHERE state='failed' AND payload IS NOT NULL AND touched<?",(now-86400,))
        c.execute("DELETE FROM jobs WHERE state NOT IN ('queued','running') AND touched<?",(now-30*86400,))
        rows = c.execute("""SELECT id,title,platform,state,detail,progress,created,touched,
                          payload IS NOT NULL AS available,result FROM jobs
                          ORDER BY CASE state WHEN 'running' THEN 0 WHEN 'queued' THEN 1 ELSE 2 END,
                          CASE WHEN state='queued' THEN created ELSE -touched END LIMIT 60""").fetchall()
        active = c.execute("SELECT count(*) FROM jobs WHERE state IN ('queued','running')").fetchone()[0]
    jobs = []
    for row in rows:
        j = dict(row)
        j["result"] = json.loads(j["result"]) if j["result"] else None
        result=j["result"]
        if result and result.get("relative") and not Path(result["path"]).is_file():
            from archive_vault import VAULT
            parts=result["relative"].split("/")
            if len(parts)==3 and parts[0]=="作品" and (VAULT/"作品").is_dir():
                for marker in (VAULT/"作品").glob("*/.work-id"):
                    if marker.read_text("utf8")==parts[1] and (marker.parent/parts[2]).is_file():
                        result.update(relative="作品/"+marker.parent.name+"/"+parts[2],path=str(marker.parent/parts[2]))
                        break
        jobs.append(j)
    return dict(ok=True,active=active,jobs=jobs)


def change(key,action):
    with db() as c:
        if action=="cancel":
            cur=c.execute("UPDATE jobs SET state='cancelled',detail='已取消',payload=NULL,touched=? WHERE id=? AND state='queued'",(time.time(),key))
        elif action=="retry":
            cur=c.execute("""UPDATE jobs SET state='queued',detail='等待重试',progress=NULL,touched=?
                WHERE id=? AND state='failed' AND payload IS NOT NULL AND touched>?""",(time.time(),key,time.time()-86400))
        else:
            return False
        return bool(cur.rowcount)


@contextmanager
def worker_lock():
    DB.parent.mkdir(exist_ok=True,parents=True)
    with (DB.parent/"worker.lock").open("a+b") as f:
        f.seek(0)
        try:
            if os.name=="nt":
                import msvcrt
                msvcrt.locking(f.fileno(),msvcrt.LK_NBLCK,1)
            else:
                import fcntl
                fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB)
        except OSError:
            yield False
            return
        yield True


def launch(desktop=False):
    exe = BASE/".venv"/"Scripts"/"pythonw.exe"
    script = BASE/("desktop.py" if desktop else "task_center.py")
    flags = 0
    if os.name=="nt":
        flags = subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.DETACHED_PROCESS
    opts=dict(cwd=BASE,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,close_fds=True)
    cmd=[str(exe if exe.is_file() else sys.executable),str(script)]
    try:
        subprocess.Popen(cmd,creationflags=flags | getattr(subprocess,"CREATE_BREAKAWAY_FROM_JOB",0),**opts)
    except PermissionError:
        subprocess.Popen(cmd,creationflags=flags,**opts)


def ensure_worker():
    with worker_lock() as free:
        if not free:
            return
    launch()


def transcribe(item,report):
    import server
    from work_package import fetch_stream
    spec=item.get("media") or {}
    urls=spec.get("audio") or spec.get("video")
    if not urls:
        raise ValueError("无音源")
    with tempfile.TemporaryDirectory() as tmp:
        media=Path(tmp)/"audio.mp4"
        wav=Path(tmp)/"audio.wav"
        report("下载音轨")
        fetch_stream(urls,item["platform"],media)
        report("转换音频")
        server.convert_to_wav16k(media,wav)
        def update(done,total,seconds,duration):
            def clock(n):
                return f"{int(n)//60}:{int(n)%60:02d}"
            report(f"转写 {clock(seconds)} / {clock(duration)} · {done}/{total} 段",round(100*seconds/duration))
        report("加载本机识别模型")
        result=server.transcribe_wav(wav,update)
        expected=float(spec.get("duration") or 0)
        if not result.get("text") or (expected and abs(result["duration"]-expected)>3):
            raise ValueError("音频不符或无语音")
        item.update(subtitle=result["text"],srt=result["srtContent"],transcriptSource="SenseVoice")


def process(item,report):
    from work_package import package
    if item.get("transcribe") and not item.get("subtitle"):
        try:
            transcribe(item,report)
        except Exception:
            item["transcriptWarning"]="本机转写未完成，请从原页面重新采集音轨"
    return package(item,report=report)


def drain(run=process):
    with worker_lock() as free:
        if not free:
            return
        with db() as c:
            c.execute("UPDATE jobs SET state='queued',progress=NULL,detail='已恢复，等待重新处理' WHERE state='running'")
        while True:
            with db() as c:
                c.execute("BEGIN IMMEDIATE")
                row=c.execute("SELECT id,payload FROM jobs WHERE state='queued' ORDER BY created LIMIT 1").fetchone()
                if not row:
                    return
                key=row["id"]
                c.execute("UPDATE jobs SET state='running',detail='本机已接手',touched=? WHERE id=?",(time.time(),key))
            def report(text,pct=None):
                with db() as c:
                    c.execute("UPDATE jobs SET detail=?,progress=?,touched=? WHERE id=?",(text,pct,time.time(),key))
            try:
                result=run(json.loads(row["payload"]),report)
                issues=list(result.get("warnings",[]))
                if result["failed"]:
                    issues.append(f"{result['failed']} 张图片未保存")
                state="partial" if issues else "done"
                detail=("已存在" if result["duplicate"] else "已归档")+f" · 评论 {result['comments']} · 图片 {result['pictures']}"
                if result.get("counts"):
                    detail=("已存在" if result["duplicate"] else "已归档")+" · "+result["counts"]+f" · 图片 {result['pictures']}"
                if "added" in result:
                    detail=("增量更新" if result["added"] else "已有作品")+" · 补入 "+str(result["added"])+" 条 · "+(result["counts"] or "原资料保留")
                if "dmTotal" in result:
                    detail+=f" · 弹幕实收 {result['dmReceived']} / 新增 {result['dmAdded']} / 累计 {result['dmTotal']}"
                if result["video"]:
                    detail+=" · 含视频"
                if issues:
                    detail+=" · "+" · ".join(issues)
                with db() as c:
                    c.execute("""UPDATE jobs SET state=?,detail=?,progress=NULL,payload=NULL,result=?,touched=? WHERE id=?""",
                              (state,detail,json.dumps(result,ensure_ascii=False),time.time(),key))
            except Exception as exc:
                with db() as c:
                    c.execute("UPDATE jobs SET state='failed',detail=?,progress=NULL,touched=? WHERE id=?",
                              ("归档失败，请检查本机资料库与磁盘权限（"+type(exc).__name__+"）",time.time(),key))


def open_home():
    from archive_vault import VAULT
    from library_view import home
    from urllib.parse import quote
    target=home(VAULT)
    os.startfile("obsidian://open?vault="+quote(VAULT.name,safe="")+"&file="+quote(target.name,safe=""))


def dispatch(msg):
    action=msg["action"]
    if action=="enqueue":
        from danmaku import prepare, BAD, BLOCK
        dm=prepare(msg["item"])
        key=submit(msg["item"],dm)
        ensure_worker()
        warning=dm.get("warning","") if dm else ""
        return dict(ok=True,id=key,dmHandled=True,dmWarning=warning,dmPause=warning in (BAD,BLOCK))
    if action=="home":
        open_home()
        return dict(ok=True)
    if action=="desktop":
        launch(True)
        return dict(ok=True)
    if action in ("retry","cancel") and not change(msg["id"],action):
        return dict(ok=False,error="任务状态已改变，请刷新看板")
    state=snapshot()
    if state["active"]:
        ensure_worker()
    return state


if __name__=="__main__":
    drain()
