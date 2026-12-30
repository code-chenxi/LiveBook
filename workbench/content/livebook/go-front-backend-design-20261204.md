# Java 与 Go 双后端共用 UI 兼容方案

> 日期：2026-12-04；原设计：#265 / #266；修订 Issue：#278；状态：用户已明确双后端共用 UI 的目标并授权继续实施，Go 运行能力尚未交付。
> 兼容目标已确认：目录 `livebook-server-go`；当前 UI 的前台、管理端及共享支撑接口均纳入，按阶段补齐，不承诺本轮完成管理端。
> 本文是待实施设计，不表示 Go 服务、接口或部署已交付。现有完成度仍以进度报告为准。

## 1. 目标与边界

在现有 Java 后端之外并行实现 Go 后端。Java 与 Go 两套服务同时存在、可同时运行，同一份 `livebook-ui` 页面与 API 调用代码通过配置整体选择连接其中一套。每个 UI 实例的 API、验证码、媒体、上传和下载都跟随所选后端；Java 完整保留现有前台、管理端与支撑能力。

Go 的兼容目标包含当前已交付 UI 实际使用的前台、管理端及共享支撑接口。Go 直接实现对应业务并访问既有 PostgreSQL、Redis、MinIO 与 runner，不代理 Java 业务接口来宣称 Go 已实现，也不以按路径回退 Java 补齐缺口。管理端属于兼容目标，按阶段实现与验收，本次文档修订不承诺完成全量 Go 管理端。

前台基础与学习链路沿 G1–G5 继续推进，管理端按实际请求清册分期补齐，G6 完成双目标及并存联合验收。当前未实现或未通过验收的 Go 路径明确报错并列出缺口，不能宣称整套 UI 已可替换。未来新功能以已合入接口契约和进度报告为准，本 Issue 不创建业务 API、不切换入口、不修改共享数据。

## 2. 方案与取舍

| 方案 | 收益 | 约束 | 结论 |
|---|---|---|---|
| Java / Go 并存，同一份 UI 配置选择其中一套 | 两套服务可同时运行，UI 代码与接口契约复用，Java 完整保留 | Go 按当前 UI 的前台、管理端和支撑清册分阶段补齐，分别验收 | 已确认并授权实施 |
| 单个 UI 按业务路径混用 Go 前台与 Java 管理端 | 可复用部分 Java 能力 | 选 Go 时仍靠 Java 接口补齐，不能独立承接所选目标 | 不作为交付方案 |
| 移除 Java、一次性以 Go 替换全站 | 只保留一套后端 | 不符合双服务并存及分阶段交付目标 | 不采用 |

Java 本人导出前置修复 #267 已于 2026-12-04 通过 PR #269 合并，Go 对齐修复后的契约。原设计 #266 已合并；#278 将其按域拆接的假设修订为双后端整体可选，设计与实施授权已明确，不再等待范围或设计确认。

## 3. 现有 UI 请求兼容清单

以当前 UI 的实际请求、Java Controller 和 SQL 为契约来源，不能仅按文件名或 `/livebook/front/**` 前缀扫描。下表保留已盘点的前台链路，管理端与共享支撑入口见第 3.2 节；实施时逐条固定方法、参数、响应、权限和错误样例，不用通配前缀代替完整盘点。

