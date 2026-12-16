import { pickHealthyBackend, probeBackend, selectBackendForLogin, shouldSwitchBackend } from "./backendSelector";

const A = "https://a.example";
const B = "https://b.example";
const C = "https://c.example";

const fakeProbe = (statuses) =>
  jest.fn(async (url) => ({ url, status: statuses[url] || "down" }));

describe("probeBackend", () => {
  const res = (ok, body) => ({ ok, json: async () => body });

  test("healthy only when the app reports ok + database connected", async () => {
    expect((await probeBackend(A, { fetchImpl: async () => res(true, { ok: true, database: "connected" }) })).status).toBe("healthy");
    expect((await probeBackend(A, { fetchImpl: async () => res(true, { ok: true, database: "disconnected" }) })).status).toBe("down");
  });

  test("a platform error page (suspended service) or a network error is down", async () => {
    expect((await probeBackend(A, { fetchImpl: async () => res(false, null) })).status).toBe("down");
    expect((await probeBackend(A, { fetchImpl: async () => { throw new TypeError("Failed to fetch"); } })).status).toBe("down");
  });

  test("a timeout is 'slow' (cold-starting), not down", async () => {
    const fetchImpl = (url, { signal }) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" }))));
    expect((await probeBackend(A, { timeoutMs: 5, fetchImpl })).status).toBe("slow");
  });
});

describe("pickHealthyBackend", () => {
  test("walks in priority order and stops at the first healthy one (never touches later backends)", async () => {
    const probe = fakeProbe({ [A]: "down", [B]: "healthy", [C]: "healthy" });
    expect(await pickHealthyBackend([A, B, C], { probe })).toBe(B);
    expect(probe.mock.calls.map((c) => c[0])).toEqual([A, B]);
  });

  test("prefers the first listed backend when it is healthy", async () => {
    expect(await pickHealthyBackend([A, B], { probe: fakeProbe({ [A]: "healthy", [B]: "healthy" }) })).toBe(A);
  });

  test("waits for a slow (cold-starting) backend when nothing is outright healthy", async () => {
    const probe = jest.fn(async (url, { timeoutMs }) => {
      if (url === A) return { url, status: timeoutMs > 10000 ? "healthy" : "slow" };
      return { url, status: "down" };
    });
    expect(await pickHealthyBackend([A, B], { probe })).toBe(A);
  });

  test("null when everything is down", async () => {
    expect(await pickHealthyBackend([A, B], { probe: fakeProbe({}) })).toBeNull();
  });
});

describe("selectBackendForLogin", () => {
  test("applies and remembers the chosen backend", async () => {
    const apply = jest.fn();
    const storage = { setItem: jest.fn() };
    const url = await selectBackendForLogin({ candidates: [A, B], probe: fakeProbe({ [B]: "healthy" }), apply, storage });
    expect(url).toBe(B);
    expect(apply).toHaveBeenCalledWith(B);
    expect(storage.setItem).toHaveBeenCalledWith("apiBackend", B);
  });

  test("a single configured backend is returned without any probing", async () => {
    const probe = jest.fn();
    expect(await selectBackendForLogin({ candidates: [A], probe })).toBe(A);
    expect(probe).not.toHaveBeenCalled();
  });
});

describe("shouldSwitchBackend", () => {
  test("true only when the current backend is down and another is healthy", async () => {
    expect(await shouldSwitchBackend(A, { candidates: [A, B], probe: fakeProbe({ [A]: "down", [B]: "healthy" }) })).toBe(true);
  });

  test("false when the current backend is fine, or merely slow", async () => {
    expect(await shouldSwitchBackend(A, { candidates: [A, B], probe: fakeProbe({ [A]: "healthy", [B]: "healthy" }) })).toBe(false);
    expect(await shouldSwitchBackend(A, { candidates: [A, B], probe: fakeProbe({ [A]: "slow", [B]: "healthy" }) })).toBe(false);
  });

  test("false when every backend is down (offline / whole fleet down): logging out would gain nothing", async () => {
    expect(await shouldSwitchBackend(A, { candidates: [A, B], probe: fakeProbe({}) })).toBe(false);
  });

  test("false with a single backend", async () => {
    expect(await shouldSwitchBackend(A, { candidates: [A], probe: fakeProbe({}) })).toBe(false);
  });
});
