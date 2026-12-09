import { Alert } from "react-native";
import type { SessionUser } from "../api/client";

/**
 * After a NEW account is created (register form or the Google/Apple phone
 * step). There is nowhere to navigate: the root layout swaps the sign-in
 * screens for home by itself. But when المجموعة المجانية already opened the
 * account, say so — its content takes a moment to download, and a student
 * who sees padlocks for those seconds would think it did not work.
 */
export function announceOpenAccount(user: SessionUser): void {
  if (!user.isPremium) return;
  Alert.alert("حسابك مفتوح بالكامل", "يتم الآن تحميل المحتوى — سيظهر خلال لحظات.");
}
