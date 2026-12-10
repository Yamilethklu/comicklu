import { API_URL } from "./config";
import { getToken, loadToken, saveToken } from "./session";

export class ApiError extends Error {
  constructor(public status: number, message: string, public data?: any, public offline = false) { super(message); }
}

type Listener = (message?: string) => void;
const unauthorized = new Set<Listener>();
const consentRequired = new Set<Listener>();
/** El proveedor de sesión se suscribe para volver a «Entrar» con 401 o con cuenta suspendida (403 account_suspended). */
export function onUnauthorized(fn: Listener) { unauthorized.add(fn); return () => { unauthorized.delete(fn); }; }
/** La IA responde 428 consent_required si la persona no ha permitido enviar datos a la IA: se le pregunta. */
export function onConsentRequired(fn: Listener) { consentRequired.add(fn); return () => { consentRequired.delete(fn); }; }

const OFFLINE = "Sin conexión con ComicKlu. Revisa tu internet e inténtalo de nuevo.";
const TIMEOUT = "El servidor tardó demasiado en responder. Inténtalo de nuevo.";

function defaultMessage(status: number): string {
  if (status === 401) return "Tu sesión terminó. Vuelve a iniciar sesión.";
  if (status === 402) return "Llegaste al límite de tu plan este mes.";
  if (status === 403) return "No tienes permiso para hacer esto.";
  if (status === 404) return "No se encontró lo que buscabas.";
  if (status === 413) return "El archivo es demasiado grande (máximo 4 MB).";
  if (status === 429) return "Demasiadas peticiones seguidas. Espera un momento.";
  if (status >= 500) return "El servidor tuvo un problema. Inténtalo de nuevo en unos minutos.";
  return "Algo salió mal. Inténtalo de nuevo.";
}

export function authHeaders(): Record<string, string> {
  const h: Record<string, string> = { "X-Client": "native", Accept: "application/json" };
  const t = getToken();
  if (t) h.Authorization = `Bearer ${t}`;
  return h;
}

/** Procesa la respuesta JSON del servidor: guarda el token nuevo y traduce errores. */
export async function handleJson<T>(status: number, data: any, path: string): Promise<T> {
  if (data && typeof data.token === "string") await saveToken(data.token);
  if (path === "/api/auth/logout" || path === "/api/auth/account") await saveToken(null);
  if (status === 401 && !path.startsWith("/api/auth/login") && !path.startsWith("/api/auth/account")) {
    await saveToken(null);
    unauthorized.forEach((fn) => fn());
  }
  if (status === 403 && data?.code === "account_suspended") {
    await saveToken(null);
    unauthorized.forEach((fn) => fn(data?.message));
  }
  if (status === 428 && data?.code === "consent_required") consentRequired.forEach((fn) => fn(data?.message));
  if (status < 200 || status >= 300) {
    const msg = typeof data?.message === "string" && data.message ? data.message : defaultMessage(status);
    throw new ApiError(status, msg, data);
  }
  return data as T;
}

/**
 * Petición al backend compartido. Siempre HTTPS en producción, token Bearer (nunca cookies:
 * `credentials: "omit"` evita que iOS guarde y reenvíe la cookie web), tiempo límite y mensajes en español.
 */
export async function api<T = any>(method: string, path: string, body?: unknown, opts: { timeoutMs?: number } = {}): Promise<T> {
  await loadToken();
  const headers = authHeaders();
  if (body !== undefined) headers["Content-Type"] = "application/json";
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 30_000);
  let res: Response;
  try {
    res = await fetch(API_URL + path, {
      method, headers, credentials: "omit", signal: ctrl.signal,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (e) {
    const aborted = (e as Error)?.name === "AbortError";
    throw new ApiError(0, aborted ? TIMEOUT : OFFLINE, undefined, !aborted);
  } finally {
    clearTimeout(timer);
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  return handleJson<T>(res.status, data, path);
}

export const errMsg = (e: unknown) => (e instanceof Error && e.message ? e.message : "Algo salió mal. Inténtalo de nuevo.");

/** Tiempo límite para llamadas de IA (texto, imagen, voz), que pueden tardar más de un minuto. */
export const AI_TIMEOUT = 120_000;
