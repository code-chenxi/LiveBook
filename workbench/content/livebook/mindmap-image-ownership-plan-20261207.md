# 导图图片资源校验实施计划

关联 Issue #363。接续既有方案：保存及恢复时批量检查全部节点图片引用存在且属于当前用户；结构校验仍保持纯函数。非法、非规范或超出 bigint 范围的 ID 必须拒绝，不得跳过。无图片不查询，嵌套图片去重查询。

## 实施与验证

1. 补全 Kimi 留下的构造器与测试依赖，增加不存在、他人、本人、非法 ID、嵌套去重与恢复拒绝回归测试。
2. 先运行回归确认非法 ID 缺陷，再修复，运行模块编译和单测。
3. 重建隔离后端镜像，用独立验证库执行真实保存与恢复请求；不得写共享库。
4. 通过后补齐验证记录并提 PR；未验证项保持 Draft。

## 回滚

撤销对应 PR，不变更数据库结构。

## 验证记录

### 已验证

- `mvn -o -pl livebook-modules/livebook-core -am -Dtest=LiveBookMindmapServiceImplTest -Dsurefire.failIfNoSpecifiedTests=false -Dgroups= test`：32 项通过。
- 同一测试在修复前明确失败：`not-an-id` 被跳过而未拒绝；修复后通过。
- `git diff --check`：通过；修改文件 UTF-8 无 BOM、LF 与乱码检查通过。

- `mvn -q -o -pl livebook-admin -am -Dgroups= package`：84 个测试套件、518 项测试通过，无失败、错误或跳过，应用打包成功。
- 隔离环境重建 `livebook/server:verify-363`，使用独立库 `livebook_verify_363`、Redis DB10 与 MinIO 前缀 `m19-verify`；应用端口 18363。
- `python .ai-tmp/verify-m19/http_acceptance.py`：23 项真实 HTTP 验收通过，涵盖真实注册登录、本人图片保存/恢复、嵌套去重、他人/缺失/非法/溢出资源拒绝及拒绝后数据不变。业务拒绝遵循现有 HTTP 200 / 业务 code 500 包络。
- 隔离库查询确认恢复文档准确入库、资源与书籍归属一致；证据见会话输出 `.ai-out/verify-m19/final-363-check.json` 和 `http-363-120714223545fe.json`。

### 未验证

无本次范围内未验证项。

### 阻塞

无。
