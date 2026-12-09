import {
  Tajawal_400Regular,
  Tajawal_500Medium,
  Tajawal_700Bold,
  Tajawal_800ExtraBold,
  useFonts,
} from "@expo-google-fonts/tajawal";
import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { I18nManager, StyleSheet, Text, View } from "react-native";
import { useEffect } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AuthProvider, useAuth } from "@/auth/AuthContext";
import { migrate } from "@/db";
import { colors } from "@/theme/tokens";
import { UpdateGate } from "@/update/UpdateGate";

// LAYOUT DIRECTION IS LOCKED TO LTR — at import time, before any view exists.
//
// The whole app is built that way: Arabic is handled with textAlign: "right"
// and manual element order, so `left`/`right` mean literally that and the
// FIRST child of a row is drawn on the LEFT. The quiz answer grid (2 1 / 4 3),
// the shop carousel arrows, the back buttons and the home header all depend
// on it.
//
// Nothing enforced it until now. Expo's Android manifest ships
// android:supportsRtl="true" and React Native's allowRTL defaults to true, so
// an Android phone whose SYSTEM LANGUAGE is Arabic would flip every row in the
// app and mirror all of those screens. iOS never did, because the app declares
// no Arabic localization — which is why the bug was invisible in testing.
I18nManager.allowRTL(false);
I18nManager.forceRTL(false);

// Runs at import time, before React mounts. A throw here used to kill the app
// on launch with no UI at all — impossible to diagnose without a USB cable.
// Caught and remembered instead, so the app still starts and can say why.
let migrationError: string | null = null;
try {
  migrate();
} catch (e) {
  migrationError = e instanceof Error ? e.message : String(e);
  console.error("[db] migrate() failed at startup:", e);
}

// The WHOLE app rotates (owner decision 2026-08-14): app.json declares
// "default" orientation and nothing locks it, so every screen must hold up in
// landscape — see useResponsive for the shared breakpoint.
SplashScreen.preventAutoHideAsync();

function Gate() {
  const { hydrated, user } = useAuth();
  const [fontsLoaded] = useFonts({
    Tajawal_400Regular,
    Tajawal_500Medium,
    Tajawal_700Bold,
    Tajawal_800ExtraBold,
  });

  useEffect(() => {
    if (hydrated && fontsLoaded) void SplashScreen.hideAsync();
  }, [hydrated, fontsLoaded]);

  // The local database is what every learning screen reads from, so there is no
  // usable app without it. Say so rather than showing an empty screen.
  if (migrationError) {
    return (
      <View style={styles.fatal}>
        <Text style={styles.fatalTitle}>تعذّر تشغيل التطبيق</Text>
        <Text style={styles.fatalBody}>{migrationError}</Text>
      </View>
    );
  }

  if (!hydrated || !fontsLoaded) return null;

  // SIGN-IN FIRST (owner decision 2026-12-09 — undoes the 2026-11-12 guest
  // mode): nothing opens without an account. Signed out, only (auth) exists;
  // signed in, only (main). A sign-in, sign-out or ended session swaps the two
  // by itself, which is why no auth screen navigates to home and no sign-out
  // path navigates to the login screen.
  return (
    <>
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.bg },
        }}
      >
        <Stack.Protected guard={!!user}>
          <Stack.Screen name="(main)" />
        </Stack.Protected>
        <Stack.Protected guard={!user}>
          <Stack.Screen name="(auth)" />
        </Stack.Protected>
      </Stack>
      {/* «يوجد تحديث جديد» — covers everything, signed in or not, when the
          panel's minimum version is above this app's. Renders nothing
          otherwise (and on any network failure). */}
      <UpdateGate />
    </>
  );
}

export default function RootLayout() {
  return (
    // Required by react-native-gesture-handler: without it GestureDetector
    // silently receives no touches on Android (the image viewer's pinch/pan).
    <GestureHandlerRootView style={{ flex: 1 }}>
      {/* Required by useSafeAreaInsets — without it the hook throws. The quiz
          needs real insets in landscape, where the notch and home indicator sit
          beside the controls rather than above them. */}
      <SafeAreaProvider>
        <AuthProvider>
          <StatusBar style="light" />
          <Gate />
        </AuthProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

const styles = StyleSheet.create({
  fatal: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    gap: 12,
    backgroundColor: colors.bg,
  },
  fatalTitle: { color: colors.text, fontSize: 18, textAlign: "center" },
  fatalBody: { color: colors.textDim, fontSize: 13, textAlign: "center" },
});
