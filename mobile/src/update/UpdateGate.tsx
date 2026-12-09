import * as Application from "expo-application";
import { useEffect, useState } from "react";
import { AppState, Linking, Platform, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { BrandLogo } from "@/components/BrandLogo";
import { PrimaryButton } from "@/components/PrimaryButton";
import { ScreenBackground } from "@/components/ScreenBackground";
import { API_URL } from "@/config";
import { colors, space, type } from "@/theme/tokens";

// «يوجد تحديث جديد» (owner request 2026-12-09). The owner sets a minimum app
// version per platform in the panel (لوحة المعلومات → إصدار التطبيق الأدنى);
// an app below it is covered by this page, whose only button opens the store.
//
// FAIL-OPEN: no connection, a server error or a missing minimum all mean "no
// block". Nobody is ever locked out of the app by a bad network.

const PLAY_PACKAGE = "com.codeboujida.app";
const APP_STORE_ID = "6814231359";

// Launch, then on every return to the screen, at most once a minute — a
// minimum set while a student has the app open still reaches them.
const CHECK_EVERY_MS = 60_000;
const TIMEOUT_MS = 8_000;

/** Numeric compare of "1.0.2"-style versions; missing parts count as 0. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map((n) => parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** The minimum this phone is below, or null when it may run. */
async function fetchRequiredVersion(): Promise<string | null> {
  const mine = Application.nativeApplicationVersion;
  if (!mine || (Platform.OS !== "android" && Platform.OS !== "ios")) {
    return null;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    // Plain fetch, no session: the login screen is blockable too, and an
    // expired token must not turn this into a 401.
    const res = await fetch(`${API_URL}/app-version`, {
      signal: controller.signal,
    });
    if (!res.ok) return null;
    const policy = (await res.json()) as {
      android?: string | null;
      ios?: string | null;
    };
    const min = Platform.OS === "ios" ? policy.ios : policy.android;
    return min && compareVersions(mine, min) < 0 ? min : null;
  } finally {
    clearTimeout(timer);
  }
}

function openStore(): void {
  const native =
    Platform.OS === "ios"
      ? `itms-apps://apps.apple.com/app/id${APP_STORE_ID}`
      : `market://details?id=${PLAY_PACKAGE}`;
  const web =
    Platform.OS === "ios"
      ? `https://apps.apple.com/app/id${APP_STORE_ID}`
      : `https://play.google.com/store/apps/details?id=${PLAY_PACKAGE}`;
  // A phone without the store app (rare on Android) gets the web page.
  Linking.openURL(native).catch(() => {
    void Linking.openURL(web).catch(() => undefined);
  });
}

/**
 * Rendered by the root layout NEXT TO the navigator, as an overlay: the
 * navigator stays mounted (push notifications and deep links call the
 * router), and this simply covers it while the app is too old.
 */
export function UpdateGate() {
  const insets = useSafeAreaInsets();
  const [required, setRequired] = useState<string | null>(null);

  useEffect(() => {
    let lastCheck = 0;
    const check = () => {
      if (Date.now() - lastCheck < CHECK_EVERY_MS) return;
      lastCheck = Date.now();
      fetchRequiredVersion()
        .then(setRequired)
        // Offline / server down: keep whatever the last answer was.
        .catch(() => undefined);
    };
    check();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") check();
    });
    return () => sub.remove();
  }, []);

  if (!required) return null;

  return (
    <ScreenBackground
      style={[
        StyleSheet.absoluteFill,
        styles.screen,
        { paddingTop: insets.top + space.xl, paddingBottom: insets.bottom + space.xl },
      ]}
    >
      <View style={styles.body}>
        <BrandLogo size={110} />
        <Text style={styles.title}>يوجد تحديث جديد</Text>
        <Text style={styles.text}>
          نسختك من التطبيق قديمة. حدّث التطبيق من المتجر لمتابعة الاستعمال.
        </Text>
        <View style={styles.button}>
          <PrimaryButton label="تحديث" onPress={openStore} />
        </View>
        <Text style={styles.versions}>
          {`نسختك ${Application.nativeApplicationVersion ?? "—"} · المطلوبة ${required}`}
        </Text>
      </View>
    </ScreenBackground>
  );
}

const styles = StyleSheet.create({
  screen: { paddingHorizontal: space.lg, justifyContent: "center" },
  // Reading width on a tablet / landscape, like the auth forms.
  body: {
    width: "100%",
    maxWidth: 420,
    alignSelf: "center",
    alignItems: "center",
    gap: space.md,
  },
  title: { ...type.display, color: colors.text, textAlign: "center" },
  text: { ...type.body, color: colors.textDim, textAlign: "center" },
  button: { alignSelf: "stretch", marginTop: space.sm },
  versions: { ...type.label, fontSize: 12, color: colors.textDim, textAlign: "center" },
});
