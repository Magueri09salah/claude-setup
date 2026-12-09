import MaterialCommunityIcons from "@expo/vector-icons/MaterialCommunityIcons";
import type { StyleProp, TextStyle } from "react-native";
import { colors } from "../theme/tokens";

// ONE icon family for the whole app (MaterialCommunityIcons — best coverage for
// the driving domain). Screens reference SEMANTIC names, never raw glyph names,
// so the set can be swapped in one place. Never use emoji as a structural icon.
const MAP = {
  // navigation
  home: "home-variant",
  lessons: "book-open-variant",
  progress: "chart-line",
  settings: "cog",
  back: "chevron-right", // RTL: "back" points right
  forward: "chevron-left",
  close: "close",
  logout: "logout",
  // Guest mode (2026-11-12): the home menu's ways in.
  login: "login",
  accountAdd: "account-plus",
  menu: "menu",
  refresh: "refresh",
  // «تحميل» on a series / lesson the candidate has not downloaded yet.
  download: "download",
  // Start a series over — distinct from `refresh`, which means "sync".
  restart: "restart",
  list: "format-list-numbered",
  // Password fields: show / hide what was typed (owner request 2026-11-30).
  eye: "eye-outline",
  eyeOff: "eye-off-outline",
  // features
  exam: "traffic-light",
  car: "car",
  steering: "steering",
  trophy: "trophy",
  sign: "sign-caution",
  // Licence categories (Morocco): A = دراجة نارية, D = حافلة, C = شاحنة
  moto: "motorbike",
  bus: "bus",
  truck: "truck",
  // lives
  bell: "bell",
  broadcast: "broadcast",
  calendar: "calendar-clock",
  replay: "movie-open",
  satellite: "satellite-variant",
  // payments / premium
  lock: "lock",
  unlock: "lock-open-variant",
  card: "credit-card-outline",
  store: "storefront",
  star: "star",
  // state
  check: "check",
  checkCircle: "check-circle",
  closeCircle: "close-circle",
  alert: "alert-circle",
  // timer
  bolt: "lightning-bolt",
  clockFast: "clock-fast",
  clock: "clock-outline",
  timer: "timer-outline",
  timerOff: "timer-off-outline",
  // image viewer
  rotate: "phone-rotate-landscape",
  zoomReset: "fit-to-screen-outline",
  zoom: "magnify-expand",
  // course registration (city picker)
  school: "school",
  city: "city-variant-outline",
  mapPin: "map-marker",
  search: "magnify",
  // media
  video: "play-box-multiple",
  play: "play",
  pause: "pause",
  volume: "volume-high",
  volumeOff: "volume-off",
  fullscreen: "fullscreen",
  fullscreenExit: "fullscreen-exit",
  document: "file-document-outline",
} as const;

export type IconName = keyof typeof MAP;

interface Props {
  name: IconName;
  size?: number;
  color?: string;
  style?: StyleProp<TextStyle>;
}

export function Icon({ name, size = 20, color = colors.text, style }: Props) {
  return (
    <MaterialCommunityIcons
      name={MAP[name]}
      size={size}
      color={color}
      style={style}
    />
  );
}
