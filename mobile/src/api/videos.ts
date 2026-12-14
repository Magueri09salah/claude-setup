import { api } from "./client";
import type { ApiLessonVideo, ApiPracticalVideo } from "./types";

// The urls are signed and short-lived, so a list is asked for fresh each time
// it opens and again when «تحميل» is pressed. Screens go through
// videos/offline.ts, which also keeps each list for when there is no
// connection.
export function getLessonVideos(lessonId: number) {
  return api<{ videos: ApiLessonVideo[] }>(`/content/lessons/${lessonId}/videos`);
}

/** The home card's video grid. `locked` and `url` are decided per caller. */
export function getPracticalVideos() {
  return api<{ videos: ApiPracticalVideo[] }>("/content/practical-videos");
}
