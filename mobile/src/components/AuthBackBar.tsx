import { router } from "expo-router";
import { Pressable, StyleSheet, View } from "react-native";
import { colors, space } from "../theme/tokens";
import { Icon } from "./Icon";

/**
 * Back arrow for the screens behind the login page (register, forgot, the
 * Google/Apple phone step). The login page itself is the front door since
 * 2026-12-09 and has none. Same arrow, size and place as every pushed screen.
 * `onPress` replaces the default (e.g. the phone step cancels its pending
 * sign-in first).
 */
export function AuthBackBar({ onPress }: { onPress?: () => void }) {
  return (
    <View style={styles.bar}>
      <Pressable
        onPress={
          onPress ??
          (() => (router.canGoBack() ? router.back() : router.replace("/login")))
        }
        hitSlop={10}
        accessibilityRole="button"
        accessibilityLabel="رجوع"
      >
        <Icon name="back" size={26} color={colors.text} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  // Matches the forms' own column so the arrow lines up with them on a tablet.
  bar: {
    flexDirection: "row",
    paddingHorizontal: space.lg,
    paddingTop: space.xxl,
    width: "100%",
    maxWidth: 520,
    alignSelf: "center",
  },
});
