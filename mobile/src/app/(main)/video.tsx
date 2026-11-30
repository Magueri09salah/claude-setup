import { router, useLocalSearchParams } from "expo-router";
import { useVideoPlayer } from "expo-video";
import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { getLessonVideos, getPracticalVideos } from "@/api/videos";
import { useOpenLocked } from "@/auth/useOpenLocked";
import {
  FullscreenVideo,
  InlineVideo,
  useVideoFullscreen,
} from "@/components/GuardedVideo";
import { Icon } from "@/components/Icon";
import { PressableScale } from "@/components/PressableScale";
import { ScreenBackground } from "@/components/ScreenBackground";
import { useScreenCaptureGuard } from "@/security/screenCapture";
import { colors, font, radius, shadow, space, type } from "@/theme/tokens";
import { useResponsive } from "@/theme/useResponsive";
import { useBottomInset } from "@/theme/useScreenInsets";

/**
 * ONE video, alone, playing by itself (owner request 2026-11-30). Both video
 * lists push here instead of playing in a box at the top of the list — tapping
 * a video near the bottom used to start it off-screen, above where the
 * candidate was looking. Back returns to the list at the same scroll spot,
 * because the list stays mounted underneath.
 *
 * `source` says which list it came from:
 * - "practical" — the home card «الدروس النظرية» (/content/practical-videos)
 * - "lesson"    — a VIDEOS lesson in «الدروس التطبيقية» (needs `lessonId`)
 *
 * The url is fetched HERE, not handed over by the list: it is signed and
 * short-lived, so a list left open for a while would pass an expired link, and
 * a fresh fetch also re-checks entitlement on the server.
 */
type Source = "practical" | "lesson";

interface Playable {
  title: string;
  /** null when the server withholds it — the video is locked for this caller. */
  url: string | null;
  locked: boolean;
}

type State =
  | { kind: "loading" }
  | { kind: "failed" }
  | { kind: "missing" }
  | { kind: "ready"; video: Playable };

/** Height kept free above the player: top padding, the header row, the gap. */
const CHROME_HEIGHT = 140;
/** Never shrink the player below this, even on a very short landscape screen. */
const MIN_PLAYER_WIDTH = 240;

