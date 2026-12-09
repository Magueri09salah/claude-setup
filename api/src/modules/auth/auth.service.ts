import crypto from "node:crypto";
import { Prisma, type User } from "@prisma/client";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { env } from "../../env";
import { ApiError } from "../../middleware/errors";
import { prisma } from "../../prisma";
import { applyAllowlistOnRegister } from "../premium/allowlist.service";
import { normalizePhone } from "../premium/phone";
import { revokeAppleToken } from "./oidc";
import {
  deviceBoundError,
  isSessionReplaced,
  sessionReplacedError,
  tokenSessionKey,
} from "./session";
import { normalizeUsername } from "./username";

const BCRYPT_COST = 12;
const ACCESS_TTL = "15m";
const REFRESH_DAYS = 30;

// Compared against when the email is unknown, so login timing doesn't reveal
// whether an account exists.
const DUMMY_HASH = bcrypt.hashSync("timing-equalizer-placeholder", BCRYPT_COST);

const sha256 = (value: string) =>
  crypto.createHash("sha256").update(value).digest("hex");

export function publicUser(user: User) {
  return {
    id: user.id,
    username: user.username,
    email: user.email,
    fullName: user.fullName,
    phone: user.phone,
    role: user.role,
    // Effective premium: active flag AND unexpired (premiumUntil null = lifetime).
    isPremium:
      user.isPremium &&
      (user.premiumUntil === null || user.premiumUntil > new Date()),
    // The app shows the candidate when their three months run out, so the
    // lock never arrives as a surprise.
    premiumUntil: user.premiumUntil,
    // How this account can sign in (2026-12-09). Settings lists them and
    // offers «إضافة كلمة مرور» to a Google/Apple account that has none.
    hasPassword: user.passwordHash !== null,
    googleLinked: user.googleSub !== null,
    googleEmail: user.googleEmail,
    appleLinked: user.appleSub !== null,
  };
}

/** sha256 of the phone id — what `boundDeviceId` stores (first phone wins). */
export function deviceHash(deviceId: string): string {
  return sha256(deviceId);
}

/** Tokens + the public user, for an account that just proved who it is. */
export async function sessionFor(user: User) {
  return {
    user: publicUser(user),
    accessToken: signAccessToken(user),
    refreshToken: await issueRefreshToken(user),
  };
}

export async function getMe(userId: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) throw new ApiError(401, "Unknown user");
  return publicUser(user);
}

type TokenUser = Pick<User, "id" | "role" | "sessionKey">;

// Both tokens carry the candidate's session key as `sk` (see session.ts).
function signAccessToken(user: TokenUser): string {
  const sk = tokenSessionKey(user);
  return jwt.sign(sk ? { role: user.role, sk } : { role: user.role }, env.JWT_ACCESS_SECRET, {
    subject: user.id,
    expiresIn: ACCESS_TTL,
  });
}

async function issueRefreshToken(user: TokenUser): Promise<string> {
  const sk = tokenSessionKey(user);
  const jti = crypto.randomUUID();
  const token = jwt.sign(sk ? { jti, sk } : { jti }, env.JWT_REFRESH_SECRET, {
    subject: user.id,
    expiresIn: `${REFRESH_DAYS}d`,
  });
  await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + REFRESH_DAYS * 24 * 60 * 60 * 1000),
    },
  });
  return token;
}

/**
 * Make this login the account's ONLY session (candidates, see session.ts).
 * The new key on its own already locks every other phone out. Revoking their
 * refresh tokens and dropping their push registrations is what logging out on
 * those phones would have done, so a signed-out phone also stops receiving the
 * account's notifications. The phone logging in re-registers its push token
 * right after this returns.
 */
async function startCandidateSession(userId: string): Promise<User> {
  const [user] = await prisma.$transaction([
    prisma.user.update({
      where: { id: userId },
      data: { sessionKey: crypto.randomUUID() },
    }),
    prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    }),
    prisma.device.deleteMany({ where: { userId } }),
  ]);
  return user;
}

