# 导图序列化后体积校验方案与验证记录

Issue：#366。日期：2026-12-07。工作区：`.worktrees/366-refactor-体积校验移后-20261207`。

## 目标与已批准方案

删除结构 validator 中的 `document.toString().getBytes(UTF_8)`，避免保存时重复序列化；节点数、层级和 schema 校验仍在原处。保存使用最终 `JsonMapper.writeValueAsString` 输出的 UTF-8 字节数，在任何文档或历史版本写入前拒绝超限值。限制仍来自 `mindmap.max-bytes`，默认 8 MiB；拒绝提示保持「导图文档超过 N 字节上限」，恰好等于上限允许写入。

恢复沿用历史快照原始字符串，直接校验实际将写入的字符串，避免解析后紧凑化掩盖空白等占用，也避免改变快照内容。后台详情保留体积有效性判定，直接度量已读取的字符串。

## 取舍与范围

已批准在 service 的序列化结果上校验。保留 validator 的树序列化会继续产生重复工作，并与实际 mapper 配置不一致；只补保存而遗漏恢复会留下超限写入入口，因此一并覆盖。无需改变配置、Mapper、SQL、接口与并发策略。实施阶段按原分工只编辑；最终集成阶段由本分支 rebase、构建、提交并更新既有 PR #374，Aquinas 负责镜像重建及真实 HTTP，全部验收通过前保持 Draft，合并交主协调。

保存三条分支（新建、旧布局初始化、按 revision 更新）在共用入口检查一次；恢复两条分支（初始化、更新）在共用入口检查一次，历史版本沿用同一已校验字符串。后台重置只写 NULL。旧布局保存将完整既有实体传给 `updateById`，会连带重写 document，因此补上已有文档的体积检查，覆盖普通更新与并发首次插入失败后的回退路径。

## 执行计划与进度

- [x] 读取 AGENTS、playbook、写入调用点与既有测试；确认 Maven 输出使用各模块 `${project.basedir}/target-maven`。
- [x] 先增加最终序列化膨胀、中文/emoji UTF-8、等于上限、快照原文、各写入分支与后台判定测试。
- [x] 运行 RED：32 个测试，8 个预期失败、0 错误；失败覆盖三条保存、两条恢复、两种旧布局更新与 validator 职责移交。
- [x] 最小实现并通过 GREEN。
- [x] 模块依赖链全套单测（包含模块编译）。
- [x] 后端全 reactor 编译。
- [x] 编码与 diff 自查，登记实际结果、未验证项和并行冲突点。

## 验证记录

RED：`mvn -o -pl livebook-modules/livebook-core -am -Dtest=LiveBookMindmapSerializedSizeTest,LiveBookMindmapDocumentValidatorTest -Dsurefire.failIfNoSpecifiedTests=false test`，退出码 1，32 个测试 / 8 个预期失败 / 0 错误，耗时 3 分 12 秒。PowerShell 中两个 `-D...` 参数整体加单引号；提权访问 Maven 缓存锁目录。证据：`.ai-out/366-red.log`。

GREEN：与 RED 完全相同的 Maven 命令，退出码 0，32 个测试全部通过（新增 service 用例 21 个、validator 用例 11 个），耗时 1 分 38 秒。证据：`.ai-out/366-green.log`。

模块及依赖链全套：`mvn -o -pl livebook-modules/livebook-core -am test`，退出码 0，23 个 reactor 模块全部 SUCCESS；livebook-core 299 个测试全部通过，依赖链合计 529 个测试 / 0 失败 / 0 错误 / 0 跳过，耗时 5 分 34 秒。证据：`.ai-out/366-module-test.log`。所有 Maven 命令从本 worktree 的 `livebook-server-java/` 执行，日志保存到本 worktree 的 `.ai-out/`。

后端全 reactor 编译：`mvn -o -DskipTests compile`，退出码 0，33 个模块全部 SUCCESS，耗时 1 分 1 秒。证据：`.ai-out/366-compile.log`。

