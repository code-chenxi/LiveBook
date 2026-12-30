# 协作操作手册

> 本文件收纳 `AGENTS.md` 中**只在执行某类操作时才需要**的命令、路径与数值表。
> 规则本身（禁止项、必须项、核对清单）一律留在 `AGENTS.md`，此处只放可照抄的命令与易过期数值。
> 与代码冲突时以代码为准；本文档随 `AGENTS.md` 同步维护，新增操作细节写这里而不是正文。

## 1. 隔离工作区与分支

对应 `AGENTS.md` 3.1 与 3.2。

### 1.1 从 Issue 建分支

首选 GitHub Issue 页面右侧 Development 区域的「Create a branch」。该区域没有入口时，用 API 建 ref（需 `contents` 读写权限）：

```bash
# 中文分支名直接内联会因 JSON 转义报 Problems parsing JSON，改用文件传参
python -c "
import json, subprocess
sha = subprocess.check_output(['git','rev-parse','origin/main']).decode().strip()
json.dump({'ref':'refs/heads/<分支名>','sha':sha},
          open('.ai-tmp/ref.json','w',encoding='utf-8'), ensure_ascii=False)"
curl -s -X POST -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \
  https://api.github.com/repos/<owner>/<repo>/git/refs --data-binary @.ai-tmp/ref.json
```

API 不可用或令牌缺写权限时，在隔离工作区内本地推送：

```bash
git fetch origin && git push -u origin <分支名>
```

两条路径建完都用 `git ls-remote --heads origin` 核对远端存在。

### 1.2 建与删工作区

```bash
# 分支已存在
git fetch origin
git worktree add .worktrees/<分支名> <分支名>

# 分支尚未建立，从最新 main 一次建好
git worktree add .worktrees/<分支名> -b <分支名> origin/main
```

合并后清理：

```bash
git worktree remove .worktrees/<分支名>
git branch -d <分支名>
git push origin --delete <分支名>
git worktree prune
```

清理验收：`git worktree list` 只剩主工作区；`git branch` 与 `git ls-remote --heads origin` 都不含该分支；`.worktrees/` 下不再有该目录。

删除远端分支也可走 API：

```bash
curl -s -X DELETE -H "Authorization: Bearer $TOKEN" \
  "https://api.github.com/repos/<owner>/<repo>/git/refs/heads/<url-encoded-分支名>"
```

### 1.3 评审评论格式

对应 `AGENTS.md` 6.1；每次结论追加评论，最后一次通过评审应明确“无未验证项”。

示例：

```markdown
## 评审结论

- 结论：通过
- 核对项：编码自查无匹配；分支名与提交信息符合规范
- 遗留问题：无
- 下一步：合并入 main，确认 Issue 自动关闭
```

## 2. 编码与乱码自查

对应 `AGENTS.md` 第 5 节。

```bash
# 全仓扫描（AGENTS.md、playbook 与 PR 模板把检查字符当样例写在正文，需排除）
grep -rIn --exclude-dir=.git --exclude=AGENTS.md --exclude=pull_request_template.md \
  --exclude=agent-playbook.md --exclude-dir=backup -E '锟斤拷|烫烫烫|\?\?\?|�' .

# 暂存区扫描
git diff --cached -- ':!AGENTS.md' ':!docs/shared/agent-playbook.md' \
  ':!.github/pull_request_template.md' ':!backup/**' | grep -n '�'

# 新文件编码确认
file -b <path>   # 输出应含 UTF-8
```

`.gitattributes` 顺序不可调换：先 `* text=auto eol=lf`，再逐类声明 `binary`。Git 后匹配者覆盖先匹配者，顺序颠倒会让图片等二进制被行尾转换破坏。新增二进制类型（图片、字体、压缩包、jar、dump）必须补进 binary 段。

## 3. SQL 验证与注释核对

对应 `AGENTS.md` 8.7 与 9.2。

### 3.1 独立验证库

