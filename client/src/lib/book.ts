/**
 * Libro por capítulos, formato v2 (Fase 4).
 *
 * Cada viñeta es un recurso independiente (imagen propia + escena + rotulación), así que regenerar una
 * no altera las demás. Las páginas se componen por software (cuadrícula de 2 columnas) para la vista
 * previa y para PNG/JPG/PDF, con el mismo código: lo que se ve es lo que se exporta.
 * Las páginas antiguas (una imagen con todas las viñetas, formato v1) se conservan como `kind: "image"`.
 */

export type PanelCount = 4 | 6 | 8;
export type PrintFormat = "a4" | "letter" | "comic";
export type TextKind = "speech" | "caption";
export type TextSize = "s" | "m" | "l";

export interface Panel {
  id: string;
  /** Escena visual (en inglés) que se envía al modelo de imagen. Editable antes de regenerar. */
  scene: string;
  /** URL del servidor (/media/…); sin `mediaUrl` aplicado. */
  image?: string;
  /** Versiones anteriores, la más reciente al final (máx. 3) para «Restaurar anterior». */
  previous?: string[];
  text: string;
  kind: TextKind;
  size: TextSize;
  /** Posición del texto dentro de la viñeta, 0–100 % del espacio libre. */
  x: number;
  y: number;
  /** Narración generada (URL /media/…) y el texto con el que se generó: si el texto cambia, se vuelve a narrar. */
  voice?: string;
  voiceText?: string;
}

export interface PanelPage { kind: "panels"; id: string; panels: Panel[] }

export interface ImagePage {
  kind: "image";
  id: string;
  url: string;
  /** Prompt con el que se generó, para poder regenerar la página. */
  prompt?: string;
  cover?: "front" | "back";
  /** Título compuesto por software (portada). */
  title?: string;
  lettering: string[];
  x: number[];
  y: number[];
  voice?: string;
  voiceText?: string;
}

/** Página compuesta solo por software (sin IA ni cuota): portadilla de capítulo o «Fin». */
export interface TextPage { kind: "text"; id: string; role: "chapter" | "end"; title: string; subtitle?: string }

export type BookPage = PanelPage | ImagePage | TextPage;

export interface Chapter {
  id: string;
  title: string;
  idea: string;
  count: number;
  summary: string;
  characters?: string;
  pages: BookPage[];
}

export interface BookV2 { version: 2; chapters: Chapter[]; format: PrintFormat; panelCount: PanelCount }

