import { router } from "expo-router";
import { Pressable } from "react-native";
import { colors } from "../theme/tokens";
import { Icon } from "./Icon";

/**
 * ← for the bottom-tab pages other than home — «الدروس التطبيقية», «تقدّمي»,
 * «الإعدادات» (owner request 2026-11-30: a back button on EVERY page). This
 * overrides the ui-design rule that tab roots carry none.
 *
 * A tab has nothing underneath it to pop back to (the home card switches to
 * the «الدروس التطبيقية» tab, it does not push a page), so ← means
 * «الرئيسية». Same arrow, size and place — first child of the header row, so
 * on the left — as every pushed screen.
 */
export function TabBackButton() {
  return (
    <Pressable
      onPress={() => router.navigate("/")}
      hitSlop={10}
      accessibilityRole="button"
      accessibilityLabel="رجوع إلى الرئيسية"
    >
      <Icon name="back" size={26} color={colors.text} />
    </Pressable>
  );
}
