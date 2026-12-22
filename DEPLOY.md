# Orbit 私有服务器部署

这套配置面向单台 Linux 服务器，使用 Docker Engine、Docker Compose v2 和一个独立域名。默认对公网开放 HTTPS 登录页，工作台需要账号密码。若需仅允许团队网络访问，请在入口增加访问控制，并保留证书验证通路。

## 首次启动

1. 将项目源码和隐藏文件 `.dockerignore`、`.env.example` 复制到服务器上的新目录。避免复制开发机上的 `.orbit`、`.env`、`.next` 和 `node_modules`。生产环境的密钥和数据库与本地开发环境分开。
2. 将域名的 A 记录和启用的 AAAA 记录指向服务器。放行 TCP 80 和 443。UDP 443 用于可选的 HTTP/3。请勿另行映射 3000 或 5432。域名解析、端口和可持久写入的证书目录是 [Caddy 自动 HTTPS](https://caddyserver.com/docs/automatic-https) 的运行条件。
3. 在项目目录运行下列命令。生成器需要 OpenSSL，会为四个字段分别创建随机值。已有 `.env` 时命令会停止，不会覆盖原有密钥。

```sh
(
  set -euC
  umask 077
  while IFS= read -r line; do
    case "$line" in
      POSTGRES_PASSWORD=|ORBIT_DB_PASSWORD=|ORBIT_KEY=|ORBIT_ADMIN_PASSWORD=)
        value=$(openssl rand -hex 32)
        printf '%s%s\n' "$line" "$value"
        ;;
      *) printf '%s\n' "$line" ;;
    esac
  done < .env.example > .env
)
```

4. 用编辑器打开 `.env`，填写 `ORBIT_DOMAIN`，例如 `orbit.example.org`。仅填写小写域名。全局时区 `ORBIT_TZ` 默认是 `Asia/Shanghai`，各角色可单独设置。将初始管理员密码和 **ORBIT_KEY** 分别保存到受保护的密码库。保留原密钥才能解密凭证和恢复快照。手动设置数据库密码时使用十六进制，以免连接字符串出现保留字符。
5. 执行构建和启动。Web 和 Worker 共用同一份本地镜像。Docker 构建使用锁文件安装依赖并执行 `npm run build`。运行时直接启动 Next.js 和 Worker，关闭开发机的免登录模式。

```sh
docker compose config --quiet
docker compose build --pull web
docker compose up -d --no-build
docker compose ps -a
docker compose logs --tail 60 db-init web worker dump caddy
```

正常时 `db-init` 完成初始化后以状态码 0 退出。`web` 的健康检查会访问受保护的 `/api/board`，预期返回 401。`worker` 检查数据库中的心跳，超过 90 秒会报错。`dump` 检查最近 25 小时内是否有数据库归档。可检查 Caddy 配置和 TLS 入口，以下域名需要替换成实际值。

```sh
docker compose exec -T caddy caddy validate --config /etc/caddy/Caddyfile
curl --head https://orbit.example.org/
curl -sS -o /dev/null -w '%{http_code}\n' https://orbit.example.org/api/board
```

以 `admin` 和 `ORBIT_ADMIN_PASSWORD` 首次登录，在工作台修改密码。修改环境变量无法重置已创建的管理员或数据库角色。不要公开 `.env`、完整的 `docker compose config` 输出、容器环境或备份。保留 `.env` 的 0600 权限。

## 运行方式与外部服务

- `db` 使用 [pgvector 的 PostgreSQL 18 镜像](https://github.com/pgvector/pgvector#docker)。数据卷按 [PostgreSQL 18 目录约定](https://github.com/docker-library/docs/blob/master/postgres/README.md#pgdata) 挂载到 `/var/lib/postgresql`。`db-init` 创建 vector 扩展和普通登录角色 `orbit`，应用使用该角色管理业务表及 pg-boss 队列。当前选题评分使用应用中的规则算法。
- `web` 和单个 `worker` 共享 `workspace` 卷中的素材和加密快照。镜像使用 Node.js 24、Sharp、Fontconfig、Noto CJK 和 DejaVu 字体。Caddy 独立保存证书数据。更新项目时先导出备份，再重新运行构建和启动命令。保留项目名和卷，避免使用会删除卷的 `docker compose down -v`。
- 初次部署可将 OpenAI、Tavily 和 X 的密钥留空，之后在系统设置中配置。需要 AI 时请选择账号实际获准使用的模型。工作台保存服务设置后，以数据库中的配置为准。若设置 `OPENAI_BASE_URL`，确认该服务可信并支持所选模型。Worker 启动后会按角色配置采集与创作，填写密钥前先核对预算。
- 要连接 X，在应用后台登记 `https://orbit.example.org/api/oauth/callback`，替换为同一域名。使用 [OAuth 2.0 授权码与 PKCE](https://docs.x.com/fundamentals/authentication/oauth-2-0/authorization-code)，请求 `tweet.read tweet.write users.read media offline.access`。按角色授权，首次测试建议保留人工审核。在设置中确认授权范围和 [X 自动化规则](https://help.x.com/en/rules-and-policies/x-automation) 后再启用自动发布。
- 如需 S3，首次启动前填好桶名、区域、服务地址和仅可访问该桶 `orbit/` 前缀的读写凭证。切换存储不会自动迁移已有素材。对象存储需独立设置版本与异地备份。

## 每日备份

| 位置 | 内容 | 保留方式 |
| --- | --- | --- |
| `worker:/var/lib/orbit/backups/YYYY-MM-DD.orbit` | 加密的业务快照，包含成员、历史、授权和本地素材。使用 S3 时只保存素材索引 | 按 UTC 日期每天一份，需监控磁盘和管理旧文件 |
| `dump:/dumps/orbit-YYYY-MM-DD.dump` | PostgreSQL 自定义格式归档，含任务队列，不含素材文件 | 启动后和每小时检查一次，每个 UTC 日期生成一次。新归档通过目录检查后清理已满 14 天的同类归档 |

PostgreSQL 归档本身未加密。请把导出目录放在受保护的加密磁盘，并将备份异地保存，密钥与归档分开保管。以下命令补齐当天缺少的业务快照，并将两类文件复制到宿主机。已有当天快照时不会覆盖。

```sh
umask 077
mkdir -p /srv/orbit-export
docker compose exec -T worker node --import tsx scripts/backup.ts
docker compose cp worker:/var/lib/orbit/backups/. /srv/orbit-export/
docker compose cp dump:/dumps/. /srv/orbit-export/
```

## 在隔离的新环境恢复

优先使用 `.orbit` 快照。以下示例使用新的 Compose 项目名 `orbit-rescue` 创建独立卷。请准备原来的 `ORBIT_KEY`、原账号的登录密码，以及使用 S3 时对应的对象副本。若从本地免登录模式迁移，先在原工作台为管理员设置密码，再使用包含该密码记录的快照。请将示例快照路径换成实际文件。

```sh
docker compose -p orbit-rescue build web
docker compose -p orbit-rescue up -d --wait db
docker compose -p orbit-rescue run --rm --no-deps db-init
docker compose -p orbit-rescue run --rm --no-deps -T web sh -ec \
  'umask 077; cat > /tmp/restore.orbit; node --import tsx scripts/backup.ts /tmp/restore.orbit' \
  < /srv/orbit-export/YYYY-MM-DD.orbit
docker compose -p orbit-rescue run --rm --no-deps -T web node --import tsx --input-type=module -e \
  'import { read, pool } from "./lib/db.ts"; const w = await read(); console.log({roles:w.roles.length, drafts:w.drafts.length, paused:w.settings.paused}); await pool.end()'
```

恢复脚本只接受空业务库。它会全局暂停发布，并将原先已排期、发送中的任务标记为待核对。检查输出中的 `paused` 为 `true`。演练到这里即可结束，通过 `docker compose -p orbit-rescue down` 停止隔离实例并保留数据。

正式切换前，停止原环境的 Worker 和 Caddy，确保没有其他实例继续运营同一批账号。先在恢复项目启动 Web 和 Caddy，登录检查历史、素材、账号授权、近期发送记录和预算。确认无误后再启动 Worker，逐条核对待确认的稿件，最后按需恢复发布。全局发布暂停期间，采集和创作仍可能运行。

```sh
docker compose -p orbit-rescue up -d --no-build web caddy
# 登录核对后执行
docker compose -p orbit-rescue up -d --no-build worker dump
```

只有原始 `.dump` 时，先在另一套隔离数据库中使用 [pg_restore](https://www.postgresql.org/docs/18/app-pgrestore.html) 做数据核对。以下命令仅启动独立数据库。归档可能包含过期的登录会话、队列及已在外部成功发送的任务，因此不要把应用或 Worker 直接连到该副本。

```sh
docker compose -p orbit-audit up -d --wait db
docker compose -p orbit-audit exec -T db pg_restore -U postgres -d orbit \
  --exit-on-error --no-owner --no-privileges < /srv/orbit-export/orbit-YYYY-MM-DD.dump
docker compose -p orbit-audit exec -T db psql -U postgres -d orbit \
  -c 'SELECT kind, count(*) FROM records GROUP BY kind'
```
