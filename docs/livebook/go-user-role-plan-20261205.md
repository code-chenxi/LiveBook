# Go 若依用户与角色管理实施记录

> 关联 Issue：#311；日期：2026-12-05；里程碑：M17 若依框架 Go 版。
> 基线：`main` `ca18fa0`（#323 对象存储与通用上传）。
> 依赖：#309 权限与菜单、#310 部门与岗位、#322 字典与参数、#323 权限读取与断言。

**目标：** 让同一份 UI 在 Go 目标下完成 `sys_user`、`sys_role` 的日常维护：用户与角色分页/详情/新增/修改/删除、账号与角色启停、重置密码、用户角色分配与查询、角色菜单授权与数据范围、用户筛选部门树。响应包络、权限、数据范围、长整数与业务错误与 Java 契约一致。

**边界：** 只改 `livebook-server-go/` 与本文及 `docs/shared/agent-playbook.md` 的 Go 段落；不改 Java、UI、`sql/postgres/`；不写共享 `livebook` 库；不新增或修改 SQL——`sys_user`/`sys_role` 与关联表、`livebook_admin_auth_state` 触发器均已由既有迁移提供。

## 端点与权限

| 方法 | 路径 | 权限 | 说明 |
|---|---|---|---|
| GET | `/system/user/list` | `system:user:list` | 分页；账号/昵称/手机号模糊、状态、部门子树与创建时间区间；`data` 与顶层 `page` 同时返回 |
| GET | `/system/user/deptTree` | `system:user:list` | 用户筛选部门树，Hutool Tree 形状，停用部门 `disabled` |
| GET | `/system/user/`、`/system/user/{userId}` | `system:user:query` | 无 ID 只返回可选角色；有 ID 返回 `user/roleIds/roles/postIds/posts` |
| POST | `/system/user` | `system:user:add` | 账号、手机号、邮箱唯一；部门与岗位需在数据范围内；密码 BCrypt |
| PUT | `/system/user` | `system:user:edit` | 仅更新请求提供的字段；`roleIds/postIds` 空或缺失保持原关联 |
| DELETE | `/system/user/{userIds}` | `system:user:remove` | 逗号分隔批量；禁止删除自己与超管；逻辑删除并清理关联 |
| PUT | `/system/user/changeStatus` | `system:user:edit` | 只接受 `0/1`；触发器在同一事务推进吊销版本 |
| PUT | `/system/user/resetPwd` | `system:user:resetPwd` | 加密正文（与登录同一 RSA/AES 头）；触发器推进吊销版本 |
| GET | `/system/user/authRole/{userId}` | `system:user:query` | 用户与全部角色，`flag` 标记已分配；普通用户不返回超管角色 |
| PUT | `/system/user/authRole` | `system:user:edit` | 查询参数 `userId`、`roleIds`（CSV）；剥离超管角色后覆盖关联 |
| GET | `/system/role/list` | `system:role:list` | 分页；名称/权限字符模糊、状态、创建时间区间；按 `role_sort, create_time` 排序 |
| GET | `/system/role/{roleId}` | `system:role:query` | 不存在返回 `data:null`（超管），非超管先受数据范围约束 |
| POST | `/system/role` | `system:role:add` | 名称与权限字符唯一；禁止 `superadmin` 标识；写入 `sys_role_menu` |
| PUT | `/system/role` | `system:role:edit` | 只改基础信息；已分配用户的角色禁止停用 |
| PUT | `/system/role/changeStatus` | `system:role:edit` | 已分配用户的角色禁止停用 |
| DELETE | `/system/role/{roleIds}` | `system:role:remove` | 内置角色与已分配角色拒绝；清理 `sys_role_menu`、`sys_role_dept` |
| GET | `/system/role/deptTree/{roleId}` | `system:role:list` | `checkedKeys` + 可见部门树；`dept_check_strictly` 决定父子联动过滤 |
| PUT | `/system/role/permission` | `system:role:edit` | 重建 `sys_role_menu` 与 `sys_role_dept`，同写数据范围与树联动开关 |

未纳入本 Issue：`export/import`、`unlock`、`optionselect`、`list/dept/{deptId}`、`/system/role/authUser/**`、`/system/user/profile/**`。这些端点保持 404，不冒充已交付。

## 与 Java 的对齐

