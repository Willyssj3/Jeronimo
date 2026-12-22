"""El libro en voz alta: qué voz dice cada cosa y exportación a MP3.

- Cada párrafo se separa en narración y diálogo siguiendo la puntuación (raya
  de diálogo o comillas), sin IA. Con eso alcanza para que el narrador y los
  diálogos tengan voces distintas.
- Para que cada personaje tenga la suya, la IA dice quién habla en cada párrafo
  con diálogo (con la IA conectada o copiando y pegando en cualquier chat). Es
  una sola persona por párrafo, como se escriben los diálogos.
- El audiolibro sale como un MP3 por capítulo en ``salida/<libro> - audiolibro``.
  Se guarda párrafo a párrafo: se puede detener y seguir otro día, y al volver a
  exportar solo se rehace lo que cambió (el texto o las voces).

``conocimiento/voces.json`` guarda las voces elegidas y los personajes, y
``conocimiento/voces_quien.json``, quién habla en cada párrafo."""

from __future__ import annotations

import array
import hashlib
import json
import re
import shutil
import struct
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path

from . import inline, prompts, voices
from .i18n import tr
from .project import read_json, slugify, write_json
from .translate import Options, Translator

MODES = ("una", "dialogos", "personajes")
BITRATE = 64                 # kbps: de sobra para una voz (unos 29 MB por hora)
LETTERS_PER_SECOND = 11      # ritmo medio de las voces, para calcular cuánto va a durar
FORMAT = 1                   # si cambia la forma de armar el audio, los MP3 hechos quedan viejos
PAUSE_PIECE, PAUSE_TURN, PAUSE_PARAGRAPH, PAUSE_HEADING = 0.12, 0.22, 0.45, 1.0


# -- el texto que se lee ------------------------------------------------------------------

_ATOM = re.compile(r"<x\d+\s*/?\s*>")
_SPACE_BEFORE = re.compile(r"\s+([,.;:!?…)\]»”])")


def listen_only(project) -> bool:
    """Un libro que se abrió solo para escucharlo: se lee el original."""
    return bool(project.config.get("solo_escuchar"))


def spoken_lang(project) -> str:
    return project.source_lang if listen_only(project) else project.target_lang


def spoken_text(project, seg: dict) -> str:
    """Lo que se lee de un párrafo, sin marcas ni llamadas a notas («» si no está traducido)."""
    marked = seg.get("src") if listen_only(project) else seg.get("tgt")
    if not marked:
        return ""
    text = inline.strip_marks(_ATOM.sub(" ", marked))
    return _SPACE_BEFORE.sub(r"\1", " ".join(text.split()))


@dataclass
class Piece:
    kind: str                # "narrador" | "dialogo"
    text: str


_DASHES = "—―–"
_QUOTED = re.compile(r"«([^«»]+)»|“([^“”]+)”|\"([^\"]+)\"")
_ENDS_LIKE_SPEECH = re.compile(r"[.,!?…]$")


def _add(pieces: list[Piece], kind: str, text: str) -> None:
    """Suma una parte. La puntuación que quedó delante («—dijo él—. Pasa») es de la parte anterior."""
    text = text.strip()
    rest = text.lstrip(".,;:… ")
    mark = text[:len(text) - len(rest)].strip()[:1]
    if mark and pieces and pieces[-1].text[-1] not in ".,;:!?…":
        pieces[-1].text += mark
    if voices.speakable(rest):
        pieces.append(Piece(kind, rest))


def split_paragraph(text: str) -> list[Piece]:
    """Separa narración y diálogo: «—Hola —dijo él—. Pasa.» son tres partes."""
    text = text.strip()
    if text[:1] in _DASHES or re.match(r"-\s?[¿¡A-ZÁÉÍÓÚÑ]", text):
        return _split_dashes(text[1:].strip())
    return _split_quotes(text)


