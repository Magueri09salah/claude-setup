import { Router } from "express";
import { z } from "zod";
import { ApiError } from "../../middleware/errors";
import { optionalAuth } from "../../middleware/auth";
import { guestRateLimit } from "../../middleware/rate-limit";
import { prisma } from "../../prisma";
import { storage } from "../../storage";
import { getAppSettings, toSupportInfo } from "../settings/settings.service";

export const contentRouter = Router();

// GUEST MODE (2026-11-12): no token = a visitor, who is treated exactly like a
// signed-in candidate without access — free content only, paid items as
// locked teasers. Every premium check below still runs server-side.
contentRouter.use(optionalAuth, guestRateLimit);

async function getPremiumStatus(userId: string | undefined): Promise<boolean> {
  if (!userId) return false; // guest
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { isPremium: true, premiumUntil: true },
  });
  if (!user) throw new ApiError(401, "Unknown user");
  // Premium is active only while unexpired (premiumUntil null = lifetime).
  return (
    user.isPremium &&
    (user.premiumUntil === null || user.premiumUntil > new Date())
  );
}

// Manifest: everything the client needs to decide what to sync. Premium items
// appear as locked teasers for free users — titles only, no content access.
contentRouter.get("/manifest", async (req, res) => {
  const premium = await getPremiumStatus(req.auth?.userId);
  const [cv, settings] = await Promise.all([
    prisma.contentVersion.findUnique({ where: { id: 1 } }),
    getAppSettings(),
  ]);
  const version = cv?.version ?? 0;

  // The logo key is IN the etag, not just in the body: swapping the logo does
  // not touch contentVersion, so without this every phone would sit on a 304
  // and keep the old picture until the next unrelated publish. The key is
  // already versioned (branding/logo_v2.png), so it changes on every upload.
  const etag = `W/"v${version}-p${premium ? 1 : 0}-l${settings.logoKey ?? "0"}"`;
  res.set("ETag", etag);
  if (req.headers["if-none-match"] === etag) {
    res.status(304).end();
    return;
  }

  const [series, categories, lessons] = await Promise.all([
    prisma.series.findMany({
      orderBy: [{ category: "asc" }, { orderNum: "asc" }],
      include: { _count: { select: { questions: true } } },
    }),
    prisma.lessonCategory.findMany({ orderBy: { orderNum: "asc" } }),
    prisma.lesson.findMany({
      orderBy: { orderNum: "asc" },
      include: { _count: { select: { signs: true, videos: true } } },
    }),
  ]);

  const lockedCategoryIds = new Set(
    categories.filter((c) => c.isPremium && !premium).map((c) => c.id),
  );

  res.json({
    version,
    // Whether THIS caller has full access right now. Already in the etag, so
    // a change always reaches the phone as a 200 — and the app (1.0.2 on)
    // re-reads the account when this disagrees with the one it holds, so
    // access the owner opens or renews shows up without a sign-out
    // (2026-12-13). Older apps ignore it.
    premium,
    // null = use the logo bundled in the app binary.
    logoKey: settings.logoKey,
    series: series.map((s) => ({
      id: s.id,
      title: s.title,
      orderNum: s.orderNum,
      isPremium: s.isPremium,
      category: s.category,
      locked: s.isPremium && !premium,
      questionCount: s._count.questions,
    })),
    lessonCategories: categories.map((c) => ({
      id: c.id,
      parentId: c.parentId,
      title: c.title,
      iconKey: c.iconKey,
      orderNum: c.orderNum,
      isPremium: c.isPremium,
      locked: lockedCategoryIds.has(c.id),
    })),
    lessons: lessons.map((l) => ({
      id: l.id,
      categoryId: l.categoryId,
      title: l.title,
      imageKey: l.imageKey,
      kind: l.kind,
      orderNum: l.orderNum,
      updatedAt: l.updatedAt,
      signCount: l._count.signs,
      videoCount: l._count.videos,
      locked: lockedCategoryIds.has(l.categoryId),
    })),
  });
});

