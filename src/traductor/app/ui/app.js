"use strict";

/* Jerónimo (Traductor de Libros) — interfaz. Habla con Python por pywebview (ventana)
   o por HTTP local con token (modo navegador). */

const params = new URLSearchParams(location.search);
const TOKEN = params.get("token");
const state = { info: null, summary: null, view: "resumen", chapter: null, task: null, polling: false };

/* ---------------------------------------------------------------- idioma de la interfaz */

/* El español es el idioma original: sus textos son las claves de las traducciones
   (locales/en.json y locales/pt.json, las mismas que usa Python). */
const I18N = { lang: "es", strings: {}, locale: "es-ES" };
const LOCALES = { es: "es-ES", en: "en-US", pt: "pt-BR" };
const UI_LANGS = { es: "Español", en: "English", pt: "Português" };

/* Traduce un texto de la interfaz y rellena {nombre} con los valores de vars. */
function t(text, vars) {
  let out = (I18N.lang !== "es" && I18N.strings[text]) || text;
  if (vars) out = out.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
  return out;
}

async function loadLanguage() {
  const r = await rpc("ui_strings");
  I18N.lang = r.idioma;
  I18N.strings = r.textos || {};
  I18N.locale = LOCALES[r.idioma] || "es-ES";
  document.documentElement.lang = r.idioma;
  translateStatic();
}

/* Textos fijos de index.html: el original en español se guarda en data-t. */
function translateStatic() {
  for (const el of document.querySelectorAll("[data-t]")) {
    if (!el.dataset.t) el.dataset.t = el.textContent.trim();
    el.textContent = t(el.dataset.t);
  }
  for (const el of document.querySelectorAll("[data-t-title]")) {
    if (!el.dataset.tTitle) el.dataset.tTitle = el.title;
    el.title = t(el.dataset.tTitle);
  }
  document.title = t("Jerónimo — Traductor de libros");
  const sel = $("#ui-lang");
  if (sel) {
    sel.value = I18N.lang;
    sel.title = t("Idioma de la interfaz");
    sel.setAttribute("aria-label", t("Idioma de la interfaz"));
  }
}

async function changeLanguage(lang) {
  if (!(await guard(() => rpc("set_ui_language", lang)))) return;
  await guard(async () => {
    await loadLanguage();
    state.info = await rpc("app_info");
    await refreshSummary();
  });
  if (state.task) renderTaskbar(state.task);
  render();
}

/* ---------------------------------------------------------------- RPC */

function bridgeReady() {
  if (TOKEN) return Promise.resolve();
  if (window.pywebview && window.pywebview.api) return Promise.resolve();
  return new Promise((resolve) => window.addEventListener("pywebviewready", resolve, { once: true }));
}

async function rpc(name, ...args) {
  await bridgeReady();
  let res;
  if (TOKEN) {
    const r = await fetch("/api/" + name, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-TDL-Token": TOKEN },
      body: JSON.stringify({ args }),
    });
    res = await r.json();
  } else {
    res = await window.pywebview.api.call(name, args);
  }
  if (!res || !res.ok) throw new Error((res && res.error) || t("Error desconocido"));
  return res.resultado;
}

/* ---------------------------------------------------------------- utilidades de DOM */

function h(tag, attrs, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === "class") el.className = v;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "html") el.innerHTML = v;
    else if (v === true) el.setAttribute(k, "");
    else el.setAttribute(k, v);
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    el.appendChild(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return el;
}

/* Como Element.append, pero ignora null/false (append los convertiría en el texto «null»). */
function put(parent, ...children) {
  for (const c of children.flat()) {
    if (c !== null && c !== undefined && c !== false) parent.append(c);
  }
}

const $ = (sel, root = document) => root.querySelector(sel);
const view = () => $("#view");

/* Iconos de línea propios (24×24, trazo con currentColor). */
const ICONS = {
  libro: '<path d="M12 6.6C10 5.1 7 4.6 3.5 5v13.2c3.5-.4 6.5.1 8.5 1.6 2-1.5 5-2 8.5-1.6V5C17 4.6 14 5.1 12 6.6z"/><path d="M12 6.6v13.2"/>',
  carpeta: '<path d="M3.5 7.5A1.5 1.5 0 0 1 5 6h4.2l2 2.2H19a1.5 1.5 0 0 1 1.5 1.5v8.3A1.5 1.5 0 0 1 19 19.5H5A1.5 1.5 0 0 1 3.5 18z"/>',
  pdf: '<path d="M6.5 3.5h7.5l4.5 4.5v11A1.5 1.5 0 0 1 17 20.5H6.5A1.5 1.5 0 0 1 5 19V5a1.5 1.5 0 0 1 1.5-1.5z"/><path d="M14 3.5V8h4.5"/><path d="M8.5 12.5h7M8.5 16h5"/>',
  pluma: '<path d="M20 3.8C13.2 4.2 8.6 8.9 7.6 16.4c6.8-.9 11.4-5.4 12.4-12.6z"/><path d="M4 20l9-9"/><path d="M10.4 13.6h4.2"/>',
  auriculares: '<path d="M4.5 14v-1.5a7.5 7.5 0 0 1 15 0V14"/><rect x="3.5" y="13.5" width="4" height="6.5" rx="1.6"/><rect x="16.5" y="13.5" width="4" height="6.5" rx="1.6"/>',
  papelera: '<path d="M4.5 7h15"/><path d="M9.5 7V4.8h5V7"/><path d="M6.5 7l.9 12.6A1.5 1.5 0 0 0 8.9 21h6.2a1.5 1.5 0 0 0 1.5-1.4L17.5 7"/><path d="M10.3 11v6M13.7 11v6"/>',
};
const svgIcon = (name) => h("span", { class: "btn-icon", html: `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>` });
const icon = (name) => h("span", { class: "card-icon", html: `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>` });

function pageHead(eyebrow, title, lead) {
  return h("header", { class: "page-head" },
    eyebrow ? h("div", { class: "eyebrow" }, eyebrow) : null,
    h("h1", {}, title),
    lead ? h("p", { class: "lead" }, lead) : null);
}

