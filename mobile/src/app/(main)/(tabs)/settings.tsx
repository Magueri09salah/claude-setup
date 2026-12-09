import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, View } from "react-native";
import { Icon } from "@/components/Icon";
import { api } from "@/api/client";
import { useAuth } from "@/auth/AuthContext";
import { BrandIcon, GoogleMark } from "@/components/BrandIcon";
import { PressableScale } from "@/components/PressableScale";
import { PrimaryButton } from "@/components/PrimaryButton";
import { TimerChoiceList } from "@/components/quiz/TimerChoiceList";
import { sendTestLocalNotification } from "@/notifications/push";
import { useQuestionSeconds } from "@/quiz/timerPref";
import { lastSyncError, wipeAndResync, type SyncProgress } from "@/sync/engine";
import { colors, font, radius, shadow, space, type } from "@/theme/tokens";
import { ScreenBackground } from "@/components/ScreenBackground";
import { TabBackButton } from "@/components/TabBackButton";

export default function SettingsScreen() {
  const { user, logout, forgetDeletedAccount, refreshUser } = useAuth();
  const [seconds, setSeconds] = useQuestionSeconds();
  const [repairing, setRepairing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [progress, setProgress] = useState<SyncProgress | null>(null);

  // The sign-in methods below come from the server, and a session stored by
  // an older version does not have them yet. Quiet when offline.
  useFocusEffect(
    useCallback(() => {
      void refreshUser();
    }, [refreshUser]),
  );

  // Required by Google Play and the App Store: an account created in the app
  // must be deletable from inside the app. Two taps, both explicit, because it
  // cannot be undone.
  const deleteAccount = () => {
    Alert.alert(
      "حذف الحساب نهائياً",
      "سيُحذف حسابك وكل نتائجك وطلباتك بشكل نهائي. لا يمكن التراجع عن هذه العملية.",
      [
        { text: "إلغاء", style: "cancel" },
        {
          text: "حذف حسابي",
          style: "destructive",
          onPress: () => {
            void (async () => {
              setDeleting(true);
              try {
                await api("/auth/me", { method: "DELETE" });
                // The account is gone, so the session must go with it. The
                // sign-in screen takes over at once, so say what happened
                // instead of silently changing the screen.
                await forgetDeletedAccount();
                setDeleting(false);
                Alert.alert("تم حذف حسابك", "حُذف حسابك وكل بياناتك نهائياً.");
              } catch {
                setDeleting(false);
                Alert.alert(
                  "تعذّر حذف الحساب",
                  "تأكد من اتصالك بالإنترنت ثم أعد المحاولة.",
                );
              }
            })();
          },
        },
      ],
    );
  };

  // Moved here from the home ☰ menu (owner request 2026-12-09). Asks first:
  // getting back in takes the phone and the password (or Google / Apple).
  const confirmLogout = () => {
    Alert.alert("تسجيل الخروج", "هل تريد تسجيل الخروج من حسابك؟", [
      { text: "لا", style: "cancel" },
      {
        text: "نعم",
        style: "destructive",
        onPress: () => {
          void logout();
        },
      },
    ]);
  };

  const repair = () => {
    Alert.alert(
      "إعادة تحميل المحتوى",
      "سيتم حذف المحتوى المحفوظ على الجهاز وإعادة تحميله بالكامل. نتائجك محفوظة ولن تتأثر. تأكد من وجود اتصال بالإنترنت.",
      [
        { text: "إلغاء", style: "cancel" },
        {
          text: "إعادة التحميل",
          style: "destructive",
          onPress: () => {
            void (async () => {
              setRepairing(true);
              setProgress(null);
              const result = await wipeAndResync(setProgress);
              setRepairing(false);
              setProgress(null);
              // "offline" is the engine's catch-all, so it covers a real
              // network drop AND a fault inside the app. Showing the message
              // means the next bug like this is readable from the phone rather
              // than needing a USB cable.
              const reason = lastSyncError();
              Alert.alert(
                result === "synced"
                  ? "تم بنجاح"
                  : result === "offline"
                    ? "تعذّر التحميل"
                    : "اكتمل جزئياً",
                result === "synced"
                  ? "أُعيد تحميل كل المحتوى."
                  : result === "offline"
                    ? `تعذّر إتمام التحميل — تحقق من الاتصال وحاول لاحقاً.${
                        reason ? `\n\n(${reason})` : ""
                      }`
                    : "بقيت بعض الملفات — سيكمل التطبيق تحميلها تلقائياً.",
              );
            })();
          },
        },
      ],
    );
  };

  const testNotification = () => {
    void (async () => {
      const ok = await sendTestLocalNotification();
      if (!ok) {
        Alert.alert(
          "الإشعارات غير مفعّلة",
          "فعّل الإشعارات لهذا التطبيق من إعدادات الهاتف ثم حاول مجدداً.",
        );
      }
    })();
  };

  return (
    <ScreenBackground style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <TabBackButton />
          <Text style={[styles.title, styles.titleFlex]}>الإعدادات</Text>
        </View>

        {user && (
          <View style={styles.card}>
            <Text style={styles.cardLabel}>الحساب</Text>
            <Text style={styles.fullName}>
              {user.username ?? user.fullName ?? user.email}
            </Text>
            {/* The phone is the login identifier now, so show it here. */}
            {user.phone ? <Text style={styles.email}>{user.phone}</Text> : null}
            <View style={styles.badgeRow}>
              <View
                style={[
                  styles.badge,
                  user.isPremium ? styles.badgePremium : styles.badgeFree,
                ]}
              >
                <Text
                  style={[
                    styles.badgeText,
                    user.isPremium ? styles.badgeTextPremium : styles.badgeTextFree,
                  ]}
                >
                  {user.isPremium ? "مفعّل" : "غير مفعّل"}
                </Text>
              </View>
            </View>
            {!user.isPremium && (
              <PressableScale
                onPress={() => router.push("/unlock")}
                style={styles.upsell}
              >
                <Text style={styles.upsellText}>افتح المحتوى الكامل ←</Text>
              </PressableScale>
            )}
          </View>
        )}

        {/* How this account signs in (2026-12-09). A Google/Apple account
            can add a password here — e.g. an Apple account moving to an
            Android phone, which has no Apple button. Never asked at sign-up. */}
        {user && user.hasPassword !== undefined && (
          <View style={styles.card}>
            <Text style={styles.cardLabel}>الدخول إلى حسابك</Text>
            {user.googleLinked && (
              <View style={styles.methodRow}>
                <GoogleMark size={18} />
                <Text style={styles.methodText} numberOfLines={1}>
                  {user.googleEmail ?? "Google"}
                </Text>
              </View>
            )}
            {user.appleLinked && (
              <View style={styles.methodRow}>
                <BrandIcon platform="APPLE" size={18} color={colors.text} />
                <Text style={styles.methodText}>Apple</Text>
              </View>
            )}
            {user.hasPassword && (
              <View style={styles.methodRow}>
                <Icon name="lock" size={18} color={colors.textDim} />
                <Text style={styles.methodText}>رقم الهاتف وكلمة المرور</Text>
              </View>
            )}
            {!user.hasPassword && (
              <>
                <Text style={styles.cardBody}>
                  أضف كلمة مرور لتتمكن أيضاً من الدخول برقم هاتفك.
                </Text>
                <PressableScale
                  onPress={() => router.push("/add-password")}
                  style={styles.secondaryButton}
                >
                  <Text style={styles.secondaryButtonText}>إضافة كلمة مرور</Text>
                </PressableScale>
              </>
            )}
          </View>
        )}

        <View style={styles.card}>
          <Text style={styles.cardLabel}>الاختبار</Text>
          <Text style={styles.cardTitle}>مدة كل سؤال</Text>
          <Text style={styles.cardBody}>
            نفس الإعداد المتاح داخل الاختبار عند الضغط على المؤقت. تُطبَّق المدة
            الجديدة ابتداءً من السؤال التالي.
          </Text>
          <TimerChoiceList value={seconds} onChange={setSeconds} />
        </View>

        <View style={styles.card}>
          <Text style={styles.cardLabel}>المحتوى</Text>
          <Text style={styles.cardTitle}>إعادة تحميل المحتوى</Text>
          <Text style={styles.cardBody}>
            إذا كانت الصور أو الأصوات لا تظهر بشكل صحيح، أعد تحميل كل المحتوى من
            جديد. لن تفقد نتائجك.
          </Text>
          {repairing && progress && (
            <Text style={styles.progressText}>
              {progress.phase === "media"
                ? `تحميل الملفات… ${progress.done}/${progress.total}`
                : progress.phase === "data"
                  ? "تحميل البيانات…"
                  : "جارٍ التحقق…"}
            </Text>
          )}
          <PrimaryButton
            label="إعادة تحميل المحتوى"
            loading={repairing}
            onPress={repair}
          />
        </View>

        {__DEV__ && (
          <View style={[styles.card, styles.devCard]}>
            <Text style={styles.cardLabel}>أدوات المطوّر (DEV)</Text>
            <Text style={styles.cardBody}>
              إشعار محلي تجريبي بنفس شكل إشعار البث المباشر — اضغط عليه للتحقق من
              فتح صفحة البث.
            </Text>
            <PressableScale onPress={testNotification} style={styles.devButton}>
              <Icon name="bell" size={16} color={colors.text} />
              <Text style={styles.devButtonText}>إرسال إشعار تجريبي</Text>
            </PressableScale>
          </View>
        )}

        {user && (
          <View style={styles.card}>
            <Text style={styles.cardLabel}>الحساب</Text>
            <PressableScale
              onPress={confirmLogout}
              style={styles.logoutButton}
              accessibilityRole="button"
            >
              <Icon name="logout" size={18} color={colors.danger} />
              <Text style={styles.logoutText}>تسجيل الخروج</Text>
            </PressableScale>
          </View>
        )}

        {user && (
          <View style={[styles.card, styles.dangerCard]}>
            <Text style={styles.cardLabel}>الحساب</Text>
            <Text style={styles.cardTitle}>حذف الحساب</Text>
            <Text style={styles.cardBody}>
              حذف نهائي لحسابك ولكل بياناتك من الخادم. لا يمكن التراجع، وستحتاج
              إلى التسجيل من جديد إذا أردت العودة.
            </Text>
            <PressableScale
              onPress={deleteAccount}
              disabled={deleting}
              style={styles.dangerButton}
            >
              {deleting ? (
                <ActivityIndicator size="small" color={colors.danger} />
              ) : (
                <>
                  <Icon name="alert" size={16} color={colors.danger} />
                  <Text style={styles.dangerButtonText}>حذف حسابي نهائياً</Text>
                </>
              )}
            </PressableScale>
          </View>
        )}
      </ScrollView>
    </ScreenBackground>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  dangerCard: { borderColor: "rgba(229,72,77,0.35)" },
  dangerButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.xs,
    height: 48,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.danger,
  },
  dangerButtonText: { fontFamily: font.bold, fontSize: 15, color: colors.danger },
  content: { padding: space.lg, paddingTop: space.xxl, gap: space.md },
  header: { flexDirection: "row", alignItems: "center", gap: space.md },
  title: { ...type.display, color: colors.text },
  titleFlex: { flex: 1, textAlign: "right" },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.lg,
    gap: space.sm,
    ...shadow.card,
  },
  devCard: { borderLeftWidth: 4, borderLeftColor: colors.exam },
  cardLabel: { ...type.label, fontSize: 12, color: colors.textDim, textAlign: "right" },
  cardTitle: { ...type.title, fontSize: 18, color: colors.text, textAlign: "right" },
  cardBody: { ...type.body, fontSize: 14, color: colors.textDim, textAlign: "right" },
  fullName: { ...type.title, fontSize: 18, color: colors.text, textAlign: "right" },
  email: { ...type.label, color: colors.textDim, textAlign: "right" },
  badgeRow: { flexDirection: "row" },
  badge: {
    borderRadius: radius.pill,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
  },
  badgePremium: { backgroundColor: "rgba(255,211,72,0.18)" },
  badgeFree: { backgroundColor: colors.chipBg },
  badgeText: { ...type.label, fontSize: 12 },
  badgeTextPremium: { color: colors.lessons },
  badgeTextFree: { color: colors.textDim },
  upsell: {
    marginTop: space.xs,
    backgroundColor: colors.lessons,
    borderRadius: radius.pill,
    paddingVertical: space.sm,
    alignItems: "center",
  },
  upsellText: { fontFamily: font.bold, fontSize: 14, color: colors.onAccent },
  // Quieter than the yellow primary: «إضافة كلمة مرور» is optional.
  secondaryButton: {
    alignItems: "center",
    justifyContent: "center",
    height: 48,
    borderRadius: radius.pill,
    backgroundColor: colors.chipBg,
  },
  secondaryButtonText: { fontFamily: font.bold, fontSize: 15, color: colors.text },
  // Red text on the quiet fill, like the old home-menu item: it ends the
  // session, but unlike deleting the account it is not destructive.
  logoutButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
    height: 48,
    borderRadius: radius.pill,
    backgroundColor: colors.chipBg,
  },
  logoutText: { fontFamily: font.bold, fontSize: 15, color: colors.danger },
  methodRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  methodText: { ...type.label, color: colors.text, flex: 1, textAlign: "right" },
  progressText: { ...type.label, color: colors.textDim, textAlign: "right" },
  devButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.sm,
    backgroundColor: colors.chipBg,
    borderRadius: radius.pill,
    paddingVertical: space.md,
  },
  devButtonText: { fontFamily: font.bold, fontSize: 15, color: colors.text },
});