建 `livebook_verify_<Issue编号>`，先执行 `sql/postgres/` 四个框架脚本，再连续两次执行 `livebook_schema.sql`（第二次只允许 NOTICE），再连续两次执行 `livebook_migration.sql`（两次 exit=0）。验证完删除该库。

“空库”指已执行四个框架脚本的库，不是裸库；`pg_trgm` 由 schema 文件自行 `CREATE EXTENSION IF NOT EXISTS`。

### 3.2 注释完整性自查

两条查询结果必须为空：

```sql
SELECT c.relname
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
LEFT JOIN pg_description d ON d.objoid = c.oid AND d.objsubid = 0
WHERE n.nspname = 'public' AND c.relkind = 'r' AND d.objoid IS NULL;

SELECT c.relname || '.' || a.attname
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
LEFT JOIN pg_description d ON d.objoid = c.oid AND d.objsubid = a.attnum
WHERE n.nspname = 'public' AND c.relkind = 'r' AND d.objoid IS NULL;
```

## 4. 构建与验证命令

对应 `AGENTS.md` 8.10。

| 范围 | 命令 |
|---|---|
| 后端编译 | `cd livebook-server-java && ./mvnw -DskipTests compile`（网络受限用 `mvn -o`），产物在 `target-maven/` |
| 后端模块 | `./mvnw -pl livebook-modules/livebook-core -am -DskipTests compile` |
| 后端单测 | `./mvnw -pl livebook-modules/livebook-core -am test` |
| 前端全套 | `pnpm install && pnpm lint && pnpm test && pnpm build:prod` |
| 前端 e2e | `pnpm test:e2e`（Playwright smoke，需站点与后端可用） |

前端改动若涉及页面，另跑 `pnpm test:e2e`；涉及交互的还需真实浏览器走通主路径、空态与异常态，截图放 `.ai-out/`。

**后端改动必须重建镜像再验证**：`docker compose up -d` 不会自动加载新 jar，需 `docker build -t livebook/server:6.0.0 livebook-admin/` 后 `docker compose up -d app`，否则验证的是旧代码。

### 4.1 Go 工程构建与验证
对应 Issue #276（基础）、#307（运行时）与 #308（后台登录）。版本以技术基线与 `livebook-server-go/go.mod`、`Dockerfile` 为准；后台登录与会话、审计日志/在线会话/缓存监控已交付，前台业务和其余后台业务接口仍未交付，完整 UI 接 Go 须各业务阶段验收，设计见第 13 节。

在对应 Issue worktree 的 `livebook-server-go/` 下执行：

```bash
gofmt -w cmd internal
go vet ./...
go test -count=1 ./...
CGO_ENABLED=1 go test -race -count=1 ./...
docker build --target test -t livebook/go-verify-<Issue编号>:6.0.0 .
docker build --target runtime -t livebook/server-go:6.0.0 .
```

宿主机没有 Go 时，`test` 阶段在容器内执行格式、静态检查、普通和竞态测试；它安装竞态检查所需 C 编译器。`runtime` 阶段输出静态二进制和 CA 证书，用户为 `65532:65532`。并行任务应使用包含 Issue 编号的验证镜像 tag 和独立 Compose 项目、端口，不能覆盖其他任务的验证资源。

`GET/HEAD /health/live` 仅表示进程存活；`/health/ready` 用 2 秒超时分别探测 PostgreSQL 与 Redis，任一失败即 HTTP 503，进程启动时同样失败关闭。未知业务路径返回 HTTP 404。

