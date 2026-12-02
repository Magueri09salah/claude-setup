import { router } from "expo-router";
import { useEffect, useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useAuth } from "@/auth/AuthContext";
import { FeatureCard } from "@/components/FeatureCard";
import { WelcomeSplash } from "@/components/WelcomeSplash";
import { Icon } from "@/components/Icon";
import { LiveSection } from "@/components/LiveSection";
import { LivesBell } from "@/components/LivesBell";
import { hasLocalContent, runSync } from "@/sync/engine";
import { useSyncOutcome } from "@/sync/useSyncStatus";
import { colors, radius, space, type } from "@/theme/tokens";
import { ScreenBackground } from "@/components/ScreenBackground";

export default function HomeScreen() {
  const { user, logout } = useAuth();
  // Whoever ran it — cold start, coming back to the app, an automatic retry —
  // since there is no refresh button here any more (owner request 2026-12-02).
  const { running: syncing, lastResult } = useSyncOutcome();
  // Re-read whenever a sync starts or ends (that is what re-renders this).
  const hasContent = hasLocalContent();
  const [menuOpen, setMenuOpen] = useState(false);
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
      <ScrollView contentContainerStyle={styles.content}>
        {/* Owner layout (2026-09-26): bell on the RIGHT, menu on the LEFT,
            no greeting, and signing out moved behind the menu button so a
            mis-tap can no longer end the session. The refresh button that sat
            beside the menu is GONE (owner request 2026-12-02): content syncs
            on launch, on coming back to the app, and retries by itself. */}
        <View style={styles.headerRow}>
          <View style={styles.headerSide}>
            <Pressable
              onPress={() => setMenuOpen(true)}
              style={styles.iconButton}
              accessibilityRole="button"
              accessibilityLabel="القائمة"
            >
              <Icon name="menu" size={20} color={colors.text} />
            </Pressable>
          </View>
          <View style={[styles.headerSide, styles.headerEnd]}>
            <LivesBell />
          </View>
        </View>

        <Text style={styles.title}>القائمة الرئيسية</Text>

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
        {!syncing && lastResult === "offline" && (
          <Text style={styles.offline}>
            لا يوجد اتصال — يتم عرض المحتوى المحفوظ
          </Text>
        )}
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

      {/* A sheet rather than an inline button: for a candidate its one action
          signs them out, and that deserves a deliberate second tap. A guest
          gets the two ways in here instead (guest mode, 2026-11-12). */}
      <Modal
        visible={menuOpen}
        animationType="fade"
        transparent
        onRequestClose={() => setMenuOpen(false)}
        supportedOrientations={["portrait", "landscape"]}
        statusBarTranslucent
      >
        <Pressable style={styles.backdrop} onPress={() => setMenuOpen(false)}>
          {/* Stops a tap INSIDE the card from closing it. */}
          <Pressable style={styles.menuCard} onPress={() => undefined}>
            {user ? (
              <Pressable
                onPress={() => {
                  setMenuOpen(false);
                  void logout();
                }}
                style={styles.menuItem}
                accessibilityRole="button"
              >
                <Icon name="logout" size={20} color={colors.danger} />
                <Text style={styles.menuItemText}>تسجيل الخروج</Text>
              </Pressable>
            ) : (
              // Guest mode (2026-11-12): nothing to sign out of — the menu
              // offers the two ways in instead.
              <>
                <Pressable
                  onPress={() => {
                    setMenuOpen(false);
                    router.push("/register");
                  }}
                  style={styles.menuItem}
                  accessibilityRole="button"
                >
                  <Icon name="accountAdd" size={20} color={colors.lessons} />
                  <Text style={[styles.menuItemText, styles.menuItemTextPlain]}>
                    إنشاء حساب
                  </Text>
                </Pressable>
                <View style={styles.menuDivider} />
                <Pressable
                  onPress={() => {
                    setMenuOpen(false);
                    router.push("/login");
                  }}
                  style={styles.menuItem}
                  accessibilityRole="button"
                >
                  <Icon name="login" size={20} color={colors.text} />
                  <Text style={[styles.menuItemText, styles.menuItemTextPlain]}>
                    تسجيل الدخول
                  </Text>
                </Pressable>
              </>
            )}
          </Pressable>
        </Pressable>
      </Modal>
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
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  headerSide: { flexDirection: "row", alignItems: "center", gap: space.sm },
  headerEnd: { justifyContent: "flex-end" },
  title: {
    ...type.display,
    color: colors.text,
    textAlign: "right",
    marginTop: space.sm,
  },
  cards: { gap: space.md },
  liveBlock: { marginTop: space.lg },
  iconButton: {
    width: 36,
    height: 36,
    borderRadius: radius.pill,
    backgroundColor: colors.chipBg,
    alignItems: "center",
    justifyContent: "center",
  },
  backdrop: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.55)",
    justifyContent: "flex-start",
    padding: space.lg,
    paddingTop: space.xxl * 2,
  },
  menuCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: "hidden",
  },
  menuItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: space.lg,
    height: 56,
  },
  menuItemText: { ...type.title, fontSize: 16, color: colors.danger },
  menuItemTextPlain: { color: colors.text },
  menuDivider: { height: 1, backgroundColor: colors.border },
  offline: { ...type.label, color: colors.text, textAlign: "right" },
  empty: {
    ...type.body,
    color: colors.textDim,
    textAlign: "right",
    marginTop: space.sm,
  },
});
