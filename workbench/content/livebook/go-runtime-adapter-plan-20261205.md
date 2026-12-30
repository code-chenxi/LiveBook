# Go 运行时与数据适配层实施记录

> 关联 Issue：#307；日期：2026-12-05；里程碑：M17 若依框架 Go 版。
> 依赖：#276 已交付的 HTTP、响应与镜像基础。

**目标：** 让 `livebook-server-go` 具备连接权威 PostgreSQL 与 Redis 的运行能力，为后续接口模块提供连接池、事务、ID 生成、请求上下文与错误映射，并在依赖不可用时失败关闭。

**架构：** 进程启动时从环境变量读取存储配置，建立 `database/sql` 连接池与 go-redis 客户端并各做一次探测；探针分别供 `/health/ready` 使用。业务路由仍由后续 Issue 显式挂载，未实现路径继续返回 404。

**技术栈：** Go 1.27.4（容器工具链）、标准库 `database/sql`、`github.com/lib/pq v1.10.9`（MIT，无传递依赖）、go-redis/v9 v9.24.1。

## 全局约束与事实来源

- 代码只落在 `livebook-server-go/`；Java 服务、UI 与数据入口均未切换。
- 响应包络、分页与大数序列化以 #276 的 `internal/contract` 为准，不在本 Issue 重定义。
- 雪花 ID 与 MyBatis-Plus `IdWorker` 使用同一 epoch `1288834974657` 与 41/5/5/12 位布局，保证 bigint 正数与时间可比。
- 密码只从环境变量读取，不进入命令行参数、日志、响应或 Git；DSN 由 `config.Postgres.DSN()` 内部组装并做 URL 转义。
- 验证只在独立库 `livebook_verify_307` 与 Redis 库序号 7 执行；共享 `livebook` 库只读。

## 实施任务

- [x] 配置层：`ParseStorage` / `ParseIDNode` 从环境变量读取并校验主机、端口、库名、sslmode、连接池、Redis 地址与节点位；缺失或越界返回带变量名的错误，不打印变量值。
- [x] 运行层：`internal/platform` 建立连接池并并发探测 PostgreSQL 与 Redis；任一失败关闭已建资源并退出；`Close` 汇总关闭错误。
- [x] 事务：`postgres.WithTx` 在错误与 panic 时回滚，只有成功才提交；事务对象不允许逃逸。
- [x] 雪花 ID：`internal/idgen` 使用互斥锁、严格递增、序列耗尽等待下一毫秒；回拨超过 5 秒、早于 epoch、41 位溢出均报错。
- [x] 统一错误：`internal/apperr` 定义错误分类与 Java 全局异常处理的默认 HTTP/业务码映射；底层原因不回显客户端。
- [x] 请求上下文：`internal/reqctx` 注入 `X-Request-Id`、结构化访问日志、panic 收敛；`Unwrap` 保留 SSE/下载所需的原始写入器。
- [x] 就绪探针：`/health/ready` 分别报告 PostgreSQL 与 Redis，任一失败返回 HTTP 503；`/health/live` 语义不变。
- [x] 部署同步：`env/docker-compose.yml` 新增 `go` profile 的 `server-go` 服务，`env/.env.example`、`env/README.md`、Go README 与 playbook 同步变量与命令。
- [x] 验证：格式、静态检查、单元测试、容器竞态测试、镜像构建、真实 HTTP、隔离库读写回滚、并发 ID、依赖故障关闭。

## 评审重点

1. 依赖故障必须失败关闭；启动成功不能被误当成业务就绪。
2. 事务不得在 panic 或错误路径提交，也不得吞掉原始错误。
3. 雪花 ID 在并发下唯一、严格递增；节点位越界、时钟回拨与时间溢出必须显式报错。
4. 密码、DSN、SQL 与连接细节不得进入日志、响应或错误消息。
5. 新增服务不得默认启动、不得占用 Java 端口、不得改动共享数据卷。

## 验证状态

### 已验证

- `gofmt -w cmd internal && go vet ./...`：通过。
- `go test -count=1 ./...`：通过；覆盖配置校验、事务提交/回滚/panic、雪花边界与并发、错误映射、请求上下文、就绪探针与失败路径。
- `docker build --progress=plain --target test -t livebook/go-verify-307:6.0.0 .`：通过；容器内执行格式检查、`go vet`、普通测试与 `CGO_ENABLED=1 go test -race`，无竞态报告。
- `docker build --target runtime -t livebook/server-go:6.0.0 .`：通过；Compose 构建同一镜像并以非 root、只读根文件系统、丢弃全部 capability 启动。
- 隔离库 `livebook_verify_307` 真实执行：建表、已提交事务可读、故意回滚后行数为 0；4 个并发各自生成雪花 ID 并写入，1000 行 `count(*)` 与 `count(DISTINCT id)` 均为 1000。
- 真实 HTTP（本机进程与容器各一轮）：`GET /health/live` 200、`GET /health/ready` 200（`postgres`/`redis` 均 `UP`）、`POST /health/ready` 405 且带 `Allow`、未知路径 404 且 `data/page` 为 null、`HEAD /health/live` 无正文、传入 `X-Request-Id` 原样回显。
- 组件隔离：Compose 使用 `LIVEBOOK_GO_REDIS_DB=7` 复验就绪，确认容器未写入共享库 6。
- 失败关闭：Redis 指向 `127.0.0.1:1` 时启动退出码非 0，日志报 `Redis is unavailable`；PostgreSQL 端口指向 1 时报 `PostgreSQL is unavailable`；缺少 `LIVEBOOK_GO_ID_WORKER` 时启动失败。错误中未出现密码。
- `docker compose --env-file env/.env --profile go config` 展开 8 个服务，`server-go` 只绑定 `127.0.0.1:18076`；默认启动仍为 7 个服务。

### 未验证

- 业务与管理端接口未实现，任何 UI 页面都不能切换到 Go；401/403、分页、字典与菜单兼容性留待各自 Issue。
- Redis 运行中断时 `/health/ready` 返回 503 只有单元测试覆盖，未在真实容器中停掉共享 Redis 验证（共享实例同时服务 Java，不在本 Issue 停服）。
- 生产 Compose（`docker/docker-compose.yml`）未加入 Go 服务；Go 未达到可部署状态前不扩大生产面。
- SSE/WebSocket 与二进制下载只保留了原始写入器出口，未做协议验收。

### 阻塞

无。后续接口模块依赖本 Issue 合入后从最新 `main` 建分支。

## 回滚

撤销本 Issue 的新增包、配置项、Compose 服务与文档即可；共享 PostgreSQL/Redis 只新增隔离库与临时表，无结构变更，Java 与 UI 未受影响。
