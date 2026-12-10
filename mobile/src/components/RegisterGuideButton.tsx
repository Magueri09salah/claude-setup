import { useEffect, useState } from "react";
import { Linking, StyleSheet, Text, View } from "react-native";
import { api } from "../api/client";
import { colors, font, radius, space } from "../theme/tokens";
import { Icon } from "./Icon";
import { PressableScale } from "./PressableScale";

interface Support {
  // Optional: a server not yet redeployed does not send it.
  registerGuideUrl?: string | null;
}

// Kept for the life of the app, so going from login to register (or back)
// shows the button at once instead of popping it in after a fetch.
let lastUrl: string | null = null;

function isWebUrl(url: string): boolean {
  return /^https?:\/\/\S+$/i.test(url);
}

/**
 * «شاهد طريقة التسجيل» (owner request 2026-12-10): above the Google / Apple
 * buttons on the login and register screens. Opens the link the owner sets
 * on the panel's لوحة المعلومات, outside the app (YouTube, TikTok…).
 *
 * Read from /content/support, which answers without an account. Renders
 * nothing while there is no link: none set on the panel, offline on a first
 * launch, or a server without the field. The server only stores http(s)
 * links; the check here is the second lock, because Linking.openURL would
 * open any scheme an installed app has registered.
 */
export function RegisterGuideButton() {
  const [url, setUrl] = useState<string | null>(lastUrl);

  useEffect(() => {
    let alive = true;
    api<Support>("/content/support")
      .then((s) => {
        const next = s.registerGuideUrl && isWebUrl(s.registerGuideUrl) ? s.registerGuideUrl : null;
        lastUrl = next;
        if (alive) setUrl(next);
      })
      // Offline: keep whatever the last answer was.
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  if (!url) return null;

  return (
    <PressableScale
      onPress={() => void Linking.openURL(url).catch(() => undefined)}
      style={styles.button}
      accessibilityRole="link"
      accessibilityLabel="شاهد طريقة التسجيل"
    >
      <View style={styles.icon}>
        <Icon name="play" size={22} color={colors.lessons} />
      </View>
      <Text style={styles.label}>شاهد طريقة التسجيل</Text>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  // Same size and layout as the Google / Apple buttons under it (icon pinned
  // left, label centred), outlined so it never competes with the yellow
  // «تسجيل الدخول» button further down.
  button: {
    height: 52,
    borderRadius: radius.pill,
    borderWidth: 1.5,
    borderColor: colors.lessons,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.xxl,
  },
  icon: {
    position: "absolute",
    left: space.lg,
    top: 0,
    bottom: 0,
    justifyContent: "center",
  },
  label: { fontFamily: font.bold, fontSize: 16, color: colors.lessons },
});
