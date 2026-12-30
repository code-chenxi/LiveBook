# Go 后端 Gin 分层重构记录（#360）

日期：2026-12-07
状态：代码层重构完成，行为保持不变

## 目标

`livebook-server-go` 已交付约 1.7 万行代码，但组织形态存在明显问题：`internal/httpapi` 单包平铺 31 个文件、`internal/app/server.go` 手工装配膨胀、`storage/postgres` 出现 1354 行巨型文件、`admin*`/`sys*` 命名双轨、路由依赖手写 `httpserveMux` 分派。

本轮按 Spring Boot 的 Controller/Service/Repository 形态重组目录，并引入 Gin 作为 HTTP 框架。**只搬代码、不改行为**：对外路径、状态码、`code/msg/data/page` 包络、权限串、会话键与错误语义全部保持。

## 结构调整

| 原位置 | 新位置 |
|---|---|
| `internal/httpapi`（全部业务 handler） | `internal/web/<域>`（admin、menu、sysaccount、sysorg、system、oss、monitor、notify、clientprofile） |
| `internal/httpapi` 会话/权限中间件 | `internal/web/middleware` |
| `internal/httpapi` 的 `WriteJSON`、`allowed`、`nilDependency` 等 | `internal/httpkit` |
| `internal/httpapi` 的 XLSX 工具与导出适配 | `internal/web/xlsx` |
| `internal/app` 装配与生命周期 | `internal/bootstrap` |
| `internal/httpapi` 的 `NewHandler`/`Option` 装配 | `web.NewHandler` + 各域 `Register` |
| `storage/postgres/sysaccount.go`（1354 行） | `sysaccount.go` + `sysaccount_roles.go` |
| `storage/postgres/sysorg.go`（928 行） | `sysorg_dept.go` + `sysorg_post.go` |
| `storage/postgres/admin_sys.go`（642 行） | `dict.go` + `config.go` |
| 测试共享 fake | `internal/webtest`（只被测试引用） |

依赖方向：`cmd → bootstrap → web/域 → 领域服务 → storage → platform`；`web` 根包只依赖 `httpkit`/`reqctx`/`contract`，不反向依赖域包。

## Gin 接入方式

- `web.NewHandler` 创建 `gin.New()`，关闭调试输出，启用 `HandleMethodNotAllowed`，注册健康路由与 JSON 404/405 兜底，最外层仍套 `reqctx.Middleware`（请求 ID、访问日志、panic 收敛）。
- 各业务域通过 `Register(router *gin.Engine, options)` 挂载；依赖缺失时函数内部短路，相关路径保持 404。
- 路径参数与方法精确匹配语义依赖 `http.ServeMux`，因此各域在内部建 `ServeMux` 承载原路由，再用 Gin 的 `Any(前缀)` 与 `Any(前缀/*rest)` 转交。这样既保留原 404/405 语义，也避免 Gin 路由树「静态段 + catch-all」冲突。
- 未显式 `WriteHeader` 的流式/导出 handler 状态码正确：请求命中真实 Gin 路由，不会落入 `NoRoute` 的 `serveError` 预置 404。

## 验证

在隔离工作区 `360-chore-Go后端架构调整为Gin分层组织-20261207` 执行：

- `gofmt -l .` 为空；
- `go vet ./...` 无输出；
- `go test -count=1 ./...` 全部包通过（含 `internal/web/...` 各域路由测试）；
- `CGO_ENABLED=1 go test -race -count=1 ./...` 通过；
- `go build -trimpath -buildvcs=false -o .ai-out/livebook-server-go ./cmd/server` 成功；
- `docker build --target test` 与 `--target runtime` 成功。

## 后续迭代（不在本记录范围）

- 各域 handler 逐步改为原生 `gin.HandlerFunc`（`c.Param`/`c.ShouldBindJSON`），退出内部 `ServeMux` 桥接。
- 统一 `admin*`/`sys*` 包名为业务域名词。
- 继续补齐前台与后台未交付业务接口。

关联 Issue：`#360`。
