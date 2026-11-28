# MySQL 数据盘部署 · v1.02

完成日期：2026-11-29，上海时间。

## 当前配置

| 对象 | 位置 |
| --- | --- |
| 20GB ext4 数据盘 | `/dev/vdb1`，挂载点 `/data` |
| 数据盘 UUID | `6441a71c-80ff-421b-96ab-01aa5e5f0c83` |
| MySQL 数据目录 | `/data/mysql` |
| 宝塔兼容入口 | `/www/server/data` → `/data/mysql` |
| MySQL 数据库 | `blackstone`，utf8mb4_bin，InnoDB |
| 应用用户 | `blackstone_app`@`127.0.0.1`，仅本库 SELECT/INSERT/UPDATE/DELETE |
| 应用文件目录 | `/data/blackstone`，权限 700，blackstone 用户 |
| 应用旧路径兼容入口 | `/var/lib/blackstone` → `/data/blackstone` |
| 线上代码 | `/opt/blackstone/releases/v1.02-mysql-20261129` |
| 私有连接配置 | `/etc/blackstone/service.env`，权限 600 |

MySQL 的 `@@datadir` 显示兼容路径 `/www/server/data/`，解析其符号链接后实际位于数据盘。已通过宝塔的数据表登记 `blackstone` 库；同事仍从电台后台登录，不使用数据库凭据。

## 迁移与验收

磁盘检查只读挂载确认空盘后，直接使用已有 ext4 文件系统，没有重新格式化。MySQL 停机复制目录并保留原目录；`/etc/fstab` 使用 UUID，MySQL 和电台服务通过 systemd 挂载依赖防止数据盘缺失时写入系统盘。MySQL 改为仅监听 `127.0.0.1:3306`。

电台停写后先做 SQLite 一致性检查、checkpoint 和独立 backup，再复制文件到数据盘。`scripts/migrate-sqlite-to-mysql.mjs` 在空库中使用事务迁移 7 张表，并按所有字段排序核对完整记录摘要；对象文件另核对大小和 SHA-256。迁移保留 1 个管理员凭据、2 个听众账号、原会话和认证日志；生产节目/商品元数据尚为空。

`server/database.mjs` 将原同步访问改为异步接口；事务使用专属连接，写入锁行保障原 SQLite BEGIN IMMEDIATE 和对象条件更新的行为。应用账号不持有 CREATE/DROP/GRANT 权限，建表由迁移管理账号执行。SQLite 模式保留用于本机测试和回滚。

检查通过：

- `node scripts/check-vps.mjs`（本机 SQLite、服务器隔离 MySQL）。
- `node scripts/check-database.mjs`（事务回滚、读隔离、参数绑定）。
- `node scripts/check-listener-database.mjs`（中文资料、重启持久化、会话数量、密码修改撤销会话、账号删除、管理员隔离）。
- `node scripts/check-native-playback.mjs`（本机原生播放接口）。
- 线上 HTTPS 健康、内容读取、注册、登录、会话与后台隔离；临时验收账号已删除。隔离测试库、测试数据库用户和临时凭据均已清理。

未重启整台服务器验证开机挂载；当前挂载、fstab 和 systemd 依赖已配置并核对。App 真机及邮件/Google 后续功能不属于本次迁移。

## 备份与回滚

迁移前 MySQL 全库逻辑备份及配置位于 `/root/blackstone-backups/mysql-data-disk-20261129-042831`；SQLite、私有环境文件、原 systemd 配置和旧发布指针位于 `/root/blackstone-backups/sqlite-to-mysql-20261129-043651`。这些路径包含私有数据，只在服务器保存，不应上传 GitHub。

旧 MySQL 数据目录为 `/www/server/data.before-blackstone-20261129-042831`；旧应用数据为 `/var/lib/blackstone.before-mysql-20261129-043651`。它们是迁移时快照，不会自动同步迁移后的写入。

回滚前先停止电台写入，备份当前 MySQL 和 `/data/blackstone/blobs`，评估迁移后新增数据；不能直接用旧 SQLite 覆盖。若确认没有新增数据，恢复备份的环境配置和服务配置、删除本次 systemd drop-in，再将 `current` 指回备份记录的旧目录，重载 systemd 并验收。若已有新增数据，先将其导回 SQLite 或修复 MySQL，避免丢失账号及上传内容。

本次未建立定时异地备份或执行整机恢复演练。
