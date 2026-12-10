import { Router } from "express";
import { createHash, randomBytes } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { z } from "zod";
import rateLimit from "express-rate-limit";
import signature from "cookie-signature";
import { db, pool } from "../db";
import { users, assets, passwordResets } from "../../shared/schema";
import { hashPassword, verifyPassword, publicUser, requireAuth } from "../auth";
import { env, stripeEnabled, checkoutEnabled, aiEnabled, mailEnabled } from "../env";
import { sendMail } from "../mail";
import { getStripe } from "../stripe";
import { deleteMedia } from "../files";
import { PLANS } from "../../shared/plans";
import { referenceImageEnabled } from "../ai";
import { effectivePlan, getUsage, comicCount } from "../usage";
import { consentState, recordConsent, setAiConsent, suspensionOf, SUSPENDED_MESSAGE, TERMS_VERSION, MIN_AGE, assertAllowed } from "../compliance";
import { confirmVerification, isDisposableEmail, isEmailVerified, sendVerification, signupAllowed, verificationEnabled } from "../verification";

export const authRouter = Router();

const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false, message: { message: "Demasiados intentos. Espera unos minutos." } });

const registerBody = z.object({
  name: z.string().trim().min(1, "Escribe tu nombre").max(80),
  email: z.string().trim().toLowerCase().pipe(z.email("Correo no válido")),
  password: z.string().min(8, "La contraseña debe tener al menos 8 caracteres").max(200),
  // Obligatorios: aviso de privacidad + términos y edad mínima. El permiso de IA es aparte y opcional aquí.
  acceptTerms: z.literal(true, { error: "Debes aceptar los Términos y el Aviso de privacidad para crear la cuenta." }),
  ageConfirmed: z.literal(true, { error: `Debes confirmar que tienes al menos ${MIN_AGE} años (y permiso de tu madre, padre o tutor si eres menor de edad).` }),
  aiConsent: z.boolean().default(false),
});
const passwordRule = z.string().min(8, "La contraseña debe tener al menos 8 caracteres").max(200);
const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");
const loginBody = z.object({ email: z.string().trim().toLowerCase(), password: z.string().min(1) });

function startSession(req: Express.Request, userId: string): Promise<void> {
  return new Promise((resolve, reject) => {
    req.session.regenerate((err) => {
      if (err) return reject(err);
      req.session.userId = userId;
      req.session.save((e) => (e ? reject(e) : resolve()));
    });
  });
}

/** Solo la app móvil (X-Client: native) recibe el token; la web sigue usando la cookie httpOnly. */
const tokenFor = (req: Express.Request & { sessionID: string; get(h: string): string | undefined }) =>
  req.get("x-client") === "native" ? { token: signature.sign(req.sessionID, env.sessionSecret) } : {};

authRouter.post("/register", limiter, async (req, res) => {
  const body = registerBody.parse(req.body);
  assertAllowed(body.name);
  if (isDisposableEmail(body.email)) return res.status(400).json({ message: "Usa un correo permanente (no se admiten correos temporales)." });
  const [exists] = await db.select({ id: users.id }).from(users).where(eq(users.email, body.email));
  if (exists) return res.status(409).json({ message: "Ya existe una cuenta con ese correo" });
  if (!(await signupAllowed(req.ip))) {
    return res.status(429).json({ message: "Se crearon demasiadas cuentas desde esta conexión hoy. Inténtalo mañana o entra con tu cuenta existente." });
  }
  const [user] = await db.insert(users).values({
    email: body.email,
    name: body.name,
    passwordHash: await hashPassword(body.password),
    // Nunca otorgar privilegios administrativos durante un registro público.
    role: "user",
  }).returning().catch((e) => {
    if (e?.code === "23505" || e?.cause?.code === "23505") return [] as never[]; // correo duplicado (carrera)
    throw e;
  });
  if (!user) return res.status(409).json({ message: "Ya existe una cuenta con ese correo" });
  await recordConsent(user.id, { acceptTerms: true, ageConfirmed: true, aiConsent: body.aiConsent });
  await startSession(req, user.id);
  // El correo no bloquea el registro: si falla el envío, la persona puede pedir otro enlace.
  await sendVerification(user).catch((e) => console.error("[auth] verificación:", (e as Error).message));
  res.status(201).json({ user: { ...publicUser(user), emailVerified: !verificationEnabled() }, ...tokenFor(req) });
});

