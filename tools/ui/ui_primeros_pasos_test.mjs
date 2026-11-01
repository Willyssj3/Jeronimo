// Primeros pasos de un proyecto nuevo: elegir la IA, referencias y preparar el libro con la IA.
// Prueba el modo manual (copiar y pegar en el chat), la IA conectada (simulada) y «Ocultar».
// Sirve en cualquier idioma: busca los botones por su texto traducido y, fuera del español,
// avisa de textos que sigan en español.
// Uso: python tools/ui/correr.py ui_primeros_pasos_test.mjs 8773 [es|en|pt]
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
const btn = (label, scope = page) => scope.getByRole("button", { name: T(label), exact: true }).first();
const card = page.locator(".first-steps");
const call = (name, ...args) => page.evaluate(([n, a]) => rpc(n, ...a), [name, args]);
const waitTaskDone = async () => {
  await page.waitForTimeout(500);
  await page.waitForFunction(() => document.querySelector("#taskbar").hidden === true, null, { timeout: 30000 });
  await page.waitForTimeout(800);
};

const SPANISH = lang === "es" ? null
  : new RegExp(String.raw`ción(?!\p{L})|ñ|(?<!\p{L})(el|los|las|del|y|una|con|sin|libro|guía|glosario|análisis|referencia|elige|primeros)(?!\p{L})`, "iu");
const leftovers = [];
const spanishCheck = async (name) => {
  if (!SPANISH) return;
  const texts = await page.evaluate(() => {
    const skip = "#project-name, .title-row h1, .lead, textarea, input, select#ui-lang, .recent";
    const out = new Set();
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      const text = n.nodeValue.replace(/\s+/g, " ").trim();
      if (!text || !el || el.closest(skip) || el.closest("[hidden]") || el.closest("script, style")) continue;
      out.add(text);
    }
    return [...out];
  });
  const found = texts.filter((x) => SPANISH.test(x) || (catalog[x] !== undefined && catalog[x] !== x));
  if (found.length) {
    leftovers.push(...found);
    console.log(`  ${name}: textos a revisar →`, found.slice(0, 6).join(" | "));
  }
};
const shot = async (name) => {
  await page.evaluate(() => { document.querySelector("#toast").textContent = ""; });
  await page.mouse.move(1, 1);
  await page.waitForTimeout(300);
  await spanishCheck(name);
  await page.screenshot({ path: `${shots}/${name}.png` });
};
const createProject = async (folder) => {
  await page.fill("#new-epub", `${work}/book.epub`);
  await page.fill("#new-folder", folder);
  await page.selectOption("#new-lang", "es");
  await page.locator(".card:has(#new-epub) button.gold").click();
  await page.waitForSelector("ol.steps");
  await page.waitForTimeout(300);
};
const closeProject = async () => {
  await page.click("#btn-close-project");
  await page.waitForSelector("#new-epub");
};

await page.goto(url);
await page.waitForSelector("#new-epub");

// 1) Proyecto nuevo, sin IA elegida: la tarjeta muestra los tres pasos.
await createProject(`${work}/manual`);
check(await card.isVisible(), "la tarjeta «Primeros pasos» aparece al crear el proyecto");
check(await card.locator(".steps li.done").count() === 0, "todavía no hay pasos hechos");
await shot("1-primeros-pasos");

// 2) Modo manual: «Usar mi chat», y las instrucciones del análisis se copian ahí mismo.
await btn("Usar mi chat", card).click();
await page.waitForSelector(".first-steps .steps li.done");
await btn("Empezar", card).waitFor();
check(await card.locator(".steps li.done").count() === 1, "la IA quedó elegida (modo manual)");
await shot("2-modo-manual");
await card.locator(".row", { hasText: T("Análisis del libro") }).getByRole("button", { name: T("Empezar"), exact: true }).click();
await btn("Copiar instrucciones", card).click();
await page.waitForTimeout(400);
const prompt = await page.evaluate(() => navigator.clipboard.readText());
const ids = [...prompt.matchAll(/\[\[CHAPTER (\d+):/g)].map((m) => m[1]);
check(ids.length > 0, "las instrucciones del análisis quedaron copiadas");
await card.locator("textarea").fill(JSON.stringify({
  summary: "Una pescadora y un farero esperan los barcos.",
  chapters: ids.map((id) => ({ id, summary: "Resumen de prueba." })),
  terms: [{ term: "Harrowgate", type: "lugar", note: "puerto" }],
}));
await shot("3-respuesta-pegada");
await btn("Solo importar", card).click();
await page.waitForFunction(() => !document.querySelector(".first-steps"), null, { timeout: 15000 });
check(await card.count() === 0, "con el análisis hecho (sin referencias), la tarjeta se va sola");
check((await call("project_summary")).sinopsis === true, "el proyecto quedó con su sinopsis");

// 3) Con IA conectada (simulada) y un libro de referencia: «Preparar ahora».
await closeProject();
await createProject(`${work}/conectada`);
await call("set_provider", { tipo: "ollama", modelo: "modelo-de-prueba" }, "");
await page.click("#sidebar a[data-view=referencias]");
await page.fill("#ref-src", `${work}/ref_en.epub`);
await page.fill("#ref-tgt", `${work}/ref_es.epub`);
await page.locator(".card:has(#ref-src) .row.end button").click();
await waitTaskDone();
await page.click("#sidebar a[data-view=resumen]");
await page.waitForTimeout(500);
check(await card.locator(".steps li.done").count() === 2, "IA y referencias, listas");
await shot("4-listo-para-preparar");
await btn("Preparar ahora", card).click();
await waitTaskDone();
const s = await call("project_summary");
check(s.estilo && s.glosario > 0 && s.sinopsis, "la IA armó la guía, el glosario y el análisis");
check(await card.count() === 0, "con todo preparado, la tarjeta se va sola");
await shot("5-preparado");

// 4) «Ocultar»: no vuelve a aparecer en ese proyecto.
await closeProject();
await createProject(`${work}/oculta`);
await btn("Ocultar", card).click();
await page.waitForTimeout(400);
await page.evaluate(async () => { state.summary = await rpc("project_summary"); render(); });
await page.waitForTimeout(300);
check(await card.count() === 0, "«Ocultar» la saca y no vuelve");

if (SPANISH) console.log("textos a revisar:", leftovers.length ? [...new Set(leftovers)] : 0);
if (leftovers.length) process.exitCode = 1;
console.log("errores:", errors.length ? errors : "ninguno");
if (errors.length) process.exitCode = 1;
await browser.close();
