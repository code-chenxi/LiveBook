# 边界与概要范围跟随设计及验证记录（2026-12-07）

关联 Issue #365，交付 PR #376。范围跟随与历史恢复已实现；本次接续完成生产浏览器和真实 API 验证，合并由主协调负责。

## 目标与约束

按现有设计直接修复结构编辑后的范围跟随，不调整文档 schema、交互或装饰样式。修改指定 worktree 的 document.ts、history.ts、相关单元测试、范围 e2e 和本文。真实验证复用端口 18363 的独立后端，前端生产预览 18365；测试只写独立库 livebook_verify_363，Redis DB10、MinIO 私有桶 ruoyi 的 m19-verify/ 前缀保持隔离。继续更新既有 PR #376，不自行合并。

现有范围模型见 [思维导图编辑器设计](mindmap-editor-design-20261201.md)第 3.2 节。其第 6.2 节“重排后不跟随”的历史限制由本 Issue 的范围规则取代；pruneDocument 继续兜底清理非法装饰。

## 根因与范围规则

原实现仅重排兄弟节点 sort，边界和概要仍引用旧 startSort/endSort。删除后执行 pruneDocument 会误删仍有成员的范围。历史命令只恢复消失的装饰，未保存已裁剪或扩展的范围。

- 编辑前按父节点原有子节点顺序识别区间成员 ID，编辑后映射到同一父节点的新索引。
- 取仍存活成员的最小连续包络，保留原 ID、parentId、文本、样式和装饰数组顺序；没有存活成员时才删除。
- 插入到区间前整体右移；插入到区间内部扩大区间；插入到区间后不变。
- 删除区间前节点整体左移；删除首、中、尾成员裁剪；删除区间外尾部节点不变。
- 同父移动按原成员的新位置取连续包络，因此可能包含移动后位于成员之间的其他节点。
- 跨父移动分别更新源父级和目标父级；装饰留在原父级，移动子树内部的装饰保持原样。
- 根节点列表没有对应 parentId 范围；子节点移到根列表时只更新原父级范围。精确索引移动与批量增删沿用相同规则。
- 不修复原本非法的区间；继续交给 pruneDocument 兜底。

## 文件与实施步骤

- document.ts：统一成员映射与连续区间裁剪，接入单节点插入、删除、移动及对应批量/精确索引入口。
- history.ts：保存受影响装饰的局部副本，撤销恢复原范围与数组次序；保留现有子树、排序和位置逆操作。
- __tests__/decorationRanges.spec.ts：真实文档操作和真实命令栈，无 Mock，断言手工核对的范围及成员。
- __tests__/history.spec.ts：把“删尾导致整段概要消失”的旧预期改为保留剩余区间。
- livebook-ui/e2e/smoke/front-mindmap-ranges.spec.ts：使用专用账号、书籍和真实后端，验证鼠标/键盘交互、界面导出与服务端回读；缺少显式隔离 fixture 时跳过，认证 trace 在文件级禁用。

- [x] 先添加回归用例并运行，确认因范围未跟随而失败。
- [x] 实现范围映射与历史恢复，运行针对性回归。
- [x] 运行编辑器测试、lint、完整测试及生产构建的可行项。
- [x] 核对 UTF-8 无 BOM、LF、文档引用及 diff，并记录未验证项。

## 验证记录

以下 pnpm 命令均在本 Issue worktree 的 livebook-ui/ 内实际执行。证据只保留在忽略目录 .ai-out/，不提交原始日志。

### 已验证

1. 依赖安装：`pnpm install --frozen-lockfile`，退出码 0，pnpm 10.34.5，复用 605 个依赖包，锁文件无需变更。pnpm 提示忽略 vue-demi 安装脚本，未额外放行。
2. 实现前失败回归：

   `pnpm test src/views/livebook/library/mindmap-editor/__tests__/decorationRanges.spec.ts src/views/livebook/library/mindmap-editor/__tests__/history.spec.ts --reporter=json --outputFile=../.ai-out/365-red-tests.json`

   退出码 1；65 项中 39 项失败、26 项通过。新增范围测试失败 38 项，更新后的旧概要测试失败 1 项。实际断言错误为 startSort/endSort 未跟随，或剩余概要被误删；不是测试加载或环境失败。随后才修改生产代码。
3. 修复后针对性回归：

   `pnpm test src/views/livebook/library/mindmap-editor/__tests__/decorationRanges.spec.ts src/views/livebook/library/mindmap-editor/__tests__/history.spec.ts src/views/livebook/library/mindmap-editor/__tests__/document.spec.ts --reporter=json --outputFile=../.ai-out/365-green-tests.json`

   退出码 0；3 个文件、85 项全部通过，其中新增范围回归 51 项、既有 document 20 项、history 14 项。覆盖删除区间前/首/中/尾/后、剩余单成员及空区间、插入前/内部/后、同父排序、跨父两侧跟随、浮动根、子树装饰、精确索引、批量增删、prune 兜底及两轮 undo/redo 和多步历史栈。
