import Constants from "expo-constants";
import { Platform } from "react-native";

/**
 * Sign in with Google / Apple (owner decision 2026-12-09) — the phone half.
 *
 * All this does is ask Google or Apple for a signed token and hand it back.
 * Nothing here decides who the person is: the server checks the token against
 * the provider's public keys (api modules/auth/oidc.ts).
 *
 * No code is sent anywhere. Google shows its account chooser (the accounts
 * already on the phone), Apple asks for Face ID / Touch ID / the passcode.
 *
 * Both native modules are loaded lazily inside a try, like the screenshot
 * guard (security/screenCapture.ts): an app binary without them (an older dev
 * build) must lose the button, not fail to start.
 */

type GoogleModule = typeof import("@react-native-google-signin/google-signin");
type AppleModule = typeof import("expo-apple-authentication");
type CryptoModule = typeof import("expo-crypto");

// app.json → expo.extra.googleSignIn. Client ids are not secrets (they ship in
// every copy of the app). Until they are filled in the Google button stays
// hidden, so a build made before the Google Cloud setup shows no dead button.
const extra = (Constants.expoConfig?.extra ?? {}) as {
  googleSignIn?: { webClientId?: string; iosClientId?: string };
};
const WEB_CLIENT_ID = extra.googleSignIn?.webClientId?.trim() || null;
const IOS_CLIENT_ID = extra.googleSignIn?.iosClientId?.trim() || null;

/** A failure worth showing to the person, already in Arabic. */
export class SocialSignInError extends Error {}

let google: GoogleModule | null | undefined;
let apple: AppleModule | null | undefined;
let cryptoModule: CryptoModule | null | undefined;

function load<T>(name: string, get: () => T): T | null {
  try {
    return get();
  } catch (e) {
    console.warn(`[auth] ${name} unavailable:`, e);
    return null;
  }
}

function loadGoogle(): GoogleModule | null {
  if (google === undefined) {
    google = load("google-signin", () =>
      require("@react-native-google-signin/google-signin") as GoogleModule,
    );
  }
  return google;
}

function loadApple(): AppleModule | null {
  if (apple === undefined) {
    apple = load("apple-authentication", () =>
      require("expo-apple-authentication") as AppleModule,
    );
  }
  return apple;
}

function loadCrypto(): CryptoModule | null {
  if (cryptoModule === undefined) {
    cryptoModule = load("expo-crypto", () => require("expo-crypto") as CryptoModule);
  }
  return cryptoModule;
}

/* ---------------- Google (Android + iPhone) ---------------- */

export function googleAvailable(): boolean {
  if (!WEB_CLIENT_ID) return false;
  if (Platform.OS === "ios" && !IOS_CLIENT_ID) return false;
  return loadGoogle() !== null;
}

let configured = false;

/** Google's ID token, or null when the person closed the chooser. */
export async function getGoogleIdToken(): Promise<string | null> {
  const g = loadGoogle();
  if (!g || !WEB_CLIENT_ID) throw new SocialSignInError("الدخول عبر Google غير متاح حالياً");
  const { GoogleSignin, isErrorWithCode, statusCodes } = g;
  if (!configured) {
    // webClientId makes Google stamp the token for OUR server (its audience),
    // on Android and iOS alike — that is what the server checks.
    GoogleSignin.configure({
      webClientId: WEB_CLIENT_ID,
      ...(IOS_CLIENT_ID ? { iosClientId: IOS_CLIENT_ID } : {}),
    });
    configured = true;
  }
  try {
    if (Platform.OS === "android") {
      await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    }
    const res = await GoogleSignin.signIn();
    if (res.type === "cancelled") return null;
    if (!res.data.idToken) throw new SocialSignInError("تعذّر الدخول عبر Google — أعد المحاولة");
    return res.data.idToken;
  } catch (e) {
    if (e instanceof SocialSignInError) throw e;
    if (isErrorWithCode(e)) {
      if (e.code === statusCodes.SIGN_IN_CANCELLED || e.code === statusCodes.IN_PROGRESS) {
        return null;
      }
      if (e.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) {
        throw new SocialSignInError("خدمات Google Play غير متوفرة على هذا الهاتف");
      }
    }
    console.warn("[auth] Google sign-in failed:", e);
    throw new SocialSignInError("تعذّر الدخول عبر Google — أعد المحاولة");
  } finally {
    // Our own session is the real one. Forgetting Google's makes the next
    // tap show the account chooser again instead of silently reusing the
    // last account — which matters on a phone a family shares.
    void GoogleSignin.signOut().catch(() => undefined);
  }
}

/* ---------------- Apple (iPhone only) ---------------- */

export async function appleAvailable(): Promise<boolean> {
  if (Platform.OS !== "ios") return false;
  const a = loadApple();
  if (!a || !loadCrypto()) return false;
  return a.isAvailableAsync().catch(() => false);
}

export interface AppleCredential {
  identityToken: string;
  authorizationCode: string | null;
  /** The RAW nonce: Apple got its SHA-256, the server checks the pair. */
  nonce: string;
  /** Apple sends the name only at the very first sign-in. */
  fullName: string | null;
}

/** Apple's credential, or null when the person cancelled. */
export async function getAppleCredential(): Promise<AppleCredential | null> {
  const a = loadApple();
  const c = loadCrypto();
  if (!a || !c) throw new SocialSignInError("الدخول عبر Apple غير متاح حالياً");
  const nonce = `${c.randomUUID()}${c.randomUUID()}`.replace(/-/g, "");
  const hashed = await c.digestStringAsync(c.CryptoDigestAlgorithm.SHA256, nonce);
  try {
    const cred = await a.signInAsync({
      requestedScopes: [
        a.AppleAuthenticationScope.FULL_NAME,
        a.AppleAuthenticationScope.EMAIL,
      ],
      nonce: hashed,
    });
    if (!cred.identityToken) throw new Error("no identity token");
    const fullName =
      [cred.fullName?.givenName, cred.fullName?.familyName]
        .filter((part): part is string => Boolean(part && part.trim()))
        .join(" ") || null;
    return {
      identityToken: cred.identityToken,
      authorizationCode: cred.authorizationCode ?? null,
      nonce,
      fullName,
    };
  } catch (e) {
    if ((e as { code?: string }).code === "ERR_REQUEST_CANCELED") return null;
    console.warn("[auth] Apple sign-in failed:", e);
    throw new SocialSignInError("تعذّر الدخول عبر Apple — أعد المحاولة");
  }
}
