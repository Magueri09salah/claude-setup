import {
  ActionIcon,
  Alert,
  Badge,
  Button,
  Card,
  Group,
  Modal,
  Pagination,
  Skeleton,
  Stack,
  Table,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import {
  IconBrandWhatsapp,
  IconFileSpreadsheet,
  IconInfoCircle,
  IconPhonePlus,
  IconPrinter,
  IconSearch,
  IconTrash,
  IconUsersGroup,
} from "@tabler/icons-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "../api/client";
import { useAuth } from "../auth";
import type { AllowlistEntry } from "../api/types";
import { formatCasablanca } from "../casablanca";
import { exportExcel, exportPdf, type ExportColumn } from "../export";
import { notifyError, notifySuccess } from "../notify";
import { canRenew, RENEW_WINDOW_DAYS } from "../renewal";

/** Subscription state of the account that claimed a number. */
function termLabel(
  u: AllowlistEntry["claimedUser"],
): { text: string; color: string } {
  if (!u || !u.isPremium) return { text: "لا اشتراك", color: "gray" };
  if (!u.premiumUntil) return { text: "مدى الحياة", color: "teal" };
  const days = Math.ceil((new Date(u.premiumUntil).getTime() - Date.now()) / 86_400_000);
  if (days < 0) return { text: "منتهي", color: "red" };
  // Orange = the renew button is showing (canRenew).
  if (days <= RENEW_WINDOW_DAYS) return { text: `${days} يوم متبقٍ`, color: "orange" };
  return { text: `${days} يوم متبقٍ`, color: "teal" };
}

/**
 * Rows per page (owner request 2026-11-24, same as المستخدمون). The whole
 * list is still fetched and filtered here — only the TABLE is paged, so the
 * counters and both exports keep covering every number the filters match.
 */
const PAGE_SIZE = 100;

/** Invalid entries listed by name after an add; the rest are only counted. */
const INVALID_SHOWN = 200;

interface AddResult {
  added: string[];
  invalid: string[];
  duplicate: string[];
  grantedNow: string[];
}

export function AllowlistPage() {
  // The WhatsApp number is an app-wide setting, so it stays with the owner —
  // the assistant only works the list itself. /admin/app-settings is admin-only
  // server-side, so an assistant must not even request it.
  const isAdmin = useAuth().user?.role === "ADMIN";
  const [entries, setEntries] = useState<AllowlistEntry[] | null>(null);
  const [modal, setModal] = useState(false);
  const [phones, setPhones] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<AddResult | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<AllowlistEntry | null>(null);
  // Date range on "added on", as yyyy-mm-dd from native date inputs.
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  // WhatsApp contact shown in the app instead of a payment screen — it lives
  // here because this page is the other half of the same loop: they message,
  // you add their number below.
  const [whatsapp, setWhatsapp] = useState("");
  const [savedWhatsapp, setSavedWhatsapp] = useState("");
  const [savingWhatsapp, setSavingWhatsapp] = useState(false);

  const load = useCallback(async () => {
    try {
      const r = await api<{ entries: AllowlistEntry[] }>("/admin/allowlist");
      setEntries(r.entries);
    } catch (e) {
      notifyError(e);
    }
  }, []);

  const loadSettings = useCallback(async () => {
    try {
      const r = await api<{ settings: { whatsappNumber: string | null } }>(
        "/admin/app-settings",
      );
      setWhatsapp(r.settings.whatsappNumber ?? "");
      setSavedWhatsapp(r.settings.whatsappNumber ?? "");
    } catch (e) {
      notifyError(e);
    }
  }, []);

  useEffect(() => {
    void load();
    if (isAdmin) void loadSettings();
  }, [load, loadSettings, isAdmin]);

  const saveWhatsapp = async () => {
    setSavingWhatsapp(true);
    try {
      const r = await api<{ settings: { whatsappNumber: string | null } }>(
        "/admin/app-settings",
        { method: "PUT", json: { whatsappNumber: whatsapp.trim() } },
      );
      setWhatsapp(r.settings.whatsappNumber ?? "");
      setSavedWhatsapp(r.settings.whatsappNumber ?? "");
      notifySuccess("تم الحفظ", "تم تحديث رقم واتساب");
    } catch (e) {
      notifyError(e);
    } finally {
      setSavingWhatsapp(false);
    }
  };

  // Re-adding an existing number is refused as a duplicate, so renewal from
  // this page needs its own action.
  const renew = async (e: AllowlistEntry) => {
    try {
      const r = await api<{ premiumUntil: string }>(
        `/admin/allowlist/${e.id}/renew`,
        { method: "POST" },
      );
      notifySuccess(
        "تم التجديد",
        `${e.phone} — 3 أشهر حتى ${new Date(r.premiumUntil).toLocaleDateString("ar-MA")}`,
      );
      void load();
    } catch (err) {
      notifyError(err);
    }
  };

  const openModal = () => {
    setPhones("");
    setNote("");
    setResult(null);
    setModal(true);
  };

  const add = async () => {
    if (!phones.trim()) return;
    setSaving(true);
    try {
      const r = await api<AddResult>("/admin/allowlist", {
        method: "POST",
        json: { phones, note: note.trim() || undefined },
      });
      setResult(r);
      setPhones("");
      notifySuccess(
        "تمت الإضافة",
        `أُضيف ${r.added.length} رقم${
          r.grantedNow.length ? ` · فُتح الحساب فوراً لـ ${r.grantedNow.length}` : ""
        }`,
      );
      await load();
    } catch (e) {
      notifyError(e);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!deleteTarget) return;
    try {
      await api(`/admin/allowlist/${deleteTarget.id}`, { method: "DELETE" });
      setDeleteTarget(null);
      notifySuccess("تم الحذف", "حُذف الرقم من المجموعة");
      await load();
    } catch (e) {
      notifyError(e);
    }
  };

  // Filtering happens here so the table, the counters and BOTH exports all
  // read the same array — an export that ignored the filters would quietly
  // hand out the whole list.
  const query = search.trim();
  const visible = (entries ?? []).filter((e) => {
    const day = e.createdAt.slice(0, 10); // ISO date, comparable as a string
    if (from && day < from) return false;
    if (to && day > to) return false;
    if (query) {
      const handle = e.claimedUser?.username ?? e.claimedUser?.email ?? "";
      const hit =
        e.phone.includes(query) ||
        (e.note ?? "").includes(query) ||
        handle.toLowerCase().includes(query.toLowerCase());
      if (!hit) return false;
    }
    return true;
  });
  const claimed = visible.filter((e) => e.claimedAt).length;
  const filtersOn = !!(from || to || query);

  // Clamped at render rather than in an effect: a delete that empties the
  // last page simply shows the new last page, with no blank flash first.
  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const current = Math.min(page, pageCount);
  const pageRows = visible.slice((current - 1) * PAGE_SIZE, current * PAGE_SIZE);
  const firstRow = visible.length === 0 ? 0 : (current - 1) * PAGE_SIZE + 1;
  const lastRow = Math.min(current * PAGE_SIZE, visible.length);

  const goToPage = (p: number) => {
    setPage(p);
    // The pager sits under 100 rows; the next page should start at its top.
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const exportColumns: ExportColumn<AllowlistEntry>[] = [
    { header: "الرقم", value: (e) => e.phone, width: 16 },
    { header: "المجموعة", value: (e) => e.note ?? "", width: 28 },
    {
      header: "الحساب",
      value: (e) =>
        e.claimedUser?.username ??
        e.claimedUser?.fullName ??
        e.claimedUser?.email ??
        "لم يسجّل بعد",
      width: 30,
    },
    {
      header: "الاشتراك",
      value: (e) => (e.claimedUser ? termLabel(e.claimedUser).text : ""),
      width: 16,
    },
    {
      header: "ينتهي في",
      value: (e) =>
        e.claimedUser?.premiumUntil
          ? new Date(e.claimedUser.premiumUntil).toLocaleDateString("ar-MA")
          : "",
      width: 16,
    },
    {
      header: "تاريخ التسجيل",
      value: (e) => (e.claimedAt ? formatCasablanca(e.claimedAt) : ""),
      width: 22,
    },
    { header: "أُضيف في", value: (e) => formatCasablanca(e.createdAt), width: 22 },
  ];

  return (
    <Stack>
      <Group justify="space-between" align="center">
        <Title order={3}>مجموعة المشتركين المجانيين</Title>
        <Group>
          <Button
            variant="default"
            leftSection={<IconFileSpreadsheet size={16} />}
            disabled={visible.length === 0}
            onClick={() =>
              exportExcel("المجموعة-المجانية", exportColumns, visible)
            }
          >
            Excel
          </Button>
          <Button
            variant="default"
            leftSection={<IconPrinter size={16} />}
            disabled={visible.length === 0}
            onClick={() =>
              exportPdf("مجموعة المشتركين المجانيين", exportColumns, visible)
            }
          >
            PDF
          </Button>
          <Button leftSection={<IconPhonePlus size={16} />} onClick={openModal}>
            إضافة أرقام
          </Button>
        </Group>
      </Group>

      <Alert
        variant="light"
        color="blue"
        icon={<IconInfoCircle size={18} />}
        title="كيف تعمل"
      >
        لا يوجد دفع داخل التطبيق: المترشح يضغط زر واتساب، يراسلك، ثم تضيف رقمه
        هنا فيُفتح له المحتوى كاملاً. إذا كان قد سجّل من قبل يُفتح حسابه فور
        إضافة رقمه، وإلا فعند تسجيله بنفس الرقم. الأرقام تُقبل بأي صيغة —
        <Text component="span" dir="ltr">
          {" "}
          0612345678 · +212612345678 · 00212612345678 · MA.2233788760737664
        </Text>
        . تُقبل أيضاً المعرّفات التي يعرضها واتساب بدل الرقم. انتبه: على
        المترشح أن يسجّل في التطبيق بنفس المعرّف، وإلا لن يُفتح له الحساب —
        أرسل له <b>الأرقام فقط بدون</b>
        <Text component="span" dir="ltr">
          {" "}
          MA.{" "}
        </Text>
        (مثال:
        <Text component="span" dir="ltr">
          {" "}
          2233788760737664
        </Text>
        )، لأن لوحة الأرقام في التطبيق لا تكتب الحروف.
      </Alert>

      {isAdmin && (
      <Card padding="lg">
        <Group justify="space-between" align="flex-end" wrap="wrap">
          <div style={{ flex: 1, minWidth: 260 }}>
            <TextInput
              label="رقم واتساب للتواصل"
              description="الرقم الذي يظهر للمترشحين في التطبيق عند طلب فتح المحتوى"
              placeholder="0612345678"
              dir="ltr"
              styles={{ input: { textAlign: "left" } }}
              leftSection={<IconBrandWhatsapp size={16} color="#25D366" />}
              value={whatsapp}
              onChange={(e) => setWhatsapp(e.currentTarget.value)}
            />
          </div>
          <Button
            loading={savingWhatsapp}
            disabled={whatsapp.trim() === savedWhatsapp}
            onClick={() => void saveWhatsapp()}
          >
            حفظ الرقم
          </Button>
        </Group>
        {!savedWhatsapp && (
          <Text size="xs" c="orange" mt="xs">
            لم يُضبط رقم بعد — زر واتساب لا يظهر للمترشحين حتى تضيفه.
          </Text>
        )}
      </Card>
      )}

      <Card padding="md">
        <Group align="flex-end" gap="md" wrap="wrap">
          <TextInput
            label="بحث"
            placeholder="رقم · اسم مستخدم · مجموعة"
            leftSection={<IconSearch size={16} />}
            value={search}
            onChange={(e) => {
              setSearch(e.currentTarget.value);
              setPage(1);
            }}
            w={260}
          />
          <TextInput
            type="date"
            label="أُضيف من"
            value={from}
            onChange={(e) => {
              setFrom(e.currentTarget.value);
              setPage(1);
            }}
            w={170}
          />
          <TextInput
            type="date"
            label="إلى"
            value={to}
            onChange={(e) => {
              setTo(e.currentTarget.value);
              setPage(1);
            }}
            w={170}
          />
          {filtersOn && (
            <Button
              variant="subtle"
              onClick={() => {
                setSearch("");
                setFrom("");
                setTo("");
                setPage(1);
              }}
            >
              مسح الفلاتر
            </Button>
          )}
        </Group>
      </Card>

      {entries && (
        <Group gap="xs">
          <Badge variant="light" leftSection={<IconUsersGroup size={13} />}>
            {visible.length} رقم{filtersOn ? ` من ${entries.length}` : " في المجموعة"}
          </Badge>
          <Badge variant="light" color="teal">
            {claimed} سجّلوا
          </Badge>
          <Badge variant="light" color="gray">
            {visible.length - claimed} في الانتظار
          </Badge>
        </Group>
      )}

      {!entries ? (
        <Stack gap="xs">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} h={44} radius="md" />
          ))}
        </Stack>
      ) : visible.length === 0 ? (
        <Card padding="xl">
          <Stack align="center" gap="xs">
            <IconUsersGroup size={32} color="var(--zinc-400)" />
            <Text c="dimmed">
              {filtersOn
                ? "لا توجد أرقام تطابق الفلاتر الحالية."
                : "لا توجد أرقام بعد — اضغط «إضافة أرقام»."}
            </Text>
          </Stack>
        </Card>
      ) : (
        <Card padding="lg">
          <Table highlightOnHover verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th w={150}>الرقم</Table.Th>
                <Table.Th>المجموعة</Table.Th>
                <Table.Th w={220}>الحساب</Table.Th>
                <Table.Th w={150}>الاشتراك</Table.Th>
                <Table.Th w={160}>أُضيف في</Table.Th>
                <Table.Th w={110} />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {pageRows.map((e) => (
                <Table.Tr key={e.id}>
                  <Table.Td>
                    <Text size="sm" dir="ltr" ta="left">
                      {e.phone}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Text size="sm" c={e.note ? undefined : "dimmed"}>
                      {e.note ?? "—"}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    {e.claimedUser ? (
                      <Badge variant="light" color="teal">
                        {e.claimedUser.username ??
                          e.claimedUser.fullName ??
                          e.claimedUser.email}
                      </Badge>
                    ) : (
                      <Badge variant="light" color="gray">
                        لم يسجّل بعد
                      </Badge>
                    )}
                  </Table.Td>
                  <Table.Td>
                    {e.claimedUser ? (
                      <>
                        <Text size="sm" c={termLabel(e.claimedUser).color}>
                          {termLabel(e.claimedUser).text}
                        </Text>
                        {e.claimedUser.premiumUntil && (
                          <Text size="xs" c="dimmed">
                            {new Date(e.claimedUser.premiumUntil).toLocaleDateString(
                              "ar-MA",
                            )}
                          </Text>
                        )}
                      </>
                    ) : (
                      <Text size="xs" c="dimmed">
                        —
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>
                    <Text size="xs" c="dimmed">
                      {formatCasablanca(e.createdAt)}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    <Group gap={4} justify="flex-end" wrap="nowrap">
                      {/* Same rule as المستخدمون (2026-12-14): only with no
                          access, an ended term or the last 14 days left. */}
                      {e.claimedUser &&
                        canRenew(e.claimedUser.isPremium, e.claimedUser.premiumUntil) && (
                          <Button
                            size="compact-xs"
                            variant="light"
                            color="green"
                            onClick={() => void renew(e)}
                          >
                            +3 أشهر
                          </Button>
                        )}
                      <ActionIcon
                        variant="subtle"
                        color="red"
                        aria-label="حذف"
                        onClick={() => setDeleteTarget(e)}
                      >
                        <IconTrash size={16} />
                      </ActionIcon>
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>

          {/* Words, not "1–100": in this RTL page a dash between two numbers
              is laid out right-to-left and would read "100–1". */}
          <Group justify="space-between" mt="md">
            <Text size="sm" c="dimmed">
              عرض {firstRow} إلى {lastRow} من أصل {visible.length}
            </Text>
            {pageCount > 1 && (
              <Pagination
                total={pageCount}
                value={current}
                onChange={goToPage}
                siblings={1}
                boundaries={1}
              />
            )}
          </Group>
        </Card>
      )}

      <Modal
        opened={modal}
        onClose={() => setModal(false)}
        title="إضافة أرقام إلى المجموعة"
        centered
        size="lg"
      >
        <Stack>
          <Textarea
            label="أرقام الهواتف"
            description="رقم أو معرّف واتساب في كل سطر، بأي صيغة (مثل ‎+212 637-828163‎ كما ينسخه واتساب) — يمكنك لصق القائمة كاملة دفعة واحدة"
            placeholder={
              "0612345678\n+212 637-828163\n+212661234567\nMA.2233788760737664"
            }
            dir="ltr"
            styles={{ input: { textAlign: "left", fontFamily: "monospace" } }}
            autosize
            minRows={6}
            maxRows={14}
            data-autofocus
            value={phones}
            onChange={(e) => setPhones(e.currentTarget.value)}
          />
          <TextInput
            label="اسم المجموعة (اختياري)"
            placeholder="مثل: مدرسة السلام — فوج مارس"
            value={note}
            onChange={(e) => setNote(e.currentTarget.value)}
          />

          {result && (
            <Stack gap="xs">
              <Text size="sm" fw={600}>
                نتيجة الإضافة
              </Text>
              <Group gap="xs">
                <Badge color="teal" variant="light">
                  أُضيف {result.added.length}
                </Badge>
                {result.grantedNow.length > 0 && (
                  <Badge color="blue" variant="light">
                    فُتح فوراً {result.grantedNow.length}
                  </Badge>
                )}
                {result.duplicate.length > 0 && (
                  <Badge color="gray" variant="light">
                    مكرر {result.duplicate.length}
                  </Badge>
                )}
                {result.invalid.length > 0 && (
                  <Badge color="red" variant="light">
                    غير صالح {result.invalid.length}
                  </Badge>
                )}
              </Group>
              {result.invalid.length > 0 && (
                <Alert variant="light" color="red">
                  {/* A whole pasted list can be thousands of lines: show the
                      first ones, count the rest, keep the dialog usable. */}
                  <Text size="xs" dir="ltr" ta="left">
                    {result.invalid.slice(0, INVALID_SHOWN).join(" · ")}
                  </Text>
                  {result.invalid.length > INVALID_SHOWN && (
                    <Text size="xs" mt={4}>
                      و {result.invalid.length - INVALID_SHOWN} أخرى غير صالحة
                    </Text>
                  )}
                </Alert>
              )}
            </Stack>
          )}

          {/* No cap on the list any more (2026-12-04): thousands of numbers
              take several seconds, and a silent spinner looks frozen. */}
          {saving && (
            <Text size="sm" c="dimmed">
              جارٍ إضافة الأرقام… القوائم الطويلة قد تستغرق دقيقة أو أكثر، لا
              تغلق هذه النافذة.
            </Text>
          )}

          <Group justify="flex-end">
            <Button variant="default" onClick={() => setModal(false)}>
              إغلاق
            </Button>
            <Button
              loading={saving}
              disabled={!phones.trim()}
              onClick={() => void add()}
            >
              إضافة
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal
        opened={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title="حذف الرقم"
        centered
      >
        <Text size="sm">
          سيُحذف الرقم <b dir="ltr">{deleteTarget?.phone}</b> من المجموعة، فلن
          يُفتح الحساب لمن يسجّل به لاحقاً. أمّا من فُتح حسابه من قبل فيبقى
          مفتوحاً — لسحبه استعمل صفحة المستخدمين.
        </Text>
        <Group justify="flex-end" mt="lg">
          <Button variant="default" onClick={() => setDeleteTarget(null)}>
            إلغاء
          </Button>
          <Button color="red" onClick={() => void remove()}>
            حذف
          </Button>
        </Group>
      </Modal>
    </Stack>
  );
}