| 能力 | 路径范围与行为 | 仓库依据 |
|---|---|---|
| 账号 | `/livebook/front/auth/{login,register,logout,me,password}`；注册即登录 | [账号调用](../../livebook-ui/src/api/livebook/frontAuth.ts) |
| 图形验证码 | `GET /auth/code`；沿用开关、图片与 uuid、一次性消费、过期与失败刷新 | [登录弹窗](../../livebook-ui/src/views/livebook/library/components/LivebookLoginDialog.vue) |
| 书柜与检索 | `/livebook/front/book/list`、详情、`by-code`；区分个人书柜和全馆检索 | [书籍调用](../../livebook-ui/src/api/livebook/frontBook.ts) |
| 目录与 PDF | 分类、标签、章节、`/{id}/pdf/availability`、`/{id}/pdf` | [前台书籍 Controller](../../livebook-server-java/livebook-modules/livebook-core/src/main/java/org/dromara/livebook/controller/LiveBookFrontBookController.java) |
| 阅读进度 | `/livebook/front/reading/progress` 与 `/{bookId}` | [进度调用](../../livebook-ui/src/api/livebook/frontReading.ts) |
| 批注 | `/livebook/front/annotation/**`；页面、全书查询、三态、数量与增删改 | [批注调用](../../livebook-ui/src/api/livebook/frontAnnotation.ts) |
| 笔记与历史 | `/livebook/front/note/**`；分页、增删改、修订记录 | [笔记调用](../../livebook-ui/src/api/livebook/frontNote.ts) |
| 原文关联 | `/livebook/front/note-anchor/**`、`/livebook/front/annotation-note/**` | [锚点调用](../../livebook-ui/src/api/livebook/frontNoteAnchor.ts)、[混合前后台关联封装](../../livebook-ui/src/api/livebook/annotationNote.ts) |
| 导图 | `/livebook/front/mindmap/**`；聚合、布局、文档保存、版本、恢复和单元视图 | [导图](../../livebook-ui/src/api/livebook/frontMindmap.ts)、[文档版本](../../livebook-ui/src/api/livebook/frontMindmapDocument.ts) |
| 实验 | `/livebook/front/cell/**`；单元与文件、抽取、运行时、执行和记录 | [实验调用](../../livebook-ui/src/api/livebook/frontCell.ts) |
| 媒体 | `/livebook/front/asset/**`、`GET /livebook/media/{assetId}`；上传、关联和读取 | [上传调用](../../livebook-ui/src/api/livebook/frontAsset.ts)、[媒体 Controller](../../livebook-server-java/livebook-modules/livebook-core/src/main/java/org/dromara/livebook/controller/LiveBookMediaController.java) |
| 导出与下载 | 本人单篇 Markdown、本人单书 ZIP、即时生成本人批注 PDF | [下载封装](../../livebook-ui/src/api/livebook/frontDownload.ts)、[导出 Controller](../../livebook-server-java/livebook-modules/livebook-core/src/main/java/org/dromara/livebook/controller/LiveBookFrontExportController.java) |

`/livebook/front-account/**` 是管理接口，纳入 Go 管理端兼容清册，不能因名称相近把它当作前台账号接口。选择 Go 的 UI 也由 Go 承接该管理请求，未实现时明确报错。笔记编辑页引用后台备份封装中的下载工具函数，不代表其调用了后台备份 API，盘点时按实际 HTTP 调用判断。

前台批注 PDF 按 Java #267 修复后的行为即时生成，不再读取预生成的书籍级聚合对象。PDF 显示和文字层继续由现有前端负责，下载 URL、附件命名与前端封装保持兼容。

### 3.1 已确认的本人导出契约

用户已明确选择“收紧为本人数据，先修复这个，然后让 Go 对齐修复后的行为”。Java 前置修复 #267 已通过 PR #269 合并；Go 必须以[本人隔离方案与验收记录](export-owner-isolation-20261204.md)、修复后的 [ZIP 实现](../../livebook-server-java/livebook-modules/livebook-core/src/main/java/org/dromara/livebook/service/impl/LiveBookExportServiceImpl.java)与[个人 PDF 实现](../../livebook-server-java/livebook-modules/livebook-core/src/main/java/org/dromara/livebook/service/impl/LiveBookAnnotationPdfServiceImpl.java)为契约，不保留“书籍级共享学习数据”的兼容选项。

