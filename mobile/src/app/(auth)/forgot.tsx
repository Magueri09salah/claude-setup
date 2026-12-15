import { router } from "expo-router";
import { useState } from "react";
import {
  KeyboardAvoidingView,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
} from "react-native";
import { api, ApiError } from "@/api/client";
import { AppTextInput } from "@/components/AppTextInput";
import { AuthBackBar } from "@/components/AuthBackBar";
import { Icon } from "@/components/Icon";
import { PrimaryButton } from "@/components/PrimaryButton";
import { ScreenBackground } from "@/components/ScreenBackground";
import { colors, font, space, type } from "@/theme/tokens";
import { useBottomInset } from "@/theme/useScreenInsets";

/** The two new-password boxes — see the note where they are rendered. */
const PASSWORD_BOX = {
  ltr: true,
  secureTextEntry: true,
  textContentType: "oneTimeCode",
  autoComplete: "off",
  importantForAutofill: "no",
  autoCapitalize: "none",
  autoCorrect: false,
  spellCheck: false,
} as const;

// Two steps on one screen: prove ownership with the phone + the 3 digits the
// candidate chose at registration, then pick a new password. The password
// fields only appear after the code is accepted, so nobody types a new password
// to be told the code was wrong. Three wrong codes lock the account for 24h
// (server-side).
export default function ForgotPasswordScreen() {
  // Edge to edge: end above Android's navigation bar (owner report 2026-12-15).
  const paddingBottom = useBottomInset(space.lg);
  const [phone, setPhone] = useState("");
  const [cin, setCin] = useState("");
  const [resetToken, setResetToken] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [loading, setLoading] = useState(false);

  const fail = (e: unknown) => {
    if (e instanceof ApiError) {
      // The API's messages already carry the attempts left / lockout hours.
      setError(e.message);
    } else {
      setError("تعذر الاتصال بالخادم — تحقق من الشبكة");
    }
  };

  const verify = async () => {
    setError(null);
    if (!/^[0-9]{3}$/.test(cin.trim())) {
      setError("أدخل الأرقام الثلاثة التي اخترتها عند التسجيل");
      return;
    }
    setLoading(true);
    try {
      const r = await api<{ resetToken: string }>("/auth/forgot/verify", {
        method: "POST",
        json: { phone: phone.trim(), cinLast3: cin.trim() },
      });
      setResetToken(r.resetToken);
    } catch (e) {
      fail(e);
    } finally {
      setLoading(false);
    }
  };

  const submit = async () => {
    setError(null);
    if (password.length < 8) {
      setError("كلمة المرور يجب أن تكون 8 أحرف على الأقل");
      return;
    }
    if (password !== confirm) {
      setError("كلمتا المرور غير متطابقتين");
      return;
    }
    setLoading(true);
    try {
      await api("/auth/forgot/reset", {
        method: "POST",
        json: { resetToken, newPassword: password },
      });
      setDone(true);
    } catch (e) {
      fail(e);
    } finally {
      setLoading(false);
    }
  };

  if (done) {
    return (
      <ScreenBackground style={styles.screen}>
        <AuthBackBar />
        <ScrollView contentContainerStyle={[styles.centered, { paddingBottom }]}>
          <Icon name="checkCircle" size={48} color={colors.success} />
          <Text style={styles.title}>تم تغيير كلمة المرور</Text>
          <Text style={styles.subtitle}>
            سجّل الدخول برقم هاتفك وكلمة المرور الجديدة.
          </Text>
          <PrimaryButton
            label="تسجيل الدخول"
            // Back to the login screen this was opened from, rather than a
            // fresh one on top of it.
            onPress={() =>
              router.canGoBack() ? router.back() : router.replace("/login")
            }
          />
        </ScrollView>
      </ScreenBackground>
    );
  }

  return (
    <ScreenBackground style={styles.screen}>
      {/* Every page has a way back (owner request 2026-11-30) — this one had
          none, unlike login and register beside it. */}
      <AuthBackBar />
      {/* "padding" on Android too — see register.tsx. */}
      <KeyboardAvoidingView
        behavior="padding"
        style={styles.flex}
      >
        <ScrollView
          contentContainerStyle={[styles.content, { paddingBottom }]}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={styles.title}>نسيت كلمة المرور</Text>
          <Text style={styles.subtitle}>
            {resetToken
              ? "اختر كلمة مرور جديدة لحسابك"
              : "أدخل رقم هاتفك والأرقام الثلاثة التي اخترتها عند التسجيل"}
          </Text>

          {error && <Text style={styles.error}>{error}</Text>}

          {!resetToken ? (
            <>
              <AppTextInput
                label="رقم الهاتف"
                ltr
                autoComplete="tel"
                keyboardType="phone-pad"
                placeholder="06XXXXXXXX / 07XXXXXXXX"
                value={phone}
                onChangeText={setPhone}
              />
              <AppTextInput
                label="3 أرقام لاستعادة كلمة المرور"
                ltr
                keyboardType="number-pad"
                maxLength={3}
                placeholder="123"
                value={cin}
                onChangeText={setCin}
              />
              <Text style={styles.hint}>
                لديك 3 محاولات فقط، بعدها يُقفل الاسترجاع 24 ساعة
              </Text>
              <PrimaryButton
                label="تحقق"
                loading={loading}
                disabled={!phone.trim() || !cin.trim()}
                onPress={() => void verify()}
              />
            </>
          ) : (
            <>
              {/* The confirm box would not take typing — on iPhone (owner
                  report 2026-09-24) and, still, on BOTH platforms (2026-11-30).
                  The 09-24 attempt marked both boxes "newPassword", which is
                  exactly what invites the phone's password manager in: iOS lays
                  its yellow "Strong Password" AutoFill over the pair and the
                  second box swallows keystrokes, and Android's autofill
                  (Google / Samsung Pass) offers to fill a generated password
                  the same way. These boxes now tell BOTH managers to stay out:
                  `oneTimeCode` is the known iOS switch that keeps Strong
                  Password off a secure field, and autoComplete off +
                  importantForAutofill no do the same on Android. Nothing is
                  lost — the app has no associated domain, so a saved password
                  could never be offered back here anyway. Keep the two boxes
                  identical: the bug was always about the SECOND one. */}
              <AppTextInput
                label="كلمة المرور الجديدة (8 أحرف فأكثر)"
                {...PASSWORD_BOX}
                value={password}
                onChangeText={setPassword}
              />
              <AppTextInput
                label="تأكيد كلمة المرور"
                {...PASSWORD_BOX}
                value={confirm}
                onChangeText={setConfirm}
              />
              <PrimaryButton
                label="حفظ كلمة المرور"
                loading={loading}
                disabled={!password || !confirm}
                onPress={() => void submit()}
              />
            </>
          )}

          <Pressable onPress={() => router.back()}>
            <Text style={styles.link}>رجوع لتسجيل الدخول</Text>
          </Pressable>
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
    // Forms stay a comfortable width when the phone is turned sideways.
    width: "100%",
    maxWidth: 520,
    alignSelf: "center",
  },
  centered: {
    flexGrow: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: space.xl,
    gap: space.md,
  },
  title: { ...type.display, fontSize: 26, color: colors.text, textAlign: "center" },
  subtitle: { ...type.body, color: colors.textDim, textAlign: "center" },
  hint: { ...type.label, fontSize: 12, color: colors.textDim, textAlign: "center" },
  error: {
    ...type.label,
    color: colors.danger,
    textAlign: "center",
  },
  link: {
    fontFamily: font.medium,
    fontSize: 14,
    color: colors.lessons,
    textAlign: "center",
  },
});
