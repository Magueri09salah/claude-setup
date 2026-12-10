import {
  Badge,
  Button,
  Card,
  FileInput,
  Group,
  Image,
  Modal,
  SimpleGrid,
  Stack,
  Table,
  Text,
  TextInput,
  Title,
} from "@mantine/core";
import {
  IconBell,
  IconBroadcast,
  IconCash,
  IconChecklist,
  IconDeviceMobile,
  IconPhoto,
  IconPlayerPlay,
  IconStar,
  IconUsers,
  type IconProps,
} from "@tabler/icons-react";
import { useEffect, useState, type ComponentType } from "react";
import { api, mediaUrl } from "../api/client";
import type { DashboardStats } from "../api/types";
import { formatCasablanca } from "../casablanca";
import { notifyError, notifySuccess } from "../notify";

function Stat({
  label,
  value,
  hint,
  icon: Icon,
}: {
  label: string;
  value: string | number;
  hint?: string;
  icon: ComponentType<IconProps>;
}) {
  return (
    <Card padding="md">
      <Group justify="space-between" align="flex-start">
        <Text fz="sm" c="dimmed">
          {label}
        </Text>
        <Icon size={18} color="var(--zinc-500)" stroke={1.75} />
      </Group>
      <Text fz={28} fw={700} lh={1.2} mt={4}>
        {value}
      </Text>
      {hint && (
        <Text fz="xs" c="dimmed">
          {hint}
        </Text>
      )}
    </Card>
  );
}

/**
 * The app's logo, replaceable without a new build. Phones cache it on their
 * next sync, so a change reaches a candidate the next time they open the app
 * with a connection — not instantly.
 */
function LogoCard() {
  const [logoUrl, setLogoUrl] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () =>
    api<{ logoUrl: string | null }>("/admin/app-settings")
      .then((r) => setLogoUrl(r.logoUrl))
      .catch(notifyError);

  useEffect(() => {
    void load();
  }, []);

  const upload = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append("logo", file);
      const r = await api<{ logoUrl: string | null }>("/admin/app-logo", {
        method: "POST",
        formData: fd,
      });
      setLogoUrl(r.logoUrl);
      setFile(null);
      notifySuccess("تم الرفع", "سيظهر الشعار الجديد عند المترشحين بعد أول تحديث");
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  const reset = async () => {
    setBusy(true);
    try {
      await api("/admin/app-logo", { method: "DELETE" });
      setLogoUrl(null);
      setFile(null);
      notifySuccess("تم", "عاد الشعار إلى الأصلي");
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card padding="lg">
      <Text fw={700} mb={4}>
        شعار التطبيق
      </Text>
      <Text size="xs" c="dimmed" mb="md">
        يظهر في صفحة الدخول وفي صفحة السؤال. المقاسات ثابتة داخل التطبيق —
        يتغيّر الشعار وحده. يُفضّل مربّع بخلفية شفافة (PNG).
      </Text>

      <Group align="flex-end" wrap="wrap" gap="md">
        <Card withBorder padding="xs" bg="var(--zinc-900)">
          {logoUrl ? (
            <Image src={mediaUrl(logoUrl)} w={88} h={88} fit="contain" />
          ) : (
            <Group w={88} h={88} justify="center">
              <IconPhoto size={24} color="var(--zinc-500)" />
            </Group>
          )}
        </Card>

        <div style={{ flex: 1, minWidth: 240 }}>
          <FileInput
            label="شعار جديد"
            placeholder="png / webp / jpg — 2 ميغا كحد أقصى"
            accept="image/png,image/webp,image/jpeg"
            leftSection={<IconPhoto size={16} />}
            value={file}
            onChange={setFile}
            clearable
          />
        </div>

        <Button loading={busy} disabled={!file} onClick={() => void upload()}>
          رفع الشعار
        </Button>
        {logoUrl && (
          <Button
            variant="default"
            loading={busy}
            onClick={() => void reset()}
          >
            العودة للأصلي
          </Button>
        )}
      </Group>

      {!logoUrl && (
        <Text size="xs" c="dimmed" mt="xs">
          لم يُرفع شعار — التطبيق يستعمل الشعار المدمج معه.
        </Text>
      )}
    </Card>
  );
}

interface VersionSettings {
  minAppVersionAndroid: string | null;
  minAppVersionIos: string | null;
}

const VERSION_SHAPE = /^\d{1,4}(\.\d{1,4}){0,2}$/;

/**
 * «يوجد تحديث جديد»: any phone with an app OLDER than the version set here is
 * blocked behind a full-screen "update from the store" page. One box per
 * store, because they approve on different days — set a platform's minimum
 * only once that version is LIVE on its store. Only apps from 1.0.2 on carry
 * the check, so it can never reach a phone still on 1.0.1.
 */
function AppVersionCard() {
  const [android, setAndroid] = useState("");
  const [ios, setIos] = useState("");
  const [saved, setSaved] = useState<VersionSettings | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ settings: VersionSettings }>("/admin/app-settings")
      .then((r) => {
        setSaved(r.settings);
        setAndroid(r.settings.minAppVersionAndroid ?? "");
        setIos(r.settings.minAppVersionIos ?? "");
      })
      .catch(notifyError);
  }, []);

  const androidBad = android.trim() !== "" && !VERSION_SHAPE.test(android.trim());
  const iosBad = ios.trim() !== "" && !VERSION_SHAPE.test(ios.trim());
  const changed =
    saved !== null &&
    (android.trim() !== (saved.minAppVersionAndroid ?? "") ||
      ios.trim() !== (saved.minAppVersionIos ?? ""));

  const save = async () => {
    setBusy(true);
    try {
      const r = await api<{ settings: VersionSettings }>("/admin/app-version", {
        method: "PUT",
        json: { android: android.trim(), ios: ios.trim() },
      });
      setSaved(r.settings);
      setConfirming(false);
      notifySuccess("تم الحفظ", "يُطبَّق على الهواتف خلال دقيقة تقريباً");
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card padding="lg">
      <Group gap="xs" mb={4}>
        <IconDeviceMobile size={18} stroke={1.75} />
        <Text fw={700}>إصدار التطبيق الأدنى</Text>
      </Group>
      <Text size="xs" c="dimmed" mb="md">
        كل هاتف بإصدار أقدم من الرقم المكتوب تظهر له صفحة «يوجد تحديث جديد» ولا
        يستطيع استعمال التطبيق حتى يحدّثه من المتجر. اكتب رقم المنصة فقط بعد أن
        يصبح ذلك الإصدار منشوراً في متجرها. فارغ = بدون حد. يعمل ابتداءً من
        الإصدار 1.0.2.
      </Text>

      <Group align="flex-end" wrap="wrap" gap="md">
        <TextInput
          label="Android"
          placeholder="مثال: 1.0.2"
          value={android}
          onChange={(e) => setAndroid(e.currentTarget.value)}
          error={androidBad ? "مثال: 1.0.2" : undefined}
          dir="ltr"
          w={160}
        />
        <TextInput
          label="iPhone"
          placeholder="مثال: 1.0.2"
          value={ios}
          onChange={(e) => setIos(e.currentTarget.value)}
          error={iosBad ? "مثال: 1.0.2" : undefined}
          dir="ltr"
          w={160}
        />
        <Button
          disabled={!changed || androidBad || iosBad}
          onClick={() => setConfirming(true)}
        >
          حفظ
        </Button>
      </Group>

      <Modal
        opened={confirming}
        onClose={() => setConfirming(false)}
        title="تأكيد الإصدار الأدنى"
        centered
      >
        <Stack>
          <Text size="sm">
            Android: {android.trim() || "بدون حد"} — iPhone:{" "}
            {ios.trim() || "بدون حد"}
          </Text>
          <Text size="sm">
            كل هاتف بإصدار أقدم سيُطلب منه التحديث ولن يستطيع استعمال التطبيق
            قبل ذلك. تأكد أن هذا الإصدار منشور فعلاً في المتجر.
          </Text>
          <Group justify="flex-end">
            <Button variant="default" onClick={() => setConfirming(false)}>
              إلغاء
            </Button>
            <Button loading={busy} onClick={() => void save()}>
              تأكيد
            </Button>
          </Group>
        </Stack>
      </Modal>
    </Card>
  );
}

