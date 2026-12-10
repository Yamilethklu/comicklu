import { renewalJob } from "./routes/renewals";
import express, { type NextFunction, type Request, type Response } from "express";
import session from "express-session";
import connectPgSimple from "connect-pg-simple";
import helmet from "helmet";
import signature from "cookie-signature";
import path from "node:path";
import fs from "node:fs";
import http from "node:http";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { cloudStorageEnabled, signedObjectUrl, ensureCloudBucket, verifyCloudBucket } from "./cloud-storage";
import { localPathFromUrl } from "./files";
import { ZodError } from "zod";
import { env } from "./env";
import { pool, runMigrations } from "./db";
import { loadUser } from "./auth";
import { authRouter, configRouter } from "./routes/auth";
import { comicsRouter, uploadsRouter } from "./routes/comics";
import { aiRouter } from "./routes/ai";
import { billingRouter, stripeWebhook } from "./routes/billing";
import { videoRouter, failStaleRenders, startRenderWorker } from "./routes/video";
import { promoRouter } from "./routes/promo";
import { socialRouter } from "./routes/social";
import { notificationsRouter, createNotification } from "./routes/notifications";
import { creditsRouter } from "./routes/credits";
import { adminRouter, feedbackRouter } from "./routes/feedback";
import { maxUploadLabel, uploadRoot, ensureUploadDir } from "./files";
import { log, requestLogger } from "./logger";
import { aiEnabled, stripeEnabled, mailEnabled } from "./env";
import { cloudStorageEnabled as csEnabled } from "./cloud-storage";

