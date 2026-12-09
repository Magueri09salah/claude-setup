import { router } from "expo-router";
import { useCallback } from "react";

/**
 * What tapping a padlocked item does: open /unlock. EVERY locked card goes
 * through this — series, lesson categories, lessons, practical videos, the
 * results screen's "again".
 *
 * Since 2026-12-09 nobody reaches a padlock without an account (sign-in comes
 * first), so there is no guest branch any more; the hook stays as the one
 * place that decides where a padlock leads.
 */
export function useOpenLocked(): (opts?: { replace?: boolean }) => void {
  return useCallback((opts?: { replace?: boolean }) => {
    if (opts?.replace) router.replace("/unlock");
    else router.push("/unlock");
  }, []);
}
