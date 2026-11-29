import type { TurnSocket, TurnSocketFactory } from "../../vendor/upstream/chat/transport/socket";

/**
 * Raw-frame tap for the transport (task 4.6).
 *
 * The vendored client parses every frame itself and, for anything it cannot
 * model, only reports a diagnostic string. The spec wants the raw payload kept
 * so an unknown event can be logged and, later, rendered as-is. Rather than fork
 * the client, wrap the socket: the tap sees each frame first, then forwards the
 * event unchanged to the client's own listeners.
 */

export interface TapHandlers {
  onRawFrame(raw: unknown): void;
}

export function tapSocketFactory(inner: TurnSocketFactory, handlers: TapHandlers): TurnSocketFactory {
  return (url: string): TurnSocket => wrapSocket(inner(url), handlers);
}

export function wrapSocket(socket: TurnSocket, handlers: TapHandlers): TurnSocket {
  const messageListeners: ((event: { data: unknown }) => void)[] = [];

  return {
    get readyState() {
      return socket.readyState;
    },
    send(data: string) {
      socket.send(data);
    },
    close(code?: number, reason?: string) {
      socket.close(code, reason);
    },
    addEventListener(type: "open" | "message" | "close" | "error", listener: (event: { data: unknown }) => void) {
      if (type !== "message") {
        socket.addEventListener(type, listener as never);
        return;
      }
      messageListeners.push(listener);
      if (messageListeners.length > 1) return; // one underlying subscription is enough
      socket.addEventListener("message", (event) => {
        try {
          handlers.onRawFrame(decode(event.data));
        } catch {
          // A tap must never break the transport.
        }
        for (const each of messageListeners) each(event);
      });
    },
  };
}

function decode(data: unknown): unknown {
  if (typeof data === "string") {
    try {
      return JSON.parse(data);
    } catch {
      return data;
    }
  }
  return data;
}
