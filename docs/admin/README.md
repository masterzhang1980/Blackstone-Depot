# 黑石内容管理 · 2026-11-27

## 2026-12-10 · 节目封面要求（v1.20 本地已实现，待部署）

节目封面为正式发布必填项，未上传可以保存草稿，但不能发布。上传入口保留；收听页面暂不调整，展示封面的界面留到下一阶段。此要求优先于下方历史说明。


## 使用入口

- 正式地址（部署并配置后）：`https://blkstone.net/admin/`
- 当前本机后台：`http://127.0.0.1:8788/admin/`
- 本机前台：`http://127.0.0.1:8788/#radio`，商店：`http://127.0.0.1:8788/#store`。
- 启动：在 blackstone-v2 执行 `node scripts/admin-local-server.mjs`。
- 名称：黑石 · 内容管理。不需要另买域名。

本机测试数据在 `.admin-local/`，与原预览端口 8765 和正式私有 R2 分开。服务器只监听 127.0.0.1，并校验 Host、随机 HttpOnly 会话及写入来源；此服务不能用于正式公网部署。测试数据不会自动复制到正式站。当前没有导入任何已有音频或测试商品。

## 已实现

1. 电台：六频道、期号、中英文标题和介绍、主持人、整期 MP3、自有封面、保存草稿、发布、下架。
2. 草稿与已发布版本分开，修改草稿不影响公开版本；同频道期号唯一。发布后的期号和频道不可改动，避免收听地址错位。
3. 商店：实体 / 数字商品、双语说明、价格与币种、商品图片、可售 / 售罄、配送或交付说明、经允许的 HTTPS 外部结账链接。
4. 前台商店使用公开内容接口，只读取已发布版本。没有结账入口时不展示购买按钮。无图商品展示编号。网页和手机网页预览共用数据。
5. 用户名册：邮箱、显示名称、角色、启用 / 停用、内部备注。后台权限由服务器强制校验；站点所有者只能通过部署配置调整。
6. 最近 200 条操作记录；每次内容变更前保存不可变的私有状态快照。通过 R2 ETag 条件写入阻止多人静默覆盖。
7. 服务端签名身份验证、请求来源校验、管理员角色隔离、上传大小及文件头校验、私有音频、禁止 SVG/HTML 上传。
8. 下架节目后拒绝新的音频请求，不回退到旧示例。已传到浏览器的音频不能远程收回，也无法承诺绝对禁止录制或提取。

## 身份与权限

后台不存密码。正式环境使用 Cloudflare Access，应用服务器用 jose 验证 Access JWT 签名、有效期、issuer、audience，再检查管理员名册。必须配置带多因素验证的身份提供商；邮箱 OTP 单独使用不等于已经启用双重验证。

| 角色 | 后台访问 | 管理范围 |
| --- | --- | --- |
| 站点所有者（ADMIN_EMAILS） | 允许 | 全部；由部署配置指定，页面不能修改 |
| 管理员 | 允许 | 节目、商品、用户名册、审计 |
| 节目编辑 | 允许 | 节目；看不到商品、用户名册和审计内容 |
| 商店管理 | 允许 | 商品；不能改节目或人员权限 |
| 听众、创作者、版主 | 不允许 | 当前只是名册角色，尚未连接正式听众服务 |
| 已停用 | 不允许 | 下一次 API 请求生效 |

仅添加用户资料不会发送邀请、创建密码或自动放行 Cloudflare Access。新后台成员需要同时加入 Access 策略。当前正式听众登录、用户收听历史 / 收藏 / 社区数据同步尚未接入；页面本机体验身份不能用作服务端身份。后台明确标出该状态，没有虚构用户、收听统计和订单。

## 正式部署

当前正式站已迁至海沫云 VPS，采用邮箱与独立密码登录。下方 Cloudflare 流程为保留的替代部署方案，不代表当前线上配置。VPS 的最新状态见 `../deployment/server-install.md`。


沿用 Cloudflare Pages + 私有 R2，无需单独维护一台 CMS 主机。请在项目根目录运行构建，保留 `functions/` 和 `server/` 随项目参与 Functions 打包。

