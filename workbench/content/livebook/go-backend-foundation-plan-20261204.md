# Go 兼容后端服务基础实施计划

> 关联 Issue：#276；日期：2026-12-04。
> 用户确认：Java 与 Go 两套后端并存，同一份 UI 可选择连接任意一套，两套服务可同时运行。

**目标：** 建立可独立运行和验证的 Go 后端基础，为后续接口兼容提供响应与启动约束。

**架构：** 使用 Go 标准库实现 HTTP 服务、明确的命令行配置、进程存活检查与优雅停止。业务接口按后续 Issue 分域交付；本阶段不更改 UI 入口或共享存储。Go 兼容范围包含管理后台，按已合入的双后端方案分阶段补齐。

**技术栈：** Docker 中已实测的 Go 1.27.4、标准库、多阶段镜像；不新增第三方依赖。

## 全局约束与事实来源

- 所有代码位于 `livebook-server-go/`，与 Java 并存；前端和数据库模型保持当前版本。
- 普通响应以 [R.java](../../livebook-server-java/livebook-common/livebook-common-core/src/main/java/org/dromara/common/core/domain/R.java) 为准，包括 `getPage()` 产生的顶层 `page`；分页以 [PageResult.java](../../livebook-server-java/livebook-common/livebook-common-core/src/main/java/org/dromara/common/core/domain/PageResult.java) 为准。
- 长整数以 [BigNumberSerializer.java](../../livebook-server-java/livebook-common/livebook-common-json/src/main/java/org/dromara/common/json/handler/BigNumberSerializer.java) 为准：`[-9007199254740991, 9007199254740991]` 内为数字，范围外为十进制字符串，不经过浮点数。
- 未实现业务路径返回 HTTP 404；进程存活不代表数据库、账号或业务接口已经可用。
- 使用独立端口验证；不读写共享业务库，不改变现有 Java 服务或 UI 的目标地址。

## 实施任务

- [x] 响应契约：`internal/contract` 定义 `Long`、`Page[T]`、`Response`、`Success`、`Failure`，覆盖整数边界、空页、`page` 镜像及空数据。先观察失败，再实现并运行测试。
- [x] 服务配置：`internal/config.Parse(args, output)` 校验监听地址、正数超时、请求头上限和未知参数；配置不接收秘密。测试合法值、非法端口、非正超时、过大请求头及多余位置参数。
- [x] HTTP 与生命周期：`internal/httpapi` 实现 JSON 原子编码、存活检查、404/405；`internal/app` 实现带超时的优雅停止，`cmd/server` 处理进程信号。用真实监听器验证正在处理的请求不会因退出被直接丢弃。
- [x] 镜像与验收：格式、`go vet`、普通测试、竞态测试、构建、非 root 产品镜像、真实 HTTP、Docker 停止及编码引用检查全部通过后提交 PR。

## 评审重点

1. 超出 JavaScript 安全整数的正负边界和 int64 两端保持原值，入参拒绝小数、溢出和 null。
2. 普通响应包含 `data:null` 与 `page:null`；空页为 `rows:[]`，分页响应的 `data` 和 `page` 一致。
3. 编码失败不能先写出部分 JSON 或泄漏内部数据。
4. 未实现业务、错误方法与存活检查分别保留可判断的 HTTP 状态。
5. 退出等待在途请求，超时后关闭连接并返回明确错误，不能留下监听端口。

## 验证状态

### 已验证

- 工具链：`m.daocloud.io/docker.io/library/golang:1.27.4-alpine`；模块声明 `go 1.27.0`，构建工具链为 1.27.4。
- 红灯：仅有新增测试时，`go test ./...` 返回非零，指出缺少 Parse、Long、Success、NewHandler 等实现；完成实现后转绿。
- `gofmt -w cmd internal && go vet ./... && go test -count=1 ./...`：通过，4 个包共 13 个测试函数。
- `docker build --target test -t livebook/go-verify-276:6.0.0 .`：通过；包含格式检查、`go vet`、普通测试及 `CGO_ENABLED=1 go test -race -count=1 ./...`，无竞态报告。
- `docker build --target runtime -t livebook/server-go:6.0.0 .`：通过；静态二进制构建成功，镜像运行用户 `65532:65532`。
- 独立 Compose：只读根文件系统、丢弃全部 capability、禁止提权；绑定 `127.0.0.1:18076`，不挂载业务数据或连接业务依赖。
- 真实 HTTP：`GET/HEAD http://127.0.0.1:18076/health/live` 均为 200；`POST` 同地址为 405；`GET /livebook/front/auth/me`、`/system/user/list`、`/health/ready` 均为 404，错误正文 code 为 404、data/page 为 null。6 条记录通过，临时证据在工作区 `.ai-out/276-go-foundation-http.json`。
- 独立审查发现监听器异常返回未清理活动连接；`TestListenerFailureClosesActiveConnections` 实测红灯，补充关闭路径后，全部 13 个测试与竞态检查通过；原始监听错误仍返回给调用方。
- 监听异常修复后重建产品镜像，容器加载镜像 `sha256:4bc8cc70e570e2b8294bc8d328adb3bf5bff2106e32af469ac06895334e5115c`；6 条真实 HTTP 复验通过。`docker compose stop server` 触发 SIGTERM，退出码为 0，随后可正常启动。
- Java 只读取样：`GET http://127.0.0.1:8080/livebook/front/auth/me` 为 HTTP 200、code 401、data/page 为 null，确认顶层 page 不能省略。

### 未验证

后续账号、书柜、阅读和管理接口尚未实现，属于后续业务 Issue；本基础阶段不宣称 UI 已能完整连接 Go。

### 阻塞

业务覆盖范围不阻塞本阶段的服务与契约基础；完整 UI 切换须等待对应业务验收。

## 回滚

撤销本 Issue 的新增 Go 目录和本计划即可。现有 UI、Java 服务与数据入口均未切换。
