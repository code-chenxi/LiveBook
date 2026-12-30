# Go 若依框架接口兼容静态验收（2026-12-05）

> Issue：#317「feat: 完成Go若依框架接口兼容验收」
> 基线：`origin/main` `d783cbe`（#307、#308、#309、#310、#311、#312、#313、#314、#315、#316 与 #327 均已合入）
> 验收方式：**静态代码审查 + 单元测试**。本轮未连接 PostgreSQL/Redis/MinIO，未运行 Docker、真实 HTTP、浏览器或 Playwright。

**本文件不构成「Go 可替换 Java」的结论。** 本轮只核对若依框架接口（认证、用户/角色/部门/岗位/菜单/字典/参数/客户端/公告、监控、OSS、站内消息）。LiveBook 业务接口（`/livebook/**`，manifest 中 173 个）以及媒体端点不属于本文件范围，Go 侧均未实现；因此也不能据此宣称 LiveBook 业务 API 已兼容。

## 1. 方法与口径

清册来源为 [双后端 UI 接口兼容清册](dual-backend-ui-contracts-20261204.md) 与 [scripts/compat/manifest.json](../../scripts/compat/manifest.json)：共 305 个端点（64 前台、109 后台、132 共享）。本表覆盖其中 **132 个共享/框架端点**，含 `GET /livebook/media/{assetId}` 这 1 个 LiveBook 共享支撑端点（非若依框架，单独标注）。

判定方式：

- 逐条读取 `livebook-server-go/internal/httpapi` 的路由注册（`NewHandler` 与各 `register*` 函数），并与 manifest 的 `method + path` 对齐。
- Go 使用 `net/http` 1.22+ 的 `ServeMux` 方法化模式：精确模式、子树前缀（以 `/` 结尾）、`{param}` 单段模式；子树内部再由分派器按方法/路径分支处理。
- 三种状态：**已实现**（路由已注册，会话/权限校验与业务处理存在）、**缺失（404）**（未注册，或分派器显式返回 404）、**误挂**（被通配模式吞掉并以错误语义响应）。本轮发现并修复了 2 个「误挂」，修复后归入「缺失（404）」。
- 「已实现」仅表示代码路径存在，**不等于**真实 HTTP、权限隔离、数据正确性或浏览器页面已通过验收。

## 2. 覆盖统计

| 分组 | manifest 端点 | 已实现 | 缺失（404） |
|---|---:|---:|---:|
| 认证（auth） | 4 | 3 | 1 |
| 用户（system.user） | 21 | 15 | 6 |
| 角色（system.role） | 15 | 8 | 7 |
| 部门（system.dept） | 7 | 7 | 0 |
| 岗位（system.post） | 8 | 8 | 0 |
| 菜单（system.menu） | 9 | 9 | 0 |
| 字典（system.dict） | 15 | 15 | 0 |
| 参数（system.config） | 9 | 9 | 0 |
| 客户端（system.client） | 7 | 6 | 1 |
| 公告（system.notice） | 5 | 5 | 0 |
| 监控（monitor.*） | 14 | 14 | 0 |
| 资源与消息（resource.*） | 17 | 17 | 0 |
| 媒体（livebook.media，非框架） | 1 | 0 | 1 |
| **合计** | **132** | **116** | **16** |

若只统计若依框架端点（排除 `livebook.media`）：**131 个中已实现 116 个（88.5%），缺失 15 个**。缺失端点全部是「未注册并返回 404」，不存在「注册了但没实现」的路径；分派器未命中的子路径也统一 404。

## 3. 端点覆盖表

下表按 manifest 分组列出 132 个端点。「Java 权限」取自 manifest 中 Java Controller 的权限注解（补充核对了类级 `@SaIgnore`）；「Go 权限」取自 Go 路由 guard 或服务层 `Authorize`；「Go 证据」只写文件短名，关键行号见第 8 节。

### 认证（4）

| 方法 | 路径 | Java 权限 | Go 权限 | 状态 | Go 证据 / 说明 |
|---|---|---|---|---|---|
| GET | `/auth/code` | 匿名（类级 @SaIgnore） | 匿名 | 已实现 | handler.go adminCodeHandler |
| POST | `/auth/login` | 匿名（类级 @SaIgnore） | 匿名 | 已实现 | handler.go adminLoginHandler |
| POST | `/auth/logout` | 匿名（类级 @SaIgnore） | 仅令牌 | 已实现 | handler.go adminLogoutHandler |
| POST | `/auth/register` | 匿名（类级 @SaIgnore） | — | 缺失（404） | UI 当前未展示注册入口（login.vue register=false） |

### 用户（21）

