# 首页能力区生产构建修复

关联 Issue #370。本轮导图构建验收发现现有 `HomeCapabilities.vue` 双根模板被 `vite:check-transition` 拦截。

## 方案

仅给该业务组件添加根容器并设 `display: contents`，保留两段 section 的布局盒、内容和交互；不修改通用构建检查规则。

## 验证计划

执行 `pnpm install --frozen-lockfile`、`pnpm lint`、`pnpm test`、`pnpm build:prod`，通过真实浏览器检查首页两段内容与导航。编码与引用检查通过后单独提交 PR。

## 回滚

撤销对应 PR。未更改接口或数据结构。

## 实际验证

### 已验证

- `pnpm install --offline --frozen-lockfile`：通过，依赖与锁文件未变。
- `pnpm lint`：通过。
- `pnpm test --reporter=dot`：46 个文件、455 项通过。
- `pnpm build:prod`：通过，4045 模块完成构建，原 check-transition 错误消失。
- `E2E_BASE_URL=http://127.0.0.1:18370 pnpm test:e2e home-cover.spec.ts --grep '首页封面|首页滚动提示|减少动态效果|不支持 IntersectionObserver'`：7 项 Chromium 验收通过，涵盖中英、明暗主题、8 种宽度、滚动与能力入口、减少动态效果和无 IntersectionObserver。
- 另用 Chromium 在减少动态效果模式检查能力区最终可读状态并截图；无横向溢出，三项入口显示正常。截图在本 worktree `.ai-out/home-cover-283/`。
- `git diff --check`、修改文件 UTF-8 无 BOM/LF/乱码和文档引用检查通过。

### 未验证

无本次范围内未验证项。真实个人书柜与账号写入不属于本次纯容器修复范围，未在共享环境写入。

### 阻塞

无。
