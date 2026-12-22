"""Voces naturales para escuchar libros, generadas en el propio equipo.

Usa **Pocket TTS**, de Kyutai (programa MIT, voces CC BY 4.0): anda sin placa de
video y más rápido que el audio. No viene con la app: se descarga una sola vez,
cuando la persona lo pide, desde GitHub y Hugging Face (unos 300 MB). Cada
archivo tiene su tamaño y su huella fijados aquí, así que no se puede colar otro.
Después funciona sin internet y el texto del libro nunca sale del equipo.

El programa corre como un servidor local mientras hace falta (cargar las voces
en cada frase sería lentísimo) y se cierra solo con la app."""

from __future__ import annotations

import array
import hashlib
import io
import os
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import uuid
import wave
import zipfile
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import urlparse

from .i18n import tr

RATE = 24000                 # muestras por segundo de Pocket TTS (mono, 16 bits)
MAX_CHARS = 220              # frases más largas se parten: el motor es más estable
CREDIT = "Pocket TTS (Kyutai), VCTK, Alba MacKenna — CC BY 4.0"
CREDIT_URL = "https://huggingface.co/kyutai/pocket-tts"

_REPO = "kyutai/pocket-tts-without-voice-cloning"
_REV_VOICES = "a3055dcb533cf2ec90458008a01e7cef550bae2a"
_NO_WINDOW = {"creationflags": 0x08000000} if sys.platform.startswith("win") else {}
_TRUSTED = ("huggingface.co", "hf.co", "github.com", "githubusercontent.com")


class VoiceError(ValueError):
    """Un problema con las voces, explicado para la persona."""


@dataclass(frozen=True)
class Voice:
    id: str
    name: str
    gender: str              # "f" | "m"
    gain: float              # para que todas suenen al mismo volumen (−21 LUFS, medido con un texto largo)
    origin: str              # de dónde salió la grabación original


@dataclass(frozen=True)
class File:
    path: str                # dentro de la carpeta de voces
    url: str
    size: int
    sha256: str


def _hf(path: str, revision: str, size: int, sha256: str) -> File:
    # El programa busca los archivos con esta estructura (la caché de Hugging Face).
    folder = f"hf/hub/models--{_REPO.replace('/', '--')}/snapshots/{revision}/{path}"
    return File(folder, f"https://huggingface.co/{_REPO}/resolve/{revision}/{path}", size, sha256)


def _voice_file(name: str, size: int, sha256: str) -> File:
    return _hf(f"languages/spanish/embeddings/{name}.safetensors", _REV_VOICES, size, sha256)


PROGRAM = File("programa.zip", "https://github.com/kyutai-labs/pocket-tts/releases/download/v4.0.1/"
               "pocket-tts-3.3.0-x86_64-pc-windows-msvc.zip", 7914990,
               "98753041f2e65744b989776f87bccb93f1f574a08afe1890c5427ec94cd6309c")

# Por ahora, solo español. Para sumar un idioma: sus archivos aquí y sus voces en VOICES.
PACKS: dict[str, tuple[str, list[File]]] = {
    "es": ("spanish", [
        _hf("languages/spanish/model.safetensors", "1e08e6a23401048648a9fdcfde2f89348215c2a7", 219029196,
            "c4988ff376692f2ab1e85b17350755b08f16e49c0b5f0de8b271efa9abd71de7"),
        _hf("languages/spanish/tokenizer.json", "4e1e0a3e611c51c0b4ed8174fc10f32a54644303", 246610,
            "9ade09bbdc64ab2b59952b90773fa0890b780ece4fd5aef0d36a00c6ad5f0531"),
        _voice_file("alba", 6244152, "3054baa9d54a47667ff333a95f4d3ed9dc7d31ada1fe99cee334d2bb6f1a5029"),
        _voice_file("anna", 7620408, "1a8b159d01e983321c8be53b9acfcf66fe069ac9b03e5432043972ebc8bd36f3"),
        _voice_file("azelma", 7178040, "acd979cb34fc704a50c57abb222adca6cd99e524e1385e8ebe4b3ad607efd5cd"),
        _voice_file("charles", 6195000, "e3571dae96c2a1fdac148a1c474ae48f4b1fcd696dabbaa753d64514c294ef3c"),
        _voice_file("eponine", 6932280, "be444e3b6fb51e70d8cb8df09c8e3905e3f3c1006fb139532f2b67d1bbc5774c"),
        _voice_file("estelle", 7571256, "ea11513a9654bc2fdd460328eb54ae4de389eb192744e9e5ca06fd3d2c4832cf"),
        _voice_file("giovanni", 4130608, "3f4b9e1779eeb65311494e6571a024725d8e2027ebd43b4dc924c11f347b86be"),
        _voice_file("jane", 7325496, "a1f1c36c155e84da0bce58d635128059413e618324d47f9679aa012d8bdeb9a0"),
        _voice_file("lola", 5457720, "967b8f08639345ff5ad1a912a5542fe421518c3f80b87d52078c6726348ab1e7"),
        _voice_file("mary", 5949240, "b2175122cc79a6e54ff0b347bf6f942f59e6d50c20d8e60ad0baa708e030164f"),
        _voice_file("michael", 7128888, "3512b08d2594526394297c018ecf5cd78995adbae15160b71ce6f1cc2f75642a"),
        _voice_file("paul", 6833976, "f12174f23762f26ca8808bc438273c709d851cffebf3338ee1c7361233f881f1"),
    ]),
}

