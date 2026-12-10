// Pruebas sin red: normalización del guion (servidor) y modelo de libro v2 (cliente).
import assert from "node:assert/strict";
import { normalizeBookPlan, splitPanels, bookPlanSystemPrompt } from "../server/book-plan";
import { cellRects, panelAt, parseBook, bookSequence, PAGE_SIZE, newPanel, type BookV2 } from "../client/src/lib/book";

const ok = (n: string) => console.log("  ✔", n);

// --- guion
const raw = {
  title: "Tropi y el mapa de sabores", characters: { tropi: "palm tree with green fronds" },
  pages: ["Tropi despierta en la playa de Veracruz al amanecer.", { description: "Tropi recorre cañaverales y encuentra una hacienda." }, "Página extra que sobra."],
  lettering: [["¡Qué sueño!", "¿Dónde estoy?", "Uno", "Dos", "Tres de más"], ["Solo una"]],
  scenes: [["Close-up of Tropi waking on the sand", "Wide shot of the beach"], []],
};
const plan = normalizeBookPlan(raw, 2, 4, true);
assert.equal(plan.pages.length, 2); assert.ok(plan.pages[1].includes("cañaverales")); ok("páginas sobrantes se recortan y objetos se vuelven texto");
assert.deepEqual(plan.lettering.map((r) => r.length), [4, 4]); assert.equal(plan.lettering[1][3], ""); ok("rotulación ajustada a 4 viñetas por página");
assert.deepEqual(plan.scenes!.map((r) => r.length), [4, 4]); assert.equal(plan.scenes![0][0], "Close-up of Tropi waking on the sand"); ok("escenas por viñeta completas aunque la IA falle el conteo");
assert.ok(plan.characters.includes("palm tree")); ok("ficha de personajes en texto");
assert.throws(() => normalizeBookPlan({ pages: ["Solo una página válida."] }, 2, 4, false), /faltan páginas/); ok("si faltan páginas se rechaza (no se inventan)");
assert.equal(normalizeBookPlan(raw, 2, 4, false).scenes, undefined); ok("sin escenas cuando no se piden");
assert.deepEqual(splitPanels("Panel 1: Tropi wakes up. Panel 2: Tropi walks. Panel 3: Tropi runs fast. Panel 4: Tropi finds a map.", 4).length, 4); ok("separa 'Panel N:' en viñetas");
assert.ok(bookPlanSystemPrompt(2, 4, "español", true).includes("exactly 4 strings")); ok("prompt pide escenas por viñeta");

// --- geometría
const [W, H] = PAGE_SIZE.a4;
for (const n of [4, 6, 8]) {
  const cells = cellRects(n, W, H);
  assert.equal(cells.length, n);
  for (const c of cells) assert.ok(c.x >= 0 && c.y >= 0 && c.x + c.w <= W + 0.5 && c.y + c.h <= H + 0.5);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const a = cells[i], b = cells[j];
    assert.ok(a.x + a.w <= b.x || b.x + b.w <= a.x || a.y + a.h <= b.y || b.y + b.h <= a.y, "celdas superpuestas");
  }
}
ok("celdas dentro de la página y sin superposición (4/6/8)");
const c = cellRects(6, W, H)[3];
assert.equal(panelAt(6, W, H, c.x + c.w / 2, c.y + c.h / 2), 3); assert.equal(panelAt(6, W, H, 2, 2), -1); ok("clic → viñeta correcta");

// --- migración v1 → v2
const v1 = JSON.stringify({ version: 1, format: "letter", panelCount: 6, chapters: [{
  title: "Capítulo 1", idea: "Tropi despierta", count: 2, summary: "s",
  pages: ["https://api.example/media/aaa.png", "/media/bbb.png"],
  lettering: { "/media/bbb.png": ["Hola"] }, positions: { "/media/bbb.png": [20] }, horizontal: { "/media/bbb.png": [5] },
}] });
const migrated = parseBook(v1);
assert.equal(migrated.version, 2); assert.equal(migrated.format, "letter"); assert.equal(migrated.panelCount, 6);
const [p1, p2] = migrated.chapters[0].pages;
assert.ok(p1.kind === "image" && p1.url === "/media/aaa.png"); ok("v1: URL absoluta pasa a /media/…");
assert.ok(p2.kind === "image" && p2.lettering[0] === "Hola" && p2.y[0] === 20 && p2.x[0] === 5); ok("v1: textos y posiciones se conservan");
assert.throws(() => parseBook(JSON.stringify({ version: 9, chapters: [{}] }))); ok("versión desconocida se rechaza");

// --- libro completo
const book: BookV2 = { version: 2, format: "a4", panelCount: 4, chapters: [
  { id: "c1", title: "La playa", idea: "", count: 1, summary: "", pages: [
    { kind: "image", id: "front", url: "/media/f.png", cover: "front", title: "Tropi", lettering: [], x: [], y: [] },
    { kind: "panels", id: "p1", panels: [newPanel("a"), newPanel("b"), newPanel("c"), newPanel("d")] },
  ] },
  { id: "c2", title: "El templo", idea: "", count: 1, summary: "", pages: [
    { kind: "panels", id: "p2", panels: [newPanel("e"), newPanel("f"), newPanel("g"), newPanel("h")] },
    { kind: "image", id: "back", url: "/media/b.png", cover: "back", lettering: [], x: [], y: [] },
  ] },
] };
const seq = bookSequence(book, { title: "Tropi" }).map((p) => p.kind === "text" ? `${p.role}:${p.title}` : p.id);
assert.deepEqual(seq, ["front", "chapter:La playa", "p1", "chapter:El templo", "p2", "end:Fin", "back"]); ok("libro: portada, portadillas, páginas, Fin y contraportada");
const single = bookSequence({ ...book, chapters: [book.chapters[0]] }, { title: "T" }).map((p) => p.id);
assert.deepEqual(single, ["front", "p1", "end"]); ok("un solo capítulo: sin portadilla");
assert.deepEqual(bookSequence({ ...book, chapters: [{ ...book.chapters[0], pages: [] }] }, { title: "T" }), []); ok("libro vacío: nada que exportar");
console.log("\nLIBRO OK");
