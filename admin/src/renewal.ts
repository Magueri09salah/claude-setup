/**
 * When the panel offers «+3 أشهر» / «تجديد 3 أشهر» (owner decision
 * 2026-12-14, on المستخدمون and المجموعة المجانية): an account with no access,
 * an ended term, or RENEW_WINDOW_DAYS days left or fewer — the same point where
 * the days left turn orange. Hidden while a term has longer to run (three more
 * months on top would be six), and for a lifetime account, which a renewal
 * would cut down to three months.
 *
 * The API refuses the same cases (api premium/duration.ts renewalRefusal), so
 * a page left open from before cannot hand out six months either.
 */
export const RENEW_WINDOW_DAYS = 14;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * `isPremium` may be the raw flag (المجموعة المجانية) or the API's computed
 * "access running" (المستخدمون): an ended term is caught by its date either
 * way, since a date in the past is always inside the window.
 */
export function canRenew(isPremium: boolean, premiumUntil: string | null): boolean {
  if (!isPremium) return true;
  if (premiumUntil === null) return false;
  return new Date(premiumUntil).getTime() - Date.now() <= RENEW_WINDOW_DAYS * DAY_MS;
}
