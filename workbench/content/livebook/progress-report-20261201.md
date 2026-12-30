# LiveBook 当前进度报告

> 统计时点：**2026-12-01**
> 数据来源：仓库实测（`find` / `grep` / `sql/livebook_schema.sql` / GitHub API），不以 Issue 标题作为完成度依据
> 复现命令见文末附录；代码演进后请以命令复核为准
> 技术基线：**Java 21 + Spring Boot 4.1.1 + livebook-server-java 6.0.0 + MyBatis-Plus + Sa-Token**

## 1. 总体判断

学习工作台的核心闭环已经打通：**书柜 → PDF 阅读 → 三态批注与原文回跳 → 批注版 PDF 导出 → Markdown 笔记 → 批注与笔记双向关联 → 学习单元与代码执行**。前台书柜与检索已按场景分流：书柜只展示当前用户有阅读记录的书，检索负责全馆书目发现。

M4「PDF 阅读与批注」与 M5「Markdown 笔记与思维导图」均已全部关闭（M5 的 #61 导图聚合本轮交付）。尚未完成的是 **OCR 接入主链路、SQL/Maven 执行器与端到端验收**。

### 2026-12-07 验收通过：导图序列化后体积校验（#366 / PR #374）

保存按最终序列化结果检查 UTF-8 字节数，恢复按历史快照实际原文检查，旧布局整行写回同样拦截超限；结构校验保留节点数、深度与 schema 规则，后台详情继续报告体积有效性。已 rebase 含 #363 图片归属校验与 #370 构建修复的 main；完整 package 通过 540 项测试（0 失败/错误/跳过），已重建同一 jar 的独立镜像。真实 HTTP 共 35 项通过（0 失败/跳过），覆盖精确边界、超限不变、恢复、旧布局与图片归属回归；无本 Issue 未验证项，合并状态以 PR #374 为准。详见[实施记录](mindmap-serialized-size-plan-20261207.md)。

### 2026-12-07 导图边界与概要范围跟随（#365 / PR #376）

实现和验收已完成，PR #376 待合并：节点增删、同父排序、跨父移动按原成员 ID 重算连续包络，空范围才删除，撤销/重做恢复范围与装饰顺序。新增 51 项回归，定向 85/85、全量 506/506、lint 与生产构建通过；集成 main 1bec2d5 后前端无差异。生产包在 18365 连接独立后端 18363，六项真实 Chromium 验收全部通过（含两轮撤销/重做、空态、真实 HTTP 409 与保存回读），0 跳过；本次只更新 #365 交付信息，不重算下方历史统计，合并状态以 PR #376 为准。详情见[范围跟随设计与验证记录](mindmap-decoration-range-plan-20261207.md)。

### 2026-12-07 待合并：导图退出编辑布局同步（#364 / PR #380）

退出编辑按文档保存、当前结构布局保存的顺序执行，失败保留编辑与待保存状态；查看拖拽和折叠返回编辑时仅同步实际操作，支持整批撤销并保留其它结构。补齐布局失败后的保存按钮重试、切书与重载清理、文档保存等待期间新编辑的请求前保护。

已 rebase 到 main `4282049`，保留 #365 与 #366；最终 `pnpm test --maxWorkers=1` 完整 48 文件 / 523 项通过，exit 0（144.94s）。旧双 worker 全量因 OOM / worker 错误失败，已由本次完整结果替代，不以旧 472 项为最终结论。页面状态回归 15/15，lint、类型、生产构建通过；rebase 前后完整前端 tree 相同，复用三项生产 E2E（19.3s）与 19 次真实 HTTP 全部 200 的证据，mock 仅异常注入。独立静态审查发现的唯一 P2 已经 RED/GREEN 修复并复审通过。当前保持 **Draft，验证通过待协调者合并**，未计为已交付；详细证据与 #368/#369 后续集成边界见[实施记录](mindmap-layout-sync-plan-20261207.md)。

### 2026-12-07 导图图片归属校验（#363 / PR #372）

保存与历史恢复时批量校验节点图片存在且归属当前用户，拒绝非法与溢出资源编号，嵌套引用去重。后端完整打包 518 项测试通过；重建隔离镜像后，独立库真实 HTTP 保存、恢复、跨用户与非法输入验收 23 项通过。交付与合并状态以 PR #372 为准，验证详情见[实施记录](mindmap-image-ownership-plan-20261207.md)。

