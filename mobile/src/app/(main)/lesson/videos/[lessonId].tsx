import { Image } from "expo-image";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { preloadInterstitial, showInterstitial } from "@/ads/interstitial";
import type { ApiLessonVideo } from "@/api/types";
import { getLessonVideos } from "@/api/videos";
import { Icon } from "@/components/Icon";
import { PressableScale } from "@/components/PressableScale";
import { getLesson } from "@/db/lessons";
import { gridBasis, useResponsive } from "@/theme/useResponsive";
import { colors, font, radius, shadow, space, type } from "@/theme/tokens";
import { ScreenBackground } from "@/components/ScreenBackground";
import { useBottomInset } from "@/theme/useScreenInsets";

// Video lesson (المركبة). Unlike the sign grid, videos are STREAMED: they are
// far too large to sit in the offline bundle, so this screen needs a connection
// and says so plainly when there isn't one.
//
// Tapping a video opens it ALONE on /video, playing by itself (owner request
// 2026-11-30) — it used to play in a box at the top of this list, off-screen
// when the tapped row was near the bottom. Nothing plays here any more, so the
// screen-capture guard moved to /video with the player.
//
// The videos are SQUARE PICTURE CARDS in a grid (owner request, same day),
// not full-width rows. The picture is the video's own (uploaded per video in
// the panel, signed with the list like the الدروس النظرية posters); without
// one, the lesson's own cover — already on the phone — stands in, and a plain
// ▶ tile only when the lesson has no cover either.
export default function VideoLessonScreen() {
  // Edge-to-edge: the last card would sit under Android's navigation
  // bar without this (owner report 2026-09-23).
  const paddingBottom = useBottomInset();
  const { columns } = useResponsive();
  const basis = gridBasis(columns);
  const params = useLocalSearchParams<{ lessonId: string }>();
  const id = Number(params.lessonId);
  const lesson = getLesson(id);

  const [videos, setVideos] = useState<ApiLessonVideo[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const r = await getLessonVideos(id);
      setVideos(r.videos);
    } catch {
      setVideos(null);
      setFailed(true);
    }
  }, [id]);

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

  // Blocks a second tap while the ad is up, which would open two videos.
  const [opening, setOpening] = useState(false);

  // Ad FIRST, then the page — so the ad can never play over the video's sound.
  // Fail-open like the results hand-off: no ad ready, no network or a dead SDK
  // all resolve at once (≤1.5s), and the video opens without one.
  const open = async (v: ApiLessonVideo) => {
    if (opening) return;
    setOpening(true);
    try {
      await showInterstitial({ everyTime: true });
    } finally {
      setOpening(false);
    }
    router.push({
      pathname: "/video",
      params: { source: "lesson", lessonId: String(id), videoId: String(v.id) },
    });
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

        {videos === null && !failed && (
          <View style={styles.stateCard}>
            <ActivityIndicator color={colors.lessons} />
            <Text style={styles.stateText}>جارٍ تحميل الفيديوهات…</Text>
          </View>
        )}

        {failed && (
          <View style={styles.stateCard}>
            <Icon name="alert" size={30} color={colors.textDim} />
            <Text style={styles.stateTitle}>تعذّر تحميل الفيديوهات</Text>
            <Text style={styles.stateText}>
              الفيديوهات تحتاج اتصالاً بالإنترنت — تحقق من الاتصال وحاول مجدداً.
            </Text>
            <PressableScale onPress={() => void load()} style={styles.retry}>
              <Text style={styles.retryText}>إعادة المحاولة</Text>
            </PressableScale>
          </View>
        )}

        {videos?.length === 0 && (
          <View style={styles.stateCard}>
            <Icon name="video" size={30} color={colors.textDim} />
            <Text style={styles.stateTitle}>لا توجد فيديوهات بعد</Text>
            <Text style={styles.stateText}>سيصل المحتوى مع التحديث القادم.</Text>
          </View>
        )}

        <View style={styles.grid}>
          {videos?.map((v, i) => {
            const picture = v.thumbUrl ?? lesson?.image_path ?? null;
            return (
              <PressableScale
                key={v.id}
                onPress={() => void open(v)}
                style={[styles.card, { width: basis }]}
                accessibilityLabel={`${v.title} — الفيديو ${i + 1}`}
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
                  {/* Centred ▶ so the square reads as a video, not a photo. */}
                  <View style={styles.playOverlay} pointerEvents="none">
                    <View style={styles.playBadge}>
                      <Icon name="play" size={22} color={colors.text} />
                    </View>
                  </View>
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
  playOverlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: "center",
    justifyContent: "center",
  },
  playBadge: {
    width: 44,
    height: 44,
    borderRadius: radius.pill,
    backgroundColor: "rgba(20,21,25,0.6)",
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
