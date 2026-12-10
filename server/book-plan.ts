/**
 * Normalización del guion que devuelve la IA para libros y capítulos.
 *
 * Los modelos de texto suelen equivocarse en los conteos (una viñeta de más o de menos) o devolver
 * objetos donde se pidió texto. Antes, cualquier desajuste invalidaba el guion completo (502 y reintento).
 * Ahora se corrige lo corregible (rellenar o recortar textos y escenas) y solo se rechaza si faltan páginas.
 */

export interface BookPlan {
  title: string;
  characters: string;
  pages: string[];
  lettering: string[][];
  /** Escena visual de cada viñeta, en inglés (solo si se pidió `scenes`). */
  scenes?: string[][];
}

/** Máximo de viñetas por petición con escenas individuales: cabe en la salida del modelo de texto. */
export const MAX_SCENE_PANELS = 24;

const clip = (s: string, max: number) => (s.length <= max ? s : s.slice(0, max - 1).trimEnd() + "…");

/** Convierte lo que venga (texto, número, objeto, lista) en texto plano. */
export function asText(v: unknown): string {
  if (typeof v === "string") return v.trim();
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (Array.isArray(v)) return v.map(asText).filter(Boolean).join(" ");
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    for (const k of ["text", "description", "scene", "visual", "content", "dialogue", "caption"]) {
      if (k in o) return asText(o[k]);
    }
    return Object.values(o).map(asText).filter(Boolean).join(" ");
  }
  return "";
}

/** Ajusta una lista a `n` elementos: recorta o rellena con `fill(i)`. */
function fit<T>(list: T[], n: number, fill: (i: number) => T): T[] {
  return Array.from({ length: n }, (_, i) => (i < list.length ? list[i] : fill(i)));
}

/** Intenta separar la descripción de una página en viñetas ("Panel 1: …", "Viñeta 2 - …", "1) …"). */
export function splitPanels(page: string, n: number): string[] {
  const parts = page.split(/\s*(?:\b(?:panel|viñeta|vineta|cuadro)\s*\d+\s*[:.\-–)]|(?:^|\s)\d+\s*[).:-])\s*/i)
    .map((s) => s.trim()).filter((s) => s.length >= 8);
  if (parts.length >= n) return parts.slice(0, n);
  const sentences = page.split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean);
  if (sentences.length >= n) {
    const per = Math.ceil(sentences.length / n);
    return Array.from({ length: n }, (_, i) => sentences.slice(i * per, (i + 1) * per).join(" ")).map((s, i) => s || sentences[Math.min(i, sentences.length - 1)]);
  }
  return Array.from({ length: n }, (_, i) => `${page} (moment ${i + 1} of ${n})`);
}

export function normalizeBookPlan(raw: unknown, pageCount: number, panelCount: number, wantScenes: boolean): BookPlan {
  if (!raw || typeof raw !== "object") throw new Error("el guion no es un objeto");
  const o = raw as Record<string, unknown>;
  const pagesIn = Array.isArray(o.pages) ? o.pages.map(asText).filter((p) => p.length >= 10) : [];
  if (pagesIn.length < pageCount) throw new Error(`faltan páginas (${pagesIn.length} de ${pageCount})`);
  const pages = pagesIn.slice(0, pageCount).map((p) => clip(p, 1200));

  const letteringIn = Array.isArray(o.lettering) ? o.lettering : [];
  const lettering = fit(letteringIn, pageCount, () => [] as unknown[]).map((row) =>
    fit(Array.isArray(row) ? row.map(asText) : [asText(row)], panelCount, () => "").map((t) => clip(t, 140)));

  const plan: BookPlan = {
    title: clip(asText(o.title) || "Mi historieta", 120),
    characters: clip(asText(o.characters) || "Main characters as described in the story", 600),
    pages,
    lettering,
  };
  if (wantScenes) {
    const scenesIn = Array.isArray(o.scenes) ? o.scenes : [];
    plan.scenes = pages.map((page, i) => {
      const row = Array.isArray(scenesIn[i]) ? (scenesIn[i] as unknown[]).map(asText).filter((s) => s.length >= 8) : [];
      const fallback = splitPanels(page, panelCount);
      return fit(row, panelCount, (j) => fallback[j]).map((s) => clip(s, 300));
    });
  }
  return plan;
}

export function bookPlanSystemPrompt(pageCount: number, panelCount: number, language: string, wantScenes: boolean): string {
  const shape = wantScenes
    ? '{"title":"Book title","characters":"Visual character descriptions","pages":["Short page summary"],"scenes":[["Panel 1 visual scene in English","Panel 2 visual scene"]],"lettering":[["Panel 1 dialogue","Panel 2 dialogue"]]}'
    : '{"title":"Book title","characters":"Visual character descriptions","pages":["Page 1 visual scenes"],"lettering":[["Panel 1 dialogue","Panel 2 dialogue"]]}';
  return `You are a comic writer. Output ONLY a JSON object with exactly these keys: ${shape}. ` +
    `The pages value MUST be an array of exactly ${pageCount} strings, not objects. ` +
    (wantScenes
      ? `Keep each page summary under 250 characters. The scenes array MUST have exactly ${pageCount} arrays, each with exactly ${panelCount} strings: one self-contained visual description per panel, in English, under 240 characters, naming the characters, their action and facial expression, the camera shot (close-up, medium, wide, over-the-shoulder, low angle…), the setting and the lighting or mood. Every panel must show a different moment, pose or camera angle; vary shots across the page and build toward a small cliffhanger on the last panel. `
      : `Each string describes ${panelCount} sequential panels visually, without written dialogue. Keep each page under 650 characters. `) +
    `"characters" is a detailed visual character sheet (max 550 characters): for each recurring character give species or body type, colors, clothing, accessories and distinctive features that must never change (for example a palm-tree character keeps its full crown of green fronds and coconuts attached to its head). ` +
    `The lettering array MUST have exactly ${pageCount} arrays, each containing exactly ${panelCount} short dialogue or narration strings (max 140 characters each, empty if silent). ` +
    `Write title, characters, pages and lettering in ${language}. Maintain continuity with any prior chapter context. Illustrate only the current chapter events; do not repeat previous chapters. Finish the current chapter, not necessarily the whole story. No markdown.`;
}