- 身份只来自服务端会话，不接受客户端 userId 指定导出者。笔记、附件、批注与导图都按当前用户归属查询；管理端的全书导出仍由 Java 维护。
- 单篇 Markdown：仅本人笔记可下载；访问他人笔记沿用 Java 框架的 HTTP 200、业务 code 404，错误正文不含笔记内容或标题。保留本人媒体引用，非本人或无法安全解析的本地媒体引用替换为占位地址；编码地址、点路径、父路径、反斜杠、Markdown 字符引用和编码分隔符均不得绕过检查；超长 ID 不得阻断导出。
- 单书 ZIP：只含本人笔记、本人附件、本人导图及本人批注副本；共享原始 PDF 可以保留。正文中的本人图片改为包内相对路径，外来图片不得随包导出或保留可用媒体引用；导图 image.assetId 同样核验资源归属；逐个清理文本节点后再序列化，保留 JSON 引号与 LaTeX。结构化 hyperlink 保留本人合法 HTTP(S) 原值，外来链接移除属性，导出文档须能重新导入。无本人数据仍返回带说明文件的合法空态 ZIP。
- 批注 PDF：从共享原件叠加本人批注即时生成，不读取、覆盖或删除历史书籍级 annotated 文件，不持久化个人文件表记录或对象缓存。没有原件或本人批注时独立 PDF 下载返回可读 HTTP 404，ZIP 省略个人批注 PDF 但仍合法。共享原件已有的内容和内嵌注释保持原样。
- 私人下载设置 `Cache-Control: private, no-store`。PDF 处理采用磁盘暂存及流式复制，限制单实例并发到 1、源文件读取不超过 200 MiB；忙时 PDF 与 ZIP 都返回可读 HTTP 429 JSON，响应完成或失败后清理暂存并释放名额。

G5 不能仅移植“下载历史对象”的旧逻辑；必须实现经双账号实际 ZIP 解包、PDF 注释解析和浏览器下载验证的个人产物路径。Go PDF 引擎在 G5 开发时独立验证效果与许可证后锁定；未完成前不得用 Java 转发或共享产物替代并宣称 Go 导出已交付。

### 3.2 管理端与共享支撑兼容范围

下列分组均属于 Go 的兼容目标，按当前页面、菜单和实际调用逐条补齐；目录中的遗留封装不等于已交付页面，未交付功能不得提前依赖。本节只固定范围与盘点入口，不声明任何 Go 管理 API 已实现。

| 分组 | 兼容内容与边界 | 仓库依据 |
|---|---|---|
| 后台登录与权限 | `/auth/login`、`/auth/logout`、`/system/user/getInfo`、`/system/menu/getRouters`；后台令牌响应、请求加密、角色权限、动态菜单及按钮权限 | [登录](../../livebook-ui/src/api/login.ts)、[菜单](../../livebook-ui/src/api/menu.ts)、[用户](../../livebook-ui/src/api/system/user/index.ts) |
| LiveBook 管理 | 当前 UI 已交付的书籍/PDF 导入、目录分类、作者出版社标签、前台账号、批注笔记导图、单元运行记录、资源巡检、统计、设置与备份；沿用现有授权及数据归属 | [管理调用目录](../../livebook-ui/src/api/livebook/admin)、[前台账号管理](../../livebook-ui/src/api/livebook/admin/frontAccount.ts)、[备份与下载](../../livebook-ui/src/api/livebook/admin/backup.ts) |
| 通用管理与监控 | 当前 UI 实际使用的 `/system/**`、`/monitor/**` 请求及其权限、字典、配置、上传和日志行为；逐项核对，不因前缀扩大可访问范围 | [系统调用](../../livebook-ui/src/api/system)、[监控调用](../../livebook-ui/src/api/monitor) |
| 共享支撑 | `/auth/code`、`/livebook/media/{assetId}`、上传、下载、PDF Range，以及当前 UI 实际启用的消息连接；统一跟随所选目标 | [请求实例](../../livebook-ui/src/utils/request.ts)、[前台下载](../../livebook-ui/src/api/livebook/frontDownload.ts)、[消息连接](../../livebook-ui/src/utils/push.ts) |

