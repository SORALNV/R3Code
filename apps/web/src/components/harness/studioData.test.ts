import { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { afterEach, expect, it, vi } from "vite-plus/test";
import {
  fetchStudioHealth,
  normalizeStudioSetting,
  readStudioSetting,
  resolveOrigin,
  resolveStudioSetting,
  studioOrigin,
} from "./studioData";

afterEach(() => {
  vi.unstubAllGlobals();
});

it("accepts only HTTPS tailnet Studio origins on port 8454", () => {
  expect(studioOrigin("https://mac.example.ts.net:8454")).toBe("https://mac.example.ts.net:8454");
  expect(studioOrigin("https://mac.example.ts.net:8454/path")).toBe(
    "https://mac.example.ts.net:8454",
  );
  expect(studioOrigin("http://mac.example.ts.net:8454")).toBe("");
  expect(studioOrigin("https://mac.example.ts.net:8455")).toBe("");
  expect(studioOrigin("https://mac.example.com:8454")).toBe("");
  expect(studioOrigin("not a url")).toBe("");
});

it("resolves automatic, explicit, disabled and invalid per-environment settings", () => {
  const server = "https://mac.example.ts.net:8452/";
  expect(resolveOrigin("auto", server)).toBe("https://mac.example.ts.net:8454");
  expect(resolveOrigin("auto", "https://relay.example.com/")).toBe("");
  expect(resolveOrigin("", server)).toBe("");

  expect(normalizeStudioSetting("  https://other.example.ts.net:8454/  ")).toBe(
    "https://other.example.ts.net:8454",
  );
  expect(normalizeStudioSetting("auto")).toBe("auto");
  expect(normalizeStudioSetting("")).toBe("");
  expect(normalizeStudioSetting("https://other.example.com:8454")).toBeNull();

  expect(resolveStudioSetting("auto", server)).toEqual({
    state: "configured",
    origin: "https://mac.example.ts.net:8454",
    automatic: true,
  });
  expect(resolveStudioSetting("auto", server, true)).toEqual({
    state: "t3-connect",
    origin: "",
    automatic: true,
  });
  expect(resolveStudioSetting("https://other.example.ts.net:8454", server, true)).toEqual({
    state: "configured",
    origin: "https://other.example.ts.net:8454",
    automatic: false,
  });
  expect(resolveStudioSetting("", server)).toMatchObject({ state: "disabled", origin: "" });
  expect(resolveStudioSetting("https://other.example.com:8454", server)).toMatchObject({
    state: "invalid",
    origin: "",
  });
  expect(resolveStudioSetting("auto", "https://relay.example.com/")).toMatchObject({
    state: "unavailable",
    origin: "",
  });
});

it("reads the Studio version from health and treats a missing route as legacy", async () => {
  const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({
    status: 200,
    ok: true,
    json: async () => ({ version: "1.2.3" }),
  }));
  vi.stubGlobal("fetch", fetchMock);
  const signal = new AbortController().signal;
  await expect(fetchStudioHealth("https://mac.example.ts.net:8454", signal)).resolves.toEqual({
    version: "1.2.3",
  });
  expect(fetchMock).toHaveBeenCalledWith(
    "https://mac.example.ts.net:8454/health",
    expect.objectContaining({
      headers: { "X-R3-Studio": "1" },
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
    }),
  );

  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ status: 404, ok: false, json: async () => ({}) })),
  );
  await expect(fetchStudioHealth("https://mac.example.ts.net:8454", signal)).resolves.toEqual({
    version: null,
  });

  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ status: 503, ok: false, json: async () => ({}) })),
  );
  await expect(fetchStudioHealth("https://mac.example.ts.net:8454", signal)).rejects.toThrow();

  vi.stubGlobal(
    "fetch",
    vi.fn(async () => ({ status: 200, ok: true, json: async () => ({ version: 1 }) })),
  );
  await expect(fetchStudioHealth("https://mac.example.ts.net:8454", signal)).rejects.toThrow();
});

it("keeps the legacy global setting as fallback and overrides per environment", () => {
  const data = new Map<string, string>();
  const storage = {
    clear: () => data.clear(),
    getItem: (key: string) => data.get(key) ?? null,
    key: (index: number) => [...data.keys()][index] ?? null,
    get length() {
      return data.size;
    },
    removeItem: (key: string) => data.delete(key),
    setItem: (key: string, value: string) => data.set(key, value),
  } satisfies Storage;
  vi.stubGlobal("window", { localStorage: storage });
  const legacy = "https://legacy.example.ts.net:8454";
  data.set("r3code.studio.origin", JSON.stringify(legacy));
  expect(readStudioSetting(EnvironmentId.make("env-a"))).toBe(legacy);
  data.set("r3code.studio.origins", JSON.stringify({ "env-a": "auto", "env-b": "" }));
  expect(readStudioSetting(EnvironmentId.make("env-a"))).toBe("auto");
  expect(readStudioSetting(EnvironmentId.make("env-b"))).toBe("");
  expect(readStudioSetting(EnvironmentId.make("env-c"))).toBe(legacy);
});
