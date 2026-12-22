# Jerónimo — guía para Claude Code

Jerónimo es una app de escritorio para Windows, libre y gratuita, que traduce libros EPUB con IA
imitando la voz del traductor oficial del autor: aprende de otros libros del mismo autor junto con
su traducción oficial (pares de referencia). Repositorio público: https://github.com/Willyssj3/Jeronimo
(se llamaba «TraductordeLibros» y era privado hasta el 12/10/2026; GitHub redirige el nombre viejo).

## Cómo trabajamos (léelo primero)

- **Escribe siempre en español** al usuario: respuestas, preguntas, descripciones de comandos,
  nombres de tareas y mensajes de commit. El usuario no programa: explica qué hiciste y para qué
  sirve, con palabras simples y sin jerga.
- Cuando haya que decidir algo que es suyo (funciones, diseño, publicar), pregúntale con opciones
  para elegir (herramienta AskUserQuestion), con la recomendada primero y marcada «(Recomendado)».
  Lo técnico resuélvelo tú.
- Trabaja en la rama `claude/book-translation-spanish-vr753r` (la única del repo). Haz commits
  descriptivos en español (título corto + viñetas) y súbelos con `git push -u origin <rama>`.
- No abras pull requests ni publiques versiones sin que el usuario lo pida explícitamente.
- Antes de decir que algo está listo: `pytest -q` sin fallos y, si tocaste la interfaz, pruébala
  (ver «Probar la interfaz») y muéstrale capturas.
- Después de cada push, comprueba que las pruebas de GitHub pasen (`gh run list --branch <rama>`).
  GitHub instala las versiones más nuevas de los componentes, así que puede fallar algo que aquí
  anda; y si fallan, no se puede publicar.
- Lleva el avance en el tablero de Trello del proyecto (el usuario te pasa el link), con las listas
  «Pendiente», «En curso», «Hecho» e «Ideas»: una tarjeta por tarea (descripción simple y lista de
  pasos), movida a «En curso» al empezar y a «Hecho» al terminar. Las tareas nuevas que surjan,
  como tarjeta nueva.

## Reglas que no se rompen

- **Nunca subas libros** (EPUB, PDF, MOBI…), ni proyectos de traducción, ni textos con derechos de
  autor: el repositorio es público. `.gitignore` ya los excluye. Las pruebas usan libros inventados
  (`tests/helpers.py`, `tests/pdfbook.py`).
- No copies en el chat, el código ni las pruebas fragmentos de libros reales del usuario.
- Las claves de API nunca van al repo ni a los proyectos (se guardan en el almacén de Windows).
- Todo texto visible nuevo va marcado para traducir (ver «Idiomas de la interfaz»).

## Puesta en marcha en Windows

```
git clone -b claude/book-translation-spanish-vr753r https://github.com/Willyssj3/Jeronimo.git
cd Jeronimo
py -3.12 -m venv .venv
.venv\Scripts\activate
pip install -e .[dev,escritorio]   # «escritorio»: ventana propia y claves en el almacén de Windows
pytest -q
jeronimo              # abre la app (ventana); «jeronimo --navegador» la abre en el navegador
```

Requisitos: Python 3.11 o más nuevo (mejor 3.12), Git. Opcionales: Node.js + Playwright para las
pruebas de pantalla; Tesseract para la prueba de OCR (sin él, esa prueba se salta); Calibre para
convertir MOBI/AZW3.

## Probar la interfaz

- `python tools/servidor_prueba.py CARPETA [PUERTO] [es|en|pt]`: abre la app en modo navegador con
  una **IA simulada** (no gasta nada) y libros inventados (`book.epub`, `ref_en.epub`,
  `ref_es.epub` dentro de CARPETA). Imprime la dirección con su token.
- `python tools/ui/correr.py ui_test.mjs [PUERTO] [es|en|pt]`: corre una prueba de pantalla de
  `tools/ui/` (Playwright) contra ese servidor; las capturas quedan en `pruebas-ui/` (ignorada por
  Git). Requiere `npm install -g playwright` y `npx playwright install chromium`. También falla si
  la app registró un error imprevisto (`registro.txt`), aunque la pantalla haya seguido.
