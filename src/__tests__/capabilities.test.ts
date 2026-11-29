import { describe, expect, it, vi } from "vitest";

import {
  builtinChatCapability,
  capabilitiesUrl,
  CapabilityList,
  parseCapabilities,
  requestCapabilities,
  type FetchLike,
} from "../panel/capabilities";
import type { CapabilityItem } from "../shared/messages";

const payload = {
  capabilities: [
    {
      id: "research",
      available: true,
      manifest: { description: "Deep research", description_i18n: { en: "Deep research, in English" } },
    },
    { id: "chat", available: true, manifest: { description: "General chat" } },
    { id: "hidden", available: false, manifest: { description: "Not registered" } },
    { id: "unavailable", available: false },
    { available: true },
  ],
};

function fakeFetch(items: unknown, init: { ok?: boolean; fail?: boolean } = {}): FetchLike {
  return vi.fn(async () => {
    if (init.fail) throw new Error("ECONNREFUSED");
    return { ok: init.ok ?? true, json: async () => items };
  });
}

describe("parseCapabilities", () => {
  it("drops unavailable and malformed entries, and puts chat first", () => {
    const items = parseCapabilities(payload);
    expect(items.map((item) => item.id)).toEqual(["chat", "research"]);
  });

  it("prefers the English localized description, then the plain one", () => {
    const items = parseCapabilities(payload);
    expect(items.find((item) => item.id === "research")?.description).toBe("Deep research, in English");
    expect(items.find((item) => item.id === "chat")?.description).toBe("General chat");
  });

  it("returns nothing for a payload without a capabilities array", () => {
    expect(parseCapabilities(undefined)).toEqual([]);
    expect(parseCapabilities({ capabilities: "nope" })).toEqual([]);
    expect(parseCapabilities({})).toEqual([]);
  });
});

describe("requestCapabilities", () => {
  it("asks the documented endpoint on the given port", async () => {
    const fetchImpl = fakeFetch(payload);
    const items = await requestCapabilities(8123, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith(capabilitiesUrl(8123));
    expect(items?.map((item) => item.id)).toEqual(["chat", "research"]);
  });

  it("reports a failure instead of pretending the list is empty", async () => {
    expect(await requestCapabilities(8123, fakeFetch(null, { fail: true }))).toBeUndefined();
    expect(await requestCapabilities(8123, fakeFetch({}, { ok: false }))).toBeUndefined();
  });
});

describe("CapabilityList", () => {
  it("stays empty and silent while the backend has no port", async () => {
    const publish = vi.fn();
    const sequence = new CapabilityList({ port: () => undefined, fetchImpl: fakeFetch(payload), publish });

    const items = await sequence.load();
    expect(items).toEqual([]);
    expect(publish).not.toHaveBeenCalled();
  });

  it("publishes the list when the backend turns ready after the panel connected", async () => {
    // The defect: the panel asks first (no port), the backend becomes ready
    // later, and nothing asked again, so the dropdown stayed empty.
    let port: number | undefined;
    const fetchImpl = fakeFetch(payload);
    const published: CapabilityItem[][] = [];
    const list = new CapabilityList({ port: () => port, fetchImpl, publish: (items) => published.push(items) });

    expect(await list.load()).toEqual([]);
    expect(published).toEqual([]);

    port = 8123;
    await list.refresh();
    expect(published).toHaveLength(1);
    expect(published[0].map((item) => item.id)).toEqual(["chat", "research"]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("serves the cache for the same port and refetches when the port changes", async () => {
    let port = 8001;
    const fetchImpl = fakeFetch(payload);
    const list = new CapabilityList({ port: () => port, fetchImpl });

    await list.load();
    await list.load();
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    port = 8002;
    await list.load();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl).toHaveBeenLastCalledWith(capabilitiesUrl(8002));
  });

  it("falls back to the built-in chat capability instead of an empty dropdown", async () => {
    const list = new CapabilityList({ port: () => 8001, fetchImpl: fakeFetch(null, { fail: true }) });
    expect(await list.load()).toEqual([builtinChatCapability]);

    const empty = new CapabilityList({ port: () => 8002, fetchImpl: fakeFetch({ capabilities: [] }) });
    expect(await empty.load()).toEqual([builtinChatCapability]);
  });

  it("forgets everything when invalidated, so a stopped backend is not served stale", async () => {
    let port: number | undefined = 8001;
    const fetchImpl = fakeFetch(payload);
    const list = new CapabilityList({ port: () => port, fetchImpl });

    await list.load();
    port = undefined;
    list.invalidate();
    expect(await list.load()).toEqual([]);
  });
});
