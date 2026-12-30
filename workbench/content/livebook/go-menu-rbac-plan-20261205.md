# Go 若依权限菜单与动态路由实施记录（2026-12-05）

Issue #309；实现基线 `2df0058`（#308 后台登录与会话）。同一份 UI 通过配置连接 Java 或 Go，本增量补齐后台「角色权限 → 动态菜单 → 按钮权限 → 菜单管理」闭环，`/system/menu/**` 全部按当前 UI 实际调用的端点逐条开放。

## 1. 范围与结构边界

- 复用 #308 的 `internal/adminconsole` Router/Meta 复刻与 `RequireAdminSession`，**不重写也不重复注册** `/system/menu/getRouters`。
- 新增三个职责单一的包，避免把菜单、权限、HTTP 细节混进既有包：
  | 包 | 职责 |
  |---|---|
  | `internal/adminperm` | 解析账号权限串/角色串（超管规则、不缓存）、复刻 Sa-Token 通配匹配 |
  | `internal/adminmenu` | 菜单列表/树/角色菜单树、菜单新增/修改/删除、级联删除与 Java 同款校验 |
  | `internal/storage/postgres`（`admin_menu.go`） | 读写权威 `sys_menu` / `sys_role_menu`，不做缓存 |
- `internal/httpapi/admin_menu.go` 负责端点注册、权限中间件与请求/响应映射；`handler.go` 只新增一个带注释的注册块与一个 option 字段，`app/server.go` 只新增字段与构造代码。
- 不改 `livebook-server-java/`、`livebook-ui/`、`sql/postgres/`；验证期间不在共享 `livebook` 库执行 DDL、迁移或清表。

## 2. 端点与权限矩阵

| 方法与路径 | Java 注解 | Go 判定 |
|---|---|---|
| `GET /system/menu/list` | `@SaCheckRole(superadmin)` + `system:menu:list` | 会话 + 超管角色 + 权限 |
| `GET /system/menu/{menuId}` | 同上 + `system:menu:query` | 会话 + 超管角色 + 权限 |
| `GET /system/menu/treeselect` | `system:menu:query` | 会话 + 权限 |
| `GET /system/menu/roleMenuTreeselect/{roleId}` | `system:menu:query` | 会话 + 权限 |
| `POST /system/menu` | 超管角色 + `system:menu:add` | 会话 + 超管角色 + 权限 |
| `PUT /system/menu` | 超管角色 + `system:menu:edit` | 会话 + 超管角色 + 权限 |
| `DELETE /system/menu/{menuId}` | 超管角色 + `system:menu:remove` | 会话 + 超管角色 + 权限 |
| `DELETE /system/menu/cascade/{menuIds}` | 超管角色 + `system:menu:remove` | 会话 + 超管角色 + 权限 |
| `GET /system/menu/getRouters` | 仅登录 | 已由 #308 注册，本 Issue 不重复声明 |

- 不使用 `/system/**` 通配；`/system/menu/` 子树内按方法 + 路径精确分派，未命中的两段以上路径统一返回 HTTP 404 与 `code 404`，方法不符返回 HTTP 405。
- 单段路径与 Java 一致地落到 `/{menuId}`，因此 `GET /system/menu/export` 返回的是 `menuId` 类型不匹配业务错误，而不是 404。

## 3. 权限解析

- 超管（`userID == 1761100000000000001`）固定得到 `*:*:*` 与 `superadmin`，不查库，与 `LoginHelper` 一致。
- 其他账号每次请求读取 `sys_menu.perms`（经 `sys_role_menu` / `sys_user_role`，角色 `status = '0'`）与 `sys_role.role_key`，**不缓存**，因此停用角色、撤销菜单授权后下一次请求立即生效。
- 通配复刻 Sa-Token `vagueMatch`：先全等，含 `*` 时按通配匹配（`*` 匹配任意长度字符，但仍受字面冒号约束，`*:*:*` 不会匹配不含冒号的字符串）。
- 失败语义与 Java 一致：无会话 HTTP 200 / `code 401`；缺权限或非超管角色 HTTP 200 / `code 403` / `msg`「没有访问权限，请联系管理员授权」；依赖故障 HTTP 503。

## 4. 响应契约

