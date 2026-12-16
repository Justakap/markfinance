import axios from "axios";
import { API_URL } from "../config/api";
import { shouldSwitchBackend } from "../config/backendSelector";
import { clearSession } from "./auth";

let axiosInterceptorInstalled = false;

/** Invalid/expired JWT — clear local auth state and bounce to login so the
 *  app doesn't keep firing authenticated requests with a dead token. */
function handleUnauthorized() {
  clearSession();
  delete axios.defaults.headers.common.Authorization;

  if (window.location.pathname !== "/login") {
    window.location.assign("/login");
  }
}

const PLATFORM_ERROR_STATUSES = new Set([502, 503, 504]);
let backendSwitchCheck = null;

/**
 * The backend this session is using stopped answering (suspended / bandwidth
 * cap / crashed). If another backend is healthy, end the session and send the
 * user to the login page, which picks a healthy backend for the next login.
 * Concurrent failing requests share one check. Resolves true if redirecting.
 */
function handleBackendFailure() {
  if (!backendSwitchCheck) {
    const failedUrl = API_URL;
    backendSwitchCheck = shouldSwitchBackend(failedUrl)
      .then((switchNeeded) => {
        if (!switchNeeded) return false;
        clearSession();
        delete axios.defaults.headers.common.Authorization;
        if (window.location.pathname !== "/login") window.location.assign("/login?reason=backend-down");
        return true;
      })
      .catch(() => false)
      .finally(() => {
        backendSwitchCheck = null;
      });
  }
  return backendSwitchCheck;
}

export async function apiFetch(path, options = {}) {
  const token = localStorage.getItem("token");
  const headers = new Headers(options.headers || {});

  if (token && !headers.has("Authorization")) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  let response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      ...options,
      headers,
    });
  } catch (networkError) {
    await handleBackendFailure();
    throw networkError;
  }

  if (PLATFORM_ERROR_STATUSES.has(response.status) && !(response.headers.get("content-type") || "").includes("application/json")) {
    await handleBackendFailure();
  }

  let data = null;

  try {
    data = await response.json();
  } catch {
    data = null;
  }

  if (response.status === 401) {
    handleUnauthorized();
  }

  if (!response.ok) {
    const error = new Error(data?.message || `Request failed (${response.status})`);
    error.status = response.status;
    error.data = data;
    throw error;
  }

  return data;
}

export function setupAxiosAuth() {
  const token = localStorage.getItem("token");

  if (token) {
    axios.defaults.headers.common.Authorization = `Bearer ${token}`;
  }

  if (!axiosInterceptorInstalled) {
    axiosInterceptorInstalled = true;

    axios.interceptors.response.use(
      (response) => response,
      (error) => {
        if (error.response?.status === 401) {
          handleUnauthorized();
        } else if (!error.response || (PLATFORM_ERROR_STATUSES.has(error.response.status) && !`${error.response.headers?.["content-type"] || ""}`.includes("application/json"))) {
          // Older axios call sites: same dead-backend handling as apiFetch.
          return handleBackendFailure().then(() => Promise.reject(error));
        }
        return Promise.reject(error);
      },
    );
  }
}