第 3.1 节关于 Java 管理端维护全书导出的表述描述现有交付，不排除 Go 后续实现同等管理契约；管理导出仍需按其真实授权单独验收，不能借此放宽任何前台本人数据边界。后台账号不得用前台客户端或前台 token 获得管理权限，前台账号也不得登录后台。

## 4. 兼容约定

- 兼容 URL、HTTP 方法、查询参数、重复键数组、逗号分隔 ID、请求体、校验和实际业务语义。
- 前台账号响应保持 `accessToken`、`expireIn`、`clientId`；管理端保持现有 `access_token` 等实际字段，两者分别对齐，不混用。
- 普通响应保持 `code/msg/data`，分页保持实际 `R<PageResult<T>>` 嵌套结构，即 `code/msg/data` 内含 `rows/total`，错误同时核对 HTTP 状态码与业务码。
- 对照实际 DTO 保留日期、空数组、空值、布尔及枚举。雪花 ID 按现有 Java 序列化行为处理：超出 JavaScript 安全整数范围时输出字符串，不允许经浮点数中转。
- 继续接受 `Authorization: Bearer ...`，按前台或管理端使用相应 `clientid`；前后台 storage key 和客户端标识保持兼容。
- 媒体路径保持 `/livebook/media/{assetId}`。沿用当前已登记资源的匿名只读约定和 MIME、长度、ETag、缓存头；MinIO 桶继续私有，不扩展匿名可读路径。
- PDF 保留现有单区间 Range、206 与 Content-Range 行为，覆盖缺少 PDF、无效区间与对象不可用场景，不把文件错误统一包装成 HTTP 200。
- 下载保留 Content-Type、Content-Disposition 与中文文件名；ZIP 和 Markdown 包含范围、关联图片与个人数据隔离按当前服务实际行为验收。
- 管理端的请求加密、动态菜单、系统用户信息、后台登录及权限校验纳入 Go 兼容目标，按实际请求分期实现；前后台不同令牌响应与客户端边界分别保持兼容。

## 5. 鉴权与账号联动

前台沿用 `sys_user` 的 `user_type = lb_front` 账号池、BCrypt 密码及 `sys_client(livebook_front)` 配置；管理端复用现有管理账号、客户端、角色和权限关系，不新建 Go 身份副本。前后台账号和客户端互相隔离；注册唯一性、状态、删除标记和字段校验以现有服务与表约束为准。

Go 会话采用加密随机生成的不透明令牌，Redis 只保存令牌摘要对应的会话，设置有效期；并发登录、登出和过期行为分别对齐对应前台或管理端契约。Java 与 Go 会话各自独立，不承诺 token 互认；Go 会话使用独立键前缀，不解析或写入 Sa-Token 私有会话格式，也不把后台 token 当成前台身份。

每次受保护请求都核对 `sys_user` 当前的存在性、状态、删除标记、账号类型和密码指纹，同时检查客户端是否启用。会话保存签发时的密码摘要指纹，密码重置后即拒绝旧 Go 会话；指纹仅在服务内部比较，不返回前端或日志。

仅检查当前状态无法拦住“停用期间无请求→重新启用→重放旧 token”。G1 因此包含持久化吊销版本：在同一 SQL 事实来源中增加 `livebook_front_auth_state`，记录 user_id 和单调递增 auth_version 等必要元信息，不复制用户身份和密码。Java 或 Go 发起的前台账号启停、重置密码及改密，须在业务事务内原子推进版本。两套后端必须对各自的旧会话执行权威吊销检查或等价的持久化失效约束，不只做 Java 到 Go 的单向联动。会话记录签发版本，受保护请求逐次比较当前版本，不一致即永久拒绝旧会话；Redis 丢失不能使旧 token 复活。管理账号也须满足同等跨后端吊销语义，其状态模型与账号服务适配在管理兼容实施 Issue 内明确并双写，不把前台表视为已经覆盖管理会话。

