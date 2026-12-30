# 双后端 UI 接口兼容清册与验证记录（2026-12-04）

Issue #277；实现基线 `796c76b3d844931aa8888f557a4a5272db53f669`。同一份 UI 通过配置选择 Java 或 Go 后端，两套服务可以同时运行。前台、管理端和共享支撑接口均列入清册；Go 管理端纳入兼容目标并按阶段补齐；Java 与 Go 会话各自独立，不承诺 token 互认。#272 未合入，本清册不引用其接口。清册和工具完成不等于 Go 业务兼容完成。

## 精简实施计划

- [x] 追溯 UI API、独立下载/PDF/媒体调用、请求封装、Java Controller 和 DTO，生成 `scripts/compat/manifest.json`；前台逐端点记录，后台及共享接口按模块分组并保留端点来源。用来源指纹校验避免清册静默过期。
- [x] 先写失败测试，再实现 Python 标准库 HTTP 差分器：严格 JSON 类型与数值比较、显式 JSON Pointer 非确定叶字段、状态与媒体类型、二进制字节、超时及安全错误摘要。默认只允许 GET/HEAD；写请求须同时声明授权和隔离环境，凭据与秘密正文只从显式指定的 `.ai-tmp` 文件读取。
- [x] 用本地真实 HTTP 服务测试退出码、无重定向、授权与脱敏。测试仅证明工具行为；匿名样例固定 HTTP 200/业务 401 和顶层 `page:null`，不把拒绝访问当作成功业务验证。
- [x] 对已运行 Java 服务执行匿名只读取样，核对 `R.getPage()`、`PageResult` 与大数序列化源码；记录实际 HTTP 状态与结构，成功分页只以源码证据固定 `page == data`，未登录时不猜测成功载荷。
- [x] 执行全套兼容工具测试、来源校验、UTF-8/LF/乱码、文档链接/格式与秘密文件检查；创建 Draft PR 并补齐规范提交、三段验证记录、自检评论和 Issue 状态，保留工作区供独立评审，不合并。

## 评审关注点

显式忽略不得掩盖缺失字段或类型变化；HTTP 200/业务 401 不得被误报成功；大整数和小数不得经浮点近似；重定向不得转发凭据；报告不得含正文、令牌、对象键或异常消息中的秘密。

## 清册结构与目标选择

[机器可读清册](../../scripts/compat/manifest.json)按 `method + path` 定位端点；每项保留 `frontend` 调用文件/行、函数、URL 和参数表达式，`java` 保留 Controller 文件/行、方法签名、权限与匿名标记，`model_refs` 指向 DTO 字段及继承来源。`sources` 保存 UTF-8/LF 指纹，`inventory.py --check` 检测漂移。Java 字段列表用于追溯，不冒充忽略注解和 Jackson 配置的完整 JSON Schema。API 包装清册包含历史/可能未使用的包装，不能推断当前所有路由均可达。

共 **64 个前台、109 个后台、132 个共享 HTTP 端点**，303 个来源文件、121 个关联 Java 模型，未匹配调用为 0。前台 64 项含 `GET /livebook/front/asset/list/{noteId}` 这一仅在 Controller 存在的辅助项，明确 `frontend=[]`；另外两套旧/新章节包装和阅读进度包装合并到同一实际端点。共享 SSE/WebSocket 另有 `stream_transports`，只登记来源和默认路径，不用有限 HTTP 比较假称通过流式协议验收。

同一 UI 的前台和后台请求封装均使用 `VITE_APP_BASE_API`，开发环境还需整体调整 Vite 代理目标。部署选择整套 Java 或整套 Go；本 PR 不改 UI 配置，不按 `/livebook/front/**` 与后台路径分配到不同语言服务。Go 后台按已确认方案分阶段补齐，直接访问既有 PostgreSQL、Redis、MinIO 与 runner；清册中的 `admin_phased_scope` 表示管理端已纳入兼容范围，具体交付阶段由后续 Issue 排期。Java 与 Go 会话独立，不承诺 token 互认。`shared` 是支撑接口分组，不表示允许前台 token 访问后台权限接口。

