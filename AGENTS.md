# AGENTS.md

> 2026-12-30 起本仓库为纯静态工作台：旧 Java/Go 后端与旧前端已彻底删除，仓库以全新历史重建。本文第 8、9 节等后端相关条款仅作历史参考，不再驱动开发；现行交付物是 `docs/` 文档与 `workbench/` 静态站。

本文件是本仓库的协作与交付契约。任何在本仓库内工作的会话（人或 AI）都必须遵守。

工程结构与技术基线见 `docs/shared/technical-baseline.md`，当前交付进度见 `docs/livebook/progress-report-*.md`。

**操作细节去 `docs/shared/agent-playbook.md`**：本文只留规则（禁止项、必须项、核对清单），可照抄的命令、路径与数值表放该手册，正文以「见 playbook 第 N 节」指向。**本文上限 30KB**（`wc -c AGENTS.md` ≤ 30720），超限时把新的命令或数值迁到 playbook 再留指针，禁止靠删减规则压字节。

## 1. 强制协作流程

所有改动都必须走完整闭环，禁止跳步：提 Issue（字段填全）→ 在该 Issue 上创建同名分支（base = 最新 main）→ 创建隔离工作区 `.worktrees/<分支名>` 并在其中开发提交（分点正文，末尾写关联 Issue）→ 推送分支并开 PR → PR 自检与验证记录 → Squash 合并入 main（首行自动带 `(#PR编号)`）→ 删除隔离工作区与分支，关闭 Issue。

硬性禁止：

- 禁止直接向 `main` 提交或推送，包括 `git push origin HEAD:main`。
- 禁止在没有对应 Issue 的情况下开 PR；紧急修复也先补 Issue 再开 PR。
- 禁止用 `--force` 推送 `main`。
- 禁止把多个不相关主题塞进同一个 PR。
- 禁止在主工作区（仓库根目录）切分支改代码；开发一律在隔离工作区进行，见第 3.2 节。
- 禁止合并后遗留隔离工作区、本地分支或远端分支。
- 未验证代码不得合入 `main`：PR 只要存在未复验的修复、未执行的验收项或已知缺陷，必须保持 Draft 或标注 `status:blocked`，禁止合并；验证记录要求见第 6 节。

## 2. Issue 必填字段

Issue 的元信息必须以 GitHub 的真实表单字段填写，**不得以文字表格形式写进正文**。

| 字段 | 要求 |
|---|---|
| 标题 | `<type>: <English summary>`，与提交信息首行保持同一措辞（2026-12-30 起英文） |
| 类型（Type） | 必选 `Task` / `Bug` / `Feature` 之一；仓库级字段，创建后手动设置 |
| 标签（Labels） | 至少一个，只能从受控清单选取 |
| 指派人（Assignees） | 必须有明确负责人 |
| 里程碑（Milestone） | 归入当前里程碑，无合适里程碑时先建 |
| 正文 | 只写背景、范围、验收步骤、验收标准、风险 |

受控标签：`docs`、`prototype`、`workflow`、`encoding`、`bug`、`enhancement`、`chore`、`status:in-progress`、`status:in-review`、`status:blocked`。不得自造标签。

### 2.1 Issue 状态流转

Issue 状态必须在开发过程中同步维护，不能只在结束时关闭。流转为：未开工（`Open`，无 `status:*`）→ 开始开发（加 `status:in-progress`，同时建分支）→ 已开 PR（换成 `status:in-review`）→ 被阻塞（`status:blocked`，并在 Issue 评论说明原因与解除条件）→ 已完成（`Closed`，由 `Closes #编号` 自动关闭并清理所有 `status:*`）。

- 同一时刻一个 Issue 最多保留一个 `status:*` 标签。
- 阻塞超过一天必须在 Issue 留下评论，不得只改标签。
- PR 合并后核对 Issue 是否自动关闭；未关闭时手动关闭并说明原因。
- 若仓库启用了 Project 看板，以看板的 Status 字段为准，标签作为备用记录。

## 3. 分支命名

分支名必须由 Issue 编号驱动，格式固定四段用 `-` 连接：`<Issue编号>-<type>-<Issue名称>-<YYYYMMDD>`。

