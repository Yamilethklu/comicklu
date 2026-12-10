/**
 * Formato de libro por capítulos v2, idéntico al de la web (client/src/lib/book.ts).
 * La app lee y escribe el mismo JSON en `comics.story`, así que un proyecto se puede abrir y
 * seguir editando indistintamente en la web o en el iPhone/iPad.
 */
export type PanelCount = 4 | 6 | 8;
export type TextKind = "speech" | "caption";

export interface Panel {
  id: string; scene: string; image?: string; previous?: string[];
  text: string; kind: TextKind; size: "s" | "m" | "l"; x: number; y: number;
  voice?: string; voiceText?: string;
}
export interface PanelPage { kind: "panels"; id: string; panels: Panel[] }
export interface ImagePage {
  kind: "image"; id: string; url: string; prompt?: string; cover?: "front" | "back"; title?: string;
  lettering: string[]; x: number[]; y: number[]; voice?: string; voiceText?: string;
}
export interface TextPage { kind: "text"; id: string; role: "chapter" | "end"; title: string; subtitle?: string }
export type BookPage = PanelPage | ImagePage | TextPage;
export interface Chapter { id: string; title: string; idea: string; count: number; summary: string; characters?: string; pages: BookPage[] }
export interface BookV2 { version: 2; chapters: Chapter[]; format: "a4" | "letter" | "comic"; panelCount: PanelCount; [k: string]: unknown }

export const uid = () => {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  return (c?.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`).slice(0, 36);
};

export function newPanel(scene = "", text = ""): Panel {
  return { id: uid(), scene, text, kind: "speech", size: "m", x: 8, y: 6 };
}

/** Devuelve el libro si `story` contiene un proyecto por capítulos (v1 o v2); si no, null (historieta clásica). */
export function parseBook(story: string | null | undefined): BookV2 | null {
  if (!story || story[0] !== "{") return null;
  try {
    const data = JSON.parse(story) as Partial<BookV2> & { version?: number; chapters?: any[] };
    if (!Array.isArray(data.chapters) || !data.chapters.length) return null;
    const panelCount = ([4, 6, 8].includes(Number(data.panelCount)) ? Number(data.panelCount) : 6) as PanelCount;
    const format = data.format === "letter" || data.format === "comic" ? data.format : "a4";
    if (data.version === 2) return { ...data, version: 2, chapters: data.chapters as Chapter[], format, panelCount };
    if (data.version === 1) {
      // Proyectos antiguos: cada página era una imagen completa. Nunca se descartan.
      const chapters = data.chapters.map((c: any, i: number): Chapter => ({
        id: uid(), title: c.title || `Capítulo ${i + 1}`, idea: c.idea || "", count: c.count || 2, summary: c.summary || "",
        pages: (c.pages || []).map((url: string): ImagePage => {
          const at = url.indexOf("/media/");
          const u = at > 0 ? url.slice(at) : url;
          return { kind: "image", id: uid(), url: u, lettering: c.lettering?.[url] || [], y: c.positions?.[url] || [], x: c.horizontal?.[url] || [] };
        }),
      }));
      return { version: 2, chapters, format, panelCount };
    }
  } catch { /* no es JSON de libro */ }
  return null;
}

export const serializeBook = (b: BookV2) => JSON.stringify(b);

/** Toma de lectura/exportación: una imagen con su texto (diálogo o narración) separado de la ilustración. */
export interface Shot {
  key: string;
  chapter: string;
  image: string | null;
  /** Narración (cartela). */
  caption: string;
  /** Diálogo (globo). */
  dialogue: string;
  voice?: string | null;
  /** Portadilla de capítulo o «Fin» (sin imagen). */
  title?: string;
}

export function bookShots(book: BookV2): Shot[] {
  const out: Shot[] = [];
  for (const ch of book.chapters) {
    for (const pg of ch.pages) {
      if (pg.kind === "panels") {
        for (const p of pg.panels) {
          out.push({
            key: p.id, chapter: ch.title, image: p.image ?? null,
            caption: p.kind === "caption" ? p.text : "", dialogue: p.kind === "speech" ? p.text : "",
            voice: p.voice && p.voiceText === p.text ? p.voice : null,
          });
        }
      } else if (pg.kind === "image") {
        out.push({ key: pg.id, chapter: ch.title, image: pg.url, caption: pg.title ?? "", dialogue: pg.lettering.filter(Boolean).join("\n"), voice: pg.voice ?? null });
      } else {
        out.push({ key: pg.id, chapter: ch.title, image: null, caption: pg.subtitle ?? "", dialogue: "", title: pg.title });
      }
    }
  }
  return out;
}

/** Resumen de capítulos previos para mantener la continuidad al escribir el siguiente. */
export function continuityContext(book: BookV2): string {
  const done = book.chapters.filter((c) => c.summary || c.idea).map((c, i) => `Cap. ${i + 1} «${c.title}»: ${(c.summary || c.idea).slice(0, 220)}`);
  return done.length ? `\nPrevious chapters (keep continuity, do not repeat): ${done.join(" | ").slice(-700)}` : "";
}

/** Hoja de personajes vigente: la del último capítulo que la tenga (se hereda para mantener la apariencia). */
export function currentCharacters(book: BookV2): string {
  for (let i = book.chapters.length - 1; i >= 0; i--) if (book.chapters[i].characters) return book.chapters[i].characters!;
  return "";
}

export const MAX_SCENE_PANELS = 24;
