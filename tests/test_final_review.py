"""Revisión final del libro completo: partes en orden con su hoja de continuidad,
propuestas, dudas resueltas, observaciones, modo manual y el control de calidad."""

import pytest
from test_pipeline import FakeAI, project  # noqa: F401  (fixture)
from test_qa_fix import GLOSSARY, rows, translate

from traductor import final_review, prompts, qa, qa_fix, review
from traductor.final_review import FinalReviewer

DOUBT = "¿«Keeper» es farero o guardián?"


@pytest.fixture
def book(project):  # noqa: F811
    project.set_glossary(GLOSSARY)
    project.set_bible({"sinopsis": "Una pescadora y un farero.",
                       "capitulos": {"0": "Mirela va al puerto.", "1": "Mirela duerme."}})
    translate(project, {
        0: {0: "EL PUERTO",
            1: "MIRELA CAMINÓ HASTA HARROWGATE ANTES DEL ALBA, COMO CADA <g1>SANTO</g1> DÍA.",
            2: "—Los barcos llegan tarde —dijo el farero<x1/>.",
            3: "Asintió y miró el agua gris durante largo rato."},
        1: {0: "Mirela durmió."},
    })
    data = project.load_chapter(0)
    data["segmentos"][2]["nota"] = DOUBT
    project.save_chapter(data)
    return project


def test_parts_in_order_with_context(book):
    assert final_review.status(book) | {"observaciones": None} == {
        "parrafos": 5, "revisados": 0, "pendientes": 5, "sugerencias": 0, "capitulos_sin_traducir": 0,
        "observaciones": None, "hoja": False, "copiada": False}
    reviewer = FinalReviewer(book)
    entries = reviewer.pending()
    assert [(e["doc"], e["n"]) for e in entries] == [(0, 0), (0, 1), (0, 2), (0, 3), (1, 0)]
    user = reviewer.build_user(entries, "")
    assert "(Empty: this is the beginning of the book.)" in user
    assert "## Chapter: The Harbor\nSummary: Mirela va al puerto." in user
    assert "## Chapter: Second\nSummary: Mirela duerme." in user
    assert "Harrowgate → Puertoarado" in user
    # Los números dicen capítulo y párrafo; la duda va escapada dentro de su párrafo.
    assert '<seg id="100000"><source>Mirela slept.</source>' in user
    assert "<doubt>¿«Keeper» es farero o guardián?</doubt></seg>" in user
    assert "Always end with the updated continuity sheet" in reviewer.system
    assert "Una pescadora y un farero." in reviewer.system


def test_review_with_connected_ai(book):
    ai = FakeAI()
    result = FinalReviewer(book, ai).run()
    assert result == {"sugerencias": 1, "dudas": 1, "observaciones": 1, "revisados": 5, "partes": 1,
                      "completa": True}
    segs = book.load_chapter(0)["segmentos"]
    fix = segs[1]["sugerencia"]
    assert fix["origen"] == "final" and "PUERTOARADO" in fix["texto"] and "<g1>SANTO</g1>" in fix["texto"]
    assert all(s["revisado_final"] for s in segs)
    st = final_review.status(book)
    assert (st["revisados"], st["pendientes"], st["sugerencias"], st["hoja"]) == (5, 0, 1, True)
    [obs] = st["observaciones"]
    assert obs["texto"].startswith("La edad de Mirela") and (obs["doc"], obs["n"], obs["titulo"]) == (0, 0, "The Harbor")
    assert final_review.load_state(book)["hoja"] == "- Parte de 5 párrafos."

    # En el control de calidad: la propuesta, para aceptar o descartar; la duda, con la respuesta de la IA.
    [final] = rows(book, "final")
    assert final["arreglo"] == "ninguno" and final["mensaje"] == "En el resto del libro es Puertoarado."
    [doubt] = rows(book, "dudas")
    assert doubt["mensaje"] == DOUBT and doubt["opinion"] == "Resuelta con el resto del libro."
    review.resolve(book, 0, 1, True)
    assert "PUERTOARADO" in book.load_chapter(0)["segmentos"][1]["tgt"]
    assert rows(book, "final") == []

    # Ya leyó todo: no vuelve a llamar a la IA.
    calls = len(ai.calls)
    assert FinalReviewer(book, ai).run()["partes"] == 0 and len(ai.calls) == calls


def test_continuity_sheet_goes_from_one_part_to_the_next(book, monkeypatch):
    ai = FakeAI()
    monkeypatch.setattr(FinalReviewer, "budget", lambda self: 120)
    result = FinalReviewer(book, ai).run()
    assert result["partes"] == len(ai.calls) > 2 and result["completa"]
    first, second = ai.calls[0][1], ai.calls[1][1]
    assert "(Empty: this is the beginning of the book.)" in first
    assert "# Continuity sheet (from the previous parts)\n- Parte de" in second
    assert final_review.load_state(book)["hoja"].count("- Parte de") == len(ai.calls)


def test_stop_halfway_and_continue(book, monkeypatch):
    monkeypatch.setattr(FinalReviewer, "budget", lambda self: 120)
    asked = []
    result = FinalReviewer(book, FakeAI()).run(should_stop=lambda: asked.append(1) or len(asked) > 1)
    assert not result["completa"] and result["revisados"] == final_review.status(book)["revisados"] > 0
    ai = FakeAI()
    rest = FinalReviewer(book, ai).run()
    assert rest["completa"] and final_review.status(book)["pendientes"] == 0
    assert '<seg id="0">' not in ai.calls[0][1]  # lo ya leído no se vuelve a mandar


