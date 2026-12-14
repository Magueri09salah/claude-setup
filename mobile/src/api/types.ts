import type { SessionUser } from "./client";

export interface LoginResponse {
  user: SessionUser;
  accessToken: string;
  refreshToken: string;
  /** Present when a linkToken was sent (see AuthContext pending link). */
  link?: LinkResult;
}

export type SocialProvider = "google" | "apple";

/** What happened to a pending Google/Apple link at sign-in (api social.service). */
export type LinkResult =
  | "linked"
  | "already_linked"
  | "other_account"
  | "taken"
  | "expired"
  | "not_allowed";

/** POST /auth/google and /auth/apple. */
export type SocialSignInResponse =
  | ({ status: "signed_in" } & LoginResponse)
  | {
      status: "needs_phone";
      provider: SocialProvider;
      email: string | null;
      signupToken: string;
    };

/** Moroccan licence categories: B = car, A = moto, C = truck, D = bus. */
export type LicenceCategory = "B" | "A" | "C" | "D";

export interface ManifestSeries {
  id: number;
  title: string;
  orderNum: number;
  isPremium: boolean;
  locked: boolean;
  questionCount: number;
  category?: LicenceCategory;
}

export interface ManifestCategory {
  id: number;
  parentId: number | null;
  title: string;
  iconKey: string | null;
  orderNum: number;
  isPremium: boolean;
  locked: boolean;
}

export interface ManifestLesson {
  id: number;
  categoryId: number;
  title: string;
  imageKey?: string | null;
  kind?: "SIGNS" | "VIDEOS";
  orderNum: number;
  updatedAt: string;
  signCount: number;
  videoCount?: number;
  locked: boolean;
}

/**
 * /content/lessons/:id/videos. Downloaded only when «تحميل» is pressed
 * (2026-12-13), with a fresh `url` asked for at that moment.
 */
export interface ApiLessonVideo {
  id: number;
  lessonId: number;
  orderNum: number;
  title: string;
  sizeBytes: number | null;
  url: string;
  /**
   * The square card's picture, signed like the video (2026-11-30). Optional
   * because a server not yet redeployed does not send it; null/absent = the
   * card shows the lesson's own cover.
   */
  thumbUrl?: string | null;
}

/** A الدروس النظرية video (/content/practical-videos). */
export interface ApiPracticalVideo {
  id: number;
  orderNum: number;
  title: string;
  sizeBytes: number | null;
  /**
   * null when `locked` — the API mints a video url only for a candidate who is
   * entitled to it (owner decision 2026-09-25, gated like the exam series).
   */
  url: string | null;
  /** Always sent when the video has one, locked or not: it is the teaser. */
  thumbUrl: string | null;
  locked: boolean;
  /**
   * Paid or free, whoever asks — a downloaded paid video leaves the phone
   * with the account. Optional: servers before 2026-12-13 do not send it
   * (the app then treats the video as paid).
   */
  isPremium?: boolean;
}

export interface Manifest {
  version: number;
  /**
   * Whether this account has full access right now, by the server's own
   * check. Optional: servers before 2026-12-13 do not send it.
   */
  premium?: boolean;
  /**
   * The logo the owner set in the panel, or null for the one bundled in the
   * binary. Optional so an app talking to an older API still parses.
   */
  logoKey?: string | null;
  series: ManifestSeries[];
  lessonCategories: ManifestCategory[];
  lessons: ManifestLesson[];
}

export interface ApiSign {
  id: number;
  lessonId: number;
  orderNum: number;
  name: string;
  imageKey: string;
  audioKey: string | null;
}

export interface ApiQuestion {
  id: number;
  seriesId: number;
  orderNum: number;
  answersCount: number;
  correctAnswers: number[];
  imageKey: string;
  audioKey: string;
  correctionText: string | null;
  correctionAudioKey: string | null;
  /** true = the admin hid it; the review screen must not show it. */
  correctionHidden: boolean;
  /** true = hide only the voice-over, keep the written explanation. */
  correctionAudioHidden: boolean;
  updatedAt: string;
}