/**
 * First phone wins (session.ts): let this phone in only if the account is not
 * tied yet — in which case it is tied to this phone now — or is already tied to
 * this phone. Staff are exempt. Call it only AFTER the password has been
 * checked: refusing earlier would tell anyone which numbers have an account.
 */
async function claimDevice(
  user: Pick<User, "id" | "role" | "boundDeviceId">,
  deviceId: string | null,
  status: 401 | 403,
): Promise<void> {
  if (user.role !== "USER") return;
  if (deviceId === null) {
    // An app from before the rule: cannot show which phone it is.
    if (user.boundDeviceId !== null) throw deviceBoundError(status);
    return;
  }
  const hash = sha256(deviceId);
  if (user.boundDeviceId === hash) return;
  if (user.boundDeviceId !== null) throw deviceBoundError(status);
  // The guard sits in the WHERE clause so the database decides: two phones
  // signing in at the same moment cannot both be the first.
  const claimed = await prisma.user.updateMany({
    where: { id: user.id, boundDeviceId: null },
    data: { boundDeviceId: hash },
  });
  if (claimed.count === 0) {
    // Someone else got there first — unless it was this same phone (double tap).
    const current = await prisma.user.findUnique({
      where: { id: user.id },
      select: { boundDeviceId: true },
    });
    if (current?.boundDeviceId !== hash) throw deviceBoundError(status);
  }
}

export async function register(
  input: {
    username: string;
    phone: string;
    password: string;
    cinLast3: string;
  },
  deviceId: string | null = null,
) {
  const passwordHash = await bcrypt.hash(input.password, BCRYPT_COST);
  // The hash stays the ONLY thing verifyResetCode ever compares against.
  const cinLast3Hash = await bcrypt.hash(input.cinLast3, BCRYPT_COST);
  // Both already normalized by the zod schema; normalize again so a direct
  // service call can't slip past it.
  const username = normalizeUsername(input.username);
  const phone = normalizePhone(input.phone);
  try {
    const created = await prisma.user.create({
      // resetDigits is the same value in the clear, kept so the owner can read
      // it back to a candidate who forgot it (owner decision 2026-09-18). It is
      // never compared against and never leaves the ADMIN users page.
      data: {
        username,
        phone,
        passwordHash,
        cinLast3Hash,
        resetDigits: input.cinLast3,
        // A new account is a candidate, so it starts under the one-phone rule.
        sessionKey: crypto.randomUUID(),
        // ...and is tied to the phone it was created on (first phone wins).
        boundDeviceId: deviceId ? sha256(deviceId) : null,
      },
    });

    // Group members (a partner school's list) are premium from the first
    // launch — decided here on the server, never claimed by the client.
    const granted = await applyAllowlistOnRegister(created.id, phone);
    const user = granted
      ? ((await prisma.user.findUnique({ where: { id: created.id } })) ?? created)
      : created;

    return sessionFor(user);
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      // Say WHICH one is taken: "already registered" on a combined message
      // leaves the candidate guessing which field to change.
      const target = (e.meta as { target?: string[] } | undefined)?.target ?? [];
      if (target.includes("phone")) {
        throw new ApiError(409, "رقم الهاتف مسجَّل من قبل");
      }
      throw new ApiError(409, "اسم المستخدم مستعمل من قبل");
    }
    throw e;
  }
}

/**
 * Candidates log in with their phone, the admin panel with its email, and a
 * username works too. One lookup covers all three: the identifier is matched
 * against the phone (normalized) OR the username OR the email, all of which are
 * unique, so it can never resolve to more than one account.
 */
