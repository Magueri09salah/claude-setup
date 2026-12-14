import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Alert } from "react-native";
import {
  api,
  ApiError,
  clearSession,
  getRefreshToken,
  hydrateSession,
  onSessionEnded,
  storeSession,
  updateStoredUser,
  type SessionUser,
} from "../api/client";
import type {
  LinkResult,
  LoginResponse,
  SocialProvider,
  SocialSignInResponse,
} from "../api/types";
import { registerPushToken, unregisterPushToken } from "../notifications/push";
import { pushAttempts } from "../quiz/pushAttempts";
import {
  claimLocalContent,
  onServerPremium,
  requestSync,
  stopForSignOut,
} from "../sync/engine";
import { getAppleCredential, getGoogleIdToken } from "./social";

// SIGN-IN FIRST (owner decision 2026-12-09, undoing the 2026-11-12 guest mode;
// 2026-12-14: the last of guest mode removed from the app): `user === null`
// means the root layout shows the sign-in screens and nothing else, and
// nothing runs for nobody — no sync, no download, no push registration.
// Three ways to create an account — the register form, Google + phone,
// Apple + phone (iPhone) — and each account signs in the way it was created.

/**
 * A Google/Apple sign-in the server did not know yet (API social.service).
 *
 * - `linkPhone === null`: the phone step (/complete) is next.
 * - `linkPhone` set: the number typed there already had an account. The login
 *   screen opens with it filled in, and signing in to that account ONCE —
 *   password, or a Google/Apple it already has — links this provider to it.
 *   Never on the number alone: anyone can type anyone's number.
 *
 * Memory only: the server's token behind it dies after 30 minutes anyway.
 */
export interface PendingSocial {
  provider: SocialProvider;
  email: string | null;
  signupToken: string;
  linkPhone: string | null;
}

export type SocialOutcome = "signed_in" | "needs_phone" | "cancelled";

/** POST /auth/social/complete refused the number: it already has an account. */
export const PHONE_TAKEN = "PHONE_TAKEN";
/** The pending sign-in is too old — start again from the Google/Apple button. */
export const SIGNUP_EXPIRED = "SIGNUP_EXPIRED";

interface AuthValue {
  user: SessionUser | null;
  hydrated: boolean;
  // Candidates sign in with their phone; the API accepts a username or email
  // in the same field, which is what keeps the seeded admin working.
  login: (identifier: string, password: string) => Promise<SessionUser>;
  register: (
    username: string,
    phone: string,
    password: string,
    cinLast3: string,
  ) => Promise<SessionUser>;
  signInWithGoogle: () => Promise<SocialOutcome>;
  signInWithApple: () => Promise<SocialOutcome>;
  pending: PendingSocial | null;
  /**
   * The phone step. `linked` = the number already had an account, tied to
   * THIS phone, and the provider was linked to it (the «تم الربط» alert is
   * already up). Throws ApiError code PHONE_TAKEN / SIGNUP_EXPIRED.
   */
  completeSocialSignup: (phone: string) => Promise<{ user: SessionUser; linked: boolean }>;
  cancelPending: () => void;
  /** «إضافة كلمة مرور» for a Google/Apple account that has none. */
  addPassword: (password: string, cinLast3: string) => Promise<SessionUser>;
  logout: () => Promise<void>;
  // The account was just DELETED server-side: drop it from this phone without
  // asking the server anything.
  forgetDeletedAccount: () => Promise<void>;
  // Re-fetch the current user (premium may have flipped since).
  refreshUser: () => Promise<SessionUser | null>;
}

const AuthContext = createContext<AuthValue | null>(null);

const PROVIDER_NAME: Record<SocialProvider, string> = { google: "Google", apple: "Apple" };

