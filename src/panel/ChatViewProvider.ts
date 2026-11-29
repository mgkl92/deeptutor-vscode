import * as vscode from "vscode";

import { renderHtml } from "./html";
import type { HostToWebview, WebviewToHost } from "../shared/messages";

/**
 * Owns the webview panel. All backend traffic lives in the extension host
 * (design D1); the webview only renders and posts intents.
 */
export class ChatViewProvider implements vscode.WebviewViewProvider {
  private view: vscode.WebviewView | undefined;
  private readonly onMessage: (message: WebviewToHost, provider: ChatViewProvider) => void;

  constructor(
    private readonly extensionUri: vscode.Uri,
    onMessage?: (message: WebviewToHost, provider: ChatViewProvider) => void,
  ) {
    this.onMessage = onMessage ?? (() => {});
  }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view;
    const webview = view.webview;

    webview.options = {
      enableScripts: true,
      localResourceRoots: [vscode.Uri.joinPath(this.extensionUri, "dist")],
    };
    webview.html = renderHtml(webview, this.extensionUri);

    webview.onDidReceiveMessage((message: WebviewToHost) => {
      this.onMessage(message, this);
    });

    view.onDidDispose(() => {
      this.view = undefined;
    });
  }

  /** Send a message to the webview if it is currently alive. */
  post(message: HostToWebview): void {
    void this.view?.webview.postMessage(message);
  }

  get visible(): boolean {
    return this.view !== undefined;
  }
}
