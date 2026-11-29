/**
 * LOCAL SHIM — the only behavioural change to a vendored upstream file's imports.
 *
 * Upstream this was `web/lib/workspace-scope.ts`, which reads the browser
 * `window.location` to pick a content workspace. The extension host has no
 * `window`, and the connection URL is supplied by the extension (design D3):
 * one backend per window, port resolved from settings. Vendored
 * `TurnRuntimeClient` therefore gets its URL from `options.url`, and this
 * module only exists so the import resolves unchanged.
 *
 * Do not add browser behaviour here.
 */

export function scopedUrl(path: string): string {
  return path;
}
