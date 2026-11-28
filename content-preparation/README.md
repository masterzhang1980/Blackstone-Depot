# 第001期内容交接 / Episode 001 handoff

> **2026-11-28 选曲更新：** 当前依据为 [18 首歌单](../../音频制作/第001期-开场试剪/第一期歌单-当前版.md)，第 9 首已用 Cocteau Twins《Serpentskirt (Remastered 2006)》替换 Tracy Chapman《Give Me One Reason》。下方及现有 JSON 清单仍是此前 14 首制作记录，尚未重新编排，不代表当前选曲；已有试听文件保持原样。

**已交付 45 秒 Satie＋Noir 内部开场试听；正式 14 首整期仍未完成。** 萨蒂第一首；删除后面的第二首 Bob Dylan《Knockin' on Heaven's Door》，保留《Blowin' in the Wind》。主持暗地 / Noir，正常朋友男声、有情绪、非播音腔。

[内部试听 MP3](renders/satie-noir-opening-internal-v1/episode-001-satie-noir-INTERNAL-AUDITION.mp3) · [PCM24 WAV](renders/satie-noir-opening-internal-v1/episode-001-satie-noir-INTERNAL-AUDITION.wav) · [输入、输出哈希与测量](renders/satie-noir-opening-internal-v1/render-manifest.json)

试听使用用户已授权的既有 Noir 实际录音，以及按要求下载、有本地 CC BY 4.0 来源记录的 Kevin MacLeod 萨蒂录音。钢琴 1.5 秒淡入，3 秒处接完整干声；口播时音乐额外降低 11 dB，提前 0.6 秒平滑压低、结束后 1.8 秒恢复；最后 4 秒淡出。两种输出均为 **45.000 秒、-20.15 LUFS、-2.97 dBTP**，完整解码通过。源文件未修改；没有合成或克隆声音。尚未完成主观听审，不把技术测量称为听审通过。

这是非正式样本，可供父任务本地／原生播放测试；不能注册为正式 14 首节目。未上传、发布或改动 App／后端。正式字段仍是 `stage_ready=false`、`stage_file=null`；试听路径另列于 [programme-handoff.json](programme-handoff.json)。

## 实际线上观察

据本聊天转达的父任务验证，**2026-11-28** `blkstone.net/api/content` 返回 HTTP 200、内容数组为空，后端版本为 `20261128-native1`；尚未观察到正式已发布内容。本内容任务未独立联网复核。不据空数组推断应用离线或登录状态。

## 本地制作流水线

[脚本](tools/assemble_programme.py)默认 dry-run，检查文件存在、SHA-256、现有来源文档哈希、完整解码／响度、cue 越界和音乐／口播交叠配置。已删除额外的录音、逐 cue 或渲染批准凭据门禁；本地草稿按既有用户授权推进。公开发布权利与最终听审状态独立记录，不作为本地试剪审批。

[运行说明](ASSEMBLY.md) · [整期清单](assembly-manifest.json) · [试听清单](opening-audition-manifest.json) · [18 项流水线检查](reports/pipeline-tests.log)

## 仍缺的 13 首完整录音

以下为当前确认曲序中的实际缺口；建议文件名只是收件约定，**文件尚不存在**，保留原始文件名也可以。提供后填入清单真实路径和哈希即可；实际演奏／专辑版本及公开发布依据另行记录。

- 02 — Lake of Tears — So Fell Autumn Rain（建议文件：02_rock-2.wav，或原始完整 MP3/FLAC）
- 03 — HIM — In Joy and Sorrow（建议文件：03_rock-3.wav，或原始完整 MP3/FLAC）
- 04 — John Mellencamp — The End of the World（建议文件：04_rock-4.wav，或原始完整 MP3/FLAC）
- 05 — Tom Waits — Downtown Train（建议文件：05_rock-5.wav，或原始完整 MP3/FLAC）
- 06 — Eels — Grace Kelly Blues（建议文件：06_rock-8.wav，或原始完整 MP3/FLAC）
- 07 — Leonard Cohen — Dance Me To The End Of Love（建议文件：07_rock-9.wav，或原始完整 MP3/FLAC）
- 08 — Joe Strummer / The Mescaleros — Mondo Bongo（建议文件：08_rock-10.wav，或原始完整 MP3/FLAC）
- 09 — Neil Young — Heart of Gold（建议文件：09_rock-6.wav，或原始完整 MP3/FLAC）
- 10 — Albert Hammond — It Never Rains in Southern California（建议文件：10_rock-12.wav，或原始完整 MP3/FLAC）
- 11 — The Mamas & The Papas — California Dreamin' (Single Version)（建议文件：11_rock-19.wav，或原始完整 MP3/FLAC）
- 12 — Tracy Chapman — Give Me One Reason（建议文件：12_rock-11.wav，或原始完整 MP3/FLAC）
- 13 — Bob Dylan — Blowin' In the Wind（建议文件：13_rock-13.wav，或原始完整 MP3/FLAC）
- 14 — John Lennon — Imagine（建议文件：14_rock-7.wav，或原始完整 MP3/FLAC）

## 尚需口播与整期编排

既有 Noir 录音已获本地使用授权，并已用于本次试听；不存在“先批准声音才允许试剪”的阻塞。整期仍需能覆盖以下台本内容的实际录音及时间定位，现有短音频尚未逐字映射为这些段落：

- `n-opening`：第一期正式开场。
- `n-satie-intro`：萨蒂首曲介绍。
- `n-closing`：末曲《Imagine》后的片尾。
- 其他串场按节目需要补齐，不要求机械地每首录一段。台本见 [narration-handoff.json](narration-handoff.json)。

完整 14 首录音与口播齐后再排整期时间轴、混音和全程听审。其余 13 首录音的公开分发依据仍缺；不会将免费取得或试听链接当作许可。本地制作不用新增编辑批准文件。

## 原始源测量与溯源

| 完整源 | 时长（秒） | LUFS | 真峰值 dBTP |
| --- | ---: | ---: | ---: |
| Satie / Kevin MacLeod | 187.088980 | -19.99 | -0.10 |
| Noir 干声 | 15.830204 | -17.93 | -3.09 |

两份完整源解码成功，保留原始哈希和日志：[源测量](measurements/source-audio-measurements.json)。这些独立源测量不是整期测量。此前库存为三处制作目录及 App 参考文件共 65 个文件、60 组唯一哈希，见 [库存](audio-inventory.json)。已有 22.935 秒小样匹配 Noir 与 Satie；较长六／十首连播以《月光》开头，不能替代本期。

[权利与制作事项](rights-and-decisions.md) · [来源文档索引](evidence/document-index.json) · [源文件保全索引](source-preservation-manifest.json)

English: A 45-second internal Satie + Noir audition is ready from the already authorized recordings. Local drafts require technical validation, not new editorial approval receipts. The confirmed 14-track episode remains incomplete: 13 music recordings, full-script narration/timing and final listening review are missing. Publication rights are tracked separately. Nothing was uploaded or published.