const cardHead = (iconName, title) => h("div", { class: "card-head" }, icon(iconName), h("h2", {}, title));
const fmt = (n) => Number(n || 0).toLocaleString(I18N.locale);
/* Marca un texto para traducir sin traducirlo todavía (constantes que se leen al cargar). */
const N_ = (text) => text;
const pct = (a, b) => (b ? Math.round((100 * a) / b) : 0);
const plural = (n, one, many) => (n === 1 ? `1 ${one}` : `${fmt(n)} ${many}`);
const money = (x) => x.toLocaleString(I18N.locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/* Los índices llevan un título que pone la app (guardado en el idioma de ese momento): se muestra traducido. */
const docTitle = (title) => (title === "Índice" || title === "Índice (NCX)" ? t(title) : title);

function toast(msg, isError = false) {
  const el = h("div", { class: isError ? "error" : "" }, msg);
  $("#toast").appendChild(el);
  setTimeout(() => el.remove(), isError ? 9000 : 4500);
}

async function guard(fn) {
  try {
    return await fn();
  } catch (e) {
    toast(e.message, true);
    return undefined;
  }
}

function modal(content, { ok = t("Aceptar"), cancel = t("Cancelar"), okClass = "" } = {}) {
  return new Promise((resolve) => {
    const body = $("#modal-body");
    body.textContent = "";
    body.appendChild(typeof content === "string" ? h("p", {}, content) : content);
    const okBtn = $("#modal-ok");
    const cancelBtn = $("#modal-cancel");
    okBtn.textContent = ok;
    okBtn.className = okClass;
    cancelBtn.textContent = cancel || "";
    cancelBtn.hidden = !cancel;
    $("#modal-backdrop").hidden = false;
    const close = (v) => {
      $("#modal-backdrop").hidden = true;
      okBtn.onclick = cancelBtn.onclick = null;
      resolve(v);
    };
    okBtn.onclick = () => close(true);
    cancelBtn.onclick = () => close(false);
    okBtn.focus();
  });
}

function pathField(id, placeholder, kind = "epub") {
  const input = h("input", { id, type: "text", placeholder, spellcheck: "false" });
  const browse = h("button", {
    class: "ghost", type: "button",
    onclick: async () => {
      const p = await guard(() => rpc("choose_path", kind, ""));
      if (p) input.value = p;
    },
  }, t("Examinar…"));
  if (state.info && state.info.modo !== "escritorio") browse.hidden = true;
  return h("div", { class: "path" }, input, browse);
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (e) {
    const ta = h("textarea", { style: "position:fixed;left:-9999px" });
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

/* Copia instrucciones para el chat de IA; si no se puede, las muestra para copiarlas a mano. */
async function copyInstructions(text) {
  if (await copyText(text)) return toast(t("Instrucciones copiadas. Pégalas en tu chat de IA."));
  const ta = h("textarea", { class: "big" });
  ta.value = text;
  if (await modal(h("div", {}, h("p", {}, t("Pulsa «Copiar» para llevarte las instrucciones:")), ta), { ok: t("Copiar"), cancel: t("Cerrar") })) {
    ta.select();
    await copyText(text);
  }
}

/* ---------------------------------------------------------------- texto marcado */

const TOKEN_RE = /<(\/?)g(\d+)\s*>|<x(\d+)\s*\/?\s*>|<\/x\d+\s*>/g;
const CHIP = { img: ["▣", N_("imagen")], image: ["▣", N_("imagen")], svg: ["▣", N_("imagen")], br: ["↵", N_("salto de línea")],
  a: ["※", N_("enlace o nota")], sup: ["※", N_("llamada a nota")], hr: ["—", N_("línea")] };

function decodeEntities(s) {
  return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&amp;/g, "&");
}

function escapeText(s) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function markedToDom(container, text, marks) {
  container.textContent = "";
  if (!text) return;
  const stack = [container];
  let last = 0;
  let m;
  TOKEN_RE.lastIndex = 0;
  while ((m = TOKEN_RE.exec(text))) {
    if (m.index > last) stack[stack.length - 1].appendChild(document.createTextNode(decodeEntities(text.slice(last, m.index))));
    last = TOKEN_RE.lastIndex;
    if (m[2]) {
      if (m[1]) {
        if (stack.length > 1) stack.pop();
      } else {
        const tag = (marks && marks[m[2]]) || "span";
        const span = h("span", { class: "mk g t-" + tag, "data-g": m[2], title: t("formato: {tag}", { tag }) });
        stack[stack.length - 1].appendChild(span);
        stack.push(span);
      }
    } else if (m[3]) {
      const tag = (marks && marks[m[3]]) || "";
      const [sym, label] = CHIP[tag] || ["◆", N_("elemento fijo")];
      stack[stack.length - 1].appendChild(h("span", { class: "mk x", "data-x": m[3], contenteditable: "false", title: t(label) }, sym));
    }
  }
  if (last < text.length) stack[stack.length - 1].appendChild(document.createTextNode(decodeEntities(text.slice(last))));
}

function domToMarked(node) {
  let out = "";
  for (const child of node.childNodes) {
    if (child.nodeType === Node.TEXT_NODE) out += escapeText(child.nodeValue);
    else if (child.nodeType === Node.ELEMENT_NODE) {
      if (child.dataset.x) out += `<x${child.dataset.x}/>`;
      else if (child.dataset.g) out += `<g${child.dataset.g}>${domToMarked(child)}</g${child.dataset.g}>`;
      else if (child.tagName === "BR") out += " ";
      else out += " " + domToMarked(child) + " ";
    }
  }
  return out;
}

const normalizeMarked = (s) => s.replace(/[ \t\n\r\f]+/g, " ").trim();

/* ---------------------------------------------------------------- tareas en segundo plano */

async function pollTask() {
  if (state.polling) return;
  state.polling = true;
  try {
    for (;;) {
      const task = await rpc("task_status");
      state.task = task;
      renderTaskbar(task);
      if (task.activa) {
        state.taskPending = true;
        if (state.view === "revision" && state.chapter !== null && task.capitulo === state.chapter) {
          refreshChapterQuietly();
        }
        await new Promise((r) => setTimeout(r, 1000));
        continue;
      }
      if (state.taskPending) {
        // La tarea pudo terminar antes de la primera consulta: igual se refresca.
        state.taskPending = false;
        state.lastTask = task;
        if (task.clave === "actualizar" && !task.error && task.resultado) {
          await finishUpdate(task);
          return;
        }
        if (task.error) toast(task.error, true);
        else toast((task.resultado && task.resultado.mensaje) || t("{nombre}: terminada.", { nombre: task.nombre }));
        await refreshSummary();
        // Si está escuchando, no se le corta la lectura: esa pantalla no depende de la tarea.
        if (!(state.view === "lectura" && speech.active && task.clave !== "voces")) render();
      }
      break;
    }
  } catch (e) {
    toast(e.message, true);
  } finally {
    state.polling = false;
  }
}

function renderTaskbar(task) {
  const bar = $("#taskbar");
  if (!task || (!task.activa && !task.nombre)) {
    bar.hidden = true;
    return;
  }
  bar.hidden = !task.activa;
  $("#task-name").textContent = task.nombre + ":";
  $("#task-message").textContent = task.mensaje || "";
  $("#task-bar").style.width = Math.round((task.progreso || 0) * 100) + "%";
}

async function startTask(fn) {
  const task = await guard(fn);
  if (task) {
    state.task = task;
    state.taskPending = true;
    renderTaskbar(task);
    pollTask();
  }
}

$("#btn-task-cancel").onclick = () => guard(() => rpc("cancel_task"));
$("#btn-feedback").onclick = feedbackDialog;
$("#ui-lang").onchange = (e) => changeLanguage(e.target.value);
$("#btn-task-log").onclick = async () => {
  const task = await guard(() => rpc("task_status"));
  if (!task) return;
  await modal(h("div", {}, h("h3", {}, t("Registro de la tarea")), h("pre", { class: "log" }, (task.registro || []).join("\n") || t("(vacío)"))),
    { ok: t("Cerrar"), cancel: null });
};

/* ---------------------------------------------------------------- versiones nuevas */

/* Notas de versión en Markdown sencillo → nodos de texto (sin HTML). */
function releaseNotes(text) {
  const box = h("div", { class: "release-notes small" });
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const head = line.match(/^#+\s*(.*)$/);
    const item = line.match(/^[-*]\s+(.*)$/);
    const clean = (s) => s.replace(/\*\*(.+?)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1");
    if (head) box.appendChild(h("strong", { style: "display:block;margin-top:6px" }, clean(head[1])));
    else if (item) box.appendChild(h("div", { style: "padding-left:1em;text-indent:-.8em" }, "• " + clean(item[1])));
    else box.appendChild(h("div", {}, clean(line)));
  }
  return box;
}

/* Al abrir la app: si hay una versión nueva, la ofrece. Con «Más tarde» queda el botón de arriba. */
async function checkUpdate() {
  const r = await rpc("check_update").catch(() => null);
  if (!r) return;
  const btn = $("#btn-update");
  btn.textContent = t("Nueva versión {version}", { version: r.version });
  btn.title = t("Hay una versión nueva de Jerónimo");
  btn.hidden = false;
  btn.onclick = () => offerUpdate(r);
  if ($("#modal-backdrop").hidden) await offerUpdate(r);
}

async function offerUpdate(r) {
  const ok = await modal(h("div", {},
    h("div", { class: "eyebrow" }, t("Actualización disponible")),
    h("h3", {}, t("Jerónimo {version}", { version: r.version })),
    h("p", {}, r.auto
      ? t("Tienes la versión {version}. La nueva se descarga sola y Jerónimo se vuelve a abrir en un momento. Tus proyectos, ajustes y claves no se tocan.", { version: state.info.version })
      : t("Tienes la versión {version}. Descarga la nueva desde la página del proyecto: tus proyectos, ajustes y claves se conservan.", { version: state.info.version })),
    r.notas ? releaseNotes(r.notas) : null), { ok: r.auto ? t("Actualizar ahora") : t("Descargar"), cancel: t("Más tarde") });
  if (!ok) return;
  if (r.auto) await startTask(() => rpc("update_app"));
  else await guard(() => rpc("open_url", r.url));
}

/* La versión nueva ya está descargada: Jerónimo se cierra y un ayudante lo vuelve a abrir. */
async function finishUpdate(task) {
  document.body.textContent = "";
  document.body.append(h("div", { class: "updating" },
    h("img", { src: "logo.svg", alt: "", width: 96, height: 96 }),
    h("h2", {}, t("Actualizando Jerónimo a la versión {version}…", { version: (task.resultado || {}).version || "" })),
    h("p", {}, t("Se va a volver a abrir solo en unos segundos.")),
    state.info && state.info.modo === "navegador" ? h("p", { class: "muted small" }, t("Esta pestaña ya se puede cerrar.")) : null));
  try {
    await rpc("restart_for_update");
  } catch (e) {
    document.body.append(h("p", { class: "updating-error" }, e.message));
  }
}

/* ---------------------------------------------------------------- navegación */

async function refreshSummary() {
  if (!state.info || !state.info.proyecto_abierto) return;
  state.summary = await rpc("project_summary");
}

$("#btn-quit").onclick = async () => {
  if (!(await modal(t("¿Cerrar Jerónimo? El progreso ya está guardado."), { ok: t("Salir") }))) return;
  if (await guard(() => rpc("quit_app"))) {
    document.body.textContent = "";
    document.body.append(h("p", { style: "padding:40px;font-size:1.2rem" }, t("Puedes cerrar esta pestaña.")));
  }
};

function setChrome() {
  const open = !!state.summary;
  $("#btn-quit").hidden = !(state.info && state.info.modo === "navegador");
  $("#sidebar").hidden = !open;
  $("#btn-close-project").hidden = !open;
  $("#project-name").textContent = open ? state.summary.nombre || state.summary.titulo : "";
  $("#btn-feedback").hidden = !(state.info && state.info.sugerencias);
  if (open) {
    const prog = state.summary.progreso;
    $("#side-pct").textContent = t("{n} %", { n: pct(prog.hechos, prog.total) });
    $("#side-bar").style.width = `${pct(prog.hechos, prog.total)}%`;
  }
  const listen = open && state.summary.solo_escuchar;
  $("#side-foot").classList.toggle("only-feedback", !!listen);
  const active = listen ? (state.view === "ia" ? "ia" : "audiolibro") : ["revision", "lectura"].includes(state.view) ? "capitulos" : state.view;
  for (const a of document.querySelectorAll("#sidebar a")) {
    a.hidden = !!listen && !LISTEN_VIEWS.includes(a.dataset.view);
    a.classList.toggle("active", a.dataset.view === active);
  }
}

function go(viewName, chapter = null) {
  state.view = viewName;
  state.chapter = chapter;
  location.hash = ["revision", "lectura"].includes(viewName) ? `${viewName}/${chapter}` : viewName;
}

window.addEventListener("hashchange", () => {
  const [v, arg] = location.hash.slice(1).split("/");
  if (v) {
    state.view = v;
    state.chapter = arg !== undefined ? Number(arg) : state.chapter;
  }
  render();
});

$("#btn-close-project").onclick = async () => {
  if (await guard(() => rpc("close_project"))) {
    state.summary = null;
    state.info = await rpc("app_info");
    go("inicio");
  }
};

const LISTEN_VIEWS = ["audiolibro", "lectura", "ia"];

async function render() {
  state.renderId = (state.renderId || 0) + 1; // las pantallas que esperan datos lo miran para no dibujarse dos veces
  stopSpeech();
  setChrome();
  const v = view();
  v.textContent = "";
  $("#main").scrollTop = 0;
  if (!state.summary) return renderHome(v);
  const views = { resumen: renderSummary, referencias: renderReferences, ia: renderAI, conocimiento: renderKnowledge,
    capitulos: renderChapters, revision: renderReview, lectura: renderReader, calidad: renderQuality, buscar: renderSearch,
    audiolibro: renderAudiobook, exportar: renderExport };
  // Un libro abierto solo para escucharlo no tiene pantallas de traducción.
  if (state.summary.solo_escuchar && !LISTEN_VIEWS.includes(state.view)) return renderAudiobook(v);
  return (views[state.view] || renderSummary)(v);
}

/* ---------------------------------------------------------------- inicio */

function renderHome(v) {
  const info = state.info;
  const langSelect = h("select", { id: "new-lang" }, Object.entries(info.idiomas).map(([k, name]) =>
    h("option", { value: k, selected: k === I18N.lang }, `${name} (${k})`)));
  const variant = h("select", { id: "new-variant" },
    h("option", { value: "auto" }, t("Como la traducción oficial")),
    h("option", { value: "es-ES" }, t("Español de España")),
    h("option", { value: "es-419" }, t("Español neutro latinoamericano")),
    h("option", { value: "es-AR" }, t("Español rioplatense (voseo)")),
    h("option", { value: "es-MX" }, t("Español de México")),
    h("option", { value: "pt-BR" }, t("Portugués de Brasil")),
    h("option", { value: "pt-PT" }, t("Portugués de Portugal")));
  const profileSel = (info.perfiles || []).length ? h("select", { id: "new-profile" },
    h("option", { value: "" }, t("Ninguno (empezar de cero)")),
    info.perfiles.map((p) => h("option", { value: p.id }, `${p.nombre} · ${plural(p.libros.length, t("libro"), t("libros"))}, ${plural(p.referencias, t("referencia"), t("referencias"))}`))) : null;

  put(v,
    info.falta_webview2 ? h("div", { class: "note row", style: "margin-bottom:18px;padding:10px 14px" },
      h("span", { style: "flex:1" }, t("Jerónimo se abrió en el navegador porque falta un componente gratuito de Microsoft (WebView2) para su ventana propia.")),
      h("button", { class: "small", onclick: () => startTask(() => rpc("install_component", "webview2")) }, t("Instalarlo"))) : null,
    h("section", { class: "hero" },
      h("img", { class: "hero-logo", src: "logo.svg", alt: "", width: 108, height: 108 }),
      h("div", {},
        h("div", { class: "eyebrow" }, t("Libre, gratuito y de código abierto")),
        h("h1", {}, t("Traduce libros con la voz de su traductor oficial")),
        h("p", { class: "tagline" }, t("Enséñale a la IA cómo se tradujeron otros libros del mismo autor y revisa la traducción capítulo a capítulo, conservando el formato del libro."))),
      h("ol", { class: "how" },
        h("li", {}, h("strong", {}, t("Elige el libro")), h("span", {}, t("Un EPUB sin DRM, o conviértelo antes desde PDF."))),
        h("li", {}, h("strong", {}, t("Enséñale el estilo")), h("span", {}, t("Otros libros del autor junto con su traducción oficial."))),
        h("li", {}, h("strong", {}, t("Traduce y revisa")), h("span", {}, t("Con tu IA o copiando en cualquier chat, capítulo a capítulo."))))),
    h("div", { class: "grid2" },
      h("div", { class: "card stack" },
        cardHead("libro", t("Nuevo proyecto")),
        h("div", { class: "field" }, h("label", {}, t("Libro a traducir "), h("span", { class: "hint" }, t("(EPUB sin DRM; otros formatos, conviértelos abajo)"))), pathField("new-epub", t("C:\\Libros\\mi-libro.epub"))),
        h("div", { class: "row" },
          h("div", { class: "field", style: "flex:1" }, h("label", {}, t("Traducir al")), langSelect),
          h("div", { class: "field", style: "flex:1" }, h("label", {}, t("Variante")), variant)),
        h("div", { class: "field" }, h("label", {}, t("Carpeta del proyecto "), h("span", { class: "hint" }, t("(opcional)"))),
          pathField("new-folder", info.carpeta_por_defecto + "\\…", "carpeta")),
        profileSel ? h("div", { class: "field" },
          h("label", {}, t("Perfil de autor "), h("span", { class: "hint" }, t("(referencias, guía y glosario de sus otros libros)")),
            h("button", { class: "link inline small", type: "button", style: "margin-left:8px", onclick: manageProfiles }, t("Gestionar"))),
          profileSel) : null,
        h("div", { class: "row end" }, h("button", {
          class: "gold",
          onclick: async () => {
            const epub = $("#new-epub").value.trim();
            if (!epub) return toast(t("Elige el EPUB que quieres traducir."), true);
            if (!/\.epub"?$/i.test(epub)) {
              $("#pdf-in").value = epub;
              $("#pdf-in").scrollIntoView({ behavior: "smooth", block: "center" });
              return toast(t("Ese archivo no es un EPUB: conviértelo primero con «Convertir a EPUB» y luego crea el proyecto."), true);
            }
            const s = await guard(() => rpc("create_project", epub, $("#new-folder").value.trim(), $("#new-lang").value, $("#new-variant").value,
              $("#new-profile") ? $("#new-profile").value : ""));
            if (s) await opened(s);
          },
        }, t("Crear proyecto")))),
      h("div", { class: "card stack" },
        cardHead("carpeta", t("Abrir proyecto")),
        h("div", { class: "field" }, h("label", {}, t("Carpeta del proyecto")), pathField("open-folder", info.carpeta_por_defecto + "\\" + t("mi-libro"), "carpeta")),
        h("div", { class: "row end" }, h("button", {
          onclick: async () => {
            const f = $("#open-folder").value.trim();
            if (!f) return toast(t("Indica la carpeta del proyecto."), true);
            const s = await guard(() => rpc("open_project", f));
            if (s) await opened(s);
          },
        }, t("Abrir"))),
        h("h3", {}, t("Recientes")),
        recentList(info))),
    pdfCard(),
    listenCard(),
    h("div", { class: "home-foot" }, h("div", { class: "ornament" }, h("span")),
      h("p", { class: "muted small" }, t("Jerónimo {version} · modo {modo} · Usa solo libros que tengas derecho a traducir.", { version: info.version, modo: t(info.modo) })),
      footLinks()));
}

/* Al pie del inicio: apoyar el proyecto y mandar sugerencias (cada uno, si está disponible). */
function footLinks() {
  const links = [
    (state.info.apoyo || []).length ? h("button", { class: "link inline", onclick: supportDialog }, "♥ ", t("Apoyar el proyecto")) : null,
    state.info.sugerencias ? h("button", { class: "link inline", onclick: feedbackDialog }, t("Sugerencias y errores")) : null,
  ].filter(Boolean);
  if (!links.length) return null;
  return h("p", { class: "muted small support-line" }, links.flatMap((link, i) => (i ? [" · ", link] : [link])));
}

/* Sugerencias y errores: se abre el formulario (sin cuenta) ya completado; la persona lo revisa y lo envía. */
async function feedbackDialog() {
  const details = await guard(() => rpc("feedback_details"));
  if (details === undefined) return;
  let kind = "idea";
  const include = h("input", { type: "checkbox", onchange: () => { preview.hidden = !include.checked; } });
  const preview = h("pre", { class: "log feedback-preview", hidden: true }, details);
  const kinds = h("div", { class: "provider-list" });
  const drawKinds = () => {
    kinds.textContent = "";
    for (const [k, label] of [["idea", t("Una idea o sugerencia")], ["error", t("Un error")]]) {
      kinds.append(h("label", { class: k === kind ? "selected" : "" },
        h("input", { type: "radio", name: "fb-kind", value: k, checked: k === kind, onchange: () => {
          kind = k;
          include.checked = k === "error";
          preview.hidden = !include.checked;
          drawKinds();
        } }),
        h("span", {}, label)));
    }
  };
  drawKinds();
  const text = h("textarea", { placeholder: t("Cuéntanos tu idea, o qué pasó y qué estabas haciendo. Por favor, no pegues texto de libros.") });
  const asked = modal(h("div", { class: "stack" },
    h("div", { class: "eyebrow" }, t("Sugerencias y errores")),
    h("h3", { style: "margin-top:0" }, t("Cuéntanos")),
    h("p", { class: "small" }, t("Se abre un formulario ya completado en tu navegador: lo revisas y tocas «Enviar». No hace falta ninguna cuenta.")),
    kinds,
    text,
    h("label", { class: "row", style: "gap:8px;font-weight:500;margin:0" }, include,
      h("span", {}, t("Sumar datos técnicos: versión, Windows y el último error, sin tus carpetas ni texto de libros"))),
    preview), { ok: t("Abrir el formulario") });
  setTimeout(() => text.focus(), 30);
  if (!(await asked)) return;
  if (!text.value.trim()) return toast(t("Escribe tu idea o qué pasó."), true);
  if (await guard(() => rpc("open_feedback", kind, text.value, include.checked))) {
    toast(t("El formulario se abrió en tu navegador: revísalo y toca «Enviar». ¡Gracias!"));
  }
}

/* Apoyar el proyecto: discreto, nunca en una ventana que interrumpa. No aparece si no hay enlaces. */
function supportLink(lead = "") {
  if (!(state.info && (state.info.apoyo || []).length)) return null;
  return h("p", { class: "muted small support-line" }, lead,
    h("button", { class: "link inline", onclick: supportDialog }, "♥ ", t("Apoyar el proyecto")));
}

async function supportDialog() {
  await modal(h("div", { class: "stack" },
    h("div", { class: "eyebrow" }, t("Apoyar el proyecto")),
    h("h3", { style: "margin-top:0" }, t("Gracias por pensar en colaborar")),
    h("p", {}, t("Jerónimo es y va a seguir siendo gratis. Si te sirve y quieres colaborar con su desarrollo, puedes hacerlo de alguna de estas formas:")),
    h("div", { class: "provider-list" }, state.info.apoyo.map((s) => h("button", { class: "support-option", onclick: () => guard(() => rpc("open_support", s.id)) },
      h("strong", {}, s.nombre), h("span", { class: "muted small" }, s.detalle)))),
    h("p", { class: "muted small" }, t("Se abre en tu navegador. Jerónimo no guarda ni ve ningún dato de pago."))),
  { ok: t("Cerrar"), cancel: null });
}

/* Proyectos recientes. Quitar uno de la lista no borra nada del disco, y se puede deshacer. */
function recentList(info) {
  const box = h("div", {});
  let undone = null; // { entry, position } del último que se quitó
  const draw = () => {
    box.textContent = "";
    const rows = info.recientes.map((r) => h("div", { class: "recent" },
      h("div", { style: "flex:1;min-width:0" }, h("strong", {}, r.nombre), h("div", { class: "muted small", style: "overflow-wrap:anywhere" }, r.carpeta)),
      r.existe ? h("button", { class: "small ghost", onclick: async () => {
        const s = await guard(() => rpc("open_project", r.carpeta));
        if (s) await opened(s);
      } }, t("Abrir")) : h("span", { class: "badge" }, t("no encontrado")),
      h("button", { class: "recent-x", title: t("Quitar de recientes (no borra nada)"), "aria-label": t("Quitar de recientes (no borra nada)"),
        onclick: async () => {
          const res = await guard(() => rpc("remove_recent", r.carpeta));
          if (!res) return;
          info.recientes = res.recientes;
          undone = { entry: res.quitado, position: res.posicion };
          draw();
        } }, "×")));
    if (undone) {
      rows.splice(Math.min(undone.position, rows.length), 0, h("div", { class: "recent removed" },
        h("span", { class: "muted", style: "flex:1;min-width:0" }, t("«{nombre}» se quitó de la lista. No se borró nada del disco.", { nombre: undone.entry.nombre })),
        h("button", { class: "small ghost", onclick: async () => {
          const list = await guard(() => rpc("restore_recent", undone.entry, undone.position));
          if (!list) return;
          info.recientes = list;
          undone = null;
          draw();
        } }, t("Deshacer"))));
    }
    put(box, rows.length ? rows : h("p", { class: "muted" }, t("Todavía no hay proyectos.")));
  };
  draw();
  return box;
}

async function manageProfiles() {
  const list = h("div", {});
  const draw = (items) => {
    list.textContent = "";
    if (!items.length) { list.append(h("p", { class: "muted" }, t("No quedan perfiles."))); return; }
    items.forEach((p) => list.append(h("div", { class: "qa-row", style: "grid-template-columns:1fr auto" },
      h("div", {}, h("strong", {}, p.nombre),
        h("div", { class: "muted small" }, `${p.libros.join(", ")} · ${plural(p.referencias, t("referencia"), t("referencias"))} · ${plural(p.glosario, t("término"), t("términos"))}`)),
      h("button", { class: "small ghost danger-text", onclick: async () => {
        const rest = await guard(() => rpc("delete_author_profile", p.id));
        if (rest) { state.info.perfiles = rest; draw(rest); }
      } }, t("Borrar")))));
  };
  draw(state.info.perfiles || []);
  await modal(h("div", {}, h("div", { class: "eyebrow" }, t("Perfiles de autor")), h("h3", {}, t("Gestionar perfiles")),
    h("p", { class: "small muted" }, t("Borrar un perfil no toca los proyectos que lo usaron.")), list), { ok: t("Cerrar"), cancel: null });
  render();
}

function pdfCard() {
  const last = state.lastTask && state.lastTask.clave === "convertir" ? state.lastTask : null;
  const r = last && last.resultado;
  const busy = state.task && state.task.activa;
  return h("div", { class: "card stack" },
    cardHead("pdf", t("Convertir a EPUB")),
    h("p", { class: "muted" }, t("Convierte tus libros en PDF (con texto seleccionable), Word, TXT o FB2, y los de Kindle sin DRM (MOBI, AZW3; requiere Calibre), en un EPUB listo para tu lector o para traducir. Detecta capítulos, cursivas y notas al pie; en los PDF, además, quita encabezados y números de página y une las palabras cortadas.")),
    h("div", { class: "field" }, h("label", {}, t("Archivo "), h("span", { class: "hint" }, t("(PDF, Word, TXT, FB2, MOBI o AZW3)"))), pathField("pdf-in", t("C:\\Libros\\mi-libro.pdf"), "libro")),
    h("div", { class: "row", style: "align-items:flex-end" },
      h("div", { class: "field", style: "flex:2;min-width:260px" }, h("label", {}, t("Guardar EPUB en "), h("span", { class: "hint" }, t("(opcional; por defecto, junto al archivo)"))),
        h("input", { id: "pdf-out", type: "text", placeholder: t("C:\\Libros\\mi-libro.epub") })),
      h("div", { class: "field", style: "flex:1;min-width:200px" }, h("label", {}, t("Idioma del libro "), h("span", { class: "hint" }, t("(para PDF escaneados)"))),
        h("select", { id: "ocr-lang" }, h("option", { value: "" }, t("Detectar (inglés y español)")),
          Object.entries(state.info.idiomas).map(([k, name]) => h("option", { value: k }, name))))),
    h("div", { class: "row end" },
      state.info.portable ? h("button", { class: "link inline small", type: "button", style: "margin-right:auto",
        title: t("Para reconocer el texto de PDF escaneados, Windows necesita el idioma del libro instalado."),
        onclick: () => guard(() => rpc("open_windows_settings", "idioma")) }, t("Agregar idiomas a Windows")) : null,
      h("button", { disabled: busy, onclick: async () => {
        const pdf = $("#pdf-in").value.trim();
        if (!pdf) return toast(t("Elige el archivo que quieres convertir."), true);
        if (/\.(mobi|azw3?)"?$/i.test(pdf) && !(await ensureCalibre())) return;
        startTask(() => rpc("convert_book", pdf, $("#pdf-out").value.trim(), $("#ocr-lang").value));
      } }, t("Convertir"))),
    r ? h("div", { class: "result" },
      h("p", { style: "margin-top:0" }, h("strong", {}, t("EPUB creado: ")), r.ruta),
      h("p", { class: "small" }, t("«{titulo}»", { titulo: r.titulo }) + (r.autor ? " · " + r.autor : "")
        + (r.paginas ? ` · ${plural(r.paginas, t("página"), t("páginas"))}` : "")
        + ` · ${plural(r.capitulos, t("capítulo"), t("capítulos"))} · ${plural(r.notas, t("nota"), t("notas"))}`
        + (r.lineas_quitadas ? " · " + t("{n} encabezados o números de página quitados", { n: fmt(r.lineas_quitadas) }) : "")
        + ((r.paginas_omitidas || []).length ? " · " + t("índice impreso omitido (pág. {paginas})", { paginas: r.paginas_omitidas.join(", ") }) : "")),
      r.ocr ? h("p", { class: "note small" }, t("Texto reconocido con OCR ({ocr}): revisa el EPUB antes de traducirlo.", { ocr: r.ocr })) : null,
      r.avisos.map((w) => h("p", { class: "warn small" }, w)),
      h("p", { class: "muted small" }, t("Revísalo en tu lector: si algún encabezado o nota quedó mal, avísanos para mejorar el conversor.")),
      h("div", { class: "row" },
        h("button", { class: "ghost", onclick: () => rpc("open_folder", r.ruta) }, t("Abrir carpeta")),
        h("button", { class: "ghost", onclick: () => { $("#new-epub").value = r.ruta; $("#new-epub").scrollIntoView({ behavior: "smooth" }); toast(t("Elige el idioma y pulsa «Crear proyecto» para traducirlo.")); } }, t("Usarlo para un proyecto de traducción"))))
      : null);
}

/* Los libros de Kindle necesitan Calibre: si falta, ofrece instalarlo (o abrir su página). */
async function ensureCalibre() {
  const c = await guard(() => rpc("component_status"));
  if (!c || c.calibre || !c.windows) return true;  // ya está (o no es Windows: el error lo explica)
  const ok = await modal(h("div", {},
    h("div", { class: "eyebrow" }, t("Falta un programa")),
    h("h3", {}, "Calibre"),
    h("p", {}, t("Para abrir libros de Kindle (MOBI, AZW3) hace falta Calibre, un programa gratuito y de código abierto. ¿Lo instalo ahora? Windows puede pedirte permiso.")),
    c.winget ? h("p", { class: "muted small" }, t("Cuando termine, vuelve a pulsar «Convertir».")) : h("p", { class: "muted small" }, t("Este Windows no puede instalarlo solo: se abrirá la página de descarga de Calibre."))),
  { ok: c.winget ? t("Instalar Calibre") : t("Abrir la página de Calibre"), cancel: t("Cancelar") });
  if (ok && c.winget) startTask(() => rpc("install_component", "calibre"));
  else if (ok) await guard(() => rpc("open_component_page", "calibre"));
  return false;
}

async function opened(summary) {
  state.summary = summary;
  state.info = await rpc("app_info");
  go(summary.solo_escuchar ? "audiolibro" : "resumen");
  render();
}

/* ---------------------------------------------------------------- resumen */

/* Valores que llegan de Python en español y se traducen al mostrarlos. */
N_("aprobado"); N_("traducido"); N_("en curso"); N_("omitido"); N_("pendiente"); N_("vacío");
N_("oficial"); N_("propuesta"); N_("usuario"); N_("escritorio"); N_("navegador");

function statusBadge(status) {
  const cls = { aprobado: "ok", traducido: "info", "en curso": "warn", omitido: "", pendiente: "", "vacío": "" }[status] || "";
  return h("span", { class: "badge " + cls }, t(status));
}

function costText(est) {
  if (!est) return "";
  if (est.coste_usd === 0) return t("sin coste (modelo local o modo manual)");
  if (est.coste_usd === null || est.coste_usd === undefined) return t("depende del modelo y del plan del proveedor");
  return `≈ ${money(est.coste_usd)} USD`;
}

/* Primeros pasos de un proyecto nuevo: elegir la IA, sumar referencias y preparar el libro con la IA
   (guía de estilo, glosario y análisis). En modo manual, las instrucciones se copian ahí mismo.
   Se va sola cuando el libro queda preparado, y se puede ocultar. */
function firstStepsCard(s, provName) {
  const refs = s.referencias.length > 0;
  const prepared = s.sinopsis && (!refs || (s.estilo && s.glosario > 0));
  if (prepared || !s.guia_inicial) return null;
  const manual = s.proveedor.tipo === "manual";
  const aiReady = manual || s.tiene_clave;
  const reload = async (summary) => {
    state.summary = summary || await rpc("project_summary");
    render();
  };
  const useChat = async () => {
    if (await guard(() => rpc("set_provider", { tipo: "manual" }, ""))) await reload();
  };
  const hide = async () => {
    const summary = await guard(() => rpc("set_settings", { guia_inicial: false }));
    if (summary) await reload(summary);
  };
  const steps = prepChecks(s).filter(([, , , enabled]) => enabled).map(([id]) => id);
  const step = (done, title, text, ...actions) => h("li", { class: done ? "done" : "" },
    h("div", { class: "grow" }, h("strong", {}, title), h("div", { class: "muted small" }, text)),
    h("div", { class: "row", style: "flex-wrap:nowrap" }, actions.flat()));
  return h("div", { class: "card first-steps stack" },
    h("div", { class: "row" },
      h("div", { class: "eyebrow", style: "margin:0" }, t("Primeros pasos")),
      h("div", { class: "spacer" }),
      h("button", { class: "link inline small", onclick: hide }, t("Ocultar"))),
    h("h3", { style: "margin:0" }, t("Prepara el libro con tu IA")),
    h("p", { class: "small", style: "margin:0" }, t("Antes de traducir, la IA arma la guía de estilo, el glosario y el análisis del libro, para traducir con la voz del traductor oficial. Son tres pasos:")),
    h("ol", { class: "steps" },
      step(aiReady, t("Elige tu IA"),
        aiReady ? (manual ? [t("Modo manual"), manualChoice(s).chat.nombre].join(" · ") : provName)
          : t("Con una clave (Claude, Gemini, OpenAI…) o copiando y pegando en el chat que ya usas, sin clave."),
        aiReady ? h("button", { class: "small ghost", onclick: () => go("ia") }, t("Cambiar"))
          : [h("button", { class: "small gold", onclick: useChat }, t("Usar mi chat")),
            h("button", { class: "small ghost", onclick: () => go("ia") }, t("Usar una clave"))]),
      step(refs, t("Libros de referencia (recomendado)"),
        refs ? s.referencias.map((r) => r.nombre).join(", ")
          : t("Otro libro del autor con su traducción oficial: de ahí la IA aprende el estilo del traductor y su glosario. Si no tienes, puedes seguir igual."),
        h("button", { class: "small ghost", onclick: () => go("referencias") }, refs ? t("Ver") : t("Agregar"))),
      step(false, t("Preparar con IA"),
        refs ? t("Guía de estilo, glosario oficial, análisis del libro y propuesta de términos.")
          : t("Análisis del libro y propuesta de términos. La guía de estilo y el glosario oficial necesitan un libro de referencia."),
        aiReady && !manual ? h("button", { class: "small gold", disabled: !!(state.task && state.task.activa),
          onclick: () => startTask(() => rpc("prepare", steps)) }, t("Preparar ahora")) : null)),
    aiReady && manual ? manualPrepPanel(prepChecks(s)) : null);
}

/* Cambia el nombre que se ve del proyecto: la carpeta y el título del libro (que usa la IA) quedan igual. */
async function renameProject() {
  const input = h("input", { type: "text", maxlength: 120, value: state.summary.nombre || state.summary.titulo || "",
    onkeydown: (e) => { if (e.key === "Enter") $("#modal-ok").click(); } });
  const asked = modal(h("div", {},
    h("h3", {}, t("Cambiar el nombre del proyecto")),
    h("p", { class: "small" }, t("Es el nombre que ves en Jerónimo y en la lista de recientes. La carpeta del proyecto y el libro no cambian; los archivos que exportes desde ahora llevan el nombre nuevo.")),
    input), { ok: t("Guardar") });
  setTimeout(() => { input.focus(); input.select(); }, 30);
  if (!(await asked)) return;
  if (!input.value.trim()) return toast(t("Escribe un nombre para el proyecto."), true);
  const summary = await guard(() => rpc("rename_project", input.value));
  if (!summary) return;
  state.summary = summary;
  toast(t("Ahora el proyecto se llama «{nombre}».", { nombre: summary.nombre }));
  render();
}

function renderSummary(v) {
  const s = state.summary;
  const prog = s.progreso;
  const provName = state.info.proveedores[s.proveedor.tipo] || s.proveedor.tipo;
  const steps = [
    { done: s.referencias.length > 0, title: t("Libros de referencia"), text: s.referencias.length
      ? `${plural(s.referencias.length, t("añadido"), t("añadidos"))}: ${s.referencias.map((r) => r.nombre).join(", ")}`
      : t("Añade libros del autor con su traducción oficial (recomendado)."), go: "referencias" },
    { done: s.tiene_clave && !!s.proveedor.tipo, title: t("Inteligencia artificial"), text: s.proveedor.tipo === "manual"
      ? (() => { const m = manualChoice(s); return [t("Modo manual"), m.chat.nombre, m.model.nombre, s.plan_manual === "gratis" ? t("plan gratuito") : t("plan de pago")].filter(Boolean).join(" · "); })()
      : `${provName}${s.proveedor.modelo ? " · " + s.proveedor.modelo : ""}${s.tiene_clave ? "" : " · " + t("falta la clave")}`, go: "ia" },
    { done: s.estilo && s.glosario > 0, title: t("Estilo y glosario"), text: t("Guía de estilo: {estilo} · glosario: {glosario} términos · sinopsis: {sinopsis}", { estilo: s.estilo ? t("sí") : t("no"), glosario: fmt(s.glosario), sinopsis: s.sinopsis ? t("sí") : t("no") }), go: "conocimiento" },
    { done: prog.total > 0 && prog.hechos === prog.total, title: t("Traducir y revisar"), text: t("{hechos} de {total} párrafos · {caps_aprobados} de {caps_total} documentos aprobados", { hechos: fmt(prog.hechos), total: fmt(prog.total), caps_aprobados: prog.caps_aprobados, caps_total: prog.caps_total }), go: "capitulos" },
    { done: false, title: t("Exportar el EPUB"), text: t("Genera el libro traducido o una edición bilingüe."), go: "exportar" },
  ];
  const nextStep = steps.find((st) => !st.done) || steps[steps.length - 1];
  const name = s.nombre || s.titulo;
  const head = pageHead(t("Resumen del proyecto"), name,
    [s.titulo && s.titulo !== name ? t("«{titulo}»", { titulo: s.titulo }) : null,
      t("{autor} · {idioma_origen} → {idioma_destino} · {palabras} palabras", { autor: s.autor || t("Autor desconocido"), idioma_origen: s.idioma_origen, idioma_destino: s.idioma_destino, palabras: fmt(prog.palabras) })]
      .filter(Boolean).join(" · "));
  // El nombre del proyecto, con su botón para cambiarlo.
  const title = head.querySelector("h1");
  const titleRow = h("div", { class: "title-row" });
  title.replaceWith(titleRow);
  titleRow.append(title, h("button", { class: "small ghost", title: t("Cambiar el nombre del proyecto"), onclick: renameProject },
    svgIcon("pluma"), t("Cambiar nombre")));
  put(v,
    head,
    firstStepsCard(s, provName),
    h("div", { class: "card" },
      h("div", { class: "row" }, h("strong", {}, t("Progreso: {hechos} %", { hechos: pct(prog.hechos, prog.total) })), h("div", { class: "progress" }, h("div", { style: `width:${pct(prog.hechos, prog.total)}%` })),
        h("button", { class: "gold", onclick: () => go(nextStep.go) }, t("Seguir: {title}", { title: nextStep.title }))),
      h("ol", { class: "steps" }, steps.map((st) => h("li", { class: st.done ? "done" : "" },
        h("div", { class: "grow" }, h("strong", {}, st.title), h("div", { class: "muted small" }, st.text)),
        h("button", { class: "small ghost", onclick: () => go(st.go) }, t("Ir")))))),
    h("div", { class: "grid2" },
      h("div", { class: "card" }, h("h3", { style: "margin-top:0" }, t("Lo que falta por traducir")),
        h("p", {}, t("{palabras} palabras · {peticiones} a la IA", { palabras: fmt(s.estimacion.palabras), peticiones: s.estimacion.llamadas === 1 ? t("1 petición") : t("unas {n} peticiones", { n: fmt(s.estimacion.llamadas) }) })),
        h("p", {}, t("Coste estimado: "), h("strong", {}, costText(s.estimacion))),
        h("p", { class: "muted small" }, t("Estimación aproximada; el coste real depende del modelo y de cuánto razone."))),
      h("div", { class: "card" }, h("h3", { style: "margin-top:0" }, t("Consumo hasta ahora")),
        s.uso.length ? h("table", {}, h("tr", {}, h("th", {}, t("Modelo")), h("th", {}, t("Entrada")), h("th", {}, t("Salida")), h("th", {}, t("Coste"))),
          s.uso.map((u) => h("tr", {}, h("td", {}, u.modelo), h("td", { class: "num" }, fmt(u.input_tokens + (u.cache_read_tokens || 0))),
            h("td", { class: "num" }, fmt(u.output_tokens)), h("td", { class: "num" }, u.coste === null ? "—" : t("{x} USD", { x: money(u.coste) })))))
          : h("p", { class: "muted" }, t("Todavía no se ha usado la IA en este proyecto.")))));
}

/* ---------------------------------------------------------------- referencias */

function renderReferences(v) {
  const s = state.summary;
  put(v,
    pageHead(t("Paso 1 de 5"), t("Libros de referencia"), t("Añade otros libros del mismo autor con su traducción oficial (el original y la traducción, ambos en EPUB). La app los empareja párrafo a párrafo y aprende cómo traduce ese traductor: nombres, diálogos, tono y vocabulario.")),
    s.referencias.length
      ? h("div", {}, s.referencias.map((r) => h("div", { class: "card row" },
        icon("libro"),
        h("div", { style: "flex:1" }, h("h3", { style: "margin:0 0 2px" }, r.nombre),
          h("div", { class: "muted small" }, `${r.titulo_original} ↔ ${r.titulo_traduccion}`),
          h("div", { class: "small" }, t("{pairs} pares · cobertura {coverage} % · ", { pairs: fmt(r.estadisticas.pairs), coverage: pct(r.estadisticas.coverage, 1) }),
            h("span", { class: "badge " + (r.estadisticas.quality === "buena" ? "ok" : r.estadisticas.quality === "baja" ? "danger" : "warn") }, t("calidad {quality}", { quality: t(r.estadisticas.quality) })))),
        h("button", { class: "small ghost", onclick: async () => {
          if (!(await modal(t("¿Quitar «{nombre}» de las referencias?", { nombre: r.nombre }), { ok: t("Quitar"), okClass: "danger" }))) return;
          const sum = await guard(() => rpc("remove_reference", r.carpeta));
          if (sum) { state.summary = sum; render(); }
        } }, t("Quitar")))))
      : h("div", { class: "card empty-state" }, t("Aún no hay libros de referencia.")),
    profileCard(),
    h("div", { class: "card stack" },
      cardHead("pluma", t("Añadir libro de referencia")),
      h("div", { class: "field" }, h("label", {}, t("Original "), h("span", { class: "hint" }, t("(mismo idioma que el libro a traducir)"))), pathField("ref-src", t("C:\\Libros\\otro-libro-EN.epub"))),
      h("div", { class: "field" }, h("label", {}, t("Traducción oficial")), pathField("ref-tgt", t("C:\\Libros\\otro-libro-ES.epub"))),
      h("div", { class: "field" }, h("label", {}, t("Nombre "), h("span", { class: "hint" }, t("(opcional)"))), h("input", { id: "ref-name", type: "text" })),
      h("div", { class: "row end" }, h("button", { class: s.referencias.length ? "" : "gold", onclick: () => {
        const a = $("#ref-src").value.trim();
        const b = $("#ref-tgt").value.trim();
        if (!a || !b) return toast(t("Elige los dos EPUB: el original y su traducción oficial."), true);
        startTask(() => rpc("add_reference", a, b, $("#ref-name").value.trim()));
      } }, t("Emparejar")))));
}

function profileCard() {
  const s = state.summary;
  const profilesList = state.info.perfiles || [];
  const name = h("input", { type: "text", value: s.perfil_autor || s.autor || "", placeholder: t("Nombre del autor") });
  const select = profilesList.length ? h("select", { style: "width:auto;min-width:240px" },
    profilesList.map((p) => h("option", { value: p.id, selected: p.nombre === s.perfil_autor }, p.nombre))) : null;
  const replace = h("input", { type: "checkbox" });
  return h("div", { class: "card stack" },
    cardHead("libro", t("Perfil de autor")),
    h("p", { class: "muted", style: "margin-bottom:0" }, t("Guarda lo aprendido de este autor (referencias emparejadas, guía de estilo, glosario y los capítulos que ya aprobaste) para empezar su próximo libro con todo listo."),
      s.perfil_autor ? " " + t("Este proyecto usa el perfil «{nombre}».", { nombre: s.perfil_autor }) : null),
    h("div", { class: "row" },
      h("div", { style: "flex:1;min-width:220px" }, name),
      h("button", { onclick: async () => {
        const r = await guard(() => rpc("save_author_profile", name.value.trim()));
        if (!r) return;
        state.info = await rpc("app_info");
        toast(t("Perfil «{nombre}» guardado: {referencias}, {glosario}.", { nombre: r.nombre, referencias: plural(r.referencias, t("referencia"), t("referencias")), glosario: plural(r.glosario, t("término"), t("términos")) }));
        render();
      } }, t("Guardar perfil"))),
    select ? h("div", { class: "row" },
      h("span", { class: "muted small" }, t("Usar en este proyecto:")), select,
      h("label", { class: "row", style: "margin:0;gap:6px;font-weight:500" }, replace, t("reemplazar la guía de estilo")),
      h("button", { class: "ghost", onclick: async () => {
        const r = await guard(() => rpc("apply_author_profile", select.value, replace.checked));
        if (!r) return;
        state.summary = r.resumen;
        const added = { referencias: plural(r.referencias, t("referencia nueva"), t("referencias nuevas")), terminos: plural(r.terminos, t("término nuevo"), t("términos nuevos")) };
        toast(r.estilo ? t("Perfil aplicado: {referencias}, {terminos} y la guía de estilo.", added) : t("Perfil aplicado: {referencias}, {terminos}.", added));
        render();
      } }, t("Aplicar"))) : null);
}

/* ---------------------------------------------------------------- IA */

const PROVIDER_HELP = {
  anthropic: N_("Crea una clave en console.anthropic.com → «API Keys». Se paga por uso, aparte de la suscripción de claude.ai (que no se puede usar en otras apps). Modelos: claude-opus-5-5 (máxima calidad), claude-sonnet-5-5 (muy buena y a mitad de precio), claude-haiku-5-5 (económico, para borradores)."),
  gemini: N_("Consigue una clave gratis en aistudio.google.com → «Get API key». El nivel gratuito tiene límites por minuto y por día; la app espera y reintenta sola. Pulsa «Cargar modelos» y elige uno de la familia «pro» para más calidad o «flash» para más velocidad."),
  openai: N_("Crea una clave en platform.openai.com/api-keys (pago por uso). Pulsa «Cargar modelos» para elegir."),
  openrouter: N_("Una sola clave para muchos modelos (Claude, GPT, Gemini, Llama…): openrouter.ai/keys. Pulsa «Cargar modelos»."),
  deepseek: N_("Crea una clave en platform.deepseek.com. Es económico. Modelo habitual: deepseek-chat."),
  ollama: N_("Gratis y en tu PC. Instala Ollama (ollama.com), descarga un modelo grande (desde la terminal: ollama pull nombre-del-modelo) y pulsa «Cargar modelos». Necesitas una tarjeta gráfica con bastante memoria; la calidad es menor que en la nube."),
  lmstudio: N_("Gratis y en tu PC. En LM Studio, carga un modelo y activa el servidor local (puerto 1234). Luego pulsa «Cargar modelos»."),
  compatible: N_("Cualquier servicio compatible con la API de OpenAI: indica la dirección (suele terminar en /v1) y la clave si hace falta."),
  manual: N_("Sin clave de API y con cualquier IA: Claude, ChatGPT, Gemini, Copilot, DeepSeek, Le Chat o un modelo en tu PC. La app copia cada bloque con todo el contexto que hace falta (guía de estilo, glosario, ejemplos oficiales, resumen del capítulo y párrafos anteriores), tú lo pegas en el chat y luego pegas la respuesta. La preparación de la guía, el glosario y el análisis del libro también se hace así, desde «Estilo y glosario → Generar con IA»."),
};

function renderAI(v) {
  const s = state.summary;
  const cfg = Object.assign({ tipo: "anthropic", modelo: "", esfuerzo: "medium", base_url: "" }, s.proveedor);
  let current = cfg.tipo;
  const list = h("div", { class: "provider-list" });
  const fields = h("div", { class: "stack" });

  const draw = () => {
    list.textContent = "";
    for (const [k, name] of Object.entries(state.info.proveedores)) {
      list.appendChild(h("label", { class: k === current ? "selected" : "" },
        h("input", { type: "radio", name: "prov", value: k, checked: k === current, onchange: () => { current = k; draw(); } }),
        h("span", {}, name)));
    }
    fields.textContent = "";
    const needsKey = !["ollama", "lmstudio", "manual"].includes(current);
    const needsUrl = ["compatible", "ollama", "lmstudio"].includes(current);
    const sameKind = current === cfg.tipo;
    const datalist = h("datalist", { id: "model-list" },
      current === "anthropic" ? state.info.modelos_claude.map(([id, label]) => h("option", { value: id }, label)) : []);
    put(fields,
      h("div", { class: "help" }, PROVIDER_HELP[current] ? t(PROVIDER_HELP[current]) : ""),
      current === "manual" && state.summary.proveedor.tipo === "manual" ? manualChatBox(draw) : null,
      current === "manual" && state.summary.proveedor.tipo === "manual" ? packageBox(draw) : null,
      current === "manual" ? null : h("div", { class: "field" }, h("label", {}, t("Modelo")),
        h("div", { class: "path" },
          h("input", { id: "ai-model", type: "text", list: "model-list", value: sameKind ? cfg.modelo || "" : "",
            placeholder: current === "anthropic" ? "claude-opus-5-5" : t("elige o escribe el nombre del modelo") }),
          h("button", { class: "ghost", onclick: async () => {
            await saveAI(current, true);
            const models = await guard(() => rpc("list_models"));
            if (!models) return;
            datalist.textContent = "";
            models.forEach((m) => datalist.appendChild(h("option", { value: m })));
            toast(models.length ? t("{length} modelos disponibles: haz clic en el campo para elegir.", { length: models.length }) : t("No se encontraron modelos."), !models.length);
          } }, t("Cargar modelos"))), datalist),
      needsKey ? h("div", { class: "field" }, h("label", {}, t("Clave de API "), h("span", { class: "hint" }, s.tiene_clave && sameKind ? t("(ya guardada; escribe otra para cambiarla)") : "")),
        h("input", { id: "ai-key", type: "password", placeholder: s.tiene_clave && sameKind ? t("••••••••  guardada") : t("pega aquí tu clave"), autocomplete: "off" })) : null,
      needsUrl ? h("div", { class: "field" }, h("label", {}, t("Dirección del servidor "), h("span", { class: "hint" }, t("(vacío = la habitual)"))),
        h("input", { id: "ai-url", type: "text", value: sameKind ? cfg.base_url || "" : "",
          placeholder: current === "ollama" ? "http://localhost:11434" : current === "lmstudio" ? "http://localhost:1234/v1" : "https://…/v1" })) : null,
      current === "anthropic" ? h("div", { class: "field" }, h("label", {}, t("Esfuerzo de razonamiento")),
        h("select", { id: "ai-effort" }, ["low", "medium", "high"].map((e) => h("option", { value: e, selected: (cfg.esfuerzo || "medium") === e },
          { low: t("Bajo (más barato)"), medium: t("Medio (recomendado)"), high: t("Alto (más caro)") }[e])))) : null,
      h("div", { class: "row end" },
        current === "manual" ? null : h("button", { class: "ghost", onclick: async () => {
          if (!(await saveAI(current))) return;
          const r = await guard(() => rpc("test_provider"));
          if (r) toast(t("Conexión correcta con {modelo}. Respuesta: «{respuesta}»", { modelo: r.modelo, respuesta: r.respuesta }));
        } }, t("Probar conexión")),
        h("button", { class: "gold", onclick: async () => {
          if (!(await saveAI(current))) return;
          toast(t("Ajustes de IA guardados."));
          draw();
        } }, t("Guardar"))));
  };
  draw();
  put(v,
    pageHead(t("Paso 2 de 5"), t("Inteligencia artificial"), t("Elige qué IA traduce. Cada persona usa la suya: tu clave se guarda en el almacén seguro de Windows, nunca dentro del proyecto. Sin clave, el modo manual funciona con cualquier chat.")),
    h("div", { class: "card" }, list),
    h("div", { class: "card" }, fields),
    h("div", { class: "card" }, h("strong", {}, t("Coste estimado de lo pendiente: ")), costText(s.estimacion),
      h("span", { class: "muted small" }, t(" ({palabras} palabras)", { palabras: fmt(s.estimacion.palabras) }))));
}

/* Modo manual: chat, modelo y plan; el tamaño de bloque recomendado sale de ahí. */
const BLOCK_SIZES = [4000, 6000, 8000, 10000, 12000, 15000, 25000];

function manualChoice(s) {
  const chat = (state.info.chats || []).find((c) => c.id === (s.chat_manual || "claude")) || { modelos: [] };
  const model = chat.modelos.find((m) => m.id === s.modelo_manual) || chat.modelos[0] || {};
  const plan = (state.info.planes || []).find((p) => p.id === s.plan_manual) || {};
  return { chat, model, plan };
}

function manualTips(s) {
  const { model } = manualChoice(s);
  const tips = [];
  if (s.plan_manual === "gratis") {
    tips.push(t("Con un plan gratuito hay menos mensajes por día y respuestas más cortas: por eso se recomiendan bloques más pequeños. Si llegas al límite, sigue más tarde: la app recuerda por dónde ibas."));
  }
  if (model.nivel === "rapido") {
    tips.push(t("Los modelos rápidos traducen peor la literatura: sirven para borradores o para la preparación; para la traducción final conviene el más capaz."));
  } else if (model.nivel === "avanzado" && s.plan_manual !== "gratis") {
    tips.push(t("Buena combinación para traducir libros: bloques grandes y menos copiar y pegar."));
  }
  if (s.bloque_manual > s.bloque_recomendado) {
    tips.push(t("El bloque elegido es más grande que el recomendado ({n} caracteres): si las respuestas se cortan, bájalo.", { n: fmt(s.bloque_recomendado) }));
  }
  return tips;
}

/* Selectores de chat, modelo, plan y bloque; ``onChange`` recibe el resumen nuevo. */
function manualSelectors(onChange) {
  const s = state.summary;
  const save = async (values) => {
    const sum = await guard(() => rpc("set_settings", values));
    if (sum) { state.summary = sum; onChange(sum); }
  };
  const { chat } = manualChoice(s);
  const chatSel = h("select", { style: "width:auto", onchange: (e) => save({ chat_manual: e.target.value }) },
    (state.info.chats || []).map((c) => h("option", { value: c.id, selected: (s.chat_manual || "claude") === c.id }, c.nombre)));
  const modelSel = h("select", { style: "width:auto", onchange: (e) => save({ modelo_manual: e.target.value }) },
    chat.modelos.map((m) => h("option", { value: m.id, selected: s.modelo_manual === m.id }, m.nombre)));
  const planSel = h("select", { style: "width:auto", onchange: (e) => save({ plan_manual: e.target.value }) },
    (state.info.planes || []).map((p) => h("option", { value: p.id, selected: (s.plan_manual || "pago") === p.id }, p.nombre)));
  const sizeSel = h("select", { style: "width:auto", onchange: (e) => save({ bloque_manual: Number(e.target.value) }) },
    BLOCK_SIZES.map((v) => h("option", { value: v, selected: (s.bloque_manual || 15000) === v },
      (v === s.bloque_recomendado ? t("{n} caracteres (recomendado)", { n: fmt(v) }) : t("{n} caracteres", { n: fmt(v) })))));
  const pair = (label, el) => h("div", { class: "row", style: "gap:6px;flex-wrap:nowrap" }, h("label", { style: "margin:0" }, label), el);
  return [pair(t("Chat"), chatSel), pair(t("Modelo"), modelSel), pair(t("Plan"), planSel), pair(t("Bloque"), sizeSel)];
}

function manualChatBox(redraw) {
  const s = state.summary;
  const estimate = h("p", { class: "small", style: "margin-bottom:0" }, t("Calculando cuántos bloques faltan…"));
  rpc("manual_book_estimate").then((e) => {
    estimate.textContent = e.parrafos
      ? t("Para terminar el libro faltan unos {bloques} (mensajes al chat) con bloques de {bloque} caracteres.", { bloques: plural(e.bloques, t("bloque"), t("bloques")), bloque: fmt(e.bloque) })
      : t("Todo el libro está traducido.");
  }).catch(() => { estimate.textContent = ""; });
  return h("div", { class: "card sunk stack", style: "margin-bottom:0" },
    h("div", { class: "eyebrow", style: "margin:0" }, t("Modo manual")),
    h("h3", { style: "margin:2px 0 0" }, t("Tu chat de IA")),
    h("p", { class: "small", style: "margin-bottom:0" }, t("Elige el chat, el modelo que usas en él y tu plan: la app ajusta el tamaño de bloque recomendado. Puedes cambiarlo cuando quieras, también desde cada capítulo.")),
    h("div", { class: "row" }, manualSelectors(() => redraw())),
    manualTips(s).map((tip) => h("div", { class: "note small" }, tip)),
    estimate);
}

/* Paquete para Proyectos: instrucciones y conocimiento que se suben una vez a un
   proyecto del chat, para que cada bloque del modo manual vaya liviano. */
function packageBox(redraw) {
  const s = state.summary;
  const pk = s.paquete;
  const when = (iso) => {
    const d = new Date(iso);
    return isNaN(d) ? iso || "" : d.toLocaleString(I18N.locale, { dateStyle: "medium", timeStyle: "short" });
  };
  const copyInstructions = async () => {
    const text = await guard(() => rpc("package_instructions"));
    if (text && (await copyText(text))) toast(t("Instrucciones copiadas: pégalas en las instrucciones de tu proyecto."));
  };
  const generate = async () => {
    const r = await guard(() => rpc("project_package"));
    if (!r) return;
    s.paquete = r.paquete;
    redraw();
    const ok = await modal(h("div", {},
      h("div", { class: "eyebrow" }, t("Paquete para Proyectos")),
      h("h3", {}, t("Paquete listo")),
      h("p", {}, t("Instrucciones: {caracteres_instrucciones} caracteres. Archivo de conocimiento: {caracteres_conocimiento} caracteres, guardado en:", { caracteres_instrucciones: fmt(r.caracteres_instrucciones), caracteres_conocimiento: fmt(r.caracteres_conocimiento) })),
      h("p", { class: "small", style: "overflow-wrap:anywhere" }, r.ruta),
      h("p", { class: "muted small" }, t("Copia las instrucciones en las instrucciones del proyecto y sube el archivo a sus archivos o conocimiento."))),
    { ok: t("Copiar instrucciones"), cancel: t("Cerrar") });
    if (ok) await copyInstructions();
  };
  const light = h("input", { type: "checkbox", checked: !!s.bloques_livianos, onchange: async (e) => {
    const sum = await guard(() => rpc("set_settings", { bloques_livianos: e.target.checked }));
    if (!sum) { e.target.checked = !e.target.checked; return; }
    state.summary = sum;
    toast(e.target.checked ? t("Bloques livianos: cada bloque llevará solo el capítulo.") : t("Bloques completos: cada bloque lleva todo el contexto."));
  } });
  return h("div", { class: "card sunk stack", style: "margin-bottom:0" },
    h("div", { class: "eyebrow", style: "margin:0" }, t("Opcional · para chats con proyectos")),
    h("h3", { style: "margin:2px 0 0" }, t("Paquete para Proyectos")),
    h("p", { class: "small", style: "margin-bottom:0" }, t("Si tu chat tiene proyectos (los Proyectos de claude.ai, los proyectos de ChatGPT o las Gems de Gemini), sube una sola vez las instrucciones y el material de referencia. Así cada bloque va liviano: solo el capítulo, sin repetir la guía de estilo, el glosario completo ni los ejemplos.")),
    h("ol", { class: "small", style: "margin-bottom:0;padding-left:1.2em;line-height:1.6" },
      h("li", {}, t("Pulsa «Generar paquete».")),
      h("li", {}, t("En tu chat, crea un proyecto: pega las instrucciones en las instrucciones del proyecto y sube el archivo de conocimiento a sus archivos.")),
      h("li", {}, t("Marca «Usar bloques livianos» y traduce en chats abiertos dentro de ese proyecto."))),
    h("div", { class: "row" },
      h("button", { onclick: generate }, pk ? t("Volver a generar") : t("Generar paquete")),
      pk ? h("button", { class: "ghost", onclick: copyInstructions }, t("Copiar instrucciones")) : null,
      pk ? h("button", { class: "ghost", onclick: () => rpc("open_folder", pk.ruta) }, t("Abrir carpeta del archivo")) : null),
    pk ? (pk.desactualizado
      ? h("div", { class: "warn small" }, t("La guía de estilo, el glosario o el análisis cambiaron desde que generaste el paquete ({when}). Vuelve a generarlo y reemplázalo en tu proyecto.", { when: when(pk.fecha) }))
      : h("div", { class: "muted small" }, t("Paquete generado el {when}.", { when: when(pk.fecha) }))) : null,
    h("label", { class: "row", style: "margin:14px 0 0;gap:8px;font-weight:600" }, light, t("Usar bloques livianos (ya subí el paquete a un proyecto)")));
}

async function saveAI(kind, quiet = false) {
  const cfg = {
    tipo: kind,
    modelo: $("#ai-model") ? $("#ai-model").value.trim() : "",
    base_url: $("#ai-url") ? $("#ai-url").value.trim() : "",
    esfuerzo: $("#ai-effort") ? $("#ai-effort").value : "medium",
  };
  const key = $("#ai-key") ? $("#ai-key").value.trim() : "";
  const r = await guard(() => rpc("set_provider", cfg, key));
  if (!r) return false;
  if (r.clave_en && !quiet) toast(t("Clave guardada en el {clave_en}.", { clave_en: r.clave_en }));
  state.summary = await rpc("project_summary");
  return true;
}

/* ---------------------------------------------------------------- conocimiento */

async function renderKnowledge(v) {
  const k = await guard(() => rpc("knowledge"));
  if (!k) return;
  let tab = state.knowledgeTab || "estilo";
  const body = h("div", {});
  const tabs = h("div", { class: "tabs" });
  const tabDefs = [["estilo", t("Guía de estilo")], ["glosario", t("Glosario ({n})", { n: fmt(k.glosario.length) })], ["sinopsis", t("Sinopsis y capítulos")], ["ia", t("Generar con IA")]];
  const drawTabs = () => {
    tabs.textContent = "";
    tabDefs.forEach(([id, label]) => tabs.appendChild(h("button", { class: id === tab ? "active" : "", onclick: () => { tab = state.knowledgeTab = id; drawTabs(); drawBody(); } }, label)));
  };
  const drawBody = () => {
    body.textContent = "";
    if (tab === "estilo") {
      const ta = h("textarea", { class: "big", spellcheck: "true" });
      ta.value = k.estilo;
      put(body, h("p", { class: "muted" }, t("La IA sigue esta guía en cada fragmento. Puedes editarla libremente (formato Markdown).")), ta,
        h("div", { class: "row end" }, h("button", { onclick: async () => { if (await guard(() => rpc("save_style", ta.value))) { k.estilo = ta.value; toast(t("Guía de estilo guardada.")); } } }, t("Guardar"))));
    } else if (tab === "glosario") {
      put(body, glossaryEditor(k));
    } else if (tab === "sinopsis") {
      const syn = h("textarea", { style: "min-height:160px" });
      syn.value = k.sinopsis;
      const areas = {};
      put(body, h("p", { class: "muted" }, t("Contexto que la IA recibe con cada fragmento: quién es quién, género de los personajes, tono…")),
        h("label", {}, t("Sinopsis del libro")), syn,
        h("h3", {}, t("Resumen de cada capítulo")),
        k.capitulos.map((c) => {
          areas[c.index] = h("textarea", { style: "min-height:70px" });
          areas[c.index].value = c.resumen;
          return h("div", { class: "field" }, h("label", {}, c.titulo), areas[c.index]);
        }),
        h("div", { class: "row end" }, h("button", { onclick: async () => {
          const sums = {};
          for (const [i, ta] of Object.entries(areas)) sums[i] = ta.value;
          if (await guard(() => rpc("save_synopsis", syn.value, sums))) toast(t("Sinopsis guardada."));
        } }, t("Guardar"))));
    } else {
      const s = state.summary;
      const manual = s.proveedor.tipo === "manual";
      const checks = prepChecks(s);
      if (manual) {
        put(body, manualPrepPanel(checks));
        return;
      }
      put(body,
        h("div", { class: "card" }, checks.map(([id, title, desc, enabled]) => h("label", { class: "row", style: "font-weight:500;align-items:flex-start;padding:6px 0" },
          h("input", { type: "checkbox", value: id, class: "prep", checked: enabled && !(id === "estilo" && k.estilo), disabled: !enabled }),
          h("span", {}, h("strong", {}, title), h("br"), h("span", { class: "muted small" }, enabled ? desc : t("Necesita al menos un libro de referencia.")))))),
        h("div", { class: "row end" }, h("button", { class: "gold", onclick: () => {
          const steps = [...document.querySelectorAll("input.prep:checked")].map((c) => c.value);
          if (!steps.length) return toast(t("Marca al menos un paso."), true);
          startTask(() => rpc("prepare", steps));
        } }, t("Generar"))));
    }
  };
  drawTabs();
  drawBody();
  put(v, pageHead(t("Paso 3 de 5"), t("Estilo y glosario"), t("Todo lo que la IA sabe del libro y del estilo que debe imitar. Revisa y corrige lo que quieras: tus cambios mandan.")),
    tabs, body);
}

/* Los pasos de la preparación con IA: [id, título, qué hace, ¿se puede?]. */
function prepChecks(s) {
  const refs = s.referencias.length > 0;
  return [
    ["estilo", t("Guía de estilo"), t("Analiza las traducciones oficiales y escribe la guía (reemplaza la actual)."), refs],
    ["glosario", t("Glosario oficial"), t("Cómo tradujo el traductor oficial los nombres y términos frecuentes (se añaden al glosario)."), refs],
    ["analisis", t("Análisis del libro"), t("Lee el libro entero: sinopsis, resumen de cada capítulo y lista de personajes y términos."), true],
    ["terminos", t("Proponer términos"), t("Propone cómo traducir los términos del libro que aún no están en el glosario."), true],
  ];
}

function manualPrepPanel(checks) {
  const box = h("div", {});
  const draw = async () => {
    box.textContent = "";
    const st = await guard(() => rpc("manual_prep_status"));
    if (st === undefined) return;
    if (!st) {
      put(box,
        h("p", {}, t("Modo manual: cada paso genera unas instrucciones con todo el contexto necesario. Las copias en tu chat de IA (Claude, ChatGPT, Gemini, Copilot…), y pegas aquí la respuesta. Hazlos en este orden:")),
        h("div", { class: "card" }, checks.map(([id, title, desc, enabled], i) => h("div", { class: "row", style: "padding:8px 0;border-bottom:1px solid var(--border)" },
          h("div", { style: "flex:1" }, h("strong", {}, `${i + 1}. ${title}`), h("br"), h("span", { class: "muted small" }, enabled ? desc : t("Necesita al menos un libro de referencia."))),
          h("button", { class: "small", disabled: !enabled, onclick: async () => {
            if (await guard(() => rpc("manual_prep_start", id))) draw();
          } }, t("Empezar"))))));
      return;
    }
    const out = h("textarea", { placeholder: t("Pega aquí la respuesta completa del chat (el bloque de código entero).") });
    const info = h("p", { class: "muted small", style: "margin:0" });
    const copy = async () => {
      const p = await guard(() => rpc("manual_prep_prompt"));
      if (!p) return;
      info.textContent = t("Copiado: {etiqueta} ({caracteres} caracteres).", { etiqueta: p.etiqueta, caracteres: fmt(p.caracteres) });
      if (await copyText(p.texto)) toast(t("Instrucciones copiadas. Pégalas en tu chat de IA."));
      else {
        const ta = h("textarea", { class: "big" });
        ta.value = p.texto;
        await modal(h("div", {}, h("p", {}, t("Selecciona y copia este texto:")), ta), { ok: t("Cerrar"), cancel: null });
      }
    };
    const doImport = async (thenCopy) => {
      if (!out.value.trim()) return toast(t("Pega primero la respuesta del chat."), true);
      const r = await guard(() => rpc("manual_prep_import", out.value));
      if (!r) return;
      if (r.terminado) {
        toast(t("{nombre}: listo.", { nombre: r.nombre }));
        state.summary = await rpc("project_summary");
        render();
        return;
      }
      toast(t("Parte {hechos} de {total} importada.", { hechos: r.hechos, total: r.total }));
      await draw();
      if (thenCopy) await copy();
    };
    put(box, h("div", { class: "card manual stack" },
      h("div", { class: "eyebrow", style: "margin:0" }, t("Modo manual")),
      h("h3", { style: "margin-top:0" }, t("{nombre}: parte {hechos} de {total}", { nombre: st.nombre, hechos: st.hechos + 1, total: st.total })),
      h("p", { class: "muted small", style: "margin:0" }, st.etiqueta),
      h("div", { class: "row" }, h("button", { onclick: copy }, t("Copiar instrucciones")), info),
      out,
      h("div", { class: "row" },
        h("button", { class: "ghost danger-text", onclick: async () => {
          if (!(await modal(t("¿Cancelar este paso? Lo ya importado se conserva."), { ok: t("Cancelar paso") }))) return;
          if (await guard(() => rpc("manual_prep_cancel"))) draw();
        } }, t("Cancelar paso")),
        h("div", { class: "spacer" }),
        h("button", { class: "ghost", onclick: () => doImport(false) }, t("Solo importar")),
        h("button", { class: "gold", onclick: () => doImport(true) }, t("Importar y copiar la siguiente")))));
  };
  draw();
  return box;
}

/* Tras cambiar traducciones del glosario, ofrece reemplazarlas en lo ya traducido. */
async function offerGlossaryUpdate(before, after) {
  const old = new Map(before.filter((e) => e.termino && e.traduccion).map((e) => [e.termino, e.traduccion.trim()]));
  const changed = after.filter((e) => e.termino && e.traduccion && old.has(e.termino) && old.get(e.termino) !== e.traduccion.trim())
    .map((e) => ({ termino: e.termino, antes: old.get(e.termino), ahora: e.traduccion.trim() }));
  const found = [];
  for (const c of changed.slice(0, 10)) {
    const r = await rpc("find_text", c.antes, { palabra: true }).catch(() => null);
    if (r && r.coincidencias) found.push(Object.assign(c, { veces: r.coincidencias, parrafos: r.parrafos }));
  }
  if (!found.length) return;
  let pick = null;
  const done = modal(h("div", {},
    h("div", { class: "eyebrow" }, t("Glosario")),
    h("h3", {}, t("¿Actualizar lo ya traducido?")),
    h("p", {}, t("Cambiaste traducciones que ya aparecen en párrafos traducidos:")),
    found.map((c) => h("div", { class: "qa-row", style: "grid-template-columns:1fr auto" },
      h("div", {}, h("strong", {}, c.termino), h("div", { class: "small" }, t("«{antes}» → «{ahora}» · {veces} en {parrafos}", { antes: c.antes, ahora: c.ahora, veces: plural(c.veces, t("vez"), t("veces")), parrafos: plural(c.parrafos, t("párrafo"), t("párrafos")) }))),
      h("button", { class: "small", onclick: () => { pick = c; $("#modal-cancel").click(); } }, t("Revisar y reemplazar"))))),
  { ok: t("Ahora no"), cancel: null });
  await done;
  if (pick) {
    state.searchPrefill = { buscar: pick.antes, reemplazar: pick.ahora, palabra: true };
    go("buscar");
  }
}

function glossaryEditor(k) {
  let rows = k.glosario.map((e) => Object.assign({}, e));
  let original = k.glosario.map((e) => Object.assign({}, e));
  const search = h("input", { type: "search", placeholder: t("Buscar término…"), oninput: () => draw() });
  const table = h("table", {});
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    table.textContent = "";
    table.appendChild(h("tr", {}, h("th", {}, t("Término (original)")), h("th", {}, t("Traducción")), h("th", {}, t("Tipo")), h("th", {}, t("Nota")), h("th", {}, t("Origen")), h("th", {}, "")));
    rows.forEach((e, i) => {
      if (q && !(`${e.termino} ${e.traduccion} ${e.nota}`.toLowerCase().includes(q))) return;
      const inp = (field, width) => h("input", { type: "text", value: e[field] || "", style: width ? `width:${width}` : "",
        oninput: (ev) => { e[field] = ev.target.value; if (field !== "nota") e.origen = "usuario"; } });
      table.appendChild(h("tr", {}, h("td", {}, inp("termino")), h("td", {}, inp("traduccion")), h("td", {}, inp("tipo", "110px")), h("td", {}, inp("nota")),
        h("td", {}, h("span", { class: "badge " + (e.origen === "usuario" ? "ok" : e.origen === "oficial" ? "info" : "warn") }, t(e.origen || "usuario"))),
        h("td", {}, h("button", { class: "small ghost", title: t("Eliminar"), onclick: () => { rows.splice(i, 1); draw(); } }, "✕"))));
    });
  };
  draw();
  return h("div", {},
    h("p", { class: "muted" }, t("«oficial»: tomado de las traducciones oficiales · «propuesta»: sugerido por la IA · «usuario»: decidido por ti.")),
    h("div", { class: "row" }, h("div", { style: "flex:1" }, search),
      h("button", { class: "ghost", onclick: () => { rows.unshift({ termino: "", traduccion: "", tipo: "", nota: "", origen: "usuario" }); search.value = ""; draw(); } }, t("Añadir término")),
      h("button", { onclick: async () => {
        const n = await guard(() => rpc("save_glossary", rows));
        if (n === undefined) return;
        toast(t("Glosario guardado: {terminos}.", { terminos: plural(n, t("término"), t("términos")) }));
        state.summary = await rpc("project_summary");
        await offerGlossaryUpdate(original, rows);
        original = rows.map((e) => Object.assign({}, e));
      } }, t("Guardar"))),
    h("div", { class: "card", style: "padding:6px 10px" }, table));
}

/* ---------------------------------------------------------------- capítulos */

function renderChapters(v) {
  const s = state.summary;
  const chapters = s.capitulos.filter((c) => c.total > 0);
  const busy = state.task && state.task.activa;
  const manual = s.proveedor.tipo === "manual";
  put(v,
    pageHead(t("Paso 4 de 5"), t("Capítulos"), manual
      ? t("Modo manual: en cada capítulo copias los bloques a tu chat de IA y pegas las respuestas. Lo aprobado sirve de ejemplo para los siguientes.")
      : s.revision === "capitulo"
        ? t("Traduce de a un capítulo, revísalo y apruébalo: lo aprobado sirve de ejemplo para los siguientes.")
        : t("Puedes traducir todo de corrido y revisar al final.")),
    h("div", { class: "row" },
      manual ? h("button", { class: "gold", onclick: () => {
        const next = chapters.find((c) => c.status !== "omitido" && c.done < c.total);
        if (next) go("revision", next.index); else toast(t("No quedan capítulos pendientes."));
      } }, t("Continuar en modo manual")) : null,
      manual ? null : h("button", { class: "gold", disabled: busy, onclick: () => startTask(() => rpc("translate", "siguiente", null)) }, t("Traducir el siguiente capítulo")),
      manual ? null : h("button", { class: "ghost", disabled: busy, onclick: async () => {
        const est = s.estimacion;
        const ok = await modal(h("div", {}, h("h3", {}, t("Traducir todo lo pendiente")),
          h("p", {}, t("Se traducirán {palabras} palabras en unas {llamadas} peticiones. Coste estimado: {costText}.", { palabras: fmt(est.palabras), llamadas: fmt(est.llamadas), costText: costText(est) })),
          h("p", { class: "muted" }, t("Puedes detenerlo cuando quieras; lo ya traducido se conserva."))), { ok: t("Traducir todo") });
        if (ok) startTask(() => rpc("translate", "todo", null));
      } }, t("Traducir todo lo pendiente")),
      h("span", { class: "muted small" }, t("Pendiente: {palabras} palabras · {costText}", { palabras: fmt(s.estimacion.palabras), costText: costText(s.estimacion) }))),
    h("div", { class: "card", style: "padding:6px 12px;margin-top:18px" },
      h("table", {},
        h("tr", {}, h("th", {}, t("Capítulo")), h("th", {}, t("Palabras")), h("th", {}, t("Estado")), h("th", {}, t("Progreso")), h("th", {}, "")),
        chapters.map((c) => h("tr", { class: c.status === "omitido" ? "skipped" : "" },
          h("td", {}, h("button", { class: "link", onclick: () => go("revision", c.index) }, docTitle(c.title) || t("Documento {index}", { index: c.index }))),
          h("td", { class: "num" }, fmt(c.words)),
          h("td", {}, statusBadge(c.status)),
          h("td", { style: "width:180px" }, h("div", { class: "row" }, h("div", { class: "progress" }, h("div", { style: `width:${pct(c.done, c.total)}%` })), h("span", { class: "small muted" }, `${c.done}/${c.total}`))),
          h("td", {}, h("div", { class: "row", style: "justify-content:flex-end;flex-wrap:nowrap" },
            h("button", { class: "small ghost", onclick: () => go("revision", c.index) }, t("Revisar")),
            c.status !== "omitido" && c.done < c.total && !manual ? h("button", { class: "small", disabled: busy, onclick: () => startTask(() => rpc("translate", "capitulo", c.index)) }, t("Traducir")) : null,
            c.done ? h("button", { class: "small ghost danger-text icon-only", title: t("Borrar la traducción de este capítulo"), "aria-label": t("Borrar la traducción"),
              disabled: busy && state.task && state.task.capitulo === c.index, onclick: () => clearChapter(c.index, docTitle(c.title) || t("Documento {index}", { index: c.index }), c.done) }, svgIcon("papelera")) : null,
            h("button", { class: "small ghost", title: t("No traducir este documento (créditos, publicidad…)"), onclick: async () => {
              const sum = await guard(() => rpc("set_skipped", c.index, c.status !== "omitido"));
              if (sum) { state.summary = sum; render(); }
            } }, c.status === "omitido" ? t("Incluir") : t("Omitir")))))))));
}

/* ---------------------------------------------------------------- lectura y voz */

const speech = { active: false, paused: false, queue: [], token: 0, audio: null };
const prefs = (() => { try { return JSON.parse(localStorage.getItem("jeronimo-lectura") || "{}"); } catch (e) { return {}; } })();
const savePrefs = () => { try { localStorage.setItem("jeronimo-lectura", JSON.stringify(prefs)); } catch (e) { /* sin almacenamiento */ } };

function stopSpeech() {
  speech.token += 1;
  speech.active = speech.paused = false;
  if (window.speechSynthesis) window.speechSynthesis.cancel();
  if (speech.audio) speech.audio.pause();
  speech.audio = null;
  document.querySelectorAll(".reader-p.speaking").forEach((p) => p.classList.remove("speaking"));
}

/* Trozos cortos (por frases): Chromium corta las locuciones muy largas. */
function speechChunks(text) {
  const parts = text.match(/[^.!?…]+[.!?…]+[»”"')\]]*\s*|[^.!?…]+$/g) || [text];
  const chunks = [];
  for (const p of parts) {
    if (chunks.length && (chunks[chunks.length - 1] + p).length < 220) chunks[chunks.length - 1] += p;
    else chunks.push(p);
  }
  return chunks.map((c) => c.trim()).filter(Boolean);
}

async function renderReader(v) {
  const index = state.chapter;
  const drawing = state.renderId;
  const data = await guard(() => rpc("chapter", index));
  if (!data) return;
  const listen = state.summary.solo_escuchar;
  const book = await guard(() => rpc("audiobook_status"));
  if (!book) return;
  const natural = book.instaladas;
  let script = natural.instaladas ? await guard(() => rpc("reader_script", index)) : null;
  if (script === undefined || drawing !== state.renderId) return;
  // Un libro que solo se escucha se lee en su idioma: el original hace de traducción.
  if (listen) data.segmentos.forEach((s) => { s.tgt = s.src; });
  const lang = listen ? state.summary.idioma_origen : state.summary.idioma_destino;
  const list = state.summary.capitulos.filter((c) => c.total > 0 && c.status !== "omitido");
  const pos = list.findIndex((c) => c.index === index);
  const prev = pos > 0 ? list[pos - 1] : null;
  const next = pos >= 0 && pos + 1 < list.length ? list[pos + 1] : null;
  const size = prefs.size || 1.25;

  const page = h("article", { class: "reader-page", lang, style: `font-size:${size}rem` });
  const paras = [];
  for (const s of data.segmentos) {
    const heading = /^h\d$/.test(s.tag);
    const el = h(heading ? "h2" : "p", { class: (heading ? "reader-h" : "reader-p") + (s.tgt ? "" : " untranslated"),
      title: s.tgt ? t("Haz clic para escuchar desde aquí") : t("Sin traducir (se muestra el original)") });
    markedToDom(el, s.tgt || s.src, s.marcas || {});
    el.dataset.n = s.n;
    if (heading) el.classList.add("reader-p");
    page.appendChild(el);
    // Lo que se lee en voz alta: sin las llamadas a notas ni otros elementos fijos.
    const spoken = el.cloneNode(true);
    spoken.querySelectorAll(".mk.x").forEach((x) => x.remove());
    paras.push({ el, n: s.n, text: s.tgt ? spoken.textContent.replace(/\s+/g, " ").trim() : "", translated: !!s.tgt });
  }
  const done = paras.filter((p) => p.translated).length;

  // Voz.
  const synth = window.speechSynthesis;
  const voiceSel = h("select", { style: "width:auto;max-width:280px", onchange: () => {
    prefs.voice = voiceSel.value;
    prefs.natural = voiceSel.value === NATURAL;
    savePrefs();
    stopSpeech();
    setButtons();
  } });
  const isNatural = () => !!script && voiceSel.value === NATURAL;
  const rateSel = h("select", { style: "width:auto", onchange: () => {
    prefs.rate = Number(rateSel.value);
    savePrefs();
    if (speech.audio) speech.audio.playbackRate = prefs.rate;
  } },
    [[0.8, t("Lenta")], [0.9, t("Pausada")], [1, t("Normal")], [1.15, t("Ágil")], [1.3, t("Rápida")]].map(([r, label]) =>
      h("option", { value: r, selected: (prefs.rate || 1) === r }, label)));
  const voiceNote = h("span", { class: "muted small" });
  const voiceSettings = h("button", { class: "small ghost", hidden: true, onclick: () => guard(() => rpc("open_windows_settings", "voz")) },
    t("Abrir la configuración de voz"));
  const fillVoices = () => {
    const all = synth ? synth.getVoices() : [];
    const base = lang.split("-")[0].toLowerCase();
    const mine = all.filter((x) => x.lang.toLowerCase().startsWith(base));
    voiceSel.textContent = "";
    if (script) voiceSel.appendChild(h("option", { value: NATURAL, selected: prefs.natural !== false }, t("Voces naturales")));
    mine.forEach((x) => voiceSel.appendChild(h("option", { value: x.name, selected: x.name === prefs.voice && (!script || prefs.natural === false) },
      x.name.replace(/^Microsoft /, "").replace(/ Online \(Natural\)/, " (natural)"))));
    voiceSel.hidden = !voiceSel.options.length;
    voiceNote.textContent = mine.length || script || !synth ? "" : (all.length
      ? t("Windows no tiene voces instaladas para «{lang}». Añádelas en Configuración → Hora e idioma → Voz.", { lang })
      : t("Cargando voces…"));
    voiceSettings.hidden = !(state.info.portable && all.length && !mine.length && !script);
  };
  fillVoices();
  if (synth) synth.onvoiceschanged = () => { if (!speech.active) { fillVoices(); setButtons(); } };

  const playBtn = h("button", { class: "gold", disabled: true }, t("▶ Escuchar"));
  const pauseBtn = h("button", { class: "ghost", disabled: true }, t("Pausa"));
  const stopBtn = h("button", { class: "ghost", disabled: true }, t("Detener"));
  const setButtons = () => {
    playBtn.textContent = speech.active && speech.paused ? t("▶ Seguir") : t("▶ Escuchar");
    playBtn.disabled = !(synth || isNatural()) || !done || (speech.active && !speech.paused);
    pauseBtn.disabled = !speech.active || speech.paused;
    stopBtn.disabled = !speech.active;
  };

  /* Voces naturales: cada trozo se genera en el equipo mientras suena el anterior. */
  const cache = new Map();
  const clip = (part) => {
    const key = `${part.voz}|${part.texto}`;
    if (!cache.has(key)) {
      cache.set(key, rpc("reader_audio", part.texto, part.voz));
      cache.get(key).catch(() => cache.delete(key));
      if (cache.size > 24) cache.delete(cache.keys().next().value);
    }
    return cache.get(key);
  };
  const playClip = (src) => new Promise((resolve, reject) => {
    const audio = new Audio(src);
    audio.preservesPitch = true;
    audio.playbackRate = Number(rateSel.value) || 1;
    audio.onended = resolve;
    audio.onerror = () => reject(new Error(t("No se pudo reproducir el audio.")));
    speech.audio = audio;
    // Una pausa justo al empezar cancela el «play» (AbortError): no es un error, sigue al reanudar.
    if (!speech.paused) audio.play().catch((e) => { if (e.name !== "AbortError") reject(e); });
  });
  const speakNatural = async (start) => {
    stopSpeech();
    const token = speech.token;
    speech.active = true;
    setButtons();
    const queue = script.filter((x) => paras.findIndex((p) => p.n === x.n) >= start)
      .flatMap((x) => x.partes.map((part, i) => ({ part, n: x.n, last: i === x.partes.length - 1, heading: x.titulo })));
    try {
      for (let k = 0; k < queue.length; k += 1) {
        const item = queue[k];
        const p = paras.find((x) => x.n === item.n);
        if (!p.el.classList.contains("speaking")) {
          document.querySelectorAll(".reader-p.speaking").forEach((x) => x.classList.remove("speaking"));
          p.el.classList.add("speaking");
          p.el.scrollIntoView({ block: "center", behavior: "smooth" });
        }
        const current = clip(item.part);
        for (const ahead of queue.slice(k + 1, k + 4)) clip(ahead.part).catch(() => {});
        const src = await current;
        if (token !== speech.token) return;
        await playClip(src);
        if (token !== speech.token) return;
        await new Promise((r) => setTimeout(r, item.last ? (item.heading ? 800 : 350) : 120));
        if (token !== speech.token) return;
      }
    } catch (e) {
      if (token !== speech.token) return;
      toast(e.message, true);
    }
    stopSpeech();
    setButtons();
  };

  const speakFrom = (start) => {
    if (isNatural()) return speakNatural(start);
    stopSpeech();
    const token = speech.token;
    speech.active = true;
    setButtons();
    const voice = synth.getVoices().find((x) => x.name === voiceSel.value);
    let k = start;
    const nextPara = () => {
      while (k < paras.length && !paras[k].text) k += 1;
      if (token !== speech.token) return;
      if (k >= paras.length) { stopSpeech(); setButtons(); return; }
      const p = paras[k];
      document.querySelectorAll(".reader-p.speaking").forEach((x) => x.classList.remove("speaking"));
      p.el.classList.add("speaking");
      p.el.scrollIntoView({ block: "center", behavior: "smooth" });
      const chunks = speechChunks(p.text);
      let c = 0;
      const sayNext = () => {
        if (token !== speech.token) return;
        if (c >= chunks.length) { k += 1; nextPara(); return; }
        const u = new SpeechSynthesisUtterance(chunks[c]);
        c += 1;
        u.lang = voice ? voice.lang : lang;
        if (voice) u.voice = voice;
        u.rate = Number(rateSel.value) || 1;
        u.onend = sayNext;
        u.onerror = (e) => { if (e.error !== "interrupted" && e.error !== "canceled") sayNext(); };
        synth.speak(u);
      };
      sayNext();
    };
    nextPara();
  };

  playBtn.onclick = () => {
    if (speech.active && speech.paused) {
      speech.paused = false;
      if (!isNatural()) synth.resume();
      else if (speech.audio && !speech.audio.ended) speech.audio.play().catch(() => {});
      setButtons();
      return;
    }
    const current = paras.findIndex((p) => p.el.classList.contains("speaking"));
    speakFrom(current >= 0 ? current : 0);
  };
  pauseBtn.onclick = () => {
    speech.paused = true;
    if (!isNatural()) synth.pause();
    else if (speech.audio) speech.audio.pause();
    setButtons();
  };
  stopBtn.onclick = () => { stopSpeech(); setButtons(); };
  paras.forEach((p, k) => p.el.addEventListener("click", () => { if ((synth || isNatural()) && p.text) speakFrom(k); }));

  /* Con una voz por personaje, cada diálogo muestra quién habla, y se corrige con un clic. */
  const drawWho = () => {
    page.querySelectorAll(".who").forEach((x) => x.remove());
    if (!script || book.voces.modo !== "personajes") return;
    for (const line of script.filter((x) => x.dialogo)) {
      const p = paras.find((x) => x.n === line.n);
      p.el.before(h("button", { class: "who" + (line.quien ? "" : " unknown"), title: t("Cambiar quién habla"), onclick: async () => {
        const name = await askSpeaker(line.quien, book.voces.personajes);
        if (name === null) return;
        const updated = await guard(() => rpc("audiobook_set_speaker", index, line.n, name));
        if (!updated) return;
        stopSpeech();
        setButtons();
        script = updated;
        drawWho();
      } }, line.quien || t("¿Quién habla?")));
    }
  };
  drawWho();

  const resize = (delta) => {
    prefs.size = Math.min(1.8, Math.max(0.95, Math.round(((prefs.size || 1.25) + delta) * 100) / 100));
    savePrefs();
    page.style.fontSize = `${prefs.size}rem`;
  };

  put(v,
    h("div", { class: "review-head reader-head" },
      h("div", { class: "row" },
        listen ? h("button", { class: "small ghost", onclick: () => go("audiolibro") }, t("‹ Audiolibro"))
          : h("button", { class: "small ghost", onclick: () => go("revision", index) }, t("‹ Revisión")),
        h("div", { style: "flex:1;min-width:0" }, h("div", { class: "eyebrow", style: "margin:0 0 2px" }, t("Lectura")),
          h("h1", { style: "margin:0" }, docTitle(data.titulo))),
        listen ? null : h("span", { class: "muted small" }, t("{done} de {total} párrafos traducidos", { done, total: data.total })),
        h("button", { class: "small ghost", title: t("Letra más pequeña"), onclick: () => resize(-0.1) }, "A−"),
        h("button", { class: "small ghost", title: t("Letra más grande"), onclick: () => resize(0.1) }, "A+")),
      h("div", { class: "row voice-bar" },
        playBtn, pauseBtn, stopBtn,
        h("span", { class: "muted small" }, t("Voz")), voiceSel, voiceNote, voiceSettings,
        natural.disponible ? h("button", { class: "link inline small", onclick: () => go("audiolibro") },
          natural.instaladas ? t("Elegir voces") : t("Probar las voces naturales")) : null,
        h("span", { class: "muted small" }, t("Velocidad")), rateSel,
        synth || script ? null : h("span", { class: "muted small" }, t("La lectura en voz alta no está disponible en este navegador.")))),
    listen ? null : h("p", { class: "muted small reader-tip" }, t("Consejo: escuchar la traducción ayuda a detectar frases torpes, repeticiones y errores que leyendo se escapan. Haz clic en un párrafo para escuchar desde ahí.")),
    page,
    h("div", { class: "row", style: "justify-content:space-between;max-width:760px;margin:22px auto 0" },
      prev ? h("button", { class: "ghost", onclick: () => go("lectura", prev.index) }, "‹ " + (docTitle(prev.title) || t("Anterior"))) : h("span"),
      next ? h("button", { class: "ghost", onclick: () => go("lectura", next.index) }, (docTitle(next.title) || t("Siguiente")) + " ›") : h("span")));
  setButtons();
}

/* ---------------------------------------------------------------- audiolibro */

const NATURAL = "natural"; // la opción «Voces naturales» del lector

/* En el inicio: escuchar un EPUB cualquiera, sin traducirlo. */
function listenCard() {
  return h("div", { class: "card stack listen-card" },
    cardHead("auriculares", t("Escuchar un libro")),
    h("p", { class: "muted small", style: "margin:0" }, t("¿Ya lo tienes en tu idioma? Ábrelo solo para escucharlo o convertirlo en audiolibro, sin traducirlo.")),
    pathField("listen-epub", t("C:\\Libros\\mi-libro.epub")),
    h("div", { class: "row end" }, h("button", { onclick: async () => {
      const epub = $("#listen-epub").value.trim();
      if (!epub) return toast(t("Elige el EPUB que quieres escuchar."), true);
      const s = await guard(() => rpc("listen_book", epub));
      if (s) await opened(s);
    } }, t("Escuchar"))));
}

/* Quién habla en un párrafo: uno de los personajes o un nombre nuevo. null = no cambiar nada. */
async function askSpeaker(current, people) {
  const input = h("input", { type: "text", value: current || "", list: "speaker-names", placeholder: t("Nombre del personaje"), maxlength: 60 });
  setTimeout(() => input.select(), 30);
  const ok = await modal(h("div", { class: "stack" },
    h("h3", { style: "margin-top:0" }, t("¿Quién habla aquí?")),
    input, h("datalist", { id: "speaker-names" }, people.map((p) => h("option", { value: p.nombre }))),
    h("p", { class: "muted small" }, t("Si lo dejas vacío, se usa la voz de los diálogos."))), { ok: t("Guardar") });
  return ok ? input.value.trim() : null;
}

const duration = (seconds) => {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return minutes < 60 ? t("{m} min", { m: minutes }) : t("{h} h {m} min", { h: Math.floor(minutes / 60), m: minutes % 60 });
};

async function renderAudiobook(v) {
  const drawing = state.renderId;
  let s = await guard(() => rpc("audiobook_status"));
  if (!s || drawing !== state.renderId) return;
  const busy = !!(state.task && state.task.activa);
  const manual = state.summary.proveedor.tipo === "manual";
  const listen = state.summary.solo_escuchar;
  const box = h("div", { class: "stack audiobook" });
  const sample = { audio: null };
  let manualOpen = false;

  const save = async (values) => {
    const r = await guard(() => rpc("audiobook_settings", values));
    if (r) s = r;
    draw();
  };
  const hear = async (btn, voice) => {
    if (sample.audio) sample.audio.pause();
    const label = btn.textContent;
    btn.disabled = true;
    btn.textContent = t("Preparando…");
    const src = await guard(() => rpc("voice_sample", voice));
    btn.disabled = false;
    btn.textContent = label;
    if (!src || !btn.isConnected) return;
    sample.audio = speech.audio = new Audio(src); // al cambiar de pantalla, stopSpeech la calla
    sample.audio.play().catch((e) => toast(e.message, true));
  };
  const voiceSelect = (value, onpick, empty) => {
    const sel = h("select", { disabled: busy, onchange: () => onpick(sel.value) },
      empty ? h("option", { value: "", selected: !value }, empty) : null,
      [["f", t("Mujeres")], ["m", t("Hombres")]].map(([g, label]) => h("optgroup", { label },
        s.instaladas.voces.filter((x) => x.genero === g).map((x) => h("option", { value: x.id, selected: x.id === value }, x.nombre)))));
    return h("div", { class: "row voice-pick" }, sel,
      h("button", { class: "small ghost", onclick: (e) => hear(e.currentTarget, sel.value || s.voces.dialogos) }, t("Probar")));
  };

  const install = () => h("div", { class: "card stack" },
    cardHead("auriculares", t("Voces naturales")),
    h("p", { style: "margin:0" }, t("Suenan mucho mejor que las de Windows y funcionan en tu PC, sin internet y sin placa de video. El texto del libro nunca sale de tu equipo.")),
    h("p", { class: "muted small", style: "margin:0" }, t("Se descargan una sola vez: {mb} MB, desde GitHub y Hugging Face. Las creó Kyutai y son gratuitas.", { mb: fmt(s.instaladas.descarga_mb) })),
    h("div", { class: "row end" }, h("button", { class: "gold", disabled: busy, onclick: () => startTask(() => rpc("voices_install")) }, t("Descargar las voces"))));

  const unavailable = () => h("div", { class: "card stack" },
    cardHead("auriculares", t("Voces naturales")),
    h("p", { style: "margin:0" }, t("Por ahora las voces naturales son solo para libros en español. Este se puede escuchar igual con las voces de Windows.")));

  const voicesCard = () => {
    const modes = [["una", t("Una sola voz"), t("El narrador lee todo.")],
      ["dialogos", t("Narrador y diálogos"), t("Los diálogos tienen otra voz. No hace falta IA.")],
      ["personajes", t("Una voz por personaje"), t("La IA dice quién habla y tú eliges las voces.")]];
    return h("div", { class: "card stack" },
      cardHead("auriculares", t("Voces")),
      h("div", { class: "provider-list voice-modes" }, modes.map(([id, name, detail]) => h("label", { class: id === s.voces.modo ? "selected" : "" },
        h("input", { type: "radio", name: "voice-mode", value: id, checked: id === s.voces.modo, disabled: busy, onchange: () => save({ modo: id }) }),
        h("span", {}, h("strong", {}, name), h("span", { class: "muted small", style: "display:block" }, detail))))),
      h("div", { class: "row voice-row" },
        h("div", { class: "field", style: "flex:1" }, h("label", {}, t("Narrador")), voiceSelect(s.voces.narrador, (x) => save({ narrador: x }))),
        s.voces.modo === "una" ? null : h("div", { class: "field", style: "flex:1" },
          h("label", {}, s.voces.modo === "personajes" ? t("Diálogos sin personaje") : t("Diálogos")),
          voiceSelect(s.voces.dialogos, (x) => save({ dialogos: x })))),
      h("p", { class: "muted small", style: "margin:0" }, `${t("Voces")}: ${s.instaladas.credito}. `,
        h("button", { class: "link inline small", disabled: busy, onclick: async () => {
          if (!(await modal(t("¿Borrar las voces descargadas? Los MP3 ya creados se conservan, y puedes volver a descargarlas cuando quieras."), { ok: t("Borrar"), okClass: "danger" }))) return;
          if (await guard(() => rpc("voices_remove"))) render();
        } }, t("Borrar las voces descargadas"))));
  };

  const info = h("p", { class: "muted small", style: "margin:0" });
  const answer = h("textarea", { placeholder: t("Pega aquí la respuesta completa del chat.") });
  const copyWho = async () => {
    const p = await guard(() => rpc("audiobook_manual_prompt"));
    if (p === undefined) return;
    if (p === null) {
      manualOpen = false;
      toast(t("Ya está dicho quién habla en todos los diálogos."));
      return draw();
    }
    info.textContent = t("Instrucciones copiadas: {parrafos} ({caracteres} caracteres).", { parrafos: plural(p.parrafos, t("diálogo"), t("diálogos")), caracteres: fmt(p.caracteres) }) +
      (p.partes > 1 ? " " + t("Después quedan {resto}.", { resto: plural(p.partes - 1, t("parte"), t("partes")) }) : "");
    await copyInstructions(p.texto);
  };
  const importWho = async () => {
    if (!answer.value.trim()) return toast(t("Pega primero la respuesta del chat."), true);
    const r = await guard(() => rpc("audiobook_manual_import", answer.value));
    if (!r) return;
    answer.value = "";
    info.textContent = "";
    toast(t("Importado: {parrafos}.", { parrafos: plural(r.parrafos, t("diálogo"), t("diálogos")) }));
    s = (await guard(() => rpc("audiobook_status"))) || s;
    if (!s.sin_asignar) manualOpen = false;
    draw();
    if (s.sin_asignar) await copyWho();
  };
  const peopleCard = () => {
    const people = s.voces.personajes.filter((p) => p.lineas); // los que ya no dicen nada no molestan
    const pending = s.sin_asignar;
    return h("div", { class: "card stack" },
      cardHead("pluma", t("Personajes")),
      !s.dialogos ? h("p", { class: "muted", style: "margin:0" }, t("Todavía no hay diálogos para repartir.")) : null,
      pending ? h("div", { class: "row" },
        h("p", { style: "margin:0;flex:1" }, t("Falta saber quién habla en {dialogos}.", { dialogos: plural(pending, t("diálogo"), t("diálogos")) })),
        h("button", { class: "gold", disabled: busy, onclick: () => {
          if (!manual) return startTask(() => rpc("audiobook_speakers"));
          manualOpen = true;
          draw();
          return copyWho();
        } }, manual ? t("Copiar instrucciones") : t("Buscar quién habla con IA"))) : null,
      manualOpen && pending ? h("div", { class: "stack" }, info,
        h("p", { class: "small", style: "margin:0" }, t("Pégalas en tu chat de IA, copia la respuesta y pégala aquí:")), answer,
        h("div", { class: "row end" }, h("button", { class: "gold", onclick: importWho }, t("Importar")))) : null,
      people.length ? h("div", { class: "people" }, people.map((p) => h("div", { class: "row person" },
        h("div", { style: "flex:1;min-width:0" }, h("strong", {}, p.nombre), h("div", { class: "muted small" }, plural(p.lineas, t("diálogo"), t("diálogos")))),
        voiceSelect(p.voz, (x) => save({ voces_personajes: { [p.nombre]: x } }), t("La de los diálogos"))))) : null,
      people.length ? h("p", { class: "muted small", style: "margin:0" }, t("¿La IA se equivocó? Abre el capítulo para escucharlo y haz clic en el nombre que aparece sobre cada diálogo.")) : null);
  };

  const STATES = { listo: [t("MP3 listo"), "ok"], cambio: [t("Cambió: hay que rehacerlo"), "warn"], "a medias": [t("A medias"), "warn"], pendiente: [t("Sin crear"), ""] };
  const exportAudio = async (list) => {
    const missing = list.filter((c) => c.sin_traducir);
    if (missing.length && !(await modal(h("div", {}, h("h3", {}, t("Falta traducir una parte")),
      h("p", {}, t("Hay {capitulos} con párrafos sin traducir: esos párrafos no van a estar en el audio.", { capitulos: plural(missing.length, t("capítulo"), t("capítulos")) }))), { ok: t("Crear igual") }))) return;
    startTask(() => rpc("audiobook_export", list.map((c) => c.index)));
  };
  const chaptersCard = () => {
    const ready = s.instaladas.instaladas;
    const todo = s.capitulos.filter((c) => c.estado !== "listo");
    const total = s.capitulos.reduce((sum, c) => sum + c.segundos, 0);
    if (!s.capitulos.length) return h("div", { class: "card" }, h("p", { class: "muted", style: "margin:0" }, t("Todavía no hay nada para escuchar: traduce algún capítulo primero.")));
    return h("div", { class: "card stack" },
      cardHead("libro", t("Capítulos")),
      ready ? h("div", { class: "row" },
        h("p", { class: "muted small", style: "margin:0;flex:1" }, t("Dura aproximadamente {tiempo}. Crearlo lleva entre un tercio y la mitad de ese tiempo, según tu PC. Puedes detenerlo y seguir otro día.", { tiempo: duration(total) })),
        s.capitulos.some((c) => c.estado === "listo") ? h("button", { class: "ghost", onclick: () => guard(() => rpc("open_folder", s.carpeta)) }, t("Abrir la carpeta")) : null,
        h("button", { class: "gold", disabled: busy || !todo.length, onclick: () => exportAudio(todo) }, todo.length ? t("Crear audiolibro (MP3)") : t("Audiolibro terminado"))) : null,
      h("table", {}, s.capitulos.map((c) => h("tr", {},
        h("td", {}, h("button", { class: "link", onclick: () => go("lectura", c.index) }, docTitle(c.titulo))),
        h("td", { class: "num muted small" }, duration(c.segundos)),
        ready ? h("td", {}, h("span", { class: "badge " + STATES[c.estado][1] }, STATES[c.estado][0])) : null,
        h("td", {}, h("div", { class: "row", style: "justify-content:flex-end;flex-wrap:nowrap" },
          h("button", { class: "small ghost", onclick: () => go("lectura", c.index) }, t("Escuchar")),
          ready && c.estado !== "listo" ? h("button", { class: "small", disabled: busy, onclick: () => exportAudio([c]) }, t("Crear MP3")) : null))))));
  };

  const draw = () => {
    box.textContent = "";
    const ready = s.instaladas.instaladas;
    put(box, !s.instaladas.disponible ? unavailable() : ready ? voicesCard() : install(),
      ready && s.voces.modo === "personajes" ? peopleCard() : null, chaptersCard());
  };
  put(v, pageHead(listen ? t("Escuchar") : t("Para escuchar"), listen ? state.summary.nombre : t("Audiolibro"),
    t("Escucha el libro capítulo a capítulo o guárdalo en MP3 para llevarlo en el teléfono.")), box);
  draw();
}

/* ---------------------------------------------------------------- borrar y recuperar la traducción de un capítulo */

async function clearChapter(index, title, done) {
  const ok = await modal(h("div", {},
    h("div", { class: "eyebrow" }, t("Borrar traducción")),
    h("h3", {}, title),
    h("p", {}, done === 1
      ? t("Se borrará el párrafo traducido de este capítulo, también tus correcciones, y dejará de estar aprobado.")
      : t("Se borrarán los {n} párrafos traducidos de este capítulo, también tus correcciones, y dejará de estar aprobado.", { n: fmt(done) })),
    h("p", { class: "muted small" }, t("Se guarda una copia: si te arrepientes, puedes recuperarla desde la revisión del capítulo."))),
  { ok: t("Borrar traducción"), okClass: "danger" });
  if (!ok) return;
  const r = await guard(() => rpc("clear_translation", index));
  if (!r) return;
  state.summary = r.resumen;
  toast(t("Traducción borrada: {parrafos}.", { parrafos: plural(r.borrados, t("párrafo"), t("párrafos")) }));
  render();
}

async function restoreChapter(index) {
  const r = await guard(() => rpc("restore_translation", index));
  if (!r) return;
  state.summary = r.resumen;
  toast(r.recuperados ? t("Traducción recuperada: {parrafos}.", { parrafos: plural(r.recuperados, t("párrafo"), t("párrafos")) }) : t("No había párrafos vacíos que recuperar."));
  render();
}

/* ---------------------------------------------------------------- revisión */

let reviewData = null;
let reviewFilter = "todos";

async function refreshChapterQuietly() {
  if (state.view !== "revision") return;
  const data = await rpc("chapter", state.chapter).catch(() => null);
  if (data && reviewData && data.hechos !== reviewData.hechos) render();
}

async function renderReview(v) {
  const index = state.chapter;
  const data = await guard(() => rpc("chapter", index));
  if (!data) return;
  reviewData = data;
  const list = state.summary.capitulos.filter((c) => c.total > 0 && c.status !== "omitido");
  const pos = list.findIndex((c) => c.index === index);
  const next = pos >= 0 && pos + 1 < list.length ? list[pos + 1] : null;
  const busy = state.task && state.task.activa;
  const manualMode = state.summary.proveedor.tipo === "manual";
  const quality = await rpc("quality", index).catch(() => null);
  const qaBySeg = {};
  if (quality) {
    qaTypes = quality.tipos;
    // Los avisos de formato, las notas de la IA y las propuestas ya se muestran en cada párrafo.
    quality.problemas.filter((p) => !["formato", "dudas", "final"].includes(p.tipo))
      .forEach((p) => (qaBySeg[p.n] = qaBySeg[p.n] || []).push(p));
  }
  if (state.focusSeg !== null && state.focusSeg !== undefined) reviewFilter = "todos";

  const filterSel = h("select", { style: "width:auto", onchange: (e) => { reviewFilter = e.target.value; drawRows(); } },
    h("option", { value: "todos", selected: reviewFilter === "todos" }, t("Todos los párrafos")),
    h("option", { value: "avisos", selected: reviewFilter === "avisos" }, t("Con avisos o notas")),
    h("option", { value: "pendientes", selected: reviewFilter === "pendientes" }, t("Sin traducir")),
    h("option", { value: "sugerencias", selected: reviewFilter === "sugerencias" }, t("Con sugerencias de revisión")));

  const rows = h("div", {});
  const drawRows = () => {
    rows.textContent = "";
    const segs = data.segmentos.filter((s) => reviewFilter === "todos" ||
      (reviewFilter === "pendientes" ? !s.tgt : reviewFilter === "sugerencias" ? s.sugerencia
        : (s.avisos.length || s.nota || qaBySeg[s.n])));
    if (!segs.length) rows.appendChild(h("div", { class: "card empty-state" }, t("No hay párrafos con este filtro.")));
    segs.forEach((s) => rows.appendChild(segmentRow(data, s, qaBySeg[s.n] || [])));
  };
  drawRows();

  const approved = data.aprobado;
  put(v,
    h("div", { class: "review-head" },
      h("div", { class: "row" },
        h("button", { class: "small ghost", onclick: () => go("capitulos") }, t("‹ Capítulos")),
        h("div", { style: "flex:1;min-width:0" }, h("div", { class: "eyebrow", style: "margin:0 0 2px" }, t("Revisión")),
          h("h1", { style: "margin:0" }, docTitle(data.titulo))),
        statusBadge(data.estado)),
      h("div", { class: "row", style: "margin-top:10px" },
        h("span", { class: "muted" }, t("{hechos} de {total} párrafos traducidos", { hechos: data.hechos, total: data.total })),
        h("div", { class: "spacer" }),
        filterSel,
        h("button", { class: "small " + (approved ? "ghost" : "gold"), disabled: data.hechos < data.total || data.bloqueado, onclick: async () => {
          const d = await guard(() => rpc("set_approved", index, !approved));
          if (!d) return;
          await refreshSummary();
          if (!approved) toast(t("Capítulo aprobado. Sus párrafos servirán de ejemplo para los siguientes."));
          render();
        } }, approved ? t("Quitar aprobación") : t("Aprobar capítulo")),
        next ? h("button", { class: "small ghost", onclick: () => go("revision", next.index) }, t("Siguiente ›")) : null),
      h("div", { class: "row tools-row" },
        !manualMode && data.hechos < data.total && !data.omitir ? h("button", { class: "small", disabled: busy, onclick: () => startTask(() => rpc("translate", "capitulo", index)) }, t("Traducir lo pendiente")) : null,
        h("button", { class: "small ghost", onclick: () => { const p = $("#manual-panel"); p.hidden = !p.hidden; } }, t("Modo manual")),
        data.hechos ? h("button", { class: "small ghost", title: t("Una IA relee la traducción y propone correcciones"), onclick: () => {
          const p = $("#review-panel");
          p.hidden = !p.hidden;
          state.reviewOpen = !p.hidden;
        } }, t("Revisión con IA")) : null,
        h("button", { class: "small ghost", title: t("Leer el capítulo como en el lector y escucharlo en voz alta"), onclick: () => go("lectura", index) }, svgIcon("libro"), t("Leer y escuchar")),
        h("div", { class: "spacer" }),
        data.hechos ? h("button", { class: "small ghost danger-text", disabled: data.bloqueado, title: t("Borrar toda la traducción de este capítulo"),
          onclick: () => clearChapter(index, docTitle(data.titulo), data.hechos) }, svgIcon("papelera"), t("Borrar traducción")) : null),
      data.copia_borrada ? h("div", { class: "note row", style: "margin-top:8px;padding:8px 12px" },
        h("span", { style: "flex:1" }, t("Hay una traducción borrada de este capítulo.")),
        h("button", { class: "small ghost", disabled: data.bloqueado, onclick: () => restoreChapter(index) }, t("Recuperarla"))) : null,
      data.bloqueado ? h("div", { class: "warn", style: "margin-top:8px" }, t("Este capítulo se está traduciendo. La vista se actualiza sola; podrás editar al terminar.")) : null,
      data.resumen ? h("details", { style: "margin-top:8px" }, h("summary", { class: "muted small" }, t("Resumen del capítulo")), h("p", { class: "small" }, data.resumen)) : null,
      h("div", { class: "seg-cols" }, h("span", {}, t("Original · {idioma_origen}", { idioma_origen: state.summary.idioma_origen })), h("span", {}, t("Traducción · {idioma_destino}", { idioma_destino: state.summary.idioma_destino })))),
    manualPanel(index),
    data.hechos ? reviewPanel(index, data) : null,
    rows);
  if (state.focusSeg !== null && state.focusSeg !== undefined) {
    const el = $(`#seg-${state.focusSeg}`);
    state.focusSeg = null;
    if (el) {
      el.scrollIntoView({ block: "center" });
      el.classList.add("flash");
    }
  }
}

let qaTypes = {};

function qaChip(data, s, p) {
  const chip = h("span", { class: "qa " + p.nivel, title: (qaTypes[p.tipo] || {}).nombre || "" }, p.mensaje);
  chip.appendChild(h("button", { class: "qa-x", title: t("Ignorar este aviso"), onclick: async () => {
    if (await guard(() => rpc("quality_ignore", data.index, s.n, p.tipo, p.clave || ""))) chip.remove();
  } }, "×"));
  return chip;
}

function segmentRow(data, s, issues = []) {
  const marks = s.marcas || {};
  const src = h("div", { class: "src" + (/^h\d$/.test(s.tag) ? " tag-h" : "") });
  markedToDom(src, s.src, marks);
  const tgt = h("div", { class: "tgt" + (s.tgt ? "" : " empty") + (/^h\d$/.test(s.tag) ? " tag-h" : ""),
    contenteditable: data.bloqueado ? "false" : "true", spellcheck: "true", lang: state.summary.idioma_destino });
  markedToDom(tgt, s.tgt || "", marks);
  let saved = normalizeMarked(s.tgt || "");
  const status = h("span", { class: "small" });

  tgt.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); tgt.blur(); } });
  tgt.addEventListener("paste", (e) => {
    e.preventDefault();
    const text = (e.clipboardData || window.clipboardData).getData("text/plain").replace(/[\r\n]+/g, " ");
    document.execCommand("insertText", false, text);
  });
  tgt.addEventListener("input", () => tgt.classList.toggle("empty", !tgt.textContent.trim()));
  tgt.addEventListener("blur", async () => {
    const now = normalizeMarked(domToMarked(tgt));
    if (now === saved) return;
    const r = await guard(() => rpc("save_segment", data.index, s.n, now));
    if (!r) return;
    s.tgt = r.tgt;
    s.avisos = r.avisos;
    saved = normalizeMarked(r.tgt || "");
    if (r.tgt !== now) markedToDom(tgt, r.tgt || "", marks);
    status.textContent = t("✓ guardado");
    status.className = "small saved";
    meta.querySelectorAll(".warn").forEach((w) => w.remove());
    r.avisos.forEach((w) => meta.insertBefore(h("span", { class: "warn" }, t(w)), meta.firstChild.nextSibling));
  });

  const meta = h("div", { class: "meta" },
    h("span", { class: "muted" }, `§${s.n}`),
    s.avisos.map((w) => h("span", { class: "warn" }, t(w))),
    s.nota ? h("span", { class: "note" }, t("Nota de la IA: {nota}", { nota: s.nota })) : null,
    issues.map((p) => qaChip(data, s, p)),
    h("span", { class: "grow" }),
    status,
    state.summary.proveedor.tipo !== "manual" ? h("button", { class: "small ghost", disabled: data.bloqueado, onclick: async (e) => {
      e.target.disabled = true;
      e.target.textContent = t("Traduciendo…");
      const r = await guard(() => rpc("retranslate_segment", data.index, s.n));
      e.target.disabled = false;
      e.target.textContent = t("Retraducir");
      if (!r) return;
      s.tgt = r.tgt;
      saved = normalizeMarked(r.tgt);
      markedToDom(tgt, r.tgt, marks);
      tgt.classList.remove("empty");
      status.textContent = t("✓ retraducido");
      status.className = "small saved";
    } }, t("Retraducir")) : null);

  const flagged = s.avisos.length || issues.some((p) => p.nivel === "error");
  let suggestion = null;
  if (s.sugerencia) {
    const resolve = async (accept) => {
      const st = await guard(() => rpc("review_resolve", data.index, s.n, accept));
      if (!st) return;
      if (accept) {
        s.tgt = s.sugerencia.texto;
        saved = normalizeMarked(s.tgt);
        markedToDom(tgt, s.tgt, marks);
        tgt.classList.remove("empty");
        status.textContent = t("✓ corrección aceptada");
        status.className = "small saved";
      }
      s.sugerencia = null;
      suggestion.remove();
      updateReviewStatus(st);
    };
    suggestion = h("div", { class: "suggestion" },
      h("div", { class: "row" },
        h("span", { class: "eyebrow", style: "margin:0" }, s.sugerencia.origen === "calidad" ? t("Propuesta del control de calidad")
          : s.sugerencia.origen === "final" ? t("Propuesta de la revisión final") : t("Sugerencia de la revisión")),
        s.sugerencia.motivo ? h("span", { class: "muted small", style: "font-style:italic" }, s.sugerencia.motivo) : null),
      diffView(s.tgt || "", s.sugerencia.texto, marks),
      (s.sugerencia.avisos || []).map((w) => h("span", { class: "warn small" }, t(w))),
      h("div", { class: "row" },
        h("button", { class: "small gold", disabled: data.bloqueado, onclick: () => resolve(true) }, t("Aceptar")),
        h("button", { class: "small ghost", disabled: data.bloqueado, onclick: () => resolve(false) }, t("Descartar"))));
  }
  const row = h("div", { id: `seg-${s.n}`, class: "seg" + (!s.tgt ? " pending" : flagged ? " flagged" : "") }, src, tgt, suggestion, meta);
  return row;
}

/* Diferencias palabra a palabra entre la traducción y la sugerencia. */
function plainOf(marked, marks) {
  const el = h("div", {});
  markedToDom(el, marked || "", marks || {});
  el.querySelectorAll(".mk.x").forEach((x) => x.remove());
  return el.textContent.replace(/\s+/g, " ").trim();
}

function wordDiff(a, b) {
  const A = a.split(/(\s+)/).filter((w) => w !== "");
  const B = b.split(/(\s+)/).filter((w) => w !== "");
  const n = A.length;
  const m = B.length;
  if (n * m > 250000) return [{ type: "del", text: a }, { type: "ins", text: " " + b }];
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  }
  const out = [];
  const push = (type, text) => {
    const last = out[out.length - 1];
    if (last && last.type === type) last.text += text;
    else out.push({ type, text });
  };
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) { push("eq", A[i]); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) push("del", A[i++]);
    else push("ins", B[j++]);
  }
  while (i < n) push("del", A[i++]);
  while (j < m) push("ins", B[j++]);
  return out;
}