| 方法 | 路径 | Java 权限 | Go 权限 | 状态 | Go 证据 / 说明 |
|---|---|---|---|---|---|
| DELETE | `/system/user/{userIds}` | system:user:remove | system:user:remove | 已实现 | sysaccount.go 分派 |
| GET | `/system/user/` | system:user:query | system:user:query | 已实现 | sysaccount.go 分派 |
| GET | `/system/user/authRole/{userId}` | system:user:query | system:user:query | 已实现 | sysaccount.go 分派 |
| GET | `/system/user/deptTree` | system:user:list | system:user:list | 已实现 | sysaccount.go |
| GET | `/system/user/getInfo` | 无（登录即可） | 仅会话 | 已实现 | handler.go |
| GET | `/system/user/list` | system:user:list | system:user:list | 已实现 | sysaccount.go |
| GET | `/system/user/list/dept/{deptId}` | system:user:list | — | 缺失（404） | 按部门查用户未实现 |
| GET | `/system/user/optionselect` | system:user:query | — | 缺失（404） | 未实现；原被 /{userId} 误吞，本 PR 已改为 404 |
| GET | `/system/user/profile` | 无（登录即可） | 仅会话 | 已实现 | admin_client_profile.go |
| GET | `/system/user/unlock/{userId}` | system:user:edit | — | 缺失（404） | 用户解锁未实现 |
| GET | `/system/user/{userId}` | system:user:query | system:user:query | 已实现 | sysaccount.go 分派 |
| POST | `/system/user` | system:user:add | system:user:add | 已实现 | sysaccount.go |
| POST | `/system/user/export` | system:user:export | — | 缺失（404） | 用户导出未实现 |
| POST | `/system/user/importData` | system:user:import | — | 缺失（404） | 用户导入未实现 |
| POST | `/system/user/importTemplate` | 无（登录即可） | — | 缺失（404） | 导入模板下载未实现 |
| PUT | `/system/user` | system:user:edit | system:user:edit | 已实现 | sysaccount.go |
| PUT | `/system/user/authRole` | system:user:edit | system:user:edit | 已实现 | sysaccount.go |
| PUT | `/system/user/changeStatus` | system:user:edit | system:user:edit | 已实现 | sysaccount.go |
| PUT | `/system/user/profile` | 无（登录即可） | 仅会话 | 已实现 | admin_client_profile.go |
| PUT | `/system/user/profile/updatePwd` | 无（登录即可） | 仅会话 | 已实现 | admin_client_profile.go |
| PUT | `/system/user/resetPwd` | system:user:resetPwd | system:user:resetPwd | 已实现 | sysaccount.go |

### 角色（15）

| 方法 | 路径 | Java 权限 | Go 权限 | 状态 | Go 证据 / 说明 |
|---|---|---|---|---|---|
| DELETE | `/system/role/{roleIds}` | system:role:remove | system:role:remove | 已实现 | sysaccount.go |
| GET | `/system/role/authUser/allocatedList` | system:role:list | — | 缺失（404） | 角色分配用户列表未实现 |
| GET | `/system/role/authUser/unallocatedList` | system:role:list | — | 缺失（404） | 角色分配用户列表未实现 |
| GET | `/system/role/deptTree/{roleId}` | system:role:list | system:role:list | 已实现 | sysaccount.go |
| GET | `/system/role/list` | system:role:list | system:role:list | 已实现 | sysaccount.go |
| GET | `/system/role/optionselect` | system:role:query | — | 缺失（404） | 未实现；原被 GET /{roleId} 误吞，本 PR 已改为 404 |
| GET | `/system/role/{roleId}` | system:role:query | system:role:query | 已实现 | sysaccount.go |
| POST | `/system/role` | system:role:add | system:role:add | 已实现 | sysaccount.go |
| POST | `/system/role/export` | system:role:export | — | 缺失（404） | 角色导出未实现 |
| PUT | `/system/role` | system:role:edit | system:role:edit | 已实现 | sysaccount.go |
| PUT | `/system/role/authUser/cancel` | system:role:edit | — | 缺失（404） | 取消授权用户未实现 |
| PUT | `/system/role/authUser/cancelAll` | system:role:edit | — | 缺失（404） | 批量取消授权未实现 |
| PUT | `/system/role/authUser/selectAll` | system:role:edit | — | 缺失（404） | 批量授权未实现 |
| PUT | `/system/role/changeStatus` | system:role:edit | system:role:edit | 已实现 | sysaccount.go |
| PUT | `/system/role/permission` | system:role:edit | system:role:edit | 已实现 | sysaccount.go |

### 部门（7）