- `python tools/ui/correr_todas.py [CUÁNTAS_A_LA_VEZ]`: corre todas, varias a la vez, y resume. Las
  que fallan se repiten solas al final; una «dudosa» (falló con carga y sola anduvo) se investiga,
  no se descarta: así aparecieron dos errores reales de la app.
- Pruebas incluidas: flujo completo (`ui_test`), revisión, calidad, buscar y reemplazar, borrar
  traducción, perfiles, paquete para Proyectos, lectura, modo manual con plan, formatos de entrada
  (todas en español, buscan los botones por su texto). `ui_qa_fix_test` (corregir los avisos con
  un clic, deshacer, unificar nombres, propuestas de la IA conectada y en modo manual),
  `ui_proyectos_test` (renombrar proyectos, quitar de recientes y deshacer),
  `ui_audiolibro_test` (descargar y elegir voces, personajes, lector, MP3 y escuchar un libro sin
  traducirlo; las voces y la descarga son simuladas: `fake_voices` en `servidor_prueba.py`),
  `ui_primeros_pasos_test` (la tarjeta «Primeros pasos» de un proyecto nuevo, en modo manual y con
  IA conectada) y `ui_revision_final_test` (revisión final del libro: propuestas, dudas,
  observaciones, empezar de nuevo y modo manual) sirven en los tres idiomas:
  `correr.py ui_qa_fix_test.mjs 8771 en`, `correr.py ui_proyectos_test.mjs 8772 pt`,
  `correr.py ui_primeros_pasos_test.mjs 8773 pt`, `correr.py ui_revision_final_test.mjs 8774 en`.
- `python tools/prueba_actualizacion.py CARPETA_DIST`: prueba de punta a punta de la actualización
  automática con la app empaquetada (`pyinstaller` desde `packaging/`): un GitHub falso local
  sirve una «versión 9.9.9», la app vieja la descarga, se cierra, el ayudante cambia la carpeta y
  la app se vuelve a abrir sola (abre una ventana de Jerónimo unos segundos). Córrela antes de
  publicar si tocaste `updates.py`, `main.py` o el empaquetado.
- `ui_idiomas_test.mjs` recorre las 38 pantallas en el idioma pedido (`correr.py
  ui_idiomas_test.mjs 8765 en`), busca los botones por su texto traducido y avisa de textos de la
  interfaz que sigan en español (lista en `pruebas-ui/ui_idiomas_test-en/textos-a-revisar.txt`).
  Córrela en `en` y `pt` cada vez que agregues textos o pantallas.
- `python tools/capturas_readme.py`: rehace las capturas del README (`docs/capturas/`) con un
  cuento inventado («The Salt Keeper», traducción escrita a mano) y rutas de ejemplo
  (`C:\Users\Lector`). Úsalo cuando cambie el aspecto de la app; revisa las imágenes antes de
  subirlas.

## Arquitectura

