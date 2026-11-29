# Proposal

## Why

DeepTutor 是一个学习/研究型智能体运行时（知识库 RAG、可审计记忆、阅读与练习、多能力 turn 引擎），但它目前只有两种界面：浏览器里的完整 Web 应用，和终端里的 REPL/NDJSON。开发者实际上长时间停留在 VS Code 里，却必须切窗口才能问一句、查一段引用、把结论存下来。

上游已经把接入所需的一切都暴露成协议了——WebSocket `/ws`（turn protocol v2，带 `seq` 重放、`cancel_turn`、`user_input`、`submit_user_reply`），REST `/api/*`，以及只起后端、不需要 Node/Next 的 `deeptutor serve`。缺的只是一个编辑器内客户端。现在做，是因为协议 v2 和生成好的 TypeScript 契约（`web/contracts/generated/turn-protocol.ts`）已经稳定可用，客户端不必再猜后端形状。

## What Changes

- 新增一个 VS Code 扩展（TypeScript，esbuild 打包），提供：侧边栏对话面板、命令面板动作、状态栏后端状态指示。
- 新增后端生命周期管理：定位并启动 `deeptutor serve`，用 `deeptutor doctor --format json` 与 `/health/ready` 判定就绪，退出时清理子进程；失败时给出可操作的诊断提示。
- 新增 turn 传输层（运行在 extension host）：连接 `/ws`、发送 v2 命令、按 `seq` 补洞与断线重连、取消与中途追加、识别终态。
- 新增编辑器上下文接入：把选区/当前文件作为 `type: "quote"` 附件（base64 UTF-8 文本，上游上限 12000 字符）随提问发送；引用可点回源文件。
- 新增会话浏览：列出/搜索/切换/重命名/删除 `/api/sessions` 中的会话，重开未完成的 turn。
- 新增成果落盘：把回答、笔记、习题写成当前工作区里的 Markdown 文件。
- 不修改上游 DeepTutor 任何代码（zero fork）。

## Capabilities

### New Capabilities

- `backend-lifecycle`: 定位 DeepTutor CLI、启动/复用/停止后端进程，判定就绪，并把安装/配置类故障翻译成可操作提示。
- `turn-transport`: extension host 内的 turn protocol v2 客户端——连接、命令、事件流、序号重放、重连、取消、终态；以及上游契约漂移的检测。
- `chat-surface`: 编辑器内的对话界面——能力选择、流式回答、工具调用与引用时间线、`ask_user` 追问、中断与重生成。
- `editor-context`: 让编辑器内容进入提问——选区/文件作为 quote 附件、`@文件` 引用、长内容处理、引用回跳。
- `session-browser`: 会话的浏览与恢复——列表、搜索、切换、重命名、删除，以及未完成 turn 的恢复。
- `artifact-capture`: 把会话产出写成工作区文件——回答存为 Markdown、笔记追加、习题生成。

### Modified Capabilities

（无。这是新项目，`openspec/specs/` 目前为空。）

## Non-goals

- 不做编码智能体：不提供写文件补丁、终端执行、diff/checkpoint、诊断或内联补全——那是 Kilo Code/Cline 的领域，本扩展与之并存而非竞争。
- 不把 VS Code 打开的文件夹注册成 DeepTutor 工作区，也不做 `link-folder` 知识库同步（留作后续 change）。
- 不做记忆审计面板、知识库管理 UI、书籍/阅读/练习等上游全部页面；MVP 只覆盖对话与会话。
- 不支持多用户（`AUTH_ENABLED=true`）、远程/自托管后端、团队共享。
- 不打包 Python 运行时；依赖用户本机已有的 DeepTutor 安装。

## Impact

- 新仓库/新项目，无既有代码被影响。
- 依赖上游公开接口（不可改，只能适配）：
  - WebSocket：`/ws`（`deeptutor/api/routers/unified_ws.py`，挂载见 `deeptutor/modules/manifests/server.json`）
  - REST：`GET /api/sessions`、`GET /api/sessions/capabilities`、`GET /api/capabilities/registered`、`/api/settings/workspace` 只读部分
  - 静态/附件：`/files/attachments/{session_id}/{attachment_id}/{filename}`、`/files/outputs/*`
  - CLI：`deeptutor serve`、`deeptutor doctor --format json`、`deeptutor config show`
- 需要 vendor 上游契约与传输实现：`web/contracts/generated/turn-protocol.ts`、`web/contracts/parse/*`、`web/features/chat/transport/TurnRuntimeClient.ts`、`web/lib/quote-attachments.ts`。
- 运行时依赖：Node 20+（VS Code 自带）、`ws`（或用 VS Code 的 WebSocket 支持）、esbuild/vitest 作为开发依赖。
- 许可与标识：上游 Apache-2.0；扩展须标注为非官方客户端，且不使用 DeepTutor/HKUDS 作为自身品牌。
