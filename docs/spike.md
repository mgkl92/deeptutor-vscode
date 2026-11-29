# Spike 记录：DeepTutor turn protocol v2 实测

- 日期：2026-11-29
- 环境：Windows 11 + DeepTutor 桌面版 `1.7.4`（commit `341af371`），Node v22.23.5
- 后端来源：桌面版自带运行时（无需 pip 安装）
- 结论：**协议形状与扩展设计假设一致**，第 1 组 5 项全部验证通过；实测纠正了 3 处原先的假设（见 §4）

## 1. 运行环境（已确认可直接复用）

桌面版把整套运行时解包在本地，扩展的 `backend-lifecycle` 可以直接定位这些路径，不必要求用户 pip 安装：

| 用途 | 路径 |
|:--|:--|
| Python 解释器 | `%LOCALAPPDATA%\Open DeepTutor\runtimes\<runtimeId>\python\python.exe` |
| core 包（`PYTHONPATH`） | `%LOCALAPPDATA%\Open DeepTutor\runtimes\<runtimeId>\core` |
| 运行时主目录（`DEEPTUTOR_HOME`） | `%LOCALAPPDATA%\Open DeepTutor\workspace` |
| 活动 runtime 指针 | `%LOCALAPPDATA%\Open DeepTutor\active.json`（含 `runtimeId`） |
| 用户设置 | `<home>\data\user\settings\{system.json,auth.json,main.yaml,model_catalog.json,…}` |

启动方式（`spike/start-backend.sh`）：

```bash
DEEPTUTOR_HOME=<home> PYTHONPATH=<core> python.exe -m deeptutor serve --port 8001
```

实测 25 秒内 `/health/ready` 返回 200。`system.json` 实测：`backend_port: 8001`、`frontend_port: 3782`、`auth.enabled: false`。

**注意**：模型缺失时 `serve` 照常启动、`/health/ready` 返回 200，只有 turn 会失败；且模型是在**启动时**初始化的——在桌面版里改完模型必须重启后端才生效。所以"就绪"≠"能回答"（design D3）。

## 2. 一轮成功对话的完整事件序

`start_turn`（`capability: chat`）实测事件（`spike/out/events-real.ndjson`）：

| seq | type | 说明 |
|:--|:--|:--|
| 1 | `session` | `metadata.{session_id, turn_id}` |
| 2 | `stage_start` | `stage=responding` |
| 3 | `progress` | `metadata.trace_kind=call_status, call_state=running, call_kind=agent_loop_round` |
| 4 | `content` | 增量文本块；`metadata.trace_role=explore` |
| 5 | `progress` | `call_state=complete, call_role=finish, answer_visible=true` + 完整 usage |
| 6 | `stage_end` | |
| 7 | `result` | `metadata.{response, completed, engine:"agent_loop", scheduler, rounds, tool_steps, metadata:{context_budget, cost_summary, usage_summary}}` |
| 8 | `done` | `metadata.{status:"completed", usage_summary, user_message_id, assistant_message_id}` |

公共字段（每个事件都有）：`seq`（从 1 单调递增）、`turn_id`、`session_id`、`timestamp`、`protocol_version: "2.0"`。

`session_id` 在**顶层**，`done.metadata` 里没有；客户端别去 metadata 找会话 id。

### 2.1 文本事件的三种通道

- `thinking`：推理片段，**逐块非常密**（一次 25 秒的 turn 收到 652 个）。
- `content`：回答文本块；`metadata.trace_role` 区分 `explore`（过程）与 `finish`（最终回答），`call_role` 在轮次结束的 `progress` 上给出。
- `progress`：`call_status` 标记，用来给上面两类文本"定性"（对应 design 的"叙述 vs 最终回答"分区）。

**对扩展的含义**：必须做批量刷新/节流，不能每条事件触发一次 DOM 更新；`thinking` 与 `content` 要分开展示。

### 2.2 `subscribe_turn` 的重放语义（已确认）

| 请求 | 返回 |
|:--|:--|
| `after_seq: 0` | seq 1..3 全部重放 |
| `after_seq: 2` | 只回 seq 3 |

即 `after_seq` 表示"只补 seq **严格大于**它的部分"，正是断线续传需要的语义。

### 2.3 能力清单端点（供界面选择）

- `GET /api/capabilities/registered` → `{capabilities: [{id, kind, available, manifest: {name, description, description_i18n{en,zh,…}}}]}` —— 直接用这一个。
- `GET /api/sessions/capabilities` 返回的是另一件事（`{"submission_replacement": true}`），**不是**能力清单。

