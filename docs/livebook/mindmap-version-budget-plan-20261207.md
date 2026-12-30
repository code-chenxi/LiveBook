# 导图版本保留字节预算实施计划（Issue #367）

> 执行方式：按已批准需求在指定 worktree 直接实施；使用 superpowers:executing-plans 和 superpowers:test-driven-development。初始阶段仅编辑；用户现已追加授权本 Issue 的提交、推送、Draft PR 与状态同步，禁止合并。

**目标：** 在原有版本份数上限之外，对每位读者每本书的导图历史快照增加 UTF-8 字节预算，保护最新可恢复版本。

**架构：** 复用 `livebook_setting` / `LiveBookSettingSpec` 参数机制，版本插入后的单条 SQL 同时裁剪份数和累计字节。主文档、自动快照间隔和事务边界沿用现有实现。

**技术栈：** Java 21、MyBatis、PostgreSQL JSONB；JUnit 5 / Mockito；H2 2.4.240 仅作测试依赖，由 Spring Boot BOM 管理。

**需求来源：** Issue #367 本轮已批准指令；参数及表结构以代码和 `docs/shared/technical-baseline.md` 为准。

## 1. 规则与配置边界

| 参数 | 默认值 | 允许范围 | 含义 |
|---|---|---|---|
| `mindmap.version-retention` | 50 | 1–200 | 保持原有硬性份数上限 |
| `mindmap.version-bytes` | 33554432（32 MiB） | 1048576–1073741824（1 MiB–1 GiB） | 单份读者/书籍导图的历史快照 UTF-8 累计字节预算 |

优先级为：至少保留最新 1 份 > 原有份数上限 > 字节预算。字节裁剪保护最近 `min(3, 份数上限)` 份；配置份数为 1 或 2 时仍分别只保留 1 或 2 份，不抬高旧配置。上限至少为 3 时，即使最近 3 份超预算也全部保留；不足 3 份时保留已有版本。预算是受恢复底线约束的软上限。

同一导图按 `revision DESC, created_at DESC, id DESC` 确定性排序，沿用版本号识别最新版本的旧语义；时间戳回拨或长事务不能让最新 revision 被删。按该顺序计算包含当前行的累计 `octet_length(document::text)`，明确 `ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW`，只保留连续的最新前缀。数据库编码必须为 UTF8；统计 JSONB 转文本后的 UTF-8 字节，包含 JSON 结构和空白，不采用字符数或 TOAST 压缩后物理大小。

超出份数上限的记录删除；位于保护份数之后且累计字节超过预算的记录删除。等于预算时保留。只扫描和删除传入 `mindmap_id`，不同用户、不同书籍互不占用预算。显式保存/恢复始终先插入当前快照，再在同一事务中清理，失败由事务回滚；自动保存仍沿用版本号间隔策略。

管理员写入沿用参数规格校验；缺失或非整数由原参数服务回退默认值。预算为越界整数时，版本写入端也回退 32 MiB；份数小于 1 时继续按原逻辑归一到 1。参数变更在下一次实际生成快照时生效，不进行全库后台清扫。

## 2. 实施步骤

### Task 1: 双阈值清理与参数

- [x] 增加 SQL 行为测试：预算、等值边界、份数、1/2 份优先级、3 份保护、单份超大文档、非 ASCII、连续前缀、最新 revision、跨导图隔离；先观察预算测试失败。
- [x] 在 `LiveBookSettingSpec` 注册 `MINDMAP_VERSION_BYTES`（LONG），范围见上表；添加参数写入边界测试。
- [x] 将 `LiveBookMindmapVersionMapper.deleteOlderThan(Long mindmapId, int keep, long maxBytes)` 改为窗口函数累计清理；`recordVersion` 仅增加预算读取、边界回退和第三个实参，不改构造器。
- [x] 更新现有 service 单测并补默认/自定义/越界预算及低份数用例，运行针对测试。

接口检查：service 产生 `mindmapId / keep / maxBytes`，Mapper 以同名 MyBatis 参数消费。SQL 同时计算排名与字节累计，不在 Java 再实现第二套裁剪算法。H2 测试直接执行 Mapper 生成的 SQL；测试表用文本存储合法 JSON，PostgreSQL JSONB 及真实迁移另行验证。

### Task 2: 种子、当前文档与交接