后台登录需要 v35 迁移（`livebook_admin_auth_state` 与 `sys_user` 触发器）和与 UI `VITE_APP_RSA_PUBLIC_KEY` 配对的 `LIVEBOOK_GO_API_DECRYPT_PRIVATE_KEY`；未配置私钥时服务拒绝启动。验证码开关沿用 `CAPTCHA_ENABLE`/`CAPTCHA_TYPE`。登录会话键 `livebook:go:admin:session:`，验证码答案键 `global:captcha_codes:`（与 UI e2e 一致）。真实验收至少覆盖：验证码一次性、错误码、正确登录、`getInfo`/`getRouters`、登出后 401、前台账号拒绝、`clientid` 不匹配 401，以及直接更新 `sys_user` 模拟 Java 停用/改密后的吊销。存储配置全部来自环境变量（变量表见 [Go README](../../livebook-server-go/README.md)），密码不得写进命令行参数；`--help` 只列 HTTP flags。SIGTERM/SIGINT 执行优雅退出，期限届满关闭活动连接并返回错误；监听异常也须释放活动连接，退出时关闭连接池。

后台菜单与权限（#309）：`/system/menu/**` 按 UI 实际调用逐条开放，`list`/详情/新增/修改/删除要求超管角色与对应 `system:menu:*` 权限，`treeselect`/`roleMenuTreeselect` 只要求 `system:menu:query`。验收至少覆盖超管 200、受限账号 403、未登录 401、未知两段路径 404、级联删除后 `sys_role_menu` 同步清理，隔离库与端口的取法见第 9.1 节。

公告、站内消息与 SSE 推送（#314）：`/system/notice` 的列表/详情/新增/修改/删除要求对应 `system:notice:*` 权限；`/resource/message` 的 `box`/`page`/`read`/`unreadCount`/`close` 只要求登录；SSE 入口额外接受 UI 拼接的 `Authorization` 与 `clientid` 查询参数，连接只登记在 Go 进程内。已读记录写框架表 `sys_message_read`，该 DDL 由 #263 补充，未合入前新库消息接口返回 503。设计与验证记录见[公告消息与推送记录](../livebook/go-notice-push-plan-20261205.md)。

用户与角色（#311）：`/system/user/**`、`/system/role/**` 按 UI 实际调用开放分页、详情、增删改、启停、重置密码、`authRole`、角色菜单授权与数据范围、用户筛选部门树；`resetPwd` 正文复用登录的 RSA/AES 解密器。停用、改密、重置、删除只写 `sys_user`，吊销版本由 `trg_sys_user_admin_auth_state` 推进。验收至少覆盖超管 200、受限账号 403、未登录 401、超管用户/角色写保护、唯一性与数据范围文案、长整数序列化、`/system/user/` 与 `/system/user/getInfo` 并存不冲突，以及 Go 写入后旧后台 token 失效，见[实施记录](../livebook/go-user-role-plan-20261205.md)。

客户端与个人资料（#312）：`/system/client` 的分页/详情/新增/修改/删除/`changeStatus` 按 UI 实际调用开放，权限为 `system:client:list|query|add|edit|remove`；`clientKey` 与 `clientId` 唯一，`clientId` 由 `md5(clientKey+clientSecret)` 生成，写入后只删除 Java `sys_client` 缓存。`/system/user/profile` 的读取/修改只要求后台会话，`updatePwd` 复用登录 RSA/AES 解密器且只写 `sys_user.password`，吊销版本由触发器推进；前台账号与请求体 `userId` 均不生效。`export` 与头像上传端点未纳入：头像走已交付的 `/resource/oss/upload`，`export` 保持 404；Go 后台仍拒绝非空 `access_path`/`ip_whitelist` 客户端，本 Issue 不放宽。见[实施记录](../livebook/go-client-profile-plan-20261205.md)。

