import { router } from "expo-router";
import { useState } from "react";
import { Alert, KeyboardAvoidingView, ScrollView, StyleSheet, Text } from "react-native";
import { ApiError } from "@/api/client";
import { useAuth } from "@/auth/AuthContext";
import { AppTextInput } from "@/components/AppTextInput";
import { AuthBackBar } from "@/components/AuthBackBar";
import { PrimaryButton } from "@/components/PrimaryButton";
import { ScreenBackground } from "@/components/ScreenBackground";
import { colors, space, type } from "@/theme/tokens";
import { useBottomInset } from "@/theme/useScreenInsets";

/**
 * «إضافة كلمة مرور» (owner decision 2026-12-09), from الإعدادات, for an account
 * created with Google or Apple. Optional — never asked at sign-up. Afterwards
 * the account ALSO signs in with phone + password: the way out for an Apple
 * account moving to an Android phone (no Apple button there) or a lost Gmail.
 *
 * The 3 digits come with it, exactly as on the register form, so «نسيت كلمة
 * المرور» works for this password too. Only for an account with NO password;
 * the server refuses otherwise (this is not a password change).
 */
export default function AddPasswordScreen() {
  const { user, addPassword } = useAuth();
  const bottomInset = useBottomInset();
  const [password, setPassword] = useState("");
  const [cinLast3, setCinLast3] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const submit = async () => {
    setError(null);
    if (password.length < 8) {
      setError("كلمة المرور يجب أن تكون 8 أحرف على الأقل");
      return;
    }
    if (!/^[0-9]{3}$/.test(cinLast3.trim())) {
      setError("اختر 3 أرقام لاستعادة كلمة المرور");
      return;
    }
    setLoading(true);
    try {
      await addPassword(password, cinLast3.trim());
      Alert.alert(
        "تمت إضافة كلمة المرور",
        `يمكنك الآن الدخول أيضاً برقم هاتفك${user?.phone ? ` (${user.phone})` : ""} وكلمة المرور.`,
        [{ text: "حسناً", onPress: () => router.back() }],
      );
    } catch (e) {
      if (e instanceof ApiError && e.status === 429) {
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
      <KeyboardAvoidingView behavior="padding" style={styles.flex}>
        <ScrollView
          contentContainerStyle={[styles.content, { paddingBottom: bottomInset }]}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={styles.title}>إضافة كلمة مرور</Text>
          <Text style={styles.subtitle}>
            لتتمكن أيضاً من الدخول برقم هاتفك وكلمة المرور، مثلاً من هاتف آخر.
          </Text>

          {error && <Text style={styles.error}>{error}</Text>}

          {/* ONE password box, no «تأكيد كلمة المرور» — iOS refuses typing
              in the second of two secure boxes in a row; see forgot.tsx. The
              eye shows what was typed. Same setup as register's box. */}
          <AppTextInput
            label="كلمة المرور (8 أحرف فأكثر)"
            ltr
            secureTextEntry
            autoCapitalize="none"
            autoCorrect={false}
            value={password}
            onChangeText={setPassword}
          />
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

          <PrimaryButton
            label="حفظ كلمة المرور"
            loading={loading}
            disabled={!password || !cinLast3.trim()}
            onPress={() => void submit()}
          />
        </ScrollView>
      </KeyboardAvoidingView>
    </ScreenBackground>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  flex: { flex: 1 },
  content: {
    padding: space.lg,
    gap: space.md,
    width: "100%",
    maxWidth: 520,
    alignSelf: "center",
  },
  title: { ...type.display, color: colors.text, textAlign: "right" },
  subtitle: { ...type.body, color: colors.textDim, textAlign: "right" },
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