function diffView(before, after, marks) {
  const parts = wordDiff(plainOf(before, marks), plainOf(after, marks));
  return h("div", { class: "diff" }, parts.map((p) => (p.type === "eq" ? p.text
    : h(p.type === "del" ? "del" : "ins", { class: "d-" + p.type }, p.text))));
}

let updateReviewStatus = () => {};

function reviewPanel(index, data) {
  const manual = state.summary.proveedor.tipo === "manual";
  const busy = state.task && state.task.activa;
  const counter = h("strong", {}, "…");
  const bulk = h("div", { class: "row" });
  const out = h("textarea", { placeholder: t("Pega aquí la respuesta completa del chat (el bloque de código con las correcciones <fix …>).") });
  const info = h("p", { class: "muted small", style: "margin:0" });
  let current = null;

  updateReviewStatus = (st) => {
    current = st;
    counter.textContent = st.por_revisar
      ? `${plural(st.por_revisar, t("párrafo sin revisar"), t("párrafos sin revisar"))} · ${plural(st.sugerencias, t("sugerencia pendiente"), t("sugerencias pendientes"))}`
      : st.sugerencias ? t("Capítulo revisado · {sugerencias}", { sugerencias: plural(st.sugerencias, t("sugerencia pendiente"), t("sugerencias pendientes")) }) : t("Capítulo revisado: no quedan sugerencias pendientes.");
    bulk.textContent = "";
    if (st.sugerencias) {
      put(bulk,
        h("button", { class: "small ghost", onclick: () => resolveAll(true) }, t("Aceptar todas")),
        h("button", { class: "small ghost danger-text", onclick: () => resolveAll(false) }, t("Descartar todas")));
    }
    if (!st.por_revisar && st.revisados) {
      put(bulk, h("button", { class: "small ghost", title: t("Marcar todo el capítulo como pendiente de revisar"), onclick: async () => {
        const r = await guard(() => rpc("review_reset", index));
        if (r) updateReviewStatus(r);
      } }, t("Revisar todo otra vez")));
    }
    if (reviewBtn) reviewBtn.disabled = !st.por_revisar || busy || data.bloqueado;
  };

  const resolveAll = async (accept) => {
    if (!accept && !(await modal(t("¿Descartar las {sugerencias} sugerencias de este capítulo?", { sugerencias: current.sugerencias }), { ok: t("Descartar todas") }))) return;
    const st = await guard(() => rpc("review_resolve", index, null, accept));
    if (!st) return;
    toast(accept ? `${plural(st.resueltas, t("corrección aceptada"), t("correcciones aceptadas"))}.` : t("Sugerencias descartadas."));
    state.reviewOpen = true;
    await refreshSummary();
    render();
  };

  const copyNext = async () => {
    const p = await guard(() => rpc("review_manual_prompt", index));
    if (p === undefined) return false;
    if (p === null) {
      toast(t("No quedan párrafos por revisar en este capítulo."));
      return false;
    }
    info.textContent = t("Bloque copiado: párrafos {ids}–{ids2} ({caracteres} caracteres).", { ids: p.ids[0], ids2: p.ids[p.ids.length - 1], caracteres: fmt(p.caracteres) });
    if (await copyText(p.texto)) toast(t("Bloque de revisión copiado. Pégalo en tu chat de IA."));
    return true;
  };

  const doImport = async (thenCopy) => {
    if (!out.value.trim()) return toast(t("Pega primero la respuesta del chat."), true);
    const r = await guard(() => rpc("review_manual_import", index, out.value));
    if (!r) return;
    out.value = "";
    toast(r.sugerencias ? t("{sugerencias} en {revisados}.", { sugerencias: plural(r.sugerencias, t("sugerencia"), t("sugerencias")), revisados: plural(r.revisados, t("párrafo revisado"), t("párrafos revisados")) })
      : t("Sin correcciones en {revisados}.", { revisados: plural(r.revisados, t("párrafo revisado"), t("párrafos revisados")) }));
    if (thenCopy && r.por_revisar) await copyNext();
    state.reviewOpen = true;
    render();
  };

  const reviewBtn = manual ? null : h("button", { class: "gold", onclick: () => {
    state.reviewOpen = true;
    startTask(() => rpc("review_start", index));
  } }, t("Revisar con IA"));

  const panel = h("div", { id: "review-panel", class: "card manual stack", hidden: !state.reviewOpen },
    h("div", { class: "eyebrow", style: "margin:0" }, t("Segunda pasada")),
    h("h3", { style: "margin-top:0" }, t("Revisión con IA")),
    h("p", { class: "small", style: "margin:0" }, t("Una IA relee la traducción junto al original, con la guía de estilo y el glosario, y propone correcciones: errores de sentido, omisiones, glosario, tuteo o usted, frases poco naturales y puntuación. Nada se cambia solo: cada sugerencia aparece bajo su párrafo para aceptarla o descartarla.")),
    h("div", { class: "row" }, counter, h("div", { class: "spacer" }), bulk),
    manual
      ? [h("div", { class: "row" }, h("button", { onclick: copyNext }, t("Copiar bloque de revisión")), info), out,
        h("div", { class: "row end" },
          h("button", { class: "ghost", onclick: () => doImport(false) }, t("Solo importar")),
          h("button", { class: "gold", onclick: () => doImport(true) }, t("Importar y copiar el siguiente")))]
      : h("div", { class: "row" }, reviewBtn, h("span", { class: "muted small" }, t("Revisa los párrafos que aún no se revisaron; usa la IA configurada."))));
  rpc("review_status", index).then((st) => {
    updateReviewStatus(st);
    if (st.sugerencias && !state.reviewOpen) { panel.hidden = false; }
  }).catch(() => {});
  return panel;
}

