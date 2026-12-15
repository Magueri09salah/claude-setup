import { Directory, File, Paths } from "expo-file-system";
import * as LegacyFileSystem from "expo-file-system/legacy";
import { AppState, Platform } from "react-native";
import { api, apiFetch, hasSession } from "../api/client";
import type { ApiQuestion, ApiSign, Manifest } from "../api/types";
import { API_URL } from "../config";
import {
  db,
  getMeta,
  LOCAL_SCHEMA_VERSION,
  setMeta,
  type QuestionRow,
} from "../db";
import {
  markWanted,
  WANTED_LESSON,
  WANTED_SERIES,
  type DownloadKind,
} from "../db/downloads";
import {
  lockVideosForAnotherAccount,
  pauseVideoDownloads,
  pruneVideos,
  resumeWantedVideos,
} from "../videos/offline";

// Sync engine (see architecture skill):
// manifest w/ If-None-Match → 304 = catalogue unchanged. Else upsert rows,
// prune absentees. Then, either way, fetch the files of everything the phone
// KEEPS (car series + whatever the candidate pressed «تحميل» on — owner
// decision 2026-12-09), signed URLs in batches of 20, per-question
// `downloaded` flag (RESUMABLE), flip content_version ONLY when every kept
// file is on disk. Silent-fail offline.
//
// ONLY EVER FOR A SIGNED-IN ACCOUNT (guest mode removed from the app in
// 1.0.2, owner decision 2026-12-14). The server still answers a request with
// no token — as a guest, for the 1.0.1 apps already installed — so a run that
// carried on after a sign-out would be handed the free manifest and lock, then
// DELETE, the account's paid content. Every run therefore stops the moment
// the session is gone (`staleSince`).

export interface SyncProgress {
  phase: "checking" | "data" | "media";
  done: number;
  total: number;
}

/**
 * "superseded" = the account changed (or the repair button wiped the tables)
 * while this run was going, so it stopped without writing anything and a fresh
 * run for the new state is already queued. Not a failure: no retry is armed.
 */
export type SyncResult = "up-to-date" | "synced" | "partial" | "offline" | "superseded";

const MEDIA_BATCH = 20;
// The automatic check (owner request 2026-12-13): once a minute while the app
// is open on screen, and on coming back to it after a minute or more — so new
// series, and access the owner just opened or renewed, arrive without the
// student closing anything. A check that finds nothing new is a 304 costing
// the server three tiny queries. (Was: only on coming back, every 5 minutes.)
const AUTO_SYNC_MS = 60 * 1000;
// How often the timer looks at the clock. The check itself still runs at most
// once a minute; this only bounds how late it can be (one minute + 10 s).
const AUTO_TICK_MS = 10 * 1000;

// A sync that ended short (no connection, a file that failed) tries again by
// itself, sooner at first and then less often, so a phone that stays offline
// does not hammer anything. Also what replaces the old refresh button.
const RETRY_FIRST_MS = 30 * 1000;
const RETRY_MAX_MS = 5 * 60 * 1000;

/**
 * A question opens only once its picture, its sound AND its correction voice
 * are all on disk (owner request 2026-12-02). Before, the corrections came in
 * a separate pass after every series' pictures, so a candidate could finish
 * series 1 while its corrections were still queued behind the last series, and
 * see the review without them. A question with no correction MP3 needs only
 * the first two.
 */
const QUESTION_COMPLETE = `image_path IS NOT NULL AND audio_path IS NOT NULL
  AND (correction_audio_key IS NULL OR correction_audio_path IS NOT NULL)`;

/** A file a question still lacks — the opposite of QUESTION_COMPLETE, on `q`. */
const QUESTION_MISSING = `(q.image_path IS NULL OR q.audio_path IS NULL
  OR (q.correction_audio_key IS NOT NULL AND q.correction_audio_path IS NULL))`;

/** A file a sign still lacks (audio is optional on a sign), on `g`. */
const SIGN_MISSING = `(g.image_path IS NULL
  OR (g.audio_key IS NOT NULL AND g.audio_path IS NULL))`;

// Files fetched at once. On iOS every file of an item is handed over in one go
// — they run in the system's background download session, which keeps going
// while the app is in the background, and a file not yet handed over would
// wait until the app came back. Android has no such limit (the app keeps
// running in the background), and each download there opens its own HTTP
// client, so a few at a time is plenty.
const ANDROID_PARALLEL = 4;

let running = false;
// Set by requestSync() when a sync was already running: that run fetched its
// manifest BEFORE the account changed, so one more run is owed afterwards.
let rerunQueued = false;

/**
 * Which account — and which local tables — a run belongs to. Moved whenever
 * that changes under a running sync: sign-in, sign-out, a session the server
 * ended, the repair button. A run remembers the value it started with and,
 * once it no longer matches, stops before writing anything: rows, files' list,
 * and above all the manifest tag.
 *
 * BUG IT FIXES (2026-12-13): a download still running at logout finished
 * afterwards and saved its "full access" tag back, undoing the lock the logout
 * had put on paid content (the 1.0.1 behaviour; since 2026-12-14 a sign-out
 * locks nothing, but another account's sign-in does — claimLocalContent).
 * The same account signing in again — e.g. right after linking Google — sent
 * that tag, the server answered 304 "nothing changed", and its paid series
 * stayed LOCKED on the phone for good (until a «نشر» or the repair button).
 */
let syncEpoch = 0;

/**
 * True once the run (or download) that started at `epoch` must stop writing:
 * the account changed or the tables were wiped (syncEpoch moved), or nobody
 * is signed in any more. The session is read at every step on purpose — it is
 * cleared the instant a sign-out starts, so an answer that arrives after that
 * (possibly asked for with no token, i.e. the guest manifest) is never kept.
 */
function staleSince(epoch: number): () => boolean {
  return () => epoch !== syncEpoch || !hasSession();
}

/**
 * Sync because the ACCOUNT changed — a sign-in. Unlike runSync it never drops
 * the request: a run already going belongs to whoever was there before (it
 * stops at its next step, see syncEpoch), so one more run is owed afterwards,
 * or a candidate the allowlist just opened would sit on locked series until
 * the next automatic check.
 */
export function requestSync(): void {
  syncEpoch += 1;
  if (running) {
    rerunQueued = true;
    return;
  }
  void runSync();
}

/**
 * The account left the phone: signed out, its session ended, or it was
 * deleted. NOTHING is locked or deleted (owner decision 2026-12-14): signed
 * out, the app shows only the sign-in screens, so the content is out of
 * anyone's reach — and the same account signing back in finds everything
 * exactly as it left it, with no download (claimLocalContent).
 *
 * What was running for it stops: the sync at its next step, its automatic
 * retry, and the video downloads, which PAUSE (Android keeps the bytes and
 * carries on from there at the next sign-in).
 */
