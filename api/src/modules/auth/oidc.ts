import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { env } from "../../env";
import { ApiError } from "../../middleware/errors";
import { parseApplePrivateKey } from "./apple-key";

/**
 * Sign in with Google / Apple (owner decision 2026-12-09) — checking the token
 * the phone got from Google or Apple.
 *
 * The phone never tells us who someone is. It hands over the ID token Google
 * (or Apple) signed, and the server checks that signature against the
 * provider's PUBLIC keys, plus the issuer, the audience (OUR app, so a token
 * minted for some other app is refused) and the expiry. Only then is the
 * token's `sub` — the provider's permanent id for that person — trusted.
 *
 * No library beyond jsonwebtoken: Node imports the providers' JWK keys itself
 * (crypto.createPublicKey with format "jwk").
 */

export type Provider = "google" | "apple";

export interface ProviderIdentity {
  provider: Provider;
  /** The provider's permanent id for this person. THE identity. */
  sub: string;
  /** Display only — may be null (not shared / not verified). */
  email: string | null;
  /** Display only — Google's profile name, or the name Apple sends once. */
  name: string | null;
}

const INVALID = "تعذّر التحقق من حسابك — أعد المحاولة";

/* ---------------- Provider public keys ---------------- */

// Providers rotate their keys every few days and publish the new one in
// advance, so a few hours of caching is safe.
const KEYS_TTL_MS = 6 * 60 * 60 * 1000;
// An unknown key id forces a refetch, but never more than once a minute: a
// stream of garbage tokens must not turn into a stream of requests to Google.
const MIN_REFETCH_MS = 60 * 1000;
const FETCH_TIMEOUT_MS = 8000;

class KeySet {
  private keys = new Map<string, crypto.KeyObject>();
  private fetchedAt = 0;
  private inflight: Promise<void> | null = null;

  constructor(private readonly url: string) {}

  async get(kid: string): Promise<crypto.KeyObject | undefined> {
    const age = Date.now() - this.fetchedAt;
    if (age > KEYS_TTL_MS || (!this.keys.has(kid) && age > MIN_REFETCH_MS)) {
      await this.refresh();
    }
    return this.keys.get(kid);
  }

