# 文档

`dsh-agent-team-presets` 的文档入口。[README](<../../README.zh.md>) 是总览与安装入口；需要更深入的内容都从这里进。

[English](<../en/index.md>)

## 从这里开始

| 你想… | 读这个 |
|---|---|
| 装上插件并逐步看到效果（带截图） | [新手必读（图文）](<guide/getting-started.md>) |
| 选择安装渠道、固定版本、安全升级 | [安装与升级](<guide/install.md>) |
| 配置团队、成员、展示元数据与分类 | [使用团队](<guide/using-teams.md>) |
| 了解私有团队技能库与预设分享 | [私有团队技能](<guide/team-skills.md>) |
| 打开子代理卡片标签 | [集成](<guide/integrations.md>) |
| 了解面向智能体的工具、工具策略与安全边界 | [工具权限与安全](<reference/tools-and-permissions.md>) |
| 配置第二意见，或判断什么时候值得咨询 | [顾问咨询](<guide/advisor.md>) |
| 了解看门狗会报告什么、又从不做什么 | [团队看门狗](<guide/watchdog.md>) |
| 排查团队、成员或安装问题 | [排障](<reference/troubleshooting.md>) |
| 知道十一个内置团队各包含什么、每个角色负责什么 | [内置团队](<builtin-teams.md>) |
| 知道某个角色拿到哪些团队技能、这些技能做什么 | [内置团队技能](<builtin-team-skills.md>) |
| 参与插件本身的开发 | [架构与开发](<developer/architecture.md>) |

## 文档地图

| 文档 | 覆盖内容 | 是否随 npm 包发布 |
|---|---|---|
| [README.md](../../README.md) · [中文](<../../README.zh.md>) | 总览、为什么需要、主要功能、快速开始、文档导航 | 是 |
| [docs/en/guide/getting-started.md](../en/guide/getting-started.md) · [中文](<guide/getting-started.md>) | 图文走查：选团队、改成员、技能库、插件联动 | 是 |
| [docs/en/guide/install.md](../en/guide/install.md) · [中文](<guide/install.md>) | 安装渠道、安装源选择、固定版本、升级安全、安装校验 | 是 |
| [docs/en/guide/using-teams.md](../en/guide/using-teams.md) · [中文](<guide/using-teams.md>) | 配置团队、成员面板、字段含义、展示元数据、分类与搜索 | 是 |
| [docs/en/guide/team-skills.md](../en/guide/team-skills.md) · [中文](<guide/team-skills.md>) | 私有技能库、按角色作用域、导入与扫描、依赖检查、预设分享 | 是 |
| [docs/en/guide/integrations.md](../en/guide/integrations.md) · [中文](<guide/integrations.md>) | 子代理卡片标签与随包替换包 | 是 |
| [docs/en/guide/advisor.md](../en/guide/advisor.md) · [中文](<guide/advisor.md>) | 顾问：两层开关、路由配置、按需调用与定期审阅、何时值得咨询、对话里的回显、预算 | 是 |
| [docs/en/guide/watchdog.md](../en/guide/watchdog.md) · [中文](<guide/watchdog.md>) | 看门狗：失败分类与恢复预算、空闲等待检测、它从不做什么 | 是 |
| [docs/en/reference/tools-and-permissions.md](../en/reference/tools-and-permissions.md) · [中文](<reference/tools-and-permissions.md>) | 面向智能体的工具、策略模式、首轮注册、安全边界 | 是 |
| [docs/en/reference/troubleshooting.md](../en/reference/troubleshooting.md) · [中文](<reference/troubleshooting.md>) | 配置被覆盖、内置排障技能、常见问题、已知限制 | 是 |
| [docs/en/developer/architecture.md](../en/developer/architecture.md) · [中文](<developer/architecture.md>) | 集成方式、源码导航、开发命令 | 是 |
| [docs/en/developer/client-bundle-size.md](../en/developer/client-bundle-size.md) · [中文](<developer/client-bundle-size.md>) | 浏览器包内容、Zod 语种表缩减、为何回退代码分块 | 是 |
| [docs/en/builtin-teams.md](../en/builtin-teams.md) · [中文](<builtin-teams.md>) | 十一个内置预设：系列、角色、适用场景、恢复语义、记录存放位置 | 是 |
| [docs/en/builtin-team-skills.md](../en/builtin-team-skills.md) · [中文](<builtin-team-skills.md>) | 14 个随包团队技能：分类、各角色默认绑定、本地副本、作用域 | 是 |
| `docs/internal/` | 开发笔记、审计、验收与发布证据 | 否——本地材料，不入库 |

上面每份公开文档都随包发布，并包含它引用的截图。`docs/internal/` 本身不入库，也不会被任何公开页面链接。

## 本文档的约定

- **团队名**保留原文并附上存储标识，例如 轻量研发团队 `builtin-lightweight`。标识才是配置文件、导出文档与缺陷报告应当引用的东西。
- **角色名**用存储中的原名（`team-lead`、`executor`、`repository-specialist`）。默认技能绑定就是按它匹配的，所以照引不译。
- **技能 id** 是模型使用的 kebab-case 名（`git-release-hygiene`）；中文那一列只是显示名。
- 英文文档放在 `docs/en/`，中文文档放在 `docs/zh/`；两边相对路径一致、事实一一对应。

## 相关

- [新手必读（图文）](<guide/getting-started.md>)
- [使用团队](<guide/using-teams.md>)
- [内置团队](<builtin-teams.md>)
- [顾问咨询](<guide/advisor.md>)
- [团队看门狗](<guide/watchdog.md>)
- [内置团队技能](<builtin-team-skills.md>)
