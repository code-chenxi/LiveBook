# 后台首页统计修复被回退事件交接

- 记录时间：2026-11-30
- 基线：`main` @ `1be74e2`
- 涉及 Issue / PR：#159 / #160（首页修复，已合入后被覆盖）、#57 / #161（批注版 PDF，覆盖方）
- 状态：**待修复**。线上（本地容器环境）后台首页统计全部显示 0、表格为空。

## 1. 事件摘要

1. #159 / PR #160 修复了后台首页 `plus-ui/src/views/index.vue` 的统计口径与阅读状态显示，已 Squash 合入 `main`（`8ecb46c`），验证齐全（见第 4 节）。
2. 同日 PR #161（`57-feat-批注版PDF-20261130` 分支）合入。该分支切自 `5ddd97a`，**早于** #159 的合并，其提交中携带了 `index.vue` 与 `plus-ui/src/api/livebook/book.ts` 的旧版本，Squash 合并时把 #159 的修复整体覆盖。
3. 当前 `main`（`1be74e2`）上首页是 #115 时代的旧代码；且旧代码本身有 bug，线上首页四张卡全显示 0、表格为空（不是部署问题，是代码问题）。

## 2. 回退的具体内容

`git show 1be74e2 -- plus-ui/src/views/index.vue` 可见 #161 对首页做了以下逆向改动（即恢复成了旧版）：

| 项 | #159 修复后（被覆盖） | #161 合并后（当前 main） |
|---|---|---|
| 第三张统计卡 | 学习单元数（`livebook:cell:list` 读 total） | 章节数（硬编码 0） |
| 笔记数 | `pageSize=1` 读 `/livebook/note/list` total | 硬编码 0 |
| 已读书籍 | `readStatus=2` 读后端 total | 首页前 10 条里数 `readStatus==='1'`（把在读当已读） |
| 最近入库状态列 | 按 `0 未读 / 1 在读 / 2 已读` 着色 | `'1'` 显示为已读 |
| 取数方式 | 各卡 `pageSize=1` 读 `total` | 用列表 `rows` 长度与字段，且读的是响应包装层 `{code,data,msg}` 上的 `rows`（取不到，恒为空） |
| 无权限/失败降级 | 卡片显示「—」，`Promise.allSettled` | 无 |
| 类型与封装 | `@/api/livebook/admin` 的 `BookVO`/`listBook`/`listNote`/`listCell` | `@/api/livebook/book` 的 `LivebookBookVO`（`vue-tsc` 报错的那版） |
| `plus-ui/src/api/livebook/book.ts` | 已删除（无引用） | 被 #161 重新加回（54 行） |

旧代码线上表现全 0 的原因：request 拦截器返回的是 R 包装 `{code, data: {rows, total}, msg}`，旧代码直接读 `(res as any)?.rows`，恒为 `undefined`，于是 `bookCount=0`、`rows=[]`。这一点在 #159 修复前的版本上就存在，只是当时没人发现。

## 3. 当前线上状态（2026-11-30 验证）

本地容器环境已按 `env/deploy.sh` 全量重新部署（后端镜像 15:21 重建，前端 dist 15:22 重建）：

- 部署流程本身全部通过：Maven 39 模块 BUILD SUCCESS、镜像重建、app 45s 就绪、前端构建成功、登录冒烟 PASS、健康检查 200。
- 真实浏览器（Playwright）登录后台 `/index`：`/livebook/book/list` 返回 200，但四张卡显示 `0/0/0/0`，表格 0 行——与第 2 节分析的代码 bug 一致。
- 后端功能不受影响：`/livebook/book/list` 等接口返回正常（`total=10`），#161 的批注版 PDF 接口 `/livebook/annotation-pdf` 也在线。
- 截图：`.ai-out/deploy-index.png`、`.ai-out/deploy-index2.png`（全部显示 0 的现状）。

## 4. #159 已验证的正确行为（恢复后的验收基准）

恢复后应满足（数据以当时库内为准，下表为 2026-11-30 实测）：

| 卡片 | 页面显示 | 接口 | psql |
|---|---|---|---|
| 书籍数 | 10 | `/livebook/book/list` total=10 | 10 |
| 已读书籍 | 1 | `readStatus=2` total=1 | 1 |
| 笔记数 | 0 | `/livebook/note/list` total=0 | 0 |
| 学习单元 | 31 | `/livebook/cell/list` total=31 | 31 |

「最近入库」状态标签：`在读,在读,已读,在读,在读,在读,在读,未读,未读,未读`，与 `read_status` 原始值一致。拦截 note/cell 列表请求时对应卡片显示「—」。#159 修复版本的完整代码可从 `git show 8ecb46c:plus-ui/src/views/index.vue` 取出。

## 5. 恢复方案

按 `AGENTS.md` 流程新开 Issue（建议标题：`fix: 恢复被 #161 回退的后台首页统计修复`），分支基于最新 `main`，内容：

1. 用 `8ecb46c` 版本的 `plus-ui/src/views/index.vue` 覆盖当前文件（`git show 8ecb46c:plus-ui/src/views/index.vue`），注意保留 #161 之后如有对首页的其他改动（当前没有，可整文件覆盖）。
2. 再次删除 `plus-ui/src/api/livebook/book.ts`（确认无引用后 `git rm`）。
3. 验证：`pnpm lint && pnpm test && pnpm build:prod`；`vue-tsc` 首页 0 错误；真实浏览器核对第 4 节的表。

不要直接 `git revert 1be74e2`：#161 的批注版 PDF 功能是好的，revert 会把好功能也回掉。

## 6. 流程教训

- **分支必须基于最新 main**：#161 分支切自 `5ddd97a`，与 #159 并行，合并时无声覆盖。`AGENTS.md` 3.1 已要求 base = 最新 main，执行时漏了 rebase。
- **合并前检查 `git log --oneline origin/main..HEAD` 的 base**：若 base 落后，先 rebase 再合。
- **Squash 合并必须显式传 `commit_message`**：#159 合并时传了空串，导致合并提交丢失分点正文（已在 PR #160 留偏差说明）。`env/deploy.sh` 与后续合并都要注意。
- **部署后必须开一次真实浏览器**：本次正是部署后浏览器核对才发现线上是旧代码，单看部署脚本全绿会漏掉。