- `src/traductor/` (paquete Python):
  - `epub.py` lee y escribe EPUB (2 y 3), portada y metadatos. `inline.py`: el texto de cada párrafo
    se guarda «marcado» (`<g1>…</g1>` formato, `<x1/>` elementos fijos como notas o imágenes) para
    que la IA conserve cursivas, enlaces y notas; `repair()` arregla marcas perdidas.
  - `project.py`: la carpeta de un proyecto (`proyecto.json`, `capitulos/NNN.json`, `referencias/`,
    `conocimiento/` con guía de estilo, glosario y análisis, `portada/`, `salida/`). Exporta el EPUB.
    Los JSON se leen y se guardan siempre con `read_json`/`write_json`, que esperan si el archivo
    está ocupado: la pantalla lee mientras las tareas guardan, y en Windows reemplazar un archivo
    abierto da «Acceso denegado» (hasta la 0.3.2 eso podía cortar una traducción).
  - `align.py` + `retrieval.py`: emparejan las referencias párrafo a párrafo y eligen ejemplos.
  - `prompts.py` (instrucciones a la IA, en inglés; las notas para el usuario salen en el idioma de
    la interfaz), `translate.py` (traducción por bloques, modo manual, chats/modelos/planes),
    `knowledge.py` (guía de estilo, glosario oficial, análisis del libro, términos), `review.py`
    (segunda pasada con IA), `qa.py` (control de calidad sin IA; también junta las dudas que la IA
    dejó al traducir, tipo `dudas`, y las propuestas de la revisión final, tipo `final`), `qa_fix.py`
    (corregir sus avisos: lo mecánico al instante sobre el texto plano sin tocar las marcas, con una
    pila de «deshacer» en `conocimiento/correcciones_calidad.json`; lo demás, una propuesta de la IA
    que queda como `sugerencia` del párrafo con `origen: "calidad"`), `final_review.py` (revisión
    final del libro completo: la IA lee el libro en orden, por partes grandes, con original,
    traducción, resumen de cada capítulo, glosario y dudas, y pasa de una parte a la siguiente una
    «hoja de continuidad» (personajes, tú/usted, nombres, datos); propone `sugerencia` con
    `origen: "final"`, responde dudas en `qa_opinion` y deja observaciones; cada párrafo leído queda
    con `revisado_final` y la hoja, las observaciones y la parte copiada en modo manual, en
    `conocimiento/revision_final.json`), `search.py` (buscar y reemplazar),
    `profiles.py` (perfiles de autor), `cover.py` (portada traducida), `export_docs.py` (Word y PDF),
    `convert.py` + `pdf2epub.py` + `ocr.py` (convertir PDF, Word, TXT, FB2, MOBI a EPUB, con OCR),
    `voices.py` (voces naturales: Pocket TTS, de Kyutai, solo español por ahora; se descarga con permiso
    desde GitHub y Hugging Face a `%LOCALAPPDATA%\TraductorDeLibros\voces`, con tamaño y SHA-256
    fijados en `PACKS`, y corre como servidor local que se apaga solo a los 5 minutos y se cierra con
    la app; repite la frase si el audio es demasiado corto para su texto; para sumar un idioma: sus
    archivos en `PACKS` y sus voces en `VOICES`), `audiobook.py` (separa narración y diálogo por la
    puntuación, quién habla con IA o en modo manual, una voz por personaje y un MP3 por capítulo en
    `salida/<libro> - audiolibro`, que se retoma por párrafo y solo rehace lo que cambió; las voces y
    los personajes quedan en `conocimiento/voces.json` y `voces_quien.json`),
    `updates.py` (versión nueva: aviso, descarga del ZIP, reemplazo de la carpeta con un ayudante
    de PowerShell y vuelta atrás), `components.py` (lo que puede faltar: WebView2, Calibre con
    winget, páginas de Configuración de Windows, accesos directos), `support.py` (enlaces de
    «Apoyar el proyecto»: si están vacíos no se muestra nada; solo se abren páginas de cada
    servicio), `feedback.py` (sugerencias y errores: arma el formulario de Google ya completado;
    los datos técnicos son optativos y salen sin rutas ni nombres de usuario; `FORM_URL` y
    `ENTRIES` salen del «vínculo previamente completado» del formulario), `i18n.py` + `locales/`
    (idiomas de la interfaz),
    `providers/` (Anthropic, OpenAI y compatibles, Gemini, Ollama…), `cli.py` (línea de comandos,
    solo en español).
  - `app/`: `main.py` arranca la ventana (pywebview) o el navegador; `server.py` es el servidor
    local del modo navegador (con token); `api.py` es la API que llama la interfaz (todo método
    público de `Api` se llama desde JS con `rpc("nombre", …args)` y devuelve `{ok, resultado|error}`);
    las tareas largas van en segundo plano con `TaskRunner` (una a la vez; la interfaz consulta
    `task_status`; cada tarea tiene `nombre` visible y `clave` fija).
  - `app/ui/`: `index.html`, `app.js` (sin frameworks; helper `h()` para crear elementos, vistas
    `render*`), `app.css` (estética del logo: azul tinta y dorado, tipografía EB Garamond), `fonts/`.