export function stopForSignOut(): void {
  syncEpoch += 1;
  rerunQueued = false;
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = null;
  retryDelay = RETRY_FIRST_MS;
  try {
    pauseVideoDownloads();
  } catch (e) {
    console.error("[videos] pause failed:", e);
  }
}

/**
 * Called at every sign-in, and at launch for the account found signed in.
 * The phone's content belongs to the account that last used it (meta
 * `content_account`):
 *
 * - the SAME account: nothing to do — sign-out kept everything;
 * - ANOTHER account: the previous one's paid items are locked at once, rows
 *   and files kept, until this account's first check (a second or two after
 *   signing in) decides: open again if it has access, removed — rows AND
 *   files — if it has not (syncOnce step 2, as when access ends).
 *
 * `atLaunch` with nothing recorded = an update from a version that did not
 * record it: what is on the phone was synced for this very session.
 */
export function claimLocalContent(
  userId: string,
  opts: { atLaunch: boolean },
): void {
  const owner = getMeta("content_account");
  if (owner === userId) return;
  if (owner === null && opts.atLaunch) {
    setMeta("content_account", userId);
    return;
  }
  lockForAnotherAccount();
  setMeta("content_account", userId);
}

/**
 * Mirrors what the server's manifest does for an account without access
 * (content.router): premium series and premium lesson folders lock, and so do
 * the lessons inside them. Unlike that manifest it deletes nothing — the next
 * check does, if this account may not have them (see claimLocalContent).
 * Every reader skips a locked item's rows (loadSeriesQuestions, listSigns,
 * loadMockQuestions, the lists' padlocks), so they are out of reach meanwhile.
 */
function lockForAnotherAccount(): void {
  // A run still going belongs to the previous account (see syncEpoch).
  syncEpoch += 1;
  db.withTransactionSync(() => {
    db.runSync("UPDATE series SET locked = 1 WHERE is_premium = 1");
    db.runSync("UPDATE lesson_categories SET locked = 1 WHERE is_premium = 1");
    db.runSync(
      `UPDATE lessons SET locked = 1
        WHERE category_id IN (SELECT id FROM lesson_categories WHERE is_premium = 1)`,
    );
    // LOAD-BEARING: two accounts with the same access share the same tag, so
    // the server would answer 304 to the new one and the locks set just
    // above would stay for good. The first check must be a full one.
    db.runSync("DELETE FROM meta WHERE key = 'manifest_etag'");
  });
  try {
    lockVideosForAnotherAccount();
  } catch (e) {
    console.error("[videos] lock failed:", e);
  }
  // Screens re-read on a status change; nothing else would tell them.
  setStatus({ ...status });
}

/**
 * What the sync is doing right now, for screens that did not start it. The
 * home screen gets progress through its own callback, but the series page has
 * to know a download is under way to show its per-card loader, and a sync can
 * be started from home, from settings or on foreground.
 */
export interface SyncStatus {
  running: boolean;
  progress: SyncProgress | null;
}

let status: SyncStatus = { running: false, progress: null };
const statusListeners = new Set<() => void>();

/**
 * The coarse view: is a sync running, and how did the last one end — whoever
 * started it (cold start, foreground, an automatic retry, a card). Replaced
 * only when one of the two changes, so a screen that needs nothing finer is
 * not re-rendered for every downloaded file.
 */
export interface SyncOutcome {
  running: boolean;
  lastResult: SyncResult | null;
}

let outcome: SyncOutcome = { running: false, lastResult: null };

function notify(): void {
  for (const listener of statusListeners) listener();
}

function setStatus(next: SyncStatus): void {
  status = next;
  if (next.running !== outcome.running) {
    outcome = { ...outcome, running: next.running };
  }
  notify();
}

export function getSyncStatus(): SyncStatus {
  return status;
}

export function getSyncOutcome(): SyncOutcome {
  return outcome;
}

export function subscribeSyncStatus(listener: () => void): () => void {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
}

/**
 * Series and lessons whose files are being fetched right now, whoever started
 * it — a «تحميل» press or the sync working through what the phone keeps. Also
 * what stops the two from fetching the same item twice at once.
 */
const inFlight = new Set<string>();

function itemKey(kind: DownloadKind, id: number): string {
  return `${kind}:${id}`;
}

export function isDownloading(kind: DownloadKind, id: number): boolean {
  return inFlight.has(itemKey(kind, id));
}

/** A new status object, so every screen watching re-reads its cards. */
function bump(): void {
  setStatus({ ...status });
}

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

function ensureDir(segments: string[]): Directory {
  let dir = new Directory(Paths.document, segments[0]!);
  if (!dir.exists) dir.create();
  for (const segment of segments.slice(1)) {
    dir = new Directory(dir, segment);
    if (!dir.exists) dir.create();
  }
  return dir;
}

function mediaFileFor(key: string): File {
  const segments = key.split("/");
  const name = segments.pop()!;
  const dir = ensureDir(["media", ...segments]);
  return new File(dir, name);
}

/**
 * Keep the app's logo in step with the panel.
 *
 * Downloaded to disk rather than loaded from a url, for two reasons: the app
 * is offline-first, and the LOGIN screen draws it before there is a session to
 * fetch anything with. A phone therefore shows the bundled logo exactly once —
 * on a fresh install, before its first sync.
 *
 * Failures are swallowed on purpose. A logo is decoration; it must never be
 * the reason a content sync reports itself as broken.
 */
async function syncBrandLogo(logoKey: string | null): Promise<void> {
  try {
    if (!logoKey) {
      // Cleared in the panel — fall back to the bundled picture.
      setMeta("logo_key", "");
      setMeta("logo_path", "");
      return;
    }
    const file = mediaFileFor(logoKey);
    // The key is versioned per upload, so an unchanged key with the file still
    // on disk means there is nothing to do.
    if (getMeta("logo_key") === logoKey && file.exists) return;

    const r = await api<{ urls: Record<string, string> }>("/content/media-urls", {
      method: "POST",
      json: { keys: [logoKey] },
    });
    const url = r.urls[logoKey];
    if (!url) return;
    if (file.exists) file.delete();
    await File.downloadFileAsync(
      url.startsWith("/") ? `${API_URL}${url}` : url,
      file,
    );
    setMeta("logo_key", logoKey);
    setMeta("logo_path", file.uri);
  } catch {
    // Keep whatever logo the phone already has.
  }
}

