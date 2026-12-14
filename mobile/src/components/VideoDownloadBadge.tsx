import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { colors, font, radius, space } from "../theme/tokens";
import {
  formatVideoSize,
  type VideoDownloadResult,
  type VideoState,
} from "../videos/offline";
import { Icon, type IconName } from "./Icon";

/*
 * What a video card shows ON its picture while the video is not on the phone
 * yet (owner decision 2026-12-13: videos download on request, then play with
 * no connection). On the picture, never as a line under the title: the
 * owner asked for title-only cards (2026-11-30), and every card in a grid
 * must keep the same height whatever its state. A downloaded video shows
 * nothing here — each grid keeps its own ▶ for that.
 */

interface PillProps {
  state: VideoState;
  sizeBytes: number | null;
}

export function VideoDownloadPill({ state, sizeBytes }: PillProps) {
  switch (state.kind) {
    case "downloaded":
      return null;
    case "none": {
      const size = formatVideoSize(sizeBytes);
      return (
        <Pill
          icon="download"
          iconColor={colors.lessons}
          text={size ? `تحميل · ${size}` : "تحميل"}
        />
      );
    }
    case "queued":
      return <Pill icon="clock" text="في الانتظار" />;
    case "downloading":
      return (
        <Pill
          spinner
          text={
            state.progress === null
              ? "جارٍ التحميل"
              : `${Math.floor(state.progress * 100)}%`
          }
        />
      );
    case "interrupted":
      return state.noConnection ? (
        <Pill icon="alert" text="لا يوجد اتصال" />
      ) : (
        <Pill icon="refresh" iconColor={colors.lessons} text="إكمال التحميل" />
      );
  }
}

function Pill({
  icon,
  iconColor = colors.text,
  spinner = false,
  text,
}: {
  icon?: IconName;
  iconColor?: string;
  spinner?: boolean;
  text: string;
}) {
  // Icon first = on the LEFT, Arabic word on its right (the app's LTR layout).
  return (
    <View style={styles.pill} pointerEvents="none">
      {spinner ? (
        <ActivityIndicator size="small" color={colors.lessons} />
      ) : icon ? (
        <Icon name={icon} size={16} color={iconColor} />
      ) : null}
      <Text style={styles.pillText} numberOfLines={1}>
        {text}
      </Text>
    </View>
  );
}

/** A thin bar along the bottom of the picture while the file comes in. */
export function VideoProgressBar({ state }: { state: VideoState }) {
  if (state.kind !== "downloading" || state.progress === null) return null;
  const percent = Math.round(state.progress * 100);
  return (
    <View style={styles.track} pointerEvents="none">
      <View style={[styles.fill, { width: `${percent}%` }]} />
    </View>
  );
}

/** What a screen reader says for a card, state included. */
export function videoCardLabel(
  title: string,
  locked: boolean,
  state: VideoState,
  sizeBytes: number | null,
): string {
  if (locked) return `${title} — مقفل`;
  switch (state.kind) {
    case "downloaded":
      return `${title} — تشغيل`;
    case "none": {
      const size = formatVideoSize(sizeBytes);
      return size ? `${title} — تحميل ${size}` : `${title} — تحميل`;
    }
    case "queued":
      return `${title} — في الانتظار`;
    case "downloading":
      return state.progress === null
        ? `${title} — جارٍ التحميل`
        : `${title} — جارٍ التحميل ${Math.floor(state.progress * 100)}%`;
    case "interrupted":
      return `${title} — إكمال التحميل`;
  }
}

/**
 * The alert a «تحميل» tap may need. Everything else shows on the card
 * itself: "لا يوجد اتصال" / «إكمال التحميل», and it carries on by itself.
 */
export function downloadProblem(
  result: VideoDownloadResult,
  sizeBytes: number | null,
): { title: string; message: string } | null {
  if (result === "nospace") {
    const size = formatVideoSize(sizeBytes);
    return {
      title: "لا توجد مساحة كافية",
      message: size
        ? `هذا الفيديو يحتاج حوالي ${size}. حرّر مساحة على هاتفك ثم أعد المحاولة.`
        : "حرّر مساحة على هاتفك ثم أعد المحاولة.",
    };
  }
  if (result === "failed") {
    return {
      title: "تعذّر تحميل الفيديو",
      message: "حدث خطأ أثناء التحميل. أعد المحاولة بعد قليل.",
    };
  }
  return null;
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    height: 30,
    paddingHorizontal: space.sm,
    borderRadius: radius.pill,
    backgroundColor: colors.scrim,
    maxWidth: "100%",
  },
  pillText: { fontFamily: font.bold, fontSize: 12, color: colors.text },
  track: {
    position: "absolute",
    left: space.sm,
    right: space.sm,
    bottom: space.sm,
    height: 4,
    borderRadius: radius.pill,
    backgroundColor: colors.scrim,
    overflow: "hidden",
  },
  fill: { height: "100%", backgroundColor: colors.lessons },
});
