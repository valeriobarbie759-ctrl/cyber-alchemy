from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from pulse_store import append, handle
from work_package import package


class PulseTest(unittest.TestCase):
    def setUp(self):
        tmp=tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root=Path(tmp.name)
        row={"user":"甲","text":"原评论"}
        item=dict(platform="bilibili",id="BV1234567890-P1",title="测试",url="https://www.bilibili.com/video/BV1234567890",
                  rows=[row],subtitle="原文",collect=True,raw=1,siteTotal=2)
        self.page=Path(package(item,self.root)["path"])
        self.msg=dict(key="B站—BV1234567890-P1",rows=[dict(row,likes=5),{"user":"乙","text":"新回复","isReply":True}])

    def test_add_once(self):
        work=handle(dict(action="watchLibrary"),self.root)["works"][0]
        self.assertEqual(work["baseline"],2)
        original={p:p.read_bytes() for p in self.page.parent.iterdir() if p.is_file()}
        with patch("task_center.DB",self.root/"test.sqlite"):
            result=handle(dict(self.msg,action="watchAppend"),self.root)
        self.assertEqual(result["added"],1)
        self.assertEqual(append(self.root,self.msg)["added"],0)
        note=(self.root/result["note"]).read_text("utf8")
        self.assertIn("新回复",note)
        self.assertNotIn("原评论",note)
        self.assertNotIn("作品名:",note)
        self.assertEqual([p for p,b in original.items() if p.read_bytes()!=b],[])

    def test_identical_replies_on_different_floors(self):
        row=dict(user="甲",isReply=True,text="有道理")
        self.msg["rows"]=[dict(row,threadRef="id:101",rootLabel="主楼甲"),
                          dict(row,threadRef="id:102",rootLabel="原主评已过滤",rootMissing=True)]
        result=append(self.root,self.msg)
        self.assertEqual(result["added"],2)
        self.assertEqual(append(self.root,self.msg)["added"],0)
        log=(self.root/result["note"]).read_text("utf8")
        self.assertIn("主楼甲",log)
        self.assertIn("原主评已过滤",log)
        self.assertEqual(log.count("有道理"),2)

    def test_incremental_three_platforms(self):
        cases=[
            ("bilibili", "BV1234567890-P2", "https://www.bilibili.com/video/BV1234567890?p=2"),
            ("douyin", "douyin_123456789", "https://www.douyin.com/jingxuan?modal_id=123456789"),
            ("xiaohongshu", "xiaohongshu_0123456789abcdef", "https://www.xiaohongshu.com/explore/0123456789abcdef?xsec_token=mock"),
        ]
        with patch("task_center.DB", self.root/"case.sqlite"):
            for platform,ident,url in cases:
                with self.subTest(platform=platform):
                    row=dict(user="甲",text="存档主评",time="刚刚")
                    if platform!="douyin":
                        row["siteId"]="111"
                    item=dict(platform=platform,id=ident,url=url,title="同标题",subtitle="原字幕",
                              collect=True,siteTotal=1,raw=1,rows=[row])
                    page=Path(package(item,self.root)["path"])
                    (page.parent/"我的笔记.md").write_text("手写笔记",encoding="utf8")
                    before={p:p.read_bytes() for p in page.parent.iterdir() if p.is_file()}
                    self.assertTrue(all(b"xsec_token" not in blob for blob in before.values()))
                    library=handle(dict(action="watchLibrary"),self.root)
                    work,=[w for w in library["works"] if w["id"]==ident]
                    def sync(rows):
                        return handle(dict(action="watchAppend",key=work["key"],rows=rows),self.root)
                    reply=dict(user="乙",text="楼内新回复",isReply=True,threadRef="楼一",rootLabel="甲")
                    fresh=dict(user="丙",text=platform+"后续主评")
                    update=sync([dict(row,likes=7,time="1天前"),reply])
                    self.assertEqual(update["added"],1)
                    log=self.root/update["note"]
                    self.assertEqual(sync([reply])["added"],0)
                    self.assertEqual(package(dict(item,rows=[fresh,reply],raw=2,siteTotal=2),self.root)["added"],1)
                    self.assertEqual(sync([fresh,reply,row])["added"],0)
                    self.assertEqual(sync([])["added"],0)
                    data=log.read_text("utf8")
                    self.assertEqual(data.count("楼内新回复"),1)
                    self.assertEqual(data.count(fresh["text"]),1)
                    self.assertNotIn("存档主评",data)
                    self.assertTrue(all(p.read_bytes()==blob for p,blob in before.items()))
                    self.assertEqual(len(list(page.parent.glob("00 作品*.md"))),1)
        self.assertEqual(len(handle(dict(action="watchLibrary"),self.root)["works"]),4)

    def test_protect_notes(self):
        f=self.page.parent/"讨论更新.md"
        f.write_text("用户笔记",encoding="utf8")
        with self.assertRaises(ValueError):
            append(self.root,self.msg)
        with self.assertRaises(ValueError):
            append(self.root,dict(self.msg,key="../../test"))
        self.assertEqual(f.read_text("utf8"),"用户笔记")
