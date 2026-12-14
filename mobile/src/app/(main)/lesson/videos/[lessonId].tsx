import { Image } from "expo-image";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { preloadInterstitial, showInterstitial } from "@/ads/interstitial";
import { ApiError } from "@/api/client";
import { useOpenLocked } from "@/auth/useOpenLocked";
import { Icon } from "@/components/Icon";
import { PressableScale } from "@/components/PressableScale";
import {
  downloadProblem,
  videoCardLabel,
  VideoDownloadPill,
  VideoProgressBar,
} from "@/components/VideoDownloadBadge";
import { getLesson } from "@/db/lessons";
import { gridBasis, useResponsive } from "@/theme/useResponsive";
import { colors, font, radius, shadow, space, type } from "@/theme/tokens";
import { ScreenBackground } from "@/components/ScreenBackground";
import { useBottomInset } from "@/theme/useScreenInsets";
import {
  downloadVideo,
  loadLessonVideos,
  savedVideos,
  useVideoDownloads,
  videoPicture,
  videoState,
  type VideoCard,
} from "@/videos/offline";

// Video lesson (المركبة). Its videos DOWNLOAD ON REQUEST (owner decision
// 2026-12-13, same as «الدروس النظرية»): a square shows «تحميل · 85 MB»
// until it is pressed, then its progress, then ▶ — and a downloaded video
// plays with no connection. The list is remembered, so the page opens
// offline too once it has been seen online.
//
// Tapping a downloaded video opens it ALONE on /video (owner request
// 2026-11-30). Nothing plays here, so the screen-capture guard lives on
// /video with the player.
//
// The videos are SQUARE PICTURE CARDS in a grid (owner request, same day).
// The picture is the video's own (uploaded per video in the panel); without
// one, the lesson's own cover — already on the phone — stands in, and a plain
// tile only when the lesson has no cover either.
type ListState =
  | { kind: "loading" }
  | { kind: "failed" }
  /** `offline` = the phone's copy, the server could not be reached. */
  | { kind: "ready"; videos: VideoCard[]; offline: boolean };

