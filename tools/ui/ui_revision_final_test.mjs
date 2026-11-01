// Revisión final del libro completo, en «Control de calidad»: con la IA conectada (simulada),
// propuestas para aceptar, dudas resueltas, observaciones, «Empezar de nuevo» y el modo manual.
// Sirve en cualquier idioma: busca los botones por su texto traducido y, fuera del español,
// avisa de textos que sigan en español.
// Uso: python tools/ui/correr.py ui_revision_final_test.mjs 8774 [es|en|pt]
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
const card = page.locator(".final-review");
const chip = (kind) => page.locator(".qa-chip").filter({ hasText: T(kind) });
const rowOf = (kind) => page.locator(".qa-group .qa-row").filter({ hasText: T(kind) });
const waitTaskDone = async () => {
  await page.waitForTimeout(500);
  await page.waitForFunction(() => document.querySelector("#taskbar").hidden === true, null, { timeout: 30000 });
  await page.waitForTimeout(800);
};
const openQuality = async () => {
  await page.evaluate(async () => {
    state.summary = await rpc("project_summary");
    if (state.view === "calidad") await render();
    else go("calidad");
  });
  await page.waitForSelector(".qa-summary");
  await page.waitForTimeout(500);
};

// Fuera del español: textos de la interfaz que sigan en español (sin el libro ni lo que escribe la IA).
const SPANISH = lang === "es" ? null
  : new RegExp(String.raw`ción(?!\p{L})|sión(?!\p{L})|ñ|(?<!\p{L})(el|los|las|del|y|una|con|sin|libro|leído|párrafos?|propuestas?|dudas?|todavía|empezar|observaciones)(?!\p{L})`, "iu");
const leftovers = [];
const spanishCheck = async (name) => {
  if (!SPANISH) return;
  const texts = await page.evaluate(() => {
    const skip = ".frag, .diff, textarea, .ai-text, .qa-proposal .muted, .qa-opinion, select#ui-lang, .qa-group h3, .final-notes strong";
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

// Proyecto con la IA conectada (simulada), su conocimiento y dos de los tres capítulos traducidos.
await page.goto(url);
await page.waitForSelector("#new-epub");
await page.fill("#new-epub", `${work}/book.epub`);
await page.fill("#new-folder", `${work}/proyecto`);
await page.selectOption("#new-lang", "es");
await page.locator(".card:has(#new-epub) button.gold").click();
await page.waitForSelector("ol.steps");
await call("set_provider", { tipo: "ollama", modelo: "modelo-de-prueba" }, "");
await page.evaluate(() => startTask(() => rpc("prepare", ["analisis", "terminos"])));
await waitTaskDone();
for (const index of [0, 1]) {
  await page.evaluate((i) => startTask(() => rpc("translate", "capitulo", i)), index);
  await waitTaskDone();
}

// 1) Antes: la tarjeta explica qué hace y avisa que falta un capítulo; las dudas ya se ven, sin IA.
await openQuality();
check(await card.isVisible(), "la tarjeta «Revisión final» aparece en Control de calidad");
check(await card.locator(".warn").count() === 1, "avisa que todavía falta traducir un capítulo");
check(await chip("Dudas de la traducción").count() === 1, "las dudas de la traducción tienen su filtro");
await shot("1-antes");

// 2) Con la IA conectada: lee todo el libro y deja propuestas, dudas resueltas y observaciones.
await btn("Revisar el libro completo", card).click();
await waitTaskDone();
const st = await call("final_status");
check(st.pendientes === 0 && st.revisados > 0, "leyó todo lo traducido");
check(await card.getByText(T("Ya leyó todo el libro.")).count() === 1, "la tarjeta dice que ya leyó todo");
check(await card.locator(".final-notes .qa-row").count() === st.observaciones.length && st.observaciones.length > 0,
  "muestra las observaciones de la IA");
check(await chip("Revisión final").count() === 1, "las propuestas tienen su filtro «Revisión final»");
await shot("2-revision-terminada");

// 3) La propuesta se acepta desde su aviso (sin «Ignorar», que no aplica).
await chip("Revisión final").click();
await page.waitForTimeout(300);
const proposal = rowOf("Revisión final").first();
check(await proposal.locator(".qa-proposal").count() === 1, "el aviso muestra la propuesta con el cambio");
check(await btn("Ignorar", proposal).count() === 0, "una propuesta no se ignora: se acepta o se descarta");
await shot("3-propuesta", proposal);
await btn("Aceptar", proposal).click();
await page.waitForTimeout(800);
check((await call("chapter", 0)).segmentos[1].tgt.includes("PUERTOARADO"), "aceptada: el párrafo cambió");
check(await chip("Revisión final").count() === 0, "sin propuestas pendientes, el filtro se va");

// 4) Las dudas que la IA dio por resueltas muestran su respuesta.
await chip("Dudas de la traducción").click();
await page.waitForTimeout(300);
check(await page.locator(".qa-group .qa-opinion").count() >= 1, "una duda resuelta muestra la respuesta de la IA");
await shot("4-dudas");

// 5) «Listo» quita una observación; «Empezar de nuevo» vuelve a leer desde el principio.
const before = await card.locator(".final-notes .qa-row").count();
await btn("Listo", card.locator(".final-notes .qa-row").first()).click();
await page.waitForTimeout(600);
check(await card.locator(".final-notes .qa-row").count() === before - 1, "«Listo» quita la observación");
await btn("Empezar de nuevo", card).click();
await btn("Empezar de nuevo", page.locator("#modal")).click();
await page.waitForTimeout(800);
check((await call("final_status")).revisados === 0, "«Empezar de nuevo» vuelve a leer todo");

// 6) Modo manual: copiar la parte, pegar la respuesta del chat e importarla.
await call("set_provider", { tipo: "manual" }, "");
await openQuality();
await btn("Revisar con tu chat", card).click();
await page.waitForSelector(".final-manual textarea");
await page.waitForTimeout(400);
const prompt = await page.evaluate(() => navigator.clipboard.readText());
const ids = [...prompt.matchAll(/<seg id="(\d+)">/g)].map((m) => m[1]);
check(ids.length === st.revisados && prompt.includes("<sheet>"), "las instrucciones de la parte quedaron copiadas");
await card.locator("textarea").fill("```\n" + `<observation id="${ids[0]}">Observación de prueba.</observation>\n<sheet>- Mirela: pescadora.</sheet>` + "\n```");
await shot("5-modo-manual", card);
await btn("Solo importar", card).click();
await page.waitForTimeout(800);
const after = await call("final_status");
check(after.pendientes === 0 && after.hoja, "importado: leyó todo y guardó la hoja de continuidad");
check(await card.locator(".final-manual").count() === 0, "al terminar, el panel del chat se cierra");

if (SPANISH) console.log("textos a revisar:", leftovers.length ? [...new Set(leftovers)] : 0);
if (leftovers.length) process.exitCode = 1;
console.log("errores:", errors.length ? errors : "ninguno");
if (errors.length) process.exitCode = 1;
await browser.close();