## 3. `cancel_turn` 与 `wait_for_input` 实测

### 3.1 取消

`--cancel-after 2500` 的实际时序：

```
seq 1   session
seq 2   stage_start
seq 3   progress
seq 4..20 thinking / content （已产生的内容）
seq 21  error  "Turn cancelled"  metadata={turn_terminal:true, status:"cancelled", error_code:""}
seq 22  done   metadata.status = "cancelled"
(无 seq) command_ack  {command_type:"cancel_turn", accepted:true}   ← 比终态晚约 100ms
```

要点：

- **`command_ack` 没有 `seq`**，是另一类帧；它**在终态事件之后**才到达（服务端要等 ownership 释放才回 ack）。
- 因此"已取消"这个状态只能从终态 `done.metadata.status` 得到，`command_ack` 只是后置确认；界面不能等 ack 才解锁。
- 已产生的内容完整保留在 `thinking`/`content` 里。
- 取消时 `error` 与 `done` 的 `metadata.status` **都是 `cancelled`**（早先这里记成 `failed`，由 transport 单测按真实夹具纠正）。

### 3.2 追问往返

`capability: ask_questions` 实测（`spike/out/events-askuser.ndjson`）：

```
tool_call    content="ask_user"  metadata.args = {intro, questions[...]}
tool_result  content="[awaiting user reply to: …]"  metadata.tool_metadata.ask_user = {…}
wait_for_input  metadata.ask_user = {intro, questions[{id, header, prompt, multi_select, options[{label, description}]}]}
(客户端发 submit_user_reply)
command_ack  {command_type:"submit_user_reply", accepted:true}   ← 无 seq
… turn 继续：tool_result / thinking / content / progress / stage_end / result / done
```

问卷结构可直接映射到 VS Code 的 QuickPick（`options[].{label,description}`）与 InputBox（自由文本），`multi_select` 决定单选/多选。

### 3.3 `done` 之后还有事件

成功的 ask_user turn 在 `done`（seq 1253）之后，**又收到一条 seq 1254 的 `session_meta`**：

```json
{"type":"session_meta","stage":"title","content":"Learning Linear Algebra From Zero",
 "metadata":{"title":"…","session_id":"…"},"seq":1254}
```

这是后端异步生成的会话标题。→ **收到 `done` 不能立刻断开 socket**，否则丢掉标题，会话列表里就是空标题。

## 4. 实测纠正的三处假设（已回写 spec / design）

1. 原以为取消要"等 `command_ack` 再标记已取消" → 实际终止判据是终态事件，ack 后置且无 `seq`。
2. 原以为 `done` 即流结束 → 实际之后可能还有 `session_meta` 等事件，需要短暂 lingering。
3. 原以为事件都是同构的 `StreamEvent` → 实际 `command_ack`/`pong`/`protocol_error` 等不属于流式事件、没有 `seq`，传输层要能区分两类帧。

## 5. `doctor --format json` 的输出结构（故障分类依据）

```json
{"checks": [
  {"key": "llm_config",      "status": "pass", "detail": "Active model: deepseek-v4.1-flash (custom).", "required": true},
  {"key": "llm_credentials", "status": "pass", "detail": "Credentials are configured for custom."},
  {"key": "llm_endpoint",    "status": "pass", "detail": "https://opencode.ai"},
  {"key": "storage",         "status": "pass", "detail": "Writable: …\\data\\user"},
  {"key": "rag",             "status": "skip", "detail": "No knowledge bases are configured."},
  {"key": "online",          "status": "skip", "detail": "Not requested. Use --online …"}
]}
```

可据以分类的就是 `key` + `status`：`llm_config`（未选模型）、`llm_credentials`（缺凭据）、`storage`（不可写）。实测未配模型时即 `llm_config: fail` + `llm_credentials: fail`（detail 里指名 provider）。

## 6. 复现

```bash
bash spike/start-backend.sh                              # 起后端（复用桌面版运行时）
node spike/probe.mjs --dump spike/out/e.ndjson            # 一轮普通对话
node spike/probe.mjs --turn <turn_id> --after-seq 2       # 重放验证
node spike/probe.mjs --message "…" --cancel-after 2500 --linger 4000   # 取消 + 抓后置 ack
node spike/probe.mjs --capability ask_questions --message "I want to learn something new" --reply "…" --linger 3000
bash spike/stop-backend.sh                                # 停后端
```
