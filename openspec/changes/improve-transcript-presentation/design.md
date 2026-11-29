# Design

## Context

现状见 `proposal.md`。渲染器在 `src/webview/markdown.ts`，块级扫描之后由 `renderInline` 处理行内；
工具与叙述由 `src/webview/render.ts` 的 `renderTools` / `renderNarration` 分别输出到
`#tools` / `#narration` 两个 section。上游的实现已经确认过两条经验：

- `web/lib/latex-normalize.ts`：remark-math 只认 `$…$`/`$$…$$`，而模型会写 `\(...\)`/`\[...\]`；
  归一化必须在代码块/行内代码之外进行。
- `web/components/chat/messages/ChatMessageList.tsx` + `components/activity`：叙述和工具步骤
  属于同一次“活动”，按轮次折叠，而不是各占一块。

## Goals / Non-Goals

**Goals**

- 四种公式写法在回答里都得到一致呈现，且不误伤代码块。
- 工具/叙述占用的垂直空间从“永久展开”变成“一眼摘要 + 按需展开”。

**Non-Goals**

- 不复制上游 661 行的 `latex-normalize.ts`；不处理裸 LaTeX、不重写 `$` 转义。
- 不把 Activity 折叠状态持久化（流式期间 DOM 会被整体重建，持久化收益低）。

## Decisions

### D1：公式分隔符在现有块级/行内两段式里识别，不做整文预处理

- 块级：`consumeMathBlock` 额外识别 `\[ … \]`（单行与多行），沿用 `$$` 的消费逻辑。
- 行内：`renderInline` 在代码 span 之后、普通文本之前，用
  `(?<!\\)\\\((.+?)\\\)` 与 `\$\$[^$\n]+?\$\$` 提取，内容转义后包进 `.math`。
- 理由：我们的渲染器已经是“块 → 行内”两段式，先做代码/公式遮罩再处理文本，天然满足
  “代码块内不归一化”；引入上游的 masking/restore 只会重复已有职责。
- 备选：抄上游 `normalizeMathMarkup` 全量归一化 —— 661 行，覆盖裸 LaTeX 与歧义 `$`，
  超出本 change 需要，且会改变现有“货币不误判”的测试预期。

### D2：无空格标题只在列首识别

`^ {0,3}(#{1,6})(?!#)([^\s#].*)$` 作为 ATX 标题的第二条规则，放在围栏/公式之后。
与上游 `normalizeAtxHeadings` 一致：列首的 `#词` 一律按标题处理（`##Answer`、`#hashtag` 都会成为
标题）；代码围栏内容在块级扫描时已被消费，所以示例代码不受影响。这是有意的取舍——模型漏写
空格的标题远比正文以 `#词` 开头的段落常见。

### D3：Activity 区块由渲染层组合，不改 reducer

新增 `renderActivity(state)`：当 `tools` 与 `narration` 都为空时返回空串；否则输出
`<details class="activity">`，`summary` 里给出 `⟳/⚠`、步数、失败数、叙述字符数。
默认展开条件：`status` 为 `running`/`connecting`/`waiting_input`，或存在 `error` 工具。
把 `#narration` 与 `#tools` 两个 section 合并为 `#activity`；reducer 与 `ChatState` 不变。
理由：折叠是纯呈现；状态机不关心 DOM 结构。

### D4：历史轮次不折叠

历史轮次里的工具行已经是“一行一个”的摘要，折叠反而增加一次点击；保持现状，避免同一份
`HistoryTurn` 在两处渲染出不同结构。

## Risks / Trade-offs

- [`#标题` 被误判] → 只认列首且井号后紧跟非空白、非井号字符；代码围栏优先消费。
- [`\[` 出现在数学文本中] → 只在行首（块级）或成对出现（行内）时识别，未闭合按文本处理。
- [流式期间折叠状态被重建] → 默认展开/收起由状态决定，用户手动展开会在下个事件被覆盖；
  流式结束后不再重建，手动态得以保留。
- [工具很多时 summary 信息过载] → 只显示步数、失败数、叙述字符数，不列工具名。

## Migration Plan

无数据迁移；旧会话打开后即用新渲染。回滚只需还原提交。

## Open Questions

- 是否把 Activity 的折叠状态持久化到 webview 的 `setState`？等真实使用反馈，不影响本次 spec。
