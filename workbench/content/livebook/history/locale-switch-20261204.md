# 前台语言控件验证记录（2026-12-04）

关联 Issue：#282。

## 诊断与边界

用户在 CUA/CDP 原生 `selectOption` 超时后观察到 DOM 已选 English、导航仍为中文。标准 Playwright 对原生产包的即时切换回归通过，既有语言单测在默认模式与 `NODE_ENV=production` 下也均为 3 项通过。因此，没有足够证据将故障归因于 Vue I18n 或生产优化器；原生控件桥接未完成事件链与所观察到的现象一致。

本次只替换语言控件及相关测试，沿用原 `useFrontLocale / setFrontLanguage` 链路。未更改 `frontI18n.ts`、store、全局 i18n、Vite 配置、外壳、登录弹窗、首页和语言目录。生产包的原语言帮助模块仍为 `frontI18n-Bmp5SbPW.js`。

## 实现

- [语言控件](../../../livebook-ui/src/views/livebook/library/components/FrontLanguageSelect.vue)：使用现有 IconPark 图标、主题变量和按钮菜单；支持 Enter、Space、方向键、Home、End、Escape、Tab、外部点击、焦点恢复及已选语言状态。移动端触摸尺寸为 44px，展开层距视口左右边缘至少 12px。
- [组件测试](../../../livebook-ui/src/views/livebook/library/components/__tests__/FrontLanguageSelect.spec.ts)：真实挂载，覆盖即时文案、标题、偏好、输入元素和选择范围保留、键盘与外部点击。
- [浏览器测试](../../../livebook-ui/e2e/smoke/front-i18n.spec.ts)：仅迁移 locale 用例的选择器，补实际点击、键盘、主文档请求及菜单边界断言；访客登录弹窗可见时先关闭，兼容中英文关闭按钮。
- 切换直接调用原 setter，不刷新页面、不改变路由、不重挂外壳或编辑器。

## 已验证

命令均在本 Issue worktree 的 `livebook-ui/` 执行。

- 修复前组件回归 3 项因缺少菜单按钮失败，确认测试能捕获原控件行为。
- `pnpm exec vitest run src/utils/__tests__/frontI18n.spec.ts src/views/livebook/library/components/__tests__/FrontLanguageSelect.spec.ts src/components/MdEditor/__tests__/editor-i18n.spec.ts --maxWorkers 1`：3 文件、11 项通过，17.79s。
- `pnpm exec oxlint src/views/livebook/library/components/FrontLanguageSelect.vue src/views/livebook/library/components/__tests__/FrontLanguageSelect.spec.ts e2e/smoke/front-i18n.spec.ts`：退出码 0。
- `NODE_OPTIONS=--max-old-space-size=1536 RAYON_NUM_THREADS=2 pnpm run build:prod --outDir ../.ai-out/locale-282-dist --emptyOutDir`：退出码 0，4015 模块，29.36s。清理前确认输出目录位于本 worktree 的 `.ai-out/`。
- `E2E_BASE_URL=http://127.0.0.1:18082 E2E_FRONT_I18N_FIXTURE=<隔离前台fixture> E2E_READER_FIXTURE=<隔离PDFfixture> pnpm exec playwright test e2e/smoke/front-i18n.spec.ts --workers 1`：Chromium 10 项通过，0 跳过，39.2s。静态服务直接读取最终生产包，API 仅代理至独立 QA 后端 `127.0.0.1:18079`。
- 生产浏览器覆盖：点击即时更新导航、标题及登录弹窗；刷新持久化；键盘和焦点；明暗主题；320/390/900/1024px 无溢出及菜单边界；六个前台页面；笔记正文、标题、撤销和重做；导图用户节点原文；编辑器图片和代码块；正常 PDF、未上传与取流失败提示。
- `git diff --check`、UTF-8 无 BOM / LF、乱码与凭据扫描、本文相对链接及标题层级检查通过。
- 已查看暗色菜单、320px 亮色菜单和阅读器截图。截图及脱敏 HTTP 记录在本 worktree 的 `.ai-out/`，生产包为 `.ai-out/locale-282-dist`。

## 未验证

与 #281 及首页、暗色并行补丁组合后的整体构建和总冒烟由父会话执行。本记录仅声明当前 locale 补丁与指定生产包的验证结果。

构建仍报告既有登录弹窗 `:deep` CSS 警告和大 chunk 告警；本补丁未修改相应代码。

## 阻塞

无本次 locale 范围内阻塞。

## 其他测试的选择器迁移

其他分支中的 `combobox.selectOption` 可按以下模式迁移，不依赖当前语言：

```typescript
await page.getByRole('button', { name: /^(前台语言|Interface language)$/ }).click();
await page.getByRole('menuitemradio', { name: 'English', exact: true }).click();
await expect(page.getByRole('button', { name: 'Interface language', exact: true })).toHaveText('English');
```

切回中文时选择 `menuitemradio` 的 `中文`。当前值改为断言按钮文本或 `aria-checked`，不再使用 `toHaveValue`。访客进入笔记、导图、实验或个人中心后，弹窗可见时先关闭 `Close this dialog / 关闭此对话框`，再操作语言按钮。

## 回滚

撤销本 Issue 的控件与测试改动并重建前端。无后端、数据库、依赖和配置变更。
