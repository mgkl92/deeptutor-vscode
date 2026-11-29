/**
 * Two bundles, per the official bundling guidance
 * (code.visualstudio.com/api/working-with-extensions/bundling-extension):
 *
 *   dist/extension.js  — extension host, Node/CJS, `vscode` is external
 *   dist/webview/main.js — webview, browser/IIFE, no Node built-ins
 *
 * esbuild strips types without checking them; `npm run typecheck` does that.
 */

const esbuild = require("esbuild");

const production = process.argv.includes("--production");
const watch = process.argv.includes("--watch");

/** @type {import('esbuild').Plugin} */
const problemMatcherPlugin = {
  name: "problem-matcher",
  setup(build) {
    build.onStart(() => {
      console.log(`[watch] build started (${build.initialOptions.format})`);
    });
    build.onEnd((result) => {
      for (const error of result.errors) {
        console.error(
          `> ${error.location?.file}:${error.location?.line}:${error.location?.column}: ${error.text}`,
        );
      }
      console.log(`[watch] build finished (${build.initialOptions.format})`);
    });
  },
};

/** @type {import('esbuild').BuildOptions[]} */
const configurations = [
  {
    entryPoints: ["src/extension.ts"],
    outfile: "dist/extension.js",
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node20",
    external: ["vscode"],
    sourcemap: !production,
    minify: production,
    logLevel: "silent",
  },
  {
    entryPoints: ["src/webview/main.ts"],
    outfile: "dist/webview/main.js",
    bundle: true,
    platform: "browser",
    format: "iife",
    target: "es2022",
    sourcemap: !production,
    minify: production,
    logLevel: "silent",
  },
];

async function main() {
  const contexts = await Promise.all(
    configurations.map((config) =>
      esbuild.context({
        ...config,
        plugins: watch ? [problemMatcherPlugin] : [],
      }),
    ),
  );

  if (watch) {
    await Promise.all(contexts.map((context) => context.watch()));
    return;
  }

  await Promise.all(contexts.map((context) => context.rebuild()));
  await Promise.all(contexts.map((context) => context.dispose()));
  console.log(
    `built ${configurations.map((c) => c.outfile).join(", ")}${production ? " (production)" : ""}`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
