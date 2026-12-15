import { Router } from "express";
import { z } from "zod";
import { requireAdmin } from "../../middleware/auth";
import { ApiError } from "../../middleware/errors";
import { deleteAccount } from "../auth/auth.service";
import { prisma } from "../../prisma";
import { setUserPremium } from "../payments/payments.service";
import { extendPremium, PREMIUM_MONTHS, renewalRefusal } from "../premium/duration";

// The المستخدمون page: every registered account with its access status, plus
// the manual premium toggle. Split out of payments-admin because an ASSISTANT
// may use these two routes and none of the payment ones.
export const usersAdminRouter = Router();

const usersQuery = z.strictObject({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(500).default(100),
  search: z.string().trim().max(200).optional(),
  status: z.enum(["all", "paid", "expired", "pending", "free"]).default("all"),
});

// Users page: every registered user with an effective payment status + method.
usersAdminRouter.get("/users", async (req, res) => {
  const q = usersQuery.parse(req.query);
  // The reset digits go to the OWNER only. Phone + digits is a complete
  // password reset for any candidate, and an assistant already sees the phone
  // on this very page — sending both would hand them every account. This is
  // the one field on the page that is role-dependent, which is why it is
  // decided here on the server and not by hiding a column in the SPA.
  const showResetDigits = req.auth?.role === "ADMIN";
  const where = q.search
    ? {
        OR: [
          { username: { contains: q.search, mode: "insensitive" as const } },
          { fullName: { contains: q.search, mode: "insensitive" as const } },
          { email: { contains: q.search, mode: "insensitive" as const } },
          { phone: { contains: q.search } },
          // The Gmail / Apple email of a Google- or Apple-created account.
          { googleEmail: { contains: q.search, mode: "insensitive" as const } },
          { appleEmail: { contains: q.search, mode: "insensitive" as const } },
        ],
      }
    : {};

  const users = await prisma.user.findMany({
    where,
    // The id tie-break keeps the order IDENTICAL between two requests: the
    // panel pages through this list 100 rows at a time (owner request
    // 2026-11-24), and accounts sharing a createdAt (the username backfill,
    // bulk imports) could otherwise swap places between page 1 and page 2 —
    // one person shown twice, another never.
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    include: {
      payments: { orderBy: { createdAt: "desc" } },
      _count: { select: { devices: true } },
    },
  });

  const now = new Date();
  const rows = users.map((u) => {
    const premiumActive =
      u.isPremium && (u.premiumUntil === null || u.premiumUntil > now);
    const lastPaid = u.payments.find((p) => p.status === "PAID");
    const pending = u.payments.find((p) => p.status === "PENDING");
    // Expired = had access, term ran out. Kept distinct from "free" because
    // these are exactly the people the owner renews after a WhatsApp message.
    const expired =
      !premiumActive && u.isPremium && u.premiumUntil !== null && u.premiumUntil <= now;
    const status: "paid" | "expired" | "pending" | "free" = premiumActive
      ? "paid"
      : expired
        ? "expired"
        : pending
          ? "pending"
          : "free";
    const method = (lastPaid ?? pending)?.method ?? null;
    return {
      id: u.id,
      username: u.username,
      email: u.email,
      fullName: u.fullName,
      phone: u.phone,
      role: u.role,
      isPremium: premiumActive,
      premiumUntil: u.premiumUntil,
      createdAt: u.createdAt,
      deviceCount: u._count.devices,
      status,
      method,
      lastPaidAt: lastPaid?.paidAt ?? null,
      // null for an assistant, and also null for every account registered
      // before the column existed — a bcrypt hash cannot be read back, so
      // there is nothing to show and the page says so.
      resetDigits: showResetDigits ? u.resetDigits : null,
      // How the account signs in (2026-12-09) — so a "I can't log in" call
      // can be answered: a Google account has no password to forget.
      hasPassword: u.passwordHash !== null,
      googleLinked: u.googleSub !== null,
      googleEmail: u.googleEmail,
      appleLinked: u.appleSub !== null,
      appleEmail: u.appleEmail,
    };
  });

  // The counter cards, over EVERY account matching the search — not the page
  // on screen, and not the status tab (picking «منتهي» must not zero the
  // «مشترك» card). Counted here because the panel only ever holds one page.
  const counts = { paid: 0, expired: 0, pending: 0, free: 0 };
  for (const r of rows) counts[r.status] += 1;

  const filtered =
    q.status === "all" ? rows : rows.filter((r) => r.status === q.status);
  const total = filtered.length;
  const start = (q.page - 1) * q.pageSize;
  res.json({
    users: filtered.slice(start, start + q.pageSize),
    total,
    page: q.page,
    pageSize: q.pageSize,
    counts,
  });
});

