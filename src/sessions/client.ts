/**
 * Session REST client (spec: session-browser).
 *
 * Only the endpoints the panel needs: list, search, detail, rename, delete.
 * `fetch` and the base URL are injected so the client is testable without a
 * backend, and so the port can change between calls (design D3).
 */

export interface SessionSummary {
  id: string;
  title: string;
  /** Seconds since epoch, as the backend reports it. */
  updatedAt?: number;
  capability?: string;
  activeTurnId?: string;
}

export interface SessionAttachment {
  type?: string;
  url?: string;
  filename?: string;
  mimeType?: string;
  id?: string;
}

export interface SessionMessage {
  id?: number | string;
  role: string;
  content: string;
  attachments: SessionAttachment[];
  events: unknown[];
  capability?: string;
}

export interface SessionDetail {
  id: string;
  title: string;
  capability?: string;
  activeTurnId?: string;
  messages: SessionMessage[];
}

export type FetchLike = (input: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export class SessionApi {
  constructor(
    private readonly baseUrl: () => string | undefined,
    private readonly fetchImpl: FetchLike = fetch as unknown as FetchLike,
  ) {}

  /** Recent sessions, newest first (the backend already sorts by update time). */
  async list(limit = 30): Promise<SessionSummary[]> {
    const payload = await this.request<{ sessions?: unknown[] }>(`/api/sessions?limit=${limit}`);
    return toSummaries(payload?.sessions);
  }

  async search(query: string, limit = 30): Promise<SessionSummary[]> {
    const trimmed = query.trim();
    if (!trimmed) return [];
    const payload = await this.request<{ sessions?: unknown[] }>(
      `/api/sessions/search?q=${encodeURIComponent(trimmed)}&limit=${limit}`,
    );
    return toSummaries(payload?.sessions);
  }

  async detail(id: string): Promise<SessionDetail | undefined> {
    const payload = await this.request<Record<string, unknown>>(`/api/sessions/${encodeURIComponent(id)}`);
    return payload ? toDetail(payload) : undefined;
  }

  async rename(id: string, title: string): Promise<boolean> {
    const trimmed = title.trim();
    if (!trimmed) return false;
    const payload = await this.request(`/api/sessions/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: trimmed }),
    });
    return payload !== undefined;
  }

  async remove(id: string): Promise<boolean> {
    const payload = await this.request(`/api/sessions/${encodeURIComponent(id)}`, { method: "DELETE" });
    return payload !== undefined;
  }

  get base(): string | undefined {
    return this.baseUrl();
  }

  private async request<T>(path: string, init?: Parameters<FetchLike>[1]): Promise<T | undefined> {
    const base = this.baseUrl();
    if (!base) return undefined;
    try {
      const response = await this.fetchImpl(`${base}${path}`, init);
      if (!response.ok) return undefined;
      if (response.status === 204) return {} as T;
      const text = await response.json().catch(() => undefined);
      return (text ?? {}) as T;
    } catch {
      return undefined;
    }
  }
}

function toSummaries(raw: unknown): SessionSummary[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((row): row is Record<string, unknown> => typeof row === "object" && row !== null)
    .map((row) => ({
      id: String(row.id ?? row.session_id ?? ""),
      title: typeof row.title === "string" && row.title.trim() ? row.title : "Untitled conversation",
      updatedAt: typeof row.updated_at === "number" ? row.updated_at : undefined,
      capability: typeof row.capability === "string" ? row.capability : undefined,
      activeTurnId:
        typeof row.active_turn_id === "string" && row.active_turn_id
          ? row.active_turn_id
          : typeof row.active_turn === "object" && row.active_turn !== null
            ? String((row.active_turn as { id?: unknown }).id ?? "") || undefined
            : undefined,
    }))
    .filter((session) => session.id !== "");
}

function toDetail(payload: Record<string, unknown>): SessionDetail {
  const messages = Array.isArray(payload.messages) ? payload.messages : [];
  return {
    id: String(payload.id ?? payload.session_id ?? ""),
    title: typeof payload.title === "string" ? payload.title : "Untitled conversation",
    capability: typeof payload.capability === "string" ? payload.capability : undefined,
    activeTurnId:
      typeof payload.active_turn_id === "string" && payload.active_turn_id ? payload.active_turn_id : undefined,
    messages: messages
      .filter((message): message is Record<string, unknown> => typeof message === "object" && message !== null)
      .map((message) => ({
        id: typeof message.id === "number" || typeof message.id === "string" ? message.id : undefined,
        role: String(message.role ?? "assistant"),
        content: typeof message.content === "string" ? message.content : "",
        attachments: Array.isArray(message.attachments)
          ? message.attachments
              .filter((item): item is Record<string, unknown> => typeof item === "object" && item !== null)
              .map((item) => ({
                type: typeof item.type === "string" ? item.type : undefined,
                url: typeof item.url === "string" ? item.url : undefined,
                filename: typeof item.filename === "string" ? item.filename : undefined,
                mimeType: typeof item.mime_type === "string" ? item.mime_type : undefined,
                id: typeof item.id === "string" ? item.id : undefined,
              }))
          : [],
        events: Array.isArray(message.events) ? message.events : [],
        capability: typeof message.capability === "string" ? message.capability : undefined,
      })),
  };
}