### 2026-12-07 开发中：导图版本份数与字节双阈值（#367）

指定 worktree 增加历史快照 UTF-8 字节预算：`mindmap.version-bytes` 默认 32 MiB，保留原份数上限并保护最近 `min(3, 份数上限)` 份。份数为 1/2 时维持原语义，最近版本始终可恢复；配置种子更新 schema，migration 只追加新版本。此项尚未合入；独立 PostgreSQL 已通过 11/11 真实 JSONB 预算断言、schema/migration 各双跑（省略历史 DROP、事务回滚）、v36 自定义保留与业务注释检查。配置层份数范围仍为 1–200；基于 main `4282049` 的最终完整 package 已通过 567 项测试（86 份 fresh 报告，失败/错误/跳过均 0），同 jar 重建 `verify-367` 后真实 HTTP 主套件 17 项及补充 7 项通过（0 失败/跳过，882 条请求），参数值/类型/备注已恢复；首轮脚本字段契约错误与复验分开留痕。发布前 rebase main `d131fae` 并确认 Java 树不变，保留 #364 进度段。无本 Issue 未验证功能项，PR #375 保持 Draft，等待协调者合并，不计入已交付清单。详见 [实施计划与交接](mindmap-version-budget-plan-20261207.md)。

### 2026-12-07 验收通过：导图未保存离开保护（#368 / PR #379）

路由离开、同组件切书和原生 beforeunload 统一保护文档与布局 dirty；取消保留本地，导航完成后先 reset 再改变保存目标。既有 6 项 deferred 修复已复验，保存/加载的 disposed、epoch、bookId 保护隔离旧回调；pagehide 补齐纯布局最佳努力保存及原书原文档校验。已整合 main `d2ddbfc` 的 #364/#365/#366/#367，新增未提交 rename draft 的独立离开保护：IME 合成中立即上报，恢复原文/Escape 清理，不冒充文档 dirty 或自动保存。新增组件/页面 7 项准确 RED→GREEN；install/lint/types/build 通过、串行全量 50 文件 554/554、生产 E2E 7/7。真实生产包 5 项 page.reload 验收通过：聚焦草稿/IME 原生确认取消后草稿与焦点保留，无改动/恢复原文/Escape 不拦截，均无 PUT 且 revision 不变；verify-367 真实 PUT/GET、延迟响应取消/确认切书与布局 503→pagehide PUT 200 再次 PASS。保留真实与异常注入边界。交付状态以 PR #379 的精确 head 评审和合并记录为准，不重算下方历史统计。范围、证据与回滚见[实施记录](mindmap-leave-guard-plan-20261207.md)。

### 2026-12-07 增量交付：Go 用户 Excel 导入导出（#330 / PR #351）

补齐 Go 兼容后端的用户 Excel 导入导出，接口与列顺序对齐 Java `SysUserController`：`POST /system/user/export`（`system:user:export`，11 列、部门完整路径、字典标签、长整数与时间格式）、`POST /system/user/importData`（multipart `file` + `updateSupport`，逐行复刻 `SysUserImportListener`：查重、校验、初始密码取 `sys_config` 缺项回退 `123456`、超管保护与数据范围、失败聚合文案）、`POST /system/user/importTemplate`（仅登录）。新增 `internal/httpapi/xlsx_read.go` 与 `xlsx_cells.go`：仅用 `archive/zip` + `encoding/xml` 的 XLSX 读写，支持 inlineStr/sharedStrings/数字单元格，限制 10000 行、64 列、单部件 32MB；`internal/sysaccount` 新增 `ExportUsers`/`ImportUsers`，`internal/storage/postgres` 新增参数化 SQL（递归 CTE 部门路径、负责人左连接、字典标签等）。未新增第三方依赖，未改 Java 与前端。`gofmt`/`go vet`/`go test`/`go build` 全绿（479 用例），真实 DB/HTTP/浏览器联调按 #317 统一验收口径未在本 PR 执行。本增量已在 PR #351 合并（合并提交 `ea0388b`），Issue #330 自动关闭，Go 用户管理接口补齐。

### 2026-12-07 增量交付：Go 构建与测试 CI（#354 / PR #357）

