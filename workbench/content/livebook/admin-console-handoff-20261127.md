# LiveBook 管理后台交接说明

- 记录时间：2026-11-27
- 基线：`main` @ `9ba6152`
- 对应 Issue：#108；前置交付 #94–#97（四个后台页面）、#102（时间列读取修复）、#104（迁移台账恢复）

本文件记录 LiveBook 管理后台与前台页面的当前落地状态、关键实现约定、未对接清单与复验步骤。协作流程、编码规范、SQL 双写制度以 `AGENTS.md` 为准，本文只补充现状，不重复契约条文。

## 1. 当前交付状态

### 1.1 管理后台页面（9 个，全部对接真实接口）

菜单分挂在四个 M 型目录下：`12608` 书柜管理、`12609` 学习内容、`12618` 读者管理、`12619` 数据与备份，全部为 C 型页面菜单。下表为 2026-11-27 时点快照；v28 起「分类/标签/作者/出版社维护」统一更名为「…管理」，并新增章节管理、批注管理、笔记管理、笔记结构、学习单元管理、读者账号与备份与导出页面。

| 菜单 ID | 名称 | 排序 | path | component | 页面权限串 |
|---|---|---|---|---|---|
| 12650 | 书籍管理 | 3 | `book` | `livebook/book/index` | `livebook:book:list` |
| 12651 | 分类维护 | 4 | `book-category` | `livebook/book/category` | `livebook:category:list` |
| 12652 | 标签维护 | 5 | `book-tag` | `livebook/book/tag` | `livebook:tag:list` |
| 12653 | 作者维护 | 6 | `book-author` | `livebook/book/author` | `livebook:author:list` |
| 12654 | 出版社维护 | 7 | `book-publisher` | `livebook/book/publisher` | `livebook:publisher:list` |
| 12681 | 章节维护 | 8 | `book-chapter` | `livebook/chapter/index` | `livebook:chapter:list` |
| 12686 | 学习单元管理 | 9 | `cell` | `livebook/cell/index` | `livebook:cell:list` |
| 12690 | 笔记管理 | 10 | `note-manage` | `livebook/note/manage` | `livebook:note:list` |
| 12694 | 备份与导出 | 11 | `backup` | `livebook/backup/index` | `livebook:backup:download` |
| 12659 | 批注管理 | 15 | `annotation` | `livebook/annotation/index` | `livebook:annotation:list` |

页面文件均在 `livebook-ui/src/views/livebook/` 下，菜单由后端动态下发，新增后台页面不需要改 `livebook-ui/src/router/index.ts`。

各页面已实现的能力：

| 页面 | 已实现 |
|---|---|
| 书籍管理 | 组合筛选（关键字/分类/标签/标签类型/作者/出版社/阅读状态）、CRUD、PDF 导入、封面上传、行内「章节」跳转、行内「导出 ZIP」 |
| 分类 / 标签 / 作者 / 出版社 | 列表、增删改、与书籍关联维护入口 |
| 章节维护 | 左侧书籍选择、章节树 CRUD、父章节防成环、从 PDF 抽取目录、阅读进度只读面板 |
| 学习单元管理 | 关键字/类型/运行模板筛选、详情抽屉（原文与修改后内容、锚点、项目文件明细）、单元与项目文件增删改、选文提取、运行模板下拉 |
| 笔记管理 | 关键字与标签筛选、只读详情抽屉、修订历史、单篇 Markdown 导出 |
| 备份与导出 | 备份说明（库名、格式、留存策略、影响范围）、全库 dump 下载（二次确认、耗时与大小回显） |

### 1.2 后台按钮权限种子（F 型）

页面内的操作按钮复用既有 F 型权限，不额外建菜单：

| ID 段 | 覆盖权限 |
|---|---|
| 12601–12607 | `livebook:book:list/query/add/edit/remove/upload/import` |
| 12610–12617 | `livebook:category:*`、`livebook:tag:*`、`livebook:author:*`、`livebook:publisher:*` |
| 12620–12627 | `livebook:chapter:list/query/add/edit/remove/extract`、`livebook:reading:query/progress` |
| 12630–12637 | `livebook:cell:list/query/add/edit/remove/file/extract/template` |
| 12640–12641 | `livebook:book:export`、`livebook:note:export` |
| 12660–12663 | `livebook:asset:upload/list/link/remove` |
| 12670–12675 | `livebook:note:list/query/add/edit/remove/revision` |
| 12655–12658 | `livebook:annotation:list/add/edit/remove` |
| 12680 | `livebook:backup:download` |