## 覆盖与复核重点

- 保存三种分支逐一覆盖最终 mapper 格式膨胀、中文与 emoji 的 UTF-8 字节数、超限 1 字节拒绝、恰好等于上限放行。
- 恢复两种分支逐一覆盖历史原文空白使实际体积超限、UTF-8 超限、边界放行，并断言文档与新历史版本写入相同原文。
- 旧布局普通更新、并发插入冲突回退均覆盖超限拒绝和边界放行。
- 所有拒绝场景断言在文档更新、新快照插入与旧版本清理之前失败。
- 后台详情保留当前参数下的体积有效性判定；结构 validator 继续覆盖节点数、深度与无效 schema。
- 性能验收基于移除整树重复序列化和真实输出一致性，不用易波动的计时断言，也不声称已有压测收益。

## 运行验收分工

初始实施时 Docker Desktop daemon 不可用；最终集成由 Aquinas 管理独立验收环境并重建镜像，数据库为 `livebook_verify_363`、Redis 为 DB 10、后端端口为 18363。镜像重建前先与正在使用该环境的前端验收协调停写。本分支无 SQL 改动，不在共享库执行迁移或写入。

## 并行集成关注

`LiveBookMindmapServiceImpl.saveDocumentForUser`、`restoreVersionForUser` 及 `recordVersion` 邻近区域可能与 #363/#367 重叠。校验必须在最终序列化之后、所有 Mapper 写操作之前；保持每次操作共用一份 limits。新增 service 回归测试独立成文件，避免修改既有 service 测试文件。

实施裁定：依据实体 `@TableField(document)` 和 `saveLayoutForUser` 的整行更新，旧布局保存属于其他文档写入入口，纳入本次防绕过范围；保留原 Mapper 更新方式，仅在写前检查字符串。

#363 已合入 main；本次 rebase 保留 service 的 `assetMapper` 与保存、恢复入口的 `requireOwnImageAssets`，新增 `LiveBookMindmapSerializedSizeTest.service` 已补入相应 mock。既有测试的 LiveBookNote / LiveBookAsset MyBatis lambda 元数据初始化沿用 main。

## 集成风险

恢复、旧布局回写与后台判定直接使用数据库返回的实际 JSON 字符串，空白也计入 UTF-8 体积；测试已固定这一语义。仅解析后紧凑化的树能放入上限，不足以允许超限原文写入。此限制指传入 JSONB 的字符串字节数，不是 PostgreSQL 的物理存储大小。

主 agent 整合 #363 时，任何图片资源校验或文档改写必须先于最终序列化与本次体积检查；检查后不得再扩充 document。整合 #367 时保留一次读取的 limits 变量，避免结构校验与体积检查使用不同配置快照；同时将新增回归测试 `assertNoDocumentWrites` 的 `deleteOlderThan` 验证同步为三参数签名。`recordVersion` 两个调用方均传入检查后的同一字符串，未增加二次序列化或二次体积检查。

## 自检与未验证项

- `git diff --check`：退出码 0，无空白错误。
- 对 6 个变更文件逐一执行严格 UTF-8 解码、无 BOM、仅 LF 与 playbook 乱码模式扫描：全部通过；`file -b` 对新增 Java 测试与本文均识别为 UTF-8。
- 本文标题层级与相对引用自查通过，无 Markdown 表格。
- 发布所需 spec 与提交信息仅写本 worktree 的 `.ai-tmp/`，发布后清理；保留 `.ai-out/` 验证日志供主 agent 取证。
- 测试过程中保留 Mockito 动态 agent / JDK CDS、既有系统模块 varargs 编译与 PDFBox 提示，未改无关代码以消除告警。
- 自检逐项核对全部 Mapper 文档写入点与实际字符串；主协调独立复核 `9b17101` 相对 main 的全部生产代码，确认保存最终序列化、恢复原文、旧布局整行写回、后台详情四处边界与 #363 图片归属检查均保留，无 P1/P2。
- 最终运行验收按下节逐项补录；#367 尚未合入，后续由该分支在本次交付基础上整合，不能提前引用三参数 Mapper 签名。无 SQL 变更；本分支未操作数据库。