- `<Issue编号>`：本分支对应 Issue 的编号，纯数字，不带 `#`。
- `<type>`：与提交信息首行前缀一致，取值 `feat`、`fix`、`docs`、`chore`、`refactor`、`test`。
- `<Issue名称>`：取自 Issue 标题，去掉类型前缀和括号内补充说明，只保留核心英文词组，小写、短语之间用 `-` 分隔。
- `<YYYYMMDD>`：分支创建当天的八位日期。

示例：`17-fix-批注锚点偏移-20261201`、`2-docs-加入交接文档与原型-20261124`。

- 不使用 `main`、`master`、`dev`、`hotfix` 这类无 Issue 编号的固定分支名。
- 分支名不得包含空格、`#`、`/`、`:` 等特殊字符。
- 分支名一律英文小写 ASCII；推送前用 `git branch --show-current` 复查。
- 同一 Issue 需要重开时，日期段更新为新的创建日，不覆盖旧分支。

### 3.1 分支创建方式

分支必须从对应 Issue 上创建，不允许先在本地随意开分支再回头补 Issue。首选 Issue 页面右侧 Development 的「Create a branch」，按第 3 节格式填写分支名，base 选 `main`；无该入口时走 API 建 ref 或本地推送兜底，命令见 playbook 第 1.1 节。

- 两条路径都要在 PR 正文写 `Closes #<Issue编号>`，合并后核对 Issue 是否自动关闭。
- 一个 Issue 只对应一个分支，一个分支只服务一个 Issue；需同时改动多个 Issue 时必须拆分支。

### 3.2 隔离工作区（git worktree）

每次开发都必须在独立工作区进行。主工作区（仓库根目录）只承载 `main`，不得在其上切分支改代码。工作区路径固定 `.worktrees/<分支名>`，建删命令见 `docs/shared/agent-playbook.md` 第 1.2 节。

- 分支必须先按第 3.1 节由 Issue 驱动创建；worktree 只负责检出，不在其中另起无关分支。
- 提交、构建、验证、开 PR 全部在该 worktree 内执行，主工作区保持 `main` 且干净。
- 一个 worktree 只服务一个分支、一个 Issue，不复用、不嵌套。
- 清理前必须同时满足：改动已全部提交、PR 已合并、Issue 已关闭；任一项不满足就保留工作区并在 Issue 说明原因。
- 清理验收：`git worktree list` 只剩主工作区；`git branch` 与 `git ls-remote --heads origin` 都不含该分支；`.worktrees/` 下不再有该目录。
- 禁止用 `rm -rf` 删目录代替 `git worktree remove`；目录已被手工删除时用 `git worktree prune` 清理残留记录。
- `git worktree remove --force` 会丢弃未提交改动，属于第 8.9 节的破坏性操作，必须先确认。

## 4. 提交信息规范

提交信息必须多行，禁止单行提交。格式为：首行 `<type>: <English summary> (#<PR编号>)`，空一行后接至少两条 `-` 分点，末尾单独一行 `验证：<真实测试结果>`，并关联对应 Issue。

硬性核对清单（缺一项即不合格，不得提交、不得合并）：

- [ ] 首行形如 `<type>: <English summary> (#<PR编号>)`，括号编号不可省略；不超过 72 字符，不以句号结尾。
- [ ] 首行与正文之间空一行，正文至少两条 `-` 分点，禁止整段文字代替分点。
- [ ] 正文末尾单独一行写 `验证：<真实测试结果>`。

- 首行括号内的 PR 编号由 Squash 合并自动追加；本地手写提交时，等 PR 创建后再补齐。
- `type` 取值：`feat`、`fix`、`docs`、`chore`、`refactor`、`test`、`style`。
- 提交信息与 Issue 标题一律英文（2026-12-30 仓库所有者定版，取代此前中文规范）；正文分点可用中文说明。

## 5. 编码与乱码检查

本仓库以中文为主，编码问题必须提交前拦截。

