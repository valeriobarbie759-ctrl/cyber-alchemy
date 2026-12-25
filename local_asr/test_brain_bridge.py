"""Exercise the optional sibling reader via its public CLI with fictional files only."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

from work_package import package
from pulse_store import handle

READER = Path(__file__).resolve().parents[2]/"外置大脑"/"brain.py"


def example(base):
    root=base/"联动演示库"
    root.mkdir()
    pages=[]
    for part in (1,2):
        source="https://www.bilibili.com/video/BV1234567890?p="+str(part)
        item=dict(platform="bilibili",id="BV1234567890-P"+str(part),title="深蹲练习记录 · 示例 P"+str(part),
                  url=source,subtitle="准备动作。" if part==1 else "把同一次训练的正面和侧面录像放在一起。",
                  author="演示作者",date="2026-01-01",collect=True,raw=1,siteTotal=1,
                  rows=[dict(user="演示观众",text="我会标记每一组的时间。")])
        pages.append(Path(package(item,root)["path"]))
    with patch("task_center.DB",base/"example.sqlite"):
        update=handle(dict(action="watchAppend",key="B站—BV1234567890-P2",raw=2,platformTotal=2,
                      rows=[dict(user="另一位观众",text="对照前先找出蓝色鞋带那一组。")]),root)
        assert update["added"]==1 and not update["viewWarning"]
    notes=pages[-1].parent/"我的笔记.md"
    notes.write_text("# 我的笔记\n\n## 我的想法\n\n下次要把机位也记下来。\n\n## 相关作品\n\n[["+
                     pages[0].relative_to(root).with_suffix("").as_posix()+"|第一部分]]\n\n## AI 对话\n\n练习复盘 · 示例\n",encoding="utf8")
    chat=base/"示例对话.json"
    chat.write_text(json.dumps(dict(schema_version="1.0",platform="chatgpt",conversation_id="demo-training",
        title="练习复盘 · 示例",capture={"completeness":"complete"},attachments={"entities":[],"occurrences":[]},
        messages=[dict(message_id="q1",role="user",content=[dict(type="text",text=source+" 上次对照的是哪一段？")]),
                  dict(message_id="a1",role="assistant",content=[dict(type="text",text="先看第二次训练的侧面录像。")])]),
        ensure_ascii=False,indent=2),encoding="utf8")
    return root,chat


@unittest.skipUnless(READER.is_file(),"未安装独立的外置大脑原型")
class ReaderTest(unittest.TestCase):
    def test_cross_reference(self):
        with tempfile.TemporaryDirectory() as directory:
            root,chat=example(Path(directory))
            def query(*args):
                command=[sys.executable,"-B",str(READER),"--vault",str(root),"--chat",str(chat),*args]
                result=json.loads(subprocess.check_output(command,timeout=15))
                self.assertFalse(result["warnings"])
                return result["items"]
            p1,p2=["work:bilibili:BV1234567890-P"+str(i) for i in (1,2)]
            session="chat:chatgpt:demo-training"
            self.assertEqual(len(query("list")),3)
            self.assertEqual(query("related",p1),[])
            self.assertEqual(query("related",p2)[0]["node"]["id"],session)
            linked=query("related",session)[0]
            self.assertEqual(linked["node"]["id"],p2)
            self.assertEqual(linked["edge"]["message_id"],"q1")
            self.assertTrue(linked["node"]["obsidian"].startswith("obsidian://open?"))
            for q,kind in [("蓝色鞋带","讨论更新"),("机位","我的笔记"),("侧面录像。","AI 回复")]:
                hit=query("search",q)[0]
                self.assertEqual(hit["match"]["kind"],kind)
                self.assertEqual(hit["node"]["id"],session if kind=="AI 回复" else p2)