4. 全量单元测试：`pnpm test --reporter=json --outputFile=../.ai-out/365-all-tests.json`，退出码 0；47 个文件、506 项全部通过，0 跳过，包含 25 个 mindmap-editor 测试文件。
5. lint：`pnpm lint`，退出码 0；日志 .ai-out/365-lint.log。
6. 静态核对：`git diff --check` 通过；对全部 5 个变更文件运行 playbook 第 2 节的乱码表达式扫描，无匹配；Git Bash `file -b` 确认两个新增文件均为 UTF-8。Node 严格 UTF-8 解码同时核对全部变更文件无 BOM、无 CR 换行，Markdown 标题无跨级、相对引用存在、无失配表格。`git check-ignore -v` 确认 .ai-out/ 与 .ai-tmp/ 仍被忽略。
7. 范围含义核对：现有 decorations.ts 用 children.slice(startSort, endSort + 1) 取成员，本次映射沿用相同索引语义。原边界、概要 ID、文本、样式和装饰顺序均由完整文档往返断言校验。

8. 生产构建复验：#370 / PR #373 已合入基线 42c3935，本分支执行 pnpm build:prod 成功，4045 个模块、58.61 秒，日志 .ai-out/365-build-main.log。随后本地 git rebase origin/main 集成 #363 / PR #372 的 1bec2d5；git diff 42c3935..1bec2d5 -- livebook-ui 为空，rebase 前后前端实现也无差异，因此沿用该生产包，不重复前端全量。
9. 本次交付复验：相同三文件定向命令再次执行，85/85 通过、0 跳过，证据 .ai-out/365-green-delivery.json；pnpm lint 再次退出码 0，日志 .ai-out/365-lint-delivery.log。
10. 真实环境：预览 http://127.0.0.1:18365 托管本 worktree 的 livebook-ui/dist；/prod-api 只反代到 http://127.0.0.1:18363。运行镜像 livebook/server:verify-363，app.jar SHA256 为 bb0ff82bc4706025b801a115c3412dadc319c5fbe8e0c5f51a40936447aa11b0。核对容器标签、镜像 ID、容器内 jar 字节、数据源 URL、库所有权标记、current_database() 和 Redis PING，确认独立库 livebook_verify_363 / DB10 / m19-verify。账号由真实 /auth/code + Redis DB10 验证码注册登录；专用书籍仅在独立库准备，不写共享库。脱敏证据 .ai-out/365-environment.json。
11. 真实 Chromium 端到端：显式设置 E2E_BASE_URL=http://127.0.0.1:18365 与 E2E_MINDMAP_RANGE_FIXTURE 指向本 worktree 的 .ai-tmp/365-browser-fixture.json 后执行：

    pnpm test:e2e e2e/smoke/front-mindmap-ranges.spec.ts --output=../.ai-out/365-e2e-verified --reporter=list --trace=off

    六项全部通过、0 跳过：删除前置节点及成员，裁剪到单成员/空范围，两轮撤销重做；区间前和内部插入；大纲同父排序与包络间隙；真实鼠标跨父拖拽与撤销重做；空子列表的概要创建提示和撤销恢复；真实服务端并发版本导致 HTTP 409，保留本地范围、服务端不变并重新加载恢复。前五项分别点击保存并 GET 回读整篇文档，与界面导出 JSON 完全一致；第六项记录 URL、PUT、409 与拒绝后服务端文档未变。日志 .ai-out/365-e2e-verified.log，八张截图及脱敏冲突记录在 .ai-out/365-e2e-verified/。
12. 浏览器定位说明：首轮需改正大纲按钮的 title 定位和消息提示的 warning 唯一定位，最终重跑通过。既有边界与普通节点同层，直接点击成员可能命中边界；本次按 Vue Flow 支持的 Space 原生选择后抬高成员，再执行真实鼠标点击/拖拽。测试不注入业务状态、不改 CSS、不 Mock 后端；此项既有层叠行为见风险说明。六份早期失败 trace.zip 已删除，当前 e2e 显式 trace=off；不留存认证请求头或令牌快照。
13. 主协调独立审查已核对完整 document.ts / history.ts 差异：原 ID 映射、连续包络、空范围删除、跨父源/目标、所有单/批入口、撤销时范围/顺序/样式副本，未发现 P1/P2。接续会话复查新增 e2e、截图、HTTP 回读、编码和文档记录后，将结论追加到 PR 评论。

### 未验证

无本 Issue 范围内未验证项。

### 阻塞

原首页双根模板构建阻塞已由 #370 / PR #373 解除，本分支生产构建已复验通过。当前无 #365 交付阻塞；不自行合并。

## 风险与回滚

文档 schema 仅支持连续区间；成员重排后产生间隙时，包络内其他节点也属于装饰，无法表达离散集合。撤销必须恢复编辑前装饰，不能只对扩大后的包络做反向映射。撤销此 Issue 的文件差异即可回滚，无数据库或配置迁移。

浏览器发现的既有边界图层命中行为不属于范围映射改动：本 PR 未修改 decorations.ts、MindmapBoundaryNode.vue 或 Vue Flow 层叠配置。成员可通过 Space 选择后点击/拖拽，也可在大纲操作；这条输入路径已完成实测。普通鼠标命中体验可另立 Issue 跟进，不能把本次范围验收表述为已修复该体验。
