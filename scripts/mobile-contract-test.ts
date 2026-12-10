// Contrato entre la app iOS (Expo, carpeta mobile/) y el backend compartido.
// Reproduce exactamente las peticiones de mobile/src/lib: cabecera X-Client: native, token Bearer
// (sin cookies), subida multipart, historieta clásica, libro por capítulos v2, cupo PDF, voz,
// cierre de sesión y borrado de cuenta. Uso: DATABASE_URL=... npm run test:mobile
process.env.NODE_ENV = "test";
process.env.UPLOAD_DIR = "/tmp/comic-mobile-uploads";
process.env.SESSION_SECRET ||= "mobile-contract-test-secret-not-for-production";
process.env.POLLINATIONS_TEXT_URL = "http://localhost:5058/openai";
process.env.POLLINATIONS_IMAGE_URL = "http://localhost:5058/img/{prompt}";
process.env.POLLINATIONS_AUDIO_URL = "http://localhost:5058/tts/{prompt}";
process.env.AI_RETRY_DELAY_MS = "10";

import assert from "node:assert/strict";
import http from "node:http";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]);
const MP3 = Buffer.concat([Buffer.from("ID3"), Buffer.alloc(4000, 1)]);

const mockAi = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url ?? "");
  if (req.method === "POST" && url.startsWith("/openai")) {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const content = body.includes("scenes array MUST")
        ? JSON.stringify({ title: "Las aventuras de Tropi", characters: "Tropi: palm tree with a crown of green fronds and three coconuts, big eyes",
          pages: ["Tropi despierta en la playa.", "Tropi encuentra un mapa."],
          scenes: [["Tropi wakes up on the sand", "Wide beach shot", "Crab waves at Tropi", "Tropi smiles"], ["Tropi digs", "A map appears", "Close-up of the map", "Tropi and crab look at the horizon"]],
          lettering: [["¡Buenos días!", "", "Cangrejo: ¡Hola!", ""], ["", "¡Un mapa!", "", "¡Vamos!"]] })
        : JSON.stringify({ title: "Tropi y el mapa", synopsis: "Tropi busca un tesoro.", panels: [1, 2, 3, 4].map((n) => ({ caption: `Narración ${n}`, dialogue: `Tropi: frase ${n}`, prompt: `Tropi palm tree scene ${n}` })) });
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
    return;
  }
  if (url.startsWith("/img/")) { res.setHeader("content-type", "image/png"); return void res.end(PNG); }
  if (url.startsWith("/tts/")) { res.setHeader("content-type", "audio/mpeg"); return void res.end(MP3); }
  res.statusCode = 404; res.end();
});
await new Promise<void>((r) => mockAi.listen(5058, r));

const { createApp } = await import("../server/index");
const { pool } = await import("../server/db");
const { testOutbox } = await import("../server/mail");
const { server } = await createApp();
await new Promise<void>((r) => server.listen(5059, r));
const base = "http://localhost:5059";