export default function VideoScreen() {
  // The guard moved here from the two lists: this is now the only screen that
  // plays premium video, and the video is streamed, never on disk — so a
  // screen RECORDING is the whole file. Key unique to this screen (the library
  // only re-allows capture once its tag set is empty).
  useScreenCaptureGuard("video-player");

  const paddingBottom = useBottomInset();
  const { width, height } = useResponsive();
  const openLocked = useOpenLocked();
  const params = useLocalSearchParams<{
    source?: string;
    videoId?: string;
    lessonId?: string;
  }>();
  const source: Source = params.source === "lesson" ? "lesson" : "practical";
  const videoId = Number(params.videoId);
  const lessonId = Number(params.lessonId);

  const [state, setState] = useState<State>({ kind: "loading" });

  const load = useCallback(async () => {
    setState({ kind: "loading" });
    try {
      let video: Playable | undefined;
      if (source === "lesson") {
        const r = await getLessonVideos(lessonId);
        const v = r.videos.find((x) => x.id === videoId);
        if (v) video = { title: v.title, url: v.url, locked: false };
      } else {
        const r = await getPracticalVideos();
        const v = r.videos.find((x) => x.id === videoId);
        if (v) video = { title: v.title, url: v.url, locked: v.locked };
      }
      setState(video ? { kind: "ready", video } : { kind: "missing" });
    } catch {
      setState({ kind: "failed" });
    }
  }, [source, lessonId, videoId]);

  useEffect(() => {
    void load();
  }, [load]);

  // The lists never open a locked video, but access can end between the list
  // and here (the 3-month term ran out). Same outcome as tapping a padlock.
  const locked =
    state.kind === "ready" && (state.video.locked || state.video.url === null);
  useEffect(() => {
    if (locked) openLocked({ replace: true });
  }, [locked, openLocked]);

  const url = state.kind === "ready" && !locked ? state.video.url : null;
  // Starts by itself, which is the point of opening a page for one video.
  const player = useVideoPlayer(url, (p) => {
    p.play();
  });
  // Opens in FULL SCREEN, both sections (owner request 2026-11-30); the
  // fullscreen button makes it small and back again. Follows the phone's
  // orientation like the button always did — nothing is forced sideways.
  const fullscreen = useVideoFullscreen(true);

  // As wide as the screen allows, but never taller than what is left under the
  // header — turned sideways, a full-width 16:9 box would run off the bottom.
  const playerWidth = Math.max(
    MIN_PLAYER_WIDTH,
    Math.min(
      width - 2 * space.lg,
      (height - CHROME_HEIGHT - paddingBottom) * (16 / 9),
    ),
  );

  const title = state.kind === "ready" ? state.video.title : "الفيديو";

  return (
    <ScreenBackground style={styles.screen}>
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom }]}>
        <View style={styles.header}>
          <Pressable
            onPress={() => router.back()}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel="رجوع"
          >
            <Icon name="back" size={26} color={colors.text} />
          </Pressable>
          <Text style={[styles.title, styles.titleFlex]} numberOfLines={2}>
            {title}
          </Text>
        </View>

        {url && (
          <View style={[styles.playerCard, { width: playerWidth }]}>
            {/* Capture-safe player + our own fullscreen — see GuardedVideo. */}
            <InlineVideo
              player={player}
              style={styles.player}
              isFullscreen={fullscreen.isFullscreen}
              onEnterFullscreen={fullscreen.enter}
              autoFullscreen
            />
          </View>
        )}

        {state.kind === "loading" && (
          <View style={styles.stateCard}>
            <ActivityIndicator color={colors.lessons} />
            <Text style={styles.stateText}>جارٍ تحميل الفيديو…</Text>
          </View>
        )}

        {state.kind === "failed" && (
          <View style={styles.stateCard}>
            <Icon name="alert" size={30} color={colors.textDim} />
            <Text style={styles.stateTitle}>تعذّر تحميل الفيديو</Text>
            <Text style={styles.stateText}>
              الفيديو يحتاج اتصالاً بالإنترنت — تحقق من الاتصال وحاول مجدداً.
            </Text>
            <PressableScale onPress={() => void load()} style={styles.action}>
              <Text style={styles.actionText}>إعادة المحاولة</Text>
            </PressableScale>
          </View>
        )}

        {state.kind === "missing" && (
          <View style={styles.stateCard}>
            <Icon name="video" size={30} color={colors.textDim} />
            <Text style={styles.stateTitle}>هذا الفيديو لم يعد متوفراً</Text>
            <Text style={styles.stateText}>
              ربما حُذف أو تغيّر — ارجع إلى القائمة واختر فيديو آخر.
            </Text>
            <PressableScale onPress={() => router.back()} style={styles.action}>
              <Text style={styles.actionText}>العودة إلى القائمة</Text>
            </PressableScale>
          </View>
        )}
      </ScrollView>

      {/* Same screen, same window — that is what keeps it unrecordable. */}
      {url && fullscreen.isFullscreen && (
        <FullscreenVideo player={player} onExit={fullscreen.exit} />
      )}
    </ScreenBackground>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: space.lg, paddingTop: space.xxl, gap: space.md },
  header: { flexDirection: "row", alignItems: "center", gap: space.md },
  title: { ...type.title, color: colors.text },
  titleFlex: { flex: 1, textAlign: "right" },
  playerCard: {
    alignSelf: "center",
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: "hidden",
    ...shadow.card,
  },
  player: { width: "100%", aspectRatio: 16 / 9, backgroundColor: "#000000" },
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
  action: {
    marginTop: space.xs,
    backgroundColor: colors.lessons,
    borderRadius: radius.pill,
    paddingHorizontal: space.xl,
    paddingVertical: space.sm,
  },
  actionText: { fontFamily: font.bold, fontSize: 14, color: colors.onAccent },
});
