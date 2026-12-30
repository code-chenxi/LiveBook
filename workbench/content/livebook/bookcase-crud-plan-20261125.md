# 书柜书籍 CRUD、封面与搜索实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** 在现有 `livebook-core` 书籍列表骨架上实现受权限保护的 CRUD、OSS 封面上传和组合关键字搜索。

**Architecture:** 沿用现有 `LiveBookBookController`、BO/VO、Service 和 MyBatis-Plus；封面通过 `ISysOssService` 上传并把 URL 写入 `livebook_book.cover_url`。菜单和按钮权限以幂等 SQL 种子维护。

**Tech Stack:** Java 21、Spring Boot、MyBatis-Plus、livebook-server-java 校验/日志/OSS、JUnit 5 + Mockito、PostgreSQL。

**Spec:** `docs/livebook/bookcase-crud-design-20261125.md`

## Global Constraints

- 业务表继续使用 `livebook_` 前缀，不修改框架 SQL。
- 只修改 `sql/livebook_schema.sql` 与 `sql/livebook_migration.sql`，迁移必须幂等且只追加历史条目。
- 权限编码使用 `livebook:book:list/query/add/edit/remove/upload`，新增权限只授予 `superadmin`。
- 封面仅接受图片 MIME，大小上限 10 MB，文件走现有统一 OSS 服务。
- `livebook_book.deleted` 是 `0`（正常）/`1`（已删除），由 MyBatis-Plus `@TableLogic` 维护。
- 源文件 UTF-8 无 BOM、LF 换行，交付前执行乱码检查。
- 仓库提交必须在 PR 创建后使用实际 PR 号，首行为 `<type>: <中文简述> (#<PR编号>)`，正文至少两条分点，末尾写 `关联 Issue #48`。

## Review Focus

- ISBN 带空格/连字符及大小写差异时必须命中同一本书：由 Service 搜索测试覆盖。
- 关键字与结构化条件同时存在时必须是 AND 组合而非 OR：由查询条件测试覆盖。
- 重复馆藏编号必须被数据库唯一约束拒绝：由 SQL 检查确认约束保留。
- 非图片或超过 10 MB 的封面必须在调用 OSS 前拒绝：由 Controller 测试覆盖。
- 逻辑删除后书籍不能从列表或详情接口再次读出：由 Service 测试与 `@TableLogic` 核对覆盖。

### Task 1: 书籍模型与 Service 行为

**Files:**
- Modify: `livebook-server-java/livebook-modules/livebook-core/src/main/java/org/dromara/livebook/domain/LiveBookBook.java`
- Modify: `livebook-server-java/livebook-modules/livebook-core/src/main/java/org/dromara/livebook/domain/bo/LiveBookBookBo.java`
- Modify: `livebook-server-java/livebook-modules/livebook-core/src/main/java/org/dromara/livebook/service/ILiveBookBookService.java`
- Modify: `livebook-server-java/livebook-modules/livebook-core/src/main/java/org/dromara/livebook/service/impl/LiveBookBookServiceImpl.java`
- Test: `livebook-server-java/livebook-modules/livebook-core/src/test/java/org/dromara/livebook/service/impl/LiveBookBookServiceImplTest.java`

**Interfaces:** `selectLiveBookBookById(Long)`, `insertLiveBookBook(LiveBookBookBo)`, `updateLiveBookBook(LiveBookBookBo)`, `deleteLiveBookBookByIds(List<Long>)`；BO 承载书籍写入字段和关键字查询。

- [ ] 写测试并观察到 ISBN 标准化、关键字四字段查询/AND 组合、逻辑删除字段和 CRUD 行为测试失败。
- [ ] 实现最少 Service/BO/实体变更，通过 `@TableLogic` 让列表、详情自动排除已删除书籍。
- [ ] 运行模块测试确认通过。

### Task 2: Controller CRUD 与封面上传

**Files:**
- Modify: `livebook-server-java/livebook-modules/livebook-core/src/main/java/org/dromara/livebook/controller/LiveBookBookController.java`
- Modify: `livebook-server-java/livebook-modules/livebook-core/pom.xml`
- Test: `livebook-server-java/livebook-modules/livebook-core/src/test/java/org/dromara/livebook/controller/LiveBookBookControllerTest.java`

**Interfaces:** `GET /list`、`GET /{id}`、`POST /`、`PUT /`、`DELETE /{ids}`、`POST /cover`；封面接口接收 `MultipartFile`，调用 `ISysOssService.upload` 返回 `SysOssVo.url`。

- [ ] 写测试并观察到 CRUD 委托、空文件/MIME/10 MB 限制、成功上传返回 URL 的测试失败。
- [ ] 添加权限、`@Log`、`@RepeatSubmit` 和文件校验；依赖 system OSS API。
- [ ] 运行 Controller 测试与模块编译确认通过。

### Task 3: SQL 增量与菜单/权限种子

**Files:**
- Modify: `sql/livebook_schema.sql`
- Modify: `sql/livebook_migration.sql`

- [ ] 写 SQL 静态检查并确认缺少逻辑删除字段/菜单与按钮权限时失败。
- [ ] 更新 schema 最终形态；migration 末尾追加 v2，幂等增加 `deleted` 列、注释与页面/按钮菜单种子。
- [ ] 权限包括 list/query/add/edit/remove/upload；页面路径/组件使用 RuoYi 页面菜单的标准种子形式。
- [ ] 运行 SQL 静态检查并执行模块编译、乱码检查。

### Task 4: 分支交付验证

- [ ] 运行 `mvn -o -pl livebook-modules/livebook-core -am test`。
- [ ] 运行 `mvn -o -DskipTests -pl livebook-modules/livebook-core -am compile`。
- [ ] 在 PR 创建后再生成带 PR 编号的规范多行提交。
- [ ] 填写 PR 验证记录、自检评论，并等待评审与合并。
