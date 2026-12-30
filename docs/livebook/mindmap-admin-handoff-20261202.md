# 思维导图编辑器与后台管理能力交接

- 日期：2026-12-02
- 交接时 `main`：`84fcc1e`
- 适用代码：`livebook-ui/src/views/livebook/`、`livebook-ui/src/api/livebook/`、`livebook-server-java/livebook-modules/livebook-core`、`sql/livebook_schema.sql`、`sql/livebook_migration.sql`

## 1. 本轮范围

从“思维导图 P4–P7 剩余能力”一路推进到后台管理能力补齐，共四条主线：

1. 思维导图编辑器补齐：P4 直接操作、P5 富内容与同步、P6 结构与导出、P7 打磨与规模化。
2. 导出装饰补齐：关联线、边界、概要与画布同源绘制。
3. 后台菜单重构：四类父菜单归类、博客体系菜单移除。
4. 后台管理能力：导图文档、系统参数、资源、执行记录、学习统计、备份记录。

仓库同期还合入了 OCR/嵌入服务移除、工作流模块移除、SnailJob 定时任务移除等并行改动，交接时以 `docs/shared/technical-baseline.md` 为准。

## 2. 交付清单

| 主题 | Issue | PR | 合并提交 | 内容 |
|---|---|---|---|---|
| P4 多选/剪贴板/格式刷 | #200 | #214 | `294a40e` | 多选、复制/粘贴/剪切、格式刷 |
| P4 右键菜单/参考线 | #219 | #227 | `e1aeeea` | 节点与画布右键菜单、拖拽对齐参考线与吸附 |
| P5 富内容 | #197 | #205 | `4e90f8c` | 备注、图标、标签、超链接、图片 |
| P5 关联线/边界/概要 | #207 | #220 | `b5a2ab8` | 三类装饰的文档、画布与命令 |
| P5 阅读数据同步 | #222 | #224 | `adf4480` | 差异预览与手动同步，不覆盖用户编辑 |
| P6 结构布局 | #199 | #210 | `a37774a` | 组织图、时间轴、放射图、鱼骨图 |
| P6 导出对齐 | #211 | #218 | `1e8fb51` | SVG/PNG 同源主题样式、PNG 倍率与透明背景 |
| P6 JSON 导入导出 | #221 | #223 | `7fb80b9` | 整篇文档导入导出与校验 |
| P6 导出装饰 | #231 | #232 | `9cf4b31` | 导出绘制关联线、边界、概要 |
| P7 命令撤销 | #198 | #206 | `8f60463` | 快照撤销改为命令逆操作 |
| P7 大纲/演示 | #208 | #216 | `8732393` | 大纲模式、演示模式 |
| P7 历史版本 | #217 | #225 | `4adbe62` | 版本表、接口、恢复与前端抽屉 |
| P7 性能 | #226 | #228 | `1d12177` | 默认折叠、视口裁剪、O(n²) 消除 |
| P7 自定义主题 | #229 | #230 | `5150e23` | 主题保存、导入导出 |
| 画布逻辑合并 | #233 | #234 | `e09904b` | `flow.ts` 并入 `view.ts`，关联线箭头开关 |
| 后台菜单重构 | #237 | #238 | `6a33f0b` | 四类父菜单、博客菜单清理 |
| 资源与执行记录 | #242 | #249 | `75cd766` | 资源管理、孤儿清理、执行记录 |
| 统计与备份记录 | #240 | #250 | `d6db02f` | 学习统计、备份记录 |
| 导图文档与系统参数 | #241 | #252 | `84fcc1e` | 导图文档管理、系统参数落库 |
| README 更新 | #235 | #236 | `c7b8aa5` | 中英文 README 同步导图与执行器状态 |

## 3. 思维导图编辑器

能力清单与规模数据已写入根 `README.md` 的「思维导图编辑器」小节，设计基线见 `docs/livebook/mindmap-editor-design-20261201.md`。要点：

- 文档整篇存 `livebook_mindmap.document`（JSONB），`revision` 乐观锁；历史快照在 `livebook_mindmap_version`。
- 编辑器分层：`document.ts`（模型/树操作/校验）、`view.ts`（文档 → 画布，含性能优化）、`decorations.ts`（装饰几何，画布与导出共用）、`layout*.ts`（五种结构）、`styles.ts`/`themes.ts`（五级样式与主题）、`history.ts`（命令逆操作）。
- 同步只做前端差异预览，不新增后端同步接口，见设计文档 §6.1/§6.2。

## 4. 后台能力与菜单

菜单树（`sys_menu` 号段 126xx）：

