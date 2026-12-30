# 前台导出本人数据隔离方案与实施记录

> Issue #267；用户已确认仅本人数据，先修复 Java，再使 Go 对齐。

## 目标与实现

前台 ZIP、Markdown 与批注 PDF 只导出当前登录用户的笔记、附件、导图与批注；共享原始 PDF 保持可读。服务器取登录身份，不接受客户端指定导出者。

前台 PDF 从原始 PDF 和本人批注即时生成，不读取、覆盖或删除历史聚合文件，不新增表或迁移。无本人批注或缺少原始 PDF 时独立下载返回 404，ZIP 跳过私人批注副本，仍输出合法包。前台与管理导出使用明确分开的服务入口；管理端既有权限与范围保留。

笔记和附件分别核对 create_by；附件关联不能替代所有权。导出 Markdown 的非本人本地媒体引用改为不可访问占位引用；单篇笔记下载先核验所有者，私人下载设置 private, no-store。

### 边界补强

- 本地媒体 URL 先规范化（含编码 ID、点路径、父路径、浏览器反斜杠分隔符、Markdown 字符引用和编码分隔符），非法及超长 ID 不阻断导出；非本人引用改为占位地址。
- 导图文档的图片 assetId 及本地媒体引用按资源所有者筛选；逐个清理 JSON 字符串节点后再序列化，保留引号、数组文本和 LaTeX，不改变库内文档。结构化 hyperlink 保留本人合法 HTTP(S) 原值，外来链接移除属性，导出后通过既有导图导入校验。
- 个人 PDF 源文件与产物使用请求私有临时目录，PDFBox 使用磁盘流缓存；流式取源与响应，不把整份原件和产物聚合为 byte[]。
- 每个进程最多一个个人 PDF 请求（包含 ZIP 中的个人 PDF），名额保持到响应复制结束；忙时返回可读 HTTP 429。原件读取上限 200 MiB，超限终止生成并返回可读错误；结束或异常时清理临时文件并释放名额。
- 已作为共享原件上传的 PDF 原有内容和内嵌注释保持原样；个人隔离适用于 LiveBook 保存的学习数据，不对原件内容做来源推断。

## 实施计划

> For agentic workers: use superpowers:executing-plans to execute task by task; ledger lives in .ai-tmp.

**Goal:** 修复前台跨用户导出，真实双账号验收后固定 Go 契约。

**Architecture:** livebook-core 拆分前台导出入口，复用 PDFBox 生成本人副本，管理入口保留。使用独立验证资源。

**Tech Stack:** 现有 Java、Spring Boot、MyBatis-Plus、PDFBox、PostgreSQL、Redis、MinIO、Playwright。

**Spec:** 本文目标与用户已批准的仅本人范围。

### Task 1：安全回归与修复

- [x] 前台 Controller 与真实服务回归先复现 ZIP 跨用户笔记、Markdown 越权、历史聚合 PDF 暴露。
- [x] 实现本人笔记与附件筛选、媒体引用清理和私人 PDF 渲染。
- [x] 补充 PDF 解析、空态、恶意资源关联、缺失身份与管理端回归并执行模块测试。

### Task 2：真实隔离验收

- [x] 完整和模块编译、测试、打包，重建独立镜像。
- [x] 在独立库、缓存、端口与对象前缀准备双账号和历史聚合 PDF。
- [x] HTTP 下载并解压/解析，验证双账号、空态、错误态、单篇越权和后台权限边界。
- [x] 真实浏览器走通下载、空态、异常，保存脱敏截图。

### Task 3：交付与 Go 对齐

- [x] 独立复核提出的个人 PDF 超限覆盖缺口已补充回归；验证超限时服务层错误码 413、临时目录清理与生成名额释放（不是 HTTP 状态码 413）。
- [ ] PR 自检记录、Squash 合并、Issue 关闭和本 Issue 工作区清理。
- [ ] 修复合入后同步 Go 设计 PR #266，不再保留共享语义选项。

## 验证记录

### 已验证