- 源文件统一 UTF-8 无 BOM；文本文件统一 LF 换行，由根 `.gitattributes` 的 `text=auto eol=lf` 约束。
- `.gitattributes` 顺序不可调换：先 `* text=auto eol=lf`，再逐类声明 `binary`。Git 后匹配者覆盖先匹配者，顺序颠倒会让图片等二进制被行尾转换破坏。新增二进制类型（图片、字体、压缩包、jar、dump 等）必须补进 binary 段。
- 提交前必须执行乱码自查，命中即阻断提交；命令与排除项见 playbook 第 2 节。
- 提交信息不得出现乱码，写完用 `git log -1 --format=%B` 复查；新增文件用 `file -b <path>` 确认含 `UTF-8`。
- 禁止用单个 `-m` 塞多行内容代替规范格式；应分次传 `-m` 或使用提交信息文件。

## 6. Pull Request 要求

PR 必须包含：关联 Issue 编号（正文**末尾**单独一行 `Closes #<编号>`）、变更摘要、验证记录、检查清单（编码自查、构建或渲染验证、回滚方式）。

- 验证记录必须写实际执行的命令与结果，不得只写“已测试”。
- 验证记录必须分「已验证 / 未验证 / 阻塞」三段；未验证段写明原因与解除条件，阻塞段写明阻塞原因。
- 未通过验证的 PR 不得合并；验证不了的部分必须写明原因。
- PR 只要存在未复验的修复、未执行的验收项或已知缺陷，必须保持 Draft 或标注 `status:blocked`，禁止合并；紧急合并不适用本例外。

### 6.1 PR 评审结论留痕

评审结论必须写进 PR 评论，不能只在对话、聊天或提交信息里口头说明。

- 每次评审在 PR 上单独发一条评论，标题固定为 `评审结论`，包含结论（通过 / 需修改 / 阻塞）、核对项及结果、遗留问题、下一步动作。
- 自检同样算一次评审，开 PR 后立即补一条。
- 结论有变更时追加新评论，不覆盖历史评论。
- 合并前最后一条评论必须是通过结论，明确“无未验证项”，且遗留问题已明确处理方式，否则不得合并。
- 合并后在 PR 追加合并说明，记录合并提交与对应 Issue 编号。

评审评论格式示例见 `docs/shared/agent-playbook.md` 第 1.3 节。

### 6.2 合并方式

同一主题在历史里只允许出现一次。合并必须使用 **Squash and merge**，PR 标题作为合并后提交的首行，变更要点进入正文。

- 禁止 **Create a merge commit**：会产生与分支提交同名的合并提交，形成“一条带详情、一条只有标题”的重复记录。
- 合并后删除远端分支，并按第 3.2 节移除隔离工作区与本地分支。
- 分支内需保留多个独立提交时用 **Rebase and merge**，仍不得产生合并提交，且每条提交都要满足第 4 节核对清单。

合并后的提交必须同时具备以下两项，缺一项不得合并：

- [ ] 首行带 `(#<PR编号>)`。
- [ ] 正文为 `-` 分点，且末尾有 `验证：` 行。

合并前必须确认：`git log --oneline` 中该主题只出现一次；`git log -1 --format=%B` 同时含 `(#编号)` 与分点正文；`git log --merges` 为空。

## 7. 文档事实来源

- `README.md`：对外项目介绍。
- `AGENTS.md`：协作、编码与交付约束（本文）。
- `docs/shared/agent-playbook.md`：可照抄的操作命令与数值表。
- `HANDOFF.md`：产品需求与技术方案；`HANDOFF-PLAN.md`：阶段性交付边界。
- `docs/shared/technical-baseline.md`：版本号、表清单、菜单号段等易过期数值。
- `docs/livebook/progress-report-*.md`：当前完成度与开放 Issue 清单，是「哪些功能已交付」的唯一依据。
- `prototype/`：高保真原型。

决策变化时同步更新对应文档；不得只在提交信息里描述新方案而让文档保持旧状态。本文只保留**长期有效的规则**，凡会随代码演进而变的数值写入速查表或进度报告，不在本文复制。

### 7.1 docs 目录组织规则

`docs/` 只分两个顶层分区，新增文档必须归入其中之一，不得在根下直接放文件：`docs/livebook/`（业务设计方案、架构决策、交接）与 `docs/shared/`（通用基建、部署、可观测性与开发流程）。

