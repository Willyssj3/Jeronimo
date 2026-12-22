"""Voces naturales y audiolibro: reparto de voces, quién habla, MP3 que se retoman y descarga segura."""

import hashlib
import io
import urllib.error
import zipfile

import pytest
from helpers import make_epub
from test_pipeline import FakeAI, project  # noqa: F401  (fixture)
from test_qa_fix import translate

from traductor import audiobook, voices
from traductor.app.api import Api
from traductor.project import Project


def pieces(text):
    return [(p.kind[0], p.text) for p in audiobook.split_paragraph(text)]


@pytest.mark.parametrize("text, expected", [
    ("—Hola.", [("d", "Hola.")]),
    ("—Muchas veces —dijo él—. Pero el miedo se queda.", [("d", "Muchas veces"), ("n", "dijo él."), ("d", "Pero el miedo se queda.")]),
    ("—¿Llegarán hoy? —preguntó ella.", [("d", "¿Llegarán hoy?"), ("n", "preguntó ella.")]),
    ("—Entra —dijo Tobias—, que hay viento.", [("d", "Entra"), ("n", "dijo Tobias,"), ("d", "que hay viento.")]),
    ("El barco —el último— zarpó.", [("n", "El barco —el último— zarpó.")]),
    ("Leyó «El viento» y se durmió.", [("n", "Leyó «El viento» y se durmió.")]),
    ("Entonces dijo: «No voy», y se fue.", [("n", "Entonces dijo:"), ("d", "No voy,"), ("n", "y se fue.")]),
    ("“Come in,” she said. “Sit down.”", [("d", "Come in,"), ("n", "she said."), ("d", "Sit down.")]),
    ("»Y así fue.", [("d", "Y así fue.")]),
    ("* * *", []),
])
def test_split_paragraph(text, expected):
    assert pieces(text) == expected


def test_chunks_keep_every_word_and_stay_short():
    text = "Uno dos. ¿Tres? " + "palabra, " * 60 + "fin. " + "x" * 500
    parts = voices.chunks(text)
    assert max(map(len, parts)) <= voices.MAX_CHARS
    assert "".join("".join(parts).split()) == "".join(text.split())


@pytest.fixture
def book(project):  # noqa: F811
    translate(project, {
        0: {0: "El puerto", 1: "Mirela caminó hasta Puertoarado, como cada <g1>santo</g1> día.",
            2: "—Los barcos llegan tarde —dijo el farero<x1/>.", 3: "Asintió y miró el agua gris."},
        1: {0: "Mirela durmió."}})
    return project


def lines(project, doc=0):
    return [[(p["voz"], p["texto"]) for p in par["partes"]] for par in audiobook.script(project, project.load_chapter(doc))]


def test_script_by_mode(book):
    assert lines(book)[2] == [("paul", "Los barcos llegan tarde, dijo el farero.")]  # sin la llamada a la nota
    audiobook.save_settings(book, {"modo": "dialogos", "dialogos": "lola", "narrador": "mary"})
    assert lines(book)[2] == [("lola", "Los barcos llegan tarde"), ("mary", "dijo el farero.")]
    assert lines(book)[0] == [("mary", "El puerto")]
    audiobook.save_settings(book, {"narrador": "inventada", "modo": "otro"})  # lo que no existe se ignora
    assert audiobook.settings(book)["narrador"] == "mary"


def test_speakers_with_ai_then_one_voice_each(book):
    result = audiobook.SpeakerFinder(book, FakeAI()).run()
    assert result == {"parrafos": 1, "personajes": 1, "completa": True}
    farero = audiobook.settings(book)["personajes"][0]
    assert farero["genero"] == "m" and farero["voz"] not in ("", "paul")
    audiobook.save_settings(book, {"modo": "personajes"})
    assert lines(book)[2][0] == (farero["voz"], "Los barcos llegan tarde")
    # Si el párrafo cambia, ya no se sabe quién lo dice: vuelve a la voz de los diálogos.
    data = book.load_chapter(0)
    data["segmentos"][2]["tgt"] = "—Otra cosa<x1/>."
    book.save_chapter(data)
    assert lines(book)[2][0][0] == audiobook.settings(book)["dialogos"]
    assert audiobook.status(book)["sin_asignar"] == 1


def test_speakers_manual_and_by_hand(book):
    finder = audiobook.SpeakerFinder(book)
    prompt = finder.manual_prompt()
    assert prompt["parrafos"] == 1 and '<p id="2" speech="yes">' in prompt["texto"]
    with pytest.raises(ValueError):
        finder.manual_import("No sé quién habla.")
    with pytest.raises(ValueError):
        finder.manual_import('<who id="100000">Nadie</who>')  # no es un párrafo pedido
    finder.manual_import('```\n<who id="2">Tom &amp; Co</who>\n```')
    assert finder.manual_prompt() is None
    audiobook.set_speaker(book, 0, 2, "Mirela")
    assert audiobook.lines_by_character(book) == {"Mirela": 1}
    assert [p["nombre"] for p in audiobook.settings(book)["personajes"]] == ["Tom & Co", "Mirela"]


def beep(text, voice, lang):
    return (b"\x00\x10\x00\xf0" * 1200) + bytes(400)


