import { Router } from "express";
import { requireAuth } from "../../middleware/auth";
import { authRateLimit } from "../../middleware/rate-limit";
import {
  addPasswordSchema,
  appleSignInSchema,
  forgotResetSchema,
  forgotVerifySchema,
  googleSignInSchema,
  loginSchema,
  refreshSchema,
  registerSchema,
  socialCompleteSchema,
} from "./auth.schemas";
import * as authService from "./auth.service";
import { readDeviceId } from "./session";
import * as socialService from "./social.service";
import { linkPendingIdentity } from "./social.service";

export const authRouter = Router();

authRouter.use(authRateLimit);

// Current user (fresh premium) — the app calls this after a payment settles.
authRouter.get("/me", requireAuth, async (req, res) => {
  res.json({ user: await authService.getMe(req.auth!.userId) });
});

/**
 * Delete my account. Irreversible, and deliberately requires no body: the
 * caller is already authenticated, and the app asks for confirmation before
 * sending this. Store policy requires this to exist in-app.
 */
authRouter.delete("/me", requireAuth, async (req, res) => {
  await authService.deleteAccount(req.auth!.userId);
  res.status(204).end();
});

authRouter.post("/register", async (req, res) => {
  const input = registerSchema.parse(req.body);
  const result = await authService.register(input, readDeviceId(req));
  res.status(201).json(result);
});

authRouter.post("/login", async (req, res) => {
  const input = loginSchema.parse(req.body);
  const result = await authService.login(input, readDeviceId(req));
  // A Google/Apple sign-in whose number already had this account: the
  // password just proved ownership, so the new provider is linked now.
  if (input.linkToken) {
    const link = await linkPendingIdentity(result.user.id, input.linkToken);
    const user = link === "linked" ? await authService.getMe(result.user.id) : result.user;
    res.json({ ...result, user, link });
    return;
  }
  res.json(result);
});

// Sign in with Google / Apple (2026-12-09). Answers either
// { status: "signed_in", user, accessToken, refreshToken[, link] } or
// { status: "needs_phone", provider, email, signupToken } — see social.service.
authRouter.post("/google", async (req, res) => {
  const input = googleSignInSchema.parse(req.body);
  res.json(await socialService.signInWithGoogle(input, readDeviceId(req)));
});

authRouter.post("/apple", async (req, res) => {
  const input = appleSignInSchema.parse(req.body);
  res.json(await socialService.signInWithApple(input, readDeviceId(req)));
});

// The phone step after a first Google/Apple sign-in. A number that already
// has an account is linked at once when asked from the phone it is tied to
// (answer carries link: "linked"); anywhere else 409 PHONE_TAKEN = sign in to
// it once to link (see /login).
authRouter.post("/social/complete", async (req, res) => {
  const input = socialCompleteSchema.parse(req.body);
  const result = await socialService.completeSocialSignup(input, readDeviceId(req));
  res.status(201).json(result);
});

// «إضافة كلمة مرور» — only for an account that has none (Google/Apple).
authRouter.post("/password", requireAuth, async (req, res) => {
  const input = addPasswordSchema.parse(req.body);
  res.json({ user: await authService.addPassword(req.auth!.userId, input) });
});

// Password reset, two steps. Both sit behind the /auth rate limit, and the
// verify step additionally locks the account for 24h after 3 wrong codes.
authRouter.post("/forgot/verify", async (req, res) => {
  const input = forgotVerifySchema.parse(req.body);
  res.json(await authService.verifyResetCode(input));
});

authRouter.post("/forgot/reset", async (req, res) => {
  const input = forgotResetSchema.parse(req.body);
  await authService.resetPassword(input);
  res.status(204).end();
});

authRouter.post("/refresh", async (req, res) => {
  const { refreshToken } = refreshSchema.parse(req.body);
  const result = await authService.refresh(refreshToken, readDeviceId(req));
  res.json(result);
});

authRouter.post("/logout", async (req, res) => {
  const { refreshToken } = refreshSchema.parse(req.body);
  await authService.logout(refreshToken);
  res.status(204).end();
});