- 每个分区内置 `history/`，只放不再驱动开发的历史类文档（测试报告、完成度评估、代码审查记录、带日期的工作交接、已结束的专项评估、会话导出）；当前仍有效的方案、清册、规划不得放入。
- 原型与截图等归档资源跟随所属业务放在 `docs/livebook/` 对应子目录，不进 `history/`。
- 文档内引用一律用仓库相对路径；移动文档后必须修正所有指向旧路径的引用，交付前用 `grep` 自查无失效路径。

## 8. 实施期基线

本节只固化**结构约束**（目录边界、依赖方向、鉴权边界、双写制度、验证口径）。版本号、表清单、菜单 ID 段、Compose 服务数与 OCR 资源口径等易过期数值集中在 `docs/shared/technical-baseline.md`，不在本节重复。版本、配置键、表结构一律以 `pom.xml`、`package.json`、Compose、SQL 与 `application*.yml` 为准；两者冲突时以代码为准并在同一 PR 回写速查文档。不确定的版本或配置键写“待对应里程碑锁定”，不得凭印象填写。

### 8.1 项目目录与模块边界

目录树与模块清单见 `docs/shared/technical-baseline.md` 第 1 节。本节只列结构约束：

- LiveBook Java 后端只落在 `livebook-modules/livebook-core`，分层为 `controller` / `service` / `mapper` / `domain` / `utils`，接口前缀 `/livebook/**`。
- Go 后端允许落在根 `livebook-server-go/`；并存兼容约束见 playbook 第 13 节。
- 模块依赖只允许 `livebook-common-*` 与 `livebook-system`（另引入 PDFBox 读取 PDF 大纲）；不得修改通用框架模块源码，确需改动时单独立 Issue 并在本节登记，已登记的定制（含 #261）记在技术基线第 1 节。
- LiveBook 前台账号体系：前台用户是 `sys_user` 中 `user_type = lb_front` 的独立账号池，token 绑定 `sys_client(livebook_front)`，`accessPath = /livebook/front/**`；前台用户不能登录后台，后台账号也不能登录前台。前端令牌存 `Livebook-Front-Token`，与后台 `Admin-Token` 隔离。
- 业务表只写 `livebook_` 前缀；框架表与业务表的读写边界见第 9 节与 8.6。
- 前端页面在 `livebook-ui/src/views/` 与 `livebook-ui/src/api/` 下对应目录新增，不复制、不改写上游页面结构。
- **未合入的功能不得提前写依赖代码。** 未交付清单以 `docs/livebook/progress-report-*.md` 为唯一依据；未合入前不得假定对应路由、菜单、表、接口或服务存在。
- 构建产物统一进 `target-maven/` 与 `livebook-ui/dist/`，均不入库。

### 8.2 livebook-ui 上游基线、本地定制点与升级规则

上游基线为 RuoYi-Vue-Plus 6.0.0 官方 plus-ui，本仓包名 `livebook-ui`。本地定制点只有 `src/views/livebook/`、`src/api/livebook/` 与 `.env.*`、`vite.config.ts`，明细与重放步骤见 `docs/shared/agent-playbook.md` 第 6 节。

- 升级单独立 Issue，不与业务改动同 PR；在隔离工作区执行，base 为最新 main。
- 升级前导出本地定制清单，只重放清单，不整目录覆盖。
- 升级后必须通过 `pnpm install`、`pnpm lint`、`pnpm test`、`pnpm build:prod`、`pnpm test:e2e`，并人工走通登录、后台与前台关键页。
- 新增或升级依赖在 PR 说明用途与影响，并回写技术基线版本号；`dist/`、`node_modules/` 不入库。

### 8.3 Sa-Token 基线与升级验证清单

