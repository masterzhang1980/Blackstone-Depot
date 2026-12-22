# Android 手动云编译（未签名）

工作流：`.github/workflows/android-unsigned.yml`。使用 GitHub 托管的标准 Linux 机器，不从本机或线上服务器启动 Gradle。此流程不发布版本，不修改官网、服务器或付费设置。

## 手动启动

1. GitHub 要求工作流先存在于默认分支，才提供 `Run workflow`。在默认分支按版本流程纳入本文件对应的工作流之前，可在首次试跑的详情页选择 `Re-run all jobs` 重跑原提交；重跑不会包含后续改动。
2. 启用后，在仓库 **Actions → Android unsigned APK → Run workflow** 选择已审查、包含该工作流的目标分支。核对提交号后启动。相同分支再次启动会取消未结束的上一次构建。
3. 仅使用绿色成功记录。在 **Artifacts** 下载 `blackstone-android-unsigned-…`，保留期 3 天。解压后在产物目录用 `shasum -a 256 -c app-release-unsigned.apk.sha256` 核对文件完整性。

## 交付边界

- 云端执行锁文件安装、Node 测试、Android 资源同步、Release 编译、包名及内容检查。检查不等于真机验收。
- 仅上传未签名 APK 和校验文件。公开仓库的产物不能当作私有存储。不得添加签名密钥、密码、生产配置、用户数据或原始音频。
- 不在云端执行 `pnpm android:release` 或 `scripts/sign-android.mjs`。未签名文件不能直接安装或用于覆盖更新；正式分发须另行使用原签名身份、核对版本及验证真机。
