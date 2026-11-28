# 海沫云服务器部署进度

更新日期：2026-11-27（上海时间）。

用户已购买香港 4 核 / 4 GB Debian 12 x86_64 服务器，并明确授权连接及安装宝塔面板。服务器地址 38.76.170.137，SSH 端口 22，登录用户 root。密码不保存在项目文件中。

正式域名仍为 blkstone.net，管理员邮箱仍为 chenxingfu@gmail.com。原有 Cloudflare Pages / R2 实现尚未部署；在 VPS 上运行需要适配，不能直接视为宝塔安装后即可上线。

## 本次安装

- SSH 登录成功，初始只有 SSH 监听，宝塔尚未安装。
- 官方来源：https://www.bt.cn/new/download
- 选用官网列出的稳定版脚本：https://download.bt.cn/install/installStable_12.sh
- 脚本报告宝塔 12.0.0 稳定版。
- 已下载脚本 SHA-256：6ce1819ef2cda06aa90ae9955c84aaa66e4c546c59443b2dee32f0d557f047ea。
- 服务器脚本：/root/install-bt-stable.sh。
- 安装日志：/root/blackstone-bt-install.log（仅 root 可读，完成时可能包含登录凭据，不要公开输出或上传）。
- 原 apt 配置备份：/root/sources.list.before-blackstone。
- 已改用 Debian 官方 HTTPS 源 bookworm、bookworm-updates、bookworm-security；索引更新成功。
- 安装已完成，安装器报告成功；再次检查 BT-Panel 与 BT-Task 均在运行。

## 入口与验证

- 宝塔入口：https://38.76.170.137:34366/9b195a77。
- 浏览器已实际显示宝塔 Linux 面板登录页面；尚未登录验证后台功能。
- 外部 Node HTTPS 请求验证证书通过（tlsAuthorized: true）。无浏览器 User-Agent 的请求返回 404，实际浏览器可正常显示登录页面。
- Let’s Encrypt IP 证书当前有效期为 2026-11-27 至 2026-12-04；安装器已配置证书任务，自动续期尚未验证。
- 登录凭据保留在服务器 root 专用安装日志中，不写入项目。可在服务器控制台运行 `bt default` 查看，请勿公开分享输出。
- UFW 已启用，仅保留 22、80、443、34366 的入站允许规则（IPv4/IPv6）；已移除安装器添加的闲置 FTP 等端口规则。

## HTTPS 兼容修复

官方安装包的 `/www/server/panel/BT-Panel` 引用了缺失的 `panel_tls` 模块，导致初次启动回退为 HTTP。重新下载官方 `panel6_ltd_12.zip` 也确认缺少此模块。

原文件备份于 `/root/BT-Panel.before-tls-fix`。当前仅在导入 `panel_tls` 时确认为该模块缺失的情况下，回退使用 `gevent.ssl.SSLSocket`；保留原有证书加载、TLS 设置和登录验证。通过 Python 编译检查并重启宝塔服务后，HTTPS 登录页验证成功。这是本地兼容修复，不是官方补丁，不能据此声称面板已完成安全审计。

面板升级可能覆盖此修复，升级后需复核 HTTPS，并优先采用官方修复。未执行系统重启、重装或全量系统升级。

## 网站部署 · 2026-11-27 23:47（上海时间）

- 公网解析已验证：blkstone.net、www.blkstone.net 均指向 38.76.170.137。
- 宝塔网站已创建，Nginx 1.30.8 运行中；站点目录 `/www/wwwroot/blkstone.net`。
- Let's Encrypt 域名证书覆盖两个域名，2027-02-25 到期；强制 HTTPS。www 返回 301 到 https://blkstone.net。证书由宝塔管理，续签仍需后续验证。
- 官方 Node.js v24.22.3 LTS：通过 nodejs.org/dist/index.json 选择，并用同一官方版本目录的 SHASUMS256.txt 核对 Linux x64 包。
- 应用位于 `/opt/blackstone/releases/20261127`，`/opt/blackstone/current` 指向该版本；私有配置 `/etc/blackstone/service.env`，权限 600。不记录密钥。
- systemd 服务 `blackstone-radio` 已启用并运行，用户 blackstone，仅监听 127.0.0.1:8790，Nginx 反向代理；已配置写入和上传超时、90MB 限制。
- 私有数据 `/var/lib/blackstone`：SQLite 元数据、会话摘要和 scrypt 密码校验值，以及不可变 blob 文件；目录 700，数据库 600。没有复用本机自动授权的测试服务。
- 发布包 SHA256 `2f60e0f4fbda8d57eaf26522eb4172a6fa0de7c9af766cc30551e2a6c51aafe2`；服务端入口随后修复 current 符号链接与 import.meta.url 判断，补丁已同步本机源文件并重新运行 VPS 检查。
- 发布包只含 `.pages-dist`、`server`、`functions`，不含本机音频、用户测试数据或私有环境变量。上传档案已移到 `/www/blackstone-incoming`，不公开。
- 原始默认站点与代理前 Nginx 配置备份于 `/root/blackstone-backups`。

### 已验证