1. 先创建 Access 自托管应用，覆盖 `blkstone.net/admin`、`blkstone.net/admin/*`、`blkstone.net/api/admin/*`。使用同一应用的 audience。允许列表只包含实际管理成员，启用多因素验证策略。不要设置 Everyone / Bypass。
2. 在 Pages 环境变量 / Secret 中配置：
   - `CF_ACCESS_TEAM_DOMAIN`：团队的 `xxx.cloudflareaccess.com` 域名，不含协议或路径。
   - `CF_ACCESS_AUD`：该 Access 应用的 audience。
   - `ADMIN_EMAILS`：站点所有者邮箱，多个用逗号分隔。
   - `STORE_CHECKOUT_HOSTS`：允许的商户结账域名，精确匹配，默认 `buy.stripe.com`。
   - `RADIO_SESSION_SECRET`：至少 32 字节随机密钥，沿用现有配置。
   - `RADIO_AUDIO`：私有 R2 绑定，已有 wrangler.jsonc 声明。
3. Preview、Production 和 pages.dev 备用入口都要配置；即使遗漏 Access，应用没有有效 JWT 也会拒绝后台。不要将受保护 HTML 缓存为公共响应。
4. 运行 `python3 scripts/build-overseas-web.py` 和下面的检查。使用现有 Pages 部署流程发布 `.pages-dist` 与 Functions。不要部署 `scripts/admin-local-server.mjs`、`.admin-local` 或本机音频。
5. R2 保持关闭公开访问。为 `cms/history/` 制定备份保留策略，并定期导出到独立私有备份。设置费用提醒及 `/api/admin/upload` 速率限制。首次上线应实测 Access 登录、多因素验证、上传较大 MP3、拖动进度、发布 / 下架和备用域名拒绝访问。
6. 正式支付使用商户提供的支付链接。此版本没有自建购物车、订单库、退款、税费或自动数字文件交付；实物运费与地址采集、数字文件交付必须在商户服务里配置并实际完成一笔测试订单后再开放购买。

不提供预设密码，不将邮箱白名单、密钥或云令牌放入前端 JS。用户已确认站点所有者邮箱为 `chenxingfu@gmail.com`，已写入服务端 Wrangler 配置的 `ADMIN_EMAILS`。这只是待部署配置；Access 团队域名和应用 audience 尚未配置，后台继续保持关闭，当前未正式部署。

### 2026-11-27 部署进度

- Cloudflare 控制台已由用户本人完成登录。后续查看项目被浏览器自动权限审核连续超时阻断，未确认云端项目、Access 或 R2 状态，也未执行云端配置和发布。
- 公开 DNS 查询确认 `blkstone.net` 的 NS 为 `dns23.hichina.com`、`dns24.hichina.com`；本机当时无法解析站点，`www.blkstone.net` 查询返回 NXDOMAIN。不能据此视为已完成站点接入。
- 62 个公开文件已重新构建，确认不含管理员邮箱和节目音频；管理员权限与身份验证检查通过。
- Cloudflare 官方 Wrangler 4.168.0 已在临时目录安装；`pages functions build` 成功编译完整 Worker，验证 `server/` 与 jose 的导入可打包。尚未执行实际部署。

## 存储与限制

- `cms/state.json`：私有节目、商品、用户及近期操作记录。
- `cms/history/<timestamp>-<uuid>.json`：私有内容快照。并发失败的保存可能也保留候选快照；恢复时先核对时间与操作者，不能把最新文件直接视为最后提交。
- `uploads/<uuid>.<ext>`：随机命名、不可覆盖的 MP3 / JPG / PNG / WebP。
- 音频 ≤ 90MB；封面 ≤ 6MB；后台每类最多 1000 条记录，总 manifest ≤ 4MB。文件头检查不是完整恶意文件扫描。大规模用户、订单和分析需要数据库，不能用当前名册替代。
- 未使用上传文件暂不自动清理，防止错误删除仍被版本引用的文件；需后续根据保留策略离线清理。
- 原生微信小程序仍是此前的本机数据版本，尚未接入这个后台接口；手机网页共用后台。正式连接小程序需要配置请求域名和身份服务。

## 开源选型与来源

核验日期：2026-11-27。GitHub 官方仓库接口确认 Tabler、jose、Payload、Directus 均未归档。选择 Tabler 作为界面组件，复用已存在的 Cloudflare 部署，避免另起一个完整 CMS 运行环境。

- Tabler：https://github.com/tabler/tabler ，MIT。只使用本地 CSS，不从第三方 CDN 加载脚本。
- jose：https://github.com/panva/jose ，MIT。使用官方发布包的 Web API 实现验证 JWT；没有自行编写签名算法。
- 考察：Payload https://github.com/payloadcms/payload （MIT）；Directus https://github.com/directus/directus （官方仓库标注非标准许可证，未据此选用）。
- 官方发布包的版本、来源、完整性摘要见 `open-source-lock.json`。下载时核对 npm integrity；这不等于完成第三方安全审计，也不能保证不存在漏洞。
- 依赖固定：Tabler 1.7.5，jose 6.2.18。保留许可证。本项目应定期关注上游安全公告与升级。
- Cloudflare 官方参考：`https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/`；`https://developers.cloudflare.com/r2/api/workers/workers-api-reference/`。此次命令行抓取这两页返回 403，未将其作为已验证最新平台限制的证据。

