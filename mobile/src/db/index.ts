import * as SQLite from "expo-sqlite";

export const db = SQLite.openDatabaseSync("tariq.db");

// Bump this whenever migrate() adds a column that must be BACKFILLED from the
// server. A guarded ALTER gives existing rows the column DEFAULT, and the sync
// then asks for the manifest with If-None-Match — which answers 304 while the
// content version is unchanged, so those rows would keep the default forever.
// The sync compares this against `synced_schema_version` and ignores its cached
// etag until one full manifest fetch has succeeded.
// (v2: series.category — a moto series stayed filed under B until publish.)
// (v5, 2026-12-13: no new column — one full fetch to free phones whose stored
// etag still said "full access" after a sign-out, a download that finished
// after the logout had saved it back. Signing in again got 304s and the paid
// series stayed locked. The sync no longer does that; see syncEpoch.)
export const LOCAL_SCHEMA_VERSION = 5;

// Local mirror of the server content (see architecture skill). DB stores UTC.
export function migrate(): void {
  db.execSync(`
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS series (
      id INTEGER PRIMARY KEY,
      title TEXT NOT NULL,
      order_num INTEGER NOT NULL,
      is_premium INTEGER NOT NULL DEFAULT 0,
      locked INTEGER NOT NULL DEFAULT 0,
      question_count INTEGER NOT NULL DEFAULT 0,
      -- Licence category: B = car (default), A = moto, C = truck, D = bus.
      category TEXT NOT NULL DEFAULT 'B'
    );

    CREATE TABLE IF NOT EXISTS questions (
      id INTEGER PRIMARY KEY,
      series_id INTEGER NOT NULL,
      order_num INTEGER NOT NULL,
      answers_count INTEGER NOT NULL DEFAULT 4,
      correct_answers TEXT NOT NULL,
      image_key TEXT NOT NULL,
      audio_key TEXT NOT NULL,
      image_path TEXT,
      audio_path TEXT,
      correction_text TEXT,
      correction_audio_key TEXT,
      correction_audio_path TEXT,
      correction_hidden INTEGER NOT NULL DEFAULT 0,
      correction_audio_hidden INTEGER NOT NULL DEFAULT 0,
      downloaded INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_questions_series ON questions(series_id);

    CREATE TABLE IF NOT EXISTS lesson_categories (
      id INTEGER PRIMARY KEY,
      parent_id INTEGER,
      title TEXT NOT NULL,
      icon_key TEXT,
      icon_path TEXT,
      order_num INTEGER NOT NULL,
      is_premium INTEGER NOT NULL DEFAULT 0,
      locked INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS lessons (
      id INTEGER PRIMARY KEY,
      category_id INTEGER NOT NULL,
      title TEXT NOT NULL,
      order_num INTEGER NOT NULL,
      updated_at TEXT NOT NULL,
      sign_count INTEGER NOT NULL DEFAULT 0,
      locked INTEGER NOT NULL DEFAULT 0,
      image_key TEXT,
      image_path TEXT,
      -- 'SIGNS' (flashcards, synced offline) | 'VIDEOS' (each video
      -- downloaded on request, see videos/offline.ts)
      kind TEXT NOT NULL DEFAULT 'SIGNS',
      video_count INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS lesson_signs (
      id INTEGER PRIMARY KEY,
      lesson_id INTEGER NOT NULL,
      order_num INTEGER NOT NULL,
      name TEXT NOT NULL,
      image_key TEXT NOT NULL,
      audio_key TEXT,
      image_path TEXT,
      audio_path TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_signs_lesson ON lesson_signs(lesson_id);

    CREATE TABLE IF NOT EXISTS attempts (
      id TEXT PRIMARY KEY,
      series_id INTEGER NOT NULL,
      score INTEGER NOT NULL,
      total INTEGER NOT NULL DEFAULT 40,
      passed INTEGER NOT NULL,
      details_json TEXT NOT NULL,
      finished_at TEXT NOT NULL,
      synced INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    -- What the candidate chose to keep on the phone (owner decision
    -- 2026-12-09): car (B) series download by themselves, but a moto / truck /
    -- bus series and a sign lesson download only once their «تحميل» is
    -- pressed. kind = 'series' | 'lesson'. Deliberately NOT cleared by the
    -- repair button, so a repair brings back exactly what the phone had.
    CREATE TABLE IF NOT EXISTS downloads (
      kind TEXT NOT NULL,
      item_id INTEGER NOT NULL,
      PRIMARY KEY (kind, item_id)
    );

    -- The video lists as last seen online (owner decision 2026-12-13: a
    -- video downloads on «تحميل» and then plays without internet), so the
    -- pages open offline. source = 'practical' (الدروس النظرية, lesson_id
    -- NULL) | 'lesson' (a VIDEOS lesson). The FILES are not listed here:
    -- videos/offline.ts names them by source + id. wanted = «تحميل» was
    -- pressed and the file is not whole yet; it carries on by itself.
    CREATE TABLE IF NOT EXISTS videos (
      source TEXT NOT NULL,
      id INTEGER NOT NULL,
      lesson_id INTEGER,
      order_num INTEGER NOT NULL,
      title TEXT NOT NULL,
      size_bytes INTEGER,
      is_premium INTEGER NOT NULL DEFAULT 1,
      locked INTEGER NOT NULL DEFAULT 0,
      wanted INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (source, id)
    );
  `);

  // Phones that already hold A/C/D series or sign lessons (every version up to
  // 1.0.1 downloaded everything) keep them, and keep receiving their updates,
  // instead of losing them behind a «تحميل» button. Runs once.
  if (getMeta("downloads_backfilled") === null) {
    db.withTransactionSync(() => {
      db.runSync(
        `INSERT OR IGNORE INTO downloads (kind, item_id)
         SELECT DISTINCT 'series', series_id FROM questions WHERE downloaded = 1`,
      );
      db.runSync(
        `INSERT OR IGNORE INTO downloads (kind, item_id)
         SELECT DISTINCT 'lesson', lesson_id FROM lesson_signs
          WHERE image_path IS NOT NULL`,
      );
      setMeta("downloads_backfilled", "1");
    });
  }

  // Columns added in M4 — guarded ALTERs for databases created by M2 installs.
  for (const ddl of [
    "ALTER TABLE lesson_categories ADD COLUMN icon_path TEXT",
    "ALTER TABLE lesson_categories ADD COLUMN locked INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE lessons ADD COLUMN block_count INTEGER NOT NULL DEFAULT 0",
    "ALTER TABLE lessons ADD COLUMN locked INTEGER NOT NULL DEFAULT 0",
    // M4 v2: lessons are grids of signs, not blocks.
    "ALTER TABLE lessons ADD COLUMN sign_count INTEGER NOT NULL DEFAULT 0",
    "DROP TABLE IF EXISTS lesson_blocks",
    // Post-M6: per-question correction shown in the end-of-quiz review.
    "ALTER TABLE questions ADD COLUMN correction_text TEXT",
    "ALTER TABLE questions ADD COLUMN correction_audio_key TEXT",
    "ALTER TABLE questions ADD COLUMN correction_audio_path TEXT",
    // Post-M6: series belong to a licence category (moto / truck / bus).
    "ALTER TABLE series ADD COLUMN category TEXT NOT NULL DEFAULT 'B'",
    // Post-M6: optional cover image on a lesson card.
    "ALTER TABLE lessons ADD COLUMN image_key TEXT",
    "ALTER TABLE lessons ADD COLUMN image_path TEXT",
    // Post-M6: video lessons (المركبة).
    "ALTER TABLE lessons ADD COLUMN kind TEXT NOT NULL DEFAULT 'SIGNS'",
    "ALTER TABLE lessons ADD COLUMN video_count INTEGER NOT NULL DEFAULT 0",
    // 2026-08-19: the admin can hide a question's correction from candidates.
    "ALTER TABLE questions ADD COLUMN correction_hidden INTEGER NOT NULL DEFAULT 0",
    // 2026-09-11: the voice-over can be hidden on its own, text kept.
    "ALTER TABLE questions ADD COLUMN correction_audio_hidden INTEGER NOT NULL DEFAULT 0",
  ]) {
    try {
      db.execSync(ddl);
    } catch {
      // column already exists / table already gone
    }
  }
}

