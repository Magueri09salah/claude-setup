import { Image } from "expo-image";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useOpenLocked } from "@/auth/useOpenLocked";
import { Icon } from "@/components/Icon";
import { PressableScale } from "@/components/PressableScale";
import { wantedIds } from "@/db/downloads";
import {
  downloadedSignCountsByLesson,
  getCategory,
  listChildCategories,
  listLessons,
} from "@/db/lessons";
import { openCategory } from "@/lessons/nav";
import { gridBasis, useResponsive } from "@/theme/useResponsive";
import { accentFor } from "@/theme/lessonAccents";
import { colors, radius, shadow, space, type } from "@/theme/tokens";
import { ScreenBackground } from "@/components/ScreenBackground";
import { isDownloading, requestDownload } from "@/sync/engine";
import { useSyncStatus } from "@/sync/useSyncStatus";
import { useBottomInset } from "@/theme/useScreenInsets";

// Level 2 of 3 (owner sketch 2026-08-07): inside a category (التشوير الطرقي),
// its lessons are a 2-COLUMN PICTURE GRID — cover image on top, name beneath
// (علامات المنع / علامة الإجبار …). That cover is why lessons carry an image.
//
// A sign lesson downloads from its own card, on request (owner decision
// 2026-12-09) — «تحميل», then a loader with n/total, then it opens. A video
// lesson always opens: each of its videos has its own «تحميل» inside
// (2026-12-13), so the lesson card has nothing to download itself.
export default function CategoryScreen() {
  const openLocked = useOpenLocked();
  // Edge-to-edge: the last card would sit under Android's navigation
  // bar without this (owner report 2026-09-23).
  const paddingBottom = useBottomInset();
  const { columns } = useResponsive();
  const basis = gridBasis(columns);
  const params = useLocalSearchParams<{ categoryId: string }>();
  const id = Number(params.categoryId);
  const category = getCategory(id);

  // Re-read on every sync tick so a downloading card fills up live.
  const sync = useSyncStatus();
  const [children, setChildren] = useState(() => listChildCategories(id));
  const [lessons, setLessons] = useState(() => listLessons(id));
  const [ready, setReady] = useState<Map<number, number>>(
    downloadedSignCountsByLesson,
  );
  const [wanted, setWanted] = useState(() => wantedIds("lesson"));
  // Lessons whose last «تحميل» found no connection.
  const [offline, setOffline] = useState<Set<number>>(new Set());

  const readContent = useCallback(() => {
    setChildren(listChildCategories(id));
    setLessons(listLessons(id));
    setReady(downloadedSignCountsByLesson());
    setWanted(wantedIds("lesson"));
  }, [id]);

  useFocusEffect(readContent);

  useEffect(() => {
    readContent();
  }, [sync, readContent]);

  // «تحميل», and also how an interrupted lesson resumes from its card: the
  // engine skips every file already on disk.
  const download = async (lessonId: number) => {
    setOffline((prev) => {
      const next = new Set(prev);
      next.delete(lessonId);
      return next;
    });
    const result = await requestDownload("lesson", lessonId);
    if (result === "offline") {
      setOffline((prev) => new Set(prev).add(lessonId));
    }
  };

  return (
    <ScreenBackground style={styles.screen}>
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom }]}>
        <View style={styles.header}>
          <Pressable onPress={() => router.back()} hitSlop={10}>
            <Icon name="back" size={26} color={colors.text} />
          </Pressable>
          <Text style={[styles.title, styles.titleFlex]}>
            {category?.title ?? "الدروس"}
          </Text>
        </View>

        {children.length > 0 && (
          <View style={styles.grid}>
            {children.map((c) => {
              // A folder always opens: what it holds downloads per lesson.
              const locked = c.locked === 1;
              return (
                <PressableScale
                  key={c.id}
                  onPress={() => (locked ? openLocked() : openCategory(c.id))}
                  style={[
                    styles.gridCard,
                    { width: basis },
                    locked && styles.locked,
                  ]}
                >
                  {c.icon_path ? (
                    <Image source={{ uri: c.icon_path }} style={styles.thumb} />
                  ) : (
                    <View
                      style={[
                        styles.thumb,
                        styles.thumbFallback,
                        { backgroundColor: `${accentFor(c.order_num)}26` },
                      ]}
                    >
                      <Icon
                        name="sign"
                        size={30}
                        color={accentFor(c.order_num)}
                      />
                    </View>
                  )}
                  <Text style={styles.gridTitle} numberOfLines={2}>
                    {c.title}
                  </Text>
                </PressableScale>
              );
            })}
          </View>
        )}

        {lessons.length > 0 && (
          <View style={styles.grid}>
            {lessons.map((l) => {
              const locked = l.locked === 1;
              const readyCount = ready.get(l.id) ?? 0;
              // A VIDEOS lesson downloads video by video inside, so there is
              // nothing to wait for here. A SIGNS lesson opens only once every
              // sign is on disk.
              const incomplete =
                !locked && l.kind === "SIGNS" && readyCount < l.sign_count;
              const kept = wanted.has(l.id);
              const active = isDownloading("lesson", l.id);
              // A kept lesson waiting its turn in a running sync loads too.
              const loading = incomplete && (active || (kept && sync.running));
              const notDownloaded = incomplete && !kept && !active;
              return (
                <PressableScale
                  key={l.id}
                  disabled={loading}
                  onPress={() =>
                    locked
                      ? openLocked()
                      : incomplete
                        ? void download(l.id)
                        : router.push(
                            // Videos download from their own screen; signs
                            // are the offline flashcard grid.
                            l.kind === "VIDEOS"
                              ? `/lesson/videos/${l.id}`
                              : `/lesson/${l.id}`,
                          )
                  }
                  style={[
                    styles.gridCard,
                    { width: basis },
                    (locked || (incomplete && !notDownloaded)) && styles.locked,
                  ]}
                  accessibilityState={{ busy: loading, disabled: loading }}
                  accessibilityLabel={`${l.title} — ${l.sign_count} علامة`}
                >
                  {/* The cover always shows when there is one — it downloads
                      by itself, and it is what tells the candidate which
                      lesson a «تحميل» card is. The loader sits on top. */}
                  <View>
                    {l.image_path ? (
                      <Image
                        source={{ uri: l.image_path }}
                        style={styles.thumb}
                        contentFit="contain"
                      />
                    ) : (
                      <View style={[styles.thumb, styles.thumbFallback]}>
                        <Icon
                          name={
                            locked
                              ? "lock"
                              : l.kind === "VIDEOS"
                                ? "video"
                                : "sign"
                          }
                          size={30}
                          color={locked ? colors.premium : colors.lessons}
                        />
                      </View>
                    )}
                    {incomplete && (
                      <View style={styles.thumbBadge}>
                        {loading ? (
                          <ActivityIndicator size="small" color={colors.lessons} />
                        ) : (
                          <Icon
                            name={notDownloaded ? "download" : "refresh"}
                            size={26}
                            color={colors.lessons}
                          />
                        )}
                      </View>
                    )}
                  </View>
                  <Text style={styles.gridTitle} numberOfLines={2}>
                    {l.title}
                  </Text>
                  <Text style={styles.gridMeta}>
                    {locked
                      ? "يتطلب تفعيل الحساب"
                      : notDownloaded
                        ? `تحميل · ${l.sign_count} علامة`
                        : loading
                          ? `جاري التحميل… ${readyCount}/${l.sign_count}`
                          : incomplete
                            ? offline.has(l.id)
                              ? "لا يوجد اتصال — اضغط لإعادة المحاولة"
                              : `اضغط لإكمال التحميل · ${readyCount}/${l.sign_count}`
                            : l.kind === "VIDEOS"
                              ? `${l.video_count} فيديو`
                              : `${l.sign_count} علامة`}
                  </Text>
                </PressableScale>
              );
            })}
          </View>
        )}

        {children.length === 0 && lessons.length === 0 && (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>القسم فارغ حالياً</Text>
            <Text style={styles.emptyText}>سيصل المحتوى مع التحديث القادم.</Text>
          </View>
        )}
      </ScrollView>
    </ScreenBackground>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1 },
  content: { padding: space.lg, paddingTop: space.xxl, gap: space.md },
  header: { flexDirection: "row", alignItems: "center", gap: space.md },
  title: { ...type.display, color: colors.text },
  titleFlex: { flex: 1, textAlign: "right" },
  grid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.md,
  },
  gridCard: {
    flexGrow: 1,
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.md,
    gap: space.sm,
    // Same rule as the sign cards: a wrapping row stretches items to the
    // tallest, and reserved text height keeps every row identical.
    justifyContent: "flex-start",
    ...shadow.card,
  },
  locked: { opacity: 0.6 },
  thumb: {
    width: "100%",
    aspectRatio: 4 / 3,
    borderRadius: radius.md,
  },
  thumbFallback: {
    backgroundColor: colors.surfaceAlt,
    alignItems: "center",
    justifyContent: "center",
  },
  // The download state over the cover: a dark disc, so the icon reads on any
  // picture.
  thumbBadge: {
    position: "absolute",
    alignSelf: "center",
    top: "50%",
    marginTop: -26,
    width: 52,
    height: 52,
    borderRadius: radius.pill,
    backgroundColor: "rgba(20,21,25,0.78)",
    alignItems: "center",
    justifyContent: "center",
  },
  gridTitle: {
    ...type.label,
    color: colors.text,
    textAlign: "center",
    // Two lines always reserved (numberOfLines={2} caps it), so a short name
    // and a wrapping one still give cards of the same height.
    minHeight: 2 * 20,
  },
  gridMeta: {
    ...type.label,
    fontSize: 11,
    color: colors.textDim,
    textAlign: "center",
  },
  emptyCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.xl,
    alignItems: "center",
    gap: space.sm,
  },
  emptyTitle: { ...type.title, color: colors.text, textAlign: "center" },
  emptyText: { ...type.body, color: colors.textDim, textAlign: "center" },
});
