import { Image } from "expo-image";
import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import type { ApiPracticalVideo } from "@/api/types";
import { getPracticalVideos } from "@/api/videos";
import { useAuth } from "@/auth/AuthContext";
import { useOpenLocked } from "@/auth/useOpenLocked";
import { Icon } from "@/components/Icon";
import { PressableScale } from "@/components/PressableScale";
import { gridBasis, useResponsive } from "@/theme/useResponsive";
import { colors, font, radius, shadow, space, type } from "@/theme/tokens";
import { ScreenBackground } from "@/components/ScreenBackground";
import { useBottomInset } from "@/theme/useScreenInsets";

// «الدروس النظرية» (the home card; route /practical) — a flat grid of
// streamed videos, so this screen needs a connection and says so plainly when
// there isn't one.
//
// Tapping a video opens it ALONE on /video, playing by itself (owner request
// 2026-11-30). It used to play in a box at the top of this grid, so a video
// near the bottom started off-screen. Nothing plays here any more, which is
// why this list no longer carries the screen-capture guard: the posters are
// deliberately public teasers, and the guard now lives on /video.
export default function PracticalScreen() {
  const { user } = useAuth();
  const openLocked = useOpenLocked();

  // Edge-to-edge: the last card would sit under Android's navigation
  // bar without this (owner report 2026-09-23).
  const paddingBottom = useBottomInset();
  const { columns } = useResponsive();
  const basis = gridBasis(columns);
  const [videos, setVideos] = useState<ApiPracticalVideo[] | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(async () => {
    setFailed(false);
    try {
      const r = await getPracticalVideos();
      setVideos(r.videos);
    } catch {
      setVideos(null);
      setFailed(true);
    }
  }, []);

  // Re-asked whenever the account changes: `locked` is decided server-side per
  // caller, and this screen stays mounted under the register screen a guest
  // opens from a padlocked card (guest mode, 2026-11-12). Without the reload a
  // candidate the allowlist opened on sign-up would come back to the guest's
  // locked list.
  const accountKey = user ? `${user.id}:${user.isPremium ? 1 : 0}` : "guest";
  useEffect(() => {
    void load();
  }, [load, accountKey]);

  // A locked video never reaches /video: the padlock goes to sign-up or
  // /unlock, exactly as before.
  const open = (v: ApiPracticalVideo) => {
    if (v.locked) {
      openLocked();
      return;
    }
    router.push({
      pathname: "/video",
      params: { source: "practical", videoId: String(v.id) },
    });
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
              الدروس النظرية تحتاج اتصالاً بالإنترنت — تحقق من الاتصال وحاول
              مجدداً.
            </Text>
            <PressableScale onPress={() => void load()} style={styles.retry}>
              <Text style={styles.retryText}>إعادة المحاولة</Text>
            </PressableScale>
          </View>
        )}

        {videos?.length === 0 && (
          <View style={styles.stateCard}>
            <Icon name="video" size={30} color={colors.textDim} />
            <Text style={styles.stateTitle}>لا توجد دروس تطبيقية بعد</Text>
            <Text style={styles.stateText}>سيصل المحتوى قريباً.</Text>
          </View>
        )}

        <View style={styles.grid}>
          {videos?.map((v, i) => {
            return (
              <PressableScale
                key={v.id}
                onPress={() => open(v)}
                style={[
                  styles.card,
                  { width: basis },
                  v.locked && styles.cardLocked,
                ]}
                accessibilityLabel={
                  v.locked
                    ? `${v.title} — مقفل`
                    : `${v.title} — الدرس ${i + 1}`
                }
              >
                <View style={styles.thumbWrap}>
                  {v.thumbUrl ? (
                    <Image
                      source={{ uri: v.thumbUrl }}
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
                  {/* «مقفل» rides on the picture instead of a line under the
                      title, so locked and open cards stay the same height. */}
                  {v.locked ? (
                    <View style={[styles.playBadge, styles.lockedBadge]}>
                      <Icon name="lock" size={14} color={colors.premium} />
                      <Text style={styles.lockedText}>مقفل</Text>
                    </View>
                  ) : (
                    <View style={styles.playBadge}>
                      <Icon name="play" size={16} color={colors.text} />
                    </View>
                  )}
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
  playBadge: {
    position: "absolute",
    top: space.sm,
    left: space.sm,
    width: 30,
    height: 30,
    borderRadius: radius.pill,
    backgroundColor: "rgba(20,21,25,0.6)",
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
