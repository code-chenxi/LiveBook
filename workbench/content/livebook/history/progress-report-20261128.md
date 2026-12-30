# LiveBook 当前进度报告

> 统计时点：**2026-11-28 18:30**
> 数据来源：仓库实测（`find` / `grep` / PostgreSQL `count(*)` / GitHub API），不以 Issue 标题作为完成度依据
> 复现命令见文末附录；代码演进后请以命令复核为准
> 技术基线：**Java 21 + Spring Boot 4.1.1 + livebook-backend 6.0.0 + MyBatis-Plus + Sa-Token**（后端保持 Java，不换栈）

## 1. 总体判断

学习工作台的核心骨架已建成并可运行：**书柜、PDF 阅读、Markdown 笔记、学习单元、后台管理、备份导出**六条主线已有后端实现与前端页面。

尚未完成的三块是 **OCR 接入主链路、代码执行器、批注与原文回跳**——它们构成从「能用的技术书管理器」到「可执行的学习工作台」的关键一跃。

同日完成的历史业务与若依示例模块裁剪，已让仓库回到纯 LiveBook 形态。

## 2. 里程碑完成情况

| 里程碑 | 主题 | Issue 数 | 状态 |
|---|---|---|---|
| M0 | 仓库初始化与协作规范 | 9 | ✅ 全部完成 |
| M1 | 前台学习工作台 | 2 | ✅ 全部完成 |
| M2 | 后端书柜与阅读 API | 5 | ✅ 全部完成 |
| M3 | 书籍导入与书柜元数据 | 5 | ✅ 全部完成 |
| M4 | PDF 阅读与批注 | 5 | ⚠️ 2 完成 / 3 开放，**批注与原文回跳未开始** |
| M5 | Markdown 笔记与思维导图 | 4 | ⚠️ 2 完成 / 2 开放，**多向关联与导图聚合未开始** |
| M6 | OCR 识别与人工校对 | 5 | ⚠️ 3 完成 / 2 开放，**调度入库与覆盖层校对未开始** |
| M7 | 学习单元与代码执行器 | 3 | ⚠️ 2 完成 / 1 开放，**#66 四种语言执行器已交付，#67 SQL/Maven 未开始** |
| M8 | 导出备份与整体验收 | 5 | ⚠️ 2 完成 / 3 开放，**端到端验收未开始** |
| M9 | 管理后台补全 | 8 | ✅ 全部完成 |
| M10 | 历史业务与示例模块移除 | 5 | ✅ 4 完成 / 1 开放（#110 换栈，已放弃） |

**合计 56 个 Issue：已完成 43，开放 13。**

### 开放 Issue 明细（按优先级）

| Issue | 主题 | 里程碑 | 阻塞说明 |
|---|---|---|---|
| #56 | 批注收藏疑问与原文回跳 | M4 | `livebook_annotation` 表尚未建，批注能力无数据模型 |
| #57 | 批注版 PDF 生成与下载 | M4 | 依赖 #56 |
| #60 | 批注与笔记多向关联 | M5 | 依赖 #56 |
| #61 | 章节笔记聚合与思维导图 | M5 | 独立可做 |
| #63 | OCR 任务调度与结果入库 | M6 | OCR 服务已就绪，Java 侧调度与入库未接 |
| #64 | OCR 覆盖层与人工校对 | M6 | 依赖 #63 |
| #66 | 代码执行器服务与四种语言运行 | M7 | ✅ 已交付（runner 服务 + 四语言真实执行），待 PR 合并 |
| #67 | SQL 与 Maven 执行器 | M7 | 依赖 #66，暂未在模板清单登记 |
| #70 | 端到端验收与扫描样书实测 | M8 | 依赖 OCR 与执行器落地 |
| #87 | 生产镜像补 postgresql-client | M8 | 支持备份下载 |
| #93 | 管理 LiveBook 前台账号与访问状态 | M8 | 独立可做 |
| #113 | 打通前台 PDF 阅读闭环与书柜筛选 | M4 | **重复 Issue** —— #114 同题已关闭（PR #117），建议关闭本条 |
| #121 | 确认后端保持 Java 并导出进度报告 | M10 | 本次进行中 |

## 3. 后端实现盘点

### 3.1 LiveBook 业务模块

| 指标 | 数值 |
|---|---|
| Java 文件 | 133（其中测试 9） |
| 主代码行数 | 9,750 |
| Controller | 15 个 |
| HTTP 接口 | **72 个** |
| 业务表 | **19 张** |
| 测试用例 | 42 个（`@Test`） |

