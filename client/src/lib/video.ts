/**
 * Video animado compuesto en el navegador (Fase 6).
 *
 * Vercel no puede alojar un renderizador FFmpeg permanente, así que el video se graba en el dispositivo
 * de la persona: un canvas anima cada viñeta (zoom suave y fundido entre clips), dibuja la rotulación
 * con el mismo código que la vista previa y el PDF, y mezcla la narración con Web Audio.
 * MediaRecorder graba el resultado en MP4 (Safari y Chrome recientes) o WebM (resto).
 * No hay servidor de render ni costos nuevos: el servidor solo autoriza el cupo mensual de videos.
 */
import { drawText, loadImage, streamedMediaUrl, type Rect, type TextKind, type TextSize } from "./book";

export type VideoOrientation = "landscape" | "portrait";

export interface VideoText { text: string; kind: TextKind; size: TextSize; x: number; y: number }

export interface VideoClip {
  /** URL ya resuelta de una imagen, o un canvas compuesto (portada, portadilla, página completa). */
  visual: string | HTMLCanvasElement;
  /** Rotulación dibujada sobre la imagen (no se usa con canvas, que ya la trae). */
  texts?: VideoText[];
  /** URL ya resuelta de la narración de este clip. */
  audio?: string;
  /** Duración mínima en segundos (se alarga si la narración dura más). */
  minDuration?: number;
}

export interface VideoResult { blob: Blob; mime: string; ext: "mp4" | "webm"; seconds: number }

export const VIDEO_SIZE: Record<VideoOrientation, [number, number]> = { landscape: [1280, 720], portrait: [720, 1280] };
const FPS = 30;
const FADE = 0.6;
const TAIL = 0.8; // silencio tras la narración antes de pasar al siguiente clip
const LEAD = 0.35; // la voz empieza un instante después de que aparece la imagen
const MAX_SECONDS = 15 * 60;

const MIME_CANDIDATES = [
  "video/mp4;codecs=avc1.42E01F,mp4a.40.2",
  "video/mp4;codecs=avc1,mp4a",
  "video/mp4",
  "video/webm;codecs=vp9,opus",
  "video/webm;codecs=vp8,opus",
  "video/webm",
];

/** Indica si este navegador puede grabar el video; si no, devuelve el motivo para mostrarlo. */
export function videoSupport(): { ok: true; mime: string } | { ok: false; reason: string } {
  if (typeof window === "undefined" || typeof MediaRecorder === "undefined") {
    return { ok: false, reason: "Este navegador no permite grabar video. Prueba con Chrome, Edge, Firefox o Safari actualizados." };
  }
  if (typeof HTMLCanvasElement.prototype.captureStream !== "function") {
    return { ok: false, reason: "Este navegador no permite grabar el lienzo. Actualiza el navegador o usa otro." };
  }
  const mime = MIME_CANDIDATES.find((m) => MediaRecorder.isTypeSupported?.(m));
  if (!mime) return { ok: false, reason: "Este navegador no admite ningún formato de video compatible (MP4 o WebM)." };
  return { ok: true, mime };
}

/** Duraciones y momentos de inicio de cada clip (función pura, se prueba sin navegador). */
export function timeline(durations: { min: number; audio?: number }[]): { start: number; duration: number }[] {
  let t = 0;
  return durations.map(({ min, audio }) => {
    const duration = Math.max(min, audio ? audio + LEAD + TAIL : 0);
    const slot = { start: t, duration };
    t += duration;
    return slot;
  });
}

function containRect(w: number, h: number, W: number, H: number, margin: number): Rect {
  const s = Math.min((W - margin * 2) / w, (H - margin * 2) / h);
  const rw = w * s, rh = h * s;
  return { x: (W - rw) / 2, y: (H - rh) / 2, w: rw, h: rh };
}

interface Prepared {
  source: CanvasImageSource;
  w: number;
  h: number;
  texts: VideoText[];
  buffer?: AudioBuffer;
  start: number;
  duration: number;
}