export function getMeta(key: string): string | null {
  const row = db.getFirstSync<{ value: string }>(
    "SELECT value FROM meta WHERE key = ?",
    key,
  );
  return row?.value ?? null;
}

export function setMeta(key: string, value: string): void {
  db.runSync(
    "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    key,
    value,
  );
}

export type LicenceCategory = "B" | "A" | "C" | "D";

export interface SeriesRow {
  id: number;
  title: string;
  order_num: number;
  is_premium: number;
  locked: number;
  question_count: number;
  category: LicenceCategory;
}

export interface QuestionRow {
  id: number;
  series_id: number;
  order_num: number;
  answers_count: number;
  correct_answers: string;
  image_key: string;
  audio_key: string;
  image_path: string | null;
  audio_path: string | null;
  correction_text: string | null;
  correction_audio_key: string | null;
  correction_audio_path: string | null;
  correction_hidden: number;
  correction_audio_hidden: number;
  downloaded: number;
  updated_at: string;
}

// Always scoped to one licence — a car candidate must never see moto series.
export function listSeries(category: LicenceCategory = "B"): SeriesRow[] {
  return db.getAllSync<SeriesRow>(
    "SELECT * FROM series WHERE category = ? ORDER BY order_num ASC",
    category,
  );
}

export function getSeries(id: number): SeriesRow | null {
  return (
    db.getFirstSync<SeriesRow>("SELECT * FROM series WHERE id = ?", id) ?? null
  );
}

/** Categories that actually have content, so empty tabs can be hidden. */
export function seriesCountByCategory(): Map<LicenceCategory, number> {
  const rows = db.getAllSync<{ category: LicenceCategory; n: number }>(
    "SELECT category, COUNT(*) AS n FROM series GROUP BY category",
  );
  return new Map(rows.map((r) => [r.category, r.n]));
}