- Ajustes del usuario: `%APPDATA%\TraductorDeLibros\ajustes.json` (recientes, idioma, aviso de
  versión). Errores imprevistos: `registro.txt` en esa misma carpeta. Se cambian siempre con
  `Api._update_settings()` (lee, cambia y guarda bajo un cerrojo): la interfaz hace llamadas a la
  vez, y antes la consulta de versión nueva guardaba una copia vieja y borraba recientes.
- El proyecto tiene `nombre` (el que se ve y se puede cambiar; da nombre a los archivos exportados)
  y `titulo` (el título original del libro, que va en las instrucciones a la IA y no cambia).
- Un proyecto con `solo_escuchar: true` se abrió desde «Escuchar un libro»: se lee el original y la
  interfaz muestra solo «Audiolibro», el lector e «Inteligencia artificial» (`LISTEN_VIEWS`).
- «Primeros pasos» (`firstStepsCard` en `app.js`): tarjeta del resumen mientras el libro no está
  preparado (elegir la IA, referencias y preparar con IA; en modo manual muestra ahí mismo los
  pasos para copiar y pegar en el chat). Se va sola al terminar; «Ocultar» guarda
  `guia_inicial: false` en `proyecto.json`.
- `packaging/`: PyInstaller (`Jeronimo.spec`, carpeta con `Jeronimo.exe` y `_internal`),
  `LEEME.txt` (va dentro de la carpeta), prueba del OCR de Windows. `.github/workflows/build.yml`:
  pruebas en Linux, compilación en Windows y publicación. **Se distribuye solo como carpeta
  portable** (decisión del usuario, 12/10/2026): `Jeronimo-Windows.zip`, siempre con ese nombre,
  así `https://github.com/Willyssj3/Jeronimo/releases/latest/download/Jeronimo-Windows.zip`
  baja siempre la última versión y la app la reconoce para actualizarse sola. No hay instalador.
- Actualización automática: al abrir, si hay versión nueva, la app pregunta; con «Actualizar
  ahora» descarga el ZIP (solo de las descargas del proyecto; tamaño y SHA-256), lo descomprime en
  `<carpeta>.nuevo`, se cierra y el ayudante pone la carpeta nueva en lugar de la vieja (que queda
  como `<carpeta>.anterior` hasta que la nueva arranca) y la vuelve a abrir. Solo se reemplaza una
  carpeta que tenga únicamente los archivos de la app (`updates.APP_FILES`); si no, abre la página.
  La primera vez ofrece accesos directos (escritorio y menú Inicio).
- `docs/PLAN.md` (plan y decisiones), `docs/versiones/vX.Y.Z.md` (notas de cada versión).

## Idiomas de la interfaz (español, inglés, portugués)

- El español es el original y la **clave** de las traducciones: en `app.js` se escribe
  `t("Texto en español")` o `t("Hay {n} capítulos", { n })`; en Python `tr("…", n=…)`. Para textos
  en constantes que se leen al cargar, marca con `N_("…")` y traduce al mostrarlos (`t(x)`/`tr(x)`).
  En `index.html`, los textos fijos llevan `data-t` (y `data-t-title` para el `title`).
- Las traducciones están en `src/traductor/locales/en.json` y `pt.json` (las usan Python y la
  interfaz). `python tools/i18n_claves.py` dice qué falta o sobra; `python tools/i18n_claves.py
  faltan en` lista lo que falta en JSON. `tests/test_i18n.py` falla si falta alguna traducción o si
  no coinciden los `{marcadores}`. Inglés de EE. UU. y portugués de Brasil (con «você»); en ambos
  las comillas son “ ” en lugar de « ».
- Los números con unidad o plural van con `plural(n, t("párrafo"), t("párrafos"))` dentro del
  texto (`t("Traducción borrada: {parrafos}.", { parrafos: … })`), no «{n} párrafos», para que
  no salga «1 párrafos».
- El idioma se elige en la barra superior y se guarda en los ajustes; la primera vez se usa el del
  sistema. Las notas que escribe la IA (dudas, motivos de la revisión, guía, resúmenes) salen en el
  idioma elegido en ese momento.

## Publicar una versión (solo si el usuario lo pide)

