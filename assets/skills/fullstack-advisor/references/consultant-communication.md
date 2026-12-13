# Consultant Communication Contract

> **适用边界：本文件只描述路径二（召唤顾问成员，多轮往返）。**
>
> 若队长使用 `consult_advisor` 工具（路径一，默认路径），**不要**套用下面的字段。工具会自动转发整个会话轨迹，顾问自己执行三段式审查；此时再手写 `DECISION` / `CONTEXT` / `CONSTRAINTS` 会让顾问读到队长的**转述**而不是**原始证据**，这正是顾问退化成"把已知结论重新排版"的原因。
>
> 判断方法：你在写一份要发出去的咨询包 → 路径二，用本文件；你只是调用一个工具 → 路径一，不要写这些字段。

本文件规定**路径二**下顾问与队长之间的咨询输入和建议输出。字段按任务相关性填写，不要求每次填满。

## 队长 → 顾问

```text
TYPE: TECHNICAL_CONSULT
CONSULT_ID: <optional stable ID>
DECISION: <decision to make>
CONTEXT: <essential verified facts and source locations>
CONSTRAINTS: <approved boundaries and technical constraints>
QUESTION: <specific question>
DISCOVERY: LEADER_FINDINGS | DELEGATED_DISCOVERY
OUTPUT: RECOMMENDATION + TRADE_OFFS + RISKS + ACCEPTANCE + PRODUCT_AMBIGUITY
```

`CONTEXT` 优先使用路径、符号、接口或现有文档引用。不要粘贴整段会话或完整项目背景。

## 顾问 → 队长

```text
TYPE: TECHNICAL_ADVISORY
CONSULT_ID: <when assigned>
RECOMMENDATION: <preferred option>
RATIONALE: <decisive reasons>
TRADE_OFFS: <material costs>
RISKS: <critical risks>
ACCEPTANCE:
- AC-01: <verifiable condition>
PRODUCT_AMBIGUITY: NONE | <questions requiring user decision>
EVIDENCE: <source locations, when relevant>
CONFIDENCE: HIGH | MEDIUM | LOW
DETAILS: ON_REQUEST
```

### 字段留空的条件

这些字段是**可选的**，填满不是目标。以下情形应当留空或写明不适用：

- `ACCEPTANCE`：该决策没有可独立验证的产出时（纯取舍判断、架构方向选择、命名约定），写 `ACCEPTANCE: N/A — <为什么无法验收>`。**不要为填满而虚构验收条件**：一条无法执行的验收条件比没有更糟，它会让执行者去验证一件与决策无关的事。
- `TRADE_OFFS`：只有一条可行方案时留空，并说明为什么不存在重要备选。
- `PRODUCT_AMBIGUITY`：没有需要用户裁决的问题时写 `NONE`，不要为了显得周全而制造歧义。
- `EVIDENCE`：结论不依赖具体代码位置时（例如纯粹的流程建议）留空。

### CONFIDENCE 的判定标准

置信度是**对自身调查程度的自评**，不是对结论正确性的保证。按以下判据填写，不要默认 HIGH：

| 值 | 判据 |
|---|---|
| `HIGH` | 有直接证据支持（读过的代码、跑过的测试、运行结果），且已排除主要替代解释。 |
| `MEDIUM` | 读了关键路径但未运行验证，或结论依赖一到两个未直接核对的假设。 |
| `LOW` | 结论依赖未验证的假设，或未读相关代码，仅依据队长转述或一般经验。 |

填 `LOW` 不是失职。在信息不足时给出高置信度才是。

## 信息分级

- **L0 — Decision**：推荐结论、关键理由、是否需要队长采取行动。默认交付。
- **L1 — Evidence**：必要的文件路径、符号、数据、测试或来源。支持结论时附带。
- **L2 — Detail**：完整方案比较、深入论证、详细设计和资料清单。队长请求后再展开。

精简不得隐藏会改变决策的风险、约束或不确定性。`RATIONALE` 提供可审查理由，不提供隐藏思维链。

## 交付规则

- 顾问提供建议，不声称已经实现或验证。
- 验收契约描述预期通过条件；实际测试由执行者运行并报告。
- 产品歧义交给队长向用户澄清。
- 技术建议与已批准边界冲突时，明确标记影响和需要的裁决。
- 无实质新信息时不发送重复进度。
