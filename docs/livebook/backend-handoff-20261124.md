# LiveBook 后端模块交接说明

本文件记录 `livebook-core` 模块落地当前状态、验证结果与后续待办。
对应 Issue：#21（`feat: 创建 LiveBook 后端模块与书籍列表接口`）。

## 1. 已完成

### 1.1 模块骨架

- 新建 `livebook-server-java/livebook-modules/livebook-core`，包名 `org.dromara.livebook`。
- 注册三处：`livebook-modules/pom.xml` 的 `<module>`、根 `pom.xml` 的 `dependencyManagement`、`livebook-admin/pom.xml` 的依赖。
- 依赖只引入 `livebook-common-core`、`livebook-common-mybatis`、`livebook-common-log`、`livebook-common-web`、`livebook-common-security`，暂不引入 OSS、推送、加密等后续能力。

### 1.2 代码结构

写法对齐现有框架模块：

| 层 | 文件 |
|---|---|
| 实体 | `domain/LiveBookBook.java`（`@TableName("livebook_book")`） |
| 业务对象 | `domain/bo/LiveBookBookBo.java`（`@AutoMapper`，仅查询条件，不承载写入校验） |
| 视图对象 | `domain/vo/LiveBookBookVo.java` |
| Mapper | `mapper/LiveBookBookMapper.java`（`BaseMapperPlus`） |
| Service | `service/ILiveBookBookService.java` + `service/impl/LiveBookBookServiceImpl.java` |
| Controller | `controller/LiveBookBookController.java` |

接口：`GET /livebook/book/list`，权限串 `livebook:book:list`，分页返回 `PageResult<LiveBookBookVo>`。

查询条件：`title`、`authorName`、`libraryCode` 模糊匹配；`isbn` 精确匹配（先去除连字符、空格并大写，再比对 `isbn_normalized`）；`readStatus` 等值匹配。排序为 `sort ASC, created_at DESC`。

### 1.3 数据库

新增两个业务 SQL 文件，遵循第 9.5 节双写制度：

- `sql/livebook_schema.sql`：最终形态，含 `CREATE EXTENSION IF NOT EXISTS pg_trgm`、`livebook_book` 建表、表与字段注释、索引、菜单与授权种子。
- `sql/livebook_migration.sql`：v1 增量台账，内容与 schema 等价，整文件可重复执行。

表 `livebook_book` 字段：

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | `bigint` | 雪花主键 |
| `library_code` | `varchar(64)` | 馆藏编号，唯一索引 |
| `title` | `varchar(200)` | 书名，非空 |
| `subtitle` | `varchar(200)` | 副标题 |
| `author_name` | `varchar(100)` | 作者署名（展示用冗余，权威关系待 `livebook_book_author`） |
| `publisher_name` | `varchar(100)` | 出版社名称（展示用冗余，权威来源待 `livebook_publisher`） |
| `isbn` / `isbn_normalized` | `varchar(32)` | 原文与规范化形式 |
| `cover_url` | `varchar(500)` | 封面地址 |
| `description` | `text` | 简介 |
| `page_count` | `int` | 页数 |
| `read_status` | `char(1)` | 0未读 1在读 2已读 |
| `sort` | `int` | 书柜排序 |
| `create_dept` / `create_by` / `created_at` / `update_by` / `updated_at` / `remark` | — | 审计字段，时间列为 `timestamptz`，命名 `created_at` / `updated_at` |

索引：

- `uk_livebook_book_library_code`（唯一）
- `idx_livebook_book_isbn_normalized`
- `idx_livebook_book_sort_created`（`sort`, `created_at DESC`）
- `idx_livebook_book_title_trgm`（`gin (title gin_trgm_ops)`）

菜单种子（固定 ID，避开框架占用号段）：

- `12600` 书柜（一级目录，`menu_type = M`）
- `12601` 书籍列表（`menu_type = F`，`perms = 'livebook:book:list'`）
- 授权：`superadmin` 角色，`ON CONFLICT (role_id, menu_id) DO NOTHING`

## 2. 验证结果

| 验证项 | 命令 | 结果 |
|---|---|---|
| 全反应堆编译 | `cd livebook-server-java && mvn -o -DskipTests compile` | BUILD SUCCESS，`livebook-core` 与 `livebook-admin` 均通过 |
| 模块单独编译 | `mvn -o -DskipTests -pl livebook-modules/livebook-core -am compile` | 通过，MapStruct 转换器正常生成 |
| schema 空库两次 | 在 `livebook_verify` 库连续执行 `livebook_schema.sql` 两次 | 第二次仅 NOTICE，无报错 |
| migration 重复执行 | 同一库连续执行 `livebook_migration.sql` 两次 | 两次 exit=0，仅 NOTICE |
| 表与字段注释自查 | Issue 内两条 `pg_description` 查询，限 `livebook%` | 结果为空 |
| 权限串落位 | 查询 `sys_menu` 与 `sys_role_menu` | 菜单 12601 存在，`superadmin` 授权 1 条 |
| 乱码自查 | `git diff --cached` 命中检查 | 暂存区无命中 |
| 文件编码 | `file -b` | 新增文件均为 UTF-8 文本 |

空库验证库 `livebook_verify` 的构造方式：先执行 `sql/postgres/` 下两个框架脚本（`postgres_ry_vue.sql`、`postgres_ry_ai.sql`），再执行两个 livebook SQL。

说明：全库注释自查中 `sai_*` 四张表缺注释，来自框架 AI 脚本，不属于本模块范围。

## 3. 待办（不在本 Issue 范围）

1. **后台页面缺失**：`12600` 目录目前只有权限按钮，没有 livebook-ui 页面与 `component` 路径。书柜页面落地时需补 `menu_type = C` 的页面菜单，并同步 `livebook_schema.sql` 与 `livebook_migration.sql`。
2. **书籍增删改**：本期只做列表查询，`bo` 未加写入校验注解，新增/修改接口需另起 Issue 补齐 `@Xss`、`@NotBlank`、`@Size` 与 `@Log`。
3. **关联实体表**：`author_name`、`publisher_name` 是展示冗余，后续需建 `livebook_author`、`livebook_publisher`、`livebook_book_author` 并写明权威来源。
4. **书籍文件与阅读进度**：`livebook_book_file`、`livebook_book_read` 尚未建表，PDF 导入与进度恢复依赖它们。
5. **种子数据**：未插入示例书籍，列表接口在空表上返回空分页，属预期行为。
6. **搜索能力**：`title` 已建 trgm 索引，但当前查询走 `like` 普通匹配，未使用 `similarity` 排序；正文级全文检索与 `zhparser` 配置需在书籍正文入库后再设计。
7. **权限边界**：当前 `livebook:book:list` 只授给 `superadmin`，普通角色与前台读者权限模型尚未定义。
8. **`AGENTS.md` 第 8 节**：模块目录表与模块边界条目可在本模块稳定后补入。

## 4. 环境备注

- 本地数据库容器 `livebook-postgres`（镜像 `livebook/postgres-zhparser:18`），`pg_trgm` 已存在；`livebook_schema.sql` 仍显式 `CREATE EXTENSION IF NOT EXISTS`，保证在未预装扩展的库上也能执行。
- `sql/postgres/` 四个脚本不含 `CREATE EXTENSION`，搭建全新库时需 `postgres` 超级用户执行，或预先安装 `zhparser`、`pg_trgm`、`vector`、`hstore`、`uuid-ossp`。
- 构建输出目录为 `target-maven`（根 `pom.xml` 覆盖了 `directory`），不是默认 `target`。
