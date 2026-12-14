import { db, type LicenceCategory, type QuestionRow } from "./index";

/**
 * Every exam question has four answers. The admin editor was fixed at four
 * on 2026-09-15, but rows synced before that still carry 2 or 3 — and a
 * three-button grid under a picture showing four options is simply wrong.
 * Pinned here because fromRow is the one funnel every loader below uses.
 */
const ANSWERS_COUNT = 4;

export interface LocalQuestion {
  id: number;
  seriesId: number;
  orderNum: number;
  answersCount: number;
  correctAnswers: number[];
  imagePath: string | null;
  audioPath: string | null;
  // Shown only in the end-of-quiz review, never while answering.
  correctionText: string | null;
  correctionAudioPath: string | null;
  /** The admin hid this question's correction — the review must not show it. */
  correctionHidden: boolean;
  /** Hide only the voice-over; the written explanation still shows. */
  correctionAudioHidden: boolean;
}

function fromRow(r: QuestionRow): LocalQuestion {
  return {
    id: r.id,
    seriesId: r.series_id,
    orderNum: r.order_num,
    answersCount: ANSWERS_COUNT,
    correctAnswers: JSON.parse(r.correct_answers) as number[],
    imagePath: r.image_path,
    audioPath: r.audio_path,
    correctionText: r.correction_text,
    correctionAudioPath: r.correction_audio_path,
    correctionHidden: r.correction_hidden === 1,
    correctionAudioHidden: r.correction_audio_hidden === 1,
  };
}

// Downloaded questions only — media must be on disk to play (quiz-engine skill).
// Never a LOCKED series': its rows may still be on the phone for a moment
// after another account signs in (the engine's claimLocalContent), and the
// list's padlock is not the only way to reach this screen (a deep link is).
export function loadSeriesQuestions(seriesId: number): LocalQuestion[] {
  const rows = db.getAllSync<QuestionRow>(
    `SELECT q.* FROM questions q
       JOIN series s ON s.id = q.series_id
      WHERE q.series_id = ? AND q.downloaded = 1 AND s.locked = 0
      ORDER BY q.order_num ASC`,
    seriesId,
  );
  return rows.map(fromRow);
}

export function getQuestionById(id: number): LocalQuestion | null {
  const row = db.getFirstSync<QuestionRow>(
    "SELECT * FROM questions WHERE id = ?",
    id,
  );
  return row ? fromRow(row) : null;
}

// Random downloaded questions from one licence's unlocked series — the mock
// exam. Scoped to a category (car by default): drawing across every licence
// would put moto and truck questions into a car candidate's exam.
export function loadMockQuestions(
  limit: number,
  category: LicenceCategory = "B",
): LocalQuestion[] {
  const rows = db.getAllSync<QuestionRow>(
    `SELECT q.* FROM questions q
       JOIN series s ON s.id = q.series_id
      WHERE q.downloaded = 1 AND s.locked = 0 AND s.category = ?
      ORDER BY RANDOM()
      LIMIT ?`,
    category,
    limit,
  );
  return rows.map(fromRow);
}

/** Playable (fully downloaded) questions per series, in one query. */
export function downloadedCountsBySeries(): Map<number, number> {
  const rows = db.getAllSync<{ series_id: number; n: number }>(
    `SELECT series_id, COUNT(*) AS n FROM questions
      WHERE downloaded = 1 GROUP BY series_id`,
  );
  return new Map(rows.map((r) => [r.series_id, r.n]));
}
