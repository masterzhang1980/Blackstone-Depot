# 独立 App 注册与发布准备

## 2026-11-29 v1.08 最新状态

本节更新优先于下方 2026-11-28 的历史快照。SDK 许可经用户明确授权接受，Android SDK 36、构建工具和设备工具已安装。Android 首次完整 assembleDebug 和 lintDebug 均成功，APK 已生成；正在固定源码后构建专用发布签名的内测包和官网介绍/下载页。两平台真机验收尚未完成，线上暂无正式节目。

iOS 最低系统已设为 17.0。完整 Xcode 缺失，官方 Xcode 下载入口要求本人 Apple 账号登录；用户确认尚未开通开发者会员。目前无 IPA，官网 iOS 安装入口保持未开放。不能把工程、语法检查或未签名 archive 当作可安装 IPA。

官网发布、最终安装包哈希与实际部署提交以 `output/mobile-v1.08/` 发布证据为准。原生包版本仍为 0.1.0，v1.08 为项目发布批次编号。以下保留前次核对内容供追溯，不代表当前生产仍处于旧发布目录。

安卓交付命令（在 native-app 目录）：`pnpm sync`、`pnpm android:release`、`pnpm downloads:package`。发布密钥保存在仓库外 `~/.config/blackstone/android-signing/`，目录权限 0700、密钥/口令文件 0600；需安全备份整个目录，后续更新沿用该身份。密钥与口令不上传官网或 Git。


核对日期：2026-11-28，上海时间。

当前结论：已生成 Capacitor 8 iOS / Android 工程并接入原生播放模块；服务器已激活 `20261128-native1`，本轮本机 HTTP 与公网 HTTPS 基础检查通过，旧版 `20261127` 保留，私有数据未改动。尚无成功生成的 APK / IPA，也没有已确认的手机验收。Android SDK 许可待处理，完整 Xcode 缺失，公网内容接口确认节目等数组为空，正式内容未齐，暂不能标记 App 可发布。

操作说明见 [原生 App README](../../native-app/README.md)，逐项真机验收见 [device-acceptance.md](../../native-app/device-acceptance.md)，机器可读状态见 [verification-status.json](../../native-app/verification-status.json)。状态是本地核对快照，后续改动需重跑相应检查。

## 已确认的安排

- Apple Developer Program 与 Google Play 均以个人名义申请。
- 网站、iOS、Android 共用 blkstone.net 的内容后台和服务器；在网页后台上传、发布正式节目，客户端读取已发布内容。
- App 内置界面、导航、原生功能随安装包发布；节目内容更新不要求重新打包。
- 先完成播放、手机交互和正式内容，再提交正式版本审核。账号注册可以先行；注册、测试包分发和正式提交是不同阶段。
- 不提供节目下载入口；不能承诺阻止录音或专业工具提取。

## 账号申请的实际状态

| 平台 | 实际看到的页面 | 当前待办 |
| --- | --- | --- |
| Apple | 已从官网“开始注册”进入 Apple Developer 登录表单；尚未看到已登录账户或会员状态 | 本人在当前申请浏览器登录、完成双重认证；随后继续个人登记和身份核验 |
| Google | Play Console 已识别 chenxingfu@gmail.com，刷新后仍提示“开启两步验证” | 本人完成此账号两步验证；其安全设置入口目前要求重新输入密码验证身份 |

用户已告知完成登录和两步验证，但当前申请浏览器尚未反映这一状态。不要据此标记注册成功，也不要创建重复账号。密码、验证码和身份证件不写入项目。

协议确认和付款尚未执行。浏览器操作规则要求：接受法律协议前在具体页面确认；新增凭据或设置两步验证由本人操作；会费付款前确认最终金额与续费选项。没有申请成功回执、身份验证通过和会员生效页面，不标记完成。

既往登记记录中的费用为 Apple 99 美元/会员年、Google 25 美元一次性注册费；本次仅更新项目文档，未重新核对平台价格。付款时以实际地区、币种和官方结算页面为准，不表示已付款或已获付款授权。

既往资料记录了 Google 新个人账号的设备验证及至少 12 人连续 14 天封闭式测试要求。本次未重新核对平台规则；执行时以该账号控制台和官方说明为准。尚无有效测试开始、人数或持续时间的证据，网页预览和本地自动化不能计作分发测试完成。