function drawClip(ctx: CanvasRenderingContext2D, c: Prepared, local: number, W: number, H: number) {
  const progress = Math.min(1, Math.max(0, local / c.duration));
  // Fondo: la misma imagen ampliada y oscurecida, para que las páginas verticales llenen un video horizontal.
  ctx.save();
  ctx.fillStyle = "#0d1326"; ctx.fillRect(0, 0, W, H);
  const cover = Math.max(W / c.w, H / c.h) * 1.1;
  ctx.globalAlpha *= 0.35;
  ctx.filter = "blur(18px)";
  ctx.drawImage(c.source, (W - c.w * cover) / 2, (H - c.h * cover) / 2, c.w * cover, c.h * cover);
  ctx.restore();
  // Imagen principal con zoom suave (efecto Ken Burns) y un desplazamiento leve.
  const rect = containRect(c.w, c.h, W, H, Math.round(Math.min(W, H) * 0.04));
  const zoom = 1 + 0.06 * progress;
  const dx = rect.w * (zoom - 1) * (0.5 - 0.15 * progress);
  const dy = rect.h * (zoom - 1) * 0.5;
  ctx.save();
  ctx.beginPath(); ctx.rect(rect.x, rect.y, rect.w, rect.h); ctx.clip();
  ctx.drawImage(c.source, rect.x - dx, rect.y - dy, rect.w * zoom, rect.h * zoom);
  ctx.restore();
  ctx.save();
  ctx.lineWidth = 4; ctx.strokeStyle = "#111"; ctx.strokeRect(rect.x, rect.y, rect.w, rect.h);
  ctx.restore();
  // Rotulación fija (no se mueve con el zoom), dibujada igual que en la página.
  for (const t of c.texts) drawText(ctx, t.text, rect, t);
}

/**
 * Graba el video. Debe llamarse desde un gesto de la persona (clic) para que el audio pueda arrancar.
 * La pestaña debe permanecer visible: los navegadores pausan el dibujo en pestañas ocultas.
 */