### 1.3 前台页面

前台按功能拆页，统一在 `views/livebook/library/` 下、以 `/library` 为路由基底（Issue #150、#155）。公共外壳 `library/components/LivebookShell.vue` 用 Element Plus 实现，窄屏（≤768px）导航收为底部 Tab Bar（含 `env(safe-area-inset-bottom)`）。

| 路由 | 文件 | 数据来源 | 状态 |
|---|---|---|---|
| `/library` | 重定向到 `/library/index` | — | 保留老链接与根路径兜底，不失效 |
| `/library/index` | `views/livebook/library/index.vue` | `/livebook/front/book/list`、统计走 `pageSize=1` 读 total | 书柜分组 + 筛选 + 弹窗详情 |
| `/library/search` | `views/livebook/library/search.vue` | 同上 + 分类/标签 | 多条件检索 |
| `/library/mindmap` | `views/livebook/library/mindmap.vue` | 无 | **占位视图**，导图未实现（#61） |
| `/library/profile` | `views/livebook/library/profile.vue` | 书柜统计、`/livebook/front/note/list` | 我的学习概览 |
| `/library/notes` | `views/livebook/library/notes/index.vue` | `/livebook/front/note/list` | 前台接口，不再是后台 `/livebook/note/**` |
| `/library/notes/:id`、`/library/notes/new` | `views/livebook/library/notes/edit.vue` | 前台笔记 CRUD、修订、导出 | 新建走 `new`，保存后 replace 为雪花 ID |
| `/library/reader/:bookId` | `views/livebook/reader/index.vue` | `/livebook/front/book/{id}/pdf` | 页面可用，**PDF 取流对象键与导入不一致**（见 4.2） |

书详情为弹窗（`library/components/BookDetailDialog.vue`）：点击书卡后封面从卡片位置放大过渡到弹窗，展示封面、元信息、阅读进度、章节目录与操作按钮；窄屏单列、操作区吸附底部，非早期实现的右侧抽屉。

前台路由基底固定为 `/library`，**不要**改回 `/livebook`：后者同时是后端接口前缀与后台动态菜单命名空间（`/livebook/book`、`/livebook/chapter/index`、`/livebook/front-account` 等），共用前缀会让后台页被前台白名单整段放行、绕过登录守卫（#150 踩过，见 #155）。因此前台白名单（`src/router/publicPaths.ts`）按 `/library` 命名空间维护；`publicPaths.spec.ts` 会校验前台路由全部放行、且 `/livebook/**` 不被放行。

前台账号：`sys_user` 中 `user_type = lb_front` 的独立账号池，token 存 `Livebook-Front-Token`，与后台 `Admin-Token` 隔离；前台 client 的 `accessPath` 限定 `/livebook/front/**`。

### 1.4 后端接口与权限串

模块 `livebook-modules/livebook-core`，包名 `org.dromara.livebook`。

| Controller | 前缀 | 权限串 |
|---|---|---|
| `LiveBookBookController` | `/livebook/book` | `livebook:book:list/query/add/edit/remove/upload/import/export` |
| `LiveBookCategoryController` | `/livebook/category` | `livebook:category:list/edit` |
| `LiveBookTagController` | `/livebook/tag` | `livebook:tag:list/edit` |
| `LiveBookAuthorController` | `/livebook/author` | `livebook:author:list/edit` |
| `LiveBookPublisherController` | `/livebook/publisher` | `livebook:publisher:list/edit` |
| `LiveBookChapterController` | `/livebook/chapter` | `livebook:chapter:list/query/add/edit/remove/extract` |
| `LiveBookBookReadController` | `/livebook/reading` | `livebook:reading:query/progress` |
| `LiveBookNoteController` | `/livebook/note` | `livebook:note:list/query/add/edit/remove/revision/export` |
| `LiveBookCellController` | `/livebook/cell` | `livebook:cell:list/query/add/edit/remove/file/extract/template` |
| `LiveBookAssetController` | `/livebook/asset` | `livebook:asset:upload/list/link/remove` |
| `LiveBookBackupController` | `/livebook/backup` | `livebook:backup:download` |
| `LiveBookMediaController` | `/livebook/media` | 前台 token 校验，媒体流式转发 |
| `LiveBookFrontAuthController` | `/livebook/front/auth` | `@SaIgnore` 放行注册/登录，其余走前台 token |
| `LiveBookFrontBookController` | `/livebook/front/book` | 前台 token，只读 |
| `LiveBookFrontReadingController` | `/livebook/front/reading` | 前台 token，读写自己的进度 |

