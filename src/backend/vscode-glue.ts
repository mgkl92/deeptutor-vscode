import * as vscode from "vscode";

import { BackendSupervisor, createSupervisorDeps, describeState } from "./supervisor";
import type { BackendState } from "./types";

/**
 * VS Code glue for the backend supervisor: status bar, commands and the
 * "what do I do now" affordances. All decision logic stays in `supervisor.ts`
 * so it can be unit tested without a host.
 */

export class BackendController implements vscode.Disposable {
  private readonly supervisor: BackendSupervisor;
  private readonly statusBar: vscode.StatusBarItem;
  private readonly output: vscode.OutputChannel;
  private readonly disposables: vscode.Disposable[] = [];
  private lastState: BackendState = { kind: "idle" };

  constructor(private readonly onState?: (state: BackendState) => void) {
    this.output = vscode.window.createOutputChannel("DeepTutor");
    this.statusBar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    this.statusBar.command = "deeptutor.backendStatus";
    this.statusBar.show();

    this.supervisor = new BackendSupervisor(
      () => this.readConfig(),
      createSupervisorDeps((line) => this.output.appendLine(line)),
      (state) => {
        this.lastState = state;
        this.render();
        this.onState?.(state);
      },
    );
    this.render();

    this.disposables.push(
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (event.affectsConfiguration("deeptutor.backend")) this.render();
      }),
    );
  }

  /** Port of the ready backend, or undefined. */
  get port(): number | undefined {
    return this.lastState.kind === "ready" ? this.lastState.port : undefined;
  }

  get state(): BackendState {
    return this.lastState;
  }

  /** Start or reuse the backend, surfacing progress and failures. */
  async ensureRunning(): Promise<number | undefined> {
    const result = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Window, title: "DeepTutor backend" },
      async () => await this.supervisor.ensureRunning(),
    );
    if (result.ok) return result.port;
    await this.showFailure(result.state);
    return undefined;
  }

  /** Command: show what the backend is doing, and what to do when it is broken. */
  async showStatus(): Promise<void> {
    if (this.lastState.kind === "failed") {
      await this.showFailure(this.lastState);
      return;
    }
    const described = describeState(this.lastState);
    const launcher = this.supervisor.launcher;
    const detail = launcher
      ? `${described.tooltip}\n\nLaunch: ${launcher.spec.command} ${launcher.spec.baseArgs.join(" ")} serve --port ${launcher.port}`
      : described.tooltip;
    // Informational only: never await it. A notification that nobody dismisses
    // would otherwise block the command (and any automation driving it).
    void vscode.window.showInformationMessage(detail, "Open Log");
  }

  private async showFailure(state: Extract<BackendState, { kind: "failed" }>): Promise<void> {
    const line = state.remedies.length > 0 ? ` ${state.remedies[0]}` : "";
    const choice = await vscode.window.showErrorMessage(`${state.detail}${line}`, "Details", "Retry", "Open Settings");
    if (choice === "Details") {
      this.output.appendLine("--- backend failure ---");
      this.output.appendLine(state.detail);
      for (const diagnosis of state.diagnoses) {
        this.output.appendLine(`[${diagnosis.code}] ${diagnosis.detail}`);
        for (const remedy of diagnosis.remedies) this.output.appendLine(`  → ${remedy}`);
      }
      for (const remedy of state.remedies) this.output.appendLine(`→ ${remedy}`);
      this.output.show(true);
    } else if (choice === "Retry") {
      await this.ensureRunning();
    } else if (choice === "Open Settings") {
      await vscode.commands.executeCommand("workbench.action.openSettings", "deeptutor.backend");
    }
  }

  private render(): void {
    const described = describeState(this.lastState);
    this.statusBar.text = described.text;
    this.statusBar.tooltip = described.tooltip;
  }

  private readConfig(): { executable: string; port: number; home: string } {
    const config = vscode.workspace.getConfiguration("deeptutor.backend");
    return {
      executable: config.get<string>("executable", ""),
      port: config.get<number>("port", 0),
      home: config.get<string>("home", ""),
    };
  }

  dispose(): void {
    for (const disposable of this.disposables) disposable.dispose();
    this.statusBar.dispose();
    this.output.dispose();
    void this.supervisor.stop();
  }
}