export default function VideoLessonScreen() {
  // Edge-to-edge: the last card would sit under Android's navigation
  // bar without this (owner report 2026-09-23).
  const paddingBottom = useBottomInset();
  const { columns } = useResponsive();
  const basis = gridBasis(columns);
  const openLocked = useOpenLocked();
  useVideoDownloads(); // re-render on every download change
  const params = useLocalSearchParams<{ lessonId: string }>();
  const id = Number(params.lessonId);
  const lesson = getLesson(id);

  const [list, setList] = useState<ListState>({ kind: "loading" });

  const load = useCallback(async () => {
    try {
      const videos = await loadLessonVideos(id);
      setList({
        kind: "ready",
        offline: false,
        videos: videos.map((v) => ({
          id: v.id,
          title: v.title,
          sizeBytes: v.sizeBytes,
          locked: false,
          thumbUrl: v.thumbUrl ?? null,
        })),
      });
    } catch (e) {
      // The lesson is no longer open to this account (its access ended):
      // what it had downloaded is gone already, the padlock takes over.
      if (e instanceof ApiError && e.status === 403) {
        openLocked({ replace: true });
        return;
      }
      const saved = savedVideos("lesson", id);
      setList(
        saved.length > 0
          ? { kind: "ready", offline: true, videos: saved }
          : { kind: "failed" },
      );
    }
  }, [id, openLocked]);

  useEffect(() => {
    void load();
  }, [load]);

  // A full-screen ad before EVERY video here (client request 2026-11-30, same
  // ad as the one before a series result). Fetched as soon as this list is on
  // screen — and again each time the candidate comes back from a video, since
  // an ad is single-use — so it is ready by the time a square is tapped.
  useFocusEffect(
    useCallback(() => {
      preloadInterstitial();
    }, []),
  );

  // A download can end minutes after its tap: its alert is for this page
  // while it is on screen, never one that pops up over a video playing or
  // wherever else the candidate went since.
  const onScreen = useRef(false);
  useFocusEffect(
    useCallback(() => {
      onScreen.current = true;
      return () => {
        onScreen.current = false;
      };
    }, []),
  );

  // Blocks a second tap while the ad is up, which would open two videos.
  const [opening, setOpening] = useState(false);

  const open = async (card: VideoCard) => {
    const state = videoState("lesson", card.id);
    if (state.kind === "downloaded") {
      if (opening) return;
      // Ad FIRST, then the page — so the ad can never play over the video's
      // sound. Fail-open: no ad ready (offline included), no network or a
      // dead SDK all resolve at once (≤1.5s), and the video opens without one.
      setOpening(true);
      try {
        await showInterstitial({ everyTime: true });
      } finally {
        setOpening(false);
      }
      router.push({
        pathname: "/video",
        params: { source: "lesson", videoId: String(card.id) },
      });
      return;
    }
    if (state.kind === "queued" || state.kind === "downloading") return;
    // No ad for a download: it is shown only before a video is watched.
    const result = await downloadVideo("lesson", card.id, id);
    if (!onScreen.current) return;
    if (result === "locked") {
      openLocked({ replace: true });
      return;
    }
    if (result === "missing") {
      void load(); // deleted in the panel meanwhile: the square goes
      return;
    }
    const problem = downloadProblem(result, card.sizeBytes);
    if (problem) Alert.alert(problem.title, problem.message);
  };

  return (
    <ScreenBackground style={styles.screen}>
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom }]}>
        <View style={styles.header}>
          <Pressable onPress={() => router.back()} hitSlop={10}>
            <Icon name="back" size={26} color={colors.text} />
          </Pressable>
          <Text style={[styles.title, styles.titleFlex]}>
            {lesson?.title ?? "الدرس"}
          </Text>
        </View>

        {list.kind === "loading" && (
          <View style={styles.stateCard}>
            <ActivityIndicator color={colors.lessons} />
            <Text style={styles.stateText}>جارٍ تحميل الفيديوهات…</Text>
          </View>
        )}

        {list.kind === "failed" && (
          <View style={styles.stateCard}>
            <Icon name="alert" size={30} color={colors.textDim} />
            <Text style={styles.stateTitle}>تعذّر تحميل القائمة</Text>
            <Text style={styles.stateText}>
              قائمة الفيديوهات تحتاج اتصالاً بالإنترنت في المرة الأولى — تحقق
              من الاتصال وحاول مجدداً.
            </Text>
            <PressableScale onPress={() => void load()} style={styles.retry}>
              <Text style={styles.retryText}>إعادة المحاولة</Text>
            </PressableScale>
          </View>
        )}

        {list.kind === "ready" && list.offline && (
          <View style={styles.offlineNote}>
            <Text style={styles.offlineText}>
              أنت غير متصل بالإنترنت — الفيديوهات المحمّلة تعمل بدون اتصال.
            </Text>
            <Icon name="alert" size={18} color={colors.textDim} />
          </View>
        )}

        {list.kind === "ready" && list.videos.length === 0 && (
          <View style={styles.stateCard}>
            <Icon name="video" size={30} color={colors.textDim} />
            <Text style={styles.stateTitle}>لا توجد فيديوهات بعد</Text>
            <Text style={styles.stateText}>سيصل المحتوى مع التحديث القادم.</Text>
          </View>
        )}

        <View style={styles.grid}>
          {list.kind === "ready" &&
            list.videos.map((v) => {
              const state = videoState("lesson", v.id);
              const picture =
                videoPicture("lesson", v) ?? lesson?.image_path ?? null;
              return (
                <PressableScale
                  key={v.id}
                  onPress={() => void open(v)}
                  style={[styles.card, { width: basis }]}
                  accessibilityLabel={videoCardLabel(
                    v.title,
                    false,
                    state,
                    v.sizeBytes,
                  )}
                >
                  <View style={styles.thumbWrap}>
                    {picture ? (
                      <Image
                        source={{ uri: picture }}
                        style={styles.thumb}
                        contentFit="cover"
                      />
                    ) : (
                      <View style={[styles.thumb, styles.thumbFallback]}>
                        <Icon name="video" size={32} color={colors.lessons} />
                      </View>
                    )}
                    {/* Centred: ▶ once on the phone, so the square reads as a
                        video — before that, what pressing it will do. */}
                    <View style={styles.overlay} pointerEvents="none">
                      {state.kind === "downloaded" ? (
                        <View style={styles.playBadge}>
                          <Icon name="play" size={22} color={colors.text} />
                        </View>
                      ) : (
                        <VideoDownloadPill state={state} sizeBytes={v.sizeBytes} />
                      )}
                    </View>
                    <VideoProgressBar state={state} />
                  </View>
                  {/* Title only — no number, no size (owner request 2026-11-30). */}
                  <Text style={styles.cardTitle} numberOfLines={2}>
                    {v.title}
                  </Text>
                </PressableScale>
              );
            })}
        </View>
      </ScrollView>
    </ScreenBackground>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: space.lg, paddingTop: space.xxl, gap: space.md },
  header: { flexDirection: "row", alignItems: "center", gap: space.md },
  title: { ...type.title, color: colors.text },
  titleFlex: { flex: 1, textAlign: "right" },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: space.md },
  // NO flex/flexGrow — `flex: 1` beats the inline `width: basis` and stops the
  // row wrapping (same trap as the الدروس النظرية grid, 2026-09-24).
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.sm,
    gap: space.sm,
    ...shadow.card,
  },
  thumbWrap: { position: "relative" },
  // Square (owner request 2026-11-30).
  thumb: {
    width: "100%",
    aspectRatio: 1,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceAlt,
  },
  thumbFallback: { alignItems: "center", justifyContent: "center" },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
    padding: space.sm,
  },
  playBadge: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    backgroundColor: colors.scrim,
    alignItems: "center",
    justifyContent: "center",
  },
  cardTitle: {
    fontFamily: font.bold,
    fontSize: 14,
    color: colors.text,
    textAlign: "center",
    // Two lines reserved so every card in the grid is the same height.
    minHeight: 2 * 20,
  },
  offlineNote: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  offlineText: {
    flex: 1,
    fontFamily: font.medium,
    fontSize: 13,
    color: colors.textDim,
    textAlign: "right",
  },
  stateCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.xl,
    alignItems: "center",
    gap: space.sm,
    ...shadow.card,
  },
  stateTitle: { ...type.title, color: colors.text, textAlign: "center" },
  stateText: { ...type.body, color: colors.textDim, textAlign: "center" },
  retry: {
    marginTop: space.xs,
    backgroundColor: colors.lessons,
    borderRadius: radius.pill,
    paddingHorizontal: space.xl,
    paddingVertical: space.sm,
  },
  retryText: { fontFamily: font.bold, fontSize: 14, color: colors.onAccent },
});
