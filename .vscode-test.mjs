import { defineConfig } from "@vscode/test-cli";

export default defineConfig({
  files: "test/integration/**/*.test.cjs",
  // Use the VS Code already installed on this machine instead of downloading one.
  useInstallation: {
    fromPath: process.env.VSCODE_EXECUTABLE_PATH || "D:\\Softwares\\Microsoft VS Code\\Code.exe",
  },
  mocha: {
    ui: "tdd",
    timeout: 30_000,
  },
});