function upsertQuestions(rows: ApiQuestion[]): void {
  db.withTransactionSync(() => {
    for (const q of rows) {
      const existing = db.getFirstSync<QuestionRow>(
        "SELECT * FROM questions WHERE id = ?",
        q.id,
      );
      // A changed media key means new files must be fetched (keys are immutable
      // server-side, replacements arrive as _v2 keys).
      const mediaChanged =
        !existing ||
        existing.image_key !== q.imageKey ||
        existing.audio_key !== q.audioKey;
      // The correction voice-over is optional and independent: swapping it must
      // not force the question's own image/audio to be downloaded again.
      const correctionChanged =
        !existing || existing.correction_audio_key !== q.correctionAudioKey;
      db.runSync(
        `INSERT INTO questions
           (id, series_id, order_num, answers_count, correct_answers,
            image_key, audio_key, image_path, audio_path,
            correction_text, correction_audio_key, correction_audio_path,
            correction_hidden, correction_audio_hidden, downloaded, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           series_id = excluded.series_id,
           order_num = excluded.order_num,
           answers_count = excluded.answers_count,
           correct_answers = excluded.correct_answers,
           image_key = excluded.image_key,
           audio_key = excluded.audio_key,
           image_path = excluded.image_path,
           audio_path = excluded.audio_path,
           correction_text = excluded.correction_text,
           correction_audio_key = excluded.correction_audio_key,
           correction_audio_path = excluded.correction_audio_path,
           correction_hidden = excluded.correction_hidden,
           correction_audio_hidden = excluded.correction_audio_hidden,
           downloaded = excluded.downloaded,
           updated_at = excluded.updated_at`,
        q.id,
        q.seriesId,
        q.orderNum,
        q.answersCount,
        JSON.stringify(q.correctAnswers),
        q.imageKey,
        q.audioKey,
        mediaChanged ? null : (existing?.image_path ?? null),
        mediaChanged ? null : (existing?.audio_path ?? null),
        q.correctionText ?? null,
        q.correctionAudioKey ?? null,
        correctionChanged ? null : (existing?.correction_audio_path ?? null),
        q.correctionHidden ? 1 : 0,
        q.correctionAudioHidden ? 1 : 0,
        // A NEW question waits for its correction too (QUESTION_COMPLETE), but
        // a correction added or swapped on a question already on the phone
        // does not close it again: its series stays open while the new voice
        // downloads a moment later in this same run.
        mediaChanged ? 0 : (existing?.downloaded ?? 0),
        q.updatedAt,
      );
    }
  });
}

/**
 * Every question of one series, replacing whatever the phone had. `stale`:
 * the account changed while the list was on its way (see syncEpoch) — it is
 * the previous account's, so nothing is written.
 */
async function refreshSeriesRows(
  seriesId: number,
  stale: () => boolean = () => false,
): Promise<void> {
  const all = await api<{ questions: ApiQuestion[] }>(
    `/content/series/${seriesId}/questions`,
  );
  if (stale()) return;
  db.withTransactionSync(() => {
    const ids = all.questions.map((q) => q.id);
    if (ids.length === 0) {
      db.runSync("DELETE FROM questions WHERE series_id = ?", seriesId);
    } else {
      const ph = ids.map(() => "?").join(",");
      db.runSync(
        `DELETE FROM questions WHERE series_id = ? AND id NOT IN (${ph})`,
        seriesId,
        ...ids,
      );
    }
  });
  upsertQuestions(all.questions);
}

/**
 * One lesson's signs, replacing whatever the phone had. A sign whose picture
 * or sound key is unchanged keeps its file, so a lesson edited in the panel
 * does not flash back to "not downloaded" while nothing it shows has changed.
 * `stale`: as in refreshSeriesRows.
 */