export const uid = () =>
  (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`).slice(0, 36);

export function newPanel(scene = "", text = ""): Panel {
  return { id: uid(), scene, text, kind: "speech", size: "m", x: 8, y: 6 };
}

export function newChapter(n: number): Chapter {
  return { id: uid(), title: `Capítulo ${n}`, idea: "", count: 2, summary: "", pages: [] };
}

/** Máximo de viñetas por petición de guion con escenas individuales (igual que el servidor). */
export const MAX_SCENE_PANELS = 24;

/** Proporción de impresión (la misma de buildBookPdf, a la mitad de resolución). */
export const PAGE_SIZE: Record<PrintFormat, [number, number]> = { a4: [1240, 1754], letter: [1275, 1650], comic: [994, 1528] };

export interface Rect { x: number; y: number; w: number; h: number }

/** Celdas de una página de 2 columnas: margen y separación proporcionales al ancho. */
export function cellRects(panelCount: number, width: number, height: number): Rect[] {
  const margin = Math.round(width * 0.035);
  const gutter = Math.round(width * 0.02);
  const rows = Math.ceil(panelCount / 2);
  const w = (width - margin * 2 - gutter) / 2;
  const h = (height - margin * 2 - gutter * (rows - 1)) / rows;
  return Array.from({ length: panelCount }, (_, i) => ({
    x: margin + (i % 2) * (w + gutter),
    y: margin + Math.floor(i / 2) * (h + gutter),
    w, h,
  }));
}

/** Índice de la viñeta bajo un punto (coordenadas de la página), o -1. */
export function panelAt(panelCount: number, width: number, height: number, px: number, py: number): number {
  return cellRects(panelCount, width, height).findIndex((r) => px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h);
}

// ---------- migración v1 → v2 ----------

interface ChapterV1 {
  title?: string; idea?: string; count?: number; summary?: string; pages?: string[];
  positions?: Record<string, number[]>; horizontal?: Record<string, number[]>; lettering?: Record<string, string[]>;
}

const toServerUrl = (u: string) => {
  const i = u.indexOf("/media/");
  return i > 0 ? u.slice(i) : u;
};

/** Abre un proyecto guardado (v1 o v2). Nunca descarta páginas: las v1 pasan a `kind: "image"`. */
export function parseBook(story: string): BookV2 {
  const data = JSON.parse(story) as { version?: number; chapters?: unknown[]; format?: PrintFormat; panelCount?: number };
  if (!Array.isArray(data.chapters) || !data.chapters.length) throw new Error("Proyecto incompatible.");
  const panelCount = ([4, 6, 8].includes(Number(data.panelCount)) ? Number(data.panelCount) : 6) as PanelCount;
  const format = data.format && data.format in PAGE_SIZE ? data.format : "a4";
  if (data.version === 2) return { version: 2, chapters: data.chapters as Chapter[], format, panelCount };
  if (data.version !== 1) throw new Error("Proyecto incompatible.");
  const chapters = (data.chapters as ChapterV1[]).map((c, i): Chapter => ({
    id: uid(), title: c.title || `Capítulo ${i + 1}`, idea: c.idea || "", count: c.count || 2, summary: c.summary || "",
    pages: (c.pages || []).map((url): ImagePage => ({
      kind: "image", id: uid(), url: toServerUrl(url),
      lettering: c.lettering?.[url] || [], y: c.positions?.[url] || [], x: c.horizontal?.[url] || [],
    })),
  }));
  return { version: 2, chapters, format, panelCount };
}

export function serializeBook(book: BookV2): string {
  return JSON.stringify(book);
}

// ---------- composición (canvas) ----------

const imageCache = new Map<string, Promise<HTMLImageElement>>();

function loadCors(src: string): Promise<HTMLImageElement> {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    // Obligatorio: sin crossOrigin el canvas queda «contaminado» y no se puede exportar.
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("No se pudo cargar una imagen del libro."));
    img.src = src;
  });
}

/** URL de respaldo servida desde el mismo origen (sin redirección al almacenamiento). */
export function streamedMediaUrl(src: string): string | null {
  if (!/\/media\/[\w.-]+$/.test(src.split("?")[0])) return null;
  return src + (src.includes("?") ? "&" : "?") + "stream=1";
}

/** Carga una imagen apta para exportar en canvas; si la redirección falla por CORS, reintenta por el mismo origen. */
export function loadImage(src: string): Promise<HTMLImageElement> {
  let p = imageCache.get(src);
  if (!p) {
    p = loadCors(src).catch((e) => {
      const fallback = streamedMediaUrl(src);
      if (!fallback) throw e;
      return loadCors(fallback);
    }).catch((e) => { imageCache.delete(src); throw e; });
    imageCache.set(src, p);
  }
  return p;
}

function drawCover(ctx: CanvasRenderingContext2D, img: HTMLImageElement, r: Rect) {
  const s = Math.max(r.w / img.naturalWidth, r.h / img.naturalHeight);
  const w = img.naturalWidth * s, h = img.naturalHeight * s;
  ctx.save();
  ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
  ctx.drawImage(img, r.x + (r.w - w) / 2, r.y + (r.h - h) / 2, w, h);
  ctx.restore();
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const rows: string[] = [];
  for (const paragraph of text.split(/\n/)) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const next = line ? `${line} ${word}` : word;
      if (line && ctx.measureText(next).width > maxWidth) { rows.push(line); line = word; } else line = next;
    }
    if (line) rows.push(line);
  }
  return rows;
}

const SIZE_FACTOR: Record<TextSize, number> = { s: 0.042, m: 0.052, l: 0.066 };

/** Globo de diálogo o caja de narración dentro de la celda; reduce la letra si el texto no cabe. */
export function drawText(ctx: CanvasRenderingContext2D, text: string, cell: Rect, opts: { x: number; y: number; size: TextSize; kind: TextKind }) {
  if (!text.trim()) return;
  const pad = Math.max(6, cell.w * 0.025);
  const boxW = cell.w * 0.8;
  let fs = Math.max(11, Math.round(cell.w * SIZE_FACTOR[opts.size]));
  let rows: string[] = [];
  for (; fs >= 10; fs--) {
    ctx.font = `${opts.kind === "caption" ? "italic 600" : "700"} ${fs}px "Comic Neue", "Trebuchet MS", sans-serif`;
    rows = wrap(ctx, text, boxW - pad * 2);
    if (rows.length * fs * 1.2 + pad * 2 <= cell.h * 0.7) break;
  }
  const boxH = rows.length * fs * 1.2 + pad * 2;
  const bx = cell.x + (cell.w - boxW) * (Math.min(100, Math.max(0, opts.x)) / 100);
  const by = cell.y + (cell.h - boxH - (opts.kind === "speech" ? fs : 0)) * (Math.min(100, Math.max(0, opts.y)) / 100);
  ctx.save();
  ctx.lineWidth = Math.max(2, cell.w * 0.005);
  ctx.strokeStyle = "#111";
  ctx.fillStyle = opts.kind === "caption" ? "#fff3a8" : "#ffffff";
  ctx.beginPath();
  if (opts.kind === "caption") ctx.rect(bx, by, boxW, boxH);
  else {
    ctx.roundRect(bx, by, boxW, boxH, Math.min(boxH / 2, fs * 1.4));
    // Cola del globo hacia abajo
    const tx = bx + boxW * 0.3;
    ctx.moveTo(tx, by + boxH - 1);
    ctx.lineTo(tx + fs * 0.4, by + boxH + fs * 0.9);
    ctx.lineTo(tx + fs * 1.1, by + boxH - 1);
  }
  ctx.fill(); ctx.stroke();
  if (opts.kind === "speech") { // tapar la línea entre globo y cola
    ctx.fillRect(bx + boxW * 0.3 + 1, by + boxH - ctx.lineWidth - 1, fs * 1.1 - 2, ctx.lineWidth + 2);
  }
  ctx.fillStyle = "#111";
  ctx.textBaseline = "top";
  rows.forEach((row, k) => ctx.fillText(row, bx + pad, by + pad + k * fs * 1.2, boxW - pad * 2));
  ctx.restore();
}

function drawTitle(ctx: CanvasRenderingContext2D, title: string, w: number, h: number) {
  ctx.save();
  let fs = Math.round(w * 0.095);
  ctx.font = `900 ${fs}px "Bangers", Impact, sans-serif`;
  let rows = wrap(ctx, title.toUpperCase(), w * 0.86);
  while (rows.length > 3 && fs > 30) { fs -= 4; ctx.font = `900 ${fs}px "Bangers", Impact, sans-serif`; rows = wrap(ctx, title.toUpperCase(), w * 0.86); }
  ctx.textAlign = "center"; ctx.textBaseline = "top";
  ctx.lineJoin = "round"; ctx.lineWidth = fs * 0.16; ctx.strokeStyle = "#101f44"; ctx.fillStyle = "#ffe15a";
  rows.forEach((row, k) => {
    const y = h * 0.05 + k * fs * 1.05;
    ctx.strokeText(row, w / 2, y); ctx.fillText(row, w / 2, y);
  });
  ctx.restore();
}

export interface ComposeOptions { format: PrintFormat; panelCount: PanelCount; resolve: (serverUrl: string) => string; highlight?: number }

/** Compone una página completa en un canvas listo para vista previa o exportación. */
export async function composePage(page: BookPage, opts: ComposeOptions, canvas = document.createElement("canvas")): Promise<HTMLCanvasElement> {
  const [W, H] = PAGE_SIZE[opts.format];
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("El navegador no permite componer la página.");
  ctx.fillStyle = "#ffffff"; ctx.fillRect(0, 0, W, H);
  if (page.kind === "text") {
    ctx.fillStyle = page.role === "end" ? "#101f44" : "#ffe15a"; ctx.fillRect(0, 0, W, H);
    ctx.lineWidth = W * 0.012; ctx.strokeStyle = page.role === "end" ? "#ffe15a" : "#101f44";
    ctx.strokeRect(W * 0.05, H * 0.04, W * 0.9, H * 0.92);
    ctx.save();
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillStyle = page.role === "end" ? "#ffe15a" : "#101f44";
    let fs = Math.round(W * (page.role === "end" ? 0.18 : 0.1));
    ctx.font = `900 ${fs}px "Bangers", Impact, sans-serif`;
    let rows = wrap(ctx, page.title.toUpperCase(), W * 0.8);
    while (rows.length > 4 && fs > 30) { fs -= 4; ctx.font = `900 ${fs}px "Bangers", Impact, sans-serif`; rows = wrap(ctx, page.title.toUpperCase(), W * 0.8); }
    const top = H / 2 - (rows.length * fs * 1.1) / 2;
    rows.forEach((r, k) => ctx.fillText(r, W / 2, top + k * fs * 1.1 + fs / 2));
    if (page.subtitle) {
      ctx.font = `600 ${Math.round(W * 0.04)}px "Trebuchet MS", sans-serif`;
      wrap(ctx, page.subtitle, W * 0.75).slice(0, 4).forEach((r, k) => ctx.fillText(r, W / 2, top + rows.length * fs * 1.1 + W * 0.06 + k * W * 0.05));
    }
    ctx.restore();
    return canvas;
  }
  if (page.kind === "image") {
    const img = await loadImage(opts.resolve(page.url));
    drawCover(ctx, img, { x: 0, y: 0, w: W, h: H });
    if (page.title) drawTitle(ctx, page.title, W, H);
    // Rotulación de páginas antiguas: cuadrícula aproximada de 2 columnas sobre la imagen completa.
    const cells = cellRects(opts.panelCount, W, H);
    page.lettering.forEach((t, j) => cells[j] && drawText(ctx, t, cells[j], { x: (page.x[j] ?? 9) * 5, y: page.y[j] ?? 8, size: "m", kind: "speech" }));
    return canvas;
  }
  const cells = cellRects(page.panels.length, W, H);
  const images = await Promise.all(page.panels.map((p) => (p.image ? loadImage(opts.resolve(p.image)).catch(() => null) : Promise.resolve(null))));
  page.panels.forEach((p, i) => {
    const r = cells[i];
    const img = images[i];
    if (img) drawCover(ctx, img, r);
    else {
      ctx.fillStyle = "#f1f1f1"; ctx.fillRect(r.x, r.y, r.w, r.h);
      ctx.fillStyle = "#888"; ctx.font = `600 ${Math.round(r.w * 0.05)}px sans-serif`; ctx.textAlign = "center"; ctx.textBaseline = "middle";
      ctx.fillText(p.image ? "Imagen no disponible" : `Viñeta ${i + 1} sin imagen`, r.x + r.w / 2, r.y + r.h / 2);
      ctx.textAlign = "start";
    }
    drawText(ctx, p.text, r, p);
    ctx.lineWidth = Math.max(4, W * 0.005); ctx.strokeStyle = "#111"; ctx.strokeRect(r.x, r.y, r.w, r.h);
    if (opts.highlight === i) { ctx.lineWidth = Math.max(6, W * 0.008); ctx.strokeStyle = "#f82b78"; ctx.strokeRect(r.x + 4, r.y + 4, r.w - 8, r.h - 8); }
  });
  return canvas;
}

/** Páginas editables del libro (las generadas y guardadas). */
export const allPages = (book: BookV2) => book.chapters.flatMap((c) => c.pages);

/**
 * El libro terminado, en orden de lectura: portada, portadilla por capítulo (si hay más de uno),
 * páginas de historia, contraportada y página «Fin». Las portadillas y el «Fin» se componen por software.
 */
export function bookSequence(book: BookV2, opts: { title: string; endText?: string }): BookPage[] {
  const all = allPages(book);
  const front = all.filter((p) => p.kind === "image" && p.cover === "front");
  const backs = all.filter((p) => p.kind === "image" && p.cover === "back");
  const withChapters = book.chapters.filter((c) => c.pages.some((p) => !(p.kind === "image" && p.cover))).length > 1;
  const body = book.chapters.flatMap((c, i) => {
    const story = c.pages.filter((p) => !(p.kind === "image" && p.cover));
    if (!story.length) return [];
    return withChapters ? [{ kind: "text", id: `chapter-${c.id}`, role: "chapter", title: c.title, subtitle: `Capítulo ${i + 1}` } as TextPage, ...story] : story;
  });
  if (!body.length && !front.length) return [];
  const end: TextPage = { kind: "text", id: "end", role: "end", title: opts.endText || "Fin", subtitle: opts.title };
  return [...front, ...body, end, ...backs];
}

/** Cuenta de viñetas sin imagen (para «Generar faltantes»). */
export const missingPanels = (page: BookPage) => (page.kind === "panels" ? page.panels.filter((p) => !p.image).length : 0);
