# LiveBook 技术基线与版本速查

> **本文只是速查表，不是事实来源。**
> 与代码冲突时，以 `livebook-server-java/pom.xml`、`livebook-ui/package.json`、`sql/livebook_schema.sql`、`env/docker-compose.yml`、`docker/docker-compose.yml` 与 `application*.yml` 为准，并在同一 PR 内回写本文。
> 流程约束、编码规范与数据库制度见 `AGENTS.md`；当前完成度见 `docs/livebook/progress-report-*.md`。

## 1. 后端基线

| 项 | 值 | 事实来源 |
|---|---|---|
| 语言与运行时 | Java 21 | `livebook-server-java/pom.xml` |
| 框架 | Spring Boot 4.1.1 | 同上 |
| 工程版本 | revision `6.0.0`（多模块 Maven） | 同上 |
| 鉴权 | Sa-Token 1.46.0（`sa-token-bom` 统一导入） | 同上 |
| PDF 解析 | PDFBox 3.0.7 | `livebook-core/pom.xml` |
| 构建产物 | `target-maven/` | 根 `pom.xml` |
| Go 基础工具链 | Go 1.27.4，模块 `go 1.27.0`；Redis 客户端 go-redis/v9 v9.24.1，PostgreSQL 驱动 lib/pq v1.10.9，bcrypt 实现 golang.org/x/crypto v0.60.0，S3 客户端 minio-go/v7 v7.4.1；#307 已接通连接池、事务、雪花 ID 与就绪探针；#308 已挂载后台登录、验证码、会话与 `getInfo`/`getRouters`；#309 已挂载 `/system/menu/**` 菜单管理与按钮权限；#310 已挂载部门与岗位管理；#313 已挂载字典与系统参数管理；#315 已挂载 `/resource/oss/**` 配置、上传、分页、下载与删除；#316 已挂载登录/操作日志、在线会话与缓存监控；#317 静态核对 132 个共享端点（116 个已实现、16 个缺失，框架 131 个中 116 个）；#360 引入 Gin v1.12.0 并将 `internal/httpapi`/`internal/app` 重组为 `internal/web/<域>` 分层与 `internal/bootstrap` 装配层；前台业务与其余后台业务接口仍未交付 | [go.mod](../../livebook-server-go/go.mod)、[Dockerfile](../../livebook-server-go/Dockerfile)、[运行时记录](../livebook/go-runtime-adapter-plan-20261205.md)、[后台登录记录](../livebook/go-admin-session-plan-20261205.md)、[菜单权限记录](../livebook/go-menu-rbac-plan-20261205.md)、[部门岗位记录](../livebook/go-dept-post-plan-20261205.md)、[字典与参数记录](../livebook/go-dict-config-plan-20261205.md)、[对象存储记录](../livebook/go-oss-upload-plan-20261205.md)、[审计监控记录](../livebook/go-audit-monitor-plan-20261205.md)、[框架接口静态验收](../livebook/go-framework-acceptance-20261205.md) |

Go 后端在根 `livebook-server-go/` 并行推进，目标为 Java 与 Go 两套服务可同时运行，同一份 UI 通过配置选择连接其中一套，按所选后端整体发送请求；[兼容设计](../livebook/go-front-backend-design-20261204.md)中的本人数据契约完整保留；Go 兼容目标包含当前 UI 的前台、管理端及共享支撑接口，按阶段补齐，Java 完整保留。两种会话独立，共享数据需跨后端吊销与并发边界验收。Go 运行层、后台登录、菜单权限、部门/岗位与字典/参数管理已交付，前台业务与其余后台业务接口仍未交付，现有 UI 不能整体切换到 Go；版本与依赖以 `go.mod` 为准。现有已交付运行基线仍以上表为准。

框架定制登记（属上游模块，改动须单独立 Issue 并在 `AGENTS.md` 登记）：