- 基线版本与导入方式见 `docs/shared/technical-baseline.md` 第 1 节。`HANDOFF.md` 中的 Sa-Token-Go v0.2.3 属已废弃的 Go 方案，不再作为基线。
- 运行配置：`token-name: Authorization`、`is-concurrent: true`、`is-share: false`、`jwt-secret-key`；会话与权限缓存落 Redis（本地 `database 6`，见 8.5）。`application-prod.yml` 未覆盖这些项，生产沿用同一份配置。
- 鉴权边界：`/livebook/**` 不在 `security.excludes` 白名单内，需登录并按 `livebook:*` 权限串校验；前台注册/登录两个方法用 `@SaIgnore` 放行，前台 token 由 client `accessPath=/livebook/front/**` 限定只能访问前台接口；自助写入在 `/livebook/front/space/**` 等本人数据入口逐项校验归属，后台权限不得直接借给前台。新增公开接口必须单独评审并在白名单中显式声明，不得用通配前缀放开业务接口。
- 密钥：`jwt-secret-key` 目前仍是 `application.yml` 内联值；外置为环境变量或轮换密钥必须单独立 Issue，不能在业务 PR 内顺手改。
- 1.x 内部升级与后续大版本升级都必须逐项执行验证清单，检查项与通过标准见 `docs/shared/agent-playbook.md` 第 5 节。

### 8.4 OCR 能力（第三方接口）

- 状态：不再自建 OCR 推理服务。OCR 采用第三方云 API，供应商与适配器在 #63/#64 落地前选定，`livebook_ocr_*` 表、OCR 菜单与 `/livebook/ocr/**` **未交付前不得假定存在**，不得调用。
- 职责边界：Java 主应用负责文字层覆盖检测、页面渲染、任务状态机、重试、结果归一化入库与人工校对；第三方只负责单页识别。优先用 PDF 文字层，只对扫描页、图片页与明显缺字页调用 OCR。
- 安全：页面图像会发送到供应商，必须走 HTTPS；密钥只从环境变量读取，禁止写入源码、日志、Issue/PR。方案见 `HANDOFF.md` 3.3 节。
- 准确性：未用代表性中文/英文、双栏、代码、表格、公式扫描页实测前，不得写「识别完全准确」。

### 8.4.1 代码执行器

- 状态：`runner/` 与六类执行器已交付（#66/#67，见基线 6.1、playbook 12 节），运行写 `livebook_cell_run`，权限 `livebook:cell:run`。
- 约束：runner 挂 `docker.sock`（等价 root，仅内网）；后端须 HTTP/1.1；`/livebook/cell/**` 须在 XSS 排除内，否则代码里的 `<...>` 会被清洗。

### 8.5 环境变量与 Compose 同步规则

环境文件三套，均不入库（读取规则见第 11 节）：根 `.env`、`env/.env`（模板 `env/.env.example`）、`docker/.env`（模板 `docker/.env.example`）。

同步规则（缺一项视为未完成）：

- 新增变量必须同时改：消费它的 `docker-compose.yml`、对应 `.env.example`、实际使用该变量的 `.env`、`env/README.md` 或 `docker/README.md` 的变量表。
- 后端配置键变更必须同时改 `application*.yml` 与 Compose 的 `SPRING_*` 覆盖项。真实键是 `spring.datasource.dynamic.datasource.master.*`，写错键不报错只会静默失效。
- 端口或容器名变更必须对齐四处：Compose、`application-dev.yml`、`env/README.md` 服务表、`livebook-ui/vite.config.ts` 代理。
- 镜像 tag 变更必须同时改两套 Compose 与两份 README；`livebook/*` 镜像保持 `6.0.0`。
- 两套 Compose 不得同机同时启动；不得用 `docker run` 绕过 Compose 创建同名服务。

两套 Compose 分工固定，不得混用；服务数与端口分配见技术基线第 5 节，细节见 `docs/shared/agent-playbook.md` 第 9 节。容器与镜像名统一 `livebook-*`；本地命名卷沿用 `chenxi_*` 历史名（承载真实数据，改名会让 compose 建空卷），未经迁移 Issue 不得改动。
### 8.6 PostgreSQL、Redis 与 MinIO 数据边界

- **PostgreSQL（单库 `livebook`）**：框架表与 LiveBook `livebook_*`，唯一业务事实来源，不可重建，只能靠 dump 恢复。
- **Redis（本地 `database 6`）**：登录会话、权限缓存、验证码、限流计数、任务临时进度，可重建，不丢业务数据。
- **MinIO（桶 `ruoyi`，私有）**：封面、媒体、书籍 PDF 等大二进制对象，库内只存 key 与元信息。

