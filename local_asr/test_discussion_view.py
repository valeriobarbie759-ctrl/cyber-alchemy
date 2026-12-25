import json
import re
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from discussion_view import embed, read_view
from library_view import HOME, OLD_CARD, CARD
from pulse_store import handle
from work_package import package


class DiscussionViewTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.enterContext(patch("task_center.DB", self.root/"test.sqlite"))
        self.item = dict(platform="bilibili",id="BV1234567890-P1",title="同标题",subtitle="正文",
                         url="https://www.bilibili.com/video/BV1234567890?p=1",
                         rows=[],collect=True,siteTotal=0,raw=0)
        self.page = Path(package(self.item, self.root)["path"])
        self.view = self.page.parent/"动态"/"讨论摘要.md"
        self.key = "work:bilibili:BV1234567890-P1"

    def append(self, rows, **kw):
        return handle(dict(action="watchAppend",key="B站—BV1234567890-P1",rows=rows,**kw),self.root)

    def test_empty_then_increment(self):
        self.assertIn("作品标识: "+json.dumps(self.key),self.page.read_text("utf8"))
        self.assertIn("动态/讨论摘要#动态",self.page.read_text("utf8"))
        self.assertNotIn("讨论更新",self.view.read_text("utf8"))
        self.assertIn("formula.统计", CARD)
        self.assertIn("properties.讨论概览",CARD)
        original=self.page.read_bytes()
        rows=[dict(user="乙",text=f"样本{i}") for i in range(5)]
        result=self.append(rows,platformTotal=8,raw=6,pending=True)
        self.assertFalse(result["viewWarning"])
        data,props=read_view(self.view,self.key)
        self.assertEqual((props["后续补入"],props["首存保留"],props["平台标注"],props["同期实采"]),(5,0,8,6))
        self.assertTrue(props["待核对"])
        self.assertTrue(props["最近补入"])
        self.assertIn("样本4",data.decode())
        self.assertNotIn("样本1",data.decode())
        self.assertIn(result["note"][:-3],data.decode())
        self.assertEqual(self.append(rows)["added"],0)
        self.assertEqual(self.view.read_bytes(),data)
        self.append(rows,platformTotal=6,raw=6,pending=False)
        self.assertFalse(read_view(self.view,self.key)[1]["待核对"])
        self.assertEqual(original,self.page.read_bytes())

    def test_sibling_parts(self):
        other=dict(self.item,id="BV1234567890-P2",url=self.item["url"][:-1]+"2",rows=[dict(user="甲",text="初始")],raw=1)
        p2=Path(package(other,self.root)["path"])
        view=p2.parent/"动态"/"讨论摘要.md"
        before=view.read_bytes()
        self.append([dict(user="甲",text="独立补入")])
        self.assertEqual(before,view.read_bytes())
        self.assertNotIn("独立补入",before.decode())
        self.assertIn("首存 1",before.decode())

    def test_manual_view(self):
        self.view.write_text("用户自建",encoding="utf8")
        r=self.append([dict(user="甲",text="已有回复")])
        self.assertEqual(r["added"],1)
        self.assertTrue(r["viewWarning"])
        self.assertEqual(self.view.read_text("utf8"),"用户自建")
        self.assertIn("已有回复",(self.root/r["note"]).read_text("utf8"))
        self.assertEqual(handle({"action":"upgradeDiscussion"},self.root)["skipped"],1)

    def test_upgrade(self):
        self.append([dict(user="甲",text="过去的补入")])
        self.view.unlink()
        (self.root/HOME).write_bytes(OLD_CARD.encode())
        legacy=self.page.read_text("utf8").replace(embed("作品/"+self.page.parent.name+"/")+"\n\n","")
        legacy=re.sub("^作品标识: .+\n","",legacy,flags=re.M)+"\n[[保留手写双链]]\n"
        self.page.write_bytes(legacy.encode())
        msg=dict(action="upgradeDiscussion")
        result=handle(msg,self.root)
        self.assertEqual((result["done"],result["upgraded"],result["skipped"]),(1,1,0))
        self.assertTrue(any(p.read_bytes()==legacy.encode() for p in (self.page.parent/".bowl-backups").glob("*.bak")))
        self.assertIn("过去的补入",self.view.read_text("utf8"))
        self.assertIn("保留手写双链",self.page.read_text("utf8"))
        self.assertEqual((self.root/HOME).read_bytes(),CARD.encode())
        before=self.page.read_bytes()
        self.assertEqual(handle(msg,self.root)["upgraded"],0)
        self.assertEqual(before,self.page.read_bytes())
        (self.root/HOME).write_bytes(b"custom")
        self.assertTrue(handle(msg,self.root)["custom"])
        self.assertEqual((self.root/HOME).read_bytes(),b"custom")
