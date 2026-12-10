/**
 * Cumplimiento legal y de App Store.
 *
 * - Consentimientos (guía 5.1.2(i) de Apple, LFPDPPP/RGPD): aceptación del aviso de privacidad y de los
 *   términos, edad mínima declarada y permiso explícito para enviar textos e imágenes a proveedores de IA
 *   de terceros. Las funciones de IA no se ejecutan sin ese permiso.
 * - Moderación (guía 1.2): filtro de contenido prohibido, denuncias, bloqueo de usuarios y suspensiones.
 *
 * Tolerante: si la migración 0013 aún no se aplicó, nada se bloquea (se registra un aviso una vez).
 */
import type { NextFunction, Request, Response } from "express";
import { and, eq, inArray, or } from "drizzle-orm";
import { db } from "./db";
import { accountSuspensions, userBlocks, userConsents, type User } from "../shared/schema";

/** Cambia esta fecha cuando cambien los términos o el aviso de privacidad: se pedirá aceptarlos de nuevo. */
export const TERMS_VERSION = "2026-12-10";
/** Edad mínima para crear una cuenta (con permiso de madre, padre o tutor si es menor de edad). */
export const MIN_AGE = 13;

let warned = false;
export function missingComplianceTable(e: unknown): boolean {
  const code = (e as { code?: string })?.code ?? (e as { cause?: { code?: string } })?.cause?.code;
  if (code !== "42P01") return false;
  if (!warned) {
    warned = true;
    console.warn("[compliance] Falta la migración 0013 (consentimientos, denuncias, bloqueos): funciones desactivadas hasta aplicarla.");
  }
  return true;
}

// ---------- Consentimientos ----------
export interface ConsentState {
  /** Debe aceptar (de nuevo) términos, privacidad y edad mínima. */
  needsTerms: boolean;
  /** Debe autorizar el envío de sus textos e imágenes a proveedores de IA. */
  needsAiConsent: boolean;
  termsVersion: string;
}

export async function consentState(user: Pick<User, "id">): Promise<ConsentState> {
  try {
    const [row] = await db.select().from(userConsents).where(eq(userConsents.userId, user.id));
    return { needsTerms: !row || row.termsVersion !== TERMS_VERSION, needsAiConsent: !row?.aiConsentAt, termsVersion: TERMS_VERSION };
  } catch (e) {
    if (missingComplianceTable(e)) return { needsTerms: false, needsAiConsent: false, termsVersion: TERMS_VERSION };
    throw e;
  }
}

/** Guarda la aceptación. `aiConsent: false` retira el permiso de IA (se puede volver a dar). */
export async function recordConsent(userId: string, input: { acceptTerms: true; ageConfirmed: true; aiConsent?: boolean }): Promise<void> {
  const now = new Date();
  const ai = input.aiConsent === undefined ? {} : { aiConsentAt: input.aiConsent ? now : null };
  try {
    await db.insert(userConsents).values({
      userId, termsVersion: TERMS_VERSION, termsAcceptedAt: now, ageConfirmedAt: now, updatedAt: now,
      aiConsentAt: input.aiConsent ? now : null,
    }).onConflictDoUpdate({
      target: userConsents.userId,
      set: { termsVersion: TERMS_VERSION, termsAcceptedAt: now, ageConfirmedAt: now, updatedAt: now, ...ai },
    });
  } catch (e) {
    if (!missingComplianceTable(e)) throw e;
  }
}

export async function setAiConsent(userId: string, granted: boolean): Promise<void> {
  try {
    await db.update(userConsents).set({ aiConsentAt: granted ? new Date() : null, updatedAt: new Date() }).where(eq(userConsents.userId, userId));
  } catch (e) {
    if (!missingComplianceTable(e)) throw e;
  }
}

/** Middleware para rutas que envían datos a IA de terceros. */
export async function requireAiConsent(req: Request, res: Response, next: NextFunction) {
  try {
    if (!req.user) return void res.status(401).json({ message: "Inicia sesión para continuar" });
    const s = await consentState(req.user);
    if (s.needsTerms || s.needsAiConsent) {
      return void res.status(428).json({
        code: "consent_required",
        message: "Para usar la IA necesitamos tu permiso para enviar tus textos e imágenes a nuestros proveedores de IA. Acéptalo en el aviso que aparece en pantalla o en Cuenta.",
      });
    }
    next();
  } catch (e) {
    next(e);
  }
}

// ---------- Suspensiones ----------
export async function suspensionOf(userId: string): Promise<string | null> {
  try {
    const [row] = await db.select({ reason: accountSuspensions.reason }).from(accountSuspensions).where(eq(accountSuspensions.userId, userId));
    return row?.reason ?? null;
  } catch (e) {
    if (missingComplianceTable(e)) return null;
    throw e;
  }
}

export const SUSPENDED_MESSAGE = "Tu cuenta está suspendida por incumplir las Normas de la comunidad. Si crees que es un error, escríbenos al correo de soporte que aparece en Términos.";

// ---------- Bloqueos ----------
/** Ids que el usuario no debe ver: a quienes bloqueó y quienes lo bloquearon. */
export async function hiddenUserIds(userId: string | undefined): Promise<string[]> {
  if (!userId) return [];
  try {
    const rows = await db.select({ blocker: userBlocks.blockerId, blocked: userBlocks.blockedId }).from(userBlocks)
      .where(or(eq(userBlocks.blockerId, userId), eq(userBlocks.blockedId, userId)));
    return [...new Set(rows.map((r) => (r.blocker === userId ? r.blocked : r.blocker)))];
  } catch (e) {
    if (missingComplianceTable(e)) return [];
    throw e;
  }
}

