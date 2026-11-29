import * as vscode from "vscode";

import { ChatViewProvider } from "./panel/ChatViewProvider";

const VIEW_ID = "deeptutor.chat";

export function activate(context: vscode.ExtensionContext): void {
  const provider = new ChatViewProvider(context.extensionUri);

  context.subscriptions.push(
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
  );
}

export function deactivate(): void {
  // Group 3 owns backend process cleanup; nothing to release yet.
}
