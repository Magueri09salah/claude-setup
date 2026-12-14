import { db } from "./index";

export interface CategoryRow {
  id: number;
  parent_id: number | null;
  title: string;
  icon_key: string | null;
  icon_path: string | null;
  order_num: number;
  is_premium: number;
  locked: number;
}

export interface LessonRow {
  id: number;
  category_id: number;
  title: string;
  order_num: number;
  updated_at: string;
  sign_count: number;
  locked: number;
  image_key: string | null;
  image_path: string | null;
  kind: LessonKind;
  video_count: number;
}

/** A lesson is either sign flashcards or a list of videos, never both. */
export type LessonKind = "SIGNS" | "VIDEOS";

export interface SignRow {
  id: number;
  lesson_id: number;
  order_num: number;
  name: string;
  image_key: string;
  audio_key: string | null;
  image_path: string | null;
  audio_path: string | null;
}

export function listTopCategories(): CategoryRow[] {
  return db.getAllSync<CategoryRow>(
    "SELECT * FROM lesson_categories WHERE parent_id IS NULL ORDER BY order_num ASC",
  );
}

export function getCategory(id: number): CategoryRow | null {
  return db.getFirstSync<CategoryRow>(
    "SELECT * FROM lesson_categories WHERE id = ?",
    id,
  );
}

export function listChildCategories(parentId: number): CategoryRow[] {
  return db.getAllSync<CategoryRow>(
    "SELECT * FROM lesson_categories WHERE parent_id = ? ORDER BY order_num ASC",
    parentId,
  );
}

export function listLessons(categoryId: number): LessonRow[] {
  return db.getAllSync<LessonRow>(
    "SELECT * FROM lessons WHERE category_id = ? ORDER BY order_num ASC",
    categoryId,
  );
}

export function getLesson(id: number): LessonRow | null {
  return db.getFirstSync<LessonRow>("SELECT * FROM lessons WHERE id = ?", id);
}

/**
 * Signs whose files are fully on disk, per lesson, in one query.
 *
 * Same rule the exam series uses (owner decision 2026-09-28): a lesson is not
 * openable until everything it needs is downloaded, otherwise it opens onto a
 * half-empty flashcard grid and looks broken.
 *
 * Audio is OPTIONAL on a sign, so a sign with no audio_key counts as ready on
 * its picture alone — requiring audio_path outright would leave those lessons
 * stuck below their total for ever.
 */
export function downloadedSignCountsByLesson(): Map<number, number> {
  const rows = db.getAllSync<{ lesson_id: number; n: number }>(
    `SELECT lesson_id, COUNT(*) AS n FROM lesson_signs
      WHERE image_path IS NOT NULL
        AND (audio_key IS NULL OR audio_path IS NOT NULL)
      GROUP BY lesson_id`,
  );
  return new Map(rows.map((r) => [r.lesson_id, r.n]));
}

// Never a LOCKED lesson's signs — same reason as loadSeriesQuestions.
export function listSigns(lessonId: number): SignRow[] {
  return db.getAllSync<SignRow>(
    `SELECT g.* FROM lesson_signs g
       JOIN lessons l ON l.id = g.lesson_id
      WHERE g.lesson_id = ? AND l.locked = 0
      ORDER BY g.order_num ASC`,
    lessonId,
  );
}

// A leaf sub-category usually holds exactly one lesson (the sign grid), so the
// mobile UI opens it directly — matching the reference app.
export function soleLessonOf(categoryId: number): LessonRow | null {
  const lessons = listLessons(categoryId);
  return lessons.length === 1 ? lessons[0]! : null;
}
