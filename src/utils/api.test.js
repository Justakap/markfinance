import { apiFetch } from "./api";
import { API_URL } from "../config/api";
import { shouldSwitchBackend } from "../config/backendSelector";

jest.mock("../config/backendSelector", () => ({ shouldSwitchBackend: jest.fn() }));

const jsonResponse = (status, body) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: (n) => (n.toLowerCase() === "content-type" ? "application/json" : null) },
  json: async () => body,
});
const platformPage = (status) => ({
  ok: false,
  status,
  headers: { get: (n) => (n.toLowerCase() === "content-type" ? "text/html" : null) },
  json: async () => {
    throw new SyntaxError("not json");
  },
});

describe("apiFetch dead-backend handling", () => {
  let originalLocation;
  beforeEach(() => {
    global.fetch = jest.fn();
    shouldSwitchBackend.mockReset();
    localStorage.clear();
    localStorage.setItem("token", "tok");
    localStorage.setItem("user", "{}");
    originalLocation = window.location;
    delete window.location;
    window.location = { pathname: "/dashboard", assign: jest.fn() };
  });
  afterEach(() => {
    window.location = originalLocation;
  });

  test("normal responses never consult the backend selector", async () => {
    global.fetch.mockResolvedValue(jsonResponse(200, { ok: 1 }));
    await expect(apiFetch("/api/thing")).resolves.toEqual({ ok: 1 });
    expect(shouldSwitchBackend).not.toHaveBeenCalled();
  });

  test("an app-level JSON 503 is an ordinary error, not a dead backend", async () => {
    global.fetch.mockResolvedValue(jsonResponse(503, { message: "busy" }));
    await expect(apiFetch("/api/thing")).rejects.toMatchObject({ status: 503 });
    expect(shouldSwitchBackend).not.toHaveBeenCalled();
    expect(localStorage.getItem("token")).toBe("tok");
  });

  test("a platform error page with a healthy alternative ends the session and sends the user to login", async () => {
    global.fetch.mockResolvedValue(platformPage(503));
    shouldSwitchBackend.mockResolvedValue(true);
    await expect(apiFetch("/api/thing")).rejects.toMatchObject({ status: 503 });
    expect(shouldSwitchBackend).toHaveBeenCalledWith(API_URL);
    expect(localStorage.getItem("token")).toBeNull();
    expect(window.location.assign).toHaveBeenCalledWith("/login?reason=backend-down");
  });

  test("a network error (a suspended service's page has no CORS headers) is handled the same way", async () => {
    global.fetch.mockRejectedValue(new TypeError("Failed to fetch"));
    shouldSwitchBackend.mockResolvedValue(true);
    await expect(apiFetch("/api/thing")).rejects.toThrow("Failed to fetch");
    expect(window.location.assign).toHaveBeenCalledWith("/login?reason=backend-down");
  });

  test("when no other backend is healthy (offline / all down) the session is kept", async () => {
    global.fetch.mockRejectedValue(new TypeError("Failed to fetch"));
    shouldSwitchBackend.mockResolvedValue(false);
    await expect(apiFetch("/api/thing")).rejects.toThrow();
    expect(localStorage.getItem("token")).toBe("tok");
    expect(window.location.assign).not.toHaveBeenCalled();
  });

  test("simultaneous failures share one backend check", async () => {
    global.fetch.mockRejectedValue(new TypeError("Failed to fetch"));
    shouldSwitchBackend.mockResolvedValue(false);
    await Promise.allSettled([apiFetch("/a"), apiFetch("/b"), apiFetch("/c")]);
    expect(shouldSwitchBackend).toHaveBeenCalledTimes(1);
  });

  test("a 401 still logs out immediately", async () => {
    global.fetch.mockResolvedValue(jsonResponse(401, {}));
    await expect(apiFetch("/api/thing")).rejects.toMatchObject({ status: 401 });
    expect(localStorage.getItem("token")).toBeNull();
    expect(window.location.assign).toHaveBeenCalledWith("/login");
  });
});
