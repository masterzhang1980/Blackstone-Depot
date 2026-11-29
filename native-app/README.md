# 黑石电台原生 App

## 2026-11-29 v1.08 最新状态

本节更新优先于下方 2026-11-28 的历史快照。SDK 许可经用户明确授权接受，Android SDK 36、构建工具和设备工具已安装。Android 首次完整 assembleDebug 和 lintDebug 均成功，APK 已生成；正在固定源码后构建专用发布签名的内测包和官网介绍/下载页。两平台真机验收尚未完成，线上暂无正式节目。

iOS 最低系统已设为 17.0。完整 Xcode 缺失，官方 Xcode 下载入口要求本人 Apple 账号登录；用户确认尚未开通开发者会员。目前无 IPA，官网 iOS 安装入口保持未开放。不能把工程、语法检查或未签名 archive 当作可安装 IPA。

官网发布、最终安装包哈希与实际部署提交以 `output/mobile-v1.08/` 发布证据为准。原生包版本仍为 0.1.0，v1.08 为项目发布批次编号。以下保留前次核对内容供追溯，不代表当前生产仍处于旧发布目录。

安卓交付命令（在 native-app 目录）：`pnpm sync`、`pnpm android:release`、`pnpm downloads:package`。发布密钥保存在仓库外 `~/.config/blackstone/android-signing/`，目录权限 0700、密钥/口令文件 0600；需安全备份整个目录，后续更新沿用该身份。密钥与口令不上传官网或 Git。


状态日期：2026-11-28，上海时间。iOS / Android 的 Capacitor 8 工程和原生播放接入已生成；服务器 `20261128-native1` 已激活，本轮本机及公网基础检查通过。没有成功构建的 APK / IPA，也没有已确认的手机安装或后台播放验收。正式内容未齐，公网内容接口确认节目等数组为空。

[机器可读验证状态](verification-status.json)记录本地检查、证据范围及阻塞；[手机验收表](device-acceptance.md)用于安装包产生后的实际验收；[发布准备总表](../docs/deployment/app-release-readiness.md)还包括账号、内容和运营要求。修改代码后需重跑相关检查，不能仅依据旧状态标记通过。

## 工程与播放链路

- App ID：`net.blkstone.radio`；名称：黑石电台；包版本：`0.1.0`。版本和依赖以 `package.json`、Capacitor 配置及平台工程为准。
- `src/`：原生 HTTP、播放器适配器和底部续播界面；`scripts/build.mjs` 将网页界面和原生运行时打包到 `www/`。
- `ios/`、`android/`：已生成的 Capacitor 8.6.3 工程。iOS 原生实现位于 `plugins/blackstone-player/ios/`，接入说明位于 `ios-support/`；Android 原生实现和验收记录位于 `android-support/`。
- `scripts/install-native.mjs` 在 sync 后接入平台注册、播放源码、后台音频/服务权限及 iOS 隐私清单。后续 sync 使用下列项目脚本，避免遗漏此安装步骤。
- iOS 安装脚本已清除未定义的 file-reference 属性；PBX 工程文件 `plutil -lint` 通过。该检查仅确认文件语法，不等于完整 iOS 构建。
- 本地 App 界面随包发布；节目、封面和商品从 `https://blkstone.net` 的共用后台获取。原生内容请求使用 CapacitorHttp；线上没有节目时保持空状态，不回退测试音频。

原生会话是匿名收听授权，不代表听众登录或 App 身份认证。CapacitorHttp 的 POST 可以不含 Origin，携带 `X-Blackstone-Client: ios` / `android`，JSON 仅为 `{"episodeId":"<UUID>"}`。后端响应保持：

```json
{
  "url": "https://blkstone.net/api/native/radio/episode/<UUID>",
  "authorization": "<raw bearer token>",
  "expiresAt": 1795827600000
}
```

以上为格式示例；时间和令牌不是可用凭据。`authorization` 不带 `Bearer ` 前缀，原生播放器请求时设置 `Authorization: Bearer <token>`；禁止把令牌拼入 URL 或查询参数。`expiresAt` 是 epoch 毫秒。令牌最长八小时，绑定目的、节目与 `audioKey/publishedAt` 指纹；后续请求检查过期、下架和替换。客户端不打包服务端签名密钥、管理 Cookie 或私有桶凭据。

