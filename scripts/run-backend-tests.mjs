#!/usr/bin/env node
/**
 * Run the real-backend integration tests.
 *
 * The tests need a DeepTutor install and take ~30-60s, so they are opt-in: this
 * script sets the guard every platform the same way instead of relying on
 * `VAR=1 cmd` (POSIX) vs `set VAR=1` (cmd.exe).
 */

import { spawn } from "node:child_process";

const args = ["vitest", "run", "src/__tests__/backend-integration.test.ts", ...process.argv.slice(2)];
const child = spawn(process.platform === "win32" ? "npx.cmd" : "npx", args, {
  stdio: "inherit",
  env: { ...process.env, DEEPTUTOR_INTEGRATION: "1" },
  shell: process.platform === "win32",
});

child.on("exit", (code) => process.exit(code ?? 1));
