import crypto from "node:crypto";
import { Prisma, type User } from "@prisma/client";
import jwt from "jsonwebtoken";
import { env } from "../../env";
import { ApiError } from "../../middleware/errors";
import { prisma } from "../../prisma";
import { applyAllowlistOnRegister } from "../premium/allowlist.service";
import { USERNAME_SHAPE } from "./auth.schemas";
import { deviceHash, publicUser, sessionFor, signInVerified } from "./auth.service";
import {
  exchangeAppleCode,
  verifyAppleIdentityToken,
  verifyGoogleIdToken,
  type Provider,
  type ProviderIdentity,
} from "./oidc";
import { normalizeUsername } from "./username";

/**
 * SIGN IN WITH GOOGLE / APPLE (owner decision 2026-12-09).
 *
 * Three ways to create an account: the register form (phone + password),
 * Google + phone, Apple + phone (iPhone only). An account signs in the way it
 * was created; Google and Apple are one tap.
 *
 * 1. The app gets a token from Google/Apple and sends it here. oidc.ts checks
 *    it with the provider's public keys — nothing the phone CLAIMS is trusted.
 * 2. Known provider id → signed in, through the same signInVerified as a
 *    password login, so "first phone wins" applies unchanged.
 * 3. Unknown → no account is created yet. The app gets a short-lived
 *    `signupToken` (the verified identity, signed by us) and must send it back
 *    with a PHONE NUMBER (completeSocialSignup). The phone is mandatory: it is
 *    how the school's المجموعة المجانية opens an account.
 * 4. That phone already has an account, and this request comes from the
 *    phone that account is TIED TO (first phone wins) → the provider is
 *    linked to it automatically and the person is signed in
 *    (linkOnBoundPhone, owner decision 2026-12-12).
 * 5. Anywhere else → 409 PHONE_TAKEN, nothing changes.
 *    The app sends the person to the login screen, keeping the signupToken as
 *    a `linkToken`; signing in to that account with something it ALREADY has
 *    (its password, or a Google/Apple already linked) links the new provider
 *    to it (linkPendingIdentity). NEVER link on the phone number alone: anyone
 *    can type anyone's number, and that would hand them the account — and the
 *    access the school opened for it.
 */

export type LinkResult =
  | "linked" // done: the provider now signs in to this account too
  | "already_linked" // it was this account's already
  | "other_account" // this account already has a DIFFERENT Google/Apple
  | "taken" // that Google/Apple belongs to another app account
  | "expired" // the signupToken is too old or not ours
  | "not_allowed"; // staff accounts sign in with their password only

const SIGNUP_TOKEN_TYPE = "social_signup";
// Long enough to type a number and, if it is taken, to sign in once.
const SIGNUP_TOKEN_TTL = "30m";

interface PendingIdentity extends ProviderIdentity {
  /** Apple only: the refresh token account deletion will revoke. */
  appleRefreshToken: string | null;
}

/*
 * The signupToken is signed with the access-token secret but can never pass
 * for an access token: requireAuth insists on a `role` claim, which this does
 * not have, and nothing here accepts anything without `typ` = social_signup.
 * Readable by the phone that holds it — it carries nothing that phone's owner
 * does not already know.
 */
function signSignupToken(identity: PendingIdentity): string {
  return jwt.sign(
    {
      typ: SIGNUP_TOKEN_TYPE,
      provider: identity.provider,
      psub: identity.sub,
      email: identity.email,
      name: identity.name,
      art: identity.appleRefreshToken,
    },
    env.JWT_ACCESS_SECRET,
    { expiresIn: SIGNUP_TOKEN_TTL },
  );
}