新增 `.github/workflows/go-ci.yml`，为 `livebook-server-go` 提供持续集成：`go build ./...`、`go vet ./...`、`go test -count=1 ./...` 与 `go test -race -count=1 ./...` 四步（GitHub 托管 runner 自带 gcc，覆盖本机无 gcc 无法执行的竞态检测），Go 1.27.x 带模块缓存。仅当 `livebook-server-go/**` 或 workflow 文件变更时触发，不影响 Java 与前端 PR。本地（Windows go 1.27.4）复验 build/vet/test 全绿 479 用例；`-race` 由 runner 执行。本增量已在 PR #357 合并，Issue #354 关闭，Go 改动的回归验证从依赖开发自觉转为 CI 兜底。

### 2026-12-07 增量交付：PDF 工具增强移植与遗留清理（#352 / PR #353）

将 63 工作区遗留的未提交 PDF 工具增强移植入 main：`PdfDocumentUtils` 增加 OCR 扫描页判定（`pagesNeedingOcr`，文本层 < 20 字符且含可见内容时标记）与页面抽取/替换（`extractPages` / `replacePages`，保留页树继承资源），配套 6 个新增单元测试，模块测试 10/10 通过。只合入与免费第三方 OCR 约束不冲突的基础 PDF 能力，不含未替换的 Azure 原型 worker/队列/调度。

同期清理仓库遗留：删除 12 个已合并远端分支（263/279/317/329/331/332/333/334/335/336/337/338）与 2 个遗留 worktree；未交付的 OCR 任务骨架（任务表 `livebook_ocr_job`、队列/worker、Azure 原型、v32/v33 迁移草案）打包留存于 `.ai-out/ocr-skeleton-20261207/`（不入库，参考价值为主）。OCR 免费供应商适配器仍未实现，M6 未闭环。

### 2026-12-05 静态验收：Go 若依框架接口兼容（#317）

以 manifest 132 个共享/框架端点为基准逐条核对 Go 路由、权限串、`R{code,msg,data,page}` 包络、分页、长整数与 401/403/404/405 映射：116 个已实现（若依框架 131 个中 116 个，88.5%），16 个缺失且全部返回 404。发现并修复 2 个 `optionselect` 被 `/{id}` 通配误吞的接线缺陷（修复前返回业务 500），并补失败先行单测；未新增业务模块。按用户要求仅做代码审查，未连接数据库/Redis/MinIO，未跑 Docker、真实 HTTP、浏览器或 Playwright，不能视为运行验收。缺口、页面影响与解除条件见[验收记录](go-framework-acceptance-20261205.md)。

### 2026-12-05 增量交付：Go 若依部门与岗位管理（#310）

继续 M17，Go 服务挂载 `sys_dept` 与 `sys_post` 的组织维护：部门扁平列表/排除子树/下拉/详情/增改删，岗位分页/下拉/部门树/详情/增改删/批量删除与导出。权限串、`code/msg/data/page` 包络、长整数序列化、401/403、601 警告与 Java 对齐；数据范围按 `DataScopeType` 解析并对多角色按 OR 合并，部门修改阻断父子循环，删除前检查下级/用户/岗位引用，写操作全部参数化 SQL 且包在事务内。

本轮按用户要求仅做代码审查与本地单元验证：`gofmt`、`go vet`、`go test -count=1 ./...` 与 `go build ./...` 通过；真实 DB/Redis/HTTP、Docker、浏览器与 Playwright 均未执行。详见[实施记录](go-dept-post-plan-20261205.md)。
### 2026-12-05 代码交付：Go 若依审计日志与监控接口（#316）

继续 M17 的共享支撑分组，Go 服务新增当前后台 UI 实际调用的审计与监控端点：登录日志、操作日志的列表筛选/分页/排序、导出、删除、清空与账号解锁，在线用户列表、本人在线设备与强退，以及缓存监控。审计参数与返回文本按 Java 的敏感字段清单脱敏；在线会话只来自 `livebook:go:admin:session:` 扫描并回查 `sys_user`/`sys_client`，强退只删除 64 位小写摘要键，不触碰 Java Sa-Token 键、前台会话或业务缓存；Go 会话不记录客户端 IP/UA，对应字段保持空串而不伪造。SnailAI 相关监控路径继续 404。