authRouter.post("/login", limiter, async (req, res) => {
  const body = loginBody.parse(req.body);
  const [user] = await db.select().from(users).where(eq(users.email, body.email));
  // Misma respuesta para correo inexistente o contraseña errónea.
  if (!user || !(await verifyPassword(body.password, user.passwordHash))) {
    return res.status(401).json({ message: "Correo o contraseña incorrectos" });
  }
  if (await suspensionOf(user.id)) return res.status(403).json({ code: "account_suspended", message: SUSPENDED_MESSAGE });
  await startSession(req, user.id);
  res.json({ user: publicUser(user), ...tokenFor(req) });
});

authRouter.post("/logout", (req, res) => {
  req.session.destroy(() => {
    res.clearCookie("comic.sid");
    res.json({ ok: true });
  });
});

authRouter.get("/me", async (req, res) => {
  if (!req.user) return res.json({ user: null });
  const plan = effectivePlan(req.user);
  res.json({
    user: { ...publicUser(req.user), emailVerified: await isEmailVerified(req.user) },
    effectivePlan: plan,
    limits: req.user.role === "admin" ? { comics: Number.MAX_SAFE_INTEGER, panelsPerComic: Number.MAX_SAFE_INTEGER, monthly: { image: Number.MAX_SAFE_INTEGER, story: Number.MAX_SAFE_INTEGER, voice: Number.MAX_SAFE_INTEGER, video: Number.MAX_SAFE_INTEGER, pdf: Number.MAX_SAFE_INTEGER } } : PLANS[plan].limits,
    usage: await getUsage(req.user.id),
    comics: await comicCount(req.user.id),
    consent: await consentState(req.user),
  });
});

// ---------- Consentimientos (privacidad, términos, edad e IA de terceros) ----------
authRouter.post("/consent", requireAuth, async (req, res) => {
  const body = z.object({
    acceptTerms: z.literal(true, { error: "Debes aceptar los Términos y el Aviso de privacidad para continuar." }),
    ageConfirmed: z.literal(true, { error: `Debes confirmar que tienes al menos ${MIN_AGE} años.` }),
    aiConsent: z.boolean().optional(),
  }).parse(req.body);
  await recordConsent(req.user!.id, body);
  res.json({ ok: true, consent: await consentState(req.user!) });
});

/** Dar o retirar el permiso de enviar textos e imágenes a proveedores de IA (se puede cambiar en Cuenta). */
authRouter.post("/ai-consent", requireAuth, async (req, res) => {
  const { granted } = z.object({ granted: z.boolean() }).parse(req.body);
  const state = await consentState(req.user!);
  if (state.needsTerms) {
    if (!granted) return res.json({ ok: true, consent: state });
    return res.status(428).json({ code: "consent_required", message: "Acepta primero los Términos y el Aviso de privacidad." });
  }
  await setAiConsent(req.user!.id, granted);
  res.json({ ok: true, consent: await consentState(req.user!) });
});

