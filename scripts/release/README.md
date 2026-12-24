# 黑石电台：本机发版

只在明确发布指令下运行。不是定时任务，普通编辑、提交或推送不触发上线。使用本机已有安卓签名身份，私钥不得入库或上传。保留 output/release-v*-all 的服务器回执、校验和上一个目录。

1. 在已验证线上提交运行 `python3 scripts/release/next.py --zh '中文说明' --en 'Release notes'`，原生变化加 `--native`。创建新分支、递增版本和 Build、填写更新说明。审核代码及版本信息，提交本批变动。
2. `python3 scripts/release/publish.py publish` 构建、校验、上传、隔离启动、切换、在线验证并保存回执。初次先用 `prepare`，然后在本机终端运行 `enable-and-publish`，SSH 提示时由机主输入一次服务器密码，脚本不保存密码。重试已备包用 `retry`，只复查用 `verify`。没有公网核验文件不得称为已发布。生产主分支与标签按 AGENTS.md 在验收后处理。
3. 专用 SSH 密钥保存在本机 `~/.config/blackstone/publish`，服务器只接受带 restrict、强制命令的该公钥，仅支持 status 与 publish，无交互 shell 或转发。撤销时由管理员删除 /root/.ssh/authorized_keys 中对应的 blackstone-publish 行。接收端限制固定文件、社区服务固定散列、递增版本与上一回执；其他服务端、管理后台、资产或接收脚本变更需单独审核。服务器验证失败切回原目录；如上线后需回退界面，须用更高 Build 重发已知良好的代码。
4. Build 26 起，安卓非计费网络预取签名 APK 作为传输容器。签名票据绑定版本、Build、最低兼容 Build、长度和 SHA-256；兼容时只提取 assets/public，不加载 APK 中的原生代码，首次试运行未就绪回退。低于最低 Build 或试运行失败的设备改走系统确认安装。禁止降低最低兼容 Build。冷启动、断网、回退和系统安装需另做真机验收。