- `livebook-common-core`：`UserType` 增加 `LIVEBOOK_USER`
- `livebook-admin`：`PasswordAuthStrategy` 拒绝前台用户登录后台
- `livebook-common` / `livebook-admin` / `livebook-system`（Issue #261）：移除 JustAuth 社交登录模块、social 与 xcx 认证策略、社交关系 API/模型；客户端 `social` / `xcx` 授权及对应字典项清理；业务 schema 与迁移删除框架 `sys_social` 表及全部绑定数据。

### 1.1 导图版本预算（Issue #367，开发中）

历史版本预算复用 `livebook_setting`：`mindmap.version-retention` 维持默认 50、范围 1–200 的硬上限；新增 `mindmap.version-bytes`，默认 33554432（32 MiB），范围 1 MiB–1 GiB。按每位读者每本书的 `mindmap_id` 计算 JSONB 文本的 UTF-8 累计字节，排序为 `revision DESC, created_at DESC, id DESC`；字节裁剪至少保护最近 `min(3, 份数上限)` 份，允许超预算，份数为 1/2 时仍按原上限保留。当前 worktree 已实现并完成 567 项后端测试、独立 PostgreSQL 11/11 断言及同 jar 新镜像 24 项真实 HTTP 验收，尚未合入；迁移仅追加 v36，历史前缀逐字节保持不变。

SQL 行为单测新增 H2 2.4.240（`test` scope，由 Spring Boot BOM 管理），直接执行 Mapper SQL；运行时仍为 PostgreSQL。配置、边界与主 agent 验证交接见 [实施计划](../livebook/mindmap-version-budget-plan-20261207.md)。

## 2. 前端基线

| 项 | 值 |
|---|---|
| 包名 / 版本 | `livebook-ui` / 6.0.0 |
| 包管理 | `pnpm@10.34.5`，要求 Node ≥ 20.19.0、pnpm ≥ 10.0.0 |
| 锁文件 | `pnpm-lock.yaml`（不得改用 npm 或 yarn） |
| Vue / Vite | 3.5.40 / 8.1.5 |
| Element Plus / Pinia | 2.14.3 / 4.0.2 |
| Vue Router / TypeScript | 5.2.0 / 6.0.3 |
| 思维导图 | `@vue-flow/core` 1.48.2（配 background 1.3.2 / controls 1.1.3 / minimap 1.5.4） |
| Vitest / Playwright | 4.1.10 / 1.65.1 |

脚本：`dev`、`build:prod`、`lint`（oxlint）、`test`（vitest）、`test:e2e`（playwright）。

上游基线为 RuoYi-Vue-Plus 6.0.0 官方 plus-ui。本地定制点只有两处目录，升级时逐项重放：

- `src/views/livebook/`、`src/api/livebook/`：LiveBook 前台与后台全部页面及接口封装
- `.env.*` 与 `vite.config.ts`：站点名、前台 client id、`VITE_APP_BASE_API`（`/dev-api`）代理

升级须单独立 Issue、在隔离工作区执行，并通过 `pnpm install` / `lint` / `test` / `build:prod` / `test:e2e` 与关键页人工走查。

## 3. 数据与接口现状

schema 定义业务表 30 张，全部 `livebook_` 前缀；其中 `livebook_bookshelf` / `livebook_bookshelf_tag` 由 #272 / PR #273 增加，共享环境未执行迁移；#303 新增吊销状态表源码，本轮没有执行迁移：