| 方法 | 路径 | Java 权限 | Go 权限 | 状态 | Go 证据 / 说明 |
|---|---|---|---|---|---|
| DELETE | `/system/dept/{deptId}` | system:dept:remove | system:dept:remove | 已实现 | sysorg.go |
| GET | `/system/dept/list` | system:dept:list | system:dept:list | 已实现 | sysorg.go |
| GET | `/system/dept/list/exclude/{deptId}` | system:dept:list | system:dept:list | 已实现 | sysorg.go（复用 ListDepts 校验） |
| GET | `/system/dept/optionselect` | system:dept:query | system:dept:query | 已实现 | sysorg.go |
| GET | `/system/dept/{deptId}` | system:dept:query | system:dept:query | 已实现 | sysorg.go |
| POST | `/system/dept` | system:dept:add | system:dept:add | 已实现 | sysorg.go |
| PUT | `/system/dept` | system:dept:edit | system:dept:edit | 已实现 | sysorg.go |

### 岗位（8）

| 方法 | 路径 | Java 权限 | Go 权限 | 状态 | Go 证据 / 说明 |
|---|---|---|---|---|---|
| DELETE | `/system/post/{postIds}` | system:post:remove | system:post:remove | 已实现 | sysorg.go |
| GET | `/system/post/deptTree` | system:post:list | system:post:list | 已实现 | sysorg.go |
| GET | `/system/post/list` | system:post:list | system:post:list | 已实现 | sysorg.go |
| GET | `/system/post/optionselect` | system:post:query | system:post:query | 已实现 | sysorg.go |
| GET | `/system/post/{postId}` | system:post:query | system:post:query | 已实现 | sysorg.go |
| POST | `/system/post` | system:post:add | system:post:add | 已实现 | sysorg.go |
| POST | `/system/post/export` | system:post:export | system:post:export | 已实现 | sysorg.go |
| PUT | `/system/post` | system:post:edit | system:post:edit | 已实现 | sysorg.go |

### 菜单（9）

| 方法 | 路径 | Java 权限 | Go 权限 | 状态 | Go 证据 / 说明 |
|---|---|---|---|---|---|
| DELETE | `/system/menu/cascade/{menuIds}` | system:menu:remove | system:menu:remove + 超管 | 已实现 | admin_menu.go |
| DELETE | `/system/menu/{menuId}` | system:menu:remove | system:menu:remove + 超管 | 已实现 | admin_menu.go |
| GET | `/system/menu/getRouters` | 无（登录即可） | 仅会话 | 已实现 | handler.go |
| GET | `/system/menu/list` | system:menu:list | system:menu:list + 超管 | 已实现 | admin_menu.go |
| GET | `/system/menu/roleMenuTreeselect/{roleId}` | system:menu:query | system:menu:query | 已实现 | admin_menu.go |
| GET | `/system/menu/treeselect` | system:menu:query | system:menu:query | 已实现 | admin_menu.go |
| GET | `/system/menu/{menuId}` | system:menu:query | system:menu:query + 超管 | 已实现 | admin_menu.go |
| POST | `/system/menu` | system:menu:add | system:menu:add + 超管 | 已实现 | admin_menu.go |
| PUT | `/system/menu` | system:menu:edit | system:menu:edit + 超管 | 已实现 | admin_menu.go |

### 字典（15）

| 方法 | 路径 | Java 权限 | Go 权限 | 状态 | Go 证据 / 说明 |
|---|---|---|---|---|---|
| DELETE | `/system/dict/data/{dictCodes}` | system:dict:remove | system:dict:remove | 已实现 | adminsys/handler.go |
| DELETE | `/system/dict/type/refreshCache` | system:dict:remove | system:dict:remove | 已实现 | adminsys/handler.go |
| DELETE | `/system/dict/type/{dictIds}` | system:dict:remove | system:dict:remove | 已实现 | adminsys/handler.go |
| GET | `/system/dict/data/list` | system:dict:list | system:dict:list | 已实现 | adminsys/handler.go |
| GET | `/system/dict/data/type/{dictType}` | 无（登录即可） | 无（登录即可） | 已实现 | adminsys/handler.go |
| GET | `/system/dict/data/{dictCode}` | system:dict:query | system:dict:query | 已实现 | adminsys/handler.go |
| GET | `/system/dict/type/list` | system:dict:list | system:dict:list | 已实现 | adminsys/handler.go |
| GET | `/system/dict/type/optionselect` | 无（登录即可） | 无（登录即可） | 已实现 | adminsys/handler.go |
| GET | `/system/dict/type/{dictId}` | system:dict:query | system:dict:query | 已实现 | adminsys/handler.go |
| POST | `/system/dict/data` | system:dict:add | system:dict:add | 已实现 | adminsys/handler.go |
| POST | `/system/dict/data/export` | system:dict:export | system:dict:export | 已实现 | adminsys/handler.go |
| POST | `/system/dict/type` | system:dict:add | system:dict:add | 已实现 | adminsys/handler.go |
| POST | `/system/dict/type/export` | system:dict:export | system:dict:export | 已实现 | adminsys/handler.go |
| PUT | `/system/dict/data` | system:dict:edit | system:dict:edit | 已实现 | adminsys/handler.go |
| PUT | `/system/dict/type` | system:dict:edit | system:dict:edit | 已实现 | adminsys/handler.go |

