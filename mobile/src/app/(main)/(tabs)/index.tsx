import { router } from "expo-router";
import { useEffect, useState } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { FeatureCard } from "@/components/FeatureCard";
import { WelcomeSplash } from "@/components/WelcomeSplash";
import { LiveSection } from "@/components/LiveSection";
import { LivesBell } from "@/components/LivesBell";
import { RefreshButton } from "@/components/RefreshButton";
import { reloadLiveSettings } from "@/lives/useLive";
import { hasLocalContent, runSync } from "@/sync/engine";
import { useManualRefresh } from "@/sync/useManualRefresh";
import { useSyncOutcome } from "@/sync/useSyncStatus";
import { colors, space, type } from "@/theme/tokens";
import { ScreenBackground } from "@/components/ScreenBackground";

export default function HomeScreen() {
  // Whoever ran it — cold start, coming back to the app, the once-a-minute
  // check, an automatic retry, or the refresh below.
  const { running: syncing, lastResult } = useSyncOutcome();
  // Refresh button + pull-to-refresh (owner request 2026-12-15): the content
  // check right now, plus the live time, which is not part of the content.
  const { refreshing, refresh } = useManualRefresh(reloadLiveSettings);
  // Re-read whenever a sync starts or ends (that is what re-renders this).
  const hasContent = hasLocalContent();
  // Only ever true on a device with nothing downloaded yet — captured once, so
  // the greeting cannot reappear when the first sync lands mid-session.
  const [greeting, setGreeting] = useState(() => !hasLocalContent());

  // Cold-start trigger. Deliberately NOT awaited by the greeting below: the
  // download carries on while the candidate is already using the app. No
  // progress callback: the cards waiting on their own files report it. A run
  // that ends short retries by itself (sync engine), so nothing here has to.
  useEffect(() => {
    void runSync();
  }, []);

  // A fixed two-second welcome, not "until the download finishes" (owner
  // decision 2026-09-28). A first sync can take minutes on a slow connection,
  // and nobody should watch a progress bar to reach a menu.
  useEffect(() => {
    if (!greeting) return;
    const t = setTimeout(() => setGreeting(false), 2000);
    return () => clearTimeout(t);
  }, [greeting]);

  if (greeting) return <WelcomeSplash />;

  return (
    <ScreenBackground style={styles.screen}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={refresh}
            tintColor={colors.lessons}
            colors={[colors.onAccent]}
            progressBackgroundColor={colors.lessons}
          />
        }
      >
        {/* Refresh on the LEFT, bell on the RIGHT (LTR row). The ☰ menu that
            sat on the left held nothing but تسجيل الخروج, which moved to
            الإعدادات (2026-12-09). The refresh button, removed 2026-12-02, is
            back by owner request 2026-12-15: content still syncs by itself
            once a minute, this just asks the server now. */}
        <View style={styles.headerRow}>
          <RefreshButton refreshing={refreshing} onPress={refresh} />
          <LivesBell />
        </View>

        <Text style={styles.title}>القائمة الرئيسية</Text>

        {/* Under the title, not under the cards: after a pull-to-refresh the
            top of the page is what is on screen. */}
        {!syncing && lastResult === "offline" && (
          <Text style={styles.offline}>
            لا يوجد اتصال — يتم عرض المحتوى المحفوظ
          </Text>
        )}

        <View style={styles.cards}>
          {/* Car, not the traffic light: this is the B-licence series list, and
              the owner wants the vehicle to say so (decision 2026-09-23). */}
          <FeatureCard
            title="سلاسل الامتحان"
            subtitle="40 سؤالاً في كل سلسلة، مثل الامتحان الرسمي"
            icon="car"
            accent={colors.exam}
            onPress={() => router.push("/exam")}
          />
          <FeatureCard
            title="الدروس التطبيقية"
            subtitle="قواعد السير مشروحة بالدارجة"
            icon="steering"
            accent={colors.lessons}
            onPress={() => router.push("/lessons")}
          />
          {/* Third card opens its own page of licence cards (moto / bus /
              truck) — the tiles used to sit inline here, but the owner wants a
              card per vehicle on a screen of its own. Its badge is the three
              licence letters rather than a car, which now belongs to the first
              card (owner decision 2026-09-23). */}
          <FeatureCard
            title="الشاحنة، الحافلة، الدراجة"
            subtitle="تدرّب حسب صنف رخصة السياقة"
            letters={["A", "C", "D"]}
            accent={colors.series}
            onPress={() => router.push("/vehicles")}
          />
          <FeatureCard
            title="الدروس النظرية"
            subtitle="فيديوهات السياقة العملية"
            icon="lessons"
            accent={colors.exam}
            onPress={() => router.push("/practical")}
          />
          {/* Lead generation: the candidate picks their city and reaches the
              school on WhatsApp; the request lands in the admin panel. */}
          <FeatureCard
            title="حجز حصة سياقة"
            subtitle="اختر مدينتك وتواصل معنا"
            icon="school"
            accent={colors.series}
            onPress={() => router.push("/courses")}
          />
          <FeatureCard
            title="المتجر"
            subtitle="منتجات مدرسة السياقة"
            icon="store"
            accent={colors.lessons}
            onPress={() => router.push("/shop")}
          />
        </View>

        {/* No download progress here (owner decision 2026-09-28): the files
            report themselves on the cards that need them. */}
        {!syncing && !hasContent && (
          <Text style={styles.empty}>
            لا يوجد محتوى بعد — سيتم تحميله تلقائياً عند توفر الإنترنت.
          </Text>
        )}

        {/* The series list lives on /exam — home only routes to it, so the
            owner's layout has the daily live as the section under the menu. */}
        <View style={styles.liveBlock}>
          <LiveSection />
        </View>
      </ScrollView>
    </ScreenBackground>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  // Capped so the menu cards stay a readable width on a landscape tablet
  // instead of stretching the full 1000pt.
  content: {
    padding: space.lg,
    paddingTop: space.xxl,
    gap: space.md,
    width: "100%",
    maxWidth: 760,
    alignSelf: "center",
  },
  // LTR layout (see _layout): first child (refresh) left, bell right.
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  title: {
    ...type.display,
    color: colors.text,
    textAlign: "right",
    marginTop: space.sm,
  },
  cards: { gap: space.md },
  liveBlock: { marginTop: space.lg },
  offline: { ...type.label, color: colors.text, textAlign: "right" },
  empty: {
    ...type.body,
    color: colors.textDim,
    textAlign: "right",
    marginTop: space.sm,
  },
});
