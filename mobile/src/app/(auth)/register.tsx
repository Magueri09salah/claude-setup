import { Link } from "expo-router";
import { useState } from "react";
import {
  KeyboardAvoidingView,
  ScrollView,
  StyleSheet,
  Text,
} from "react-native";
import { ApiError } from "@/api/client";
import { announceOpenAccount } from "@/auth/afterSignIn";
import { useAuth } from "@/auth/AuthContext";
import { AppTextInput } from "@/components/AppTextInput";
import { AuthBackBar } from "@/components/AuthBackBar";
import { PrimaryButton } from "@/components/PrimaryButton";
import { RegisterGuideButton } from "@/components/RegisterGuideButton";
import { SocialSignInButtons } from "@/components/SocialSignInButtons";
import { colors, font, space, type } from "@/theme/tokens";
import { ScreenBackground } from "@/components/ScreenBackground";
import { useBottomInset } from "@/theme/useScreenInsets";

export default function RegisterScreen() {
  const { register } = useAuth();
  // Edge to edge: the form scrolls, but its last line must end ABOVE
  // Android's navigation bar, not behind it (owner report 2026-12-15).
  const paddingBottom = useBottomInset(space.lg);
  const [username, setUsername] = useState("");
  const [phone, setPhone] = useState("");
  const [cinLast3, setCinLast3] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    setError(null);
    // Drop the invisible bidi marks that come with Arabic pasted from WhatsApp
    // and collapse runs of spaces, exactly the way the API does — the server is
    // the authority (api/src/modules/auth/username.ts); this only keeps the
    // message under the field honest about what it will accept.
    const name = username
      .replace(/[؜​-‏‪-‮⁦-⁩﻿]/g, "")
      .trim()
      .replace(/\s+/g, " ");
    if (name.length < 3) {
      setError("اسم المستخدم يجب أن يكون 3 أحرف على الأقل");
      return;
    }
    // Spaces are allowed (owner decision 2026-09-15) and Arabic (2026-09-18) —
    // a real name, not a handle. Nothing beyond the length is required: no
    // digit, no punctuation. Written as explicit ranges rather than \p{L}
    // because Hermes is the engine here, not V8.
    if (
      !/^[A-Za-z0-9؀-ۿݐ-ݿࢠ-ࣿﭐ-﷿ﹰ-ﻼ._@ -]+$/.test(
        name,
      )
    ) {
      setError("اسم المستخدم يقبل الحروف والأرقام والمسافة و . _ - @ فقط");
      return;
    }
    if (phone.trim().length < 9) {
      setError("أدخل رقم هاتفك — هو الذي تسجّل به الدخول");
      return;
    }
    if (!/^[0-9]{3}$/.test(cinLast3.trim())) {
      setError("اختر 3 أرقام لاستعادة كلمة المرور");
      return;
    }
    if (password.length < 8) {
      setError("كلمة المرور يجب أن تكون 8 أحرف على الأقل");
      return;
    }
    setLoading(true);
    try {
      const account = await register(name, phone.trim(), password, cinLast3.trim());
      // The root layout opens the app by itself; this only says so when the
      // school's list already opened the account.
      announceOpenAccount(account);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) {
        // The API says which of the two is taken — show that, not a guess.
        setError(e.message);
      } else if (e instanceof ApiError && e.status === 400) {
        setError("تحقق من صحة الحقول");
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
      <AuthBackBar />
      {/* "padding" on Android too (owner report 2026-11-03: the keyboard hid
          the password field). The app draws edge to edge, and in that mode
          Android no longer shrinks the window for the keyboard, so leaving
          Android to the system left the bottom of the form under the keys.
          Where a phone still resizes, KeyboardAvoidingView measures no overlap
          and adds nothing. Same on login and forgot. */}
      <KeyboardAvoidingView
        behavior="padding"
        style={styles.flex}
      >
        <ScrollView
          contentContainerStyle={[styles.content, { paddingBottom }]}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={styles.title}>إنشاء حساب جديد</Text>
          <Text style={styles.subtitle}>
            دقيقة واحدة وتبدأ التحضير لامتحان رخصة السياقة
          </Text>

          {error && <Text style={styles.error}>{error}</Text>}

          {/* Three ways to create an account (owner decision 2026-12-09):
              Google or Apple + the phone on the next screen, or this form. */}
          <RegisterGuideButton />
          <SocialSignInButtons onError={setError} />
          <Text style={styles.hint}>
            بهذه الاستمارة: تسجيل الدخول لاحقاً يكون برقم الهاتف وكلمة المرور
          </Text>

          {/* No `ltr` here, unlike the phone and CIN fields: this one now holds
              Arabic as well as Latin, and forcing left alignment puts an Arabic
              name on the wrong side of its own box. */}
          <AppTextInput
            label="اسم المستخدم"
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="الاسم والنسب"
            value={username}
            onChangeText={setUsername}
          />
          <AppTextInput
            label="رقم الهاتف"
            ltr
            autoComplete="tel"
            keyboardType="phone-pad"
            placeholder="06XXXXXXXX / 07XXXXXXXX"
            value={phone}
            onChangeText={setPhone}
          />
          {/* Some candidates are given a registration number by the school
              instead of using their own phone (allowlist, 2026-09-29). With
              only a phone-shaped placeholder to go on, those people assumed
              they had typed something wrong. The "digits only" half matters
              too: the number they are sent is written "MA.2233788760737664",
              and the keypad on this field cannot produce letters anyway. */}
          <Text style={styles.hint}>
            إذا أعطتك المدرسة رقماً خاصاً للتسجيل، اكتبه هنا بدل رقم هاتفك —
            الأرقام فقط بدون حروف
          </Text>
          <AppTextInput
            label="3 أرقام لاستعادة كلمة المرور"
            ltr
            keyboardType="number-pad"
            maxLength={3}
            placeholder="471"
            value={cinLast3}
            onChangeText={setCinLast3}
          />
          <Text style={styles.hint}>
            اختر 3 أرقام تتذكّرها — ستحتاجها وحدها لاستعادة كلمة المرور إذا نسيتها
          </Text>
          <AppTextInput
            label="كلمة المرور (8 أحرف فأكثر)"
            ltr
            secureTextEntry
            value={password}
            onChangeText={setPassword}
          />

          <PrimaryButton
            label="إنشاء الحساب"
            loading={loading}
            disabled={
              !username.trim() || !phone.trim() || !cinLast3.trim() || !password
            }
            onPress={() => void submit()}
          />

          {/* Back to the login page under this one, not a second copy. */}
          <Link href="/login" dismissTo style={styles.link}>
            لديك حساب بالفعل؟ <Text style={styles.linkStrong}>سجّل الدخول</Text>
          </Link>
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
  title: {
    ...type.display,
    color: colors.text,
    textAlign: "right",
  },
  hint: {
    ...type.label,
    fontSize: 12,
    color: colors.textDim,
    textAlign: "center",
  },
  subtitle: {
    ...type.body,
    color: colors.textDim,
    textAlign: "right",
    marginBottom: space.sm,
  },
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
    marginTop: space.sm,
  },
  linkStrong: { color: colors.lessons, fontFamily: font.bold },
});
