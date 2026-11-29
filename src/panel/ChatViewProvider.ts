import * as vscode from "vscode";

import { renderHtml } from "./html";

type InboundMessage =
  | { type: "ready" }
  | { type: "ping"; payload?: string }
  | { type: "log"; message: string };

/**
 * Owns the webview panel. All backend traffic will live in the extension host
 * (design D1); the webview only renders and posts intents.
 */
export class ChatViewProvider implements vscode.WebviewViewProvider {
  private view: vscode.WebviewView | undefined;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly onReady?: () => void,
  ) {}

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    const webview = view.webview;

    webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "dist")],
    };
    webview.html = renderHtml(webview, this.extensionUri);

    webview.onDidReceiveMessage((message: InboundMessage) => {
      switch (message.type) {
        case "ready":
          this.post({ type: "status", state: "scaffold", detail: "extension host reachable" });
          this.onReady?.();
          break;
        case "ping":
          this.post({ type: "pong", payload: message.payload ?? "" });
          break;
        case "log":
          console.log(`[webview] ${message.message}`);
          break;
      }
    });

    view.onDidDispose(() => {
      this.view = undefined;
    });
  }

  /** Send a message to the webview if it is currently alive. */
  post(message: Record<string, unknown>): void {
    void this.view?.webview.postMessage(message);
  }
}