function manualPanel(index) {
  const out = h("textarea", { placeholder: t("Pega aquí la respuesta completa de la IA (con las marcas <seg id=\"…\">).") });
  const info = h("p", { class: "muted small", style: "margin:0" });
  const counter = h("strong", {}, "…");
  const selectors = h("div", { class: "row" });
  const tips = h("div", { class: "stack" });
  const drawSelectors = () => {
    selectors.textContent = "";
    put(selectors, manualSelectors(() => { drawSelectors(); refreshCounter(); }));
    tips.textContent = "";
    put(tips, manualTips(state.summary).map((tip) => h("div", { class: "note small" }, tip)));
  };

  const refreshCounter = async () => {
    const st = await guard(() => rpc("manual_status", index));
    if (!st) return;
    counter.textContent = st.parrafos_pendientes
      ? t("Quedan {bloques_restantes} bloque(s) · {parrafos_pendientes} párrafos sin traducir en este capítulo", { bloques_restantes: st.bloques_restantes, parrafos_pendientes: st.parrafos_pendientes })
      : t("Capítulo completo: revísalo y apruébalo.");
  };

  const copyNext = async () => {
    const p = await guard(() => rpc("manual_prompt", index));
    if (p === undefined) return false;
    if (p === null) {
      toast(t("Este capítulo ya está traducido. Revísalo y apruébalo."));
      return false;
    }
    info.textContent = t("Bloque copiado: párrafos {ids}–{ids2} ({caracteres} caracteres).", { ids: p.ids[0], ids2: p.ids[p.ids.length - 1], caracteres: fmt(p.caracteres) });
    if (await copyText(p.texto)) {
      const chat = (state.info.chats || []).find((c) => c.id === (state.summary.chat_manual || "claude"));
      toast(t("Bloque copiado. Pégalo en {x}.", { x: chat && chat.id !== "otro" ? chat.nombre : t("tu chat de IA") }));
    } else {
      const ta = h("textarea", { class: "big" });
      ta.value = p.texto;
      await modal(h("div", {}, h("p", {}, t("Pulsa «Copiar» para llevarte el bloque:")), ta), { ok: t("Copiar"), cancel: t("Cerrar") })
        .then(async (ok) => { if (ok) { ta.select(); await copyText(p.texto); toast(t("Bloque copiado.")); } });
    }
    return true;
  };

  const doImport = async (thenCopy) => {
    if (!out.value.trim()) return toast(t("Pega primero la respuesta de la IA."), true);
    const r = await guard(() => rpc("manual_import", index, out.value));
    if (!r) return;
    out.value = "";
    toast(t("Importados: {parrafos}.", { parrafos: plural(r.guardados, t("párrafo"), t("párrafos")) }) + (r.faltan.length ? " " + t("Faltaron: {ids}.", { ids: r.faltan.join(", ") }) : ""));
    if (thenCopy && r.parrafos_pendientes) await copyNext();
    await refreshSummary();
    const panel = $("#manual-panel");
    const wasOpen = panel && !panel.hidden;
    await render();
    if (wasOpen && $("#manual-panel")) $("#manual-panel").hidden = false;
  };

  const panel = h("div", { id: "manual-panel", class: "card manual stack", hidden: state.summary.proveedor.tipo !== "manual" },
    h("div", { class: "eyebrow", style: "margin:0" }, t("Modo manual")),
    h("h3", { style: "margin-top:0" }, t("Traduce con cualquier chat de IA")),
    state.summary.bloques_livianos ? h("div", { class: (state.summary.paquete && state.summary.paquete.desactualizado) ? "warn small" : "note small" },
      t("Bloques livianos: pega cada bloque en un chat abierto dentro del proyecto donde subiste el paquete."),
      state.summary.paquete && state.summary.paquete.desactualizado ? " " + t("El paquete está desactualizado: vuelve a generarlo en «Inteligencia artificial».") : null) : null,
    h("div", { class: "row" }, counter),
    selectors,
    tips,
    h("ol", { class: "small", style: "margin:0;padding-left:1.2em;line-height:1.6" },
      h("li", {}, t("Pulsa «Copiar bloque» y pégalo en tu chat de IA. Cada bloque lleva todo el contexto: guía de estilo, glosario, ejemplos oficiales, resumen del capítulo y los párrafos anteriores; puedes usar el mismo chat o uno nuevo.")),
      h("li", {}, t("Cuando termine, copia la respuesta con el botón de copiar del bloque de código (o selecciona todo su texto).")),
      h("li", {}, t("Pégala aquí y pulsa «Importar y copiar el siguiente». Si la respuesta llegó cortada, importa igual: lo que falte vuelve en el siguiente bloque. Si se corta a menudo, baja el tamaño del bloque."))),
    h("div", { class: "row" }, h("button", { onclick: copyNext }, t("Copiar bloque")), info),
    out,
    h("div", { class: "row end" },
      h("button", { class: "ghost", onclick: () => doImport(false) }, t("Solo importar")),
      h("button", { class: "gold", onclick: () => doImport(true) }, t("Importar y copiar el siguiente"))));
  drawSelectors();
  refreshCounter();
  return panel;
}