- 响应：`code/msg/data/page` 四字段；普通成功 `page:null`；分页成功 `page == data`；Long 在 `[-9007199254740991,9007199254740991]` 外输出字符串；时间 `yyyy-MM-dd HH:mm:ss`；密码字段永不出现在响应中。
- 权限：`RequireAdminPermission`（会话 + 权限读取）逐端点校验；未登录 HTTP 200 + `code:401`；缺权限 HTTP 200 + `code:403` + “没有访问权限，请联系管理员授权”；权限读取失败 HTTP 503。
- 数据范围：复用 `sysorg.Access` 按端点权限串解析角色，`sys_user` 用 `dept_id/create_by`、`sys_role` 用 `create_dept/create_by`；1–6 六种范围按 `DataScopeType` 复刻，多角色 OR 合并，超管按固定用户 ID 放行。
- 受保护账号：`checkUserAllowed` 拒绝操作超管用户；`checkRoleAllowed` 拒绝操作超管角色、禁止新增或改名成 `superadmin`；`checkRoleDataScope` 用可见角色计数比对请求 ID 集合。
- 唯一性：账号/手机号/邮箱按 `del_flag='0'` 判重并排除自身，错误文案与 Java 一致（如“新增用户’x’失败，登录账号已存在”）；角色名称与权限字符同理。
- 敏感字段：`SysUserVo` 的邮箱与手机号复刻 `@Sensitive`：调用方非超管且无 `system:user:edit` 时按 Hutool `DesensitizedUtil.email/mobilePhone` 脱敏。
- 挂号版本：停用、改密、重置、删除只写 `sys_user` 的 `status/password/del_flag`，由 `trg_sys_user_admin_auth_state` 在同一事务推进 `livebook_admin_auth_state.auth_version`；本包不写、不重置、不绕过该版本。
- 写入：全部参数化 SQL；写操作包在 `WithTx` 内；ID 由既有雪花生成器产生；BCrypt 成本与 Java 默认一致（cost 10）。
- 请求解密：`resetPwd` 与登录复用同一 `requestcrypt` 解密器，缺少加密头时返回 Java 的 403 文案。

## 代码落点

- `internal/sysaccount/model.go`：VO/表单/记录、权限常量、数据范围与存储端口。
- `internal/sysaccount/service.go`：权限与数据范围编排、校验、脱敏、树构建、BCrypt。
- `internal/storage/postgres/sysaccount.go`：参数化 SQL、数据范围谓词、事务写入与语句构造器。
- `internal/httpapi/sysaccount.go`：路由注册、`/system/user/` 子树分派、查询/正文解析与错误映射。
- `internal/storage/postgres/sysorg.go`：新增 `VisiblePostCount`，复用岗位数据范围做分配校验（唯一对既有包的改动）。
- `internal/httpapi/handler.go`：一个带注释的注册块；`internal/app/server.go`：字段与一段构造、一处路由挂载。

`/system/user/` 子树必须精确分派：已存在的 `/system/user/getInfo` 注册在全部方法上，若再声明 `GET /system/user/{userId}` 会与它构成 ServeMux 路由冲突。

## 验证

本轮按用户明确要求只做代码审查与本地单元验证：不创建或连接隔离库、Redis、MinIO，不运行 Docker、真实 HTTP、浏览器或 Playwright。

### 已验证

- 先写失败测试：实现前 `go test ./internal/sysaccount` 因 `Service`、`newService`、`maskEmail/Phone` 缺失编译失败；`go test ./internal/httpapi` 因 `AdminAccountOptions` 与 `SysAccount` 缺失编译失败；实现后通过。
- `cd livebook-server-go && gofmt -w cmd internal`：通过，无格式差异。
- `go vet ./...`：通过。
- `go test -count=1 ./...`：全部包通过。新增覆盖：权限缺失（403/ErrForbidden）、敏感字段脱敏与编辑者可见原文、账号/手机号/邮箱唯一性文案、必填与长度校验、密码哈希入库、超管角色剥离与仅选超管报错、部门/岗位/角色可见性校验、超管用户与超管角色的写保护、数据范围拒绝、角色已分配禁止停用与删除、角色菜单与数据范围重建去重、用户详情角色/岗位回归、部门树多根与 `disabled`、`checkedKeys` 父子联动、空 `roleIds` 保持原关联、分页包络 `page == data`、长整数序列化、`/{userId}` 与 `/{roleIds}` 路径类型不匹配、加密正文与缺失加密头 403、未知子路径 404 与方法不符 405。
- `go build ./...`：通过。

### 未验证

- 真实数据库、Redis、HTTP 与浏览器均未验证，原因：用户要求本轮仅代码审查。
- Java 与 Go 的响应差分、`DataScopeType` 六种范围在真实角色上的效果、`WithTx` 与触发器在真实 PostgreSQL 上的原子性、BCrypt 与 Java 摘要的互认、RSA/AES 正文在真实 UI 中的加密链路、分页深页与 `ORDER BY` 稳定性均未执行。
- 数据范围权限串仍按 `sys_menu.perms` 精确匹配（复用 `sysorg` 既有实现）：只有通配授权（如 `system:user:*`）的账号会通过路由权限断言但被服务层拒绝，与 `sysorg` 现状一致，未在本 Issue 调整。
- `pageSize=0` 等边界沿用 `sysorg` 约定（按 Java 默认 `Integer.MAX_VALUE` 处理），未做差分。

### 阻塞

- 无。

## 回滚

只新增 Go 源码、测试与本文，未改 SQL/Java/UI。回滚可整体撤销对应 Squash 提交；隔离库、Redis 库与验证进程在后续真实验收时按 playbook 第 9.1 节创建并在验收后删除。
