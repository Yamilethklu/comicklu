import sharp from "sharp";

/**
 * Preparación de entradas para Cloudflare Workers AI.
 *
 * Causa del HTTP 400 en generación con referencia (FLUX.2 [klein] 4B):
 * la documentación de Cloudflare exige que "All input images must be smaller than 512x512"
 * (changelog 2026-01-15, flux-2-klein-4b). El servidor enviaba la referencia original
 * (hasta 3 MB y cualquier resolución). Aquí se reduce SIEMPRE antes de enviarla.
 *
 * FLUX.1 [schnell] admite un prompt de 1 a 2048 caracteres; un prompt mayor también da 400.
 */

/** Lado máximo de la referencia enviada al modelo (estrictamente menor que 512). */
export const REFERENCE_MAX_SIDE = 504;
/** Límite documentado de prompt en flux-1-schnell; se aplica también a klein por seguridad. */
export const PROMPT_MAX_CHARS = 2048;
/** Rango documentado de width/height para flux-2-klein-4b. */
const DIM_MIN = 256;
const DIM_MAX = 1920;

export interface PreparedReference { buf: Buffer; mime: "image/png"; ext: "png"; width: number; height: number }

/** Reescala dentro de 504×504 conservando proporción y transparencia (PNG), sin metadatos EXIF. */
export async function prepareReferenceImage(bytes: Buffer): Promise<PreparedReference> {
  const { data, info } = await sharp(bytes, { failOn: "error" })
    .rotate() // respeta la orientación EXIF antes de descartarla
    .resize(REFERENCE_MAX_SIDE, REFERENCE_MAX_SIDE, { fit: "inside", withoutEnlargement: true })
    .png({ compressionLevel: 9 })
    .toBuffer({ resolveWithObject: true });
  if (info.width >= 512 || info.height >= 512) throw new Error("referencia demasiado grande tras reescalar");
  return { buf: data, mime: "image/png", ext: "png", width: info.width, height: info.height };
}

/** Ajusta una dimensión al rango del modelo y a múltiplos de 16. */
export function modelDimension(n: number): number {
  const clamped = Math.min(DIM_MAX, Math.max(DIM_MIN, Math.round(n)));
  return Math.max(DIM_MIN, Math.floor(clamped / 16) * 16);
}

/** Recorta un prompt al máximo admitido sin partir palabras. */
export function clampPrompt(prompt: string, max = PROMPT_MAX_CHARS): string {
  const clean = prompt.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const space = cut.lastIndexOf(" ");
  return (space > max * 0.8 ? cut.slice(0, space) : cut).trim();
}

/**
 * Prompt para referencia: la escena va PRIMERO (define acción, cámara y fondo) y el bloqueo de identidad
 * es breve, para que la suma quepa en el límite sin perder la escena.
 */
export function referencePrompt(scene: string, identity?: string): string {
  const lock =
    "Image 0 is the character reference: use it ONLY for identity (silhouette, attached appendages, " +
    "foliage, accessories, proportions, colors, textures). Never copy its pose, framing or background. " +
    "Keep every attached part (e.g. a palm crown of green fronds and coconuts on the head) visible and attached. " +
    "Draw a NEW scene; never crop or reproduce the reference.";
  const id = identity ? ` Character sheet: ${identity}` : "";
  const fixed = ` ${lock}${id}`;
  return clampPrompt(`Scene: ${clampPrompt(scene, Math.max(400, PROMPT_MAX_CHARS - fixed.length - 8))}${fixed}`);
}

/**
 * Detalle del proveedor apto para logs: código y mensaje de Cloudflare, sin cabeceras, tokens ni URLs firmadas.
 */
export function sanitizeProviderError(raw: string): string {
  let detail = raw;
  try {
    const j = JSON.parse(raw) as { errors?: Array<{ code?: number; message?: string }> };
    if (Array.isArray(j.errors) && j.errors.length) {
      detail = j.errors.map((e) => `${e.code ?? "?"}: ${e.message ?? ""}`).join("; ");
    }
  } catch { /* texto plano */ }
  return detail
    .replace(/https?:\/\/\S+/g, "[url]")
    .replace(/Bearer\s+\S+/gi, "Bearer [redactado]")
    .replace(/[A-Za-z0-9_-]{32,}/g, "[redactado]")
    .replace(/\s+/g, " ")
    .slice(0, 300);
}

/**
 * Traduce el error técnico de un proveedor de imágenes a un mensaje útil para la persona.
 * Recibe el texto ya sanitizado (sin tokens ni URLs firmadas) y nunca expone detalles internos.
 */
export function explainImageError(raw: string): string {
  const m = raw || "";
  if (/HTTP 429|4006|daily free allocation|neuron|rate limit|too many requests|capacity/i.test(m)) {
    return "Se agotó por hoy la cuota gratuita de imágenes del proveedor de IA (Cloudflare). Se renueva cada día a las 00:00 UTC (6:00 p. m. en México). No se descontó de tu plan.";
  }
  if (/nsfw|flagged|safety|moderat|content.?filter|not allowed|3030/i.test(m)) {
    return "El filtro de contenido del proveedor rechazó la imagen. Prueba con otra referencia o cambia la descripción (por ejemplo, sin bebidas alcohólicas visibles). No se descontó de tu plan.";
  }
  if (/timeout|timed out|aborted|TimeoutError|HTTP 50[234]/i.test(m)) {
    return "El proveedor de IA tardó demasiado o no respondió. Intenta de nuevo en un momento. No se descontó de tu plan.";
  }
  if (/Supabase Storage|consultar la imagen de referencia|Referencia no admitida|supera 3 MB|referencia inválida/i.test(m)) {
    return "No se pudo leer la imagen de referencia. Vuelve a subirla (PNG, JPG o WEBP de menos de 3 MB). No se descontó de tu plan.";
  }
  const code = /HTTP (\d{3})/.exec(m)?.[1];
  const detail = /\(([^)]{3,160})\)/.exec(m)?.[1];
  if (code && detail) return `El proveedor de IA rechazó la petición (código ${code}: ${detail}). No se descontó de tu plan.`;
  return "";
}