### 3.2 接口分布

| Controller | 接口数 | Controller | 接口数 |
|---|---|---|---|
| Cell（学习单元） | 10 | FrontBook（前台书籍） | 6 |
| Book（书籍） | 8 | Chapter（章节） | 6 |
| Note（笔记） | 8 | Category / Tag / Author / Publisher | 各 5 |
| Asset（附件） | 4 | FrontAuth（前台鉴权） | 4 |
| BookRead（阅读进度） | 2 | FrontReading（前台阅读） | 2 |
| Media（媒体） | 1 | Backup（备份导出） | 1 |

### 3.3 业务表与数据量

19 张表已建库，当前数据量：

| 表 | 行数 | 表 | 行数 |
|---|---|---|---|
| `livebook_book` | 10 | `livebook_asset_note` | 0 |
| `livebook_book_file` | 2 | `livebook_book_author` | 0 |
| `livebook_book_read` | 1 | `livebook_book_note` | 0 |
| `livebook_book_tag` | 0 | `livebook_cell` | 0 |
| `livebook_cell_file` | 0 | `livebook_cell_run` | 0 |
| `livebook_chapter` | 0 | `livebook_note` | 0 |
| `livebook_note_revision` | 0 | `livebook_note_tag` | 0 |
| `livebook_category` | 0 | `livebook_tag` | 0 |
| `livebook_author` | 0 | `livebook_publisher` | 0 |

> 数据量小是正常的：尚无真实技术书导入，章节/笔记/学习单元为空。

### 3.4 已验证可用的接口（真实 HTTP 调用）

以下接口经实际登录取 token 后调用验证，返回 `code=200`：

`/livebook/book/list`（total=10）、`/livebook/category/list`、`/livebook/tag/list`、`/livebook/author/list`、`/livebook/publisher/list`、`/livebook/note/list`、`/livebook/cell/list`、`/livebook/chapter/list/{bookId}`

### 3.5 框架层现状

`livebook-modules` 现有 5 个模块：

| 模块 | 文件数 | 说明 |
|---|---|---|
| `livebook-core` | 133 | **LiveBook 业务核心** |
| `livebook-system` | 152 | 后台必需（用户/角色/菜单/字典/参数/OSS 等） |
| `livebook-workflow` | 108 | 若依 liteflow 工作流，LiveBook 零引用，**可裁剪** |
| `livebook-job` | 11 | 全部是测试样例（AlipayBillTask、TestBroadcastJob 等），**可裁剪** |
| `livebook-ai` | 1 | SnailAI OpenAPI 控制器，当前无业务消费者 |

`livebook-common` 26 个子模块中，LiveBook 实际使用 8 个：`core`、`mybatis`、`web`、`log`、`redis`、`oss`、`satoken`、`json`。其余 18 个仅被 `livebook-system` 依赖。

## 4. 前端实现盘点

| 指标 | 数值 |
|---|---|
| LiveBook 页面 | **17 个** vue |
| LiveBook API 封装 | 29 个 ts（前台 9 + 后台 20） |
| 前端测试 | 7 个文件、91 个用例 |
| 通用组件 | `LivebookLayout.vue`（前台布局）、`LivebookLoginDialog.vue`（前台登录弹窗）、`PlaceholderView.vue`（占位） |

### 页面清单

**前台**（`src/views/livebook/`）

| 目录 | 文件 | 状态 |
|---|---|---|
| `home/` | index.vue | 图书馆首页 |
| `reader/` | index.vue | PDF 阅读器 |
| `note/` | index.vue、editor.vue | 笔记列表与 Milkdown 编辑器 |
| `mindmap/` | index.vue | 思维导图（占位，Issue #61） |
| `cell/` | — | 学习单元前台视图（未建页） |
| `components/` | LivebookLayout、LivebookLoginDialog、PlaceholderView | 布局与登录 |

**后台**（`src/views/livebook/`）

| 目录 | 文件 | 状态 |
|---|---|---|
| `book/` | index、category、tag、author、publisher | 书籍与元数据管理 |
| `chapter/` | index.vue | 章节管理 |
| `cell/` | index.vue | 学习单元管理 |
| `note/` | manage.vue | 笔记管理 |
| `backup/` | index.vue | 备份与导出入口 |

## 5. Python 服务

| 服务 | 位置 | 规模 | 状态 |
|---|---|---|---|
| OCR 推理 | `ocr/app.py` | 419 行 + 128 行 smoke test | ✅ 可用（PaddleOCR PP-StructureV3），**未接入 Java 主链路** |
| 嵌入 | `env/embedding/app.py` | 96 行 | ✅ 可用（BGE-M3），**当前无调用方** |

