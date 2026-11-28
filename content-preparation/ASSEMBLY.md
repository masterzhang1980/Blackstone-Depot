# 本地节目组装 / Local assembly

默认 dry-run；本地草稿不要求新录音批准、逐 cue 证据文件或编辑渲染许可。既有 Noir 与下载的 Satie 已获用户授权用于本地衔接试听。公开发布权利及最终听审独立记录在 `publication_review`；脚本没有上传或发布功能。

```sh
python3 '/Users/blackstone/Desktop/黑石电台/blackstone-v2/content-preparation/tools/assemble_programme.py' --dry-run
```

整期清单为 `assembly-manifest.json`，固定 14 首、萨蒂开场。当前缺 13 首音乐及完整口播／时间轴，返回 2 是实际素材阻塞；不再报告人为批准缺口。退出 0 表示技术校验通过，不表示正式发布通过。

## 重做内部开场试听

从工作区 blackstone-v2 运行，输出目录必须是新的，已有目录不会覆盖：

```sh
python3 content-preparation/tools/assemble_programme.py --manifest content-preparation/opening-audition-manifest.json --render --output-dir content-preparation/renders/satie-noir-opening-internal-v2 --report content-preparation/reports/opening-audition-v2.json
```

已交付版本位于 [v1 目录清单](renders/satie-noir-opening-internal-v1/render-manifest.json)。试听清单 `scope=opening_audition` 仅允许萨蒂和现有 Noir 开场槽；45 秒音乐摘录不冒充完整歌曲或整期节目。完整 programme 模式仍要求确认的 14 首音乐完整播放。

## 素材与时间轴

- `path` 为项目根目录相对路径，`sha256` 为真实文件哈希；来源文档若列在 `source_evidence`，其哈希也会核对。禁止 URL、路径越界、丢失／篡改素材。
- `timeline_start_seconds`、`source_in_seconds`、`duration_seconds` 必须明确且不越界；`play_full_source=true` 时 duration 留 null，由全长解码确定。
- 整期曲序保持 14 首；开场／首曲介绍／片尾按实际录音编排。参考资产需明确指定为 narration cue 后才进入混音；这是素材用途区分，不是审批。
- `gain_db`、淡入淡出及音乐／口播重叠是普通编辑参数。重叠以 `overlaps` 配置 cue 对、负数 `music_duck_db`，及 `attack_seconds` / `release_seconds`（默认 0.6 / 1.6 秒）。无批准标志或凭据要求。
- 音乐／音乐、口播／口播意外交叠仍报错；本版不支持歌曲交叉淡化。音乐避让使用平滑余弦包络。
- `rights_status` 记录现有来源及待补权利情况，不阻止已授权的内部草稿。发布前仍需实际权利条件和最终听审；脚本不会自动认定发布完成。

## 输出与测量

使用现有 imageio_ffmpeg FFmpeg 9.0.2，记录二进制哈希。完整输入解码至 48 kHz 双声道 PCM 流并哈希；响度取 loudnorm 的 input_i/input_tp，分析输出丢弃。渲染保存 PCM24 WAV、320 kbps MP3、filtergraph、清单快照、日志和输出哈希。WAV 不会恢复有损源丢失的信息。

输出目录原子写入、不会覆盖；渲染前后核对源哈希。保留执行命令，其中临时路径是当次执行记录；可复跑入口是清单和上述脚本。脚本不自动归一化或限幅；测量与最终听审分开。所有输出保持非正式、未发布；不修改 App 内容登记。

[18 项回归检查](reports/pipeline-tests.log)通过，涵盖缺素材、哈希、越界、交叠，以及无新增编辑批准情况下的实际合成音混音、音乐衰减和 WAV/MP3 导出。另有真实 Satie/Noir 试听完整输出测量。这些不等同于正式节目或原生播放验收。

English: Local drafts proceed under the existing user authorization. Technical asset/hash/decode/timeline checks remain; editorial approval receipts were removed. Publication rights and final listening review are tracked separately. The full 14-track programme remains incomplete.