function readSignupToken(token: string): PendingIdentity | null {
  try {
    const p = jwt.verify(token, env.JWT_ACCESS_SECRET);
    if (
      typeof p === "string" ||
      p.typ !== SIGNUP_TOKEN_TYPE ||
      (p.provider !== "google" && p.provider !== "apple") ||
      typeof p.psub !== "string" ||
      !p.psub
    ) {
      return null;
    }
    const str = (v: unknown) => (typeof v === "string" ? v : null);
    return {
      provider: p.provider,
      sub: p.psub,
      email: str(p.email),
      name: str(p.name),
      appleRefreshToken: str(p.art),
    };
  } catch {
    return null;
  }
}

function signupExpired(): ApiError {
  return new ApiError(401, "انتهت مدة الطلب — أعد المحاولة", "SIGNUP_EXPIRED");
}

function findByIdentity(provider: Provider, sub: string): Promise<User | null> {
  return provider === "google"
    ? prisma.user.findUnique({ where: { googleSub: sub } })
    : prisma.user.findUnique({ where: { appleSub: sub } });
}

/** The columns that tie a provider identity to an account. */
function identityData(identity: PendingIdentity) {
  return identity.provider === "google"
    ? { googleSub: identity.sub, googleEmail: identity.email }
    : {
        appleSub: identity.sub,
        appleEmail: identity.email,
        appleRefreshToken: identity.appleRefreshToken,
      };
}

/* ---------------- Sign in ---------------- */

export async function signInWithGoogle(
  input: { idToken: string; linkToken?: string },
  deviceId: string | null,
) {
  const identity = await verifyGoogleIdToken(input.idToken);
  return signInWithIdentity(identity, null, input.linkToken, deviceId);
}

export async function signInWithApple(
  input: {
    identityToken: string;
    authorizationCode?: string | null;
    nonce: string;
    fullName?: string | null;
    linkToken?: string;
  },
  deviceId: string | null,
) {
  const identity = await verifyAppleIdentityToken(input.identityToken, input.nonce);
  if (input.fullName) identity.name = input.fullName;
  return signInWithIdentity(
    identity,
    input.authorizationCode ?? null,
    input.linkToken,
    deviceId,
  );
}

async function signInWithIdentity(
  identity: ProviderIdentity,
  appleCode: string | null,
  linkToken: string | undefined,
  deviceId: string | null,
) {
  const existing = await findByIdentity(identity.provider, identity.sub);

  if (existing) {
    let user = existing;
    // Keep the display email current (Gmail can be renamed) and, for an Apple
    // account created before the server had its key, pick up the refresh token
    // that deletion will need.
    const data: Prisma.UserUpdateInput = {};
    if (identity.provider === "google" && identity.email && identity.email !== user.googleEmail) {
      data.googleEmail = identity.email;
    }
    if (identity.provider === "apple" && !user.appleRefreshToken && appleCode) {
      const refreshToken = await exchangeAppleCode(appleCode);
      if (refreshToken) data.appleRefreshToken = refreshToken;
    }
    if (Object.keys(data).length > 0) {
      user = await prisma.user.update({ where: { id: user.id }, data });
    }

    const session = await signInVerified(user, deviceId);
    const link = linkToken ? await linkPendingIdentity(user.id, linkToken) : undefined;
    return {
      status: "signed_in" as const,
      ...session,
      // Re-read when a link landed, so the app shows the new method at once.
      ...(link === "linked" ? { user: (await sessionUser(user.id)) ?? session.user } : {}),
      ...(link ? { link } : {}),
    };
  }

  // Unknown provider id: no account yet — the phone step comes next. Apple's
  // authorization code dies after 5 minutes, so it is exchanged NOW and the
  // refresh token travels inside the signupToken.
  const appleRefreshToken =
    identity.provider === "apple" && appleCode ? await exchangeAppleCode(appleCode) : null;
  return {
    status: "needs_phone" as const,
    provider: identity.provider,
    email: identity.email,
    signupToken: signSignupToken({ ...identity, appleRefreshToken }),
  };
}

async function sessionUser(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  return user ? publicUser(user) : null;
}

/* ---------------- The phone step ---------------- */

