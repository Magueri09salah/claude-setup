import { db } from "./index";

/**
 * Download on demand (owner decision 2026-12-09). Car (B) series still arrive
 * by themselves — they are what almost every candidate studies — but a moto /
 * truck / bus series and a sign lesson stay a title with a «تحميل» button until
 * the candidate asks for them. Once asked for, an item is "wanted" for good:
 * the sync keeps it complete and brings its updates like any car series.
 */
export type DownloadKind = "series" | "lesson";

/** SQL condition on `series s`: the sync keeps this series' files on the phone. */
export const WANTED_SERIES = `(s.category = 'B'
  OR s.id IN (SELECT item_id FROM downloads WHERE kind = 'series'))`;

/** SQL condition on `lessons l`. Lessons are never automatic. */
export const WANTED_LESSON = `(l.id IN
  (SELECT item_id FROM downloads WHERE kind = 'lesson'))`;

export function markWanted(kind: DownloadKind, id: number): void {
  db.runSync(
    "INSERT OR IGNORE INTO downloads (kind, item_id) VALUES (?, ?)",
    kind,
    id,
  );
}

/** Ids the candidate asked for. Car series are wanted without being listed. */
export function wantedIds(kind: DownloadKind): Set<number> {
  const rows = db.getAllSync<{ item_id: number }>(
    "SELECT item_id FROM downloads WHERE kind = ?",
    kind,
  );
  return new Set(rows.map((r) => r.item_id));
}