- TDD：最初三个越权回归出现 3 failures；第一轮导图图片和超长 ID 出现 1 failure、1 error；第二轮点路径和带引号 JSON 出现 1 failure、1 parse error；第三轮编码分隔符/字符引用及超链接导入出现 2 failures，均先复现再修复。最终独立复核指出个人 PDF 超限后清理与名额释放缺少直接回归；新增小尺寸限额测试，先验证测试构造缺失、后验证服务层错误码 413、临时目录清空且下一请求成功。该服务层错误码不等同 HTTP 状态码 413。为排除 NIO 缓存默认临时路径导致的空目录假阳性，测试注入请求目录工厂，断言实际目录已创建、失败后删除及成功产物位于所检目录下。
- `cd livebook-server-java && ./mvnw.cmd -o -B -pl livebook-modules/livebook-core -am test`：最终业务模块 231 项通过（重放到 main 的 #275 后），0 failures、0 errors；保留管理端回归，并检查个人 PDF 名额占用、释放、超限失败清理与文件清理。
- `pnpm.cmd --dir livebook-ui install --frozen-lockfile`、`pnpm.cmd --dir livebook-ui lint`、`pnpm.cmd --dir livebook-ui test`、`pnpm.cmd --dir livebook-ui build:prod`：通过，基于最新 main 的前端 437 项测试通过。页面和 API 源码未修改。

- `cd livebook-server-java && ./mvnw.cmd -B -DskipTests compile`：完整编译通过；模块测试命令同时完成依赖与模块编译。
- `./mvnw.cmd -o -B -DskipTests package` 与 `docker build --pull=false -t livebook/server-verify-267:6.0.0 livebook-admin`：最终打包与镜像重建通过；复验镜像 ID 为 `sha256:a332c494cb9de3b567ee0bee1242cde3d2c5a0fb5d0c601295e00222356c93f7`（`docker image inspect` 实测）。
- `python .ai-tmp/http-verify.py`：最终镜像上 14 次真实 HTTP 通过。URL 包括 `/livebook/front/export/book/2670001/{zip,annotated-pdf}` 与 `/livebook/front/asset/note/{2670201,2670202}/export/md`。双方 ZIP/PDF 200，ZIP 解包及 PDF 注释矩形解析只包含本人数据；单篇他人笔记按既有框架返回 HTTP 200、业务 code 404，正文无他人笔记。无本人批注或无原件的 PDF 返回 HTTP 404；未登录为业务 401，前台 token 访问管理导出为业务 403。
- `E2E_BASE_URL=http://127.0.0.1:18068 pnpm.cmd --dir livebook-ui test:e2e front-library.spec.ts`：9 项前台路由与桌面/移动布局冒烟通过。
- `node .ai-tmp/browser-verify.cjs`：最终镜像上 9 项浏览器检查通过，使用原有生产前端，验证码保持启用。覆盖真实前台登录、ZIP/PDF/Markdown 下载、空态与过期会话错误；另外走通真实后台加密登录、管理端全书 ZIP，以及后台 token 不能调用前台导出。
- `python .ai-tmp/http-extra.py`：仅暂停本 Issue 独立 MinIO 以保持一个生成请求，另一个 PDF 和 ZIP 实际返回 HTTP 429 JSON；恢复后请求完成且名额释放。无原件 ZIP 合法，响应后无残留个人 PDF 临时目录；管理 ZIP 仍含双方笔记和两条历史 PDF 批注。
- 真实环境隔离：Compose 项目 `livebook-export-267-verify`；数据库 `livebook_verify_267`；独立 Redis database 13；MinIO 端口 19067、私有桶 ruoyi、前缀 verify/267；后端 18067、浏览器 18068。共享开发库、对象与容器未改动。
- 最终接口验证额外包含编码媒体 URL、点/父路径、反斜杠、编码分隔符、字符引用、超长 ID、恶意附件关联、导图外来图片、带引号/数组文本及导图超链接；历史聚合 PDF 元信息及对象 SHA-256 前后不变。脱敏结果与截图保存在本次 worktree 的 `.ai-out/267-*`，运行脚本和凭据仅在忽略的 `.ai-tmp/`。

### 未验证

Go 运行时代码与联调属于后续 Go 阶段，不属于本 Java PR；前端页面和 API 调用未修改，现有 Java 服务未切换。

### 阻塞

无外部阻塞，按计划推进。

## 回滚

仅撤销本 Issue 业务代码和文档，无结构与对象迁移。不得删除原件、历史 PDF、数据库或命名卷。回滚会恢复原前台导出行为，需评估隐私风险。
