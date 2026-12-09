import FontAwesome6 from "@expo/vector-icons/FontAwesome6";
import type { StyleProp, TextStyle } from "react-native";
import Svg, { Path } from "react-native-svg";
import type { LivePlatform } from "../api/lives";

// WhatsApp is not a live platform, but it is a brand mark and belongs to the
// same family — the unlock screen's contact button uses it. Apple: the
// «المتابعة باستخدام Apple» sign-in button (2026-12-09).
export type BrandName = LivePlatform | "WHATSAPP" | "APPLE";

// Brand marks are NOT UI icons: they must look like the platform's own logo, so
// they come from FontAwesome6's brand set rather than the app's single UI family
// (MaterialCommunityIcons, see Icon.tsx — which has no TikTok mark at all).
// This is the only place brand glyphs are allowed.
type BrandGlyph = React.ComponentProps<typeof FontAwesome6>["name"];

const BRAND: Record<
  BrandName,
  { glyph: BrandGlyph; color: string; label: string }
> = {
  WHATSAPP: { glyph: "whatsapp", color: "#25D366", label: "واتساب" },
  YOUTUBE: { glyph: "youtube", color: "#FF0000", label: "يوتيوب" },
  FACEBOOK: { glyph: "facebook", color: "#1877F2", label: "فيسبوك" },
  INSTAGRAM: { glyph: "instagram", color: "#E1306C", label: "إنستغرام" },
  TIKTOK: { glyph: "tiktok", color: "#25F4EE", label: "تيك توك" },
  APPLE: { glyph: "apple", color: "#000000", label: "Apple" },
};

export function brandColor(platform: BrandName): string {
  return BRAND[platform].color;
}

export function brandLabel(platform: BrandName): string {
  return BRAND[platform].label;
}

interface Props {
  platform: BrandName;
  size?: number;
  color?: string;
  style?: StyleProp<TextStyle>;
}

export function BrandIcon({ platform, size = 24, color, style }: Props) {
  const brand = BRAND[platform];
  return (
    <FontAwesome6
      name={brand.glyph}
      iconStyle="brand"
      size={size}
      color={color ?? brand.color}
      style={style}
    />
  );
}

/**
 * Google's "G", in its four colours. Google's sign-in branding rules require
 * this exact mark on a "Continue with Google" button — a one-colour glyph (the
 * FontAwesome one) is not allowed there — so it is drawn from Google's own
 * published paths rather than taken from an icon font.
 */
export function GoogleMark({ size = 20 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 48 48">
      <Path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <Path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <Path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <Path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </Svg>
  );
}
