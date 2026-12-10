import * as Print from "expo-print";
import * as Sharing from "expo-sharing";
import { Directory, File, Paths } from "expo-file-system";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { api } from "./api";
import { mediaUrl } from "./config";
import type { QuotaAuthorization } from "./types";
import type { Shot } from "./book";

/**
 * Exportación PDF nativa (iOS: WebKit → PDF con expo-print).
 * - El cupo mensual (Gratis 2, Pro 8, Premium 15) lo autoriza el MISMO endpoint que la web
 *   (/api/billing/pdf/reserve). La clave idempotente se conserva hasta que el PDF queda guardado:
 *   si algo falla y se reintenta, no se descuenta otra descarga.
 * - Los textos (diálogo y narración) van como texto real del PDF, separados de la ilustración:
 *   se pueden leer, seleccionar y buscar.
 * - El archivo queda en Documentos/ComicKlu (visible en la app Archivos) y se comparte con la hoja nativa.
 */

const pendingKeys = new Map<string, string>();
function keyFor(scope: string) {
  let k = pendingKeys.get(scope);
  if (!k) {
    const bytes = new Uint8Array(18);
    (globalThis as any).crypto?.getRandomValues?.(bytes);
    if (bytes.every((b) => b === 0)) for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    k = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    pendingKeys.set(scope, k);
  }
  return k;
}

