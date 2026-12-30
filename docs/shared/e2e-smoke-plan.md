# 前端 E2E 冒烟方案(Playwright)

> 创建日期:2026-11-17
> 位置:`livebook-ui/e2e/` + `livebook-ui/playwright.config.ts`
> 运行前提:`env/docker-compose.yml` 的 app/web 容器已运行(测的就是 nginx 托管的 dist 产物)

## 一、为什么做

此前前台仅靠 Vitest 单测(工具函数/组件级)+ 手工浏览器走查回归,核心链路(登录/文章浏览/保护文章/评论门槛)无自动化兜底。本方案提供最小可维护的 Playwright E2E 冒烟套件。

## 二、用例清单(17 用例,S1-S10 十条链路)

| 链路 | 文件 | 断言要点 |
|---|---|---|
| S1 首页加载 | `smoke/home.spec.ts` | 首页轮播/文章卡/作者卡渲染,标题含站点名 |
| S2 后台登录 | `smoke/admin-login.spec.ts` | admin 登录跳工作台;错误密码被拒留登录页 |
| S3 文章浏览 | `smoke/article.spec.ts` | 首页点文章卡进详情(h1+正文);直访文章详情渲染 |
| S4 保护文章 | `smoke/protected-article.spec.ts` | 游客见「本文受保护」锁卡+积分解锁按钮;正文秘密标记不泄漏;列表接口不返回整篇正文 |
| S5 评论门槛 | `smoke/comment.spec.ts` | 未登录见「登录后评论」+「去登录」,点击拉起登录弹窗 |
| S6 后台文章列表 | `smoke/admin-article-list.spec.ts` | 登录后台→文章列表有数据行+分页组件 |
| S7 积分解锁闭环 | `smoke/points-unlock.spec.ts` | API 注册临时用户+psql 注入 100 分（前后自清理）→ 登录态注入 localStorage `Front-Token` → 保护文章「花 10 积分解锁」→ 正文渲染锁卡消失 → 个人中心「签到积分」Tab 余额 90 + 流水含「文章解锁」；库断言解锁记录与流水 balance |
| S8 后台读者积分 | `smoke/admin-reader-points.spec.ts` | 用户积分列表有数据行 + 等级规则卡渲染 + 行内调账弹窗可开；充值订单页（充值默认关闭）空态渲染不白屏 |
| S9 后台消息与配置 | `smoke/admin-content-ops.spec.ts` | 通知管理列表有数据行；站点配置左侧分组导航可切换且右侧卡片渲染；推送订阅页表格 + 统计条渲染 |
| S10 后台 AI 知识库 | `smoke/admin-ai-kb.spec.ts` | 四张概况卡渲染 + 「可入库/受保护」说明行 + 同步表格渲染；状态筛选下拉可展开、全量重建按钮可见。**只查库不依赖 SnailAI**，最小环境（pg/redis/minio/app/web）即可跑 |


固定测试数据(本地库种子):
- 普通文章:`2122196247178014722`(E2E-代码窗目验-可删除)
- 积分解锁文章:`2120793160021590017`(积分经济体走查-积分解锁专文,10 积分,正文含秘密标记 `SECRET_POINTS_BODY_59X` 用于泄漏断言)

## 三、运行方式

```bash
cd livebook-ui
npx playwright install chromium   # 首次
pnpm test:e2e                     # 全量冒烟(约 1 分钟)
npx playwright test e2e/smoke/home.spec.ts   # 单条

# 分支预览:把构建产物挂到临时 nginx 容器(8081),不动正式 web 容器
E2E_BASE_URL=http://localhost:8081 pnpm test:e2e
```

> 分支预览做法:`docker run --rm -d --name livebook-web-e2e --network livebook-env_default -p 8081:80 -v <worktree>/livebook-ui/dist:/usr/share/nginx/html:ro -v env/web.conf:/etc/nginx/conf.d/default.conf:ro -v env/nginx.conf:/etc/nginx/nginx.conf:ro nginx:1.31.1`,跑完 `docker rm -f livebook-web-e2e`。


