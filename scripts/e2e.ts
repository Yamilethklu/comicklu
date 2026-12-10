// Prueba de extremo a extremo del backend (requiere Postgres). Uso: DATABASE_URL=... npm test
process.env.NODE_ENV = "test";
process.env.STRIPE_SECRET_KEY ||= "sk_test_dummy";
process.env.STRIPE_WEBHOOK_SECRET ||= "whsec_test_secret";
process.env.STRIPE_PRICE_PRO_MONTHLY ||= "price_test_pro_month";
process.env.STRIPE_PRICE_PREMIUM_MONTHLY ||= "price_test_premium_month";
process.env.UPLOAD_DIR = "/tmp/comic-e2e-uploads";
// IA: se apunta a un servidor simulado (así la prueba no depende de internet ni de servicios externos).
process.env.POLLINATIONS_TEXT_URL = "http://localhost:5056/openai";
process.env.POLLINATIONS_IMAGE_URL = "http://localhost:5056/img/{prompt}";
process.env.POLLINATIONS_AUDIO_URL = "http://localhost:5056/tts/{prompt}";
process.env.AI_RETRY_DELAY_MS = "10";

import assert from "node:assert/strict";
import http from "node:http";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import Stripe from "stripe";
import { eq } from "drizzle-orm";

const CONSENT = { acceptTerms: true, ageConfirmed: true, aiConsent: true };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
const fakeMp3 = Buffer.concat([Buffer.from("ID3"), Buffer.alloc(4000, 1)]);
let storyCalls = 0;
const mockAi = http.createServer((req, res) => {
  const url = decodeURIComponent(req.url ?? "");
  if (url.includes("FALLA")) { res.statusCode = 500; return void res.end("error"); }
  if (req.method === "POST" && url.startsWith("/openai")) {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (body.includes("scenes array MUST")) {
        // Guion de libro con escenas: la IA devuelve conteos equivocados a propósito (se deben normalizar).
        const plan = { title: "Tropi", characters: "Tropi: palm tree with green fronds, orange glasses", pages: ["Tropi despierta en la playa.", "Tropi encuentra un mapa."],
          scenes: [["Close-up of Tropi waking up on the sand", "Wide beach shot"], []], lettering: [["¡Hola!"], ["Un mapa", "", "", "", "sobra"]] };
        res.setHeader("content-type", "application/json");
        return void res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(plan) } }] }));
      }
      storyCalls++;
    const good = JSON.stringify({ title: "Mi aventura", synopsis: "Una prueba", panels: [1, 2, 3, 4].map((n) => ({ caption: `Narración ${n}`, dialogue: `Ana: hola ${n}`, prompt: `scene ${n}` })) });
    // 1.ª respuesta: texto basura (debe reintentar); después JSON envuelto en un bloque de código.
    const content = storyCalls % 2 === 1 ? "Claro, aquí tienes..." : "```json\n" + good + "\n```";
    res.setHeader("content-type", "application/json");
    return void res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
    return;
  }
  if (url.startsWith("/img/")) { res.setHeader("content-type", "image/png"); return void res.end(PNG); }
  if (url.startsWith("/tts/")) { res.setHeader("content-type", "audio/mpeg"); return void res.end(fakeMp3); }
  res.statusCode = 404; res.end();
});
await new Promise<void>((r) => mockAi.listen(5056, r));

const { createApp } = await import("../server/index");
const { db, pool } = await import("../server/db");
const { users } = await import("../shared/schema");
const { consume, LimitError } = await import("../server/usage");
const { testOutbox } = await import("../server/mail");

const { server } = await createApp();
await new Promise<void>((r) => server.listen(5055, r));
const base = "http://localhost:5055";
let cookie = "";

async function api(method: string, path: string, body?: unknown, extra: RequestInit = {}) {
  const res = await fetch(base + path, {
    method, redirect: "manual",
    headers: { ...(body !== undefined && !(body instanceof FormData) ? { "content-type": "application/json" } : {}), cookie, ...(extra.headers as object) },
    body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body),
  });
  const sc = res.headers.get("set-cookie");
  if (sc) cookie = sc.split(";")[0];
  const text = await res.text();
  let json: any = null; try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text };
}
const ok = (name: string) => console.log("  ✔", name);