/* ---------------------------------------------------------------- control de calidad */

// Avisos que se corrigen al instante, sin IA (en este orden, si se corrigen todos juntos).
const QA_DIRECT = ["dialogo", "signos", "espacios"];

/* Lo corregido desde la pantalla de calidad (de este proyecto), para mostrarlo y deshacerlo. */
function qaRecentList() {
  const key = state.summary.carpeta;
  if (!state.qaRecent || state.qaRecent.key !== key) state.qaRecent = { key, items: [] };
  return state.qaRecent.items;
}

async function renderQuality(v) {
  let [r, fin] = await Promise.all([guard(() => rpc("quality")), guard(() => rpc("final_status"))]);
  if (!r) return;
  const manual = state.summary.proveedor.tipo === "manual";
  const busy = !!(state.task && state.task.activa);
  let filter = r.resumen[state.qaFilter] ? state.qaFilter : "";
  const recent = qaRecentList();
  const finalBox = h("div", {});
  const chips = h("div", { class: "qa-summary" });
  const tools = h("div", { class: "row qa-tools" });
  const recentBox = h("div", {});
  const manualBox = h("div", {});
  const list = h("div", {});
  const paragraphs = (items) => new Set(items.map((p) => `${p.doc}-${p.n}`)).size;

  const reload = async () => {
    const main = $("#main");
    const y = main ? main.scrollTop : 0;
    const [fresh, freshFin] = await Promise.all([guard(() => rpc("quality")), guard(() => rpc("final_status"))]);
    if (!fresh) return;
    r = fresh;
    fin = freshFin || fin;
    if (!r.resumen[filter]) filter = "";
    draw();
    drawFinal();
    if (main) main.scrollTop = y;
  };

  const remember = (res, label) => {
    if (!res || !res.lote) return;
    recent.unshift({ lote: res.lote, label, cambios: res.cambios });
    recent.splice(5);
  };

  const undo = async (lote) => {
    const res = await guard(() => rpc("quality_undo", lote));
    if (!res) return;
    const i = recent.findIndex((x) => x.lote === lote);
    if (i >= 0) recent.splice(i, 1);
    toast(res.omitidos
      ? t("Deshecho en {restaurados}; {omitidos} se habían vuelto a editar y quedaron como estaban.", { restaurados: plural(res.restaurados, t("párrafo"), t("párrafos")), omitidos: res.omitidos })
      : t("Corrección deshecha."));
    await reload();
  };

  const fixDirect = async (kinds, items, label) => {
    let total = 0;
    for (const kind of kinds) {
      const res = await guard(() => rpc("quality_fix", kind, items));
      if (!res) break;
      if (res.corregidos) {
        remember(res, label || r.tipos[kind].nombre);
        total += res.corregidos;
      }
    }
    toast(total ? t("Corregido: {parrafos}. Puedes deshacerlo.", { parrafos: plural(total, t("párrafo"), t("párrafos")) })
      : t("No había nada que corregir al instante."), !total);
    await reload();
  };

  const fixAI = async (p, btn) => {
    if (manual) return openManual({ items: [[p.doc, p.n]] });
    btn.disabled = true;
    btn.textContent = t("Pidiendo a la IA…");
    const res = await guard(() => rpc("quality_ai_fix", p.doc, p.n));
    btn.disabled = false;
    btn.textContent = t("Corregir con IA");
    if (!res) return;
    if (res.sugerencias) toast(t("La IA propone una corrección: acéptala o descártala."));
    else if (res.bien) toast(t("La IA revisó el párrafo y no ve nada que cambiar."));
    else toast(t("La IA no devolvió una propuesta. Prueba otra vez."), true);
    await reload();
  };

  const fixAllAI = (kinds) => (manual ? openManual({ kinds }) : startTask(() => rpc("quality_ai_fix_all", kinds)));

  const resolve = async (p, accept) => {
    const st = await guard(() => rpc("review_resolve", p.doc, p.n, accept));
    if (!st) return;
    toast(accept ? t("Corrección aceptada.") : t("Propuesta descartada."));
    await reload();
  };

  const acceptAll = async (proposals) => {
    let done = 0;
    for (const key of new Set(proposals.map((p) => `${p.doc}-${p.n}`))) {
      const [doc, n] = key.split("-").map(Number);
      const st = await guard(() => rpc("review_resolve", doc, n, true));
      if (!st) break;
      done += st.resueltas;
    }
    toast(`${plural(done, t("corrección aceptada"), t("correcciones aceptadas"))}.`);
    await reload();
  };

  const unify = async (p) => {
    const forms = p.formas || [];
    if (forms.length < 2) return;
    let keep = forms[0][0];
    const box = h("div", { class: "provider-list" });
    forms.forEach(([word, count]) => box.append(h("label", { class: word === keep ? "selected" : "" },
      h("input", { type: "radio", name: "forma", value: word, checked: word === keep, onchange: () => {
        keep = word;
        box.querySelectorAll("label").forEach((l) => l.classList.toggle("selected", l.querySelector("input").value === word));
      } }),
      h("span", {}, word, " ", h("span", { class: "muted small" }, `(${plural(count, t("vez"), t("veces"))})`)))));
    const ok = await modal(h("div", {},
      h("h3", {}, t("¿Cómo queda escrito este nombre?")),
      h("p", {}, t("Las otras formas se cambian en todo el libro. Después puedes deshacerlo.")), box), { ok: t("Unificar") });
    if (!ok) return;
    const res = await guard(() => rpc("quality_unify_name", forms.map((f) => f[0]), keep));
    if (!res) return;
    remember(res, t("Unificar «{nombre}»", { nombre: keep }));
    toast(t("Listo: «{nombre}» en {parrafos}.", { nombre: keep, parrafos: plural(res.corregidos, t("párrafo"), t("párrafos")) }));
    await reload();
  };

  /* Modo manual: las instrucciones se copian en el chat y se pega la respuesta. */
  let manualScope = null;
  const manualOut = h("textarea", { placeholder: t("Pega aquí la respuesta completa del chat (el bloque de código con las propuestas <fix …>).") });
  const manualInfo = h("p", { class: "muted small", style: "margin:0" });
  const copyManual = async () => {
    const p = await guard(() => rpc("quality_ai_manual_prompt", manualScope.kinds || null, manualScope.items || null));
    if (p === undefined) return;
    if (p === null) {
      toast(t("No quedan avisos para corregir con la IA."));
      manualScope = null;
      drawManual();
      return;
    }
    manualInfo.textContent = t("Instrucciones copiadas: {parrafos} ({caracteres} caracteres).", { parrafos: plural(p.parrafos, t("párrafo"), t("párrafos")), caracteres: fmt(p.caracteres) }) +
      (p.restantes ? " " + t("Después quedan {resto}.", { resto: plural(p.restantes, t("párrafo"), t("párrafos")) }) : "");
    await copyInstructions(p.texto);
  };
  const importManual = async (thenCopy) => {
    if (!manualOut.value.trim()) return toast(t("Pega primero la respuesta del chat."), true);
    const res = await guard(() => rpc("quality_ai_manual_import", manualOut.value));
    if (!res) return;
    manualOut.value = "";
    manualInfo.textContent = "";
    toast(t("Importado: {propuestas}; {bien}.", { propuestas: plural(res.sugerencias, t("propuesta nueva"), t("propuestas nuevas")), bien: plural(res.bien, t("párrafo ya correcto"), t("párrafos ya correctos")) }));
    if (!thenCopy) manualScope = null;
    await reload();
    if (thenCopy) await copyManual();
  };
  const drawManual = () => {
    manualBox.textContent = "";
    if (!manualScope) return;
    put(manualBox, h("div", { class: "card manual stack" },
      h("div", { class: "row" },
        h("div", { class: "eyebrow", style: "margin:0" }, t("Modo manual")),
        h("div", { class: "spacer" }),
        h("button", { class: "small ghost", onclick: () => { manualScope = null; drawManual(); } }, t("Cerrar"))),
      h("h3", { style: "margin-top:0" }, t("Corregir con cualquier chat de IA")),
      h("ol", { class: "small", style: "margin:0;padding-left:1.2em;line-height:1.6" },
        h("li", {}, t("Pulsa «Copiar instrucciones» y pégalas en tu chat de IA.")),
        h("li", {}, t("Cuando termine, copia la respuesta con el botón de copiar del bloque de código.")),
        h("li", {}, t("Pégala aquí e impórtala: cada propuesta aparece en su aviso para aceptarla o descartarla."))),
      h("div", { class: "row" }, h("button", { onclick: copyManual }, t("Copiar instrucciones")), manualInfo),
      manualOut,
      h("div", { class: "row end" },
        manualScope.items
          ? h("button", { class: "gold", onclick: () => importManual(false) }, t("Importar"))
          : [h("button", { class: "ghost", onclick: () => importManual(false) }, t("Solo importar")),
            h("button", { class: "gold", onclick: () => importManual(true) }, t("Importar y copiar el siguiente"))])));
  };
  const openManual = async (scope) => {
    manualScope = scope;
    drawManual();
    manualBox.scrollIntoView({ block: "nearest" });
    await copyManual();
  };

  /* Revisión final: la IA lee todo el libro en orden y busca lo que no coincide entre capítulos. */
  let finalOpen = !!(fin && fin.copiada);
  const finalOut = h("textarea", { placeholder: t("Pega aquí la respuesta completa del chat (el bloque de código que termina con <sheet>).") });
  const finalInfo = h("p", { class: "muted small", style: "margin:0" });
  const copyFinal = async () => {
    const p = await guard(() => rpc("final_manual_prompt"));
    if (p === undefined) return;
    if (p === null) {
      toast(t("La revisión final ya leyó todo lo traducido."));
      finalOpen = false;
      return reload();
    }
    finalInfo.textContent = t("Instrucciones copiadas: {parrafos} ({caracteres} caracteres).", { parrafos: plural(p.parrafos, t("párrafo"), t("párrafos")), caracteres: fmt(p.caracteres) }) +
      (p.partes > 1 ? " " + t("Después quedan {resto}.", { resto: plural(p.partes - 1, t("parte"), t("partes")) }) : "");
    await copyInstructions(p.texto);
  };
  const importFinal = async (thenCopy) => {
    if (!finalOut.value.trim()) return toast(t("Pega primero la respuesta del chat."), true);
    const res = await guard(() => rpc("final_manual_import", finalOut.value));
    if (!res) return;
    finalOut.value = "";
    finalInfo.textContent = "";
    const imported = t("Importado: {propuestas}, {dudas} y {observaciones}.", {
      propuestas: plural(res.sugerencias, t("propuesta nueva"), t("propuestas nuevas")),
      dudas: plural(res.dudas, t("duda resuelta"), t("dudas resueltas")),
      observaciones: plural(res.observaciones, t("observación"), t("observaciones")) });
    toast(res.hoja ? imported : `${imported} ${t("La respuesta llegó sin la hoja de continuidad: la parte siguiente usa la anterior.")}`, !res.hoja);
    if (!thenCopy || !res.estado.pendientes) finalOpen = false;
    await reload();
    if (thenCopy && res.estado.pendientes) await copyFinal();
  };
  const startFinal = () => {
    if (!manual) return startTask(() => rpc("final_start"));
    finalOpen = true;
    drawFinal();
    return copyFinal();
  };
  const restartFinal = async () => {
    if (!(await modal(t("¿Leer de nuevo todo el libro? Las observaciones se borran; las propuestas sin resolver se conservan."), { ok: t("Empezar de nuevo") }))) return;
    if (await guard(() => rpc("final_reset"))) await reload();
  };
  const dismissFinal = async (o) => {
    if ((await guard(() => rpc("final_dismiss", o.id))) !== undefined) await reload();
  };
  const drawFinal = () => {
    finalBox.textContent = "";
    if (!fin || !fin.parrafos) return;
    const done = fin.revisados >= fin.parrafos;
    const progress = !fin.revisados ? null
      : done ? t("Ya leyó todo el libro.")
      : t("Leído: {revisados} de {parrafos}.", { revisados: fmt(fin.revisados), parrafos: plural(fin.parrafos, t("párrafo"), t("párrafos")) });
    const panel = finalOpen && manual && !done;
    const action = done || panel ? null
      : h("button", { class: "gold", disabled: busy, onclick: startFinal },
        fin.revisados ? t("Seguir la revisión") : manual ? t("Revisar con tu chat") : t("Revisar el libro completo"));
    const observations = fin.observaciones || [];
    put(finalBox, h("div", { class: "card final-review stack" },
      h("div", { class: "eyebrow", style: "margin:0" }, t("Revisión final")),
      h("h3", { style: "margin:0" }, t("Revisa el libro completo con IA")),
      h("p", { class: "muted small", style: "margin:0" },
        t("La IA lee el libro en orden, original y traducción, con el resumen de cada capítulo, el glosario y las dudas que quedaron. Busca lo que no coincide entre capítulos: nombres o términos traducidos de dos formas, quién trata de tú o de usted a quién, datos distintos. Sus propuestas aparecen abajo, en «Revisión final», para aceptarlas o descartarlas.")),
      fin.capitulos_sin_traducir && !done ? h("div", { class: "warn small" },
        t("Todavía falta traducir {capitulos}: conviene hacerla al terminar el libro.", { capitulos: plural(fin.capitulos_sin_traducir, t("capítulo"), t("capítulos")) })) : null,
      h("div", { class: "row" },
        progress ? h("span", { class: "muted small" }, progress) : null,
        h("div", { class: "spacer" }),
        fin.revisados ? h("button", { class: "small ghost", disabled: busy, onclick: restartFinal }, t("Empezar de nuevo")) : null,
        action),
      panel ? h("div", { class: "manual stack final-manual" },
        h("ol", { class: "small", style: "margin:0;padding-left:1.2em;line-height:1.6" },
          h("li", {}, t("Pulsa «Copiar instrucciones» y pégalas en tu chat de IA.")),
          h("li", {}, t("Cuando termine, copia la respuesta con el botón de copiar del bloque de código.")),
          h("li", {}, t("Pégala aquí e impórtala. Sigue así, parte por parte, hasta terminar el libro."))),
        h("div", { class: "row" }, h("button", { onclick: copyFinal }, t("Copiar instrucciones")), finalInfo,
          h("div", { class: "spacer" }),
          h("button", { class: "small ghost", onclick: () => { finalOpen = false; drawFinal(); } }, t("Cerrar"))),
        finalOut,
        h("div", { class: "row end" },
          h("button", { class: "ghost", onclick: () => importFinal(false) }, t("Solo importar")),
          h("button", { class: "gold", onclick: () => importFinal(true) }, t("Importar y copiar la siguiente")))) : null,
      observations.length ? h("div", { class: "final-notes" },
        h("h4", {}, t("Observaciones de la IA"), h("span", { class: "muted small" }, ` · ${fmt(observations.length)}`)),
        observations.map((o) => h("div", { class: "qa-row" },
          h("span", { class: "dot aviso" }),
          h("div", { style: "min-width:0" }, h("div", {}, h("strong", {}, o.titulo)), h("div", { class: "ai-text" }, o.texto)),
          h("div", { class: "row qa-actions" },
            o.doc !== null ? h("button", { class: "small ghost", onclick: () => { state.focusSeg = o.n; go("revision", o.doc); } }, t("Revisar")) : null,
            h("button", { class: "small ghost", disabled: busy, title: t("Ya la vi: quitarla de la lista"), onclick: () => dismissFinal(o) }, t("Listo")))))) : null));
  };

  const row = (p, showProposal) => {
    const actions = h("div", { class: "row qa-actions" });
    if (!p.sugerencia && p.opinion === undefined) {
      if (p.arreglo === "directo") {
        actions.append(h("button", { class: "small gold", disabled: busy, title: t("Se corrige al instante, sin IA. Puedes deshacerlo."),
          onclick: () => fixDirect([p.tipo], [[p.doc, p.n]], `${r.tipos[p.tipo].nombre} · ${p.titulo} §${p.n}`) }, t("Corregir")));
      } else if (p.arreglo === "ia") {
        actions.append(h("button", { class: "small", disabled: busy, title: t("La IA relee el párrafo y propone una corrección para aceptar o descartar"),
          onclick: (e) => fixAI(p, e.currentTarget) }, t("Corregir con IA")));
      } else if (p.arreglo === "nombres" && (p.formas || []).length > 1) {
        actions.append(h("button", { class: "small gold", disabled: busy, title: t("Elige cómo queda escrito y se cambia en todo el libro"),
          onclick: () => unify(p) }, t("Unificar…")));
      }
    }
    actions.append(h("button", { class: "small ghost", onclick: () => { state.focusSeg = p.n; go("revision", p.doc); } }, t("Revisar")));
    // Una propuesta de la revisión final se acepta o se descarta: no hay nada que ignorar.
    if (p.tipo !== "final") {
      actions.append(h("button", { class: "small ghost", title: t("No volver a avisar de esto"), onclick: async () => {
        if (await guard(() => rpc("quality_ignore", p.doc, p.n, p.tipo, p.clave || ""))) await reload();
      } }, t("Ignorar")));
    }
    let proposal = null;
    if (p.sugerencia && showProposal) {
      proposal = h("div", { class: "qa-proposal" },
        h("div", { class: "row" },
          h("span", { class: "eyebrow", style: "margin:0" }, t("Propuesta de la IA")),
          // En la revisión final, el motivo ya es el texto del aviso.
          p.sugerencia.motivo && p.tipo !== "final" ? h("span", { class: "muted small", style: "font-style:italic" }, p.sugerencia.motivo) : null),
        diffView(p.tgt || "", p.sugerencia.texto, {}),
        (p.sugerencia.avisos || []).map((w) => h("span", { class: "warn small" }, t(w))),
        h("div", { class: "row" },
          h("button", { class: "small gold", disabled: busy, onclick: () => resolve(p, true) }, t("Aceptar")),
          h("button", { class: "small ghost", disabled: busy, onclick: () => resolve(p, false) }, t("Descartar"))));
    } else if (p.sugerencia) {
      proposal = h("div", { class: "muted small" }, t("La propuesta de la IA para este párrafo está en el aviso de arriba."));
    }
    return h("div", { class: "qa-row" },
      h("span", { class: "dot " + p.nivel, title: p.nivel === "error" ? t("Probable error") : t("Para revisar") }),
      h("div", { style: "min-width:0" },
        h("div", {}, h("strong", {}, r.tipos[p.tipo].nombre), h("span", { class: "muted" }, ` · §${p.n}`)),
        // Las dudas y los motivos de la revisión final los escribe la IA.
        h("div", { class: ["dudas", "final"].includes(p.tipo) ? "ai-text" : null }, p.mensaje),
        p.fragmento && !(p.sugerencia && showProposal) ? h("div", { class: "frag" }, p.fragmento) : null,
        proposal,
        p.opinion !== undefined ? h("div", { class: "note small qa-opinion" },
          p.opinion ? t("La IA revisó este aviso y no ve nada que cambiar: {motivo}", { motivo: p.opinion }) : t("La IA revisó este aviso y no ve nada que cambiar.")) : null),
      actions);
  };

  const drawTools = (items) => {
    tools.textContent = "";
    const direct = items.filter((p) => p.arreglo === "directo" && !p.sugerencia && p.opinion === undefined);
    const ai = items.filter((p) => p.arreglo === "ia" && !p.sugerencia && p.opinion === undefined);
    const proposals = items.filter((p) => p.sugerencia);
    if (direct.length) {
      const kinds = QA_DIRECT.filter((k) => direct.some((p) => p.tipo === k));
      tools.append(h("button", { class: "small gold", disabled: busy, title: t("Signos de apertura, espacios y rayas de diálogo: se corrigen al instante, sin IA. Puedes deshacerlo."),
        onclick: () => fixDirect(kinds, null) }, t("Corregir al instante ({n})", { n: fmt(direct.length) })));
    }
    if (ai.length) {
      const kinds = filter ? [filter] : [...new Set(ai.map((p) => p.tipo))];
      tools.append(h("button", { class: "small", disabled: busy, title: t("La IA relee cada párrafo y propone una corrección para aceptar o descartar"),
        onclick: () => fixAllAI(kinds) }, t("Proponer con IA ({n})", { n: fmt(paragraphs(ai)) })));
    }
    if (paragraphs(proposals) > 1) {
      tools.append(h("button", { class: "small ghost", disabled: busy, onclick: () => acceptAll(proposals) },
        t("Aceptar todas las propuestas ({n})", { n: fmt(paragraphs(proposals)) })));
    }
    tools.append(h("div", { class: "spacer" }));
    if (r.deshacer && !recent.some((x) => x.lote === r.deshacer.id)) {
      tools.append(h("button", { class: "small ghost", disabled: busy, title: r.deshacer.descripcion, onclick: () => undo(r.deshacer.id) },
        t("Deshacer la última corrección")));
    }
  };

  const drawRecent = () => {
    recentBox.textContent = "";
    if (!recent.length) return;
    put(recentBox, h("div", { class: "card qa-group qa-recent" },
      h("h3", {}, t("Corregido recién")),
      // La última corrección muestra el cambio; las anteriores, solo su nombre y «Deshacer».
      recent.map((x, i) => h("div", { class: "qa-row" + (i ? " compact" : ""), style: "grid-template-columns:1fr auto" },
        h("div", { style: "min-width:0" },
          h("div", {}, h("strong", {}, x.label), h("span", { class: "muted" }, " · " + plural(x.cambios.length, t("párrafo"), t("párrafos")))),
          i ? null : x.cambios.slice(0, 2).map((c) => diffView(c.antes, c.despues, {})),
          !i && x.cambios.length > 2 ? h("div", { class: "muted small" }, t("y {n} más", { n: fmt(x.cambios.length - 2) })) : null),
        h("button", { class: "small ghost", disabled: busy, onclick: () => undo(x.lote) }, t("Deshacer"))))));
  };

  const draw = () => {
    chips.textContent = "";
    const total = r.problemas.length;
    chips.append(h("button", { class: "qa-chip" + (filter ? "" : " active"), onclick: () => { filter = state.qaFilter = ""; draw(); } },
      h("span", { class: "count" }, fmt(total)), t("Todos")));
    for (const [k, kind] of Object.entries(r.tipos)) {
      if (!r.resumen[k]) continue;
      chips.append(h("button", { class: `qa-chip ${kind.nivel}` + (filter === k ? " active" : ""), onclick: () => { filter = state.qaFilter = k; draw(); } },
        h("span", { class: "count" }, fmt(r.resumen[k])), kind.nombre));
    }
    list.textContent = "";
    const items = r.problemas.filter((p) => !filter || p.tipo === filter);
    drawTools(items);
    drawRecent();
    if (!items.length) {
      list.append(h("div", { class: "card empty-state" }, h("div", { class: "ornament" }, h("span")),
        r.parrafos ? t("No hay avisos en los {parrafos} párrafos traducidos.", { parrafos: fmt(r.parrafos) }) : t("Todavía no hay párrafos traducidos para revisar.")));
      return;
    }
    const groups = new Map();
    items.forEach((p) => { if (!groups.has(p.doc)) groups.set(p.doc, []); groups.get(p.doc).push(p); });
    const shown = new Set();
    for (const ps of groups.values()) {
      list.append(h("div", { class: "card qa-group" },
        h("h3", {}, ps[0].titulo, h("span", { class: "muted small qa-count" }, " · " + plural(ps.length, t("aviso"), t("avisos")))),
        ps.slice(0, 300).map((p) => {
          const key = `${p.doc}-${p.n}`;
          const first = !shown.has(key);
          shown.add(key);
          return row(p, first);
        })));
    }
  };
  draw();
  drawFinal();
  put(v,
    pageHead(t("Paso 4 de 5 · Revisión"), t("Control de calidad"),
      t("Revisa toda la traducción sin gastar IA: términos del glosario, párrafos que pueden haber quedado incompletos, palabras en el idioma original, números, signos de apertura, rayas de diálogo y nombres escritos de varias formas. Lo mecánico se corrige con un clic y se puede deshacer; para lo demás, la IA propone una corrección que aceptas o descartas. Si un aviso no es un error, ignóralo.")),
    h("div", { class: "row" },
      h("span", { class: "muted small" }, h("span", { class: "dot error" }), t(" probable error   "), h("span", { class: "dot aviso" }), t(" para revisar")),
      h("div", { class: "spacer" }),
      h("span", { class: "muted small" }, t("{parrafos} párrafos revisados", { parrafos: fmt(r.parrafos) })),
      h("button", { class: "ghost small", onclick: () => render() }, t("Volver a revisar"))),
    finalBox, chips, tools, recentBox, manualBox, list);
}