### 参数（9）

| 方法 | 路径 | Java 权限 | Go 权限 | 状态 | Go 证据 / 说明 |
|---|---|---|---|---|---|
| DELETE | `/system/config/refreshCache` | system:config:remove | system:config:remove | 已实现 | adminsys/handler.go |
| DELETE | `/system/config/{configIds}` | system:config:remove | system:config:remove | 已实现 | adminsys/handler.go |
| GET | `/system/config/configKey/{configKey}` | 无（登录即可） | 无（登录即可） | 已实现 | adminsys/handler.go |
| GET | `/system/config/list` | system:config:list | system:config:list | 已实现 | adminsys/handler.go |
| GET | `/system/config/{configId}` | system:config:query | system:config:query | 已实现 | adminsys/handler.go |
| POST | `/system/config` | system:config:add | system:config:add | 已实现 | adminsys/handler.go |
| POST | `/system/config/export` | system:config:export | system:config:export | 已实现 | adminsys/handler.go |
| PUT | `/system/config` | system:config:edit | system:config:edit | 已实现 | adminsys/handler.go |
| PUT | `/system/config/updateByKey` | system:config:edit | system:config:edit | 已实现 | adminsys/handler.go |

### 客户端（7）

| 方法 | 路径 | Java 权限 | Go 权限 | 状态 | Go 证据 / 说明 |
|---|---|---|---|---|---|
| DELETE | `/system/client/{ids}` | system:client:remove | system:client:remove | 已实现 | admin_client_profile.go |
| GET | `/system/client/list` | system:client:list | system:client:list | 已实现 | admin_client_profile.go |
| GET | `/system/client/{id}` | system:client:query | system:client:query | 已实现 | admin_client_profile.go |
| POST | `/system/client` | system:client:add | system:client:add | 已实现 | admin_client_profile.go |
| POST | `/system/client/export` | system:client:export | — | 缺失（404） | #312 明确暂不交付 |
| PUT | `/system/client` | system:client:edit | system:client:edit | 已实现 | admin_client_profile.go |
| PUT | `/system/client/changeStatus` | system:client:edit | system:client:edit | 已实现 | admin_client_profile.go |

### 公告（5）

| 方法 | 路径 | Java 权限 | Go 权限 | 状态 | Go 证据 / 说明 |
|---|---|---|---|---|---|
| DELETE | `/system/notice/{noticeIds}` | system:notice:remove | system:notice:remove | 已实现 | admin_notify 服务层 |
| GET | `/system/notice/list` | system:notice:list | system:notice:list | 已实现 | admin_notify 服务层 |
| GET | `/system/notice/{noticeId}` | system:notice:query | system:notice:query | 已实现 | admin_notify 服务层 |
| POST | `/system/notice` | system:notice:add | system:notice:add | 已实现 | admin_notify 服务层 |
| PUT | `/system/notice` | system:notice:edit | system:notice:edit | 已实现 | admin_notify 服务层 |

### 监控（14）

| 方法 | 路径 | Java 权限 | Go 权限 | 状态 | Go 证据 / 说明 |
|---|---|---|---|---|---|
| DELETE | `/monitor/loginInfo/clean` | monitor:logininfo:remove | monitor:logininfo:remove | 已实现 | admin_monitor.go |
| DELETE | `/monitor/loginInfo/{infoIds}` | monitor:logininfo:remove | monitor:logininfo:remove | 已实现 | admin_monitor.go |
| DELETE | `/monitor/online/myself/{tokenId}` | 无（登录即可） | 仅会话 | 已实现 | admin_monitor.go |
| DELETE | `/monitor/online/{tokenId}` | monitor:online:forceLogout | monitor:online:forceLogout | 已实现 | admin_monitor.go |
| DELETE | `/monitor/operlog/clean` | monitor:operlog:remove | monitor:operlog:remove | 已实现 | admin_monitor.go |
| DELETE | `/monitor/operlog/{operIds}` | monitor:operlog:remove | monitor:operlog:remove | 已实现 | admin_monitor.go |
| GET | `/monitor/cache` | monitor:cache:list | monitor:cache:list | 已实现 | admin_monitor.go |
| GET | `/monitor/loginInfo/list` | monitor:logininfo:list | monitor:logininfo:list | 已实现 | admin_monitor.go |
| GET | `/monitor/loginInfo/unlock/{userName}` | monitor:logininfo:unlock | monitor:logininfo:unlock | 已实现 | admin_monitor.go |
| GET | `/monitor/online` | 无（登录即可） | 仅会话 | 已实现 | admin_monitor.go |
| GET | `/monitor/online/list` | monitor:online:list | monitor:online:list | 已实现 | admin_monitor.go |
| GET | `/monitor/operlog/list` | monitor:operlog:list | monitor:operlog:list | 已实现 | admin_monitor.go |
| POST | `/monitor/loginInfo/export` | monitor:logininfo:export | monitor:logininfo:export | 已实现 | admin_monitor.go |
| POST | `/monitor/operlog/export` | monitor:operlog:export | monitor:operlog:export | 已实现 | admin_monitor.go |

