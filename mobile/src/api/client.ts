import * as SecureStore from "expo-secure-store";
import { getDeviceId } from "../auth/deviceId";
import { API_URL } from "../config";

// Security checklist: tokens live in expo-secure-store ONLY, never AsyncStorage.
const ACCESS_KEY = "tariq.access";
const REFRESH_KEY = "tariq.refresh";
const USER_KEY = "tariq.user";

const REQUEST_TIMEOUT_MS = 15_000;

export interface SessionUser {
  id: string;
  username: string | null;
  // Optional since registration stopped collecting it.
  email: string | null;
  fullName: string | null;
  phone: string | null;
  role: "USER" | "ADMIN" | "ASSISTANT";
  isPremium: boolean;
  /** ISO date the three-month term ends; null = no term (lifetime/none). */
  premiumUntil: string | null;
  // How the account signs in (2026-12-09). OPTIONAL: a session stored by an
  // older version has none of them until /auth/me refreshes it.
  hasPassword?: boolean;
  googleLinked?: boolean;
  googleEmail?: string | null;
  appleLinked?: boolean;
}

// Local-disk storage (dev) can hand back a relative signed url — resolve it
// against the API host so <Image> has something it can actually fetch.
export function mediaUrl(url: string | null): string | null {
  if (!url) return null;
  return url.startsWith("/") ? `${API_URL}${url}` : url;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message);
  }
}

// One phone per candidate account (API modules/auth/session.ts): a login on
// another phone makes the server answer 401 with this code.
export const SESSION_REPLACED = "SESSION_REPLACED";
// First phone wins (2026-11-16): the account is tied to another phone. At
// login it arrives as a 403 whose message the form shows as is.
export const DEVICE_BOUND = "DEVICE_BOUND";

export type SessionEndReason = "replaced" | "bound" | "expired";

/**
 * The phone id the server ties a candidate account to, as a header. Empty if it
 * cannot be read: the server then treats this like an older app, which can
 * still sign into an account that is not tied yet.
 */
async function deviceHeader(): Promise<Record<string, string>> {
  const id = await getDeviceId().catch(() => null);
  return id ? { "X-Device-Id": id } : {};
}
type SessionEndListener = (reason: SessionEndReason) => void;
const sessionEndListeners = new Set<SessionEndListener>();

// The auth context subscribes so the app returns to the login screen the
// moment the server ends the session, not at the next cold start.
export function onSessionEnded(listener: SessionEndListener): () => void {
  sessionEndListeners.add(listener);
  return () => {
    sessionEndListeners.delete(listener);
  };
}

// In-memory mirror of the secure store so requests don't await disk reads.
let accessToken: string | null = null;
let refreshToken: string | null = null;

export async function hydrateSession(): Promise<SessionUser | null> {
  const [access, refresh, userJson] = await Promise.all([
    SecureStore.getItemAsync(ACCESS_KEY),
    SecureStore.getItemAsync(REFRESH_KEY),
    SecureStore.getItemAsync(USER_KEY),
  ]);
  accessToken = access;
  refreshToken = refresh;
  if (!refresh || !userJson) return null;
  try {
    return JSON.parse(userJson) as SessionUser;
  } catch {
    return null;
  }
}

export async function storeSession(
  user: SessionUser,
  access: string,
  refresh: string,
): Promise<void> {
  accessToken = access;
  refreshToken = refresh;
  await Promise.all([
    SecureStore.setItemAsync(ACCESS_KEY, access),
    SecureStore.setItemAsync(REFRESH_KEY, refresh),
    SecureStore.setItemAsync(USER_KEY, JSON.stringify(user)),
  ]);
}

// Update just the stored user (e.g. premium flipped after a payment settles).
export async function updateStoredUser(user: SessionUser): Promise<void> {
  await SecureStore.setItemAsync(USER_KEY, JSON.stringify(user));
}

export async function clearSession(): Promise<void> {
  accessToken = null;
  refreshToken = null;
  await Promise.all([
    SecureStore.deleteItemAsync(ACCESS_KEY),
    SecureStore.deleteItemAsync(REFRESH_KEY),
    SecureStore.deleteItemAsync(USER_KEY),
  ]);
}

export function getRefreshToken(): string | null {
  return refreshToken;
}

