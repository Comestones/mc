# 本机网站与浏览器验收

`local-site.mjs` 在独立目录中运行 PostgreSQL、MinIO、mc_sync 和 Nginx。默认仅监听回环地址，使用生产 Web 构建和部署用 Nginx 路由。需要 Node 22.18 或更新版本、Linux PostgreSQL 二进制、MinIO、Nginx 和基于 Chromium 的浏览器。安装 mc_web、mc_sync 和 qa 各自锁定的 npm 依赖。

从仓库根目录构建同源网站。

```sh
npm --prefix qa run build:site
```

配置可执行文件的位置。若 PostgreSQL、MinIO、Nginx 已在 PATH 中，前三个变量可以省略。

```sh
export MC_PG_BIN=/path/to/postgresql/bin
export MC_MINIO_BIN=/path/to/minio
export MC_NGINX_BIN=/usr/sbin/nginx
export MC_QA_BROWSER=/opt/microsoft/msedge/msedge
node qa/local-site.mjs --check
```

验收模式在临时目录创建空库、独立对象桶和随机一次性凭据。浏览器以独立会话运行所有者和受邀成员流程，结束后关闭进程并删除本轮临时数据。已有数据库、个人浏览器配置和已有工作区均不参与测试。

需要可反复使用的本机站点时执行 `node qa/local-site.mjs`，打开 `http://127.0.0.1:3080/`。初始化密钥保存在仅本机用户可读的 `.mc-site/setup-token`。在终端按 Ctrl+C 正常停服，随后以相同命令和数据目录启动即可恢复。可以用 `MC_SITE_DATA` 指定数据目录，`MC_SITE_PORT` 指定网站端口，`MC_SITE_DIST` 指定 Web 构建目录。网站使用端口 N，API、PostgreSQL、MinIO 和 MinIO 控制台预留 N+100、N+200、N+300、N+400。正式部署使用仓库根目录的 Compose 配置。