### 资源与消息（17）

| 方法 | 路径 | Java 权限 | Go 权限 | 状态 | Go 证据 / 说明 |
|---|---|---|---|---|---|
| DELETE | `/resource/oss/config/{ossConfigIds}` | system:ossConfig:remove | system:ossConfig:remove | 已实现 | oss.go |
| DELETE | `/resource/oss/{ossIds}` | system:oss:remove | system:oss:remove | 已实现 | oss.go |
| GET | `/resource/message` | 无（登录即可） | 仅会话（SSE 可走查询参数凭据） | 已实现 | admin_notify.go |
| GET | `/resource/message/box` | 无（登录即可） | 仅会话 | 已实现 | admin_notify.go |
| GET | `/resource/message/close` | 匿名（`@SaIgnore`） | 仅会话（可走查询参数凭据） | 已实现 | admin_notify.go |
| GET | `/resource/message/page` | 无（登录即可） | 仅会话 | 已实现 | admin_notify.go |
| GET | `/resource/message/unreadCount` | 无（登录即可） | 仅会话 | 已实现 | admin_notify.go |
| GET | `/resource/oss/config/list` | system:ossConfig:list | system:ossConfig:list | 已实现 | oss.go |
| GET | `/resource/oss/config/{ossConfigId}` | system:ossConfig:list | system:ossConfig:list | 已实现 | oss.go |
| GET | `/resource/oss/download/{ossId}` | system:oss:download | system:oss:download | 已实现 | oss.go |
| GET | `/resource/oss/list` | system:oss:list | system:oss:list | 已实现 | oss.go |
| GET | `/resource/oss/listByIds/{ossIds}` | system:oss:query | system:oss:query | 已实现 | oss.go |
| POST | `/resource/message/read` | 无（登录即可） | 仅会话 | 已实现 | admin_notify.go |
| POST | `/resource/oss/config` | system:ossConfig:add | system:ossConfig:add | 已实现 | oss.go |
| POST | `/resource/oss/upload` | system:oss:upload | system:oss:upload | 已实现 | oss.go |
| PUT | `/resource/oss/config` | system:ossConfig:edit | system:ossConfig:edit | 已实现 | oss.go |
| PUT | `/resource/oss/config/changeStatus` | system:ossConfig:edit | system:ossConfig:edit | 已实现 | oss.go |

### 媒体（1）

| 方法 | 路径 | Java 权限 | Go 权限 | 状态 | Go 证据 / 说明 |
|---|---|---|---|---|---|
| GET | `/livebook/media/{assetId}` | 匿名 | — | 缺失（404） | LiveBook 业务/共享媒体，不属若依框架验收范围 |

## 4. 权限串核对

结论：**116 个已实现端点的权限串与 Java 注解逐条一致**；未实现端点无 Go 权限可核对。核对范围包括 `system:*`、`monitor:*`、`system:oss*` 与无权限端点。

