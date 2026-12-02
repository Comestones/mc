# 网页部署

从仓库根目录执行以下命令。宿主机需要 Docker Engine 和 Compose v2。首次构建会从 npm、Go 模块代理和容器仓库下载依赖。已有 `.env` 的部署从第二行开始。

```sh
python3 deploy/init-env.py
docker compose up --build -d --wait
docker compose ps -a
```

浏览器打开 **http://127.0.0.1:8080/**。首次访问用根目录私有 `.env` 中的 `MC_SETUP_TOKEN` 创建管理员和工作区，随后登录。初始化服务 `init-bucket` 的正常终态是退出码 0。其余四个服务持续运行。没有 Python 的主机可以复制 `.env.example` 为 `.env`，分别填写六个独立随机值。示例可以使用 32 字节随机数对应的 64 位十六进制文本。

若部署环境已有供构建容器使用的 Go 模块缓存，可在生成 `.env` 后执行以下命令，并将示例地址换成实际缓存地址。MinIO 和客户端按固定源码版本及上游 go.sum 构建。

```sh
docker compose build web sync
docker compose build --build-arg GOPROXY=https://your-module-proxy.example minio
docker compose up --no-build -d --wait
```

| 服务 | 职责与数据 |
| --- | --- |
| web | Nginx 提供前端静态资源，并在同一地址代理 `/api/`、`/ws` 和 `/healthz`。默认仅发布宿主机回环端口 8080。 |
| sync | Node 使用 required 鉴权，保存账户、页面协同快照与附件元数据，代表当前用户访问私有对象。 |
| postgres | PostgreSQL 18 使用 `pg-data` 命名卷。初始化为应用创建可管理本数据库的普通角色 `mc`。 |
| minio | 私有对象保存在 `object-data` 卷。一次性初始化作业创建附件桶和仅限该桶的应用凭据。 |

## 域名与 HTTPS

将现有 TLS 反向代理指向 `127.0.0.1:8080`，保留原 Host，允许 `/ws` 的 HTTP/1.1 Upgrade，并为附件放行请求体。若反向代理位于另一主机，可将 `MC_WEB_BIND` 指定为代理可以访问的内网地址。下面的根目录 `.env` 示例适用于域名 mc.example.com。

```dotenv
MC_SYNC_ORIGINS=https://mc.example.com,https://tauri.localhost
MC_SYNC_PROXY_HOPS=2
```

修改后执行 `docker compose up -d`。浏览器与服务协同使用同源 HTTPS / WSS，无需重建前端。Windows 客户端可在“服务器设置”填写这个 HTTPS 地址。`https://tauri.localhost` 是已安装应用中内嵌界面的来源。首个管理员创建后可清空 `MC_SETUP_TOKEN`，再执行 `docker compose up -d` 应用配置。

### ECS 公网接入

本次交付的常驻站点使用开发机回环地址。待 ECS、域名及备案准备好后，部署方需要实例的 SSH 登录入口、部署授权和最终域名。SSH 私钥保存在部署方本机。将域名解析到 ECS 公网 IP，在安全组放行网站的 HTTPS 端口，并按证书签发方式开放 HTTP 端口。数据库、对象存储和同步服务继续使用 Compose 内部网络。

宿主机 TLS 代理直接接收公网流量时，Compose 网页端口保持绑定在 `127.0.0.1`。一层宿主机代理加一层容器 Nginx 对应上面的 `MC_SYNC_PROXY_HOPS=2`。宿主机 Nginx 的 HTTPS server 可使用以下位置配置：

```nginx
location / {
    client_max_body_size 32m;
    proxy_http_version 1.1;
    proxy_set_header Host $http_host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto https;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $mc_connection_upgrade;
    proxy_read_timeout 1h;
    proxy_pass http://127.0.0.1:8080;
}
```

在宿主机 Nginx 的 `http` 段添加 `map $http_upgrade $mc_connection_upgrade { default upgrade; '' close; }`。宿主机入口应覆盖客户端传入的转发地址，内部 Nginx 再追加直接对端，以便账户接口按访问者限流。直接使用容器 Nginx 时，保留默认的 `MC_SYNC_PROXY_HOPS=1`。同步服务独立对客户端开放时设置为 `0`。

从外部网络打开最终 HTTPS 域名，确认首页和 `/healthz`，再用邀请链接在两个账户间编辑同一页并下载一个附件。Windows 客户端填入相同的 HTTPS 地址即可使用这个空间。

## 验收与运行记录

仓库的 **Day 34 website acceptance** 工作流在全新的 Linux runner 构建 Compose 镜像、启动服务，并通过浏览器检查账户、邀请、协同编辑与附件等交付流程。可在 GitHub Actions 手动触发。[工作流配置](../.github/workflows/website.yml)

## 运行记录与备份

```sh
docker compose logs --tail=100 web sync postgres minio init-bucket
docker compose exec -T web wget -qO- http://127.0.0.1:8080/healthz
```

`/healthz` 应返回 `status=ok` 和 `storage=postgresql`。更新部署前，安排维护窗口、退出编辑会话并停止应用写入。下面的命令使用 Docker 命名卷和 PostgreSQL 原生转储，在当前主机创建可迁移的备份。首次使用的目录应为空。

```sh
umask 077
mkdir -p mc-backup
docker compose stop web sync
docker compose exec -T postgres pg_dump -U postgres -d mc -Fc > mc-backup/mc.dump
docker compose stop minio
docker compose run --rm --no-deps -T --entrypoint tar minio -C /data -cf - . > mc-backup/objects.tar
docker compose start minio sync web
```

将两个归档、私有部署凭据和当前代码版本存放在受控位置。恢复时在**新的 Compose 项目和空卷**中创建同名数据库和用户，关闭写入入口后用 `pg_restore -U postgres -d mc` 读入转储，将 `objects.tar` 解压到新对象卷的 `/data`。数据库恢复前须清空**新目标**中的应用表，防止与空库初始化的建表语句冲突。使用与备份一致的 MinIO 管理员及应用凭据，启动后核对登录、已保存页面和附件下载。正常停止栈用 `docker compose down`，命名卷随后可继续使用。

Compose 从 MinIO 官方最后一个安全修订版本及客户端标签构建对象存储镜像，其源码仓库现已归档。需要持续供应商支持的生产环境可接入现有 S3 服务，覆盖 sync 的 `MC_S3_*` 配置，按本部署的权限清单设置私有桶，并在自用 Compose 文件中移除本地 minio、init-bucket 和对应依赖。[MinIO 发布记录](https://github.com/minio/minio/releases/tag/RELEASE.2025-10-15T17-29-55Z) · [MinIO 客户端发布记录](https://github.com/minio/mc/releases/tag/RELEASE.2025-08-13T08-35-41Z)