- 网站首页 HTTP 200；/healthz 返回 ok；/admin/ 未登录 303 至登录页；/admin/login HTTP 200；/api/admin/session 未登录 401；www 返回 301。
- 浏览器实际打开正式电台首页，并检查 390×844 手机宽度显示；这不是用户手机实机测试。
- VPS 登录、邀请、权限、上传/发布、音频 Range、存储并发与重启持久化的自动化检查通过；原管理员/音频保护/前端播放/发布与小程序检查通过。
- 线上内容接口当前为空，没有正式节目或商品；页面展示的主题文案仍来自现有示例，点击播放目前无法收听。
- 所有者一次性密码设置页已准备；尚未由用户完成密码设置、登录和真实文件上传。邀请 token 不写入本文。

### 待验收与维护

- 用户本人设置所有者密码并登录后台，然后验证真实节目上传、发布、拖动播放、下架以及同事账号邀请。
- 正式听众身份、论坛跨设备数据、订单支付和数字交付尚未接入；原生小程序/APP 没有随网页部署上线。
- 需建立独立私有备份与恢复演练。SQLite WAL 正在使用，不能仅复制主数据库文件；应使用 SQLite 在线 backup API 或停止应用后完整备份数据库和 blobs。当前未配置自动异地备份。
- 后续验证证书自动续期、设置双重验证与持续监控；面板 TLS 本地补丁升级后须复核。

## 原生播放接口部署 · 2026-11-28（上海时间）

- 使用已登录面板的文件上传和目录内终端，核对包摘要后发布到 `/opt/blackstone/releases/20261128-native1`；原子替换 `current` 符号链接并重启原服务。旧版本 `20261127` 保留，可回滚。私有配置、账号、SQLite 和音频 blob 未覆盖。
- 私有上传归档 `/www/blackstone-incoming/blackstone-release-native-20261128.tar.gz`，703947 字节，SHA-256 `8827f077288ec204853c3598d4867631276d0b095ea2e016ca1f0ff663bb6e42`。发布前核验包内只含 `.pages-dist`、`server`、`functions`，无符号链接、越界路径、私人文件或音频。
- 新增原生会话和音频端点，凭据只放 Authorization 请求头；限制节目、用途、时效及发布版本，支持 Range/HEAD。网站原有 Cookie 会话和后台鉴权未关闭。不代表能够阻止录音或提取。
- 本机与真实公网 HTTPS 核验：`/healthz` 200 且 ok；`/api/content` 200，episodes/managedChannels/products 均为空；原生会话空 JSON 请求 400；不带认证访问原生节目 UUID 路径 401；`/admin/` 303 至 `/admin/login`。尚无有效正式音频的端到端播放证据。
- 部署证据位于 `native-app/output/server-native-deployed-20261128.jpg`。此图和 HTTP 检查不代表 App 已打包、真机验收或上架。
- 本地后续的 native-only 界面续播修正尚在独立 App 打包资源内更新；服务端归档为上述固定快照，不将整个本地工作区视为已同步上线。

## 听众邮箱验证与密码找回 · 2026-11-28

> 下列为 2026-11-28 的历史方案。2026-11-29 的 v1.04 已改用腾讯云 SES，变量、旧账号兼容和启用顺序以 [listener-email.md](listener-email.md) 为准；不要依照本节的 Resend 变量配置当前版本。

- 本地实现：注册验证、未验证账号拒绝登录、重发验证邮件、忘记密码；令牌摘要入库、限时且一次有效，重设密码会注销现有会话。网页与 Capacitor App 共用服务端 API。
- 邮件提供方当前实现为 Resend。启用前，需在 Resend 验证发件域名并按其控制台要求添加 DNS 记录；将 API key 和已验证发件地址设置为 RESEND_API_KEY、EMAIL_FROM，写入 VPS 私有环境文件 /etc/blackstone/service.env。不得写进代码、网页、应用包或部署归档，也不要用会回显密钥的终端命令。
- 配置时须保留环境文件中所有已有变量，只追加这两个变量；确认文件权限仍为 600 后重启 blackstone-radio.service。部署前后检查 systemctl is-active blackstone-radio、https://blkstone.net/healthz，并在真实邮箱上验证注册、验证、重发、忘记密码和重新登录。
- 当前本机无 Resend API key，发件域名 DNS 验证状态未知；生产环境未配置邮件变量，邮箱流程代码尚未发布。配置完成前不得发布此版本：否则生产注册会返回邮件服务未配置。
- 既有听众账号迁移后默认为未验证；发布前应确认用户可使用重发验证入口，且通过已验证邮箱恢复访问。不要在迁移时自动标为已验证。

## 播放器文字修正 · 2026-11-28

- 实际 current 指向 `/opt/blackstone/releases/20261128-listener1`。通过已登录宝塔终端，仅修改 `.pages-dist/app.js` 与 `index.html` 的脚本版本参数。
- 移除播放器外框顶部 `BLACKSTONE / 秋夜的回声` 重复行；精选主持人默认中文“暗地”、英文“Noir”，已填写的节目主持人优先。
- 备份 `/root/blackstone-backups/player-text-1795859095`。
- 服务器 Node 语法校验通过，正式网站刷新后确认重复行消失、主持人显示暗地；检查移动布局入口同样无该重复行。未发布本地尚未完成的 Google/邮箱验证流程，也未修改服务端或私有数据。