0. Poner el entorno al día con lo mismo que va a empaquetar GitHub (`pip install -U
   --upgrade-strategy eager -e .[dev,escritorio] pyinstaller`) y correr ahí todas las pruebas.
   `anthropic` y `openai` tienen tope de versión mayor en `pyproject.toml`: subirlo solo después
   de probarlo (la 2.0 de `anthropic` cambió cómo se manda la clave y la versión de la API).
1. Subir `__version__` en `src/traductor/__init__.py` (por ejemplo `0.3.0`).
2. Escribir las notas en `docs/versiones/v0.3.0.md` (en español, para el usuario final) y
   actualizar el README si hace falta.
3. Commit y push; esperar que las pruebas pasen (`gh run list --branch <rama>`).
4. Ejecutar el flujo «Pruebas y versión portable de Windows» a mano con el campo `publicar` =
   `v0.3.0` (`gh workflow run build.yml --ref claude/book-translation-spanish-vr753r -f
   publicar=v0.3.0`, o en GitHub: Actions → el flujo → «Run workflow»). Crea la etiqueta y la
   versión con `Jeronimo-Windows.zip`. La app avisa sola a quienes tienen una versión anterior.
5. Comprobar que el enlace fijo de descarga baja el ZIP nuevo y que el aviso llega (la API pública
   `https://api.github.com/repos/Willyssj3/Jeronimo/releases/latest` responde sin usuario).

## Estado y pendientes

Versión publicada: **0.4.1** (22/12/2026: audiolibros con voces naturales; la 0.4.0
publicada se actualizó sola a la 0.4.1). La 0.4.0 (22/12/2026) trajo «Primeros pasos», revisión final del libro completo,
dudas de la traducción juntas, GitHub Sponsors y el arreglo de «Acceso denegado». La 0.3.2 trajo renombrar proyectos y quitarlos de
recientes, sugerencias y errores con el formulario del usuario y «Apoyar el proyecto» con Cafecito
y PayPal. La 0.3.0 fue la primera portable, con actualización automática, interfaz en inglés y portugués y la página final «Traducido con Jerónimo» al exportar;
la 0.3.1 suma la corrección de los avisos de calidad con un clic (`qa_fix.py`): lo mecánico (signos
¿ ¡, espacios, guion → raya) al instante y con deshacer, los nombres con dos grafías se unifican
eligiendo cuál queda, y lo demás lo propone la IA para aceptar o descartar (en modo manual, se
copia al chat). La actualización de la 0.3.0 a la 0.3.1 se probó de verdad (la 0.3.0 descargada de
GitHub encontró la 0.3.1, se actualizó y se volvió a abrir sola). El README es la presentación
para compartir (botón de descarga directa `docs/boton-descargar.svg`, capturas de `docs/capturas/`
hechas con `tools/capturas_readme.py`, preguntas frecuentes); el usuario eligió solo el README, sin
página web aparte.

