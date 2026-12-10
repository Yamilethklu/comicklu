import { api, AI_TIMEOUT } from "./api";
import { MAX_SCENE_PANELS, newPanel, uid, type BookV2, type Chapter, type PanelCount, type PanelPage } from "./book";

export interface BookPlan { title: string; characters: string; pages: string[]; lettering: string[][]; scenes?: string[][] }

/**
 * Guion de un capítulo con viñetas independientes (mismo endpoint y mismo troceado que la web):
 * cada petición cabe en la respuesta del modelo y consume 1 guion del cupo mensual.
 */
export async function planChapter(idea: string, pageCount: number, panelCount: PanelCount, language: string, onProgress?: (m: string) => void): Promise<BookPlan> {
  const chunk = Math.max(1, Math.floor(MAX_SCENE_PANELS / panelCount));
  const out: BookPlan = { title: "", characters: "", pages: [], lettering: [], scenes: [] };
  for (let start = 0; start < pageCount; start += chunk) {
    const n = Math.min(chunk, pageCount - start);
    const context = out.pages.length ? `\nAlready written pages (continue from here, do not repeat): ${out.pages.join(" ").slice(-600)}` : "";
    const part = pageCount > chunk ? `\nWrite pages ${start + 1} to ${start + n} of ${pageCount}.` : "";
    onProgress?.(`Escribiendo guion (páginas ${start + 1}–${start + n} de ${pageCount})…`);
    const r = await api<BookPlan>("POST", "/api/ai/book-plan", { idea: (idea + part + context).slice(0, 1800), language, pageCount: n, panelCount, scenes: true }, { timeoutMs: AI_TIMEOUT });
    out.title ||= r.title; out.characters ||= r.characters;
    out.pages.push(...r.pages); out.lettering.push(...r.lettering); out.scenes!.push(...(r.scenes ?? []));
  }
  return out;
}

export function chapterFromPlan(plan: BookPlan, n: number, idea: string, panelCount: PanelCount, inheritedCharacters: string): Chapter {
  const pages: PanelPage[] = plan.pages.map((summary, i) => ({
    kind: "panels", id: uid(),
    panels: Array.from({ length: panelCount }, (_, j) => newPanel(plan.scenes?.[i]?.[j] || summary, plan.lettering[i]?.[j] || "")),
  }));
  return {
    id: uid(), title: `Capítulo ${n}`, idea, count: plan.pages.length,
    summary: plan.pages.join(" ").slice(0, 600),
    // La hoja de personajes del primer capítulo se conserva: así el aspecto no cambia entre capítulos.
    characters: inheritedCharacters || plan.characters,
    pages,
  };
}

export function newBook(chapter: Chapter, panelCount: PanelCount): BookV2 {
  return { version: 2, chapters: [chapter], format: "a4", panelCount };
}