| 分组 | 表 |
|---|---|
| 书柜 | `livebook_book`、`livebook_book_file`、`livebook_book_tag`、`livebook_book_author`、`livebook_book_read`、`livebook_bookshelf`、`livebook_bookshelf_tag`、`livebook_category`、`livebook_tag`、`livebook_author`、`livebook_publisher`、`livebook_chapter` |
| 笔记 | `livebook_note`、`livebook_note_revision`、`livebook_note_tag`、`livebook_book_note`、`livebook_note_anchor` |
| 资源 | `livebook_asset`、`livebook_asset_note` |
| 学习单元 | `livebook_cell`、`livebook_cell_file`、`livebook_cell_run` |
| 批注 | `livebook_annotation`、`livebook_annotation_rect`、`livebook_annotation_note` |
| 思维导图 | `livebook_mindmap`、`livebook_mindmap_version` |
| 系统 | `livebook_setting` |
| 数据与备份 | `livebook_backup_record` |
| 账号 | `livebook_front_auth_state`（前台，#303）、`livebook_admin_auth_state`（后台，#308；配 `sys_user` 触发器，仅代码，未在共享库执行迁移） |

尚未建表（对应功能未交付，不得提前引用）：`livebook_ocr_job`、`livebook_ocr_block`、`livebook_ocr_block_revision`（OCR）。

迁移台账为 v1–v35（v33 属 #272，未在共享库执行；v34 属 #303、v35 属 #308，均未在共享库执行），位于 `sql/livebook_migration.sql`；全量形态见 `sql/livebook_schema.sql`。

接口前缀 `/livebook/**`，前台读取及本人学习数据接口在 `/livebook/front/**`（client `accessPath` 限定）；#272 新增 `/livebook/front/space/**` 私人资源自助接口，不能放宽客户端范围或复用后台 Controller。控制器清单：

| Controller | 前缀 | Controller | 前缀 |
|---|---|---|---|
| Book | `/livebook/book` | Cell | `/livebook/cell` |
| Category / Tag / Author / Publisher | `/livebook/{category,tag,author,publisher}` | Asset | `/livebook/asset` |
| AssetManage | `/livebook/asset-manage` | CellRunManage | `/livebook/cell-run` |
| Chapter | `/livebook/chapter` | Note | `/livebook/note` |
| BookRead | `/livebook/reading` | Backup | `/livebook/backup` |
| FrontBook | `/livebook/front/book` | FrontReading | `/livebook/front/reading` |
| FrontAuth | `/livebook/front/auth` | Media | `/livebook/media` |
| Annotation | `/livebook/annotation` | FrontAnnotation | `/livebook/front/annotation` |
| AnnotationPdf | `/livebook/annotation-pdf` | — | — |
| AnnotationNote | `/livebook/annotation-note` | FrontAnnotationNote | `/livebook/front/annotation-note` |
| NoteAnchor | `/livebook/note-anchor` | FrontNoteAnchor | `/livebook/front/note-anchor` |
| CellRun | `/livebook/cell/run` | FrontMindmap | `/livebook/front/mindmap` |
| MindmapDoc | `/livebook/mindmap-doc` | Setting | `/livebook/setting` |
| Statistics | `/livebook/statistics` | FrontSpace | `/livebook/front/space` |

个人空间：书籍/分类/标签使用 `resource_scope`（public/private）与 `owner_user_id`；`create_by` 只作审计。公共分类标签仍走原关系，个人整理走显式书柜关系；权限 `livebook:space:inspect` 与敏感内容 `livebook:space:content` 分离。用户已要求停止后续验证，最终集成运行状态未验收，见[实施计划](../livebook/personal-learning-space-plan-20261204.md)。

## 4. 菜单 ID 段位

LiveBook 使用 `126xx` 段，避开框架与历史业务占用的号段。已占用：

```text
12601-12609  12610-12619  12620-12627  12630-12638  12640-12641
12649-12654  12655-12659  12659-12663  12669-12680  12681-12684
12685-12687  12689-12691  12693-12697  12700-12704  12710-12711  12750-12754  12760-12762  12800-12811  12812-12813（#272 代码交付，未在共享库迁移）
```

后台补全使用 `127xx` 段：管理后台补全（P0）占 `12700-12749`，其中导图文档管理 `12700-12704`、系统参数 `12710-12711` 已用；资源管理与学习统计等并行主题从 `12750` 起，段内不复用。

