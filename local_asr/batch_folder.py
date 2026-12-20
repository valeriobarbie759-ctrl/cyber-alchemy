# -*- coding: utf-8 -*-
"""
批量转写本地文件夹内的所有 MP3 / M4A / WAV / MP4 / FLV / MKV 音频或视频
- 直接复用已下载的 SenseVoice-Small INT8 模型（无需 API Key、不占显卡）
- 自动跳过已有同名 .txt 的文件，支持断点续转
"""

import sys
import tempfile
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import server  # noqa: E402

MEDIA_EXTS = {".mp3", ".m4a", ".wav", ".aac", ".ogg", ".flac", ".mp4", ".mov", ".mkv", ".flv", ".webm"}


def main():
    folder = Path(sys.argv[1]).expanduser() if len(sys.argv) > 1 else None
    if not folder or not folder.is_dir():
        raw = input("请把要批量转写的文件夹拖到这里，然后按回车: ").strip().strip('"').strip("'")
        folder = Path(raw)
    if not folder.is_dir():
        print(f"找不到文件夹: {folder}")
        return

    files = sorted([p for p in folder.iterdir() if p.is_file() and p.suffix.lower() in MEDIA_EXTS])
    if not files:
        print(f"文件夹里没有找到音频或视频文件: {folder}")
        return

    print(f"共找到 {len(files)} 个文件，开始批量转写（自动跳过已有 .txt）...")
    t_all = time.time()
    ok = 0
    skipped = 0
    failed = 0

    for i, src in enumerate(files, 1):
        out_txt = src.with_suffix(".txt")
        if out_txt.exists() and out_txt.stat().st_size > 0:
            print(f"[{i}/{len(files)}] 跳过（已存在）: {src.name}")
            skipped += 1
            continue
        t0 = time.time()
        print(f"\n[{i}/{len(files)}] 正在转写: {src.name}")
        try:
            with tempfile.TemporaryDirectory() as tmp:
                wav_path = Path(tmp) / "audio_16k.wav"
                server.convert_to_wav16k(src, wav_path)
                res = server.transcribe_wav(wav_path)
                out_txt.write_text(res["text"], encoding="utf-8")
            print(f"  完成 -> {out_txt.name}（耗时 {time.time() - t0:.1f}s）")
            ok += 1
        except Exception as e:
            print(f"  失败: {e}")
            failed += 1

    print(f"\n全部完成！成功 {ok}，跳过 {skipped}，失败 {failed}，总耗时 {time.time() - t_all:.1f}s")


if __name__ == "__main__":
    main()