| 核对点 | Java 行为 | Go 实现 | 证据 |
|---|---|---|---|
| 超管组合 | 菜单列表/详情/增删改/删除要求超管角色 + 对应 `system:menu:*` | `requireAdminPermission` 同时校验角色与权限串 | [admin_menu.go](../../livebook-server-go/internal/httpapi/admin_menu.go)、`TestAdminMenuRoutesRejectMissingPermissions` |
| 无权限端点 | 字典 `optionselect`、字典数据 `type/{dictType}`、参数 `configKey/{key}`、`profile/**`、`getInfo`、`getRouters`、消息、本人在线会话只要求登录 | 只挂 `RequireAdminSession`，不校验权限串 | [handler.go](../../livebook-server-go/internal/httpapi/handler.go)、[adminsys/handler.go](../../livebook-server-go/internal/adminsys/handler.go)、[admin_client_profile.go](../../livebook-server-go/internal/httpapi/admin_client_profile.go) |
| 部门排除子树 | `system:dept:list` | `ExcludeChildDepts` 复用 `ListDepts`，由后者校验 `system:dept:list` | [sysorg/service.go](../../livebook-server-go/internal/sysorg/service.go) |
| 公告 | `system:notice:list/query/add/edit/remove` | 服务层按端点校验同名字符串 | [adminnotify/service.go](../../livebook-server-go/internal/adminnotify/service.go) |
| 监控 | `monitor:logininfo:*`、`monitor:operlog:*`、`monitor:online:list`、`monitor:online:forceLogout`、`monitor:cache:list` | 服务层 `requirePermission`；本人在线会话与 `myself` 不要求权限 | [adminmonitor/service.go](../../livebook-server-go/internal/adminmonitor/service.go) |
| OSS | `system:ossConfig:*`、`system:oss:*` | 路由 guard 使用相同常量 | [httpapi/oss.go](../../livebook-server-go/internal/httpapi/oss.go) |
| 认证 | 类级 `@SaIgnore`，`/auth/**` 不要求登录 | `code`/`login` 匿名；`logout` 只读令牌、不强制会话 | [AuthController.java](../../livebook-server-java/livebook-admin/src/main/java/org/dromara/web/controller/AuthController.java)、[httpapi/admin.go](../../livebook-server-go/internal/httpapi/admin.go) |

差异与说明：

- `GET /resource/message/close` 在 Java 侧标注 `@SaIgnore`（免鉴权进入），方法内部仍读取当前登录态；Go 侧要求有效会话，未登录返回 401。UI 调用时始终携带令牌，因此页面行为一致，但匿名语义比 Java 严格。
- 权限判定是静态对照；本轮未用受限账号做真实 403 验证，单测使用 fake 权限读取器覆盖 403 分支。

## 5. R 包络、分页与长整数

| 契约 | Java | Go | 证据 |
|---|---|---|---|
| 四字段包络 | `code`、`msg`、`data`、`page`（`R.getPage()` 序列化） | `contract.Response` 固定四字段；失败时 `data`/`page` 为 `null` | [contract/response.go](../../livebook-server-go/internal/contract/response.go)、`TestOrdinaryResponseIncludesJavaPageProperty`、`TestFailureSeparatesBusinessCodeFromData` |
| 分页 | `data` 为 `PageResult{rows,total}`，顶层 `page` 与 `data` 相等；空集合为 `[]` | `contract.Page[T]` 保证 `rows` 非 `null`，`Success` 在检测到分页类型时把 `page` 指向同一对象 | 同文件、`TestPageIsNestedAndMirroredLikeJava`、`TestSysAccountUserListEnvelope`、`TestMonitorLoginInfoPageShapeAndLongIDs` |
| 长整数 | `Long`/`BigInteger` 在 `[-9007199254740991,9007199254740991]` 内输出数字，越界输出字符串 | `contract.Long` 按同一边界编码；各 VO 主键/外键字段使用该类型（用户、角色、菜单、监控、公告、字典、参数、OSS、客户端、组织树） | `TestLongMatchesJavaSafeIntegerBoundaries`、`TestAdminMenuLongIDsSerializeAsStrings` |
| HTTP 与业务码分离 | HTTP 状态与 `code` 独立，未登录可为 HTTP 200 + `code:401` | 同左，业务失败统一 HTTP 200 + 业务码 | `TestAdminRoutesRequireSession` 等 |

局限：本轮没有对每个 DTO 做字段级 JSON 差分，也没有核对时间格式、`BigDecimal`、警告码 601 等全部细节；这些需要真实双后端取样（manifest 的 `model_refs` 可作下一步依据）。

## 6. 业务码与 HTTP 状态映射