`12600` 已随后台菜单重排删除（原单根「书柜」拆为 `12608` 书柜管理、`12609` 学习内容、`12618` 读者管理、`12619` 数据与备份四个目录），不再复用。

新增菜单在同一段内顺延，避开上表；必须在 `livebook_schema.sql` 与 `livebook_migration.sql` 双写，全部 `ON CONFLICT DO NOTHING`。

## 5. 两套 Compose 分工

| 文件 | 场景 | 特征 |
|---|---|---|
| `env/docker-compose.yml` | 本地开发 | `name: livebook-env`，7 个默认服务（含 `runner`），命名卷（已有卷声明为 `external`），密码取自 `env/.env`；PG 5432、Redis 16379、MinIO 9000/9001、app 8080、web 80、runner 8903→8000；另有 `go` profile 下的 `server-go`（127.0.0.1:18076，需配置 `LIVEBOOK_GO_API_DECRYPT_PRIVATE_KEY`），默认不启动 |
| `docker/docker-compose.yml` | 生产部署 | `name: livebook-prod`，7 个服务（含 `runner`），bind mount 落各服务目录；数据库与 Redis 不发布端口，MinIO 仅绑 `127.0.0.1`，runner 不发布端口 |

两套不得同机同时启动，不得用 `docker run` 绕过 Compose 创建同名服务。容器名统一 `livebook-*`，本地命名卷沿用 `chenxi_*`（历史卷承载真实数据，改名会重建空卷）；环境差异只体现在 `.env`，不得写进 Compose 或代码。

日志采用 Docker `local` 驱动轮转与 logback 文件日志；2026-12-03 移除本地集中日志平台及两套部署中的 Monitor，历史日志卷保留但不再声明。应用与 SnailAI 通过 `SPRING_BOOT_ADMIN_CLIENT_ENABLED=false` 关闭监控注册。

## 6. OCR 接口与资源口径

| 项 | 值 |
|---|---|
| 引擎 | 第三方云 OCR API（供应商与适配器待 #63/#64 选定，不设本地推理服务） |
| 调用方 | Java 主应用（`livebook-core`）负责页面渲染、任务调度与结果归一化入库 |
| 凭据 | 仅环境变量注入，禁止入库、写入日志或提交 |
| 资源 | 本地不加载模型、不占推理内存；受供应商配额、网络延迟与按页计费约束 |

识别策略：优先用 PDF 原文字层，只有扫描页、图片页与明显缺字页进入 OCR，支持整本、章节、单页重跑。供应商与适配器在 #63/#64 落地前选定，未用代表性样书实测前不得写「识别完全准确」。

2026-12-07：#352 已将 PDF 工具增强入库（`PdfDocumentUtils` 的扫描页判定、页面抽取/替换），为扫描页可搜索提供基础能力；OCR 任务表与队列/worker 骨架（含 Azure 原型）未合入，打包留存于 `.ai-out/ocr-skeleton-20261207/`，免费供应商适配器实现后再迁移合入（迁移版本须避开已交付 v1–v35，从 v36 起）。

## 6.1 代码执行器服务（Issue #66 / #67）

