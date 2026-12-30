# Issue #364 导图编辑与查看布局同步

状态：补丁已在指定 worktree rebase 到 main `4282049`，保留 #365 / PR #376 与 #366 / PR #374，完整前端单测 48 文件 / 523 项通过，Draft PR #380 待协调者合并；本会话不合并、不清理工作区。本文记录 2026-12-07 的实际结果，不代表功能已经合入 main。

## 设计与实施

- 退出按“flush 文档 → 检查文档 dirty / 保存中 / 冲突 → 保存查看布局 → 更新本地查看状态 → 清理编辑器”执行。任一步失败保留编辑器。
- 查看布局采用文档当前 structure：补全未折叠树的自动坐标，再覆盖当前可见坐标；保留当前结构中折叠子树的手动坐标，不混入其他结构或装饰节点。
- 查看拖拽只记录实际变更节点；单节点折叠只覆盖该节点，展开 / 折叠全部同步整个集合。进入编辑合成单条可撤销命令，过滤失效节点、非法坐标与无变化操作，保留其他结构与未触及节点。
- 文档 dirty 与布局 dirty 分开。文档成功、布局失败仍显示“待保存”；退出和“保存”按钮均可重试布局，“保存”成功后继续编辑，不重复提交已保存的文档。
- 编辑器 reset 同时清理布局 dirty，确认切书不会将旧书失败状态带入新书；取消切书保留原书与编辑态。两个手动重载入口在布局 dirty 时确认放弃，取消时不发请求，重载成功后才清理该状态。历史恢复、导入等文档替换复用重载清理路径。
- 切换和保存防重复点击；请求等待期间的新编辑仍被保留。已有自动保存未结束时维持编辑，完成后可再次退出；未修改自动保存、flush 或版本冲突实现。

## 变更文件

- 交付进度：`docs/livebook/progress-report-20261201.md`，仅追加 #364 已验证待合并状态，不提前计为已交付。

- 页面：`livebook-ui/src/views/livebook/library/mindmap.vue`。
- 批量同步命令：`livebook-ui/src/views/livebook/library/mindmap-editor/useMindmapEditor.ts`，新增 Point 类型引用、applyViewLayout 和返回接口。
- 页面回归：`livebook-ui/src/views/livebook/library/__tests__/mindmapLayoutSync.spec.ts`（15 项）。
- 命令回归：`livebook-ui/src/views/livebook/library/mindmap-editor/__tests__/useMindmapEditor.spec.ts`（新增 2 项）。
- 浏览器回归：`livebook-ui/e2e/smoke/front-mindmap-layout-sync.spec.ts`（3 项：真实主路径与两项故障注入）。

## 实际验证

以下 pnpm 命令在 livebook-ui 目录运行；日志和截图均在本 worktree 的 .ai-out/，不入库。

### 已验证

- `pnpm install --frozen-lockfile`：exit 0，锁文件未变；pnpm 提示忽略 vue-demi 构建脚本，未另行批准。
- `pnpm test --maxWorkers=1`：最终完整 48/48 文件、523/523 测试通过，exit 0，144.94s；与仓库发现的 48 个 spec 一致，无失败、错误或跳过。日志 `.ai-out/364-fulltest-single-worker.log` 明确记录 `EXIT_CODE: 0`。
- 旧 `.ai-out/364-fulltest.log` 的双 worker 运行因 OOM / worker 错误中断，只得到 46 文件 / 491 项和 2 errors，结论为失败，现已被上述完整单 worker 结果替代（superseded）。单独 23 项补跑不作为全量通过依据；早前 47 文件 / 472 项属于旧基线历史结果，不是最终结果。
- `pnpm lint`、`pnpm exec vue-tsc --noEmit --pretty false`、`pnpm build:prod`：最终均 exit 0。#370 的旧构建阻塞已由基线修复，本 Issue 无需修改首页组件。
- 状态边界先写回归再修复：`pnpm test src/views/livebook/library/__tests__/mindmapLayoutSync.spec.ts --maxWorkers=2` 最初 4 失败 / 10 通过，复现切书残留 dirty、两个重载入口不确认放弃、“保存”不重试布局；修复后 14/14 通过。取消切书用例同时确认编辑态保持。独立复审另发现文档保存等待期间的新编辑可能提前写入布局，补 deferred 回归先复现 1 失败 / 14 通过；在共享布局请求入口增加文档 dirty / 保存中 / 冲突守卫后，15/15 通过。
- 生产预览 `http://127.0.0.1:18364` 托管最终 dist，固定将 /prod-api 代理到 Aquinas 管理的 `http://127.0.0.1:18363`。设置 E2E_BASE_URL、E2E_MINDMAP_LAYOUT_FIXTURE（忽略目录中的真实登录夹具路径）及 E2E_MINDMAP_LAYOUT_HTTP_OUTPUT（脱敏 HTTP 输出路径）后，执行 `pnpm test:e2e front-mindmap-layout-sync.spec.ts`：最终 3 passed（19.3s）。
- 成功主路径没有接口替身：真实验证码取自 Redis10，真实注册/登录，创建独立库公共测试书、两层章节与导图；验证文档保存先于布局保存、当前结构坐标与折叠、刷新持久化、查看拖拽/展开回到编辑、再次退出并刷新。HTTP / 业务码均 200，文档 revision 从 2 增至 3，最终文档坐标与查看布局一致。
- 两项异常态仅 mock 文档 / 布局保存故障，验证失败保留编辑与 dirty、恢复后重试；布局异常还验证点击“保存”只重试布局并继续编辑。
- 浏览器截图已目视检查：刷新后的折叠态、拖拽展开后的查看态以及两个保存失败态。为避免异步页面初始化造成误判，主路径等待编辑按钮和预期坐标；截图前适配画布并断言章节进入视口。
- 真实写入限定 `livebook_verify_363` / Redis10 / 私有 MinIO 前缀 `m19-verify/`；本 Issue 未上传资产。验收前后均校验独立库归属标记、容器目标库/Redis、镜像和 jar SHA-256 `37507e18ce6d3f016530d8c4cceaeb4a7421c15e202e9f9601de186435490cc0`，未写共享库。该轮使用 #366 独立镜像 `livebook/server:verify-366`；#364 已释放 18363，目前无浏览器或在途请求，本轮不再调用后端。
- `git diff --check`、受控文本乱码扫描、UTF-8 无 BOM / LF、文档引用路径与标题层级检查：最终通过，见 .ai-out/364-closeout-encoding.log 与 .ai-out/364-closeout-checks.json。