来源：[前台请求封装](../../livebook-ui/src/utils/livebookFrontRequest.ts)、[后台请求封装](../../livebook-ui/src/utils/request.ts)、[Vite 配置](../../livebook-ui/vite.config.ts)、[前台令牌存储](../../livebook-ui/src/utils/livebookFrontAuth.ts)、[前台服务端边界](../../livebook-server-java/livebook-modules/livebook-core/src/main/java/org/dromara/livebook/utils/LiveBookFrontGuard.java)。前台 `Livebook-Front-Token` 和后台 `Admin-Token` 分开；前台 `clientid` 用 `VITE_APP_LIVEBOOK_FRONT_CLIENT_ID`，后台用 `VITE_APP_CLIENT_ID`。工具不假定两个后端签发的 token 互通。

## 统一响应的实际线格式

[R.java](../../livebook-server-java/livebook-common/livebook-common-core/src/main/java/org/dromara/common/core/domain/R.java)末尾的 `getPage()` 会被 Jackson 作为 getter 序列化。因此实际 R 包络必须同时考虑 `code`、`msg`、`data`、`page`：

- 普通成功/错误响应：`page:null`，`data` 可以是对象、数组、标量或 null；不能删掉空字段或把 null 改成 `[]`。
- 分页成功：`data` 为 [PageResult](../../livebook-server-java/livebook-common/livebook-common-core/src/main/java/org/dromara/common/core/domain/PageResult.java)，含 `rows`、`total`；顶层 `page` 与 `data` 相等，不能只在顶层给 `rows/total`。`build(list)` 与带参构造器把 null 集合转为空数组，无参 `build()` 本身不会初始化 rows，不能把源码未保证的分支写成事实。
- HTTP 与业务码独立。本次真实未登录响应是 HTTP **200**、数字 `code:401`、`data:null`、`page:null`，`msg` 为 string。工具中业务 401 只作为匿名拒绝访问预期，不能视为成功业务返回。
- [BigNumberSerializer](../../livebook-server-java/livebook-common/livebook-common-json/src/main/java/org/dromara/common/json/handler/BigNumberSerializer.java)与 [JacksonConfig](../../livebook-server-java/livebook-common/livebook-common-json/src/main/java/org/dromara/common/json/config/JacksonConfig.java)决定 Long/BigInteger 在闭区间 `[-9007199254740991,9007199254740991]` 内输出 JSON number，区间外输出 string；BigDecimal 用 string。部分 TypeScript 类型仍写 number 或 number|string，不能据此改变真实线格式。
- 二进制下载不经过普通 JSON 包络。PDF.js 原件流需 `Range`、206、Content-Range、Accept-Ranges；不存在或取流失败可为 404。MD/ZIP/PDF 还涉及媒体类型、Content-Disposition。错误时可能回 JSON，须先看 HTTP/媒体类型再决定解析方式。

分页成功形态、大数边界及 DTO 字段在本次属于源码证据；未登录取样没有覆盖真实成功分页，不能写成已经通过认证业务联调。

## 前台逐端点清册

下表中的类型均为 Java 返回签名；所有 `R<...>` 均服从上述四字段包络。路径参数和实际请求 DTO/查询类型完整保存在 manifest 的 `java.parameters`、`model_refs`，UI 参数表达式保存在 `frontend.request`，源码行号可直接定位。仅登录/注册方法匿名；其余前台端点由前台账号边界保护。

