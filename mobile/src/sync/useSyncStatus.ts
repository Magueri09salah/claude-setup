import { useSyncExternalStore } from "react";
import {
  getSyncOutcome,
  getSyncStatus,
  subscribeSyncStatus,
  type SyncOutcome,
  type SyncStatus,
} from "./engine";

/** Live sync state, whichever screen started the sync. */
export function useSyncStatus(): SyncStatus {
  return useSyncExternalStore(subscribeSyncStatus, getSyncStatus);
}

/**
 * Only whether a sync is running and how the last one ended. Re-renders on
 * those two changes, NOT on every downloaded file — for screens like home
 * that just say "offline" or "nothing yet".
 */
export function useSyncOutcome(): SyncOutcome {
  return useSyncExternalStore(subscribeSyncStatus, getSyncOutcome);
}
