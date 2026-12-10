import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { Sparkles, Loader2, RefreshCw, Undo2, Square, Save, FolderOpen, Download, BookOpen, ChevronLeft, ChevronRight, X, Film } from "lucide-react";
import { api, errMsg } from "@/lib/api";
import { mediaUrl } from "@/lib/native";
import { Page, ErrorNote } from "@/components/Layout";
import { STYLES, type StyleId } from "@shared/plans";
import { withPdfQuota, describePdfAuth, withVideoQuota, describeVideoAuth } from "@/lib/pdfQuota";
import { downloadVideo, renderVideo, videoSupport, type VideoOrientation, type VideoResult } from "@/lib/video";
import { bookClips, narrationFresh, narrationTargets } from "@/lib/bookVideo";
import { ApiError } from "@/lib/api";
import { useMe } from "@/lib/hooks";
import { useQueryClient } from "@tanstack/react-query";
import { isUnlimited } from "@shared/plans";
import {
  allPages, bookSequence, composePage, MAX_SCENE_PANELS, missingPanels, newChapter, newPanel, PAGE_SIZE, panelAt, parseBook, serializeBook, uid,
  type BookPage, type BookV2, type Chapter, type ImagePage, type Panel, type PanelCount, type PanelPage, type PrintFormat, type TextKind, type TextSize,
} from "@/lib/book";

const LIBRARY_MARK = "ComicKlu · Libro por capítulos";
type ArtMode = "panels" | "page";
interface Plan { title: string; characters: string; pages: string[]; lettering: string[][]; scenes?: string[][] }
interface Selection { pageId: string; panel: number }

const resolve = (u: string) => mediaUrl(u);

