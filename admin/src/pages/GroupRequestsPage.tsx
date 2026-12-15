import {
  ActionIcon,
  Badge,
  Button,
  Card,
  Group,
  Modal,
  Pagination,
  Select,
  SimpleGrid,
  Stack,
  Table,
  Text,
  Textarea,
  TextInput,
  Title,
} from "@mantine/core";
import {
  IconBrandWhatsapp,
  IconCheck,
  IconFileSpreadsheet,
  IconPrinter,
  IconSearch,
  IconTrash,
  IconUserPlus,
  IconX,
} from "@tabler/icons-react";
import { useCallback, useEffect, useState } from "react";
import { api } from "../api/client";
import type { GroupRequest, GroupRequestStatus } from "../api/types";
import { formatCasablanca } from "../casablanca";
import { exportExcel, exportPdf, type ExportColumn } from "../export";
import { notifyError, notifySuccess } from "../notify";
import { RENEW_WINDOW_DAYS } from "../renewal";

/**
 * Rows per page (owner request 2026-12-14, like المستخدمون). Paged on the
 * SERVER: the page used to receive the newest 1000 requests and nothing past
 * them.
 */
const PAGE_SIZE = 100;
/** The API's own pageSize cap — the exports read every page at this size. */
const EXPORT_PAGE_SIZE = 500;

type StatusCounts = Record<GroupRequestStatus, number>;

interface GroupRequestsResponse {
  requests: GroupRequest[];
  /** Requests matching every filter, status included — what the pages cover. */
  total: number;
  /** Per status, over the search + dates only: the counter cards. */
  counts: StatusCounts;
}

const STATUS_META: Record<
  GroupRequestStatus,
  { label: string; color: string }
> = {
  PENDING: { label: "في الانتظار", color: "yellow" },
  APPROVED: { label: "مقبول", color: "green" },
  REJECTED: { label: "مرفوض", color: "gray" },
};

/** Local 0XXXXXXXXX → wa.me's 212XXXXXXXXX. */
function waLink(phone: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  const local = digits.startsWith("212") ? `0${digits.slice(3)}` : digits;
  if (!/^0\d{9}$/.test(local)) return null;
  return `https://wa.me/212${local.slice(1)}`;
}

/** Whole days left on a term, or null when there is none / it has passed. */
function daysLeft(until: string | null): number | null {
  if (!until) return null;
  const days = Math.ceil((new Date(until).getTime() - Date.now()) / 86_400_000);
  return days >= 0 ? days : null;
}

/**
 * «طلبات التسجيل في المجموعة» — candidates who pressed «الانضمام إلى المجموعة»
 * inside the app.
 *
 * The requests arrive here instead of on WhatsApp because the iOS build has no
 * WhatsApp button (App Store guideline 3.1.1). Android candidates still write
 * on WhatsApp and never appear on this page.
 *
 * قبول GRANTS THREE MONTHS on the spot — it is the same grant as تجديد on
 * المستخدمون — so it goes through a confirmation step, unlike the statuses on
 * طلبات التسجيل which only describe a lead.
 */
