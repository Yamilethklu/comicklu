// Prueba sin red de la voz con Cloudflare Workers AI (MeloTTS): respuesta JSON base64, binaria y error.
import assert from "node:assert/strict";
process.env.CLOUDFLARE_ACCOUNT_ID ||= "acct_test";
process.env.CLOUDFLARE_AI_TOKEN ||= "token_test";
const { cloudflareVoice } = await import("../server/ai");

const ok = (n: string) => console.log("  ✔", n);
const mp3 = Buffer.concat([Buffer.from("ID3"), Buffer.alloc(3000, 1)]);
const calls: { url: string; body: any }[] = [];
let reply: () => Response = () => new Response("{}");
globalThis.fetch = (async (url: string, init: RequestInit) => {
  calls.push({ url: String(url), body: JSON.parse(String(init.body)) });
  return reply();
}) as typeof fetch;

reply = () => new Response(JSON.stringify({ result: { audio: mp3.toString("base64") }, success: true }), { headers: { "content-type": "application/json" } });
let r = await cloudflareVoice("Tropi despierta en la playa", "español");
assert.equal(r.ext, "mp3"); assert.equal(r.buf.length, mp3.length);
assert.match(calls[0].url, /\/ai\/run\/@cf\/myshell-ai\/melotts$/); assert.deepEqual(calls[0].body, { prompt: "Tropi despierta en la playa", lang: "es" });
ok("JSON con audio base64 → MP3, idioma «español» → es");

reply = () => new Response(mp3, { headers: { "content-type": "audio/mpeg" } });
r = await cloudflareVoice("Hello", "inglés"); assert.equal(r.ext, "mp3"); assert.equal(calls[1].body.lang, "en"); ok("respuesta binaria audio/mpeg");

reply = () => new Response(mp3, { headers: { "content-type": "audio/mpeg" } });
await cloudflareVoice("Ciao", "italiano"); assert.equal(calls[2].body.lang, "es"); ok("idioma no admitido por MeloTTS → español");

reply = () => new Response(JSON.stringify({ errors: [{ code: 5006, message: "Bad input token=abcdefghijklmnopqrstuvwxyz0123456789" }] }), { status: 400 });
await assert.rejects(() => cloudflareVoice("x", "es"), (e: Error) => e.message.startsWith("Cloudflare voz HTTP 400: 5006") && !e.message.includes("abcdefghijklmnop"));
ok("error del proveedor con código y detalle sanitizado");

reply = () => new Response(JSON.stringify({ result: {} }), { headers: { "content-type": "application/json" } });
await assert.rejects(() => cloudflareVoice("x", "es"), /sin audio/); ok("respuesta sin audio se rechaza (se reembolsa en la ruta)");
console.log("\nVOZ OK");