export async function renderVideo(
  clips: VideoClip[],
  opts: {
    orientation: VideoOrientation;
    onProgress?: (fraction: number, label: string) => void;
    signal?: { stopped: boolean };
    /** Creado en el mismo clic que inicia el video (Safari solo permite sonido si nace de un gesto). */
    audioContext?: AudioContext;
  },
): Promise<VideoResult> {
  const support = videoSupport();
  if (!support.ok) throw new Error(support.reason);
  if (!clips.length) throw new Error("No hay viñetas con imagen para el video.");
  // Crear y reanudar el audio antes de cualquier espera, mientras el clic todavía cuenta como gesto.
  const audioCtx = opts.audioContext ?? new AudioContext();
  void audioCtx.resume();
  try {
    const report = opts.onProgress ?? (() => {});
    const prepared: Omit<Prepared, "start" | "duration">[] = [];
    const lengths: { min: number; audio?: number }[] = [];
    for (let i = 0; i < clips.length; i++) {
      report(0, `Preparando clip ${i + 1} de ${clips.length}…`);
      const clip = clips[i];
      let source: CanvasImageSource, w: number, h: number;
      if (typeof clip.visual === "string") {
        const img = await loadImage(clip.visual);
        source = img; w = img.naturalWidth; h = img.naturalHeight;
      } else {
        source = clip.visual; w = clip.visual.width; h = clip.visual.height;
      }
      let buffer: AudioBuffer | undefined;
      if (clip.audio) {
        try {
          // Sin credenciales: /media redirige a una URL firmada de otro origen (CORS con «*»).
          let res = await fetch(clip.audio).catch(() => null);
          const fallback = streamedMediaUrl(clip.audio);
          if ((!res || !res.ok) && fallback) res = await fetch(fallback);
          if (!res || !res.ok) throw new Error("audio");
          buffer = await audioCtx.decodeAudioData(await res.arrayBuffer());
        } catch {
          buffer = undefined; // una narración dañada no impide el video: ese clip queda sin voz
        }
      }
      prepared.push({ source, w, h, texts: clip.texts ?? [], buffer });
      lengths.push({ min: clip.minDuration ?? 3.5, audio: buffer?.duration });
    }
    const slots = timeline(lengths);
    const total = slots.length ? slots[slots.length - 1].start + slots[slots.length - 1].duration : 0;
    if (total > MAX_SECONDS) throw new Error("El video superaría 15 minutos. Exporta por capítulos.");
    const items: Prepared[] = prepared.map((p, i) => ({ ...p, ...slots[i] }));

    const [W, H] = VIDEO_SIZE[opts.orientation];
    const canvas = document.createElement("canvas");
    canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("El navegador no permite dibujar el video.");
    drawClip(ctx, items[0], 0, W, H);

    const stream = canvas.captureStream(FPS);
    const hasAudio = items.some((c) => c.buffer);
    const dest = audioCtx.createMediaStreamDestination();
    if (hasAudio) dest.stream.getAudioTracks().forEach((t) => stream.addTrack(t));
    const recorder = new MediaRecorder(stream, { mimeType: support.mime, videoBitsPerSecond: 4_000_000, audioBitsPerSecond: 128_000 });
    const chunks: Blob[] = [];
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    const finished = new Promise<void>((ok, ko) => {
      recorder.onstop = () => ok();
      recorder.onerror = (e) => ko(new Error(`La grabación falló: ${(e as unknown as { error?: Error }).error?.message ?? "error desconocido"}`));
    });

    await audioCtx.resume();
    recorder.start(1000);
    const t0 = audioCtx.currentTime + 0.15;
    for (const c of items) {
      if (!c.buffer) continue;
      const src = audioCtx.createBufferSource();
      src.buffer = c.buffer; src.connect(dest);
      src.start(t0 + c.start + LEAD);
    }

    // El reloj del audio marca el tiempo: imagen y voz quedan sincronizadas aunque se pierdan cuadros.
    // Si el navegador no avanza el reloj de audio (p. ej. sin salida de sonido), se usa el reloj del sistema.
    const wallStart = performance.now() + 150;
    const now = () => (audioCtx.state === "running" ? audioCtx.currentTime - t0 : (performance.now() - wallStart) / 1000);
    await new Promise<void>((done) => {
      const frame = () => {
        const t = now();
        if (t >= total || opts.signal?.stopped) { done(); return; }
        let i = items.findIndex((c) => t < c.start + c.duration);
        if (i < 0) i = items.length - 1;
        const c = items[i];
        const local = Math.max(0, t - c.start);
        if (i > 0 && local < FADE) {
          const prev = items[i - 1];
          drawClip(ctx, prev, t - prev.start, W, H);
          ctx.save(); ctx.globalAlpha = local / FADE; drawClip(ctx, c, local, W, H); ctx.restore();
        } else drawClip(ctx, c, local, W, H);
        report(Math.min(1, Math.max(0, t / total)), `Grabando clip ${i + 1} de ${items.length}…`);
        // setTimeout como respaldo de requestAnimationFrame, que se detiene en pestañas ocultas.
        window.setTimeout(frame, 1000 / FPS);
      };
      frame();
    });
    recorder.stop();
    await finished;
    stream.getTracks().forEach((t) => t.stop());
    if (opts.signal?.stopped) throw new Error("Grabación detenida. No se descontó ningún video.");
    const mime = support.mime.split(";")[0];
    const blob = new Blob(chunks, { type: mime });
    if (!blob.size) throw new Error("La grabación quedó vacía. Mantén la pestaña visible e inténtalo de nuevo.");
    report(1, "Video listo.");
    return { blob, mime, ext: mime === "video/mp4" ? "mp4" : "webm", seconds: total };
  } finally {
    void audioCtx.close().catch(() => {});
  }
}

export function downloadVideo(result: VideoResult, title: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(result.blob);
  a.download = `${(title || "comicklu").replace(/[^\p{L}\p{N}\- ]+/gu, "").trim().replace(/\s+/g, "-").slice(0, 60) || "comicklu"}.${result.ext}`;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(a.href), 120_000);
}