| 场景 | Go 输出 | 代码位置 | 单测证据 |
|---|---|---|---|
| 未登录/令牌失效 | HTTP 200，`code:401`，`msg:"登录状态异常，请重新登录"` | [admin.go](../../livebook-server-go/internal/httpapi/admin.go) `RequireAdminSession`、`adminUnauthorized` | `TestAdminRoutesRequireSession`、`TestSysOrgRoutesRequireSession`、`TestMonitorRoutesRequireSession` |
| 无权限 | HTTP 200，`code:403`，`msg:"没有访问权限，请联系管理员授权"` | `adminForbidden` 或模块 `ErrForbidden` 映射 | `TestAdminMenuRoutesRejectMissingPermissions`、`TestSysOrgForbiddenMapsToBusiness403`、`TestMonitorPermissionDeniedKeepsJavaEnvelope` |
| 未实现路径/未知子路径 | HTTP 404，`code:404`，`msg:"接口不存在"` | 根 `/` 兜底、`adminNotFound`、`notFound` | `TestHealthAndMissingBusinessRoutes`、`TestAdminMenuUnknownRoutesStayHidden`、`TestMonitorUnsupportedPathsStay404`、`TestSysAccountUnknownRoutesStayHidden`、`TestSysAccountUnimplementedOptionselectStaysHidden` |
| 方法不支持 | HTTP 405，`code:405`，带 `Allow` 头 | `allowed`/`allow`/`methodNotAllowed` | `TestMonitorMethodNotAllowed`、`TestSysAccountUnknownRoutesStayHidden`（405 分支） |
| 业务参数/冲突 | HTTP 200，`code:500`，沿用 Java 文案 | 各模块 `BusinessError`/`Failure` 映射 | `TestAdminMenuWriteFailuresKeepJavaEnvelope`、`TestSysOrgBusinessErrorKeepsJavaEnvelope`、`TestSysAccountBusinessFailuresKeepEnvelope` |
| 依赖不可用 | HTTP 503，`code:503` | `adminUnavailable`、各模块 unavailable | `TestAdminSessionDependencyFailureIs503`、`TestMonitorDependencyFailureIs503` |
| OSS 下载 | 206 + `Content-Range`；越界 416；对象不存在 404 | [oss.go](../../livebook-server-go/internal/httpapi/oss.go) | `TestOSSDownloadStreamsRangeHeaders`、`TestOSSDownloadErrorsAndUnsatisfiableRange` |

需要注意的未验证差异：

- Java 对未知路径与 405 的响应体由 Spring 默认错误处理决定，可能不是 `R{code,msg,data,page}`；Go 统一返回 R 包络。HTTP 状态码一致，响应体形态需真实环境确认后再决定是否对齐。
- Go 的 404/405 是代码常量，未与 Java `GlobalExceptionHandler` 的文案逐字对比。

## 7. 缺口清单与解除条件

| 方法 | 路径 | UI 影响 | 解除条件 |
|---|---|---|---|
| GET | `/system/user/list/dept/{deptId}` | 部门管理「查看用户」调用 `listUserByDeptId`，Go 下 404 | 实现按部门查用户并校验 `system:user:list`，补单测与真实请求 |
| GET | `/system/user/optionselect` | `UserSelect` 组件在有默认选中时调用；当前视图未直接引用 | 实现按 `userIds`/`excludeUserIds` 返回选项；在此之前保持 404 |
| GET | `/system/user/unlock/{userId}` | 用户管理「解锁」按钮 | 实现登录失败计数解锁，校验 `system:user:edit` |
| POST | `/system/user/export` | 用户管理「导出」按钮 | 生成 XLSX，校验 `system:user:export` |
| POST | `/system/user/importData` | 用户管理「导入」 | multipart 解析、校验与事务写入，校验 `system:user:import` |
| POST | `/system/user/importTemplate` | 用户管理「下载模板」 | 返回模板 XLSX，登录即可 |
| GET | `/system/role/optionselect` | `RoleSelect` 组件在有默认选中时调用；当前视图未直接引用 | 实现按 `roleIds` 返回选项；在此之前保持 404 |
| GET | `/system/role/authUser/allocatedList` | 角色「分配用户」页的已分配列表 | 实现分页查询，校验 `system:role:list` |
| GET | `/system/role/authUser/unallocatedList` | 角色「选择用户」页的未分配列表 | 同上 |
| PUT | `/system/role/authUser/cancel` | 取消单个用户授权 | 写入 `sys_user_role`，校验 `system:role:edit` |
| PUT | `/system/role/authUser/cancelAll` | 批量取消授权 | 同上 |
| PUT | `/system/role/authUser/selectAll` | 批量授权 | 同上 |
| POST | `/system/role/export` | 角色管理「导出」按钮 | 生成 XLSX，校验 `system:role:export` |
| POST | `/system/client/export` | 客户端管理「导出」按钮 | #312 已明确暂不交付；按需单独立 Issue |
| POST | `/auth/register` | `/register` 路由存在，但登录页 `register=false`，当前无入口 | 注册流程、验证码与账号池边界单独评审后实现 |
| GET | `/livebook/media/{assetId}` | LiveBook 业务媒体，非若依框架 | 由 LiveBook 业务兼容阶段实现 |

其中「分配用户」「未分配用户」「取消/批量授权」是角色页真实交互路径（`src/views/system/role/authUser.vue`、`selectUser.vue`），在 Go 目标下会直接 404；因此**当前 UI 仍不能整体切换到 Go**。消息接口还受 `sys_message_read` DDL（#263）未合入影响，新库上返回 503，属环境前置条件而非路由缺口。

## 8. 本轮发现并修复的接线缺陷