contentRouter.get("/lessons/:id/signs", async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const lesson = await prisma.lesson.findUnique({
    where: { id },
    include: { category: { select: { isPremium: true } } },
  });
  if (!lesson) throw new ApiError(404, "Lesson not found");
  if (lesson.category.isPremium && !(await getPremiumStatus(req.auth?.userId))) {
    throw new ApiError(403, "Premium content locked");
  }
  const signs = await prisma.lessonSign.findMany({
    where: { lessonId: id },
    orderBy: { orderNum: "asc" },
    select: {
      id: true,
      lessonId: true,
      orderNum: true,
      name: true,
      imageKey: true,
      audioKey: true,
    },
  });
  res.json({ signs });
});

// Videos are NOT in the sync: they are orders of magnitude bigger than every
// other asset. Since 2026-12-13 (app 1.0.2) the candidate downloads each one
// on request — the app asks for this list for a fresh signed url, then plays
// the file from the phone with no connection. Older apps stream from the url.
// Either way the url is minted here, per request, after the access check.
contentRouter.get("/lessons/:id/videos", async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const lesson = await prisma.lesson.findUnique({
    where: { id },
    include: { category: { select: { isPremium: true } } },
  });
  if (!lesson) throw new ApiError(404, "Lesson not found");
  if (lesson.category.isPremium && !(await getPremiumStatus(req.auth?.userId))) {
    throw new ApiError(403, "Premium content locked");
  }
  const rows = await prisma.lessonVideo.findMany({
    where: { lessonId: id },
    orderBy: { orderNum: "asc" },
  });
  const videos = await Promise.all(
    rows.map(async (v) => ({
      id: v.id,
      lessonId: v.lessonId,
      orderNum: v.orderNum,
      title: v.title,
      sizeBytes: v.sizeBytes,
      url: await storage.getSignedUrl(v.videoKey),
      // The square card's picture (2026-11-30). null = the app shows the
      // lesson's own cover instead.
      thumbUrl: v.thumbKey ? await storage.getSignedUrl(v.thumbKey) : null,
    })),
  );
  res.json({ videos });
});

// الشق التطبيقي — downloaded on request like lesson videos (streamed by apps
// before 1.0.2), so signed urls are minted per request rather than cached.
// GATED per video since 2026-09-25: each row carries its own isPremium, so the
// owner can leave a couple open as a taster and lock the rest.
//
// `isPremium` is sent too (2026-12-13): the app keeps downloaded videos, and
// when the account's access ends it must know which of them to delete without
// reaching this list first — the manifest only says "no access any more".
//
// A locked row still ships its TITLE and its POSTER — the owner wants the card
// to show what the lesson is so it reads as an invitation rather than a blank
// padlock (decision 2026-09-25, revising the same day's stricter first cut).
// The poster is marketing, not the paid content; the VIDEO url is what stays
// withheld, and that is the only key the entitlement actually protects.
contentRouter.get("/practical-videos", async (req, res) => {
  const premium = await getPremiumStatus(req.auth?.userId);
  const rows = await prisma.practicalVideo.findMany({
    orderBy: { orderNum: "asc" },
  });
  const videos = await Promise.all(
    rows.map(async (v) => {
      const locked = v.isPremium && !premium;
      return {
        id: v.id,
        orderNum: v.orderNum,
        title: v.title,
        sizeBytes: v.sizeBytes,
        isPremium: v.isPremium,
        locked,
        url: locked ? null : await storage.getSignedUrl(v.videoKey),
        // Signed even when locked — see the note above.
        thumbUrl: v.thumbKey ? await storage.getSignedUrl(v.thumbKey) : null,
      };
    }),
  );
  res.json({ videos });
});

// المتجر — the shop. Not part of the offline bundle: products change often and
// are not learning content, so pictures are signed on demand like the videos.
// Free for everyone; buying happens in a WhatsApp conversation.
contentRouter.get("/products", async (_req, res) => {
  const rows = await prisma.product.findMany({
    where: { isActive: true },
    orderBy: [{ orderNum: "asc" }, { id: "asc" }],
    include: { images: { orderBy: { orderNum: "asc" } } },
  });
  const products = await Promise.all(
    rows.map(async (p) => ({
      id: p.id,
      title: p.title,
      description: p.description,
      price: Number(p.price),
      // Ordered: the first is the cover the grid card shows, the rest are the
      // extra angles the detail carousel pages through (owner 2026-09-26).
      imageUrls: await Promise.all(
        p.images.map((img) => storage.getSignedUrl(img.key)),
      ),
    })),
  );
  res.json({ products });
});

