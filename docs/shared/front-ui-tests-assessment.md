# 前端单测基础设施专项说明（livebook-ui）

> 类型：测试基础设施新增（chore）。本文件说明 livebook-ui 前端单元测试设施的范围、运行方式与后续补充方向。
> 最后更新：2026-11-18（分支 IKW6KO-front-core-tests-chore-20261118，核心流程用例扩展批；初始设施批见 2026-11-11 feat/front-ui-tests）。

## 一、背景

livebook-ui 此前没有任何前端测试设施（无 test script、无测试框架、无用例）。本批次引入 Vitest 4 单测体系并补齐首批高价值用例，作为 `AGENTS.md` 构建与验证要求在前端的落点（后端测试设施另行引入）。

## 二、技术选型与配置

| 项 | 选择 | 说明 |
|---|---|---|
| 测试框架 | Vitest 4.1.10 | 仓库 devDependencies 原已锁定该版本，直接启用，不额外引入新框架 |
| DOM 环境 | happy-dom | 轻量、启动快，满足 DOM API（template/TreeWalker/URL 等）用例 |
| 组件挂载 | @vue/test-utils 2.x | Vue 3 官方组件测试工具 |
| 覆盖率 | @vitest/coverage-v8 | v8 provider，输出 text + html |

配置文件：`livebook-ui/vitest.config.ts`（独立于 `vite.config.ts`，仅加载 vue SFC 编译与 auto-import 最小插件集，`@` 别名指向 `src`，不复用 unocss/svg/compression 等构建期插件，避免测试启动耦合构建链）。

package.json 新增 scripts：

- `pnpm test`：单次运行全部用例
- `pnpm test:watch`：watch 模式
- `pnpm test:coverage`：带覆盖率报告（输出至 `livebook-ui/coverage/`，已 gitignore）

用例约定：`src/**/__tests__/*.spec.ts`（tsconfig 已排除该目录，不参与 vue-tsc 检查）。

## 三、测试范围

### 3.1 首批（2026-11-11，5 个文件 / 78 个用例，全绿）

| 文件 | 用例数 | 覆盖内容 |
|---|---|---|
| `src/utils/__tests__/ruoyi.spec.ts` | 35 | parseTime（时间戳/字符串/Date/补零/星期）、addDateRange、selectDictLabel(s)、parseStrEmpty、mergeRecursive、handleTree（含自定义字段名）、tansParams、getNormalPath、blobValidate |
| `src/utils/__tests__/validate.spec.ts` | 16 | isPathMatch（`*`/`**`/`?`/正则转义）、isHttp/isExternal、validURL/validEmail/validUsername、大小写字母校验、isString/isArray |
| `src/utils/__tests__/sanitize.spec.ts` | 10 | sanitizeHtml：危险标签移除、未知标签解包、事件属性/非法协议过滤、style 白名单、a[target] 强制 noopener、递归清理 |
| `src/utils/__tests__/fileType.spec.ts` | 11 | detectFileType 归一化、fileTypeMeta 回退「其他」、fileTypeLabel i18n（mock @/lang）、formatFileSize 单位进阶 |
| `src/components/DictTag/__tests__/index.spec.ts` | 9 | DictTag 组件：单值/多值/数组回显、数字字符串等价匹配、default 纯文本分支、未匹配值 showValue 开关、非法 elTagType 回退 |

### 3.2 核心流程扩展批（2026-11-18，Issue IKW6KO，2 个文件 / 11 个新用例，全模块 101/101 绿）

| 文件 | 用例数 | 覆盖内容 |
|---|---|---|
| `src/utils/__tests__/frontSeo.spec.ts` | 6 | setFrontSeo：title/meta/canonical/JSON-LD 写入与 data-front-seo 清理标记、twitter:card 按有无 image 切换（summary/summary_large_image）、og:type 缺省 website 与覆盖、重复调用幂等 upsert、jsonLd=null 移除节点、resetFrontSeo 全量清理 |
| `src/views/front/components/__tests__/UserLevelBadge.spec.ts` | 5 | 读者等级徽章（积分体系展示单元）：Lv+等级名渲染与默认配色、空值不渲染、仅等级名回落 1 级配色、自定义 color 覆盖、未知等级回落 |

E2E 侧同步新增 S7 积分解锁闭环（`e2e/smoke/points-unlock.spec.ts`，自建自清理临时用户），详见 `docs/shared/e2e-smoke-plan.md` 第二节。

覆盖率（v8，对已测文件）：总体 93.68% statements / 91.3% branches。

## 四、运行方式

```bash
cd livebook-ui
pnpm test            # 全部用例单次运行
pnpm test:watch      # watch 模式
pnpm test:coverage   # 覆盖率报告（coverage/index.html）
```

## 五、测试约定（后续补充须遵守）

- proxy 上只有 `$modal/$tab/$cache/$download/$auth` 五个全局属性（AGENTS.md 第六节）；测试涉及组件依赖时按此 mock，不虚构 proxy 工具。
- 强依赖全局插件/后端 API 的目标用最小 stub / `vi.mock` 隔离，不为测试大幅改业务代码。
- 用例名与断言注释用中文，与现有代码风格一致。

## 六、后续补充方向（按价值排序）

1. **纯函数继续下沉**：`src/utils/` 中 `frontSeo.ts`、`ossContent.ts`（mock api 层）、`errorCode.ts`、`theme.ts` 等可低成本补测。
2. **store 模块**：`src/store/modules/` 各 Pinia store 的状态变更逻辑（用 `createPinia` 测试态）。
3. **前台交互逻辑**：文章 TOC、草稿自动保存等目前内联在 `views/front/**` 页面组件中，宜先抽取纯函数/composable 再补测（属小重构，须走 refactor 流程保证行为不变）。
4. **公共组件**：Pagination、RightToolbar、SvgIcon 等低成本挂载组件。
5. **E2E**：暂不引入 Playwright 等 E2E 设施，待单测覆盖稳定后另行评估。

## 七、遗留与说明

- 本批次未改动任何业务代码行为（仅新增测试设施、`.gitignore` 增加 `coverage/`、package.json scripts/依赖）。
- `pnpm build` 与 `pnpm lint` 均已验证通过；不触发 README 功能说明与评估报告更新（非功能变更，无用户可见行为变化）。
