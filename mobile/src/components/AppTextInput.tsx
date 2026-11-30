import { useState } from "react";
import {
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from "react-native";
import { colors, font, radius, space } from "../theme/tokens";
import { Icon } from "./Icon";

interface Props extends TextInputProps {
  label: string;
  // Email/password content is Latin — keep those fields LTR inside an RTL app.
  ltr?: boolean;
}

/** Room for the eye button inside a password box. */
const EYE_SPACE = 48;

/**
 * Every password box gets an eye (owner request 2026-11-30): passing
 * `secureTextEntry` is all a screen does — the field starts hidden and the eye
 * flips it. The eye sits on the LEFT, like every other control in the app
 * (LTR layout, controls first), with the box padded so typed text never runs
 * under it.
 */
export function AppTextInput({
  label,
  ltr = false,
  secureTextEntry,
  ...rest
}: Props) {
  const [shown, setShown] = useState(false);
  const isPassword = secureTextEntry === true;

  return (
    <View style={styles.wrap}>
      <Text style={styles.label}>{label}</Text>
      <View>
        <TextInput
          placeholderTextColor={colors.textDim}
          style={[styles.input, ltr && styles.ltr, isPassword && styles.withEye]}
          {...rest}
          secureTextEntry={isPassword ? !shown : secureTextEntry}
        />
        {isPassword && (
          <Pressable
            onPress={() => setShown((s) => !s)}
            hitSlop={8}
            style={styles.eye}
            accessibilityRole="button"
            accessibilityLabel={shown ? "إخفاء كلمة المرور" : "إظهار كلمة المرور"}
          >
            <Icon name={shown ? "eyeOff" : "eye"} size={22} color={colors.textDim} />
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space.sm },
  label: {
    fontFamily: font.medium,
    fontSize: 14,
    color: colors.textDim,
    textAlign: "right",
  },
  input: {
    height: 56,
    borderRadius: radius.md,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    color: colors.text,
    paddingHorizontal: space.md,
    fontFamily: font.regular,
    fontSize: 16,
    textAlign: "right",
  },
  // Latin content (email/password) stays left-to-right and left-aligned.
  ltr: {
    textAlign: "left",
    writingDirection: "ltr",
  },
  withEye: { paddingLeft: EYE_SPACE },
  eye: {
    position: "absolute",
    left: 0,
    top: 0,
    bottom: 0,
    width: EYE_SPACE,
    alignItems: "center",
    justifyContent: "center",
  },
});
