import { Link } from "expo-router";
import { useEffect, useState } from "react";
import {
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ApiError } from "@/api/client";
import { useAuth } from "@/auth/AuthContext";
import { BrandLogo } from "@/components/BrandLogo";
import { AppTextInput } from "@/components/AppTextInput";
import { PrimaryButton } from "@/components/PrimaryButton";
import { RegisterGuideButton } from "@/components/RegisterGuideButton";
import { SocialSignInButtons } from "@/components/SocialSignInButtons";
import { colors, font, radius, space, type } from "@/theme/tokens";
import { ScreenBackground } from "@/components/ScreenBackground";
import { useBottomInset } from "@/theme/useScreenInsets";

const PROVIDER_NAME = { google: "Google", apple: "Apple" } as const;

/**
 * The app's front door (2026-12-09: sign-in first again). Google / Apple on
 * top, phone + password under them, then the links to «نسيت كلمة المرور» and
 * the register form. No back arrow: there is nothing behind this page.
 *
 * LINK MODE — a Google/Apple sign-in whose number already had an account
 * (`pending.linkPhone`, see AuthContext): the number is filled in and a card
 * explains that signing in once, with what that account already has, links
 * the new provider to it.
 */
export default function LoginScreen() {
  const { login, pending, cancelPending } = useAuth();
  const linking = pending?.linkPhone ? pending : null;
  const [phone, setPhone] = useState(linking?.linkPhone ?? "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // Edge to edge: the page ends ABOVE Android's navigation bar and starts
  // under the status bar (owner report 2026-12-15 — «ليس لديك حساب؟» sat
  // behind the white 3-button bar). Small margins on purpose: with the logo
  // and gaps below, the whole page fits on a 360×800 phone without scrolling.
  const insets = useSafeAreaInsets();
  const paddingBottom = useBottomInset(space.md);

  // The phone step sends people BACK to this screen (already mounted), so the
  // number has to follow the pending link, not just the first render.
  useEffect(() => {
    if (linking?.linkPhone) {
      setPhone(linking.linkPhone);
      setError(null);
    }
  }, [linking?.linkPhone]);

  const submit = async () => {
    setError(null);
    setLoading(true);
    try {
      // Nothing to navigate to: the root layout swaps in the app by itself.
      await login(phone.trim(), password);
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        setError("رقم الهاتف أو كلمة المرور غير صحيحة");
      } else if (e instanceof ApiError && e.status === 429) {
        setError("محاولات كثيرة — انتظر دقيقة ثم حاول مجدداً");
      } else if (e instanceof ApiError) {
        setError(e.message);
      } else {
        setError("تعذر الاتصال بالخادم — تحقق من الشبكة");
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <ScreenBackground style={styles.screen}>
      {/* "padding" on Android too — see register.tsx. */}
      <KeyboardAvoidingView behavior="padding" style={styles.flex}>
        <ScrollView
          contentContainerStyle={[
            styles.content,
            { paddingTop: insets.top + space.md, paddingBottom },
          ]}
          keyboardShouldPersistTaps="handled"
        >
          <BrandLogo size={80} />
          <Text style={styles.title}>مرحباً بك 👋</Text>
          <Text style={styles.subtitle}>
            سجّل الدخول أو أنشئ حسابك للتحضير لامتحان رخصة السياقة
          </Text>

          {linking && (
            <View style={styles.linkCard}>
              <Text style={styles.linkTitle}>هذا الرقم لديه حساب من قبل</Text>
              <Text style={styles.linkBody}>
                سجّل الدخول إليه مرة واحدة — بكلمة المرور أو بالطريقة التي أنشأته
                بها — وسيُربط به حساب {PROVIDER_NAME[linking.provider]}
                {linking.email ? ` (${linking.email})` : ""}. بعدها تدخل بضغطة واحدة.
              </Text>
              <Pressable onPress={cancelPending} hitSlop={8} accessibilityRole="button">
                <Text style={styles.linkCancel}>إلغاء الربط</Text>
              </Pressable>
            </View>
          )}

          {error && <Text style={styles.error}>{error}</Text>}

          <RegisterGuideButton />
          <SocialSignInButtons hide={linking?.provider ?? null} onError={setError} />

          <AppTextInput
            label="رقم الهاتف"
            ltr
            autoCapitalize="none"
            autoComplete="tel"
            keyboardType="phone-pad"
            placeholder="06XXXXXXXX / 07XXXXXXXX"
            value={phone}
            onChangeText={setPhone}
          />
          <AppTextInput
            label="كلمة المرور"
            ltr
            secureTextEntry
            value={password}
            onChangeText={setPassword}
          />

          <View style={styles.submit}>
            <PrimaryButton
              label="تسجيل الدخول"
              loading={loading}
              disabled={!phone.trim() || !password}
              onPress={() => void submit()}
            />
          </View>

          <Link href="/forgot" style={styles.link}>
            نسيت كلمة المرور؟
          </Link>

          <Link href="/register" style={styles.link}>
            ليس لديك حساب؟ <Text style={styles.linkStrong}>سجّل الآن</Text>
          </Link>
        </ScrollView>
      </KeyboardAvoidingView>
    </ScreenBackground>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  flex: { flex: 1 },
  // Top/bottom padding come from the safe-area insets (see the component).
  // gap is space.sm, not md, and the logo is 80 (was 120): together that is
  // what lets the page fit one screen (owner decision 2026-12-15).
  content: {
    flexGrow: 1,
    justifyContent: "center",
    paddingHorizontal: space.lg,
    gap: space.sm,
    // Forms stay a comfortable width when the phone is turned sideways.
    width: "100%",
    maxWidth: 520,
    alignSelf: "center",
  },
  title: {
    ...type.display,
    color: colors.text,
    textAlign: "right",
  },
  subtitle: {
    ...type.body,
    color: colors.textDim,
    textAlign: "right",
  },
  // A little more air above the main button than between the fields.
  submit: { marginTop: space.sm },
  linkCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    // The design system's accent edge sits on the left (LTR layout).
    borderLeftWidth: 4,
    borderLeftColor: colors.lessons,
    padding: space.md,
    gap: space.xs,
  },
  linkTitle: { ...type.label, fontFamily: font.bold, color: colors.text, textAlign: "right" },
  linkBody: { ...type.label, color: colors.textDim, textAlign: "right" },
  linkCancel: { ...type.label, color: colors.lessons, textAlign: "left" },
  error: {
    ...type.label,
    color: colors.danger,
    backgroundColor: "rgba(229,72,77,0.14)",
    padding: space.md,
    borderRadius: 12,
    textAlign: "right",
  },
  link: {
    ...type.label,
    color: colors.textDim,
    textAlign: "center",
  },
  linkStrong: { color: colors.lessons, fontFamily: font.bold },
});