def test_export_stops_resumes_and_redoes_only_what_changed(book):
    said = []

    def say(text, voice, lang):
        said.append(text)
        return beep(text, voice, lang)

    assert audiobook.export(book, say=say, should_stop=lambda: len(said) >= 2)["completo"] is False
    assert [c["estado"] for c in audiobook.status(book)["capitulos"]] == ["a medias", "pendiente"]
    result = audiobook.export(book, say=say)
    assert result["completo"] and len(said) == len(set(said)) == 5  # nada se generó dos veces
    folder = audiobook.output_folder(book)
    files = sorted(f.name for f in folder.glob("*"))
    assert len(files) == 3 and files[0].startswith("01 - ") and "estado.json" in files
    data = (folder / files[0]).read_bytes()
    assert data[:3] == b"ID3" and "El puerto".encode("utf-16-le") not in data[:10]
    with pytest.raises(ValueError):
        audiobook.export(book, say=say)

    said.clear()
    chapter = book.load_chapter(1)
    chapter["segmentos"][0]["tgt"] = "Mirela durmió bien."
    book.save_chapter(chapter)
    assert [c["estado"] for c in audiobook.status(book)["capitulos"]] == ["listo", "cambio"]
    audiobook.export(book, say=say)
    assert said == ["Mirela durmió bien."]

    # Al omitir el primer capítulo, el segundo pasa a ser el 01 sin volver a generarse.
    said.clear()
    first = book.load_chapter(0)
    first["omitir"] = True
    book.save_chapter(first)
    audiobook.export(book, say=say)
    assert said == [] and [c["estado"] for c in audiobook.status(book)["capitulos"]] == ["listo"]
    assert (folder / audiobook.status(book)["capitulos"][0]["archivo"]).read_bytes()[:3] == b"ID3"


def test_repeats_when_audio_is_too_short(monkeypatch):
    answers = [bytes(4000), bytes(2 * voices.RATE * 4)]
    engine = voices.Engine()
    monkeypatch.setattr(engine, "_start", lambda lang: None)
    monkeypatch.setattr(engine, "_ask", lambda text, voice: answers.pop(0))
    assert voices.seconds(engine.say("Los barcos llegan siempre tarde al puerto.", "lola", "es")) == 4
    assert answers == []
    with pytest.raises(voices.VoiceError):
        engine.say("Hola", "rafael", "es")


class Response(io.BytesIO):
    def __init__(self, data, url):
        super().__init__(data)
        self.url = url

    def geturl(self):
        return self.url


@pytest.fixture
def pack(monkeypatch, tmp_path):
    """Un paquete de voces de mentira, con su programa."""
    monkeypatch.setenv("JERONIMO_VOCES", str(tmp_path / "voces"))
    monkeypatch.setattr(voices, "supported", lambda: True)
    zipped = io.BytesIO()
    with zipfile.ZipFile(zipped, "w") as z:
        z.writestr("carpeta/pocket-tts.exe", b"programa")
        z.writestr("../../afuera.txt", b"no")
    content = {"programa.zip": zipped.getvalue(), "hf/modelo.bin": b"m" * 1000}
    files = {name: voices.File(name, "https://huggingface.co/" + name, len(data), hashlib.sha256(data).hexdigest())
             for name, data in content.items()}
    monkeypatch.setattr(voices, "PROGRAM", files["programa.zip"])
    monkeypatch.setitem(voices.PACKS, "es", ("spanish", [files["hf/modelo.bin"]]))
    return content


def opener(content, host="https://huggingface.co/"):
    def go(request, timeout=0):
        name = request.full_url.removeprefix("https://huggingface.co/")
        return Response(content[name], host + name)
    return go


def test_install_checks_and_remove(pack, tmp_path):
    assert not voices.status("es-AR")["instaladas"] and not voices.status("fr")["disponible"]
    with pytest.raises(voices.VoiceError):
        voices.install("es", opener=opener(dict(pack, **{"hf/modelo.bin": b"x" * 1000})))  # mismo tamaño, otra huella
    assert voices.program().is_file() and not (voices.folder() / "hf/modelo.bin").exists()
    with pytest.raises(voices.VoiceError):
        voices.install("es", opener=opener(pack, "https://otro-sitio.com/"))
    with pytest.raises(voices.VoiceError):
        voices.install("es", opener=lambda *a, **k: (_ for _ in ()).throw(urllib.error.URLError("sin internet")))
    seen = []
    voices.install("es", opener=opener(pack), progress=lambda part, done, total: seen.append(part))
    assert voices.status("es")["instaladas"] and seen[-1] == 1
    assert not list(tmp_path.rglob("afuera.txt")) and not list(tmp_path.rglob("*.parcial"))
    voices.remove()
    assert not voices.status("es")["instaladas"]


def test_listen_to_any_book(tmp_path, monkeypatch):
    monkeypatch.setenv("APPDATA", str(tmp_path / "ajustes"))
    monkeypatch.setattr("traductor.app.api.default_projects_dir", lambda: tmp_path / "libros")
    epub = make_epub(tmp_path / "cuento.epub", [("Uno", "<h1>Uno</h1><p>—Pasa —dijo Ana.</p>")], lang="es", title="Cuento")
    api = Api(mode="navegador", provider_factory=lambda cfg: FakeAI())
    first = api.listen_book(str(epub))
    assert first["solo_escuchar"] and first["idioma_destino"] == "es"
    assert [p["texto"] for par in api.reader_script(0) for p in par["partes"]] == ["Uno", "Pasa, dijo Ana."]
    assert api.listen_book(str(epub))["carpeta"] == first["carpeta"]  # el mismo libro no se duplica
    other = make_epub(tmp_path / "otro.epub", [("Uno", "<p>Otro cuento.</p>")], lang="es", title="Cuento")
    assert api.listen_book(str(other))["carpeta"] != first["carpeta"]
    assert audiobook.listen_only(Project(first["carpeta"]))
