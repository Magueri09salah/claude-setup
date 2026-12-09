import { z } from "zod";
import { isAcceptableIdentifier, normalizePhone } from "../premium/phone";
import { normalizeUsername } from "./username";

// A NAME, not a handle (owner decision 2026-09-15): candidates register as
// "salah magueri", so SPACES are allowed alongside the old handle style
// "salah@magueri". ARABIC too (owner decision 2026-09-18) — "سعد المغاري" is
// how most candidates write their own name, and until now the form refused it.
//
// Latin letters, Arabic (the main block plus the supplements and the
// presentation forms that pasted text arrives in), digits in either script,
// space and . _ - @ — enough for a real name, and nothing that needs escaping
// anywhere it is displayed.
//
// Nothing beyond three characters is REQUIRED: a name with no digit and no
// punctuation in it is the normal case, not a mistake.
export const USERNAME_SHAPE =
  /^[A-Za-z0-9؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-ﻼ._@ -]+$/;

// Normalized FIRST, then measured and shape-checked. The old order did it the
// other way round, which meant a name pasted from WhatsApp — carrying a
// non-breaking space or an invisible bidi mark — was rejected for a character
// the candidate could not see and could not remove.
//
// Case- AND spacing-insensitive identity, because this doubles as a login
// identifier: "Salah  Magueri" and "salah magueri" are one account.
export const usernameSchema = z
  .string()
  .transform(normalizeUsername)
  .pipe(
    z
      .string()
      .min(3)
      .max(40)
      .regex(
        USERNAME_SHAPE,
        "اسم المستخدم يقبل الحروف والأرقام والمسافة و . _ - @ فقط",
      ),
  );

// People type numbers with spaces, dashes and country codes — accept all of it
// and normalize, then validate the canonical form. A too-strict regex here once
// silently blocked group members whose number WAS on the allowlist.
//
// isAcceptableIdentifier, not isValidMoroccanMobile, and it is the SAME check
// the allowlist runs (see phone.ts): the owner puts WhatsApp account ids like
// "MA.2233788760737664" on the list, and those candidates have to be able to
// register with that id or the grant can never be claimed. Raw max is 32 so a
// prefixed id still fits before normalization strips the letters.
export const phoneSchema = z
  .string()
  .trim()
  .max(32)
  .transform(normalizePhone)
  .refine(isAcceptableIdentifier, "رقم هاتف غير صالح");

// Three digits the candidate CHOOSES at registration and gives back to reset
// their password (owner decision 2026-09-18 — it used to be the last 3 of the
// national ID card, and the screens no longer say so). The column is still
// named cinLast3Hash. Keeping it to three digits is the owner's choice; the
// per-phone reset lockout is what makes it safe, not the length.
export const cinLast3Schema = z
  .string()
  .trim()
  .regex(/^\d{3}$/, "أدخل 3 أرقام لاستعادة كلمة المرور");

export const registerSchema = z.strictObject({
  username: usernameSchema,
  // REQUIRED now: it is both the login identifier and what the owner matches
  // against the free-access allowlist.
  phone: phoneSchema,
  password: z.string().min(8).max(72),
  // Used only to authorise a later password reset.
  cinLast3: cinLast3Schema,
});

export const forgotVerifySchema = z.strictObject({
  phone: phoneSchema,
  cinLast3: cinLast3Schema,
});

export const forgotResetSchema = z.strictObject({
  resetToken: z.string().min(20),
  newPassword: z.string().min(8).max(72),
});

// Candidates sign in with their phone; the admin panel still signs in with its
// email. One field accepting either keeps both working without a second route.
// The signupToken of a Google/Apple sign-in whose phone number already had an
// account (2026-12-09): signing in to that account with what it already has
// links the new provider to it. See social.service linkPendingIdentity.
const linkTokenSchema = z.string().min(20).max(8192);

export const loginSchema = z.strictObject({
  identifier: z.string().trim().min(3).max(80),
  password: z.string().min(1).max(72),
  linkToken: linkTokenSchema.optional(),
});

/* ---------------- Sign in with Google / Apple (2026-12-09) ---------------- */

// Provider ID tokens are JWTs of 1–2 KB; the cap only stops absurd bodies.
const providerTokenSchema = z.string().min(20).max(8192);

export const googleSignInSchema = z.strictObject({
  idToken: providerTokenSchema,
  linkToken: linkTokenSchema.optional(),
});

export const appleSignInSchema = z.strictObject({
  identityToken: providerTokenSchema,
  // Exchanged once for the refresh token that account deletion revokes.
  authorizationCode: z.string().min(10).max(1024).nullish(),
  // The RAW nonce; Apple's token carries its SHA-256 (oidc.ts).
  nonce: z.string().min(16).max(128),
  // Apple gives the name to the app at the very first sign-in only.
  fullName: z.string().trim().max(80).nullish(),
  linkToken: linkTokenSchema.optional(),
});

// The phone step after a first Google/Apple sign-in. Same phone rules as the
// register form — the allowlist only grants what the register screen accepts.
export const socialCompleteSchema = z.strictObject({
  signupToken: providerTokenSchema,
  phone: phoneSchema,
});

// «إضافة كلمة مرور» for a Google/Apple account: same rules as registration.
export const addPasswordSchema = z.strictObject({
  password: z.string().min(8).max(72),
  cinLast3: cinLast3Schema,
});

export const refreshSchema = z.strictObject({
  refreshToken: z.string().min(20),
});
