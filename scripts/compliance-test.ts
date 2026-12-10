// Pruebas de cumplimiento (App Store 1.2, 5.1.1(v), 5.1.2(i); LFPDPPP/RGPD). Requiere Postgres.
// Uso: DATABASE_URL=... npm run test:compliance
process.env.NODE_ENV = "test";
process.env.UPLOAD_DIR = "/tmp/comic-compliance-uploads";
process.env.POLLINATIONS_TEXT_URL = "http://localhost:5058/openai";
process.env.POLLINATIONS_IMAGE_URL = "http://localhost:5058/img/{prompt}";
process.env.AI_RETRY_DELAY_MS = "10";
process.env.EMAIL_VERIFICATION = "off";

import assert from "node:assert/strict";
import http from "node:http";
import { eq, like } from "drizzle-orm";

let aiCalls = 0;
const mockAi = http.createServer((req, res) => {
  aiCalls++;
  let body = ""; req.on("data", (c) => (body += c));
  req.on("end", () => {
    const story = { title: "Tropi", synopsis: "Aventura", panels: [{ caption: "Playa", dialogue: "Tropi: ¡hola!", prompt: "palm tree on a beach" }] };
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(story) } }] }));
  });
});
await new Promise<void>((r) => mockAi.listen(5058, r));

const { checkText } = await import("../server/compliance");
const { createApp } = await import("../server/index");
const { db, pool } = await import("../server/db");
const { users, comics } = await import("../shared/schema");
const { server } = await createApp();
await new Promise<void>((r) => server.listen(5057, r));
const base = "http://localhost:5057";
const ok = (name: string) => console.log("  ✔", name);

function client() {
  let cookie = "";
  return async (method: string, path: string, body?: unknown) => {
    const res = await fetch(base + path, {
      method, redirect: "manual",
      headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), cookie },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const sc = res.headers.get("set-cookie"); if (sc) cookie = sc.split(";")[0];
    const text = await res.text(); let json: any = null; try { json = JSON.parse(text); } catch {}
    return { status: res.status, json, headers: res.headers };
  };
}