const PHONE_TAKEN = "PHONE_TAKEN";

export async function completeSocialSignup(
  input: { signupToken: string; phone: string },
  deviceId: string | null,
) {
  const pending = readSignupToken(input.signupToken);
  if (!pending) throw signupExpired();

  // Already created — the first request went through but its answer was lost
  // (bad network) and the app retried. Sign in instead of calling the
  // candidate's own number "taken", which would strand them on a login
  // screen with no password to type.
  const existing = await findByIdentity(pending.provider, pending.sub);
  if (existing) return { status: "signed_in" as const, ...(await signInVerified(existing, deviceId)) };

  // Normalized by the zod schema already.
  const phone = input.phone;
  const holder = await prisma.user.findUnique({ where: { phone } });
  if (holder) {
    const linked = await linkOnBoundPhone(holder, pending, deviceId);
    if (!linked) throw phoneTaken();
    return {
      status: "signed_in" as const,
      ...(await signInVerified(linked, deviceId)),
      link: "linked" as const,
    };
  }

  const base = usernameBase(pending);
  let created: User | null = null;
  for (let attempt = 0; attempt < 5 && !created; attempt++) {
    const username = await freeUsername(base);
    try {
      created = await prisma.user.create({
        data: {
          username,
          phone,
          passwordHash: null,
          // Google's profile name / the name Apple sent: lets the owner
          // recognise the student in the panel. Never asked for in the app.
          fullName: pending.name,
          ...identityData(pending),
          // A candidate from the start: one-phone rule + tied to this phone,
          // exactly like the register form.
          sessionKey: crypto.randomUUID(),
          boundDeviceId: deviceId ? deviceHash(deviceId) : null,
        },
      });
    } catch (e) {
      if (!(e instanceof Prisma.PrismaClientKnownRequestError) || e.code !== "P2002") throw e;
      const target = (e.meta as { target?: string[] } | undefined)?.target ?? [];
      if (target.includes("phone")) throw phoneTaken();
      if (target.includes("googleSub") || target.includes("appleSub")) {
        // A parallel request created it a moment ago.
        const raced = await findByIdentity(pending.provider, pending.sub);
        if (raced) return { status: "signed_in" as const, ...(await signInVerified(raced, deviceId)) };
      }
      // Username taken between the check and the insert: next attempt.
    }
  }
  if (!created) throw new ApiError(503, "تعذّر إنشاء الحساب — أعد المحاولة");

  // A number on المجموعة المجانية opens the account now, server-side, the
  // same as the register form.
  const granted = await applyAllowlistOnRegister(created.id, phone);
  const user = granted
    ? ((await prisma.user.findUnique({ where: { id: created.id } })) ?? created)
    : created;
  return { status: "signed_in" as const, ...(await sessionFor(user)) };
}

/*
 * Saying the number is taken does tell the caller that it has an account —
 * but the register form has always said exactly that ("رقم الهاتف مسجَّل من
 * قبل"), so this reveals nothing new.
 */
function phoneTaken(): ApiError {
  return new ApiError(409, "هذا الرقم لديه حساب من قبل", PHONE_TAKEN);
}

/* ---------------- Linking ---------------- */

/**
 * The phone step typed a number that already has an account (owner decision
 * 2026-12-12): link the Google/Apple identity to it AUTOMATICALLY — but only
 * when this request comes from the phone that account is tied to. First
 * phone wins makes that phone the proof of ownership: its id is not
 * something a stranger can know, while the NUMBER is. Linking on the number
 * alone would let anyone attach their Gmail to any student's account, and
 * take over one not tied to a phone yet (the App Review demo accounts).
 *
 * null = not linked; the caller answers PHONE_TAKEN and the app falls back to
 * signing in once with the password (linkPendingIdentity). That covers:
 * another phone (refused by first phone wins anyway), an app with no device
 * id, an account tied to no phone, staff, and an account that already has a
 * DIFFERENT Google/Apple.
 */
