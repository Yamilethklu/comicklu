import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, BookOpen, Clapperboard, Download, Eye, Film, Layers, Loader2, Palette, Plus, Sparkles, type LucideIcon } from "lucide-react";
import { api, errMsg, ApiError } from "@/lib/api";
import { isNative, mediaUrl, openExternal } from "@/lib/native";
import { Share } from "@capacitor/share";
import { buildComicPdf, downloadComicPdf } from "@/lib/pdf";
import { useConfig, useMe } from "@/lib/hooks";
import { Nav } from "@/components/Layout";
import { PanelEditor, type ClientPanel } from "@/components/PanelEditor";
import { Reader } from "@/components/Reader";
import type { ComicData } from "@/lib/types";
import { STYLES, METRIC_LABEL, formatUsage, type StyleId, type Metric } from "@shared/plans";
import { withPdfQuota, describePdfAuth, withVideoQuota, describeVideoAuth } from "@/lib/pdfQuota";
import { downloadVideo, renderVideo, videoSupport, type VideoClip, type VideoOrientation, type VideoResult } from "@/lib/video";

type StudioComic = Omit<ComicData, "panels"> & { panels: ClientPanel[] };
type Tab = "historia" | "vinetas" | "estilo" | "vista" | "exportar";
const TABS: { id: Tab; label: string; icon: LucideIcon }[] = [
  { id: "historia", label: "Historia", icon: BookOpen }, { id: "vinetas", label: "Viñetas", icon: Layers }, { id: "estilo", label: "Estilo", icon: Palette },
  { id: "vista", label: "Vista previa", icon: Eye }, { id: "exportar", label: "Exportar", icon: Clapperboard },
];
const uid = () => Math.random().toString(36).slice(2, 10);
const blankPanel = (): ClientPanel => ({ uid: uid(), imageUrl: null, caption: "", dialogue: "", prompt: "", voiceUrl: null });

function toPayload(c: StudioComic) {
  return {
    title: c.title.trim() || "Sin título", synopsis: c.synopsis, story: c.story, style: c.style, settings: c.settings,
    coverUrl: c.panels.find((p) => p.imageUrl)?.imageUrl ?? null,
    panels: c.panels.map(({ uid: _u, ...p }) => p),
  };
}