/* ---------------------------------------------------------------- buscar y reemplazar */

function renderSearch(v) {
  const pre = state.searchPrefill || {};
  state.searchPrefill = null;
  // Lo que llega del glosario se busca siempre en la traducción y sin distinguir mayúsculas.
  const last = pre.buscar !== undefined ? {} : state.lastSearch || {};
  const query = h("input", { type: "search", placeholder: t("Palabra o frase"), value: pre.buscar ?? last.buscar ?? "",
    onkeydown: (e) => { if (e.key === "Enter") run(); } });
  const repl = h("input", { type: "text", placeholder: t("Texto nuevo (opcional)"), value: pre.reemplazar ?? last.reemplazar ?? "",
    onkeydown: (e) => { if (e.key === "Enter") run(); } });
  const caseBox = h("input", { type: "checkbox", checked: !!last.mayusculas });
  const wordBox = h("input", { type: "checkbox", checked: pre.palabra ?? !!last.palabra });
  const where = h("select", { style: "width:auto" },
    h("option", { value: "traduccion", selected: last.en !== "original" }, t("en la traducción")),
    h("option", { value: "original", selected: last.en === "original" }, t("en el original")));
  const results = h("div", {});
  const undoBox = h("div", {});
  const options = () => ({ mayusculas: caseBox.checked, palabra: wordBox.checked, en: where.value });

  const drawUndo = (info) => {
    undoBox.textContent = "";
    if (!info) return;
    put(undoBox, h("div", { class: "note row", style: "padding:8px 12px;margin-top:12px" },
      h("span", { style: "flex:1" }, t("Último reemplazo: «{buscar}» → «{reemplazar}» en {x}.", { buscar: info.buscar, reemplazar: info.reemplazar, x: plural(info.parrafos, t("párrafo"), t("párrafos")) })),
      h("button", { class: "small ghost", onclick: async () => {
        const r = await guard(() => rpc("undo_replace"));
        if (!r) return;
        toast(t("Reemplazo deshecho en {parrafos}.", { parrafos: plural(r.restaurados, t("párrafo"), t("párrafos")) }) + (r.omitidos ? " " + t("{n} ya se habían vuelto a editar y no se tocaron.", { n: fmt(r.omitidos) }) : ""));
        await refreshSummary();
        run();
      } }, t("Deshacer"))));
  };

  async function run() {
    const q = query.value.trim();
    if (!q) return toast(t("Escribe qué quieres buscar."), true);
    state.lastSearch = Object.assign({ buscar: q, reemplazar: repl.value }, options());
    const r = await guard(() => rpc("find_text", q, options()));
    if (!r) return;
    drawResults(r);
  }

  function drawResults(r) {
    results.textContent = "";
    drawUndo(r.deshacer);
    const inSource = where.value === "original";
    if (!r.resultados.length) {
      results.append(h("div", { class: "card empty-state" }, t("No se encontró «{value}» {x}.", { value: query.value.trim(), x: inSource ? t("en el original") : t("en la traducción") })));
      return;
    }
    const checks = [];
    const count = h("strong", {});
    const replaceBtn = h("button", { class: "gold", onclick: async () => {
      const chosen = checks.filter((c) => c.box.checked).map((c) => [c.doc, c.n]);
      if (!chosen.length) return toast(t("Marca al menos un párrafo."), true);
      const newText = repl.value;
      const ok = await modal(h("div", {},
        h("div", { class: "eyebrow" }, t("Reemplazar")),
        h("p", {}, t("¿Cambiar «{value}» por «{newText}» en {x}?", { value: query.value.trim(), newText, x: plural(chosen.length, t("párrafo"), t("párrafos")) })),
        newText ? null : h("p", { class: "warn small" }, t("El texto nuevo está vacío: se borrará lo encontrado.")),
        h("p", { class: "muted small" }, t("El formato se conserva y podrás deshacerlo."))), { ok: t("Reemplazar") });
      if (!ok) return;
      const res = await guard(() => rpc("replace_text", query.value.trim(), newText, options(), chosen));
      if (!res) return;
      toast(t("{reemplazos} en {parrafos}.", { reemplazos: plural(res.reemplazos, t("reemplazo"), t("reemplazos")), parrafos: plural(res.parrafos, t("párrafo"), t("párrafos")) }));
      await refreshSummary();
      run();
    } }, t("Reemplazar en los marcados"));
    const updateCount = () => {
      const n = checks.filter((c) => c.box.checked).length;
      count.textContent = plural(n, t("marcado"), t("marcados"));
      replaceBtn.disabled = !n;
    };
    const groups = new Map();
    r.resultados.forEach((x) => { if (!groups.has(x.doc)) groups.set(x.doc, []); groups.get(x.doc).push(x); });
    const cards = [];
    for (const [doc, xs] of groups) {
      cards.push(h("div", { class: "card qa-group" },
        h("h3", {}, xs[0].titulo),
        xs.map((x) => {
          const box = h("input", { type: "checkbox", checked: true, onchange: updateCount });
          if (!inSource) checks.push({ box, doc, n: x.n });
          const f = x.fragmento;
          return h("div", { class: "qa-row search-row" },
            inSource ? h("span", { class: "muted small" }, `§${x.n}`) : h("label", { class: "row", style: "margin:0;gap:8px" }, box, h("span", { class: "muted small" }, `§${x.n}`)),
            h("div", { style: "min-width:0" },
              h("div", { class: "frag" }, f.antes, h("mark", {}, f.texto), f.despues),
              x.coincidencias > 1 ? h("div", { class: "muted small" }, t("{coincidencias} veces en este párrafo", { coincidencias: fmt(x.coincidencias) })) : null,
              inSource ? h("div", { class: "small", style: "margin-top:4px" }, h("span", { class: "muted" }, t("Traducción: ")), x.traduccion || h("em", { class: "muted" }, t("sin traducir"))) : null),
            h("button", { class: "small ghost", onclick: () => { state.focusSeg = x.n; go("revision", doc); } }, t("Revisar")));
        })));
    }
    put(results,
      h("div", { class: "row", style: "margin:18px 0 4px" },
        h("span", {}, h("strong", {}, plural(r.coincidencias, t("coincidencia"), t("coincidencias"))), " " + t("en {parrafos}", { parrafos: plural(r.parrafos, t("párrafo"), t("párrafos")) }) + (r.truncado ? " " + t("(se muestran los primeros)") : "")),
        h("div", { class: "spacer" }),
        inSource ? null : h("button", { class: "small ghost", onclick: () => { const all = checks.some((c) => !c.box.checked); checks.forEach((c) => { c.box.checked = all; }); updateCount(); } }, t("Marcar o desmarcar todo")),
        inSource ? null : count,
        inSource ? null : replaceBtn),
      cards);
    if (!inSource) updateCount();
  }

  put(v,
    pageHead(t("Herramientas"), t("Buscar y reemplazar"),
      t("Busca una palabra o frase en todo el libro, en la traducción o en el original. Puedes reemplazarla en los párrafos que marques: las cursivas, notas e imágenes se conservan y el último reemplazo se puede deshacer.")),
    h("div", { class: "card stack" },
      h("div", { class: "grid2", style: "margin:0" },
        h("div", { class: "field", style: "margin:0" }, h("label", {}, t("Buscar")), query),
        h("div", { class: "field", style: "margin:0" }, h("label", {}, t("Reemplazar por "), h("span", { class: "hint" }, t("(solo en la traducción)"))), repl)),
      h("div", { class: "row" },
        h("label", { class: "row", style: "margin:0;gap:8px;font-weight:500" }, caseBox, t("Distinguir mayúsculas")),
        h("label", { class: "row", style: "margin:0;gap:8px;font-weight:500" }, wordBox, t("Palabra completa")),
        h("span", { class: "muted small" }, t("Buscar")), where,
        h("div", { class: "spacer" }),
        h("button", { onclick: run }, t("Buscar")))),
    undoBox, results);
  if (query.value.trim()) run();
  else query.focus();
}