// Same rule as the API (settings-admin.router): http(s) only, a real host.
function isWebUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      (url.protocol === "https:" || url.protocol === "http:") &&
      url.hostname.includes(".")
    );
  } catch {
    return false;
  }
}

/**
 * «شاهد طريقة التسجيل»: the link the app's login and register screens open
 * from a button above Google sign-in. Empty = the button is hidden. Phones
 * read it each time those screens open, so a change needs no «نشر».
 */
function RegisterGuideCard() {
  const [url, setUrl] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api<{ settings: { registerGuideUrl: string | null } }>("/admin/app-settings")
      .then((r) => {
        setSaved(r.settings.registerGuideUrl);
        setUrl(r.settings.registerGuideUrl ?? "");
        setLoaded(true);
      })
      .catch(notifyError);
  }, []);

  const trimmed = url.trim();
  const bad = trimmed !== "" && !isWebUrl(trimmed);
  const changed = loaded && trimmed !== (saved ?? "");

  const save = async () => {
    setBusy(true);
    try {
      const r = await api<{ settings: { registerGuideUrl: string | null } }>(
        "/admin/app-settings",
        { method: "PUT", json: { registerGuideUrl: trimmed } },
      );
      setSaved(r.settings.registerGuideUrl);
      setUrl(r.settings.registerGuideUrl ?? "");
      notifySuccess(
        "تم الحفظ",
        r.settings.registerGuideUrl
          ? "يظهر الزر في صفحتي الدخول وإنشاء الحساب"
          : "أُخفي الزر من التطبيق",
      );
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card padding="lg">
      <Group gap="xs" mb={4}>
        <IconPlayerPlay size={18} stroke={1.75} />
        <Text fw={700}>رابط «شاهد طريقة التسجيل»</Text>
      </Group>
      <Text size="xs" c="dimmed" mb="xs">
        في صفحتي الدخول وإنشاء الحساب، فوق زر Google، يظهر زر «شاهد طريقة
        التسجيل» يفتح هذا الرابط (فيديو يوتيوب، تيك توك، فيسبوك…). فارغ = الزر
        مخفي. يعمل ابتداءً من الإصدار 1.0.2.
      </Text>
      <Text size="xs" c="orange" mb="md">
        على iPhone تراجع Apple ما يعرضه الرابط: يشرح إنشاء الحساب فقط — بدون
        ثمن، بدون دفع، وبدون طلب التواصل عبر واتساب لفتح المحتوى، وإلا قد يُرفض
        التطبيق.
      </Text>

      <Group align="flex-end" wrap="wrap" gap="md">
        <TextInput
          label="الرابط"
          placeholder="https://www.youtube.com/watch?v=…"
          value={url}
          onChange={(e) => setUrl(e.currentTarget.value)}
          error={bad ? "رابط غير صالح — يجب أن يبدأ بـ https://" : undefined}
          dir="ltr"
          style={{ flex: 1, minWidth: 280 }}
        />
        <Button
          loading={busy}
          disabled={!changed || bad}
          onClick={() => void save()}
        >
          حفظ
        </Button>
        {saved && (
          <Button
            variant="default"
            component="a"
            href={saved}
            target="_blank"
            rel="noopener noreferrer"
          >
            تجربة الرابط
          </Button>
        )}
      </Group>
    </Card>
  );
}

