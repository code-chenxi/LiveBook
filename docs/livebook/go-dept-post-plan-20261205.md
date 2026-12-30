# Go 若依部门与岗位管理实施记录

> 关联 Issue：#310；日期：2026-12-05；里程碑：M17 若依框架 Go 版。
> 基线：`main` `2df0058`（#319 后台登录会话）。
> 依赖：#308 会话与 `RequireAdminSession`、#319 后台登录闭环。

**目标：** 让同一份 UI 在 Go 目标下完成 `sys_dept`、`sys_post` 的组织维护：分页/树/下拉查询、详情、新增、修改、删除、批量删除与岗位导出，响应包络、权限、数据范围和业务错误与 Java 契约一致。

**边界：** 只改 `livebook-server-go/` 与本文；不改 Java、UI、`sql/postgres/`；不写共享 `livebook` 库。验证只在独立库 `livebook_verify_310`、Redis 库 10、端口 18080 进行。

## 端点与权限

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/system/dept/list` | `system:dept:list` | 扁平列表，UI 自行组树；支持名称/类别/状态/父级/归属部门与时间范围 |
| GET | `/system/dept/list/exclude/{deptId}` | `system:dept:list` | 排除自身与所有后代 |
| GET | `/system/dept/optionselect?deptIds=...` | `system:dept:query` | 仅正常状态；未传 ID 时返回全部正常部门 |
| GET | `/system/dept/{deptId}` | `system:dept:query` | 详情含 `parentName`；超管查不存在返回 `data:null` |
| POST | `/system/dept` | `system:dept:add` | 父部门必须存在且正常 |
| PUT | `/system/dept` | `system:dept:edit` | 重算祖先、同步子部门祖先、启用时恢复上级状态 |
| DELETE | `/system/dept/{deptId}` | `system:dept:remove` | 默认部门、下级、用户、岗位引用均拒绝 |
| GET | `/system/post/list` | `system:post:list` | 分页，`data` 与顶层 `page` 同时返回 |
| GET | `/system/post/optionselect` | `system:post:query` | `deptId` 优先；否则按 `postIds` 取正常岗位 |
| GET | `/system/post/deptTree` | `system:post:list` | Hutool Tree 形状：`id/parentId/label/weight/children/disabled` |
| GET | `/system/post/{postId}` | `system:post:query` | 不存在返回 `data:null` |
| POST | `/system/post` | `system:post:add` | 部门内名称唯一、编码全局唯一 |
| PUT | `/system/post` | `system:post:edit` | 已分配用户的岗位禁止停用 |
| DELETE | `/system/post/{postIds}` | `system:post:remove` | 逗号分隔批量；任一已分配则整体拒绝 |
| POST | `/system/post/export` | `system:post:export` | 最小 XLSX，列顺序与 `SysPostVo` 注解一致 |

## 与 Java 的对齐

- 响应：`code/msg/data/page` 四字段；普通成功 `page:null`；分页成功 `page == data`；Long 在 `[-9007199254740991,9007199254740991]` 外输出字符串。
- 权限：沿用 `RequireAdminSession`；无会话 HTTP 200 + `code:401`；缺权限 HTTP 200 + `code:403` + “没有访问权限，请联系管理员授权”。
- 业务失败：校验/唯一性/引用错误 HTTP 200 + `code:500`；删除默认部门与引用约束使用 `code:601`（`R.warn`）。
- 数据范围：按 `DataScopeType` 1–6 解析角色；`ALL` 放行，`CUSTOM` 取 `sys_role_dept`，`DEPT` 取登录用户部门，`DEPT_AND_CHILD` 走 `ancestors` 子树，`SELF` 对部门为 `1=0`、对岗位按 `create_by`；多角色按 Java 的 `OR` 合并。超级管理员按固定用户 ID 放行。
- 部门：名称在同父级内唯一；新增校验父部门存在且正常；祖先为 `父.ancestors + "," + parentId`；修改时禁止自己与后代作为父级（比 Java 的单层自引用校验更严格，用于阻断循环）；停用前检查未停用子部门与已分配用户。
- 岗位：名称在同一部门内唯一、编码全局唯一；停用前检查 `sys_user_post`；删除前在同一事务内逐个检查分配关系。
- 写入：全部参数化 SQL，写操作包在 `WithTx` 内；ID 由现有雪花生成器产生。

## 代码落点

- `internal/sysorg/model.go`：VO/BO、记录、数据范围与业务错误。
- `internal/sysorg/service.go`：权限、校验、树构建与用例编排。
- `internal/storage/postgres/sysorg.go`：参数化 SQL、数据范围谓词、事务写入。
- `internal/httpapi/sysorg.go`：路由、查询参数、请求体与错误映射。
- `internal/httpapi/xlsx.go`：无新依赖的最小 XLSX（`archive/zip` + inline string）。
- `internal/httpapi/handler.go`：单个带注释的注册块；`internal/app/server.go`：字段与一段构造代码。

## 验证

本轮按用户明确要求只做代码审查与本地单元验证，不创建或连接隔离库、Redis、MinIO，不运行 Docker、真实 HTTP、浏览器或 Playwright。

### 已验证

- 先写失败测试：实现前 `go test ./internal/sysorg` 因类型缺失编译失败，`go test ./internal/httpapi` 因 `SysOrgService`/`Organization` 缺失失败；实现后通过。
- `cd livebook-server-go && gofmt -w cmd internal`：通过，无格式差异。
- `go vet ./...`：通过。
- `go test -count=1 ./...`：全部包通过，覆盖必填/长度校验、部门同父级重名、父部门不存在/停用、祖先重算、自身与后代父级拒绝、停用子部门/用户检查、默认部门与引用删除拒绝、岗位重名/重码、已分配岗位停用/删除拒绝、数据范围权限缺失、多根树构建、请求体字符串长 ID、路由方法/路径、403/500/601 包络与导出 XLSX 表头读取。
- `go build ./...`：通过。

### 未验证

- 真实 DB/Redis/HTTP/浏览器均未验证，原因：用户要求本轮仅代码审查。
- Java 与 Go 的响应差分、数据范围跨后端一致性、`WithTx` 在真实 PostgreSQL 上的行为、XLSX 在 Excel/WPS 中的可打开性、部门树/岗位列表的浏览器交互均未执行。
- 岗位列表在 `post_sort` 相同情况下增加了 `post_id` 次级排序以保证分页确定性；与 Java 仅按 `post_sort` 的顺序可能不同，未做差分。

### 阻塞

- 无。

## 回滚

只新增 Go 源码、测试与本文，未改 SQL/Java/UI。回滚可整体撤销对应 Squash 提交；`livebook_verify_310`、Redis 库 10 与验证进程在验收后删除。