export function pdfDir(): Directory {
  const d = new Directory(Paths.document, "ComicKlu");
  d.create({ intermediates: true, idempotent: true });
  return d;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const para = (s: string) => esc(s).replace(/\n/g, "<br/>");

/** Descarga y reduce cada imagen (máx. 1400 px, JPEG) para incrustarla: el PDF no depende de la red al imprimirse. */
async function embed(src: string | null, tmp: Directory): Promise<string | null> {
  const url = mediaUrl(src);
  if (!url) return null;
  try {
    const name = `img-${Math.random().toString(36).slice(2)}`;
    const f = await File.downloadFileAsync(url, new File(tmp, name), { idempotent: true });
    const ctx = ImageManipulator.manipulate(f.uri);
    ctx.resize({ width: 1400 });
    const out = await (await ctx.renderAsync()).saveAsync({ compress: 0.78, format: SaveFormat.JPEG, base64: true });
    try { f.delete(); } catch { /* temporal */ }
    return out.base64 ? `data:image/jpeg;base64,${out.base64}` : null;
  } catch {
    return null;
  }
}

function html(title: string, synopsis: string, cover: string | null, pages: { shot: Shot; img: string | null }[]) {
  const css = `
    @page { size: A4; margin: 0; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: -apple-system, "Helvetica Neue", Arial, sans-serif; color: #16132b; }
    .page { width: 210mm; height: 297mm; padding: 14mm; page-break-after: always; display: flex; flex-direction: column; background: #fffdf5; border-top: 4mm solid #16132b; border-bottom: 4mm solid #16132b; }
    .page:last-child { page-break-after: auto; }
    .brand { font-weight: 900; letter-spacing: 2px; font-size: 12pt; }
    .chapter { font-size: 10pt; text-transform: uppercase; letter-spacing: 1px; color: #6b6787; margin-bottom: 4mm; }
    h1 { font-size: 30pt; margin: 10mm 0 4mm; }
    .syn { font-size: 12pt; line-height: 1.45; }
    .art { flex: 1; min-height: 0; display: flex; align-items: center; justify-content: center; border: 1.2mm solid #16132b; border-radius: 3mm; overflow: hidden; background: #fff; }
    .art img { max-width: 100%; max-height: 100%; object-fit: contain; }
    .cover { flex: 1; min-height: 0; margin-top: 6mm; border-radius: 3mm; overflow: hidden; display: flex; align-items: center; justify-content: center; }
    .cover img { max-width: 100%; max-height: 100%; object-fit: contain; }
    .cap { margin-top: 5mm; background: #ffd23f; border: 0.8mm solid #16132b; padding: 3mm 4mm; font-size: 12pt; font-style: italic; line-height: 1.4; }
    .dlg { margin-top: 4mm; background: #fff; border: 0.8mm solid #16132b; border-radius: 6mm; padding: 3.5mm 5mm; font-size: 13pt; font-weight: 600; line-height: 1.4; }
    .title { flex: 1; display: flex; flex-direction: column; justify-content: center; align-items: center; text-align: center; }
    .title h2 { font-size: 34pt; margin: 0 0 4mm; }
    .num { text-align: right; font-size: 9pt; color: #6b6787; margin-top: 3mm; }`;
  const coverHtml = `<section class="page"><div class="brand">COMICKLU</div><h1>${esc(title)}</h1>` +
    (synopsis ? `<div class="syn">${para(synopsis)}</div>` : "") +
    (cover ? `<div class="cover"><img src="${cover}"/></div>` : "") + `</section>`;
  const body = pages.map(({ shot, img }, i) => {
    if (shot.title !== undefined) {
      return `<section class="page"><div class="title"><h2>${esc(shot.title)}</h2>${shot.caption ? `<div class="syn">${para(shot.caption)}</div>` : ""}</div></section>`;
    }
    return `<section class="page"><div class="chapter">${esc(shot.chapter)}</div>` +
      `<div class="art">${img ? `<img src="${img}"/>` : `<span style="color:#9a96b5">Viñeta sin imagen</span>`}</div>` +
      (shot.caption ? `<div class="cap">${para(shot.caption)}</div>` : "") +
      (shot.dialogue ? `<div class="dlg">${para(shot.dialogue)}</div>` : "") +
      `<div class="num">${i + 1}</div></section>`;
  }).join("");
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"/><style>${css}</style></head><body>${coverHtml}${body}</body></html>`;
}

export interface PdfResult { file: File; auth: QuotaAuthorization }

export async function exportPdf(opts: {
  comicId: number; source: "studio" | "generator"; title: string; synopsis: string; coverUrl: string | null; shots: Shot[];
  onProgress?: (msg: string) => void;
}): Promise<PdfResult> {
  if (!opts.shots.length) throw new Error("Agrega viñetas antes de exportar.");
  const scope = `${opts.source}.${opts.comicId}`;
  // 1) Autorización del cupo en el servidor (402 con mensaje claro si se agotó).
  const auth = await api<QuotaAuthorization>("POST", "/api/billing/pdf/reserve", { key: keyFor(scope), source: opts.source, comicId: opts.comicId });
  // 2) Imágenes incrustadas.
  const tmp = new Directory(Paths.cache, "pdf-build");
  tmp.create({ intermediates: true, idempotent: true });
  const pages: { shot: Shot; img: string | null }[] = [];
  for (let i = 0; i < opts.shots.length; i++) {
    opts.onProgress?.(`Preparando página ${i + 1} de ${opts.shots.length}…`);
    pages.push({ shot: opts.shots[i], img: await embed(opts.shots[i].image, tmp) });
  }
  const cover = await embed(opts.coverUrl ?? opts.shots.find((s) => s.image)?.image ?? null, tmp);
  opts.onProgress?.("Creando PDF…");
  // 3) PDF A4 (595 × 842 pt).
  const { uri } = await Print.printToFileAsync({ html: html(opts.title, opts.synopsis, cover, pages), width: 595, height: 842, margins: { left: 0, right: 0, top: 0, bottom: 0 } });
  // 4) Se guarda en Documentos/ComicKlu con un nombre legible.
  const safe = (opts.title || "historieta").normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "historieta";
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
  const dest = new File(pdfDir(), `${safe}-${stamp}.pdf`);
  await new File(uri).move(dest);
  try { tmp.delete(); } catch { /* temporal */ }
  pendingKeys.delete(scope);
  return { file: dest, auth };
}

export async function shareFile(uri: string, mimeType: string, title: string) {
  if (!(await Sharing.isAvailableAsync())) throw new Error("Este dispositivo no permite compartir archivos.");
  await Sharing.shareAsync(uri, { mimeType, dialogTitle: title, UTI: mimeType === "application/pdf" ? "com.adobe.pdf" : mimeType === "video/mp4" ? "public.mpeg-4" : undefined });
}

export function describeQuota(a: QuotaAuthorization, what = "Descarga PDF"): string {
  if (a.reason === "admin") return `${what} lista.`;
  if (a.reason === "purchased") return `${what} comprada: no consume tu cupo.`;
  return `${what} lista. Este mes: ${a.used} de ${a.limit}.`;
}

/** PDFs guardados en el dispositivo (los más recientes primero). */
export function savedPdfs(): File[] {
  try {
    return pdfDir().list().filter((x): x is File => x instanceof File && x.name.endsWith(".pdf"))
      .sort((a, b) => (b.modificationTime ?? 0) - (a.modificationTime ?? 0));
  } catch { return []; }
}
