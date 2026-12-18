import { allPushTokens, sendPush } from "../src/modules/lives/push";
import { prisma } from "../src/prisma";

/**
 * ONE-OFF PUSH: "a new version is in the store". Phones on an app older than
 * the one that carries the «يوجد تحديث جديد» check never see that screen, so a
 * notification is the only way the app itself can tell them.
 *
 * It goes to EVERY registered phone — the server stores no platform and no app
 * version — so send it only once the new version is LIVE IN BOTH STORES, or
 * the phones on the other platform are told to update to something that is not
 * there. Phones that already updated get it too, which is why the text reads
 * as an announcement and asks to update only "if it did not update by itself".
 *
 * From /api on the server:
 *   npx tsx prisma/announce-update.ts          # dry run: counts phones, shows the text
 *   npx tsx prisma/announce-update.ts --send   # sends it — run ONCE
 */
const SEND = process.argv.includes("--send");

const MESSAGE = {
  title: "نسخة جديدة من Code Boujida 🎉",
  body:
    "الدخول بحساب Google، تحميل الفيديوهات ومشاهدتها بدون إنترنت، وتحسينات أخرى. " +
    "إذا لم يتحدّث التطبيق تلقائياً، حدّثه من المتجر.",
  // Unknown to every app version's tap handler, so a tap just opens the app.
  data: { type: "update" },
};

async function main() {
  const tokens = [...new Set(await allPushTokens())];
  console.log(`Phones that would receive it: ${tokens.length}`);
  console.log(`Title: ${MESSAGE.title}`);
  console.log(`Text:  ${MESSAGE.body}`);
  if (!SEND) {
    console.log("Dry run: nothing sent. Run again with --send to send it.");
    return;
  }
  const reach = await sendPush(tokens, MESSAGE);
  console.log(`Accepted by Expo: ${reach} of ${tokens.length}.`);
}

main()
  .then(() => prisma.$disconnect())
  .catch(async (e) => {
    console.error(e);
    await prisma.$disconnect();
    process.exit(1);
  });