真实验收与边界见[基础工程记录](../livebook/go-backend-foundation-plan-20261204.md)与[运行时记录](../livebook/go-runtime-adapter-plan-20261205.md)。涉及业务与 UI 的后续阶段继续执行第 9.1 节隔离与 AGENTS 的真实 HTTP/浏览器验收，不能用存活探针代替业务验证。
审计与监控端点（登录/操作日志、在线会话、缓存监控）见[审计监控记录](../livebook/go-audit-monitor-plan-20261205.md)；强退只接受 Go 后台会话摘要键，验证时须用假键确认 Java 与前台的 Redis 键未被删除。真实验收与边界见[基础工程记录](../livebook/go-backend-foundation-plan-20261204.md)与[运行时记录](../livebook/go-runtime-adapter-plan-20261205.md)。涉及业务与 UI 的后续阶段继续执行第 9.1 节隔离与 AGENTS 的真实 HTTP/浏览器验收，不能用存活探针代替业务验证。

## 5. Sa-Token 升级验证清单

对应 `AGENTS.md` 8.3。1.x 内部升级与大版本升级都逐项执行：

| 检查项 | 做法 | 通过标准 |
|---|---|---|
| 编译 | `cd livebook-server-java && ./mvnw -DskipTests compile` | BUILD SUCCESS |
| 登录/登出 | 真实调用 `/auth/login`、`/auth/logout` | 返回 token，登出后旧 token 失效 |
| 并发登录 | 同账号两次登录 | 符合 `is-concurrent: true`，不误踢 |
| 权限校验 | 无权限账号调用 `livebook:book:add` | 返回 403；未登录返回 401 |
| Redis 会话 | 登录后查 `sa-token:*` 键 | 键存在且可读 |
| 前端联调 | `pnpm test:e2e`（含 `admin-login` 用例） | 通过 |
| 记录 | PR 写明升级前后版本、变更点与回滚方式 | 可复现 |

## 6. livebook-ui 升级重放清单

对应 `AGENTS.md` 8.2。升级前导出本地定制清单，只重放清单，不整目录覆盖：

```bash
git diff <上游基线> -- livebook-ui
```

本地定制点只有两处：

| 位置 | 定制内容 |
|---|---|
| `src/views/livebook/`、`src/api/livebook/` | LiveBook 前台与后台全部页面及接口封装 |
| `.env.*` 与 `vite.config.ts` | 站点名与标题、前台 `client id`、`VITE_APP_BASE_API`（`/dev-api`），`/dev-api` 与 `/livebook/media` 代理 |

升级后必须通过 `pnpm install`、`pnpm lint`、`pnpm test`、`pnpm build:prod`、`pnpm test:e2e`，并人工走通登录、LiveBook 后台与前台关键页。新增或升级依赖在 PR 说明用途与影响，并回写 `docs/shared/technical-baseline.md` 版本号。

## 7. OCR 接口口径

对应 `AGENTS.md` 8.4 与 `HANDOFF.md` 3.3。

- 不再自建 OCR 推理服务，也不维护本地模型缓存；第三方供应商与适配器在 #63/#64 落地前选定。
- Java 侧负责页面渲染、任务调度、超时重试与结果归一化入库；密钥只从环境变量读取。
- 历史 PP-StructureV3 设计已归档到 `docs/livebook/history/ocr-service-20261125.md`，不得作为现行方案引用。

## 8. GitHub 域名 DNS 污染兜底

对应 `AGENTS.md` 11.1.1。

判定：`curl -s -o /dev/null -w "%{http_code}" https://api.github.com` 返回 200，而 `nslookup github.com` 解析到陌生 IP，且 `git fetch` 报 `Connection was reset` 或 `Could not connect to server`。

```bash
# 只允许作为单次命令的 -c 参数，不得写入 git config、远端 URL 或脚本
git -c http.curloptResolve=github.com:443:140.82.112.4 fetch origin --prune
```

候选 IP：`140.82.112.4`、`140.82.112.3`、`140.82.113.3`、`140.82.116.3`、`20.205.243.166`。其中 `140.82.112.4` 在实测网络下常可用，可优先尝试；IP 会变化，失效时重新探测。

多 IP 轮流尝试：

```bash
for ip in 140.82.112.4 140.82.112.3 140.82.113.3 140.82.116.3 20.205.243.166; do
  timeout 45 git -c http.curloptResolve=github.com:443:$ip fetch origin main && break
done
```