_VCTK = "VCTK (Universidad de Edimburgo), CC BY 4.0"
# Las que eligió el usuario escuchándolas, más Lola, la única grabada en español. Quedaron afuera
# las que no permiten uso comercial (Cosette, Jean) y las de origen poco claro (Rafael).
VOICES: dict[str, list[Voice]] = {
    "es": [
        Voice("paul", "Paul", "m", 1.51, _VCTK),
        Voice("charles", "Charles", "m", 1.95, _VCTK),
        Voice("michael", "Michael", "m", 1.70, _VCTK),
        Voice("giovanni", "Giovanni", "m", 1.97, "Common Voice (Mozilla), CC0"),
        Voice("lola", "Lola", "f", 1.41, "Common Voice (Mozilla), CC0"),
        Voice("mary", "Mary", "f", 1.43, _VCTK),
        Voice("alba", "Alba", "f", 1.57, "Alba MacKenna, CC BY 4.0"),
        Voice("azelma", "Azelma", "f", 1.51, _VCTK),
        Voice("anna", "Anna", "f", 1.46, _VCTK),
        Voice("jane", "Jane", "f", 1.46, _VCTK),
        Voice("eponine", "Eponine", "f", 1.48, _VCTK),
        Voice("estelle", "Estelle", "f", 1.50, "Unmute (Kyutai), CC0"),
    ],
}


def base_lang(lang: str) -> str:
    return (lang or "").split("-")[0].lower()


def voices_for(lang: str) -> list[Voice]:
    return VOICES.get(base_lang(lang), [])


def find_voice(lang: str, voice: str) -> Voice | None:
    return next((v for v in voices_for(lang) if v.id == voice), None)


# -- descarga -----------------------------------------------------------------------------

def folder() -> Path:
    """Donde quedan las voces: datos locales del usuario, fuera de la carpeta de la app
    (así no se pierden al actualizarla)."""
    override = os.environ.get("JERONIMO_VOCES")
    if override:
        return Path(override)
    base = os.environ.get("LOCALAPPDATA")
    return (Path(base) if base else Path.home() / ".local" / "share") / "TraductorDeLibros" / "voces"


def program() -> Path:
    return folder() / "programa" / "pocket-tts.exe"


def supported() -> bool:
    """El programa de voces es para Windows de 64 bits."""
    return sys.platform.startswith("win") and sys.maxsize > 2**32


def _complete(file: File) -> bool:
    try:
        return (folder() / file.path).stat().st_size == file.size
    except OSError:
        return False


def _missing(lang: str) -> list[File]:
    files = [] if program().is_file() else [PROGRAM]
    return files + [f for f in PACKS[lang][1] if not _complete(f)]


def status(lang: str) -> dict:
    lang = base_lang(lang)
    available = supported() and lang in PACKS
    missing = _missing(lang) if available else []
    return {
        "idioma": lang, "disponible": available, "instaladas": available and not missing,
        "descarga_mb": round(sum(f.size for f in missing) / 1e6), "carpeta": str(folder()),
        "voces": [{"id": v.id, "nombre": v.name, "genero": v.gender} for v in voices_for(lang)] if available else [],
        "credito": CREDIT,
    }