- [x] `sql/livebook_schema.sql` 更新种子最终状态；`sql/livebook_migration.sql` 仅在文件末尾追加 v36 幂等块（当前已交付至 v35）。新参数 `ON CONFLICT DO NOTHING`，不覆盖已有预算配置。
- [x] 同步 `docs/shared/technical-baseline.md` 与当前进度报告，明确开发中、未合入和统一验收状态。
- [x] 运行后端针对测试、模块编译及可行的模块回归；执行编码、换行、diff 与文档引用检查；记录实际结果。

### Task 3: 最终集成验收与交付

- [x] 排查 fork JVM 启动内存不足，保留失败证据，以进程内内存限制完整重跑 package；86 份 fresh 报告共 567 项全通过。
- [x] 使用同一新 jar 实际重建 `livebook/server:verify-367`，容器内 jar SHA256 与本次产物一致；独立环境真实 HTTP 主套件 17 项、补充 7 项全部通过。
- [x] 核对验收后的参数值、类型及备注已恢复；保留首轮验收 helper 契约错误与完整复验记录。
- [x] 发布前 rebase 到 main `d131fae` 并保留 #364 进度段，确认 Java 源码树不变，复用同树 package/jar/image 证据；更新 PR #375 自评，合并与清理由协调者完成。

接口检查：参数键、类型、默认值、范围在 Java、种子和文档中一致。v36 与其他 worktree 的迁移尾部可能冲突，主 agent 整合时统一顺延，禁止改已交付迁移。

## 3. 评审核对重点

- 份数 1/2 不受 3 份底线抬高，最新版本始终存在。
- 单个或最近 3 个快照超预算时，不删除恢复底线；较旧小快照不会穿过超预算位置重新入选。
- 中文、emoji 按 UTF-8 字节计量，累计使用数据库宽整数而非 Java int。
- 排序优先 revision，时间戳不同或相同都不能误删最新 revision；只清理目标导图。
- 参数越界、旧库缺少新种子、反复运行迁移均有明确行为；本 worktree 不触碰共享库。

## 4. 真实 PostgreSQL 验证

2026-12-07 在独立库 `livebook_verify_367` 实际执行 `python .ai-tmp/postgres367.py`，结果 PASS。连接实现独立固定库名，并在 SQL 入口核对库名、UTF8 编码及本验证库 marker；未复用硬绑定 #363 的 `Environment.psql`，没有写共享 `livebook`。凭据从主工作区根 `.env` 发现后，按 `env/README.md` 的本地 Compose 所属读取 `env/.env`，只通过进程标准输入提供给 psql。

当前 `sql/postgres/` 只有 `postgres_ry_vue.sql`、`postgres_ry_ai.sql` 两份框架脚本，既有初始化记录已各执行一次。复验将当前 schema 连续两次、migration 连续两次合为一个 `BEGIN … ROLLBACK` 会话，四步均 exit=0，保留验证库已有数据。遵守本轮禁止 DROP/TRUNCATE 的约束，执行副本只省略历史 `DROP sys_social` 及两条旧索引 DROP；源文件及历史迁移均未修改。这是有明确差异的双跑证据，不能表述为原始全量脚本原样双跑。已有 schema 的最终 scoped 索引仍保留；旧框架无用表 `sys_social` 保留。

预算脚本 `.ai-out/367-postgres-budget-verify.sql` 带库名、UTF8 守卫，使用临时表、`BEGIN` 与最终 `ROLLBACK`；重置仅对 `pg_temp` 临时副本 DELETE，无 TRUNCATE。11 条清理 SQL 去除实参后逐条匹配生产 Mapper，真实 JSONB 验证 11/11 通过：

- 中文/emoji 精确预算保留 4 份、超出 1 字节保留 3 份。
- 最近 3 份即使超预算仍保留；份数硬上限及 1/2 份优先级正确。
- revision 优先于回拨时间，按最新连续前缀保留，不能越过大快照挑选旧小快照。
- 其他读者、其他书籍的导图版本未计入且未删除；已有 1/2 个超大快照保留。

原始追加 v36 块在事务内重复执行两次，默认种子仍仅一条；自定义预算、份数及备注均保留，事务最终回滚。`livebook_*` 表/字段缺注释均为 0。全库继承框架缺注释为 4 张表、109 个字段，属于既有基线，不能声称全库注释查询为空。复验后持久历史 0 条，预算 `33554432`、份数 `50`，均与复验前一致。