const email = `e2e_${Date.now()}@test.dev`;
try {
  // --- auth
  let r = await api("POST", "/api/auth/register", { name: "Tester", email, password: "short", ...CONSENT });
  assert.equal(r.status, 400); ok("registro rechaza contraseña corta");
  r = await api("POST", "/api/auth/register", { name: "Tester", email, password: "password123", ...CONSENT });
  assert.equal(r.status, 201); ok("registro");
  r = await api("GET", "/api/auth/me");
  assert.equal(r.json.user.role, "user"); // el registro nunca crea administradores
  assert.equal(r.json.user.email, email); assert.equal(r.json.effectivePlan, "free"); ok("sesión persiste (me)");
  r = await api("POST", "/api/auth/register", { name: "Dup", email, password: "password123", ...CONSENT });
  assert.equal(r.status, 409); ok("correo duplicado");
  r = await api("POST", "/api/auth/register", { name: "Temp", email: `x${Date.now()}@mailinator.com`, password: "password123", ...CONSENT });
  assert.equal(r.status, 400); ok("correo desechable rechazado");

  // --- Plan Gratis sin tarjeta: verificación de correo antes de usar IA o descargas
  r = await api("GET", "/api/auth/me"); assert.equal(r.json.user.emailVerified, false); assert.equal(r.json.limits.monthly.image, 5);
  ok("cuenta nueva: plan Gratis asignado, correo sin confirmar");
  r = await api("POST", "/api/ai/story", { idea: "Tropi despierta en la playa de Veracruz y busca un mapa" });
  assert.equal(r.status, 403); assert.equal(r.json.code, "email_unverified"); ok("IA bloqueada hasta confirmar el correo (sin pedir suscripción)");
  r = await api("POST", "/api/billing/pdf/reserve", { key: "e2e_pdf_key_unverified01", source: "studio" });
  assert.equal(r.status, 403); ok("PDF bloqueado hasta confirmar el correo");
  r = await api("POST", "/api/comics", { title: "Borrador sin verificar" }); assert.equal(r.status, 201);
  await api("DELETE", `/api/comics/${r.json.id}`); ok("el editor funciona sin confirmar el correo");
  const verifyMail = testOutbox.find((m) => m.to === email && /Confirma tu correo/.test(m.subject));
  assert.ok(verifyMail); const vtoken = /verificar\?token=([a-f0-9]{64})/.exec(verifyMail!.text)![1]; ok("correo de verificación enviado al registrarse");
  r = await api("POST", "/api/auth/verify/resend", {}); assert.equal(r.status, 429); ok("reenvío limitado a uno por minuto");
  r = await api("POST", "/api/auth/verify", { token: "0".repeat(64) }); assert.equal(r.status, 400); ok("enlace de verificación falso rechazado");
  r = await api("POST", "/api/auth/verify", { token: vtoken }); assert.equal(r.status, 200);
  r = await api("GET", "/api/auth/me"); assert.equal(r.json.user.emailVerified, true); ok("correo confirmado");
  r = await api("POST", "/api/auth/verify", { token: vtoken }); assert.equal(r.status, 400); ok("el enlace de verificación sirve una sola vez");
  testOutbox.length = 0;

  // --- Freno a la creación masiva de cuentas (límite diario por IP, guardado en PostgreSQL)
  {
    const keep = cookie;
    await pool.query("DELETE FROM signup_attempts");
    process.env.SIGNUP_LIMIT_PER_IP_PER_DAY = "2";
    const reg = (k: number) => { cookie = ""; return api("POST", "/api/auth/register", { name: "Masivo", email: `mass${k}_${email}`, password: "password123", ...CONSENT }); };
    assert.equal((await reg(1)).status, 201); assert.equal((await reg(2)).status, 201);
    r = await reg(3); assert.equal(r.status, 429); assert.match(r.json.message, /demasiadas cuentas/);
    delete process.env.SIGNUP_LIMIT_PER_IP_PER_DAY; await pool.query("DELETE FROM signup_attempts");
    const ipRows = (await pool.query("SELECT count(*)::int AS n FROM signup_attempts")).rows[0].n; assert.equal(ipRows, 0);
    cookie = keep; testOutbox.length = 0; ok("máximo de cuentas nuevas por IP y día (la IP se guarda como hash)");
  }

  // --- Comentarios del sitio y acceso al panel del propietario
  r = await api("GET", "/api/feedback"); assert.equal(r.status, 200); ok("opiniones públicas disponibles");
  r = await api("POST", "/api/feedback", { rating: 5, comment: "La app de ComicKlu es sencilla de usar." });
  assert.equal(r.status, 201); ok("usuario envía reseña para moderación");
  r = await api("GET", "/api/feedback"); assert.equal(r.status, 200);
  assert.equal(r.json.length, 0); ok("comentario no aparece sin aprobación");
  r = await api("GET", "/api/admin/summary"); assert.equal(r.status, 403); ok("un cliente no accede a estadísticas privadas");
  r = await api("GET", "/api/admin/feedback"); assert.equal(r.status, 403); ok("un cliente no modera opiniones");

  // --- Cupos PDF compartidos (Gratis = 2 al mes), idempotencia y concurrencia
  r = await api("GET", "/api/auth/me"); assert.equal(r.json.limits.monthly.pdf, 2); assert.equal(r.json.usage.pdf, 0); ok("Gratis incluye 2 PDF al mes");
  const k1 = "e2e_pdf_key_0000000001", k2 = "e2e_pdf_key_0000000002";
  r = await api("POST", "/api/billing/pdf/reserve", { key: k1, source: "generator" }); assert.equal(r.status, 200); assert.equal(r.json.used, 1);
  r = await api("POST", "/api/billing/pdf/reserve", { key: k1, source: "generator" }); assert.equal(r.status, 200);
  assert.equal(r.json.reason, "reused"); assert.equal(r.json.used, 1); ok("reintento con la misma clave no descuenta otra descarga");
  r = await api("POST", "/api/billing/pdf/reserve", { key: "corta", source: "studio" }); assert.equal(r.status, 400); ok("clave PDF inválida rechazada");
  const burst = await Promise.all([k2, "e2e_pdf_key_0000000003", "e2e_pdf_key_0000000004"].map((key) =>
    api("POST", "/api/billing/pdf/reserve", { key, source: "studio" })));
  assert.equal(burst.filter((x) => x.status === 200).length, 1); assert.equal(burst.filter((x) => x.status === 402).length, 2);
  r = await api("GET", "/api/auth/me"); assert.equal(r.json.usage.pdf, 2); ok("cupo PDF atómico bajo concurrencia (nunca supera 2)");
  r = await api("POST", "/api/billing/pdf/reserve", { key: "e2e_pdf_key_0000000003", source: "studio" }); assert.equal(r.status, 402);
  r = await api("GET", "/api/auth/me"); assert.equal(r.json.usage.pdf, 2); ok("intento rechazado no queda registrado ni descuenta");
  r = await api("POST", "/api/video/reserve", { key: "e2e_video_key_000000001", source: "generator" });
  assert.equal(r.status, 402); assert.match(r.json.message, /no incluye videos/); ok("Gratis no incluye videos (reserva rechazada)");

  // --- comics + límites free
  r = await api("POST", "/api/comics", { title: "Mi cómic", style: "manga", panels: [{ caption: "Hola" }] });
  assert.equal(r.status, 201); const id = r.json.id; assert.equal(r.json.panels.length, 1); ok("crear cómic");
  r = await api("POST", "/api/comics", { title: "Dos" }); assert.equal(r.status, 201);
  r = await api("POST", "/api/comics", { title: "Tres" }); assert.equal(r.status, 201);
  r = await api("POST", "/api/comics", { title: "Cuatro" }); assert.equal(r.status, 402); ok("límite de 3 cómics en plan Gratis");
  r = await api("PUT", `/api/comics/${id}`, { title: "X", panels: Array.from({ length: 13 }, () => ({})) });
  assert.equal(r.status, 402); ok("límite de 12 viñetas en plan Gratis");
  r = await api("PUT", `/api/comics/${id}`, { title: "Editado", story: "había una vez", style: "cyberpunk", panels: [{ caption: "a", imageUrl: "https://evil.example/x.png" }, { caption: "b" }] });
  assert.equal(r.status, 200); assert.equal(r.json.panels[0].imageUrl, null); assert.equal(r.json.panels.length, 2); ok("guardar + URL externa descartada");
  r = await api("GET", `/api/comics/${id}/export.json`);
  assert.equal(r.json.formato, "comic-studio/1"); assert.equal(r.json.vinetas.length, 2); ok("exportar JSON");

  // --- subida de imágenes
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
  let fd = new FormData(); fd.append("file", new Blob([png], { type: "image/png" }), "a.png");
  r = await api("POST", "/api/uploads", fd); assert.equal(r.status, 201); assert.match(r.json.url, /^\/media\/.+\.png$/); ok("subir PNG");
  fd = new FormData(); fd.append("file", new Blob(["<svg onload=alert(1)>"], { type: "image/png" }), "x.png");
  r = await api("POST", "/api/uploads", fd); assert.equal(r.status, 400); ok("rechaza archivo falso/SVG");
  r = await api("POST", "/api/uploads/from-url", { url: "http://127.0.0.1:5055/api/health" });
  assert.equal(r.status, 400); ok("SSRF: bloquea localhost");
  r = await api("POST", "/api/uploads/from-url", { url: "http://169.254.169.254/latest/meta-data" });
  assert.equal(r.status, 400); ok("SSRF: bloquea metadata cloud");
  const media = await fetch(base + (await api("GET", "/api/uploads")).json[0].url); assert.equal(media.status, 200); ok("archivo servido en /media");

  // --- usuario ajeno no accede
  const saved = cookie; cookie = "";
  await api("POST", "/api/auth/register", { name: "Otro", email: `o_${email}`, password: "password123", ...CONSENT });
  r = await api("GET", `/api/comics/${id}`); assert.equal(r.status, 404); ok("aislamiento entre usuarios");
  cookie = saved;

  // --- Premium: referencias privadas; PDF de pago bloqueado hasta configurar Stripe.
  r = await api("PUT", `/api/comics/${id}`, { title: "No permitido", settings: {
    characterReferenceUrl: (await api("GET", "/api/uploads")).json[0].url,
  } });
  assert.equal(r.status, 402); ok("plan Gratis no puede usar referencia Premium");
  r = await api("GET", `/api/billing/pdf/status/${id}`);
  assert.equal(r.status, 200); assert.equal(r.json.paid, false); ok("PDF bloqueado antes de comprar");
  r = await api("POST", "/api/billing/pdf/checkout", { comicId: id });
  assert.equal(r.status, 503); ok("PDF no cobra mientras falta precio en entorno");

  // --- IA gratuita / planes
  r = await api("POST", "/api/ai/story", { idea: "Una detective en una ciudad flotante", panelCount: 4 });
  assert.equal(r.status, 200); assert.equal(r.json.panels.length, 4); assert.equal(r.json.title, "Mi aventura");
  ok("guion gratis: reintenta si la IA responde mal y entiende JSON dentro de ```");
  r = await api("POST", "/api/ai/image", { prompt: "una detective bajo la lluvia", style: "cyberpunk" });
  assert.equal(r.status, 201); assert.match(r.json.url, /^\/media\/.+\.png$/);
  assert.equal((await fetch(base + r.json.url)).status, 200); ok("imagen con IA gratis (se guarda como archivo propio)");
  r = await api("POST", "/api/ai/image", { prompt: "FALLA siempre" }); assert.equal(r.status, 502);
  r = await api("GET", "/api/auth/me"); assert.equal(r.json.usage.image, 1); ok("si la IA falla no se descuenta del plan");
  r = await api("POST", "/api/ai/voice", { text: "hola" }); assert.equal(r.status, 402); ok("Gratis no incluye voz (402)");
  const [me] = await db.select().from(users).where(eq(users.email, email));
  await assert.rejects(() => consume(me, "voice"), LimitError);
  for (let i = 0; i < 4; i++) await consume(me, "image");
  await assert.rejects(() => consume(me, "image"), LimitError); ok("límite mensual de imágenes (5) atómico");
  {
    const { once } = await import("../server/usage");
    let calls = 0; const refundOnce = once(async () => { calls++; });
    await Promise.all([refundOnce(), refundOnce(), refundOnce()]); assert.equal(calls, 1); ok("un reembolso se aplica exactamente una vez");
  }

  // --- Stripe: checkout (sin llamar a Stripe real) y webhook firmado
  r = await api("POST", "/api/billing/portal", {}); assert.equal(r.status, 400); ok("portal sin cliente → 400");
  const stripe = new Stripe("sk_test_dummy");
  // Aislar Stripe del test: el webhook productivo consulta la suscripción actual.
  // La API real no debe recibir una petición con nuestra clave ficticia.
  const stripeService = (await import("../server/stripe")).getStripe();
  let latestSubscription: any = null;
  (stripeService.subscriptions as any).retrieve = async (id: string) => {
    if (!latestSubscription || latestSubscription.id !== id) throw new Error("Suscripción simulada no encontrada");
    return latestSubscription;
  };
  const sub = (status: string, price: string, cancel = false) => ({
    id: "evt_" + Math.random().toString(36).slice(2), object: "event", type: "customer.subscription.updated",
    data: { object: { id: "sub_123", object: "subscription", customer: "cus_e2e", status, cancel_at_period_end: cancel, metadata: { userId: me.id },
      items: { data: [{ current_period_end: Math.floor(Date.now() / 1000) + 30 * 86400, price: { id: price } }] } } },
  });
  const post = async (evt: object, secret = "whsec_test_secret") => {
    latestSubscription = (evt as { data: { object: unknown } }).data.object;
    const payload = JSON.stringify(evt);
    const header = stripe.webhooks.generateTestHeaderString({ payload, secret });
    return fetch(base + "/api/billing/webhook", { method: "POST", headers: { "content-type": "application/json", "stripe-signature": header }, body: payload });
  };
  let evt = sub("active", "price_test_pro_month");
  assert.equal((await post(evt, "whsec_equivocado")).status, 400); ok("webhook con firma falsa → 400");
  assert.equal((await post(evt)).status, 200);
  assert.equal(((await (await post(evt)).json()) as any).duplicate, true); ok("webhook idempotente");
  r = await api("GET", "/api/auth/me");
  assert.equal(r.json.effectivePlan, "pro"); assert.equal(r.json.limits.comics, 25); ok("webhook activa plan Pro");
  r = await api("POST", "/api/comics", { title: "Cuatro" }); assert.equal(r.status, 201); ok("Pro permite más cómics");

  // --- Fase 4: guion con escenas por viñeta y viñetas independientes
  r = await api("POST", "/api/ai/book-plan", { idea: "Tropi despierta en la playa de Veracruz", language: "español", pageCount: 2, panelCount: 4, scenes: true });
  assert.equal(r.status, 200, r.text); assert.deepEqual(r.json.scenes.map((x: string[]) => x.length), [4, 4]);
  assert.deepEqual(r.json.lettering.map((x: string[]) => x.length), [4, 4]); ok("guion por viñeta: conteos normalizados (2 páginas × 4)");
  r = await api("POST", "/api/ai/book-plan", { idea: "Tropi despierta en la playa de Veracruz", language: "español", pageCount: 8, panelCount: 4, scenes: true });
  assert.equal(r.status, 400); ok("guion por viñeta limitado a 24 viñetas por petición");
  const beforePanel = (await api("GET", "/api/auth/me")).json.usage.image;
  r = await api("POST", "/api/ai/panel", { scene: "Close-up of Tropi waking up on the sand", characters: "Tropi: palm tree", style: "_3d", panelCount: 4 });
  assert.equal(r.status, 201, r.text); assert.match(r.json.url, /^\/media\//);
  assert.equal((await api("GET", "/api/auth/me")).json.usage.image, beforePanel + 1); ok("viñeta individual: 1 imagen guardada y descontada");
  r = await api("POST", "/api/ai/panel", { scene: "FALLA forced provider error scene", panelCount: 4 });
  assert.equal(r.status, 502); assert.match(r.json.message, /demás no cambiaron/);
  assert.equal((await api("GET", "/api/auth/me")).json.usage.image, beforePanel + 1); ok("viñeta fallida: se reembolsa y no se cobra");
  r = await api("POST", "/api/ai/panel", { scene: "Tropi with reference", panelCount: 4, referenceUrl: "/media/00000000-0000-0000-0000-000000000000.png" });
  assert.equal(r.status, 402); ok("viñeta con referencia exige Premium");
  r = await api("POST", "/api/ai/panel", { scene: "x" }); assert.equal(r.status, 400); ok("viñeta sin escena válida → 400");
  r = await api("POST", "/api/billing/checkout", { plan: "premium" }); assert.equal(r.status, 409); assert.equal(r.json.usePortal, true); ok("checkout con suscripción activa → usar portal");

  // --- voz gratis (Pro): proveedor externo y respaldo local
  r = await api("POST", "/api/ai/voice", { text: "Hola, esta es una prueba", voice: "nova" });
  assert.equal(r.status, 201); assert.match(r.json.url, /\.mp3$/); ok("voz con IA gratis (proveedor externo)");
  let espeak = true; try { execFileSync("espeak-ng", ["--version"], { stdio: "ignore" }); } catch { espeak = false; }
  if (espeak) {
    r = await api("POST", "/api/ai/voice", { text: "FALLA hola mundo", voice: "onyx", language: "español" });
    assert.equal(r.status, 201); const a = await fetch(base + r.json.url); assert.equal(a.status, 200);
    assert.ok((await a.arrayBuffer()).byteLength > 2000); ok("voz: si el proveedor falla, se usa espeak-ng local");
  } else console.log("  - (espeak-ng no instalado: se omite la prueba del respaldo de voz)");

  // --- video real con ffmpeg (Pro)
  const imgPath = "/tmp/e2e_frame.png";
  execFileSync(process.env.FFMPEG_PATH || (await import("ffmpeg-static")).default as string, ["-y", "-f", "lavfi", "-i", "color=c=0xff3d81:s=640x360", "-frames:v", "1", imgPath], { stdio: "ignore" });
  fd = new FormData(); fd.append("file", new Blob([fs.readFileSync(imgPath)]), "f.png");
  const up = await api("POST", "/api/uploads", fd); assert.equal(up.status, 201);
  r = await api("PUT", `/api/comics/${id}`, { title: "Video", panels: [{ imageUrl: up.json.url, caption: "Primera viñeta del cómic" }, { imageUrl: up.json.url, dialogue: "Ana: ¡Funciona!" }] });
  assert.equal(r.status, 200);
  r = await api("POST", `/api/comics/${id}/video`, {}); assert.equal(r.status, 202);
  let status = "queued", url: string | null = null;
  for (let i = 0; i < 60 && !["done", "failed"].includes(status); i++) {
    await new Promise((s) => setTimeout(s, 1000));
    const l = (await api("GET", `/api/comics/${id}/renders`)).json[0]; status = l.status; url = l.url; if (l.error) console.log("   error:", l.error);
  }
  assert.equal(status, "done"); const v = await fetch(base + url!); assert.equal(v.status, 200);
  assert.ok((await v.arrayBuffer()).byteLength > 5000); ok(`video MP4 renderizado (${url})`);

  // --- Fase 6: video compuesto en el navegador (el servidor solo autoriza el cupo: Pro = 5 al mes)
  r = await api("GET", "/api/config"); assert.equal(r.json.video, true); ok("config: video disponible también en Vercel");
  const usedVideo = (await api("GET", "/api/auth/me")).json.usage.video;
  r = await api("POST", "/api/video/reserve", { key: "e2e_video_key_000000010", source: "studio", comicId: id });
  assert.equal(r.status, 200, r.text); assert.equal(r.json.used, usedVideo + 1);
  r = await api("POST", "/api/video/reserve", { key: "e2e_video_key_000000010", source: "studio", comicId: id });
  assert.equal(r.json.reason, "reused"); assert.equal(r.json.used, usedVideo + 1); ok("video: reintento con la misma clave no descuenta");
  r = await api("POST", "/api/video/reserve", { key: "e2e_video_key_000000011", source: "studio", comicId: 999999 });
  assert.equal(r.status, 404); ok("video: no se reserva sobre un cómic ajeno o inexistente");
  const vBurst = await Promise.all(Array.from({ length: 6 }, (_, k) => api("POST", "/api/video/reserve", { key: `e2e_video_key_00000002${k}`, source: "generator" })));
  assert.equal(vBurst.filter((x) => x.status === 200).length, 5 - usedVideo - 1);
  r = await api("GET", "/api/auth/me"); assert.equal(r.json.usage.video, 5); ok("video: cupo Pro atómico bajo concurrencia (nunca supera 5)");
  r = await api("POST", "/api/video/reserve", { key: "e2e_video_key_000000099", source: "generator" });
  assert.equal(r.status, 402); assert.match(r.json.message, /5 videos/); ok("video: cupo agotado → 402 sin cobro");
  r = await api("GET", "/api/auth/me"); assert.equal(r.json.usage.pdf, 2); ok("video y PDF no comparten contador");

  // --- cuenta: cambiar / recuperar contraseña, borrar cuenta
  r = await api("POST", "/api/auth/password", { current: "mala", password: "otraclave123" }); assert.equal(r.status, 400);
  r = await api("POST", "/api/auth/password", { current: "password123", password: "otraclave123" }); assert.equal(r.status, 200); ok("cambiar contraseña");
  const forgotCookie = cookie; cookie = "";
  r = await api("POST", "/api/auth/login", { email, password: "password123" }); assert.equal(r.status, 401);
  r = await api("POST", "/api/auth/login", { email, password: "otraclave123" }); assert.equal(r.status, 200); ok("la contraseña vieja ya no sirve");
  testOutbox.length = 0; // correos de verificación de otras cuentas de la prueba
  r = await api("POST", "/api/auth/forgot", { email: `no_existe_${email}` }); assert.equal(r.status, 200);
  assert.equal(testOutbox.length, 0); ok("recuperar: misma respuesta si la cuenta no existe (y no envía correo)");
  r = await api("POST", "/api/auth/forgot", { email }); assert.equal(r.status, 200); assert.equal(testOutbox.length, 1);
  const token = /token=([a-f0-9]+)/.exec(testOutbox[0].text)![1]; ok("recuperar: se envía el enlace por correo");
  r = await api("POST", "/api/auth/reset", { token: "x".repeat(64), password: "nuevaclave123" }); assert.equal(r.status, 400);
  r = await api("POST", "/api/auth/reset", { token, password: "nuevaclave123" }); assert.equal(r.status, 200);
  r = await api("POST", "/api/auth/reset", { token, password: "nuevaclave456" }); assert.equal(r.status, 400); ok("recuperar: el enlace sirve una sola vez");
  r = await api("GET", "/api/auth/me"); assert.equal(r.json.user, null); ok("restablecer cierra las sesiones abiertas");
  r = await api("POST", "/api/auth/login", { email, password: "nuevaclave123" }); assert.equal(r.status, 200);
  void forgotCookie;

  const delEmail = `del_${Date.now()}@test.dev`; const keep = cookie; cookie = "";
  await api("POST", "/api/auth/register", { name: "Borrar", email: delEmail, password: "password123", ...CONSENT });
  fd = new FormData(); fd.append("file", new Blob([PNG], { type: "image/png" }), "d.png");
  const delUp = await api("POST", "/api/uploads", fd); assert.equal(delUp.status, 201);
  r = await api("DELETE", "/api/auth/account", { password: "incorrecta" }); assert.equal(r.status, 400);
  r = await api("DELETE", "/api/auth/account", { password: "password123" }); assert.equal(r.status, 200);
  r = await api("GET", "/api/auth/me"); assert.equal(r.json.user, null);
  r = await api("POST", "/api/auth/login", { email: delEmail, password: "password123" }); assert.equal(r.status, 401);
  assert.equal((await fetch(base + delUp.json.url)).status, 404); ok("borrar cuenta: elimina usuario, sesión y archivos");
  cookie = keep;

  // --- cancelación
  evt = { ...sub("canceled", "price_test_pro_month"), type: "customer.subscription.deleted" };
  assert.equal((await post(evt)).status, 200);
  r = await api("GET", "/api/auth/me"); assert.equal(r.json.effectivePlan, "free"); ok("cancelación vuelve a Gratis");
  r = await api("POST", `/api/comics/${id}/video`, {}); assert.equal(r.status, 402); ok("sin plan no hay video");

  console.log("\nTODO OK");
} catch (e) {
  console.error("\nFALLÓ:", e);
  process.exitCode = 1;
} finally {
  await db.delete(users).where(eq(users.email, email)).catch(() => {});
  await db.delete(users).where(eq(users.email, `o_${email}`)).catch(() => {});
  await db.delete(users).where(eq(users.email, `del_${email.slice(4)}`)).catch(() => {});
  mockAi.close(); server.close(); await pool.end();
}
