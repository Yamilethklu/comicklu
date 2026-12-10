/**
 * Plan Gratis sin abusos: verificación de correo y freno a la creación masiva de cuentas.
 *
 * - Una cuenta nueva puede entrar, crear y editar desde el primer momento, pero las funciones que
 *   consumen IA o descargas (guion, imágenes, viñetas, voz, PDF, video) piden antes confirmar el correo.
 *   Así no se pueden fabricar cuentas con correos falsos para gastar la cuota gratuita de IA.
 * - Registros por IP limitados por día, guardados en PostgreSQL (funciona con varias instancias de Vercel).
 * - Dominios de correo desechable rechazados.
 *
 * Tolerante: si la migración 0012 todavía no se aplicó o el correo no está configurado, la verificación
 * se desactiva (se registra un aviso) en lugar de bloquear a todo el mundo.
 */
import { createHash, randomBytes } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { and, eq, gt, sql } from "drizzle-orm";
import { db } from "./db";
import { emailVerifications, signupAttempts, type User } from "../shared/schema";
import { env, mailEnabled } from "./env";
import { sendMail } from "./mail";
import { PLANS } from "../shared/plans";

const sha256 = (v: string) => createHash("sha256").update(v).digest("hex");
const TOKEN_HOURS = 48;
const RESEND_SECONDS = 60;

let warnedMissing = false;
function missingTable(e: unknown): boolean {
  const code = (e as { code?: string; cause?: { code?: string } })?.code ?? (e as { cause?: { code?: string } })?.cause?.code;
  if (code !== "42P01") return false;
  if (!warnedMissing) {
    warnedMissing = true;
    console.warn("[verification] Falta la migración 0012 (email_verifications/signup_attempts): verificación desactivada hasta aplicarla.");
  }
  return true;
}

/** Verificación activa solo si se pueden enviar correos. */
export const verificationEnabled = () => mailEnabled() && process.env.EMAIL_VERIFICATION !== "off";

export async function isEmailVerified(user: Pick<User, "id" | "role">): Promise<boolean> {
  if (user.role === "admin" || !verificationEnabled()) return true;
  try {
    const [row] = await db.select({ at: emailVerifications.verifiedAt }).from(emailVerifications).where(eq(emailVerifications.userId, user.id));
    return !!row?.at;
  } catch (e) {
    if (missingTable(e)) return true;
    throw e;
  }
}

/** Crea (o renueva) el enlace y lo envía. Devuelve false si se pidió hace menos de un minuto. */
export async function sendVerification(user: Pick<User, "id" | "email" | "name">): Promise<boolean> {
  if (!verificationEnabled()) return false;
  const token = randomBytes(32).toString("hex");
  try {
    const recent = new Date(Date.now() - RESEND_SECONDS * 1000);
    const [row] = await db.select({ sentAt: emailVerifications.sentAt, verifiedAt: emailVerifications.verifiedAt })
      .from(emailVerifications).where(eq(emailVerifications.userId, user.id));
    if (row?.verifiedAt) return false;
    if (row?.sentAt && row.sentAt > recent) return false;
    const values = { tokenHash: sha256(token), tokenExpiresAt: new Date(Date.now() + TOKEN_HOURS * 3600 * 1000), sentAt: new Date() };
    await db.insert(emailVerifications).values({ userId: user.id, ...values })
      .onConflictDoUpdate({ target: emailVerifications.userId, set: values });
  } catch (e) {
    if (missingTable(e)) return false;
    throw e;
  }
  const first = user.name.split(" ")[0] || "";
  try {
    await sendMail(user.email, "Confirma tu correo en ComicKlu",
      `Hola ${first},\n\nGracias por crear tu cuenta en ComicKlu. Para empezar a crear historietas con IA, confirma tu correo con este enlace (vale ${TOKEN_HOURS} horas):\n${env.appUrl}/verificar?token=${token}\n\nTu plan Gratis incluye cada mes ${PLANS.free.limits.monthly.story} guiones, ${PLANS.free.limits.monthly.image} imágenes con IA y ${PLANS.free.limits.monthly.pdf} descargas PDF, sin tarjeta.\n\nSi no creaste esta cuenta, ignora este mensaje.`);
  } catch (e) {
    console.error("[verification] no se pudo enviar el correo:", (e as Error).message);
    return false;
  }
  return true;
}