| 方法 | 路径 | 参数/请求体（Java） | 返回签名 |
|---|---|---|---|
| DELETE | `/livebook/front/annotation-note/annotation/{annotationId}/notes/{noteIds}` | `@PathVariable Long annotationId, @PathVariable List<Long> noteIds` | `R<Integer>` |
| DELETE | `/livebook/front/annotation/{ids}` | `@PathVariable List<Long> ids` | `R<Void>` |
| DELETE | `/livebook/front/cell/{ids}` | `@PathVariable List<Long> ids` | `R<Void>` |
| DELETE | `/livebook/front/mindmap/{bookId}/layout` | `@PathVariable Long bookId` | `R<Void>` |
| DELETE | `/livebook/front/note-anchor/{ids}` | `@PathVariable List<Long> ids` | `R<Integer>` |
| DELETE | `/livebook/front/note/{ids}` | `@PathVariable List<Long> ids` | `R<Void>` |
| GET | `/livebook/front/annotation-note/annotation/{annotationId}/notes` | `@PathVariable Long annotationId` | `R<List<LiveBookNoteVo>>` |
| GET | `/livebook/front/annotation-note/note/{noteId}/annotations` | `@PathVariable Long noteId` | `R<List<LiveBookAnnotationVo>>` |
| GET | `/livebook/front/annotation/by-book/{bookId}` | `@PathVariable Long bookId, @RequestParam(required = false) String annotationType, @RequestParam(required = false) String questionStatus` | `R<List<LiveBookAnnotationVo>>` |
| GET | `/livebook/front/annotation/by-page/{bookId}/{pageNo}` | `@PathVariable Long bookId, @PathVariable Integer pageNo` | `R<List<LiveBookAnnotationVo>>` |
| GET | `/livebook/front/annotation/pending-question-count/{bookId}` | `@PathVariable Long bookId` | `R<Long>` |
| GET | `/livebook/front/asset/list/{noteId}` | `@PathVariable Long noteId` | `R<List<LiveBookAssetVo>>` |
| GET | `/livebook/front/asset/note/{id}/export/md` | `@PathVariable Long id, HttpServletResponse response` | `void` |
| GET | `/livebook/front/auth/me` | `无` | `R<LiveBookFrontUserVo>` |
| GET | `/livebook/front/book/by-code/{libraryCode}` | `@PathVariable String libraryCode` | `R<LiveBookBookVo>` |
| GET | `/livebook/front/book/categories` | `无` | `R<List<LiveBookCategoryVo>>` |
| GET | `/livebook/front/book/list` | `LiveBookBookBo bo, PageQuery pageQuery` | `R<PageResult<LiveBookBookVo>>` |
| GET | `/livebook/front/book/tags` | `@RequestParam(required = false) String type` | `R<List<LiveBookTagVo>>` |
| GET | `/livebook/front/book/{id}` | `@PathVariable Long id` | `R<LiveBookBookVo>` |
| GET | `/livebook/front/book/{id}/chapters` | `@PathVariable Long id` | `R<List<LiveBookChapterVo>>` |
| GET | `/livebook/front/book/{id}/pdf` | `@PathVariable Long id, HttpServletRequest request, HttpServletResponse response` | `void` |
| GET | `/livebook/front/book/{id}/pdf/availability` | `@PathVariable Long id` | `R<Boolean>` |
| GET | `/livebook/front/cell/list` | `LiveBookCellBo bo, PageQuery pageQuery` | `R<PageResult<LiveBookCellVo>>` |
| GET | `/livebook/front/cell/run/list` | `@RequestParam(required = false) Long cellId, PageQuery pageQuery` | `R<PageResult<LiveBookCellRunVo>>` |
| GET | `/livebook/front/cell/run/{id}` | `@PathVariable Long id` | `R<LiveBookCellRunVo>` |
| GET | `/livebook/front/cell/runtimes` | `无` | `R<List<LiveBookCellRuntimeVo>>` |
| GET | `/livebook/front/cell/{id}` | `@PathVariable Long id` | `R<LiveBookCellVo>` |
| GET | `/livebook/front/export/book/{bookId}/annotated-pdf` | `@PathVariable Long bookId, HttpServletResponse response` | `void` |
| GET | `/livebook/front/export/book/{bookId}/zip` | `@PathVariable Long bookId, HttpServletResponse response` | `void` |
| GET | `/livebook/front/mindmap/cell/{cellId}` | `@PathVariable Long cellId` | `R<LiveBookCellVo>` |
| GET | `/livebook/front/mindmap/{bookId}` | `@PathVariable Long bookId` | `R<LiveBookMindmapGraphVo>` |
| GET | `/livebook/front/mindmap/{bookId}/document` | `@PathVariable Long bookId` | `R<LiveBookMindmapDocumentVo>` |
| GET | `/livebook/front/mindmap/{bookId}/versions` | `@PathVariable Long bookId, @RequestParam(value = "limit", required = false) Integer limit` | `R<List<LiveBookMindmapVersionVo>>` |
| GET | `/livebook/front/mindmap/{bookId}/versions/{versionId}` | `@PathVariable Long bookId, @PathVariable Long versionId` | `R<LiveBookMindmapVersionDetailVo>` |
| GET | `/livebook/front/note-anchor/by-book/{bookId}` | `@PathVariable Long bookId` | `R<List<LiveBookNoteAnchorVo>>` |
| GET | `/livebook/front/note-anchor/by-note/{noteId}` | `@PathVariable Long noteId` | `R<List<LiveBookNoteAnchorVo>>` |
| GET | `/livebook/front/note/list` | `LiveBookNoteBo bo, PageQuery pageQuery` | `R<PageResult<LiveBookNoteVo>>` |
| GET | `/livebook/front/note/revision/{revisionId}` | `@PathVariable Long revisionId` | `R<LiveBookNoteRevisionVo>` |
| GET | `/livebook/front/note/revisions/{noteId}` | `@PathVariable Long noteId, PageQuery pageQuery` | `R<PageResult<LiveBookNoteRevisionVo>>` |
| GET | `/livebook/front/note/{id}` | `@PathVariable Long id` | `R<LiveBookNoteVo>` |
| GET | `/livebook/front/reading/progress/{bookId}` | `@PathVariable Long bookId` | `R<LiveBookBookReadVo>` |
| POST | `/livebook/front/annotation` | `@Validated @RequestBody LiveBookAnnotationBo bo` | `R<Long>` |
| POST | `/livebook/front/annotation-note/annotation/{annotationId}/notes` | `@PathVariable Long annotationId, @RequestBody List<Long> noteIds` | `R<Integer>` |
| POST | `/livebook/front/annotation-note/counts` | `@RequestBody List<Long> annotationIds` | `R<Map<Long, Integer>>` |
| POST | `/livebook/front/annotation-note/note/{noteId}/annotations` | `@PathVariable Long noteId, @RequestBody List<Long> annotationIds` | `R<Integer>` |
| POST | `/livebook/front/asset/link` | `@Validated @RequestBody LiveBookAssetLinkBo bo` | `R<Integer>` |
| POST | `/livebook/front/asset/upload` | `@RequestPart("file") MultipartFile file, @RequestParam(value = "noteId", required = false) Long noteId` | `R<LiveBookAssetVo>` |
| POST | `/livebook/front/auth/login` | `@Validated @RequestBody LiveBookFrontLoginBo bo` | `R<LiveBookFrontLoginVo>` |
| POST | `/livebook/front/auth/logout` | `无` | `R<Void>` |
| POST | `/livebook/front/auth/password` | `@Validated @RequestBody LiveBookFrontPasswordBo bo` | `R<Void>` |
| POST | `/livebook/front/auth/register` | `@Validated @RequestBody LiveBookFrontRegisterBo bo` | `R<LiveBookFrontLoginVo>` |
| POST | `/livebook/front/cell` | `@Validated @RequestBody LiveBookCellBo bo` | `R<Long>` |
| POST | `/livebook/front/cell/extract` | `@Validated @RequestBody LiveBookCellBo bo` | `R<Long>` |
| POST | `/livebook/front/cell/run` | `@Validated @RequestBody LiveBookCellRunBo bo` | `R<LiveBookCellRunVo>` |
| POST | `/livebook/front/mindmap/{bookId}/versions/{versionId}/restore` | `@PathVariable Long bookId, @PathVariable Long versionId` | `ResponseEntity<R<LiveBookMindmapSaveVo>>` |
| POST | `/livebook/front/note` | `@Validated @RequestBody LiveBookNoteBo bo` | `R<Long>` |
| POST | `/livebook/front/note-anchor` | `@Validated @RequestBody LiveBookNoteAnchorBo bo` | `R<Long>` |
| POST | `/livebook/front/note-anchor/batch/{noteId}/{bookId}` | `@PathVariable Long noteId, @PathVariable Long bookId, @RequestBody List<LiveBookNoteAnchorBo> anchors` | `R<Integer>` |
| PUT | `/livebook/front/annotation` | `@Validated @RequestBody LiveBookAnnotationBo bo` | `R<Void>` |
| PUT | `/livebook/front/cell` | `@Validated @RequestBody LiveBookCellBo bo` | `R<Void>` |
| PUT | `/livebook/front/mindmap/{bookId}/document` | `@PathVariable Long bookId, @RequestBody LiveBookMindmapDocumentBo bo` | `ResponseEntity<R<LiveBookMindmapSaveVo>>` |
| PUT | `/livebook/front/mindmap/{bookId}/layout` | `@PathVariable Long bookId, @RequestBody LiveBookMindmapLayoutBo bo` | `R<Void>` |
| PUT | `/livebook/front/note` | `@Validated @RequestBody LiveBookNoteBo bo` | `R<Void>` |
| PUT | `/livebook/front/reading/progress` | `@Validated @RequestBody LiveBookBookReadBo bo` | `R<LiveBookBookReadVo>` |

