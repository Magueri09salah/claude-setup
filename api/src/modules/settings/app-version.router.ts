import { Router } from "express";
import { appVersionRateLimit } from "../../middleware/rate-limit";
import { getAppSettings } from "./settings.service";

/**
 * «يوجد تحديث جديد» (owner request 2026-12-09). The app asks this at launch
 * and on coming back to the screen; a version below the minimum for its
 * platform shows a blocking "update from the store" page.
 *
 * NO auth middleware on purpose: the login screen must be blockable too, and
 * a phone whose session expired would otherwise get a 401 here instead of the
 * answer. Nothing in the reply is private.
 */
export const appVersionRouter = Router();

export interface AppVersionPolicy {
  /** Lowest version allowed to run, e.g. "1.0.2". null = no minimum. */
  android: string | null;
  ios: string | null;
}

// Every phone asks, so the row is not read per request. The panel clears this
// when it saves, so a change on the same server applies at once; the 30 s is
// only how long a stale value can survive anywhere else.
const CACHE_MS = 30_000;
let cached: { at: number; policy: AppVersionPolicy } | null = null;

export function forgetAppVersionCache(): void {
  cached = null;
}

appVersionRouter.get("/", appVersionRateLimit, async (_req, res) => {
  if (!cached || Date.now() - cached.at > CACHE_MS) {
    const s = await getAppSettings();
    cached = {
      at: Date.now(),
      policy: { android: s.minAppVersionAndroid, ios: s.minAppVersionIos },
    };
  }
  res.json(cached.policy);
});