/** Confirma un enlace. Devuelve el id de usuario o null si no es válido o venció. */
export async function confirmVerification(token: string): Promise<string | null> {
  try {
    const [row] = await db.update(emailVerifications)
      .set({ verifiedAt: new Date(), tokenHash: null, tokenExpiresAt: null })
      .where(and(eq(emailVerifications.tokenHash, sha256(token)), gt(emailVerifications.tokenExpiresAt, new Date())))
      .returning({ userId: emailVerifications.userId });
    return row?.userId ?? null;
  } catch (e) {
    if (missingTable(e)) return null;
    throw e;
  }
}

/** Middleware: las funciones que consumen IA o descargas exigen correo confirmado. */
export function requireVerifiedEmail(req: Request, res: Response, next: NextFunction) {
  if (!req.user) return void res.status(401).json({ message: "Inicia sesión" });
  isEmailVerified(req.user).then((ok) => {
    if (ok) return next();
    res.status(403).json({ code: "email_unverified", message: "Confirma tu correo para usar la IA y las descargas. Revisa tu bandeja (y la carpeta de spam) o pide un enlace nuevo desde tu cuenta." });
  }, next);
}

// ---------- creación masiva de cuentas ----------

/** Dominios de correo desechable más comunes (lista corta; ampliable con DISPOSABLE_EMAIL_DOMAINS). */
const DISPOSABLE = new Set([
  "mailinator.com", "guerrillamail.com", "guerrillamail.net", "sharklasers.com", "10minutemail.com", "10minutemail.net",
  "tempmail.com", "temp-mail.org", "temp-mail.io", "yopmail.com", "yopmail.net", "trashmail.com", "getnada.com",
  "dispostable.com", "maildrop.cc", "throwawaymail.com", "fakeinbox.com", "mintemail.com", "mohmal.com", "emailondeck.com",
  "tempail.com", "tempr.email", "moakt.com", "burnermail.io", "mailnesia.com", "spamgourmet.com", "33mail.com", "inboxkitten.com",
  ...(process.env.DISPOSABLE_EMAIL_DOMAINS ?? "").split(",").map((d) => d.trim().toLowerCase()).filter(Boolean),
]);

export function isDisposableEmail(email: string): boolean {
  const domain = email.split("@")[1]?.toLowerCase() ?? "";
  return [...DISPOSABLE].some((d) => domain === d || domain.endsWith("." + d));
}

const signupLimit = () => Math.max(1, Number(process.env.SIGNUP_LIMIT_PER_IP_PER_DAY ?? 3));

/** IP con sal y hash: sirve para contar registros sin guardar la dirección real. */
const ipHash = (ip: string) => sha256(`${env.sessionSecret}:signup:${ip}`).slice(0, 64);

/** Registra el intento y responde si la IP superó el máximo diario de cuentas nuevas. */
export async function signupAllowed(ip: string | undefined): Promise<boolean> {
  if (!ip || process.env.NODE_ENV === "test" && !process.env.SIGNUP_LIMIT_PER_IP_PER_DAY) return true;
  const h = ipHash(ip);
  try {
    const [r] = await db.select({ n: sql<number>`count(*)::int` }).from(signupAttempts)
      .where(and(eq(signupAttempts.ipHash, h), gt(signupAttempts.createdAt, new Date(Date.now() - 24 * 3600 * 1000))));
    if ((r?.n ?? 0) >= signupLimit()) return false;
    await db.insert(signupAttempts).values({ ipHash: h });
    // Limpieza oportunista: no se conserva nada de más de 7 días.
    if (Math.random() < 0.02) await db.execute(sql`DELETE FROM signup_attempts WHERE created_at < now() - interval '7 days'`);
    return true;
  } catch (e) {
    if (missingTable(e)) return true;
    throw e;
  }
}