关键行为包括：书柜 `scope=mine`、keyword/category/tag/readStatus 与分页；按馆藏编号 URL 编码；阅读进度按当前用户；批注、锚点、笔记修订、学习单元/运行历史和导图按本人边界处理；导图 `document:null/revision:0` 初始状态以及保存/恢复的 HTTP 409；ZIP、笔记 MD、批注 PDF 只含本人学习数据。这些是基线源码约束，仍需 Go 实现后用隔离账号及同构数据逐项验证。`annotation-note/counts` 虽为查询，但方法是 POST，工具默认阻止，不能擅自改为 GET。multipart 上传只列清册，不自动构造。

## 后台与共享支撑分组

各组完整的方法/路径/来源均在 manifest。分组不代表 Go 模块已经交付；`getUser()` 可选 ID 为空时的 `/system/user/` 和带 ID 路径分别登记。后台依赖不提前指向 #272，也不按旧里程碑措辞排除管理端。

| 分组 | HTTP 端点数 | Go 覆盖决策 |
|---|---|---|
| `livebook.annotation` | 7 | 纳入兼容目标，按阶段补齐 |
| `livebook.annotation-note` | 6 | 纳入兼容目标，按阶段补齐 |
| `livebook.annotation-pdf` | 3 | 纳入兼容目标，按阶段补齐 |
| `livebook.asset` | 3 | 纳入兼容目标，按阶段补齐 |
| `livebook.asset-manage` | 5 | 纳入兼容目标，按阶段补齐 |
| `livebook.author` | 5 | 纳入兼容目标，按阶段补齐 |
| `livebook.backup` | 3 | 纳入兼容目标，按阶段补齐 |
| `livebook.book` | 8 | 纳入兼容目标，按阶段补齐 |
| `livebook.category` | 5 | 纳入兼容目标，按阶段补齐 |
| `livebook.cell` | 13 | 纳入兼容目标，按阶段补齐 |
| `livebook.cell-run` | 5 | 纳入兼容目标，按阶段补齐 |
| `livebook.chapter` | 7 | 纳入兼容目标，按阶段补齐 |
| `livebook.front-account` | 4 | 纳入兼容目标，按阶段补齐 |
| `livebook.mindmap-doc` | 6 | 纳入兼容目标，按阶段补齐 |
| `livebook.note` | 8 | 纳入兼容目标，按阶段补齐 |
| `livebook.note-anchor` | 3 | 纳入兼容目标，按阶段补齐 |
| `livebook.publisher` | 5 | 纳入兼容目标，按阶段补齐 |
| `livebook.reading` | 1 | 纳入兼容目标，按阶段补齐 |
| `livebook.setting` | 2 | 纳入兼容目标，按阶段补齐 |
| `livebook.statistics` | 5 | 纳入兼容目标，按阶段补齐 |
| `livebook.tag` | 5 | 纳入兼容目标，按阶段补齐 |
| `auth.code` | 1 | 共享支撑；按自身账号/权限/协议验收 |
| `auth.login` | 1 | 共享支撑；按自身账号/权限/协议验收 |
| `auth.logout` | 1 | 共享支撑；按自身账号/权限/协议验收 |
| `auth.register` | 1 | 共享支撑；按自身账号/权限/协议验收 |
| `livebook.media` | 1 | 共享支撑；按自身账号/权限/协议验收 |
| `monitor.cache` | 1 | 共享支撑；按自身账号/权限/协议验收 |
| `monitor.loginInfo` | 5 | 共享支撑；按自身账号/权限/协议验收 |
| `monitor.online` | 4 | 共享支撑；按自身账号/权限/协议验收 |
| `monitor.operlog` | 4 | 共享支撑；按自身账号/权限/协议验收 |
| `resource.message` | 6 | 共享支撑；按自身账号/权限/协议验收 |
| `resource.oss` | 11 | 共享支撑；按自身账号/权限/协议验收 |
| `system.client` | 7 | 共享支撑；按自身账号/权限/协议验收 |
| `system.config` | 9 | 共享支撑；按自身账号/权限/协议验收 |
| `system.dept` | 7 | 共享支撑；按自身账号/权限/协议验收 |
| `system.dict` | 15 | 共享支撑；按自身账号/权限/协议验收 |
| `system.menu` | 9 | 共享支撑；按自身账号/权限/协议验收 |
| `system.notice` | 5 | 共享支撑；按自身账号/权限/协议验收 |
| `system.post` | 8 | 共享支撑；按自身账号/权限/协议验收 |
| `system.role` | 15 | 共享支撑；按自身账号/权限/协议验收 |
| `system.user` | 21 | 共享支撑；按自身账号/权限/协议验收 |

