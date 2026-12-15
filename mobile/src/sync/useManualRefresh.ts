import { useCallback, useRef, useState } from "react";
import { refreshNow } from "./engine";

/**
 * The refresh button + pull-to-refresh on home and the series list (owner
 * request 2026-12-15 — the home button removed on 2026-12-02 is back, now as
 * a gesture too). Both call `refresh`; `refreshing` drives the spinner of both.
 *
 * No message when it works (owner decision): what is new simply appears, and
 * files still downloading show their progress on their own cards. A refresh
 * with no connection ends as an "offline" run, which the screen already turns
 * into «لا يوجد اتصال».
 *
 * @param alsoRefresh extra re-reads to start alongside the content check
 *   (home's live settings). Must be stable (module function or useCallback).
 */
export function useManualRefresh(alsoRefresh?: () => void): {
  refreshing: boolean;
  refresh: () => void;
} {
  const [refreshing, setRefreshing] = useState(false);
  // A second pull while the first is still spinning is the same request.
  const busy = useRef(false);

  const refresh = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    setRefreshing(true);
    alsoRefresh?.();
    refreshNow()
      .catch(() => undefined)
      .finally(() => {
        busy.current = false;
        setRefreshing(false);
      });
  }, [alsoRefresh]);

  return { refreshing, refresh };
}
