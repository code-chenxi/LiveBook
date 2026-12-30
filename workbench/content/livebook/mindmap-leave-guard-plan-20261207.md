# 思维导图离开保护实施计划（2026-12-07）

> 执行方式：superpowers:executing-plans。用户已批准接续既有优化，按失败测试、最小实现、验证顺序执行。按最新授权，实际验证及独立评审无 P1/P2 后自行 Squash 合并、归档和清理。

**目标：** Issue #368 在路由离开、同组件切书、关闭页面时保护未保存、正在保存的导图，以及尚未 Enter/blur 提交的节点改名草稿。

**架构：** 路由守卫只作确认，不清除 dirty；导航确认完成后才切换 bookId 和重置编辑器。beforeunload 请求浏览器原生提示，pagehide 只尽力提交保存，不弹窗。

**技术栈：** Vue 3、Vue Router、Vitest、happy-dom、Vue Test Utils。

**规格来源：** 本次已批准任务与仓库 AGENTS.md、docs/shared/agent-playbook.md。

## 约束与关注点

- 只在 #368 已有 worktree 开发；已整合合入 main 的 #364/#365/#366/#367，不提前打包 #369 功能。
- 取消导航或后续守卫拒绝导航时必须保留文档、dirty 与当前书籍。
- 切书下拉框不能提前修改保存目标；相同组件 query 更新须走保护。
- 文档/布局 dirty、saving 或未提交改名草稿变更时请求确认；未改动、恢复原文与 Escape 取消后不误报。
- 改名草稿只用于离开保护，不写入文档 dirty、不启动自动保存；IME 合成期间的 input 也须立即上报。
- 页面卸载清理事件；pagehide 不调用确认框，放弃离开后不在卸载阶段再次写入。

## 实施任务

- [x] 在 livebook-ui/src/views/livebook/library/__tests__/mindmapLeave.spec.ts 使用真实 memory router 复现离开、取消、同组件 query 与浏览器生命周期事件，先运行确认失败。
- [x] 修改 livebook-ui/src/views/livebook/library/mindmap.vue：路由离开/更新守卫、受控选书、导航完成后更新文档、生命周期保存与清理。
- [x] 回归后续守卫取消、保存进行中、保存完成不提示、事件移除与 pagehide 保存失败。
- [x] 执行针对单测、全套单测、lint、类型检查、生产构建与生产浏览器验证，逐项记录结果。

- [x] 修复节点本地草稿未进入守卫的问题，补组件 3 项、页面 4 项 RED/GREEN 回归，以及生产浏览器 3 项 E2E。
- [x] 真实后端生产包补验聚焦草稿与 IME 取消刷新、无改动/恢复原文/Escape，重新执行保存生命周期与 #364 布局联动。

## 验证记录

### 已验证

- 沿用独立评审已真实确认的 P2 before：干净文档双击输入且未 Enter/blur 时，原 `beforeunload` 未识别草稿而实际刷新丢失输入。证据为 worktree `.ai-out/368-inline-draft-before.json`；未重复 before 实测。
- 节点组件新增 `rename-draft-change` 事件，以同步监听上报实际草稿差异；IME 的 input 同样更新草稿。页面按当前 editingId 接收，只用于路由与 beforeunload，取消/提交/卸载及切书后清理，原文恢复不再拦截。
- 新增组件 3 项、页面 4 项在基线准确 RED（7 failed / 23 passed）；最小修复后两组 GREEN 30/30。日志 `.ai-out/368-inline-unit-{red,green}.log`。
- `pnpm install --offline --frozen-lockfile`、`pnpm lint`、`pnpm exec vue-tsc --noEmit`、`pnpm build:prod`：均 exit 0；lint 0 warnings/0 errors。安装保留现有 vue-demi 构建脚本忽略提示，未更改依赖或构建许可。
- `pnpm test --maxWorkers=1`：50 文件、554/554 通过，exit 0（119.28s）。完整本轮日志 `.ai-out/368-inline-{install,lint,types,units,build}-final.log`，汇总 `368-inline-full-validation.json`。
- 当前基线 main `d2ddbfc5f1debb922cc9b60b7553eff2ef3a872b`，已包含 #364/#365/#366/#367；本 Issue 不修改后端、服务配置或共享库。
- `E2E_BASE_URL=http://127.0.0.1:5368 pnpm test:e2e front-mindmap-leave.spec.ts --timeout=90000`：生产 dist Chromium 7/7 通过（36.6s）。原 4 项导航/空态/503 文档与布局失败仍通过；新增聚焦草稿取消刷新、IME 保护与恢复原文、Escape/无改动无提示。日志 `.ai-out/368-inline-e2e-final.log`。
- `node ../.ai-tmp/inline-refresh-after.mjs`：5/5 真实后端生产包验收通过。焦点未离开、未 Enter/blur，直接 page.reload 均弹原生 beforeunload；dismiss 后输入与焦点保留，IME 使用 CDP Input.imeSetComposition 产生真实合成事件，刷新前尚无 compositionend。无改动、恢复原文、Escape 均刷新成功且不提示；五项均无 PUT，GET 读回 revision 7→7、文档不变。证据 `.ai-out/368-inline-draft-after.json` 与 `368-inline-after-*.png`。headless Ctrl+R 未导航不计失败，未继续测试原生窗口。
- `node ../.ai-tmp/real-browser-final.mjs`：真实保存与生命周期再次 PASS。PUT 200 后 GET 读回 revision 7→8；延迟真实 PUT 响应时取消导航仍保存 B，确认切书不补发放弃 B，新书按自身 revision 3→4 保存。布局首次注入 503 后，pagehide 真实 PUT 200 与 GET 读回通过，无未处理页面错误。证据 `.ai-out/368-real-browser-final.json`、`368-inline-real-lifecycle.log`。
- 真实后端 `http://127.0.0.1:18363`：`livebook/server:verify-367`，image `sha256:e6aa532a865d1f4ad3a45ca7802efe7517603ecd71678883e42d870e139282bf`，jar SHA256 `922093d935d6bdef45766dd237b115d5ec7d2b9d01d096b567f0e829e86098ee`。隔离库 `livebook_verify_363`、Redis DB10、私有 MinIO `ruoyi/m19-verify`；只操作 #368 fixture 用户的两本书，保持 #363 后端/helpers 供 #369 继续使用。
- 提交前执行严格 UTF-8/无 BOM/LF/乱码扫描、`git diff --check`、文档相对链接、标题层级与表格列数检查；结果保存 `.ai-out/368-inline-source-checks.json`。最终代码 HEAD、被测源码/生产包哈希与独立评审精确对应关系留在最终证据清单及 PR #379。

### 未验证

- 无本 Issue 功能未验证项。外部审查门禁与最终精确 head 的结论以 PR #379 的独立评审记录为准。

### 阻塞

- 无代码、构建、运行环境阻塞；合并必须在独立评审无 P1/P2、最终通过评论明确“无未验证项”后执行。

### 回滚与评审

- 回滚：撤销本 Issue 对应 Squash 提交；不涉及数据库、接口契约、依赖或环境变量。
- 独立代码审查、主协调目视核对和本会话测试分别留痕，不将自检冒充独立审查；合并使用独立审查的精确 head。