- `SysMenuVo` 字段与 Java 一致，空值保留 `null`，`children` 始终是数组；`menuId`/`parentId`/`createDept` 走 `BigNumberSerializer` 规则（绝对值大于 `9007199254740991` 输出字符串，否则数字）。
- `treeselect` 与 `roleMenuTreeselect.menus` 复刻 hutool `Tree<Long>` 的实际键集合：`id`、`parentId`、`label`、`weight`、`menuType`、`icon`、`visible`、`status`、`children`。行为细节也按 hutool 复刻：根集合取**首行** `parentId`，父节点不在列表中的节点被丢弃，`children` 只在非空时出现。
- `roleMenuTreeselect` 的 `checkedKeys` 复刻 `selectMenuListByRoleId`：角色 `menu_check_strictly = true` 时剔除自身也是父节点的菜单，否则返回全部授权菜单。
- 全部响应保留 `page` 字段，非分页为 `null`；写操作成功返回 `code 200` / `msg 操作成功` / `data null`。

## 5. 写入语义

- 新增只写显式提供的列，其余列沿用数据库默认值（与 MyBatis-Plus `insert` 跳过 null 一致）；`create_by`/`update_by` 取会话用户，`create_dept` 取该用户 `sys_user.dept_id`，时间由数据库生成。
- 修改只改非空字段并刷新 `update_by`/`update_time`，影响行数为 0 时返回 `code 500` /「操作失败」（对齐 `toAjax(0)`）。
- 校验顺序与消息完全对齐 Controller：名称唯一 → 外链地址 → 上级不能选自己 → 路由/名称唯一；「存在子菜单,不允许删除」「菜单已分配,不允许删除」使用 `code 601`。
- 级联删除在单事务内删除 `sys_menu` 与 `sys_role_menu`，复刻 Java `@Transactional` 的 `deleteMenuById(Collection)`。

## 6. 实现期发现并修复的缺陷

开发期自检与一次性本地取样（未纳入本轮交付验证口径）暴露了以下实现/既有缺陷，均已修复并补单测：

1. **非超管 `getRouters` 在 PostgreSQL 上必然失败**（#308 遗留）：`SELECT DISTINCT` 的 `ORDER BY` 使用了未出现在选择列表中的原始列，PostgreSQL 报 `for SELECT DISTINCT, ORDER BY expressions must appear in select list`。改为 `ORDER BY m.parent_id, COALESCE(m.order_num, 0)`，与非超管动态路由直接相关，故在本 Issue 修复。
2. 菜单名称唯一查询的 `$3 = 0` 让 PostgreSQL 把参数推断成 `integer`，雪花 ID 越界；改为 `$3 = 0::bigint`。
3. 新增菜单的列数与占位符数量不一致（`create_dept` 复用操作人参数的写法计数错误），抽出 `adminMenuInsertStatement` 并加「列数 = 占位符数」单测。
4. `roleMenuTreeselect` 的 `DISTINCT` 排序缺少 `order_num`，同样触发 PostgreSQL 限制。

## 7. 验证记录

本轮按用户要求只做代码审查，验证范围为格式、静态检查、单元测试与编译。

### 已验证

- `cd livebook-server-go && gofmt -w cmd internal`：无输出（`gofmt -l` 为空）。
- `go vet ./...`：无输出。
- `go test -count=1 ./...`：全部包通过（含新增 `adminperm`、`adminmenu`、`httpapi` 菜单用例与 `postgres` SQL 形状/接线用例）。
- `go build ./...`：通过。

### 未验证

- 真实 PostgreSQL / Redis / HTTP / 浏览器：用户要求本轮仅代码审查，未纳入交付验证；接口契约以 Java 源码与 `scripts/compat/manifest.json` 为依据。

### 阻塞

无。

## 8. 已知差异

- 查询参数类型错误（如 `?parentId=abc`）：Java 走 BindException，`msg` 为字段级英文长文；Go 返回 `code 500` /「请求参数格式错误」。路径参数错误完全对齐 Java 的「请求参数类型不匹配，参数[...]要求类型为：'java.lang.Long'，但输入值为：'...'」。
- 角色不存在时 Java 抛空指针并转成带随机错误编号的系统异常；Go 返回 `code 500` /「发生系统异常，请联系管理员」，不复刻随机编号。
- Java `@RepeatSubmit` 的重复提交拦截未实现。
- Java `@Log` 操作日志未实现（审计日志属 #316）。

## 9. 浏览器验证

未执行：按用户要求本轮仅代码审查，未启动 UI 或浏览器。

## 10. 回滚

本增量只新增 Go 包与 `admin_menu.go`，并修改 `handler.go`/`server.go` 的挂载点与 `admin_console.go` 的两条 SQL 排序；回滚为撤销对应 Squash 提交。菜单写操作只在运行期写 `sys_menu`/`sys_role_menu`，回滚代码不影响既有数据。未合并、Issue 未关闭前保留本 Issue worktree 与分支。
