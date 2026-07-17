# adapters/

后端适配器层（PRD §6 第 2 层）。每个后端一个适配器：把该后端的结构化输出翻译成 `shared/` 里的归一化事件，并把 UI 回传的控制消息翻译回该后端的原生调用。

本目录目前为空，占位分层。落地顺序：

- **M0-3** · `mock/` —— 播放脚本化事件流驱动 UI，不接真实 CLI、不碰鉴权。
- **M1** · `claude-code/` —— Agent SDK / stream-json 驱动（路径待 auth spike 定夺，见 PRD §10）。
- **M4** · `codex/` —— App Server / `exec` JSON。

约束：适配器只依赖 `@shared` 的契约，不反向依赖 `renderer/`。UI 不感知后端差异。
