"""Revisión final del libro completo.

La IA lee el libro en orden, por partes, con el original y la traducción de
cada párrafo, el resumen de cada capítulo, el glosario y las dudas que quedaron
al traducir. De una parte a la siguiente lleva una hoja de continuidad
(personajes, cómo se tratan, nombres y términos, datos), así encuentra lo que no
coincide entre capítulos: un nombre traducido de dos formas, un personaje que
pasa del tú al usted, una edad distinta.

Lo que propone queda como sugerencia del párrafo (con origen «final») y se
acepta o se descarta desde el control de calidad; lo que no se arregla cambiando
un párrafo (por ejemplo, algo que ya viene así en el original) queda como
observación. Las dudas que la IA da por resueltas quedan con su respuesta.

Funciona con la IA conectada (en segundo plano) o en modo manual, copiando cada
parte en cualquier chat. Cada párrafo leído queda marcado (``revisado_final``)
y la hoja y las observaciones se guardan en ``conocimiento/revision_final.json``,
así se puede dejar a medias y seguir otro día."""

from __future__ import annotations

import uuid
from datetime import datetime
from itertools import groupby

from . import inline, prompts
from .i18n import tr
from .project import read_json, write_json
from .qa_fix import Fixer, _seg_id
from .review import _same
from .translate import Options, Translator, pseudo_slots

# Tamaño de cada parte (original + traducción): la respuesta es corta, así que
# las partes pueden ser mucho más grandes que los bloques de traducción.
BLOCK_FACTOR = 12        # con la IA conectada: bloque de traducción × esto
LOCAL_FACTOR = 3         # con un modelo local (menos contexto)
MANUAL_FACTOR = 4        # en modo manual: bloque del chat × esto
MAX_OBSERVATIONS = 300


# -- estado ------------------------------------------------------------------------------

def _state_path(project):
    return project.knowledge_dir / "revision_final.json"


def load_state(project) -> dict:
    state = read_json(_state_path(project)) or {}
    state.setdefault("hoja", "")
    state.setdefault("observaciones", [])
    return state


def _save_state(project, state: dict) -> None:
    write_json(_state_path(project), state)


def _chapters(project) -> list[dict]:
    return [project.load_chapter(i) for i in project.chapter_indices()]


def status(project) -> dict:
    """Cuánto del libro leyó la revisión final y qué dejó."""
    total = reviewed = proposals = untranslated = 0
    for ch in _chapters(project):
        segs = ch.get("segmentos", [])
        done = [s for s in segs if s.get("tgt")]
        total += len(done)
        reviewed += sum(1 for s in done if s.get("revisado_final"))
        proposals += sum(1 for s in segs if (s.get("sugerencia") or {}).get("origen") == "final")
        if ch.get("en_spine", True) and not ch.get("omitir") and len(done) < len(segs):
            untranslated += 1
    state = load_state(project)
    return {"parrafos": total, "revisados": reviewed, "pendientes": total - reviewed,
            "sugerencias": proposals, "capitulos_sin_traducir": untranslated,
            "observaciones": state["observaciones"], "hoja": bool(state["hoja"]),
            "copiada": bool(state.get("pendiente"))}


def reset(project) -> None:
    """Para volver a leer todo el libro desde el principio. Las propuestas que
    quedaron sin resolver se conservan."""
    for index in project.chapter_indices():
        data = project.load_chapter(index)
        marked = [s for s in data["segmentos"] if s.pop("revisado_final", None)]
        if marked:
            project.save_chapter(data)
    _state_path(project).unlink(missing_ok=True)


def dismiss(project, observation: str) -> int:
    """Quita una observación ya vista. Devuelve cuántas quedan."""
    state = load_state(project)
    state["observaciones"] = [o for o in state["observaciones"] if o.get("id") != observation]
    _save_state(project, state)
    return len(state["observaciones"])


