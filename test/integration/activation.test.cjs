/**
 * Integration smoke test (task 2.1): the extension must load in a real extension
 * host, activate on command, register the contributed commands, and resolve the
 * webview view without throwing.
 *
 * Plain CommonJS so `@vscode/test-cli` can run it without a compile step.
 */

const assert = require("node:assert/strict");
const vscode = require("vscode");

const manifest = require("../../package.json");
const EXTENSION_ID = `${manifest.publisher}.${manifest.name}`;

suite("deeptutor extension", () => {
  test("is present and activates", async () => {
    const extension = vscode.extensions.getExtension(EXTENSION_ID);
    assert.ok(extension, `extension ${EXTENSION_ID} not found in the host`);
    await extension.activate();
    assert.equal(extension.isActive, true);
  });

  test("registers every contributed command", async () => {
    const all = await vscode.commands.getCommands(true);
    for (const id of [
      "deeptutor.openPanel",
      "deeptutor.newChat",
      "deeptutor.sendSelection",
      "deeptutor.stopTurn",
    ]) {
      assert.ok(all.includes(id), `command ${id} is not registered`);
    }
  });

  test("opens the panel command without throwing", async () => {
    await vscode.commands.executeCommand("deeptutor.openPanel");
  });

  test("sendSelection without an editor reports instead of throwing", async () => {
    await vscode.commands.executeCommand("deeptutor.sendSelection");
  });
});

suite("extension host runtime", () => {
  // Design D1/UPSTREAM.md: the transport prefers the global WebSocket. If the
  // host ever ships a Node without it, this fails here instead of at runtime
  // inside the transport, and the fix is a `ws`-backed socketFactory.
  test("has a global WebSocket for the transport", () => {
    console.log(`extension host node=${process.versions.node} electron=${process.versions.electron}`);
    assert.equal(typeof WebSocket, "function");
  });
});

suite("backend commands", () => {
  // Exercises the vscode-facing glue without touching machine state: the status
  // command only reads and reports. Starting a real backend is covered by
  // `npm run test:backend`, which is deterministic about the port it uses.
  test("status command reports without throwing", async () => {
    await vscode.commands.executeCommand("deeptutor.backendStatus");
  });

  test("backend settings are readable with documented defaults", () => {
    const config = vscode.workspace.getConfiguration("deeptutor.backend");
    assert.equal(config.get("executable"), "");
    assert.equal(config.get("port"), 0);
    assert.equal(config.get("autoStart"), true);
  });
});