async function refreshLessonSigns(
  lessonId: number,
  stale: () => boolean = () => false,
): Promise<void> {
  const { signs } = await api<{ signs: ApiSign[] }>(
    `/content/lessons/${lessonId}/signs`,
  );
  if (stale()) return;
  db.withTransactionSync(() => {
    const before = new Map(
      db
        .getAllSync<{
          id: number;
          image_key: string;
          audio_key: string | null;
          image_path: string | null;
          audio_path: string | null;
        }>(
          `SELECT id, image_key, audio_key, image_path, audio_path
             FROM lesson_signs WHERE lesson_id = ?`,
          lessonId,
        )
        .map((r) => [r.id, r]),
    );
    db.runSync("DELETE FROM lesson_signs WHERE lesson_id = ?", lessonId);
    for (const s of signs) {
      const old = before.get(s.id);
      db.runSync(
        `INSERT INTO lesson_signs
           (id, lesson_id, order_num, name, image_key, audio_key, image_path, audio_path)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        s.id,
        s.lessonId,
        s.orderNum,
        s.name,
        s.imageKey,
        s.audioKey,
        old && old.image_key === s.imageKey ? old.image_path : null,
        old && old.audio_key === s.audioKey ? old.audio_path : null,
      );
    }
  });
}

/**
 * One file to fetch + the UPDATE that records its local path. `question`
 * marks the files a quiz question waits for (QUESTION_COMPLETE).
 */
interface Job {
  key: string;
  sql: string;
  id: number;
  question?: true;
}

/** Picture, sound and correction voice of each question, in order. */
function seriesJobs(seriesId: number): Job[] {
  const jobs: Job[] = [];
  for (const q of db.getAllSync<QuestionRow>(
    `SELECT q.* FROM questions q WHERE q.series_id = ? AND ${QUESTION_MISSING}
      ORDER BY q.order_num`,
    seriesId,
  )) {
    if (q.image_path === null) {
      jobs.push({
        key: q.image_key,
        sql: "UPDATE questions SET image_path = ? WHERE id = ?",
        id: q.id,
        question: true,
      });
    }
    if (q.audio_path === null) {
      jobs.push({
        key: q.audio_key,
        sql: "UPDATE questions SET audio_path = ? WHERE id = ?",
        id: q.id,
        question: true,
      });
    }
    if (q.correction_audio_key !== null && q.correction_audio_path === null) {
      jobs.push({
        key: q.correction_audio_key,
        sql: "UPDATE questions SET correction_audio_path = ? WHERE id = ?",
        id: q.id,
        question: true,
      });
    }
  }
  return jobs;
}

function lessonJobs(lessonId: number): Job[] {
  const jobs: Job[] = [];
  for (const g of db.getAllSync<{
    id: number;
    image_key: string;
    audio_key: string | null;
    image_path: string | null;
    audio_path: string | null;
  }>(
    `SELECT g.id, g.image_key, g.audio_key, g.image_path, g.audio_path
       FROM lesson_signs g WHERE g.lesson_id = ? AND ${SIGN_MISSING}
      ORDER BY g.order_num`,
    lessonId,
  )) {
    if (g.image_path === null) {
      jobs.push({
        key: g.image_key,
        sql: "UPDATE lesson_signs SET image_path = ? WHERE id = ?",
        id: g.id,
      });
    }
    if (g.audio_key !== null && g.audio_path === null) {
      jobs.push({
        key: g.audio_key,
        sql: "UPDATE lesson_signs SET audio_path = ? WHERE id = ?",
        id: g.id,
      });
    }
  }
  return jobs;
}

/**
 * Lesson covers and folder icons. Always downloaded — they are small, and a
 * card the candidate has not downloaded yet still needs its picture to say
 * what it is.
 */
function artworkJobs(): Job[] {
  const jobs: Job[] = [];
  for (const l of db.getAllSync<{ id: number; image_key: string }>(
    "SELECT id, image_key FROM lessons WHERE image_key IS NOT NULL AND image_path IS NULL",
  )) {
    jobs.push({
      key: l.image_key,
      sql: "UPDATE lessons SET image_path = ? WHERE id = ?",
      id: l.id,
    });
  }
  for (const c of db.getAllSync<{ id: number; icon_key: string }>(
    "SELECT id, icon_key FROM lesson_categories WHERE icon_key IS NOT NULL AND icon_path IS NULL",
  )) {
    jobs.push({
      key: c.icon_key,
      sql: "UPDATE lesson_categories SET icon_path = ? WHERE id = ?",
      id: c.id,
    });
  }
  return jobs;
}

function jobsFor(kind: DownloadKind, id: number): Job[] {
  return kind === "series" ? seriesJobs(id) : lessonJobs(id);
}

/** Records the file on its row. False = the row is gone (see fetchJobs). */
function recordJob(job: Job, uri: string): boolean {
  const { changes } = db.runSync(job.sql, uri, job.id);
  // Flag each question the moment its LAST file lands: the series page counts
  // these to fill its card, and an interrupted download keeps what it finished.
  if (job.question) {
    db.runSync(
      `UPDATE questions SET downloaded = 1 WHERE id = ? AND ${QUESTION_COMPLETE}`,
      job.id,
    );
  }
  return changes > 0;
}

/** The file a media key is stored in, without creating any folder. */
function storedMediaFile(key: string): File {
  return new File(Paths.document, "media", ...key.split("/"));
}

/**
 * Every media key a row on the phone still points at — a file shared by two
 * rows, or by a free and a paid item, must outlive the one being removed.
 */
function keysInUse(): Set<string> {
  const keys = new Set<string>();
  for (const { k } of db.getAllSync<{ k: string | null }>(
    `SELECT image_key AS k FROM questions
     UNION SELECT audio_key FROM questions
     UNION SELECT correction_audio_key FROM questions
     UNION SELECT image_key FROM lesson_signs
     UNION SELECT audio_key FROM lesson_signs
     UNION SELECT image_key FROM lessons
     UNION SELECT icon_key FROM lesson_categories`,
  )) {
    if (k) keys.add(k);
  }
  const logo = getMeta("logo_key");
  if (logo) keys.add(logo);
  return keys;
}

/**
 * Deletes the files of `keys` that no row uses any more. By KEY, not by the
 * stored path: an app update on iPhone can move the app's folder, which would
 * leave an old absolute path pointing nowhere and the file in place.
 */
function deleteUnusedMedia(keys: Iterable<string>): void {
  const candidates = new Set(keys);
  if (candidates.size === 0) return;
  const inUse = keysInUse();
  for (const key of candidates) {
    if (inUse.has(key)) continue;
    try {
      const file = storedMediaFile(key);
      if (file.exists) file.delete();
    } catch {
      // Left on the disk: costs space, never correctness.
    }
  }
}

/**
 * Fetch one file to `file`.
 *
 * Never written straight under its final name: a transfer cut off half-way
 * would leave a truncated file there, and every later sync would take it for
 * a finished one (it only checks that the file exists). The `.part` file is
 * renamed once it is whole.
 */
async function downloadTo(url: string, file: File): Promise<void> {
  const part = new File(file.parentDirectory, `${file.name}.part`);
  if (part.exists) part.delete();
  if (Platform.OS === "ios") {
    // The legacy API's BACKGROUND session: the transfer runs in the system's
    // own download process, so it carries on while the app is in the
    // background (owner request 2026-12-09). The newer File API uses
    // URLSession.shared, which iOS suspends together with the app.
    const result = await LegacyFileSystem.downloadAsync(url, part.uri, {
      sessionType: LegacyFileSystem.FileSystemSessionType.BACKGROUND,
    });
    // That API saves the body whatever the status — an expired signed url
    // would otherwise be stored as the "picture".
    if (result.status < 200 || result.status >= 300) {
      if (part.exists) part.delete();
      throw new Error(`HTTP ${result.status}`);
    }
  } else {
    // Android keeps the app's JavaScript running in the background, so the
    // ordinary download already continues when the candidate switches apps.
    await File.downloadFileAsync(url, part, { idempotent: true });
  }
  if (file.exists) file.delete();
  part.move(file);
}

/** Runs `work` over `items`, at most `limit` at a time. */
async function inParallel<T>(
  items: T[],
  limit: number,
  work: (item: T) => Promise<void>,
): Promise<void> {
  let next = 0;
  const lanes = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const item = items[next++]!;
      await work(item);
    }
  });
  await Promise.all(lanes);
}

/**
 * Fetch every file of `jobs` that is not on the phone yet, recording each one
 * as it lands. Returns how many failed. Files already on disk (a key two rows
 * share, or a repair whose rows were re-created) are recorded without a
 * network call. Once `stale` (signed out), files not started yet are left for
 * later — they count as failed, and the next run picks them up.
 */
async function fetchJobs(
  jobs: Job[],
  onFile: () => void,
  stale: () => boolean = () => false,
): Promise<number> {
  const byKey = new Map<string, Job[]>();
  for (const job of jobs) {
    const file = mediaFileFor(job.key);
    if (file.exists) {
      recordJob(job, file.uri);
      onFile();
      continue;
    }
    const same = byKey.get(job.key);
    if (same) same.push(job);
    else byKey.set(job.key, [job]);
  }
  if (byKey.size === 0) return 0;

  // Every signed url first, so the whole item can be handed over at once (see
  // ANDROID_PARALLEL). A batch that fails leaves its files without a url;
  // they count as failed below and the next sync tries them again.
  const keys = [...byKey.keys()];
  const urls: Record<string, string> = {};
  for (const batch of chunk(keys, MEDIA_BATCH)) {
    try {
      const r = await api<{ urls: Record<string, string> }>(
        "/content/media-urls",
        { method: "POST", json: { keys: batch } },
      );
      Object.assign(urls, r.urls);
    } catch {
      // counted as failures below
    }
  }

  let failed = 0;
  await inParallel(
    keys,
    Platform.OS === "ios" ? keys.length : ANDROID_PARALLEL,
    async (key) => {
      const waiting = byKey.get(key)!;
      try {
        if (stale()) throw new Error("signed out");
        const url = urls[key];
        if (!url) throw new Error("missing url");
        const file = mediaFileFor(key);
        // Local-storage urls are relative — resolve against the API host we
        // are actually talking to (survives changing networks).
        await downloadTo(url.startsWith("/") ? `${API_URL}${url}` : url, file);
        let recorded = false;
        for (const job of waiting) recorded = recordJob(job, file.uri) || recorded;
        // Its rows went while it was downloading — the account's access ended
        // and the check removed that series or lesson. Nothing would ever
        // point at this file again.
        if (!recorded) deleteUnusedMedia([key]);
      } catch {
        failed += waiting.length;
      }
      for (let i = 0; i < waiting.length; i++) onFile();
    },
  );
  return failed;
}

/**
 * Fetch the missing files of one series or lesson. Skipped (returns -1) when
 * that item is already being fetched — by a «تحميل» press or by the sync.
 */
async function downloadItem(
  kind: DownloadKind,
  id: number,
  opts: { refresh: boolean; onFile?: () => void; stale?: () => boolean },
): Promise<{ failed: number; total: number } | null> {
  const key = itemKey(kind, id);
  if (inFlight.has(key)) return null;
  inFlight.add(key);
  bump();
  try {
    if (opts.refresh) {
      if (kind === "series") await refreshSeriesRows(id, opts.stale);
      else await refreshLessonSigns(id, opts.stale);
    }
    // Read now, not when the sync planned its run: a «تحميل» press may have
    // fetched part of this item in the meantime.
    const jobs = jobsFor(kind, id);
    const failed = await fetchJobs(
      jobs,
      () => {
        opts.onFile?.();
        bump();
      },
      opts.stale,
    );
    return { failed, total: jobs.length };
  } finally {
    inFlight.delete(key);
    bump();
  }
}

export type DownloadResult = "done" | "partial" | "offline" | "busy";

/**
 * «تحميل» on a series or lesson card: keep it on this phone from now on, and
 * fetch it right away — even while a sync is busy with something else, so the
 * candidate never waits behind the car series downloading by themselves.
 * The question / sign list is re-read from the server first: it is only kept
 * up to date for items the phone keeps, so it may be stale or missing.
 */
export async function requestDownload(
  kind: DownloadKind,
  id: number,
): Promise<DownloadResult> {
  markWanted(kind, id);
  // Signed out while the list was on its way: it belongs to the account that
  // left (see syncEpoch), and the download pauses there.
  const stale = staleSince(syncEpoch);
  try {
    const r = await downloadItem(kind, id, { refresh: true, stale });
    if (r === null) return "busy";
    if (r.failed === 0) return "done";
    return r.failed === r.total ? "offline" : "partial";
  } catch {
    // The list could not be fetched — no connection, or the server is down.
    return "offline";
  }
}

/**
 * Step 4 of a sync: the missing files of every series and lesson the phone
 * keeps, then the lesson covers and folder icons. Item by item, in the order
 * the pages list them, car first — so series 1 is whole, corrections included,
 * before series 2 starts (owner request 2026-12-02). Returns how many failed.
 */
async function downloadKept(
  report: (p: SyncProgress) => void,
  // True once the account changed under this run (syncEpoch): stop between
  // items — what is left belongs to the next run, which starts right after.
  stale: () => boolean = () => false,
): Promise<number> {
  const items: { kind: DownloadKind; id: number; files: number }[] = [];
  for (const { id } of db.getAllSync<{ id: number }>(
    `SELECT s.id FROM series s
      WHERE s.locked = 0 AND ${WANTED_SERIES}
        AND EXISTS (SELECT 1 FROM questions q
                     WHERE q.series_id = s.id AND ${QUESTION_MISSING})
      ORDER BY CASE s.category WHEN 'B' THEN 0 ELSE 1 END, s.category,
               s.order_num`,
  )) {
    items.push({ kind: "series", id, files: seriesJobs(id).length });
  }
  for (const { id } of db.getAllSync<{ id: number }>(
    `SELECT l.id FROM lessons l
      WHERE l.locked = 0 AND ${WANTED_LESSON}
        AND EXISTS (SELECT 1 FROM lesson_signs g
                     WHERE g.lesson_id = l.id AND ${SIGN_MISSING})
      ORDER BY l.category_id, l.order_num`,
  )) {
    items.push({ kind: "lesson", id, files: lessonJobs(id).length });
  }
  const artwork = artworkJobs();

  const total = items.reduce((n, i) => n + i.files, 0) + artwork.length;
  let done = 0;
  let failed = 0;
  const step = (n = 1) => {
    done = Math.min(done + n, total);
    report({ phase: "media", done, total });
  };
  report({ phase: "media", done, total });

  for (const item of items) {
    if (stale()) break;
    const r = await downloadItem(item.kind, item.id, {
      refresh: false,
      onFile: () => step(),
      stale,
    });
    // Already being fetched by a «تحميل» press, which reports for itself.
    if (r === null) step(item.files);
    else failed += r.failed;
  }
  if (!stale()) failed += await fetchJobs(artwork, () => step(), stale);
  // A question counts as downloaded only when all its files are on disk.
  db.runSync(`UPDATE questions SET downloaded = 1 WHERE ${QUESTION_COMPLETE}`);
  return failed;
}

/** Files the phone should hold and does not: kept items + covers and icons. */
function keptFilesMissing(): number {
  return (
    db.getFirstSync<{ n: number }>(
      `SELECT (SELECT COUNT(*) FROM questions q JOIN series s ON s.id = q.series_id
                WHERE ${WANTED_SERIES} AND ${QUESTION_MISSING})
            + (SELECT COUNT(*) FROM lesson_signs g JOIN lessons l ON l.id = g.lesson_id
                WHERE ${WANTED_LESSON} AND ${SIGN_MISSING})
            + (SELECT COUNT(*) FROM lessons
                WHERE image_key IS NOT NULL AND image_path IS NULL)
            + (SELECT COUNT(*) FROM lesson_categories
                WHERE icon_key IS NOT NULL AND icon_path IS NULL) AS n`,
    )?.n ?? 0
  );
}

/**
 * Why the last sync failed, for the repair screen. Null once one succeeds.
 * A network drop and a bug in this file are not the same thing and must not
 * read the same to the person holding the phone.
 */
let lastError: string | null = null;

export function lastSyncError(): string | null {
  return lastError;
}

let retryTimer: ReturnType<typeof setTimeout> | null = null;
let retryDelay = RETRY_FIRST_MS;

/** After a run: arm the automatic retry if it ended short, disarm it if not. */
function scheduleRetry(result: SyncResult): void {
  // The account changed mid-run: the run for the new one is already queued and
  // decides for itself. Nothing failed, so nothing to retry.
  if (result === "superseded") return;
  if (result === "synced" || result === "up-to-date") {
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = null;
    retryDelay = RETRY_FIRST_MS;
    return;
  }
  if (retryTimer) return; // one is already waiting
  const delay = retryDelay;
  retryDelay = Math.min(retryDelay * 2, RETRY_MAX_MS);
  retryTimer = setTimeout(() => {
    retryTimer = null;
    // Not in the background, not during a quiz: syncIfDue picks it up the
    // moment the app is back on screen or the quiz is over, because a failed
    // run with no retry waiting is due at once.
    if (AppState.currentState !== "active" || holds > 0) return;
    void runSync();
  }, delay);
}

/* ---------------- The automatic check (owner request 2026-12-13) --------- */

// Open quizzes (QuizRunner). Automatic checks wait while one is on screen, so
// a series never changes under a candidate in the middle of it. Account
// changes, the repair button and «تحميل» presses are not held: the person
// asked for those.
let holds = 0;

/** Hold automatic checks while a quiz is open. Returns the release. */
export function holdAutoSync(): () => void {
  holds += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    holds -= 1;
  };
}

/**
 * Run a check if one is due: called every AUTO_TICK_MS while the app is
 * signed in (startAutoSync) and on coming back to the app (`foreground`).
 * Due = the last good check is a minute old. After a run that ended short the
 * retry schedule above decides instead (backing off to 5 minutes, so a phone
 * with no connection is not hammered) — the timer only steps in when that
 * retry came due while the app was in the background or a quiz was open, and
 * was skipped.
 */
export function syncIfDue(opts: { foreground?: boolean } = {}): void {
  if (running || holds > 0 || AppState.currentState !== "active") return;
  const failed =
    outcome.lastResult === "offline" || outcome.lastResult === "partial";
  if (failed) {
    // Coming back to the app is the moment the connection is most likely to
    // have returned, so that retries at once, whatever the schedule says.
    if (opts.foreground || retryTimer === null) void runSync();
    return;
  }
  const last = getMeta("last_sync");
  if (last && Date.now() - new Date(last).getTime() < AUTO_SYNC_MS) return;
  void runSync();
}

let autoTimer: ReturnType<typeof setInterval> | null = null;

/**
 * The once-a-minute check while the app is open on screen. Started by the
 * signed-in layout; returns the stop. In the background it does nothing
 * (syncIfDue checks AppState), so it costs no battery or data there.
 */
export function startAutoSync(): () => void {
  if (autoTimer) clearInterval(autoTimer);
  const timer = setInterval(() => syncIfDue(), AUTO_TICK_MS);
  autoTimer = timer;
  return () => {
    clearInterval(timer);
    if (autoTimer === timer) autoTimer = null;
  };
}

/* ---------------- Access, as the server's manifest reports it ------------ */

const premiumListeners = new Set<(premium: boolean) => void>();

/**
 * Hear whether the server's latest manifest gives this account full access.
 * The auth layer re-reads the account when this disagrees with what it holds,
 * so «الوصول» and the unlock page follow by themselves when the owner opens,
 * renews or ends access. Servers before 2026-12-13 do not send it.
 */
export function onServerPremium(listener: (premium: boolean) => void): () => void {
  premiumListeners.add(listener);
  return () => {
    premiumListeners.delete(listener);
  };
}

/* ---------------- Refresh by hand (owner request 2026-12-15) -------------- */

/**
 * What a refresh reports back. "downloading" = the server was checked and the
 * new rows are in; their files are still coming, and each card shows its own
 * progress — a spinner must not sit there for the minutes a new series takes.
 */
export type RefreshResult = SyncResult | "downloading";

// Id of the latest run started. A refresh waits for a run that started AFTER
// it was pressed: one already going may have read the manifest before the
// owner published, so it cannot answer "is there anything new?".
let runSeq = 0;
let refreshWaiters: { from: number; resolve: (r: RefreshResult) => void }[] = [];

function settleRefresh(upTo: number, result: RefreshResult): void {
  if (refreshWaiters.length === 0) return;
  const waiting: typeof refreshWaiters = [];
  for (const w of refreshWaiters) {
    if (w.from <= upTo) w.resolve(result);
    else waiting.push(w);
  }
  refreshWaiters = waiting;
}

/**
 * The refresh button and pull-to-refresh on home and the series list: ask the
 * server NOW instead of waiting for the once-a-minute check. Resolves once the
 * server has answered and the new rows are stored ("downloading"), or when the
 * run ends — "offline" when there was no connection.
 *
 * Not held by holdAutoSync (the candidate asked for it), and it never moves
 * syncEpoch: a download already running is not thrown away, the fresh check
 * simply runs right after it (the same queue a sign-in uses).
 */
export function refreshNow(): Promise<RefreshResult> {
  return new Promise((resolve) => {
    refreshWaiters.push({ from: runSeq + 1, resolve });
    if (running) rerunQueued = true;
    else void runSync();
  });
}

export async function runSync(
  onProgress?: (p: SyncProgress) => void,
): Promise<SyncResult> {
  if (running) return "up-to-date";
  // Signed out: nothing to sync for (see the header). An automatic retry still
  // waiting from before the sign-out lands here and does nothing.
  if (!hasSession()) {
    settleRefresh(Number.POSITIVE_INFINITY, "superseded");
    return "superseded";
  }
  running = true;
  const runId = ++runSeq;
  let result: SyncResult = "offline";
  try {
    result = await syncOnce((p) => {
      // Rows are in, files start: what a refresh was waiting for.
      if (p.phase === "media") settleRefresh(runId, "downloading");
      onProgress?.(p);
    });
  } finally {
    running = false;
    // Recorded BEFORE the status change goes out, so a screen re-reading on it
    // never sees "finished" paired with the previous run's result.
    outcome = { ...outcome, lastResult: result };
    setStatus({ running: false, progress: null });
    scheduleRetry(result);
    // The server was reached: a video download cut short (no connection,
    // the app closed) carries on by itself.
    if (result === "synced" || result === "up-to-date" || result === "partial") {
      try {
        resumeWantedVideos();
      } catch (e) {
        console.error("[videos] resume failed:", e);
      }
    }
    // Before the re-run below: a refresh pressed DURING this run waits for
    // that one (its `from` is past this runId), not for this.
    settleRefresh(runId, result);
    if (rerunQueued) {
      rerunQueued = false;
      void runSync();
    }
  }
  return result;
}

async function syncOnce(
  onProgress?: (p: SyncProgress) => void,
): Promise<SyncResult> {
  const report = (p: SyncProgress) => {
    setStatus({ running: true, progress: p });
    onProgress?.(p);
  };
  // The account / local tables this run belongs to. Once that changes, or the
  // account signs out, every answer this run got (manifest, question lists)
  // is no longer this phone's to keep, so it stops before its next write —
  // see syncEpoch and staleSince.
  const stale = staleSince(syncEpoch);
  try {
    report({ phase: "checking", done: 0, total: 0 });

    // 1. Manifest with If-None-Match — unless the local schema gained columns
    // the last sync never filled. A guarded ALTER leaves those rows on their
    // DEFAULT, and the server would answer 304 (content unchanged) forever, so
    // the etag is ignored until one full fetch has actually repopulated them.
    const schemaStale =
      getMeta("synced_schema_version") !== String(LOCAL_SCHEMA_VERSION);
    const storedEtag = schemaStale ? null : getMeta("manifest_etag");
    const res = await apiFetch("/content/manifest", {
      headers: storedEtag ? { "If-None-Match": storedEtag } : {},
    });
    if (stale()) return "superseded";
    if (res.status === 304) {
      setMeta("last_sync", new Date().toISOString());
      // The catalogue is unchanged, but a series the candidate asked for may
      // still be missing files (the app was closed half-way, the connection
      // dropped). A 304 used to end the run here, which was fine only while
      // every file belonged to the catalogue's own all-or-nothing download.
      const failed = await downloadKept(report, stale);
      if (stale()) return "superseded";
      return failed === 0 && keptFilesMissing() === 0 ? "up-to-date" : "partial";
    }
    if (!res.ok) return "offline";
    const manifest = (await res.json()) as Manifest;
    const newEtag = res.headers.get("etag");

    await syncBrandLogo(manifest.logoKey ?? null);

    // Fetched with the token of whoever was signed in when this run started:
    // if that changed since, none of it may be written (see syncEpoch).
    if (stale()) return "superseded";
    if (typeof manifest.premium === "boolean") {
      for (const listener of premiumListeners) listener(manifest.premium);
    }

    // 2. Upsert series and prune anything absent from the manifest.
    const since = getMeta("last_sync");
    // Captured BEFORE the upsert so we can detect changed lessons afterwards.
    const localLessonState = new Map(
      db
        .getAllSync<{ id: number; updated_at: string; n: number }>(
          `SELECT l.id, l.updated_at, COUNT(s.id) AS n
             FROM lessons l LEFT JOIN lesson_signs s ON s.lesson_id = l.id
            GROUP BY l.id`,
        )
        .map((r) => [r.id, r]),
    );
    const serverIds = manifest.series.map((s) => s.id);
    // Media keys of the rows removed below because the manifest says LOCKED —
    // the account's access ended, or this phone's previous account had access
    // and this one has not. Their files go too, once the rows are gone
    // (owner decision 2026-12-14: no access = no paid content on the phone).
    const lockedKeys: string[] = [];
    db.withTransactionSync(() => {
      if (serverIds.length === 0) {
        db.runSync("DELETE FROM questions");
        db.runSync("DELETE FROM series");
      } else {
        const ph = serverIds.map(() => "?").join(",");
        db.runSync(
          `DELETE FROM questions WHERE series_id NOT IN (${ph})`,
          ...serverIds,
        );
        db.runSync(`DELETE FROM series WHERE id NOT IN (${ph})`, ...serverIds);
      }
      for (const s of manifest.series) {
        db.runSync(
          `INSERT INTO series
             (id, title, order_num, is_premium, locked, question_count, category)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             title = excluded.title,
             order_num = excluded.order_num,
             is_premium = excluded.is_premium,
             locked = excluded.locked,
             question_count = excluded.question_count,
             category = excluded.category`,
          s.id,
          s.title,
          s.orderNum,
          s.isPremium ? 1 : 0,
          s.locked ? 1 : 0,
          s.questionCount,
          // Older servers omit it; those installs are all car content.
          s.category ?? "B",
        );
      }
      // Locked (premium, unentitled) series keep their teaser row but no content.
      const lockedIds = manifest.series.filter((s) => s.locked).map((s) => s.id);
      if (lockedIds.length > 0) {
        const ph = lockedIds.map(() => "?").join(",");
        for (const q of db.getAllSync<{
          image_key: string;
          audio_key: string;
          correction_audio_key: string | null;
        }>(
          `SELECT image_key, audio_key, correction_audio_key FROM questions
            WHERE series_id IN (${ph})`,
          ...lockedIds,
        )) {
          lockedKeys.push(q.image_key, q.audio_key);
          if (q.correction_audio_key) lockedKeys.push(q.correction_audio_key);
        }
        db.runSync(`DELETE FROM questions WHERE series_id IN (${ph})`, ...lockedIds);
      }

      // Lesson categories: upsert + prune (teaser rows stay for locked ones).
      const catIds = manifest.lessonCategories.map((c) => c.id);
      if (catIds.length === 0) {
        // NOT lesson_blocks — that table was dropped in M4 v2. Deleting from it
        // threw "no such table" INSIDE this transaction, which rolled back the
        // series written just above and surfaced as "offline": a server with
        // series but no lessons showed an empty app.
        db.runSync("DELETE FROM lessons");
        db.runSync("DELETE FROM lesson_categories");
      } else {
        const ph = catIds.map(() => "?").join(",");
        db.runSync(
          `DELETE FROM lesson_categories WHERE id NOT IN (${ph})`,
          ...catIds,
        );
      }
      for (const c of manifest.lessonCategories) {
        db.runSync(
          `INSERT INTO lesson_categories
             (id, parent_id, title, icon_key, order_num, is_premium, locked)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             parent_id = excluded.parent_id,
             title = excluded.title,
             icon_path = CASE WHEN lesson_categories.icon_key = excluded.icon_key
                              THEN lesson_categories.icon_path ELSE NULL END,
             icon_key = excluded.icon_key,
             order_num = excluded.order_num,
             is_premium = excluded.is_premium,
             locked = excluded.locked`,
          c.id,
          c.parentId,
          c.title,
          c.iconKey,
          c.orderNum,
          c.isPremium ? 1 : 0,
          c.locked ? 1 : 0,
        );
      }

      // Lessons: upsert + prune; locked lessons keep the row, lose the signs.
      const lessonIds = manifest.lessons.map((l) => l.id);
      if (lessonIds.length === 0) {
        db.runSync("DELETE FROM lesson_signs");
        db.runSync("DELETE FROM lessons");
      } else {
        const ph = lessonIds.map(() => "?").join(",");
        db.runSync(
          `DELETE FROM lesson_signs WHERE lesson_id NOT IN (${ph})`,
          ...lessonIds,
        );
        db.runSync(`DELETE FROM lessons WHERE id NOT IN (${ph})`, ...lessonIds);
      }
      for (const l of manifest.lessons) {
        const prevKey =
          db.getFirstSync<{ image_key: string | null; image_path: string | null }>(
            "SELECT image_key, image_path FROM lessons WHERE id = ?",
            l.id,
          ) ?? null;
        const newKey = l.imageKey ?? null;
        // Keep the file already on disk only while the key is unchanged; a
        // replaced cover must be re-fetched, not shown stale.
        const keptPath =
          prevKey && prevKey.image_key === newKey ? prevKey.image_path : null;
        db.runSync(
          `INSERT INTO lessons
             (id, category_id, title, order_num, updated_at, sign_count, locked,
              image_key, image_path, kind, video_count)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             category_id = excluded.category_id,
             title = excluded.title,
             order_num = excluded.order_num,
             updated_at = excluded.updated_at,
             sign_count = excluded.sign_count,
             locked = excluded.locked,
             image_key = excluded.image_key,
             image_path = excluded.image_path,
             kind = excluded.kind,
             video_count = excluded.video_count`,
          l.id,
          l.categoryId,
          l.title,
          l.orderNum,
          l.updatedAt,
          l.signCount,
          l.locked ? 1 : 0,
          newKey,
          keptPath,
          // Older servers omit these; those installs are all sign lessons.
          l.kind ?? "SIGNS",
          l.videoCount ?? 0,
        );
      }
      const lockedLessonIds = manifest.lessons
        .filter((l) => l.locked)
        .map((l) => l.id);
      if (lockedLessonIds.length > 0) {
        const ph = lockedLessonIds.map(() => "?").join(",");
        for (const g of db.getAllSync<{ image_key: string; audio_key: string | null }>(
          `SELECT image_key, audio_key FROM lesson_signs WHERE lesson_id IN (${ph})`,
          ...lockedLessonIds,
        )) {
          lockedKeys.push(g.image_key);
          if (g.audio_key) lockedKeys.push(g.audio_key);
        }
        db.runSync(
          `DELETE FROM lesson_signs WHERE lesson_id IN (${ph})`,
          ...lockedLessonIds,
        );
      }
    });

    // The files of what was just locked, then the videos: a lesson locked or
    // deleted takes its videos off the phone, and an account without access
    // loses its paid «الدروس النظرية» (that list is not in the manifest, so
    // the manifest's `premium` is what says so). Covers and folder icons stay:
    // they are the padlocked cards' pictures. Outside the transaction above on
    // purpose — file deletes must never be able to roll the catalogue back
    // (the 2026-09-11 lesson). Nor fail the sync: a picture or sound left
    // behind costs only space (no row points at it any more), and the videos
    // are looked at again by the next check.
    try {
      deleteUnusedMedia(lockedKeys);
    } catch (e) {
      console.error("[sync] removing locked files failed:", e);
    }
    try {
      pruneVideos({ premium: manifest.premium });
    } catch (e) {
      console.error("[videos] prune failed:", e);
    }

    // 3. Fetch changed questions per unlocked series the phone KEEPS
    //    (updatedAt > last_sync); fall back to a full fetch when the local count
    //    drifts (covers deletions). A series nobody pressed «تحميل» on is
    //    skipped: requestDownload reads its full list fresh when that happens.
    const wantedSeries = new Set(
      db
        .getAllSync<{ id: number }>(`SELECT s.id FROM series s WHERE ${WANTED_SERIES}`)
        .map((r) => r.id),
    );
    const unlocked = manifest.series.filter(
      (s) => !s.locked && wantedSeries.has(s.id),
    );
    report({ phase: "data", done: 0, total: unlocked.length });
    let fetched = 0;
    for (const s of unlocked) {
      const query = since ? `?since=${encodeURIComponent(since)}` : "";
      const { questions } = await api<{ questions: ApiQuestion[] }>(
        `/content/series/${s.id}/questions${query}`,
      );
      if (stale()) return "superseded";
      upsertQuestions(questions);
      const local =
        db.getFirstSync<{ n: number }>(
          "SELECT COUNT(*) AS n FROM questions WHERE series_id = ?",
          s.id,
        )?.n ?? 0;
      if (local !== s.questionCount) await refreshSeriesRows(s.id, stale);
      fetched += 1;
      report({ phase: "data", done: fetched, total: unlocked.length });
    }

    // 3b. Signs of new/changed lessons the phone keeps (full list per lesson).
    const wantedLessons = new Set(
      db
        .getAllSync<{ id: number }>(`SELECT l.id FROM lessons l WHERE ${WANTED_LESSON}`)
        .map((r) => r.id),
    );
    for (const l of manifest.lessons.filter(
      (x) => !x.locked && wantedLessons.has(x.id),
    )) {
      const prev = localLessonState.get(l.id);
      const changed =
        !prev || prev.updated_at !== l.updatedAt || prev.n !== l.signCount;
      if (stale()) return "superseded";
      if (changed) await refreshLessonSigns(l.id, stale);
    }
    if (stale()) return "superseded";

    // 4. The files of everything the phone keeps.
    const failed = await downloadKept(report, stale);

    // The tag below says "this phone holds THIS manifest". Saved after the
    // account changed, it would be a lie the server then confirms with 304s.
    if (stale()) return "superseded";

    // 5. Flip the local version ONLY when every kept file is on disk.
    if (failed === 0 && keptFilesMissing() === 0) {
      lastError = null;
      setMeta("content_version", String(manifest.version));
      if (newEtag) setMeta("manifest_etag", newEtag);
      setMeta("last_sync", new Date().toISOString());
      // Only now are the new columns actually populated from the server.
      setMeta("synced_schema_version", String(LOCAL_SCHEMA_VERSION));
      return "synced";
    }
    lastError = null;
    return "partial";
  } catch (e) {
    // The account changed and the old one's requests started failing (a paid
    // list asked for without a token answers 403): not an error worth showing
    // or retrying — the run for the new account is already queued.
    if (stale()) return "superseded";
    // Every failure used to return "offline" silently, so a SQL error in this
    // file was indistinguishable from a dead connection — and the repair button
    // told the user to check their internet while the real fault was local.
    // The message is cheap and shows up in `adb logcat`.
    console.error("[sync] failed:", e);
    lastError = e instanceof Error ? e.message : String(e);
    return "offline";
  }
}

export function hasLocalContent(): boolean {
  return getMeta("content_version") !== null;
}

// Repair button ("إعادة تحميل المحتوى"): wipe ALL local content + downloaded
// media, then run a full resync from scratch. Attempts are preserved — they are
// the user's own history and may still be unsynced.
export async function wipeAndResync(
  onProgress?: (p: SyncProgress) => void,
): Promise<SyncResult> {
  // A run still going was planned against the tables about to be wiped: stop
  // it, and wait until it has — runSync ignores a call while one is running,
  // so the resync below would otherwise silently not happen. Moved on every
  // pass, so a run that slips in meanwhile (a queued re-run, the minute
  // check) stops at its first step too.
  syncEpoch += 1;
  while (running) {
    syncEpoch += 1;
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  db.withTransactionSync(() => {
    db.runSync("DELETE FROM questions");
    db.runSync("DELETE FROM series");
    db.runSync("DELETE FROM lesson_signs");
    db.runSync("DELETE FROM lessons");
    db.runSync("DELETE FROM lesson_categories");
    // Forget sync bookkeeping so the next run refetches everything.
    db.runSync(
      "DELETE FROM meta WHERE key IN ('content_version','manifest_etag','last_sync')",
    );
  });

  // Delete downloaded media so files are re-fetched (frees stale/corrupt files).
  try {
    const mediaDir = new Directory(Paths.document, "media");
    if (mediaDir.exists) mediaDir.delete();
  } catch {
    // ignore — sync re-downloads whatever is missing
  }

  return runSync(onProgress);
}