export default function Studio({ id }: { id: number }) {
  const qc = useQueryClient();
  const { me } = useMe();
  const cfg = useConfig();
  const [comic, setComic] = useState<StudioComic | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("historia");
  const [saveState, setSaveState] = useState<"saved" | "dirty" | "saving" | "error">("saved");
  const [notice, setNotice] = useState<{ msg: string; upgrade: boolean } | null>(null);
  const [busy, setBusy] = useState<Record<string, string>>({});
  const [storyBusy, setStoryBusy] = useState(false);
  const [batchBusy, setBatchBusy] = useState(false);
  const [batchProgress, setBatchProgress] = useState("");
  const [idea, setIdea] = useState("");
  const [panelCount, setPanelCount] = useState(6);
  const [videoBusy, setVideoBusy] = useState(false);
  const [videoProgress, setVideoProgress] = useState("");
  const [videoOrientation, setVideoOrientation] = useState<VideoOrientation>("landscape");
  const [narrate, setNarrate] = useState(true);
  const [video, setVideo] = useState<{ url: string; result: VideoResult } | null>(null);
  const videoStop = useRef({ stopped: false });
  const [referenceBusy, setReferenceBusy] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfPaid, setPdfPaid] = useState(false);
  const [pdfPrice, setPdfPrice] = useState<number | null>(null);
  const [pdfAvailable, setPdfAvailable] = useState(false);

  const latest = useRef<StudioComic | null>(null);
  latest.current = comic;
  const dirty = useRef(false);
  const chain = useRef<Promise<void>>(Promise.resolve());

  const fail = (e: unknown) => setNotice({ msg: errMsg(e), upgrade: e instanceof ApiError && e.status === 402 });
  const refreshMe = () => qc.invalidateQueries({ queryKey: ["me"] });

  useEffect(() => {
    api<ComicData>("GET", `/api/comics/${id}`)
      .then((c) => setComic({ ...c, panels: c.panels.map((p) => ({ ...p, uid: uid() })) }))
      .catch((e) => setLoadError(errMsg(e)));
  }, [id]);

  const save = useCallback(() => {
    chain.current = chain.current.then(async () => {
      const c = latest.current;
      if (!c || !dirty.current) return;
      dirty.current = false;
      setSaveState("saving");
      try {
        await api("PUT", `/api/comics/${c.id}`, toPayload(c));
        setSaveState(dirty.current ? "dirty" : "saved");
        qc.invalidateQueries({ queryKey: ["comics"] });
      } catch (e) { dirty.current = true; setSaveState("error"); fail(e); }
    });
    return chain.current;
  }, [qc]);

  const edit = (fn: (c: StudioComic) => StudioComic) => {
    setComic((c) => (c ? fn(c) : c));
    dirty.current = true; setSaveState("dirty");
  };
  useEffect(() => {
    if (!dirty.current) return;
    const t = setTimeout(save, 1200);
    return () => clearTimeout(t);
  }, [comic, save]);
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => { if (dirty.current) e.preventDefault(); };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, []);

  // El derecho a descargar PDF lo autoriza Stripe desde el servidor.
  useEffect(() => {
    api<{ available: boolean; priceCents: number | null }>("GET", "/api/billing/pdf/config")
      .then(r => { setPdfPrice(r.priceCents); setPdfAvailable(r.available); }).catch(() => {});
    const sessionId = new URLSearchParams(window.location.search).get("session_id");
    const target = `/api/billing/pdf/status/${id}` + (sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : "");
    api<{ paid: boolean }>("GET", target).then(r => {
      setPdfPaid(r.paid);
      if (sessionId) window.history.replaceState(null, "", window.location.pathname);
    }).catch(e => setNotice({ msg: "No se pudo confirmar la compra de PDF: " + errMsg(e), upgrade: false }));
  }, [id]);


  if (loadError) return (<div className="min-h-screen"><Nav /><div className="mx-auto max-w-md p-10 text-center"><p className="font-bold">{loadError}</p><Link href="/dashboard" className="btn-sun mt-4">Volver a mi biblioteca</Link></div></div>);
  if (!comic || !me?.limits || !cfg) return <div className="grid min-h-screen place-items-center"><Loader2 className="h-8 w-8 animate-spin" aria-label="Cargando" /></div>;

  const limits = me.limits;
  const usage = me.usage!;
  const maxPanels = limits.panelsPerComic;
  const setPanel = (uidv: string, patch: Partial<ClientPanel>) => edit((c) => ({ ...c, panels: c.panels.map((p) => (p.uid === uidv ? { ...p, ...patch } : p)) }));
  const setBusyFor = (k: string, v: string | null) => setBusy((b) => { const n = { ...b }; if (v) n[k] = v; else delete n[k]; return n; });

  const addPanel = () => {
    if (comic.panels.length >= maxPanels) return setNotice({ msg: `Tu plan permite ${maxPanels} viñetas por cómic.`, upgrade: true });
    edit((c) => ({ ...c, panels: [...c.panels, blankPanel()] }));
  };
  const movePanel = (i: number, dir: -1 | 1) => edit((c) => {
    const ps = [...c.panels]; [ps[i], ps[i + dir]] = [ps[i + dir], ps[i]]; return { ...c, panels: ps };
  });

  const genImage = async (p: ClientPanel) => {
    setNotice(null); setBusyFor(p.uid, "image");
    try {
      await save();
      if (dirty.current) throw new Error("Guarda los cambios antes de generar la imagen.");
      const { url } = await api<{ url: string }>("POST", "/api/ai/image", {
        prompt: p.prompt, style: comic.style, palette: comic.settings.palette || undefined,
        orientation: "landscape", comicId: id,
      });
      setPanel(p.uid, { imageUrl: url }); refreshMe();
    } catch (e) { fail(e); } finally { setBusyFor(p.uid, null); }
  };

  // Una acción crea las imágenes de toda la historia, panel a panel.
  // Cada llamada consume la cuota de su plan mediante el backend, no el cliente.
  const generateAllImages = async () => {
    setBatchBusy(true); setNotice(null); setBatchProgress("");
    try {
      await save();
      if (dirty.current) throw new Error("No se pudo guardar la historia antes de generar.");
      const missing = comic.panels.filter(p => !p.imageUrl && p.prompt.trim().length >= 3);
      if (!missing.length) throw new Error("Primero genera el guion; las viñetas deben tener una descripción.");
      for (let i = 0; i < missing.length; i++) {
        const panel = missing[i];
        setBatchProgress(`Generando imagen ${i + 1} de ${missing.length}…`);
        const result = await api<{ url: string }>("POST", "/api/ai/image", {
          prompt: panel.prompt, style: comic.style,
          palette: comic.settings.palette || undefined,
          orientation: "landscape", comicId: id,
        });
        setPanel(panel.uid, { imageUrl: result.url });
        refreshMe();
      }
      setBatchProgress(`¡Listo! Se generaron ${missing.length} imágenes.`);
      setTab("vista");
    } catch (e) { fail(e); }
    finally { setBatchBusy(false); }
  };

  const genVoice = async (p: ClientPanel, voice: string) => {
    setNotice(null); setBusyFor(p.uid, "voice");
    try {
      const text = [p.caption, p.dialogue].filter(Boolean).join(". ");
      const { url } = await api<{ url: string }>("POST", "/api/ai/voice", { text, voice, language: comic.settings.language || undefined });
      setPanel(p.uid, { voiceUrl: url }); refreshMe();
    } catch (e) { fail(e); } finally { setBusyFor(p.uid, null); }
  };
  const genStory = async () => {
    const hasContent = comic.panels.some((p) => p.caption || p.dialogue || p.prompt || p.imageUrl);
    if (hasContent && !confirm("El guion generado reemplazará tus viñetas actuales. ¿Continuar?")) return;
    setNotice(null); setStoryBusy(true);
    try {
      await save();
      if (dirty.current) throw new Error("Guarda los cambios antes de generar el guion.");
      const r = await api<{ title: string; synopsis: string; panels: { caption: string; dialogue: string; prompt: string }[] }>("POST", "/api/ai/story", {
        idea, style: comic.style, tone: comic.settings.tone || undefined, language: comic.settings.language || "español", panelCount, comicId: id,
      });
      edit((c) => ({
        ...c,
        title: !c.title || c.title === "Cómic sin título" ? r.title : c.title,
        synopsis: r.synopsis,
        panels: r.panels.slice(0, maxPanels).map((p) => ({ ...blankPanel(), ...p })),
      }));
      refreshMe(); setTab("vinetas");
    } catch (e) { fail(e); } finally { setStoryBusy(false); }
  };


  const uploadCharacter = async (file?: File) => {
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size > 3 * 1024 * 1024) {
      return setNotice({ msg: "Utiliza JPG, PNG o WEBP de máximo 3 MB.", upgrade: false });
    }
    setReferenceBusy(true); setNotice(null);
    try {
      const form = new FormData(); form.append("file", file);
      const { url } = await api<{ url: string }>("POST", "/api/uploads", form);
      edit(c => ({ ...c, settings: { ...c.settings, characterReferenceUrl: url } }));
    } catch (err) { fail(err); }
    finally { setReferenceBusy(false); }
  };

  const handlePdf = async () => {
    setPdfBusy(true); setNotice(null);
    try {
      await save();
      if (dirty.current) throw new Error("Guarda tu historieta antes de exportarla.");
      try {
        // Primero el cupo mensual incluido en el plan (o una compra previa de este cómic).
        const { result: full, auth } = await withPdfQuota("studio", `comic.${id}`, async () => {
          const data = await api<ComicData>("GET", `/api/comics/${id}`);
          return { data, pdf: await buildComicPdf(data) };
        }, id);
        downloadComicPdf(full.pdf, full.data.title);
        setNotice({ msg: describePdfAuth(auth), upgrade: false });
        refreshMe();
        return;
      } catch (err) {
        // Sin cupo: ofrecer la compra individual solo si la propietaria la habilitó (PDF_EXPORT_PRICE_CENTS).
        if (!(err instanceof ApiError && err.status === 402) || !pdfAvailable || pdfPaid) throw err;
      }
      const result = await api<{ url?: string; paid?: boolean }>("POST", "/api/billing/pdf/checkout", { comicId: id });
      if (!result.paid) {
        if (!result.url) throw new Error("Stripe no devolvió el enlace de pago.");
        await openExternal(result.url);
        return;
      }
      setPdfPaid(true);
      const full = await api<ComicData>("GET", `/api/comics/${id}`);
      downloadComicPdf(await buildComicPdf(full), full.title);
    } catch (err) { fail(err); }
    finally { setPdfBusy(false); }
  };

  const exportJson = async () => {
    await save();
    if (!isNative) { window.location.href = `/api/comics/${id}/export.json`; return; }
    try {
      const data = await api("GET", `/api/comics/${id}/export.json`);
      await Share.share({ title: comic.title || "Cómic", text: JSON.stringify(data, null, 2) });
    } catch (e) { fail(e); }
  };
  /** Video compuesto en el navegador: una toma por viñeta con su narración y diálogo; funciona en Vercel. */
  const startVideo = async () => {
    // El audio debe nacer en el clic (Safari/iOS).
    const audioContext = typeof AudioContext !== "undefined" ? new AudioContext() : undefined;
    void audioContext?.resume();
    setNotice(null); setVideoBusy(true); videoStop.current = { stopped: false };
    try {
      const support = videoSupport();
      if (!support.ok) throw new Error(support.reason);
      const withArt = comic.panels.filter((p) => p.imageUrl);
      if (!withArt.length) throw new Error("Agrega al menos una viñeta con imagen para crear el video.");
      await save();
      // Voces que faltan: solo para viñetas con texto y sin narración, dentro del cupo.
      const voices = new Map(withArt.map((p) => [p.uid, p.voiceUrl] as const));
      let note = "";
      if (narrate && limits.monthly.voice > 0) {
        const missing = withArt.filter((p) => !p.voiceUrl && (p.caption || p.dialogue).trim());
        for (let k = 0; k < missing.length && !videoStop.current.stopped; k++) {
          const p = missing[k];
          setVideoProgress(`Narrando ${k + 1} de ${missing.length}…`);
          try {
            const text = [p.caption, p.dialogue].filter(Boolean).join(". ").slice(0, 1200);
            const { url } = await api<{ url: string }>("POST", "/api/ai/voice", { text, voice: "nova", language: comic.settings.language || undefined });
            voices.set(p.uid, url); setPanel(p.uid, { voiceUrl: url });
          } catch (e) {
            note = e instanceof ApiError && e.status === 402 ? " Sin cupo de voces: algunas tomas van sin voz." : " Una narración falló; esas tomas van sin voz.";
            break;
          }
        }
      }
      const clips: VideoClip[] = withArt.map((p) => ({
        visual: mediaUrl(p.imageUrl!),
        texts: [
          ...(p.caption.trim() ? [{ text: p.caption, kind: "caption" as const, size: "m" as const, x: 0, y: 0 }] : []),
          ...(p.dialogue.trim() ? [{ text: p.dialogue, kind: "speech" as const, size: "m" as const, x: 90, y: 100 }] : []),
        ],
        audio: narrate && voices.get(p.uid) ? mediaUrl(voices.get(p.uid)!) : undefined,
        minDuration: 3.5,
      }));
      const { result, auth } = await withVideoQuota("studio", `comic.${id}`, () => renderVideo(clips, {
        orientation: videoOrientation, audioContext, signal: videoStop.current,
        onProgress: (f, label) => setVideoProgress(`${label} ${Math.round(f * 100)}% · mantén esta pestaña visible`),
      }), id);
      setVideo((old) => { if (old) URL.revokeObjectURL(old.url); return { url: URL.createObjectURL(result.blob), result }; });
      setVideoProgress(describeVideoAuth(auth) + note);
      refreshMe();
    } catch (e) { setVideoProgress(""); fail(e); }
    finally { setVideoBusy(false); void audioContext?.close().catch(() => {}); }
  };

  const quota = (m: Metric) => formatUsage(usage[m] ?? 0, limits.monthly[m] ?? 0, "/");
  const saveLabel = { saved: "Guardado", dirty: "Cambios sin guardar…", saving: "Guardando…", error: "Error al guardar" }[saveState];

  return (
    <div className="min-h-screen">
      <Nav />
      <div className="mx-auto max-w-6xl px-4 py-6">
        <div className="flex flex-wrap items-center gap-3">
          <Link href="/dashboard" className="btn-ghost !px-2.5" aria-label="Volver a mi biblioteca"><ArrowLeft className="h-4 w-4" /></Link>
          <label className="sr-only" htmlFor="title">Título del cómic</label>
          <input id="title" className="min-w-0 flex-1 border-b-[3px] border-ink bg-transparent font-display text-3xl tracking-wide outline-none focus-visible:border-pop sm:text-4xl"
            value={comic.title} onChange={(e) => edit((c) => ({ ...c, title: e.target.value }))} maxLength={120} placeholder="Título del cómic" />
          <span className={`text-sm font-bold ${saveState === "error" ? "text-pop" : "text-ink/60"}`} role="status">{saveLabel}</span>
          {saveState === "error" && <button className="btn-ghost" onClick={() => { dirty.current = true; save(); }}>Reintentar</button>}
        </div>

        <div role="tablist" aria-label="Secciones del estudio" className="sticky top-16 z-30 -mx-4 mt-5 flex gap-2 overflow-x-auto bg-paper/90 px-4 py-2 backdrop-blur">
          {TABS.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => setTab(t.id)}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border-[3px] border-ink px-4 py-2 text-sm font-extrabold transition ${tab === t.id ? "bg-ink text-white shadow-hard-sm" : "bg-white hover:-translate-y-0.5 hover:bg-sun/50"}`}><t.icon className="h-4 w-4" aria-hidden />{t.label}</button>
          ))}
        </div>

        {notice && (
          <div role="alert" className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border-2 border-ink bg-pop/15 px-3 py-2 text-sm font-semibold">
            <span className="flex-1">{notice.msg}</span>
            {notice.upgrade && <Link href="/precios" className="btn-sun !py-1">Ver planes</Link>}
            <button className="underline" onClick={() => setNotice(null)}>Cerrar</button>
          </div>
        )}
        {!cfg.ai && <p className="mt-4 rounded-lg border-2 border-ink bg-sun/40 px-3 py-2 text-sm">La IA no está activada en este servidor. Puedes escribir y subir imágenes con normalidad.</p>}

        <div className="mt-6" role="tabpanel">
          {tab === "historia" && (
            <div className="grid gap-6 md:grid-cols-2">
              <section className="frame space-y-4 p-5" aria-labelledby="h-story">
                <h2 id="h-story" className="text-xl font-extrabold">Tu historia</h2>
                <div>
                  <label className="label" htmlFor="syn">Sinopsis</label>
                  <textarea id="syn" className="field min-h-20" value={comic.synopsis} maxLength={2000} onChange={(e) => edit((c) => ({ ...c, synopsis: e.target.value }))} placeholder="¿De qué trata en dos o tres líneas?" />
                </div>
                <div>
                  <label className="label" htmlFor="story">Historia completa</label>
                  <textarea id="story" className="field min-h-56" value={comic.story} maxLength={20000} onChange={(e) => edit((c) => ({ ...c, story: e.target.value }))} placeholder="Escribe aquí tu guion, notas de personajes o el mundo de tu cómic." />
                </div>
              </section>
              <section className="frame space-y-4 bg-sun/30 p-5" aria-labelledby="h-ai">
                <h2 id="h-ai" className="text-xl font-extrabold">Guion con IA</h2>
                <p className="text-sm text-ink/70">Cuenta tu idea y te devolvemos las viñetas con narración, diálogos y la descripción visual de cada escena. Este mes: {quota("story")} guiones usados.</p>
                <div>
                  <label className="label" htmlFor="idea">Tu idea</label>
                  <textarea id="idea" className="field min-h-28" value={idea} onChange={(e) => setIdea(e.target.value)} maxLength={3000}
                    placeholder="Una detective en una ciudad flotante descubre que la lluvia es una señal enviada por su hermana desaparecida…" />
                </div>
                <div>
                  <label className="label" htmlFor="count">Número de viñetas: {panelCount}</label>
                  <input id="count" type="range" min={2} max={Math.min(24, maxPanels)} value={panelCount} onChange={(e) => setPanelCount(Number(e.target.value))} className="w-full accent-pop" />
                </div>
                <button className="btn-pop btn-shine" onClick={genStory} disabled={storyBusy || idea.trim().length < 10 || !cfg.ai}>
                  {storyBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}Generar guion
                </button>
              </section>
            </div>
          )}

          {tab === "vinetas" && (
            <div>
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-ink/70">{comic.panels.length} de {maxPanels} viñetas · imágenes con IA: {quota("image")} · voces: {quota("voice")}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <button className="btn-sun" onClick={generateAllImages} disabled={batchBusy || !cfg.ai || comic.panels.length === 0}>
                    {batchBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
                    Generar todas las imágenes
                  </button>
                  <button className="btn-pop" onClick={addPanel}><Plus className="h-4 w-4" />Agregar viñeta</button>
                </div>
              </div>
              {batchProgress && <p className="mb-3 text-sm font-bold" role="status">{batchProgress}</p>}
              {comic.panels.length === 0 ? (
                <div className="frame p-10 text-center">
                  <p className="font-display text-3xl tracking-wide">Aún no hay viñetas</p>
                  <p className="mx-auto mt-1 max-w-sm text-sm text-ink/70">Agrega la primera o genera un guion completo en la pestaña «Historia».</p>
                  <button className="btn-pop mt-4" onClick={addPanel}>Agregar la primera viñeta</button>
                </div>
              ) : (
                <ul className="space-y-5">
                  {comic.panels.map((p, i) => (
                    <PanelEditor key={p.uid} index={i} total={comic.panels.length} panel={p} busy={busy[p.uid] ?? null}
                      aiImage={cfg.ai} aiVoice={cfg.ai && limits.monthly.voice > 0}
                      onChange={(patch) => setPanel(p.uid, patch)} onMove={(d) => movePanel(i, d)}
                      onDelete={() => edit((c) => ({ ...c, panels: c.panels.filter((x) => x.uid !== p.uid) }))}
                      onGenerateImage={() => genImage(p)} onGenerateVoice={(v) => genVoice(p, v)}
                      onError={(msg) => setNotice({ msg, upgrade: false })} />
                  ))}
                </ul>
              )}
              {limits.monthly.voice === 0 && <p className="mt-4 text-sm text-ink/70">Las voces con IA se incluyen desde el plan Pro. <Link href="/precios" className="font-bold underline">Ver planes</Link></p>}
            </div>
          )}

          {tab === "estilo" && (
            <div className="grid gap-6 md:grid-cols-2">
              <section className="frame p-5" aria-labelledby="h-style">
                <h2 id="h-style" className="text-xl font-extrabold">Estilo visual</h2>
                <div className="mt-3 grid grid-cols-2 gap-3" role="radiogroup" aria-labelledby="h-style">
                  {(Object.keys(STYLES) as StyleId[]).map((k) => (
                    <button key={k} role="radio" aria-checked={comic.style === k} onClick={() => edit((c) => ({ ...c, style: k }))}
                      className={`overflow-hidden rounded-lg border-[3px] border-ink text-left transition hover:-translate-y-0.5 ${comic.style === k ? "bg-sun shadow-hard" : "bg-white hover:bg-sun/30"}`}>
                      <span className={`halftone block h-10 border-b-[3px] border-ink ${{ comic: "bg-sun", manga: "bg-white", anime: "bg-gradient-to-r from-pop to-grape", cyberpunk: "bg-gradient-to-r from-ink via-grape to-zap", acuarela: "bg-gradient-to-r from-mint to-zap", pixel: "bg-gradient-to-r from-sun to-pop", noir: "bg-gradient-to-r from-ink to-ink/50", _3d: "bg-gradient-to-r from-zap to-ink" }[k] ?? "bg-white"}`} />
                      <span className="block p-3 font-extrabold">{STYLES[k].name}{comic.style === k && " ✓"}</span>
                    </button>
                  ))}
                </div>
              </section>
              <section className="frame p-5" aria-labelledby="h-character">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 id="h-character" className="text-xl font-extrabold">Personaje de referencia</h2>
                    <p className="mt-1 text-sm text-ink/70">Premium: sube el personaje para mantener su apariencia en todas las viñetas generadas. Hasta 20 imágenes de referencia por mes.</p>
                  </div>
                  {me.effectivePlan === "premium" ? <span className="rounded bg-sun px-2 py-1 text-xs font-bold">PREMIUM</span> : <Link href="/precios" className="btn-sun text-sm">Mejorar a Premium</Link>}
                </div>
                {me.effectivePlan === "premium" && <>
                  {comic.settings.characterReferenceUrl && (
                    <img src={mediaUrl(comic.settings.characterReferenceUrl)} alt="Referencia de personaje" className="mt-4 max-h-64 w-full rounded-lg border-2 border-ink object-contain" />
                  )}
                  <label className="label mt-4" htmlFor="character-file">Imagen del personaje (JPG, PNG o WEBP · máximo 3 MB)</label>
                  <input id="character-file" type="file" accept="image/png,image/jpeg,image/webp" className="field" disabled={referenceBusy}
                    onChange={e => { void uploadCharacter(e.target.files?.[0]); e.target.value = ""; }} />
                  {referenceBusy && <p className="text-sm">Guardando referencia…</p>}
                  <label className="label mt-4" htmlFor="character-name">Nombre del personaje</label>
                  <input id="character-name" className="field" maxLength={80} value={comic.settings.characterName ?? ""}
                    onChange={e => edit(c => ({ ...c, settings: { ...c.settings, characterName: e.target.value } }))} placeholder="Ej. Luna" />
                  <label className="label mt-4" htmlFor="character-desc">Rasgos que debe conservar la IA</label>
                  <textarea id="character-desc" className="field min-h-24" maxLength={600}
                    value={comic.settings.characterDescription ?? ""}
                    onChange={e => edit(c => ({ ...c, settings: { ...c.settings, characterDescription: e.target.value } }))}
                    placeholder="Cabello, ropa, accesorios, expresiones características..." />
                  {comic.settings.characterReferenceUrl && <button className="btn-ghost mt-3" onClick={() =>
                    edit(c => ({ ...c, settings: { ...c.settings, characterReferenceUrl: undefined } }))}>Quitar referencia</button>}
                  {!cfg.referenceImages && <p className="mt-3 text-sm text-ink/70">La generación por referencia está pendiente de activar con un proveedor de imágenes compatible.</p>}
                </>}
              </section>
              <section className="frame space-y-4 p-5" aria-labelledby="h-set">
                <h2 id="h-set" className="text-xl font-extrabold">Ajustes</h2>
                <div>
                  <label className="label" htmlFor="tone">Tono</label>
                  <input id="tone" className="field" value={comic.settings.tone ?? ""} onChange={(e) => edit((c) => ({ ...c, settings: { ...c.settings, tone: e.target.value } }))} placeholder="Épico, humor negro, melancólico…" maxLength={80} />
                </div>
                <div>
                  <label className="label" htmlFor="lang">Idioma del cómic</label>
                  <input id="lang" className="field" value={comic.settings.language ?? ""} onChange={(e) => edit((c) => ({ ...c, settings: { ...c.settings, language: e.target.value } }))} placeholder="español" maxLength={40} />
                </div>
                <div>
                  <label className="label" htmlFor="pal">Paleta de colores</label>
                  <input id="pal" className="field" value={comic.settings.palette ?? ""} onChange={(e) => edit((c) => ({ ...c, settings: { ...c.settings, palette: e.target.value } }))} placeholder="Magenta, cian y negro" maxLength={200} />
                </div>
                <div>
                  <label className="label" htmlFor="lay">Lectura en la vista previa</label>
                  <select id="lay" className="field" value={comic.settings.layout ?? "vertical"} onChange={(e) => edit((c) => ({ ...c, settings: { ...c.settings, layout: e.target.value as "vertical" | "horizontal" } }))}>
                    <option value="vertical">Vertical (una columna)</option>
                    <option value="horizontal">Cuadrícula</option>
                  </select>
                </div>
              </section>
            </div>
          )}

          {tab === "vista" && <Reader comic={comic} />}

          {tab === "exportar" && (
            <div className="grid gap-6 md:grid-cols-2">
              <section className="frame p-5" aria-labelledby="h-json">
                <h2 id="h-json" className="text-xl font-extrabold">Ficha del proyecto (JSON)</h2>
                <p className="mt-1 text-sm text-ink/70">Descarga el título, la historia, el estilo y todas las viñetas con sus textos.</p>
                <button className="btn-sun mt-4" onClick={exportJson}><Download className="h-4 w-4" />Descargar JSON</button>
              </section>
              <section className="frame p-5 md:col-span-2" aria-labelledby="h-pdf">
                <h2 id="h-pdf" className="text-xl font-extrabold">Descarga de historieta completa en PDF</h2>
                <p className="mt-2 text-sm text-ink/75">Puedes leer todas las viñetas en «Vista previa» y descargar el JSON sin gastar descargas. Cada descarga PDF usa una de las incluidas en tu plan este mes.</p>
                <p className="mt-2 text-sm font-semibold">{pdfPaid ? "PDF comprado: tus descargas de esta historieta no consumen cupo." :
                  `Descargas PDF este mes: ${formatUsage(usage.pdf ?? 0, limits.monthly.pdf ?? 0)}`}</p>
                <button className="btn-pop mt-4" disabled={pdfBusy || comic.panels.length === 0}
                  onClick={handlePdf}>
                  {pdfBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                  Descargar PDF completo
                </button>
                {!pdfPaid && pdfAvailable && pdfPrice !== null && <p className="mt-2 text-xs text-ink/60">Si agotas tu cupo podrás comprar esta historieta por US${(pdfPrice / 100).toFixed(2)} (nunca se cobra automáticamente).</p>}
                <p className="mt-2 text-xs text-ink/60">La generación de PDF no consume tus créditos ni el cupo mensual de imágenes. No incluye el archivo de video.</p>
              </section>
              <section className="frame p-5" aria-labelledby="h-video">
                <h2 id="h-video" className="text-xl font-extrabold">Video animado</h2>
                {limits.monthly.video === 0 ? (
                  <>
                    <p className="mt-1 text-sm text-ink/70">Los videos animados con narración se incluyen desde el plan Pro.</p>
                    <Link href="/precios" className="btn-pop mt-4">Mejorar a Pro</Link>
                  </>
                ) : (
                  <>
                    <p className="mt-1 text-sm text-ink/70">Une las viñetas con imagen en un video con movimiento suave, fundidos, textos y narración. Se graba en tu dispositivo en tiempo real. Este mes: {quota("video")} videos.</p>
                    <div className="mt-3 flex flex-wrap items-center gap-3 text-sm">
                      <label className="flex items-center gap-1">Formato
                        <select className="field !w-auto !py-1" value={videoOrientation} disabled={videoBusy} onChange={(e) => setVideoOrientation(e.target.value as VideoOrientation)}>
                          <option value="landscape">Horizontal 16:9</option><option value="portrait">Vertical 9:16 (móvil)</option>
                        </select>
                      </label>
                      <label className="flex items-center gap-1"><input type="checkbox" checked={narrate && limits.monthly.voice > 0} disabled={videoBusy || limits.monthly.voice === 0} onChange={(e) => setNarrate(e.target.checked)} />Narración con voz (las viñetas sin voz usan 1 del cupo)</label>
                    </div>
                    <div className="mt-4 flex flex-wrap gap-2">
                      <button className="btn-pop" onClick={startVideo} disabled={videoBusy}>
                        {videoBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Film className="h-4 w-4" />}{videoBusy ? "Creando video…" : "Crear video"}
                      </button>
                      {videoBusy && <button className="btn-ghost" onClick={() => { videoStop.current.stopped = true; }}>Detener</button>}
                    </div>
                    {videoProgress && <p className="mt-2 text-sm font-semibold" aria-live="polite">{videoProgress}</p>}
                    {video && (
                      <div className="mt-4">
                        <video src={video.url} controls playsInline className="max-h-[60vh] w-full rounded-lg border-[3px] border-ink bg-black" />
                        <button className="btn-ghost mt-2" onClick={() => downloadVideo(video.result, comic.title)}><Download className="h-4 w-4" />Descargar video ({video.result.ext.toUpperCase()})</button>
                      </div>
                    )}
                  </>
                )}
              </section>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
