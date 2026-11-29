# Tasks

## 1. 安全 Markdown 渲染器

- [x] 1.1 新增 `src/webview/markdown.ts`：块级（围栏代码、`$$` 公式、标题、分隔线、引用、表格、列表、段落）与行内（代码 span、`$…$`、加粗/斜体/删除线、链接、自动链接）渲染，文本一律先转义；验证：`src/__tests__/markdown.test.ts` 覆盖各块级/行内结构，输出包含预期标签
- [x] 1.2 断言安全性质：原始 HTML/`<script>` 不生成元素、无 `on*=` 属性、无 `style=` 属性、无 `<script` 字符串；验证：同一测试文件中的转义与注入用例
- [x] 1.3 链接只允许 `http:`/`https:`/`mailto:`，渲染为无 `href` 的 `data-url`；本地路径渲染 `data-path` 并把 `#L12` 解析为行号；验证：测试断言 `javascript:`/`data:` 链接退化为文本
- [x] 1.4 公式识别保守化：`$5 … $10` 保持文本，`$…$`/`$$…$$` 输出 `.math` 样式；验证：测试覆盖货币误判、行内/块级公式与未闭合 `$`
- [x] 1.5 用真实回答 fixture（`src/__tests__/fixtures/turn-ask-user.ndjson` 的 `result.metadata.response`）渲染一次，断言标题/表格/代码/公式/引用链接都被识别且无原始 HTML 泄漏；验证：该 fixture 测试通过

## 2. 回答区接入与交互

- [x] 2.1 `renderAnswer` 改用渲染器输出 `.answer.markdown`，`Copy answer` 仍复制原始 Markdown；验证：`render.test.ts` 断言回答容器类名与代码块存在
- [x] 2.2 `main.ts` 增加事件委托：`.md-link` 点击/回车 → 既有 `openSource`；`.copyCode` → 从同块 `<code>` 取文本发既有 `copy`；验证：单测覆盖链接目标解析（`render.test.ts` / `markdown.test.ts`）；真实点击列入 `docs/acceptance.md` 的"需要人看"清单
- [x] 2.3 `renderHistory` 用同一渲染器渲染历史回答，并保留既有附件/工具行；验证：`sessions.test.ts` / `render.test.ts` 断言历史回答为 Markdown 而非原始符号
- [x] 2.4 在 `src/panel/html.ts` 补齐 Markdown 样式（标题、列表、表格、代码块、引用、公式、链接），只用主题变量与类名；验证：`npm run build` 后 CSP 仍为 `default-src 'none'` + 单一 nonce 脚本，面板无内联样式属性

## 3. 历史轮次与实时轮次的视觉区分

- [x] 3.1 `renderHistory` 每轮输出 `article.turn.history`，历史区加"Earlier in this conversation"标题；验证：`render.test.ts` 断言类名与标题
- [x] 3.2 实时轮输出 `article.turn.live` 并带"Current"标记；验证：`render.test.ts` 断言类名与标记
- [x] 3.3 样式用主题变量区分（历史：`--vscode-panel-border` + 降饱和；实时：`--vscode-focusBorder`）；验证：构建产物里存在两类选择器（类名由 `render.test.ts` 锁定）；主题观感列入 `docs/acceptance.md` 的"需要人看"清单

## 4. 文档

- [x] 4.1 更新 `docs/ui.md`：回答渲染规则（支持的语法、公式的范围、链接去向、代码复制）、历史/实时的视觉差异；验证：文档描述与渲染器行为逐条对照

## 5. 集成验证

- [x] 5.1 跑 `npm run ci`（drift/typecheck/build/单测/扩展宿主/openspec）全绿；验证：命令退出码为 0
- [x] 5.2 跑 `npm run test:backend`（真实后端 8001，桌面版运行时）验证端到端仍能完成一轮；验证：5 个真实后端测试通过
- [x] 5.3 `openspec validate improve-transcript-rendering --strict` 通过；验证：命令退出码为 0

## Workflow follow-up

- 归档 change：`openspec archive improve-transcript-rendering`，让 delta spec 合入 `openspec/specs/chat-surface/spec.md`
- 更新 `docs/acceptance.md` 的需求 → 证据表（Markdown 渲染、历史/实时区分两行）