## 6. 测试与质量

| 项 | 数量 | 状态 |
|---|---|---|
| 后端测试文件（全仓） | 127 | — |
| 后端测试用例（livebook 模块） | 42 | ✅ |
| 前端测试文件 | 7 | ✅ 90 用例全绿 |
| OCR smoke test | 1 脚本 | ✅ |
| 端到端验收 | — | ❌ 未开始（Issue #70） |

## 7. 环境与部署现状

### 7.1 容器编排

生产 compose 声明 10 个服务，本地 env compose 声明 13 个：

| 服务 | 用途 | 状态 |
|---|---|---|
| postgres | PostgreSQL 18 + zhparser | ✅ 运行中 |
| redis | Redis 8.6.3 | ✅ 运行中 |
| minio | 对象存储 | ✅ 运行中 |
| app | 后端（`livebook/server:6.0.0`） | ⚠️ **运行镜像需按当前源码重建** |
| web | Nginx 托管 plus-ui/dist | ✅ 运行中 |
| embedding | BGE-M3 | ⚠️ 运行中，但当前无调用方 |
| snailjob / snailai / monitor | 调度 / AI 底座 / 监控 | 已声明未运行；当前无业务消费者 |
| ocr | OCR 推理 | 已声明未运行 |
| loki / promtail / grafana | 可观测性（仅本地 env） | 已声明未运行 |

### 7.2 ⚠️ 待处理

**`livebook-app` 容器需重建镜像。** 当前运行镜像早于本轮模块重命名和清理，重建后重启才会加载 `livebook-*` 产物。

## 8. 已知问题与风险

| 问题 | 影响 | 建议 |
|---|---|---|
| `livebook-app` 镜像未重建 | 运行中的后端仍是旧代码 | 重建 `livebook/server:6.0.0` 并重启容器 |
| #113 与 #114 重复 | Issue 列表失真，重复劳动风险 | 关闭 #113 |
| `common-mcp` 已成零引用 | jar 中残留无用依赖 | 换栈已取消，可在后续精简中移除（需评估 `McpAutoConfiguration` 自动装配影响） |
| `livebook-workflow` / `livebook-job` 零业务引用 | 约 1.1 万行无用代码 + 10 张空表 | 可裁剪，涉及 11 条工作流菜单与配置 |
| OCR / embedding 服务无调用方 | 容器资源空占 | 待 #63 接入后 OCR 才有调用方；embedding 需明确是否用于语义检索 |
| 端到端验收未做 | 无法确认整链路可用 | Issue #70，需真实技术书样本 |

## 9. 建议的后续优先级

1. **重建 `livebook-app` 镜像** —— 让已合并的裁剪真正生效（阻塞项）
2. **批注与原文回跳（#56）** —— 学习闭环的核心缺口，依赖它才能做 #57、#60
3. **OCR 接入主链路（#63、#64）** —— 扫描版技术书是本项目的差异化能力
4. **代码执行器（#66、#67）** —— 「可执行」定位的关键，Python 服务天然适合
5. **思维导图聚合（#61）** —— 独立可做，不依赖其他
6. **端到端验收（#70）** —— 收口前的必做项
7. **裁剪 `livebook-workflow` / `livebook-job`** —— 技术债清理，可与功能开发并行

## 附录：数据复现命令

```bash
# 后端规模
find livebook-backend/livebook-modules/livebook-core/src/main/java -name "*.java" -print0 | xargs -0 cat | wc -l
grep -rhoE '@(Get|Post|Put|Delete)Mapping' livebook-backend/livebook-modules/livebook-core/src --include=*.java | wc -l
grep -rhoiE 'create table (if not exists )?livebook_[a-z_]+' sql/livebook_schema.sql | sort -u | wc -l

# 前端规模
find plus-ui/src/views/livebook -name "*.vue" | wc -l
find plus-ui/src/api/livebook -name "*.ts" | wc -l

# 数据库行数（需 env/.env 中的连接参数）
docker exec -e PGPASSWORD="$POSTGRES_PASSWORD" livebook-postgres \
  psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -t -A \
  -c "select 'livebook_book', count(*) from livebook_book union all select 'livebook_chapter', count(*) from livebook_chapter;"

# 框架模块清单
ls livebook-backend/livebook-modules/

# Issue 状态
gh issue list --milestone "M4 PDF 阅读与批注" --state all   # 本仓禁用 gh，改用 GitHub API
```