  private refresh(): Promise<void> {
    this.inflight ??= this.load().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async load(): Promise<void> {
    const res = await fetch(this.url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`keys ${this.url} answered ${res.status}`);
    const body = (await res.json()) as { keys?: unknown };
    const next = new Map<string, crypto.KeyObject>();
    for (const jwk of Array.isArray(body.keys) ? body.keys : []) {
      const kid = (jwk as { kid?: unknown }).kid;
      if (typeof kid !== "string") continue;
      try {
        next.set(kid, crypto.createPublicKey({ key: jwk as crypto.JsonWebKey, format: "jwk" }));
      } catch {
        // One malformed key must not take the others down.
      }
    }
    if (next.size === 0) throw new Error(`no usable keys at ${this.url}`);
    this.keys = next;
    this.fetchedAt = Date.now();
  }
}

const googleKeys = new KeySet("https://www.googleapis.com/oauth2/v3/certs");
const appleKeys = new KeySet("https://appleid.apple.com/auth/keys");

async function verifySigned(
  token: string,
  keys: KeySet,
  options: jwt.VerifyOptions,
): Promise<jwt.JwtPayload> {
  const decoded = jwt.decode(token, { complete: true });
  const kid = decoded?.header.kid;
  if (!decoded || typeof kid !== "string") throw new ApiError(401, INVALID);

  let key: crypto.KeyObject | undefined;
  try {
    key = await keys.get(kid);
  } catch (e) {
    // The provider is unreachable: a server-side problem, not a bad token.
    console.error("[auth] could not fetch provider keys:", e);
    throw new ApiError(503, "الخدمة غير متاحة مؤقتاً — حاول بعد قليل");
  }
  if (!key) throw new ApiError(401, INVALID);

  try {
    const payload = jwt.verify(token, key, {
      ...options,
      algorithms: ["RS256"],
      complete: false,
    });
    if (typeof payload === "string" || typeof payload.sub !== "string" || !payload.sub) {
      throw new Error("no subject");
    }
    return payload;
  } catch {
    throw new ApiError(401, INVALID);
  }
}

/* ---------------- Google ---------------- */

function googleAudiences(): string[] {
  return (env.GOOGLE_OAUTH_CLIENT_IDS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
}

export async function verifyGoogleIdToken(idToken: string): Promise<ProviderIdentity> {
  const audiences = googleAudiences();
  if (audiences.length === 0) {
    throw new ApiError(503, "الدخول عبر Google غير متاح حالياً");
  }
  const payload = await verifySigned(idToken, googleKeys, {
    issuer: ["accounts.google.com", "https://accounts.google.com"],
    audience: audiences as [string, ...string[]],
  });
  return {
    provider: "google",
    sub: payload.sub!,
    // Only an address Google itself has verified is worth showing.
    email:
      payload.email_verified === true && typeof payload.email === "string"
        ? payload.email.toLowerCase()
        : null,
    name: typeof payload.name === "string" ? payload.name : null,
  };
}

/* ---------------- Apple ---------------- */

const sha256Hex = (value: string) =>
  crypto.createHash("sha256").update(value).digest("hex");

/**
 * `rawNonce` is the random string the app made before asking Apple. The app
 * gave Apple its SHA-256, and Apple wrote that into the token — so a token
 * copied from somewhere is useless without the raw value, which never leaves
 * the phone except in this one request.
 */
export async function verifyAppleIdentityToken(
  identityToken: string,
  rawNonce: string,
): Promise<ProviderIdentity> {
  const payload = await verifySigned(identityToken, appleKeys, {
    issuer: "https://appleid.apple.com",
    audience: env.APPLE_BUNDLE_ID,
  });
  if (payload.nonce !== sha256Hex(rawNonce)) throw new ApiError(401, INVALID);
  return {
    provider: "apple",
    sub: payload.sub!,
    // Apple only ever hands out an address it verified — the person's own, or
    // a private relay one when they chose "Hide My Email".
    email: typeof payload.email === "string" ? payload.email.toLowerCase() : null,
    // Not in the token: Apple gives the name to the app once, at the very
    // first sign-in, and the app forwards it beside the token.
    name: null,
  };
}

/*
 * Revoking on account deletion. Apple requires that deleting an account also
 * cuts the Sign in with Apple link (App Review checks it). That takes a
 * refresh token, obtained ONCE from the authorization code the phone sends at
 * sign-in (valid 5 minutes), and a client secret we sign with the Sign in
 * with Apple key from Apple Developer. Everything here is best-effort and never
 * throws: a sign-in must not fail because Apple's token endpoint hiccupped.
 */

let cachedKey: crypto.KeyObject | null = null;

export function appleKeyConfigured(): boolean {
  return Boolean(env.APPLE_TEAM_ID && env.APPLE_KEY_ID && env.APPLE_PRIVATE_KEY);
}

function appleClientSecret(): string {
  cachedKey ??= parseApplePrivateKey(env.APPLE_PRIVATE_KEY!);
  return jwt.sign({}, cachedKey, {
    algorithm: "ES256",
    keyid: env.APPLE_KEY_ID!,
    issuer: env.APPLE_TEAM_ID!,
    audience: "https://appleid.apple.com",
    subject: env.APPLE_BUNDLE_ID,
    expiresIn: "5m",
  });
}

async function postToApple(path: string, form: Record<string, string>): Promise<Response> {
  return fetch(`https://appleid.apple.com${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.APPLE_BUNDLE_ID,
      client_secret: appleClientSecret(),
      ...form,
    }),
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
}

/** The refresh token for a fresh authorization code, or null. */
export async function exchangeAppleCode(code: string): Promise<string | null> {
  if (!appleKeyConfigured()) return null;
  try {
    const res = await postToApple("/auth/token", {
      code,
      grant_type: "authorization_code",
    });
    if (!res.ok) {
      console.warn(`[auth] Apple code exchange answered ${res.status}`);
      return null;
    }
    const data = (await res.json()) as { refresh_token?: unknown };
    return typeof data.refresh_token === "string" ? data.refresh_token : null;
  } catch (e) {
    console.warn("[auth] Apple code exchange failed:", e instanceof Error ? e.message : e);
    return null;
  }
}

export async function revokeAppleToken(refreshToken: string): Promise<void> {
  if (!appleKeyConfigured()) {
    console.warn("[auth] Apple link NOT revoked: the Sign in with Apple key is not configured");
    return;
  }
  try {
    const res = await postToApple("/auth/revoke", {
      token: refreshToken,
      token_type_hint: "refresh_token",
    });
    if (!res.ok) console.warn(`[auth] Apple revoke answered ${res.status}`);
  } catch (e) {
    console.warn("[auth] Apple revoke failed:", e instanceof Error ? e.message : e);
  }
}
