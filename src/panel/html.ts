import * as vscode from "vscode";

/**
 * Webview HTML shell: Content-Security-Policy with a per-load nonce, scripts
 * only from the extension's own bundle, and theme-driven styling.
 *
 * Per the webview security guidance, no inline script is allowed beyond the one
 * nonce-tagged bootstrap tag, and remote resources are not permitted.
 */
export function renderHtml(webview: vscode.Webview, extensionUri: vscode.Uri): string {
  const nonce = createNonce();
  const scriptUri = webview.asWebviewUri(
    vscode.Uri.joinPath(extensionUri, "dist", "webview", "main.js"),
  );
  const csp = [
    "default-src 'none'",
    `img-src ${webview.cspSource} data:`,
    `style-src ${webview.cspSource} 'unsafe-inline'`,
    `script-src 'nonce-${nonce}'`,
    `font-src ${webview.cspSource}`,
  ].join("; ");

  return `<!DOCTYPE html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta http-equiv="Content-Security-Policy" content="${csp}" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>DeepTutor</title>
    <style>
      :root { color-scheme: light dark; }
      * { box-sizing: border-box; }
      body {
        margin: 0;
        padding: 8px;
        display: flex;
        flex-direction: column;
        gap: 8px;
        height: 100vh;
        font-family: var(--vscode-font-family);
        font-size: var(--vscode-font-size);
        color: var(--vscode-foreground);
        background: var(--vscode-sideBar-background);
      }
      h1 { font-size: 0.95em; margin: 0; }
      .row { display: flex; gap: 6px; align-items: center; }
      .muted { opacity: 0.75; }
      .toolbar select { flex: 1; min-width: 0; }
      select, input, textarea, button {
        font-family: inherit;
        font-size: inherit;
        color: var(--vscode-input-foreground);
        background: var(--vscode-input-background);
        border: 1px solid var(--vscode-input-border, transparent);
        padding: 3px 6px;
      }
      button {
        color: var(--vscode-button-foreground);
        background: var(--vscode-button-background);
        border: none;
        cursor: pointer;
      }
      button:hover:not(:disabled) { background: var(--vscode-button-hoverBackground); }
      button:disabled { opacity: 0.5; cursor: default; }
      button.secondary {
        color: var(--vscode-button-secondaryForeground);
        background: var(--vscode-button-secondaryBackground);
      }
      #status {
        font-size: 0.85em;
        color: var(--vscode-descriptionForeground);
      }
      #scroll { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; }
      /* Activity fold: narration + tool timeline in one quiet block. */
      .activity {
        border-left: 2px solid var(--vscode-panel-border, #8884);
        padding-left: 6px;
      }
      .activity > summary {
        cursor: pointer;
        font-size: 0.85em;
        color: var(--vscode-descriptionForeground);
        list-style-position: inside;
      }
      .activity > summary:hover { color: var(--vscode-foreground); }
      .activity .activityMarker { font-variant-emoji: text; }
      .activity .activityMeta { opacity: 0.85; }
      .activityBody {
        display: flex;
        flex-direction: column;
        gap: 4px;
        margin-top: 4px;
      }
      .activity .narration {
        margin: 0;
        max-height: 14em;
        overflow: auto;
        white-space: pre-wrap;
        font-family: var(--vscode-editor-font-family);
        font-size: 0.85em;
        color: var(--vscode-descriptionForeground);
      }
      ul.tools { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
      ul.tools li {
        border-left: 2px solid var(--vscode-panel-border, #8884);
        padding: 2px 0 2px 6px;
        font-size: 0.85em;
      }
      ul.tools li.error { border-left-color: var(--vscode-errorForeground); }
      ul.tools li.running { border-left-color: var(--vscode-progressBar-background); }
      ul.tools .name { font-weight: 600; margin-left: 4px; }
      ul.tools .args, ul.tools .result {
        font-family: var(--vscode-editor-font-family);
        white-space: pre-wrap;
        opacity: 0.8;
      }
      .answer { line-height: 1.45; }
      .answer.markdown > :first-child { margin-top: 0; }
      .answer.markdown > :last-child { margin-bottom: 0; }
      .answer.markdown p { margin: 0 0 0.6em; }
      .answer.markdown h1, .answer.markdown h2, .answer.markdown h3,
      .answer.markdown h4, .answer.markdown h5, .answer.markdown h6 {
        margin: 0.9em 0 0.4em;
        line-height: 1.25;
        font-weight: 600;
      }
      .answer.markdown h1 { font-size: 1.25em; }
      .answer.markdown h2 { font-size: 1.15em; }
      .answer.markdown h3 { font-size: 1.05em; }
      .answer.markdown h4, .answer.markdown h5, .answer.markdown h6 { font-size: 1em; }
      .answer.markdown ul, .answer.markdown ol { margin: 0.3em 0 0.6em; padding-left: 1.4em; }
      .answer.markdown li { margin: 0.15em 0; }
      .answer.markdown blockquote {
        margin: 0.5em 0;
        padding: 0 0.7em;
        border-left: 2px solid var(--vscode-panel-border, #8884);
        color: var(--vscode-descriptionForeground);
      }
      .answer.markdown code {
        font-family: var(--vscode-editor-font-family);
        font-size: 0.92em;
        background: var(--vscode-textCodeBlock-background, #8881);
        padding: 0 3px;
        border-radius: 3px;
      }
      .answer.markdown .codeBlock {
        margin: 0.5em 0 0.7em;
        border: 1px solid var(--vscode-panel-border, #8884);
        border-radius: 4px;
        overflow: hidden;
        background: var(--vscode-textCodeBlock-background, #8881);
      }
      .answer.markdown .codeHeader {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: 2px 6px;
        font-size: 0.8em;
        color: var(--vscode-descriptionForeground);
        border-bottom: 1px solid var(--vscode-panel-border, #8884);
      }
      .answer.markdown .codeHeader button.copyCode {
        padding: 0 6px;
        font-size: 0.95em;
      }
      .answer.markdown .codeBlock pre {
        margin: 0;
        padding: 6px 8px;
        overflow-x: auto;
        font-family: var(--vscode-editor-font-family);
        font-size: 0.9em;
      }
      .answer.markdown .codeBlock pre code {
        background: none;
        padding: 0;
        font-size: 1em;
      }
      .answer.markdown .tableWrap { overflow-x: auto; margin: 0.5em 0 0.7em; }
      .answer.markdown table { border-collapse: collapse; font-size: 0.95em; }
      .answer.markdown th, .answer.markdown td {
        border: 1px solid var(--vscode-panel-border, #8884);
        padding: 2px 8px;
        text-align: left;
      }
      .answer.markdown th { background: var(--vscode-editorWidget-background, #8881); font-weight: 600; }
      .answer.markdown .align-center { text-align: center; }
      .answer.markdown .align-right { text-align: right; }
      .answer.markdown hr {
        border: none;
        border-top: 1px solid var(--vscode-panel-border, #8884);
        margin: 0.9em 0;
      }
      .answer.markdown .math {
        font-family: var(--vscode-editor-font-family);
        white-space: pre-wrap;
      }
      .answer.markdown .math.block {
        display: block;
        margin: 0.5em 0;
        padding: 4px 8px;
        overflow-x: auto;
        background: var(--vscode-textCodeBlock-background, #8881);
        border-radius: 4px;
        text-align: center;
      }
      .answer.markdown a.md-link {
        color: var(--vscode-textLink-foreground);
        text-decoration: none;
        cursor: pointer;
      }
      .answer.markdown a.md-link:hover { text-decoration: underline; }
      .answer.markdown a.md-link:focus-visible { outline: 1px solid var(--vscode-focusBorder); }
      .usage { font-size: 0.8em; }
      ol.citations { margin: 0; padding-left: 1.2em; font-size: 0.85em; }
      button.citation {
        background: none;
        color: var(--vscode-textLink-foreground);
        padding: 0;
        text-align: left;
      }
      button.citation:hover { text-decoration: underline; background: none; }
      .question { display: flex; flex-direction: column; gap: 2px; margin-bottom: 6px; }
      .question label { font-weight: 600; font-size: 0.9em; }
      .question p { margin: 0; font-size: 0.85em; }
      #error {
        border-left: 2px solid var(--vscode-errorForeground);
        padding-left: 8px;
        font-size: 0.9em;
      }
      #error .hint { color: var(--vscode-errorForeground); font-weight: 600; margin: 0 0 4px; }
      #error ul.remedies { margin: 4px 0; padding-left: 1.1em; }
      #error code { font-family: var(--vscode-editor-font-family); }
      .chips { display: flex; flex-wrap: wrap; gap: 4px; }
      .chips .chip {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: 0.8em;
        padding: 1px 4px 1px 6px;
        border: 1px solid var(--vscode-panel-border, #8884);
        border-radius: 8px;
        max-width: 100%;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .chips button.chipRemove {
        background: none;
        color: var(--vscode-foreground);
        padding: 0 2px;
        cursor: pointer;
      }
      .chips.sent button.citation { font-size: 0.8em; }
      #sessionsPanel {
        border-bottom: 1px solid var(--vscode-panel-border, #8884);
        padding-bottom: 6px;
        display: flex;
        flex-direction: column;
        gap: 4px;
        max-height: 40vh;
        overflow-y: auto;
      }
      #sessionSearch { width: 100%; }
      .sessionRow { display: flex; align-items: center; gap: 4px; }
      .sessionRow.active .sessionOpen { font-weight: 600; }
      button.sessionOpen {
        flex: 1;
        min-width: 0;
        text-align: left;
        background: none;
        color: var(--vscode-foreground);
        padding: 1px 2px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      button.sessionOpen:hover { background: var(--vscode-list-hoverBackground); }
      .sessionRow .when { font-size: 0.75em; flex: 0 0 auto; }
      button.sessionRename, button.sessionDelete {
        background: none;
        color: var(--vscode-descriptionForeground);
        padding: 0 3px;
      }
      button.sessionDelete[data-confirm="1"] { color: var(--vscode-errorForeground); font-weight: 700; }
      .turn { border-left: 2px solid var(--vscode-panel-border, #8884); padding-left: 6px; }
      .historyHeader {
        font-size: 0.8em;
        text-transform: uppercase;
        letter-spacing: 0.04em;
        margin: 4px 0 2px;
      }
      /* Loaded history: secondary, quiet (spec: chat-surface 历史/实时区分). */
      .turn.history {
        border-left-color: var(--vscode-panel-border, #8884);
        color: var(--vscode-descriptionForeground);
        opacity: 0.92;
      }
      /* The turn in front of the user: accented, labelled. */
      .turn.live {
        border-left-color: var(--vscode-focusBorder);
        padding: 4px 6px;
        border-radius: 0 4px 4px 0;
        background: var(--vscode-editorWidget-background, transparent);
      }
      .turnTag {
        display: inline-block;
        font-size: 0.72em;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        color: var(--vscode-descriptionForeground);
        margin-bottom: 3px;
      }
      .turn.live .turnTag { color: var(--vscode-focusBorder); font-weight: 600; }
      .questionText { margin: 0 0 4px; white-space: pre-wrap; }
      #composer { display: flex; flex-direction: column; gap: 6px; }
      #input { width: 100%; resize: vertical; min-height: 3.5em; }
      [hidden] { display: none !important; }
    </style>
  </head>
  <body>
    <div class="row toolbar">
      <h1>DeepTutor</h1>
      <select id="capability" title="Capability for the next message"></select>
      <button id="historyToggle" class="secondary" title="Saved conversations">History</button>
      <button id="newChat" class="secondary" title="Start a new conversation">New</button>
    </div>
    <div id="status" class="muted">waiting for extension host…</div>
    <section id="sessionsPanel" hidden>
      <div class="row"><input id="sessionSearch" type="text" placeholder="Search conversations…" /></div>
      <div id="sessionList"></div>
    </section>
    <div id="scroll">
      <section id="history" hidden></section>
      <section id="activity" hidden></section>
      <section id="questions" hidden></section>
      <section id="answer" hidden></section>
      <section id="citations" hidden></section>
      <section id="error" hidden></section>
    </div>
    <div id="attachments" hidden></div>
    <div id="composer">
      <textarea id="input" placeholder="Ask DeepTutor… (Enter to send, Shift+Enter for a new line)"></textarea>
      <div class="row">
        <button id="send">Send</button>
        <button id="stop" class="secondary" hidden>Stop</button>
        <button id="copyAnswer" class="secondary" hidden>Copy answer</button>
        <button id="saveAnswer" class="secondary" hidden>Save…</button>
      </div>
    </div>
    <script nonce="${nonce}" src="${scriptUri}"></script>
  </body>
</html>`;
}

function createNonce(): string {
  const possible = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let text = "";
  for (let i = 0; i < 32; i += 1) {
    text += possible.charAt(Math.floor(Math.random() * possible.length));
  }
  return text;
}