## 四、技术要点与坑(维护必读)

1. **直接测已部署产物**:不另起 dev server,baseURL=`http://localhost`(env 的 web 容器)。前提是 app/web 容器已更新到被测版本——与 AGENTS.md 第八节第 10 条「容器交付收尾」流程天然契合。
2. **串行执行**:`workers:1`、`fullyParallel:false`,冒烟量小,串行最稳。
3. **登录按钮点击用 `dispatchEvent('click')`**:el-button 上 `@click.prevent`,Playwright 信任事件点内层 span/svg 偶发不触发,直接对 `.submit-button` 派发 click 与人工等效(其他普通按钮用常规 click 无此问题)。
4. **文章页 goto 用 `waitUntil:'domcontentloaded'`**:文章页有长连接资源(SSE/媒体流),默认等 `load` 事件会被拖住。
5. **前台登录态注入**:`addInitScript` 写 localStorage `Front-Token`(frontAuth 的存储键),配合 API 注册拿 token,免走 UI 登录/验证码;积分注入与清理直连 `docker exec livebook-postgres psql`(execSync 单行 SQL,多行会被 cmd 截断,helper 内压缩空白)。
6. **测试账号自建自清理**:`e2epts*` 前缀用户由 beforeAll 注册、afterAll 按 user_id 级联清理（解锁/流水/积分/通知/偏好/角色/用户），重复跑不累积脏数据。
5. **元素不存在时 `locator.textContent()` 会无限等待**(不 reject,`.catch` 无效)——先 `count()` 再取文本(S4 锁卡页不渲染正文容器,曾因此卡死 60s 超时)。
6. **验证码**:本地栈已开启(`env/docker-compose.yml` 的 `CAPTCHA_ENABLE: "true"`,全局开关,前后台共用 `/auth/code`)。数学验证码的图片是波形变形图,无法 OCR;后端用 SpEL 求值后把答案写进 Redis `global:captcha_codes:<uuid>`(库 6),测试侧由 `e2e/utils/captcha.ts` 读 Redis 取答案,口令从 `env/.env` 的 `REDIS_PASSWORD` 自动加载(`playwright.config.ts`),也可用 `E2E_REDIS_PASSWORD` 覆盖。验证码一次性消费,同一 uuid 复用会得到「验证码已失效」。若把开关改回 `false`,`/auth/code` 不返回 `uuid`,两个用例自动跳过填码。
7. **泄漏断言排除侧栏热搜**:正文秘密标记 `SECRET_POINTS_BODY_59X` 同时存在于热搜统计(搜索关键词沉淀),断言只针对 `.article-content/.markdown-body` 正文渲染区。
8. **后台路由取父级菜单 path**:菜单树的路由由 `sys_menu.path` 逐级拼接，新增后台用例前先查库：`select parent_id,menu_name,path from sys_menu order by menu_id`，不得按组件目录猜路由。
9. **点击跳转后的 URL 等待**:`page.waitForURL(regex)` 默认等 `load` 事件,文章页有 SSE/媒体长连接,全量跑时会抖动超时——统一加 `waitUntil: 'domcontentloaded'`(S3 已修)。
10. **首屏列表点击要用 `expect(...).toPass()` 包住「点击+等 URL」**:首页文章列表在接口回来后会整块重渲染,`waitFor` 拿到的元素可能在 `click()` 前被替换,点击落空且 URL 不变(S3 单跑必过、全量串行偶发红灯的真因)。改法:把 `click` 与 `waitForURL(timeout 4s)` 作为一个整体重试,外层 `toPass({ timeout: 20_000 })`。
11. **分支预览用 `E2E_BASE_URL`**:不合并也能测分支产物(临时 nginx 挂 worktree dist 到 8081),命令见第三节;务必跑完删容器,避免占用端口。

## 五、与既有测试的关系

- Vitest 单测(`pnpm test`,101 例):工具函数/markdown 解析/组件级,继续保留,E2E 不替代。
- E2E 冒烟:端到端核心链路,每次功能收尾跑一遍(约 1 分钟)。