const tag = `cmp_${Date.now()}`;
const mail = (n: string) => `${n}_${tag}@test.dev`;
try {
  // --- Filtro de contenido (unidad)
  assert.equal(checkText("Tropi el árbol bebe aguardiente en la playa con sus amigos").ok, true);
  assert.equal(checkText("Los niños juegan al fútbol en el parque").ok, true);
  assert.equal(checkText("Un dragón ataca el castillo y el héroe lo vence").ok, true);
  assert.equal(checkText("Código postal 06000, CP de la Ciudad de México").ok, true);
  assert.equal(checkText("una niña de 12 años desnuda").category, "menores");
  assert.equal(checkText("sexy schoolgirl").category, "menores");
  assert.equal(checkText("escena porno explícita").category, "sexual");
  assert.equal(checkText("deepfake de mi vecina").category, "deepfake");
  assert.equal(checkText("lolicon").category, "menores");
  ok("filtro: permite historias normales (incluida la de Tropi) y bloquea contenido prohibido");

  // --- Registro: términos y edad obligatorios
  const a = client();
  let r = await a("POST", "/api/auth/register", { name: "Ana", email: mail("a"), password: "password123" });
  assert.equal(r.status, 400); assert.match(r.json.message, /Términos/);
  r = await a("POST", "/api/auth/register", { name: "Ana", email: mail("a"), password: "password123", acceptTerms: true });
  assert.equal(r.status, 400); assert.match(r.json.message, /13 años/);
  ok("registro exige aceptar términos/privacidad y confirmar edad mínima");
  r = await a("POST", "/api/auth/register", { name: "Ana", email: mail("a"), password: "password123", acceptTerms: true, ageConfirmed: true });
  assert.equal(r.status, 201);
  r = await a("GET", "/api/auth/me");
  assert.deepEqual([r.json.consent.needsTerms, r.json.consent.needsAiConsent], [false, true]);
  ok("registro guarda consentimiento; permiso de IA separado y no marcado por defecto");

  // --- IA sin permiso → 428; con permiso → funciona; contenido prohibido → 422 sin gastar cupo
  r = await a("POST", "/api/ai/story", { idea: "Tropi descubre un tesoro en la playa", panelCount: 1 });
  assert.equal(r.status, 428); assert.equal(r.json.code, "consent_required");
  assert.equal(aiCalls, 0); ok("sin permiso no se envía nada a la IA (428)");
  r = await a("POST", "/api/auth/ai-consent", { granted: true }); assert.equal(r.status, 200);
  assert.equal(r.json.consent.needsAiConsent, false);
  r = await a("POST", "/api/ai/story", { idea: "Tropi descubre un tesoro en la playa", panelCount: 1 });
  assert.equal(r.status, 200, JSON.stringify(r.json)); ok("con permiso la IA funciona");
  const before = (await a("GET", "/api/auth/me")).json.usage.story;
  const calls = aiCalls;
  r = await a("POST", "/api/ai/story", { idea: "escena porno explícita con dos adultos", panelCount: 1 });
  assert.equal(r.status, 422); assert.equal(r.json.code, "content_blocked");
  assert.equal(aiCalls, calls); assert.equal((await a("GET", "/api/auth/me")).json.usage.story, before);
  ok("contenido prohibido rechazado antes de llamar a la IA y sin consumir cupo");
  r = await a("POST", "/api/auth/ai-consent", { granted: false });
  r = await a("POST", "/api/ai/story", { idea: "Tropi descubre un tesoro en la playa", panelCount: 1 });
  assert.equal(r.status, 428); ok("retirar el permiso de IA vuelve a bloquear la IA");

  // --- Publicar: filtro de normas
  r = await a("POST", "/api/comics", { title: "Escena porno", panels: [] }); const badId = r.json.id;
  r = await a("POST", `/api/social/comics/${badId}/toggle-public`); assert.equal(r.status, 422);
  r = await a("POST", "/api/comics", { title: "Tropi y el aguardiente", synopsis: "Una aventura en la playa", panels: [{ caption: "Hola", dialogue: "Tropi: ¡salud!" }] });
  const comicId = r.json.id;
  r = await a("POST", `/api/social/comics/${comicId}/toggle-public`); assert.equal(r.status, 200); assert.equal(r.json.isPublic, true);
  ok("publicar en Explorar pasa por el filtro de normas");

  // --- Denuncias y bloqueos
  const b = client(); const c = client(); const d = client();
  for (const [cl, n] of [[b, "b"], [c, "c"], [d, "d"]] as const) {
    r = await cl("POST", "/api/auth/register", { name: `User ${n}`, email: mail(n), password: "password123", acceptTerms: true, ageConfirmed: true });
    assert.equal(r.status, 201);
  }
  const anaId = (await a("GET", "/api/auth/me")).json.user.id;
  r = await a("POST", "/api/social/report", { targetType: "comic", targetId: comicId, reason: "spam" });
  assert.equal(r.status, 400); ok("no se puede denunciar el contenido propio");
  r = await b("POST", "/api/social/report", { targetType: "comic", targetId: comicId, reason: "acoso", details: "prueba" });
  assert.equal(r.status, 201);
  r = await b("POST", "/api/social/report", { targetType: "comic", targetId: comicId, reason: "acoso" });
  assert.equal(r.status, 201); // repetida: se ignora (una por persona)
  r = await b("POST", `/api/social/comics/${comicId}/comments`, { content: "¡Me encanta Tropi!" }); assert.equal(r.status, 201);
  const commentId = r.json.id;
  r = await c("POST", `/api/social/comics/${comicId}/comments`, { content: "maricones todos" }); assert.equal(r.status, 422);
  ok("denuncias registradas (una por persona) y comentarios filtrados");

  // Bloqueo: c bloquea a Ana → no ve sus cómics, no puede comentar ni seguir; Ana tampoco a c.
  r = await c("POST", `/api/social/block/${anaId}`); assert.equal(r.status, 200);
  r = await c("GET", "/api/social/comics/public?limit=50");
  assert.ok(!r.json.some((x: any) => x.id === comicId));
  r = await c("POST", `/api/social/comics/${comicId}/comments`, { content: "hola" }); assert.equal(r.status, 403);
  r = await c("POST", `/api/social/creador/${anaId}/follow`); assert.equal(r.status, 403);
  r = await c("GET", `/api/social/creador/${anaId}`); assert.equal(r.status, 404);
  const cId = (await c("GET", "/api/auth/me")).json.user.id;
  r = await a("POST", `/api/social/creador/${cId}/follow`); assert.equal(r.status, 403);
  r = await c("GET", "/api/social/blocks"); assert.equal(r.json.length, 1);
  r = await c("DELETE", `/api/social/block/${anaId}`); assert.equal(r.status, 200);
  r = await c("GET", "/api/social/comics/public?limit=50"); assert.ok(r.json.some((x: any) => x.id === comicId));
  ok("bloquear oculta el contenido e impide interactuar en ambos sentidos; desbloquear lo revierte");

  // Ocultación automática con 3 denuncias distintas
  await c("POST", "/api/social/report", { targetType: "comic", targetId: comicId, reason: "spam" });
  r = await d("POST", "/api/social/report", { targetType: "comic", targetId: comicId, reason: "odio" }); assert.equal(r.status, 201);
  const [hidden] = await db.select({ p: comics.isPublic }).from(comics).where(eq(comics.id, comicId));
  assert.equal(hidden.p, false); ok("3 denuncias de personas distintas ocultan el cómic hasta revisión");

  // Comentario: lo puede borrar el autor del cómic
  r = await a("DELETE", `/api/social/comics/${comicId}/comments/${commentId}`); assert.equal(r.status, 200);
  ok("el autor del cómic puede borrar comentarios");

  // --- Administración: cola y suspensión
  await db.update(users).set({ role: "admin" }).where(eq(users.email, mail("d")));
  process.env.ADMIN_EMAILS = mail("d");
  const { env } = await import("../server/env"); env.adminEmails.push(mail("d"));
  r = await d("GET", "/api/admin/reports"); assert.equal(r.status, 200);
  const rep = r.json.find((x: any) => x.targetId === String(comicId));
  assert.ok(rep && rep.preview.includes("Tropi"));
  r = await b("GET", "/api/admin/reports"); assert.equal(r.status, 403);
  r = await d("PATCH", `/api/admin/reports/${rep.id}`, { action: "suspend", note: "prueba" }); assert.equal(r.status, 200);
  r = await a("GET", "/api/comics"); assert.equal(r.status, 403); assert.equal(r.json.code, "account_suspended");
  r = await client()("POST", "/api/auth/login", { email: mail("a"), password: "password123" });
  assert.equal(r.status, 403); ok("administración resuelve denuncias y la suspensión bloquea sesión e inicio de sesión");
  r = await d("GET", "/api/admin/reports?status=open"); assert.ok(!r.json.some((x: any) => x.targetId === String(comicId)));
  r = await d("DELETE", `/api/admin/suspensions/${anaId}`); assert.equal(r.status, 200);
  const a2 = client();
  r = await a2("POST", "/api/auth/login", { email: mail("a"), password: "password123" }); assert.equal(r.status, 200);
  ok("levantar la suspensión devuelve el acceso");

  // --- Exportación de datos y re-aceptación
  r = await a2("GET", "/api/auth/export");
  assert.equal(r.status, 200); assert.match(r.headers.get("content-disposition") ?? "", /attachment/);
  assert.equal(r.json.account.email, mail("a")); assert.ok(r.json.comics.length >= 2); assert.ok(!JSON.stringify(r.json).includes("scrypt$"));
  assert.ok(r.json.consent.terms_version); ok("exportación de datos (ARCO/portabilidad) sin la contraseña");
  await pool.query(`UPDATE user_consents SET terms_version = 'viejo' WHERE user_id = $1`, [anaId]);
  r = await a2("GET", "/api/auth/me"); assert.equal(r.json.consent.needsTerms, true);
  r = await a2("POST", "/api/auth/consent", { acceptTerms: true, ageConfirmed: true, aiConsent: true }); assert.equal(r.status, 200);
  assert.deepEqual([r.json.consent.needsTerms, r.json.consent.needsAiConsent], [false, false]);
  ok("al cambiar la versión de los términos se piden de nuevo");

  // --- Borrado de cuenta elimina consentimientos, denuncias recibidas y bloqueos
  r = await a2("DELETE", "/api/auth/account", { password: "password123" }); assert.equal(r.status, 200);
  const left = await pool.query(`SELECT (SELECT count(*) FROM user_consents WHERE user_id = $1) + (SELECT count(*) FROM user_blocks WHERE blocked_id = $1 OR blocker_id = $1) + (SELECT count(*) FROM content_reports WHERE target_user_id = $1) AS n`, [anaId]);
  assert.equal(Number(left.rows[0].n), 0); ok("borrar la cuenta elimina consentimientos, bloqueos y denuncias asociadas");

  console.log("\nCUMPLIMIENTO OK");
} catch (e) {
  console.error("\nFALLÓ:", e);
  process.exitCode = 1;
} finally {
  await db.delete(users).where(like(users.email, `%_${tag}@test.dev`)).catch(() => {});
  mockAi.close(); server.close(); await pool.end();
}
