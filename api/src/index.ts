import cors from "cors";
import express from "express";
import { bindHost, env, isProduction } from "./env";
import { errorHandler } from "./middleware/errors";
import { adminRouter } from "./modules/admin/admin.router";
import { authRouter } from "./modules/auth/auth.router";
import { attemptsRouter } from "./modules/content/attempts.router";
import { contentRouter } from "./modules/content/content.router";
import { courseRequestsRouter } from "./modules/courses/course-requests.router";
import { groupRequestsRouter } from "./modules/groups/group-requests.router";
import path from "node:path";
import { startCron } from "./modules/lives/cron";
import { devicesRouter } from "./modules/lives/devices.router";
import { livesRouter } from "./modules/lives/lives.router";
import { mockPayRouter } from "./modules/payments/mockpay.router";
import { paymentsRouter } from "./modules/payments/payments.router";
import { paymentProvider } from "./modules/payments/providers";
import { webhookRouter } from "./modules/payments/webhook.router";
import { appVersionRouter } from "./modules/settings/app-version.router";
import { storage } from "./storage";
import { localMediaRouter } from "./storage/local";

const app = express();

// Behind nginx every request arrives from the proxy, so without this req.ip is
// always 127.0.0.1: the /auth rate limit would put every user in ONE bucket and
// start returning 429 to everybody. 1 = trust exactly one proxy hop.
if (isProduction) app.set("trust proxy", 1);

// Allowed browser origins. In production the panel is same-origin
// (codeboujida.com/admin -> codeboujida.com/api), so the default is NO
// cross-origin access; CORS_ORIGINS opens it only if the panel ever moves to
// its own hostname. The Vite dev server keeps working out of the box.
const corsOrigins = env.CORS_ORIGINS
  ? env.CORS_ORIGINS.split(",")
      .map((o) => o.trim())
      .filter(Boolean)
  : isProduction
    ? []
    : ["http://localhost:5173"];
app.use(cors({ origin: corsOrigins.length > 0 ? corsOrigins : false }));
app.use(express.json({ limit: "1mb" }));

app.get("/health", (_req, res) => {
  res.json({ ok: true, storage: storage.kind });
});

app.use("/auth", authRouter);
app.use("/admin", adminRouter);
app.use("/content", contentRouter);
app.use("/attempts", attemptsRouter);
app.use("/course-requests", courseRequestsRouter);
app.use("/group-requests", groupRequestsRouter);
// Payments are OFF by default (see env.PAYMENTS_ENABLED). The app arranges
// access over WhatsApp, so these routes have no caller — and while they were
// mounted, any registered user could settle their own payment for free.
if (env.PAYMENTS_ENABLED) {
  app.use("/payments", paymentsRouter);
  app.use("/webhooks", webhookRouter);
}
app.use("/lives", livesRouter);
app.use("/devices", devicesRouter);
app.use("/app-version", appVersionRouter);
// Static pages (privacy policy) — hostable on the domain.
app.use("/legal", express.static(path.resolve(process.cwd(), "public")));
if (storage.kind === "local") {
  app.use("/media/local", localMediaRouter);
}
// Dev-only fake gateway page. Its /complete route is unauthenticated by
// design, so it must never exist on a public server.
if (env.PAYMENTS_ENABLED && paymentProvider.kind === "mock" && !isProduction) {
  app.use("/mock-pay", mockPayRouter);
}

app.use(errorHandler);

app.listen(env.PORT, bindHost, () => {
  console.log(
    `API listening on ${bindHost}:${env.PORT} (env: ${env.NODE_ENV}, storage: ${storage.kind}, payments: ${
      env.PAYMENTS_ENABLED ? paymentProvider.kind : "disabled"
    })`,
  );
  startCron();
});
