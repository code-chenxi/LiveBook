# 插件底座架构方案

> 状态：**已放弃（2026-11-25）**。方案改动面大（打包链改造、前端运行时加载、菜单自动注册），对本地个人项目收益不匹配，决定不实施。
> 替代路线：沿用普通模块化单体，业务代码落在 `livebook-modules/livebook-core`，菜单用 SQL 种子幂等写入，前端页面随 `livebook-ui` 一起构建。
> 本文仅作为技术探索记录保留，其中两项技术验证结论（ZIP layout + loader.path 加载外部 jar、importmap 共享 Vue 单例）仍然真实有效，未来如需插件化可直接复用。
> 验证日期：2026-11-25
> 关联：HANDOFF.md §3「架构形态」

## 1. 目标

把 LiveBook 做成「基础底座 + 可导入插件」的形态：

- 底座负责：登录鉴权、菜单与权限、插件管理、前端宿主、共享组件库
- 插件负责：一个业务域的全部后端能力与前端页面
- 运营方式：管理页面导入插件包 → 重启后端 → 菜单与功能自动出现
- 后续其它业务域也迁移成插件

## 2. 已验证的两个技术前提

### 2.1 后端：外部 jar 可进 classpath 并被扫描

验证方式：最小 Spring Boot 4.1.1 应用 + 独立插件 jar。

| 项 | 结果 |
|---|---|
| 宿主打包 | `spring-boot-maven-plugin` 配 `<layout>ZIP</layout>`，产出 19 MB 归档 |
| 插件打包 | 普通 jar，仅含 `HelloPluginController.class` |
| 启动参数 | `java -Dloader.path=plugins -jar host-app.jar` |
| 插件接口 | `GET /livebook/hello/ping` → **200** `{"from":"hello-plugin","ok":true}` |
| 类加载器 | 宿主与插件同为 `LaunchedClassLoader` |

**关键约束（第一次验证踩到的坑）**：宿主启动类在 `org.dromara.poc.host` 时，默认组件扫描够不到插件包 `org.dromara.livebook.hello`，接口返回 404。显式 `@ComponentScan("org.dromara")` 后立刻生效。

→ 落地结论：**RuoYi 的启动类在 `org.dromara`，天然覆盖 `org.dromara.**`，插件包名必须落在 `org.dromara.livebook.<域>` 之下**，否则插件组件不会被扫描。这也正好复用了现有的 `mapperPackage: org.dromara.**.mapper` 与 `typeAliasesPackage: org.dromara.**.domain`，无需改成动态 Mapper 注册。

### 2.2 前端：运行时加载 ESM 并与宿主共享 Vue 实例

验证方式：静态 HTML 宿主 + 外部 ESM 插件模块，浏览器实测。

| 项 | 结果 |
|---|---|
| 加载方式 | `await import('/plugin-hello/index.js')` 成功 |
| 依赖共享 | importmap 把 `vue` 指向同一 URL；`pluginVue === hostVue` 断言 **true** |
| 渲染 | 插件组件挂载到宿主 DOM，显示 `vue.version = 3.5.40` |
| 响应式 | 点击按钮计数 `0 → 1`，状态更新正常 |
| 模块导出 | `__vueRef`、`mount` 均可用 |

→ 落地结论：**前端运行时加载可行**，前提是插件的 `vue` / `element-plus` / `pinia` / `vue-router` 全部 external，由宿主的 importmap 提供同一实例。

## 3. 方案结构

### 3.1 底座

留在 `livebook-server-java` 原地，新增 `livebook-modules/ruoyi-platform`：

```text
ruoyi-platform/
├── src/main/java/org/dromara/platform/
│   ├── controller/PluginController.java      # 上传、列表、启停、卸载
│   ├── service/PluginService.java            # 解包、manifest 校验、版本比对
│   ├── service/MenuRegistrar.java            # manifest → sys_menu 幂等 upsert
│   ├── service/SqlMigrator.java              # 执行插件 sql/migration.sql
│   ├── domain/PluginManifest.java            # module.json 映射
│   └── config/PluginProperties.java          # 插件根目录、菜单 ID 区间
└── src/main/resources/plugin/manifest-schema.json
```

### 3.2 插件

独立 Maven 工程，只依赖 `platform-api`（薄接口包）：

```text
livebook-plugin-book/       → book-1.0.0.zip
livebook-plugin-reading/
livebook-plugin-note/
livebook-plugin-ocr/
livebook-plugin-exec/
```

包名统一 `org.dromara.livebook.<域>`。

### 3.3 插件包格式

```text
book-1.0.0.zip
├── module.json        # id、版本、apiVersion、菜单树、权限点、依赖
├── backend/lib/*.jar  # 仅业务 jar，Spring 依赖 provided
├── frontend/index.js  # ESM，external: vue / element-plus / pinia / vue-router
└── sql/migration.sql  # 幂等增量
```

`module.json` 示例：

```json
{
  "id": "book",
  "name": "书柜",
  "version": "1.0.0",
  "apiVersion": "1",
  "menuRange": [13000, 13099],
  "menus": [
    { "menuId": 13000, "parentId": 0, "name": "书柜", "type": "M", "path": "book", "icon": "documentation", "order": 1 },
    { "menuId": 13001, "parentId": 13000, "name": "书籍管理", "type": "C", "path": "book", "component": "plugin:book:1.0.0:index.js", "perms": "livebook:book:list" }
  ],
  "permissions": ["livebook:book:list", "livebook:book:add", "livebook:book:edit", "livebook:book:remove"]
}
```

### 3.4 菜单 ID 区间分配

| 区间 | 归属 |
|---|---|
| `12000–12599` | 历史保留号段，不再分配 |
| `13000–13999` | LiveBook 插件 |
| `13000–13099` | book |
| `13100–13199` | reading |
| `13200–13299` | note |
| `13300–13399` | ocr |
| `13400–13499` | exec |