/** false = nobody is signed in on this phone (the sign-in screen is showing). */
export function hasSession(): boolean {
  return refreshToken !== null;
}

function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  return fetch(url, { ...init, signal: controller.signal }).finally(() =>
    clearTimeout(timer),
  );
}

// Single-flight: concurrent 401s share one refresh call because the API
// rotates refresh tokens and treats reuse of an old one as theft.
let refreshInFlight: Promise<void> | null = null;

async function refreshSession(): Promise<void> {
  if (!refreshToken) throw new ApiError(401, "Session expired");
  const res = await fetchWithTimeout(`${API_URL}/auth/refresh`, {
    method: "POST",
    // The id here is what ties an account to the phone already signed in when
    // this version arrives, before anyone else can log in with it.
    headers: { "Content-Type": "application/json", ...(await deviceHeader()) },
    body: JSON.stringify({ refreshToken }),
  });
  // Only a 401 means the session is over. A 429 (the /auth/* limit is per IP,
  // shared by a whole school Wi-Fi) or a 5xx during a deploy is temporary and
  // must not sign the candidate out.
  if (res.status === 401) {
    const body = (await res.json().catch(() => ({}))) as { code?: string };
    await clearSession();
    const reason: SessionEndReason =
      body.code === SESSION_REPLACED
        ? "replaced"
        : body.code === DEVICE_BOUND
          ? "bound"
          : "expired";
    for (const listener of sessionEndListeners) listener(reason);
    throw new ApiError(401, "Session expired", body.code);
  }
  if (!res.ok) {
    throw new ApiError(res.status, `Request failed (${res.status})`);
  }
  const data = (await res.json()) as {
    accessToken: string;
    refreshToken: string;
  };
  accessToken = data.accessToken;
  refreshToken = data.refreshToken;
  await Promise.all([
    SecureStore.setItemAsync(ACCESS_KEY, data.accessToken),
    SecureStore.setItemAsync(REFRESH_KEY, data.refreshToken),
  ]);
}

export interface RequestOptions {
  method?: string;
  json?: unknown;
  headers?: Record<string, string>;
}

// Low-level: returns the raw Response (the sync engine needs 304s + headers).
export async function apiFetch(
  path: string,
  opts: RequestOptions = {},
  retried = false,
): Promise<Response> {
  const headers: Record<string, string> = { ...opts.headers };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  // Login and register are where the server ties the account to this phone.
  if (path.startsWith("/auth/")) Object.assign(headers, await deviceHeader());
  let body: string | undefined;
  if (opts.json !== undefined) {
    headers["Content-Type"] = "application/json";
    body = JSON.stringify(opts.json);
  }
  const res = await fetchWithTimeout(`${API_URL}${path}`, {
    method: opts.method ?? "GET",
    headers,
    body,
  });
  if (res.status === 401 && !retried && !path.startsWith("/auth/") && refreshToken) {
    refreshInFlight =
      refreshInFlight ??
      refreshSession().finally(() => {
        refreshInFlight = null;
      });
    await refreshInFlight;
    return apiFetch(path, opts, true);
  }
  return res;
}

export async function api<T>(path: string, opts: RequestOptions = {}): Promise<T> {
  const res = await apiFetch(path, opts);
  if (res.status === 204) return undefined as T;
  const data: unknown = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(
      res.status,
      (data as { error?: string }).error ?? `Request failed (${res.status})`,
      (data as { code?: string }).code,
    );
  }
  return data as T;
}

const SESSION_CHECK_MIN_GAP_MS = 60_000;
let lastSessionCheck = 0;

/**
 * Ask the server whether this phone is still the one signed in. The app works
 * offline and can go a long time without a request, so it asks on launch and on
 * every return to the foreground (at most once a minute). A phone that was
 * signed out by a login elsewhere gets a 401 here, and apiFetch's refresh path
 * then ends the session. Offline or failing, it simply stays quiet.
 */
export async function checkSession(): Promise<void> {
  if (!refreshToken) return;
  const now = Date.now();
  if (now - lastSessionCheck < SESSION_CHECK_MIN_GAP_MS) return;
  lastSessionCheck = now;
  await apiFetch("/devices/session").catch(() => undefined);
}