def _split_dashes(text: str) -> list[Piece]:
    """Dentro de un parlamento, la raya abre y cierra lo que dice el narrador. Abre pegada a la
    palabra que sigue («Hola —dijo») y cierra pegada a la anterior («dijo él—. Pasa»)."""
    pieces: list[Piece] = []
    kind, start = "dialogo", 0

    for i, c in enumerate(text):
        if c not in _DASHES:
            continue
        before, after = text[i - 1:i], text[i + 1:i + 2]
        if kind == "dialogo" and after and not after.isspace() and (not before or before.isspace() or before in ".,!?…»”"):
            _add(pieces, kind, text[start:i])
            kind, start = "narrador", i + 1
        elif kind == "narrador" and before and not before.isspace():
            _add(pieces, kind, text[start:i])
            kind, start = "dialogo", i + 1
    _add(pieces, kind, text[start:])
    return pieces


def _split_quotes(text: str) -> list[Piece]:
    """Diálogo entre comillas. No todo lo entrecomillado es diálogo (títulos, apodos): cuenta si
    abre el párrafo, si viene después de dos puntos o si termina como una frase."""
    pieces: list[Piece] = []
    if text[:1] == "»":                       # sigue el parlamento del párrafo anterior
        _add(pieces, "dialogo", text[1:])
        return pieces
    last = 0
    for m in _QUOTED.finditer(text):
        body = next(g for g in m.groups() if g).strip()
        lead = text[:m.start()].rstrip()
        if not (_ENDS_LIKE_SPEECH.search(body) or lead.endswith(":")
                or (not lead and " " in body and text[m.end():m.end() + 1] in ("", ",", ".", " "))):
            continue
        _add(pieces, "narrador", text[last:m.start()])
        _add(pieces, "dialogo", body)
        last = m.end()
    _add(pieces, "narrador", text[last:])
    return pieces


_INNER_DASH = re.compile(r"\s*[—―]+\s*([,.;:!?…]?)")


def _readable_text(text: str) -> str:
    """Como se le pasa a la voz: las rayas son pausas y las comillas no suenan."""
    text = _INNER_DASH.sub(lambda m: (m.group(1) or ",") + " ", re.sub(r"[«»“”\"]", "", text))
    return " ".join(text.split()).strip(", ") if text.strip(", ") else ""


def has_dialogue(text: str) -> bool:
    return any(p.kind == "dialogo" for p in split_paragraph(text))


# -- voces elegidas ---------------------------------------------------------------------------

def _settings_path(project) -> Path:
    return project.knowledge_dir / "voces.json"


def _who_path(project) -> Path:
    return project.knowledge_dir / "voces_quien.json"


def settings(project) -> dict:
    """Voces elegidas; lo que falte o ya no exista se completa con una voz que sí."""
    saved = read_json(_settings_path(project)) or {}
    options = voices.voices_for(spoken_lang(project))
    ids = [v.id for v in options]
    narrator = saved.get("narrador") if saved.get("narrador") in ids else (ids[0] if ids else "")
    dialogue = saved.get("dialogos") if saved.get("dialogos") in ids else next((i for i in ("lola", *ids) if i in ids and i != narrator), narrator)
    people = [dict(p, voz=p.get("voz") if p.get("voz") in ids else "") for p in saved.get("personajes", []) if p.get("nombre")]
    return {"modo": saved.get("modo") if saved.get("modo") in MODES else "una",
            "narrador": narrator, "dialogos": dialogue, "personajes": people}


def save_settings(project, values: dict) -> dict:
    current = settings(project)
    ids = {v.id for v in voices.voices_for(spoken_lang(project))}
    if values.get("modo") in MODES:
        current["modo"] = values["modo"]
    for key in ("narrador", "dialogos"):
        if values.get(key) in ids:
            current[key] = values[key]
    chosen = values.get("voces_personajes") or {}
    for person in current["personajes"]:
        if chosen.get(person["nombre"], None) in ids | {""}:
            person["voz"] = chosen[person["nombre"]]
    write_json(_settings_path(project), current)
    return current


