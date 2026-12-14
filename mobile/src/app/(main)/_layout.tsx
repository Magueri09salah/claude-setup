import { Stack } from "expo-router";
import { useEffect } from "react";
import { AppState } from "react-native";
import { checkSession } from "@/api/client";
import {
  attachNotificationHandlers,
  registerPushToken,
} from "@/notifications/push";
import { pushAttempts } from "@/quiz/pushAttempts";
import { startAutoSync, syncIfDue } from "@/sync/engine";
import { colors } from "@/theme/tokens";

export default function MainLayout() {
  // Foreground triggers: content check + eager attempt upload, and a check
  // that no other phone has logged into this account since.
  useEffect(() => {
    void checkSession();
    void pushAttempts();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        void checkSession();
        syncIfDue({ foreground: true });
        void pushAttempts();
      }
    });
    return () => sub.remove();
  }, []);

  // And while the app stays open on screen, the same check once a minute
  // (owner request 2026-12-13): a series the owner just published, or access
  // just opened or renewed, shows up without closing and reopening the app.
  useEffect(() => startAutoSync(), []);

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