按用户要求本轮仅代码审查与本地工具链检查（gofmt、go vet、go test、go build）通过，未创建隔离库/Redis，未运行 Docker、真实 HTTP、浏览器或 SQL 迁移，不能视为已完成运行验收。详见[实施记录](go-audit-monitor-plan-20261205.md)。

### 2026-12-05 增量交付：Go 后台登录与会话认证（#308）

继续 M17，Go 服务挂载后台 UI 登录闭环：`GET /auth/code`、`POST /auth/login`、`POST /auth/logout`、`GET /system/user/getInfo`、`GET /system/menu/getRouters`。验证码写 `global:captcha_codes:` 并一次性消费；登录请求支持 UI 的 RSA + AES 解密；会话键 `livebook:go:admin:session:` 与前台隔离；每次鉴权复核 `sys_user` 状态、密码指纹与持久化吊销版本。

跨 Java/Go 吊销采用独立 `livebook_admin_auth_state` 表与 `sys_user` 触发器（schema/migration v35），Java 侧停用、改密、重置、删除都会推进版本，重新启用也不能复活旧 token；不复用前台 `livebook_front_auth_state`。隔离库、触发器、双重 SQL、38 项真实 HTTP 与浏览器登录已通过；未在共享库执行迁移，Java/Go 成功响应逐字节差分与验证码限流未做。详见[实施记录](go-admin-session-plan-20261205.md)。

### 2026-12-05 增量交付：Go 若依权限菜单与动态路由（#309）

继续 M17，Go 服务按当前 UI 实际调用的端点补齐 `/system/menu/**`：列表、详情、下拉树、角色菜单树、新增、修改、删除与级联删除，`getRouters` 复用 #308 实现、不重复注册。权限按 Java 注解逐端点判定（超管角色 + `system:menu:*`），权限串与角色每次请求读权威库、不缓存；响应包络、长整数与业务错误与 Java 契约一致，写入校验顺序与 601 警告同 Java。本轮按用户要求仅代码审查，验证范围为 gofmt、`go vet`、单元测试与编译；真实数据库/HTTP/浏览器未纳入交付验证。同时修复 #308 遗留的非超管 `getRouters` 在 PostgreSQL 上 `DISTINCT` 排序失败。详见[实施记录](go-menu-rbac-plan-20261205.md)。

### 2026-12-05 增量交付：Go 运行时与数据适配（#307）

继续 M17，Go 服务新增环境变量存储配置、PostgreSQL/Redis 连接池、并发就绪探测、事务助手、雪花 ID、统一错误映射与请求上下文；依赖不可用时启动失败关闭。容器内格式、静态、普通与竞态测试及镜像构建通过；隔离库 `livebook_verify_307` 真实完成提交、回滚与 1000 个并发雪花 ID 写入；本机进程与 Compose 容器各一轮真实 HTTP 探针通过。

业务与管理端接口仍返回 404，不能切换 UI；生产 Compose 未加入 Go 服务。证据与未验证项见[实施记录](go-runtime-adapter-plan-20261205.md)。

### 2026-12-04 代码交付：Go账号安全变更事务（#305）

继续 G1，新增已有前台账号启停与密码替换的 PostgreSQL 事务写入器，固定先锁账号再锁版本，同事务推进持久化 auth_version 并记录审计字段。启停双向变化均吊销旧版本，同状态请求幂等；改密比较实际验证时的原始密码哈希、版本及状态，冲突不重读升级，缺失状态不补零，溢出与提交异常失败关闭。

按用户要求仅完成主审、独立代码审查及静态格式/编码检查后合入，新增测试源码未执行，未编译、构建镜像、运行 SQL 或做环境验收。不含账号创建/版本初始化、Java 全部账号写入及会话联动，账号路径仍为 404，不能切换 UI；Java 通用用户管理与导入也须后续专门纳入吊销协议。详见[实施记录](go-account-mutation-plan-20261204.md)，不重算运行验收完成率。

### 2026-12-04 代码交付：Go账号权威状态与会话存储（#303）

继续 G1，新增 PostgreSQL 同一语句快照读取与 Redis 原子 NX/固定过期会话适配器，缺失版本不补零，歧义客户端和未支持的非空 IP 白名单明确拒绝。schema / migration v34 双写新增 livebook_front_auth_state，仅首次建表回填，重复脚本不重置或重建缺失版本行；本轮没有执行 SQL。