- 结构化、需要事务与关联查询的数据一律进 PostgreSQL；大二进制进 MinIO，库内只存对象 key、尺寸、哈希与 MIME。不得把 PDF 塞进 `bytea` 或 Redis。
- Redis 不得作为唯一数据源：任何写入 Redis 的业务状态必须能从 PostgreSQL 重建。
- MinIO 桶保持私有，不得 `mc anonymous set download`；LiveBook 媒体统一走 `/livebook/media/{assetId}`（经后端流式转发，`livebook_asset` 记录 MIME 与 object key）。
- 删除对象前先确认库内引用已清理，删除库内记录前先确认对象是否仍需保留，避免悬空引用。
- 书籍 PDF 已落地：原件存 `livebook_book_file`（`file_type = original`）+ MinIO 对象，阅读器按该对象键取流并支持 Range 分片。

### 8.7 SQL 双写制度实施细则

制度条文见第 9.5 节。一次结构变更 = 同一 PR 内：`schema.sql` 改成最终形态 + `migration.sql` 末尾追加 `-- vN YYYY-MM-DD 目的` 幂等块 + 实体、Mapper、菜单种子同步。

- 幂等写法：建表与索引用 `IF NOT EXISTS`，菜单与授权用 `ON CONFLICT DO NOTHING`，字段增改先判断存在性；整个 migration 文件必须可重复执行。
- 菜单 ID 段位见技术基线第 4 节，新增菜单在同段内顺延。
- 验证必须在独立验证库进行，步骤、空库定义与注释自查语句见 playbook 第 3 节。

### 8.8 秘密文件与备份文件保护

- 不入库：三套 `.env`；`docker/*/data`、`docker/*/logs`；`.ai-tmp/`、`.ai-out/`、`.worktrees/`。例外：`backup/**` 入库，但 `backup/auto/` 与其它位置的 `*.dump`、`*.sql.backup` 仍被忽略。
- 禁止：把秘密写入 Issue/PR/提交/日志/源码/`.ai-out`；把 `.env` 复制进 `docs/` 或 worktree；用 `git add -f` 强行加入被忽略文件。
- 提交前自查：`git status --short` 不出现 `.env`、`data/`、`logs/`、`*.dump`（允许目录除外），必要时用 `git check-ignore -v <path>` 确认。
- 每日 dump 由 `backup/auto_backup.sh` 写入 `backup/auto/`（不入库，保留 14 天）；换机与里程碑快照放 `backup/<日期>-用途/` 并入私有仓；恢复用 `backup/restore.sh`，清库语义见 8.9。
- MinIO 数据目录与模型权重不属数据库备份，前者随宿主机备份，后者可重新下载。


### 8.9 破坏性操作确认

本节是破坏性操作的唯一权威清单（第 9.6 节仅作指引）。以下操作执行前必须说明影响范围与恢复方式，取得确认后才可执行：`docker compose down -v`（删除命名卷，只能靠 dump 或快照）、`pg_restore --clean --if-exists` / `DROP` / `TRUNCATE`（清空目标库对象，依赖恢复前保险 dump）、删除 `docker/*/data` 或 `backup/` 内容（不可恢复）、`git worktree remove --force`（丢弃未提交改动）、非 `--force-with-lease` 的强制推送（覆盖远端历史）、修改已交付迁移条目（破坏幂等与历史一致性，只能追加新版本）、`mc rm --recursive` 或清桶（对象不可恢复）。

- 共享库 `livebook` 上禁止做 DDL 试验、清表与批量删业务数据；结构验证一律走独立验证库。
- `docker compose down`（不带 `-v`）只删容器，数据目录与命名卷保留，不属破坏性操作。
- 生产库操作必须在维护窗口执行，先 `pg_dump -Fc` 做保险备份。

### 8.10 真实构建、API 与浏览器验证

