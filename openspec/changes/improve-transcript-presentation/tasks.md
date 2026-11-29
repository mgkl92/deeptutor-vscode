# Tasks

## 1. 公式与标题归一

- [x] 1.1 块级识别 `\[ … \]`（单行与多行），与 `$$` 共用消费逻辑；验证：`markdown.test.ts` 覆盖单行、多行、未闭合三种输入
- [x] 1.2 行内识别 `\(…\)` 与 `$$…$$`，代码 span 内不识别；验证：测试断言行内公式、行内代码里的 `\(x\)` 保持原文
- [x] 1.3 行首无空格标题 `##标题` 按层级渲染；代码围栏内容不受影响；验证：测试覆盖 `##Title`、`#hashtag`（按标题处理，与上游一致）、围栏内的 `## x`
- [x] 1.4 用真实回答 fixture 回归：原有 `$…$`、`$$…$$`、表格、代码块结果不变；验证：既有 fixture 测试仍通过

## 2. 活动区块（叙述 + 工具折叠）

- [x] 2.1 新增 `renderActivity(state)`：合并叙述与工具行，summary 显示步数、失败数、叙述字符数；空时返回空串；验证：`render.test.ts` 断言结构、数值与转义
- [x] 2.2 默认展开规则：运行中/连接中/等待输入或存在失败工具时展开，完成后收起；验证：测试覆盖 running 与 completed 两种状态
- [x] 2.3 面板改为渲染 `#activity` 单个 section，移除 `#narration`/`#tools`；验证：`main.ts` 不再引用旧函数，`html.ts` 只有 `activity` 容器
- [x] 2.4 样式：活动区块用主题变量、summary 可点、折叠箭头、叙述与工具列表的间距；验证：`npm run build` 通过且样式选择器存在于构建产物

## 3. 文档

- [x] 3.1 更新 `docs/ui.md`：公式分隔符、无空格标题、Activity 区块的展开规则；验证：文档描述与渲染器/渲染层行为逐条对照

## 4. 集成验证

- [x] 4.1 `npm run ci` 全绿；验证：命令退出码为 0
- [x] 4.2 `npm run test:backend` 通过；验证：真实后端用例全部通过
- [x] 4.3 `openspec validate improve-transcript-presentation --strict` 通过；验证：命令退出码为 0

## Workflow follow-up

- 归档 change：`openspec archive improve-transcript-presentation`，把 delta 合入 `openspec/specs/chat-surface/spec.md`
- 更新 `docs/acceptance.md` 的需求 → 证据表（公式分隔符、Activity 折叠两行）