该兜底只解决 `github.com` 主站；`api.github.com` 与 `codeload.github.com` 无需覆盖。若 `api.github.com` 也不通，属网络整体不可用，应停止并说明，不得反复重试掩盖。

**兜底失败时改用 Git Data API 推送**：`api.github.com` 通常仍可用，用 blobs → tree → commit → 更新 ref 四步完成推送，不依赖 `github.com:443`。脚本示例见后续 Issue 沉淀；核心是 `POST /git/blobs`（base64 内容）、`POST /git/trees`（带 `base_tree`）、`POST /git/commits`、`PATCH /git/refs/heads/<branch>`。

## 9. 本地容器环境速查

对应 `AGENTS.md` 8.5 与 8.11。

| 场景 | 服务数 | 特征 |
|---|---|---|
| `env/docker-compose.yml`（本地开发） | 7 | `name: livebook-env`，命名卷（已有卷 `external`），密码取自 `env/.env`，与 `application-dev.yml` 对齐 |
| `docker/docker-compose.yml`（生产部署） | 7 | `name: livebook-prod`，bind mount 落各服务目录，数据库与 Redis 不发布端口，MinIO 仅绑 `127.0.0.1` |

端口分配与服务明细见 `docs/shared/technical-baseline.md` 第 5 节。

### 9.1 并行开发隔离

| 资源 | 隔离方式 |
|---|---|
| 数据库 | 用 `livebook_verify_<Issue编号>`，不在共享库 `livebook` 做 DDL |
| 端口 | 后端用独立端口（如 `--server.port=8091`），不复用 8080 |
| Redis | 用与共享 `database 6` 不同的库序号 |
| MinIO | 用临时前缀或独立桶，验证后清理 |
| 前端产物 | 各自 worktree 内构建，不挂别人的 `dist` |

只读操作（查表、看日志、只读 API）可共用共享环境；任何写操作按上表隔离。

## 10. 常用排查命令

```bash
# 应用是否就绪
curl -s -o /dev/null -w "%{http_code}\n" http://localhost:8080/auth/code

# 容器状态
docker ps --format '{{.Names}}\t{{.Image}}\t{{.Status}}'

# 当前 app 连的库（确认真连对了）
docker inspect livebook-app --format '{{range .Config.Env}}{{println .}}{{end}}' | grep MASTER_URL

# 表数量与业务数据量
docker exec -e PGPASSWORD="$PGPW" livebook-postgres psql -U "$PGU" -d livebook -t -A \
  -c "select count(*) from information_schema.tables where table_schema='public';"

# 清验证码限流（本地反复登录被限时）
docker exec livebook-redis redis-cli -a "$RPW" --no-auth-warning -n 6 --scan --pattern "*rate_limit*"
```

## 11. 文档规范自查

对应 `AGENTS.md` 第 7 节。

- 文档引用一律用仓库相对路径，如 `docs/livebook/database-backup-restore.md`
- 移动文档后修正仓库内所有指向旧路径的引用：`grep -rn '<旧路径>' .`
- 新增文档必须归入 `docs/livebook/` 或 `docs/shared/`，不得在 `docs/` 根下直接放文件
- `docs/*/history/` 只放不再驱动开发的历史类文档（测试报告、完成度评估、代码审查记录、带日期的工作交接、已结束的专项评估、会话导出）

## 12. 代码执行器操作

对应 `AGENTS.md` 8.4.1 与技术基线 6.1。服务在 `runner/`，说明见 `runner/README.md`。