- 文档改动：第 5 节编码自查 + 引用路径 `grep` 无失效 + 标题层级与表格列数自查。
- 后端改动：编译、模块级编译、单元测试，命令见 `docs/shared/agent-playbook.md` 第 4 节；**后端改动必须重建镜像再验证**，`docker compose up -d` 不会加载新 jar。
- 前端改动：`pnpm install`、`pnpm lint`、`pnpm test`、`pnpm build:prod`；页面改动另跑 `pnpm test:e2e`。
- API 验证：用真实 HTTP 调用并记录 URL、状态码与关键字段；不得用单元测试或 Mock 代替接口联调。
- 浏览器验证：涉及页面与交互的改动必须在真实浏览器走通主路径、空态与异常态，截图放 `.ai-out/`。
- SQL 验证：按 8.7 在独立验证库双跑 schema 与 migration。
- 验证记录写实际命令与结果；无法执行的写明原因与替代证据，未验证的功能不得在 PR 标记完成。

### 8.11 并行开发与验证隔离

多个 Issue 可同时开发，共享资源必须隔离，各资源的隔离方式见 `docs/shared/agent-playbook.md` 第 9.1 节。需要建表或跑迁移时一律用独立验证库，不得在共享库 `livebook` 上执行 DDL、迁移或清表；端口、Redis 库序号、MinIO 前缀不得与共享环境重叠。只读操作可共用共享环境，任何写操作按隔离规则执行。


## 9. 数据库规范

### 9.1 表名统一 livebook_ 前缀

业务表一律 `livebook_<业务名词>`，全小写下划线，名词用单数。框架表（`sys_*`、`flow_*`、`sai_*`、`qrtz_*`）由上游脚本创建与变更，禁止手写同名表。业务表分组见 `docs/shared/technical-baseline.md` 第 3 节。

- 主键统一 `bigint PRIMARY KEY`，雪花 ID，由 MyBatis-Plus 生成。
- 账号、角色、权限、菜单复用框架 `sys_user` / `sys_role` / `sys_menu`，不重复建同名表。
- 时间字段统一 `timestamptz`，创建时间 `created_at`，更新时间 `updated_at`。
- 关联表使用双主键 `PRIMARY KEY (a_id, b_id)`，并对反向查询列单独建索引。
- 索引名 `idx_<表名>_<列或用途>`，触发器名 `trg_<表名>_<动作>`。
- 布尔字段用肯定语义词，如 `enabled`、`hidden`、`builtin`。

### 9.2 注释是硬性要求

- 每张表必须有 `COMMENT ON TABLE`。
- 每个字段必须有 `COMMENT ON COLUMN`，说明业务含义而非复述字段名。
- 枚举型字段注释必须列出全部取值及含义；新增字段或修改语义时同步更新注释。
- 交付前必须跑注释完整性自查，结果为空（语句见 `docs/shared/agent-playbook.md` 第 3.2 节）。

### 9.3 索引按访问路径建，不追求数量

必须建：外键列（反向查询与级联删除）、关联表反向查询列、列表页排序字段（如 `created_at DESC`）、唯一业务键（如 `library_code`、`isbn_normalized`）。

按需建：文本模糊搜索用 `gin ... gin_trgm_ops`，只给要搜的列建；高频过滤用部分索引；组合索引前列放等值条件、后列放范围或排序列。

禁止：给不会出现在查询条件里的列建索引；在非 immutable 表达式上建索引（如 `array_to_string(...)`）；重复索引（已有唯一约束又建同列普通索引）。

### 9.4 关联表要建全、建细

- 多对多关系必须建独立关联表，不得用数组字段替代权威关系。
- 关联表可扩展业务列，例如署名角色、排序、关联时间。
- 展示用冗余字段允许存在，但必须在注释里写明权威来源。
- 新增业务实体时先判断是独立表、关联表还是冗余字段，别塞 jsonb。

### 9.5 双写与可重复执行

- 只允许 `sql/livebook_schema.sql` 与 `sql/livebook_migration.sql` 两个业务 SQL 文件；`sql/postgres/` 框架脚本不得随业务改动修改。
- 每次结构变更双写：`schema.sql` 更新最终形态，`migration.sql` 末尾追加幂等增量。
- `schema.sql` 必须在空库上连续执行两次都不报错。
- 迁移脚本禁止无条件重复插入角色、权限或菜单，必须带 `ON CONFLICT DO NOTHING`。
- 已交付的迁移条目不得修改；发现错误只能追加新版本并注明前一条的问题。