该表按既有 schema/migration 双写制度在 G1 的独立 Issue 中落地，禁止先在共享库试建。旧账号版本默认值、并发更新、账号不存在和依赖故障均采用明确的拒绝策略。验证必须在两套服务同时运行时双向覆盖停用后重新启用且停用期间无请求、管理员重置密码、多会话、并发登录与版本递增、Redis 重启和数据库不可用；任一端改密或停用后，另一端旧会话也必须按约定失效。Java 联动优先落在 livebook-core 业务服务；如确需修改通用框架，须按 AGENTS 单独立 Issue 并登记，不能在业务修订内越界。

前台私有批注、笔记、导图、阅读进度、单元和附件查询都必须在服务端带当前用户约束；导出遵守第 3.1 节已确认的本人隔离契约，并通过双账号实测；客户端传入的 `userId` 不能作为授权依据。管理接口按各自现有授权验收，不借前台路由绕过本人边界；由既有共享规则允许读取的书目和媒体沿用其规则，不擅自扩大范围。

Java 与 Go 服务可同时运行，每个 UI 实例固定连接其配置选择的目标；会话按目标后端隔离，不承诺 token 互认。禁止新请求随机落到两种会话体系，也禁止 Go 404 后回退 Java。变更目标配置时清理该 UI 在旧目标及待连接目标残留的前后台 token 与缓存并重新登录，不要求停用另一套服务或清理其他 UI 的会话。G1 的账号停用、重新启用、改密与重置吊销联动必须在双服务同时运行时验收，不再作为未来才支持的并存能力。

## 6. 验证码与流量路由

同一份 UI 通过配置整体选择一个后端目标；开发代理及生产入口遵循同一选择，具体配置机制在实施 Issue 中验证后锁定，不新增凭印象填写的配置键、端口或版本。Java 与 Go 服务可同时运行，选择任一后端不以停止另一后端为前提。

| UI 配置选择 | 请求目标与约束 |
|---|---|
| Java | API、验证码、媒体、上传、下载及实际启用的消息连接整体指向 Java，完整保留现有能力 |
| Go | 同类请求整体指向 Go，兼容目标包含前台、管理端及共享支撑接口，按已验收范围声明可用 |
| Go 尚未实现的路径 | 明确返回未支持或未实现错误并列出缺口，不按路径拆给 Java，也不在失败后自动回退 |

前台登录弹窗复用管理端 `getCodeImg()`，请求 `/auth/code` 时会携带管理端请求实例默认头；不能靠 `clientid` 或 Referer 决定转给哪种语言。验证码与后续登录、媒体、下载都跟随 UI 所选目标，不要求跨后端消费。

Java 与 Go 各自在本后端内完成验证码生成与消费，保持开关、响应形状、uuid、有效期、错误及一次性消费语义兼容；移除“Go 生成、Java 管理端消费”的默认前提。共享 Redis 时，验证码、会话、权限和限流缓存按后端隔离，避免误读、覆盖或批量删除另一端的私有键；账号吊销通过第 5 节权威状态联动，不能用缓存互通替代。

UI 切换目标前清理本实例在旧目标及待连接目标残留的前后台 token、用户权限、动态菜单和路由、字典及业务缓存，取消在途请求或隔离旧响应，再重新登录并从所选后端加载状态。媒体和下载地址、Blob 与消息连接不得继续指向旧目标。前台与管理端的客户端标识、令牌存储边界保持兼容，不复用旧 token，也不清理其他 UI 实例或整套服务的会话。

每个目标分别验证真实浏览器的登录、验证码、菜单权限、媒体、下载与已覆盖业务路径，同时验证 Java 不可用时 Go 已交付路径仍可独立工作，禁止隐式调用 Java 业务接口。开发验收使用独立验证资源，不写共享开发库的验证码或会话。

## 7. 数据与运行依赖

