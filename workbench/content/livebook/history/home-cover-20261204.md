# 首页首屏封面实施与验证交接（2026-12-04，#283）

## 实施范围

本次按已确认方向实现“第一屏是封面，向下滑看到更多”的首页。工作在 Issue #283 的隔离工作区中完成；提交、推送、PR、最终构建与浏览器验收由父任务负责。

- 首屏采用大留白、克制排版与成对 CTA。首屏高度根据外壳顶栏及移动端固定导航的实际尺寸计算，平板导航换行与语言切换通过 ResizeObserver 更新。
- 主操作进入现有书目检索；未登录次操作打开现有登录弹窗，已登录次操作直达本人的书柜。两项操作使用相同高度、间距与列宽，600px 及以下改为整行纵排，避免 Element 按钮相邻左边距造成错位。
- 向下依次展示 PDF 阅读与批注、Markdown 笔记／思维导图／代码实验入口、个人书柜。入口均指向已经存在的前台页面，不引入 OCR 或其它未交付后端能力。
- 阅读区的书页仅为 CSS 装饰示意，不使用虚构书籍封面、用户内容、目录数量或远程图片。
- 书柜保留原来的个人范围查询、关键词、阅读状态、分类、标签、标签类型、书架分组、详情、阅读器路由与加载更多。
- 三项个人统计移入书柜，仍通过原有真实接口读取。访客不显示个人统计；加载与失败显示破折号，失败提供重试，不把异常伪装成零。书柜读取失败与正常空态区分；加载更多失败会恢复页号，供下一次重试。
- 保留 `.lb-main > .lb-page` 全宽结构及匿名用户的 `.lb-login-card`，后者位于封面和能力介绍之后。
- 新文案提供中文和英文，视觉继承外壳的明暗主题变量。滚动仅做一次轻量淡入，不监听 scroll；减少动态效果偏好、IntersectionObserver 缺失时直接展示内容。组件卸载时清理观察器与监听。

## 文件

- `livebook-ui/src/views/livebook/library/index.vue`：整合封面、能力区和书柜，处理首屏尺寸、滚动、统计与错误态。
- `livebook-ui/src/views/livebook/library/components/home/HomeCover.vue`：整屏标题、对齐 CTA、向下入口。
- `livebook-ui/src/views/livebook/library/components/home/HomeCapabilities.vue`：阅读介绍、笔记／导图／实验的现有入口。
- `livebook-ui/src/lang/front.ts`：仅新增首页短文案及重试翻译。
- `livebook-ui/e2e/smoke/home-cover.spec.ts`：独立首页浏览器回归，不修改共享 e2e。
- `docs/livebook/history/home-cover-20261204.md`：本交接记录。

未修改外壳、语言选择器、登录弹窗、frontI18n、导图页面及共享浏览器测试。

## 已验证

以下命令的工作目录为 `livebook-ui/`，均使用已存在的依赖，没有执行安装、完整构建或完整测试。

1. `pnpm exec oxfmt --threads=1 src/views/livebook/library/index.vue src/views/livebook/library/components/home/HomeCover.vue src/views/livebook/library/components/home/HomeCapabilities.vue src/lang/front.ts e2e/smoke/home-cover.spec.ts`：退出码 0，五个文件整理完成，单线程。
2. `pnpm exec oxlint --threads=1 src/views/livebook/library/index.vue src/views/livebook/library/components/home src/lang/front.ts e2e/smoke/home-cover.spec.ts`：退出码 0，无诊断。
3. `pnpm exec vitest run src/views/livebook/library/__tests__/bookFilters.spec.ts --maxWorkers=1 --fileParallelism=false`：一个文件、3 项测试通过，保留现有筛选参数语义。
4. `pnpm exec playwright test e2e/smoke/home-cover.spec.ts --list --workers=1`：退出码 0，发现 9 项首页用例；这只是发现检查，不代表浏览器执行通过。
5. 通过 Node REPL 使用本地 `@vue/compiler-sfc` 的 `parse`、`compileScript`、`compileTemplate`、`compileStyle` 及 TypeScript `transpileModule` 检查三个 Vue 文件：模板、脚本语法与 scoped 样式诊断均为 0；该检查不替代完整类型检查或生产构建。

6. `git diff --check`：无空白错误；对六个交付文件执行乱码标记扫描，无匹配；严格 UTF-8 解码确认无 BOM、无 CR 和行尾空白。文档所列源码路径均存在，首页所有 ft 文案均有目录映射，目录无重复 key。详细结果保留在 `.ai-out/home-cover-283/source-check.json`。

## 未验证

- 完整前端构建、全量 lint／单元测试由父任务统一执行；本机内存受限，语言 worker 正在执行其受控构建，本 worker 不并行启动生产构建。
- 新增浏览器测试尚未实际执行；本 worker 未启动 Vite，也未改动共享容器。需要父任务提供与最终补丁一致的预览，再用一个 worker 执行。
- 真实账号、真实 HTTP 统计与筛选联调仍需独立验证环境。测试支持 `E2E_FRONT_HOME_FIXTURE`，或复用 `E2E_FRONT_I18N_FIXTURE`；文件仅在 `.ai-tmp/` 中提供 `expectedOrigin` 和 `accessToken`，来源必须为该独立环境。测试会核对环境 origin，不打印令牌。
- 截图尚未生成。浏览器用例会把中英文、明暗主题、390px／1920px 首屏及能力区截图写入 `.ai-out/home-cover-283/`；须在预览可用后补齐。

预览可用后，在 `livebook-ui/` 中运行：

```sh
pnpm exec playwright test e2e/smoke/home-cover.spec.ts --workers=1
```

该文件覆盖 320、390、600、768、900、1024、1440、1920px 的中英文／明暗主题布局组合；检查首屏与导航尺寸、CTA 等高等宽／间距、无水平溢出、滚动与键盘焦点、减少动态效果及无 IntersectionObserver 的内容降级。另含两项真实账号测试，未提供 fixture 时明确跳过，不使用虚构统计。

## 阻塞与风险

最终浏览器、真实 API、截图与生产构建未完成前，不能将本记录或用例发现结果作为验收通过证明；父任务需补齐证据后再推进交付。首页以现有外壳类名测量高度，需与父任务的登录／语言修复一起复验平板换行和手机导航。短屏或文字放大时封面允许自然增高，优先保留内容与操作的可达性。

本补丁无数据库、Compose、后端接口或新依赖变更；回滚仅需按首页相关文件撤回本次变更，并保留其它 worker 的修改。
