import { Directory, File, Paths } from "expo-file-system";
import * as LegacyFileSystem from "expo-file-system/legacy";
import { useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { ApiError, hasSession } from "../api/client";
import type { ApiLessonVideo, ApiPracticalVideo } from "../api/types";
import { getLessonVideos, getPracticalVideos } from "../api/videos";
import { API_URL } from "../config";
import { db } from "../db";

/*
 * VIDEOS ARE DOWNLOADED ON REQUEST and play from the phone (owner decision
 * 2026-12-13, both sections: «الدروس النظرية» on home and the video lessons
 * of «الدروس التطبيقية»). Nothing downloads by itself, and a video cannot be
 * watched before its «تحميل» — there is no streaming any more.
 *
 * FILES: `<source>_<id>.mp4` and its picture `<source>_<id>.poster`, in
 * videos/. On iPhone that folder is under Caches, where Apple wants content
 * that can be downloaded again: Documents is copied into the iCloud backup,
 * and these files are hundreds of MB. iOS may empty Caches when the phone is
 * nearly full; the card then simply shows «تحميل» again. Android keeps them
 * with the app's own files. Never under media/, so the repair button
 * («إعادة تحميل المحتوى») leaves them alone.
 *
 * The `videos` TABLE is each list as last seen online, so the pages open —
 * and downloaded videos play — without a connection.
 *
 * ACCESS (owner decision 2026-12-14): signing out deletes nothing — running
 * downloads pause (pauseVideoDownloads) and the same account finds every
 * video where it was. Paid videos leave the phone when the account's access
 * ends, or when another account without access signs in on this phone
 * (pruneVideos, after each check; lockVideosForAnotherAccount meanwhile).
 */

export type VideoSource = "practical" | "lesson";

/** One card of a video list: the server's when online, the phone's copy when not. */
export interface VideoCard {
  id: number;
  title: string;
  sizeBytes: number | null;
  locked: boolean;
  /**
   * The server's signed picture — online only. Offline, a downloaded video
   * shows the copy saved with it (videoPicture).
   */
  thumbUrl: string | null;
}

interface VideoRow {
  source: VideoSource;
  id: number;
  lesson_id: number | null;
  order_num: number;
  title: string;
  size_bytes: number | null;
  is_premium: number;
  locked: number;
  wanted: number;
}

// Two at a time: each one is a large file, and one finishing before the next
// starts beats ten crawling together. A waiting video also asks for its link
// only when its turn comes, so the 15-minute link never runs out in a queue.
const MAX_PARALLEL = 2;
// Left free on the phone after a download, so it never fills up completely.
const SPACE_MARGIN_BYTES = 50 * 1024 * 1024;
// A download cut short is picked up again by itself after a sync that reached
// the server — but at most this many times per launch, so a video that keeps
// failing (a broken file on the server) cannot download hundreds of MB again
// every minute. A tap on the card always tries.
const AUTO_TRIES_MAX = 3;

/* ---------------- Files ---------------- */

let folder: Directory | null = null;

function videoDir(): Directory {
  folder ??= new Directory(
    Platform.OS === "ios" ? Paths.cache : Paths.document,
    "videos",
  );
  // Checked every time: iOS may have emptied Caches since.
  if (!folder.exists) folder.create();
  return folder;
}

const keyOf = (source: VideoSource, id: number) => `${source}_${id}`;

function videoFile(source: VideoSource, id: number): File {
  return new File(videoDir(), `${keyOf(source, id)}.mp4`);
}

/** Where the bytes go until the file is whole and checked. */
function partFile(source: VideoSource, id: number): File {
  return new File(videoDir(), `${keyOf(source, id)}.mp4.part`);
}

function posterFile(source: VideoSource, id: number): File {
  return new File(videoDir(), `${keyOf(source, id)}.poster`);
}

/** Local-storage links are relative (dev); resolve them against the API host. */
function absolute(url: string): string {
  return url.startsWith("/") ? `${API_URL}${url}` : url;
}

let downloaded: Set<string> | null = null;

/** Videos whose whole file is on the phone, read from the folder once. */
function downloadedKeys(): Set<string> {
  if (downloaded === null) {
    downloaded = new Set();
    try {
      for (const entry of videoDir().list()) {
        if (entry instanceof File && entry.name.endsWith(".mp4")) {
          downloaded.add(entry.name.slice(0, -".mp4".length));
        }
      }
    } catch {
      // An unreadable folder reads as nothing downloaded: «تحميل» starts over.
    }
  }
  return downloaded;
}

/**
 * Takes a video off the phone. A download of it still running is cancelled
 * first: the end of fetchVideo then finds it not allowed and drops the part.
 */
function deleteFiles(source: VideoSource, id: number): void {
  void tasks
    .get(keyOf(source, id))
    ?.cancelAsync()
    .catch(() => undefined);
  for (const file of [
    videoFile(source, id),
    partFile(source, id),
    posterFile(source, id),
  ]) {
    try {
      if (file.exists) file.delete();
    } catch {
      // Tried again at the next prune.
    }
  }
  downloadedKeys().delete(keyOf(source, id));
}

/* ---------------- What the cards show ---------------- */

/** Downloads under way: `started` = past the queue; progress 0–1, null = unknown size. */
const active = new Map<string, { started: boolean; progress: number | null }>();
/** Videos whose last try found no connection, for the card's wording. */
const noConnection = new Set<string>();
const autoTries = new Map<string, number>();

let version = 0;
const listeners = new Set<() => void>();

function notify(): void {
  version += 1;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Re-renders the caller whenever a video's download state changes. */
export function useVideoDownloads(): number {
  return useSyncExternalStore(subscribe, () => version);
}

export type VideoState =
  | { kind: "downloaded" }
  | { kind: "queued" }
  | { kind: "downloading"; progress: number | null }
  /** «تحميل» was pressed, the file is not whole yet — it carries on by itself. */
  | { kind: "interrupted"; noConnection: boolean }
  | { kind: "none" };

export function videoState(source: VideoSource, id: number): VideoState {
  const key = keyOf(source, id);
  if (downloadedKeys().has(key)) return { kind: "downloaded" };
  const run = active.get(key);
  if (run) {
    return run.started
      ? { kind: "downloading", progress: run.progress }
      : { kind: "queued" };
  }
  if (wantedKeys().has(key)) {
    return { kind: "interrupted", noConnection: noConnection.has(key) };
  }
  return { kind: "none" };
}

let wanted: Set<string> | null = null;

/**
 * «تحميل» pressed, file not whole yet — kept in the table so it survives the
 * app closing, read into memory because every card asks on every re-render.
 */
function wantedKeys(): Set<string> {
  wanted ??= new Set(
    db
      .getAllSync<{ source: VideoSource; id: number }>(
        "SELECT source, id FROM videos WHERE wanted = 1",
      )
      .map((r) => keyOf(r.source, r.id)),
  );
  return wanted;
}

function setWanted(source: VideoSource, id: number, value: boolean): void {
  db.runSync(
    "UPDATE videos SET wanted = ? WHERE source = ? AND id = ?",
    value ? 1 : 0,
    source,
    id,
  );
  wanted = null; // re-read: the row may not exist
}

/* ---------------- The lists ---------------- */

/**
 * Moved when the account leaves the phone or another one arrives. A list or a
 * file asked for before that belongs to whoever was there then (the sync had
 * the same bug with its manifest tag, see the engine's syncEpoch).
 */
let accountEpoch = 0;

/**
 * An answer that is not this phone's to keep: asked for before the account
 * changed, or arriving after a sign-out. The server answers a request with no
 * token as a GUEST (for the 1.0.1 apps), so a list read after a sign-out marks
 * every paid video locked — remembered, it would delete them.
 */
function staleAnswer(epoch: number): boolean {
  return epoch !== accountEpoch || !hasSession();
}

class StaleAnswer extends Error {}

interface ListRow {
  id: number;
  orderNum: number;
  title: string;
  sizeBytes: number | null;
  isPremium: boolean;
  locked: boolean;
}

function remember(
  source: VideoSource,
  lessonId: number | null,
  rows: ListRow[],
): void {
  const keep = new Set(rows.map((r) => r.id));
  const gone = db
    .getAllSync<{ id: number }>(
      "SELECT id FROM videos WHERE source = ? AND lesson_id IS ?",
      source,
      lessonId,
    )
    .map((r) => r.id)
    .filter((id) => !keep.has(id));
  db.withTransactionSync(() => {
    for (const id of gone) {
      db.runSync("DELETE FROM videos WHERE source = ? AND id = ?", source, id);
    }
    for (const r of rows) {
      // `wanted` is the phone's own and survives the server's answer.
      db.runSync(
        `INSERT INTO videos
           (source, id, lesson_id, order_num, title, size_bytes, is_premium, locked)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(source, id) DO UPDATE SET
           lesson_id = excluded.lesson_id,
           order_num = excluded.order_num,
           title = excluded.title,
           size_bytes = excluded.size_bytes,
           is_premium = excluded.is_premium,
           locked = excluded.locked`,
        source,
        r.id,
        lessonId,
        r.orderNum,
        r.title,
        r.sizeBytes,
        r.isPremium ? 1 : 0,
        r.locked ? 1 : 0,
      );
    }
  });
  wanted = null; // rows may have gone
  // Deleted in the panel, or not open to this account (any more): off the phone.
  for (const id of gone) deleteFiles(source, id);
  for (const r of rows) {
    if (r.locked) {
      deleteFiles(source, r.id);
      setWanted(source, r.id, false);
    }
  }
  notify();
}

/** «الدروس النظرية» from the server, remembered for when there is no connection. */
export async function loadPracticalVideos(): Promise<ApiPracticalVideo[]> {
  const epoch = accountEpoch;
  const { videos } = await getPracticalVideos();
  if (staleAnswer(epoch)) throw new StaleAnswer();
  remember(
    "practical",
    null,
    videos.map((v) => ({
      id: v.id,
      orderNum: v.orderNum,
      title: v.title,
      sizeBytes: v.sizeBytes,
      // Servers before 2026-12-13 do not say: counted as paid, so it leaves
      // the phone with the account rather than staying by mistake.
      isPremium: v.isPremium ?? true,
      locked: v.locked,
    })),
  );
  return videos;
}

/** One video lesson's list, remembered for when there is no connection. */
export async function loadLessonVideos(
  lessonId: number,
): Promise<ApiLessonVideo[]> {
  const epoch = accountEpoch;
  let videos: ApiLessonVideo[];
  try {
    ({ videos } = await getLessonVideos(lessonId));
  } catch (e) {
    // The server no longer opens this lesson to the account: what it
    // downloaded goes now, not at the next sync.
    if (e instanceof ApiError && e.status === 403 && !staleAnswer(epoch)) {
      for (const { id } of db.getAllSync<{ id: number }>(
        "SELECT id FROM videos WHERE source = 'lesson' AND lesson_id = ?",
        lessonId,
      )) {
        deleteFiles("lesson", id);
        setWanted("lesson", id, false);
      }
      notify();
    }
    throw e;
  }
  if (staleAnswer(epoch)) throw new StaleAnswer();
  remember(
    "lesson",
    lessonId,
    videos.map((v) => ({
      id: v.id,
      orderNum: v.orderNum,
      title: v.title,
      sizeBytes: v.sizeBytes,
      // As paid as its lesson's folder: pruneVideos reads that from the
      // lessons table, which the sync keeps.
      isPremium: false,
      locked: false,
    })),
  );
  return videos;
}

/** The phone's copy of a list, for when the server cannot be reached. */
export function savedVideos(
  source: VideoSource,
  lessonId: number | null,
): VideoCard[] {
  return db
    .getAllSync<VideoRow>(
      "SELECT * FROM videos WHERE source = ? AND lesson_id IS ? ORDER BY order_num, id",
      source,
      lessonId,
    )
    .map((r) => ({
      id: r.id,
      title: r.title,
      sizeBytes: r.size_bytes,
      locked: r.locked === 1,
      thumbUrl: null,
    }));
}

/** A card's picture: the server's while online, else the one saved with the video. */
export function videoPicture(
  source: VideoSource,
  card: VideoCard,
): string | null {
  if (card.thumbUrl) return card.thumbUrl;
  if (!downloadedKeys().has(keyOf(source, card.id))) return null;
  const poster = posterFile(source, card.id);
  return poster.exists ? poster.uri : null;
}

/** "85 MB" — the size the «تحميل» chip announces. */
export function formatVideoSize(bytes: number | null): string | null {
  if (bytes === null || bytes <= 0) return null;
  return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;
}

/* ---------------- Playing ---------------- */

export type Playback =
  | { kind: "ready"; title: string; uri: string }
  | { kind: "locked" }
  | { kind: "missing"; title: string | null };

/** The video page's question: may this phone play it, and from which file? */
export function videoForPlayback(source: VideoSource, id: number): Playback {
  const row = db.getFirstSync<VideoRow>(
    "SELECT * FROM videos WHERE source = ? AND id = ?",
    source,
    id,
  );
  if (row && !mayKeep(row)) return { kind: "locked" };
  const file = videoFile(source, id);
  if (!row || !file.exists) {
    // iOS may have emptied Caches since (the phone was nearly full): the card
    // goes back to «تحميل». Told after this render, which may be the caller's.
    if (downloadedKeys().delete(keyOf(source, id))) setTimeout(notify, 0);
    return { kind: "missing", title: row?.title ?? null };
  }
  return { kind: "ready", title: row.title, uri: file.uri };
}

/**
 * Practical videos: as the server last said. Lesson videos: their lesson
 * must be on the phone and open — the sync keeps the lessons table.
 */
function mayKeep(row: Pick<VideoRow, "source" | "locked" | "lesson_id">): boolean {
  if (row.source === "practical") return row.locked === 0;
  const lesson = db.getFirstSync<{ locked: number }>(
    "SELECT locked FROM lessons WHERE id = ?",
    row.lesson_id,
  );
  return lesson !== null && lesson.locked === 0;
}

function stillAllowed(source: VideoSource, id: number): boolean {
  const row = db.getFirstSync<VideoRow>(
    "SELECT * FROM videos WHERE source = ? AND id = ?",
    source,
    id,
  );
  return row !== null && mayKeep(row);
}

/* ---------------- Access ---------------- */

/**
 * Removes what this phone may no longer keep, after every new manifest.
 * Lesson videos follow their lesson (locked or gone = off the phone). The
 * practical list is not in the manifest, so its rows follow the manifest's
 * `premium` — this account's access: with it every one is open, without it
 * the paid ones lock and their files go. `premium` unknown (a server from
 * before 2026-12-13): practical rows are left as the list last said; reading
 * the list removes what it reports locked (remember).
 */
export function pruneVideos(opts: { premium?: boolean }): void {
  if (opts.premium === true) {
    db.runSync("UPDATE videos SET locked = 0 WHERE source = 'practical'");
  } else if (opts.premium === false) {
    db.runSync(
      "UPDATE videos SET locked = 1 WHERE source = 'practical' AND is_premium = 1",
    );
  }
  const practical =
    opts.premium === undefined ? "0" : "(source = 'practical' AND locked = 1)";
  const notAllowed = `${practical}
    OR (source = 'lesson' AND NOT EXISTS
         (SELECT 1 FROM lessons l WHERE l.id = videos.lesson_id AND l.locked = 0))`;
  const rows = db.getAllSync<{ source: VideoSource; id: number }>(
    `SELECT source, id FROM videos WHERE ${notAllowed}`,
  );
  for (const r of rows) deleteFiles(r.source, r.id);
  db.runSync(`UPDATE videos SET wanted = 0 WHERE ${notAllowed}`);
  // A lesson deleted in the panel takes its videos' rows with it.
  db.runSync(
    "DELETE FROM videos WHERE source = 'lesson' AND lesson_id NOT IN (SELECT id FROM lessons)",
  );
  wanted = null;
  notify();
}

/**
 * The account signed out (or its session ended, or it was deleted). Nothing
 * is deleted: running downloads stop where they are and stay «تحميل»-pressed,
 * so the next sign-in carries them on — Android from the byte it stopped at,
 * iPhone from the start (its partial bytes stay inside the system's download
 * service, which a cancel throws away).
 */
export function pauseVideoDownloads(): void {
  accountEpoch += 1;
  for (const task of tasks.values()) {
    void task.cancelAsync().catch(() => undefined);
  }
}

/**
 * Another account signed in on this phone (the engine's claimLocalContent).
 * The previous account's paid «الدروس النظرية» lock until this account's
 * first check says what it may watch (pruneVideos) — files kept, so one with
 * access loses nothing. Lesson videos need nothing here: their lessons were
 * just locked, and they follow them. The previous account's unfinished
 * downloads are its own requests, not this one's: dropped, never carried on
 * over this account's connection.
 */
export function lockVideosForAnotherAccount(): void {
  accountEpoch += 1;
  for (const task of tasks.values()) {
    void task.cancelAsync().catch(() => undefined);
  }
  db.runSync(
    "UPDATE videos SET locked = 1 WHERE source = 'practical' AND is_premium = 1",
  );
  for (const r of db.getAllSync<{ source: VideoSource; id: number }>(
    "SELECT source, id FROM videos WHERE wanted = 1",
  )) {
    try {
      const part = partFile(r.source, r.id);
      if (part.exists) part.delete();
    } catch {
      // Overwritten by the next «تحميل» of that video anyway.
    }
  }
  db.runSync("UPDATE videos SET wanted = 0");
  wanted = null;
  noConnection.clear();
  autoTries.clear();
  notify();
}

/* ---------------- Downloading ---------------- */

export type VideoDownloadResult =
  | "done"
  /** No connection — kept as wanted, it carries on by itself. */
  | "offline"
  /** The server sent something other than the video; tried again later. */
  | "failed"
  | "locked"
  | "missing"
  | "nospace"
  | "busy"
  | "cancelled";

const tasks = new Map<string, LegacyFileSystem.DownloadResumable>();
let slotsTaken = 0;
const waiting: (() => void)[] = [];

async function takeSlot(): Promise<void> {
  if (slotsTaken < MAX_PARALLEL) {
    slotsTaken += 1;
    return;
  }
  await new Promise<void>((resolve) => waiting.push(resolve));
}

function giveSlot(): void {
  const next = waiting.shift();
  if (next) next(); // the slot passes straight on
  else slotsTaken -= 1;
}

function reportProgress(key: string, progress: number | null): void {
  const run = active.get(key);
  if (!run) return;
  const clamped = progress === null ? null : Math.min(1, Math.max(0, progress));
  const before = run.progress === null ? -1 : Math.floor(run.progress * 100);
  const after = clamped === null ? -1 : Math.floor(clamped * 100);
  run.progress = clamped;
  // One re-render per whole percent, not one per network packet.
  if (after !== before) notify();
}

/**
 * «تحميل» on a video card. Remembered as wanted, so a download cut short —
 * no connection, the app closed — carries on by itself after the next sync
 * that reaches the server.
 */
export function downloadVideo(
  source: VideoSource,
  id: number,
  lessonId: number | null,
): Promise<VideoDownloadResult> {
  // A tap is the candidate asking again: the automatic tries start over.
  autoTries.delete(keyOf(source, id));
  return runDownload(source, id, lessonId);
}

async function runDownload(
  source: VideoSource,
  id: number,
  lessonId: number | null,
): Promise<VideoDownloadResult> {
  const key = keyOf(source, id);
  if (active.has(key)) return "busy";
  if (downloadedKeys().has(key)) return "done";
  setWanted(source, id, true);
  noConnection.delete(key);
  active.set(key, { started: false, progress: null });
  notify();
  const epoch = accountEpoch;
  await takeSlot();
  try {
    // Signed out while it waited for its turn: it stays wanted, and the next
    // sign-in carries it on.
    if (staleAnswer(epoch)) return "cancelled";
    active.set(key, { started: true, progress: null });
    notify();
    const result = await fetchVideo(source, id, lessonId, epoch, key);
    if (result === "offline") noConnection.add(key);
    if (result === "done") autoTries.delete(key);
    // Settled one way or the other: nothing left to pick up by itself.
    if (result === "done" || result === "locked" || result === "missing" || result === "nospace") {
      setWanted(source, id, false);
    }
    return result;
  } catch (e) {
    // A bug here must not leave the card spinning, nor pass for a dead
    // connection without a trace.
    console.error("[videos] download failed:", e);
    return "failed";
  } finally {
    giveSlot();
    active.delete(key);
    notify();
  }
}

async function fetchVideo(
  source: VideoSource,
  id: number,
  lessonId: number | null,
  epoch: number,
  key: string,
): Promise<VideoDownloadResult> {
  // 1. A fresh link (they last 15 minutes) and the server's word that this
  //    account may have the video. The list comes back remembered, too.
  let video:
    | { url: string | null; locked: boolean; sizeBytes: number | null; thumbUrl: string | null }
    | undefined;
  try {
    if (source === "lesson") {
      if (lessonId === null) return "missing";
      const v = (await loadLessonVideos(lessonId)).find((x) => x.id === id);
      video = v && {
        url: v.url,
        locked: false,
        sizeBytes: v.sizeBytes,
        thumbUrl: v.thumbUrl ?? null,
      };
    } else {
      const v = (await loadPracticalVideos()).find((x) => x.id === id);
      video = v && {
        url: v.url,
        locked: v.locked,
        sizeBytes: v.sizeBytes,
        thumbUrl: v.thumbUrl,
      };
    }
  } catch (e) {
    if (e instanceof StaleAnswer) return "cancelled";
    if (e instanceof ApiError && e.status === 403) return "locked";
    if (e instanceof ApiError && e.status === 404) return "missing";
    return "offline";
  }
  if (!video) return "missing";
  if (video.locked || video.url === null) return "locked";

  // 2. Android picks a cut download up where it stopped: it asks for the
  //    rest (an HTTP Range request) and appends it to the part. iOS cannot —
  //    a partial file stays inside the system's download service — so it
  //    starts over; it rarely has to, because its background session waits
  //    out a lost connection by itself. A part iOS did leave is a finished
  //    download the account signed out on before it was moved into place:
  //    good only if whole.
  const part = partFile(source, id);
  const expected = video.sizeBytes;
  let offset = part.exists ? part.size : 0;
  if (Platform.OS === "ios" && offset !== expected) offset = 0;
  if (expected !== null && offset > expected) offset = 0;
  if (offset === 0 && part.exists) part.delete();

  // 3. Room on the phone for the rest of it?
  if (expected !== null) {
    try {
      if (Paths.availableDiskSpace < expected - offset + SPACE_MARGIN_BYTES) {
        return "nospace";
      }
    } catch {
      // Unknown: try anyway — a full disk fails like a lost connection.
    }
  }

  // 4. The picture first, while its link is fresh: the video itself can take
  //    longer than the link lasts. Decoration — never a reason to fail.
  if (video.thumbUrl) {
    try {
      const poster = posterFile(source, id);
      if (poster.exists) poster.delete();
      await File.downloadFileAsync(absolute(video.thumbUrl), poster, {
        idempotent: true,
      });
    } catch {
      // The card falls back to its plain tile.
    }
  }

  // 5. The video — unless the account signed out while the picture was on
  //    its way: pauseVideoDownloads could only cancel the transfers already
  //    running, and this one would otherwise start now and run to the end.
  //    It stays wanted; the next sign-in carries it on.
  if (staleAnswer(epoch)) return "cancelled";
  if (expected === null || offset < expected) {
    const task = LegacyFileSystem.createDownloadResumable(
      absolute(video.url),
      part.uri,
      // iOS: the system's background session, so it keeps going while the
      // app is in the background. Android ignores it and needs nothing —
      // its JavaScript keeps running in the background.
      { sessionType: LegacyFileSystem.FileSystemSessionType.BACKGROUND },
      (p) => {
        // Android counts the bytes already in the part in both numbers.
        const total =
          expected ?? (p.totalBytesExpectedToWrite > 0 ? p.totalBytesExpectedToWrite : null);
        reportProgress(key, total ? p.totalBytesWritten / total : null);
      },
      // Android only (see 2): the bytes already in the part.
      offset > 0 ? String(offset) : undefined,
    );
    tasks.set(key, task);
    let result: LegacyFileSystem.FileSystemDownloadResult | undefined;
    try {
      result = await task.downloadAsync();
    } catch {
      // Connection lost mid-way. Android keeps what arrived for next time.
      return "offline";
    } finally {
      tasks.delete(key);
    }
    if (!result) {
      // Cancelled. By a sign-out: PAUSED — the bytes stay for the next
      // sign-in (pauseVideoDownloads). Otherwise the video stopped being open
      // to the account (deleteFiles) and its part goes.
      if (!staleAnswer(epoch) && part.exists) part.delete();
      return "cancelled";
    }
    // Only these replies are the bytes asked for. Anything else — an error
    // page, or the WHOLE file again in answer to a resumed request — has just
    // been written over, or on Android APPENDED to, the good part. Start clean.
    if (result.status !== (offset > 0 ? 206 : 200)) {
      if (part.exists) part.delete();
      return result.status === 404 ? "missing" : "failed";
    }
  }

  // 6. Whole — and still this account's to keep? Signed out at this very
  //    moment: kept as it is, it is moved into place at the next sign-in
  //    (step 2). Another account since: its own sign-in dropped the part.
  if (staleAnswer(epoch)) return "cancelled";
  if (!stillAllowed(source, id)) {
    if (part.exists) part.delete();
    return "cancelled";
  }
  if (!part.exists || (expected !== null && part.size !== expected)) {
    if (part.exists) part.delete();
    return "failed";
  }
  const file = videoFile(source, id);
  if (file.exists) file.delete();
  part.move(file);
  downloadedKeys().add(key);
  return "done";
}

/**
 * Downloads cut short — no connection, the app closed — carry on by
 * themselves: the sync calls this after every run that reached the server,
 * so within a minute of the connection coming back while the app is open.
 */
export function resumeWantedVideos(): void {
  const rows = db.getAllSync<{
    source: VideoSource;
    id: number;
    lesson_id: number | null;
  }>(
    "SELECT source, id, lesson_id FROM videos WHERE wanted = 1 ORDER BY source, order_num, id",
  );
  for (const r of rows) {
    const key = keyOf(r.source, r.id);
    if (active.has(key)) continue;
    if (downloadedKeys().has(key)) {
      setWanted(r.source, r.id, false);
      continue;
    }
    const tries = autoTries.get(key) ?? 0;
    if (tries >= AUTO_TRIES_MAX) continue;
    autoTries.set(key, tries + 1);
    void runDownload(r.source, r.id, r.lesson_id);
  }
}
