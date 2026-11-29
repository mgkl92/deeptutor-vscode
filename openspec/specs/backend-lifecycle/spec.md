# backend-lifecycle Specification

## Purpose
让扩展在不假设用户环境的前提下找到、启动并复用 DeepTutor 后端，并把"为什么连不上"翻译成用户能照着做的一句话。

## Requirements

### Requirement: 定位 DeepTutor 可执行文件

扩展 SHALL 通过三层来源确定 `deeptutor` 可执行文件：用户设置中显式配置的路径、`PATH` 中的 `deeptutor`、以及 DeepTutor 桌面版安装目录下的捆绑运行时。定位失败时 MUST NOT 静默降级。

#### Scenario: 用户显式配置了路径

- **WHEN** 用户在设置中填写了 `deeptutor` 可执行文件的绝对路径且该文件可执行
- **THEN** 扩展只使用该路径，忽略 `PATH` 探测结果

#### Scenario: 找不到可执行文件

- **WHEN** 三层来源都未命中
- **THEN** 扩展显示"未找到 DeepTutor"状态，对话入口置为不可用，并提供安装文档链接与"手动指定路径"动作

### Requirement: 按需启动后端并等待就绪

扩展 SHALL 在用户首次发起请求时启动后端（`deeptutor serve`），并在就绪探测通过前拒绝发送 turn。判定依据 MUST 是可观测的健康信号，而不是进程存在与否。

#### Scenario: 后端未运行

- **WHEN** 用户发送第一条消息且本地后端未运行
- **THEN** 扩展启动后端进程，轮询就绪端点，就绪后自动发送该消息

#### Scenario: 后端已在运行

- **WHEN** 目标端口上已有可用的 DeepTutor 后端（就绪探测通过）
- **THEN** 扩展复用它而不启动第二个进程，并在界面上标明"已复用现有后端"

#### Scenario: 启动超时或进程提前退出

- **WHEN** 后端进程在超时时间内未就绪，或启动后立即退出
- **THEN** 扩展停止等待，展示退出码与该进程的错误输出摘要，并允许重试

### Requirement: 就绪失败时的可操作诊断

当后端启动失败时，扩展 SHALL 采集 DeepTutor 自带的诊断输出（`deeptutor doctor --format json`）并据此区分故障类别：未初始化、未配置模型、依赖缺失、端口冲突。

#### Scenario: 未完成初始化或未配置模型

- **WHEN** 诊断报告指出初始化或模型配置缺失
- **THEN** 扩展展示诊断给出的具体原因与可直接执行的修复命令，而不是通用的"连接失败"

#### Scenario: 依赖或模块缺失

- **WHEN** 诊断报告指出服务端模块未安装
- **THEN** 扩展展示缺失的模块名与对应的安装命令

### Requirement: 端口解析与冲突处理

扩展 SHALL 从 DeepTutor 的运行时设置中解析后端端口，并允许用户覆盖；端口被非 DeepTutor 进程占用时 MUST 明确区分"冲突"与"未启动"。

#### Scenario: 端口来自运行时设置

- **WHEN** DeepTutor 运行时设置中已配置后端端口
- **THEN** 扩展使用该端口，而不是写死的默认值

#### Scenario: 端口被其他程序占用

- **WHEN** 目标端口有监听者但就绪探测判定它不是 DeepTutor
- **THEN** 扩展报告端口冲突，提示改用其他端口，且不尝试结束该占用进程

### Requirement: 进程生命周期由扩展负责

扩展 SHALL 只终止自己启动的后端进程，MUST NOT 终止用户自行启动或复用的进程。

#### Scenario: 扩展停用

- **WHEN** 扩展被停用或窗口关闭，且当前后端由本扩展启动
- **THEN** 扩展终止该子进程及其子进程树

#### Scenario: 复用的后端

- **WHEN** 扩展停用时当前后端是复用或用户自行启动的
- **THEN** 扩展断开连接但保留该进程运行
