# AI Terminal

**一个内嵌真终端的桌面应用：普通命令照常在终端里跑，跑编码 agent（Claude Code，之后是 Codex）时，把权限请求、提问和多 agent 协作渲染成原生 UI。**

> **状态**：个人项目，还在开发中，没有发布版本。M0 骨架、M1 Claude Code 适配器、M2 多轮对话已完成；
> 下一步是 M4 Codex 适配器。详见 [PRD §9](PRD.md#9-里程碑与范围切分)。仅在 macOS 上验证过。

---

## 为什么做它

编码 CLI 现在有两种界面，各缺一块：

- **纯终端**只拿到「在第几行第几列画什么字」的字节流，没有语义。能换颜色字体，但做不出权限弹窗、多 agent 看板，硬做就是屏幕抓取。
- **IDE 插件面板**能画 diff 和权限，但把整个会话压成一条线性时间线，子 agent 只是折叠起来的工具块，看不出谁在做什么、谁卡住了、谁在问你。

而 Agent SDK 的结构化输出里其实带着全部所需数据（`parent_tool_use_id` 归属、子 agent 类型、`canUseTool` 权限回调、`AskUserQuestion`）。AI Terminal 把这些画成 **teams-first** 的界面。

## 现在能做什么

- **真终端**：xterm.js + node-pty，多 tab，跑任意 shell 命令。
- **非模态权限卡片**：权限请求堆叠显示，标明是哪个 agent 发起的、为什么被拦；可以一边看 teams 面板一边决定先批谁。
- **Teams 面板**：每个 agent（含子 agent）一条泳道，显示状态和派生树（主 agent → 子 agent → 孙 agent）。
- **提问浮层**：`AskUserQuestion` 弹出多选浮层，回答后 agent 继续。
- **多轮对话**：一个长驻会话里连续对话，可中断；「已中断」显示为中性灰，只有真出错才标红。

规划中：diff 审阅、`SendMessage` agent 间消息可视化、状态栏、Codex 后端。

## 架构

三层，自下而上：

1. **终端外壳**：xterm.js 渲染 + node-pty 起 PTY。
2. **后端适配器**（[`adapters/`](adapters/)）：每个 CLI 一个适配器，把它的结构化输出翻译成统一事件。Claude Code 用 [Agent SDK](https://www.npmjs.com/package/@anthropic-ai/claude-agent-sdk) 的 `query()` 驱动；`mock/` 播放脚本化事件，不需要真 CLI。
3. **统一事件模型 + React UI**（[`shared/`](shared/)、[`renderer/`](renderer/)）：UI 只认统一事件，不感知后端差异。接 Codex 只需要写一个新适配器。

数据流：`UI → 控制消息 → 适配器 → CLI`，`CLI → 适配器 → 统一事件 → UI`。

**不碰鉴权**：AI Terminal 只拉起你本机已经登录好的 `claude` CLI（用订阅账号 `/login`），不读、不存、不中转任何凭据，也不需要设置 `ANTHROPIC_API_KEY`。

## 自己跑

要求：macOS、Node.js 和 npm，并且已经装好 [Claude Code](https://docs.anthropic.com/en/docs/claude-code) 并登录。

```bash
git clone https://github.com/Qtssuisz/ai-terminal.git && cd ai-terminal
npm install          # 会顺带为 Electron 重新编译 node-pty
npm run dev          # 开发模式启动
```

测试：

```bash
npm test             # 单元测试（vitest）
npm run typecheck
npm run test:e2e     # 端到端测试（Playwright 驱动真实 Electron，会先自动构建）
```

## 目录

| 目录 | 内容 |
|---|---|
| `main/` | Electron 主进程：PTY、会话管理、IPC |
| `renderer/` | React UI：终端 tab、teams 面板、权限卡片、提问浮层、对话面板 |
| `shared/` | 统一事件模型、IPC 契约、主题 |
| `adapters/` | 后端适配器（`claude-code/`、`mock/`） |
| `e2e/` | Playwright 端到端测试 |
| `docs/` | 各阶段的技术验证（spike）和验收报告 |
| `PRD.md` | 产品需求文档（唯一活文档） |

## License

[MIT](LICENSE)