def _trusted(url: str) -> bool:
    parts = urlparse(url)
    host = parts.hostname or ""
    return parts.scheme == "https" and any(host == t or host.endswith("." + t) for t in _TRUSTED)


def _download(file: File, *, opener, step, should_stop) -> None:
    dest = folder() / file.path
    dest.parent.mkdir(parents=True, exist_ok=True)
    partial = dest.with_name(dest.name + ".parcial")
    digest, done = hashlib.sha256(), 0
    try:
        request = urllib.request.Request(file.url, headers={"User-Agent": "Jeronimo-traductor"})
        with opener(request, timeout=60) as response, open(partial, "wb") as out:
            if not _trusted(response.geturl()):
                raise VoiceError(tr("La descarga de las voces no viene de un sitio conocido: se canceló."))
            while chunk := response.read(256 * 1024):
                if should_stop and should_stop():
                    raise VoiceError(tr("Descarga detenida. Lo que ya bajó completo no se vuelve a bajar."))
                out.write(chunk)
                digest.update(chunk)
                done += len(chunk)
                if done > file.size:
                    break
                step(len(chunk))
        if done != file.size or digest.hexdigest() != file.sha256:
            raise VoiceError(tr("La descarga de las voces llegó incompleta o dañada. Prueba de nuevo."))
        os.replace(partial, dest)
    except VoiceError:
        raise
    except OSError as e:
        raise VoiceError(tr("No se pudieron descargar las voces: {error}", error=e)) from e
    finally:
        partial.unlink(missing_ok=True)


def install(lang: str, *, progress=None, should_stop=None, opener=urllib.request.urlopen) -> None:
    """Descarga lo que falte de las voces de un idioma y comprueba cada archivo."""
    lang = base_lang(lang)
    if not supported() or lang not in PACKS:
        raise VoiceError(tr("Todavía no hay voces naturales para este idioma o este equipo."))
    files = _missing(lang)
    total, done = sum(f.size for f in files) or 1, 0
    folder().mkdir(parents=True, exist_ok=True)
    if shutil.disk_usage(folder()).free < total * 1.2 + 50e6:
        raise VoiceError(tr("No hay lugar en el disco para las voces: hacen falta unos {mb} MB.", mb=round(total * 1.2 / 1e6 + 50)))

    def step(n: int) -> None:
        nonlocal done
        done += n
        if progress:
            progress(done / total, round(done / 1e6), round(total / 1e6))

    for file in files:
        _download(file, opener=opener, step=step, should_stop=should_stop)
        if file is PROGRAM:
            _unpack_program()


def _unpack_program() -> None:
    archive = folder() / PROGRAM.path
    target = program().parent
    try:
        with zipfile.ZipFile(archive) as z:
            # Solo el programa y su licencia, sin confiar en las rutas del ZIP.
            for info in z.infolist():
                name = Path(info.filename).name
                if name in ("pocket-tts.exe", "LICENSE"):
                    target.mkdir(parents=True, exist_ok=True)
                    (target / name).write_bytes(z.read(info))
    except (zipfile.BadZipFile, OSError) as e:
        raise VoiceError(tr("No se pudieron preparar las voces: {error}", error=e)) from e
    finally:
        archive.unlink(missing_ok=True)
    if not program().is_file():
        raise VoiceError(tr("La descarga de las voces llegó incompleta o dañada. Prueba de nuevo."))


def remove() -> None:
    """Borra las voces descargadas (se pueden volver a bajar)."""
    engine.stop()
    for name in ("programa", "hf"):      # solo lo que puso Jerónimo
        shutil.rmtree(folder() / name, ignore_errors=True)
    (folder() / PROGRAM.path).unlink(missing_ok=True)


# -- texto ----------------------------------------------------------------------------------

_SENTENCE = re.compile(r".+?(?:[.!?…]+[»”\"')\]]*(?=\s|$)|$)", re.DOTALL)