按用户延续的仅代码审查要求，本次源码审查后合入，未运行构建、测试、竞态、镜像、SQL 双跑、HTTP、浏览器或并存验收。依赖已锁定，运行配置、密码/验证码、注册登录和 Java/Go 双向事务吊销仍未接线，业务路由继续 404，不能切换 UI；见[实施记录](go-auth-storage-plan-20261204.md)。

### 2026-12-04 代码交付：Go前台会话与鉴权核心（#301）

继续 G1，新增安全随机令牌、Go 独立摘要键、固定到期、账号/客户端/密码指纹/持久化版本复核、幂等登出和前台鉴权中间件；签发比较实际密码验证时的原始快照，拒绝并发改密后升级旧凭据。适配器接口与测试源码已补充，未接入账号或业务路由。

用户明确要求本轮仅代码审查，通过后提 PR 合并；本切片按该指示交付，未运行构建、测试、竞态、镜像、HTTP、浏览器或并存验收，不重算运行验收完成率。PostgreSQL / Redis、BCrypt、验证码、注册登录、SQL 吊销状态与 Java 双向联动仍待后续 G1 完成，不能据此切换 UI。审查修复、限制和接线条件见[实施记录](go-front-session-core-plan-20261204.md)。

### 2026-12-04 增量验收：Go兼容后端基础（#276）

新增 `livebook-server-go`，与 Java 后端并存。当前交付为独立 HTTP 服务、命令行配置、进程存活检查、统一 JSON 响应/分页/长整数类型、优雅停止及非 root 静态产品镜像。普通与竞态测试、镜像构建及独立端口的 6 条真实 HTTP 检查通过，证据与限制见[实施和验收记录](go-backend-foundation-plan-20261204.md)。

同一份 UI 整体选择 Java 或 Go 是后续业务兼容目标；账号、前台业务及管理端接口尚未交付，当前未实现路径明确返回 404，不能据此切换 UI。本增量仅在关联 PR 合并且验证完成后视为基础已交付，不代表完整 Go 后端可替换 Java。

### 2026-12-04 增量验收：SQL/Maven 内容类型匹配（#274）

PostgreSQL 模板支持 SQL（`2`）内容，Maven 模板支持多文件项目片段（`5`）；两者保留历史源代码（`1`）类型兼容，前台按类型过滤后可选择对应模板。Shell 与配置文件继续不提供未交付执行器。本次只修正模板元数据，不扩展前台多文件编辑能力，也不迁移已有单元。

本增量仅在关联 PR 合并且后端测试、重建镜像后的真实接口与浏览器验收通过后视为已交付，验证记录见关联 PR；不重算下方历史统计。

### 2026-12-04 增量验收：前台中英文多语言（#264）

前台书柜、检索、登录注册、笔记与 Markdown 编辑器、PDF 阅读与批注、导图及工具面板、学习单元、个人中心支持中文 / English 即时切换，刷新后保留偏好；页面标题、日期、组件与固定服务错误联动。用户书名、昵称、笔记、代码和导图节点保留原文，编辑器切换保留正文、选区及撤销历史，英文手机与平板布局无横向溢出。

验证范围、真实 HTTP、Docker 隔离与浏览器记录见[专项验收记录](history/front-i18n-verification-20261204.md)，方案见[实施方案](front-i18n-plan.md)。本增量仅在关联 PR 合并且验证通过后视为已交付，未重算下方历史统计。

### 2026-12-03 增量验收：前台全屏布局与导图侧栏（#259）

书柜、检索、笔记、实验、个人页移除外层固定最大宽度；导图采用占满可用视口的画布，操作、样式与大纲整合到可收起的右侧卡片。窄屏默认收起面板并保留底部导航空间，进入节点重命名等画布操作时自动收起面板。验证范围与实际命令见[专项验收记录](history/frontend-workspace-layout-20261203.md)。本增量仅在关联 PR 合并且验证通过后视为已交付。

### 2026-12-03 增量验收：移除日志平台与监控服务（#257）

面向 2 核 2GB 的部署精简：移除本地日志平台的三个服务及其卷声明、静态配置与环境变量模板；两套部署均移除 Monitor 和代理入口，显式关闭应用与 SnailAI 的监控注册。两套 Compose 均保留 7 个服务，保留业务数据与现有历史日志卷，日志排查继续使用 Docker 日志轮转和 logback 文件。

