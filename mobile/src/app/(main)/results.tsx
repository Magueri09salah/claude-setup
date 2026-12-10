import { router, useLocalSearchParams } from "expo-router";
import {
  Alert,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useOpenLocked } from "@/auth/useOpenLocked";
import { lastAdStatus } from "@/ads/interstitial";
import { Icon } from "@/components/Icon";
import Animated, { Easing, FadeIn, FadeInDown } from "react-native-reanimated";
import { PressableScale } from "@/components/PressableScale";
import { getSeries } from "@/db";
import { countPassedAttempts, getAttempt } from "@/db/attempts";
import { licence } from "@/licence";
import { MOCK_SERIES_ID } from "@/quiz/useQuizEngine";
import { colors, font, radius, space, type } from "@/theme/tokens";
import { ScreenBackground } from "@/components/ScreenBackground";
import { useBottomInset } from "@/theme/useScreenInsets";

const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);
const LANE_DASHES = 10;
/** Side of one result tile — same in portrait and landscape. */
const TILE = 56;

export default function ResultsScreen() {
  const openLocked = useOpenLocked();
  const params = useLocalSearchParams<{ attemptId: string }>();
  const attempt = params.attemptId ? getAttempt(params.attemptId) : null;
  // Rotated, the last button used to end up under the home indicator — and on
  // Android it sits under the 3-button navigation bar.
  const paddingBottom = useBottomInset();

  if (!attempt) {
    return (
      <ScreenBackground style={styles.centered}>
        <Text style={[styles.verdictText, { color: colors.text }]}>
          تعذّر تحميل النتيجة
        </Text>
        <PressableScale
          onPress={() => router.replace("/")}
          style={[styles.actionButton, styles.errorHome, { backgroundColor: colors.lessons }]}
        >
          <Text style={styles.actionText}>الرئيسية</Text>
        </PressableScale>
      </ScreenBackground>
    );
  }

  // The lane-paint moment: only on the FIRST ever pass of this series.
  const firstPass =
    attempt.passed &&
    attempt.seriesId > 0 &&
    countPassedAttempts(attempt.seriesId) === 1;

  const isMock = attempt.seriesId === MOCK_SERIES_ID;
  const series = isMock ? null : getSeries(attempt.seriesId);

  // Which series this was (owner request 2026-12-10), under the score and in
  // the share text. A/C/D carry their vehicle, or "السلسلة 5" would read as a
  // car series. A series deleted since (after a publish) has no row: no name,
  // exactly as before.
  const title = series?.title.trim() || null;
  const vehicle =
    series && series.category !== "B" ? licence(series.category).label : null;
  const seriesName = isMock
    ? "امتحان تجريبي"
    : title
      ? vehicle
        ? `${title} · ${vehicle}`
        : title
      : null;
  const sharedPlace = isMock
    ? " في الامتحان التجريبي"
    : title
      ? ` في ${title}${vehicle ? ` (${vehicle})` : ""}`
      : "";

  const share = () => {
    void Share.share({
      message: sharedPlace
        ? `حصلت على ${attempt.score}/${attempt.total}${sharedPlace} على تطبيق Code Boujida لتعليم السياقة 🚦`
        : `حصلت على ${attempt.score}/${attempt.total} في تطبيق Code Boujida لتعليم السياقة 🚦`,
    });
  };

  // Null unless the diagnostic flag is on — see lastAdStatus().
  const adNote = lastAdStatus();

  // The two ways out (owner request 2026-11-02): this series again, or the
  // list it came from. A mock exam has no series to repeat, so it draws a
  // fresh set of 40 instead.

  // The quiz replaced itself with this screen, so the series list is right
  // underneath and going back keeps its licence tab. The fallback rebuilds it
  // for the rare case where it is not.
  const backToList = () => {
    if (router.canGoBack()) {
      router.back();
      return;
    }
    router.replace(series ? `/exam?category=${series.category}` : "/exam");
  };

  const restart = () => {
    if (isMock) {
      router.replace("/mock");
      return;
    }
    // Gone after a sync, or locked because the 3-month term ran out since the
    // last try: the same two outcomes the series list would give.
    if (!series) {
      backToList();
      return;
    }
    if (series.locked === 1) openLocked({ replace: true });
    else router.replace(`/quiz/${series.id}`);
  };

  // Asks first (client request 2026-11-20): every way out of restart REPLACES
  // this screen, and results can only be reached right after a series, so one
  // stray tap on the big yellow button cost the candidate the corrections they
  // were about to read. "لا" — or tapping outside — stays here.
  const confirmRestart = () => {
    Alert.alert(
      isMock ? "امتحان تجريبي جديد؟" : "إعادة السلسلة؟",
      "ستغادر صفحة النتيجة ولن تتمكن من رؤية تصحيح هذه المحاولة.",
      [
        { text: "لا", style: "cancel" },
        { text: "نعم", onPress: restart },
      ],
      { cancelable: true },
    );
  };

  return (
    <ScreenBackground style={styles.screen}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom }]}
      >
        {/* ← = «قائمة السلاسل» (owner request 2026-11-30: a back button on
            every page). The empty box on the right balances the arrow so the
            score stays centred. */}
        <View style={styles.headerRow}>
          <Pressable
            onPress={backToList}
            hitSlop={10}
            style={styles.headerSide}
            accessibilityRole="button"
            accessibilityLabel="رجوع إلى قائمة السلاسل"
          >
            <Icon name="back" size={26} color={colors.text} />
          </Pressable>
          <View style={styles.headingFlex}>
            <Text style={styles.heading}>
              النتيجة{" "}
              <Text style={{ color: attempt.passed ? colors.success : colors.danger }}>
                {attempt.score}/{attempt.total}
              </Text>
            </Text>
            {seriesName && (
              <Text style={styles.seriesName} numberOfLines={2}>
                {seriesName}
              </Text>
            )}
          </View>
          <View style={styles.headerSide} />
        </View>

        {firstPass && (
          <View style={styles.lane}>
            {Array.from({ length: LANE_DASHES }, (_, i) => (
              <Animated.View
                key={i}
                entering={FadeIn.delay(150 + i * 70).duration(150)}
                style={styles.laneDash}
              />
            ))}
          </View>
        )}

        <View
          style={[
            styles.verdict,
            {
              backgroundColor: attempt.passed
                ? "rgba(47,191,113,0.18)"
                : "rgba(229,72,77,0.18)",
            },
          ]}
        >
          <Icon
            name={attempt.passed ? "checkCircle" : "closeCircle"}
            size={18}
            color={attempt.passed ? colors.success : colors.danger}
          />
          <Text
            style={[
              styles.verdictText,
              { color: attempt.passed ? colors.success : colors.danger },
            ]}
          >
            {attempt.passed ? "ناجح" : "راسب"}
          </Text>
        </View>

        <View style={styles.grid}>
          {attempt.details.map((r, i) => {
            const tint = r.isCorrect ? colors.success : colors.danger;
            return (
              <Animated.View
                key={r.questionId}
                entering={FadeInDown.delay(Math.min(i * 30, 750))
                  .duration(250)
                  .easing(EASE_OUT)}
                style={styles.tileWrap}
              >
                <PressableScale
                  onPress={() =>
                    router.push(`/review?attemptId=${attempt.id}&q=${i}`)
                  }
                  style={[styles.tile, { borderColor: tint }]}
                >
                  <Text style={[styles.tileNumber, { color: tint }]}>
                    {r.order}
                  </Text>
                </PressableScale>
              </Animated.View>
            );
          })}
        </View>

        <View style={styles.actions}>
          <PressableScale
            onPress={confirmRestart}
            style={[styles.actionButton, { backgroundColor: colors.lessons }]}
          >
            <Icon name="restart" size={18} color={colors.onAccent} />
            <Text style={styles.actionText}>
              {isMock ? "امتحان تجريبي جديد" : "إعادة السلسلة"}
            </Text>
          </PressableScale>
          <PressableScale
            onPress={backToList}
            style={[styles.actionButton, styles.actionSecondary]}
          >
            <Icon name="list" size={18} color={colors.text} />
            <Text style={[styles.actionText, { color: colors.text }]}>
              قائمة السلاسل
            </Text>
          </PressableScale>
          <PressableScale
            onPress={share}
            style={[styles.actionButton, styles.actionSecondary]}
          >
            <Text style={[styles.actionText, { color: colors.text }]}>
              ↗ مشاركة النتيجة
            </Text>
          </PressableScale>
        </View>

        {/* Only ever rendered while expo.extra.admob.forceTestAds is on, so a
            real candidate never sees it. It exists because "the ad did not
            appear" and "the ad code never ran" look identical from the outside
            and the owner has no easy way to read a device log. */}
        {adNote ? <Text style={styles.adNote}>{adNote}</Text> : null}
      </ScrollView>
    </ScreenBackground>
  );
}

