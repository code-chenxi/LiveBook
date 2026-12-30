# 容器日志与轻量排查方案

- 最后更新：2026-12-03。
- 适用范围：本地开发 `env/docker-compose.yml` 与生产 `docker/docker-compose.yml`。
- 当前决策：面向小内存单机，移除 Loki、Promtail、Grafana 与 Monitor，使用 Docker 日志轮转和 logback 文件排查。

## 1. 日志保留

两套 Compose 的全部服务共用 `local` 日志驱动，每文件最多 10MB、最多 3 份。服务数量与端口以[技术基线](technical-baseline.md)和 Compose 为准。

应用文件日志继续由 logback 滚动管理。本地使用 `app_logs` 卷，生产使用 `docker/app/logs/`；本次不删除历史日志数据卷，不改变业务数据与备份策略。

## 2. 排查命令

在对应 Compose 目录执行：

```bash
# 应用最近一小时日志
docker compose logs --since 1h app
# 实时跟踪
docker compose logs -f app
# 跨服务查找错误
docker compose logs --since 1h | grep -i error
# 应用错误文件
docker compose exec -T app tail -100 /livebook/server/logs/sys-error.log
```

## 3. 部署边界

不再部署集中日志检索与监控控制台；Nginx 不再代理 Monitor，应用和 SnailAI 均关闭 Spring Boot Admin 客户端注册。排查与健康验证使用日志及已有受保护的应用端点，既有鉴权策略保持不变。

移除 Compose 卷声明不会删除历史数据。若以后确需删除旧日志卷，须单独确认卷名、影响与保留要求，禁止用 `docker compose down -v` 清理整个环境。

## 4. 回滚

回退本次 PR 的提交后重新校验对应 Compose；如需恢复集中日志服务，继续使用原有卷并补齐本地环境变量。任何数据卷删除都不属于本次变更。