后台清册包含书籍/分类/作者/出版社/标签、章节与 PDF、批注及关联、笔记与修订/锚点、资产及孤立资源清理、学习单元与运行运维、导图文档运维、阅读、设置、统计、备份记录与导出、前台账号管理。共享部分包含认证/验证码、用户信息/菜单、用户/角色/部门/岗位/字典/客户端/配置/通知、OSS/消息、会话/日志/缓存，以及 UI 目录外导入/导出/上传/下载调用。`/livebook/media/{assetId}` 是匿名媒体支撑，归 shared。

`VITE_APP_MESSAGE_PATH` 默认 `/resource/message`，SSE 和 WebSocket 受 transport 配置控制；UI 当前在查询参数中携带认证信息，清册仅登记机制和来源，不记录值，也不模拟此类 URL 或流式连接。验证码、解锁、推送关闭和导出等 GET 可能有副作用，方法过滤不等于所有 GET 无副作用，不能在共享环境自动遍历清册。

## 差分工具的执行边界

命令、格式和错误类别见[工具说明](../../scripts/compat/README.md)。只使用 Python 标准库；默认仅发送显式选定的 GET/HEAD，写方法要求 `--allow-write --isolated`。凭据和 JSON 写正文只从用户显式指定的绝对 `.ai-tmp` 文件路径读取。本次实测未读取认证秘密文件，未登录或写共享数据。