const styles = StyleSheet.create({
  adNote: {
    ...type.label,
    color: colors.textDim,
    textAlign: "center",
    marginTop: space.lg,
  },
  screen: { flex: 1 },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: space.md,
  },
  // Capped and centred so a rotated phone or a tablet doesn't stretch the
  // verdict, the tiles and the buttons across the whole width.
  content: {
    padding: space.lg,
    paddingTop: space.xxl,
    gap: space.md,
    width: "100%",
    maxWidth: 620,
    alignSelf: "center",
  },
  heading: {
    ...type.display,
    color: colors.text,
    textAlign: "center",
  },
  headerRow: { flexDirection: "row", alignItems: "center" },
  headingFlex: { flex: 1 },
  seriesName: {
    ...type.label,
    fontSize: 15,
    color: colors.textDim,
    textAlign: "center",
    marginTop: space.xs,
  },
  headerSide: { width: 26 },
  lane: {
    flexDirection: "row",
    justifyContent: "center",
    gap: space.sm,
  },
  laneDash: {
    width: 18,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.lessons,
  },
  verdict: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    alignSelf: "center",
    paddingHorizontal: space.xl,
    paddingVertical: space.sm,
    borderRadius: radius.pill,
  },
  verdictText: { fontFamily: font.extraBold, fontSize: 20 },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.sm,
    justifyContent: "center",
    marginTop: space.md,
  },
  // A fixed size, NOT a percentage: at 18% of a landscape screen the tiles
  // ballooned to ~160pt each. 56pt still gives five per row on a phone.
  tileWrap: { width: TILE },
  // Signal-light tile: dark surface, colored ring + numeral (readable in both
  // states, unlike white-on-green fills).
  tile: {
    aspectRatio: 1,
    borderRadius: radius.md,
    borderWidth: 2,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  tileNumber: { fontFamily: font.extraBold, fontSize: 20 },
  actions: {
    gap: space.md,
    marginTop: space.xl,
    width: "100%",
    maxWidth: 420,
    alignSelf: "center",
  },
  actionButton: {
    flexDirection: "row",
    gap: space.sm,
    height: 56,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
  },
  actionSecondary: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  actionText: { fontFamily: font.bold, fontSize: 16, color: colors.onAccent },
  errorHome: { paddingHorizontal: space.xl },
});
