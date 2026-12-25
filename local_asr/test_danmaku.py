import base64
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zlib

import danmaku as dm
import task_center as tc
from work_package import package


def packet(cid,rows):
    xml = "<i><chatid>"+str(cid)+"</chatid>"+"".join(
        f'<d p="{t},1,25,1,1,0,senderhash,{n},1">{text}</d>' for n,t,text in rows)+"</i>"
    return base64.b64encode(zlib.compress(xml.encode())[2:-4]).decode()


class Danmaku(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root=Path(temp.name)
        self.enterContext(patch.object(tc,"DB",self.root/"jobs.sqlite"))
        self.enterContext(patch.object(tc,"ensure_worker"))
        self.v=dict(platform="bilibili",id="BV1000000001-P2",cid=325919138,title="模拟视频 P2",
            url="https://www.bilibili.com/video/BV1000000001?p=2",subtitle="前 后",
            srt="1\n00:00:00,000 --> 00:00:02,000\n前\n\n2\n00:00:01,500 --> 00:00:03,000\n后",
            rows=[dict(user="A",text="普通评论")])
        self.rows=[(100,"1.6","重叠"),(101,"2.0","相同"),(102,"2.0","相同"),
                   (102,"2.0","相同"),(103,"3.1","空档 &amp; [[测试]]")]
        self.change(self.rows)

    def change(self,rows):
        cid=self.v["cid"]
        self.v["dmPacket"]=dict(id=self.v["id"],cid=cid,bytes=packet(cid,rows))

    def write(self):
        key=tc.dispatch(dict(action="enqueue",item=self.v))["id"]
        with tc.db() as c:
            raw=c.execute("SELECT payload FROM jobs WHERE id=?",(key,)).fetchone()[0]
        self.assertNotIn("senderhash",raw)
        self.assertNotIn("dmPacket",raw)
        tc.drain(lambda i,r:package(i,self.root,report=r))
        job=next(j for j in tc.snapshot()["jobs"] if j["id"]==key)
        self.assertIsNotNone(job["result"],job["detail"])
        return job["result"]

    def test_roundtrip(self):
        result=self.write()
        self.assertEqual((result["dmReceived"],result["dmAdded"],result["dmTotal"]),(4,4,4))
        primary=Path(result["path"])
        directory=primary.parent
        target=dm.snapshots(directory)[0]
        self.assertIn(target.stem,(directory/"动态/讨论摘要.md").read_text("utf8"))
        original=primary.read_bytes()
        self.assertIn("讨论摘要#动态",original.decode())
        md=target.with_suffix(".md").read_text("utf8")
        self.assertIn("重叠时段",md)
        self.assertIn("字幕空档",md)
        self.assertEqual(md.count("相同"),2)
        self.assertNotIn("[[测试]]",md)
        data=json.loads(target.read_bytes())
        self.assertEqual(data["tracks"]["original"][1],[1500,3000,"后"])
        self.assertEqual(data["comments"][0]["atMs"],1600)
        self.assertEqual(data["mediaVersion"],"cid-325919138")
        self.assertTrue(self.write()["duplicate"])
        self.assertEqual(len(dm.snapshots(directory)),1)
        self.change([(105,"3.2","新增")])
        self.assertEqual(self.write()["dmTotal"],5)
        self.assertEqual(primary.read_bytes(),original)
        self.assertEqual(len(dm.snapshots(directory)),2)
        self.v["cid"]=123456
        self.change([(105,"3.2","另一剪辑")])
        self.assertEqual(self.write()["dmTotal"],1)
        self.assertEqual(len(dm.snapshots(directory)),3)
        self.assertEqual(len(list(directory.glob("00 作品*.md"))),1)

    def test_restrictions_and_formats(self):
        self.v["dmPacket"]["bytes"]=packet(287639008,self.rows)
        result=self.write()
        self.assertIn("其他 CID",result["warnings"][0])
        self.assertFalse(dm.snapshots(Path(result["path"]).parent))
        self.assertTrue((Path(result["path"]).parent/"评论区.md").exists())
        for bad in [b"<html/>",b"<i/>",b"not xml",b'<!DOCTYPE i><i/>',b'{"code":-412}']:
            self.v["dmPacket"]["bytes"]=base64.b64encode(bad).decode()
            self.assertIn(dm.prepare(self.v)["warning"],[dm.BAD,dm.BLOCK])
        self.change([(1,"1.000","有用"),(2,"bad","格式异常")])
        out=dm.prepare(self.v)
        self.assertEqual(len(out["comments"]),1)
        self.assertIn("跳过",out["warning"])
        self.assertIsNone(dm.prepare(dict(self.v,platform="douyin")))

    def test_no_srt_and_recovery(self):
        self.v["srt"]="bad"
        result=self.write()
        self.assertIn("字幕时间",result["warnings"][0])
        path=dm.snapshots(Path(result["path"]).parent)[0]
        self.assertIn("按播放时间",path.with_suffix(".md").read_text("utf8"))
        path.write_text("用户改动",encoding="utf8")
        self.assertIn("未保存","".join(self.write()["warnings"]))
        self.assertEqual(path.read_text("utf8"),"用户改动")
