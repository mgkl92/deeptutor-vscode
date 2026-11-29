# turn-transport Specification

## Purpose
在编辑器进程内实现 DeepTutor turn protocol v2 的客户端侧语义，使界面层只需关心"消息流与状态"，不必处理连接、序号、重连和终态判定。

## Requirements

### Requirement: 发起 turn

扩展 SHALL 通过 WebSocket 向后端发送 `start_turn` 命令，携带会话 id（新建时省略）、能力名、用户文本、附件、工具与知识库选择，并声明协议版本。

#### Scenario: 新会话的第一轮

- **WHEN** 用户在未绑定会话的面板里发送消息
- **THEN** 扩展发送不带 `session_id` 的 `start_turn`，并从事件流中取得后端分配的会话 id 与 turn id

#### Scenario: 已有会话的后续轮

- **WHEN** 面板已绑定某会话，用户继续发送
- **THEN** 扩展在同一会话上发送 `start_turn`，后端历史与记忆延续

#### Scenario: 协议版本不匹配

- **WHEN** 后端返回的协议版本与客户端支持的版本不兼容
- **THEN** 扩展停止发送并给出明确的版本不兼容提示，而不是显示无响应的加载状态

### Requirement: 按序号有序交付事件

扩展 SHALL 以 `seq` 为唯一顺序依据交付事件：乱序到达的事件先缓冲，缺失序号的事件触发重放请求（`subscribe_turn` 带 `after_seq`），并在补齐后按序交付；不带 `seq` 的帧（如 `command_ack`、`pong`、`protocol_error`）MUST 被单独识别并旁路交付。

#### Scenario: 事件乱序到达

- **WHEN** 收到 `seq` 大于期望值的事件
- **THEN** 扩展缓冲该事件并请求缺失区间，补齐后按序交付，丢弃重复序号

#### Scenario: 非流式帧混入

- **WHEN** 连接上到达一个不带 `seq` 的帧（如 `command_ack`）
- **THEN** 扩展把它交给命令应答通道处理，不占用序号游标，也不影响后续流式事件的连续判定

#### Scenario: 序号出现无法补齐的缺口

- **WHEN** 重放请求后缺口仍未补上
- **THEN** 扩展将当前 turn 标记为"需要重新同步"，并允许用户重新订阅或重开面板

### Requirement: 断线后恢复进行中的 turn

扩展 SHALL 在同一 turn 未达终态时自动重连，并从中断处继续接收事件，不重复交付已交付的事件；重连失败达到上限时 MUST 转为可重试的错误状态。

#### Scenario: 网络短暂中断

- **WHEN** 连接断开而 turn 尚未终态
- **THEN** 扩展按退避策略重连，并以 `after_seq` 恢复订阅，界面继续增量更新

#### Scenario: 重连耗尽

- **WHEN** 重连达到上限仍失败
- **THEN** 扩展把 turn 标记为可重试的失败，保留已收到的内容，并提供"重试"动作

### Requirement: 取消进行中的 turn

扩展 SHALL 支持用户中断当前 turn；取消后的状态 MUST 以流式事件给出的终态为准，命令确认仅作为后置确认。

#### Scenario: 用户点击停止

- **WHEN** 用户在 turn 运行中触发停止
- **THEN** 扩展发送 `cancel_turn`，在收到终态事件（`done` 的 `metadata.status` 为 cancelled）后立即把 turn 标记为已取消并保留已产生的内容

#### Scenario: 命令确认晚于终态到达

- **WHEN** `command_ack` 在终态事件之后才到达，或根本不到达
- **THEN** 扩展不会因此延时解锁界面，已按终态完成的状态迁移不受影响

#### Scenario: 取消未被接受

- **WHEN** 取消命令返回未接受（例如 turn 已终态）
- **THEN** 扩展保持 turn 的实际终态，不显示"已取消"

### Requirement: 终态判定

扩展 SHALL 只在收到终态事件或后端报告 turn 状态为完成、失败、取消时结束一个 turn 的流式状态；MUST NOT 以连接关闭或空闲时间推断终态。

#### Scenario: 收到完成事件

- **WHEN** 事件流出现 `done`
- **THEN** 扩展把 turn 标记为完成，解除输入框禁用并持久化会话 id

#### Scenario: 连接关闭但无终态事件

- **WHEN** 连接关闭时该 turn 未出现任何终态信号
- **THEN** 扩展保持"进行中/待恢复"状态并按恢复流程处理，而不是当作完成

#### Scenario: 终态之后仍有后续事件

- **WHEN** 收到 `done` 之后，连接上仍到达带更大 `seq` 的事件（例如会话标题 `session_meta`）
- **THEN** 扩展继续按序处理这些事件并更新对应界面内容，不因 turn 已终态而丢弃它们或立即断开连接

### Requirement: 追问往返

扩展 SHALL 把后端发起的用户提问（`wait_for_input` 与 `ask_user` 工具结果）暴露给界面，并把用户回答通过 `submit_user_reply` 送回同一 turn。

#### Scenario: 后端要求补充信息

- **WHEN** 事件流中出现待输入的问题列表
- **THEN** 扩展把问题交给界面展示，turn 进入等待输入状态并解除输入锁定

#### Scenario: 用户提交回答

- **WHEN** 用户填写并提交回答
- **THEN** 扩展发送 `submit_user_reply`，turn 回到运行状态并继续接收事件

#### Scenario: 无人回答的超时情形

- **WHEN** 面板关闭或扩展重启导致该 turn 的等待输入无法继续
- **THEN** 扩展在恢复该会话时提示"该轮次等待输入已失效"，并允许重新发送问题

### Requirement: 运行中追加指示

扩展 SHALL 支持在 turn 运行期间追加一条用户指示，并允许在未被读取前撤回。

#### Scenario: 追加指示

- **WHEN** 用户在 turn 运行中输入补充说明并发送
- **THEN** 扩展以 `user_input` 命令发送该文本，并在时间线上标记为"已排队"

#### Scenario: 撤回未读取的指示

- **WHEN** 用户撤回一条尚未被后端读取的补充说明
- **THEN** 扩展发送带 `withdraw` 的 `user_input`，并从待发送列表移除该条

### Requirement: 上游契约漂移可见

扩展 SHALL 将上游生成的协议契约与传输实现固定在项目内，并提供可自动执行的漂移检测，使上游契约变化表现为构建失败而非运行时异常。

#### Scenario: 上游契约发生变化

- **WHEN** 上游生成的协议定义与项目内固定版本不一致
- **THEN** 漂移检测任务失败，并指出变化所在的定义名

#### Scenario: 运行时遇到未知事件类型

- **WHEN** 后端发送客户端未定义的事件类型
- **THEN** 扩展保留原始载荷、记录一次诊断日志并继续处理后续事件，不中断 turn
