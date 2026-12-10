import { useState } from "react";
import { Text } from "react-native";
import { router } from "expo-router";
import { Button, Card, Chip, Field, Label, Notice, Row, Screen, Subtitle } from "@/components/ui";
import { colors } from "@/components/theme";
import { VerifyEmailBanner } from "@/components/VerifyEmailBanner";
import { api, AI_TIMEOUT, ApiError, errMsg } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { STYLES, isUnlimited, type ComicData, type StoryResult } from "@/lib/types";
import { serializeBook, type PanelCount } from "@/lib/book";
import { chapterFromPlan, newBook, planChapter } from "@/lib/generate";

type Mode = "comic" | "book";

export default function Create() {
  const { me, refresh } = useAuth();
  const [mode, setMode] = useState<Mode>("comic");
  const [idea, setIdea] = useState("");
  const [style, setStyle] = useState("comic");
  const [panels, setPanels] = useState(6);
  const [pages, setPages] = useState(2);
  const [perPage, setPerPage] = useState<PanelCount>(4);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const storyLimit = me?.limits?.monthly.story;
  const storyUsed = me?.usage?.story ?? 0;
  const noStories = !isUnlimited(storyLimit) && storyLimit !== undefined && storyUsed >= storyLimit;
  const maxPanels = Math.min(24, me?.limits?.panelsPerComic ?? 12);

  async function create() {
    if (idea.trim().length < 10) return setError("Cuéntame tu idea con al menos una frase (10 caracteres).");
    setBusy(true); setError(null);
    try {
      let comic: ComicData;
      if (mode === "comic") {
        setProgress("Escribiendo el guion…");
        const s = await api<StoryResult>("POST", "/api/ai/story", { idea: idea.trim(), style, panelCount: panels, language: "español" }, { timeoutMs: AI_TIMEOUT });
        setProgress("Guardando tu historieta…");
        comic = await api<ComicData>("POST", "/api/comics", {
          title: s.title.slice(0, 120) || "Mi historieta", synopsis: s.synopsis.slice(0, 2000), style, story: idea.trim(),
          settings: { language: "español" },
          panels: s.panels.map((p) => ({ caption: p.caption, dialogue: p.dialogue, prompt: p.prompt, imageUrl: null, voiceUrl: null })),
        });
      } else {
        const plan = await planChapter(idea.trim(), pages, perPage, "español", setProgress);
        setProgress("Guardando tu libro…");
        const chapter = chapterFromPlan(plan, 1, idea.trim(), perPage, "");
        comic = await api<ComicData>("POST", "/api/comics", {
          title: plan.title.slice(0, 120) || "Mi libro", synopsis: chapter.summary.slice(0, 2000), style,
          story: serializeBook(newBook(chapter, perPage)), settings: { language: "español" }, panels: [],
        });
      }
      refresh().catch(() => {});
      setIdea("");
      router.push({ pathname: "/comic/[id]", params: { id: String(comic.id), fresh: "1" } });
    } catch (e) {
      setError(e instanceof ApiError && e.status === 402 ? `${e.message} Mejora tu plan desde la web o espera al próximo mes.` : errMsg(e));
    } finally { setBusy(false); setProgress(null); }
  }

  return (
    <Screen>
      <Subtitle>Escribe tu idea y la IA prepara el guion. Después ilustras y editas cada viñeta.</Subtitle>
      <VerifyEmailBanner />
      {noStories ? <Notice kind="error">Usaste tus {storyLimit} guiones con IA de este mes. Se renuevan el día 1.</Notice> : null}
      {error ? <Notice kind="error">{error}</Notice> : null}
      {progress ? <Notice>{progress}</Notice> : null}

      <Label>Formato</Label>
      <Row style={{ marginBottom: 14 }}>
        <Chip label="Historieta" active={mode === "comic"} onPress={() => setMode("comic")} />
        <Chip label="Libro por capítulos" active={mode === "book"} onPress={() => setMode("book")} />
      </Row>

      <Field label="Tu idea" value={idea} onChangeText={setIdea} multiline maxLength={1800}
        placeholder="Ej.: Tropi, una palmera con corona de cocos, busca el tesoro perdido de la isla con su amigo el cangrejo." />

      <Label>Estilo</Label>
      <Row style={{ marginBottom: 14 }}>
        {STYLES.map((s) => <Chip key={s.id} label={s.name} active={style === s.id} onPress={() => setStyle(s.id)} />)}
      </Row>

      {mode === "comic" ? (
        <>
          <Label>Viñetas</Label>
          <Row style={{ marginBottom: 18 }}>
            {[4, 6, 8, 12].filter((n) => n <= maxPanels).map((n) => <Chip key={n} label={String(n)} active={panels === n} onPress={() => setPanels(n)} />)}
          </Row>
        </>
      ) : (
        <>
          <Label>Páginas del capítulo 1</Label>
          <Row style={{ marginBottom: 14 }}>
            {[1, 2, 3, 4].map((n) => <Chip key={n} label={String(n)} active={pages === n} onPress={() => setPages(n)} />)}
          </Row>
          <Label>Viñetas por página</Label>
          <Row style={{ marginBottom: 18 }}>
            {([4, 6, 8] as const).map((n) => <Chip key={n} label={String(n)} active={perPage === n} onPress={() => setPerPage(n)} />)}
          </Row>
        </>
      )}

      <Button title={mode === "comic" ? "Crear historieta" : "Crear libro"} onPress={create} busy={busy} disabled={noStories} />
      <Card style={{ marginTop: 18 }}>
        <Text style={{ color: colors.muted, lineHeight: 20 }}>
          Crear el guion usa 1 guion con IA{mode === "book" && pages * perPage > 24 ? " por cada tramo de 24 viñetas" : ""}. Las imágenes se generan después, una por viñeta, y solo se descuentan si salen bien.
        </Text>
      </Card>
    </Screen>
  );
}