发布边界：仅更新既有 PR #374；全部验收通过前保持 Draft，本会话不合并。镜像和 HTTP 原始证据由 Aquinas 提供并在本分支复核，最终评审结论追加到 PR 评论。

## 2026-12-07 最终集成与交付

- [x] 在指定独占工作区执行 `git rebase origin/main`，基线为 `1bec2d574d92c2e6bbab0028d88616a2debf160b`，包含 #363 图片归属校验和 #370 构建修复。
- [x] 解决保存和恢复两处重叠；每次操作共用一份 limits，图片归属检查保留，体积检查位于最终字符串确定后与所有文档/版本写入前。
- [x] 新增测试构造器补 `LiveBookAssetMapper` mock；保留全部原大小用例，不提前引入 #367 的 Mapper 签名。
- [x] `mvn -q -o -pl livebook-admin -am -Dgroups= package`：2026-12-07 14:45:06–14:49:02（UTC+8），退出码 0；85 份本次新生成的 Surefire 报告共 **540 项测试，0 失败、0 错误、0 跳过**，其中 livebook-core 305 项。该命令完成 admin 及依赖链编译、单测与打包。
- [x] 交付 `livebook-server-java/livebook-admin/target-maven/livebook-admin.jar`，234916949 字节，SHA-256 为 `37507e18ce6d3f016530d8c4cceaeb4a7421c15e202e9f9601de186435490cc0`；构建源码为 `9b17101fb4839f4d00d0a45ca786e567e0a5db11`，Java 目录树为 `725835ec3e88a50eac920d16f8c4272d05ed2d99`。后续文档提交不改变该 Java 树；已打开 admin jar，确认嵌入 core jar 与本次模块产物逐字节一致，并包含编译后的图片归属与大小检查，证据 `.ai-out/366-jar-main-evidence.json`。
- [x] Aquinas 从上述 jar 重建镜像并完成真实 HTTP 精确 UTF-8 边界、超限不写入、恢复、旧 layout 写回及 #363 图片归属回归。
- [x] 最终编码/引用核对完成；PR 三段验证记录已更新，通过评审由主协调在合并前追加。

本次构建证据：`.ai-out/366-package-main.log`、`.ai-out/366-package-main-result.json`、`.ai-out/366-package-main-evidence.json`。原 529 项单测和 33 模块编译属于集成前记录，本次结论以上述新鲜 package 报告为准。

最终基线复验：#365 合入后执行 `git rebase origin/main` 到 `d670ac7196440ef5bac8a14d5f2aea36c5c5e30f`，仅进度文档冲突，完整保留 #365 与 #366 两段记录。`git rev-parse HEAD:livebook-server-java` 仍为 `725835ec3e88a50eac920d16f8c4272d05ed2d99`，与 540 项通过时完全相同；依用户要求复用该 package/jar 证据，无需重复全量构建。证据 `.ai-out/366-rebase-final-evidence.json`。

真实运行验收：从上述同一 jar 重建 `livebook/server:verify-366`，镜像 ID `sha256:fe073521c4f063f0bc274c7e517ef6db5d2ae1dd36bd6b5b70a86193900085cb`。通过 `http://127.0.0.1:18363` 访问独立库，真实验证码注册与登录后完成 35 PASS / 0 FAIL / 0 SKIP。包括 #363 图片归属全套回归、保存及恢复小于/等于/超过 UTF-8 上限 1 字节、旧布局初始化/回写、多字节超限与旧 revision 409；拒绝后回读确认文档、revision、历史均未改变。最终逐项 HTTP URL、状态码与业务码见 `.ai-out/366-http-final.json`，不保存令牌或响应正文。本 Issue 无未验证验收项，无阻塞；未执行定量性能压测，亦不声明压测收益。