def _split_long(text: str, limit: int) -> list[str]:
    """Una frase muy larga se corta en una pausa natural (; : ,) o, si no hay, entre palabras."""
    out = []
    while len(text) > limit:
        cut = max(text.rfind(mark, limit // 3, limit) for mark in ("; ", ": ", ", "))
        cut = cut + 1 if cut > 0 else text.rfind(" ", limit // 3, limit)
        if cut <= 0:
            cut = limit
        out.append(text[:cut].strip())
        text = text[cut:].strip()
    return out + [text] if text else out


def chunks(text: str, limit: int = MAX_CHARS) -> list[str]:
    """Parte un texto en trozos cortos, por frases."""
    out: list[str] = []
    for sentence in (m.group(0).strip() for m in _SENTENCE.finditer(text)):
        if not sentence:
            continue
        for piece in _split_long(sentence, limit):
            if out and len(out[-1]) + len(piece) < limit:
                out[-1] += " " + piece
            else:
                out.append(piece)
    return out


def speakable(text: str) -> bool:
    return any(c.isalnum() for c in text)


# -- motor ------------------------------------------------------------------------------------

def _kill_with_parent(process: subprocess.Popen):
    """En Windows, ata el programa a Jerónimo: si la app se cierra como sea, se cierra también."""
    if not sys.platform.startswith("win"):
        return None
    import ctypes
    from ctypes import wintypes

    class Basic(ctypes.Structure):
        _fields_ = [("a", ctypes.c_int64), ("b", ctypes.c_int64), ("LimitFlags", wintypes.DWORD),
                    ("c", ctypes.c_size_t), ("d", ctypes.c_size_t), ("e", wintypes.DWORD),
                    ("f", ctypes.c_size_t), ("g", wintypes.DWORD), ("h", wintypes.DWORD)]

    class Extended(ctypes.Structure):
        _fields_ = [("Basic", Basic), ("io", ctypes.c_uint64 * 6), ("m", ctypes.c_size_t * 4)]

    k = ctypes.WinDLL("kernel32", use_last_error=True)
    k.CreateJobObjectW.restype = wintypes.HANDLE
    k.CreateJobObjectW.argtypes = (ctypes.c_void_p, wintypes.LPCWSTR)
    k.SetInformationJobObject.argtypes = (wintypes.HANDLE, ctypes.c_int, ctypes.c_void_p, wintypes.DWORD)
    k.AssignProcessToJobObject.argtypes = (wintypes.HANDLE, wintypes.HANDLE)
    job = k.CreateJobObjectW(None, None)
    if not job:
        return None
    info = Extended()
    info.Basic.LimitFlags = 0x2000       # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
    k.SetInformationJobObject(job, 9, ctypes.byref(info), ctypes.sizeof(info))
    k.AssignProcessToJobObject(job, int(process._handle))
    return job                           # Windows lo cierra (y al programa) cuando termina la app


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def _pcm(data: bytes) -> bytes:
    """Muestras de 16 bits de un WAV. El servidor lo manda por partes, así que el largo de la
    cabecera puede venir inflado: se lee hasta donde haya audio."""
    try:
        with wave.open(io.BytesIO(data)) as w:
            if (w.getnchannels(), w.getsampwidth(), w.getframerate()) != (1, 2, RATE):
                raise VoiceError(tr("El programa de voces devolvió un audio que Jerónimo no entiende."))
            pcm = w.readframes(w.getnframes())
    except (wave.Error, EOFError) as e:
        raise VoiceError(tr("El programa de voces devolvió un audio que Jerónimo no entiende.")) from e
    return pcm[:len(pcm) // 2 * 2]


def _louder(pcm: bytes, gain: float) -> bytes:
    samples = array.array("h", pcm)
    peak = max(max(samples, default=0), -min(samples, default=0))
    gain = min(gain, 31000 / peak) if peak else 1      # sin pasarse: saturado suena roto
    return array.array("h", [int(s * gain) for s in samples]).tobytes()


def wav(pcm: bytes) -> bytes:
    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(pcm)
    return out.getvalue()


@contextmanager
def keep_awake():
    """Mientras se crea un audiolibro (pueden ser horas), que Windows no suspenda el equipo.
    La pantalla sí se puede apagar."""
    if not sys.platform.startswith("win"):
        yield
        return
    import ctypes

    continuous, system = 0x80000000, 0x00000001
    ctypes.windll.kernel32.SetThreadExecutionState(ctypes.c_uint32(continuous | system))
    try:
        yield
    finally:
        ctypes.windll.kernel32.SetThreadExecutionState(ctypes.c_uint32(continuous))


def seconds(pcm: bytes) -> float:
    return len(pcm) / 2 / RATE


def too_short(text: str, pcm: bytes) -> bool:
    """El motor a veces se saltea palabras: si el audio es demasiado corto para su texto, hay
    que generarlo otra vez. Medidas con un texto largo, las doce voces leen entre 8 y 13,5 letras
    por segundo; a más de 17 es casi seguro que falta algo."""
    letters = sum(c.isalnum() for c in text)
    return letters > 12 and seconds(pcm) < letters / 17


class Engine:
    """El programa de voces, prendido solo mientras se usa."""

    IDLE = 300                           # segundos sin uso para apagarlo y liberar memoria

    def __init__(self):
        self._lock = threading.RLock()   # genera de a una frase
        self._process: subprocess.Popen | None = None
        self._job = None
        self._lang = ""
        self._port = 0
        self._last = 0.0

    def _start(self, lang: str) -> None:
        if self._process and self._process.poll() is None and self._lang == lang:
            return
        self.stop()
        if _missing(lang):
            raise VoiceError(tr("Primero descarga las voces naturales."))
        self._port = _free_port()
        env = dict(os.environ, HF_HOME=str(folder() / "hf"), HF_HUB_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1")
        for name in ("HF_HUB_CACHE", "HUGGINGFACE_HUB_CACHE", "HF_TOKEN"):
            env.pop(name, None)
        try:
            self._process = subprocess.Popen(
                [str(program()), "serve", "--host", "127.0.0.1", "--port", str(self._port), "--language", PACKS[lang][0]],
                env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, **_NO_WINDOW)
        except OSError as e:
            raise VoiceError(tr("No se pudo abrir el programa de voces: {error}", error=e)) from e
        self._job = _kill_with_parent(self._process)
        self._lang = lang
        limit = time.monotonic() + 90
        while time.monotonic() < limit:
            if self._process.poll() is not None:
                break
            try:
                with socket.create_connection(("127.0.0.1", self._port), timeout=1):
                    self._last = time.monotonic()
                    threading.Thread(target=self._watch, args=(self._process,), daemon=True).start()
                    return
            except OSError:
                time.sleep(0.2)
        self.stop()
        raise VoiceError(tr("El programa de voces no arrancó. Puede que este procesador sea muy antiguo o que un "
                            "antivirus lo haya bloqueado."))

    def _watch(self, process: subprocess.Popen) -> None:
        while process.poll() is None:
            time.sleep(15)
            with self._lock:
                if process is self._process and time.monotonic() - self._last > self.IDLE:
                    self.stop()
                    return

    def stop(self) -> None:
        with self._lock:
            process, self._process = self._process, None
            if process and process.poll() is None:
                process.kill()
                try:
                    process.wait(5)
                except subprocess.TimeoutExpired:
                    pass

    def _ask(self, text: str, voice: str) -> bytes:
        mark = "jeronimo" + uuid.uuid4().hex
        body = "".join(f'--{mark}\r\nContent-Disposition: form-data; name="{k}"\r\n\r\n{v}\r\n'
                       for k, v in (("text", text), ("voice_url", voice))) + f"--{mark}--\r\n"
        request = urllib.request.Request(f"http://127.0.0.1:{self._port}/tts", body.encode("utf-8"),
                                         {"Content-Type": f"multipart/form-data; boundary={mark}"})
        # Sin proxy: es este mismo equipo.
        with urllib.request.build_opener(urllib.request.ProxyHandler({})).open(request, timeout=180) as r:
            return _pcm(r.read())

    def say(self, text: str, voice: str, lang: str) -> bytes:
        """El audio (muestras de 16 bits, mono) de un trozo de texto."""
        lang = base_lang(lang)
        info = find_voice(lang, voice)
        if info is None:
            raise VoiceError(tr("Esa voz no está disponible."))
        with self._lock:
            best = b""
            for attempt in range(3):
                try:
                    self._start(lang)
                    pcm = self._ask(text, voice)
                except (urllib.error.URLError, OSError) as e:
                    self.stop()          # se prende de nuevo en el próximo intento
                    if attempt == 2:
                        raise VoiceError(tr("El programa de voces dejó de responder: {error}", error=e)) from e
                    continue
                finally:
                    self._last = time.monotonic()
                if len(pcm) > len(best):
                    best = pcm
                if not too_short(text, pcm):
                    break
            if not best:
                raise VoiceError(tr("El programa de voces no devolvió audio."))
            return _louder(best, info.gain)


engine = Engine()