export function DashboardPage() {
  const [stats, setStats] = useState<DashboardStats | null>(null);

  useEffect(() => {
    api<DashboardStats>("/admin/dashboard").then(setStats).catch(notifyError);
  }, []);

  return (
    <Stack>
      <div>
        <Title order={3}>لوحة المعلومات</Title>
        <Text c="dimmed" size="sm">
          نظرة عامة على المستخدمين والاشتراكات والنشاط
        </Text>
      </div>

      <LogoCard />
      <AppVersionCard />
      <RegisterGuideCard />

      <SimpleGrid cols={{ base: 1, sm: 2, lg: 3 }} spacing="md">
        <Stat
          label="المستخدمون"
          value={stats?.users ?? "—"}
          icon={IconUsers}
        />
        <Stat
          label="المشتركون"
          value={stats?.premiumUsers ?? "—"}
          hint={
            stats && stats.users > 0
              ? `${Math.round((stats.premiumUsers / stats.users) * 100)}% من المستخدمين`
              : undefined
          }
          icon={IconStar}
        />
        <Stat
          label="الإيرادات"
          value={stats ? `${stats.revenue} MAD` : "—"}
          hint={stats ? `${stats.paidCount} عملية دفع` : undefined}
          icon={IconCash}
        />
        <Stat
          label="المحاولات"
          value={stats?.attempts ?? "—"}
          icon={IconChecklist}
        />
        <Stat
          label="وصول الإشعارات"
          value={stats?.pushReach ?? "—"}
          hint="الأجهزة التي وصلها آخر إشعار بث"
          icon={IconBell}
        />
        <Stat
          label="البث اليومي"
          value={stats ? (stats.liveEnabled ? stats.liveStartTime : "معطّل") : "—"}
          hint={stats?.nextLiveAt ? `القادم: ${formatCasablanca(stats.nextLiveAt)}` : undefined}
          icon={IconBroadcast}
        />
      </SimpleGrid>

      <Card padding="lg">
        <Text fw={600} fz="sm" mb="sm">
          آخر المحاولات
        </Text>
        <Table.ScrollContainer minWidth={520}>
          <Table highlightOnHover verticalSpacing="xs">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>المستخدم</Table.Th>
                <Table.Th>السلسلة</Table.Th>
                <Table.Th>النتيجة</Table.Th>
                <Table.Th>التاريخ</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {(stats?.recentAttempts ?? []).map((a) => (
                <Table.Tr key={a.id}>
                  <Table.Td>
                    <Text size="sm" style={{ direction: "ltr" }}>
                      {a.userEmail}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    {a.seriesId === 0 ? "امتحان تجريبي" : `#${a.seriesId}`}
                  </Table.Td>
                  <Table.Td>
                    <Badge color={a.passed ? "green" : "red"} variant="light">
                      {a.score}/{a.total}
                    </Badge>
                  </Table.Td>
                  <Table.Td>
                    <Text size="sm" c="dimmed">
                      {formatCasablanca(a.finishedAt)}
                    </Text>
                  </Table.Td>
                </Table.Tr>
              ))}
              {stats && stats.recentAttempts.length === 0 && (
                <Table.Tr>
                  <Table.Td colSpan={4}>
                    <Text c="dimmed" size="sm" ta="center" py="md">
                      لا توجد محاولات بعد.
                    </Text>
                  </Table.Td>
                </Table.Tr>
              )}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </Card>
    </Stack>
  );
}