后端只对原生路径接受无 Origin 请求；显式 Origin 只允许 `capacitor://localhost` 与 `https://localhost`，无通配 CORS。网页中间件、管理员校验和静态资源范围保持原规则。`GET /api/content` 使用原生 HTTP，不要求扩大网页 CORS。线上原生路由已通过无效请求/未授权拒绝检查；有效节目会话和音频联调仍需已发布内容。

## 本地命令

以下命令在项目 `native-app/` 目录运行。Node 要求 `>=22`，使用 pnpm 和已锁定依赖。

```sh
pnpm install --frozen-lockfile
pnpm check
pnpm build
pnpm sync
```

`pnpm check` 是 JS 适配器测试；`pnpm build` 仅生成界面资源，`pnpm sync` 更新已生成平台并运行安装脚本，均不能作为 APK/IPA 构建证据。本轮适配器 26/26 通过；实际打包 native-runtime 与 app 的 VM 集成检查 10/10 通过（在 `blackstone-v2/` 根目录执行 `node scripts/check-native-ui.cjs`），覆盖已知原生定时器覆盖本地存储；UI restore 记为 passed_limited，非 WebView/手机验收。检查范围及历史记录见状态 JSON。

Android 的包命令必须保留为：

```json
"android:debug": "sh scripts/android-build.sh assembleDebug"
```

```sh
pnpm android:debug
sh scripts/android-build.sh :app:lintDebug
```

包装脚本将 JDK、SDK 和缓存指向项目本地路径：

| 项目 | 路径或版本 |
| --- | --- |
| JAVA_HOME | `.toolchain/java/jdk-21.0.13.1+2/Contents/Home` |
| ANDROID_HOME | `.toolchain/android-sdk` |
| ANDROID_USER_HOME | `.toolchain/android-user` |
| GRADLE_USER_HOME | `.toolchain/gradle` |
| Gradle | `android/gradlew`，wrapper 8.14.3 |
| Android SDK | compile/target 36；min 24 |

不直接用裸 `cd android && ./gradlew assembleDebug` 替代包命令。当前 SDK 许可待处理，platform 36 和 build-tools 未齐，包装脚本会在缺失 SDK 36 时终止。本次没有接受许可、安装 SDK 或产出 APK。完整构建成功后的预期调试包路径为 `android/app/build/outputs/apk/debug/app-debug.apk`；该路径目前不能作为已存在产物引用。

iOS：

```sh
pnpm ios
```

此命令打开已生成的工程。当前只有 Command Line Tools，完整 Xcode / iOS SDK 缺失；需补齐后在 Xcode 配置实际开发团队、签名与目标设备，再构建安装或 Archive。打开工程、Swift 限定检查或存在 `.xcodeproj` 都不代表有 IPA。

