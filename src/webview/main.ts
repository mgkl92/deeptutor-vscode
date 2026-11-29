/**
 * Webview entry. No Node, no `vscode` module — only the acquireVsCodeApi bridge.
 *
 * Group 5 replaces this scaffold with the real chat surface; here it exists to
 * prove the message round-trip through the extension host.
 */

type HostMessage =
  | { type: "status"; state: string; detail: string }
  | { type: "pong"; payload: string }
  | { type: "newChat" }
  | { type: "attachSelection"; text: string; fileName: string; startLine: number; endLine: number }
  | { type: "stopTurn" };

interface VsCodeApi {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
}

declare function acquireVsCodeApi(): VsCodeApi;

const vscode = acquireVsCodeApi();

const statusEl = document.getElementById("status");
const logEl = document.getElementById("log");
const pingButton = document.getElementById("ping");

function setStatus(text: string): void {
  if (statusEl) statusEl.textContent = text;
}

function appendLog(text: string): void {
  if (!logEl) return;
  logEl.textContent = `${logEl.textContent ?? ""}${text}\n`;
}

window.addEventListener("message", (event: MessageEvent<HostMessage>) => {
  const message = event.data;
  switch (message.type) {
    case "status":
      setStatus(`${message.state}: ${message.detail}`);
      break;
    case "pong":
      appendLog(`host echoed: ${message.payload}`);
      break;
    case "newChat":
      appendLog("new chat requested by host");
      break;
    case "attachSelection":
      appendLog(
        `attached ${message.fileName}:${message.startLine}-${message.endLine} (${message.text.length} chars)`,
      );
      break;
    case "stopTurn":
      appendLog("stop requested by host");
      break;
  }
});

pingButton?.addEventListener("click", () => {
  const payload = `ping-${Date.now()}`;
  appendLog(`-> ${payload}`);
  vscode.postMessage({ type: "ping", payload });
});

setStatus("waiting for extension host…");
vscode.postMessage({ type: "ready" });
