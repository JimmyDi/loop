---

title: "在 Loop 里点了「仅允许一次」，第二次写同一个文件会怎样？"
summary: "在只读会话中连续写入同一个路径，跟踪一次审批如何影响磁盘上的文件，再看看审批期间文件被改动会发生什么。"
author: Di
category: engineering
publishedAt: 2026-12-20
draft: false
---

编程助手在同一轮对话里提出两次写入，目标都是同一个文件。你批准了第一次，第二次会直接执行吗？

在 Loop 0.13.0 的只读会话里，第二次写入会重新请求批准。无需配置模型账号就能验证这一点。一个[集成测试](https://github.com/JimmyDi/loop/blob/v0.13.0/packages/coding-agent/src/core/approvals/tool-approvals.test.ts)会提供两次工具调用，并检查临时工作区里的真实文件。

## 1. 先看文件里留下了什么

第一次调用内置的 `write` 工具，准备创建 `nested/file`，内容为 `approved`。测试批准这一次写入，工具随即创建文件。

第二次调用准备把同一个文件的内容换成 `denied`。Loop 发出新的审批请求，测试拒绝了它。此时第二次工具调用返回错误，文件内容仍为 `approved`，当前会话和会话头记录的权限也都保持为 `read-only`。

在 Web 界面展开操作详情，可以核对目标路径和准备写入的内容。审批卡可能显示 `workspace-write`，同时输入框旁的权限选择器仍然显示只读。前者说明这次操作需要什么权限，后者决定下一次调用默认能做什么。

## 2. 一次批准如何生效

Loop 的 [Agent 循环](https://github.com/JimmyDi/loop/blob/v0.13.0/packages/agent/src/agent-loop.ts)按顺序执行工具调用。第二次调用会等到第一次有了结果才开始。这让两次操作的先后关系清晰可查。具体的权限规则由编程会话执行。

发起审批前，文件工具先解析目标路径，记录当前文件状态，再为准备写入的内容计算摘要。会话把请求与正在执行的调用关联起来。选择「仅允许一次」后，当前调用会获得一份仅供这次替换使用的许可。文件工具消耗许可，并在写入前重新核对目标。

这种设计会增加确认次数。如果工具要反复改写同一个文件，只读会话就会反复询问。对于工作区内的普通文件，用户也可以单独选择工作区可写模式，改变后续调用的默认权限。

## 3. 等待批准时，文件又被改过了

假设审批卡还开着，编辑器先保存了更新的版本。此时即使点击允许，[文件检查](https://github.com/JimmyDi/loop/blob/v0.13.0/packages/coding-agent/src/core/permissions/file-approval.ts)也会发现变动，本次操作失败，编辑器保存的内容得以保留。[另一组测试](https://github.com/JimmyDi/loop/blob/v0.13.0/packages/coding-agent/src/core/permissions/file-approval.test.ts)还覆盖了符号链接改指其他目标、父目录被替换的情况。

这些检查能缩小并发冲突的时间窗口。其他进程仍可能在文件系统操作期间修改文件，最终是否写入成功要看工具返回的结果。

## 4. 在本地复现两个场景

准备好 Node.js 24 或更高版本和 pnpm 11，在 [Loop 源码](https://github.com/JimmyDi/loop/tree/v0.13.0)根目录运行以下命令。

```bash
pnpm install --frozen-lockfile
pnpm exec vitest run packages/coding-agent/src/core/approvals/tool-approvals.test.ts packages/coding-agent/src/core/permissions/file-approval.test.ts
```

这个例子只覆盖由会话管理的内置文件工具。批准解除沙盒限制的 Shell 命令，会让该命令以主机用户的权限运行。即使会话处于只读模式，模型请求也可能发往远程服务。处理私有代码前，建议先查看[权限范围和限制](https://github.com/JimmyDi/loop/blob/v0.13.0/packages/coding-agent/src/docs/permissions.md)。
