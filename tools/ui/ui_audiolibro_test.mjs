// Audiolibro: descargar las voces naturales (simuladas), elegirlas, una voz por personaje con la
// IA conectada o copiando en el chat, escuchar, crear los MP3 y abrir un libro solo para escucharlo.
// Sirve en cualquier idioma: busca los botones por su texto traducido y, fuera del español,
// avisa de textos que sigan en español.
// Uso: python tools/ui/correr.py ui_audiolibro_test.mjs 8775 [es|en|pt]
import { createRequire } from "module";
import { readFileSync } from "fs";
const require = createRequire(process.env.NODE_PATH + "/");
const { chromium } = require("playwright");
const [url, work, shots] = process.argv.slice(2);
const lang = process.env.UI_IDIOMA || "es";  // lo pone correr.py
const catalog = lang === "es" ? {} : JSON.parse(readFileSync(new URL(`../../src/traductor/locales/${lang}.json`, import.meta.url), "utf-8"));
const T = (es) => catalog[es] ?? es;

const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 }, locale: { es: "es-ES", en: "en-US", pt: "pt-BR" }[lang] });
await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(url).origin });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
const check = (ok, what) => { console.log(ok ? "✓" : "✗", what); if (!ok) process.exitCode = 1; };
const call = (name, ...args) => page.evaluate(([n, a]) => rpc(n, ...a), [name, args]);
const btn = (label, scope = page) => scope.getByRole("button", { name: T(label), exact: true }).first();
const waitTaskDone = async () => {
  await page.waitForTimeout(500);
  await page.waitForFunction(() => document.querySelector("#taskbar").hidden === true, null, { timeout: 30000 });
  await page.waitForTimeout(800);
};
// Fuera del español: textos de la interfaz que sigan en español (sin el libro ni lo que escribe la IA).
const SPANISH = lang === "es" ? null
  : new RegExp(String.raw`ción(?!\p{L})|sión(?!\p{L})|ñ|(?<!\p{L})(el|los|las|del|y|una|con|sin|libro|voces|personajes?|escuchar|todavía|quién|crear)(?!\p{L})`, "iu");
