import { Image } from "expo-image";
import { router, useFocusEffect } from "expo-router";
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
import { useAuth } from "@/auth/AuthContext";
import { useOpenLocked } from "@/auth/useOpenLocked";
import { Icon } from "@/components/Icon";
import { PressableScale } from "@/components/PressableScale";
import {
  downloadProblem,
  videoCardLabel,
  VideoDownloadPill,
  VideoProgressBar,
} from "@/components/VideoDownloadBadge";
import { gridBasis, useResponsive } from "@/theme/useResponsive";
import { colors, font, radius, shadow, space, type } from "@/theme/tokens";
import { ScreenBackground } from "@/components/ScreenBackground";
import { useBottomInset } from "@/theme/useScreenInsets";
import {
  downloadVideo,
  loadPracticalVideos,
  savedVideos,
  useVideoDownloads,
  videoPicture,
  videoState,
  type VideoCard,
} from "@/videos/offline";

// «الدروس النظرية» (the home card; route /practical) — a flat grid of videos
// that DOWNLOAD ON REQUEST (owner decision 2026-12-13): a card shows
// «تحميل · 85 MB» until it is pressed, then its progress, then ▶. A
// downloaded video plays with no connection at all, and the list itself is
// remembered, so this page opens offline too once it has been seen online.
//
// Tapping a downloaded video opens it ALONE on /video (owner request
// 2026-11-30). Nothing plays here, which is why this list carries no
// screen-capture guard: the posters are deliberately public teasers, and the
// guard lives on /video.
type ListState =
  | { kind: "loading" }
  | { kind: "failed" }
  /** `offline` = the phone's copy, the server could not be reached. */
  | { kind: "ready"; videos: VideoCard[]; offline: boolean };

export default function PracticalScreen() {
  const { user } = useAuth();
  const openLocked = useOpenLocked();
  useVideoDownloads(); // re-render on every download change

  // Edge-to-edge: the last card would sit under Android's navigation
  // bar without this (owner report 2026-09-23).
  const paddingBottom = useBottomInset();
  const { columns } = useResponsive();
  const basis = gridBasis(columns);
  const [list, setList] = useState<ListState>({ kind: "loading" });

  const load = useCallback(async () => {
    try {
      const videos = await loadPracticalVideos();
      setList({
        kind: "ready",
        offline: false,
        videos: videos.map((v) => ({
          id: v.id,
          title: v.title,
          sizeBytes: v.sizeBytes,
          locked: v.locked,
          thumbUrl: v.thumbUrl,
        })),
      });
    } catch {
      const saved = savedVideos("practical", null);
      setList(
        saved.length > 0
          ? { kind: "ready", offline: true, videos: saved }
          : { kind: "failed" },
      );
    }
  }, []);

  // Re-asked whenever the account's access changes: `locked` is decided
  // server-side per caller, and access can open while the app is in use.
  const accountKey = `${user?.id ?? ""}:${user?.isPremium ? 1 : 0}`;
  useEffect(() => {
    void load();
  }, [load, accountKey]);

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

  const open = async (card: VideoCard) => {
    // A locked video is never downloaded: the padlock leads where it always did.
    if (card.locked) {
      openLocked();
      return;
    }
    const state = videoState("practical", card.id);
    if (state.kind === "downloaded") {
      router.push({
        pathname: "/video",
        params: { source: "practical", videoId: String(card.id) },
      });
      return;
    }
    if (state.kind === "queued" || state.kind === "downloading") return;
    const result = await downloadVideo("practical", card.id, null);
    if (!onScreen.current) return;
    if (result === "locked") {
      // Access ended since the list was read: the card turns into a padlock.
      void load();
      openLocked();
      return;
    }
    if (result === "missing") {
      void load(); // deleted in the panel meanwhile: the card goes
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
          <Text style={[styles.title, styles.titleFlex]}>الدروس النظرية</Text>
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
            <Text style={styles.stateTitle}>لا توجد دروس بعد</Text>
            <Text style={styles.stateText}>سيصل المحتوى قريباً.</Text>
          </View>
        )}

        <View style={styles.grid}>
          {list.kind === "ready" &&
            list.videos.map((v) => {
              const state = videoState("practical", v.id);
              const picture = videoPicture("practical", v);
              return (
                <PressableScale
                  key={v.id}
                  onPress={() => void open(v)}
                  style={[
                    styles.card,
                    { width: basis },
                    v.locked && styles.cardLocked,
                  ]}
                  accessibilityLabel={videoCardLabel(
                    v.title,
                    v.locked,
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
                        <Icon
                          name={v.locked ? "lock" : "video"}
                          size={28}
                          color={v.locked ? colors.premium : colors.lessons}
                        />
                      </View>
                    )}
                    {/* Every state rides on the picture instead of a line under
                        the title, so all the cards stay the same height. */}
                    <View style={styles.badgeSpot}>
                      {v.locked ? (
                        <View style={[styles.playBadge, styles.lockedBadge]}>
                          <Icon name="lock" size={14} color={colors.premium} />
                          <Text style={styles.lockedText}>مقفل</Text>
                        </View>
                      ) : state.kind === "downloaded" ? (
                        <View style={styles.playBadge}>
                          <Icon name="play" size={16} color={colors.text} />
                        </View>
                      ) : (
                        <VideoDownloadPill state={state} sizeBytes={v.sizeBytes} />
                      )}
                    </View>
                    <VideoProgressBar state={state} />
                  </View>
                  {/* Title only (owner request 2026-11-30): no number, no size
                      line — and no «اشتراك» wording, which the stores read as
                      selling digital access. */}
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
  title: { ...type.display, color: colors.text },
  titleFlex: { flex: 1, textAlign: "right" },
  grid: { flexDirection: "row", flexWrap: "wrap", gap: space.md },
  // Dimmed like a locked lesson card, so "you cannot open this" reads before
  // the text does.
  cardLocked: { opacity: 0.6 },
  // NO flex/flexGrow here. `flex: 1` sets flexBasis to 0, which beats the
  // inline `width: basis` and stops the row ever wrapping — every video was
  // squeezed onto one line (owner report 2026-09-24). The width alone gives
  // the 2 cards per row that gridBasis is asking for.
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
  thumb: {
    width: "100%",
    aspectRatio: 16 / 9,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceAlt,
  },
  thumbFallback: { alignItems: "center", justifyContent: "center" },
  // Top-left corner of the picture; the pill may grow to the right.
  badgeSpot: {
    position: "absolute",
    top: space.sm,
    left: space.sm,
    right: space.sm,
    alignItems: "flex-start",
  },
  playBadge: {
    width: 30,
    height: 30,
    borderRadius: radius.pill,
    backgroundColor: colors.scrim,
    alignItems: "center",
    justifyContent: "center",
  },
  // The padlock grows into a pill with its word, same dark chip.
  lockedBadge: {
    width: undefined,
    flexDirection: "row",
    gap: space.xs,
    paddingHorizontal: space.sm,
  },
  lockedText: { fontFamily: font.bold, fontSize: 12, color: colors.premium },
  cardTitle: {
    fontFamily: font.bold,
    fontSize: 14,
    color: colors.text,
    textAlign: "center",
    // Two lines reserved so every card is the same height.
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