/* ---------------------------------------------------------------- exportar */

function renderExport(v) {
  const s = state.summary;
  const result = h("div", {});
  const run = async (bilingual) => {
    result.textContent = t("Generando…");
    const r = await guard(() => rpc("export", bilingual));
    result.textContent = "";
    if (!r) return;
    put(result, h("div", { class: "result" },
      h("p", {}, h("strong", {}, t("Listo: ")), r.ruta),
      r.total_avisos ? h("p", { class: "warn" }, t("{total_avisos} párrafo(s) con avisos de formato; revisa: {slice}", { total_avisos: r.total_avisos, slice: r.avisos.slice(0, 5).join(" · ") })) : null,
      h("button", { class: "ghost", onclick: () => rpc("open_folder", r.ruta) }, t("Abrir carpeta")),
      supportLink(t("¿Te sirvió Jerónimo? "))));
  };
  const qaBox = h("div", {});
  rpc("quality").then((q) => {
    const errors = q.problemas.filter((p) => p.nivel === "error").length;
    if (errors) {
      put(qaBox, h("div", { class: "warn", style: "margin-top:12px" },
        t("El control de calidad encontró {x}.", { x: plural(errors, t("posible error"), t("posibles errores")) }) + " ",
        h("button", { class: "link inline", onclick: () => go("calidad") }, t("Revisarlos"))));
    }
  }).catch(() => {});
  const missing = s.progreso.total - s.progreso.hechos;
  put(v,
    pageHead(t("Paso 5 de 5"), t("Exportar"), t("Genera el EPUB con la traducción. Conserva imágenes, índice y estilos del original; la portada puede ser la original o una nueva con el título traducido.")),
    missing ? h("div", { class: "warn" }, missing === 1 ? t("Aún falta 1 párrafo: en el EPUB quedará en el idioma original.")
      : t("Aún faltan {missing} párrafos: en el EPUB quedarán en el idioma original.", { missing: fmt(missing) })) : null,
    qaBox,
    metadataCard(),
    coverCard(),
    h("div", { class: "card stack" },
      cardHead("libro", t("Generar el EPUB")),
      h("label", { class: "row", style: "gap:8px;font-weight:500;margin:0" },
        h("input", { type: "checkbox", id: "firma", checked: s.firma, onchange: async (e) => {
          const sum = await guard(() => rpc("set_settings", { firma: e.target.checked }));
          if (sum) state.summary = sum; else e.target.checked = !e.target.checked;
        } }),
        h("span", {}, t("Agregar al final una página «Traducido con Jerónimo», con el logo y el enlace del proyecto"),
          h("span", { class: "muted small" }, " " + t("(también en Word y PDF)")))),
      h("div", { class: "row" },
        h("button", { class: "gold", onclick: () => run(false) }, t("Generar EPUB traducido")),
        h("button", { class: "ghost", onclick: () => run(true) }, t("Generar EPUB bilingüe")))),
    result,
    otherFormatsCard());
}