def _answer_doubt(seg: dict, answer: str) -> None:
    """La IA dio por resuelta la duda del párrafo: queda su respuesta en el aviso."""
    op = seg.get("qa_opinion")
    if not op or op.get("tgt") != seg.get("tgt"):
        op = seg["qa_opinion"] = {"tipos": [], "motivo": "", "tgt": seg["tgt"]}
    if "dudas" not in op["tipos"]:
        op["tipos"].append("dudas")
    op.setdefault("motivos", {})["dudas"] = answer


# -- la revisión ---------------------------------------------------------------------------

class FinalReviewer:
    def __init__(self, project, provider=None, *, options: Options | None = None, log=None):
        self.project = project
        self.provider = provider
        self.translator = Translator(project, provider, options=options, log=log)
        cfg = project.config
        bible = project.bible()
        self.system = prompts.final_system(
            title=cfg.get("titulo") or cfg.get("nombre", ""), author=cfg.get("autor", ""),
            src=project.source_lang, tgt=project.target_lang, variant=cfg.get("variante", "auto"),
            style_guide=project.style_guide(), synopsis=bible.get("sinopsis", ""))
        self.summaries = bible.get("capitulos", {})

    def pending(self) -> list[dict]:
        """Párrafos traducidos que la revisión final todavía no leyó, en el orden del libro."""
        entries = []
        for ch in _chapters(self.project):
            title = ch.get("titulo") or tr("Documento {doc}", doc=ch["doc"])
            for seg in ch.get("segmentos", []):
                if seg.get("tgt") and not seg.get("revisado_final"):
                    entries.append({"doc": ch["doc"], "n": seg["n"], "src": seg["src"], "tgt": seg["tgt"],
                                    "nota": seg.get("nota") or "", "titulo": title})
        return entries

    def budget(self) -> int:
        local = self.provider is not None and self.provider.local
        return self.translator.options.chunk_chars * (LOCAL_FACTOR if local else BLOCK_FACTOR)

    def manual_budget(self) -> int:
        return self.translator.manual_block_chars() * MANUAL_FACTOR

    def build_user(self, chunk: list[dict], sheet: str) -> str:
        chapters = []
        for doc, group in groupby(chunk, key=lambda e: e["doc"]):
            group = list(group)
            chapters.append((group[0]["titulo"], self.summaries.get(str(doc), ""),
                             [(_seg_id(e), e["src"], e["tgt"], e["nota"]) for e in group]))
        plain = "\n".join(inline.strip_marks(e["src"]) for e in chunk)
        return prompts.final_user(chapters=chapters, glossary=self.translator.relevant_glossary(plain), sheet=sheet)

    def apply(self, chunk: list[dict], text: str) -> dict:
        """Guarda lo que devolvió la IA para una parte y marca sus párrafos como leídos
        (salvo los que cambiaron mientras tanto: quedan para la próxima vuelta)."""
        fixes, oks = prompts.parse_fixes(text), prompts.parse_oks(text)
        counts = {"sugerencias": 0, "dudas": 0, "observaciones": 0}
        chapters = {doc: self.project.load_chapter(doc) for doc in {e["doc"] for e in chunk}}
        entries = {_seg_id(e): e for e in chunk}
        notes: list[tuple[dict, str]] = []
        for k, entry in entries.items():
            seg = chapters[entry["doc"]]["segmentos"][entry["n"]]
            if seg.get("tgt") != entry["tgt"]:
                continue
            seg["revisado_final"] = True
            fix = fixes.get(k)
            if fix and fix[0] and not _same(fix[0], seg["tgt"]):
                new, why = fix
                current = seg.get("sugerencia")
                if current and current.get("origen") != "final":
                    # Ya tiene otra propuesta pendiente (de la revisión o del control de calidad):
                    # esta queda como observación. Una de una revisión final anterior se reemplaza.
                    notes.append((entry, tr("{motivo} Propuesta: «{texto}»", motivo=why, texto=inline.strip_marks(new))))
                    continue
                slots = pseudo_slots(seg["src"])
                warnings: list[str] = []
                if inline.problems(new, slots):
                    new, warnings = inline.repair(new, slots)
                seg["sugerencia"] = {"texto": new, "motivo": why, "avisos": warnings, "origen": "final"}
                counts["sugerencias"] += 1
            elif seg.get("nota") and (k in oks or fix):
                _answer_doubt(seg, oks.get(k) or (fix[1] if fix else ""))
                counts["dudas"] += 1
        for data in chapters.values():
            self.project.save_chapter(data)

        state = load_state(self.project)
        for k, note in prompts.parse_observations(text):
            notes.append((entries.get(k) if k is not None else None, note))
        for entry, note in notes:
            state["observaciones"].append({
                "id": uuid.uuid4().hex[:10], "texto": note,
                "doc": entry["doc"] if entry else None, "n": entry["n"] if entry else None,
                "titulo": entry["titulo"] if entry else chunk[0]["titulo"]})
            counts["observaciones"] += 1
        state["observaciones"] = state["observaciones"][-MAX_OBSERVATIONS:]
        sheet = prompts.parse_sheet(text)
        if sheet:
            state["hoja"] = sheet
        state["actualizada"] = datetime.now().isoformat(timespec="seconds")
        _save_state(self.project, state)
        return dict(counts, hoja=bool(sheet))

    # -- con la IA conectada ------------------------------------------------------------

    def run(self, *, progress=None, should_stop=None) -> dict:
        if self.provider is None:
            raise ValueError(tr("No hay un proveedor de IA configurado."))
        chunks = Fixer.chunks(self.pending(), self.budget())
        total = {"sugerencias": 0, "dudas": 0, "observaciones": 0, "revisados": 0, "partes": len(chunks),
                 "completa": False}
        for k, chunk in enumerate(chunks):
            if should_stop and should_stop():
                break
            if progress:
                progress(k, len(chunks))
            result = self.translator._call(self.system, self.build_user(chunk, load_state(self.project)["hoja"]))
            self.project.record_usage(result.model or self.provider.model, result.usage)
            if not prompts.looks_like_final(result.text):
                self.translator.log(tr("La respuesta no tenía el formato esperado: la revisión se detuvo en esta parte. Prueba otra vez."))
                break
            counts = self.apply(chunk, result.text)
            if not counts["hoja"]:
                self.translator.log(tr("La respuesta llegó sin la hoja de continuidad: la parte siguiente usa la anterior."))
            for name in ("sugerencias", "dudas", "observaciones"):
                total[name] += counts[name]
            total["revisados"] += len(chunk)
        else:
            total["completa"] = True
        if progress:
            progress(len(chunks), len(chunks))
        return total

    # -- modo manual (copiar y pegar) -------------------------------------------------------

    def manual_prompt(self, block_chars: int | None = None) -> dict | None:
        """Las instrucciones de la primera parte pendiente (queda guardada para importar la respuesta)."""
        entries = self.pending()
        if not entries:
            return None
        budget = block_chars or self.manual_budget()
        chunks = Fixer.chunks(entries, budget)
        chunk = chunks[0]
        state = load_state(self.project)
        state["pendiente"] = {"fecha": datetime.now().isoformat(timespec="seconds"),
                              "parrafos": [{k: e[k] for k in ("doc", "n", "tgt", "titulo")} for e in chunk]}
        _save_state(self.project, state)
        text = self.system + "\n\n" + self.build_user(chunk, state["hoja"]) + prompts.FINAL_MANUAL_OUTPUT
        return {"texto": text, "parrafos": len(chunk), "restantes": len(entries) - len(chunk),
                "partes": len(chunks), "caracteres": len(text)}

    def manual_import(self, response: str) -> dict:
        text = prompts.strip_code_fences(response)
        if not prompts.looks_like_final(text):
            raise ValueError(tr("No encontré la hoja de continuidad (<sheet>) ni propuestas (<fix …>) en lo que pegaste. "
                                "Copia la respuesta completa con el botón del bloque de código."))
        chunk = (load_state(self.project).get("pendiente") or {}).get("parrafos") or []
        if not chunk:
            raise ValueError(tr("Primero copia las instrucciones de la revisión final con «Copiar instrucciones»."))
        counts = self.apply(chunk, text)
        state = load_state(self.project)
        state.pop("pendiente", None)
        _save_state(self.project, state)
        return dict(counts, revisados=len(chunk))
