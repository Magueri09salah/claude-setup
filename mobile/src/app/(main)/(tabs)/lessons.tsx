import { Image } from "expo-image";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { useOpenLocked } from "@/auth/useOpenLocked";
import { Icon } from "@/components/Icon";
import { PressableScale } from "@/components/PressableScale";
import { TabBackButton } from "@/components/TabBackButton";
import { listTopCategories } from "@/db/lessons";
import { openCategory } from "@/lessons/nav";
import { accentFor } from "@/theme/lessonAccents";
import { colors, radius, shadow, space, type } from "@/theme/tokens";
import { ScreenBackground } from "@/components/ScreenBackground";
import { useSyncStatus } from "@/sync/useSyncStatus";

// الدروس التطبيقية — level 1 of 3 (owner sketch 2026-08-07): the categories
// are FULL-WIDTH rows (التشوير الطرقي / المركبة / الوثائق). Level 2 is where
// the 2-column picture grid starts.
//
// A row always opens (owner decision 2026-12-09): lessons download one by one
// from their own card on level 2, so there is nothing here to wait for.
export default function LessonsHomeScreen() {
  const openLocked = useOpenLocked();
  // This tab stays mounted, so a plain read at render would leave it showing
  // "لا توجد دروس بعد" for ever while the first sync was still fetching the
  // catalogue.
  const sync = useSyncStatus();
  const [categories, setCategories] = useState(listTopCategories);

  const readContent = useCallback(() => {
    setCategories(listTopCategories());
  }, []);

  useFocusEffect(readContent);

  // Every tick, not just start/end: the folder list lands early in a first
  // sync that may then spend minutes on the car series' files.
  useEffect(() => {
    readContent();
  }, [sync, readContent]);

  return (
    <ScreenBackground style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.header}>
          <TabBackButton />
          <Text style={[styles.title, styles.titleFlex]}>الدروس التطبيقية</Text>
        </View>

        {categories.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>لا توجد دروس بعد</Text>
            <Text style={styles.emptyText}>
              سيتم تحميل الدروس تلقائياً عند توفر الإنترنت.
            </Text>
          </View>
        ) : (
          categories.map((c) => {
            const locked = c.locked === 1;
            const accent = accentFor(c.order_num);
            return (
              <PressableScale
                key={c.id}
                onPress={() => (locked ? openLocked() : openCategory(c.id))}
                style={[styles.row, locked && styles.lockedRow]}
              >
                <View style={[styles.chip, { backgroundColor: `${accent}26` }]}>
                  {c.icon_path ? (
                    <Image source={{ uri: c.icon_path }} style={styles.chipImage} />
                  ) : (
                    <Icon name="sign" size={26} color={accent} />
                  )}
                </View>
                {locked && (
                  <View style={styles.lockChip}>
                    <Icon name="lock" size={13} color={colors.premium} />
                    <Text style={styles.lockChipText}>مقفل</Text>
                  </View>
                )}
                <View style={styles.rowTexts}>
                  <Text style={styles.rowTitle}>{c.title}</Text>
                </View>
              </PressableScale>
            );
          })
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
  row: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: space.lg,
    flexDirection: "row",
    alignItems: "center",
    gap: space.md,
    ...shadow.card,
  },
  lockedRow: { opacity: 0.6 },
  chip: {
    width: 56,
    height: 56,
    borderRadius: radius.md,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
  },
  chipImage: { width: 56, height: 56 },
  rowTexts: { flex: 1, gap: 2 },
  rowTitle: { ...type.title, color: colors.text, textAlign: "right" },
  lockChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.xs,
    backgroundColor: "rgba(255,211,72,0.14)",
    borderRadius: radius.pill,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
  },
  lockChipText: { ...type.label, fontSize: 12, color: colors.premium },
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
