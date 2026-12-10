import { useCallback, useEffect, useRef, useState } from "react";
import { Alert, Animated, Easing, Pressable, Text, View, useWindowDimensions } from "react-native";
import { router, useLocalSearchParams } from "expo-router";
import { Image } from "expo-image";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Ionicons from "@expo/vector-icons/Ionicons";
import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from "expo-audio";
import { useVideoPlayer, VideoView } from "expo-video";
import { File, Paths } from "expo-file-system";
import { Asset, requestPermissionsAsync } from "expo-media-library";
import { Loading } from "@/components/ui";
import { colors } from "@/components/theme";
import { api, errMsg } from "@/lib/api";
import { mediaUrl } from "@/lib/config";
import { bookShots, parseBook, type Shot } from "@/lib/book";
import { shareFile } from "@/lib/pdf";
import type { ComicData } from "@/lib/types";

interface RenderRow { id: number; status: "queued" | "processing" | "done" | "failed"; url: string | null; error: string | null }

/** Duración de una toma sin voz: proporcional al texto (lectura cómoda), entre 3,5 y 9 s. */
const readingMs = (s: Shot) => Math.min(9000, Math.max(3500, (s.caption.length + s.dialogue.length) * 55));

/**
 * Video animado nativo: cada viñeta con movimiento de cámara lento (Ken Burns), subtítulos legibles
 * (separados de la ilustración) y la narración de voz cuando existe. Funciona sin conexión a internet
 * una vez cargadas las imágenes y no consume cupo (es una reproducción, no una exportación).
 */
export default function Player() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const [comic, setComic] = useState<ComicData | null>(null);
  const [shots, setShots] = useState<Shot[]>([]);
  const [index, setIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mp4, setMp4] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const [showMp4, setShowMp4] = useState(false);
  const zoom = useRef(new Animated.Value(1)).current;
  const audio = useRef<AudioPlayer | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setAudioModeAsync({ playsInSilentMode: true }).catch(() => {});
    api<ComicData>("GET", `/api/comics/${id}`).then((c) => {
      setComic(c);
      const b = parseBook(c.story);
      const list: Shot[] = b ? bookShots(b) : c.panels.map((p, i): Shot => ({ key: String(i), chapter: c.title, image: p.imageUrl, caption: p.caption, dialogue: p.dialogue, voice: p.voiceUrl }));
      setShots(list.filter((s) => s.image || s.title));
    }).catch((e) => setError(errMsg(e)));
    // Videos MP4 ya renderizados por el servidor (si el despliegue lo permite).
    api<RenderRow[]>("GET", `/api/comics/${id}/renders`).then((r) => setMp4(r.find((x) => x.status === "done" && x.url)?.url ?? null)).catch(() => {});
    return () => { audio.current?.remove(); if (timer.current) clearTimeout(timer.current); };
  }, [id]);

  const next = useCallback(() => setIndex((i) => i + 1), []);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    audio.current?.pause();
    const shot = shots[index];
    if (!shot || !playing) return;
    const ms = readingMs(shot);
    zoom.setValue(1);
    Animated.timing(zoom, { toValue: 1.12, duration: ms + 2000, easing: Easing.linear, useNativeDriver: true }).start();
    const voice = mediaUrl(shot.voice ?? null);
    if (voice) {
      if (!audio.current) audio.current = createAudioPlayer({ uri: voice });
      else audio.current.replace({ uri: voice });
      const sub = audio.current.addListener("playbackStatusUpdate", (st) => { if (st.didJustFinish) { sub.remove(); timer.current = setTimeout(next, 600); } });
      audio.current.play();
      timer.current = setTimeout(next, 60_000); // seguridad si el audio no avisa
      return () => sub.remove();
    }
    timer.current = setTimeout(next, ms);
  }, [index, playing, shots, next, zoom]);

  async function exportVideo() {
    if (!mp4) {
      Alert.alert("Exportar video",
        "En la app puedes ver tu historieta como video animado con narración. Para descargar el archivo MP4 usa «Crear video» en comicklu.vercel.app (Pro y Premium). La exportación MP4 directa desde el iPhone llegará en la próxima versión.");
      return;
    }
    setExporting(true);
    try {
      const dest = new File(Paths.cache, `comicklu-${id}.mp4`);
      const f = await File.downloadFileAsync(mediaUrl(mp4)!, dest, { idempotent: true });
      Alert.alert("Video listo", "¿Qué quieres hacer?", [
        { text: "Guardar en Fotos", onPress: async () => {
          const perm = await requestPermissionsAsync(true);
          if (!perm.granted) return Alert.alert("Permiso necesario", "Permite a ComicKlu añadir a Fotos en Ajustes.");
          await Asset.create(f.uri);
          Alert.alert("Guardado", "El video está en tu app Fotos.");
        } },
        { text: "Compartir", onPress: () => shareFile(f.uri, "video/mp4", comic?.title ?? "ComicKlu").catch(() => {}) },
        { text: "Cancelar", style: "cancel" },
      ]);
    } catch (e) { Alert.alert("No se pudo descargar", errMsg(e)); }
    finally { setExporting(false); }
  }

  if (error) return <Centered><Text style={{ color: "#fff", textAlign: "center" }}>{error}</Text><Close top={insets.top} /></Centered>;
  if (!comic) return <Loading text="Preparando video…" />;
  if (!shots.length) return <Centered><Text style={{ color: "#fff", textAlign: "center", padding: 24 }}>Ilustra al menos una viñeta para ver el video.</Text><Close top={insets.top} /></Centered>;

  const done = index >= shots.length;
  const shot = shots[Math.min(index, shots.length - 1)];
  const landscape = width > height;

  return (
    <View style={{ flex: 1, backgroundColor: "#000" }}>
      {done ? (
        <Centered>
          <Text style={{ color: "#fff", fontSize: 28, fontWeight: "900" }}>Fin</Text>
          <Pressable onPress={() => { setIndex(0); setPlaying(true); }} style={{ marginTop: 20 }} accessibilityRole="button">
            <Text style={{ color: colors.yellow, fontSize: 18, fontWeight: "700" }}>Ver de nuevo</Text>
          </Pressable>
        </Centered>
      ) : shot.title !== undefined && !shot.image ? (
        <Centered><Text style={{ color: "#fff", fontSize: 30, fontWeight: "900", textAlign: "center", padding: 24 }}>{shot.title}</Text></Centered>
      ) : (
        <Pressable style={{ flex: 1 }} onPress={() => setPlaying((p) => !p)} accessibilityLabel={playing ? "Pausar" : "Reproducir"}>
          <Animated.View style={{ flex: 1, transform: [{ scale: zoom }] }}>
            <Image source={{ uri: mediaUrl(shot.image)! }} style={{ flex: 1 }} contentFit="contain" transition={500} />
          </Animated.View>
        </Pressable>
      )}

      {!done && (shot.caption || shot.dialogue) && shot.image ? (
        <View pointerEvents="none" style={{ position: "absolute", left: 0, right: 0, bottom: insets.bottom + 70, alignItems: "center", paddingHorizontal: landscape ? 80 : 16 }}>
          {shot.caption ? <Text style={sub(colors.yellow, true)}>{shot.caption}</Text> : null}
          {shot.dialogue ? <Text style={sub("#fff", false)}>{shot.dialogue}</Text> : null}
        </View>
      ) : null}

      <Close top={insets.top} />
      <View style={{ position: "absolute", bottom: insets.bottom + 12, left: 0, right: 0, flexDirection: "row", justifyContent: "center", alignItems: "center", gap: 28 }}>
        <Ctl name="play-skip-back" label="Anterior" onPress={() => setIndex((i) => Math.max(0, i - 1))} />
        <Ctl name={playing && !done ? "pause" : "play"} label={playing ? "Pausar" : "Reproducir"} onPress={() => { if (done) setIndex(0); setPlaying((p) => (done ? true : !p)); }} big />
        <Ctl name="play-skip-forward" label="Siguiente" onPress={() => setIndex((i) => Math.min(shots.length, i + 1))} />
        <Ctl name={exporting ? "hourglass" : "share-outline"} label="Exportar video" onPress={exportVideo} />
      </View>
      <Text style={{ position: "absolute", top: insets.top + 18, left: 20, color: "#bbb" }}>{Math.min(index + 1, shots.length)} / {shots.length}</Text>
      {mp4 && !showMp4 ? (
        <Pressable onPress={() => { setPlaying(false); setShowMp4(true); }} accessibilityRole="button"
          style={{ position: "absolute", top: insets.top + 10, left: 70, backgroundColor: colors.yellow, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 4 }}>
          <Text style={{ fontWeight: "800", color: colors.ink }}>Ver MP4</Text>
        </Pressable>
      ) : null}
      {mp4 && showMp4 ? <Mp4View uri={mediaUrl(mp4)!} top={insets.top} onClose={() => setShowMp4(false)} /> : null}
    </View>
  );
}

