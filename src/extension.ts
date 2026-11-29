import * as vscode from "vscode";

import { BackendController } from "./backend/vscode-glue";
import { ChatController } from "./panel/ChatController";
import { ChatViewProvider } from "./panel/ChatViewProvider";
import { fileAttachment, selectionAttachment, type AttachmentResult } from "./context/attachments";
import type { HostToWebview } from "./shared/messages";

const VIEW_ID = "deeptutor.chat";

export function activate(context: vscode.ExtensionContext): void {
  // One indirection so the supervisors can push before/after the view resolves.
  const sink = { post: (_message: HostToWebview): void => {} };
  let chatRef: ChatController | undefined;
  const backend = new BackendController((state) => {
    sink.post({ type: "backendState", state });
    // The capability list only exists once the backend has a port; re-publish it
    // when that happens, because the panel often connects first.
    void chatRef?.onBackendState(state);
  });
  const chat = new ChatController(backend, context.workspaceState);
  chatRef = chat;
  const provider = new ChatViewProvider(context.extensionUri, (message) => {
    void chat.handle(message);
  });

  sink.post = (message) => provider.post(message);
  chat.attach((message) => sink.post(message));

  // Honor the autoStart setting (declared in the manifest, so it must do something):
  // warm the backend up in the background. Failures are reported only when the
  // user actually asks for a turn, so activating the extension never nags.
  if (vscode.workspace.getConfiguration("deeptutor.backend").get<boolean>("autoStart", true)) {
    void backend.ensureRunning();
  }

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
      const fileName = vscode.workspace.asRelativePath(editor.document.uri);
      const attach = (sensitiveConfirmed: boolean): AttachmentResult =>
        selectionAttachment({
          text: editor.document.getText(selection),
          fileName,
          absolutePath: editor.document.uri.fsPath,
          startLine: selection.start.line + 1,
          endLine: selection.end.line + 1,
          sensitiveConfirmed,
        });

      const result = await attachWithConfirmation(attach);
      if (!result.ok) return;

      await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
      chat.addAttachment(result.attachment);
      if (result.attachment.truncated) {
        void vscode.window.showWarningMessage(
          `Selection clipped to ${result.attachment.chars} characters (DeepTutor's quote limit).`,
        );
      }
    }),
    vscode.commands.registerCommand("deeptutor.attachFile", async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor) {
        void vscode.window.showInformationMessage("Open a file first.");
        return;
      }
      const fileName = vscode.workspace.asRelativePath(editor.document.uri);
      const attach = (sensitiveConfirmed: boolean): AttachmentResult =>
        fileAttachment({
          text: editor.document.getText(),
          fileName,
          absolutePath: editor.document.uri.fsPath,
          sensitiveConfirmed,
        });

      const result = await attachWithConfirmation(attach);
      if (!result.ok) return;
      await vscode.commands.executeCommand(`${VIEW_ID}.focus`);
      chat.addAttachment(result.attachment);
    }),
    vscode.commands.registerCommand("deeptutor.stopTurn", async () => {
      await chat.handle({ type: "cancel" });
    }),
    vscode.commands.registerCommand("deeptutor.saveAnswer", async () => {
      await chat.saveAnswer();
    }),
    vscode.commands.registerCommand("deeptutor.exportSession", async () => {
      await chat.exportSession();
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

/**
 * Attach, asking once about sensitive paths; report anything else and stop.
 */
async function attachWithConfirmation(
  attach: (sensitiveConfirmed: boolean) => AttachmentResult,
): Promise<AttachmentResult> {
  const first = attach(false);
  if (first.ok) return first;

  if (first.reason === "sensitive-unconfirmed") {
    const choice = await vscode.window.showWarningMessage(first.detail, "Attach anyway");
    if (choice !== "Attach anyway") {
      return { ok: false, reason: "sensitive-unconfirmed", detail: "cancelled" };
    }
    return attach(true);
  }

  if (first.reason === "empty") {
    void vscode.window.showInformationMessage(first.detail);
  } else {
    void vscode.window.showWarningMessage(first.detail);
  }
  return first;
}

export function deactivate(): void {
  // BackendController.dispose() (registered as a subscription) stops a backend
  // this window started, and leaves a reused one running.
}
