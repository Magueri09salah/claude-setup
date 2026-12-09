import { Stack } from "expo-router";
import { useEffect } from "react";
import { AppState } from "react-native";
import { checkSession } from "@/api/client";
import {
  attachNotificationHandlers,
  registerPushToken,
} from "@/notifications/push";
import { pushAttempts } from "@/quiz/pushAttempts";
import { maybeSyncOnForeground } from "@/sync/engine";
import { colors } from "@/theme/tokens";

export default function MainLayout() {
  // Foreground triggers: throttled content sync + eager attempt upload, and a
  // check that no other phone has logged into this account since.
  useEffect(() => {
    void checkSession();
    void pushAttempts();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void checkSession();
        void maybeSyncOnForeground();
        void pushAttempts();
      }
    });
    return () => sub.remove();
  }, []);

  // Tapping a live notification opens the stream URL natively.
  useEffect(() => attachNotificationHandlers(), []);

  // Every launch re-registers this phone's push token on the account (tokens
  // change, and a phone signed in before an update never re-signs in). Since
  // 2026-12-09 this group only exists while signed in, so this is also where
  // a brand-new account is first asked for the notification permission.
  useEffect(() => {
    void registerPushToken();
  }, []);

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.bg },
      }}
    />
  );
}