本增量仅在关联 PR 合并且验证通过后视为已交付；本次不修改 JVM/数据库资源参数，不代表已通过 2GB 环境验收。

### 2026-12-03 增量验收：阅读器缺少 PDF 提示（#255 / PR #256）

本次分支已实现并验收：后台建书未上传 PDF 时，阅读器显示专属普通提示；文件取流故障显示可重试说明；补传 PDF 后当前页面重新加载可恢复阅读。新增前台受保护的 `/livebook/front/book/{id}/pdf/availability` 元数据检查，不修改原取流实现。

验证结果为后端 213 项、前端 421 项、真实浏览器 15 项通过，另验证漏配/错配专用地址会前置阻断。完整范围、HTTP 结果与环境收尾见[专项验收记录](reader-pdf-availability-20261203.md)。本增量仅在关联 PR 合并后视为已交付，未重算下方 12 月 1 日的全仓统计；OCR 按用户要求暂停，不属于本次范围。

### 2026-12-04 增量验收：移除外部平台登录与绑定（#261 / PR #262）

移除后台 social/xcx 认证策略、前端第三方登录入口与账号绑定页、JustAuth 配置及客户端授权选项；保留密码、短信/邮箱和 LiveBook 前台独立认证。项目迁移删除 `sys_social` 表及全部绑定记录；执行迁移前须确保可从备份恢复。分支镜像、真实 HTTP、页面主路径/错误态/空态、SQL 新建与升级及幂等双跑均已验收，详见[专项验收记录](history/multiplatform-login-removal-20261204.md)。本项在关联 PR 合并后视为已交付；共享 `livebook` 库尚未执行删表迁移。

### 2026-12-04 增量验收：前台导出仅含本人学习数据（#267）

前台单书 ZIP、单篇 Markdown 和批注 PDF 收紧为当前登录用户：笔记、附件、导图图片引用及批注均按本人筛选；批注 PDF 从共享原件即时生成私人磁盘副本，不读取或修改历史全书聚合 PDF。管理端原有导出范围与权限保留，前端页面与 API 调用无需修改。个人 PDF 生成限制进程内并发并清理临时文件。

本次业务模块 231 项、前端 437 项、最终镜像 14 次真实双账号 HTTP、9 项浏览器、9 项 E2E 冒烟及繁忙/恢复检查通过，详见[方案与验收记录](export-owner-isolation-20261204.md)。本增量仅在关联 PR 合并后视为已交付；Go 兼容实现须以此修复后的行为为契约，当前不代表 Go 服务已交付。

### 2026-12-04 代码交付：个人学习空间自助管理（#272 / PR #273）

实现公共资源归属、个人书柜及独立分类标签、前台私人书籍/PDF 自助、后台归属筛选和文件访问隔离。用户明确要求停止后续验证，本次完成代码交付；最终主干集成后的运行验收未完成，不据此重算验收完成率，具体范围与未完成项见[实施计划](personal-learning-space-plan-20261204.md)。

完整构建、模块测试、镜像重建、独立数据库双跑、双用户真实 HTTP 和浏览器验收均未执行；PR 保持 Draft，不得合并。是否完成代码实现以 PR 最新变更为准，本文不构成运行通过的证据。

## 2. 里程碑完成情况

| 里程碑 | 主题 | 关闭 / 总数 | 状态 |
|---|---|---|---|
| M0 | 仓库初始化与协作规范 | 19 / 19 | ✅ 全部完成 |
| M1 | 前台学习工作台 | 6 / 6 | ✅ 全部完成 |
| M2 | 后端书柜与阅读 API | 6 / 6 | ✅ 全部完成 |
| M3 | 书籍导入与书柜元数据 | 5 / 5 | ✅ 全部完成 |
| M4 | PDF 阅读与批注 | 5 / 5 | ✅ **本轮全部完成**（#56 / #57 / #60 已交付） |
| M5 | Markdown 笔记与思维导图 | 6 / 6 | ✅ **本轮全部完成**（#61 导图聚合已交付） |
| M6 | OCR 识别与人工校对 | 3 / 5 | ⚠️ #63 调度入库、#64 覆盖层校对未开始 |
| M7 | 学习单元与代码执行器 | 2 / 3 | ⚠️ 四语言执行器已交付（#66），SQL/Maven 待做（#67） |
| M8 | 导出备份与整体验收 | 7 / 9 | ⚠️ #70 端到端验收 |
| M9 | 管理后台补全 | 10 / 10 | ✅ 全部完成 |
| M10 | 博客与示例模块移除 | 5 / 5 | ✅ 全部完成 |
| M11 | 技术基线确认与进度报告 | 7 / 7 | ✅ 全部完成 |
| M12 | 前台视觉与品牌统一 | 1 / 1 | ✅ 全部完成 |