def test_changed_paragraphs_and_other_proposals(book):
    reviewer = FinalReviewer(book)
    entries = reviewer.pending()
    data = book.load_chapter(0)
    data["segmentos"][3]["tgt"] = "Asintió."  # cambió mientras la IA leía
    data["segmentos"][1]["sugerencia"] = {"texto": "Otra propuesta.", "motivo": "", "avisos": []}
    book.save_chapter(data)
    answer = ('<fix id="1"><text>MIRELA CAMINÓ HASTA PUERTOARADO, COMO CADA <g1>SANTO</g1> DÍA.</text>'
              '<why>Glosario.</why></fix><sheet>Hoja.</sheet>')
    counts = reviewer.apply(entries, answer)
    assert counts["sugerencias"] == 0 and counts["observaciones"] == 1
    segs = book.load_chapter(0)["segmentos"]
    assert segs[1]["sugerencia"]["texto"] == "Otra propuesta."  # no se pisa
    assert not segs[3].get("revisado_final")  # queda para la próxima vuelta
    obs = final_review.status(book)["observaciones"][0]
    assert obs["texto"] == "Glosario. Propuesta: «MIRELA CAMINÓ HASTA PUERTOARADO, COMO CADA SANTO DÍA.»"
    assert [(e["doc"], e["n"]) for e in reviewer.pending()] == [(0, 3)]


def test_answer_without_sheet_keeps_the_previous_one(book):
    reviewer = FinalReviewer(book)
    entries = reviewer.pending()
    reviewer.apply(entries[:2], "<sheet>Hoja vieja.</sheet>")
    assert reviewer.apply(entries[2:], "<nofixes/>")["hoja"] is False
    assert final_review.load_state(book)["hoja"] == "Hoja vieja."


def test_manual_mode(book):
    reviewer = FinalReviewer(book)
    with pytest.raises(ValueError, match="Copiar instrucciones"):
        reviewer.manual_import("<sheet>Hoja.</sheet>")
    p = reviewer.manual_prompt()
    assert (p["parrafos"], p["restantes"], p["partes"]) == (5, 0, 1)
    assert p["texto"].endswith(prompts.FINAL_MANUAL_OUTPUT) and final_review.status(book)["copiada"]
    with pytest.raises(ValueError, match="<sheet>"):
        reviewer.manual_import("Perdón, no entendí.")
    answer = FakeAI().complete("", p["texto"]).text
    r = reviewer.manual_import("```\n" + answer + "\n```")
    assert (r["sugerencias"], r["dudas"], r["observaciones"], r["revisados"], r["hoja"]) == (1, 1, 1, 5, True)
    assert not final_review.status(book)["copiada"]
    assert reviewer.manual_prompt() is None

    # Partes más chicas: cada una se pide por separado y dice cuántas quedan.
    final_review.reset(book)
    p = reviewer.manual_prompt(block_chars=120)
    assert p["partes"] > 2 and p["restantes"] == 5 - p["parrafos"]


def test_reset_and_dismiss(book):
    FinalReviewer(book, FakeAI()).run()
    [obs] = final_review.status(book)["observaciones"]
    assert final_review.dismiss(book, obs["id"]) == 0
    final_review.reset(book)
    st = final_review.status(book)
    assert (st["revisados"], st["hoja"], st["observaciones"]) == (0, False, [])
    assert st["sugerencias"] == 1  # las propuestas sin resolver se conservan
    # Al leer de nuevo, la propuesta pendiente de la vuelta anterior se reemplaza (no se repite
    # como observación).
    assert FinalReviewer(book, FakeAI()).run()["sugerencias"] == 1
    st = final_review.status(book)
    assert st["sugerencias"] == 1 and [o["texto"] for o in st["observaciones"]] == \
        ["La edad de Mirela no coincide con la del capítulo anterior."]


def test_doubts_in_the_quality_check(book):
    [doubt] = rows(book, "dudas")
    assert doubt["mensaje"] == DOUBT and doubt["arreglo"] == "ia" and doubt["nivel"] == "aviso"
    [entry] = qa_fix.Fixer(book).pending(["dudas"])
    assert entry["n"] == 2 and DOUBT in entry["problemas"][0]
    qa.ignore(book, 0, 2, "dudas")
    assert rows(book, "dudas") == []


def test_parse_the_answer():
    text = ('<observation id="7">Edad\ndistinta.</observation><observation>Sin párrafo.</observation>'
            '<observation id="3"> </observation><sheet>\n  - Ana: tú.\n\n  - Puerto: Puertoarado.\n</sheet>')
    assert prompts.parse_observations(text) == [(7, "Edad distinta."), (None, "Sin párrafo.")]
    assert prompts.parse_sheet(text) == "- Ana: tú.\n- Puerto: Puertoarado."
    assert prompts.parse_sheet("<fix id=\"1\"><text>x</text></fix>") is None
    assert prompts.looks_like_final("<nofixes/>") and prompts.looks_like_final(text)
    assert not prompts.looks_like_final("No sé.")