证据在 `.ai-out/verify367/postgres367-result.json`、`schema-migration-double-replay.stderr.log`、`postgres-budget.stderr.log`；结果 JSON 记录源 SQL、副本与预算脚本 SHA-256 及省略的历史 DROP。早期脚本的 SQL 语法错误和凭据来源复验失败已修正；最终以本节重新执行的 PASS 记录为准。

镜像与 HTTP 在整合 #363/#366/#367 后执行：`GET /livebook/setting/list`、`PUT /livebook/setting`、`PUT /livebook/front/mindmap/{bookId}/document`（`createVersion=true` 手动写版本）、`GET /livebook/front/mindmap/{bookId}/versions`、`GET /livebook/front/mindmap/{bookId}/versions/{versionId}`、`POST /livebook/front/mindmap/{bookId}/versions/{versionId}/restore`；分别使用后台与前台令牌，证据不得含令牌。

## 5. 并行整合与风险

- 最终发布基于包含 #364/#365/#366 的 main `d131fae`，保留 #363 的 `assetMapper`、图片归属检查与测试，以及 #366 的最终序列化体积校验；共用原有 `LiveBookNote` 元数据初始化，不重复初始化。
- #366 已合入；本分支已将新增 SerializedSizeTest 的两参数清理校验同步为三参数，保留其全部体积边界及写入前拒绝断言。
- SQL 版本尾部与当前文档都是并行冲突点；统一整合后应重新跑验证，未验证之前不得标为已交付。
- 预算统计为 JSONB 文本的逻辑字节，不代表数据库磁盘空间；后台现有版本列表的 `documentBytes` 仍采用 `pg_column_size`，不可把该展示值相加推导预算。3 份底线可能使实际历史大小超过配置值。
- 降低预算引起的旧版本裁剪不可通过调大配置恢复；回滚代码可停止后续裁剪，已裁剪历史须靠原有备份恢复。

## 6. 实施与验证记录

### 已验证

以下初始 Maven 命令均在本 worktree 的 `livebook-server-java/` 执行，产物在本 worktree `target-maven/`。这些是整合前记录；最终整合构建与验收另行追加。未修改主工作区或其他 worktree。