| 父菜单 | 页面 |
|---|---|
| 书柜管理（12608） | 书籍管理、分类管理、标签管理、作者管理、出版社管理、章节管理 |
| 学习内容（12609） | 批注管理、笔记管理、笔记结构、学习单元管理、导图文档管理（12700）、资源管理（12750）、执行记录（12760） |
| 读者管理（12618） | 读者账号（12695）、学习统计（12800） |
| 数据与备份（12619） | 备份与导出（12694）、系统参数（12710）、备份记录（12810） |

新增接口：

| 前缀 | 用途 | 权限 |
|---|---|---|
| `/livebook/mindmap-doc` | 导图文档列表/详情/版本/重置/删除 | `livebook:mindmap-doc:*` |
| `/livebook/setting` | 系统参数列表与修改 | `livebook:setting:list/edit` |
| `/livebook/asset-manage` | 资源分页/统计/引用/孤儿预览与清理 | `livebook:asset:*` |
| `/livebook/cell-run` | 执行记录列表/详情/统计/清理 | `livebook:cell-run:*` |
| `/livebook/statistics` | 概览/趋势/书籍/读者统计 | `livebook:statistics:*` |
| `/livebook/backup/records` | 备份记录列表与删除 | `livebook:backup:list/remove` |

系统参数已落 `livebook_setting`：`mindmap.max-bytes`、`mindmap.max-nodes`、`mindmap.max-depth`、`mindmap.version-retention`、`asset.image-max-bytes`；读不到配置时回退代码常量。

## 5. 数据与迁移

- 新表：`livebook_mindmap_version`、`livebook_setting`、`livebook_backup_record`；业务表合计 26 张。
- 迁移：`v28`（菜单归类 + 博客菜单清理）、`v29`（导图文档管理与系统参数）、`v30`（资源与执行记录）、`v31`（统计与备份记录），均已双写 `schema.sql`。
- 博客体系 117 个菜单与 117 条角色授权已从库中删除，`v28` 保证新库不再生成；博客菜单种子来自框架 `sql/postgres/*`，该目录按规范未改动。
- 测试账号与测试资源已全部清理（含 `p4*`、`p6verify01`、`p7verify198`、`verifyp7233` 及其文档、版本、资源、MinIO 对象）。

## 6. 验证记录摘要

- 前端：`pnpm lint` 0 error、`pnpm test` 415 例、`pnpm build:prod` 通过；各阶段浏览器实测覆盖主路径与异常态，截图在对应 worktree `.ai-out/`（未入库）。
- 后端：`livebook-core` 模块测试通过；真实 HTTP 走通新接口，覆盖 401/403、非法参数、重置/删除语义。
- SQL：独立验证库 `schema.sql` 连续两次、`migration.sql` 连续两次均 exit=0，注释缺失 0，菜单无孤儿。
- 性能：1000 节点 `documentToFlowGraph` 约 4.7–11ms（合并前后对比见 PR #234）。
- e2e：main 上 `pnpm test:e2e` 11/11 通过（新增后台页面不在 smoke 覆盖内，靠 Playwright 直连验证）。

## 7. 已知边界与未验证项

1. 导图全链路（真实前台账号注册 → 编辑 → 保存 → 刷新 → 导出）尚未纳入 Playwright 冒烟。
2. 子节点增删/排序后，边界与概要的起止范围不自动跟随，越界项由 `pruneDocument` 丢弃。
3. “脱离阅读数据”入口未接到 UI；`detachNodeFromSource` 会清空 `source`，同步可能把来源误判为新增。
4. 导出暂不支持 XMind 文件导入导出；关联线箭头有画布开关，导出由文档样式驱动。
5. `asset.image-max-bytes` 只接入上传上限读取，未造超大文件单独验证拒绝。
6. 千级文档全部展开的帧率、非 Chromium 浏览器、多标签页并发恢复未实测。
7. 新后台页面未加入 e2e smoke。

## 8. 环境状态

- 本地 `main` 与远端一致（`84fcc1e`），主工作区干净，无残留 worktree/分支。
- 容器：`livebook-app` 为 `5150e23` 之后的后端镜像（`#252` 只改后端代码，未重建共享 `app`；如需完全一致请在 main 上重建镜像）。
- `livebook-web` 挂载 `livebook-ui/dist`；本轮曾出现 Docker Desktop 端口转发失效（80 返回 000），`docker restart livebook-web` 恢复。
- 共享库 `livebook` 已执行 v28–v31 幂等块；独立验证库均已删除。

## 9. 建议下一步

1. 在 main 上重建 `app` 镜像并跑一轮全量 e2e，把「分支上未跑 e2e」的尾巴收掉。
2. 补两个专项：导图全链路 e2e、超大图片上传拒绝验证。
3. 决定 P5 遗留：边界/概要范围跟随、脱离阅读数据入口。
4. OCR 第三方接口（#63/#64）仍是唯一未启动的主线，落地前先定供应商与适配器。
