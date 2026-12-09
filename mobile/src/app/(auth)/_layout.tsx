import { Stack } from "expo-router";
import { colors } from "@/theme/tokens";

// The way in (2026-12-09: sign-in FIRST again, guest mode undone). The root
// layout shows this group only while nobody is signed in, and swaps it for
// (main) the moment a sign-in lands — no screen here navigates to home itself.
//
// login is the front door: listed first AND named as the initial route, so a
// cold start lands on it and not on whichever file sorts first ("complete",
// "forgot").
export const unstable_settings = { initialRouteName: "login" };

export default function AuthLayout() {
  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.bg },
      }}
    >
      <Stack.Screen name="login" />
      <Stack.Screen name="register" />
      <Stack.Screen name="complete" />
      <Stack.Screen name="forgot" />
    </Stack>
  );
}
