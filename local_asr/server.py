# -*- coding: utf-8 -*-
"""
都到碗里来 本地极速转写服务 (SenseVoice-Small INT8 + sherpa-onnx)
- 支持 B站 / 抖音 / 小红书 多平台 Referer/Origin 下载音频流
- 实时打印每一步进度并同步写入 server.log
"""

import json
import os
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.request
import wave
from datetime import datetime
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path

import numpy as np
import requests
import sherpa_onnx

try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

HOST = "127.0.0.1"
PORT = 18765
BASE_DIR = Path(__file__).resolve().parent
MODEL_DIR = BASE_DIR / "models" / "sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17"
MODEL_URL = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17.tar.bz2"
LOG_FILE = BASE_DIR / "server.log"
CPU_THREADS = max(2, min(8, (os.cpu_count() or 4) // 2))
CHUNK_SECONDS = 25

PLATFORM_HEADERS = {
    "bilibili": ("https://www.bilibili.com/", "https://www.bilibili.com"),
    "douyin": ("https://www.douyin.com/", "https://www.douyin.com"),
    "xiaohongshu": ("https://www.xiaohongshu.com/", "https://www.xiaohongshu.com"),
}

RECOGNIZER = None


def log(msg: str):
    ts = datetime.now().strftime("%H:%M:%S")
    line = f"[{ts}] {msg}"
    try:
        print(line, flush=True)
    except Exception:
        pass
    try:
        with open(LOG_FILE, "a", encoding="utf-8") as f:
            f.write(line + "\n")
    except Exception:
        pass


def ensure_model():
    model_file = MODEL_DIR / "model.int8.onnx"
    tokens_file = MODEL_DIR / "tokens.txt"
    if model_file.exists() and tokens_file.exists():
        return model_file, tokens_file

    MODEL_DIR.parent.mkdir(parents=True, exist_ok=True)
    archive_path = MODEL_DIR.parent / "sense-voice.tar.bz2"
    log("首次运行：正在下载 SenseVoice-Small (INT8) 模型到本机服务目录...")

    def _progress(block_num, block_size, total_size):
        if total_size > 0:
            pct = min(100, block_num * block_size * 100 / total_size)
            print(f"\r下载进度: {pct:5.1f}%", end="", flush=True)

    urllib.request.urlretrieve(MODEL_URL, archive_path, reporthook=_progress)
    print("", flush=True)
    log("下载完成，正在解压...")
    with tarfile.open(archive_path, "r:bz2") as tar:
        tar.extractall(path=MODEL_DIR.parent)
    archive_path.unlink(missing_ok=True)
    log("模型准备完成！")
    return model_file, tokens_file


def get_recognizer():
    global RECOGNIZER
    if RECOGNIZER is None:
        model_file, tokens_file = ensure_model()
        log(f"正在加载 SenseVoice-Small 模型（CPU 线程: {CPU_THREADS}）...")
        t0 = time.time()
        RECOGNIZER = sherpa_onnx.OfflineRecognizer.from_sense_voice(
            model=str(model_file),
            tokens=str(tokens_file),
            num_threads=CPU_THREADS,
            use_itn=True,
            language="auto",
            debug=False,
        )
        log(f"模型加载完成（耗时 {time.time() - t0:.1f}s），服务已就绪！")
    return RECOGNIZER


def format_srt_time(sec: float) -> str:
    sec = max(0.0, sec)
    h = int(sec // 3600)
    m = int((sec % 3600) // 60)
    s = int(sec % 60)
    ms = int(round((sec - int(sec)) * 1000))
    if ms >= 1000:
        ms = 0
        s += 1
    return f"{h:02d}:{m:02d}:{s:02d},{ms:03d}"


def download_audio(urls, cookie: str, dest_path: Path, platform: str = "bilibili"):
    referer, origin = PLATFORM_HEADERS.get(platform, PLATFORM_HEADERS["bilibili"])
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
        "Referer": referer,
        "Origin": origin,
    }
    if cookie:
        headers["Cookie"] = cookie

    last_err = None
    for i, url in enumerate(urls, 1):
        if not url:
            continue
        try:
            log(f"  [1/3] 正在下载媒体流（{platform}，第 {i}/{len(urls)} 个地址）...")
            with requests.get(url, headers=headers, stream=True, timeout=60) as r:
                r.raise_for_status()
                total = int(r.headers.get("Content-Length", 0))
                got = 0
                with open(dest_path, "wb") as f:
                    for chunk in r.iter_content(chunk_size=1024 * 256):
                        if chunk:
                            f.write(chunk)
                            got += len(chunk)
                log(f"  [1/3] 媒体下载完成：{got / 1024 / 1024:.2f} MB" + (f" / {total / 1024 / 1024:.2f} MB" if total else ""))
            return
        except Exception as e:
            last_err = e
            log(f"  第 {i} 个地址失败：{e}")
    raise RuntimeError(f"下载媒体流失败: {last_err}")


def convert_to_wav16k(src: Path, dst: Path):
    log("  [2/3] 正在用 ffmpeg 转为 16kHz 单声道 WAV...")
    cmd = ["ffmpeg", "-y", "-i", str(src), "-vn", "-ac", "1", "-ar", "16000", "-f", "wav", str(dst)]
    proc = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, creationflags=getattr(subprocess,"CREATE_NO_WINDOW",0))
    if proc.returncode != 0:
        err = proc.stderr.decode("utf-8", errors="ignore")[-250:]
        raise RuntimeError(f"ffmpeg 转码失败: {err}")
    log(f"  [2/3] 转码完成：{dst.stat().st_size / 1024 / 1024:.2f} MB")


def transcribe_wav(wav_path: Path, report=None):
    recognizer = get_recognizer()
    with wave.open(str(wav_path), "rb") as wf:
        sample_rate = wf.getframerate()
        raw = wf.readframes(wf.getnframes())
    samples = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32768.0
    total_sec = len(samples) / sample_rate

    chunk_size = CHUNK_SECONDS * sample_rate
    total_chunks = max(1, (len(samples) + chunk_size - 1) // chunk_size)
    log(f"  [3/3] 开始转写：时长 {total_sec:.1f}s，共 {total_chunks} 段...")

    chunks = []
    full_lines = []
    idx = 0
    for seg_i, start in enumerate(range(0, len(samples), chunk_size), 1):
        end = min(len(samples), start + chunk_size)
        seg = samples[start:end]
        if len(seg) < sample_rate // 4:
            if report:
                report(seg_i,total_chunks,end/sample_rate,total_sec)
            continue
        stream = recognizer.create_stream()
        stream.accept_waveform(sample_rate, seg)
        recognizer.decode_stream(stream)
        if report:
            report(seg_i,total_chunks,end/sample_rate,total_sec)
        text = stream.result.text.strip()
        if seg_i == 1 or seg_i == total_chunks or seg_i % 4 == 0:
            log(f"    进度: {seg_i}/{total_chunks} 段")
        if not text:
            continue
        t_from = start / sample_rate
        t_to = end / sample_rate
        idx += 1
        chunks.append({"index": idx, "from": t_from, "to": t_to, "timestamp": [t_from, t_to], "text": text})
        full_lines.append(text)

    srt_blocks = [f"{c['index']}\n{format_srt_time(c['from'])} --> {format_srt_time(c['to'])}\n{c['text']}" for c in chunks]
    return {
        "success": True,
        "text": "\n".join(full_lines),
        "srtContent": "\n\n".join(srt_blocks),
        "chunks": chunks,
        "language": "zh",
        "languageName": "中文",
        "duration": total_sec,
    }


class Handler(BaseHTTPRequestHandler):
    def _send_json(self, code: int, payload: dict):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self._send_json(200, {"ok": True})

    def do_GET(self):
        if self.path == "/health":
            self._send_json(200, {"ok": True, "model": "sense-voice-small-int8", "threads": CPU_THREADS, "streamProgress": True})
        else:
            self._send_json(404, {"ok": False, "message": "not found"})

    def do_POST(self):
        if self.path != "/transcribe":
            self._send_json(404, {"success": False, "message": "not found"})
            return

        length = int(self.headers.get("Content-Length", 0))
        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception as e:
            self._send_json(400, {"success": False, "message": f"请求参数无效: {e}"})
            return

        audio_url = payload.get("audioUrl", "")
        audio_urls = list(payload.get("audioUrls") or [])
        if audio_url and audio_url not in audio_urls:
            audio_urls.insert(0, audio_url)
        cookie = payload.get("cookie", "")
        bvid = payload.get("bvid", "video")
        platform = str(payload.get("platform") or "bilibili").lower()

        if not audio_urls:
            self._send_json(400, {"success": False, "message": "缺少媒体 URL"})
            return

        streaming = payload.get("streamProgress") is True
        if streaming:
            self.send_response(200)
            self.send_header("Content-Type","application/x-ndjson; charset=utf-8")
            self.send_header("Access-Control-Allow-Origin","*")
            self.send_header("Connection","close")
            self.end_headers()

        def emit(obj):
            self.wfile.write((json.dumps(obj,ensure_ascii=False)+"\n").encode())
            self.wfile.flush()

        def report(done,total,seconds,duration):
            emit(dict(step="asr",done=done,total=total,seconds=seconds,duration=duration))

        t0 = time.time()
        log(f"收到转写请求: [{platform}] {bvid}")
        try:
            with tempfile.TemporaryDirectory() as tmp:
                tmp_dir = Path(tmp)
                media_path = tmp_dir / "media.bin"
                wav_path = tmp_dir / "audio_16k.wav"
                if streaming:
                    emit(dict(step="download"))
                download_audio(audio_urls, cookie, media_path, platform=platform)
                if streaming:
                    emit(dict(step="convert"))
                convert_to_wav16k(media_path, wav_path)
                result = transcribe_wav(wav_path,report if streaming else None)
                log(f"转写完成: [{platform}] {bvid}（共 {len(result['chunks'])} 段，总耗时 {time.time() - t0:.1f}s）")
                emit(result) if streaming else self._send_json(200, result)
        except Exception as e:
            log(f"转写失败: [{platform}] {bvid} -> {e}")
            error = {"success": False, "message": str(e)}
            if streaming:
                emit(error)
            else:
                self._send_json(500, error)

    def log_message(self, format, *args):
        pass


def main():
    log("========================================")
    log("  都到碗里来 本地 SenseVoice-Small 转写服务")
    log(f"  支持平台: B站 / 抖音 / 小红书")
    log(f"  地址: http://{HOST}:{PORT}")
    log(f"  CPU 线程: {CPU_THREADS}（不占显卡显存）")
    log(f"  日志: {LOG_FILE}")
    log("========================================")
    get_recognizer()
    server = HTTPServer((HOST, PORT), Handler)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        log("服务已停止。")


if __name__ == "__main__":
    main()