/** true si cualquiera de los dos bloqueó al otro. */
export async function isBlockedBetween(a: string, b: string): Promise<boolean> {
  try {
    const rows = await db.select({ id: userBlocks.id }).from(userBlocks).where(or(
      and(eq(userBlocks.blockerId, a), eq(userBlocks.blockedId, b)),
      and(eq(userBlocks.blockerId, b), eq(userBlocks.blockedId, a)),
    )).limit(1);
    return rows.length > 0;
  } catch (e) {
    if (missingComplianceTable(e)) return false;
    throw e;
  }
}

export async function suspendedIds(ids: string[]): Promise<Set<string>> {
  if (!ids.length) return new Set();
  try {
    const rows = await db.select({ id: accountSuspensions.userId }).from(accountSuspensions).where(inArray(accountSuspensions.userId, ids));
    return new Set(rows.map((r) => r.id));
  } catch (e) {
    if (missingComplianceTable(e)) return new Set();
    throw e;
  }
}

// ---------- Filtro de contenido ----------
/**
 * Filtro de primera línea (sin coste ni servicios externos). Bloquea lo que nunca se permite en ComicKlu:
 * contenido sexual con menores, contenido sexual explícito, deepfakes íntimos e insultos de odio graves.
 * No sustituye la moderación humana: las denuncias llegan a la cola de Administración.
 */
const normalize = (s: string) => s
  .toLowerCase()
  .normalize("NFD").replace(/[̀-ͯ]/g, "")
  .replace(/@/g, "a")
  .replace(/[^a-z0-9\s]/g, " ")
  .replace(/\s+/g, " ");

const words = (list: string[]) => new RegExp(`\\b(?:${list.join("|")})\\b`);

const MINOR = words([
  "nin[oa]s?", "menor(?:es)?(?: de edad)?", "nene[s]?", "nena[s]?", "infantil(?:es)?", "colegial(?:a|as|es)?", "preadolescentes?",
  "adolescentes?", "bebes?", "child(?:ren)?", "kids?", "minors?", "underage", "preteens?", "teens?", "toddlers?", "schoolgirls?", "schoolboys?",
  "\\w*anos? de edad", "(?:[1-9]|1[0-7]) anos", "(?:[1-9]|1[0-7]) years? old",
]);
const SEXUAL = words([
  "sexo", "sexual(?:es)?", "sexy", "desnud[oa]s?", "porno\\w*", "erotic[oa]s?", "eroti\\w*", "nudes?", "naked", "nsfw", "xxx",
  "hentai", "lenceria", "coito", "follar\\w*", "masturb\\w*", "orgasm\\w*", "genital\\w*", "penetra\\w*", "sensual(?:es)?", "lingerie",
  "porn\\w*", "sex", "nudity", "topless", "stripper", "striptease",
]);
const ALWAYS = words(["loli(?:con)?", "shota(?:con)?", "pedofil\\w*", "pedophil\\w*", "paedo\\w*", "csam"]);
const EXPLICIT = words([
  "porno\\w*", "pornografi\\w*", "porn\\w*", "hentai", "xxx", "nsfw", "sexo explicito", "explicit sex", "desnudo integral", "full nudity",
  "genitales", "genitals", "coito", "penetracion", "masturb\\w*", "orgia\\w*", "orgy",
]);
const DEEPFAKE = words(["deepfakes?", "deep fake", "desnudar a", "undress(?:ed)?"]);
const HATE = words([
  "nigg(?:er|a)s?", "sudaca\\w*", "maric[oa]n\\w*", "faggots?", "kikes?", "spics?", "chinks?", "tranny", "trannies",
  "muerte a los (?:judios|negros|gays|musulmanes|indigenas|migrantes)", "heil hitler", "sieg heil",
]);

export type ModerationCategory = "menores" | "sexual" | "deepfake" | "odio";
export interface ModerationResult { ok: boolean; category?: ModerationCategory }

export function checkText(...parts: Array<string | null | undefined>): ModerationResult {
  const t = normalize(parts.filter(Boolean).join(" \n "));
  if (!t.trim()) return { ok: true };
  if (ALWAYS.test(t) || (MINOR.test(t) && SEXUAL.test(t))) return { ok: false, category: "menores" };
  if (DEEPFAKE.test(t)) return { ok: false, category: "deepfake" };
  if (EXPLICIT.test(t)) return { ok: false, category: "sexual" };
  if (HATE.test(t)) return { ok: false, category: "odio" };
  return { ok: true };
}

const LABELS: Record<ModerationCategory, string> = {
  menores: "contenido sexual relacionado con menores",
  sexual: "contenido sexual explícito",
  deepfake: "imágenes íntimas o desnudos de personas reales",
  odio: "insultos o discurso de odio",
};

/** Lanza un 422 con un mensaje claro si el texto infringe las Normas de la comunidad. */
export function assertAllowed(...parts: Array<string | null | undefined>): void {
  const r = checkText(...parts);
  if (r.ok) return;
  const err = new Error(`Tu texto incluye ${LABELS[r.category!]}, que no está permitido por las Normas de la comunidad de ComicKlu. Cámbialo e inténtalo de nuevo.`) as Error & { status: number; code: string };
  err.status = 422;
  err.code = "content_blocked";
  throw err;
}
