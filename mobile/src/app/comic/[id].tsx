import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Linking, Text, View } from "react-native";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { Image } from "expo-image";
import Ionicons from "@expo/vector-icons/Ionicons";
import { createAudioPlayer, type AudioPlayer } from "expo-audio";
import { Button, Card, Chip, Field, Label, Loading, Notice, Row, Screen } from "@/components/ui";
import { PanelCard } from "@/components/PanelCard";
import { colors } from "@/components/theme";
import { api, AI_TIMEOUT, ApiError, errMsg } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { mediaUrl } from "@/lib/config";
import { pickAndUploadImage } from "@/lib/media";
import { describeQuota, exportPdf, shareFile } from "@/lib/pdf";
import {
  bookShots, continuityContext, currentCharacters, parseBook, serializeBook,
  type BookV2, type Chapter, type Panel, type Shot,
} from "@/lib/book";
import { chapterFromPlan, planChapter } from "@/lib/generate";
import { STYLES, type ComicData, type PanelData } from "@/lib/types";

type SaveState = "saved" | "dirty" | "saving" | "error";
type Busy = Record<string, "image" | "voice" | undefined>;

const PDF_DENIED = "Para elegir fotos, permite el acceso en Ajustes → ComicKlu → Fotos.";

export default function Editor() {
  const { id, fresh } = useLocalSearchParams<{ id: string; fresh?: string }>();
  const comicId = Number(id);
  const { me, refresh } = useAuth();
  const [comic, setComic] = useState<ComicData | null>(null);
  const [book, setBook] = useState<BookV2 | null>(null);
  const [chapterIdx, setChapterIdx] = useState(0);
  const [save, setSave] = useState<SaveState>("saved");
  const [busy, setBusy] = useState<Busy>({});
  const [notice, setNotice] = useState<{ kind: "info" | "error" | "ok"; text: string } | null>(
    fresh ? { kind: "ok", text: "Guion listo. Pulsa «Ilustrar viñetas sin imagen» o ilustra cada viñeta por separado." } : null,
  );
  const [loadError, setLoadError] = useState<string | null>(null);
  const [batch, setBatch] = useState<string | null>(null);
  const [pdfBusy, setPdfBusy] = useState<string | null>(null);
  const [newIdea, setNewIdea] = useState("");
  const [chapterBusy, setChapterBusy] = useState<string | null>(null);
  const stopRef = useRef(false);
  const latest = useRef<{ comic: ComicData | null; book: BookV2 | null }>({ comic: null, book: null });
  latest.current = { comic, book };
  const player = useRef<AudioPlayer | null>(null);

  // ---------- carga ----------
  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const c = await api<ComicData>("GET", `/api/comics/${comicId}`);
      setComic(c); setBook(parseBook(c.story)); setSave("saved");
    } catch (e) { setLoadError(errMsg(e)); }
  }, [comicId]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => () => { player.current?.remove(); }, []);

  // ---------- guardado permanente (autoguardado) ----------
  const saving = useRef<Promise<void> | null>(null);
  const doSave = useCallback(async () => {
    const { comic: c, book: b } = latest.current;
    if (!c) return;
    setSave("saving");
    const firstImage = b ? bookShots(b).find((s) => s.image)?.image ?? null : c.panels.find((p) => p.imageUrl)?.imageUrl ?? null;
    const body = {
      title: c.title.trim() || "Sin título", synopsis: c.synopsis, style: c.style, settings: c.settings,
      story: b ? serializeBook(b) : c.story, coverUrl: c.coverUrl ?? firstImage,
      panels: c.panels.map((p) => ({ imageUrl: p.imageUrl, caption: p.caption, dialogue: p.dialogue, prompt: p.prompt, voiceUrl: p.voiceUrl })),
    };
    const run = api("PUT", `/api/comics/${c.id}`, body).then(() => {
      // Si hubo cambios mientras se guardaba, queda pendiente otro guardado.
      setSave((s) => (latest.current.comic === c && latest.current.book === b ? "saved" : "dirty"));
      if (!c.coverUrl && firstImage) setComic((x) => (x ? { ...x, coverUrl: firstImage } : x));
    }).catch((e) => {
      setSave("error");
      setNotice({ kind: "error", text: `No se pudo guardar: ${errMsg(e)}` });
    });
    saving.current = run;
    await run;
  }, []);

  useEffect(() => {
    if (save !== "dirty") return;
    const t = setTimeout(() => { doSave(); }, 1500);
    return () => clearTimeout(t);
  }, [save, comic, book, doSave]);

  // Al salir del editor se guarda lo pendiente.
  const latestSaveState = useRef<SaveState>("saved");
  latestSaveState.current = save;
  useEffect(() => () => { if (latestSaveState.current !== "saved") doSave(); }, [doSave]);

  const flush = async () => {
    if (saving.current) await saving.current;
    if (latestSaveState.current !== "saved") await doSave();
  };

  const touchComic = (fn: (c: ComicData) => ComicData) => { setComic((c) => (c ? fn(c) : c)); setSave("dirty"); };
  const touchBook = (fn: (b: BookV2) => BookV2) => { setBook((b) => (b ? fn(b) : b)); setSave("dirty"); };

  // ---------- helpers ----------
  const fail = (e: unknown, prefix = "") => {
    const quota = e instanceof ApiError && e.status === 402;
    setNotice({ kind: "error", text: `${prefix}${errMsg(e)}${quota ? " Los cupos se renuevan el día 1 de cada mes; también puedes mejorar tu plan desde la web." : ""}` });
  };
  const setBusyFor = (key: string, v: "image" | "voice" | undefined) => setBusy((b) => ({ ...b, [key]: v }));
  const language = comic?.settings.language || "español";
  const reference = comic?.settings.characterReferenceUrl;

  async function playVoice(url: string | null | undefined) {
    const uri = mediaUrl(url ?? null);
    if (!uri) return;
    try {
      if (!player.current) player.current = createAudioPlayer({ uri });
      else player.current.replace({ uri });
      player.current.play();
    } catch { setNotice({ kind: "error", text: "No se pudo reproducir la narración." }); }
  }

  async function pickInto(apply: (url: string) => void) {
    try {
      const r = await pickAndUploadImage();
      if ("denied" in r) {
        Alert.alert("Acceso a fotos", PDF_DENIED, [{ text: "Cancelar", style: "cancel" }, { text: "Abrir Ajustes", onPress: () => Linking.openSettings() }]);
        return;
      }
      if ("url" in r) apply(r.url);
    } catch (e) { fail(e, "Imagen no subida: "); }
  }

  // ---------- historieta clásica ----------
  const setPanel = (i: number, patch: Partial<PanelData>) => touchComic((c) => ({ ...c, panels: c.panels.map((p, k) => (k === i ? { ...p, ...patch } : p)) }));

  async function illustrateClassic(i: number): Promise<boolean> {
    const c = latest.current.comic;
    const p = c?.panels[i];
    if (!c || !p) return false;
    if ((p.prompt || "").trim().length < 3) { setNotice({ kind: "error", text: "Describe la escena de la viñeta antes de ilustrarla." }); return false; }
    setBusyFor(`c${i}`, "image");
    try {
      await flush(); // el servidor lee la referencia de personaje del cómic guardado
      const { url } = await api<{ url: string }>("POST", "/api/ai/image", {
        prompt: p.prompt, style: c.style, palette: c.settings.palette || undefined, orientation: "landscape", comicId: c.id,
      }, { timeoutMs: AI_TIMEOUT });
      setPanel(i, { imageUrl: url });
      return true;
    } catch (e) { fail(e, `Viñeta ${i + 1} sin ilustrar: `); return false; }
    finally { setBusyFor(`c${i}`, undefined); }
  }

  async function narrateClassic(i: number) {
    const p = latest.current.comic?.panels[i];
    const text = [p?.caption, p?.dialogue].filter(Boolean).join(". ").slice(0, 1200);
    if (!text) return setNotice({ kind: "error", text: "Escribe una narración o un diálogo para narrar." });
    setBusyFor(`c${i}`, "voice");
    try {
      const { url } = await api<{ url: string }>("POST", "/api/ai/voice", { text, voice: "nova", language }, { timeoutMs: AI_TIMEOUT });
      setPanel(i, { voiceUrl: url });
      playVoice(url);
    } catch (e) { fail(e, "Narración no creada: "); }
    finally { setBusyFor(`c${i}`, undefined); refresh().catch(() => {}); }
  }

  function movePanel(i: number, d: -1 | 1) {
    touchComic((c) => {
      const j = i + d;
      if (j < 0 || j >= c.panels.length) return c;
      const panels = [...c.panels];
      [panels[i], panels[j]] = [panels[j], panels[i]];
      return { ...c, panels };
    });
  }

  function deletePanel(i: number) {
    Alert.alert("Eliminar viñeta", "Se quitará la viñeta y sus textos.", [
      { text: "Cancelar", style: "cancel" },
      { text: "Eliminar", style: "destructive", onPress: () => touchComic((c) => ({ ...c, panels: c.panels.filter((_, k) => k !== i) })) },
    ]);
  }

  // ---------- libro por capítulos ----------
  const patchBookPanel = (chapterId: string, pageId: string, panelId: string, fn: (p: Panel) => Panel) =>
    touchBook((b) => ({
      ...b,
      chapters: b.chapters.map((ch) => ch.id !== chapterId ? ch : {
        ...ch,
        pages: ch.pages.map((pg) => pg.id !== pageId || pg.kind !== "panels" ? pg : { ...pg, panels: pg.panels.map((p) => (p.id === panelId ? fn(p) : p)) }),
      }),
    }));

  const findBookPanel = (chapterId: string, pageId: string, panelId: string) => {
    const ch = latest.current.book?.chapters.find((c) => c.id === chapterId);
    const pg = ch?.pages.find((p) => p.id === pageId);
    return { ch, panel: pg?.kind === "panels" ? pg.panels.find((p) => p.id === panelId) : undefined };
  };

  async function illustrateBook(chapterId: string, pageId: string, panelId: string): Promise<boolean> {
    const b = latest.current.book;
    const { ch, panel } = findBookPanel(chapterId, pageId, panelId);
    if (!b || !panel || !ch) return false;
    if (panel.scene.trim().length < 8) { setNotice({ kind: "error", text: "Describe la escena (mínimo 8 caracteres) antes de ilustrar." }); return false; }
    setBusyFor(panelId, "image");
    try {
      const { url } = await api<{ url: string }>("POST", "/api/ai/panel", {
        scene: panel.scene, characters: ch.characters || currentCharacters(b), style: latest.current.comic?.style ?? "comic",
        panelCount: b.panelCount, referenceUrl: reference || undefined,
      }, { timeoutMs: AI_TIMEOUT });
      // Solo se reemplaza cuando la nueva imagen llegó bien; la anterior queda para «Anterior».
      patchBookPanel(chapterId, pageId, panelId, (p) => ({ ...p, image: url, previous: p.image ? [...(p.previous || []), p.image].slice(-3) : p.previous }));
      return true;
    } catch (e) { fail(e, "Viñeta sin ilustrar: "); return false; }
    finally { setBusyFor(panelId, undefined); }
  }

  function restoreBook(chapterId: string, pageId: string, panelId: string) {
    patchBookPanel(chapterId, pageId, panelId, (p) => {
      const prev = [...(p.previous || [])];
      const last = prev.pop();
      if (!last) return p;
      return { ...p, image: last, previous: p.image ? [...prev, p.image].slice(-3) : prev };
    });
  }

  async function narrateBook(chapterId: string, pageId: string, panelId: string) {
    const { panel } = findBookPanel(chapterId, pageId, panelId);
    const text = panel?.text.trim().slice(0, 1200);
    if (!text) return setNotice({ kind: "error", text: "Escribe el texto de la viñeta para narrarlo." });
    setBusyFor(panelId, "voice");
    try {
      const { url } = await api<{ url: string }>("POST", "/api/ai/voice", { text, voice: "nova", language }, { timeoutMs: AI_TIMEOUT });
      patchBookPanel(chapterId, pageId, panelId, (p) => ({ ...p, voice: url, voiceText: text }));
      playVoice(url);
    } catch (e) { fail(e, "Narración no creada: "); }
    finally { setBusyFor(panelId, undefined); refresh().catch(() => {}); }
  }

  async function addChapter() {
    const b = latest.current.book;
    if (!b) return;
    if (newIdea.trim().length < 10) return setNotice({ kind: "error", text: "Describe qué pasa en el nuevo capítulo (mínimo 10 caracteres)." });
    setChapterBusy("Preparando…");
    try {
      const chars = currentCharacters(b);
      const idea = `${newIdea.trim()}${chars ? `\nRecurring characters (keep identical): ${chars.slice(0, 400)}` : ""}${continuityContext(b)}`;
      const plan = await planChapter(idea, 2, b.panelCount, language, setChapterBusy);
      const ch = chapterFromPlan(plan, b.chapters.length + 1, newIdea.trim(), b.panelCount, chars);
      touchBook((x) => ({ ...x, chapters: [...x.chapters, ch] }));
      setChapterIdx(b.chapters.length);
      setNewIdea("");
      setNotice({ kind: "ok", text: `${ch.title} listo. Ilustra sus viñetas cuando quieras.` });
    } catch (e) { fail(e, "Capítulo no creado: "); }
    finally { setChapterBusy(null); refresh().catch(() => {}); }
  }

  function renameChapter(chapterId: string, title: string) {
    touchBook((b) => ({ ...b, chapters: b.chapters.map((c) => (c.id === chapterId ? { ...c, title } : c)) }));
  }

  // ---------- ilustrar en lote ----------
  async function illustrateMissing() {
    const c = latest.current.comic;
    if (!c) return;
    stopRef.current = false;
    const targets: (() => Promise<boolean>)[] = [];
    if (book) {
      const ch = book.chapters[chapterIdx];
      ch?.pages.forEach((pg) => { if (pg.kind === "panels") pg.panels.forEach((p) => { if (!p.image) targets.push(() => illustrateBook(ch.id, pg.id, p.id)); }); });
    } else {
      c.panels.forEach((p, i) => { if (!p.imageUrl) targets.push(() => illustrateClassic(i)); });
    }
    if (!targets.length) return setNotice({ kind: "info", text: "Todas las viñetas ya tienen ilustración." });
    let ok = 0;
    for (let k = 0; k < targets.length; k++) {
      if (stopRef.current) break;
      setBatch(`Ilustrando ${k + 1} de ${targets.length}…`);
      if (await targets[k]()) ok++;
      else break; // si falla (p. ej. cupo agotado) no se sigue intentando
    }
    setBatch(null);
    refresh().catch(() => {});
    if (ok) setNotice({ kind: ok === targets.length ? "ok" : "info", text: `${ok} de ${targets.length} viñetas ilustradas. Las que fallan no se descuentan.` });
  }

  // ---------- exportar ----------
  const shots = (): Shot[] => {
    const c = latest.current.comic;
    if (!c) return [];
    const b = latest.current.book;
    if (b) return bookShots(b);
    return c.panels.map((p, i) => ({ key: String(i), chapter: c.title, image: p.imageUrl, caption: p.caption, dialogue: p.dialogue, voice: p.voiceUrl }));
  };

  async function pdf() {
    const c = latest.current.comic;
    if (!c) return;
    setPdfBusy("Comprobando tu cupo…");
    try {
      await flush();
      const { file, auth } = await exportPdf({
        comicId: c.id, source: book ? "generator" : "studio", title: c.title, synopsis: c.synopsis, coverUrl: c.coverUrl,
        shots: shots(), onProgress: setPdfBusy,
      });
      refresh().catch(() => {});
      setNotice({ kind: "ok", text: `${describeQuota(auth)} Guardado en Descargas y en la app Archivos.` });
      await shareFile(file.uri, "application/pdf", c.title);
    } catch (e) { fail(e, "PDF no creado: "); }
    finally { setPdfBusy(null); }
  }

  // ---------- render ----------
  if (loadError) return <Screen><Notice kind="error">{loadError}</Notice><Button title="Reintentar" onPress={load} /></Screen>;
  if (!comic) return <Loading text="Abriendo historieta…" />;

  const saveLabel = { saved: "Guardado", dirty: "Sin guardar", saving: "Guardando…", error: "Error al guardar" }[save];
  const chapter: Chapter | undefined = book?.chapters[chapterIdx];
  const isPremium = me?.effectivePlan === "premium" || me?.user?.role === "admin";

  return (
    <>
      <Stack.Screen options={{
        title: comic.title || "Editor",
        headerRight: () => (
          <Row>
            <Text style={{ color: save === "error" ? colors.red : colors.muted, fontSize: 13 }} onPress={save === "error" ? doSave : undefined}>{saveLabel}</Text>
            <Ionicons name="play-circle" size={30} color={colors.ink} accessibilityLabel="Ver video animado"
              onPress={async () => { await flush(); router.push({ pathname: "/play/[id]", params: { id: String(comic.id) } }); }} />
          </Row>
        ),
      }} />
      <Screen>
        {notice ? <Notice kind={notice.kind}>{notice.text}</Notice> : null}
        {batch ? <Notice>{batch}</Notice> : null}

        <Field label="Título" value={comic.title} onChangeText={(t) => touchComic((c) => ({ ...c, title: t.slice(0, 120) }))} />
        <Field label="Sinopsis" value={comic.synopsis} onChangeText={(t) => touchComic((c) => ({ ...c, synopsis: t.slice(0, 2000) }))} multiline />
        <Label>Estilo de dibujo</Label>
        <Row style={{ marginBottom: 14 }}>
          {STYLES.map((s) => <Chip key={s.id} label={s.name} active={comic.style === s.id} onPress={() => touchComic((c) => ({ ...c, style: s.id }))} />)}
        </Row>

        <Card>
          <Text style={{ fontWeight: "800", color: colors.ink, marginBottom: 6 }}>Personaje de referencia</Text>
          {isPremium ? (
            <>
              <Text style={{ color: colors.muted, marginBottom: 10 }}>La IA usa esta imagen para que tu protagonista se vea igual en todas las viñetas y capítulos.</Text>
              {reference ? <Image source={{ uri: mediaUrl(reference)! }} style={{ width: 120, height: 120, borderRadius: 10, marginBottom: 10 }} contentFit="cover" /> : null}
              <Field label="Nombre" value={comic.settings.characterName ?? ""} onChangeText={(t) => touchComic((c) => ({ ...c, settings: { ...c.settings, characterName: t.slice(0, 80) } }))} placeholder="Tropi" />
              <Field label="Descripción visual" value={comic.settings.characterDescription ?? ""} multiline
                onChangeText={(t) => touchComic((c) => ({ ...c, settings: { ...c.settings, characterDescription: t.slice(0, 600) } }))}
                placeholder="Palmera con corona de hojas verdes y cocos, ojos grandes, sonrisa amable." />
              <Row>
                <Button small variant="secondary" title={reference ? "Cambiar imagen" : "Elegir imagen"} onPress={() => pickInto((url) => touchComic((c) => ({ ...c, settings: { ...c.settings, characterReferenceUrl: url } })))} />
                {reference ? <Button small variant="ghost" title="Quitar" onPress={() => touchComic((c) => { const { characterReferenceUrl: _r, ...rest } = c.settings; return { ...c, settings: rest }; })} /> : null}
              </Row>
            </>
          ) : (
            <Text style={{ color: colors.muted }}>Disponible en Premium. Mientras tanto, describe a tu personaje igual en cada escena para mantener su aspecto.</Text>
          )}
        </Card>

        <Row style={{ marginBottom: 14 }}>
          <Button title={batch ? "Detener" : "Ilustrar viñetas sin imagen"} variant={batch ? "secondary" : "primary"}
            onPress={batch ? () => { stopRef.current = true; } : illustrateMissing} icon={<Ionicons name="color-wand" size={18} color={colors.ink} />} />
          <Button title={pdfBusy ?? "Descargar PDF"} variant="secondary" busy={!!pdfBusy} onPress={pdf} icon={<Ionicons name="document-text-outline" size={18} color={colors.ink} />} />
        </Row>

        {book ? (
          <>
            <Label>Capítulos</Label>
            <Row style={{ marginBottom: 12 }}>
              {book.chapters.map((c, i) => <Chip key={c.id} label={c.title || `Capítulo ${i + 1}`} active={i === chapterIdx} onPress={() => setChapterIdx(i)} />)}
            </Row>
            {chapter ? (
              <>
                <Field label="Título del capítulo" value={chapter.title} onChangeText={(t) => renameChapter(chapter.id, t.slice(0, 120))} />
                {chapter.pages.map((pg, pi) => (
                  <View key={pg.id}>
                    <Text style={{ fontWeight: "800", color: colors.inkSoft, marginVertical: 8 }}>Página {pi + 1}</Text>
                    {pg.kind === "panels" ? pg.panels.map((p, k) => (
                      <PanelCard
                        key={p.id} index={k} image={p.image} busy={busy[p.id] ?? null}
                        texts={[{
                          label: p.kind === "speech" ? "Diálogo" : "Narración", kind: p.kind, value: p.text,
                          placeholder: p.kind === "speech" ? "Tropi: ¡Mira, un mapa!" : "Esa mañana, la isla despertó distinta…",
                          onChange: (t) => patchBookPanel(chapter.id, pg.id, p.id, (x) => ({ ...x, text: t.slice(0, 1000) })),
                        }]}
                        extra={
                          <Row style={{ marginBottom: 10 }}>
                            <Chip label="Diálogo" active={p.kind === "speech"} onPress={() => patchBookPanel(chapter.id, pg.id, p.id, (x) => ({ ...x, kind: "speech" }))} />
                            <Chip label="Narración" active={p.kind === "caption"} onPress={() => patchBookPanel(chapter.id, pg.id, p.id, (x) => ({ ...x, kind: "caption" }))} />
                          </Row>
                        }
                        scene={p.scene}
                        onScene={(t) => patchBookPanel(chapter.id, pg.id, p.id, (x) => ({ ...x, scene: t.slice(0, 1200) }))}
                        onGenerate={() => illustrateBook(chapter.id, pg.id, p.id)}
                        onPick={() => pickInto((url) => patchBookPanel(chapter.id, pg.id, p.id, (x) => ({ ...x, image: url, previous: x.image ? [...(x.previous || []), x.image].slice(-3) : x.previous })))}
                        onRestore={p.previous?.length ? () => restoreBook(chapter.id, pg.id, p.id) : undefined}
                        onVoice={() => narrateBook(chapter.id, pg.id, p.id)}
                        hasVoice={!!p.voice && p.voiceText === p.text}
                        onPlayVoice={() => playVoice(p.voice)}
                      />
                    )) : pg.kind === "image" ? (
                      <Card>
                        <Image source={{ uri: mediaUrl(pg.url)! }} style={{ width: "100%", aspectRatio: 0.7 }} contentFit="contain" />
                        {pg.lettering.map((t, li) => (
                          <Field key={li} label={`Texto ${li + 1}`} value={t} multiline
                            onChangeText={(v) => touchBook((b) => ({ ...b, chapters: b.chapters.map((c) => c.id !== chapter.id ? c : { ...c, pages: c.pages.map((x) => x.id === pg.id && x.kind === "image" ? { ...x, lettering: x.lettering.map((l, j) => (j === li ? v.slice(0, 1000) : l)) } : x) }) }))} />
                        ))}
                      </Card>
                    ) : (
                      <Card>
                        <Field label={pg.role === "end" ? "Página final" : "Portadilla"} value={pg.title}
                          onChangeText={(v) => touchBook((b) => ({ ...b, chapters: b.chapters.map((c) => c.id !== chapter.id ? c : { ...c, pages: c.pages.map((x) => x.id === pg.id && x.kind === "text" ? { ...x, title: v.slice(0, 120) } : x) }) }))} />
                      </Card>
                    )}
                  </View>
                ))}
              </>
            ) : null}
            <Card style={{ marginTop: 8 }}>
              <Text style={{ fontWeight: "800", color: colors.ink, marginBottom: 6 }}>Nuevo capítulo</Text>
              <Text style={{ color: colors.muted, marginBottom: 10 }}>La IA continúa desde los capítulos anteriores y conserva la hoja de personajes para que se vean igual.</Text>
              <Field value={newIdea} onChangeText={setNewIdea} multiline placeholder="Tropi y el cangrejo encuentran una cueva bajo la cascada…" maxLength={1200} />
              <Button title={chapterBusy ?? "Crear capítulo con IA"} busy={!!chapterBusy} onPress={addChapter} />
            </Card>
          </>
        ) : (
          <>
            {comic.panels.map((p, i) => (
              <PanelCard
                key={`${i}-${comic.panels.length}`} index={i} image={p.imageUrl} busy={busy[`c${i}`] ?? null}
                texts={[
                  { label: "Narración", kind: "caption", value: p.caption, placeholder: "Esa mañana, la isla despertó distinta…", onChange: (t) => setPanel(i, { caption: t.slice(0, 1000) }) },
                  { label: "Diálogo", kind: "speech", value: p.dialogue, placeholder: "Tropi: ¡Mira, un mapa!", onChange: (t) => setPanel(i, { dialogue: t.slice(0, 1000) }) },
                ]}
                scene={p.prompt}
                onScene={(t) => setPanel(i, { prompt: t.slice(0, 1500) })}
                onGenerate={() => illustrateClassic(i)}
                onPick={() => pickInto((url) => setPanel(i, { imageUrl: url }))}
                onVoice={() => narrateClassic(i)}
                hasVoice={!!p.voiceUrl}
                onPlayVoice={() => playVoice(p.voiceUrl)}
                onUp={i > 0 ? () => movePanel(i, -1) : undefined}
                onDown={i < comic.panels.length - 1 ? () => movePanel(i, 1) : undefined}
                onDelete={() => deletePanel(i)}
              />
            ))}
            <Button variant="secondary" title="Agregar viñeta" icon={<Ionicons name="add" size={18} color={colors.ink} />}
              onPress={() => touchComic((c) => ({ ...c, panels: [...c.panels, { imageUrl: null, caption: "", dialogue: "", prompt: "", voiceUrl: null }] }))} />
          </>
        )}
      </Screen>
    </>
  );
}

