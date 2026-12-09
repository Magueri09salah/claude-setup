import type { SessionUser } from "./client";

/** Moroccan licence categories: B = car, A = moto, C = truck, D = bus. */
export type LicenceCategory = "B" | "A" | "C" | "D";

export interface Series {
  id: number;
  title: string;
  orderNum: number;
  isPremium: boolean;
  category: LicenceCategory;
  _count?: { questions: number };
}

export interface Question {
  id: number;
  seriesId: number;
  orderNum: number;
  answersCount: number;
  correctAnswers: number[];
  imageKey: string;
  audioKey: string;
  correctionText: string | null;
  correctionAudioKey: string | null;
  correctionHidden: boolean;
  correctionAudioHidden: boolean;
  updatedAt: string;
}

export interface LoginResponse {
  user: SessionUser;
  accessToken: string;
  refreshToken: string;
}

export interface Category {
  id: number;
  parentId: number | null;
  title: string;
  iconKey: string | null;
  orderNum: number;
  isPremium: boolean;
  _count?: { lessons: number; children: number };
}

/** A lesson holds either sign flashcards or videos, never both. */
export type LessonKind = "SIGNS" | "VIDEOS";

export interface Lesson {
  id: number;
  categoryId: number;
  title: string;
  orderNum: number;
  /** Optional cover shown on the lesson card. */
  imageKey: string | null;
  kind: LessonKind;
  _count?: { signs: number; videos: number };
}

export interface LessonVideo {
  id: number;
  lessonId: number;
  orderNum: number;
  title: string;
  videoKey: string;
  sizeBytes: number | null;
  /** The app's square card picture (2026-11-30); null = lesson cover. */
  thumbKey: string | null;
}

/** الشق التطبيقي — a flat, ordered list of practical-driving videos. */
export interface PracticalVideo {
  id: number;
  orderNum: number;
  title: string;
  videoKey: string;
  thumbKey: string | null;
  sizeBytes: number | null;
  /** Locked for free candidates, like a premium series. Defaults to true. */
  isPremium: boolean;
  createdAt: string;
}

/** A phone number that receives premium without paying. */
export interface AllowlistEntry {
  id: string;
  phone: string;
  note: string | null;
  addedById: string;
  claimedAt: string | null;
  claimedBy: string | null;
  createdAt: string;
  claimedUser: {
    id: string;
    username: string | null;
    email: string | null;
    fullName: string | null;
    isPremium: boolean;
    /** ISO end of the current 3-month term; null = none / lifetime. */
    premiumUntil: string | null;
  } | null;
}

export interface Sign {
  id: number;
  lessonId: number;
  orderNum: number;
  name: string;
  imageKey: string;
  audioKey: string | null;
}

export type UserStatus = "paid" | "expired" | "pending" | "free";

export interface AdminUser {
  id: string;
  username: string | null;
  email: string | null;
  fullName: string | null;
  phone: string | null;
  role: "USER" | "ADMIN" | "ASSISTANT";
  isPremium: boolean;
  premiumUntil: string | null;
  createdAt: string;
  deviceCount: number;
  status: UserStatus;
  method: "ONLINE" | "WAFACASH" | null;
  lastPaidAt: string | null;
  /**
   * The three digits the candidate uses to reset their password, for reading
   * back to whoever phones in having forgotten them.
   *
   * null in two different cases, both shown the same way: the signed-in staff
   * member is an ASSISTANT (the API withholds it), or the account predates the
   * column and only has the old one-way hash.
   */
  resetDigits: string | null;
  /** How the account signs in (2026-12-09): any mix of the three. */
  hasPassword: boolean;
  googleLinked: boolean;
  googleEmail: string | null;
  appleLinked: boolean;
  /** May be an Apple "Hide My Email" relay address. */
  appleEmail: string | null;
}

export type LivePlatform = "YOUTUBE" | "FACEBOOK" | "INSTAGRAM" | "TIKTOK";

export interface LiveSettings {
  id: number;
  youtubeUrl: string | null;
  facebookUrl: string | null;
  instagramUrl: string | null;
  tiktokUrl: string | null;
  /** "HH:mm" wall-clock in Africa/Casablanca. */
  startTime: string;
  enabled: boolean;
  lastReminderOn: string | null;
  lastStartOn: string | null;
  lastPushReach: number;
  updatedAt: string;
}

/** What the mobile app will actually see for these settings. */
export interface LivePreview {
  enabled: boolean;
  startTime: string;
  platforms: { platform: LivePlatform; url: string }[];
  nextStartAt: string;
  isLive: boolean;
  startsSoon: boolean;
}

export interface DashboardStats {
  users: number;
  premiumUsers: number;
  revenue: number;
  paidCount: number;
  attempts: number;
  pushReach: number;
  liveStartTime: string;
  liveEnabled: boolean;
  nextLiveAt: string;
  recentAttempts: {
    id: string;
    seriesId: number;
    score: number;
    total: number;
    passed: boolean;
    finishedAt: string;
    userEmail: string;
  }[];
}

export type PayStatus = "PENDING" | "PAID" | "FAILED" | "EXPIRED";

export interface AdminPayment {
  id: string;
  userEmail: string;
  userName: string | null;
  userPhone: string | null;
  method: "ONLINE" | "WAFACASH";
  amount: number;
  currency: string;
  status: PayStatus;
  wafacashCode: string | null;
  createdAt: string;
  paidAt: string | null;
  expiresAt: string | null;
}

export type CourseRequestStatus =
  | "PENDING"
  | "CONTACTED"
  | "ENROLLED"
  | "CANCELLED";

/** A candidate asking to take driving lessons in a given city. */
export interface CourseRequest {
  id: string;
  city: string;
  status: CourseRequestStatus;
  note: string | null;
  phone: string | null;
  createdAt: string;
  handledAt: string | null;
  user: {
    id: string;
    username: string | null;
    email: string | null;
    fullName: string | null;
    phone: string | null;
    isPremium: boolean;
  };
}

export type GroupRequestStatus = "PENDING" | "APPROVED" | "REJECTED";

/**
 * A candidate asking to be added to المجموعة from inside the app. Approving
 * one GRANTS three months of access, which is why the page has a confirmation
 * step the course-request page does not need.
 */
export interface GroupRequest {
  id: string;
  status: GroupRequestStatus;
  note: string | null;
  phone: string | null;
  createdAt: string;
  handledAt: string | null;
  user: {
    id: string;
    username: string | null;
    email: string | null;
    fullName: string | null;
    phone: string | null;
    /** Already computed server-side: the flag AND an unexpired term. */
    isPremium: boolean;
    premiumUntil: string | null;
  };
}

/** One picture of a product. The first by order is the cover. */
export interface ProductImage {
  id: number;
  key: string;
  url: string;
}

/** Shop item — pictures, a description and a price. Bought over WhatsApp. */
export interface Product {
  id: number;
  title: string;
  description: string | null;
  price: number;
  /** Ordered; `images[0]` is the cover shown on the card. Can be empty. */
  images: ProductImage[];
  isActive: boolean;
  orderNum: number;
  createdAt: string;
}
