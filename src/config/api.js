const parseUrlList = (raw) =>
  `${raw || ""}`
    .split(",")
    .map((url) => url.trim().replace(/\/$/, ""))
    .filter(Boolean);

// REACT_APP_API_URLS is an ordered, comma-separated priority list of
// interchangeable backend deployments (they share one database). The backend
// is chosen at LOGIN (config/backendSelector.js) and then used for the whole
// session. REACT_APP_API_URL stays supported as the single-URL form (local
// dev) and is appended as a fallback if it isn't already listed.
export const API_CANDIDATES = [
  ...new Set([...parseUrlList(process.env.REACT_APP_API_URLS), ...parseUrlList(process.env.REACT_APP_API_URL)]),
];

if (!API_CANDIDATES.length) {
  throw new Error("Missing REACT_APP_API_URL (or REACT_APP_API_URLS) in frontend .env");
}

export const BACKEND_STORAGE_KEY = "apiBackend";

function readStoredBackend() {
  try {
    const stored = localStorage.getItem(BACKEND_STORAGE_KEY);
    return stored && API_CANDIDATES.includes(stored) ? stored : null;
  } catch {
    return null;
  }
}

// A live ES-module binding: call sites read `API_URL` at call time, so a
// switch (setApiUrl, done at login) takes effect everywhere. A returning
// logged-in user resumes on the backend they logged in through.
export let API_URL = readStoredBackend() || API_CANDIDATES[0];

const listeners = new Set();

export function setApiUrl(url) {
  const next = `${url}`.replace(/\/$/, "");
  if (!next || next === API_URL) return;
  API_URL = next;
  listeners.forEach((listener) => {
    try {
      listener(next);
    } catch (error) {
      console.error("API URL change listener failed:", error);
    }
  });
}

/** Subscribe to backend switches; returns an unsubscribe function. */
export function onApiUrlChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
