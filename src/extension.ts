import * as vscode from "vscode";

import { BackendController } from "./backend/vscode-glue";
import { ChatController } from "./panel/ChatController";
import { ChatViewProvider } from "./panel/ChatViewProvider";
import type { HostToWebview } from "./shared/messages";

const VIEW_ID = "deeptutor.chat";

export function activate(context: vscode.ExtensionContext): void {
  // One indirection so the supervisors can push before/after the view resolves.
  const sink = { post: (_message: HostToWebview): void => {} };
  const backend = new BackendController((state) => sink.post({ type: "backendState", state }));
  const chat = new ChatController(backend);
  const provider = new ChatViewProvider(context.extensionUri, (message) => {
    void chat.handle(message);
  });

  sink.post = (message) => provider.post(message);
  chat.attach((message) => sink.post(message));

  context.subscriptions.push(
    backend,
    chat,
    vscode.window.registerWebviewViewProvider(VIEW_ID, provider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.commands.registerCommand("deeptutor.openPanel", async () => {
      await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
    }),
    vscode.commands.registerCommand("deeptutor.newChat", async () => {
      await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
      provider.post({ type: "newChat" });
    }),
    vscode.commands.registerCommand("deeptutor.sendSelection", async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        void vscode.window.showInformationMessage("Open a file and select some text first.");
        return;
      }
      const selection = editor.selection;
      const text = editor.document.getText(selection);
      if (!text.trim()) {
        void vscode.window.showInformationMessage("The selection is empty.");
        return;
      }
      provider.post({
        type: "attachSelection",
        text,
        fileName: vscode.workspace.asRelativePath(editor.document.uri),
        startLine: selection.start.line + 1,
        endLine: selection.end.line + 1,
      });
      await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
    }),
    vscode.commands.registerCommand("deeptutor.stopTurn", async () => {
      await chat.handle({ type: "cancel" });
    }),
    vscode.commands.registerCommand("deeptutor.backendStart", async () => {
      await backend.ensureRunning();
      provider.post({ type: "backendState", state: backend.state });
    }),
    vscode.commands.registerCommand("deeptutor.backendStatus", async () => {
      await backend.showStatus();
    }),
    vscode.commands.registerCommand("deeptutor.backendStop", async () => {
      await backend.dispose();
      void vscode.window.showInformationMessage("DeepTutor backend stopped.");
    }),
  );
}

export function deactivate(): void {
  // BackendController.dispose() (registered as a subscription) stops a backend
  // this window started, and leaves a reused one running.
}
