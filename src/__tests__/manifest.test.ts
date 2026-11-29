import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Guards the wiring that F5 would otherwise only reveal by hand: the
// contributed view/command ids must line up with what `activate()` registers,
// and the packaged entry points must exist.

const root = join(__dirname, "..", "..");

interface Manifest {
  main: string;
  contributes: {
    commands: { command: string }[];
    viewsContainers: { activitybar: { id: string; icon: string }[] };
    views: Record<string, { type: string; id: string }[]>;
    configuration: { properties: Record<string, unknown> };
  };
}

const manifest = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as Manifest;
const extensionSource = readFileSync(join(root, "src", "extension.ts"), "utf8");
const providerSource = readFileSync(join(root, "src", "panel", "ChatViewProvider.ts"), "utf8");

const VIEW_ID = "deeptutor.chat";

describe("extension manifest", () => {
  it("declares the chat view as a webview under its own container", () => {
    const containers = manifest.contributes.viewsContainers.activitybar;
    expect(containers).toHaveLength(1);
    const containerId = containers[0].id;
    const views = manifest.contributes.views[containerId];
    expect(views).toHaveLength(1);
    expect(views[0].type).toBe("webview");
    expect(views[0].id).toBe(VIEW_ID);
  });

  it("ships the view container icon", () => {
    const icon = manifest.contributes.viewsContainers.activitybar[0].icon;
    expect(existsSync(join(root, icon))).toBe(true);
  });

  it("registers a command for every contributed command", () => {
    for (const { command } of manifest.contributes.commands) {
      expect(extensionSource).toContain(`registerCommand("${command}"`);
    }
  });

  it("exposes the backend settings the lifecycle milestone needs", () => {
    const properties = Object.keys(manifest.contributes.configuration.properties);
    expect(properties).toEqual(
      expect.arrayContaining([
        "deeptutor.backend.executable",
        "deeptutor.backend.port",
        "deeptutor.backend.autoStart",
        "deeptutor.backend.home",
      ]),
    );
  });

  it("points main at a bundle the build actually produces", () => {
    // Runs after `npm run build` in both the CI workflow and `npm run ci`:
    // this asserts the packaged artefact, not the source tree.
    expect(manifest.main).toBe("./dist/extension.js");
    expect(existsSync(join(root, "dist", "extension.js"))).toBe(true);
    expect(existsSync(join(root, "dist", "webview", "main.js"))).toBe(true);
  });

  it("registers the provider under the same view id the manifest declares", () => {
    expect(providerSource).toContain("implements vscode.WebviewViewProvider");
    expect(extensionSource).toContain(`const VIEW_ID = "${VIEW_ID}"`);
  });
});

describe("keybindings", () => {
  interface Binding {
    command: string;
    key?: string;
    mac?: string;
    when?: string;
  }
  const bindings = (manifest as unknown as { contributes: { keybindings?: Binding[] } }).contributes
    .keybindings ?? [];

  it("binds only commands the extension contributes and registers", () => {
    const commands = manifest.contributes.commands.map((entry) => entry.command);
    for (const binding of bindings) {
      expect(commands).toContain(binding.command);
      expect(extensionSource).toContain(`registerCommand("${binding.command}"`);
    }
  });

  it("covers the panel actions", () => {
    const bound = bindings.map((binding) => binding.command);
    expect(bound).toEqual(
      expect.arrayContaining([
        "deeptutor.openPanel",
        "deeptutor.sendSelection",
        "deeptutor.attachFile",
        "deeptutor.stopTurn",
        "deeptutor.newChat",
      ]),
    );
  });

  it("does not bind the same key twice", () => {
    const keys = bindings.map((binding) => binding.key).filter(Boolean) as string[];
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("scopes sendSelection to a real selection", () => {
    const binding = bindings.find((entry) => entry.command === "deeptutor.sendSelection");
    expect(binding?.when).toContain("editorHasSelection");
  });
});
