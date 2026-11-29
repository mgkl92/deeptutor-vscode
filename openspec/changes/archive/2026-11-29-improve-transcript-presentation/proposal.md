# 提案：借鉴上游 WebUI 的两处呈现细节

## Why

面板已经能渲染 Markdown 和区分历史/实时轮次，但和上游 WebUI 相比还缺两处“读起来顺”的细节，
而这两处恰好是上游踩过坑的地方：

1. 模型写公式的写法不统一：`$…$`、`$$…$$`、`\(...\)`、`\[...\]` 混着来，我们的渲染器只认 `$`，
   另外三种会原样显示成 LaTeX 源码；`##标题`（井号后没有空格）同样不生效。
2. 一轮里工具调用和过程叙述是平铺的两块，轮次一多面板就被撑得很长；上游把它们收进一个
   可折叠的 "activity" 区块，展开才看细节。

## What Changes

- 公式写法归一：行内支持 `\(...\)` 与 `$$...$$`，块级支持 `\[...\]`（含单行与多行），
  仍然只在扩展自带渲染器里生成数学样式，不引入 KaTeX、不加载远端资源。
- 标题归一：识别列首的 `##标题`（井号后无空格），按标题层级渲染；代码围栏内的内容不受影响。
- 过程叙述与工具时间线合并为一个可折叠的 **Activity** 区块：折叠标题显示工具步数、失败数、
  叙述字符数；运行中或存在失败工具时默认展开，完成后默认收起。
- 历史轮次的工具行保持现状（已经是单行摘要），不参与折叠。

## Capabilities

### New Capabilities

无。

### Modified Capabilities

- `chat-surface`：在“回答以安全 Markdown 呈现”下补充公式分隔符与无空格标题的场景；
  在“工具调用与结果时间线”下补充“一轮多次工具调用合并为可折叠区块”的要求与场景；
  在“区分叙述与最终回答”下补充叙述与工具共用同一活动区块。

## Impact

- 代码：`src/webview/markdown.ts`（公式/标题识别）、`src/webview/render.ts`（新增 `renderActivity`）、
  `src/webview/main.ts`（渲染活动区块）、`src/panel/html.ts`（布局与样式）。
- 依赖：无新增；不引入 KaTeX、不加载远端资源，CSP 不变。
- 上游契约：不修改 `vendor/upstream/**`，不新增 DeepTutor 端点；参考上游
  `web/lib/latex.ts`、`web/lib/latex-normalize.ts`、`web/lib/markdown-display.ts` 与
  `web/components/chat/messages/ChatMessageList.tsx` 的行为，按本项目结构重写。

## Non-goals

- 不做完整 LaTeX 归一化（不识别裸 LaTeX、不做转义美元符重写、不判断已知命令）。
- 不做公式排版（不引入 KaTeX/MathJax），只做“数学样式”。
- 不改历史会话的数据结构，不给工具行加分页/搜索。
- 不做“重新生成/分支/知识库选择”等更大的 WebUI 功能（留作后续 change）。
