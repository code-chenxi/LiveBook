# Go 后台字典与系统参数实施记录（2026-12-05）

Issue #313，依赖 #307 运行时与 #308 后台登录会话。目标是在不修改 Java 与 UI 的前提下，接通后台 UI 当前使用的字典类型、字典数据与参数配置接口，并让 Redis 只承担可重建的读缓存。

## 1. 范围

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/system/dict/type/list` | `system:dict:list` | 分页；`dictName`/`dictType` 模糊过滤，按 `dict_id` 升序 |
| GET | `/system/dict/type/optionselect` | 登录即可 | 全量字典类型下拉 |
| GET | `/system/dict/type/{dictId}` | `system:dict:query` | 详情；不存在时 `data:null` |
| POST | `/system/dict/type` | `system:dict:add` | 新增；`dict_type` 唯一 |
| PUT | `/system/dict/type` | `system:dict:edit` | 修改；类型改名时同事务迁移字典数据 |
| DELETE | `/system/dict/type/{dictIds}` | `system:dict:remove` | 逗号分隔批量；仍有字典数据时拒绝 |
| DELETE | `/system/dict/type/refreshCache` | `system:dict:remove` | 清空 Go 与 Java 两层字典缓存 |
| POST | `/system/dict/type/export` | `system:dict:export` | XLSX，应用 `dictName`/`dictType` 过滤 |
| GET | `/system/dict/data/list` | `system:dict:list` | 分页；`dictSort`/`dictLabel`/`dictType`，按 `dict_sort`,`dict_code` 排序 |
| GET | `/system/dict/data/type/{dictType}` | 登录即可 | 按类型取字典；未知类型返回 `[]`，并缓存空集合防穿透 |
| GET | `/system/dict/data/{dictCode}` | `system:dict:query` | 详情 |
| POST | `/system/dict/data` | `system:dict:add` | 新增；同类型下 `dict_value` 唯一 |
| PUT | `/system/dict/data` | `system:dict:edit` | 修改；失效旧、新类型缓存 |
| DELETE | `/system/dict/data/{dictCodes}` | `system:dict:remove` | 逗号分隔批量；逐个失效所属类型 |
| POST | `/system/dict/data/export` | `system:dict:export` | XLSX |
| GET | `/system/config/list` | `system:config:list` | 分页；`configName`/`configKey` 模糊、`configType` 等值、`params[beginTime]`/`params[endTime]` 区间 |
| GET | `/system/config/{configId}` | `system:config:query` | 详情 |
| GET | `/system/config/configKey/{configKey}` | 登录即可 | 功能读取；缺失返回空串，与 Java 一致 |
| POST | `/system/config` | `system:config:add` | 新增；`config_key` 唯一 |
| PUT | `/system/config` | `system:config:edit` | 修改；改键名时失效旧、新键 |
| PUT | `/system/config/updateByKey` | `system:config:edit` | 按键名改值；提交后写穿缓存 |
| DELETE | `/system/config/{configIds}` | `system:config:remove` | 批量；内置参数（`config_type='Y'`）拒绝 |
| DELETE | `/system/config/refreshCache` | `system:config:remove` | 清空 Go 与 Java 两层参数缓存 |
| POST | `/system/config/export` | `system:config:export` | XLSX；敏感值保持脱敏 |

未纳入：`/system/dict/data` 之外的分页排序参数（`orderByColumn`/`isAsc`）不实现自定义排序，固定顺序与 Java 服务层一致。

## 2. 线契约

- 统一包络 `{code,msg,data,page}`；分页响应 `data` 与顶层 `page` 同为 `{rows,total}`。
- 分页参数与 Java `PageQuery` 一致：`pageNum` 默认 1；`pageSize` 缺省返回全部，行集合始终为 `[]` 而不是 `null`。
- 长整数使用 `contract.Long`：`dictId`/`dictCode`/`configId`/`total` 超出 JavaScript 安全整数时输出字符串；请求体中的编号同时接受 JSON 数字与数字字符串（Jackson 默认行为）。
- 未登录：HTTP 200、`code:401`、`msg:"登录状态异常，请重新登录"`。
- 缺少权限串：HTTP 200、`code:403`、`msg:"没有访问权限，请联系管理员授权"`，与 `SaTokenExceptionHandler` 一致。
- 业务失败（唯一键、内置参数、已分配、校验）：HTTP 200、`code:500`、Java 同文提示；文案复刻 `SysDictTypeController`/`SysDictDataController`/`SysConfigController` 与 BO 校验注解。
- 依赖故障：HTTP 503；未知路径 HTTP 404；方法不符 HTTP 405。
- `time` 字段输出 `yyyy-MM-dd HH:mm:ss`；可空文本输出 `null`。

## 3. 缓存设计

- Go 自有键：`livebook:go:admin:dict:data`（哈希，字段为 `dict_type`）与 `livebook:go:admin:config:value`（哈希，字段为 `config_key`），值为 JSON，TTL 10 分钟并在每次写入时续期。
- Java 键 `sys_dict`、`sys_dict_type`、`sys_config` **只做失效，不写入**：修改/删除时 `HDEL` 对应字段，刷新时 `DEL` 整组；避免序列化格式冲突，同时让 Java 的 L2 缓存下次回源 PostgreSQL。
- Java 的本地 Caffeine 一级缓存无法被跨进程失效，仍需在 Java 端执行自身 `refreshCache`；这是现有双后端并存的已知边界。
- 读路径缓存优先；Redis 不可用、键类型损坏或 JSON 损坏时一律回源 PostgreSQL，并把损坏条目删除。
- 写路径先失效、事务提交后再失效一次；提交失败不写缓存。`updateByKey` 在提交成功后写穿新值，写穿失败再退回删除。
- 字典空结果也写缓存，避免不存在的类型反复穿透数据库。

## 4. 唯一性、事务与保护

- 所有写操作走 `postgres.WithTx` 单事务；字典类型、字典数据、参数键的检查与写入由 `pg_advisory_xact_lock(hashtext(<表名>))` 串行化。
- `sys_dict_type.dict_type` 有框架唯一索引，并发绕过检查时把 `23505` 映射为业务冲突；`sys_config.config_key` 在框架脚本中无唯一索引，不能新增索引（不改 `sql/postgres/`），因此以 advisory lock + 存在性检查保证 Go 侧唯一，Java 侧仍按原逻辑。
- 改名/改键名在同一事务内完成：字典类型改名同步 `sys_dict_data.dict_type`；参数改键名同步失效新旧缓存。
- 删除保护：仍有字典数据的类型返回 `{名称}已分配,不能删除`；`config_type='Y'` 返回 `内置参数【{key}】不能删除`；与 Java 文案一致。
- 参数校验复刻 BO 注解：必填、长度上限、字典类型 `^[a-z][a-z0-9_]*$`；额外把 `isDefault`/`configType` 限定为 `Y`/`N`，避免写入非法枚举。

## 5. 敏感参数脱敏

- 列表、详情与导出对键名含 `secret`、`privatekey`、`accesskey`、`apikey`、`credential`、`token`（忽略大小写与连字符）的参数输出 `******`。
- `sys.user.initPassword` 等 UI 需要回显的配置不在脱敏范围，保持与 Java 一致；`configKey/{key}` 是功能读取，返回数据库原值（用户管理页依赖 `sys.user.initPassword`）。
- 提交 `******` 视为保持原值，编辑弹窗与内联保存不会把占位符写进数据库。
- 错误消息只出现参数名称/键名，不回显参数值；日志不记录请求体。

## 6. 导出

- 三个 `POST .../export` 用标准库 `archive/zip` + `encoding/xml` 生成最小 XLSX（单工作表、inline string），不引入第三方依赖。
- 响应 `Content-Type: application/vnd.openxmlformats-officedocument.spreadsheetml.sheet`，文件名固定英文；筛选条件从表单体与查询串读取，忽略分页。
- 列与 Java `@ExcelProperty` 对齐；导出内容与列表一样对敏感参数脱敏。

## 7. SQL 与依赖

- 无结构变更，未修改 `sql/livebook_schema.sql`、`sql/livebook_migration.sql` 与 `sql/postgres/`；本 Issue 不需要迁移版本。
- 未新增 Go 依赖；继续使用 lib/pq、go-redis/v9 与标准库。

## 8. 接线范围

- 新增包 `internal/adminsys`（模型、服务、Redis 缓存、HTTP 子路由、XLSX）。
- 新增 `internal/storage/postgres/admin_sys.go`。
- `internal/httpapi/handler.go` 只增加一个带注释的注册块与 `system` 字段；`WithAdminSystem` 放在新文件。
- `internal/app/server.go` 只增加 `Admin.System` 字段与一段依赖构造，复用 `AdminConsoleReader.Permissions` 与进程级雪花 ID。

## 9. 验证记录

本轮按用户明确指示只做代码审查级验证，不连接隔离库、Redis、MinIO，不启动容器或浏览器。

### 已验证

- `cd livebook-server-go && gofmt -w cmd internal && go vet ./... && go test -count=1 ./... && go build ./...` 全部通过。
- 单元测试覆盖：缓存命中与回源、空集合防穿透、写失败不写缓存、改名级联、已分配与内置参数拒绝、重复键、脱敏与占位提交、权限 401/403、分页、长整数、405/404、XLSX 结构、事务 SQL 参数化。
- 设计层面核对：端点、字段、排序、权限串与错误文案对照 Java `SysDictTypeController`/`SysDictDataController`/`SysConfigController` 及对应 BO/VO 源码。

### 未验证

- 真实 PostgreSQL/Redis、真实 HTTP 与浏览器（字典下拉、参数页、空态与校验错误）：本轮用户要求仅代码审查，未执行。
- 解除条件：提供独立验证库 `livebook_verify_313`、独立 Redis 库序号与独立端口后，按 Issue #313 的验收步骤执行真实 HTTP 与浏览器验证，并补记结果。
- 未在共享 `livebook` 库或生产环境执行任何 DDL、迁移或数据写入。

### 阻塞

无。

## 10. 回滚

- 代码：整体撤销对应 Squash 提交即可；缓存键自然过期，Redis 中的 Java 组在下次 Java 读取时重建。
- 数据：本 Issue 不新增表或列，回滚不需要 SQL 变更；未向任何数据库写入验证数据。

## 11. 交付记录

- 分支 `313-feat-Go若依字典系统参数-20261205`，base `2df0058`。
- 未合并；由父会话复核后决定合并与清理。
