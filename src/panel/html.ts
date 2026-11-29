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
      body {
        margin: 0;
        padding: 10px;
        font-family: var(--vscode-font-family);
        font-size: var(--vscode-font-size);
        color: var(--vscode-foreground);
        background: var(--vscode-sideBar-background);
      }
      h1 { font-size: 1em; font-weight: 600; margin: 0 0 8px; }
      .row { display: flex; gap: 6px; margin-bottom: 8px; }
      button {
        font-family: inherit;
        font-size: inherit;
        color: var(--vscode-button-foreground);
        background: var(--vscode-button-background);
        border: none;
        padding: 4px 8px;
        cursor: pointer;
      }
      button:hover { background: var(--vscode-button-hoverBackground); }
      #status, #log {
        font-family: var(--vscode-editor-font-family);
        font-size: 0.9em;
        white-space: pre-wrap;
        border-left: 2px solid var(--vscode-panel-border, #8884);
        padding-left: 8px;
        margin: 8px 0;
      }
      .muted { opacity: 0.7; }
    </style>
  </head>
  <body>
    <h1>DeepTutor</h1>
    <div class="row">
      <button id="ping">Ping extension host</button>
    </div>
    <div id="status" class="muted">waiting for webview…</div>
    <div id="log" class="muted"></div>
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