| 项 | 值 |
|---|---|
| 服务 | `runner/`（FastAPI + docker SDK），镜像 `livebook/runner:1.0`，端口 8000 |
| 执行器 | `python3-script`（python:3.12-slim）、`java-single`（eclipse-temurin:21-jdk）、`c-single` / `cpp-single`（gcc:13-bookworm）、`postgres-sql`（postgres:16-alpine，临时实例）、`maven-build`（`livebook/maven-runner:3.9-jdk21`，离线构建） |
| 隔离 | 每次运行一个一次性容器：`network_mode=none`（默认禁网）、`read_only` 根文件系统、`pids_limit=64`、`nano_cpus=0.5`、`cap_drop=ALL`、`no-new-privileges`，结束即删除。例外：SQL 以 `postgres` 用户运行且 `/tmp` 放大到 384m；Maven 根层可写以写本地仓库缓存与 `target/`，仍一次性、禁网 |
| 内存 | 默认 256m（`LIVEBOOK_RUNNER_MEM_LIMIT`）；SQL 512m、Maven 768m（`_MEM_LIMIT_SQL` / `_MEM_LIMIT_MAVEN`） |
| 超时 | 默认 15000ms，上限 60000ms（`LIVEBOOK_RUNNER_TIMEOUT_MS` / `MAX_TIMEOUT_MS`）；后端对 SQL 默认 20s、Maven 默认 55s；到点 kill 容器，状态记 4 |
| 输出 | 合流上限 256KB（`LIVEBOOK_RUNNER_MAX_OUTPUT_BYTES`），超出截断 |
| 工作卷 | 本地 `chenxi_runner_runs`，生产命名卷 `livebook-prod-runner-runs`；runner 挂 `/runs`，子容器挂 `/work` 共享同一卷 |
| 后端接口 | `POST /livebook/cell/run`、`GET /livebook/cell/run/list`、`GET /livebook/cell/run/{id}`，权限串 `livebook:cell:run`（菜单 12638） |
| 配置键 | `livebook.runner.url` / `enabled` / `timeout-ms`；Compose 注入 `LIVEBOOK_RUNNER_URL` 与 `LIVEBOOK_RUNNER_IMAGE_SQL` / `_IMAGE_MAVEN` / `_MAVEN_REPO` |

安全前提：runner 挂载 `docker.sock`，等价宿主机 root 权限，仅限内网单机可信环境启用；不得暴露到公网。

后端 HttpClient 必须强制 `HTTP_1_1`：JDK 默认会向明文端口发 h2c Upgrade 头，uvicorn 拒收导致 body 不可达。

`/livebook/cell` 与 `/livebook/cell/**` 已加入 XSS 过滤排除列表（`application.yml` 的 `xss.excludeUrls`）：单元内容是原样执行的代码，C/C++ 的 `#include <...>` 与 Maven `pom.xml` 会被清洗成 HTML 标签剥离，存库/传输内容即损坏。

内容类型匹配：`postgres-sql` 支持 SQL（`2`），`maven-build` 支持多文件项目片段（`5`）；两者同时兼容历史源代码（`1`）类型单元。Python、Java、C 与 C++ 模板仅支持源代码；Shell（`3`）与配置文件（`4`）暂无已交付模板。

SQL 与 Maven 语义：SQL 按 `.sql` 路径顺序执行，`entry` 指向的查询脚本最后执行，`ON_ERROR_STOP=1`，临时实例结束即销毁、不接触权威库；Maven 要求根目录 `pom.xml`，依赖与常用插件在镜像构建时预热到 `/opt/m2`，运行时 `-o` 强制离线，缺依赖输出明确的 offline 错误。

## 7. 数据边界

| 存储 | 承载内容 | 权威性 | 丢失后果 |
|---|---|---|---|
| PostgreSQL（单库 `livebook`） | 框架表 `sys_*`/`flow_*`/`sai_*`/`qrtz_*` 与 `livebook_*` | 唯一业务事实来源 | 不可重建，只能靠 dump 恢复 |
| Redis（本地 `database 6`） | 登录会话、权限缓存、验证码、限流计数、任务临时进度 | 可重建的临时状态 | 重新登录或重建进度，不丢业务数据 |
| MinIO（桶 `ruoyi`，私有） | 封面、媒体、书籍 PDF 等大二进制 | 二进制权威副本，库内只存 key 与元信息 | 需从对象备份恢复，库内引用会失效 |

结构化与事务型数据一律进 PostgreSQL；大二进制进 MinIO，库内只存对象 key、尺寸、哈希与 MIME，不得把 PDF 塞进 `bytea` 或 Redis。Redis 不得作为唯一数据源。MinIO 桶保持私有，不得 `mc anonymous set download`；媒体统一经后端流式转发（笔记图片走 `/livebook/media/{assetId}`）。
