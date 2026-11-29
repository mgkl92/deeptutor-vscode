# Design

## Context

动机见 `proposal.md`。这里只记录约束与依据。

上游（`HKUDS/DeepTutor`，Apache-2.0）已经提供了客户端所需的一切，且这些形状可直接从源码确认：

- `deeptutor/api/contracts/turn_protocol.py`：`PROTOCOL_VERSION = "2.0"`，`ClientCommand` 是 11 个命令的判别联合（`start_turn`/`subscribe_turn`/`cancel_turn`/`submit_user_reply`/`user_input`/`regenerate`/…），`ServerEvent` 是 `StreamEvent`（含 `seq`）与 `CommandAckEvent`/`ProtocolErrorEvent`/`ActiveTurnInfo`/`PongEvent` 的联合。
- `deeptutor/modules/manifests/server.json`：`unified_ws:router` 以**无前缀**挂载（`/ws`），REST 统一 `/api/...`，附件与产物在 `/files/...`。
- `deeptutor_cli/main.py`：`serve` 只起 FastAPI（先 `require_module("server")`），`doctor --format json` 输出可解析的就绪报告；后端端口来自运行时设置。
- `web/` 下的 Next 前端是本协议的参考实现，其中 `web/contracts/generated/turn-protocol.ts`（由后端 JSON Schema 生成）、`web/features/chat/transport/TurnRuntimeClient.ts`（重连、`seq` 补洞、ack 超时）与 `web/lib/quote-attachments.ts`（引文附件）是可移植的 TypeScript 资产。

关键外部约束：上游 CORS 在关闭认证时为 `allow_origin_regex = r"https?://.*"`（`deeptutor/api/main.py`），而 VS Code webview 的 origin 是 `vscode-webview://<uuid>`，**匹配不上**。这条约束直接决定了下面的第一个决策。

## Goals / Non-Goals

**Goals:**

- 用一个可测试的传输层把协议 v2 的复杂度关在 extension host 内，界面层只消费"消息流 + 状态机"。
- 让上游契约变化在 CI 里失败，而不是在用户运行时变成空白面板。
- 后端是可选的：用户没装、没配置、端口冲突时，扩展给出可执行的下一步，而不是通用错误。

**Non-Goals:**

- 不追求像素级复刻 Web 版；MVP 只做对话 + 会话 + 上下文 + 落盘。
- 不实现编码智能体能力（补丁、终端、diff、诊断）。
- 不做离线/无后端模式：所有推理都在 DeepTutor 侧。
- 本期不设计多用户与远程后端，但传输层不得假设"后端在 localhost"以外的更多东西，以免未来改动扩散。

## Decisions

### D1：所有网络访问在 extension host，webview 只做渲染

webview 通过 `postMessage` 与扩展通信，由扩展侧持有 WebSocket、HTTP 与可能的令牌。

- 理由：CORS 约束（见 Context）使 webview 直连在默认配置下必然失败；把网络收在一处也让诊断、日志、超时与重试只有一个实现。
- 备选 A：webview 直连后端 —— 需要改上游 CORS 正则或让用户配 `cors_origin`，违背 zero fork。
- 备选 B：扩展内起一个本地 HTTP 代理端口供 webview 用 —— 多一个端口的生命周期与安全面，收益仅是"webview 能自己发请求"，不需要。
- 代价：事件需要跨 boundary 序列化。缓解：只传渲染所需字段，工具原始载荷按需请求。

### D2：复用 `deeptutor serve`，而不是 `start`，也不是每轮 spawn CLI

- 理由：`serve` 只启动后端，不需要 Node/Next 前端；常驻进程避免每轮冷启动；且 `ask_user` 的追问往返只在 WS 会话里成立——`deeptutor run --format json` 在无头模式会把 `ask_user` 用空回复自动消解（`deeptutor_cli/common.py:stream_turn_as_json`）。
- 备选：每轮 `deeptutor run ... --format json` 子进程 —— 实现最短，但冷启动代价高、无法交互式追问、取消只能杀进程、也没有断线重放。作为"后端启不来"的降级路径都不合适，直接放弃。
- 备选：`deeptutor start`（含 Next 前端）—— 引入 Node 构建与第二个端口，本扩展不需要那套 UI。

### D3：端口与就绪判定以后端为唯一真相

端口解析顺序：用户设置 → 上游运行时设置（`data/user/settings/system.json` 的 `backend_port`）→ 上游默认值。就绪判定用 `/health/ready` 的 2xx，启动失败用 `deeptutor doctor --format json` 分类。