## 验证

- `node scripts/check-admin.mjs`：真实 RSA 签名 JWT（本机生成测试密钥）、过期 / audience 错误 / 伪造请求、CSRF、角色限制、停用、草稿保密、上传限制、支付域名允许列表、发布 / 下架、音频 Range、并发冲突、快照。
- `node scripts/check-protected-radio.mjs`：原有音频会话和私有发布包检查。
- `node scripts/check-web-playback.cjs`、`node scripts/check-web-publish.cjs`、`node scripts/check-miniprogram.cjs`：既有业务回归。
- 浏览器已确认：后台总览可打开，节目 / 商品编辑字段可见，实体与数字商品类型及结账、交付字段齐全。用户权限列表浏览器检查被自动审批拦截，未执行；前台商店未完成浏览器实测。
- 实际现有 MP3 的浏览器上传被自动审批拦截，未执行；需要用户确认该文件上传测试。测试脚本的内存文件通过不能替代真实音频上传、Cloudflare 或真机验收。

- 截图保存 / 标记交付也被自动审批拦截，本轮没有生成截图。后台已打开，可通过本机链接重新进入。

### VPS 独立密码部署 · 2026-11-27

- 正式入口 `https://blkstone.net/admin/`，未登录跳转 `/admin/login`。账号为已授权邮箱，不使用宝塔账号。所有者邮箱通过服务器私有配置指定。
- 所有者首次设置密码：服务器私有控制台生成一次性链接。用户自行填写密码；链接 24 小时有效、仅一次使用，不写入文档。
- 添加同事：用户与权限 → 添加资料 → 启用「节目编辑」或其他管理角色 → 保存 → 密码设置链接。由管理员私下交给本人，不自动发邮件。新链接使旧邀请失效；新密码设置成功后旧会话失效。停用账号会撤销会话及邀请，重新启用也不会复活旧会话。
- 密码使用随机盐与 scrypt（N=32768,r=8,p=1）校验，不保留明文。会话随机令牌仅存摘要，Secure/HttpOnly/SameSite=Strict，8 小时失效；来源校验及 IP 尝试限流。当前未实现双重验证。
- 私有数据 `/var/lib/blackstone`，SQLite 保存元数据、密码校验值、邀请和会话摘要；不可变音频/图片存放 blobs，使用 SQLite 事务提交对象指针，ETag 冲突检测保留。目录 700、文件 600。不要将此目录移动到网站根目录。
- 运行 `blackstone-radio.service`，仅监听 127.0.0.1:8790，通过宝塔 Nginx 代理；独立低权限系统用户，系统目录只读，数据库目录可写。
- `node scripts/check-vps.mjs` 验证登录、一次性邀请与并发重放拒绝、权限、CSRF、上传/发布、私有音频 Range、停用/重新启用、改密/退出、持久存储和限流。样本为内存测试数据；不代表真实节目已上传，也不代表已完成手机实机测试。
- 正式节目、商品数据为空，用户需上传并发布有权使用的内容后才能收听。论坛/听众账号仍为原有本机体验数据，未接入正式身份服务；支付/订单/数字交付尚未完成。

## 播客 RSS 分发（v1.20）

电台节目页显示全站订阅地址和已分发期数。打开该期编辑，确认有权在站外分发后勾选「同步到公开 RSS」，保存并发布。仅保存草稿不会改变公开范围。历史节目无需重新上传文件。取消勾选并发布修改可保留官网收听，停止 RSS 分发。整期下架也会关闭公开音频。平台缓存和已下载副本可能仍然存在。

在服务环境中单独设置 `PODCAST_OWNER_EMAIL`，仅使用同意公开的联系邮箱。未设置时不从管理员资料中自动取值。订阅源中至少有一期时才显示此邮箱。电台总封面使用官网品牌图，单集 JPG 或 PNG 封面随节目提供，WebP 单集沿用总封面。

首次认领前从公网检查 `https://blkstone.net/rss.xml`、总封面、单集链接及 MP3 的 HEAD 和分段播放。确认有可公开的单集后，使用长期运营账号向目标平台提交同一订阅地址，按平台提示验证。平台抓取和审核独立于官网发布。