/* ---------------------------------------------------------------- datos del libro (metadatos) */

function metadataCard() {
  const box = h("div", { class: "card stack" }, h("p", { class: "muted" }, t("Cargando los datos del libro…")));
  guard(() => rpc("book_metadata")).then((m) => {
    if (!m) return;
    box.textContent = "";
    const inputs = {};
    const field = (key, label, hint = "", opts = {}) => {
      const input = opts.area ? h("textarea", { style: "min-height:110px" })
        : h("input", { type: "text", placeholder: opts.placeholder || m.original[key] || "" });
      input.value = m.datos[key] || "";
      inputs[key] = input;
      return h("div", { class: "field" + (opts.wide ? " wide" : ""), style: "margin:0" },
        h("label", {}, label, hint ? h("span", { class: "hint" }, " " + hint) : null), input);
    };
    put(box,
      cardHead("libro", t("Datos del libro")),
      h("p", { class: "muted", style: "margin-bottom:0" }, t("Los metadatos del EPUB traducido: lo que muestran el lector y la biblioteca. Parten de los del original y solo se cambian los que edites. También se usan en Word y PDF.")),
      h("div", { class: "meta-grid" },
        field("titulo", t("Título"), "", { wide: true }),
        field("autor", t("Autor"), t("(si son varios, sepáralos con comas)")),
        field("traductor", t("Traducción"), t("(quién tradujo)"), { placeholder: t("Tu nombre") }),
        field("editorial", t("Editorial")),
        field("fecha", t("Fecha de publicación"), t("(2026 o 2026-10-12)")),
        field("serie", t("Serie")),
        field("serie_numero", t("Número en la serie")),
        field("isbn", t("ISBN de esta edición"), t("(opcional)")),
        field("temas", t("Temas"), t("(separados por comas)")),
        field("descripcion", t("Descripción"), t("(sinopsis que se ve en la biblioteca)"), { area: true, wide: true })),
      h("div", { class: "row end" }, h("button", { onclick: async () => {
        const values = {};
        for (const [k, el] of Object.entries(inputs)) values[k] = el.value;
        const r = await guard(() => rpc("set_book_metadata", values));
        if (!r) return;
        toast(t("Datos del libro guardados."));
        state.summary = await rpc("project_summary");
        // Volver a dibujar (la portada toma el título nuevo) sin perder la posición.
        const top = $("#main").scrollTop;
        await render();
        $("#main").scrollTop = top;
      } }, t("Guardar datos"))));
  });
  return box;
}

/* ---------------------------------------------------------------- Word y PDF */

function otherFormatsCard() {
  const busy = state.task && state.task.activa;
  const last = state.lastTask && state.lastTask.clave === "documento" ? state.lastTask : null;
  const r = last && last.resultado;
  const btn = (kind, label) => h("button", { class: "ghost", disabled: busy, onclick: () => startTask(() => rpc("export_document", kind)) }, label);
  return h("div", { class: "card stack" },
    cardHead("pdf", t("Otros formatos")),
    h("p", { class: "muted", style: "margin-bottom:0" }, t("Para correctores, editoriales o para imprimir. Conservan cursivas, negritas y llamadas a notas; las imágenes van solo en el EPUB.")),
    h("div", { class: "row" },
      btn("docx", t("Word (.docx)")),
      btn("docx-bilingue", t("Word bilingüe (tabla)")),
      btn("pdf-a5", t("PDF tamaño libro (A5)")),
      btn("pdf-a4", t("PDF A4"))),
    r ? h("div", { class: "result" },
      h("p", {}, h("strong", {}, t("Listo: ")), r.ruta),
      h("button", { class: "ghost small", onclick: () => rpc("open_folder", r.ruta) }, t("Abrir carpeta"))) : null);
}

/* ---------------------------------------------------------------- portada traducida */

function coverCard() {
  const box = h("div", { class: "card" }, h("p", { class: "muted" }, t("Cargando portada…")));
  guard(() => rpc("cover_settings")).then((loaded) => {
    if (!loaded) return;
    let cfg = loaded;
    box.textContent = "";
    const use = h("input", { type: "checkbox", checked: cfg.usar });
    const style = h("select", { style: "width:auto" },
      h("option", { value: "difuminada", selected: cfg.estilo === "difuminada", disabled: !cfg.tiene_original }, t("Con la portada original difuminada de fondo")),
      h("option", { value: "lisa", selected: cfg.estilo === "lisa" || (!cfg.tiene_original && cfg.estilo !== "propia") }, t("Fondo azul tinta con filetes dorados")),
      h("option", { value: "propia", selected: cfg.estilo === "propia" }, t("Mi propia imagen")));
    const ownBox = h("div", { class: "row" });
    const fileInput = h("input", { type: "file", accept: "image/jpeg,image/png,image/webp", hidden: true, onchange: async (e) => {
      const file = e.target.files[0];
      e.target.value = "";
      if (!file) return;
      if (file.size > 15e6) return toast(t("La imagen es demasiado grande (máximo 15 MB)."), true);
      const dataUrl = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(new Error(t("No se pudo leer el archivo.")));
        reader.readAsDataURL(file);
      }).catch((err) => { toast(err.message, true); return null; });
      if (!dataUrl) return;
      const r = await guard(() => rpc("set_cover_image", dataUrl));
      if (!r) return;
      cfg = r;
      use.checked = true;
      style.value = "propia";
      toast(t("Imagen de portada cargada."));
      drawOwn();
      refresh();
    } });
    const drawOwn = () => {
      ownBox.textContent = "";
      const own = style.value === "propia";
      [title, author].forEach((el) => { el.disabled = own; });
      if (!own) return;
      put(ownBox,
        h("button", { class: "ghost", onclick: () => fileInput.click() }, cfg.tiene_propia ? t("Cambiar mi imagen…") : t("Subir mi imagen…")),
        cfg.tiene_propia ? h("button", { class: "ghost danger-text", onclick: async () => {
          const r = await guard(() => rpc("remove_cover_image"));
          if (!r) return;
          cfg = r;
          style.value = cfg.tiene_original ? "difuminada" : "lisa";
          drawOwn();
          refresh();
        } }, t("Quitar mi imagen")) : null,
        h("span", { class: "muted small" }, t("JPG, PNG o WEBP, vertical (por ejemplo, 1600 × 2400 píxeles).")));
    };
    style.addEventListener("change", () => {
      drawOwn();
      if (style.value === "propia" && !cfg.tiene_propia) fileInput.click();
    });
    const title = h("input", { type: "text", value: cfg.titulo, placeholder: t("Título de la edición traducida") });
    const author = h("input", { type: "text", value: cfg.autor, placeholder: t("Autor") });
    const imgNew = h("img", { class: "cover-img", alt: t("Portada nueva") });
    const imgOld = h("img", { class: "cover-img", alt: t("Portada original") });
    const warn = h("div", {});
    const values = () => ({ usar: use.checked, estilo: style.value === "propia" && !cfg.tiene_propia ? "difuminada" : style.value,
      titulo: title.value, autor: author.value });
    let timer = null;
    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(async () => {
        await guard(() => rpc("set_cover", values()));
        const pv = await guard(() => rpc("cover_preview", values()));
        if (!pv) return;
        imgNew.src = pv.nueva;
        if (pv.original) imgOld.src = pv.original;
        warn.textContent = "";
        if (pv.faltan.length) {
          put(warn, h("div", { class: "warn small" }, t("La tipografía de la portada no tiene estos caracteres: {faltan}. Se mantendrá la portada original.", { faltan: pv.faltan.join(" ") })));
        }
        newFig.classList.toggle("off", !use.checked);
      }, 350);
    };
    [use, style].forEach((el) => el.addEventListener("change", refresh));
    drawOwn();
    [title, author].forEach((el) => el.addEventListener("input", refresh));
    const newFig = h("figure", { class: "cover-fig" }, imgNew, h("figcaption", {}, t("Nueva")));
    put(box,
      cardHead("libro", t("Portada")),
      h("div", { class: "cover-layout" },
        h("div", { class: "stack", style: "flex:1;min-width:280px" },
          h("label", { class: "row", style: "gap:8px;font-weight:600;margin:0" }, use, t("Usar una portada nueva con el título traducido")),
          h("p", { class: "muted small", style: "margin-bottom:0" }, cfg.tiene_original
            ? t("Se reemplaza la imagen de portada del EPUB (en el lector y en la biblioteca). La edición bilingüe conserva siempre la original.")
            : t("El libro no tiene portada: se añadirá esta.")),
          h("div", { class: "field", style: "margin-bottom:0" }, h("label", {}, t("Título en la portada")), title),
          h("div", { class: "field", style: "margin-bottom:0" }, h("label", {}, t("Autor en la portada")), author),
          h("div", { class: "field", style: "margin-bottom:0" }, h("label", {}, t("Estilo")), style),
          ownBox, fileInput,
          warn),
        h("div", { class: "cover-previews" },
          cfg.tiene_original ? h("figure", { class: "cover-fig" }, imgOld, h("figcaption", {}, t("Original"))) : null,
          newFig)));
    refresh();
  });
  return box;
}

/* ---------------------------------------------------------------- arranque */

(async function start() {
  try {
    await loadLanguage().catch(() => translateStatic());
    state.info = await rpc("app_info");
    if (state.info.proyecto_abierto) await refreshSummary();
  } catch (e) {
    view().textContent = t("No se pudo iniciar: {error}", { error: e.message });
    return;
  }
  const [v, arg] = location.hash.slice(1).split("/");
  if (state.summary && v) {
    state.view = v;
    state.chapter = arg !== undefined ? Number(arg) : null;
  }
  await render();
  pollTask();
  await startupNotices();
  checkUpdate();
})();

/* Al abrir: aviso de que se actualizó y, la primera vez, accesos directos (con permiso). */
async function startupNotices() {
  const n = await rpc("startup_notices").catch(() => null);
  if (!n) return;
  if (n.actualizado_a) toast(t("Jerónimo se actualizó a la versión {version}.", { version: n.actualizado_a }));
  if (!n.ofrecer_accesos) return;
  const ok = await modal(h("div", {},
    h("div", { class: "eyebrow" }, t("Bienvenida")),
    h("h3", {}, t("¿Quieres tener Jerónimo a mano?")),
    h("p", {}, t("Crea un acceso directo en el escritorio y en el menú Inicio para abrirlo sin buscar la carpeta.")),
    h("p", { class: "muted small" }, t("Si después mueves la carpeta de Jerónimo, los accesos directos dejan de funcionar."))),
  { ok: t("Crear accesos directos"), cancel: t("Ahora no") });
  const made = await guard(() => rpc("create_shortcuts", ok));
  if (ok && made && made.length) toast(t("Listo: Jerónimo está en el escritorio y en el menú Inicio."));
}
