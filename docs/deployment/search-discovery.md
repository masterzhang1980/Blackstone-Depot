# 搜索收录准备

2026-11-30：v1.11 添加首页静态介绍、规范网址、WebSite 结构化数据、robots.txt 与 sitemap.xml。所有 User-Agent 返回相同公开 HTML；播放器初始化后正常替换介绍。没有给爬虫放开音频或后台权限。

站点地图只列出当前真实可访问的公开页面：

- https://blkstone.net/
- https://blkstone.net/app

账号、管理接口、音频及安装包不在地图中。robots 不是访问控制，原有鉴权仍负责保护数据。频道和社区目前使用 hash 路由，不把它们伪装成可单独索引的服务端页面；以后有真实公开节目详情时再增加独立 URL。

构建沿用已发布的 Android 包：

```sh
BLACKSTONE_MOBILE_RELEASE_DIR="$PWD/native-app/output/distribution" python3 scripts/build-overseas-web.py
node scripts/check-search.mjs
```

百度侧仍需站点所有者登录 https://ziyuan.baidu.com/ ，添加并验证 https://blkstone.net ，使用账号实际提供的链接提交／站点地图／抓取诊断功能。验证文件或验证码必须来自当前账号，不能编造；提交密钥不写入 Git 或页面。若需上传验证文件，取得官方文件后按发布流程添加。

本轮百度 site 查询触发安全验证，未取得可用结果，不能据此认定收录数为零。官网返回 200 且没有 noindex，不代表百度爬虫实际访问成功。站长后台抓取诊断及服务端访问日志可进一步确认；提交成功也不等于已收录，不承诺收录时间或排名。

部署证据保存在 output/search-v1.11/ 。