Pendiente, en este orden (lo fijó el usuario el 19/10/2026; una tarjeta de Trello por cada parte):
1. ✅ **Versión 0.3.2** (publicada el 20/10/2026, con notas en `docs/versiones/v0.3.2.md` y
   capturas del README rehechas): (a) renombrar proyectos ya creados
   (cambia el nombre que se ve, no la carpeta) y quitarlos de recientes (no borra nada del disco,
   con «Deshacer»); (b) sugerencias y reporte de errores con el **formulario de Google sin cuenta**
   del usuario (https://forms.gle/pAQmha3pgsHxeNfU7; las respuestas van a su planilla privada,
   probado): `feedback.py` abre el formulario ya completado con el tipo («Idea o sugerencia» o
   «Error», exactas), el texto y, si se elige, datos técnicos sin rutas ni nombres de usuario y con
   vista previa; nunca texto de libros. Los números `entry` salen de `FB_PUBLIC_LOAD_DATA_` en la
   página del formulario; si el usuario cambia las preguntas, hay que volver a leerlos; (c) «Apoyar
   el proyecto», discreto, con **Cafecito** (https://cafecito.app/willyssj3) y **PayPal**
   (https://paypal.me/Willyssj3) en la app (`support.py`: pie del inicio y después de exportar), el
   README y `.github/FUNDING.yml`; nunca ventanas que interrumpan ni donaciones dentro de los
   libros exportados. Para que se vea el botón «Sponsor» del repositorio, el usuario tiene que
   tildar «Sponsorships» en Settings → General → Features.
   - **GitHub Sponsors** (https://github.com/sponsors/Willyssj3): aprobado y sumado el 01/11/2026
     en `support.LINKS`, `FUNDING.yml` (`github: [Willyssj3]`) y el README; en la app, desde la 0.4.0.
2. **Versión 0.4.0** (en dos entregas, decisión del usuario del 01/11/2026): la 0.4.0, publicada el
   22/12/2026 (notas en `docs/versiones/v0.4.0.md`), trae (a) ✅
   «Primeros pasos» al crear el proyecto (elegir la IA, referencias y preparar la guía de estilo,
   el glosario y el análisis, también con el chat de IA que use) y (b) ✅ revisión final
   del libro completo en «Control de calidad» (falta probarla con un libro real): lista de dudas de la traducción sin IA y revisión con IA que lee
   original y traducción (lo eligió el usuario) para encontrar incongruencias entre capítulos.
   La **0.4.1**, publicada el 22/12/2026 (notas en
   `docs/versiones/v0.4.1.md`; el usuario eligió Pocket TTS y las voces, y por ahora solo español),
   trae (c) ✅ audiolibros con voces naturales que
   funcionan en la PC sin placa de video, otra voz para los diálogos o una por personaje, MP3 por
   capítulo y escuchar cualquier EPUB sin traducirlo. Falta probar
   con una IA real y un libro real la búsqueda de quién habla. En Ideas de Trello queda una opción de «calidad alta» para placas de video
   (VoxCPM2 o Audio8): suenan bien, pero son bastante más lentas.
3. **Versión 0.5.0**: (a) **IA gratis en la PC**: un modelo abierto ya entrenado (no se entrena uno
   desde cero), que se descarga con un clic y permiso, corre dentro de la app sin instalar nada
   aparte y se elige según la memoria y la placa de video (la PC del usuario tiene desde diciembre
   de 2026 una RTX 3060 de 12 GB y 16 GB de memoria; la app tiene que andar también con menos);
   sirve para traducir, revisar y corregir, con la guía, el glosario y los ejemplos de siempre;
   (b) **diccionario del perfil** (palabras que no se marcan, traducciones aprendidas de las
   correcciones, viaja con el perfil de autor) y **filtro de falsos positivos** del control de
   calidad con IA, aprendiendo también de lo que el usuario ignora.
4. **Versión 0.6.0**: digitalizar libros en papel con fotos o escaneos: enderezar y recortar
   páginas, separar texto e ilustraciones, unir palabras cortadas, capítulos y notas, OCR de
   Windows o IA que lee imágenes. Segunda parte: fotos desde el celular con un código QR.
5. **Versiones 0.7.0 y 0.8.0**: mangas y cómics. Parte 1: abrir CBZ/CBR/PDF/EPUB, detectar globos,
   leer y traducir, escribir la traducción en globos lisos con fuentes libres de estilo cómic, y
   exportar CBZ y EPUB de página fija (reusa lo de la 0.6.0). Parte 2: texto sobre el dibujo y
   onomatopeyas, manga japonés (vertical, de derecha a izquierda) y ajustes por e-reader, Kindle
   incluido. Elegir piezas con licencias compatibles con MIT (varias herramientas conocidas de
   este tema son GPL).
6. **Programa firmado** (sin el aviso de Windows SmartScreen): en pausa hasta que el usuario lo
   pida. Plan: el usuario solicita el certificado gratuito para proyectos de código abierto de
   SignPath Foundation (verificar los requisitos actuales en signpath.org); después se agrega un
   paso de firma al flujo de GitHub con los secretos que den. Explicarle los pasos de forma simple.
7. **Proponer mejoras** con opciones para elegir. Ideas ya anotadas: los títulos que agrega el
   conversor de PDF a EPUB («Notas», «Índice», «Portada») salen en español aunque el libro esté en
   otro idioma; las reglas de rayas de diálogo y signos de apertura del control de calidad son
   solo para español, pero el libro se puede traducir a otros idiomas (`LANG_NAMES` en `prompts.py`).