const deleteBody = z.strictObject({
  ids: z.array(z.uuid()).min(1).max(200),
});

/**
 * Bulk delete — the trash button on المستخدمون (owner request 2026-09-23).
 *
 * OWNER ONLY. Everything else in this router is deliberately assistant-visible,
 * so this one route carries `requireAdmin` itself rather than moving below the
 * line in admin.router — an assistant reads the list, they do not erase people
 * from it.
 *
 * STAFF ACCOUNTS ARE REFUSED, including the caller's own: deleting the last
 * ADMIN would lock the panel with no way back in, and that must not be one
 * mis-click away. The whole request is rejected rather than partly applied, so
 * a selection that caught a staff row is re-checked by a human instead of
 * silently doing something other than what the checkboxes said.
 *
 * Each row is audited BEFORE it goes, with the name and phone inlined — once
 * the user is gone, `targetId` alone identifies nobody.
 */
usersAdminRouter.post("/users/delete", requireAdmin, async (req, res) => {
  const { ids } = deleteBody.parse(req.body);
  const unique = [...new Set(ids)];

  const users = await prisma.user.findMany({
    where: { id: { in: unique } },
    select: { id: true, role: true, username: true, phone: true },
  });
  if (users.length !== unique.length) {
    throw new ApiError(404, "بعض الحسابات غير موجودة");
  }
  const staff = users.filter((u) => u.role !== "USER");
  if (staff.length > 0) {
    throw new ApiError(403, "لا يمكن حذف حساب إداري");
  }

  for (const user of users) {
    await prisma.auditLog.create({
      data: {
        adminId: req.auth!.userId,
        action: "delete_user",
        targetType: "user",
        targetId: user.id,
        detail: `${user.username ?? "—"} / ${user.phone ?? "—"}`,
      },
    });
    // Same cascade as the in-app "delete my account", so an admin deletion can
    // never leave orphans the self-service path cleans up.
    await deleteAccount(user.id);
  }

  res.json({ deleted: users.length });
});

const premiumBody = z.strictObject({ isPremium: z.boolean() });

// Direct premium toggle (audited) — support tool for edge cases.
usersAdminRouter.post("/users/:id/premium", async (req, res) => {
  const id = z.uuid().parse(req.params.id);
  const { isPremium } = premiumBody.parse(req.body);
  const user = await prisma.user.findUnique({ where: { id } });
  if (!user) throw new ApiError(404, "User not found");
  // «منح» is only offered to an account without access, but a page left open
  // from before could still send it to one renewed since (2026-12-14).
  if (isPremium) {
    const refusal = renewalRefusal(user);
    if (refusal) throw new ApiError(409, refusal);
  }
  await setUserPremium(id, isPremium, req.auth!.userId);
  res.json({ id, isPremium });
});

const renewBody = z.strictObject({}).optional();

/**
 * "تجديد" — give this account another PREMIUM_MONTHS. This is the after-expiry
 * path the owner uses: find the candidate by phone or name, press renew.
 * Audited like every other grant. Only with no access, an ended term or the
 * last RENEW_WINDOW_DAYS left (owner decision 2026-12-14, renewalRefusal).
 */
usersAdminRouter.post("/users/:id/renew", async (req, res) => {
  const id = z.uuid().parse(req.params.id);
  renewBody.parse(req.body ?? undefined);
  const user = await prisma.user.findUnique({ where: { id } });
  if (!user) throw new ApiError(404, "User not found");
  const refusal = renewalRefusal(user);
  if (refusal) throw new ApiError(409, refusal);

  const premiumUntil = extendPremium(user.premiumUntil);
  await prisma.user.update({
    where: { id },
    data: { isPremium: true, premiumUntil },
  });
  await prisma.auditLog.create({
    data: {
      adminId: req.auth!.userId,
      action: "renew_premium",
      targetType: "user",
      targetId: id,
      detail: `+${PREMIUM_MONTHS} months, until ${premiumUntil.toISOString().slice(0, 10)}`,
    },
  });
  res.json({ id, isPremium: true, premiumUntil });
});
