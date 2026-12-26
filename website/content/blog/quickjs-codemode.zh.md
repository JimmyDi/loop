---

title: "Loop 的 QuickJS CodeMode 实现：接入多个 MCP 工具时不让上下文失控"
summary: "拆解 Loop 如何通过隔离的 QuickJS WebAssembly worker 实现 MCP 工具按需发现、串行嵌套审批、默认严格输出上限与明确的不回滚语义。"
author: Di
category: engineering
publishedAt: 2026-12-25
draft: false
---

给 coding agent 接入多个 MCP 服务器后，上下文会同时承受两重压力。第一重来自启动阶段：无论当前轮次用不用得到，所有服务器的工具 schema 都会一次性塞进初始请求；第二重来自执行过程：目录列表、检索结果、工单详情等中间返回会原封不动进入对话历史，模型还没来得及筛选，上下文已经被占满。

Loop 用 `codemode` 处理这两个问题：它把模型编写的 JavaScript 放进隔离的 QuickJS WebAssembly worker 中运行。当会话存在就绪的 MCP 工具或宿主提供的脚本工具时，`coding-agent` 会自动注入 `codemode`，同时把 MCP 工具 schema 留在初始模型请求之外；底层的 `@loop/agent` 循环本身保持不变。

本文围绕 [Loop `v0.13.0`](https://github.com/JimmyDi/loop/tree/v0.13.0) 的实现，说明这套机制的运行边界、发现目录、嵌套审批桥接、输出护栏与已知限制。

## 1. 把 MCP schema 留在初始提示之外

`coding-agent` 不会把几十个 MCP 工具定义直接注册进模型请求，而是只在 `<mcp_servers>` 中提供一份精简的就绪服务目录，并暴露单一入口 `codemode({ code })`。模型在脚本内按需检索并查看参数定义：

```javascript
const matches = await searchTools("list directory", { namespace: "filesystem" });
text(matches);
text(await describeTool(matches[0].name));
```

确认 schema 后，下一次脚本再按实际参数调用目标工具，并且只把需要的字段输出回对话上下文：

```javascript
const matches = await searchTools("list directory", { namespace: "filesystem" });
const result = await tools[matches[0].name]({ path: "<allowed-directory>" });
text(result.content);
```

[`catalog.ts`](https://github.com/JimmyDi/loop/blob/v0.13.0/packages/coding-agent/src/core/codemode/catalog.ts) 会切分标识符（`camelCase`、`snake_case` 与命名空间），对工具名、描述、服务器 ID 和顶层参数名按词频加权匹配（稀有词权重更高）。空搜索始终返回空数组；如果脚本最后一次搜索未命中且没有调用任何嵌套工具，回执会提示当前可用命名空间。`describeTool` 传入未知名称或访问不存在的 `tools.<name>` 时，错误信息会附带最多 3 个相近标识符，便于模型在下一轮直接修正而无需拉取全量目录。

| 辅助接口                                           | 契约说明                                                                                   |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `await searchTools(query, { limit?, namespace? })` | 检索工具名、描述、服务器 ID 与顶层参数名。默认返回 10 条，上限 50 条，查询最长 1000 字符。 |
| `await describeTool(name)`                         | 返回单个工具的名称、描述、命名空间和完整参数 schema。                                      |
| `await describeNamespace(serverId)`                | 列出指定服务器 ID 或 `builtin` 下的全部工具名称与描述。                                    |
| `await tools[name](args)`                          | 串行执行嵌套调用；MCP 工具与返回图片的内置工具返回 `{ content }`，其余内置工具返回文本。   |
| `text(value)` / `return value` / `image(block)`    | 只把筛选后的文本或 base64 图片块写入最终工具结果。                                         |

## 2. 在独立的 QuickJS WebAssembly worker 中隔离执行

[`tool.ts`](https://github.com/JimmyDi/loop/blob/v0.13.0/packages/coding-agent/src/core/codemode/tool.ts) 每次调用都会通过 `@earendil-works/pi-codemode` 在独立 Node worker 里启动一个全新的 QuickJS WebAssembly 虚拟机。脚本只能访问隔离的 JSON 工具桥接对象，拿不到 Node 全局对象、宿主运行时句柄、文件系统、网络 `fetch`、模块导入或定时器。

资源与生命周期上限全部在宿主边界强制执行：

| 限制项               | 默认值 / 上限                                                                     |
| -------------------- | --------------------------------------------------------------------------------- |
| 脚本源码体积         | 最大 64 KiB                                                                       |
| 单次脚本嵌套调用数   | 最多 64 次（即使使用 `Promise.all` 仍按顺序串行执行）                             |
| QuickJS 虚拟机堆内存 | 256 MiB                                                                           |
| 脚本超时             | 默认 5 分钟；可在第一行通过 `// @options: {"timeout_ms": ...}` 调整，上限 60 分钟 |
| 输出文本预算         | 默认 20 KiB 且约 5000 tokens（可通过 `max_output_tokens` 下调）                   |
| 输出图片预算         | 解码后总计 4 MiB；超出部分会显式省略并提示                                        |

每次脚本都从干净状态启动，运行时的 `store`/`load` 仅在本次调用内有效，不会跨脚本持久化。`codemode` 不能递归调用自身；如果宿主注册了同名的自定义 `codemode` 工具，该轮运行会直接拒绝而不会覆盖生成入口。

## 3. 嵌套调用继续受宿主权限与审批约束

批准一次 `codemode` 脚本执行，并不等于自动授权脚本能发现的所有工具。每次 `await tools[name](args)` 都会回到宿主侧，先走模型运行时的参数校验，再经由 [`tool-approvals.ts`](https://github.com/JimmyDi/loop/blob/v0.13.0/packages/coding-agent/src/core/approvals/tool-approvals.ts) 中的 `approval.executeNested` 执行：

- **强制串行执行**：即便脚本里写了 `Promise.all(...)`，宿主仍用内部队列顺序调度，确保审批卡片有序弹出且副作用顺序确定。
- **独立子审批上下文**：每次子调用都会分配派生 ID（`<parentToolCallId>/1`、`/2`……），审批请求明确展示实际子工具名和捕获的参数，脚本本身拿不到任何审批句柄或宿主执行器。
- **目录变更即刻失效**：禁用、重连或刷新 MCP 服务器时，已捕获的工具与会话授权同步作废，新目录在下一轮用户输入时生效。
- **取消信号透传**：脚本终止信号会与子工具信号合并，脚本结束时未 `await` 的挂起调用会被取消。

开启本地会话 trace 时，`executeNested` 会在宿主侧记录有序的 `nested_tool.started` 与 `nested_tool.completed` 事件，用于排查 worker 崩溃或超时前的部分执行。需要说明的是，本地 trace recorder 属于异步尽力落盘日志，并不等同于覆盖宿主进程硬崩溃的同步写前日志（WAL）。

## 4. 默认严格的输出上限与明确的不回滚语义

静默截断超长输出会制造一种隐蔽故障：模型只看到 JSON 数组或日志的前半段，却误以为已经读完完整数据并据此下结论。

在 [`output.ts`](https://github.com/JimmyDi/loop/blob/v0.13.0/packages/coding-agent/src/core/codemode/output.ts) 中，执行成功但超过 20 KiB / 5000 tokens 预算的脚本默认会直接失败（`strict_output: true`），不返回残缺正文。错误信息会给出保留与原始字节/token 规模，以及紧凑的 `Nested calls: name (status), ...` 调用清单，引导模型对只读查询改写过滤或分页逻辑。

如果调用方明确需要一份受控预览（例如调用了非幂等工具或需要抽样检查原始结构），可以在脚本第一行显式声明 `// @options: {"strict_output": false}`。截断预览会以 `TRUNCATED` 提示开头，尽可能保留完整的 JSON 数组元素或完整文本行，并把错误信息与嵌套调用摘要与截断正文分开展示。

所有失败回执都会明确提示恢复边界：已经完成或发出的工具调用不会回滚，系统也不会自动重试。对于发出后结果未知的 MCP 调用（例如超时或断连），Loop 会标记该工具，要求下一次调用重新经过人工审批，避免静默重放已授权动作。

## 5. 取舍与本地验证

CodeMode 用多一步脚本编排，换取更低的初始提示开销与更可控的上下文占用。在只接了一两个工具的简单任务里，相比直接工具调用会多出一层脚本生成延迟。当前的工具发现采用大小写不敏感的词频加权匹配，不包含语义向量检索；适配器也尚未暴露 MCP `structuredContent`，不支持跨脚本状态持久化或在脚本内部回调模型。

无需配置真实模型账号，即可在本地跑完发现质量、输出截断、取消传播与嵌套审批隔离测试。准备好 Node.js 24+ 和 pnpm 11，在 [Loop 源码](https://github.com/JimmyDi/loop/tree/v0.13.0)根目录运行：

```bash
pnpm install --frozen-lockfile
pnpm exec vitest run \
  packages/coding-agent/src/core/codemode/catalog.test.ts \
  packages/coding-agent/src/core/codemode/output.test.ts \
  packages/coding-agent/src/core/codemode/tool.test.ts
```

其中发现测试覆盖了 100 个工具上的 30 组合成查询，脚本与输出测试则验证了嵌套审批隔离、挂起调用取消、默认超限失败和结构化截断预览。完整契约可参考 [Codemode 文档](https://github.com/JimmyDi/loop/blob/v0.13.0/packages/coding-agent/src/docs/codemode.md)。