## 本轮核对结果

- `native-app/ios`、`native-app/android` 和 `capacitor.config.json` 已生成；Capacitor core/CLI/平台依赖为 8.6.3，App 标识为 `net.blkstone.radio`，包版本为 `0.1.0`。生成工程和接入源码不等于完成安装包构建。
- 已接入 iOS 原生播放器、Android Media3 播放服务、锁屏控制和原生睡眠定时器实现；平台本地检查的范围见机器可读记录及各平台验证说明，后台和锁屏行为仍须手机验收。
- Android 使用项目本地 JDK 21、Gradle wrapper 8.14.3、SDK 36。SDK 许可待处理，platform/build-tools 尚未齐备；没有成功的完整构建、lint 或 APK。`pnpm android:debug` 必须经 `sh scripts/android-build.sh assembleDebug` 使用本地工具链，不跳过包装脚本。
- Android 已修正 `CapConfig.Builder.build()` 为 Capacitor 8 的 `create()`。更新后的限定 Java API 检查包含六个播放类、实际 Capacitor 完整 Java 源码及 MainActivity 注册，通过；请求边界 46 项及冷状态/存储 24 项断言通过。使用资源 ID 占位且未执行 AGP 资源处理、manifest 合并、lint、D8 或 APK 打包，不能据此称完整 Android 编译成功。详见 [Android 验证记录](../../native-app/android-support/verification/RESULTS.md)。
- 只有 Xcode Command Line Tools；完整 Xcode / iOS SDK 缺失。本机为 Intel、macOS 15.7.2，需要兼容的完整 Xcode；具体版本尚未核实，安装前须对照 [Apple 官方 Xcode 系统要求](https://developer.apple.com/xcode/system-requirements/) 和 [Apple Developer Downloads](https://developer.apple.com/download/all/) 确认系统及硬件兼容性，不直接假定 App Store 当前版本可用。下载需本人 Apple 账号认证，许可需本人处理，本轮不自动安装。Swift 语法、macOS API/策略检查不能替代 iOS SDK 编译、签名或 IPA 构建。
- iOS 已加入最后活动节目元数据、位置、时长和音量持久化，以及 loaded:false 冷启动快照；stop 清除活动选择但保留各节目书签，未新增 Swift 文件。最终 126 项 Foundation 检查、Swift parse、macOS loader 类型检查与 plist 检查通过，仍不代表 iOS SDK 编译或手机结果。本轮完整 `pnpm sync`、两平台资源同步与原生安装脚本已完成；生成的 `BlackstoneAudioPlayer.swift`、`PlayerPolicy.swift` 经 `cmp` 与规范源码一致。最新 [iOS 检查日志](../../native-app/output/ios-check-20261128.log)记录上述 126 项通过及未执行的 iOS SDK/真机检查。
- iOS 安装脚本已移除未定义的 file-reference 属性；本轮同步后 `plutil -lint native-app/ios/App/App.xcodeproj/project.pbxproj` 通过。此结果仅确认 PBX 工程文件语法，不代表 iOS 编译或签名通过。
- 本轮真实公网 HTTPS 请求 `/api/content` 返回 200，内容为 `episodes: []`、`managedChannels: []`、`products: []`。正式节目、音源和资料未齐，不能做正式内容的端到端验收。
- 原生界面复用网页资源，声音由原生模块持有；网页手机预览和 WebView 本地检查均不能证明后台续播完成。
- 本轮加强后的 bundle checker 通过：`www/` 中 58 个文件逐字节匹配 Android `android/app/src/main/assets/public/` 和 iOS `ios/App/App/public/`，未发现媒体、管理页或私有文件，原生 bridge 加载顺序及平台注册检查通过。这是界面包/配置检查，不是平台构建或手机验收。本轮已执行 `node scripts/check-native-ui.cjs`，使用实际打包的 native-runtime 与 app，在 VM/DOM 和原生 bridge mock 中检查恢复及已知原生定时器覆盖本地存储，最终 10/10 通过；UI restore 集成记为 passed_limited，非 WebView、真机或音频引擎验收。
- 新增独立 `/api/native/radio/session` 与 `/api/native/radio/episode/<UUID>`，复用已发布快照和私有存储。会话匿名开放收听，返回 URL、原始令牌和毫秒到期时间；令牌通过 Bearer 头发送，最长八小时。后端校验过期、节目范围、发布指纹、下架及替换撤销，支持 GET/HEAD、单 Range 和 If-Range。原生 HTTP 可省略 Origin，不需要客户端密钥或管理员 Cookie；浏览器中间件未改动。
- 本轮已通过文件浏览器内嵌终端完成原子 symlink 激活及服务重启，先前面板空白终端问题已解决；本机 HTTP 和公网 HTTPS 基础检查通过。无已发布节目，尚未验证成功签发有效节目会话及真实音频端到端播放。
- 听众身份、帖子、回复等仍有本机演示实现；后台管理员账号不等同于正式听众账号。当前举报没有真实受理服务，法律页明确为占位说明。
- 商店已有商品展示与结账链接字段；订单、支付和数字内容交付未完成。App 内实体商品和数字内容购买方式需按最终功能核对平台要求。

本轮后端原生播放、VPS、protected-radio、admin、网页播放和网页发布检查通过；Android 限定验证为六个播放类及实际 Capacitor 源码/注册检查、46 项请求边界及 24 项冷状态断言通过；iOS 为 126 项 Foundation 策略/持久化检查、Swift parse、macOS loader 类型检查及 plist 语法通过。原生 JS 适配器为 26/26 通过，实际 bundled-runtime/app 的 UI restore VM 集成为 10/10 通过（passed_limited）。本次仅整理已完成验证的证据，未重跑套件或修改代码；历史检查记录保留在状态 JSON。

这些检查均不代表完整 iOS / Android 编译、正式内容、手机实机或商店审核通过。本轮 `system_profiler` USB 盘点结果为 `phoneLikeUsbDevices: []`，仅表示该次盘点未发现匹配的 USB 手机；用户手机可用性仍未确认。

## 服务器归档上传与激活状态

以下为本轮 2026-11-28 已完成的上传、激活和实际网络检查记录；此处证据范围为部署及基础探测，尚不包含有效节目音频播放。

| 项目 | 当前证据与边界 |
| --- | --- |
| 归档 | `blackstone-release-native-20261128.tar.gz`，703947 字节 |
| SHA-256 | `8827f077288ec204853c3598d4867631276d0b095ea2e016ca1f0ff663bb6e42` |
| 上传方式及位置 | 登录面板上传至 `/www/blackstone-incoming/blackstone-release-native-20261128.tar.gz` |
| 校验和及源码 | 服务器 SHA-256 一致，源码检查通过 |
| 当前激活版本 | `/opt/blackstone/current` 原子切换至 `/opt/blackstone/releases/20261128-native1` |
| 旧版与数据 | 旧版 `20261127` 保留；私有数据未改动 |
| 终端与服务 | 文件浏览器内嵌终端已连接，激活及重启成功；之前空白终端不再是部署阻塞 |
| 本机 HTTP | `/healthz` 返回 200、`{"ok":true}`；原生会话 POST `{}` 返回 400 |
| 公网 HTTPS | `/healthz` 200、`{"ok":true}`；`/api/content` 200、所有数组为空；原生会话 POST `{}` 400；无认证 GET 原生节目 UUID 路径 401；`/admin/` 303 至 `/admin/login` |
| 部署截图 | [server-native-deployed-20261128.jpg](../../native-app/output/server-native-deployed-20261128.jpg)，已确认本地证据文件存在；不是手机截图或手机验收证据 |
| 仍待验证 | 发布真实节目后的有效会话签发、音频流/拖动和手机端到端播放 |

服务激活、健康检查、公开内容及拒绝无效/未授权请求的基础检查已完成。空 JSON 的 400 与无 token 的 401 证明相应路由和拒绝规则可达，不构成成功签发会话或播放音频的证据；正式节目与手机验收仍待完成。

## 正式提交前的验收清单

以下是项目验收安排，不是已完成状态。先逐项补齐和记录证据，再准备正式审核提交。

| 项目 | 验收动作与结果要求 | 当前状态 |
| --- | --- | --- |
| 共用内容后台 | 网页后台上传、发布、修改、下架；网页和两个 App 均读取正确版本；草稿不公开 | 本地接口检查通过，正式文件链路待验收 |
| 原生安装包 | 确定 App 标识、签名、版本和构建工具；生成可安装的 iOS / Android 测试包 | 工程已生成，Android SDK 许可和完整 Xcode 阻塞；无 APK/IPA |
| 连续播放 | 正式节目从头播到结束，暂停、恢复、拖动、断网重试和播放会话过期均有可理解的反馈 | 原生模块/后端已接入并部署，适配器 26/26 通过；正式音频和实机待验收 |
| 后台和锁屏 | 切应用、锁屏继续播放；锁屏播放/暂停/进度与 App 一致；耳机、蓝牙、电话中断与恢复经过实机验证 | 原生源码和配置已接入；无确认的手机结果 |
| 页面内续播 | 进入论坛或商店仍能收听；底部窄控制栏显示整期信息、进度、播放/暂停；展开、收起不丢论坛位置 | 已有部分网页模拟检查，App 待验收 |
| UI restore 集成 | 冷启动/前台恢复时界面采用原生状态，保留位置、避免误暂停及重复播放 | 本轮实际 bundled-runtime/app VM 检查最终 10/10 通过（passed_limited）；非手机验收 |
| 手机交互 | 中英文入口在版权信息上方且为橙色；社区/商店返回入口按最新设计统一；安全区、键盘、Android 返回、简洁横屏均可用 | 待两平台实机验收 |
| 正式第一期 | 萨蒂《第一号裸体舞曲》为首曲；核对最终曲序、口播、转场、响度、完整时长与片尾；使用黑石自有封面或编号设计 | 需最终音源、制作和听审 |
| 内容资料 | 正式中英文标题、简介、期数和主持人署名；英文暗地使用 Noir；清理示例文案和测试入口 | 待编辑 |
| 内容权利 | 按实际录音、音乐作品、口播及封面保留使用依据；只取得音源或注明乐队名称不能当作授权证明 | 待提供依据并核对 |
| 听众账号和社区 | 服务端账号、跨设备数据、注销；管理员移动/置顶；举报受理和屏蔽真实生效。未完成项须确定首发范围，避免保留假入口 | 待实现或确定首发范围 |
| 商店 | 按首发商品类型核对交易方式；实际完成支付、订单、配送/交付、失败与退款路径。未完成时确定首发范围 | 待实现或确定首发范围 |
| 运营页面 | 真实运营联系信息、隐私政策、支持页面、数据删除说明可访问；隐私申报与实际 SDK/数据行为一致 | 待完善 |
| 分发测试 | 安装真实测试包，记录机型、系统、版本和反馈；Apple 测试分发与 Google 测试流程按控制台执行 | 无安装包及已确认的手机/分发测试记录 |
| 商店资料 | 正式图标、真实安装包截图、中英文描述、年龄分级、隐私/数据申报、审核说明和必要的测试账号 | 待准备 |

建议顺序：完成工具链与账号登记 → 完成两平台构建及对应版本验证 → 正式第一期制作/发布并联调已部署后端 → 确认两平台手机并逐项验收 → 测试反馈与修复 → 满足平台发布条件 → 提交正式审核。正式内容制作可与工具链准备并行。

## 后续操作所需信息

当前先由本人完成申请浏览器中的 Apple 登录和 Google 两步验证。进入登记表后再按字段核对法定姓名、国家/地区、电话、地址与身份材料，不猜测填写；Google 已识别的邮箱不代表 Apple 账户也使用同一邮箱。实际付款前确认具体币种、金额和续费选择。

## 既往记录的官方资料入口（本次未重新核对）

- Apple 个人/组织注册与会费：https://developer.apple.com/cn/programs/enroll/
- Apple 注册入口：https://developer.apple.com/register/agree/?source=programs_enroll_start_enrollment&path=%2Fenroll%2F
- Google Play 注册入口：https://play.google.com/console/signup
- Google 注册、费用、身份和设备验证：https://support.google.com/googleplay/android-developer/answer/6112435?hl=zh-Hans
- Google 新个人账号封闭式测试：https://support.google.com/googleplay/android-developer/answer/14151465

平台规则可能变化；最终以实际申请和提交时的官方页面为准。