/** Derecho de acceso y portabilidad (ARCO / RGPD): descarga en JSON de los datos personales de la cuenta. */
authRouter.get("/export", requireAuth, limiter, async (req, res) => {
  const u = req.user!;
  const id = u.id;
  const q = async (sql: string) => (await pool.query(sql, [id]).catch(() => ({ rows: [] as unknown[] }))).rows;
  const data = {
    exportedAt: new Date().toISOString(),
    termsVersion: TERMS_VERSION,
    account: { ...publicUser(u), createdAt: u.createdAt },
    consent: (await q(`SELECT terms_version, terms_accepted_at, age_confirmed_at, ai_consent_at FROM user_consents WHERE user_id = $1`))[0] ?? null,
    comics: await q(`SELECT c.id, c.title, c.synopsis, c.story, c.style, c.settings, c.cover_url, c.is_public, c.created_at, c.updated_at,
        COALESCE((SELECT json_agg(json_build_object('position', p.position, 'imageUrl', p.image_url, 'caption', p.caption, 'dialogue', p.dialogue, 'prompt', p.prompt) ORDER BY p.position)
          FROM panels p WHERE p.comic_id = c.id), '[]') AS panels
      FROM comics c WHERE c.user_id = $1 ORDER BY c.id`),
    files: await q(`SELECT type, url, prompt, created_at FROM assets WHERE user_id = $1 ORDER BY id`),
    usage: await q(`SELECT month, metric, count FROM usage WHERE user_id = $1 ORDER BY month, metric`),
    pdfDownloads: await q(`SELECT comic_id, month, source, created_at FROM pdf_exports WHERE user_id = $1 ORDER BY id`),
    comments: await q(`SELECT comic_id, content, created_at FROM comic_comments WHERE user_id = $1 ORDER BY id`),
    likes: await q(`SELECT comic_id, created_at FROM comic_likes WHERE user_id = $1 ORDER BY id`),
    following: await q(`SELECT following_id, created_at FROM user_followers WHERE follower_id = $1 ORDER BY id`),
    blocks: await q(`SELECT blocked_id, created_at FROM user_blocks WHERE blocker_id = $1 ORDER BY id`),
    reportsMade: await q(`SELECT target_type, target_id, reason, details, status, created_at FROM content_reports WHERE reporter_id = $1 ORDER BY id`),
    notifications: await q(`SELECT type, title, body, read, created_at FROM notifications WHERE user_id = $1 ORDER BY id`),
    feedback: await q(`SELECT rating, comment, status, created_at FROM site_feedback WHERE user_id = $1 ORDER BY id`),
    credits: await q(`SELECT type, amount, reference, created_at FROM credit_transactions WHERE user_id = $1 ORDER BY id`),
  };
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("Content-Disposition", `attachment; filename="comicklu-mis-datos-${new Date().toISOString().slice(0, 10)}.json"`);
  res.json(data);
});

/** Cierra todas las sesiones de un usuario (opcionalmente conservando una). */
async function dropSessions(userId: string, keepSid?: string) {
  try {
    await pool.query(`DELETE FROM session WHERE sess->>'userId' = $1 AND ($2::text IS NULL OR sid <> $2)`, [userId, keepSid ?? null]);
  } catch (e) {
    console.warn("[auth] no se pudieron limpiar sesiones:", (e as Error).message);
  }
}

// ---------- Recuperar contraseña (requiere SMTP) ----------
authRouter.post("/forgot", limiter, async (req, res) => {
  const { email } = z.object({ email: z.string().trim().toLowerCase().pipe(z.email("Correo no válido")) }).parse(req.body);
  if (!mailEnabled()) return res.status(503).json({ message: "La recuperación por correo no está configurada en este servidor." });
  const [user] = await db.select().from(users).where(eq(users.email, email));
  if (user) {
    const token = randomBytes(32).toString("hex");
    await db.delete(passwordResets).where(eq(passwordResets.userId, user.id));
    await db.insert(passwordResets).values({ userId: user.id, tokenHash: sha256(token), expiresAt: new Date(Date.now() + 60 * 60 * 1000) });
    try {
      await sendMail(user.email, "Restablece tu contraseña de ComicKlu",
        `Hola ${user.name.split(" ")[0]},\n\nPara elegir una contraseña nueva abre este enlace (vale 1 hora):\n${env.appUrl}/restablecer?token=${token}\n\nSi no lo pediste tú, ignora este mensaje.`);
    } catch (e) {
      console.error("[auth] no se pudo enviar el correo:", (e as Error).message);
    }
  }
  // Misma respuesta exista o no la cuenta, para no revelar quién está registrado.
  res.json({ ok: true });
});

/** Confirma el correo con el enlace recibido (no requiere sesión: puede abrirse en otro dispositivo). */
authRouter.post("/verify", limiter, async (req, res) => {
  const { token } = z.object({ token: z.string().regex(/^[a-f0-9]{64}$/, "Enlace no válido") }).parse(req.body);
  const userId = await confirmVerification(token);
  if (!userId) return res.status(400).json({ message: "El enlace no es válido o ya venció. Pide uno nuevo desde tu cuenta." });
  res.json({ ok: true });
});

