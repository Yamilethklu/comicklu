import { api } from "./api";

/**
 * Autorización de descargas PDF incluidas en el plan (Gratis 2, Pro 8, Premium 15 al mes).
 * Cada intento usa una clave idempotente guardada hasta que el PDF se descarga: si la generación
 * en el navegador falla y la persona reintenta, el servidor no descuenta otra descarga.
 */
export interface PdfAuthorization { ok: true; reason: "admin" | "purchased" | "reused" | "quota"; used: number; limit: number }

const storageKey = (scope: string) => `comicklu.pdf-key.${scope}`;

function newKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(18));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function pendingKey(scope: string): string {
  try {
    const existing = sessionStorage.getItem(storageKey(scope));
    if (existing) return existing;
    const key = newKey();
    sessionStorage.setItem(storageKey(scope), key);
    return key;
  } catch {
    return newKey();
  }
}

/** Ejecuta `build` solo si el servidor autoriza la descarga; libera la clave cuando termina bien. */
export async function withPdfQuota<T>(source: "studio" | "generator", scope: string, build: () => Promise<T>, comicId?: number): Promise<{ result: T; auth: PdfAuthorization }> {
  const key = pendingKey(`${source}.${scope}`);
  const auth = await api<PdfAuthorization>("POST", "/api/billing/pdf/reserve", { key, source, ...(comicId ? { comicId } : {}) });
  const result = await build();
  try { sessionStorage.removeItem(storageKey(`${source}.${scope}`)); } catch { /* sin almacenamiento */ }
  return { result, auth };
}

export function describePdfAuth(a: PdfAuthorization): string {
  if (a.reason === "admin") return "Descarga PDF lista.";
  if (a.reason === "purchased") return "Descarga PDF comprada: no consume tu cupo.";
  return `Descarga PDF lista. Este mes: ${a.used} de ${a.limit}.`;
}

/** Igual que `withPdfQuota`, para videos animados (Pro 5, Premium 40 al mes). */
export async function withVideoQuota<T>(source: "studio" | "generator", scope: string, build: () => Promise<T>, comicId?: number): Promise<{ result: T; auth: PdfAuthorization }> {
  const k = `video.${source}.${scope}`;
  const key = pendingKey(k).slice(0, 62);
  const auth = await api<PdfAuthorization>("POST", "/api/video/reserve", { key, source, ...(comicId ? { comicId } : {}) });
  const result = await build();
  try { sessionStorage.removeItem(storageKey(k)); } catch { /* sin almacenamiento */ }
  return { result, auth };
}

export function describeVideoAuth(a: PdfAuthorization): string {
  if (a.reason === "admin") return "Video listo.";
  return `Video listo. Este mes: ${a.used} de ${a.limit}.`;
}
