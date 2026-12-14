import { router, useLocalSearchParams } from "expo-router";
import { useVideoPlayer } from "expo-video";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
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
import { videoForPlayback, type VideoSource } from "@/videos/offline";

/**
 * ONE video, alone, playing by itself (owner request 2026-11-30). Both video
 * lists push here instead of playing in a box at the top of the list — tapping
 * a video near the bottom used to start it off-screen, above where the
 * candidate was looking. Back returns to the list at the same scroll spot,
 * because the list stays mounted underneath.
 *
 * `source` says which list it came from:
 * - "practical" — the home card «الدروس النظرية» (/content/practical-videos)
 * - "lesson"    — a VIDEOS lesson in «الدروس التطبيقية»
 *
 * It plays the FILE ON THE PHONE, never the network (owner decision
 * 2026-12-13: videos download on request, then work with no connection). The
 * lists only send a video here once it is downloaded; whether the account may
 * still watch it is the phone's last word from the server (see
 * videos/offline.ts), which is also what removes it when access ends.
 */

/** Height kept free above the player: top padding, the header row, the gap. */
const CHROME_HEIGHT = 140;
/** Never shrink the player below this, even on a very short landscape screen. */
const MIN_PLAYER_WIDTH = 240;

export default function VideoScreen() {
  // The guard lives here, not on the two lists: this is the only screen that
  // plays premium video, so a screen RECORDING of it is the whole lesson.
  // Key unique to this screen (the library only re-allows capture once its
  // tag set is empty).
  useScreenCaptureGuard("video-player");

  const paddingBottom = useBottomInset();
  const { width, height } = useResponsive();
  const openLocked = useOpenLocked();
  const params = useLocalSearchParams<{
    source?: string;
    videoId?: string;
  }>();
  const source: VideoSource = params.source === "lesson" ? "lesson" : "practical";
  const videoId = Number(params.videoId);

  // Read once: the file does not move while the page is open.
  const [state] = useState(() => videoForPlayback(source, videoId));

  // The lists never open a locked video, but access can end between the list
  // and here (the 3-month term ran out). Same outcome as tapping a padlock.
  const locked = state.kind === "locked";
  useEffect(() => {
    if (locked) openLocked({ replace: true });
  }, [locked, openLocked]);

  const url = state.kind === "ready" ? state.uri : null;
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

  const title = (state.kind !== "locked" && state.title) || "الفيديو";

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

        {/* Not on the phone (any more): iOS may empty its cache when the
            phone is nearly full. The card in the list says «تحميل» again. */}
        {state.kind === "missing" && (
          <View style={styles.stateCard}>
            <Icon name="download" size={30} color={colors.textDim} />
            <Text style={styles.stateTitle}>هذا الفيديو غير محمّل على هاتفك</Text>
            <Text style={styles.stateText}>
              ارجع إلى القائمة واضغط «تحميل» لمشاهدته.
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