let token: string | null = null;
/** Igual que mobile/src/lib/api.ts: nunca envía cookies; guarda el token de las respuestas. */
async function app(method: string, path: string, body?: unknown) {
  const headers: Record<string, string> = { "X-Client": "native", Accept: "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined && !(body instanceof FormData)) headers["Content-Type"] = "application/json";
  const res = await fetch(base + path, {
    method, headers, credentials: "omit", redirect: "manual",
    body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
  });
  const json: any = await res.json().catch(() => null);
  if (json && typeof json.token === "string") token = json.token;
  return { status: res.status, json };
}
const ok = (name: string) => console.log("  ✔", name);

const email = `ios_${Date.now()}@test.dev`;
try {
  // --- Autenticación con token (SecureStore en el dispositivo)
  let r = await app("POST", "/api/auth/register", { name: "Yami iOS", email, password: "password123", acceptTerms: true, ageConfirmed: true, aiConsent: true });
  assert.equal(r.status, 201, JSON.stringify(r.json)); assert.ok(token, "el registro nativo devuelve token"); ok("registro desde la app devuelve token (sin cookie)");
  r = await app("GET", "/api/auth/me");
  assert.equal(r.json.user.email, email); assert.equal(r.json.effectivePlan, "free"); assert.equal(r.json.limits.monthly.pdf, 2);
  ok("plan Gratis asignado automáticamente y visible en la app (PDF 2/mes)");
  assert.equal(r.json.user.emailVerified, false);
  r = await app("POST", "/api/ai/story", { idea: "Tropi, una palmera con corona de cocos, busca un tesoro", style: "comic", panelCount: 4, language: "español" });
  assert.equal(r.status, 403); assert.equal(r.json.code, "email_unverified"); ok("IA bloqueada hasta confirmar el correo, con mensaje claro (la app muestra el aviso)");
  const mail = testOutbox.find((m) => m.to === email && /verificar\?token=/.test(m.text));
  assert.ok(mail, "correo de verificación enviado");
  r = await app("POST", "/api/auth/verify", { token: /verificar\?token=([a-f0-9]{64})/.exec(mail!.text)![1] }); assert.equal(r.status, 200);
  r = await app("GET", "/api/auth/me"); assert.equal(r.json.user.emailVerified, true); ok("correo confirmado: /me lo refleja en la app");
  const saved = token;
  token = null;
  r = await app("GET", "/api/auth/me"); assert.equal(r.json.user, null); ok("sin token no hay sesión (la app no depende de cookies)");
  token = "s%3Afalso.firma"; r = await app("GET", "/api/auth/me"); assert.equal(r.json.user, null); ok("token manipulado rechazado");
  token = saved;
  r = await app("POST", "/api/auth/login", { email, password: "password123" }); assert.equal(r.status, 200); assert.notEqual(token, saved); ok("inicio de sesión renueva el token");
  r = await app("GET", "/api/config"); assert.equal(r.status, 200); assert.ok(r.json.plans.free); ok("configuración de planes compartida");

  // --- Subida desde la galería (multipart, campo «file», como File.upload de expo-file-system)
  const fd = new FormData();
  fd.append("file", new Blob([JPG], { type: "image/jpeg" }), "foto.jpg");
  r = await app("POST", "/api/uploads", fd);
  assert.equal(r.status, 201, JSON.stringify(r.json)); assert.match(r.json.url, /^\/media\/[a-f0-9-]{36}\.jpg$/); ok("subida de imagen de la galería");
  const uploaded = r.json.url as string;

  // --- Historieta clásica: guion IA → guardar → ilustrar → editar diálogos → narrar
  r = await app("POST", "/api/ai/story", { idea: "Tropi, una palmera con corona de cocos, busca un tesoro", style: "comic", panelCount: 4, language: "español" });
  assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.panels.length, 4); ok("guion con IA");
  const story = r.json;
  r = await app("POST", "/api/comics", { title: story.title, synopsis: story.synopsis, style: "comic", story: "idea", settings: { language: "español" },
    panels: story.panels.map((p: any) => ({ ...p, imageUrl: null, voiceUrl: null })) });
  assert.equal(r.status, 201); const classicId = r.json.id as number; ok("historieta guardada en la nube");
  r = await app("POST", "/api/ai/image", { prompt: story.panels[0].prompt, style: "comic", orientation: "landscape", comicId: classicId });
  assert.equal(r.status, 201, JSON.stringify(r.json)); const img = r.json.url as string; ok("viñeta ilustrada individualmente");
  r = await app("POST", "/api/ai/voice", { text: "Narración 1. Tropi: frase 1", voice: "nova", language: "español" });
  assert.equal(r.status, 402); assert.match(r.json.message, /plan|límite|incluye|cupo/i); ok("voz no incluida en Gratis: mensaje claro (402)");
  r = await app("GET", `/api/comics/${classicId}`);
  const c = r.json;
  const edited = { title: c.title, synopsis: c.synopsis, style: c.style, settings: c.settings, story: c.story, coverUrl: img,
    panels: c.panels.map((p: any, i: number) => ({ imageUrl: i === 0 ? img : i === 1 ? uploaded : p.imageUrl, caption: p.caption, dialogue: i === 0 ? "Tropi: ¡Un tesoro!" : p.dialogue, prompt: p.prompt, voiceUrl: p.voiceUrl })) };
  r = await app("PUT", `/api/comics/${classicId}`, edited); assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await app("GET", `/api/comics/${classicId}`);
  assert.equal(r.json.panels[0].dialogue, "Tropi: ¡Un tesoro!"); assert.equal(r.json.panels[0].imageUrl, img); assert.equal(r.json.panels[1].imageUrl, uploaded);
  ok("autoguardado: diálogo editado e imagen de galería persisten (texto separado de la imagen)");

  // --- Libro por capítulos v2 (mismo JSON que la web)
  r = await app("POST", "/api/ai/book-plan", { idea: "Las aventuras de Tropi en la isla", language: "español", pageCount: 2, panelCount: 4, scenes: true });
  assert.equal(r.status, 200, JSON.stringify(r.json)); assert.equal(r.json.scenes.length, 2); ok("guion de capítulo con escenas por viñeta");
  const plan = r.json;
  const uid = () => crypto.randomUUID();
  const chapter = { id: uid(), title: "Capítulo 1", idea: "isla", count: 2, summary: plan.pages.join(" "), characters: plan.characters,
    pages: plan.pages.map((_: string, i: number) => ({ kind: "panels", id: uid(), panels: plan.scenes[i].map((s: string, j: number) => ({ id: uid(), scene: s, text: plan.lettering[i][j] || "", kind: "speech", size: "m", x: 8, y: 6 })) })) };
  const book = { version: 2, chapters: [chapter], format: "a4", panelCount: 4 };
  r = await app("POST", "/api/comics", { title: plan.title, synopsis: chapter.summary, style: "comic", story: JSON.stringify(book), settings: { language: "español" }, panels: [] });
  assert.equal(r.status, 201); const bookId = r.json.id as number; ok("libro por capítulos creado");
  r = await app("POST", "/api/ai/panel", { scene: chapter.pages[0].panels[1].scene, characters: chapter.characters, style: "comic", panelCount: 4 });
  assert.equal(r.status, 201, JSON.stringify(r.json));
  chapter.pages[0].panels[1].image = r.json.url;
  const chapter2 = { ...chapter, id: uid(), title: "Capítulo 2", pages: [] };
  r = await app("PUT", `/api/comics/${bookId}`, { title: plan.title, synopsis: chapter.summary, style: "comic", settings: { language: "español" }, story: JSON.stringify({ ...book, chapters: [chapter, chapter2] }), coverUrl: null, panels: [] });
  assert.equal(r.status, 200, JSON.stringify(r.json));
  r = await app("GET", `/api/comics/${bookId}`);
  const back = JSON.parse(r.json.story);
  assert.equal(back.chapters.length, 2); assert.equal(back.chapters[0].pages[0].panels[1].image, chapter.pages[0].panels[1].image);
  assert.equal(back.chapters[1].characters, plan.characters);
  ok("viñeta regenerada sola + capítulo 2 guardados; hoja de personajes conservada (continuidad)");

  // --- Cupo PDF Gratis = 2, idempotente
  const k1 = "ios_pdf_key_00000000001", k2 = "ios_pdf_key_00000000002", k3 = "ios_pdf_key_00000000003";
  r = await app("POST", "/api/billing/pdf/reserve", { key: k1, source: "studio", comicId: classicId }); assert.equal(r.status, 200); assert.equal(r.json.used, 1);
  r = await app("POST", "/api/billing/pdf/reserve", { key: k1, source: "studio", comicId: classicId }); assert.equal(r.json.reason, "reused"); assert.equal(r.json.used, 1);
  ok("reintento de PDF en la app no descuenta otra descarga");
  r = await app("POST", "/api/billing/pdf/reserve", { key: k2, source: "generator", comicId: bookId }); assert.equal(r.status, 200); assert.equal(r.json.used, 2);
  r = await app("POST", "/api/billing/pdf/reserve", { key: k3, source: "generator", comicId: bookId }); assert.equal(r.status, 402);
  assert.match(r.json.message, /2 descargas PDF/); ok("tercera descarga PDF bloqueada con mensaje claro (Gratis 2/mes)");
  r = await app("POST", "/api/video/reserve", { key: "ios_video_key_000000001", source: "studio", comicId: classicId }); assert.equal(r.status, 402); ok("video no incluido en Gratis (402)");

  // --- Permisos: un usuario no ve ni edita proyectos de otro
  const ownerToken = token;
  token = null;
  r = await app("POST", "/api/auth/register", { name: "Otra", email: `otra_${email}`, password: "password123", acceptTerms: true, ageConfirmed: true, aiConsent: true });
  assert.equal(r.status, 201);
  const mail2 = testOutbox.find((m) => m.to === `otra_${email}` && /verificar\?token=/.test(m.text))!;
  await app("POST", "/api/auth/verify", { token: /verificar\?token=([a-f0-9]{64})/.exec(mail2.text)![1] });
  r = await app("GET", `/api/comics/${classicId}`); assert.equal(r.status, 404);
  r = await app("PUT", `/api/comics/${classicId}`, edited); assert.equal(r.status, 404);
  r = await app("POST", "/api/billing/pdf/reserve", { key: "ios_pdf_key_otra_000001", source: "studio", comicId: classicId }); assert.equal(r.status, 404);
  ok("aislamiento entre cuentas (lectura, edición y PDF)");
  await app("DELETE", "/api/auth/account", { password: "password123" });
  token = ownerToken;

  // --- Cierre de sesión y borrado de cuenta (obligatorio en App Store)
  r = await app("POST", "/api/auth/logout"); assert.equal(r.status, 200);
  r = await app("GET", "/api/auth/me"); assert.equal(r.json.user, null); ok("cerrar sesión invalida el token en el servidor");
  token = null;
  r = await app("POST", "/api/auth/login", { email, password: "password123" }); assert.equal(r.status, 200);
  r = await app("DELETE", "/api/auth/account", { password: "mala-clave" }); assert.equal(r.status, 400);
  r = await app("DELETE", "/api/auth/account", { password: "password123" }); assert.equal(r.status, 200);
  r = await app("POST", "/api/auth/login", { email, password: "password123" }); assert.equal(r.status, 401);
  const left = await pool.query("SELECT count(*)::int AS n FROM comics c JOIN users u ON u.id = c.user_id WHERE u.email = $1", [email]);
  assert.equal(left.rows[0].n, 0); ok("eliminar cuenta desde la app borra la cuenta y sus historietas");

  console.log("\nContrato app iOS ↔ backend: OK");
} finally {
  server.close(); mockAi.close();
  await pool.end().catch(() => {});
}
process.exit(0);