export async function createApp(options: { serverless?: boolean } = {}) {
  if (options.serverless) {
    // En Vercel las migraciones se aplican una sola vez mediante el proceso de
    // publicación, NUNCA en cada invocación. No iniciar timers ni workers permanentes.
    if (!cloudStorageEnabled()) throw new Error("Vercel requiere Supabase Storage para guardar archivos persistentes.");
  } else {
    await runMigrations();
    await ensureCloudBucket();
    await ensureUploadDir();
    await failStaleRenders();
    startRenderWorker();
  }

  const app = express();
  const storageOrigin = cloudStorageEnabled() ? new URL(env.supabaseUrl).origin : null;
  if (env.isProd) app.set("trust proxy", 1);
  app.disable("x-powered-by");

  app.use(helmet({
    contentSecurityPolicy: env.isProd ? {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
        fontSrc: ["'self'", "https://fonts.gstatic.com"],
        imgSrc: ["'self'", "data:", "blob:", ...(storageOrigin ? [storageOrigin] : [])],
        mediaSrc: ["'self'", "blob:", ...(storageOrigin ? [storageOrigin] : [])],
        connectSrc: ["'self'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'"],
        upgradeInsecureRequests: env.https ? [] : null,
      },
    } : false,
    hsts: env.https,
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: "cross-origin" }, // la app móvil carga /media desde otro origen
  }));

  // CORS para la app móvil (Capacitor). Usa token Bearer, no cookies, así que no se permiten credenciales.
  const allowedOrigins = new Set([
    "capacitor://localhost", "https://localhost", "http://localhost",
    ...(process.env.CORS_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
  ]);
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && allowedOrigins.has(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Client");
      res.setHeader("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
      res.setHeader("Access-Control-Max-Age", "86400");
      if (req.method === "OPTIONS") return void res.sendStatus(204);
    }
    next();
  });

  // Logging estructurado + request ID en todas las peticiones
  app.use(requestLogger);

  // El webhook de Stripe necesita el body crudo: va ANTES de express.json().
  app.post("/api/billing/webhook", express.raw({ type: "application/json" }), stripeWebhook);

  app.get("/api/cron/renewals", renewalJob);
  app.use(express.json({ limit: "1mb" }));

  // La app móvil manda `Authorization: Bearer <token>`; el token es el mismo id de sesión firmado de la cookie.
  app.use((req, _res, next) => {
    const m = /^Bearer (.+)$/.exec(req.headers.authorization ?? "");
    if (m && signature.unsign(m[1], env.sessionSecret) !== false) {
      req.headers.cookie = `comic.sid=${encodeURIComponent("s:" + m[1])}`;
    }
    next();
  });

  // Los archivos se sirven antes de la sesión: así no consultan la base de datos en cada imagen.
  if (cloudStorageEnabled()) {
    // Keep existing unguessable /media UUID URLs, including native app media URLs.
    // Stream through our origin so CSP and mobile playback remain compatible.
    app.get("/media/:name", async (req, res) => {
      if (!localPathFromUrl(`/media/${req.params.name}`)) return void res.sendStatus(404);
      const signedUrl = await signedObjectUrl(String(req.params.name));
      // ?stream=1: respaldo para exportar en canvas cuando el navegador no acepta la imagen redirigida
      // (sin cabeceras CORS); se sirve desde el mismo origen y nunca «contamina» el canvas.
      if (process.env.VERCEL && req.query.stream !== "1") {
        res.setHeader("Cache-Control", "private, no-store");
        return void res.redirect(302, signedUrl);
      }
      const upstream = await fetch(signedUrl, {
        headers: req.headers.range ? { Range: req.headers.range } : {},
        signal: AbortSignal.timeout(120_000),
      });
      res.status(upstream.status);
      for (const key of ["content-type", "content-length", "content-range", "accept-ranges"]) {
        const value = upstream.headers.get(key);
        if (value) res.setHeader(key, value);
      }
      res.setHeader("Cache-Control", "private, max-age=60");
      if (!upstream.body) return void res.end();
      await pipeline(Readable.fromWeb(upstream.body as any), res);
    });
  } else {
    app.use("/media", express.static(uploadRoot, { maxAge: "7d", immutable: true, index: false, dotfiles: "deny" }));
  }

  const PgStore = connectPgSimple(session);
  app.use(session({
    name: "comic.sid",
    store: new PgStore({ pool, createTableIfMissing: !options.serverless }),
    secret: env.sessionSecret,
    resave: false,
    saveUninitialized: false,
    cookie: { httpOnly: true, sameSite: "lax", secure: env.https, maxAge: 30 * 24 * 3600 * 1000 },
  }));
  app.use(loadUser);

  app.get("/api/health", async (_req, res) => {
    const checks: Record<string, { ok: boolean; detail?: string }> = {};
    let allOk = true;

    // Base de datos
    try {
      await pool.query("SELECT 1");
      await pool.query("SELECT 1 FROM public.session LIMIT 0");
      // Migraciones manuales en producción: decir cuáles faltan (solo nombres de tablas, nada sensible).
      const expected = ["pdf_exports", "email_verifications", "signup_attempts", "user_consents", "account_suspensions", "content_reports", "user_blocks"];
      const { rows } = await pool.query<{ t: string; present: boolean }>(
        "SELECT t, to_regclass('public.' || t) IS NOT NULL AS present FROM unnest($1::text[]) AS t", [expected]);
      const missing = rows.filter((r) => !r.present).map((r) => r.t);
      checks.database = missing.length ? { ok: true, detail: `faltan migraciones: ${missing.join(", ")} (ejecuta npm run db:migrate)` } : { ok: true };
    } catch (e) {
      log("error", "Database health check failed", { code: (e as NodeJS.ErrnoException).code ?? "UNKNOWN" });
      checks.database = { ok: false, detail: "no disponible o migraciones incompletas" };
      allOk = false;
    }

    // Supabase Storage
    try {
      if (csEnabled()) {
        await verifyCloudBucket();
        checks.supabase = { ok: true };
      } else {
        checks.supabase = { ok: true, detail: "no configurado (almacenamiento local)" };
      }
    } catch (e) {
      log("error", "Supabase Storage health check failed", { code: (e as NodeJS.ErrnoException).code ?? "UNKNOWN" });
      checks.supabase = { ok: false, detail: "bucket no disponible" };
      allOk = false;
    }

    // Stripe
    checks.stripe = { ok: stripeEnabled(), detail: stripeEnabled() ? "configurado" : "no configurado" };
    // Stripe no es requisito para atender páginas, autenticación ni usuarios Gratis.

    // IA
    checks.ai = { ok: aiEnabled(), detail: aiEnabled() ? "habilitada" : "deshabilitada" };

    // Correo
    checks.mail = { ok: mailEnabled(), detail: mailEnabled() ? "configurado" : "no configurado" };

    res.status(allOk ? 200 : 503).json({ ok: allOk, service: "panelforge-api", checks });
  });
  app.use("/api/config", configRouter);
  app.use("/api/auth", authRouter);
  app.use("/api/comics", comicsRouter);
  app.use("/api/uploads", uploadsRouter);
  app.use("/api/ai", aiRouter);
  app.use("/api/billing", billingRouter);
  app.use("/api/social", socialRouter);
  app.use("/api/feedback", feedbackRouter);
  app.use("/api/admin", adminRouter);
  app.use("/api/notifications", notificationsRouter);
  app.use("/api/billing/credits", creditsRouter);
  app.use("/api/promo", promoRouter);
  app.use("/api", videoRouter);
  app.use("/api", (_req, res) => res.status(404).json({ message: "Ruta no encontrada" }));

  const server = http.createServer(app);

  if (env.isProd && !options.serverless) {
    const dir = path.resolve("dist/public");
    if (!fs.existsSync(dir)) throw new Error("Falta dist/public. Ejecuta `npm run build` primero.");
    app.use(express.static(dir, { index: false, maxAge: "1h" }));
    app.get("/{*splat}", (_req, res) => res.sendFile(path.join(dir, "index.html")));
  } else if (!options.serverless && process.env.NODE_ENV !== "test") {
    const { createServer } = await import("vite");
    const vite = await createServer({ server: { middlewareMode: true, hmr: { server } }, appType: "spa" });
    app.use(vite.middlewares);
  }

  app.use((err: any, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    if (err instanceof ZodError) {
      return res.status(400).json({ message: err.issues[0]?.message ?? "Datos no válidos" });
    }
    if (err?.code === "LIMIT_FILE_SIZE") return res.status(413).json({ message: `El archivo supera ${maxUploadLabel}` });
    const status = err?.status ?? err?.statusCode ?? 500;
    if (status === 500) console.error(err);
    res.status(status).json({
      message: status >= 500 && status !== 503 && status !== 502 ? "Error interno del servidor" : err.message,
      ...(status < 500 && typeof err?.code === "string" && /^[a-z_]+$/.test(err.code) ? { code: err.code } : {}),
    });
  });

  return { app, server };
}

if (import.meta.url === `file://${process.argv[1]}` || process.argv[1]?.endsWith("server.js") || process.argv[1]?.endsWith("index.ts")) {
  createApp().then(({ server }) => {
    server.listen(env.port, "0.0.0.0", () => console.log(`Comic Studio escuchando en ${env.appUrl} (puerto ${env.port})`));
  }).catch((e) => { console.error(e); process.exit(1); });
}