### 1.5 数据表（21 张，均为 `livebook_` 前缀）

| 分组 | 表 |
|---|---|
| 书柜 | `livebook_book`、`livebook_book_file`、`livebook_book_tag`、`livebook_book_author`、`livebook_book_read`、`livebook_category`、`livebook_tag`、`livebook_author`、`livebook_publisher`、`livebook_chapter` |
| 笔记 | `livebook_note`、`livebook_note_revision`、`livebook_note_tag`、`livebook_book_note` |
| 资源 | `livebook_asset`、`livebook_asset_note` |
| 学习单元 | `livebook_cell`、`livebook_cell_file`、`livebook_cell_run` |
| 批注 | `livebook_annotation`、`livebook_annotation_rect` |

## 2. 关键实现约定

### 2.1 时间列是 `timestamptz`，实体必须挂 typeHandler

AGENTS 9.1 要求业务表时间列用 `timestamptz`，但 pgjdbc 的 `getObject(..., LocalDateTime.class)` 不接受 TIMESTAMPTZ。凡是带 `created_at` / `updated_at` / `last_read_at` 的实体，必须同时满足：

- `@TableName(value = "livebook_xxx", autoResultMap = true)`
- 时间字段 `@TableField(..., typeHandler = PostgresLocalDateTimeTypeHandler.class)`

`LiveBookMybatisConfig` 里的全局 `ConfigurationCustomizer` **实测未生效**，不能依赖它兜底。新增实体时照抄 `LiveBookCell.java` 的写法。

### 2.2 菜单 ID 段位

LiveBook 使用 `126xx` 段，已占用 12600–12607、12610–12617、12620–12627、12630–12637、12640–12641、12650–12654、12655–12663、12670–12675、12680–12684、12686、12690、12694。

可用空档：12608–12609、12618–12619、12628–12629、12638–12639、12642–12649、12655–12659、12664–12669、12676–12679、12682–12685、12687–12689、12691–12693、12695–12699。

新增菜单必须在 `livebook_schema.sql` 与 `livebook_migration.sql` **双写**，全部 `ON CONFLICT DO NOTHING`；`order_num` 在书柜目录内保持唯一（当前 3–11 已占）。

### 2.3 SQL 双写与迁移台账

- `sql/livebook_schema.sql`：全量最终形态，新库只跑这一个。
- `sql/livebook_migration.sql`：只追加的增量台账，当前 v1–v18，供已有库滚动升级。
- 已交付条目不得修改，发现错误只能追加新版本。
- 幂等验证在独立库 `livebook_verify_<Issue编号>` 进行，先跑 `sql/postgres/` 四个框架脚本，再连续两次 schema、连续两次 migration。

### 2.4 媒体与文件

MinIO 桶保持私有，库内只存对象键与元信息。笔记图片走 `/livebook/media/{assetId}` 流式转发；书籍 PDF 的对象键记录在 `livebook_book_file.object_key`（等于 `sys_oss.file_name`）。

## 3. 本轮修掉的两个既有缺陷（防复发）

### 3.1 #102：实体 TIMESTAMPTZ 读取失败

**现象**：`/livebook/book/list` 在表为空时返回 200，一旦有数据就 500。

**日志**：`Cannot convert the column of type TIMESTAMPTZ to requested type java.time.LocalDateTime`。

**成因**：19 张表里只有学习单元三表的实体挂了 typeHandler，其余 16 个实体没有。空表时不触发时间列转换，所以早期验证没发现。

**修复**：16 个实体补 `autoResultMap = true` 与字段级 typeHandler（见 2.1）。

