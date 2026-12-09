import { deleteAccount } from "../src/modules/auth/auth.service";
import { normalizePhone } from "../src/modules/premium/phone";
import { prisma } from "../src/prisma";

/**
 * RELEASE-DAY ACCOUNT WIPE (owner decision 2026-12-09). Run ONCE, on the day
 * the version with Google/Apple sign-in goes live, AFTER a full database
 * backup — it cannot be undone.
 *
 * Deletes every CANDIDATE account except the ones named with --keep (the App
 * Store reviewer accounts). Staff accounts (ADMIN, ASSISTANT) are ALWAYS kept:
 * deleting the last ADMIN would lock everyone out of the panel.
 *
 * Students the school opened do not lose their access:
 *  - access TODAY and their number already on المجموعة المجانية → the row
 *    stays (deleteAccount only un-claims it), so registering again with the
 *    same number opens the new account by itself;
 *  - access TODAY but not on the list (opened with the switch, «تجديد», or an
 *    accepted iPhone group request) → the number is ADDED to the list first;
 *  - access ENDED, or switched off → the row they claimed is REMOVED, or
 *    registering again would open three months nobody granted.
 * Registering again starts a NEW three-month term from that day.
 *
 * From /api on the server — the numbers to keep are ARGUMENTS, never written
 * in this file, because the repository is public:
 *   npx tsx prisma/wipe-accounts.ts --keep <phone1>,<phone2>           # dry run
 *   npx tsx prisma/wipe-accounts.ts --keep <phone1>,<phone2> --apply   # does it
 * The dry run changes nothing and prints every number to check first. Safe to
 * run again after a crash: it only sees what is left.
 */
const APPLY = process.argv.includes("--apply");

function keepPhones(): string[] | null {
  const i = process.argv.indexOf("--keep");
  const raw = i >= 0 ? process.argv[i + 1] : undefined;
  if (!raw || raw.startsWith("--")) return null;
  return raw
    .split(",")
    .map((p) => normalizePhone(p.trim()))
    .filter(Boolean);
}

async function main() {
  const keep = keepPhones();
  if (!keep || keep.length === 0) {
    console.error("Give the reviewer accounts to keep: --keep <phone1>,<phone2>");
    process.exitCode = 1;
    return;
  }

  const kept = await prisma.user.findMany({
    where: { phone: { in: keep }, role: "USER" },
  });
  const missing = keep.filter((p) => !kept.some((u) => u.phone === p));
  if (missing.length > 0) {
    // A typo here would delete the account it meant to protect.
    console.error(`No candidate account has these numbers: ${missing.join(", ")}. Nothing changed.`);
    process.exitCode = 1;
    return;
  }

  const staff = await prisma.user.findMany({
    where: { role: { not: "USER" } },
    orderBy: { createdAt: "asc" },
  });
  const owner = staff.find((u) => u.role === "ADMIN");
  if (!owner) {
    console.error("No ADMIN account found — refusing to run.");
    process.exitCode = 1;
    return;
  }

  const keptIds = kept.map((u) => u.id);
  const candidates = await prisma.user.findMany({
    where: { role: "USER", id: { notIn: keptIds } },
    select: { id: true, phone: true, isPremium: true, premiumUntil: true },
  });
  const now = new Date();
  const hasAccess = (u: (typeof candidates)[number]) =>
    u.isPremium && (u.premiumUntil === null || u.premiumUntil > now);
  const open = candidates.filter(hasAccess);
  const closed = candidates.filter((u) => !hasAccess(u));

  const listed = await prisma.premiumPhone.findMany({
    select: { id: true, phone: true, claimedBy: true },
  });
  const listedPhones = new Set(listed.map((r) => r.phone));
  const closedIds = new Set(closed.map((u) => u.id));

  const toAdd = [
    ...new Set(
      open
        .map((u) => u.phone)
        .filter((p): p is string => p !== null && !listedPhones.has(p)),
    ),
  ];
  const toUnlist = listed.filter((r) => r.claimedBy !== null && closedIds.has(r.claimedBy));
  const openWithoutPhone = open.filter((u) => u.phone === null).length;

  const fmt = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "no end date");
  console.log("KEPT");
  for (const s of staff) {
    console.log(`  staff ${s.role.padEnd(9)} ${s.email ?? s.username ?? s.id}`);
  }
  for (const u of kept) {
    console.log(
      `  reviewer ${u.phone}  access: ${hasAccess(u) ? `yes, until ${fmt(u.premiumUntil)}` : "NO"}` +
        `  tied to a phone: ${u.boundDeviceId ? "YES (free it before the review)" : "no"}`,
    );
  }
  console.log("");
  console.log(`Candidate accounts to DELETE: ${candidates.length}`);
  console.log(`  with access today:          ${open.length}`);
  console.log(`  access ended / never had:   ${closed.length}`);
  console.log(`Numbers to ADD to المجموعة المجانية:       ${toAdd.length}`);
  console.log(`Rows to REMOVE (claimed, access ended):  ${toUnlist.length}`);
  console.log(`Rows already on the list, kept:          ${listed.length - toUnlist.length}`);
  if (openWithoutPhone > 0) {
    console.log(`WARNING: ${openWithoutPhone} account(s) with access have NO phone — cannot be restored.`);
  }

  if (!APPLY) {
    console.log("");
    console.log("Dry run: nothing changed. Check the numbers, back up the database, then add --apply.");
    return;
  }

  const note = `حساب سابق مفتوح — ${now.toISOString().slice(0, 10)}`;
  const added = await prisma.premiumPhone.createMany({
    data: toAdd.map((phone) => ({ phone, note, addedById: owner.id })),
    skipDuplicates: true,
  });
  const removed = await prisma.premiumPhone.deleteMany({
    where: { id: { in: toUnlist.map((r) => r.id) } },
  });
  console.log(`Added ${added.count} number(s), removed ${removed.count} row(s).`);

  // One at a time through deleteAccount, so every account is cleaned exactly
  // like a deletion from the app (attempts, devices, tokens, requests, the
  // Apple link).
  let deleted = 0;
  for (const u of candidates) {
    await deleteAccount(u.id);
    deleted += 1;
    if (deleted % 100 === 0) console.log(`  deleted ${deleted}/${candidates.length}`);
  }
  await prisma.auditLog.create({
    data: {
      adminId: owner.id,
      action: "wipe_accounts",
      targetType: "user",
      targetId: "*",
      detail: `release-day wipe: ${deleted} deleted, ${kept.length} reviewer(s) + ${staff.length} staff kept, ${added.count} number(s) added to the list, ${removed.count} row(s) removed`,
    },
  });
  console.log(`Deleted ${deleted} account(s). Done.`);
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