本机为 Intel、macOS 15.7.2，需要兼容的完整 Xcode；具体版本尚未核实。安装前须核对 [Apple 官方 Xcode 系统要求](https://developer.apple.com/xcode/system-requirements/) 和 [Apple Developer Downloads](https://developer.apple.com/download/all/) 的系统及硬件要求，不直接假定 App Store 当前版本可用。下载需本人 Apple 账号认证，许可需本人处理，本轮不自动安装。

## 可复跑的验证

在 `blackstone-v2/` 根目录执行：

```sh
node --test native-app/test/*.test.mjs
node scripts/check-native-ui.cjs
node native-app/scripts/check-bundle.mjs
sh native-app/android-support/integration/test-boundary.sh
sh native-app/ios-support/check-ios.sh
plutil -lint native-app/ios/App/App.xcodeproj/project.pbxproj
node scripts/check-native-playback.mjs
node scripts/check-vps.mjs
node scripts/check-protected-radio.mjs
node scripts/check-admin.mjs
node scripts/check-web-playback.cjs
node scripts/check-web-publish.cjs
```

Android boundary 脚本使用项目 JDK 21；允许通过 `BLACKSTONE_TEST_JAVA_HOME` / `JAVA_HOME` 指定。iOS 脚本只检查 Swift 语法、macOS 资源加载 API、Foundation 策略与 plist；不包含 iOS SDK 编译、AVPlayer 实际联网和签名。更详细的 Android 限定验证记录见 [RESULTS.md](android-support/verification/RESULTS.md)。

最新 Android 限定 Java API 检查已覆盖六个播放类、实际 Capacitor 8.6.3 完整 Java 源码和 MainActivity 注册；修正了 `CapConfig.Builder.build()` 应为 `create()` 的编译问题。46 项请求边界和 24 项冷状态/存储断言通过。API 检查使用实际 Android 36 类、Media3/AndroidX/Cordova 依赖，但替代了生成的资源 ID，未验证 AGP 变体、资源处理、manifest 合并、lint、D8 或 APK。冷状态测试采用内存存储，不是真机进程死亡测试。

限定检查脚本为 `android-support/integration/check-java-api.py`，需先具备官方依赖和已有 Android 36 `android.jar`（可用 `BLACKSTONE_ANDROID_API_JAR` 指定），依赖摘要见 [API-ARTIFACTS.json](android-support/verification/API-ARTIFACTS.json)。脚本不安装 SDK、不接受许可；若 JVM JSON 依赖缺失可能跳过冷状态测试，退出 0 不能单独证明 24 项冷状态断言实际运行。本次仅记录新证据，没有重复执行该脚本。

本轮完整 `pnpm sync` 已完成两平台资源同步及原生安装脚本，PBX `plutil` 通过。加强后的 `node native-app/scripts/check-bundle.mjs` 检查通过：`www/` 中 58 个文件逐字节匹配 `android/app/src/main/assets/public/` 与 `ios/App/App/public/`，媒体/管理页/私有文件排除、原生 bridge 顺序及平台注册通过；生成的 `BlackstoneAudioPlayer.swift`、`PlayerPolicy.swift` 经 `cmp` 与规范源码一致。此结果验证同步、界面包和配置，不表示安装包已构建；UI restore VM 集成 10/10 通过，手机结果仍未知。

许可和 SDK 处理完毕后，可执行 Android 隔离构建检查：

```sh
sh native-app/android-support/integration/verify-android.sh
```

该脚本复制已有工程到验证目录，执行 assembleDebug/lintDebug；不是手机验收。不要把受阻或未完成的运行标记成功。

## 服务器部署状态

本轮已通过登录面板上传服务器归档至 `/www/blackstone-incoming/blackstone-release-native-20261128.tar.gz`，大小 703947 字节，SHA-256 为 `8827f077288ec204853c3598d4867631276d0b095ea2e016ca1f0ff663bb6e42`；服务器摘要核验和源码检查通过。

文件浏览器内嵌终端已连接，本轮已将 `/opt/blackstone/current` 原子切换至 `/opt/blackstone/releases/20261128-native1` 并重启服务；旧版 `20261127` 保留，私有数据未改动。此前终端阻塞已解决。本机 HTTP `/healthz` 200、`{"ok":true}`，原生会话 POST `{}` 400。

本轮真实公网 HTTPS 请求确认：`/healthz` 200、`{"ok":true}`；`/api/content` 200、所有数组为空；原生会话 POST `{}` 400；无认证 GET 原生节目 UUID 路径 401；`/admin/` 303 至 `/admin/login`。这些是部署基础验证；没有已发布节目，尚未实测成功签发有效会话、真实音频流和手机播放。完整证据范围见发布准备总表和 JSON。

部署截图证据：[server-native-deployed-20261128.jpg](output/server-native-deployed-20261128.jpg)。已确认文件存在，此图不作为手机或 UI restore 通过证据。

USB 盘点：本轮 `system_profiler` 返回 `phoneLikeUsbDevices: []`。这是一次设备枚举结果，不表示用户没有手机；用户可用手机和设备验收仍未确认。

## 发布前仍需完成

iOS 最终 126 项 Foundation 检查、Swift parse、macOS loader 类型检查及 plist 检查已通过；最后活动节目元数据、位置、时长、音量可持久化，冷快照 loaded:false，stop 清除活动选择并保留书签，未新增 Swift 文件。最新 [iOS 检查日志](output/ios-check-20261128.log)记录 126 项通过及未执行范围；本轮完整 `pnpm sync`、安装脚本、PBX 检查、58 文件两平台逐字节比较与两份 Swift 源码一致性比较均已通过。补齐 Android SDK 许可和完整 Xcode，产生可安装测试包并重跑对应版本检查；发布正式音频并联调已部署服务器，再确认 iPhone / Android 手机并完成验收表。正式第一期音源、曲序、口播、响度、封面、双语资料和权利依据仍待完善。听众账号、社区、商店及运营页面按发布准备总表决定首发范围。服务器部署基础检查通过，实机和商店发布仍未完成。