PostgreSQL 继续是唯一业务事实来源，Go 和 Java 运行时沿用同一关系模型与对象键。只保留仓库根 `sql/livebook_schema.sql`、`sql/livebook_migration.sql` 两个业务 SQL 来源，不创建 Go 自有迁移历史，不复制或重命名业务表。结构变更必须双写且先在独立验证库验收。

Go 按所选前台或管理端身份与权限访问既有数据，不能因同库就绕过账号、角色、菜单及本人数据边界；前台只写其获准范围，管理写入按现有管理契约分期实现。事务、修订、附件关联、删除清理、排序和图谱聚合均以 Java 服务实现为兼容对象，共享数据不替代任何管理 API 实现。

两套服务同时写入时，业务事务、数据库约束与并发控制必须在两个实现之间保持一致，不能依赖单进程锁保护跨后端写入。独立验证库要覆盖同一记录并发修改、笔记/导图修订及恢复、账号吊销版本更新、附件关联与对象删除、运行记录和雪花 ID 生成；核对丢失更新、重复写入、版本冲突与悬空引用的既有处理语义。具体冲突策略随对应实施 Issue 验证后锁定，未验收的写路径不得开放并存使用。

生成 ID 时使用与既有 bigint 雪花 ID 兼容的方案，Go 与 Java 的工作节点标识必须隔离，验收并发生成与唯一性；不得使用会与既有键冲突的自增整数。

MinIO 继续使用私有桶，二进制通过服务取流，对象写入范围和元信息清理顺序与既有实现一致。runner 沿用独立服务与现有 HTTP/1.1 协议；Go 实现持久化执行记录、超时和错误映射，不重新实现六类执行器。

Go 模块结构建议为 `cmd/server`、`internal/{config,http,auth,service,repository,storage,runner}`，由实现者按职责细分。优先使用标准 HTTP 能力与明确 SQL，PostgreSQL、Redis、S3、BCrypt 通过独立适配器封装。Go 版本、模块依赖和验证码库由 G1 实施时验证官方支持与许可证后锁定到 `go.mod`；工程与工具链的实际进度以独立实施 Issue 和进度报告为准，未验收前不声明交付，不填写凭印象推断的版本号。

生产部署沿用既有业务数据库和对象；并行验收必须使用 `livebook_verify_<Issue编号>`、独立端口、独立 Redis 库和 MinIO 前缀。只读盘点可以使用共享环境，结构验证和前台写入不得污染共享环境。

## 8. 实施顺序与验收

| 阶段 | 可独立验收的结果 | 关键门槛 |
|---|---|---|
| G0 设计与契约 | 固定双后端共用 UI 目标，盘点前台、管理端与支撑请求/响应 | 范围已确认；字段、权限和错误分支清晰，未交付功能不纳入 |
| G1 基础与账号 | Go 工程、配置、会话、注册登录、验证码、持久化吊销版本与 Java 账号管理联动 | Go 真实构建、隔离镜像、HTTP；各后端内验证码消费、双服务并存吊销与浏览器账号主路径 |
| G2 书柜与阅读 | 书柜、检索、分类、章节、PDF 和阅读进度 | 个人书柜语义、Range、缺少 PDF、断流、重登录恢复 |
| G3 批注与笔记 | 批注、笔记、修订、锚点、互链、资源上传和 Markdown | 多账号越权、事务、历史恢复、图片与下载 |
| G4 导图 | 聚合、布局、文档、版本与恢复 | 现有前端编辑操作和历史数据往返不丢失 |
| G5 实验与导出 | 学习单元、运行记录、既有 runner、ZIP 与 PDF 下载 | 六类已交付运行时、超时失败；以第 3.1 节本人隔离契约验收 ZIP、Markdown、即时 PDF 及空态/繁忙/历史产物边界 |
| G6 管理兼容与并存交付 | 分期补齐当前 UI 管理及支撑清册，同一 UI 分别连接 Java / Go，双服务同时运行、切换与回滚 | 管理鉴权与权限、全部已交付 UI 路径、跨后端吊销和并发边界通过；Java 完整回归 |