async function linkOnBoundPhone(
  holder: User,
  pending: PendingIdentity,
  deviceId: string | null,
): Promise<User | null> {
  if (holder.role !== "USER" || deviceId === null || holder.boundDeviceId === null) {
    return null;
  }
  const hash = deviceHash(deviceId);
  if (holder.boundDeviceId !== hash) return null;
  const current = pending.provider === "google" ? holder.googleSub : holder.appleSub;
  if (current !== null) return null;

  try {
    // Every condition repeated in the WHERE clause, so the database decides:
    // a link or an unbinding racing this one makes it match no row.
    const updated = await prisma.user.updateMany({
      where:
        pending.provider === "google"
          ? { id: holder.id, role: "USER", boundDeviceId: hash, googleSub: null }
          : { id: holder.id, role: "USER", boundDeviceId: hash, appleSub: null },
      data: identityData(pending),
    });
    if (updated.count !== 1) return null;
  } catch (e) {
    // That Google/Apple belongs to another account (a parallel sign-up).
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return null;
    }
    throw e;
  }
  return prisma.user.findUnique({ where: { id: holder.id } });
}

/**
 * Called after the caller PROVED they own `userId` (password, or a provider
 * already linked to it). Never throws: the sign-in itself has succeeded, and a
 * link that cannot be made is reported, not fatal.
 */
export async function linkPendingIdentity(
  userId: string,
  linkToken: string,
): Promise<LinkResult> {
  const pending = readSignupToken(linkToken);
  if (!pending) return "expired";

  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || user.role !== "USER") return "not_allowed";

  const current = pending.provider === "google" ? user.googleSub : user.appleSub;
  if (current === pending.sub) return "already_linked";
  if (current !== null) return "other_account";

  try {
    // Conditional on the column still being empty, so two links racing for
    // one account cannot overwrite each other.
    const updated = await prisma.user.updateMany({
      where:
        pending.provider === "google"
          ? { id: userId, googleSub: null }
          : { id: userId, appleSub: null },
      data: identityData(pending),
    });
    return updated.count === 1 ? "linked" : "other_account";
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return "taken";
    }
    console.error("[auth] linking failed:", e);
    return "expired";
  }
}

/* ---------------- Usernames ---------------- */

const RELAY_DOMAIN = "@privaterelay.appleid.com";
const NOT_ALLOWED = new RegExp(`[^${USERNAME_SHAPE.source.slice(2, -3)}]`, "g");

/**
 * Every account has a username (the panel lists it), but a Google/Apple
 * candidate is never asked for one (owner decision 2026-12-09): it is made
 * from the email's name part — "salah.magueri@gmail.com" → "salah.magueri" —
 * or from the name Apple sent. A hidden Apple email is random letters, so it
 * is skipped in favour of a plain "apple".
 */
function usernameBase(identity: ProviderIdentity): string {
  const local =
    identity.email && !identity.email.endsWith(RELAY_DOMAIN)
      ? identity.email.split("@")[0]
      : null;
  const raw =
    identity.provider === "google"
      ? (local ?? identity.name ?? "google")
      : (identity.name ?? local ?? "apple");
  const cleaned = normalizeUsername(raw).replace(NOT_ALLOWED, "").trim().slice(0, 32).trim();
  return cleaned.length >= 3 ? cleaned : identity.provider;
}

/** `base`, or `base` + a few digits when it is already somebody's. */
async function freeUsername(base: string): Promise<string> {
  for (let i = 0; i < 6; i++) {
    const candidate = i === 0 ? base : `${base}${crypto.randomInt(10, 10_000)}`;
    const taken = await prisma.user.findUnique({
      where: { username: candidate },
      select: { id: true },
    });
    if (!taken) return candidate;
  }
  return `${base}${crypto.randomInt(100_000, 1_000_000)}`;
}
