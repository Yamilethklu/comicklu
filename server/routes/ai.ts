import { Router } from "express";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import rateLimit from "express-rate-limit";
import { db } from "../db";
import { assets, comics, type User } from "../../shared/schema";
import { requireAuth } from "../auth";
import { requireVerifiedEmail } from "../verification";
import { aiEnabled } from "../env";
import { generateImage, generateImageWithReference, referenceImageEnabled, generateJson, generateVoice, type VoiceName } from "../ai";
import { consume, currentMonth, effectivePlan, once } from "../usage";
import { saveBuffer } from "../files";
import { httpError } from "../ssrf";
import { STYLES } from "../../shared/plans";
import { assertAllowed, requireAiConsent } from "../compliance";
import { explainImageError } from "../reference-image";
import { normalizeBookPlan, bookPlanSystemPrompt, MAX_SCENE_PANELS } from "../book-plan";

/** Textos de una petición (ideas, guiones, diálogos, prompts), sin rutas de archivos. */
function collectText(v: unknown, out: string[] = [], depth = 0): string[] {
  if (depth > 6 || out.length > 500) return out;
  if (typeof v === "string") { if (!/^\/media\//.test(v)) out.push(v); }
  else if (Array.isArray(v)) v.forEach((x) => collectText(x, out, depth + 1));
  else if (v && typeof v === "object") Object.values(v).forEach((x) => collectText(x, out, depth + 1));
  return out;
}

export const aiRouter = Router();
aiRouter.use(requireAuth);
// Guion, imágenes, viñetas y voz consumen IA: exigen correo confirmado (freno a cuentas falsas).
aiRouter.use(requireVerifiedEmail);
// App Store 5.1.2(i): permiso explícito antes de enviar textos/imágenes a proveedores de IA de terceros.
aiRouter.use(requireAiConsent);
// Normas de la comunidad: se rechazan peticiones con contenido prohibido antes de gastar cupo o llamar a la IA.
aiRouter.use((req, _res, next) => {
  try {
    assertAllowed(...collectText(req.body));
    next();
  } catch (e) {
    next(e);
  }
});
aiRouter.use(rateLimit({
  windowMs: 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false,
  keyGenerator: (req) => req.user?.id ?? "anon", // por usuario, no por IP (redes compartidas / móviles)
  validate: { keyGeneratorIpFallback: false },
  message: { message: "Vas muy rápido. Espera un minuto." },
}));

/** Errores 4xx propios (p. ej. cupo de referencias agotado) se devuelven tal cual, ya reembolsados. */
function isClientError(e: unknown): boolean {
  const status = (e as { status?: number })?.status;
  return typeof status === "number" && status >= 400 && status < 500;
}

/** Solo Premium, solo imágenes propias y solo con un proveedor compatible. */
async function authorizeReference(user: User, referenceUrl: string): Promise<void> {
  if (effectivePlan(user) !== "premium") throw httpError(402, "Las referencias visuales son exclusivas de Premium.");
  const [owned] = await db.select({ id: assets.id }).from(assets)
    .where(and(eq(assets.userId, user.id), eq(assets.url, referenceUrl), eq(assets.type, "image")));
  if (!owned) throw httpError(403, "Referencia no autorizada.");
  if (!referenceImageEnabled()) throw httpError(503, "La IA con referencia requiere configurar un proveedor compatible.");
}

function requireAi() {
  if (!aiEnabled()) throw httpError(503, "La IA no está activada en este servidor.");
}

const styleKeys = Object.keys(STYLES) as [keyof typeof STYLES, ...(keyof typeof STYLES)[]];

// ---------- Guion ----------
const storyBody = z.object({
  idea: z.string().trim().min(10, "Cuéntame tu idea con al menos una frase").max(3000),
  style: z.enum(styleKeys).default("comic"),
  tone: z.string().max(80).optional(),
  language: z.string().max(40).default("español"),
  panelCount: z.number().int().min(1).max(24).default(6),
  comicId: z.number().int().positive().optional(),
});

const storyOut = z.object({
  title: z.string(),
  synopsis: z.string(),
  panels: z.array(z.object({
    caption: z.string().default(""),
    dialogue: z.string().default(""),
    prompt: z.string(),
  })).min(1),
});

aiRouter.post("/story", async (req, res) => {
  const b = storyBody.parse(req.body);
  requireAi();
  const refund = await consume(req.user!, "story");
  let characterContext = "";
  if (b.comicId) {
    const [comic] = await db.select({ userId: comics.userId, settings: comics.settings }).from(comics)
      .where(and(eq(comics.id, b.comicId), eq(comics.userId, req.user!.id)));
    if (!comic) { await refund(); throw httpError(404, "Cómic no encontrado."); }
    if (comic.settings.characterReferenceUrl && effectivePlan(req.user!) === "premium") {
      characterContext = ` Protagonista recurrente: ${comic.settings.characterName || "personaje principal"}. ${comic.settings.characterDescription || ""}. Mantén su apariencia visual en todos los prompts.`;
    }
  }
  try {
    const system =
      `Eres guionista de cómics. Devuelve SOLO JSON (sin texto extra ni bloques de código) con la forma {"title": string, "synopsis": string, "panels": [{"caption": string, "dialogue": string, "prompt": string}]}. ` +
      `Escribe title, synopsis, caption y dialogue en ${b.language}. "caption" es la narración breve de la viñeta, "dialogue" el diálogo (máx. 2 líneas, formato "Personaje: frase"). ` +
      `"prompt" es una descripción visual en inglés, concreta (personajes, encuadre, acción, ambiente), SIN texto escrito en la imagen. ` +
      `Mantén consistencia de personajes describiéndolos igual en cada prompt. Genera exactamente ${b.panelCount} viñetas. Estilo visual: ${STYLES[b.style].name}.` +
      (b.tone ? ` Tono: ${b.tone}.` : "") + characterContext;
    const out = await generateJson(system, b.idea, (x) => storyOut.parse(x));
    res.json({ ...out, panels: out.panels.slice(0, b.panelCount) });
  } catch (e) {
    await refund();
    console.error("[ai/story]", (e as Error).message);
    throw httpError(502, "No se pudo generar el guion. Intenta de nuevo (no se descontó de tu plan).");
  }
});


/** Límite independiente para referencias: controla costos de edición de imágenes.
 * Se guarda usando la tabla de uso actual, sin cambiar el esquema PostgreSQL.
 */
async function reserveReference(userId: string): Promise<() => Promise<void>> {
  const month = currentMonth();
  const metric = "character_reference";
  const rows = await db.execute(sql`
    INSERT INTO usage (user_id, month, metric, count)
    VALUES (${userId}, ${month}, ${metric}, 1)
    ON CONFLICT (user_id, month, metric)
    DO UPDATE SET count = usage.count + 1 WHERE usage.count < 20
    RETURNING count
  `);
  if (rows.rows.length === 0) throw httpError(402, "Premium incluye 20 generaciones mensuales con personaje de referencia.");
  return once(async () => {
    await db.execute(sql`UPDATE usage SET count = GREATEST(count - 1, 0)
      WHERE user_id = ${userId} AND month = ${month} AND metric = ${metric}`);
  });
}

// ---------- Imagen ----------
const imageBody = z.object({
  prompt: z.string().trim().min(3, "Describe la escena").max(1500),
  style: z.enum(styleKeys).default("comic"),
  orientation: z.enum(["square", "landscape", "portrait"]).default("landscape"),
  palette: z.string().max(200).optional(),
  comicId: z.number().int().positive().optional(),
});

aiRouter.post("/image", async (req, res) => {
  const b = imageBody.parse(req.body);
  requireAi();
  let referenceUrl: string | undefined;
  let characterPrompt = "";
  if (b.comicId) {
    const [comic] = await db.select({ settings: comics.settings }).from(comics)
      .where(and(eq(comics.id, b.comicId), eq(comics.userId, req.user!.id)));
    if (!comic) throw httpError(404, "Cómic no encontrado.");
    referenceUrl = comic.settings.characterReferenceUrl;
    if (referenceUrl) {
      if (effectivePlan(req.user!) !== "premium") throw httpError(402, "Las referencias visuales son exclusivas de Premium.");
      const [owned] = await db.select({ id: assets.id }).from(assets).where(and(
        eq(assets.userId, req.user!.id), eq(assets.url, referenceUrl), eq(assets.type, "image")
      ));
      if (!owned) throw httpError(403, "Imagen de referencia no autorizada.");
      characterPrompt = ` Character: ${comic.settings.characterName || "main character"}. ${comic.settings.characterDescription || ""}.`;
    }
  }
  if (referenceUrl && !referenceImageEnabled())
    throw httpError(503, "La generación con referencia no está configurada todavía. No se descontaron imágenes.");
  const refund = await consume(req.user!, "image");
  let refundReference: (() => Promise<void>) | undefined;
  try {
    if (referenceUrl) refundReference = (req.user!.role === "admin" ? async () => {} : await reserveReference(req.user!.id));
    const prompt = `${STYLES[b.style].prompt}. ${b.prompt}.${b.palette ? ` Color palette: ${b.palette}.` : ""} No text, no captions, no speech bubbles, no watermarks.`;
    const { buf, ext } = referenceUrl
      ? await generateImageWithReference(prompt, b.orientation, referenceUrl, characterPrompt.trim())
      : await generateImage(prompt, b.orientation);
    const url = await saveBuffer(buf, ext);
    await db.insert(assets).values({ userId: req.user!.id, type: "image", url, prompt: b.prompt });
    res.status(201).json({ url });
  } catch (e) {
    await refund();
    if (refundReference) await refundReference();
    console.error("[ai/image]", (e as Error).message);
    if (isClientError(e)) throw e;
    throw httpError(502, explainImageError((e as Error).message) || "No se pudo generar la imagen. Intenta de nuevo; no se descontó de tu plan.");
  }
});

// ---------- Voz ----------
const voiceBody = z.object({
  text: z.string().trim().min(1, "No hay texto para narrar").max(1200),
  voice: z.enum(["alloy", "echo", "fable", "onyx", "nova", "shimmer"]).default("nova"),
  language: z.string().max(40).optional(),
});

aiRouter.post("/voice", async (req, res) => {
  const b = voiceBody.parse(req.body);
  requireAi();
  const refund = await consume(req.user!, "voice");
  try {
    const { buf, ext } = await generateVoice(b.text, b.voice as VoiceName, b.language);
    const url = await saveBuffer(buf, ext);
    await db.insert(assets).values({ userId: req.user!.id, type: "audio", url, prompt: b.text.slice(0, 120) });
    res.status(201).json({ url });
  } catch (e) {
    await refund();
    console.error("[ai/voice]", (e as Error).message);
    throw httpError(502, "No se pudo generar la voz. No se descontó de tu plan.");
  }
});

 // Página completa: una sola ilustración con composición y rotulación integradas.
aiRouter.post("/page", async (req, res) => {
  const b = z.object({ idea: z.string().trim().min(10).max(2400), pageNumber:z.number().int().min(1).max(22).optional(), totalPages:z.number().int().min(1).max(22).optional(), cover:z.enum(["front","back"]).optional(), style: z.enum(styleKeys).default("_3d"), language: z.string().trim().min(2).max(40).default("español"), panelCount: z.union([z.literal(4), z.literal(6), z.literal(8)]).default(6), referenceUrl: z.string().max(100).optional(), cleanArt: z.boolean().default(false) }).parse(req.body);
  requireAi();
  if (b.referenceUrl) await authorizeReference(req.user!, b.referenceUrl);
  const refund = await consume(req.user!, "image");
  let refundReference: (() => Promise<void>) | undefined;
  try {
    if (b.referenceUrl && req.user!.role !== "admin") refundReference = await reserveReference(req.user!.id);
    const prompt = b.cover ? `Portrait illustrated comic ${b.cover} cover, ${STYLES[b.style].prompt}, professional print composition, ${b.idea}, ${b.cleanArt ? "no letters, no words, no title text, leave the top quarter calm for a title added later, " : ""}no watermark` : `Complete portrait comic PAGE, page ${b.pageNumber||1} of ${b.totalPages||1}, exactly ${b.panelCount} distinct sequential panels in two columns, black borders and white gutters. ${STYLES[b.style].prompt}. Same recognizable characters throughout. Follow the supplied scene plan without repeating earlier events. ${b.cleanArt ? "Artwork only. No letters, words, speech bubbles, captions or typography. Leave clear space near the top of each panel for later lettering." : `Short readable speech bubbles and narration boxes in ${b.language}, correct spelling`}. No watermark. Story: ${b.idea}`;
    const { buf, ext } = b.referenceUrl ? await generateImageWithReference(prompt, "portrait", b.referenceUrl) : await generateImage(prompt, "portrait");
    const url = await saveBuffer(buf, ext);
    await db.insert(assets).values({ userId: req.user!.id, type: "image", url, prompt: b.idea });
    res.status(201).json({ url });
  } catch (e) {
    await refund();
    if (refundReference) await refundReference();
    console.error("[ai/page]", (e as Error).message);
    if (isClientError(e)) throw e;
    throw httpError(502, explainImageError((e as Error).message) || "No se pudo generar la página. No se descontó de tu plan.");
  }
});

aiRouter.post("/book-plan", async (req, res) => {
  const b = z.object({
    idea: z.string().trim().min(10).max(1800), language: z.string().max(40),
    pageCount: z.number().int().min(1).max(20), panelCount: z.union([z.literal(4), z.literal(6), z.literal(8)]),
    scenes: z.boolean().default(false),
  }).parse(req.body);
  if (b.scenes && b.pageCount * b.panelCount > MAX_SCENE_PANELS)
    throw httpError(400, `Con viñetas independientes se planifican hasta ${MAX_SCENE_PANELS} viñetas por petición.`);
  requireAi();
  const refund = await consume(req.user!, "story");
  try {
    const system = bookPlanSystemPrompt(b.pageCount, b.panelCount, b.language, b.scenes);
    const result = await generateJson(system, b.idea, (x) => normalizeBookPlan(x, b.pageCount, b.panelCount, b.scenes), 0.3);
    res.json(result);
  } catch (e) {
    await refund();
    console.error("[ai/book-plan]", (e as Error).message);
    throw httpError(502, "No se pudo preparar el guion del libro. No se descontó de tu plan.");
  }
});

/** Orientación de la imagen según la celda de la viñeta en una página vertical de 2 columnas. */
const PANEL_ORIENTATION = { 4: "portrait", 6: "square", 8: "landscape" } as const;

/**
 * Una sola viñeta como imagen independiente (Fase 4): permite regenerar una viñeta sin tocar las demás.
 * Consume 1 imagen (y 1 referencia si se usa); si falla se reembolsa exactamente una vez.
 * El cliente solo sustituye la imagen anterior cuando esta respuesta es correcta.
 */
aiRouter.post("/panel", async (req, res) => {
  const b = z.object({
    scene: z.string().trim().min(8, "Describe la escena de la viñeta").max(1200),
    characters: z.string().trim().max(600).default(""),
    style: z.enum(styleKeys).default("_3d"),
    panelCount: z.union([z.literal(4), z.literal(6), z.literal(8)]).default(6),
    referenceUrl: z.string().max(100).optional(),
  }).parse(req.body);
  requireAi();
  if (b.referenceUrl) await authorizeReference(req.user!, b.referenceUrl);
  const refund = await consume(req.user!, "image");
  let refundReference: (() => Promise<void>) | undefined;
  try {
    if (b.referenceUrl && req.user!.role !== "admin") refundReference = await reserveReference(req.user!.id);
    const orientation = PANEL_ORIENTATION[b.panelCount];
    const prompt = `Single comic panel illustration, ${STYLES[b.style].prompt}. ${b.scene}. ` +
      (b.characters ? `Characters (keep identical in every panel): ${b.characters}. ` : "") +
      "Full-bleed artwork, no panel borders, no letters, no words, no speech bubbles, no captions, no watermark.";
    const { buf, ext } = b.referenceUrl
      ? await generateImageWithReference(prompt, orientation, b.referenceUrl, b.characters)
      : await generateImage(prompt, orientation);
    const url = await saveBuffer(buf, ext);
    await db.insert(assets).values({ userId: req.user!.id, type: "image", url, prompt: b.scene.slice(0, 500) });
    res.status(201).json({ url });
  } catch (e) {
    await refund();
    if (refundReference) await refundReference();
    console.error("[ai/panel]", (e as Error).message);
    if (isClientError(e)) throw e;
    throw httpError(502, explainImageError((e as Error).message) || "No se pudo generar la viñeta. Las demás no cambiaron y no se descontó de tu plan.");
  }
});