```bash
# 构建镜像（仓库根目录）
docker build -t livebook/runner:1.0 runner/
# SQL/Maven 语言镜像（Maven 构建时联网下载 Maven 与 warmup 依赖）
docker build -t livebook/maven-runner:3.9-jdk21 runner/maven/

# 启动（必须挂 docker.sock 与共享工作卷；Git Bash 下用 //var/run/docker.sock）
docker compose -f env/docker-compose.yml up -d runner

# 健康检查
curl -s http://localhost:8903/health      # 本地；生产走容器网络 http://runner:8000

# 六类执行器 + 超时 + 禁网 + 截断，共 12 项真实验收
docker exec livebook-runner python smoke_test.py --url http://localhost:8000

# 后端接口验证（需先在主工作区用 env/.e2e-admin.py 取 token）
curl -s -X POST http://localhost:8080/livebook/cell/run \
  -H "Authorization: Bearer $TOKEN" -H "clientid: e5cd7e4891bf95d1d19206ce24a7b32e" \
  -H "Content-Type: application/json" -d '{"cellId":123,"timeoutMs":30000}'

# 运行记录（status：1 运行中 2 成功 3 失败 4 超时）
docker exec -e PGPASSWORD="$POSTGRES_PASSWORD" livebook-postgres psql -U "$POSTGRES_USER" -d livebook \
  -c "select cell_id,status,exit_code,duration_ms,left(output,60) from livebook_cell_run order by created_at desc limit 5;"
```

排障要点：

| 现象 | 原因 | 处理 |
|---|---|---|
| 执行器返回 422 `Field required` | Java HttpClient 发了 h2c Upgrade 头 | 客户端必须 `HttpClient.Version.HTTP_1_1`，见 `CellRunnerClient` |
| C/C++ 编译报 `#include expects "FILENAME"` | 全局 XSS 过滤把 `<stdio.h>` 当标签剥离 | `/livebook/cell` 必须在 `xss.excludeUrls` |
| Java 报 `class X is public, should be declared in file named X` | 落盘文件名没跟 public 类名 | 后端按 public 类名生成文件名（已实现） |
| 子容器看不到运行文件 | runner 与子容器卷名不一致 | `LIVEBOOK_RUNNER_VOLUME` 必须等于 Compose 卷的实际 name |
| 执行容器起不来 | runner 未挂 `docker.sock` | 检查 `-v /var/run/docker.sock:/var/run/docker.sock` |

运行工作卷只放一次性文件，不属于 PostgreSQL/MinIO 备份口径，可随时清空。

## 13. Java / Go 并存与 UI 兼容设计入口

对应 `AGENTS.md` 8.1。现有 Java 后端为 `livebook-server-java` 多模块工程，LiveBook 业务模块为 `livebook-core`，历史业务与若依示例模块已移除；目录事实见技术基线。

用户已明确并授权继续：Java 与 Go 两套后端同时存在、可同时运行，同一份 UI 通过配置整体选择连接其中一套，Go 目录为根 `livebook-server-go/`。Java 完整保留；Go 兼容目标包含当前已交付 UI 的前台、管理端及共享支撑接口，按阶段补齐，不承诺本轮完成管理端。[双后端共用 UI 设计](../livebook/go-front-backend-design-20261204.md)保留已确认的本人导出契约，文件名沿用原设计，不构成范围限制。

每个 UI 实例的 API、验证码、媒体、上传及下载都跟随所选目标，不按域拆接，也不为 Go 未实现接口自动回退 Java。各后端内生成并消费验证码；会话独立、不承诺 token 互认。切换目标清理本 UI 的目标 token、权限、路由及缓存后重新登录；回滚切回 Java 目标，另一服务及其余 UI 可继续运行。

两套后端共用既有业务 SQL 事实来源，账号与本人数据边界保持兼容；同时运行必须验收双向账号吊销、并发写入及对象引用边界。开发一律使用 Issue 对应隔离工作区和独立验证资源，不写共享库。Go 实施已启动，运行能力尚未交付，实际完成度仍以进度报告为准，不得把工程基础或接口桩当成功能交付。

Go 版本、构建与测试命令由 G1 创建工程后锁定并验证，再补充本节与技术基线；不能用 Java 编译替代 Go 验证。
