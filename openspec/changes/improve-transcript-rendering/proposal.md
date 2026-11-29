# 提案：把回答渲染成安全的 Markdown，并区分历史轮次与实时轮次

## Why

DeepTutor 的回答本身就是 Markdown（标题、列表、表格、代码块、公式），但面板一直用
`white-space: pre-wrap` 当纯文本显示，用户看到的是 `## 标题`、`| a | b |` 这样的原始符号，
代码和公式没有可读性。同时，打开一个已保存的会话后，历史轮次与当前正在进行的一轮在视觉上
完全一样：用户分不清哪一段是刚问的、哪一段是几周前的记录。

## What Changes

- 回答区改用安全的 Markdown 渲染：标题、列表、表格、引用、行内代码、代码围栏、链接。
  渲染结果只由本地代码生成，所有文本先转义，**不解析、不注入任何原始 HTML**，
  与现有 CSP（`script-src 'nonce-…'`、`default-src 'none'`）兼容，不引入内联脚本。
- 代码块带语言标签和"复制"按钮，内容通过 `postMessage` 交给扩展 host 写剪贴板。
- 可选公式：`$…$` 与 `$$…$$` 以专用数学样式呈现（等宽、可选中、不加载远端 KaTeX 资源）；
  货币等误判场景（`$5 … $10`）保持原样文本。
- 回答中的链接可点：`http(s)` / `mailto` 交给扩展 host 用系统浏览器打开；本地路径（含
  `#L12` 行号）交给 host 定位到编辑器。点击一律不走 webview 自身导航。
- 历史轮次与实时轮次视觉区分：历史区加"Earlier in this conversation"标题、降饱和的
  历史样式；当前轮用强调色左边框和"Current"标签；两者共用同一套 Markdown 渲染。
- 工具时间线、引用列表、追问表单、错误横幅的现有行为不变。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `chat-surface`：新增"回答以安全 Markdown 呈现"要求；新增"历史轮次与实时轮次可区分"要求。
  现有"区分叙述与最终回答""引用可追溯""面板状态可见"等要求不变，只是最终回答的呈现方式
  从纯文本变为 Markdown。

## Impact

- 代码：`src/webview/render.ts`（回答/历史渲染）、新增 `src/webview/markdown.ts`（纯函数渲染器）、
  `src/webview/main.ts`（链接与代码复制的事件分发）、`src/panel/html.ts`（样式）、
  `src/shared/messages.ts`（复用 `copy`、`openSource` 消息，不新增网络面）。
- 依赖：不新增运行时依赖，Markdown 渲染器随 webview bundle 一起打包。
- 上游契约：不修改 `vendor/upstream/**`，不新增 DeepTutor 端点。只消费已有的
  WebSocket `/ws` 事件（`content`、`progress`、`result`、`sources`）与面板现有消息通道。
- 保存/导出（`artifact-capture`）不变：仍以 Markdown 落盘；`Copy answer` 仍复制原始 Markdown 源码。

## Non-goals

- 不追求 CommonMark/GFM 全量兼容：只覆盖 DeepTutor 回答里实际出现的语法，遇到不认识的
  结构按段落文本原样显示，不丢内容。
- 不做富文本编辑、不做语法高亮主题引擎、不加载任何远端资源（字体、KaTeX、图片）。
- 不支持原始 HTML 透传（`<div>`、`<script>`、`<img>` 一律转义为文本）。
- 不改变上游事件语义，不在 webview 里发起任何网络请求。
- 不重排历史会话的数据结构，也不改 `history` 消息的字段。