/** Vista previa fiel: el mismo canvas que se exporta. Un clic selecciona la viñeta. */
function PagePreview({ page, format, panelCount, highlight, onPick }: { page: BookPage; format: PrintFormat; panelCount: PanelCount; highlight?: number; onPick: (i: number) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const key = JSON.stringify(page) + format + panelCount + highlight;
  useEffect(() => {
    let alive = true;
    const t = window.setTimeout(() => {
      if (!ref.current) return;
      composePage(page, { format, panelCount, resolve, highlight }, ref.current)
        .then(() => alive && setFailed(null))
        .catch((e) => alive && setFailed(errMsg(e)));
    }, 80);
    return () => { alive = false; window.clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return (
    <div>
      <canvas ref={ref} className="w-full cursor-pointer border-2 border-ink bg-white" aria-label="Vista previa de la página"
        onClick={(e) => {
          if (page.kind !== "panels") return;
          const rect = e.currentTarget.getBoundingClientRect();
          const [W, H] = PAGE_SIZE[format];
          const i = panelAt(page.panels.length, W, H, ((e.clientX - rect.left) / rect.width) * W, ((e.clientY - rect.top) / rect.height) * H);
          if (i >= 0) onPick(i);
        }} />
      {failed && <p role="alert" className="mt-2 text-sm font-semibold text-pop">{failed}</p>}
    </div>
  );
}

export default function ComicGenerator() {
  const [mode, setMode] = useState<"quick" | "chapters">("quick");
  const [artMode, setArtMode] = useState<ArtMode>("panels");
  const [book, setBookState] = useState<BookV2>({ version: 2, chapters: [{ ...newChapter(1), title: "Libro" }], format: "a4", panelCount: 4 });
  const bookRef = useRef(book);
  const setBook = useCallback((update: (b: BookV2) => BookV2) => {
    bookRef.current = update(bookRef.current);
    setBookState(bookRef.current);
  }, []);
  const [idea, setIdea] = useState("");
  const [pageCount, setPageCount] = useState(2);
  const [cover, setCover] = useState(true);
  const [back, setBack] = useState(false);
  const [bookTitle, setBookTitle] = useState("Mi historieta");
  const [style, setStyle] = useState<StyleId>("_3d");
  const [language, setLanguage] = useState("español");
  const [reference, setReference] = useState("");
  const [uploading, setUploading] = useState(false);
  const [active, setActive] = useState(0);
  const [sel, setSel] = useState<Selection | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [savedId, setSavedId] = useState<number | null>(null);
  const [library, setLibrary] = useState<{ id: number; title: string; synopsis: string }[]>([]);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const stopRef = useRef(false);
  const [reading, setReading] = useState(false);
  const [videoOrientation, setVideoOrientation] = useState<VideoOrientation>("landscape");
  const [narrate, setNarrate] = useState(true);
  const [video, setVideo] = useState<{ url: string; result: VideoResult } | null>(null);
  const videoStop = useRef({ stopped: false });
  const { me } = useMe();
  const qc = useQueryClient();
  const imagesLeft = () => {
    const limit = me?.limits?.monthly.image ?? 0;
    return isUnlimited(limit) ? Infinity : Math.max(0, limit - (me?.usage?.image ?? 0));
  };

  const { format, panelCount } = book;
  const pages = allPages(book);
  const selectedPage = pages.find((p) => p.id === sel?.pageId) ?? pages[0];
  const selectedPanel = selectedPage?.kind === "panels" && sel?.pageId === selectedPage.id ? selectedPage.panels[sel.panel] : undefined;

  // Aviso antes de salir con cambios sin guardar
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  // ---------- edición del modelo ----------
  const mutate = (update: (b: BookV2) => BookV2) => { setBook(update); setDirty(true); };
  const patchChapter = (id: string, patch: Partial<Chapter>) =>
    mutate((b) => ({ ...b, chapters: b.chapters.map((c) => (c.id === id ? { ...c, ...patch } : c)) }));
  const patchPage = (pageId: string, fn: (p: BookPage) => BookPage) =>
    mutate((b) => ({ ...b, chapters: b.chapters.map((c) => ({ ...c, pages: c.pages.map((p) => (p.id === pageId ? fn(p) : p)) })) }));
  const patchPanel = (pageId: string, panelId: string, patch: Partial<Panel>) =>
    patchPage(pageId, (p) => (p.kind === "panels" ? { ...p, panels: p.panels.map((x) => (x.id === panelId ? { ...x, ...patch } : x)) } : p));
  const findPanel = (pageId: string, panelId: string) => {
    const page = allPages(bookRef.current).find((p) => p.id === pageId);
    return page?.kind === "panels" ? page.panels.find((x) => x.id === panelId) : undefined;
  };
  const chapterOf = (pageId: string) => bookRef.current.chapters.find((c) => c.pages.some((p) => p.id === pageId));

  // ---------- llamadas a la IA ----------
  async function plan(chapterIdea: string, count: number): Promise<Plan> {
    if (artMode === "page") {
      return api<Plan>("POST", "/api/ai/book-plan", { idea: chapterIdea.slice(0, 1800), language, pageCount: count, panelCount });
    }
    // Con viñetas independientes el guion se pide por tramos para que quepa en la respuesta del modelo.
    const chunk = Math.max(1, Math.floor(MAX_SCENE_PANELS / panelCount));
    const out: Plan = { title: "", characters: "", pages: [], lettering: [], scenes: [] };
    for (let start = 0; start < count; start += chunk) {
      const n = Math.min(chunk, count - start);
      const context = out.pages.length ? `\nAlready written pages (continue from here, do not repeat): ${out.pages.join(" ").slice(-600)}` : "";
      const part = count > chunk ? `\nWrite pages ${start + 1} to ${start + n} of ${count}.` : "";
      setProgress(`Preparando guion (páginas ${start + 1}–${start + n} de ${count})…`);
      const r = await api<Plan>("POST", "/api/ai/book-plan", { idea: (chapterIdea + part + context).slice(0, 1800), language, pageCount: n, panelCount, scenes: true });
      out.title ||= r.title; out.characters ||= r.characters;
      out.pages.push(...r.pages); out.lettering.push(...r.lettering); out.scenes!.push(...(r.scenes ?? []));
    }
    return out;
  }

  function pagesFromPlan(p: Plan): PanelPage[] {
    return p.pages.map((summary, i) => ({
      kind: "panels", id: uid(),
      panels: Array.from({ length: panelCount }, (_, j) => newPanel(p.scenes?.[i]?.[j] || summary, p.lettering[i]?.[j] || "")),
    }));
  }

  /** Genera (o regenera) UNA viñeta. Solo reemplaza la imagen si la nueva llega bien. */
  async function renderPanel(pageId: string, panelId: string): Promise<boolean> {
    const panel = findPanel(pageId, panelId);
    if (!panel) return false;
    const chapter = chapterOf(pageId);
    try {
      const r = await api<{ url: string }>("POST", "/api/ai/panel", {
        scene: panel.scene, characters: chapter?.characters || "", style, panelCount, referenceUrl: reference || undefined,
      });
      const current = findPanel(pageId, panelId);
      patchPanel(pageId, panelId, { image: r.url, previous: current?.image ? [...(current.previous || []), current.image].slice(-3) : current?.previous });
      return true;
    } catch (e) {
      setError(`Viñeta no generada: ${errMsg(e)}`);
      return false;
    }
  }

  async function renderPanels(targets: { pageId: string; panelId: string }[]) {
    stopRef.current = false;
    let ok = 0;
    for (let k = 0; k < targets.length; k++) {
      if (stopRef.current) { setProgress(`Detenido. ${ok} de ${targets.length} viñetas listas.`); return; }
      setProgress(`Ilustrando viñeta ${k + 1} de ${targets.length}…`);
      if (await renderPanel(targets[k].pageId, targets[k].panelId)) ok++;
    }
    setProgress(ok === targets.length ? `${ok} viñetas listas.` : `${ok} de ${targets.length} viñetas listas. Las que fallaron no se cobraron; puedes regenerarlas.`);
  }

  async function renderImagePage(task: { idea: string; cover?: "front" | "back"; pageNumber: number; totalPages: number }): Promise<ImagePage> {
    const r = await api<{ url: string }>("POST", "/api/ai/page", {
      idea: task.idea.slice(0, 2400), cover: task.cover, style, language, panelCount, pageNumber: task.pageNumber, totalPages: task.totalPages,
      referenceUrl: reference || undefined, cleanArt: true,
    });
    return { kind: "image", id: uid(), url: r.url, prompt: task.idea, cover: task.cover, lettering: [], x: [], y: [] };
  }

  const run = async (fn: () => Promise<void>) => {
    if (busy) return;
    setBusy(true); setError(null);
    try { await fn(); } catch (e) { setError(errMsg(e)); } finally { setBusy(false); void qc.invalidateQueries({ queryKey: ["me"] }); }
  };

  /** Genera un capítulo (o el libro en modo rápido) sin tocar los demás capítulos. */
  const generateChapter = (chapterId: string) => run(async () => {
    const b = bookRef.current;
    const index = b.chapters.findIndex((c) => c.id === chapterId);
    const c = b.chapters[index];
    const quick = mode === "quick";
    const withFront = cover && (quick || index === 0);
    const withBack = back && (quick || index === b.chapters.length - 1);
    const text = quick ? idea : c.idea;
    const count = quick ? pageCount : c.count;
    if (text.trim().length < 10) throw new Error("Describe la historia con al menos una frase.");
    if (c.pages.length && !window.confirm("Este capítulo ya tiene páginas. ¿Reemplazarlas por una versión nueva?")) return;
    const covers = (cover && (quick || index === 0) ? 1 : 0) + (back && (quick || index === b.chapters.length - 1) ? 1 : 0);
    const needed = covers + count * (artMode === "panels" ? panelCount : 1);
    const left = imagesLeft();
    if (needed > left && !window.confirm(
      `Esta historia necesita ${needed} imágenes y te quedan ${left} este mes.` +
      (artMode === "panels" ? ` Con «Página completa» necesitaría ${covers + count}.` : "") +
      " Se ilustrarán las que alcancen (con KluCredits si tienes saldo) y podrás generar las faltantes después. ¿Continuar?")) return;
    const context = b.chapters.slice(0, index).map((x) => `${x.title}: ${x.summary || x.idea}`).join(" ").slice(-900);
    const p = await plan(quick ? text : `${c.title}: ${text}${context ? `\nContinuidad anterior: ${context}` : ""}`, count);
    if (quick) setBookTitle(p.title);
    const summary = p.pages.join(" ").slice(0, 900);

    if (artMode === "panels") {
      const storyPages = pagesFromPlan(p);
      const covers: ImagePage[] = [];
      // Si la portada falla, el libro sigue: las viñetas no dependen de ella y la portada se puede regenerar después.
      if (withFront) {
        setProgress("Ilustrando portada…");
        try { covers.push({ ...(await renderImagePage({ idea: `${quick ? p.title : bookTitle}. ${p.characters}`, cover: "front", pageNumber: 1, totalPages: 1 })), title: quick ? p.title : bookTitle }); }
        catch (e) { setError(`Portada no generada: ${errMsg(e)} Las viñetas continúan.`); }
      }
      const backPages: ImagePage[] = [];
      if (withBack) {
        setProgress("Ilustrando contraportada…");
        try { backPages.push(await renderImagePage({ idea: `Back cover illustration for ${p.title}. ${p.characters}`, cover: "back", pageNumber: 1, totalPages: 1 })); }
        catch (e) { setError(`Contraportada no generada: ${errMsg(e)}`); }
      }
      patchChapter(chapterId, { pages: [...covers, ...storyPages, ...backPages], summary, characters: p.characters });
      setSel({ pageId: storyPages[0].id, panel: 0 }); setPicked(new Set());
      await renderPanels(storyPages.flatMap((pg) => pg.panels.map((x) => ({ pageId: pg.id, panelId: x.id }))));
    } else {
      const tasks = [
        ...(withFront ? [{ idea: `${quick ? p.title : bookTitle}. ${p.characters}`, cover: "front" as const }] : []),
        ...p.pages.map((scene) => ({ idea: `${p.characters}. ${scene}`, cover: undefined })),
        ...(withBack ? [{ idea: `Back cover illustration for ${p.title}. ${p.characters}`, cover: "back" as const }] : []),
      ];
      const done: BookPage[] = [];
      let failed = 0;
      patchChapter(chapterId, { pages: [], summary, characters: p.characters });
      for (let i = 0; i < tasks.length; i++) {
        if (stopRef.current) break;
        setProgress(`Ilustrando página ${i + 1} de ${tasks.length}…`);
        let page: ImagePage;
        try { page = await renderImagePage({ ...tasks[i], pageNumber: i + 1, totalPages: tasks.length }); }
        catch (e) { failed++; setError(`Página ${i + 1} no generada: ${errMsg(e)}`); continue; }
        const storyIndex = i - (withFront ? 1 : 0);
        if (!page.cover) page.lettering = p.lettering[storyIndex] || [];
        if (page.cover === "front") page.title = quick ? p.title : bookTitle;
        done.push(page);
        patchChapter(chapterId, { pages: [...done] });
        if (i === 0) setSel({ pageId: page.id, panel: 0 });
      }
      setProgress(failed ? `${tasks.length - failed} de ${tasks.length} páginas generadas. Las que fallaron no se cobraron.` : "Páginas generadas.");
    }
  });

  const regenerateSelected = () => run(async () => {
    if (!selectedPage || selectedPage.kind !== "panels") return;
    const ids = selectedPage.panels.filter((x) => picked.has(x.id)).map((x) => ({ pageId: selectedPage.id, panelId: x.id }));
    await renderPanels(ids);
  });
  const generateMissing = () => run(async () => {
    const targets = allPages(bookRef.current).flatMap((pg) => (pg.kind === "panels" ? pg.panels.filter((x) => !x.image).map((x) => ({ pageId: pg.id, panelId: x.id })) : []));
    await renderPanels(targets);
  });
  const regenerateImagePage = (pg: ImagePage) => run(async () => {
    if (!pg.prompt) throw new Error("Esta página antigua no guarda su descripción; genera el capítulo de nuevo para cambiarla.");
    setProgress("Regenerando página…");
    const fresh = await renderImagePage({ idea: pg.prompt, cover: pg.cover, pageNumber: 1, totalPages: 1 });
    patchPage(pg.id, (old) => ({ ...(old as ImagePage), url: fresh.url }));
    setProgress("Página regenerada; las demás no cambiaron.");
  });

  // ---------- biblioteca ----------
  const loadLibrary = async () => {
    setSaving(true); setError(null);
    try { setLibrary((await api<{ id: number; title: string; synopsis: string }[]>("GET", "/api/comics")).filter((c) => c.synopsis === LIBRARY_MARK)); }
    catch (e) { setError(errMsg(e)); } finally { setSaving(false); }
  };
  const save = async () => {
    setSaving(true); setError(null);
    try {
      const story = serializeBook(bookRef.current);
      if (story.length > 200_000) throw new Error("El proyecto supera el tamaño máximo de guardado. Divide el libro en dos.");
      const r = await api<{ id: number }>(savedId ? "PUT" : "POST", savedId ? `/api/comics/${savedId}` : "/api/comics", {
        title: bookTitle.trim() || "Mi historieta", synopsis: LIBRARY_MARK, story, style,
        settings: { language, characterReferenceUrl: reference || undefined }, panels: [],
      });
      setSavedId(r.id); setDirty(false); setProgress("Proyecto guardado en tu cuenta.");
    } catch (e) { setError(errMsg(e)); } finally { setSaving(false); }
  };
  const open = async (id: number) => {
    if (dirty && !window.confirm("Tienes cambios sin guardar. ¿Abrir otro libro de todos modos?")) return;
    setSaving(true); setError(null);
    try {
      const c = await api<{ title: string; synopsis: string; story: string; style: StyleId; settings: { language?: string; characterReferenceUrl?: string } }>("GET", `/api/comics/${id}`);
      if (c.synopsis !== LIBRARY_MARK) throw new Error("No es un libro por capítulos.");
      const b = parseBook(c.story);
      setBook(() => b);
      setBookTitle(c.title); setStyle(c.style); setLanguage(c.settings.language || "español"); setReference(c.settings.characterReferenceUrl || "");
      setSavedId(id); setDirty(false); setActive(0); setMode(b.chapters.length > 1 ? "chapters" : mode);
      setArtMode(allPages(b).some((p) => p.kind === "panels") ? "panels" : "page");
      const first = allPages(b)[0]; setSel(first ? { pageId: first.id, panel: 0 } : null);
      setProgress("Proyecto recuperado.");
    } catch (e) { setError(errMsg(e)); } finally { setSaving(false); }
  };

  // ---------- capítulos ----------
  const moveChapter = (i: number, d: number) => mutate((b) => {
    const j = i + d; if (j < 0 || j >= b.chapters.length) return b;
    const next = [...b.chapters]; [next[i], next[j]] = [next[j], next[i]]; setActive(j); return { ...b, chapters: next };
  });
  const removeChapter = (i: number) => {
    if (!window.confirm("¿Eliminar este capítulo del libro?")) return;
    mutate((b) => ({ ...b, chapters: b.chapters.filter((_, j) => j !== i) })); setActive(Math.max(0, i - 1)); setSel(null);
  };

  // ---------- referencia y exportación ----------
  const upload = async (file?: File) => {
    if (!file) return;
    setUploading(true); setError(null);
    try {
      if (file.size > 3 * 1024 * 1024) throw new Error("Máximo 3 MB");
      const form = new FormData(); form.append("file", file);
      setReference((await api<{ url: string }>("POST", "/api/uploads", form)).url); setDirty(true);
    } catch (e) { setError(errMsg(e)); } finally { setUploading(false); }
  };
  const exportBook = () => run(async () => {
    const m = await import("@/lib/pdf");
    const list = bookSequence(bookRef.current, { title: bookTitle });
    if (!list.length) throw new Error("No hay páginas para exportar.");
    if (missing > 0 && !window.confirm(`Faltan ${missing} viñetas por ilustrar. ¿Exportar el libro de todos modos?`)) return;
    const { result: pdf, auth } = await withPdfQuota("generator", `book.${savedId ?? bookTitle}`, async () => {
      const urls: string[] = [];
      for (let i = 0; i < list.length; i++) {
        setProgress(`Componiendo página ${i + 1} de ${list.length}…`);
        urls.push((await composePage(list[i], { format, panelCount, resolve })).toDataURL("image/jpeg", 0.92));
      }
      return m.buildBookPdf(urls, format);
    });
    m.downloadComicPdf(pdf, bookTitle); setProgress(describePdfAuth(auth));
  });
  const exportPage = (kind: "png" | "jpeg" | "pdf") => run(async () => {
    if (!selectedPage) return;
    const canvas = await composePage(selectedPage, { format, panelCount, resolve });
    const blob = kind === "pdf"
      ? (await withPdfQuota("generator", `page.${selectedPage.id}`, () => import("@/lib/pdf").then((m) => m.buildPagePdf(canvas)))).result
      : await new Promise<Blob>((ok, ko) => canvas.toBlob((b) => (b ? ok(b) : ko(new Error("Error de exportación"))), `image/${kind}`, 0.95));
    const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = `comicklu.${kind === "jpeg" ? "jpg" : kind}`; a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  });

  // ---------- video animado con narración ----------
  const videoLimit = me?.limits?.monthly.video ?? 0;
  const voiceLimit = me?.limits?.monthly.voice ?? 0;
  const videoQuotaText = isUnlimited(videoLimit) ? "Ilimitado" : `${me?.usage?.video ?? 0} de ${videoLimit}`;

  /** Genera solo las narraciones que faltan o cuyo texto cambió; las demás se reutilizan sin gastar cupo. */
  async function ensureNarration(): Promise<string | null> {
    const pending = narrationTargets(bookSequence(bookRef.current, { title: bookTitle })).filter((t) => !narrationFresh(t));
    if (!pending.length) return null;
    const left = isUnlimited(voiceLimit) ? Infinity : Math.max(0, voiceLimit - (me?.usage?.voice ?? 0));
    let list = pending;
    if (pending.length > left) {
      if (!window.confirm(`Hacen falta ${pending.length} narraciones y te quedan ${left} voces este mes. ${pending.length - left} tomas irán sin voz. ¿Continuar?`)) throw new Error("Video cancelado. No se descontó nada.");
      list = pending.slice(0, left);
    }
    let made = 0;
    for (let k = 0; k < list.length; k++) {
      if (stopRef.current) break;
      const t = list[k];
      setProgress(`Narrando ${k + 1} de ${list.length}…`);
      try {
        const { url } = await api<{ url: string }>("POST", "/api/ai/voice", { text: t.text.slice(0, 1200), voice: "nova", language });
        if (t.panelId) patchPanel(t.pageId, t.panelId, { voice: url, voiceText: t.text });
        else patchPage(t.pageId, (pg) => (pg.kind === "image" ? { ...pg, voice: url, voiceText: t.text } : pg));
        made++;
      } catch (e) {
        if (e instanceof ApiError && e.status === 402) return `Sin cupo de voces: ${made} narraciones nuevas; el resto va sin voz.`;
        return `Una narración falló (${errMsg(e)}); esas tomas van sin voz. No se descontó.`;
      }
    }
    return null;
  }

  const createVideo = () => {
    // El audio debe nacer en el clic (Safari/iOS); se cierra al terminar la grabación.
    const audioContext = typeof AudioContext !== "undefined" ? new AudioContext() : undefined;
    void audioContext?.resume();
    void run(async () => {
      try {
        const support = videoSupport();
        if (!support.ok) throw new Error(support.reason);
        const hasArt = bookSequence(bookRef.current, { title: bookTitle }).some((p) => (p.kind === "panels" ? p.panels.some((x) => x.image) : p.kind === "image"));
        if (!hasArt) throw new Error("Ilustra al menos una viñeta antes de crear el video.");
        stopRef.current = false;
        const note = narrate && voiceLimit > 0 ? await ensureNarration() : null;
        videoStop.current = { stopped: false };
        const { result, auth } = await withVideoQuota("generator", `book.${savedId ?? bookTitle}`, async () => {
          const clips = await bookClips(bookSequence(bookRef.current, { title: bookTitle }), { format, panelCount, resolve, narration: narrate });
          return renderVideo(clips, {
            orientation: videoOrientation, audioContext, signal: videoStop.current,
            onProgress: (f, label) => setProgress(`${label} ${Math.round(f * 100)}% · mantén esta pestaña visible`),
          });
        }, savedId ?? undefined);
        setVideo((old) => { if (old) URL.revokeObjectURL(old.url); return { url: URL.createObjectURL(result.blob), result }; });
        setProgress([describeVideoAuth(auth), note].filter(Boolean).join(" "));
      } finally {
        void audioContext?.close().catch(() => {});
      }
    });
  };

  // ---------- interfaz ----------
  const locked = busy || saving;
  const chapter0 = book.chapters[0];
  const storyPages = pages.filter((p) => !(p.kind === "image" && p.cover));
  const storyNumber = (id: string) => storyPages.findIndex((p) => p.id === id) + 1;
  const pageIndex = selectedPage ? storyNumber(selectedPage.id) - 1 : -1;
  const pickedOnPage = selectedPage?.kind === "panels" ? selectedPage.panels.filter((x) => picked.has(x.id)).length : 0;
  const missing = pages.reduce((n, p) => n + missingPanels(p), 0);
  const storyPagesLimit = artMode === "panels" ? [1, 2, 3, 4, 5, 6, 8] : [1, 2, 4, 6, 8, 12, 16, 20];

  if (reading) {
    return <BookReader pages={bookSequence(book, { title: bookTitle })} format={format} panelCount={panelCount} title={bookTitle}
      onClose={() => setReading(false)} onDownload={() => { setReading(false); void exportBook(); }} />;
  }

  return (
    <Page>
      <div className="mb-6 rounded-xl border-[3px] border-[#101f44] bg-[#ffe15a] p-5 text-[#101f44] shadow-[5px_5px_0_#101f44]">
        <Link href="/dashboard" className="btn-ghost">Mi estudio</Link>
        <h1 className="title-comic mt-4 text-5xl">Crea tu cómic con IA</h1>
        <p className="mt-2">1. Describe tu historia · 2. Elige estilo y personaje · 3. Genera, corrige viñeta por viñeta y descarga.</p>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <form className="frame space-y-4 p-5" onSubmit={(e) => { e.preventDefault(); if (mode === "quick") void generateChapter(chapter0.id); }}>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={locked} aria-pressed={mode === "quick"} className={mode === "quick" ? "btn-pop" : "btn-sun"} onClick={() => setMode("quick")}>Modo rápido</button>
            <button type="button" disabled={locked} aria-pressed={mode === "chapters"} className={mode === "chapters" ? "btn-pop" : "btn-sun"} onClick={() => setMode("chapters")}>Por capítulos</button>
          </div>

          <fieldset className="rounded-lg border-2 border-ink p-3">
            <legend className="px-1 font-bold">Cómo se ilustra</legend>
            <label className="block"><input type="radio" name="art" disabled={locked} checked={artMode === "panels"} onChange={() => setArtMode("panels")} /> <b>Viñetas independientes</b> (recomendado): cada viñeta es una imagen; puedes regenerar solo la que no te guste. Usa 1 imagen por viñeta.</label>
            <label className="mt-1 block"><input type="radio" name="art" disabled={locked} checked={artMode === "page"} onChange={() => setArtMode("page")} /> <b>Página completa</b> (económico): 1 imagen por página; para cambiar una viñeta se rehace la página.</label>
          </fieldset>

          <label className="block font-bold">Título del libro
            <input className="block w-full rounded border p-2" value={bookTitle} maxLength={120} disabled={locked} onChange={(e) => { setBookTitle(e.target.value); setDirty(true); }} />
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-pop" disabled={locked} onClick={() => void save()}><Save className="h-4 w-4" />Guardar libro{dirty ? " *" : ""}</button>
            <button type="button" className="btn-sun" disabled={locked} onClick={() => void loadLibrary()}><FolderOpen className="h-4 w-4" />Mis libros</button>
          </div>
          {library.length > 0 && <ul className="space-y-1">{library.map((c) => <li key={c.id}><button type="button" disabled={locked} className="underline" onClick={() => void open(c.id)}>{c.title}</button></li>)}</ul>}

          {mode === "quick" ? (
            <>
              <label className="block font-bold">Tu historia
                <textarea className="mt-2 block w-full rounded-lg border-2 border-ink p-3" rows={6} required minLength={10} maxLength={700} value={idea} disabled={locked}
                  onChange={(e) => setIdea(e.target.value)} placeholder="Una palmera emprendedora despierta en la playa de Veracruz y descubre un mapa de sabores..." />
              </label>
              <label className="block font-bold">Páginas de historia
                <select value={pageCount} disabled={locked} onChange={(e) => setPageCount(Number(e.target.value))} className="block w-full rounded border p-2">{storyPagesLimit.map((n) => <option key={n}>{n}</option>)}</select>
              </label>
            </>
          ) : (
            <div className="space-y-3">
              {book.chapters.map((c, i) => (
                <div key={c.id} className="rounded-lg border-2 p-3">
                  <button type="button" className="w-full text-left font-bold" onClick={() => setActive(active === i ? -1 : i)}>Capítulo {i + 1} · {c.title} · {c.pages.length} pág. {active === i ? "▴" : "▾"}</button>
                  {active === i && (
                    <div className="mt-2 space-y-2">
                      <div className="flex gap-2 text-sm">
                        <button type="button" disabled={locked || i === 0} onClick={() => moveChapter(i, -1)}>↑ Subir</button>
                        <button type="button" disabled={locked || i === book.chapters.length - 1} onClick={() => moveChapter(i, 1)}>↓ Bajar</button>
                        <button type="button" disabled={locked || book.chapters.length === 1} onClick={() => removeChapter(i)}>Eliminar</button>
                      </div>
                      <input aria-label="Título del capítulo" className="w-full rounded border p-2" disabled={locked} value={c.title} onChange={(e) => patchChapter(c.id, { title: e.target.value })} />
                      <textarea aria-label="Historia del capítulo" className="w-full rounded border p-2" rows={5} maxLength={700} disabled={locked} value={c.idea} onChange={(e) => patchChapter(c.id, { idea: e.target.value })} placeholder="Describe qué sucede en este capítulo" />
                      <label>Páginas <select className="ml-2 rounded border p-2" disabled={locked} value={c.count} onChange={(e) => patchChapter(c.id, { count: Number(e.target.value) })}>{[1, 2, 3, 4, 5, 6, 8, 10].map((n) => <option key={n}>{n}</option>)}</select></label>
                      <button type="button" className="btn-pop w-full" disabled={locked || uploading || c.idea.trim().length < 10} onClick={() => void generateChapter(c.id)}>Generar capítulo {i + 1}</button>
                    </div>
                  )}
                </div>
              ))}
              <button type="button" className="btn-sun" disabled={locked || book.chapters.length >= 20}
                onClick={() => { mutate((b) => ({ ...b, chapters: [...b.chapters, newChapter(b.chapters.length + 1)] })); setActive(book.chapters.length); }}>+ Agregar capítulo</button>
            </div>
          )}

          <label className="block"><input type="checkbox" checked={cover} disabled={locked} onChange={(e) => setCover(e.target.checked)} /> Portada ilustrada con el título del libro {mode === "chapters" && "(se crea con el capítulo 1)"}</label>
          <label className="block"><input type="checkbox" checked={back} disabled={locked} onChange={(e) => setBack(e.target.checked)} /> Contraportada {mode === "chapters" && "(se crea con el último capítulo)"}</label>
          <fieldset>
            <legend className="mb-2 font-bold">Estilo artístico</legend>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{Object.entries(STYLES).map(([id, s], i) => (
              <button type="button" key={id} aria-pressed={style === id} disabled={locked} onClick={() => setStyle(id as StyleId)}
                className={"rounded-lg border-2 border-[#101f44] p-3 text-xs font-bold " + (style === id ? "bg-[#f82b78] text-white" : "bg-[#fff4ba] text-[#101f44]")}>
                <span className="block text-xl">{["💥", "✒️", "🌸", "🌃", "🎨", "👾", "🌑", "🎬"][i]}</span>{s.name}
              </button>))}
            </div>
          </fieldset>
          <label className="block font-bold">Idioma<input className="block w-full rounded border p-2" required maxLength={40} disabled={locked} value={language} onChange={(e) => setLanguage(e.target.value)} /></label>
          <label className="block font-bold">Formato de impresión
            <select value={format} disabled={locked} onChange={(e) => mutate((b) => ({ ...b, format: e.target.value as PrintFormat }))} className="block w-full rounded border p-2">
              <option value="a4">A4</option><option value="letter">Carta</option><option value="comic">Cómic 6.625 × 10.187 pulgadas</option>
            </select>
          </label>
          <label className="block font-bold">Viñetas por página
            <select className="block w-full rounded border p-2" disabled={locked || pages.length > 0} value={panelCount} onChange={(e) => mutate((b) => ({ ...b, panelCount: Number(e.target.value) as PanelCount }))}>{[4, 6, 8].map((n) => <option key={n}>{n}</option>)}</select>
            {pages.length > 0 && <span className="text-xs font-normal">Fijo mientras el libro tenga páginas.</span>}
          </label>
          {me?.effectivePlan === "premium" ? (
            <label className="block font-bold">Personaje de referencia (opcional, Premium)
              <input type="file" accept="image/png,image/jpeg,image/webp" disabled={locked || uploading} className="block w-full" onChange={(e) => void upload(e.target.files?.[0])} />
            </label>
          ) : (
            // En Gratis y Pro no se ofrece subir una referencia que luego fallaría al generar.
            <p className="text-sm"><strong>Personaje de referencia:</strong> disponible en Premium. Tu plan genera igual: describe al personaje en la historia. <Link href="/precios" className="font-bold underline">Ver planes</Link></p>
          )}
          {uploading && <p>Subiendo imagen…</p>}
          {reference && <div><img src={mediaUrl(reference)} alt="Personaje de referencia" className="max-h-40 object-contain" /><button type="button" className="btn-ghost" onClick={() => { setReference(""); setDirty(true); }}>Quitar referencia</button></div>}
          {mode === "quick" && (
            <button className="btn-pop w-full" disabled={locked || uploading || idea.trim().length < 10}>
              {busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <Sparkles className="h-5 w-5" />}{busy ? "Ilustrando tu historia…" : "Generar cómic completo"}
            </button>
          )}
          {me?.limits && <p className="text-xs font-semibold">Imágenes disponibles este mes: {Number.isFinite(imagesLeft()) ? imagesLeft() : "Ilimitado"}.</p>}
          <p className="text-xs">Consume 1 guion por historia o capítulo y 1 imagen por {artMode === "panels" ? "viñeta" : "página"}. Las imágenes se piden sin texto; los diálogos se rotulan aparte y son editables. Si una viñeta falla no se cobra.</p>
          <ErrorNote message={error} />
        </form>

        <section className="frame space-y-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-display text-2xl">{bookTitle}</h2>
            {busy && <button type="button" className="btn-ghost" onClick={() => { stopRef.current = true; videoStop.current.stopped = true; }}><Square className="h-4 w-4" />Detener</button>}
          </div>
          <p aria-live="polite">{progress}</p>

          {pages.length > 0 ? (
            <>
              <div className="flex flex-wrap gap-2">
                <button type="button" disabled={locked} className="btn-pop" onClick={() => setReading(true)}><BookOpen className="h-4 w-4" />Leer como libro</button>
                <button type="button" disabled={locked} className="btn-pop" onClick={() => void exportBook()}><Download className="h-4 w-4" />Descargar libro PDF</button>
                <button type="button" disabled={locked || videoLimit <= 0} className="btn-pop" onClick={createVideo}
                  title={videoLimit <= 0 ? "Los videos se incluyen desde el plan Pro" : undefined}><Film className="h-4 w-4" />Crear video</button>
                {missing > 0 && <button type="button" disabled={locked} className="btn-sun" onClick={() => void generateMissing()}>Generar {missing} viñetas faltantes</button>}
              </div>
              <div className="space-y-2 rounded-lg border-2 border-ink/30 p-3 text-sm" aria-label="Opciones de video">
                <div className="flex flex-wrap items-center gap-3">
                  <strong>Video animado</strong>
                  <label className="flex items-center gap-1">Formato
                    <select className="rounded border p-1" value={videoOrientation} disabled={locked} onChange={(e) => setVideoOrientation(e.target.value as VideoOrientation)}>
                      <option value="landscape">Horizontal 16:9</option><option value="portrait">Vertical 9:16 (móvil)</option>
                    </select>
                  </label>
                  <label className="flex items-center gap-1"><input type="checkbox" checked={narrate && voiceLimit > 0} disabled={locked || voiceLimit <= 0} onChange={(e) => setNarrate(e.target.checked)} />Narración con voz</label>
                </div>
                <p className="text-ink/70">{videoLimit <= 0
                  ? "Los videos animados se incluyen desde el plan Pro."
                  : `Videos este mes: ${videoQuotaText}. Cada narración nueva usa 1 voz; las ya generadas se reutilizan. El video se graba en tu dispositivo en tiempo real (dura lo mismo que el video).`}</p>
                {video && (
                  <div className="space-y-2">
                    <video src={video.url} controls playsInline className="max-h-[60vh] w-full rounded border-2 border-ink bg-black" />
                    <button type="button" className="btn-sun" onClick={() => downloadVideo(video.result, bookTitle)}><Download className="h-4 w-4" />Descargar video ({video.result.ext.toUpperCase()}, {Math.round(video.result.seconds)} s)</button>
                  </div>
                )}
              </div>
              <div className="grid grid-cols-5 gap-2">{pages.map((p, i) => (
                <button type="button" key={p.id} onClick={() => setSel({ pageId: p.id, panel: 0 })} className={"border-2 p-1 text-xs font-bold " + (p.id === selectedPage?.id ? "border-pop" : "border-ink/30")}>
                  {p.kind === "image" ? <img src={mediaUrl(p.url)} alt={`Página ${i + 1}`} /> : p.kind === "panels" ? <span className="block py-3">{p.panels.filter((x) => x.image).length}/{p.panels.length} viñetas</span> : null}
                  {p.kind === "image" && p.cover ? (p.cover === "front" ? "Portada" : "Contra") : `Pág. ${storyNumber(p.id)}`}
                </button>))}
              </div>

              {selectedPage && (
                <>
                  <PagePreview page={selectedPage} format={format} panelCount={panelCount} highlight={sel?.pageId === selectedPage.id ? sel.panel : undefined}
                    onPick={(i) => setSel({ pageId: selectedPage.id, panel: i })} />
                  <div className="flex flex-wrap gap-2">{(["png", "jpeg", "pdf"] as const).map((k) => <button key={k} type="button" disabled={locked} className="btn-sun" onClick={() => void exportPage(k)}>{k === "jpeg" ? "JPG" : k.toUpperCase()} de esta página</button>)}</div>

                  {selectedPage.kind === "panels" ? (
                    <div className="space-y-3 rounded-lg border-2 border-ink p-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-bold">Página {pageIndex + 1} · toca una viñeta para editarla</h3>
                        {pickedOnPage > 0 && <button type="button" disabled={locked} className="btn-pop" onClick={() => void regenerateSelected()}><RefreshCw className="h-4 w-4" />Regenerar {pickedOnPage} seleccionadas</button>}
                      </div>
                      <div className="flex flex-wrap gap-2">{selectedPage.panels.map((x, i) => (
                        <label key={x.id} className={"flex items-center gap-1 rounded border-2 px-2 py-1 text-sm " + (sel?.panel === i ? "border-pop" : "border-ink/30")}>
                          <input type="checkbox" checked={picked.has(x.id)} onChange={(e) => setPicked((old) => { const n = new Set(old); if (e.target.checked) n.add(x.id); else n.delete(x.id); return n; })} />
                          <button type="button" onClick={() => setSel({ pageId: selectedPage.id, panel: i })}>Viñeta {i + 1}{x.image ? "" : " (sin imagen)"}</button>
                        </label>))}
                      </div>
                      {selectedPanel && (
                        <PanelControls panel={selectedPanel} index={sel!.panel} locked={locked}
                          onChange={(patch) => patchPanel(selectedPage.id, selectedPanel.id, patch)}
                          onRegenerate={() => void run(async () => { setProgress(`Regenerando viñeta ${sel!.panel + 1}…`); const ok = await renderPanel(selectedPage.id, selectedPanel.id); if (ok) setProgress("Viñeta regenerada; las demás no cambiaron."); })}
                          onRestore={() => { const prev = [...(selectedPanel.previous || [])]; const back = prev.pop(); if (back) patchPanel(selectedPage.id, selectedPanel.id, { image: back, previous: selectedPanel.image ? [...prev] : prev }); }} />
                      )}
                    </div>
                  ) : selectedPage.kind === "image" && (
                    <ImagePageControls page={selectedPage} panelCount={panelCount} locked={locked}
                      onChange={(fn) => patchPage(selectedPage.id, (p) => fn(p as ImagePage))} onRegenerate={() => void regenerateImagePage(selectedPage)} />
                  )}
                </>
              )}
            </>
          ) : <div className="grid min-h-80 place-items-center text-center">Tu cómic aparecerá aquí.</div>}
        </section>
      </div>
    </Page>
  );
}

function PanelControls({ panel, index, locked, onChange, onRegenerate, onRestore }: {
  panel: Panel; index: number; locked: boolean; onChange: (p: Partial<Panel>) => void; onRegenerate: () => void; onRestore: () => void;
}) {
  return (
    <div className="space-y-2">
      <h4 className="font-bold">Viñeta {index + 1}</h4>
      <label className="block text-sm font-semibold">Escena (lo que se dibuja; edítala antes de regenerar)
        <textarea className="block w-full rounded border p-2 font-normal" rows={3} maxLength={1200} disabled={locked} value={panel.scene} onChange={(e) => onChange({ scene: e.target.value })} />
      </label>
      <label className="block text-sm font-semibold">Diálogo o narración
        <textarea className="block w-full rounded border p-2 font-normal" rows={2} maxLength={220} disabled={locked} value={panel.text} onChange={(e) => onChange({ text: e.target.value })} />
      </label>
      <div className="grid grid-cols-2 gap-2 text-sm">
        <label>Tipo <select className="rounded border p-1" value={panel.kind} disabled={locked} onChange={(e) => onChange({ kind: e.target.value as TextKind })}><option value="speech">Globo</option><option value="caption">Narración</option></select></label>
        <label>Tamaño <select className="rounded border p-1" value={panel.size} disabled={locked} onChange={(e) => onChange({ size: e.target.value as TextSize })}><option value="s">Pequeño</option><option value="m">Mediano</option><option value="l">Grande</option></select></label>
        <label>Horizontal <input type="range" min={0} max={100} value={panel.x} disabled={locked} onChange={(e) => onChange({ x: Number(e.target.value) })} /></label>
        <label>Vertical <input type="range" min={0} max={100} value={panel.y} disabled={locked} onChange={(e) => onChange({ y: Number(e.target.value) })} /></label>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-pop" disabled={locked || panel.scene.trim().length < 8} onClick={onRegenerate}><RefreshCw className="h-4 w-4" />{panel.image ? "Regenerar esta viñeta" : "Generar esta viñeta"}</button>
        {!!panel.previous?.length && <button type="button" className="btn-sun" disabled={locked} onClick={onRestore}><Undo2 className="h-4 w-4" />Restaurar anterior</button>}
      </div>
    </div>
  );
}

function ImagePageControls({ page, panelCount, locked, onChange, onRegenerate }: {
  page: ImagePage; panelCount: number; locked: boolean; onChange: (fn: (p: ImagePage) => ImagePage) => void; onRegenerate: () => void;
}) {
  const set = (key: "lettering" | "x" | "y", j: number, v: string | number) =>
    onChange((p) => { const next = [...(p[key] as (string | number)[])]; next[j] = v; return { ...p, [key]: next }; });
  return (
    <div className="space-y-2 rounded-lg border-2 border-ink p-3">
      {page.cover === "front" ? (
        <label className="block font-semibold">Título en portada
          <input className="block w-full rounded border p-2" maxLength={120} disabled={locked} value={page.title || ""} onChange={(e) => onChange((p) => ({ ...p, title: e.target.value }))} />
        </label>
      ) : !page.cover && (
        <>
          <h3 className="font-bold">Diálogos de la página (imagen completa)</h3>
          {Array.from({ length: panelCount }, (_, j) => (
            <label key={j} className="block text-sm">Viñeta {j + 1}
              <textarea disabled={locked} maxLength={140} rows={2} className="block w-full rounded border p-2" value={page.lettering[j] || ""} onChange={(e) => set("lettering", j, e.target.value)} />
              <span>Vertical</span> <input type="range" min={0} max={100} value={page.y[j] ?? 8} onChange={(e) => set("y", j, Number(e.target.value))} />
              <span> Horizontal</span> <input type="range" min={0} max={20} value={page.x[j] ?? 9} onChange={(e) => set("x", j, Number(e.target.value))} />
            </label>
          ))}
        </>
      )}
      {page.prompt && <button type="button" className="btn-sun" disabled={locked} onClick={onRegenerate}><RefreshCw className="h-4 w-4" />Regenerar esta página</button>}
    </div>
  );
}

/** Lector tipo libro: portada sola, luego páginas en pares (como un libro abierto). */
function BookReader({ pages, format, panelCount, title, onClose, onDownload }: {
  pages: BookPage[]; format: PrintFormat; panelCount: PanelCount; title: string; onClose: () => void; onDownload: () => void;
}) {
  // Pliegos: [0] sola (portada), luego [1,2], [3,4]…
  const spreads: number[][] = pages.length ? [[0], ...Array.from({ length: Math.ceil((pages.length - 1) / 2) }, (_, k) => [1 + k * 2, 2 + k * 2].filter((i) => i < pages.length))] : [];
  const [at, setAt] = useState(0);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") setAt((a) => Math.min(spreads.length - 1, a + 1));
      if (e.key === "ArrowLeft") setAt((a) => Math.max(0, a - 1));
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [spreads.length, onClose]);
  if (!spreads.length) return null;
  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#101f44] p-3 text-white">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-display text-2xl">{title}</h2>
        <div className="flex gap-2">
          <button type="button" className="btn-sun" onClick={onDownload}><Download className="h-4 w-4" />PDF</button>
          <button type="button" className="btn-sun" aria-label="Cerrar lector" onClick={onClose}><X className="h-4 w-4" /></button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center gap-1 py-3">
        {spreads[at].map((i) => (
          <div key={pages[i].id} className="h-full max-w-[48%]" style={{ aspectRatio: `${PAGE_SIZE[format][0]} / ${PAGE_SIZE[format][1]}` }}>
            <PagePreview page={pages[i]} format={format} panelCount={panelCount} onPick={() => {}} />
          </div>
        ))}
      </div>
      <div className="flex items-center justify-center gap-4">
        <button type="button" className="btn-sun" disabled={at === 0} onClick={() => setAt(at - 1)} aria-label="Página anterior"><ChevronLeft className="h-5 w-5" /></button>
        <span>{spreads[at].map((i) => i + 1).join("–")} de {pages.length}</span>
        <button type="button" className="btn-sun" disabled={at === spreads.length - 1} onClick={() => setAt(at + 1)} aria-label="Página siguiente"><ChevronRight className="h-5 w-5" /></button>
      </div>
    </div>
  );
}