export async function login(
  input: { identifier: string; password: string },
  deviceId: string | null = null,
) {
  const raw = input.identifier.trim();
  const lowered = raw.toLowerCase();
  // Usernames can hold spaces and are STORED space-collapsed, so the
  // identifier has to be collapsed the same way — otherwise a candidate who
  // double-taps the space bar cannot log into their own account.
  const handle = normalizeUsername(raw);
  const phone = normalizePhone(raw);
  const user = await prisma.user.findFirst({
    where: {
      OR: [
        ...(phone ? [{ phone }] : []),
        { username: handle },
        { email: lowered },
      ],
    },
  });
  // Always compare against something so a missing account and a wrong password
  // take the same time (no user enumeration through timing). A Google/Apple
  // account with no password pays the same cost and gets the same answer —
  // saying "this one uses Google" would tell strangers which numbers do.
  const passwordOk = await bcrypt.compare(
    input.password,
    user?.passwordHash ?? DUMMY_HASH,
  );
  if (!user || user.passwordHash === null || !passwordOk) {
    throw new ApiError(401, "رقم الهاتف أو كلمة المرور غير صحيحة");
  }
  return signInVerified(user, deviceId);
}

/**
 * The account is proven (password, or a Google/Apple token): apply the phone
 * rules and open the session. Shared by every way in, so none of them can
 * skip "first phone wins".
 */
export async function signInVerified(user: User, deviceId: string | null) {
  // Another phone already holds this account: refused, and that phone is left
  // alone. 403, not 401, so the app shows this message instead of "wrong
  // password" — 1.0.0/1.0.1 included, which print any non-401 error as sent.
  await claimDevice(user, deviceId, 403);
  // A candidate logging in here signs out whichever phone held the account.
  // With the line above that can only be this same phone (an old session of
  // it), or the account was never tied.
  const sessionUser = user.role === "USER" ? await startCandidateSession(user.id) : user;
  return sessionFor(sessionUser);
}

/**
 * «إضافة كلمة مرور» (2026-12-09): a Google/Apple account may add a password,
 * so it can also sign in with phone + password — e.g. an Apple account moving
 * to an Android phone, which has no Apple button. Only when it has NONE: this
 * is not a password change (that would need the current one). The 3 digits
 * come with it, exactly as at registration, so «نسيت كلمة المرور» works too.
 */
export async function addPassword(
  userId: string,
  input: { password: string; cinLast3: string },
) {
  const passwordHash = await bcrypt.hash(input.password, BCRYPT_COST);
  const cinLast3Hash = await bcrypt.hash(input.cinLast3, BCRYPT_COST);
  // The guard sits in the WHERE clause, so two requests cannot both "add".
  const updated = await prisma.user.updateMany({
    where: { id: userId, passwordHash: null },
    data: { passwordHash, cinLast3Hash, resetDigits: input.cinLast3 },
  });
  if (updated.count === 0) throw new ApiError(409, "لحسابك كلمة مرور من قبل");
  return getMe(userId);
}

