import type { CapabilityItem } from "../shared/messages";

/**
 * Capability list plumbing (spec: chat-surface 选择能力).
 *
 * The list only exists once the backend is up, and the backend often becomes
 * ready after the panel has already connected. Keeping the fetch and its cache
 * here — free of `vscode` — is what makes "publish again when the backend turns
 * ready" a testable rule instead of a comment in the controller.
 */

/** Shown when the backend is up but does not advertise a usable list. */
export const builtinChatCapability: CapabilityItem = {
  id: "chat",
  label: "chat",
  description: "General conversation",
};

export interface FetchResponseLike {
  ok: boolean;
  json: () => Promise<unknown>;
}

export type FetchLike = (url: string) => Promise<FetchResponseLike>;

export function capabilitiesUrl(port: number): string {
  return `http://127.0.0.1:${port}/api/capabilities/registered`;
}

/** Normalise the backend payload into dropdown entries, `chat` first. */
export function parseCapabilities(payload: unknown): CapabilityItem[] {
  const entries = (payload as { capabilities?: unknown } | null)?.capabilities;
  if (!Array.isArray(entries)) return [];

  const items: CapabilityItem[] = [];
  for (const raw of entries) {
    if (typeof raw !== "object" || raw === null) continue;
    const entry = raw as {
      id?: unknown;
      available?: unknown;
      manifest?: { description?: unknown; description_i18n?: Record<string, unknown> };
    };
    if (!entry.id || entry.available === false) continue;

    const localized = entry.manifest?.description_i18n?.["en"];
    const description =
      typeof localized === "string"
        ? localized
        : typeof entry.manifest?.description === "string"
          ? entry.manifest.description
          : "";
    items.push({ id: String(entry.id), label: String(entry.id), description });
  }

  return items.sort((a, b) => (a.id === "chat" ? -1 : b.id === "chat" ? 1 : a.id.localeCompare(b.id)));
}

/** Ask the backend; `undefined` means the request failed (port not ready, 404, bad JSON). */
export async function requestCapabilities(
  port: number,
  fetchImpl: FetchLike,
): Promise<CapabilityItem[] | undefined> {
  try {
    const response = await fetchImpl(capabilitiesUrl(port));
    if (!response.ok) return undefined;
    return parseCapabilities(await response.json());
  } catch {
    return undefined;
  }
}

export interface CapabilityListDeps {
  /** Port of the ready backend, or `undefined` while it is not usable. */
  port: () => number | undefined;
  fetchImpl?: FetchLike;
  /** Called with the list whenever it is (re)published. */
  publish?: (items: CapabilityItem[]) => void;
}

/**
 * Cached capability list for one panel.
 *
 * `load()` is the panel-ready read; `refresh()` is what a backend-ready
 * transition calls. Without the second one the dropdown stays empty forever
 * when the panel opens before the backend.
 */
export class CapabilityList {
  private cache: CapabilityItem[] | undefined;
  private cachedPort: number | undefined;

  constructor(private readonly deps: CapabilityListDeps) {}

  /** Forget the cached list, e.g. after the backend stopped or the port changed. */
  invalidate(): void {
    this.cache = undefined;
    this.cachedPort = undefined;
  }

  /** Cached list, or a fresh request. Empty while the backend has no port yet. */
  async load(): Promise<CapabilityItem[]> {
    const port = this.deps.port();
    if (port === undefined) return [];
    if (this.cache !== undefined && this.cachedPort === port) return this.cache;

    const fetched = await requestCapabilities(port, this.deps.fetchImpl ?? defaultFetch);
    // A failed request is not cached: a later retry should be able to succeed.
    if (fetched === undefined) return [builtinChatCapability];
    const items = fetched.length > 0 ? fetched : [builtinChatCapability];
    this.cache = items;
    this.cachedPort = port;
    return items;
  }

  /** Drop the cache and publish the current list; the backend-ready hook. */
  async refresh(): Promise<CapabilityItem[]> {
    this.invalidate();
    const items = await this.load();
    if (items.length > 0) this.deps.publish?.(items);
    return items;
  }
}

const defaultFetch: FetchLike = (url) => fetch(url);
