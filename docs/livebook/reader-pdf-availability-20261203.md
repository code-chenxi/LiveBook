# 阅读器缺少 PDF 的友好提示

本文件记录 Issue #255、PR #256 的实现与验收；交付状态以对应 PR 的合并状态和当前进度报告为准。OCR 已按用户要求暂停，不属于本次交付范围。

## 目标与范围

- 后台只创建书籍、没有对应原始 PDF 时，阅读器显示普通文件提示，不启动 PDF.js，也不把预期空态显示为红色错误。
- 文件记录存在但对象取流失败，或可用性查询失败时，显示统一的可重试说明，不显示原始异常、对象地址或堆栈。
- 已有 PDF 沿用现有加载、分页和批注入口；用户可通过“重新加载”再次检查文件状态。

## 实现与契约

新增受前台登录保护的 GET /livebook/front/book/{id}/pdf/availability，返回框架 R<Boolean>：存在 original 记录且 object_key 非空白时 data=true，否则 data=false。它检查文件元数据，不承诺对象存储当前可取；对象丢失或存储故障在实际取流阶段处理。接口沿用 LiveBookFrontGuard，不增加公开接口或后台账号访问权限。

阅读器先查询上述接口；false 显示“这本书还没有上传 PDF 文件。请联系管理员上传后，再重新打开阅读器。”并结束加载。网络或 PDF.js 加载失败显示“PDF 暂时无法加载，请检查网络连接后重试。”。未上传状态使用普通文件图标及原有中性颜色，真正故障保留原错误样式。

后端代码仅修改业务 controller，未修改通用框架、SQL、表结构、对象权限或既有 PDF 取流实现；前端复用现有覆盖层与重新加载按钮。

## 验收步骤

1. 后台建立一本书，不导入 PDF；进入该书阅读器，确认显示缺文件说明，且网络面板没有该书 /pdf 请求。
2. 点击“重新加载”，确认再次检查 availability；管理员补传后重新加载可进入原有 PDF.js 加载流程。
3. 打开已有可读 PDF 的书，确认页面真实渲染、页数可见。
4. 对文件记录存在而对象不可读的样书，确认显示可重试说明，不误报未上传。
5. 未登录调用 availability，确认仍被前台认证拒绝。

## 验证环境与证据

- 业务验证写入仅使用 livebook_verify_255，Redis 使用 15；后端 127.0.0.1:8091，静态站点 127.0.0.1:8092。
- PostgreSQL 从共享库做只读克隆；克隆库的 MinIO 地址改成当前内网服务名。已有正常 PDF 对象只读访问，异常样书使用 verify/255/ 下不存在的对象键。真实后台补传验收将克隆库上传前缀限制为 verify/255，新增 PDF 与封面仅写此验证前缀，不删除共享对象。
- 专用镜像 livebook/server-verify-255:6.0.0 从本分支新打包的 jar 构建，容器通过 Compose 启动；未覆盖现有应用镜像或站点。
- 验证账号访问令牌只放忽略的 .ai-tmp，未写入此文档或 .ai-out；截图与脱敏结果在 .ai-out。

### 已验证

在 livebook-server-java 中执行：

- ./mvnw.cmd -B -pl livebook-modules/livebook-core -am test：最新 213 项，0 失败、0 错误、0 跳过；包括无原件、有原件、null/空/空白对象键及前台端点 guard。
- ./mvnw.cmd -B -DskipTests compile：BUILD SUCCESS。
- ./mvnw.cmd -B -DskipTests package：BUILD SUCCESS。

在 livebook-ui 中执行：

- pnpm.cmd install --frozen-lockfile：成功，锁文件未变。
- pnpm.cmd lint：成功。
- pnpm.cmd test：最新 39 个文件、421 项全部通过，包括 6 项阅读器组件回归。
- pnpm.cmd build:prod：成功，日志记录 built in 16.48s。
- 设置 E2E_BASE_URL=http://127.0.0.1:8092 与 E2E_READER_FIXTURE 后执行 pnpm.cmd test:e2e --output=../.ai-tmp/reader-playwright-results：最终 15 项全部通过（21.9s）；业务接口未 mock。新增 4 项覆盖未上传、正常 PDF、对象缺失、真实后台新建书籍后补传并在当前阅读器重新加载恢复（PDF 为 1 页）。
- 地址保护负向验收：只运行“后台创建书籍”用例，分别不设置 E2E_BASE_URL、设置为 http://127.0.0.1:1；两次均在 beforeEach 的环境检查失败，未执行登录、导航或写请求。失败为预期结果。
- 空态样式新增断言先失败（error 类错误地出现在缺文件提示），修复后全套单测通过。测试动态导入在并行全套中曾触发 hook 超时，已改为现有测试惯用的静态导入，不放宽超时。