对象键顺序无关，数组顺序保留；数字/字符串、布尔/数字、大整数、精确小数、缺失字段、null/空数组、业务码和 `page` 均可产生差异。非确定字段只能逐用例声明完整 JSON Pointer 叶路径，不能忽略容器、通配、缺失字段或类型变化。报告不包含 URL、请求凭据、正文值、二进制内容/哈希或动态私有对象键。

退出码 0 表示选定用例匹配/取样符合预期，1 表示差异，2 表示配置/传输/解析错误。工具不覆盖 multipart、SSE/WebSocket、大文件全量下载、会话互通或业务数据准备/清理；模拟 HTTP 测试只证明工具，不作为后端兼容证据。

## 验收记录

### 已验证

- `python -B -m unittest discover -s scripts/compat/tests -v`：25 项通过；包含核心类型/大数/精确小数/空值/顺序/显式忽略、业务码与 page 差异，以及真实回环 HTTP 的状态/二进制/HEAD/Range/超时/拒绝连接/截断/空体、双开关、目标凭据隔离、禁止重定向和错误脱敏。先观察失败再实现；本地服务均在测试结束时关闭，不访问数据库。
- `python -B scripts/compat/inventory.py --check`：64 前台、109 后台、132 共享；303 来源、121 模型，未解决匹配 0。
- `python -B scripts/compat/http_diff.py --left http://127.0.0.1:8080 --probe --cases scripts/compat/cases/anonymous.json`：2026-12-04 真实执行，退出 0；4 项均 HTTP 200、数字 code 401、data/page 为 null，msg 为 string，JSON 长 81 字节。
- `python -B scripts/compat/http_diff.py --left http://127.0.0.1:8080 --right http://127.0.0.1:18076 --cases scripts/compat/cases/anonymous.json`：同日真实执行，退出 **1**；Go 4 项均 HTTP 404，正确报告 HTTP 状态与预期/正文差异，未标记兼容。Go `/health/live` HTTP 200 只证明进程存活。
- 取样报告仅存当前 worktree 的 `.ai-out/java-anonymous-20261204.json` 和 `.ai-out/java-go-anonymous-20261204.json`（忽略、不提交）；在对话通知主代理可以停止 Go 容器，不为镜像重建重复取样。

