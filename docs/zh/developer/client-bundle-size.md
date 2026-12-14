# 客户端打包体积

浏览器半边到底发了什么、为什么是这个体积，以及两处在实际构建上量过的缩减。两者都对应 [issue #11](https://github.com/bloodarea/dsh-agent-team-presets/issues/11)：`lib/client.js` 曾经是 1.29 MB，而这个插件最常用的界面只是输入框旁边的一个选择器。

[English](<../../en/developer/client-bundle-size.md>) · [文档索引](../index.md) · [架构说明](architecture.md) · [README](../../../README.zh.md)

## 包里到底装了什么

以下数字在 0.3.5 产物上实测，不是估算：

| 部分 | 字节 | 占比 |
|---|---|---|
| Zod 语种错误消息表（60 个用不到的语种） | 273,985 | 20.3% |
| 其余（Zod 内核 + 管理界面） | 1,076,763 | 79.7% |
| **`lib/client.js` 合计** | **1,350,748** | |

这些语种表在结构上就是死代码。Zod 从公开 API 里把 61 个语种整体再导出（`zod/v4/classic/external.js` 里是 `export * as locales`，`v4/core` 与 `v4/mini` 同样如此），所以只要引入 Zod 的任意部分，所有表都会被拉进来。本插件从未调用 `z.config(z.locales.<lang>())`；唯一的读取方是 Zod 自己的 `_ensureDefaultLocale()`，而它固定用 `en`。

同一批表还提前一层进了线格式产物：`lib/typert.remote-client.js` 里有 260,215 字节（占该文件 32.7%），`lib/typert.host.js` 同样。

## 缩减一：去掉 60 张用不到的表（已落地）

`tools/build.mjs` 在构建期把每个非英文的 `zod/v4/locales/<lang>.js` 改写为英文表；桶文件 `locales/index.js` 与 `en.js` 保持 Zod 原样。

真实构建实测：

| 产物 | 之前 | 之后 | 省下 |
|---|---|---|---|
| `lib/client.js` | 1,350,748 | 1,076,654 | 272,971（20.2%） |
| `lib/typert.remote-client.js` | 795,642 | 536,533 | 259,109（32.6%） |
| `lib/typert.host.js` | 795,806 | 536,697 | 259,109（32.6%） |
| **合计** | **3,799,878** | **3,008,689** | **791,189（20.8%）** |

两列来自同一份源码：用改动前的 `tools/build.mjs` 与改动后的各构建一次，唯一变量是语种表改写插件。另外，`lib/` 是可由 `src/` 逐字节复现的——用未改动的构建脚本重建发版提交，得到的产物与已发布产物完全一致。

有三条性质保证这不是行为变更：

- **所有语言键都还在。** `z.locales` 仍然导出 63 个键、对应 63 个互不相同的工厂函数，所以 `z.locales.de()` 拿到的是可调用的表，不是 `undefined`。`tests/artifacts.spec.ts` 用 Zod 自己桶文件里声明的键表来守住这一点。
- **消息仍是英文。** 每个桩返回英文的 `{ localeError }`，这正好等于未配置语种时 Zod 本来的表现。没有丢掉任何曾经可达的翻译。
- **校验逻辑未动。** schema、`.parse()`、`.safeParse()` 都是同一批对象；消失的只是没人选过的语种的message 表。

Presets 界面的翻译是另一件事，未受影响：`src/client/locales.ts` 里是设置页与输入框控件的中英文案，由本包自己的源码编译而来。

有一个坑值得记下来。最初版本把 61 个语种模块全部改为再导出**同一个**英文模块，结果打包器把 Zod 整个 `locales` 命名空间折叠成单个 `default` 再导出，63 个键全部消失。所以现在每个桩都拥有独立的 default 导出身份，只通过一个本地绑定共享英文表。

## 缩减二：推迟加载管理界面（已验证但未采用）

原本的方案和其他拆包一样：对 `TeamEditorView`、`TeamAgentView`、`TeamSkillsView`、`TeamImportDialog`、`TeamCategoryManager` 用 `React.lazy` + `import()`，让输入框的选择器不必为设置后台付费。

构建确实产出了这些分块。但这个拆分无法采用，原因在于 Harness 客户端模块加载器如何解析兄弟分块：

1. `import('./TeamAgentView.tsx')` 会编译成 `require.async("./client.TeamAgentView.js")`，加载器经 `ClientModuleSystem.importChunk` 提供它——这条路径没问题，分块也正是因此才被产出。
2. 一个同时被**入口**与某个懒加载分块引用的模块（这里是 `team-presets-controller.ts`、`locales.ts` 以及设置页样式）会被拆成第三个共享分块，而 rolldown 从入口用**同步**的 `require("./client.team-presets-controller.js")` 链接它。
3. 加载器的同步 `require` 只解析平台种子、已物化模块和已注册的包工厂。分块文件此时尚未到达，于是直接抛错：

```
client-modules: require("./client.team-presets-controller.js") missed the module table
```

这个异常发生在 bundle 工厂内部、`apply()` 之前——插件根本不会加载，输入框的选择器会跟着一起消失。我用拆分实际产出的那个 717 KB 入口，按加载器自身的解析规则复现了这一点。

要避开的不是"拆分"本身，而是**共享模块被拆成独立文件**。可行的做法是：共享模块全部留在入口包，只拆纯界面。三条路都实测过：

| 做法 | 结果 |
|---|---|
| `codeSplitting: false` | 否决：动态分块也被内联，没有任何东西被推迟 |
| 交给打包器自动拆 | 否决：共享块单独出现，入口用同步 `require` 拉它（即上面的崩溃） |
| 把懒加载界面作为**独立入口**构建，共享状态经包名引用 | **可行**——已验证 |

第三条是合适的形态：入口构建保留 `import()`，界面单独构建成一个入口（因此永远不会产出共享块），它需要入口已有的东西时，用 `dsh-agent-team-presets/client` 而不是相对路径去取。`stripClientSuffix` 会把该 specifier 映射到本包自己的模块表行，而分块到达时那一行早已物化——所以共享状态是同一份实例，不是副本。实测：入口把计数器加到 2，分块读到 2。

为什么本插件暂时没这么做：每个懒加载界面都与入口共享模块（`team-presets-controller.ts`、`locales.ts`、`TeamPresetsSection.module.css`，花名册两页还共享 `presets.ts`、`team-search.ts`、`team-catalog.ts`、`keyword-search.ts`、`FieldPicker.tsx`、`CategorySelect.tsx`）。在不改组件 props 的前提下，能挪到这条边界后面的只有样式表与字典六项，所以收益上限是：

| 方案 | 首屏字节 | 省下 |
|---|---|---|
| 当前单文件 | 1,076,654 | — |
| 只推迟五个界面自身的代码 | 957,151 | 119,503（11.1%） |
| 交给打包器自动拆 | 980,830 | 96,947（9.0%），另外重复 22,556 字节 |

所以一次能用的拆分值入口的约 11%，不是体积数字暗示的 40%——因为界面本身很薄，大头是它与输入框控件共享的 controller 和字典。这是一件独立的事：需要把每个懒加载界面的 props 类型移到 type-only 模块，并把六个共享模块经本包 `./client` 面重新导出。

## 守护测试钉住了什么

这道缩减有两层守护——只靠读 `lib/` 的测试，要等到有人重建并提交之后才会发现回归。

**构建期**（`tools/build.mjs`）有两条断言会让构建直接失败：

- 已安装的 zod 必须仍有 `v4/locales/index.js` 与 `v4/locales/en.js`，这样 zod 搬家时是明确报错，而不是插桩悄悄失效；
- 产物写出后，三个产物各至多只能含一张每语种消息表，这样"构建成功但体积回弹"的布局变化会在发布前被拦下。

两条都验证过会失败：禁用钩子会得到 `zod locale shrink did not apply to lib/client.js: 61 per-language message tables are still inlined`，把路径指向 `v5/locales` 会得到缺桶文件错误。

**测试期**，以下任一情况会让 `tests/artifacts.spec.ts` 失败：

- `locales` 命名空间不再导出完整键表，或两个键塌缩到同一个工厂；
- 每语种独立表那种形态回来了（这是桩失效的标记，会静默增加约 270 KB）；
- 英文表不见了，那意味着缩减把默认表也带走了；
- 并且有一条负向对照证明该标记测试**能**失败，所以绿灯意味着缩减真的发生了，而不是正则从未匹配。

体积本身没有被断言：字节数会在任何一次合法重建时误报，真正要紧的是**哪些**表被内联，而不是总数。