/** Reenvía el enlace de verificación (como máximo uno por minuto). */
authRouter.post("/verify/resend", limiter, requireAuth, async (req, res) => {
  if (!verificationEnabled()) return res.status(503).json({ message: "El envío de correos no está configurado en este servidor." });
  if (await isEmailVerified(req.user!)) return res.json({ ok: true, already: true });
  const sent = await sendVerification(req.user!);
  if (!sent) return res.status(429).json({ message: "Ya te enviamos un enlace hace un momento. Espera un minuto y revisa también la carpeta de spam." });
  res.json({ ok: true });
});

authRouter.post("/reset", limiter, async (req, res) => {
  const body = z.object({ token: z.string().min(20).max(200), password: passwordRule }).parse(req.body);
  const [row] = await db.select().from(passwordResets).where(and(
    eq(passwordResets.tokenHash, sha256(body.token)), isNull(passwordResets.usedAt), gt(passwordResets.expiresAt, new Date()),
  ));
  if (!row) return res.status(400).json({ message: "El enlace no es válido o ya venció. Pide uno nuevo." });
  await db.update(users).set({ passwordHash: await hashPassword(body.password) }).where(eq(users.id, row.userId));
  await db.delete(passwordResets).where(eq(passwordResets.userId, row.userId));
  await dropSessions(row.userId);
  res.json({ ok: true });
});

// ---------- Cuenta ----------
authRouter.post("/password", requireAuth, limiter, async (req, res) => {
  const body = z.object({ current: z.string().min(1), password: passwordRule }).parse(req.body);
  if (!(await verifyPassword(body.current, req.user!.passwordHash))) return res.status(400).json({ message: "La contraseña actual no es correcta" });
  await db.update(users).set({ passwordHash: await hashPassword(body.password) }).where(eq(users.id, req.user!.id));
  await dropSessions(req.user!.id, req.sessionID);
  res.json({ ok: true });
});

/** Borrado de cuenta (obligatorio en App Store): cancela la suscripción, borra datos y archivos. */
authRouter.delete("/account", requireAuth, limiter, async (req, res) => {
  const { password } = z.object({ password: z.string().min(1) }).parse(req.body);
  const user = req.user!;
  if (!(await verifyPassword(password, user.passwordHash))) return res.status(400).json({ message: "La contraseña no es correcta" });

  const live = user.subscriptionStatus && ["active", "trialing", "past_due"].includes(user.subscriptionStatus);
  if (live && user.stripeSubscriptionId && stripeEnabled()) {
    try {
      await getStripe().subscriptions.cancel(user.stripeSubscriptionId);
    } catch (e) {
      console.error("[auth] no se pudo cancelar la suscripción:", (e as Error).message);
      return res.status(502).json({ message: "No pudimos cancelar tu suscripción en Stripe, así que no se borró la cuenta (para que no te sigan cobrando). Cancélala desde «Administrar suscripción» e inténtalo de nuevo." });
    }
  }

  const files = await db.select({ url: assets.url }).from(assets).where(eq(assets.userId, user.id));
  await Promise.all(files.map(async (f) => {
    await deleteMedia(f.url);
  }));
  await db.delete(users).where(eq(users.id, user.id));
  await dropSessions(user.id);
  req.session.destroy(() => {
    res.clearCookie("comic.sid");
    res.json({ ok: true });
  });
});

export const configRouter = Router();
configRouter.get("/", (_req, res) => {
  res.json({
    plans: PLANS,
    stripe: checkoutEnabled(),
    ai: aiEnabled(),
    referenceImages: referenceImageEnabled(), // Cloudflare FLUX.2 klein u OpenAI
    video: true, // video compuesto en el navegador (funciona también en Vercel)
    videoServer: !process.env.VERCEL,
    mail: mailEnabled(),
    // Datos públicos del responsable (aviso de privacidad, soporte y App Store 1.2: contacto publicado).
    legal: {
      owner: process.env.LEGAL_OWNER_NAME ?? "",
      address: process.env.LEGAL_ADDRESS ?? "",
      supportEmail: process.env.SUPPORT_EMAIL ?? "",
      termsVersion: TERMS_VERSION,
      minAge: MIN_AGE,
    },
    yearly: {
      pro: !!env.prices.pro.year,
      premium: !!env.prices.premium.year,
    },
  });
});

export { requireAuth };
