/**
 * How long an access grant lasts (owner decision 2026-08-26): three months,
 * after which the candidate contacts the school again and the admin renews.
 *
 * One source of truth for every grant path — the allowlist, the admin toggle
 * and the renew button — so changing the term is a one-line edit here.
 */
export const PREMIUM_MONTHS = 3;

/**
 * `base` + PREMIUM_MONTHS calendar months, clamped to a real date.
 *
 * Calendar months, not 90 days, because "ينتهي 26 نوفمبر" is what the owner
 * tells the candidate on WhatsApp. The clamp handles 30 Nov + 3 → 28/29 Feb,
 * which plain setMonth would silently roll into March.
 */
export function addPremiumMonths(base: Date): Date {
  const d = new Date(base);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + PREMIUM_MONTHS);
  const lastDayOfTarget = new Date(
    d.getFullYear(),
    d.getMonth() + 1,
    0,
  ).getDate();
  d.setDate(Math.min(day, lastDayOfTarget));
  return d;
}

/**
 * The new expiry when access is granted or renewed.
 *
 * Renewing an account that is still running ADDS to what is left rather than
 * restarting it, so someone who renews early is never punished for it. An
 * expired (or brand new) account simply starts three months from today.
 */
export function extendPremium(
  current: Date | null | undefined,
  now: Date = new Date(),
): Date {
  const base = current && current > now ? current : now;
  return addPremiumMonths(base);
}

/**
 * How close to its end a running term may be renewed from the panel (owner
 * decision 2026-12-14). المستخدمون and المجموعة المجانية show «+3 أشهر» only
 * for an account with no access, an ended term, or this many days left or
 * fewer — the point where the panel turns the days left orange.
 */
export const RENEW_WINDOW_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Why a manual grant or renewal must not happen now, or null when it may.
 *
 * Refused while a term has more than RENEW_WINDOW_DAYS to run: the button is
 * hidden then, and a press from a page left open since before, or from the
 * owner and the assistant answering the same message, would hand out six
 * months. Refused for a LIFETIME account too (granted before 2026-08-26,
 * premiumUntil null): extendPremium would cut it down to three months.
 *
 * Takes the RAW isPremium flag. An ended term still has it set; its date in
 * the past is what makes it renewable.
 */
export function renewalRefusal(
  user: { isPremium: boolean; premiumUntil: Date | null },
  now: Date = new Date(),
): string | null {
  if (!user.isPremium) return null;
  if (user.premiumUntil === null) {
    return "هذا الحساب مفتوح مدى الحياة — لا يحتاج إلى تجديد.";
  }
  if (user.premiumUntil.getTime() - now.getTime() > RENEW_WINDOW_DAYS * DAY_MS) {
    return `الاشتراك ما زال سارياً — يمكن تجديده في آخر ${RENEW_WINDOW_DAYS} يوماً فقط.`;
  }
  return null;
}