### 未验证

- 全仓其它页面的整套 `pnpm test:e2e` 未执行；本次按授权运行本 Issue 的三项既有 E2E，不将结果扩展为全站端到端通过。需要全站结论时须为其它 smoke 准备相应隔离数据与身份后运行。
- #368 离开保护和 #369 刷新保护未在本分支集成，不预写其未合入接口。集成时需将文档 dirty 与布局 dirty 一起纳入确认，保留本补丁 reset / 成功重载清理与布局重试语义，并重跑对应回归。

### 阻塞

- 无构建、功能验收或独立复审阻塞。独立 CLI 首轮受本地文件工具 runtime 故障影响，改为提供实际完整 diff 与编号源码快照进行静态审查；发现的唯一 P2 已经 RED / GREEN 修复，独立复审结论为“通过，未发现阻塞项”。静态审查没有代替本会话实际执行的测试。按本轮交付授权仍保持 Draft，不自行合并。

## 证据与审查

- 安装、最终全量、lint、类型、构建：`.ai-out/364-install.log`、`.ai-out/364-fulltest-single-worker.log`、`.ai-out/364-lint.log`、`.ai-out/364-types.log`、`.ai-out/364-build.log`。旧 `.ai-out/364-fulltest.log` 仅保留失败证据（superseded），不能引用为通过。
- 状态回归 RED / GREEN：`.ai-out/364-review-red.log`、`.ai-out/364-review-green.log`。
- 生产浏览器与 API：`.ai-out/364-e2e-prod.log`、`.ai-out/364-real-http.json`、`.ai-out/364-fixture-evidence.json`、`.ai-out/364-backend-after.json`、`.ai-out/e2e/`。
- 独立审查：`.ai-out/364-independent-review-p2.md`、`.ai-out/364-independent-review-final.md`；竞态 RED / GREEN：`.ai-out/364-review-race-red.log`、`.ai-out/364-review-race-green.log`。首轮工具失败记录另存 `.ai-out/364-independent-review-runtime-blocked.md`；PR 以“评审结论”评论追加自检、修复与最终独立通过结论。

## 集成与风险

- `git rebase 4282049a84af36841ff39639b019d90e11cc966f` 成功，无冲突；#365、#366 的实现和进度条目均保留。main `4282049` 与 `d670ac7` 的前端 tree 都为 `35d3443eb03f2a814f337b53d55e039cf30f056c`；本分支 rebase 前 `576b7a7` 与 rebase 后的完整前端 tree 均为 `696a714797574d28816bb823798f18c5179b41cc`。单测、lint、类型、生产构建和三项生产 E2E 的源码身份不变，复用已有实测证据，不重做功能。
- `git diff --exit-code 7d3d5c1 HEAD -- livebook-ui/e2e/smoke/front-mindmap-layout-sync.spec.ts livebook-ui/src/views/livebook/library/__tests__/mindmapLayoutSync.spec.ts livebook-ui/src/views/livebook/library/mindmap-editor/__tests__/useMindmapEditor.spec.ts livebook-ui/src/views/livebook/library/mindmap-editor/useMindmapEditor.ts livebook-ui/src/views/livebook/library/mindmap.vue` 为 exit 0，独立静态复审对应内容不变；核对记录见 `.ai-out/364-integration.json`。

- 文档与查看布局仍是两个请求，不具备跨请求事务原子性；布局失败时文档可能已保存，页面保留编辑，允许重试。等待期间的新编辑、重复点击、已有自动保存和显式放弃路径已覆盖。
- 保留其他导图优化；本分支不修改后端、SQL、环境模板或其它 Issue 的实现。回滚仅撤销本 PR 的前端与文档改动，不涉及数据库迁移。