const leftovers = [];
const spanishCheck = async (name) => {
  if (!SPANISH) return;
  const texts = await page.evaluate(() => {
    const skip = ".reader-page .reader-p, textarea, .person strong, select, #project-name, .page-head h1, .link, .who, .reader-head h1, .recent";
    const out = new Set();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      const text = n.nodeValue.replace(/\s+/g, " ").trim();
      if (!text || !el || el.closest(skip) || el.closest("[hidden]") || el.closest("script, style")) continue;
      out.add(text);
    }
    for (const el of document.querySelectorAll("[placeholder], [title]")) {
      if (!el.closest("[hidden]")) for (const a of ["placeholder", "title"]) if (el.getAttribute(a)) out.add(el.getAttribute(a).trim());
    }
    return [...out];
  });
  const found = texts.filter((x) => SPANISH.test(x) || (catalog[x] !== undefined && catalog[x] !== x));
  if (found.length) {
    leftovers.push(...found);
    console.log(`  ${name}: textos a revisar →`, found.slice(0, 6).join(" | "));
  }
};
const shot = async (name, el = null) => {
  await page.evaluate(() => { document.querySelector("#toast").textContent = ""; });
  await page.mouse.move(1, 1);
  await page.waitForTimeout(300);
  await spanishCheck(name);
  if (el) await el.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${shots}/${name}.png` });
};

await page.goto(url);
await page.waitForSelector("#new-epub");
await page.fill("#new-epub", `${work}/book.epub`);
await page.fill("#new-folder", `${work}/proyecto`);
await page.selectOption("#new-lang", "es");
await page.locator(".card:has(#new-epub) button.gold").click();
await page.waitForSelector("ol.steps");
await call("set_provider", { tipo: "ollama", modelo: "modelo-de-prueba" }, "");
await page.evaluate(() => startTask(() => rpc("translate", "capitulo", 0)));
await waitTaskDone();
await call("save_segment", 0, 2, "—Los barcos llegan tarde —dijo el farero<x1/>.");
const nav = async (v) => { await page.click(`#sidebar a[data-view=${v}]`); await page.waitForTimeout(600); };
const row = (k) => page.locator(".audiobook table tr").nth(k);
const mode = (id) => page.locator(`.voice-modes input[value=${id}]`);

// 1) Antes de descargar: explica qué son, cuánto pesan y de dónde vienen. No baja nada sola.
await nav("audiolibro");
check(await btn("Descargar las voces").isVisible(), "ofrece descargar las voces naturales");
check(await page.locator(".audiobook").getByText(/ MB/).count() === 1, "dice cuánto pesa la descarga");
check(await btn("Crear MP3").count() === 0, "sin voces no ofrece crear MP3");
await shot("1-descargar");
await btn("Descargar las voces").click();
await waitTaskDone();

// 2) Voces: probar una, y narrador y diálogos con voces distintas.
check(await page.locator(".voice-pick option").count() === 12, "están las doce voces");
await btn("Probar").click();
await page.waitForFunction(() => speech.audio && speech.audio.currentTime > 0, null, { timeout: 5000 });
check(true, "«Probar» hace sonar la voz");
await mode("dialogos").check();
await page.waitForTimeout(500);
check(await page.locator(".voice-pick").count() === 2, "narrador y diálogos se eligen por separado");
const script = await call("reader_script", 0);
check(script.find((p) => p.n === 2).partes.map((p) => p.voz).join() === "lola,paul", "el diálogo y el narrador tienen voces distintas");
await shot("2-voces");

// 3) Una voz por personaje, con la IA conectada (simulada).
await mode("personajes").check();
await page.waitForTimeout(500);
await btn("Buscar quién habla con IA").click();
await waitTaskDone();
check(await page.locator(".person").count() === 1, "aparece el personaje con su voz");
await shot("3-personajes");

// 4) Escuchar: suena de a un trozo, resalta el párrafo, pausa, sigue y termina.
await row(0).getByRole("button", { name: T("Escuchar"), exact: true }).click();
await page.waitForSelector(".reader-page");
check(await page.locator(".who").first().textContent() === "Farero", "el lector muestra quién habla");
await page.evaluate(() => {
  window.__clips = 0;
  const play = Audio.prototype.play;
  Audio.prototype.play = function () { window.__clips += 1; return play.call(this); };
});
await btn("▶ Escuchar").click();
await page.waitForFunction(() => window.__clips >= 1);
await btn("Pausa").click();
const paused = await page.evaluate(() => window.__clips);
await page.waitForTimeout(1500);
check(await page.evaluate(() => window.__clips) - paused <= 1 && await page.evaluate(() => !speech.audio || speech.audio.paused), "«Pausa» la detiene");
await btn("▶ Seguir").click();
await page.waitForFunction(() => !speech.active, null, { timeout: 20000 });
const pieces = (await call("reader_script", 0)).flatMap((p) => p.partes).length;
check(await page.evaluate(() => window.__clips) >= pieces, "leyó el capítulo completo");
check(await page.locator(".reader-p.speaking").count() === 0, "al terminar no queda nada resaltado");
await shot("4-lector");
// Corregir quién habla.
await page.locator(".who").first().click();
await page.fill("#modal input", "Mirela");
await page.click("#modal-ok");
await page.waitForFunction(() => document.querySelector(".who").textContent === "Mirela");
check((await call("audiobook_status")).voces.personajes.some((p) => p.nombre === "Mirela" && p.voz), "corregir quién habla suma el personaje con su voz");

// 5) Crear los MP3.
await nav("audiolibro");
await btn("Crear audiolibro (MP3)").click();
await waitTaskDone();
let st = await call("audiobook_status");
check(st.capitulos.length === 1 && st.capitulos.every((c) => c.estado === "listo"), "el MP3 quedó creado");
check(readFileSync(`${st.carpeta}/${st.capitulos[0].archivo}`).subarray(0, 3).toString() === "ID3", "es un MP3 con sus datos");
check(await btn("Abrir la carpeta").isVisible(), "ofrece abrir la carpeta");
await shot("5-listo");

// 6) Modo manual: copiar y pegar en el chat.
await call("set_provider", { tipo: "manual" }, "");
await call("save_segment", 0, 2, "—Los barcos no llegan —dijo el farero<x1/>.");
await page.evaluate(async () => { await refreshSummary(); await render(); });
await page.waitForTimeout(500);
check((await call("audiobook_status")).capitulos[0].estado === "cambio", "si cambia el texto, avisa que hay que rehacer el MP3");
await page.locator(".audiobook .card").nth(1).getByRole("button", { name: T("Copiar instrucciones"), exact: true }).click();
await page.waitForTimeout(500);
check((await page.evaluate(() => navigator.clipboard.readText())).includes('<p id="2" speech="yes">'), "copia las instrucciones");
await shot("6-manual");
await page.fill(".audiobook textarea", '```\n<who id="2">Farero</who>\n```');
await btn("Importar").click();
await page.waitForTimeout(700);
check((await call("audiobook_status")).sin_asignar === 0, "importa la respuesta del chat");

// 7) Escuchar un libro cualquiera, sin traducirlo.
await page.click("#btn-close-project");
await page.waitForSelector("#listen-epub");
await page.locator("#listen-epub").scrollIntoViewIfNeeded();
await shot("7-inicio");
await page.fill("#listen-epub", `${work}/cuento.epub`);
await page.locator(".listen-card").getByRole("button", { name: T("Escuchar"), exact: true }).click();
await page.waitForSelector(".audiobook table");
await page.waitForTimeout(500);
check(await page.locator(".page-head").count() === 1, "la pantalla se dibuja una sola vez");
check(await page.locator("#sidebar a:visible").count() === 2, "solo se ven las pantallas para escuchar");
await shot("8-solo-escuchar");
await row(0).locator("button.link").click();
await page.waitForSelector(".reader-page");
check(await page.locator(".reader-p.untranslated").count() === 0 && await btn("▶ Escuchar").isEnabled(), "se lee el libro tal como está");
await shot("9-lector-solo-escuchar");
await btn("▶ Escuchar").click();
await page.waitForFunction(() => window.__clips > 0 && speech.active);
await btn("‹ Audiolibro").click();
await page.waitForTimeout(500);
check(await page.evaluate(() => !speech.active && !speech.audio), "al salir del lector se calla");

// 8) Borrar las voces descargadas.
await btn("Borrar las voces descargadas").click();
await page.click("#modal-ok");
await page.waitForTimeout(600);
check(await btn("Descargar las voces").isVisible(), "las voces se pueden borrar");

console.log("textos a revisar:", leftovers.length);
console.log("errores:", errors.length ? errors : "ninguno");
if (errors.length || leftovers.length) process.exitCode = 1;
await browser.close();
