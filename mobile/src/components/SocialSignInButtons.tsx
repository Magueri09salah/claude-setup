import { router } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, Platform, StyleSheet, Text, View } from "react-native";
import { ApiError } from "../api/client";
import type { SocialProvider } from "../api/types";
import { useAuth, type SocialOutcome } from "../auth/AuthContext";
import { appleAvailable, googleAvailable, SocialSignInError } from "../auth/social";
import { colors, font, radius, space, type } from "../theme/tokens";
import { BrandIcon, GoogleMark } from "./BrandIcon";
import { PressableScale } from "./PressableScale";

/*
 * Brand-mandated colours, not theme ones. Google's sign-in branding gives
 * three approved button styles; on a dark screen that is the dark one
 * (#131314 fill, #8E918F outline, #E3E3E3 text). Apple's rules: on a dark
 * background, the WHITE button with black logo and text.
 */
const GOOGLE = { fill: "#131314", outline: "#8E918F", ink: "#E3E3E3" };
const APPLE = { fill: "#FFFFFF", ink: "#000000" };

interface Props {
  /**
   * A provider whose sign-in is waiting to be LINKED (login screen): tapping
   * it again would only ask for the phone again, so it is not offered.
   */
  hide?: SocialProvider | null;
  /** Shown in the screen's own error box; null clears it. */
  onError: (message: string | null) => void;
}

/**
 * «المتابعة باستخدام Google / Apple» (owner decision 2026-12-09), on the
 * login and register screens. One tap signs in an account that has the
 * provider; an unknown one continues to the phone step (/complete).
 *
 * Apple only on iPhone (Android has no Apple button). Apple's button comes
 * first and is the same size as Google's: App Review wants the two offered as
 * equals. Each button hides itself when it cannot work (no client id in
 * app.json yet, an app binary without the native module) and the whole block,
 * divider included, renders nothing when neither can.
 */
export function SocialSignInButtons({ hide = null, onError }: Props) {
  const { signInWithGoogle, signInWithApple } = useAuth();
  const [appleReady, setAppleReady] = useState(false);
  const [busy, setBusy] = useState<SocialProvider | null>(null);

  useEffect(() => {
    let alive = true;
    void appleAvailable().then((ok) => {
      if (alive) setAppleReady(ok);
    });
    return () => {
      alive = false;
    };
  }, []);

  const showGoogle = googleAvailable() && hide !== "google";
  const showApple = Platform.OS === "ios" && appleReady && hide !== "apple";
  if (!showGoogle && !showApple) return null;

  const run = async (provider: SocialProvider, start: () => Promise<SocialOutcome>) => {
    onError(null);
    setBusy(provider);
    try {
      const outcome = await start();
      // "signed_in" needs nothing: the root layout swaps in the app by itself.
      if (outcome === "needs_phone") router.push("/complete");
    } catch (e) {
      onError(messageFor(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <View style={styles.block}>
      {showApple && (
        <PressableScale
          onPress={() => void run("apple", signInWithApple)}
          disabled={busy !== null}
          style={[styles.button, styles.apple]}
          accessibilityRole="button"
          accessibilityLabel="المتابعة باستخدام Apple"
        >
          <View style={styles.logo}>
            <BrandIcon platform="APPLE" size={20} color={APPLE.ink} />
          </View>
          {busy === "apple" ? (
            <ActivityIndicator color={APPLE.ink} />
          ) : (
            <Text style={[styles.label, { color: APPLE.ink }]}>المتابعة باستخدام Apple</Text>
          )}
        </PressableScale>
      )}
      {showGoogle && (
        <PressableScale
          onPress={() => void run("google", signInWithGoogle)}
          disabled={busy !== null}
          style={[styles.button, styles.google]}
          accessibilityRole="button"
          accessibilityLabel="المتابعة باستخدام Google"
        >
          <View style={styles.logo}>
            <GoogleMark size={20} />
          </View>
          {busy === "google" ? (
            <ActivityIndicator color={GOOGLE.ink} />
          ) : (
            <Text style={[styles.label, { color: GOOGLE.ink }]}>المتابعة باستخدام Google</Text>
          )}
        </PressableScale>
      )}

      <View style={styles.divider}>
        <View style={styles.rule} />
        <Text style={styles.or}>أو برقم الهاتف</Text>
        <View style={styles.rule} />
      </View>
    </View>
  );
}

function messageFor(e: unknown): string {
  if (e instanceof SocialSignInError) return e.message;
  if (e instanceof ApiError) {
    if (e.status === 429) return "محاولات كثيرة — انتظر دقيقة ثم حاول مجدداً";
    // The server's own Arabic message: «هذا الحساب مرتبط بهاتف آخر», a token
    // it could not verify, the service being briefly unavailable.
    return e.message;
  }
  return "تعذر الاتصال بالخادم — تحقق من الشبكة";
}

const styles = StyleSheet.create({
  block: { gap: space.md },
  button: {
    height: 52,
    borderRadius: radius.pill,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.xxl,
  },
  google: { backgroundColor: GOOGLE.fill, borderWidth: 1, borderColor: GOOGLE.outline },
  apple: { backgroundColor: APPLE.fill },
  // Logo pinned to the left edge, label centred — both brands' layout.
  logo: {
    position: "absolute",
    left: space.lg,
    top: 0,
    bottom: 0,
    justifyContent: "center",
  },
  label: { fontFamily: font.bold, fontSize: 16 },
  divider: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.sm,
    marginTop: space.xs,
  },
  rule: { flex: 1, height: 1, backgroundColor: colors.border },
  or: { ...type.label, fontSize: 13, color: colors.textDim },
});