### 开放 Issue 明细（按优先级）

| Issue | 主题 | 里程碑 | 阻塞说明 |
|---|---|---|---|
| #63 | OCR 任务调度与结果入库 | M6 | 免费供应商适配器未实现，骨架留存 `.ai-out/ocr-skeleton-20261207/` |
| #64 | OCR 覆盖层与人工校对 | M6 | 依赖 #63 |
| #70 | 端到端验收与扫描样书实测 | M8 | 依赖 OCR 落地，需真实扫描样书 |
| #263 | 补齐框架数据库初始化缺口 | M14 | `sys_message_read` 缺少初始化来源及既有框架注释缺口，独立追踪 |
| #317 | 完成Go若依框架接口兼容验收 | M17 | 真实环境验收统一口径，承接各 Go PR 未验证项 |
| #333 | 补齐Go角色导出接口 | M17 | Go 后台接口系列 |
| #334 | 补齐Go后台注册接口 | M17 | Go 后台接口系列 |
| #335 | 补齐Go客户端配置导出 | M17 | Go 后台接口系列 |
| #336 | 增加本地主分支推送保护钩子 | M17 | workflow 增强 |
| #337–#347 | 实现Go前台与管理端业务（11 项） | M18 | Go 业务兼容大头，仅 #337 开工 |

## 3. 后端实现盘点

### 3.1 LiveBook 业务模块

| 指标 | 数值 |
|---|---|
| Java 主文件 | 181 |
| 测试文件 | 16（99 个 `@Test`） |
| Controller | 27 |
| HTTP 接口 | **131** |
| 业务表 | **24** |
| 迁移版本 | v1–v25 |

### 3.2 接口分布（按控制器前缀）

| 前缀 | 说明 |
|---|---|
| `/livebook/book`、`category`、`tag`、`author`、`publisher` | 书柜与元数据 |
| `/livebook/chapter`、`reading` | 章节目录与阅读进度 |
| `/livebook/note`、`note-anchor` | 笔记与多粒度原文锚点 |
| `/livebook/annotation`、`annotation-pdf`、`annotation-note` | 批注、批注版 PDF、批注与笔记关联 |
| `/livebook/cell` | 学习单元与运行模板、运行记录 |
| `/livebook/front/mindmap` | 前台思维导图聚合、布局保存/重置与学习单元只读详情 |
| `/livebook/asset`、`media` | 资源与媒体代理 |
| `/livebook/backup` | 全库备份下载 |
| `/livebook/front/**` | 前台只读与个人数据（需 `user_type = lb_front`） |

### 3.3 业务表（24 张，均为 `livebook_` 前缀）

| 分组 | 表 |
|---|---|
| 书柜（10） | `livebook_book`、`livebook_book_file`、`livebook_book_tag`、`livebook_book_author`、`livebook_book_read`、`livebook_category`、`livebook_tag`、`livebook_author`、`livebook_publisher`、`livebook_chapter` |
| 笔记（5） | `livebook_note`、`livebook_note_revision`、`livebook_note_tag`、`livebook_book_note`、`livebook_note_anchor` |
| 批注（3） | `livebook_annotation`、`livebook_annotation_rect`、`livebook_annotation_note` |
| 资源（2） | `livebook_asset`、`livebook_asset_note` |
| 学习单元（3） | `livebook_cell`、`livebook_cell_file`、`livebook_cell_run` |
| 思维导图（1） | `livebook_mindmap` |

尚未建表（对应功能未交付，不得提前引用）：`livebook_ocr_job`、`livebook_ocr_block`、`livebook_ocr_block_revision`（OCR，属 #63/#64）。

## 4. 前端实现盘点

| 指标 | 数值 |
|---|---|
| LiveBook 页面 | 24 个 `.vue` |
| LiveBook 接口封装 | 44 个 `.ts` |

### 页面清单