- 理由：写死 8001/3782 会在用户改过端口后静默连错；进程存活不等于可服务（上游 `/health/ready` 明确区分 503 未就绪与协调不可用）。
- 备选：只信端口探测（先探 3782 再探 8001）—— 会在端口冲突时误判别人的服务为 DeepTutor。

### D4：vendor 上游契约与传输实现，并锁定漂移

把 `turn-protocol.ts`、事件解析与 `TurnRuntimeClient` 的等价实现放进项目内，记录来源 commit；CI 跑上游的 `python scripts/export_frontend_contracts.py --check` 语义（对比固定版本的 schema 摘要）与本地 `contracts:check`。

- 理由：上游无 npm 发布包；`minimum_web_protocol_version` 已经是 2.0，说明它敢破兼容。让变化变成构建失败，比运行时 `unknown event` 好。
- 备选：运行时动态读取后端 `/openapi.json` 或协议文档 —— 类型信息丢失，且无法在编译期发现不兼容。
- 代价：升级是显式动作（更新 vendor + 重新生成 + 过测试），不能自动跟随。

### D5：webview 用 Vite + React 独立构建，不继承 Next

- 理由：上游 `web/` 是 Next App Router，带大量路由/服务端假设，搬进 webview 只会带来构建与运行时负担。真正复用的是纯 TS 的契约、传输与引文逻辑，它们没有框架依赖。
- 备选：直接嵌上游 Web 版（iframe 或 `webview` 加载 `deeptutor start` 的 3782）—— 那等于把浏览器应用塞进编辑器，与"IDE 原生体验"目标冲突；可作为逃生方案的备注，不实现。
- 样式跟随 VS Code 主题变量，不引入独立设计系统。

### D6：界面状态机以 turn 为单位，而非以消息为单位

面板状态取 `idle | connecting | running | waiting_input | recovering | failed`，由传输层事件驱动；UI 不允许自行推断终态（对应 spec：终态判定）。

- 理由：上游协议把"进行中/等待输入/恢复中"做成显式状态，照搬即可避免"永远转圈"这类客户端经典故障。
- 备选：以前端时间线推断 —— 会在断线后误判。

### D7：会话选择按窗口隔离

会话 id 存 `workspaceState`（每窗口），后端地址/可执行路径存 settings（每用户）。恢复进行中 turn 时先查该会话的活动 turn，再以 `after_seq` 订阅。

- 理由：同一用户多窗口看不同会话是常态；把会话 id 放全局会让两个窗口互相顶掉。

### D8：进程清理用进程树终止

扩展启动的后端记录 pid 并标记归属；停用时终止整棵进程树（Windows 用 `taskkill /T`，POSIX 用进程组），复用的进程只断开连接。

- 理由：`deeptutor serve` 会拉起子进程（渲染器、沙箱等），只杀父进程会留孤儿占端口。

## Risks / Trade-offs

- [上游协议 2.0 破坏性变化] → vendor + CI 漂移检测；运行时对未知事件类型保留原始载荷并继续（spec 已要求），不整轮崩溃。
- [用户环境里没有 Python/DeepTutor] → 不打包运行时；用 `doctor` 的分类诊断给出可执行修复，并在 README 写清前置条件。
- [webview ↔ extension 序列化开销] → 事件按需精简，工具完整载荷点击时才取；历史消息分页。
- [Windows 子进程清理不彻底] → 进程树终止 + 端口释放校验；失败时在状态栏提示并给出手动清理命令。
- [多用户模式 403] → MVP 明确只支持 `AUTH_ENABLED=false`；开启认证时在状态栏直接说明不支持，而不是让用户对着 403 猜。
- [上游 `learning` 权限策略变化导致 REST 403] → 只依赖最小端点集（`/api/sessions`、能力清单），并在错误里区分权限与连接。
- [vendor 代码被上游重构而不再可对比] → 记录来源 commit 与文件哈希，升级时人工 diff，不追求自动合并。

## Migration Plan

新项目，无既有用户与数据需要迁移。发布策略：

1. 预发布（`--pre-release`）先跑一次真实后端的手工验收清单：启动、追问、取消、断线重连、引用回跳、落盘。
2. 正式发布前置检查：`validate --strict`、契约漂移检查、README 非官方声明、扩展 ID 不使用 DeepTutor 商标。
3. 回滚：卸载扩展即可；扩展不改动 DeepTutor 数据目录，除用户主动触发的文件写入（写在本工作区内）。

## Open Questions

- 是否要在后续支持 VS Code Web / Remote（webview 与 extension host 分离，`/ws` 需经端口转发）。不影响本期 spec 与任务拆分。
- 长会话历史是否需要搜索高亮与按轮跳转（当前只做加载与滚动）。
- 是否把 vendor 的传输层抽成可复用包，供未来其他编辑器客户端使用。
