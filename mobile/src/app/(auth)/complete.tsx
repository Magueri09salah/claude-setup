import { Redirect, router } from "expo-router";
import { useState } from "react";
import { KeyboardAvoidingView, ScrollView, StyleSheet, Text, View } from "react-native";
import { ApiError } from "@/api/client";
import { announceOpenAccount } from "@/auth/afterSignIn";
import { PHONE_TAKEN, SIGNUP_EXPIRED, useAuth } from "@/auth/AuthContext";
import { AppTextInput } from "@/components/AppTextInput";
import { AuthBackBar } from "@/components/AuthBackBar";
import { BrandIcon, GoogleMark } from "@/components/BrandIcon";
import { PrimaryButton } from "@/components/PrimaryButton";
import { ScreenBackground } from "@/components/ScreenBackground";
import { colors, font, radius, space, type } from "@/theme/tokens";
import { useBottomInset } from "@/theme/useScreenInsets";

/**
 * The phone step after a FIRST Google/Apple sign-in (owner decision
 * 2026-12-09). Mandatory: no account exists until a number is given, so
 * leaving here (back arrow, closing the app) creates nothing and the next
 * Google/Apple tap lands here again. No password, no username — the server
 * makes the username from the Gmail.
 *
 * The number matters because المجموعة المجانية opens accounts BY NUMBER, so
 * it is asked here with the same rules and hint as the register form. On
 * iPhone, Apple allows asking for it only because the app needs it to work:
 * the screen says what it is for, and never asks for the name or email Apple
 * already gave.
 *
 * Number already has an account: tied to THIS phone → the server links it
 * and signs in at once (2026-12-12); otherwise → back to the login page in
 * LINK MODE (password once).
 */
export default function CompleteSignupScreen() {
  const { user, pending, completeSocialSignup, cancelPending } = useAuth();
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // Edge to edge: end above Android's navigation bar (owner report 2026-12-15).
  // Before the early return below — a hook must run on every render.
  const paddingBottom = useBottomInset(space.lg);

  // Opened without a pending sign-in (an old link, a restored screen). Not
  // while signing in: the root layout is already swapping this group out.
  // (A pending that switched to LINK MODE is handled by submit's dismissTo —
  // redirecting here as well would navigate twice.)
  if (!pending) return user ? null : <Redirect href="/login" />;

  const providerName = pending.provider === "google" ? "Google" : "Apple";

  const leave = () => {
    cancelPending();
    if (router.canGoBack()) router.back();
    else router.replace("/login");
  };

  const submit = async () => {
    setError(null);
    if (phone.trim().length < 9) {
      setError("أدخل رقم هاتفك");
      return;
    }
    setLoading(true);
    try {
      const { user: account, linked } = await completeSocialSignup(phone.trim());
      // An existing account linked on this phone already got «تم الربط»;
      // "your account is open" is for a NEW account the allowlist opened.
      if (!linked) announceOpenAccount(account);
    } catch (e) {
      if (e instanceof ApiError && e.code === PHONE_TAKEN) {
        // AuthContext switched the pending sign-in to LINK MODE; the login
        // page under this one now shows the number and the explanation.
        router.dismissTo("/login");
        return;
      }
      if (e instanceof ApiError && e.code === SIGNUP_EXPIRED) {
        setError(`انتهت مدة الطلب — اضغط على «المتابعة باستخدام ${providerName}» من جديد.`);
      } else if (e instanceof ApiError && e.status === 400) {
        setError("رقم هاتف غير صالح");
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
      <AuthBackBar onPress={leave} />
      {/* "padding" on Android too — see register.tsx. */}
      <KeyboardAvoidingView behavior="padding" style={styles.flex}>
        <ScrollView
          contentContainerStyle={[styles.content, { paddingBottom }]}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={styles.title}>خطوة أخيرة</Text>
          <Text style={styles.subtitle}>
            أدخل رقم هاتفك لإكمال إنشاء حسابك — بدون كلمة مرور.
          </Text>

          {/* Which Google/Apple account this is, so nobody finishes the
              sign-up on the wrong one. */}
          <View style={styles.account}>
            {pending.provider === "google" ? (
              <GoogleMark size={18} />
            ) : (
              <BrandIcon platform="APPLE" size={18} color={colors.text} />
            )}
            <Text style={styles.accountText} numberOfLines={1}>
              {pending.email ?? `حساب ${providerName}`}
            </Text>
          </View>

          {error && <Text style={styles.error}>{error}</Text>}

          <AppTextInput
            label="رقم الهاتف"
            ltr
            autoComplete="tel"
            keyboardType="phone-pad"
            placeholder="06XXXXXXXX / 07XXXXXXXX"
            value={phone}
            onChangeText={setPhone}
          />
          {/* Same two hints as the register form: what the number is for,
              and the school's special registration numbers (2026-09-29). */}
          <Text style={styles.hint}>
            المدرسة تفتح المحتوى لحسابك بهذا الرقم. إذا أعطتك المدرسة رقماً خاصاً
            للتسجيل، اكتبه هنا بدل رقم هاتفك — الأرقام فقط بدون حروف.
          </Text>

          <PrimaryButton
            label="إنشاء الحساب"
            loading={loading}
            disabled={!phone.trim()}
            onPress={() => void submit()}
          />
          <Text style={styles.hint}>
            بعدها تدخل إلى حسابك بالضغط على «المتابعة باستخدام {providerName}».
          </Text>
        </ScrollView>
      </KeyboardAvoidingView>
    </ScreenBackground>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  flex: { flex: 1 },
  content: {
    flexGrow: 1,
    justifyContent: "center",
    padding: space.lg,
    gap: space.md,
    width: "100%",
    maxWidth: 520,
    alignSelf: "center",
  },
  title: { ...type.display, color: colors.text, textAlign: "right" },
  subtitle: { ...type.body, color: colors.textDim, textAlign: "right" },
  account: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    alignSelf: "flex-end",
    maxWidth: "100%",
    backgroundColor: colors.chipBg,
    borderRadius: radius.pill,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  accountText: {
    ...type.label,
    fontFamily: font.medium,
    color: colors.text,
    flexShrink: 1,
  },
  hint: { ...type.label, fontSize: 12, color: colors.textDim, textAlign: "center" },
  error: {
    ...type.label,
    color: colors.danger,
    backgroundColor: "rgba(229,72,77,0.14)",
    padding: space.md,
    borderRadius: 12,
    textAlign: "right",
  },
});
