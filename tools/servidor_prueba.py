"""Jerónimo con una IA simulada y libros inventados, para probar la interfaz.

Uso:  python tools/servidor_prueba.py CARPETA_DE_TRABAJO [PUERTO] [IDIOMA]

Crea en CARPETA_DE_TRABAJO un libro de prueba (book.epub) y un par de
referencia (ref_en.epub y ref_es.epub), abre la app en modo navegador con
una IA falsa (no gasta nada) e imprime la dirección (con su token). IDIOMA
(es, en o pt) fija el idioma de la interfaz. Nunca uses libros reales aquí."""

from __future__ import annotations

import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def fake_voices(work: Path) -> None:
    """Voces naturales simuladas: se «descargan» en un segundo y cada frase es un pitido corto."""
    import array
    import math
    import time

    from traductor import voices
    from traductor.app import api

    mark = work / "voces-descargadas"

    def install(lang, *, progress=None, should_stop=None):
        for k in range(1, 5):
            time.sleep(0.2)
            progress(k / 4, k * 75, 300)
        mark.write_text("sí", encoding="utf-8")

    def say(text, voice, lang):
        tone = 200 + 40 * sum(map(ord, voice)) % 400
        n = voices.RATE // 4
        return array.array("h", [int(6000 * math.sin(2 * math.pi * tone * i / voices.RATE)) for i in range(n)]).tobytes()

    voices.supported = lambda: True
    voices.install = install
    voices.remove = lambda: mark.unlink(missing_ok=True)
    voices._missing = lambda lang: [] if mark.exists() else voices.PACKS[lang][1]
    voices.engine.say = say
    api.default_projects_dir = lambda: work / "biblioteca"


def main() -> int:
    work = Path(sys.argv[1]).resolve()
    port = int(sys.argv[2]) if len(sys.argv) > 2 else 8765
    lang = sys.argv[3] if len(sys.argv) > 3 else "es"
    sys.path[:0] = [str(ROOT / "tests"), str(ROOT / "src")]
    os.environ["APPDATA"] = str(work / "appdata")  # ajustes de prueba, aparte de los reales
    from helpers import make_epub
    from test_pipeline import BODY, REF_SRC, REF_TGT, FakeAI

    from traductor import i18n, updates
    from traductor.app.api import Api
    from traductor.app.server import serve

    # Sin consultar GitHub: permite 60 consultas por hora a cada conexión y las pruebas las agotaban.
    updates.latest_release = lambda *a, **k: None

    work.mkdir(parents=True, exist_ok=True)
    chapters = [("The Harbor", BODY),
                ("Second", "<p>Mirela slept <i>deeply</i> that night.</p><p>The wind kept blowing from the north.</p>"),
                ("Credits", "<p>Published by Nobody Press.</p>")]
    make_epub(work / "book.epub", chapters)
    make_epub(work / "ref_en.epub", REF_SRC, title="Nets")
    make_epub(work / "ref_es.epub", REF_TGT, lang="es", title="Redes")
    make_epub(work / "cuento.epub", [("Uno", "<h1>Uno</h1><p>—Pasa —dijo Ana.</p><p>Tomás cerró la puerta.</p>")],
              lang="es", title="Un cuento")
    fake_voices(work)
    i18n.set_language(lang)
    api = Api(mode="navegador", provider_factory=lambda cfg: FakeAI())
    server, url = serve(api, port=port, open_browser=False)
    print(url, flush=True)
    server.serve_forever()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
