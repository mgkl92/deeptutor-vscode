import * as vscode from "vscode";

import { BackendController } from "./backend/vscode-glue";
import { ChatViewProvider } from "./panel/ChatViewProvider";

const VIEW_ID = "deeptutor.chat";

export function activate(context: vscode.ExtensionContext): void {
  let backend: BackendController | undefined;
  const provider = new ChatViewProvider(context.extensionUri, () => {
    // The panel just (re)connected: bring it up to date instead of making it wait
    // for the next transition.
    if (backend) provider.post({ type: "backendState", state: backend.state });
  });
  backend = new BackendController((state) => provider.post({ type: "backendState", state }));

  context.subscriptions.push(
    backend,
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
        void vscode.window.showInformationMessage(
          "Open a file and select some text first.",
        );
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
      provider.post({ type: "stopTurn" });
    }),
    vscode.commands.registerCommand("deeptutor.backendStart", async () => {
      const port = await backend.ensureRunning();
      if (port !== undefined) {
        provider.post({ type: "backendState", state: backend.state });
      }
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