G1–G5 保留现有前台基础与学习链路，G6 将管理兼容及并存联合验收纳入最终门槛。管理端分为后台鉴权/权限/动态菜单、LiveBook 管理、通用管理/监控与共享支撑等独立实施 Issue，按依赖分期补齐，不要求在本轮设计或一个 Issue 内完成；G6 完整验收前不得宣称 Go 已完整承接同一套 UI。每个可交付阶段独立建 Issue、Issue 分支和 worktree，不把全部并行实现塞进本设计 Issue。阶段内存在未执行验收或已知缺陷时保留 Draft/blocked，不得把接口桩、转发或硬编码成功当成完成。

契约测试覆盖序列化、分页、查询参数、错误语义与跨用户隔离；真实 HTTP 验证记录 URL、状态和关键字段；接口契约差分应排除 token、生成时间和随机 ID 等非确定字段。数据库夹具由既有 SQL 在独立库创建，不复制共享真实用户数据。

涉及前端代理配置时执行 `pnpm install`、`pnpm lint`、`pnpm test`、`pnpm build:prod` 与 `pnpm test:e2e`。Go 后端需模块测试、竞态检查、构建、容器镜像重建及真实 HTTP/浏览器验证，具体可执行命令在 Go 工程创建后写入 playbook，不套用 Java 构建命令。并存部署还需回归 Java 完整前后台，分别验证两种配置目标下的登录、验证码、菜单与按钮权限、账号禁用和密码重置、上传、媒体及下载，并验证所选目标不会隐式跨后端。

## 9. 切换与回滚

先在隔离环境完成对应阶段验收，确认 schema、对象引用及 Go 已支持的路径范围。UI 配置整体选择 Java 或 Go；两套服务可保持同时运行。切换按第 6 节清理本 UI 的目标凭据、权限、路由及缓存，处理在途请求和下载地址后重新登录，不承诺 token 互认。管理端尚未全部交付期间明确记录缺口，不自动回退 Java，也不宣称完整可替换。

回滚只需把该 UI 的目标配置切回 Java，清理目标 token 与缓存后重新登录，Go 服务及连接它的其他 UI 可继续运行。不清理其他 UI 的会话，不删除数据库表、命名卷或 MinIO 对象，也不执行反向清表；新增 schema 如不可向后兼容则本阶段不得切换。数据库和对象保留两套后端正常产生的记录，回滚验收包含这些记录仍能由 Java 正常读取与维护。

## 10. 本次设计交付状态

- 已确认并授权继续：Java 与 Go 同时存在、可同时运行，同一份 UI 通过配置整体选择其中一套；Java 完整保留，Go 目录为 `livebook-server-go`。
- Go 兼容目标：当前已交付 UI 的前台、管理端及共享支撑接口，按阶段补齐；管理端属于目标，不承诺本轮完成全量实现，不再等待范围或设计确认。
- 实施约束：API、验证码、媒体与下载跟随所选目标；会话独立、不承诺 token 互认；共享数据需双向吊销联动及并发边界验收，不按域混用或自动回退 Java。
- 已决策并对齐：仅本人学习数据；Java 前置修复 #267 已于 2026-12-04 通过 PR #269 合并。第 3.1 节详细本人导出契约完整保留，Go 不兼容旧的聚合泄露行为。
- 本次交付：#278 修订 #266 已合入设计及四个入口/约束文档，明确管理范围、配置选择、切换清理、回滚和 G1–G6 验收边界；不创建业务 API 或变更运行环境。
- 尚未交付：Go 产品接口、管理端、镜像和完整 UI 联调；工具链或工程基础进展不等于功能已验收，完成度仍以进度报告为准。Go 实施已启动，具体阶段由独立 Issue 持续验证。
- 下一步：继续 Go 基础与契约清册，按阶段补齐前台、管理端及支撑实现并执行真实 HTTP、浏览器和并存验收；未验收能力不切换当前入口、不标记交付。