| 命令 / 检查 | 实际结果 | 会话证据 |
|---|---|---|
| `mvn.cmd -pl livebook-modules/livebook-core -am -Dtest=LiveBookMindmapVersionMapperTest,LiveBookSettingServiceImplTest -Dsurefire.failIfNoSpecifiedTests=false -DskipTests=false test`（实现前） | 21 项，7 项预算/排序断言失败、1 项新参数未注册错误，证明测试捕获旧实现缺口 | `.ai-out/367-red-tests.log` |
| `mvn.cmd -o -pl livebook-modules/livebook-core -am -Dtest=LiveBookMindmapVersionMapperTest,LiveBookMindmapServiceImplTest,LiveBookSettingServiceImplTest -Dsurefire.failIfNoSpecifiedTests=false -DskipTests=false test` | BUILD SUCCESS；58 项，失败/错误/跳过均 0；Mapper 14、service 37、参数 7 | `.ai-out/367-targeted-tests.log` |
| `mvn.cmd -o -pl livebook-modules/livebook-core -am -DskipTests compile` | BUILD SUCCESS；23 个 reactor 模块通过 | `.ai-out/367-module-compile.log` |
| `mvn.cmd -o -pl livebook-modules/livebook-core -am -DskipTests=false test` | BUILD SUCCESS；23 个 reactor 模块通过，core 304 项；逐测试类合计 534 项，失败/错误/跳过均 0 | `.ai-out/367-module-tests.log` |
| `git diff --check`；全仓 `rg` 乱码扫描（按 playbook 排除样例） | exit=0；乱码 0 匹配 | 本会话实际输出 |
| 严格 UTF-8 解码 / BOM / CR 检查；迁移历史前缀字节比较 | 12 个改动文件无编码异常；原迁移逐字节保持不变 | 本会话实际输出 |
| `file -b` 两个新增文件；文档引用、标题层级、表格列数 | 均包含 UTF-8；3 份当前文档检查 0 问题 | 本会话实际输出 |
| `mvn.cmd -q -o -pl livebook-modules/livebook-core -am -Dtest=LiveBookMindmapVersionMapperTest,LiveBookMindmapServiceImplTest,LiveBookSettingServiceImplTest -Dsurefire.failIfNoSpecifiedTests=false -DskipTests=false test`（整合 main `1bec2d5` 后） | exit=0；64 项，失败/错误/跳过均 0，包含 #363 图片归属回归 | `.ai-out/367-targeted-main.log` |
| `python .ai-tmp/postgres367.py`（2026-12-07 实际复验） | PASS；11 条生产 Mapper SQL 匹配、11/11 真实 JSONB 断言、schema/migration 各双跑、v36 自定义值保留、业务表/字段缺注释 0；四步双跑均事务回滚且省略历史 DROP | `.ai-out/verify367/postgres367-result.json` |
| `mvn.cmd -q -o -pl livebook-admin -am -Dgroups= package`（整合 main `4282049` 后） | exit=0；86 份 fresh Surefire 报告、21 个有测试的模块，合计 567 项（core 332）；失败/错误/跳过均 0；产出新 jar 并核对内嵌 core | `.ai-out/367-package-main.log`、`.ai-out/367-package-main-evidence.json`、`.ai-out/artifact-367.json` |
| `python .ai-tmp/verify-m19/http367_verified.py --expected-sha256 922093d935d6bdef45766dd237b115d5ec7d2b9d01d096b567f0e829e86098ee`（环境 #363 worktree） | exit=0；17 PASS / 0 FAIL / 0 SKIP，194 次真实 HTTP | `.ai-out/verify367/http-367-12071606129ce0.json` |
| `python .ai-tmp/verify-m19/http367_extra.py --expected-sha256 922093d935d6bdef45766dd237b115d5ec7d2b9d01d096b567f0e829e86098ee`（环境 #363 worktree） | exit=0；7 PASS / 0 FAIL / 0 SKIP，688 次真实 HTTP；203 次保存只留 200、单份超预算保护、份数 1/2 超预算优先 | `.ai-out/verify367/http-367-1207160709f83b.json` |

初始针对基线的 31 项测试中，原有 `LiveBookMindmapServiceImplTest.notesFromOtherUsersAreNotAggregated` 与 `aggregatesChaptersAnnotationsCellsAndNotesWithConsistentStats` 因 `LiveBookNote` lambda 表元数据缺失报错。参照现有其他 service 测试，在该测试类 `@BeforeAll` 初始化实体元数据后，两项及新增用例已在 58 项针对回归中通过；未改聚合业务实现。基线证据为 `.ai-out/367-baseline-tests.log`。

主协调已独立审查 Mapper、参数、service、schema 与 v36，无 P1/P2；整合后的回归及真实 HTTP 仍作为最终门槛。

### 未验证

本 Issue 功能验收无未验证项。既有历史 DROP 路径不属于本次变更，按本轮保留已有数据的授权边界未执行；真实 PostgreSQL 双跑使用去除四处历史 DROP 的安全副本并回滚，v36 原文另在事务内双跑，不能把副本宣称为破坏性原文的完整执行。本补丁未改前端页面，#364/#365 的浏览器证据保留在各自记录，不作为本分支 HTTP 的替代证据。

### 阻塞

无功能验证阻塞。PR #375 保持 Draft、等待协调者完成最终合并；本会话不合并、不关闭 Issue、不清理 worktree 或分支。

### 自检与实施裁决

已单独按 code-reviewer 核对清单复查未提交 diff：参数、Mapper、service 三者同名接口一致；两个 SQL 文件的种子与注释一致，历史迁移未改；服务仅增加常量与写后清理实参，未引入构造器依赖。当前环境没有可调用的 subagent 工具，本次为自行复查，整合后的独立评审由主 agent 完成。

Ruling: 已批准需求要求保留原份数上限语义，因此原上限 1/2 优先于“至少最近 3 份”的字节保护；并将预算取值范围明确为 1 MiB–1 GiB。

Ruling: 排序优先 revision，created_at/id 作补序；这保留旧版本号语义，避免时间回拨删掉最新可恢复快照。