真实 HTTP 使用 8091：未登录 availability 返回 HTTP 200 / code=401；缺原件返回 HTTP 200 / code=200 / data=false；可读原件和不可读对象记录均返回 data=true；可读 PDF 返回 HTTP 200 且内容具有 PDF 头；不存在对象取流返回 HTTP 404。正常对象未返回 206，本次不以此证明 Range 分片，也不修改既有 Range 实现。

### 测试保护与评审修复

增量评审发现两个 P2：环境标记没有绑定实际请求地址、认证请求可能进入失败 trace 或异常日志。均已修复并复跑上述 15 项验收：

- fixture 增加 expectedOrigin；所有专用样书用例在任何会话注入、导航、登录和写入前，要求显式 E2E_BASE_URL、Playwright baseURL 与 expectedOrigin 完全一致。补传用例另要求 uploadPrefixReady=true，且上传后断言对象键属于 verify/255/。
- 本测试文件关闭 trace；带认证头的 API 请求及 JSON 解析通过统一异常边界，失败仅抛出固定脱敏错误，不附原异常或 cause；禁止认证请求自动重定向。
- 评审确认新增第 4 项覆盖同页恢复；首次业务代码评审未发现本次改动引入的实质缺陷。增量复核确认两个 P2 均已修复，未发现剩余确切缺陷；正式评审结论按仓库约定留在对应 PR 评论中。

### 未验证

- 本次功能验收范围内无遗留验证项。已查看未上传、对象不可取、已有 PDF、真实补传后恢复的四张最终截图，文字、文件/错误图标、按钮和恢复后的阅读页显示正常。
- 既有 Range 分片语义不在本次范围；实际取流为 HTTP 200，不能据此声明 HTTP 206 验证通过。

### 验证环境收尾

- 前台测试会话已调用退出接口，并确认后续受保护请求业务 code=401；脱敏记录位于 .ai-out/reader-session-cleanup.json。
- 已执行 docker compose --env-file D:/Dev/LiveBook/env/.env -f .ai-tmp/reader-verify-compose.yml down（不带 -v），仅移除 livebook-verify-255-app/web；共享 app、runner、PostgreSQL、Redis、MinIO、web 仍在运行。
- livebook_verify_255、Redis 15 的测试状态及 verify/255/ 对象保留，未执行 DROP、清库或批删对象。再次验收前需重建专用容器并重新准备会话。
- 本轮 .ai-tmp 中的会话 fixture、专用 Compose/nginx 配置、验证脚本和浏览器临时结果已清理；脱敏日志与截图留在 .ai-out。
- 重新准备的 fixture 应包含 accessToken、expectedOrigin、uploadPrefixReady 与 books.missing/normal/unavailable。访问令牌仅放不入库的 .ai-tmp；不得把实际 fixture、请求头或令牌附到 Issue/PR。

### 交付核对

- GitHub 官方 API 已核对 Issue #255 为 Bug，负责人、受控标签与 M4 里程碑齐全；创建 PR 前远端 main 与开发基线均为 9b9d10b。
- 本文不把未合并分支视为 main 已交付；PR #256 的自检评论、Squash 合并、Issue 关闭和分支清理按仓库流程核对。

## 回滚

本次没有结构迁移或数据转换。回滚该 PR 的业务 controller、前台 API 和阅读器改动即可恢复原加载流程；原始 PDF 与书籍元数据不受影响。

## 相关依据

- 协作约束：[AGENTS.md](../../AGENTS.md)。
- 验证与隔离：[agent-playbook.md](../shared/agent-playbook.md) 第 4、9.1 节。
