// Prueba sin red del arreglo del HTTP 400 de Cloudflare (referencia < 512×512 y prompt ≤ 2048).
import assert from "node:assert/strict";
import sharp from "sharp";
import { clampPrompt, modelDimension, prepareReferenceImage, referencePrompt, sanitizeProviderError, PROMPT_MAX_CHARS } from "../server/reference-image";

const ok = (n: string) => console.log("  ✔", n);
const big = await sharp({ create: { width: 2048, height: 1536, channels: 4, background: { r: 30, g: 160, b: 60, alpha: 1 } } }).jpeg().toBuffer();
const ref = await prepareReferenceImage(big);
assert.ok(ref.width < 512 && ref.height < 512); assert.equal(ref.width, 504); assert.equal(ref.height, 378);
const meta = await sharp(ref.buf).metadata(); assert.equal(meta.format, "png"); ok("referencia 2048×1536 → 504×378 PNG (menor que 512×512)");
const tall = await prepareReferenceImage(await sharp({ create: { width: 600, height: 3000, channels: 3, background: "#000" } }).png().toBuffer());
assert.ok(tall.height <= 504 && tall.width < 512); ok("referencia vertical conserva proporción");
const small = await prepareReferenceImage(await sharp({ create: { width: 300, height: 200, channels: 3, background: "#fff" } }).webp().toBuffer());
assert.equal(small.width, 300); ok("referencia pequeña no se agranda");
await assert.rejects(() => prepareReferenceImage(Buffer.from("no es imagen"))); ok("bytes inválidos se rechazan");
assert.deepEqual([modelDimension(720), modelDimension(1280), modelDimension(100), modelDimension(5000), modelDimension(1000)], [720, 1280, 256, 1920, 992]); ok("dimensiones dentro de 256–1920 y múltiplos de 16");
const long = "palm tree ".repeat(600);
assert.ok(clampPrompt(long).length <= PROMPT_MAX_CHARS); assert.ok(!clampPrompt(long).endsWith(" ")); ok("prompt recortado a 2048 caracteres");
const rp = referencePrompt("Tropi walks through sugar cane fields at sunset, wide shot. " + long, "Tropi: palm tree with green fronds");
assert.ok(rp.length <= PROMPT_MAX_CHARS); assert.ok(rp.startsWith("Scene: Tropi walks")); assert.ok(rp.includes("Character sheet: Tropi")); ok("prompt de referencia: escena primero + ficha, dentro del límite");
const s = sanitizeProviderError(JSON.stringify({ errors: [{ code: 5006, message: "Bad input: input_image_0 must be smaller than 512x512 https://x.y/z?sig=abc" }] }));
assert.ok(s.startsWith("5006: Bad input")); assert.ok(!s.includes("https://")); ok("detalle del proveedor sanitizado");
assert.ok(!sanitizeProviderError("Bearer abcdefghijklmnopqrstuvwxyz0123456789ABCDEF").includes("abcdefghij")); ok("tokens redactados en logs");
console.log("\nREFERENCIA OK");
