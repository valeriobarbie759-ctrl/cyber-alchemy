import json
import os
import shutil
import struct
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import patch

import task_center as tc
from work_package import package


class QueueTest(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        mock=patch.object(tc,"DB",self.root/"queue.sqlite")
        mock.start()
        self.addCleanup(mock.stop)
        self.item=dict(id="BV1000000003-P1",platform="bilibili",title="练习",
            url="https://www.bilibili.com/video/BV1000000003?p=1&vd_source=secret",
            subtitle="文案",cookie="secret",rows=[dict(user="A",text="很有帮助")])

    def test_queue(self):
        key=tc.submit(self.item)
        self.assertEqual(tc.submit(self.item),key)
        self.assertTrue(tc.change(tc.submit(dict(self.item,title="取消")),"cancel"))
        with tc.db() as c:
            payload=c.execute("SELECT payload FROM jobs WHERE id=?",(key,)).fetchone()[0]
            self.assertNotIn("secret",payload)
            c.execute("UPDATE jobs SET state='running' WHERE id=?",(key,))
        seen=[]
        def run(item,report):
            report("转写中",43)
            seen.append(tc.snapshot()["jobs"][0]["progress"])
            with tc.worker_lock() as acquired:
                self.assertFalse(acquired)
            return package(item,self.root,report=report)
        tc.drain(run)
        self.assertEqual(seen,[43])
        board=tc.snapshot()
        self.assertEqual(board["active"],0)
        self.assertEqual({j["state"] for j in board["jobs"]},{"done","cancelled"})
        self.assertFalse(any(j["available"] for j in board["jobs"]))
        self.assertNotIn("payload",board["jobs"][0])

    def test_retry(self):
        key=tc.submit(self.item)
        tc.drain(lambda *_:1/0)
        self.assertEqual(tc.snapshot()["jobs"][0]["state"],"failed")
        self.assertTrue(tc.change(key,"retry"))
        tc.drain(lambda i,r:package(i,self.root,report=r))
        self.assertEqual(tc.snapshot()["jobs"][0]["state"],"done")
        self.assertFalse(tc.change(key,"retry"))

    def test_detached(self):
        base=self.root/"host"
        base.mkdir()
        for n in ("danmaku.py","native_host.py","archive_vault.py","library_view.py","work_package.py","discussion_view.py","pulse_store.py","task_center.py"):
            shutil.copy(Path(__file__).with_name(n),base/n)
        (self.root/"都到碗里来资料库").mkdir()
        def native(action):
            data=json.dumps(dict(action=action,item=self.item)).encode()
            raw=subprocess.check_output([sys.executable,"-B",str(base/"native_host.py")],
                 env=dict(os.environ,LOCALAPPDATA=str(self.root)),input=struct.pack("<I",len(data))+data,timeout=10)
            return json.loads(raw[4:])
        self.assertTrue(native("enqueue")["ok"])
        # The submitting host is already gone. Do not start another process to drain jobs.
        target=self.root/"都到碗里来资料库"
        for _ in range(100):
            if list(target.rglob("讨论摘要.md")):
                break
            time.sleep(.1)
        self.assertTrue(list(target.rglob("00*.md")))
        j=native("board")["jobs"][0]
        self.assertEqual(j["state"],"done")
        self.assertEqual(j["result"]["comments"],1)
        self.assertEqual(native("upgradeDiscussion")["done"],1)


if __name__=="__main__":
    unittest.main()
