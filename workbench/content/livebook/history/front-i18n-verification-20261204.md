# 前台中英文多语言验收记录

关联 Issue #264，实施方案见[前台多语言方案](../front-i18n-plan.md)。

## 交付范围

沿用 Vue I18n、Element Plus 和现有 `language` 偏好，前台外壳与独立阅读器提供中文 / English 切换，同步页面标题、HTML lang、日期与组件语言。覆盖书柜、全馆检索、书籍详情、登录注册、笔记与 Markdown 编辑器、PDF 阅读与批注、思维导图及编辑面板、学习单元和个人中心。

固定文案由显式调用进入语言目录，用户书名、昵称、笔记正文、代码、导图节点文本与下载文件名保留原文。运行时选项、边界与概要标签、后台返回的已知执行器名称按当前语言显示；自定义执行器名称保留。前台请求和附件下载携带语言，固定服务错误及其参数支持翻译。

Markdown 编辑器通过官方 feature/context 更新文案，保留 ProseMirror 文档、选区与撤销历史。代码与已上传图片保留原视图；空图片输入视图局部更新并保留输入草稿，不重建整个编辑器。链接、图片上传与代码语言搜索、复制、预览等子功能随语言切换。

## 环境与隔离

2026-12-04 使用 Compose 项目 `livebook-i18n-264`，站点 `http://127.0.0.1:8194`、后端 `http://127.0.0.1:8094`，独立 PostgreSQL 与 Redis（DB 12）。前端挂载本 Issue worktree 的实际 `dist`。初始后端镜像缺少已交付的 PDF 可用性接口，真实 HTTP 发现 404 后，从仓库源码重新打包并生成独立验证镜像。

数据从共享库只读导出至独立容器；账号、样书、缺失文件元信息和测试写入只落验证环境。MinIO 测试对象统一位于 `verify/255/i18n264/`；未修改共享库结构、配置或业务数据。fixture 含会话，保存在忽略的 `.ai-tmp`，所有认证浏览器验证关闭 trace。

## 已验证

- `pnpm install --offline --frozen-lockfile`：通过，锁文件无变化，无新增依赖。
- `pnpm lint`：通过。
- `pnpm test`：43 个文件、437 项通过。覆盖目录参数完整性、运行时切换、用户原文保护、执行器名称、概要与边界、附件错误和真实 Markdown 编辑器视图。
- `pnpm build:prod`：通过，4011 个模块，34.82s。沿用既有登录弹窗 `:deep` 和大 chunk 提示。
- `mvn -o -pl livebook-admin -am -DskipTests package`：通过，02:32；随后 `docker build -f .ai-tmp/Dockerfile.verify -t livebook-i18n-264/server:6.0.0 livebook-backend/livebook-admin` 重建独立验证镜像。后端源码无本次修改，打包用于确保运行已交付接口。
- `E2E_BASE_URL=http://127.0.0.1:8194 E2E_REDIS_CONTAINER=livebook-i18n-264-verify-redis-1 E2E_REDIS_DB=12 E2E_FRONT_I18N_FIXTURE=<隔离前台fixture> E2E_READER_FIXTURE=<隔离PDF fixture> pnpm test:e2e --trace off`：Chromium 27 项通过，0 跳过，1.1m。Redis 密码由执行进程读取，未写入命令参数。
- 真实登录后逐页切换，语言刷新持久化；昵称、笔记标题、笔记正文、导图节点原文保留。编辑器实际斜杠菜单、空图片上传视图和代码块复制文案中英切换通过，正文撤销与重做保留。
- 阅读器正常 PDF、批注空态、未上传说明、取流失败说明即时切换；后台创建书籍并补传 PDF 后，前台重新加载恢复阅读。
- 320、390、900、1024px 下六个前台页面文档宽度均等于视口宽度；1440px 桌面截图与手机、平板截图已检查。
- `git diff --check`、UTF-8 无 BOM / LF、乱码与秘密扫描、Markdown 引用和标题层级检查通过。扫描前台显式翻译调用，无目录缺项。
- 补充 `pnpm exec vue-tsc --noEmit`：仍返回既有 50 项错误；与基点 `146fbe3` 的独立源码副本逐条比较文件、错误码及错误内容，新增 0 项。该检查未宣称全绿，现有类型问题不属于本次多语言改动。

### 真实 HTTP 记录

前缀为 `http://127.0.0.1:8194/prod-api`，下表保留本轮独立验证样书 ID；不含认证信息。

| URL | HTTP | 关键字段 / 结果 |
|---|---|---|
| `/livebook/front/book/2128694242816557320/pdf/availability` | 200 | `code=200`、`data=true` |
| `/livebook/front/book/2128694242816557321/pdf/availability` | 200 | `code=200`、`data=false` |
| `/livebook/front/book/2128694242816557322/pdf/availability` | 200 | `code=200`、`data=true` |
| `/livebook/front/book/2128694242816557320/pdf` | 200 | `application/pdf`，文件以 `%PDF` 开头，真实 canvas 渲染 |
| `/livebook/front/book/2128694242816557322/pdf` | 404 | 对象不存在，阅读器显示可重试提示 |

本次初始验收暴露并修复：编辑器子视图保留初始化语言、下载错误漏翻译、执行器名称及导图默认装饰文案不随切换更新；新增失败回归后完成复验。最初 PDF 故障由旧镜像导致，重建后全部场景复验通过。截图与脱敏命令结果保存在主工作区 `.ai-out/i18n-264/`。


## 未验证

无本次范围内未验证验收项。

## 阻塞

无。

## 合并前复核

- 在最新主线基点 `de55984` 的本 Issue 隔离工作区重新执行 `pnpm test`：43 个文件、437 项通过，57.67s。
- `pnpm --dir plus-ui lint`、`git diff --check`、全仓受控文本乱码扫描重新通过；12 个新增文件经 `file -b` 确认为 UTF-8。
- `python .ai-tmp/finalize_checks.py`：54 个改动/新增文件的 UTF-8 无 BOM、LF、乱码、秘密值、Markdown 相对链接、标题层级与表格列数检查通过。
- `node .ai-tmp/check-catalog.mjs`（`plus-ui` 目录）：60 个文件、1170 处显式调用，语言目录缺项为 0。

## 回滚

撤销本 PR 的 squash 提交并重新构建前端，无数据库、后端代码或依赖变更。验证镜像只用于独立环境。
