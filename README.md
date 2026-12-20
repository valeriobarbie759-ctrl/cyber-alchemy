# 赛博炼丹 · 都到碗里来

> 收集好料「都到碗里来」，本地整理「炼丹」，真正融会贯通还是得自己「服丹」。

「都到碗里来」是「赛博炼丹」工作流中的浏览器采集插件：从 B 站、抖音、小红书收集字幕、图文与评论，配合本地 SenseVoice 转写并归档到 Obsidian，帮你完成学习前的备料阶段。

## 配套清单与资源占用

| 组件 | 是否必需 | 说明与大概体积 |
| --- | --- | --- |
| Chrome / Edge 浏览器扩展 | **必需** | 约 1 MB；仅有扩展也可采集网页字幕、评论并导出文件 |
| `uv` | 本机转写需要 | Python 环境管理器（几十 MB），安装脚本可自动安装 |
| `ffmpeg` | 本机转写需要 | 音频提取工具（约 100–200 MB），安装脚本可尝试通过 `winget` 安装 |
| Python 3.13 + 依赖 | 本机转写需要 | `sherpa-onnx`、`numpy`、`requests`（约 300–500 MB，由 `uv` 隔离安装在 `.venv`） |
| SenseVoice-Small (INT8) 模型 | 本机转写需要 | 约 230 MB（运行期从 `k2-fsa/sherpa-onnx` 官方 Releases 按需下载） |
| Obsidian | 可选 | 用于打开归档后的资料库并“服丹”写笔记 |

- **磁盘总计**：仅用扩展约 **1 MB**；完整本机转写约 **0.8–1.5 GB**。
- **内存建议**：8 GB 及以上（本地转写时峰值约 **0.5–1.5 GB**）。

## 一键安装（Windows · 推荐）

在 PowerShell 中粘贴下面一行命令并回车，会自动下载 `v3.0.0` 完整包、检查并补齐 `uv` / `ffmpeg` / Python 3.13 依赖 / SenseVoice 模型：

```powershell
irm https://raw.githubusercontent.com/valeriobarbie759-ctrl/cyber-alchemy/main/install.ps1 | iex
```

> 浏览器安全规则不允许静默安装未上架的本地扩展，所以脚本最后会打开扩展目录，引导你点一下「加载已解压的扩展程序」，复制 32 位 ID 完成绑定即可。

### 或者直接复制给 AI Agent 帮你装

```text
请帮我在 Windows 上安装开源项目 https://github.com/valeriobarbie759-ctrl/cyber-alchemy （v3.0.0）：
1. 下载或运行 install.ps1（默认安装到 %USERPROFILE%\CyberAlchemy）；
2. 检查 uv、ffmpeg、Python 3.13 .venv（sherpa-onnx / numpy / requests）和 SenseVoice-Small 模型是否齐全，缺的自动补齐；
3. 提醒我手动在 Chrome/Edge「加载已解压的扩展程序」选择「浏览器扩展」目录，拿到 32 位 ID 后帮我运行本机服务的 register_host.ps1。
```

## 手动选择文件

- 日常使用完整发布包。解压到固定位置，只将「浏览器扩展」加载到 Chrome 或 Edge。
- 仅扩展包解压后，直接选择能看到 manifest.json 的目录。仅有扩展时，可用网页采集和文件导出。Obsidian 和本机自动启动依赖额外安装的本机服务。
- 开发源码包用于继续开发。它提供清单模板和测试，不直接加载进浏览器。

## 首次安装

1. 打开浏览器的扩展管理页，开启开发者模式，选择「加载已解压的扩展程序」。选择浏览器扩展目录。记下扩展卡片上的 32 位 ID。
2. 如需本地转写，在 Windows 安装 uv 和 ffmpeg，确认命令行能找到它们。在本机服务目录运行 start_asr.bat。首次运行需要联网安装 Python 3.13 环境、依赖和 SenseVoice 模型。模型和环境不随压缩包发布。此服务使用本机 18765 端口，同一时间只需运行一份。
3. 初始化完环境后，在本机服务中运行「注册自动启动.bat」，输入本浏览器的扩展 ID。不同浏览器 ID 不同时分别注册。此步骤为当前 Windows 用户注册 com.doudaowanli.local，并在本机服务旁创建「都到碗里来资料库」。注册后不要移动目录。如果位置或 ID 改变，请重新注册。
4. 在侧栏「接口与识别诊断」检查归档连接。在 Obsidian 中打开上述资料库。旧安装的原生主机和旧库不自动迁移。请勿将含有个人数据的整个安装目录上传到云盘。

## 使用

- 从当前页添加视频、分 P、主页、收藏、合集、历史或搜索结果。搜索读取当前加载的视频，B 站普通历史每次读取 30 条，继续点添加可翻页。清空当前面板会重置历史读取位置。
- 先获取现成字幕，需要时再转写。测试页可比较同一分 P 的音轨转写与播放器字幕。相似度只表示两份文字的一致程度。
- 评论页可拖图钉定位。自动加载先加载主楼，再展开和翻页。「查漏补缺」核对已经读取的楼层，可定位、单独补抓或一次补抓所有待查楼层。B 站优先读取网页标注的条数和页码，抖音和小红书主要检查仍可展开的回复。未加载的主楼、已删除或受限的内容无法保证找回。原始计数包含纯 @，导出和归档过滤纯 @。
- 导出设置可展开调整。勾选归档前自动采集评论后，批量归档会尝试刷新就绪作品的评论。保存字幕、简介、正文、评论和选定图片，不保存视频本体。关闭面板或重新加载扩展前请保存未导出的数据。

## 开发与发布

在开发源码包根目录使用 Node.js 24 运行 node build.cjs。构建会生成图标、转换 TypeScript、运行前端回归测试，并将结果写入工作区同级的「都到碗里来-发布」和「都到碗里来-上传包」。版本来自 src/manifest.template.json，每次发布需递增。安装好依赖后用 Python 3.13 运行 local_asr/test_archive.py 检查临时库写入。构建仅收录列出的文件，不含模型、运行日志、浏览器数据、实际注册信息或笔记。

## 第三方依赖与许可

- 本项目内置 `src/jszip.min.js`（JSZip v3.10.1，MIT / GPLv3 双许可），详见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
- 本地转写服务依赖 `sherpa-onnx`、`numpy`、`requests`（见 `local_asr/requirements.txt`），以及用户自备的 `uv` 与 `ffmpeg`。
- SenseVoice-Small 模型在首次运行 `start_asr.bat` 时从 `k2-fsa/sherpa-onnx` Releases 按需下载，不包含在本源码包中。
- 本项目采用 [MIT License](LICENSE) 开源。
