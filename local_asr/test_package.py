import base64
import json
import tempfile
import unittest
import shutil
import subprocess
from pathlib import Path
from unittest.mock import patch
from work_package import package, store_video, export_file


class PackageTest(unittest.TestCase):
    def setUp(self):
        temp=tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root=Path(temp.name)/"测试库"
        self.root.mkdir()
        self.enterContext(patch("task_center.DB",Path(temp.name)/"test.sqlite"))
        self.item=dict(platform="bilibili",title="健身 / 入门",author="运动",
                       url="https://www.bilibili.com/video/BV1000000003?p=1&vd_source=secret",
                       id="BV1000000003-P1",subtitle="先热身",srt="00:00:00,000 --> 00:00:01,000\n先热身",
                       rows=[dict(user="A",text="主评"),dict(user="B",text="楼中楼",isReply=True)],
                       saveVideo=False,description="学习",cover="mock")
        self.write=lambda:package(self.item,self.root,fetch=lambda *_:(b"test","jpg"))

    def test_linked_notes(self):
        result=self.write()
        note=Path(result["path"])
        text=note.read_text("utf8")
        self.assertIn("先热身",text)
        self.assertIn("![[作品/"+note.parent.name+"/评论区]]",text)
        self.assertNotIn("BV",note.parent.name)
        self.assertIn("封面:",text)
        gallery=(self.root/"00 首页.base").read_text("utf8")
        self.assertEqual(gallery.count("imageFit: contain"),4)
        self.assertEqual(gallery.count("imageAspectRatio: 0.5625"),4)
        self.assertIn("type: table",gallery)
        self.assertNotIn("secret",text)
        data=json.loads((note.parent/"作品数据.json").read_text("utf8"))
        self.assertNotIn("secret",data["source"])
        self.assertEqual(data["comments"][1]["text"],"楼中楼")
        self.assertEqual(result["pictures"],1)
        self.assertIn("楼中楼",(note.parent/"评论区.md").read_text("utf8"))
        self.assertTrue((note.parent/"时间轴.srt").exists())
        private=note.parent/"我的笔记.md"
        private.write_text("自己写的",encoding="utf8")
        self.assertTrue(self.write()["duplicate"])
        note.write_text("我的改动",encoding="utf8")
        self.assertNotEqual(self.write()["path"],str(note))
        self.assertEqual(note.read_text("utf8"),"我的改动")
        self.assertEqual(private.read_text("utf8"),"自己写的")
        self.assertFalse((self.root.parent/"都到碗里来媒体库").exists())
        self.item.update(saveVideo=True,media={},incomplete=True)
        self.assertEqual(len(self.write()["warnings"]),2)

    def test_collection_counts(self):
        self.item.update(collect=True,siteTotal=3,raw=3)
        result=self.write()
        self.assertFalse(result["warnings"])
        self.assertEqual(result["counts"],"平台 3 · 采集 3 · 保留 2")
        page=Path(result["path"])
        for p in (page,page.parent/"评论区.md"):
            self.assertIn(result["counts"],p.read_text("utf8"))
        data=json.loads((page.parent/"作品数据.json").read_text("utf8"))
        self.assertEqual((data["platformTotal"],data["collected"],len(data["comments"])),(3,3,2))
        for raw,label in [(4,"多 1"),(2,"少 1")]:
            self.item.update(raw=raw,incomplete=True)
            self.assertIn(label,self.write()["warnings"][0])
        self.item.update(incomplete=False,limited=True)
        self.assertEqual(self.write()["warnings"],["评论已达采集上限"])
        self.item.update(rows=[],raw=0,limited=False)
        empty=self.write()
        self.assertIn("采集 0 · 保留 0",empty["counts"])
        self.assertIn("平台 3 · 采集 3 · 保留 2",page.read_text("utf8"))
        self.assertIn("本次未取得可归档评论",empty["warnings"])

    def test_incremental_discussion_and_reuploads(self):
        self.item["rows"][0]["siteId"]="101"
        initial=self.write()
        page=Path(initial["path"])
        page.write_text(page.read_text("utf8")+"\n[[自己做的双链]]",encoding="utf8")
        before={f:f.read_bytes() for f in page.parent.iterdir() if f.is_file()}
        self.item.update(rows=[dict(siteId="102",user="A",text="主评"),dict(user="B",text="楼中楼",isReply=True)])
        added=self.write()
        self.assertEqual(added["added"],1)
        self.assertEqual(Path(added["path"]).name,"讨论更新.md")
        self.assertEqual(self.write()["added"],0)
        self.item.update(rows=[dict(user="A",text="主评")],subtitle="",srt="",incomplete=True)
        self.assertEqual(self.write()["added"],0)
        self.assertTrue(all(f.read_bytes()==data for f,data in before.items()))
        self.item.update(subtitle="新版本的文案",title="重命名")
        revision=Path(self.write()["path"])
        self.assertIn("返回原作品",revision.read_text("utf8"))
        self.assertTrue(self.write()["duplicate"])
        def cards():
            return [p for p in self.root.rglob("*.md") if p.read_text("utf8").startswith("---\n作品名:")]
        self.assertEqual(cards(),[page])
        self.item.update(id="BV1234567890-P1",url="https://www.bilibili.com/video/BV1234567890")
        repost=Path(self.write()["path"])
        self.assertNotEqual(repost.parent,page.parent)
        self.assertEqual(len(cards()),2)
        self.assertFalse((repost.parent/"讨论更新.md").exists())

    def test_filtered_parent_never_attaches_to_previous_floor(self):
        self.item["rows"].append(dict(user="C",text="仍然有价值",isReply=True,
                                     rootMissing=True,rootLabel="原主评已过滤",threadRef="id:102"))
        page=Path(self.write()["path"])
        text=(page.parent/"评论区.md").read_text("utf8")
        self.assertIn("1 条回复",text)
        self.assertNotIn("2 条回复",text)
        self.assertIn("原主评已过滤",text.split("---")[-1])
        self.assertIn("仍然有价值",text.split("---")[-1])
        self.assertTrue(self.write()["duplicate"])

    def test_cards_and_emojis(self):
        calls=[]
        def fake(src,platform):
            calls.append(src)
            return b"image","png"
        item=dict(self.item,cover=None,rows=[dict(user="小明",likes=5,text="看[笑哭]这里",emojiMap={"笑哭":"https://i0.hdslb.com/e.png"}),dict(user="A",isReply=True,text="好")])
        a=package(item,self.root,fetch=fake)
        with self.assertRaises(ValueError):
            package(dict(item,id="BV1000000003-P2"),self.root,fetch=fake)
        b=package(dict(item,id="BV1000000003-P2",url="https://www.bilibili.com/video/BV1000000003?p=2"),self.root,fetch=fake)
        self.assertNotEqual(Path(a["path"]).parent,Path(b["path"]).parent)
        self.assertEqual(len(calls),1)
        body=(Path(a["path"]).parent/"评论区.md").read_text("utf8")
        self.assertIn("👍 5",body)
        self.assertIn("看![[作品/表情素材/",body)
        self.assertIn("22]]这里",body)
        self.assertIn("[!quote]- 💬 1 条回复",body)

    def test_media(self):
        if not shutil.which("ffmpeg") or not shutil.which("ffprobe"):
            self.skipTest("requires ffmpeg")
        def generate(urls,platform,path):
            sample="color=s=64x64:r=10" if urls==["video"] else "sine=frequency=440"
            subprocess.run(["ffmpeg","-nostdin","-v","error","-f","lavfi","-i",sample,"-t","1",str(path)],check=True)
        def writer(spec,platform,target):
            store_video(spec,platform,target,fetch=generate)
        self.item.update(saveVideo=True,cover=None,media=dict(duration=1,video=["video"],audio=["audio"]))
        result=package(self.item,self.root,video_writer=writer)
        self.assertTrue(result["video"],result)
        self.assertFalse(list(self.root.rglob("*.mp4")))
        media=next(self.root.parent.rglob("*.mp4"))
        self.assertIn(media.as_uri(),Path(result["path"]).read_text("utf8"))
        self.item["media"]["duration"]=10
        with self.assertRaises(ValueError):
            writer(self.item["media"],"bilibili",media.parent/"bad.mp4")

    def test_download(self):
        msg=dict(filename="B站字幕/评论区/作品.txt",data=base64.b64encode("测试".encode()).decode())
        self.assertEqual(Path(export_file(msg,self.root)["path"]).read_text("utf8"),"测试")
        self.assertEqual(Path(export_file(msg,self.root)["path"]).name,"作品 (1).txt")
        for bad in ("../a.txt","C:/bad.txt","a.js","bad\\x.txt","CON.txt"):
            with self.assertRaises(ValueError):
                export_file(dict(msg,filename=bad),self.root)


if __name__=="__main__":
    unittest.main()