### 9.6 破坏性操作

清库、删除数据卷、批量删除业务数据前必须确认，并说明影响范围与恢复方式。逐项清单见第 8.9 节。
## 10. 临时文件与输出目录

工作区只认两个会话目录，均不入库：`.ai-tmp/`（临时中间文件，用完即删）与 `.ai-out/`（默认输出目录，按需保留）。

- 临时文件一律先写 `.ai-tmp/`，禁止写到仓库根目录或散落到业务目录。根目录的 `.tmp-*.json` 属历史遗留写法，新文件不再沿用。
- 未指定位置的输出默认写 `.ai-out/`，不得写到 `target/`、`dist/`、`node_modules/` 或业务源码目录等会被构建产物污染的位置。
- 需长期保留的成果必须显式移动到正式路径并在提交信息里说明归属，不得直接把 `.ai-out/` 内容提交入库。
- 凭据、令牌、密码等秘密文件放 `.ai-tmp/`，提交前确认未被跟踪；`git status` 出现这两个目录的内容视为 `.gitignore` 失效，需先修配置。
- 会话结束时清理 `.ai-tmp/`，`.ai-out/` 中确认无用的一并删除。

## 11. 环境变量与凭据读取

需要环境变量时主动从仓库环境文件读取；禁止向用户索要文件中已有的值，禁止凭记忆硬编码。读取顺序：根 `.env`（GitHub 令牌、本机服务密码）→ `env/.env`（本地开发）→ `docker/.env`（生产部署）。

- 变量名与用途以对应 `.env.example` 和 `env/README.md` 为准；上述文件均由 `.gitignore` 忽略，不得入库，不得复制到 `.ai-out/` 或随 worktree 提交。
- 读到的秘密值只用于当前命令，禁止打印到日志、对话、提交信息、Issue/PR 正文等留痕位置；引用时用变量名代称，如 `$GITHUB_TOKEN`。
- 在 `.worktrees/` 隔离工作区中工作时，上述文件从主工作区根目录读取。
- 所需变量不存在时，说明缺哪个变量、用于什么，等用户补充；不得绕过或伪造。
- `git status` 出现任何 `.env` 文件视为 `.gitignore` 失效，先修配置再继续。

### 11.1 GitHub 与同类平台访问方式

- 公开信息优先用 Web Search、Web Fetch 或页面读取工具，只用于公开可访问内容，不得附带本地令牌。
- 读取私有资源、查询认证状态或执行写操作时走 `gh` 已登录会话，不另取凭据、不硬编码令牌。
- **平台操作走 GitHub CLI（`gh`）直连**（2026-12-30 仓库所有者定版，取代此前禁止 `gh` 的规定）：Issue、PR、评审、标签、里程碑及分支引用均可用 `gh`。禁止读取凭据文件（如 `~/.config/gh/hosts.yml`）；认证信息不得写入远端 URL、仓库/全局 `git config` 或脚本文件。
- 令牌不得拼入 URL、命令行参数或 shell 历史，不得输出到终端、日志、对话或任何提交内容；只在当前进程内读取并组装认证头，命令结束即清变量。失败时不得靠打印或粘贴令牌继续。
- 对 GitHub 以外的平台遵循同样原则：写操作前核对平台、账号、仓库/项目与目标对象。

#### 11.1.1 域名 DNS 污染时的 git 访问兜底

部分网络对 `github.com` 做 DNS 污染，表现为 `git fetch/pull` 报 `Connection was reset` 或 `Could not connect to server`，而 `api.github.com`、`codeload.github.com` 正常。判定方法与单次解析覆盖命令见 `docs/shared/agent-playbook.md` 第 8 节。

- 只允许作为单次命令的 `-c` 参数，**不得写入**仓库/全局 `git config`、远端 URL 或脚本。
- IP 会变化，失效时重新探测，不硬编码为长期常量。
- 该方法只解决 `github.com` 主站。若 `api.github.com` 也不通，属网络整体不可用，应停止并说明，不得反复重试掩盖。
- 主站不可用但 API 通时，改用 Git Data API 推送，不阻塞交付。