**前台**（`src/views/livebook/library/`）

| 文件 | 状态 |
|---|---|
| `index.vue`、`search.vue` | 个人书柜（`scope=mine`，最近阅读优先）与全馆书目检索 |
| `notes/index.vue`、`notes/edit.vue` | 笔记列表、Milkdown 编辑器（含**来源批注条带**） |
| `reader/index.vue` | PDF 阅读器（**三态批注、逐行高亮、批注面板与回跳、关联笔记徽标**） |
| `mindmap.vue` | 思维导图（Vue Flow 聚合章节/重点/疑问/代码实验/笔记，支持折叠、拖拽、布局保存与 SVG/PNG 导出） |
| `profile.vue`、`layout.vue` | 个人中心与前台布局 |

前台壳层已统一 LiveBook 品牌、emoji 导航与亮暗主题（`html.dark` + `--lb-*` 令牌）；笔记编辑器正文使用思源宋体系统字体栈，代码块保持等宽。

**后台**（`src/views/livebook/`）

| 目录 | 页面 |
|---|---|
| `book/` | 书籍、分类、标签、作者、出版社 |
| `chapter/`、`cell/` | 章节维护、学习单元 |
| `note/` | 笔记管理、笔记结构 |
| `annotation/` | 批注管理（含**批注版 PDF 生成与下载**） |
| `backup/` | 备份与导出 |

## 5. Python 服务

| 服务 | 位置 | 状态 |
|---|---|---|
| 代码执行器 | `runner/` | ✅ 可用（Python / Java / C / C++ 隔离容器执行），由 #66 交付 |

## 6. 测试与质量

| 项 | 数量 | 状态 |
|---|---|---|
| 后端测试用例（livebook-core） | 99 | ✅ 全绿 |
| 前端测试 | 110 例 / 10 文件 | ✅ 全绿 |
| 端到端验收 | — | ❌ 未开始（Issue #70） |

## 7. 环境与部署

| 服务 | 用途 | 状态 |
|---|---|---|
| postgres | PostgreSQL 18 + zhparser | ✅ |
| redis | Redis 8 | ✅ |
| minio | 对象存储 | ✅ |
| app | 后端（`livebook/server:6.0.0`） | ✅ |
| web | Nginx 托管 livebook-ui | ✅ |
| runner / snailai | 辅助服务 | 按需启动 |

## 8. 已知问题与风险

| 问题 | 影响 | 建议 |
|---|---|---|
| 共用环境缺 livebook 业务表的历史遗留 | 部分页面 500 | 已在文档记录，部署时按 `sql/livebook_schema.sql` 初始化 |
| 第三方 OCR 供应商未选型 | #63/#64 无法落地 | 选型后用代表性扫描技术书评测 |
| 端到端验收未做 | 无法确认整链路 | Issue #70 |

## 9. 建议的后续优先级

1. **#67 SQL 与 Maven 执行器** —— 依赖已交付，补齐 M7
2. **#63 / #64 第三方 OCR 选型与主链路** —— 供应商未定，需先评测再接入
3. **#70 端到端验收** —— 收口必做
4. **#154 阅读器与笔记路由可读标识** —— 体验优化，独立可做

## 附录：数据复现命令

```bash
# 后端规模
find livebook-server-java/livebook-modules/livebook-core/src/main/java -name "*.java" | wc -l
find livebook-server-java/livebook-modules/livebook-core/src/test -name "*.java" | wc -l
grep -rh "@Test" livebook-server-java/livebook-modules/livebook-core/src/test --include=*.java | wc -l
grep -rhoE '@(Get|Post|Put|Delete)Mapping' livebook-server-java/livebook-modules/livebook-core/src/main/java/org/dromara/livebook/controller/ | wc -l
grep -c 'CREATE TABLE IF NOT EXISTS livebook_' sql/livebook_schema.sql
grep -oE "^-- v[0-9]+" sql/livebook_migration.sql | tail -1

# 前端规模
find livebook-ui/src/views/livebook -name "*.vue" | wc -l
find livebook-ui/src/api/livebook -name "*.ts" | wc -l

# 开放 Issue（仓库禁用 gh，改用 API）
curl -s -H "Authorization: Bearer $GITHUB_TOKEN" \
  "https://api.github.com/repos/code-chenxi/LiveBook/issues?state=open&per_page=100"
```