Ruling: H2 仅作测试依赖，直接执行生产 Mapper SQL，避免测试中复制第二套裁剪算法；PostgreSQL 的 JSONB、编码与迁移验证留给主 agent 的独立库。

Ruling: 初始授权仅编辑；用户后续明确授权本 Issue 提交、推送、创建 Draft PR 和状态同步，禁止合并。现有隔离工作区保留在 Issue #367 分支，SQL/镜像/HTTP 验收及整合由主 agent 负责。

Ruling: 本轮禁止 DROP/TRUNCATE 且不得清已有数据，真实 SQL 双跑使用省略历史 DROP 的副本并整体回滚；原始 v36 单独双跑验证，明确记录差异。若将副本误当全量原样通过，会遗漏历史 DROP 路径，因此不能作此声明。

集成复验：基于 main `4282049` 首次全量 package 在新 `LiveBookMindmapSerializedSizeTest` 的旧两参数 Mockito 校验处编译失败；只将该断言同步为 `deleteOlderThan(any(), anyInt(), anyLong())`，保留其“体积失败前不裁剪”语义。随后一次完整 package 在 `livebook-common-mcp` fork JVM 启动时因 native mmap/G1 内存不足退出（`hs_err_pid29588.log`），不是测试断言失败。保留旧失败日志与报告后，进程内设置 `JAVA_TOOL_OPTIONS=-Xms64m -Xmx512m -XX:ActiveProcessorCount=2`、`MAVEN_OPTS=-Xms64m -Xmx768m -XX:ActiveProcessorCount=2`，未修改 POM 或业务实现，完整重跑 exit=0。最终仅统计本轮新生成的 86 份报告，567 项失败/错误/跳过均 0。初始失败分别保留于 `.ai-out/367-package-integration-red.log` 与 `.ai-out/367-package-main-failed-native-memory.log`，内存诊断见 `.ai-out/367-jvm-diagnosis.json`。

最终运行证据：构建源 HEAD 为 `a137479cd39f46802e5b485064ea4cc83bf20a33`，Java 源码树为 `dc9cfe2dc07ec9a9aac95f01255729cc7cd98f97`。本轮后续只补文档并 rebase 前端/文档 main，发布时再次核对 Java 树一致，不重复 package。产物 `livebook-admin/target-maven/livebook-admin.jar` 为 234917992 字节，SHA256 `922093d935d6bdef45766dd237b115d5ec7d2b9d01d096b567f0e829e86098ee`；实际重建镜像 ID `sha256:e6aa532a865d1f4ad3a45ca7802efe7517603ecd71678883e42d870e139282bf`，容器 `livebook-verify-363-app` 的实际 jar 哈希相同。

真实 HTTP 在 `http://127.0.0.1:18363`、数据库 `livebook_verify_363`、Redis DB10 与 MinIO `m19-verify/` 运行；不与 SQL 独立库 `livebook_verify_367` 混写。最终有效两套共 24 PASS / 0 FAIL / 0 SKIP，顶层 requests 记录共 882 条，不重复累计各 case 的嵌套 HTTP 记录。覆盖预算/份数上下界、非法整数拒绝、精确 JSONB 字节边界、最新连续前缀、min(3,count) 保护、单份 1.2MB 超预算、真实 203 次保存裁剪至 200、手动与自动快照、详情与恢复、跨读者/书籍隔离。两项参数均通过 HTTP finally 恢复，并独立核对全部既有 mindmap 参数值、类型、备注不变；新预算种子仍为 33554432，份数仍为 50。汇总与独立环境证据见 `.ai-out/367-final-http-summary.json`、`.ai-out/verify367/environment/final-367-check.json`。

首轮 HTTP helper 将后台 `LoginVo` 的 `access_token/client_id` 错按前台驼峰字段读取，真实加密登录返回 HTTP200/code200 后发生脚本 KeyError；原失败记录 `.ai-out/verify367/http-367-12071604443fd5.json` 为 1 PASS / 1 FAIL，未删除。环境副本仅修正两字段并固定 WORK，原 helper 和业务代码未改；完整复验及补充最终为 24 PASS / 0 FAIL。包含首轮的所有尝试为 25 PASS / 1 FAIL / 0 SKIP，不能把它宣称为从未失败。差异与种子来源见 `.ai-out/verify367/environment/367-helper-contract-correction.json`、`367-parameter-seed.json`。
