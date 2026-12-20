import json
import struct
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
import archive_vault as av


class VaultTest(unittest.TestCase):
    def test_bili_parts(self):
        bv = "BV1000000001"
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for p in (1, 2):
                item = dict(platform="bilibili", title="同名", author="测试", id=f"{bv}-P{p}",
                            url=f"https://www.bilibili.com/video/{bv}?p={p}",
                            subtitle=f"字幕{p}", rows=[dict(user="A", text=f"回复{p}")])
                main = Path(av.archive(item,root)["path"])
                body = main.read_text("utf-8")
                self.assertIn(item["url"],body)
                self.assertIn(item["subtitle"],body)
                self.assertNotIn(f"字幕{3-p}",body)
                reply = (root/"评论区"/(main.stem+"—评论.md")).read_text("utf-8")
                self.assertIn(f"回复{p}",reply)
                self.assertNotIn(f"回复{3-p}",reply)
            self.assertEqual(len(list((root/"视频字幕").glob("*.md"))),2)

    def test_snapshot(self):
        item = dict(platform="bilibili",title="测试/视频:标题",author="测试",id="BV123-P1",
                    url="https://www.bilibili.com/video/BV123?p=1&token=hidden",
                    subtitle="中文\n字幕",description="简介",
                    rows=[dict(user="A",text="主评",images=["good","bad"]),dict(user="B",isReply=True,text="回复")])
        def fetch(link, platform):
            if link=="bad":
                raise ValueError()
            return b"abc","jpg"
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp)
            out=av.archive(item,root,fetch)
            main=Path(out["path"])
            note=main.read_text("utf-8")
            self.assertEqual(out["failed"],1)
            self.assertNotIn("hidden",note)
            self.assertIn("[!quote]-",note)
            self.assertIn("[[评论区/"+main.stem+"—评论|",note)
            comments=next((root/"评论区").glob("*.md")).read_text("utf-8")
            self.assertIn("[[视频字幕/"+main.stem+"|",comments)
            self.assertIn("![[附件图片/",comments)
            self.assertTrue(av.archive(item,root,fetch)["duplicate"])
            main.write_text("手工编辑",encoding="utf-8")
            self.assertNotEqual(av.archive(item,root,fetch)["path"],out["path"])
            self.assertEqual(main.read_text("utf-8"),"手工编辑")
            item.update(platform="xiaohongshu",id="XHS",url="https://www.xiaohongshu.com/explore/123?xsec_token=secret",contentType="image",photos=["good"])
            out=av.archive(item,root,fetch)
            self.assertEqual(Path(out["path"]).parent.name,"图文笔记")
            self.assertNotIn("secret",Path(out["path"]).read_text("utf-8"))
            self.assertEqual(len(list((root/"附件图片").iterdir())),1)

    def test_protocol(self):
        msg=json.dumps({"action":"archive","item":{"platform":"invalid"}}).encode()
        raw=subprocess.check_output([sys.executable,str(Path(__file__).with_name("native_host.py"))],input=struct.pack("<I",len(msg))+msg)
        self.assertEqual(struct.unpack("<I",raw[:4])[0],len(raw)-4)
        self.assertFalse(json.loads(raw[4:])["ok"])


if __name__=="__main__":
    unittest.main()