| 真实只读 URL（Java 8080；Go 18076 同路径） | Java HTTP / 业务码 | Go HTTP |
|---|---|---|
| `http://127.0.0.1:8080/livebook/front/auth/me` | 200 / 401 | 404 |
| `http://127.0.0.1:8080/livebook/front/book/list?pageNum=1&pageSize=1` | 200 / 401 | 404 |
| `http://127.0.0.1:8080/livebook/book/list?pageNum=1&pageSize=1` | 200 / 401 | 404 |
| `http://127.0.0.1:8080/system/user/getInfo` | 200 / 401 | 404 |

- 编码/格式逐文件检查：9 个交付文件严格 UTF-8 解码，无 BOM、CRLF、乱码或缺失末尾换行；Python AST 与 JSON 解析通过；Markdown 链接存在、标题层级和表格列数通过。`file -b --mime-encoding` 返回 8 个 utf-8、1 个 us-ascii（ASCII JSON 同为有效 UTF-8）。
- `git diff --check` 无错误；`git check-ignore .ai-tmp/ .ai-out/` 确认会话目录被忽略。`git diff --cached --check` 无错误；暂存区仅 9 个授权文件，提交信息带 PR 编号、至少两条中文分点和末行关联 Issue。未修改应用源码，UI/Maven/SQL 构建与浏览器用例不适用本次写集。

### 未验证

Go 基础服务已在 `18076` 运行并完成只读差分取样，业务接口尚未实现，无法执行成功业务的 Java/Go 对齐验收。匿名取样不覆盖登录态成功、权限隔离、分页数据或写请求。

### 阻塞

真实双后端成功业务的兼容结论依赖 Go 业务端点与隔离账号/同构数据；需要先实现对应端点再解除。Go 管理后台覆盖阶段和会话机制仍待项目决策，不在本 PR 擅自决定。本 PR 保持 Draft，等待主代理独立审查，不执行合并或清理工作区。

## 回滚与资源保留

本 PR 只新增 `scripts/compat/**` 和本文；不修改 Go、UI、SQL 或运行配置，回滚可整体撤销对应 Squash 提交。未合并、Issue 未关闭前按仓库规则保留本 Issue worktree 和分支，待独立审查完成后由主代理按流程处理。


## GitHub 交付记录

已将预留 Issue 转为同号 **Draft PR #287**，关联工作 Issue #277（`status:in-review`），并发布标题为“评审结论”的自检评论。首个交付提交为 `6bde2b01884662b0c1ed3c7a34670addfc2b1ba7`；随后仅补充本文交付记录，最新 SHA 以 PR head 为准。

Git HTTPS 推送失败后，采用官方 Git Data API 上传，逐项确认 blob/tree/commit 与本地一致，再以 `force:false` 更新分支引用。未使用强制推送；PR/Issue 元信息与评论均经官方 API 提交，令牌只在进程内从主工作区 `.env` 读取，未写入命令、URL、脚本或报告。

独立审查尚未进行，保持 Draft，不合并；工作区与分支按规则保留。Go 容器取样已结束，并已通知主代理可停止，无需重跑。
