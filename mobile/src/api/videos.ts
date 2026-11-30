import { api } from "./client";
import type { ApiLessonVideo, ApiPracticalVideo } from "./types";

// Videos are streamed, not synced: the urls are signed and short-lived, so the
// list is fetched fresh each time the lesson opens rather than cached.
export function getLessonVideos(lessonId: number) {
  return api<{ videos: ApiLessonVideo[] }>(`/content/lessons/${lessonId}/videos`);
}

/** The home card's video grid. `locked` and `url` are decided per caller. */
export function getPracticalVideos() {
  return api<{ videos: ApiPracticalVideo[] }>("/content/practical-videos");
}