**防复发**：新增任何含时间列的 `livebook_*` 实体，必须同时加这两处注解；接口验收必须在**有数据**的库上跑，空库返回 200 不算通过。

### 3.2 #104：迁移台账被整体覆盖

**现象**：`sql/livebook_migration.sql` 从 863 行变成 30 行的「版本摘要」，v1–v13 增量语句全部丢失。

**成因**：PR #90（#55 前台 PDF 阅读器）把整个文件覆盖成了摘要 + 仅 v14 的真实语句，PR 描述只写「更新 schema 和 migration 脚本」，没有说明要压缩历史。

**影响**：新库不受影响（走 schema），已有库的滚动升级路径完全失效。

**修复**：恢复 v1–v13 原文并保留 v14–v18，验证两条路径（全新安装、v13 旧库升级）均通过。

**防复发**：迁移类文件改动必须在 PR 里贴出「行数变化」与「双跑结果」；`git diff --numstat` 出现大面积删除要单独解释。

### 3.3 同一批还修掉的编译中断

`origin/main` 曾因 #55 处于**编译不过**的状态：`LiveBookFrontBookController` 导入不存在的 `org.dromara.common.oss.core.OssClient`、调用不存在的 `selectChaptersByBookId`，`LiveBookExportServiceImplTest` 缺 `LiveBookAssetMapper` 构造参数。均已修复。

**教训**：合并前至少跑一次模块级编译 + 单测，`BUILD SUCCESS` 是硬门槛。

## 4. 未对接与未交付清单

这是当前唯一的待办索引。处理完一项就更新本节并关闭对应 Issue。

### 4.1 后台能力缺口（功能本身未做，不是接线问题）

| 缺口 | 现状 | Issue |
|---|---|---|
| OCR 任务调度与人工校对 | 无 `livebook_ocr_*` 表、无接口、无后台任务页；OCR 改第三方接口，尚未接入 | #63、#64 |
| 学习单元的运行与运行历史 | 页面能建单元、选模板，但没有「运行」与历史视图 | #66、#67 |
| 前台账号管理 | 无页面、无接口，`lb_front` 只能自助注册 | #93 |

### 4.2 前台页面的断链（接口已存在，页面没接）

| 位置 | 现状 | 后端已支持 |
|---|---|---|
| `library/index.vue`、`library/search.vue` 分类 / 标签筛选 | 已接 `categoryId`、`tagIds`；检索页支持多选标签 | 已实现 |
| `library/index.vue`、`library/search.vue` 技术主题下拉 | 暂未暴露 `tagType` 单独筛选，标签多选已覆盖主题粒度 | `tagType` 过滤已实现 |
| `library/components/BookDetailDialog.vue` 章节目录与进度 | 已接 `/livebook/front/book/{id}/chapters` 与 `/livebook/front/reading/progress/{id}` | 已实现 |
| `reader/index.vue` PDF 取流 | 写死对象键 `livebook/books/{id}.pdf` | 导入实际写 `sys_oss.file_name`（如 `2026/11/27/xxx.pdf`） |

其中**阅读器那条是真实功能断裂**：后台导入的 PDF 在前台阅读器里打不开，因为读的对象键从未被写入。优先修这条。

### 4.3 已确认的环境缺口

| 缺口 | 现象 | 处理 |
|---|---|---|
| 共享开发库没建 LiveBook 表 | `livebook` 中 `livebook_*` 表为 0 张，容器版 `/livebook/**` 全 500（`relation ... does not exist`） | 需在共享库执行 schema + migration，属 DDL 写操作，先备份再执行 |
| 生产镜像缺 `pg_dump` | 备份下载在生产容器内返回可读 500 | #87 |

## 5. 本地复验步骤

以下命令均在隔离环境执行，不碰共享库与共享端口（AGENTS 8.11）。

### 5.1 建验证库并执行 SQL