def assign_voices(project) -> dict:
    """Da una voz a cada personaje que no tiene: de su género, y la que menos se use. Los que más
    hablan eligen primero, así los principales quedan con voces propias."""
    current = settings(project)
    options = voices.voices_for(spoken_lang(project))
    counts = lines_by_character(project)
    used = [current["narrador"]] * 3 + [p["voz"] for p in current["personajes"] if p["voz"]]
    for person in sorted(current["personajes"], key=lambda p: -counts.get(p["nombre"], 0)):
        if person["voz"] or not options:
            continue
        pool = [v.id for v in options if v.gender == person.get("genero")] or [v.id for v in options]
        person["voz"] = min(pool, key=used.count)
        used.append(person["voz"])
    write_json(_settings_path(project), current)
    return current


# -- quién habla --------------------------------------------------------------------------------

def _mark(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8")).hexdigest()[:12]


def _who(project) -> dict:
    return read_json(_who_path(project)) or {}


def lines_by_character(project) -> dict[str, int]:
    counts: dict[str, int] = {}
    for chapter in _who(project).values():
        for entry in chapter.values():
            if entry["q"]:
                counts[entry["q"]] = counts.get(entry["q"], 0) + 1
    return counts


def set_speaker(project, doc: int, n: int, name: str) -> None:
    """Corrige a mano quién habla en un párrafo («» = nadie en particular)."""
    name = " ".join((name or "").split())
    seg = project.load_chapter(doc)["segmentos"][n]
    who = _who(project)
    who.setdefault(str(doc), {})[str(n)] = {"t": _mark(spoken_text(project, seg)), "q": name}
    write_json(_who_path(project), who)
    current = settings(project)
    if name and name not in [p["nombre"] for p in current["personajes"]]:
        current["personajes"].append({"nombre": name, "genero": "", "voz": ""})
        write_json(_settings_path(project), current)
        assign_voices(project)


def _readable(project) -> list[dict]:
    """Los capítulos que forman parte del audiolibro."""
    out = []
    for i in project.chapter_indices():
        data = project.load_chapter(i)
        if data.get("en_spine", True) and not data.get("omitir") and data.get("segmentos"):
            out.append(data)
    return out


class SpeakerFinder:
    """Pide a la IA quién habla en cada párrafo con diálogo."""

    def __init__(self, project, provider=None, *, options: Options | None = None, log=None):
        self.project = project
        self.provider = provider
        self.translator = Translator(project, provider, options=options, log=log)
        cfg = project.config
        self.system = prompts.speakers_system(title=cfg.get("titulo") or cfg.get("nombre", ""),
                                              author=cfg.get("autor", ""), lang=spoken_lang(project))

    def pending_chunks(self, budget: int) -> list[list[dict]]:
        """Partes del libro donde falta saber quién habla. Llevan también la narración, que es
        lo que permite entenderlo."""
        who = _who(self.project)
        out: list[list[dict]] = []
        for data in _readable(self.project):
            known = who.get(str(data["doc"]), {})
            chunk: list[dict] = []
            size = 0
            for seg in data["segmentos"]:
                text = spoken_text(self.project, seg)
                if not text:
                    continue
                speech = has_dialogue(text)
                done = known.get(str(seg["n"]), {}).get("t") == _mark(text)
                if chunk and size + len(text) > budget:
                    out.append(chunk)
                    chunk, size = [], 0
                chunk.append({"id": data["doc"] * 100000 + seg["n"], "doc": data["doc"], "n": seg["n"],
                              "texto": text, "falta": speech and not done})
                size += len(text)
            out.append(chunk)
        return [c for c in out if any(e["falta"] for e in c)]

    def budget(self) -> int:
        local = self.provider is not None and self.provider.local
        return self.translator.options.chunk_chars * (3 if local else 8)

    def build_user(self, chunk: list[dict]) -> str:
        counts = lines_by_character(self.project)
        people = sorted(settings(self.project)["personajes"], key=lambda p: -counts.get(p["nombre"], 0))[:80]
        return prompts.speakers_user(people=[(p["nombre"], p.get("genero", "")) for p in people],
                                     paragraphs=[(e["id"], e["texto"], e["falta"]) for e in chunk])

    def apply(self, chunk: list[dict], text: str) -> int:
        """Guarda la respuesta. Devuelve en cuántos párrafos quedó dicho quién habla."""
        answers, people = prompts.parse_speakers(text)
        current = settings(self.project)
        known = {p["nombre"].casefold(): p for p in current["personajes"]}
        who, saved = _who(self.project), 0
        for entry in chunk:
            if not entry["falta"] or entry["id"] not in answers:
                continue
            name = answers[entry["id"]]
            if name:
                person = known.get(name.casefold())
                if person is None:
                    person = known[name.casefold()] = {"nombre": name, "genero": "", "voz": ""}
                    current["personajes"].append(person)
                name = person["nombre"]
            who.setdefault(str(entry["doc"]), {})[str(entry["n"])] = {"t": _mark(entry["texto"]), "q": name}
            saved += 1
        for name, gender in people.items():
            person = known.get(name.casefold())
            if person and not person.get("genero"):
                person["genero"] = gender
        write_json(_who_path(self.project), who)
        write_json(_settings_path(self.project), current)
        return saved

    def run(self, *, progress=None, should_stop=None) -> dict:
        if self.provider is None:
            raise ValueError(tr("No hay un proveedor de IA configurado."))
        chunks = self.pending_chunks(self.budget())
        total, complete = 0, True
        for k, chunk in enumerate(chunks):
            if should_stop and should_stop():
                complete = False
                break
            if progress:
                progress(k, len(chunks))
            result = self.translator._call(self.system, self.build_user(chunk))
            self.project.record_usage(result.model or self.provider.model, result.usage)
            saved = self.apply(chunk, result.text)
            total += saved
            if not saved:
                self.translator.log(tr("La respuesta no tenía el formato esperado: se detuvo en esta parte. Prueba otra vez."))
                complete = False
                break
        current = assign_voices(self.project)
        return {"parrafos": total, "personajes": len(current["personajes"]), "completa": complete}

    # -- modo manual (copiar y pegar) --

    def manual_prompt(self) -> dict | None:
        chunks = self.pending_chunks(self.translator.manual_block_chars() * 4)
        if not chunks:
            return None
        text = self.system + "\n\n" + self.build_user(chunks[0]) + prompts.SPEAKERS_MANUAL_OUTPUT
        return {"texto": text, "partes": len(chunks), "parrafos": sum(e["falta"] for e in chunks[0]), "caracteres": len(text)}

    def manual_import(self, response: str) -> dict:
        text = prompts.strip_code_fences(response)
        chunks = self.pending_chunks(self.translator.manual_block_chars() * 4)
        saved = self.apply([e for c in chunks for e in c], text) if chunks else 0
        if not saved:
            raise ValueError(tr("No encontré quién habla (<who …>) en lo que pegaste, o no corresponde a esta parte. "
                                "Copia la respuesta completa con el botón del bloque de código."))
        current = assign_voices(self.project)
        return {"parrafos": saved, "personajes": len(current["personajes"])}


# -- el guion: qué voz dice cada trozo -----------------------------------------------------------

def script(project, data: dict, *, config: dict | None = None, who: dict | None = None) -> list[dict]:
    """Por cada párrafo que se lee: ``{n, titulo, quien, partes: [{voz, tipo, texto}]}``."""
    cfg = config or settings(project)
    who = (_who(project) if who is None else who).get(str(data["doc"]), {})
    voice_of = {p["nombre"]: p["voz"] for p in cfg["personajes"]}
    out = []
    for seg in data["segmentos"]:
        text = spoken_text(project, seg)
        if not voices.speakable(text):
            continue
        heading = bool(re.fullmatch(r"h\d", seg.get("tag") or ""))
        entry = who.get(str(seg["n"])) or {}
        name = entry.get("q", "") if entry.get("t") == _mark(text) else ""
        pieces = [Piece("narrador", text)] if heading else split_paragraph(text)
        parts = []
        for piece in pieces:
            voice = cfg["narrador"]
            if piece.kind == "dialogo" and cfg["modo"] != "una":
                voice = cfg["dialogos"]
                if cfg["modo"] == "personajes" and voice_of.get(name):
                    voice = voice_of[name]
            if parts and parts[-1]["voz"] == voice:          # misma voz: se lee de corrido
                parts[-1]["texto"] += (" " if parts[-1]["texto"][-1] in ".,;:!?…" else ", ") + piece.text
            else:
                parts.append({"voz": voice, "tipo": piece.kind, "texto": piece.text})
        parts = [dict(p, texto=c) for p in parts for c in voices.chunks(_readable_text(p["texto"])) if voices.speakable(c)]
        if parts:
            out.append({"n": seg["n"], "titulo": heading, "quien": name, "partes": parts,
                        "dialogo": any(p.kind == "dialogo" for p in pieces)})
    return out


# -- audio -------------------------------------------------------------------------------------------

def silence(seconds: float) -> bytes:
    return bytes(2 * round(seconds * voices.RATE))


def trim(pcm: bytes, margin: float = 0.05) -> bytes:
    """Saca el silencio de las puntas: las pausas las pone Jerónimo, siempre iguales."""
    samples = array.array("h", pcm)
    step = voices.RATE // 100
    loud = [i for i in range(0, len(samples), step) if max(map(abs, samples[i:i + step]), default=0) > 250]
    if not loud:
        return pcm
    keep = round(margin * voices.RATE)
    return samples[max(0, loud[0] - keep):loud[-1] + step + keep].tobytes()


def mp3(pcm: bytes, bitrate: int = BITRATE) -> bytes:
    import lameenc

    encoder = lameenc.Encoder()
    encoder.silence()
    encoder.set_bit_rate(bitrate)
    encoder.set_in_sample_rate(voices.RATE)
    encoder.set_channels(1)
    encoder.set_quality(4)
    return bytes(encoder.encode(pcm)) + bytes(encoder.flush())


def paragraph_audio(paragraph: dict, lang: str, say) -> bytes:
    """Las voces de un párrafo, unidas y con sus pausas."""
    out, previous = [], None
    for part in paragraph["partes"]:
        if previous is not None:
            out.append(silence(PAUSE_PIECE if previous == part["voz"] else PAUSE_TURN))
        out.append(trim(say(part["texto"], part["voz"], lang)))
        previous = part["voz"]
    out.append(silence(PAUSE_HEADING if paragraph["titulo"] else PAUSE_PARAGRAPH))
    return b"".join(out)


def id3(*, title: str, album: str, artist: str, track: int, tracks: int, cover: bytes | None = None) -> bytes:
    """Etiqueta ID3v2.3: título, libro, autor, número de pista, créditos de las voces y portada."""
    def text(value: str) -> bytes:
        return b"\x01" + value.encode("utf-16")          # con BOM, como pide el formato

    frames = [(b"TIT2", text(title)), (b"TALB", text(album)), (b"TPE1", text(artist)),
              (b"TRCK", text(f"{track}/{tracks}")), (b"TCON", text("Audiobook")),
              (b"COMM", b"\x01spa" + "".encode("utf-16") + b"\x00\x00"
               + tr("Voces sintéticas: {credito}. Hecho con Jerónimo.", credito=voices.CREDIT).encode("utf-16"))]
    if cover:
        frames.append((b"APIC", b"\x00image/jpeg\x00\x03\x00" + cover))
    body = b"".join(name + struct.pack(">IH", len(data), 0) + data for name, data in frames)
    size = len(body)
    return b"ID3\x03\x00\x00" + bytes((size >> s) & 0x7F for s in (21, 14, 7, 0)) + body


# -- exportación -------------------------------------------------------------------------------------

_BAD_NAME = re.compile(r'[<>:"/\\|?*\x00-\x1f]+')


def _file_name(text: str) -> str:
    text = " ".join(_BAD_NAME.sub(" ", text).split())[:80].strip(" .")
    return text or tr("Capítulo")


def output_folder(project) -> Path:
    return project.root / "salida" / f"{slugify(project.config.get('nombre') or 'libro')} - audiolibro"


def _state_path(project) -> Path:
    return output_folder(project) / "estado.json"


def _fingerprint(paragraphs: list[dict]) -> str:
    data = [FORMAT, BITRATE, [[p["titulo"], [(q["voz"], q["texto"]) for q in p["partes"]]] for p in paragraphs]]
    return hashlib.sha1(json.dumps(data, ensure_ascii=False).encode("utf-8")).hexdigest()


def _chapters(project) -> list[dict]:
    cfg, who = settings(project), _who(project)
    out = []
    for data in _readable(project):
        paragraphs = script(project, data, config=cfg, who=who)
        if not paragraphs:
            continue
        title = data.get("titulo") or tr("Documento {doc}", doc=data["doc"])
        letters = sum(sum(c.isalnum() for c in q["texto"]) for p in paragraphs for q in p["partes"])
        out.append({"doc": data["doc"], "titulo": title, "parrafos": paragraphs, "huella": _fingerprint(paragraphs),
                    "segundos": letters / LETTERS_PER_SECOND + len(paragraphs) * PAUSE_PARAGRAPH,
                    "sin_traducir": 0 if listen_only(project) else sum(1 for s in data["segmentos"] if not s.get("tgt"))})
    for k, ch in enumerate(out, 1):
        ch["pista"] = k
        ch["archivo"] = f"{k:0{max(2, len(str(len(out))))}d} - {_file_name(ch['titulo'])}.mp3"
    return out


def _chapter_state(project, chapter: dict, saved: dict) -> str:
    entry = saved.get(str(chapter["doc"])) or {}
    if entry.get("hechos") is None and entry.get("archivo") and (output_folder(project) / entry["archivo"]).is_file():
        return "listo" if entry["huella"] == chapter["huella"] else "cambio"
    if entry.get("hechos") and entry.get("huella") == chapter["huella"]:
        return "a medias"
    return "pendiente"


def status(project) -> dict:
    """Lo que muestra la pantalla «Audiolibro»."""
    saved = read_json(_state_path(project)) or {}
    chapters = _chapters(project)
    counts = lines_by_character(project)
    cfg = settings(project)
    speech = sum(p["dialogo"] for ch in chapters for p in ch["parrafos"])
    cfg["personajes"] = sorted((dict(p, lineas=counts.get(p["nombre"], 0)) for p in cfg["personajes"]), key=lambda p: -p["lineas"])
    missing = sum(e["falta"] for c in SpeakerFinder(project).pending_chunks(10**9) for e in c)
    return {
        "voces": cfg, "carpeta": str(output_folder(project)), "dialogos": speech, "sin_asignar": missing,
        "capitulos": [{"index": c["doc"], "titulo": c["titulo"], "segundos": round(c["segundos"]), "archivo": c["archivo"],
                       "sin_traducir": c["sin_traducir"], "estado": _chapter_state(project, c, saved)} for c in chapters]}


def _cover(project) -> bytes | None:
    """La portada del libro (o la propia), como JPG de tamaño razonable."""
    import io

    from PIL import Image

    from .epub import EpubBook

    try:
        if project.cover_settings()["usar"] and project.own_cover_path.exists():
            data = project.own_cover_path.read_bytes()
        else:
            with EpubBook(project.book_path) as book:
                item = book.cover_item()
                data = book.read(item["path"]) if item else None
        if not data:
            return None
        with Image.open(io.BytesIO(data)) as im:
            small = im.convert("RGB")
            small.thumbnail((800, 1200))
            out = io.BytesIO()
            small.save(out, "JPEG", quality=85)
            return out.getvalue()
    except Exception:            # una portada rara no puede frenar el audiolibro
        return None


def _renumber(project, chapters: list[dict], saved: dict, tag) -> int:
    """Si cambió la numeración o un título (se omitió un capítulo, por ejemplo), los MP3 ya hechos
    cambian de nombre y de etiqueta sin volver a generar el audio."""
    folder = output_folder(project)
    moves = []
    for chapter in chapters:
        entry = saved.get(str(chapter["doc"])) or {}
        if _chapter_state(project, chapter, saved) == "listo" and entry["archivo"] != chapter["archivo"]:
            tmp = folder / f"{chapter['doc']:03d}.tmp"
            with open(folder / entry["archivo"], "rb") as old, open(tmp, "wb") as out:
                head = old.read(10)
                size = sum(b << s for b, s in zip(head[6:10], (21, 14, 7, 0))) + 10 if head[:3] == b"ID3" else 0
                old.seek(size)
                out.write(tag(chapter))
                shutil.copyfileobj(old, out)
            moves.append((tmp, folder / entry["archivo"], chapter, entry))
    for _tmp, old_path, _chapter, _entry in moves:   # primero se sacan todos: dos pueden intercambiar nombres
        old_path.unlink(missing_ok=True)
    for tmp, _old, chapter, entry in moves:
        tmp.replace(folder / chapter["archivo"])
        entry["archivo"] = chapter["archivo"]
    if moves:
        write_json(_state_path(project), saved)
    return len(moves)


def export(project, docs: list[int] | None = None, *, say=None, progress=None, should_stop=None, log=None) -> dict:
    """Crea los MP3 que falten (o que hayan cambiado). Se puede detener: sigue donde quedó."""
    say = say or voices.engine.say
    log = log or (lambda _msg: None)
    lang = spoken_lang(project)
    everything = _chapters(project)
    folder = output_folder(project)
    folder.mkdir(parents=True, exist_ok=True)
    saved = read_json(_state_path(project)) or {}
    todo = [c for c in everything if (docs is None or c["doc"] in docs) and _chapter_state(project, c, saved) != "listo"]
    meta = project.book_metadata()
    cover = _cover(project)

    def tag(chapter: dict) -> bytes:
        return id3(title=chapter["titulo"], album=meta["titulo"], artist=meta["autor"], track=chapter["pista"],
                   tracks=len(everything), cover=cover)

    renamed = _renumber(project, everything, saved, tag)
    if not todo and not renamed:
        raise ValueError(tr("No hay nada nuevo para convertir en audio."))
    total, done, made = sum(c["segundos"] for c in todo) or 1, 0.0, 0
    started, spoken = datetime.now(), 0.0
    for chapter in todo:
        key, final = str(chapter["doc"]), folder / chapter["archivo"]
        partial = folder / f"{chapter['doc']:03d}.parcial"
        entry = saved.get(key) or {}
        first = entry.get("hechos") or 0
        if entry.get("huella") != chapter["huella"] or not first or not partial.is_file() \
                or partial.stat().st_size < entry.get("bytes", 0):
            first = 0
        else:
            log(tr("«{titulo}»: sigo donde quedó.", titulo=chapter["titulo"]))
        old = entry.get("archivo") or entry.get("anterior")
        paragraphs = chapter["parrafos"]
        with open(partial, "r+b" if first else "w+b") as out:
            if first:                    # por si se cortó en medio de una escritura
                out.truncate(entry["bytes"])
                out.seek(0, 2)
            for k, paragraph in enumerate(paragraphs):
                share = chapter["segundos"] / len(paragraphs)
                if k < first:
                    done += share
                    continue
                if should_stop and should_stop():
                    return {"capitulos": made, "completo": False, "carpeta": str(folder)}
                pcm = paragraph_audio(paragraph, lang, say)
                spoken += voices.seconds(pcm)
                out.write(mp3(pcm))
                out.flush()
                saved[key] = {"huella": chapter["huella"], "hechos": k + 1, "bytes": out.tell(), "anterior": old}
                write_json(_state_path(project), saved)
                done += share
                if progress:
                    elapsed = (datetime.now() - started).total_seconds()
                    speed = spoken / elapsed if elapsed > 5 else 0
                    progress(done / total, chapter["titulo"], round((total - done) / speed) if speed else None)
        tmp = final.with_suffix(".tmp")
        with open(tmp, "wb") as out, open(partial, "rb") as audio:
            out.write(tag(chapter))
            shutil.copyfileobj(audio, out)
        tmp.replace(final)
        partial.unlink(missing_ok=True)
        if old and old != final.name:    # el capítulo cambió de nombre o de número
            in_use = {e.get("archivo") for d, e in saved.items() if d != key}
            if old not in in_use:
                (folder / old).unlink(missing_ok=True)
        saved[key] = {"huella": chapter["huella"], "archivo": final.name}
        write_json(_state_path(project), saved)
        made += 1
        log(tr("Listo: {archivo}", archivo=final.name))
    return {"capitulos": made, "completo": True, "carpeta": str(folder)}