export function GroupRequestsPage() {
  const [requests, setRequests] = useState<GroupRequest[]>([]);
  const [total, setTotal] = useState(0);
  const [counts, setCounts] = useState<StatusCounts>({
    PENDING: 0,
    APPROVED: 0,
    REJECTED: 0,
  });
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"all" | GroupRequestStatus>("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [noteTarget, setNoteTarget] = useState<GroupRequest | null>(null);
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [approveTarget, setApproveTarget] = useState<GroupRequest | null>(null);
  const [approving, setApproving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<GroupRequest | null>(null);

  const requestsUrl = useCallback(
    (p: number, size: number) => {
      const params = new URLSearchParams({
        status,
        page: String(p),
        pageSize: String(size),
      });
      if (search.trim()) params.set("search", search.trim());
      if (from) params.set("from", from);
      if (to) params.set("to", to);
      return `/admin/group-requests?${params.toString()}`;
    },
    [search, status, from, to],
  );

  const load = useCallback(async () => {
    try {
      const r = await api<GroupRequestsResponse>(requestsUrl(page, PAGE_SIZE));
      // Past the end — the last rows of the last page were just deleted, or
      // handled out of the status filter. Step back to the new last page;
      // changing `page` reloads by itself.
      if (r.requests.length === 0 && page > 1) {
        setPage(Math.max(1, Math.ceil(r.total / PAGE_SIZE)));
        return;
      }
      setRequests(r.requests);
      setTotal(r.total);
      setCounts(r.counts);
    } catch (e) {
      notifyError(e);
    }
  }, [requestsUrl, page]);

  useEffect(() => {
    // A short pause, so typing in the search box asks once, not per letter.
    const t = setTimeout(() => void load(), 250);
    return () => clearTimeout(t);
  }, [load]);

  const pageCount = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const firstRow = total === 0 ? 0 : (page - 1) * PAGE_SIZE + 1;
  const lastRow = Math.min(page * PAGE_SIZE, total);

  const goToPage = (p: number) => {
    setPage(p);
    // The pager sits under 100 rows; the next page should start at its top.
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  // Exports follow the current filters, but across EVERY page — an export of
  // "page 3" is never what is wanted. Read at the API's maximum page size;
  // deduped by id because a request arriving mid-export shifts every later
  // row down by one.
  const runExport = async (write: (rows: GroupRequest[]) => void) => {
    setExporting(true);
    try {
      const byId = new Map<string, GroupRequest>();
      for (let p = 1; ; p++) {
        const r = await api<GroupRequestsResponse>(requestsUrl(p, EXPORT_PAGE_SIZE));
        for (const row of r.requests) byId.set(row.id, row);
        if (r.requests.length < EXPORT_PAGE_SIZE || p * EXPORT_PAGE_SIZE >= r.total) break;
      }
      write([...byId.values()]);
    } catch (e) {
      notifyError(e);
    } finally {
      setExporting(false);
    }
  };

  const approve = async () => {
    if (!approveTarget) return;
    setApproving(true);
    try {
      const r = await api<{ premiumUntil: string }>(
        `/admin/group-requests/${approveTarget.id}/approve`,
        { method: "POST", json: {} },
      );
      notifySuccess(
        "تم فتح الحساب",
        `${approveTarget.user.username ?? ""} — حتى ${formatCasablanca(r.premiumUntil)}`,
      );
      setApproveTarget(null);
      void load();
    } catch (e) {
      notifyError(e);
    } finally {
      setApproving(false);
    }
  };

  const reject = async (request: GroupRequest) => {
    try {
      await api(`/admin/group-requests/${request.id}`, {
        method: "PATCH",
        json: { status: "REJECTED" },
      });
      notifySuccess("تم الرفض", request.user.username ?? "");
      void load();
    } catch (e) {
      notifyError(e);
    }
  };

  const saveNote = async () => {
    if (!noteTarget) return;
    setSaving(true);
    try {
      await api(`/admin/group-requests/${noteTarget.id}`, {
        method: "PATCH",
        json: { note: note.trim() || null },
      });
      notifySuccess("تم الحفظ", "تم حفظ الملاحظة");
      setNoteTarget(null);
      void load();
    } catch (e) {
      notifyError(e);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!deleteTarget) return;
    try {
      await api(`/admin/group-requests/${deleteTarget.id}`, {
        method: "DELETE",
      });
      notifySuccess("تم الحذف", "تم حذف الطلب");
      setDeleteTarget(null);
      void load();
    } catch (e) {
      notifyError(e);
    }
  };

  const exportColumns: ExportColumn<GroupRequest>[] = [
    { header: "اسم المستخدم", value: (r) => r.user.username ?? "", width: 26 },
    { header: "الهاتف", value: (r) => r.phone ?? "", width: 18 },
    { header: "الحالة", value: (r) => STATUS_META[r.status].label, width: 14 },
    {
      header: "الاشتراك",
      value: (r) => (r.user.isPremium ? "مفتوح" : "مقفل"),
      width: 12,
    },
    { header: "الملاحظة", value: (r) => r.note ?? "", width: 30 },
    {
      header: "تاريخ الطلب",
      value: (r) => formatCasablanca(r.createdAt),
      width: 22,
    },
  ];

  // Over EVERY request matching the search and dates (the server counts them),
  // not the 100 on screen and not the status filter.
  const pending = counts.PENDING;
  const approved = counts.APPROVED;
  const allRequests = counts.PENDING + counts.APPROVED + counts.REJECTED;

  return (
    <Stack>
      <Group justify="space-between" align="flex-start">
        <div>
          <Title order={3}>طلبات التسجيل في المجموعة</Title>
          <Text c="dimmed" size="sm">
            {total} طلباً — المترشحون الذين طلبوا الانضمام من داخل التطبيق
          </Text>
        </div>
        <Group>
          <Button
            variant="default"
            leftSection={<IconFileSpreadsheet size={16} />}
            disabled={total === 0}
            loading={exporting}
            onClick={() =>
              void runExport((rows) =>
                exportExcel("طلبات المجموعة", exportColumns, rows),
              )
            }
          >
            Excel
          </Button>
          <Button
            variant="default"
            leftSection={<IconPrinter size={16} />}
            disabled={total === 0}
            loading={exporting}
            onClick={() =>
              void runExport((rows) =>
                exportPdf("طلبات المجموعة", exportColumns, rows),
              )
            }
          >
            PDF
          </Button>
        </Group>
      </Group>

      <Card padding="md" withBorder style={{ borderColor: "var(--zinc-300)" }}>
        <Text fz="sm" c="dimmed">
          يصل الطلب إلى هنا عندما يضغط المترشح على «الانضمام إلى المجموعة» داخل
          التطبيق. الضغط على <b>قبول</b> يفتح حسابه مباشرة لمدة 3 أشهر — نفس ما
          يفعله زر «تجديد» في صفحة المستخدمين — ويُسجَّل في سجل العمليات.
          مستعملو أندرويد يراسلونك على واتساب كالعادة ولا تظهر طلباتهم هنا.
        </Text>
      </Card>

      <SimpleGrid cols={{ base: 1, sm: 3 }} spacing="md">
        <Card padding="md">
          <Group justify="space-between">
            <Text fz="sm" c="dimmed">
              في الانتظار
            </Text>
            <IconUserPlus size={18} color="var(--zinc-500)" stroke={1.75} />
          </Group>
          <Text fz={28} fw={700} mt={4} c={pending > 0 ? "yellow.7" : undefined}>
            {pending}
          </Text>
        </Card>
        <Card padding="md">
          <Text fz="sm" c="dimmed">
            مقبولون
          </Text>
          <Text fz={28} fw={700} mt={4}>
            {approved}
          </Text>
        </Card>
        <Card padding="md">
          <Text fz="sm" c="dimmed">
            مجموع الطلبات
          </Text>
          <Text fz={28} fw={700} mt={4}>
            {allRequests}
          </Text>
        </Card>
      </SimpleGrid>

      <Card padding="lg">
        <Group justify="space-between" mb="md" align="flex-end">
          <Group>
            <TextInput
              placeholder="بحث باسم المستخدم أو الهاتف…"
              leftSection={<IconSearch size={16} />}
              value={search}
              onChange={(e) => {
                setSearch(e.currentTarget.value);
                setPage(1);
              }}
              w={280}
            />
            <Select
              placeholder="كل الحالات"
              value={status}
              onChange={(v) => {
                setStatus((v as typeof status) ?? "all");
                setPage(1);
              }}
              data={[
                { value: "all", label: "كل الحالات" },
                ...(
                  Object.keys(STATUS_META) as GroupRequestStatus[]
                ).map((value) => ({ value, label: STATUS_META[value].label })),
              ]}
              w={160}
            />
          </Group>
          <Group>
            <TextInput
              type="date"
              label="من"
              value={from}
              onChange={(e) => {
                setFrom(e.currentTarget.value);
                setPage(1);
              }}
            />
            <TextInput
              type="date"
              label="إلى"
              value={to}
              onChange={(e) => {
                setTo(e.currentTarget.value);
                setPage(1);
              }}
            />
            {(from || to) && (
              <Button
                variant="subtle"
                color="gray"
                onClick={() => {
                  setFrom("");
                  setTo("");
                  setPage(1);
                }}
              >
                مسح
              </Button>
            )}
          </Group>
        </Group>

        <Table.ScrollContainer minWidth={900}>
          <Table highlightOnHover verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>المترشح</Table.Th>
                <Table.Th>الهاتف</Table.Th>
                <Table.Th>الحالة</Table.Th>
                <Table.Th>الاشتراك</Table.Th>
                <Table.Th>الملاحظة</Table.Th>
                <Table.Th>تاريخ الطلب</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {requests.map((r) => {
                const wa = waLink(r.phone);
                const left = daysLeft(r.user.premiumUntil);
                return (
                  <Table.Tr key={r.id}>
                    <Table.Td>
                      <Text size="sm" fw={500} style={{ direction: "ltr" }}>
                        {r.user.username ?? r.user.fullName ?? "—"}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="sm" style={{ direction: "ltr" }}>
                        {r.phone ?? "—"}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Badge
                        variant="light"
                        color={STATUS_META[r.status].color}
                      >
                        {STATUS_META[r.status].label}
                      </Badge>
                    </Table.Td>
                    <Table.Td>
                      {r.user.isPremium ? (
                        <Text
                          size="xs"
                          c={left !== null && left <= RENEW_WINDOW_DAYS ? "orange" : "green"}
                        >
                          مفتوح{left !== null ? ` · ${left} يوم` : ""}
                        </Text>
                      ) : (
                        <Text size="xs" c="dimmed">
                          مقفل
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>
                      <Text
                        size="xs"
                        c="dimmed"
                        style={{ cursor: "pointer", maxWidth: 180 }}
                        lineClamp={2}
                        onClick={() => {
                          setNoteTarget(r);
                          setNote(r.note ?? "");
                        }}
                      >
                        {r.note || "أضف ملاحظة…"}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Text size="xs" c="dimmed">
                        {formatCasablanca(r.createdAt)}
                      </Text>
                    </Table.Td>
                    <Table.Td>
                      <Group gap={4} justify="flex-end" wrap="nowrap">
                        <Button
                          size="xs"
                          color="green"
                          leftSection={<IconCheck size={14} />}
                          onClick={() => setApproveTarget(r)}
                        >
                          قبول
                        </Button>
                        <ActionIcon
                          variant="subtle"
                          color="gray"
                          onClick={() => void reject(r)}
                          disabled={r.status === "REJECTED"}
                          title="رفض الطلب"
                        >
                          <IconX size={17} />
                        </ActionIcon>
                        <ActionIcon
                          variant="subtle"
                          color="green"
                          component="a"
                          href={wa ?? undefined}
                          target="_blank"
                          rel="noreferrer"
                          disabled={!wa}
                          title="مراسلة المترشح على واتساب"
                        >
                          <IconBrandWhatsapp size={17} />
                        </ActionIcon>
                        <ActionIcon
                          variant="subtle"
                          color="red"
                          onClick={() => setDeleteTarget(r)}
                          title="حذف الطلب"
                        >
                          <IconTrash size={17} />
                        </ActionIcon>
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                );
              })}
              {requests.length === 0 && (
                <Table.Tr>
                  <Table.Td colSpan={7}>
                    <Text ta="center" c="dimmed" py="lg">
                      لا توجد طلبات مطابقة
                    </Text>
                  </Table.Td>
                </Table.Tr>
              )}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>

        {total > 0 && (
          <Group justify="space-between" mt="md">
            {/* Words, not "1–100": in this RTL page a dash between two numbers
                is laid out right-to-left and would read "100–1". */}
            <Text size="sm" c="dimmed">
              عرض {firstRow} إلى {lastRow} من أصل {total}
            </Text>
            {pageCount > 1 && (
              <Pagination
                total={pageCount}
                value={page}
                onChange={goToPage}
                siblings={1}
                boundaries={1}
              />
            )}
          </Group>
        )}
      </Card>

      <Modal
        opened={approveTarget !== null}
        onClose={() => setApproveTarget(null)}
        title="قبول الطلب"
        centered
      >
        <Stack>
          <Text size="sm">
            سيُفتح حساب{" "}
            <b style={{ direction: "ltr", display: "inline-block" }}>
              {approveTarget?.user.username ?? ""}
            </b>{" "}
            لمدة 3 أشهر كاملة.
          </Text>
          {approveTarget?.user.isPremium && (
            <Text size="xs" c="dimmed">
              هذا الحساب مفتوح بالفعل — ستُضاف 3 أشهر إلى المدة المتبقية ولن
              تضيع أيّ أيام.
            </Text>
          )}
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setApproveTarget(null)}>
              إلغاء
            </Button>
            <Button color="green" loading={approving} onClick={() => void approve()}>
              فتح الحساب
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal
        opened={noteTarget !== null}
        onClose={() => setNoteTarget(null)}
        title={`ملاحظة — ${noteTarget?.user.username ?? ""}`}
        centered
      >
        <Stack>
          <Textarea
            value={note}
            onChange={(e) => setNote(e.currentTarget.value)}
            placeholder="مثال: مسجّل في المدرسة، تم التأكد"
            autosize
            minRows={3}
            maxLength={500}
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setNoteTarget(null)}>
              إلغاء
            </Button>
            <Button loading={saving} onClick={() => void saveNote()}>
              حفظ
            </Button>
          </Group>
        </Stack>
      </Modal>

      <Modal
        opened={deleteTarget !== null}
        onClose={() => setDeleteTarget(null)}
        title="حذف الطلب"
        centered
      >
        <Stack>
          <Text size="sm">
            سيُحذف طلب {deleteTarget?.user.username ?? ""}. لا يمكن التراجع، ولا
            يؤثر هذا على اشتراكه إن كان مفتوحاً.
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setDeleteTarget(null)}>
              إلغاء
            </Button>
            <Button color="red" onClick={() => void remove()}>
              حذف
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
