# Design

## Context

动机见 `proposal.md`。当前实现里，回答、历史轮次和提问附件都走
`src/webview/render.ts` 的字符串模板，回答用 `escapeHtml` + `white-space: pre-wrap` 当纯文本显示。
面板的 CSP 在 `src/panel/html.ts` 里是 `default-src 'none'` + 单一 nonce 脚本，样式允许
`'unsafe-inline'`；所有后端访问都在 extension host（design D1，见归档 change 的 `design.md`），
webview 只能 `postMessage`。

可复用的现成通道：

- `openSource`（webview → host）：`{ path?, url?, line?, title? }`，host 侧用 `planSourceOpen`
  决定打开编辑器还是浏览器（`src/ui/sources.ts`，已有单测）。
- `copy`（webview → host）：把字符串写入剪贴板。
- 回答正文来自 reducer 的 `state.answer`，历史回答来自 `HistoryTurn.answer`；两者都是原始
  Markdown 字符串，保存/导出仍是 Markdown（`artifact-capture` 不变）。

## Goals / Non-Goals

**Goals:**

- 渲染器是纯函数：输入 Markdown 字符串，输出 HTML 字符串，能在 Node 下直接单测。
- 安全性质可断言：输出里不会出现原始 HTML 元素或脚本，链接不会让 webview 导航。
- 历史与实时轮次共用同一渲染路径，避免两套行为漂移。

**Non-Goals:**

- 不追求 CommonMark 全量合规，也不引入 Markdown 解析依赖。
- 不做数学排版（不加载 KaTeX/MathJax），只做"数学样式"。
- 不改 reducer、不改 `history` 消息结构、不做流式增量渲染。

## Decisions

### D1：自研最小 Markdown 渲染器，而不是引入 `markdown-it`

`src/webview/markdown.ts` 用块级扫描 + 行内扫描实现 DeepTutor 回答里实际出现的语法。

- 理由：安全边界可控（先转义、后拼标签，永远不会透传原始 HTML）；零运行时依赖，webview
  bundle 不因一个渲染器增重；纯函数便于逐条断言 CSP 相关性质。`markdown-it` 的 HTML 关闭
  只是第一步，链接路由、代码复制、公式样式仍要自己写。
- 备选 A：`markdown-it` —— 成熟，但引入依赖、默认链接行为要再包装，且公式仍需自写插件。
- 备选 B：把回答交给 host 渲染再回传 HTML —— 把不可信字符串跨 boundary 传来传去，
  安全审查更难，收益为零。
- 代价：只覆盖已知语法。缓解：未知结构退化为转义段落，内容不丢。

### D2：块级与行内两段式，标签只由渲染器产生

块级扫描按行识别：围栏代码块、`$$` 公式块、ATX 标题、分隔线、引用、GFM 表格、有序/无序列表
（按缩进嵌套）、段落。行内扫描处理代码 span、`$…$`、加粗、斜体、删除线、链接、自动链接。
每条文本片段都过 `escapeHtml`；属性值单独转义。渲染器不生成 `style` 属性（CSP 只允许
扩展自带样式类），也不生成 `onclick` 之类内联处理器。

### D3：链接与复制复用既有消息，不新增 host 接口

- 链接渲染成 `<a class="md-link" role="link" tabindex="0" data-url="…">` 或 `data-path="…"`
  （本地路径，`#L12` 解析成 `line`），**不写 `href`**：webview 不会导航，CSP 也不必放开
  `navigate-to`。点击/回车由 `main.ts` 事件委托转成 `openSource`。
- 只允许 `http:`/`https:`/`mailto:` 作为外部链接；其余 scheme（`javascript:`、`data:`、`vscode:`…）
  按纯文本呈现，不给 `data-url`。
- 代码块渲染 `<button class="copyCode">`，点击时从同块 `<code>` 的 `textContent` 取原文，
  发既有的 `copy` 消息；不把代码内容塞进属性。

### D4：公式是"可选呈现"，不是排版引擎

`$$…$$` 作为块级 `<div class="math block">`，行内 `$…$` 作为 `<span class="math">`，内容转义。
识别规则保守：行内要求 `$` 后与闭合 `$` 前都不是空白、闭合 `$` 后不紧跟数字（避免把
"$5 … $10" 当公式）；不闭合则按文本。用等宽字体呈现，不宣称是 TeX 排版。

### D5：历史/实时的区分放在渲染容器上

`renderHistory` 给每轮输出 `<article class="turn history">`，实时轮输出
`<article class="turn live">`；历史区外层加标题"Earlier in this conversation"。
样式只用主题变量：历史用 `--vscode-panel-border` 与降饱和前景，实时用 `--vscode-focusBorder`。
不改 reducer 的状态形状，也不给 `HistoryTurn` 加字段，因此不需要数据迁移。发送新消息时的调用点
从 `clearConversation` 改为直接 `beginTurn(state, …)`：过去会把刚加载的历史一起清掉，与"历史
保持可读"矛盾；`beginTurn` 本来就只重置本轮字段。

### D6：整段重渲染，不做增量

`paint()` 每次事件重建 answer/history 的 HTML。回答体量小（<几十 KB），重渲染成本可接受；
增量解析器会引入两套代码路径，收益不抵复杂度。渲染器对未闭合围栏容错，流式过程中不会抛错。

## Risks / Trade-offs

- [自研解析器边界情况出错] → 未知语法退化为转义文本，并用手工用例 + 真实回答 fixture 覆盖主要结构。
- [流式过程中未闭合的围栏/表格导致闪烁] → 未闭合围栏按代码块渲染到文本末尾；表格不完整时按段落处理。
- [链接 `data-*` 被 XSS 利用] → 属性值转义、scheme 白名单、不设 `href`，点击路径只走已测试的 `openSource`。
- [历史/实时样式在浅色主题下对比不足] → 只用 VS Code 主题变量，不写死颜色；两处容器类名由单测锁定。
- [性能：每次事件全量重渲染] → 回答长度受后端输出约束；如后续出现卡顿，再按"answer 变化才重渲染"限流。

## Migration Plan

无持久化格式变化：旧会话打开后即用新渲染，保存/导出仍是 Markdown。回滚只需还原本次提交，
不影响已保存的会话与设置。

## Open Questions

- 是否需要把"公式呈现"做成可关闭的设置项？等真实使用反馈，不影响本次 spec 与实现。
