/** Convierte el libro por capítulos (v2) en clips de video: una toma por viñeta, y una por portada o página completa. */
import { composePage, type BookPage, type ComposeOptions } from "./book";
import type { VideoClip } from "./video";

/** Texto que se narra en cada página/viñeta (vacío = sin voz). */
export interface NarrationTarget { pageId: string; panelId?: string; text: string; voice?: string; voiceText?: string }

export function narrationTargets(sequence: BookPage[]): NarrationTarget[] {
  const out: NarrationTarget[] = [];
  for (const page of sequence) {
    if (page.kind === "panels") {
      for (const p of page.panels) if (p.image && p.text.trim()) out.push({ pageId: page.id, panelId: p.id, text: p.text.trim(), voice: p.voice, voiceText: p.voiceText });
    } else if (page.kind === "image") {
      const text = (page.cover === "front" ? page.title || "" : page.lettering.filter((t) => t.trim()).join(" ")).trim();
      if (text) out.push({ pageId: page.id, text, voice: page.voice, voiceText: page.voiceText });
    }
  }
  return out;
}

/** Una narración sirve si se generó con el texto actual. */
export const narrationFresh = (t: Pick<NarrationTarget, "text" | "voice" | "voiceText">) => !!t.voice && t.voiceText === t.text;

export async function bookClips(sequence: BookPage[], opts: ComposeOptions & { narration: boolean }): Promise<VideoClip[]> {
  const clips: VideoClip[] = [];
  const audio = (voice?: string, voiceText?: string, text?: string) =>
    opts.narration && voice && voiceText === text ? opts.resolve(voice) : undefined;
  for (const page of sequence) {
    if (page.kind === "panels") {
      for (const p of page.panels) {
        if (!p.image) continue;
        clips.push({
          visual: opts.resolve(p.image),
          texts: p.text.trim() ? [{ text: p.text, kind: p.kind, size: p.size, x: p.x, y: p.y }] : [],
          audio: audio(p.voice, p.voiceText, p.text.trim()),
          minDuration: 3.5,
        });
      }
    } else {
      // Portada, contraportada, página completa (v1) y portadillas: se usa la página ya compuesta, con su rotulación.
      const canvas = await composePage(page, opts);
      const text = page.kind === "image" ? (page.cover === "front" ? page.title || "" : page.lettering.filter((t) => t.trim()).join(" ")).trim() : "";
      clips.push({
        visual: canvas,
        audio: page.kind === "image" ? audio(page.voice, page.voiceText, text) : undefined,
        minDuration: page.kind === "text" ? 2.5 : page.kind === "image" && page.cover ? 3.5 : 6,
      });
    }
  }
  return clips;
}