// Where to ask for access. Online payment was dropped in favour of a WhatsApp
// conversation, after which the admin adds the number to the allowlist.
contentRouter.get("/support", async (_req, res) => {
  res.json(toSupportInfo(await getAppSettings()));
});

const questionsQuery = z.strictObject({
  since: z.iso.datetime().optional(),
});

contentRouter.get("/series/:id/questions", async (req, res) => {
  const id = z.coerce.number().int().positive().parse(req.params.id);
  const { since } = questionsQuery.parse(req.query);

  const series = await prisma.series.findUnique({ where: { id } });
  if (!series) throw new ApiError(404, "Series not found");
  if (series.isPremium && !(await getPremiumStatus(req.auth?.userId))) {
    throw new ApiError(403, "Premium content locked");
  }

  const questions = await prisma.question.findMany({
    where: {
      seriesId: id,
      ...(since ? { updatedAt: { gt: new Date(since) } } : {}),
    },
    orderBy: { orderNum: "asc" },
    select: {
      id: true,
      seriesId: true,
      orderNum: true,
      answersCount: true,
      correctAnswers: true,
      imageKey: true,
      audioKey: true,
      correctionText: true,
      correctionAudioKey: true,
      correctionHidden: true,
      correctionAudioHidden: true,
      updatedAt: true,
    },
  });
  res.json({ questions });
});

// Sync engine requests signed URLs in batches of 20.
const mediaUrlsSchema = z.strictObject({
  keys: z
    .array(
      z
        .string()
        .max(300)
        .regex(/^(questions|lessons|branding)\/[A-Za-z0-9/_.-]+$/),
    )
    .min(1)
    .max(20),
});

contentRouter.post("/media-urls", async (req, res) => {
  const { keys } = mediaUrlsSchema.parse(req.body);
  const premium = await getPremiumStatus(req.auth?.userId);

  const [questions, signs, lessonCovers] = await Promise.all([
    prisma.question.findMany({
      where: {
        OR: [
          { imageKey: { in: keys } },
          { audioKey: { in: keys } },
          { correctionAudioKey: { in: keys } },
        ],
      },
      select: {
        imageKey: true,
        audioKey: true,
        correctionAudioKey: true,
        series: { select: { isPremium: true } },
      },
    }),
    prisma.lessonSign.findMany({
      where: { OR: [{ imageKey: { in: keys } }, { audioKey: { in: keys } }] },
      select: {
        imageKey: true,
        audioKey: true,
        lesson: { select: { category: { select: { isPremium: true } } } },
      },
    }),
    prisma.lesson.findMany({
      where: { imageKey: { in: keys } },
      select: {
        imageKey: true,
        category: { select: { isPremium: true } },
      },
    }),
  ]);

  const keyPremium = new Map<string, boolean>();
  for (const q of questions) {
    keyPremium.set(q.imageKey, q.series.isPremium);
    keyPremium.set(q.audioKey, q.series.isPremium);
    if (q.correctionAudioKey) {
      keyPremium.set(q.correctionAudioKey, q.series.isPremium);
    }
  }
  for (const s of signs) {
    keyPremium.set(s.imageKey, s.lesson.category.isPremium);
    if (s.audioKey) keyPremium.set(s.audioKey, s.lesson.category.isPremium);
  }
  // Lesson covers are teasers: a locked lesson still shows its picture on the
  // card, the same way locked category icons do.
  for (const l of lessonCovers) {
    if (l.imageKey) keyPremium.set(l.imageKey, false);
  }

  for (const key of keys) {
    // Category icons are teaser-visible to everyone (locked cards show them).
    if (key.startsWith("lessons/icons/")) continue;
    // The app's own logo is branding, not content — never gated.
    if (key.startsWith("branding/")) continue;
    const isPremiumKey = keyPremium.get(key);
    if (isPremiumKey === undefined) throw new ApiError(404, `Unknown key: ${key}`);
    // Security checklist: signed URLs only for keys the user is entitled to.
    if (isPremiumKey && !premium) {
      throw new ApiError(403, "Premium content locked");
    }
  }

  const urls: Record<string, string> = {};
  await Promise.all(
    keys.map(async (key) => {
      urls[key] = await storage.getSignedUrl(key);
    }),
  );
  res.json({ urls });
});