**缺陷：两个 `optionselect` 被 `/{id}` 通配误吞。** 修复前：

- `GET /system/user/optionselect` 落入 `/system/user/` 分派的单段通配，被当作 `userId`，返回 HTTP 200 + `code:500`「请求参数类型不匹配……'optionselect'」。
- `GET /system/role/optionselect` 落入 `GET /system/role/{roleId}`，同样返回业务 500。

这与 #311 实施记录「这些端点保持 404，不冒充已交付」相矛盾，也会让 UI 在调用时拿到误导性的参数错误。修复内容：

- [sysaccount.go](../../livebook-server-go/internal/httpapi/sysaccount.go) `sysAccountUserDispatcher` 对 `optionselect` 单段显式 `adminNotFound`。
- 同文件为 `GET /system/role/optionselect` 注册精确 404 路由，避免被 `{roleId}` 吞掉；其余单段路径（如 `GET /system/role/export`）仍按 Java 的 `roleId` 绑定返回业务 500。
- 新增 `TestSysAccountUnimplementedOptionselectStaysHidden`，先失败后通过；覆盖两个路径均为 HTTP 404 + `code:404`。

关键注册位置：`livebook-server-go/internal/httpapi/handler.go:81`（`NewHandler`）、`internal/httpapi/sysaccount.go:64`（用户/角色）、`internal/httpapi/sysorg.go:40`（组织）、`internal/httpapi/admin_menu.go:96`（菜单）、`internal/adminsys/handler.go:35`（字典/参数）、`internal/httpapi/admin_monitor.go:41`（监控）、`internal/httpapi/admin_notify.go:52`（公告消息）、`internal/httpapi/oss.go:50`（OSS）、`internal/httpapi/admin_client_profile.go:59`（客户端与个人资料）。

复核结果：除上述两处外，未发现其它已注册但未实现的路由、权限串拼写错误或 `/system/**`、`/monitor/**`、`/resource/**` 级通配误挂。根 `/` 兜底确保所有未注册路径返回 404。

## 9. 验证记录

### 已验证

- `gofmt -w cmd internal`：无输出，格式干净。
- `go vet ./...`：通过。
- `go test -count=1 ./...`：全部包通过（含新增 `TestSysAccountUnimplementedOptionselectStaysHidden`）。
- `go build ./...`：通过。
- 静态核对：manifest 132 个共享端点逐条比对 Go 路由；116 个已实现、16 个缺失；缺失项在代码层确认返回 404。
- 权限静态核对：116 个已实现端点的 Go 权限串与 Java 注解一致；无权限端点按 Java 保持「只要求登录」。
- 编码/格式：本文件 UTF-8、LF；表格列数一致；新增文档链接均指向仓库内路径。

### 未验证

- **真实环境验收全部未做**，原因：用户明确要求本轮仅代码审查，不连接数据库/Redis/MinIO，不跑 Docker、真实 HTTP、浏览器或 Playwright。
- 因此未验证：Java/Go 成功响应逐字段差分、受限账号真实 403、分页真实数据、长整数在真实 snowflake ID 上的线格式、401/403/404/405 的 Java 侧响应体、token/权限/路由/字典缓存的切换清理、部署行为。
- 未执行 `go test -race`、Docker `test`/`runtime` 构建、真实 SQL 迁移与浏览器页面走查。

### 阻塞

无代码层阻塞。真实环境验收的解除条件：

1. 在独立验证库、独立 Redis 库序号与独立对象前缀上启动 Go 服务；
2. 用同一 UI 实例分别连接 Java/Go，执行登录、菜单、用户/角色/部门/岗位、字典/参数、公告/消息、监控与 OSS 主路径；
3. 逐端点记录 HTTP 状态、业务码、`code/msg/data/page`、分页与长整数字段，并与 Java 取样差分；
4. 用受限账号验证 403、未登录 401、未知路径 404、错误方法 405；
5. 浏览器走通主路径、空态与异常态，截图存 `.ai-out/`。

在此之前，M17 只能声明「框架接口静态覆盖 116/131」，不能声明 Go 后端已完成若依框架兼容。

## 10. 结论

- 若依框架与共享支撑端点：**116/131 已实现（88.5%）**，缺失 15 个；另有 `livebook.media` 1 个非框架端点未实现。
- 已实现端点的路由边界、权限串、R 包络、分页、长整数与错误码映射在代码与单测层面对齐 Java；未实现端点均以 404 暴露，不冒充已交付。
- 本轮修复了 2 个 `optionselect` 被通配误吞的接线缺陷，未新增业务模块，未改 Java/UI，未做按路径回退。
- 真实环境兼容仍未验收，PR 保持未合并，等待独立审查与后续真实环境验收。