function announceLink(link: LinkResult, provider: SocialProvider): void {
  const name = PROVIDER_NAME[provider];
  if (link === "linked" || link === "already_linked") {
    Alert.alert(
      "تم الربط",
      `أصبح حساب ${name} مرتبطاً بحسابك — يمكنك من الآن الدخول به بضغطة واحدة.`,
    );
    return;
  }
  Alert.alert(
    `لم يتم ربط ${name}`,
    link === "other_account"
      ? `حسابك مرتبط من قبل بحساب ${name} آخر.`
      : link === "taken"
        ? `حساب ${name} هذا مرتبط بحساب آخر.`
        : `انتهت مدة الطلب. سجّل الدخول عبر ${name} من جديد لربطه بحسابك.`,
  );
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [hydrated, setHydrated] = useState(false);
  const [pending, setPending] = useState<PendingSocial | null>(null);
  // The account as last rendered, for the sync's access listener below.
  const userRef = useRef<SessionUser | null>(null);
  useEffect(() => {
    userRef.current = user;
  }, [user]);
  // Read inside callbacks without re-creating them on every change.
  const pendingRef = useRef<PendingSocial | null>(null);
  const updatePending = useCallback((next: PendingSocial | null) => {
    pendingRef.current = next;
    setPending(next);
  }, []);

  useEffect(() => {
    hydrateSession()
      .then((found) => {
        if (found) {
          try {
            claimLocalContent(found.id, { atLaunch: true });
          } catch (e) {
            // Never the reason the app opens signed out.
            console.error("[auth] claim at launch failed:", e);
          }
        }
        setUser(found);
      })
      .catch(() => setUser(null))
      .finally(() => setHydrated(true));
  }, []);

  // The server ended the session (the stored tokens are already cleared).
  // Setting user to null is enough to put the sign-in screen up (root layout);
  // the alert says why. Nothing on the phone is deleted (stopForSignOut).
  useEffect(
    () =>
      onSessionEnded((reason) => {
        stopForSignOut();
        setUser(null);
        Alert.alert(
          "تم تسجيل خروجك",
          // Only one phone can hold a candidate account (2026-11-02), and
          // since 2026-11-16 it is the first one that signed in.
          reason === "replaced"
            ? "تم تسجيل الدخول إلى حسابك من هاتف آخر."
            : reason === "bound"
              ? "هذا الحساب مرتبط بهاتف آخر."
              : "انتهت جلستك. سجّل الدخول من جديد للوصول إلى حسابك.",
        );
      }),
    [],
  );

  const signedIn = useCallback(
    async (res: LoginResponse) => {
      // Captured BEFORE it is cleared: the link alert names the provider.
      const linking = pendingRef.current;
      await storeSession(res.user, res.accessToken, res.refreshToken);
      // Before the first screen renders: the same account finds the phone as
      // it left it; ANOTHER account has the previous one's paid items locked
      // until the check below says what it may have.
      try {
        claimLocalContent(res.user.id, { atLaunch: false });
      } catch (e) {
        console.error("[auth] claim failed:", e);
      }
      updatePending(null);
      setUser(res.user);
      void registerPushToken();
      // The first check for this account: an account the allowlist already
      // opened changes the manifest etag, and this fetches what it unlocked.
      requestSync();
      // Results this phone could not send earlier (no connection) go up now.
      void pushAttempts();
      if (res.link && linking) announceLink(res.link, linking.provider);
      return res.user;
    },
    [updatePending],
  );

  /** The pending sign-in's token, but only while it is waiting to be LINKED. */
  const linkToken = () =>
    pendingRef.current?.linkPhone ? pendingRef.current.signupToken : undefined;

  const login = useCallback(
    async (identifier: string, password: string) => {
      const token = linkToken();
      const res = await api<LoginResponse>("/auth/login", {
        method: "POST",
        json: { identifier, password, ...(token ? { linkToken: token } : {}) },
      });
      return signedIn(res);
    },
    [signedIn],
  );

  const register = useCallback(
    async (
      username: string,
      phone: string,
      password: string,
      cinLast3: string,
    ) => {
      const res = await api<LoginResponse>("/auth/register", {
        method: "POST",
        json: { username, phone, password, cinLast3 },
      });
      // A form account is unrelated to whatever Google/Apple was pending.
      updatePending(null);
      return signedIn(res);
    },
    [signedIn, updatePending],
  );

  const afterSocial = useCallback(
    async (res: SocialSignInResponse): Promise<SocialOutcome> => {
      if (res.status === "signed_in") {
        await signedIn(res);
        return "signed_in";
      }
      // A new pending sign-in replaces any older one, including one that was
      // waiting to be linked: the person has moved on to another account.
      updatePending({
        provider: res.provider,
        email: res.email,
        signupToken: res.signupToken,
        linkPhone: null,
      });
      return "needs_phone";
    },
    [signedIn, updatePending],
  );

  const signInWithGoogle = useCallback(async (): Promise<SocialOutcome> => {
    const idToken = await getGoogleIdToken();
    if (!idToken) return "cancelled";
    const token = linkToken();
    const res = await api<SocialSignInResponse>("/auth/google", {
      method: "POST",
      json: { idToken, ...(token ? { linkToken: token } : {}) },
    });
    return afterSocial(res);
  }, [afterSocial]);

  const signInWithApple = useCallback(async (): Promise<SocialOutcome> => {
    const cred = await getAppleCredential();
    if (!cred) return "cancelled";
    const token = linkToken();
    const res = await api<SocialSignInResponse>("/auth/apple", {
      method: "POST",
      json: {
        identityToken: cred.identityToken,
        authorizationCode: cred.authorizationCode,
        nonce: cred.nonce,
        fullName: cred.fullName,
        ...(token ? { linkToken: token } : {}),
      },
    });
    return afterSocial(res);
  }, [afterSocial]);

  const completeSocialSignup = useCallback(
    async (phone: string) => {
      const current = pendingRef.current;
      if (!current) throw new ApiError(401, "انتهت مدة الطلب — أعد المحاولة", SIGNUP_EXPIRED);
      try {
        const res = await api<SocialSignInResponse>("/auth/social/complete", {
          method: "POST",
          json: { signupToken: current.signupToken, phone },
        });
        if (res.status !== "signed_in") throw new ApiError(500, "Unexpected answer");
        // signedIn shows «تم الربط» itself when the server linked an existing
        // account (same phone, 2026-12-12).
        const signedInUser = await signedIn(res);
        return { user: signedInUser, linked: res.link === "linked" };
      } catch (e) {
        if (e instanceof ApiError && e.code === PHONE_TAKEN) {
          // Keep the Google/Apple identity, now waiting to be linked.
          updatePending({ ...current, linkPhone: phone });
        }
        // SIGNUP_EXPIRED leaves `pending` alone on purpose: the phone step
        // stays up to say what happened; its back arrow cancels.
        throw e;
      }
    },
    [signedIn, updatePending],
  );

  const cancelPending = useCallback(() => updatePending(null), [updatePending]);

  const addPassword = useCallback(async (password: string, cinLast3: string) => {
    const res = await api<{ user: SessionUser }>("/auth/password", {
      method: "POST",
      json: { password, cinLast3 },
    });
    await updateStoredUser(res.user);
    setUser(res.user);
    return res.user;
  }, []);

  // Signing out DELETES NOTHING on the phone (owner decision 2026-12-14): the
  // same account signing back in finds every series, lesson and video as it
  // left them. Signed out, only the sign-in screens exist, so none of it is
  // reachable meanwhile. A phone signed out gets no live notification any
  // more (its token is unregistered here, and nothing registers it as a guest).
  const logout = useCallback(async () => {
    await unregisterPushToken();
    const refreshToken = getRefreshToken();
    if (refreshToken) {
      await api("/auth/logout", { method: "POST", json: { refreshToken } }).catch(
        () => undefined,
      );
    }
    // Right before the tokens go, with no wait in between: from here on no
    // sync or download may keep anything it is handed (see the engine).
    stopForSignOut();
    await clearSession();
    setUser(null);
  }, []);

  // Not `logout`: its calls would carry the deleted account's token, get a
  // 401, and the refresh path would then announce "انتهت جلستك" to someone
  // who just chose to leave. The server already removed the account's tokens
  // and devices along with it, so there is nothing to tell it.
  const forgetDeletedAccount = useCallback(async () => {
    stopForSignOut();
    await clearSession();
    setUser(null);
  }, []);

  const refreshUser = useCallback(async () => {
    try {
      const res = await api<{ user: SessionUser }>("/auth/me");
      await updateStoredUser(res.user);
      setUser(res.user);
      return res.user;
    } catch {
      return null;
    }
  }, []);

  // Every manifest says whether this account has full access (checked once a
  // minute while the app is open). When that disagrees with the account this
  // phone holds — the owner just opened, renewed or ended access — re-read
  // it, so the pages showing it follow without a sign-out (2026-12-13). Only
  // on a difference: /auth/me shares the per-IP /auth limit.
  useEffect(
    () =>
      onServerPremium((premium) => {
        const current = userRef.current;
        if (current && current.isPremium !== premium) void refreshUser();
      }),
    [refreshUser],
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        hydrated,
        login,
        register,
        signInWithGoogle,
        signInWithApple,
        pending,
        completeSocialSignup,
        cancelPending,
        addPassword,
        logout,
        forgetDeletedAccount,
        refreshUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside AuthProvider");
  return ctx;
}