```bash
# 建库后先跑框架脚本，再双跑业务脚本
for f in sql/postgres/*.sql; do
  docker exec -i livebook-postgres psql -U postgres -d livebook_verify_<Issue> -v ON_ERROR_STOP=1 < "$f"
done
docker exec -i livebook-postgres psql -U postgres -d livebook_verify_<Issue> -v ON_ERROR_STOP=1 < sql/livebook_schema.sql
docker exec -i livebook-postgres psql -U postgres -d livebook_verify_<Issue> -v ON_ERROR_STOP=1 < sql/livebook_schema.sql
docker exec -i livebook-postgres psql -U postgres -d livebook_verify_<Issue> -v ON_ERROR_STOP=1 < sql/livebook_migration.sql
docker exec -i livebook-postgres psql -U postgres -d livebook_verify_<Issue> -v ON_ERROR_STOP=1 < sql/livebook_migration.sql
```

要求：两次 schema 只允许 NOTICE，两次 migration 均 exit=0。

### 5.2 起后端（独立端口 + 独立库 + 独立 Redis 库）

```bash
cd livebook-server-java
./mvnw -o -pl livebook-admin -am -DskipTests package
java -jar livebook-admin/target-maven/livebook-admin.jar \
  --server.port=8091 --spring.profiles.active=dev \
  --spring.datasource.dynamic.datasource.master.url="jdbc:postgresql://localhost:5432/livebook_verify_<Issue>" \
  --spring.data.redis.database=9 \
  --captcha.enable=false
```

备份下载要额外指 `--livebook.backup.pg-dump-path=<本机 pg_dump 绝对路径>`，否则返回可读 500（生产同因，见 #87）。

### 5.3 起前端（独立端口 + 代理指向 8091）

在 `livebook-ui/` 下建不入库的 `.env.development.local`：

```text
VITE_APP_PORT = 5191
VITE_API_TARGET = 'http://localhost:8091'
```

然后 `pnpm dev`。验证页面时**必须有数据**（#102 的教训）。

### 5.4 接口与页面验收底线

- 单元测试：`./mvnw -o -pl livebook-modules/livebook-core -am test`
- 前端：`pnpm lint`、`pnpm build:prod`
- 接口：真实登录后逐个调用，记录 URL、状态码与关键字段，不得用 mock 代替
- 页面：浏览器走通主路径、空态、异常态

## 6. 运维与数据注意

- PostgreSQL 是唯一业务事实来源；Redis 只放可重建的会话与缓存；MinIO 存二进制，库内只存对象键。
- 备份：`backup/auto_backup.sh` 每日 dump 到 `backup/auto/`（不入库，保留 14 天）；恢复用 `backup/restore.sh`，其清库语义需先确认。
- 备份产物格式为 `pg_dump --format=custom`，可用 `pg_restore -l` 校验、`pg_restore -d` 恢复。
- OCR 服务加载 + 推理峰值超过 7GB，本机（总内存 7.9GB）实测 OOM，未做单页推理验收时不得声称识别可用。

## 7. 开放 Issue 一览（2026-11-27）

| Issue | 标题 | 类型 |
|---|---|---|
| #56 | 批注收藏疑问与原文回跳 | feat |
| #57 | 批注版 PDF 生成与下载 | feat |
| #60 | 批注与笔记多向关联 | feat |
| #63 | OCR 任务调度与结果入库 | feat |
| #64 | OCR 覆盖层与人工校对 | feat |
| #66 | 代码执行器服务与四种语言运行 | feat |
| #67 | SQL 与 Maven 执行器 | feat |
| #70 | 端到端验收与扫描样书实测 | test |
| #87 | 生产应用镜像补充 postgresql-client | chore |
| #93 | 管理 LiveBook 前台账号与访问状态 | feat |

## 8. 下一步建议

1. **先修阅读器取流**：改从 `livebook_book_file` 读对象键，打通「导入 → 阅读」链路。这是唯一影响真实使用的断链。
2. **再收前台筛选**：技术主题、分类、标签、章节进度四处接线，纯前端 + 已存在接口，成本低、可见度高。
3. **然后按里程碑推进**：M4 批注（#56/#57）、M6 OCR（#63/#64）、M7 执行器（#66/#67），每项都要先补表与接口，再补页面。
4. 上生产前处理 #87，否则备份页在生产不可用。

## 9. 维护约定

- 本文的菜单 ID、权限串、表清单、未对接清单与实际代码不一致时，**以代码为准并在同一 PR 内回写本文**。
- 关闭第 4 节中的任一 Issue 时，同步删除对应行。
- 不要在本文件写入任何令牌、密码、连接串或真实账号口令。
