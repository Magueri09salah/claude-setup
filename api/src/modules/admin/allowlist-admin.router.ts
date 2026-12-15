import { Router } from "express";
import { z } from "zod";
import { ApiError } from "../../middleware/errors";
import { prisma } from "../../prisma";
import { applyAllowlistToExistingUser } from "../premium/allowlist.service";
import { extendPremium, PREMIUM_MONTHS, renewalRefusal } from "../premium/duration";
import {
  isAcceptableIdentifier,
  normalizePhone,
  phoneVariants,
  splitPhoneList,
} from "../premium/phone";

// Phone allowlist: members of a partner group get premium without paying.
// Mounted under the ADMIN role guard.
export const allowlistRouter = Router();

const addSchema = z.strictObject({
  // One per line / comma — the admin pastes a list from WhatsApp. Spaces may
  // be formatting inside a number ("+212 637-828163"): see splitPhoneList.
  // NO cap on how many numbers (owner request 2026-12-04: paste the whole
  // list at once; it used to stop at 500). This size bound only sits just
  // under express.json's 1 MB body limit (index.ts) — some 60,000 numbers.
  phones: z.string().min(1).max(1_000_000),
  note: z.string().trim().max(200).optional(),
});

const idParam = z.uuid();

allowlistRouter.get("/allowlist", async (_req, res) => {
  const entries = await prisma.premiumPhone.findMany({
    orderBy: { createdAt: "desc" },
  });
  // Show who claimed each number so the admin can see the group filling up.
  const userIds = entries.flatMap((e) => (e.claimedBy ? [e.claimedBy] : []));
  const users =
    userIds.length > 0
      ? await prisma.user.findMany({
          where: { id: { in: userIds } },
          select: {
            id: true,
            username: true,
            email: true,
            fullName: true,
            // So the page can show "ينتهي في …" and offer a renewal.
            isPremium: true,
            premiumUntil: true,
          },
        })
      : [];
  const byId = new Map(users.map((u) => [u.id, u]));
  res.json({
    entries: entries.map((e) => ({
      ...e,
      claimedUser: e.claimedBy ? (byId.get(e.claimedBy) ?? null) : null,
    })),
  });
});

allowlistRouter.post("/allowlist", async (req, res) => {
  const input = addSchema.parse(req.body);
  const adminId = req.auth!.userId;
  const note = input.note?.length ? input.note : null;

  // Not a plain split on spaces: "+212 637-828163" is ONE number. See
  // splitPhoneList.
  const raw = splitPhoneList(input.phones);
  if (raw.length === 0) throw new ApiError(400, "No phone numbers provided");
  // One number at a time, a few ms each: a list of thousands takes seconds,
  // well inside nginx's 600s proxy timeout. If the page is closed mid-way,
  // what was added stays added, and pasting again only reports duplicates.

  const added: string[] = [];
  const invalid: string[] = [];
  const duplicate: string[] = [];
  // Users unlocked right away because they had already registered.
  const grantedNow: string[] = [];

  for (const item of raw) {
    const phone = normalizePhone(item);
    // Not "is this a Moroccan mobile" — WhatsApp account ids go on the list
    // too (owner decision 2026-09-29). See isAcceptableIdentifier.
    if (!isAcceptableIdentifier(phone)) {
      invalid.push(item);
      continue;
    }
    const exists = await prisma.premiumPhone.findUnique({ where: { phone } });
    if (exists) {
      duplicate.push(phone);
      continue;
    }
    await prisma.premiumPhone.create({
      data: { phone, note, addedById: adminId },
    });
    added.push(phone);
    // Someone may already have an account with this number.
    const userId = await applyAllowlistToExistingUser(phone, adminId, note);
    if (userId) grantedNow.push(phone);
  }

  res.status(201).json({ added, invalid, duplicate, grantedNow });
});

allowlistRouter.delete("/allowlist/:id", async (req, res) => {
  const id = idParam.parse(req.params.id);
  const entry = await prisma.premiumPhone.findUnique({ where: { id } });
  if (!entry) throw new ApiError(404, "Number not found");
  await prisma.premiumPhone.delete({ where: { id } });
  // Deliberately does NOT revoke premium already granted: taking access away
  // silently would look like a bug to the candidate. Revoking is a separate,
  // explicit action on the Users page.
  res.status(204).end();
});

/** Does this number already have premium access? Used by the admin UI hint. */
allowlistRouter.get("/allowlist/lookup", async (req, res) => {
  const phone = normalizePhone(String(req.query.phone ?? ""));
  if (!isAcceptableIdentifier(phone)) {
    throw new ApiError(400, "Invalid phone number");
  }
  const [entry, user] = await Promise.all([
    prisma.premiumPhone.findUnique({ where: { phone } }),
    prisma.user.findFirst({
      where: { phone: { in: phoneVariants(phone) } },
      select: { id: true, email: true, isPremium: true },
    }),
  ]);
  res.json({ phone, onList: !!entry, user });
});

/**
 * Another PREMIUM_MONTHS for whoever claimed this number.
 *
 * The owner's habit is to work from this page, but a number that is already on
 * the list cannot be added again — so renewal needs its own action. Same rules
 * as the users page: still-running terms are extended, expired ones restart,
 * and a term with more than RENEW_WINDOW_DAYS left is refused (2026-12-14).
 */
allowlistRouter.post("/allowlist/:id/renew", async (req, res) => {
  const id = idParam.parse(req.params.id);
  const entry = await prisma.premiumPhone.findUnique({ where: { id } });
  if (!entry) throw new ApiError(404, "Number not found");
  if (!entry.claimedBy) {
    throw new ApiError(
      400,
      "لم يُسجّل أي حساب بهذا الرقم بعد — سيُفتح تلقائياً عند التسجيل",
    );
  }

  const user = await prisma.user.findUnique({ where: { id: entry.claimedBy } });
  if (!user) throw new ApiError(404, "Claimed account no longer exists");
  const refusal = renewalRefusal(user);
  if (refusal) throw new ApiError(409, refusal);

  const premiumUntil = extendPremium(user.premiumUntil);
  await prisma.user.update({
    where: { id: user.id },
    data: { isPremium: true, premiumUntil },
  });
  await prisma.auditLog.create({
    data: {
      adminId: req.auth!.userId,
      action: "renew_premium",
      targetType: "user",
      targetId: user.id,
      detail: `allowlist ${entry.phone} — +${PREMIUM_MONTHS} months, until ${premiumUntil.toISOString().slice(0, 10)}`,
    },
  });
  res.json({ id: user.id, premiumUntil });
});
