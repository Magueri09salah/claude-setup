import { ActivityIndicator, StyleSheet } from "react-native";
import { colors, radius } from "../theme/tokens";
import { Icon } from "./Icon";
import { PressableScale } from "./PressableScale";

interface Props {
  refreshing: boolean;
  onPress: () => void;
}

/**
 * Header refresh button (owner request 2026-12-15), the same 40pt chip as the
 * lives bell so the two sit as a pair on home. While a refresh runs the icon
 * becomes a lane-yellow spinner and a second tap does nothing.
 */
export function RefreshButton({ refreshing, onPress }: Props) {
  return (
    <PressableScale
      onPress={onPress}
      disabled={refreshing}
      style={styles.button}
      accessibilityLabel="تحديث المحتوى"
      accessibilityState={{ busy: refreshing }}
    >
      {refreshing ? (
        <ActivityIndicator size="small" color={colors.lessons} />
      ) : (
        <Icon name="refresh" size={20} color={colors.text} />
      )}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  button: {
    width: 40,
    height: 40,
    borderRadius: radius.pill,
    backgroundColor: colors.chipBg,
    alignItems: "center",
    justifyContent: "center",
  },
});