### 3.5 数据表

```sql
livebook_plugin            -- 已安装插件
  id, plugin_id, version, status, root_path, api_version, installed_at, updated_at
livebook_plugin_migration  -- 已执行的插件 SQL
  id, plugin_id, version, script_hash, executed_at
```

### 3.6 前端宿主改动

只改一处，在 `livebook-ui/src/store/modules/permission.ts` 的 `loadView`：

```ts
if (typeof view === 'string' && view.startsWith('plugin:')) {
  const [, pluginId, version, entry] = view.split(':');
  return defineAsyncComponent(() =>
    import(/* @vite-ignore */ `/plugin-assets/${pluginId}/${version}/${entry}`)
  );
}
```

配套：

- 底座在 `index.html` 注入 importmap，声明 `vue`、`element-plus`、`pinia`、`vue-router` 指向宿主已加载的同一实例
- Nginx 增加 `location /plugin-assets/ { alias /data/plugins/; add_header Cache-Control "no-cache"; }`
- 插件前端用 Vite library 模式构建，`rollupOptions.external` 排除上述四个依赖

## 4. 激活流程

```text
管理页上传 zip
  → PluginService 校验 module.json 与 apiVersion
  → 解包到 plugins/<id>/<version>/
  → SqlMigrator 幂等执行 sql/migration.sql，记入 livebook_plugin_migration
  → MenuRegistrar 幂等 upsert sys_menu / sys_role_menu
  → livebook_plugin 标记 installed
  → 提示「需重启后端生效」
  → 重启 → loader.path 加载 backend/lib/*.jar → 组件被扫描
  → 前端刷新 → 菜单出现 → 点开加载 frontend/index.js
```

## 5. 安全边界

**上传 jar 等于允许任意代码执行。** 这是方案固有的属性，不是缺陷。落地时必须写明：

- 仅 `ADMIN` 角色可操作插件管理
- 底座只接受带合法 `module.json` 的 zip，校验 `apiVersion` 与 `menuRange` 不与其他插件重叠
- 记录安装人与时间，支持禁用与卸载

## 6. 验收标准

1. 上传 hello 插件 → `plugins/hello-0.1.0/` 出现
2. `livebook_plugin` 有记录，`sys_menu` 出现约定 ID
3. 重启后 `GET /livebook/hello/ping` 返回 200
4. 侧边栏出现菜单，点开渲染插件页面
5. 卸载后菜单消失、jar 不再加载
6. 重复上传同版本不重复写库；升级版本保留旧目录直到确认

## 7. 已识别的风险

| 风险 | 说明 | 处理 |
|---|---|---|
| Element Plus 样式重复注入 | 插件若自带 EP 样式会与宿主冲突 | 插件 external 掉 EP，样式由宿主统一提供 |
| Pinia store 跨插件隔离 | 两个插件注册同名 store 会冲突 | store id 强制加插件前缀 |
| 插件 jar 依赖冲突 | 不同插件带不同版本的同名库 | 只允许依赖 platform-api + Spring 基础；冲突版本由底座统一管理 |
| 前端产物版本不匹配 | 插件前端按旧宿主 API 构建 | `module.json` 声明 `apiVersion`，不匹配拒绝安装 |
| 卸载残留菜单 | 只删 ID 区间内菜单 | MenuRegistrar 按 `menuRange` 精确删除 |

## 8. 复现方法

验证 PoC 建在仓库外的临时目录（`.ai-out/`，不入库），结论已固化在本文第 2 节。任何人都可按下面三个最小片段重新复现，不需要 PoC 目录。

### 8.1 宿主的关键配置

`pom.xml` 中 `spring-boot-maven-plugin` 必须显式指定 ZIP layout，否则产出的归档不支持 `loader.path`：

```xml
<plugin>
    <groupId>org.springframework.boot</groupId>
    <artifactId>spring-boot-maven-plugin</artifactId>
    <version>4.1.1</version>
    <configuration>
        <layout>ZIP</layout>
        <mainClass>org.dromara.poc.host.HostApplication</mainClass>
    </configuration>
    <executions>
        <execution>
            <goals><goal>repackage</goal></goals>
        </execution>
    </executions>
</plugin>
```

启动类必须把扫描范围放宽到 `org.dromara`，否则外部 jar 里的组件不会被发现：

```java
@SpringBootApplication
@ComponentScan("org.dromara")
public class HostApplication { ... }
```

### 8.2 插件的关键约束

- 依赖 `spring-boot-starter-web` 时用 `<scope>provided</scope>`，不打进插件包
- 包名必须落在 `org.dromara.livebook.<域>` 之下
- 产出普通 jar，不要用 `spring-boot-maven-plugin` repackage

### 8.3 运行与验证

```bash
# 构建宿主与插件
mvn -q clean package -DskipTests

# 把插件 jar 放到 loader.path 指向的目录
mkdir -p plugins && cp plugin-hello/target/hello-plugin-*.jar plugins/

# 启动宿主（ZIP layout + loader.path）
java -Dloader.path=plugins -jar host-app.jar

# 断言：宿主接口与插件接口都应返回 200
curl http://localhost:18080/host/ping
curl http://localhost:18080/livebook/hello/ping
```

### 8.4 前端验证要点

- `index.html` 用 `<script type="importmap">` 把 `vue` 指到具体 URL
- 插件模块 `import * as vue from 'vue'`，构建时 `external` 掉 `vue`
- 宿主执行 `const mod = await import('/plugin-hello/index.js')` 后，断言 `mod.__vueRef === await import('vue')`
- 组件挂载后点击一次按钮，计数应从 0 变为 1