/** Reproductor nativo (AVPlayer) del MP4 renderizado, con controles del sistema y pantalla completa. */
function Mp4View({ uri, top, onClose }: { uri: string; top: number; onClose: () => void }) {
  const player = useVideoPlayer(uri, (p) => { p.play(); });
  return (
    <View style={{ position: "absolute", inset: 0, backgroundColor: "#000", justifyContent: "center" }}>
      <VideoView player={player} style={{ width: "100%", aspectRatio: 16 / 9 }} nativeControls fullscreenOptions={{ enable: true }} />
      <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Cerrar video" hitSlop={12}
        style={{ position: "absolute", top: top + 8, left: 16, backgroundColor: "rgba(0,0,0,0.5)", borderRadius: 20, padding: 6 }}>
        <Ionicons name="arrow-back" size={28} color="#fff" />
      </Pressable>
    </View>
  );
}

const sub = (color: string, italic: boolean) => ({
  color, fontSize: 19, fontWeight: "700" as const, fontStyle: italic ? ("italic" as const) : ("normal" as const), textAlign: "center" as const,
  backgroundColor: "rgba(0,0,0,0.72)", paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, marginTop: 6, overflow: "hidden" as const, maxWidth: 720,
});

function Centered({ children }: { children: React.ReactNode }) {
  return <View style={{ flex: 1, backgroundColor: "#000", alignItems: "center", justifyContent: "center" }}>{children}</View>;
}
function Close({ top }: { top: number }) {
  return (
    <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Cerrar" hitSlop={12}
      style={{ position: "absolute", top: top + 8, right: 16, backgroundColor: "rgba(0,0,0,0.5)", borderRadius: 20, padding: 6 }}>
      <Ionicons name="close" size={28} color="#fff" />
    </Pressable>
  );
}
function Ctl({ name, label, onPress, big }: { name: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; big?: boolean }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={10}>
      <Ionicons name={name} size={big ? 54 : 32} color="#fff" />
    </Pressable>
  );
}
