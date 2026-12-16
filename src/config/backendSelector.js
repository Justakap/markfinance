import { API_CANDIDATES, API_URL, BACKEND_STORAGE_KEY, setApiUrl } from "./api";

/**
 * Login-time backend selection. Several interchangeable backend deployments
 * (Render free-tier services sharing one database) can each be suspended when
 * their bandwidth allowance runs out. Instead of switching while a session is
 * running, the backend is picked when the user logs in and then kept for the
 * whole session; if it later dies the user is sent back to login (see
 * utils/api.js) and picks again. Because a token is only ever used against the
 * backend that issued it, the deployments do not need to share a JWT_SECRET.
 *
 * Candidates are probed SEQUENTIALLY in priority order: a request to a
 * sleeping Render service wakes it (and a woken backend starts its own
 * market-data and grid-simulator work), so lower-priority backends are only
 * touched when the ones before them are down.
 */

export const PROBE_TIMEOUT_MS = 8000;
export const COLD_START_TIMEOUT_MS = 50000;

/** @returns {Promise<{url: string, status: "healthy" | "down" | "slow"}>} */
export async function probeBackend(baseUrl, { timeoutMs = PROBE_TIMEOUT_MS, fetchImpl = (...args) => fetch(...args) } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${baseUrl}/api/health`, { cache: "no-store", signal: controller.signal });
    // A suspended Render service answers 5xx with an HTML page.
    if (!response.ok) return { url: baseUrl, status: "down" };
    const body = await response.json();
    return { url: baseUrl, status: body?.ok === true && body?.database === "connected" ? "healthy" : "down" };
  } catch (error) {
    // A timeout is "slow" (probably cold-starting), anything else is "down".
    // (A suspended service's platform page has no CORS headers, so the
    // browser reports it as a network error — also "down".)
    return { url: baseUrl, status: error?.name === "AbortError" ? "slow" : "down" };
  } finally {
    clearTimeout(timer);
  }
}

/** First healthy URL among `urls` (all probed in parallel), or null. */
function firstHealthy(urls, probe, timeoutMs) {
  return new Promise((resolve) => {
    let pending = urls.length;
    if (!pending) return resolve(null);
    urls.forEach((url) => {
      probe(url, { timeoutMs }).then((result) => {
        if (result.status === "healthy") resolve(url);
        pending -= 1;
        if (pending === 0) resolve(null);
      });
    });
  });
}

/** Walks `candidates` in order; returns the first healthy one, else waits for
 *  any merely-slow ones to finish cold-starting, else null. */
export async function pickHealthyBackend(candidates, { probe = probeBackend } = {}) {
  const slow = [];
  for (const url of candidates) {
    const result = await probe(url, { timeoutMs: PROBE_TIMEOUT_MS });
    if (result.status === "healthy") return url;
    if (result.status === "slow") slow.push(url);
  }
  return slow.length ? firstHealthy(slow, probe, COLD_START_TIMEOUT_MS) : null;
}

/**
 * Called when the login page opens: picks the backend this login will use,
 * applies it to the live API_URL and remembers it. Always settles; if nothing
 * is healthy it keeps the current URL so the login attempt shows a real error.
 */
export async function selectBackendForLogin({ candidates = API_CANDIDATES, probe = probeBackend, apply = setApiUrl, storage = window.localStorage } = {}) {
  if (candidates.length < 2) return candidates[0];
  const chosen = (await pickHealthyBackend(candidates, { probe })) || API_URL;
  apply(chosen);
  try {
    storage.setItem(BACKEND_STORAGE_KEY, chosen);
  } catch {
    // blocked storage: the choice just won't survive a reload
  }
  return chosen;
}

/**
 * True only when the current backend is down AND another one is healthy, i.e.
 * logging in again would actually help. (If every backend is unreachable the
 * user is simply offline or the whole fleet is down — logging them out would
 * gain nothing.)
 */
export async function shouldSwitchBackend(currentUrl, { candidates = API_CANDIDATES, probe = probeBackend } = {}) {
  if (candidates.length < 2) return false;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return false;
  const current = await probe(currentUrl, { timeoutMs: PROBE_TIMEOUT_MS });
  if (current.status !== "down") return false;
  const alternative = await pickHealthyBackend(
    candidates.filter((url) => url !== currentUrl),
    { probe },
  );
  return alternative != null;
}