export async function refresh(token: string, deviceId: string | null = null) {
  let subject: string;
  let tokenKey: unknown;
  try {
    const payload = jwt.verify(token, env.JWT_REFRESH_SECRET);
    if (typeof payload === "string" || typeof payload.sub !== "string") {
      throw new Error("malformed payload");
    }
    subject = payload.sub;
    tokenKey = payload.sk;
  } catch {
    throw new ApiError(401, "Invalid refresh token");
  }

  const row = await prisma.refreshToken.findUnique({
    where: { tokenHash: sha256(token) },
  });
  if (!row || row.userId !== subject) {
    throw new ApiError(401, "Invalid refresh token");
  }

  const user = await prisma.user.findUnique({ where: { id: row.userId } });
  if (!user) throw new ApiError(401, "Invalid refresh token");

  // Signed out by a newer login on another phone. Checked BEFORE the reuse
  // detection below: that login revoked this token, and treating it as theft
  // would revoke the NEW phone's session too, leaving the two phones to sign
  // each other out forever.
  if (isSessionReplaced(user, tokenKey)) throw sessionReplacedError();

  if (row.revokedAt) {
    // Reuse of a ROTATED token = possible theft: revoke every active session.
    // Only a rotated token has a successor. One revoked any other way (logout,
    // password reset, a newer login) is not a theft signal, and must not take
    // the account's live session down with it.
    if (row.replacedBy) {
      await prisma.refreshToken.updateMany({
        where: { userId: row.userId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
    }
    throw new ApiError(401, "Invalid refresh token");
  }
  if (row.expiresAt <= new Date()) {
    throw new ApiError(401, "Invalid refresh token");
  }

  // Ties a not-yet-tied account to the phone that is signed in when the new
  // app arrives — without this, a friend logging in first would take the
  // account from a student who never needs to log in again. A session on any
  // other phone ends here (401).
  await claimDevice(user, deviceId, 401);

  const newToken = await issueRefreshToken(user);
  await prisma.refreshToken.update({
    where: { id: row.id },
    data: { revokedAt: new Date(), replacedBy: sha256(newToken) },
  });
  return { accessToken: signAccessToken(user), refreshToken: newToken };
}

export async function logout(token: string): Promise<void> {
  await prisma.refreshToken.updateMany({
    where: { tokenHash: sha256(token), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}


/* ---------------- Password reset (phone + last 3 CIN digits) ---------------- */

// A 3-digit secret is 1000 combinations, so the lockout — not the secret — is
// the real protection: 3 wrong tries and that PHONE cannot be reset for 24h.
const MAX_RESET_ATTEMPTS = 3;
const RESET_LOCK_HOURS = 24;
// Long enough to type a new password, short enough to be useless if leaked.
const RESET_TOKEN_TTL = "10m";
const RESET_TOKEN_TYPE = "pwreset";

// One message for every failure. Anything that varies — a remaining-attempts
// count, a different status — tells an attacker whether the number exists.
const RESET_GENERIC = "المعطيات غير صحيحة أو تم تجاوز عدد المحاولات";

/**
 * Consume one attempt for this phone, atomically, BEFORE checking the code.
 *
 * Ordering matters: bcrypt.compare takes ~250ms at cost 12, and the previous
 * version read the counter, compared, then wrote it back — so requests fired in
 * parallel all read the same value and each got a free guess. Incrementing
 * first, in a single conditional statement, makes the 3-per-24h limit hold
 * under concurrency.
 *
 * Keyed by phone, not by user, so an unknown number is throttled and answered
 * identically to a registered one.
 */
async function consumeResetAttempt(phone: string, now: Date): Promise<boolean> {
  // Upsert without incrementing, so the row exists for the conditional update.
  await prisma.passwordResetAttempt.upsert({
    where: { phone },
    update: {},
    create: { phone },
  });

  // Clear an expired lockout first; from the caller's side this is one budget.
  await prisma.passwordResetAttempt.updateMany({
    where: { phone, lockedUntil: { lte: now } },
    data: { attempts: 0, lockedUntil: null },
  });

  // The guard lives in the WHERE clause: the database decides who gets the
  // attempt, so two concurrent callers cannot both pass on the same budget.
  const claimed = await prisma.passwordResetAttempt.updateMany({
    where: {
      phone,
      attempts: { lt: MAX_RESET_ATTEMPTS },
      OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }],
    },
    data: { attempts: { increment: 1 } },
  });
  if (claimed.count === 0) return false;

  // That may have been the last one — start the lockout now.
  await prisma.passwordResetAttempt.updateMany({
    where: { phone, attempts: { gte: MAX_RESET_ATTEMPTS } },
    data: {
      lockedUntil: new Date(now.getTime() + RESET_LOCK_HOURS * 60 * 60 * 1000),
    },
  });
  return true;
}

/**
 * Step 1: prove ownership with the phone + the CIN digits. Returns a short
 * lived, single-use token that step 2 exchanges for an actual password change.
 */
export async function verifyResetCode(input: {
  phone: string;
  cinLast3: string;
}): Promise<{ resetToken: string }> {
  const phone = normalizePhone(input.phone);
  const now = new Date();

  if (!(await consumeResetAttempt(phone, now))) {
    throw new ApiError(400, RESET_GENERIC);
  }

  const user = await prisma.user.findFirst({ where: { phone } });
  // Unknown phone: same message, and still pay the bcrypt cost so the reply
  // time does not reveal that the account is missing.
  const ok = await bcrypt.compare(
    input.cinLast3,
    user?.cinLast3Hash ?? DUMMY_HASH,
  );
  if (!user?.cinLast3Hash || !ok) {
    throw new ApiError(400, RESET_GENERIC);
  }

  // Correct: hand the budget back and mint a token tied to a fresh nonce.
  const nonce = crypto.randomUUID();
  await prisma.$transaction([
    prisma.passwordResetAttempt.updateMany({
      where: { phone },
      data: { attempts: 0, lockedUntil: null },
    }),
    prisma.user.update({
      where: { id: user.id },
      data: { pwResetNonce: nonce },
    }),
  ]);

  const resetToken = jwt.sign(
    { typ: RESET_TOKEN_TYPE, nonce },
    env.JWT_ACCESS_SECRET,
    { subject: user.id, expiresIn: RESET_TOKEN_TTL },
  );
  return { resetToken };
}

/** Step 2: set the new password and end every existing session. */
export async function resetPassword(input: {
  resetToken: string;
  newPassword: string;
}): Promise<void> {
  let userId: string;
  let nonce: string;
  try {
    const payload = jwt.verify(input.resetToken, env.JWT_ACCESS_SECRET);
    if (
      typeof payload === "string" ||
      typeof payload.sub !== "string" ||
      typeof payload.nonce !== "string" ||
      // Without this an ordinary access token would also change the password.
      payload.typ !== RESET_TOKEN_TYPE
    ) {
      throw new Error("bad token");
    }
    userId = payload.sub;
    nonce = payload.nonce;
  } catch {
    throw new ApiError(401, "انتهت صلاحية الطلب — أعد المحاولة");
  }

  const passwordHash = await bcrypt.hash(input.newPassword, BCRYPT_COST);

  // Clearing the nonce in the same conditional update makes the token
  // single-use: a replay finds no matching row and changes nothing.
  const consumed = await prisma.user.updateMany({
    where: { id: userId, pwResetNonce: nonce },
    data: { passwordHash, pwResetNonce: null },
  });
  if (consumed.count === 0) {
    throw new ApiError(401, "انتهت صلاحية الطلب — أعد المحاولة");
  }

  // A password change must not leave old sessions alive.
  await prisma.refreshToken.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

/**
 * Permanently delete a candidate's account and all of their data.
 *
 * Required by the app stores: any app that lets people create an account must
 * let them delete it from inside the app.
 *
 * Children are removed explicitly rather than by cascade — every relation here
 * is required, so Prisma's default RESTRICT would refuse the delete and the
 * candidate would see a generic 500. The allowlist entry is un-claimed rather
 * than deleted: the number stays on the school's list so the same person can
 * register again and be granted access, which is what the owner expects.
 */
export async function deleteAccount(userId: string): Promise<void> {
  const apple = await prisma.user.findUnique({
    where: { id: userId },
    select: { appleRefreshToken: true },
  });
  await prisma.$transaction([
    prisma.attempt.deleteMany({ where: { userId } }),
    prisma.device.deleteMany({ where: { userId } }),
    prisma.refreshToken.deleteMany({ where: { userId } }),
    prisma.courseRequest.deleteMany({ where: { userId } }),
    prisma.groupRequest.deleteMany({ where: { userId } }),
    prisma.payment.deleteMany({ where: { userId } }),
    prisma.premiumPhone.updateMany({
      where: { claimedBy: userId },
      data: { claimedBy: null, claimedAt: null },
    }),
    prisma.user.delete({ where: { id: userId } }),
  ]);
  // Sign in with Apple accounts: Apple requires the link to be cut as well.
  // After the delete, never before — a failed call to Apple must not leave
  // the account alive. Best-effort, never throws (oidc.ts).
  if (apple?.appleRefreshToken) await revokeAppleToken(apple.appleRefreshToken);
}
