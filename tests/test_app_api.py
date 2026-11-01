"""La API que usa la interfaz, con la IA simulada."""

import time

import pytest
from helpers import make_epub
from test_pipeline import BODY, REF_SRC, REF_TGT, FakeAI

from traductor.app.api import Api, Bridge


def wait(api: Api, timeout: float = 20.0) -> dict:
    end = time.time() + timeout
    while time.time() < end:
        st = api.task_status()
        if not st["activa"]:
            return st
        time.sleep(0.05)
    raise AssertionError("la tarea no terminó")


@pytest.fixture
def api(tmp_path, monkeypatch):
    monkeypatch.setenv("APPDATA", str(tmp_path / "appdata"))
    make_epub(tmp_path / "book.epub", [("The Harbor", BODY), ("Credits", "<p>Published by Nobody Press.</p>")])
    make_epub(tmp_path / "ref_en.epub", REF_SRC, title="Nets")
    make_epub(tmp_path / "ref_es.epub", REF_TGT, lang="es", title="Redes")
    a = Api(mode="navegador", provider_factory=lambda cfg: FakeAI())
    a.create_project(str(tmp_path / "book.epub"), str(tmp_path / "proyecto"))
    return a


def test_project_flow(api, tmp_path):
    info = api.app_info()
    assert info["recientes"][0]["carpeta"] == str(tmp_path / "proyecto")

    api.add_reference(str(tmp_path / "ref_en.epub"), str(tmp_path / "ref_es.epub"), "Nets")
    st = wait(api)
    assert st["error"] is None and st["resultado"]["pairs"] == 2
    assert st["clave"] == "emparejar"

    api.set_provider({"tipo": "ollama", "modelo": "x"})
    api.prepare(["estilo", "glosario", "analisis", "terminos"])
    assert wait(api)["error"] is None
    k = api.knowledge()
    assert "raya" in k["estilo"] and any(g["termino"] == "Harrowgate" for g in k["glosario"])

    api.set_skipped(1, True)
    api.translate("siguiente")
    assert wait(api)["error"] is None
    ch = api.chapter(0)
    assert ch["hechos"] == ch["total"]
    assert ch["segmentos"][1]["marcas"] == {"1": "i"}
    assert ch["segmentos"][2]["marcas"] == {"1": "a"}

    # Edición manual: las marcas rotas se reparan.
    r = api.save_segment(0, 2, "—Los barcos llegan tarde —dijo el farero.")
    assert r["tgt"].endswith("<x1/>") and r["avisos"]

    api.set_approved(0, True)
    summary = api.project_summary()
    assert summary["progreso"]["caps_aprobados"] == 1
    assert summary["estimacion"]["coste_usd"] == 0.0  # modelo local

    out = api.export(False)
    assert out["ruta"].endswith(".es.epub")


def test_manual_mode(api):
    api.set_provider({"tipo": "manual"})
    assert api.project_summary()["bloque_manual"] == 15000
    prompt = api.manual_prompt(0)
    assert prompt["ids"] == [0, 1, 2, 3] and "<seg id=\"0\">" in prompt["texto"]
    assert prompt["bloques_restantes"] == 1
    r = api.manual_import(0, '<seg id="0">El puerto</seg>')
    assert r == {"guardados": 1, "faltan": [], "bloques_restantes": 1, "parrafos_pendientes": 3}
    api.set_settings({"bloque_manual": 6000})
    assert api.manual_status(0)["bloque"] == 6000
    with pytest.raises(ValueError):
        api.set_settings({"bloque_manual": 10})
    with pytest.raises(ValueError):
        api.manual_import(0, "respuesta sin marcas")
    with pytest.raises(ValueError, match="modo manual"):
        api.translate("siguiente")  # en modo manual no hay IA conectada


def test_bridge_reports_errors():
    bridge = Bridge(Api(mode="navegador"))
    assert bridge.call("project_summary")["ok"] is False
    assert bridge.call("_provider")["ok"] is False
    assert bridge.call("no_existe")["ok"] is False
    assert bridge.call("app_info")["ok"] is True


def test_chat_presets_and_manual_prep(api, tmp_path):
    api.set_provider({"tipo": "manual"})
    chats = {c["id"]: c for c in api.app_info()["chats"]}
    assert {"claude", "chatgpt", "gemini", "copilot", "deepseek", "lechat", "otro"} <= set(chats)
    summary = api.set_settings({"chat_manual": "copilot"})
    assert summary["chat_manual"] == "copilot" and summary["bloque_manual"] == chats["copilot"]["bloque"]
    assert api.manual_prep_status() is None
    st = api.manual_prep_start("analisis")
    assert st["paso"] == "analisis" and st["total"] == 1
    assert "[[CHAPTER 0" in api.manual_prep_prompt()["texto"]
    api.manual_prep_cancel()
    assert api.manual_prep_status() is None


def test_clear_and_restore_chapter_translation(api):
    api.translate("capitulo", 0)
    assert wait(api)["error"] is None
    assert api.chapter(0)["hechos"] == 4
    api.set_approved(0, True)

    r = api.clear_translation(0)
    assert r["borrados"] == 4
    ch = api.chapter(0)
    assert ch["hechos"] == 0 and not ch["aprobado"] and ch["copia_borrada"]
    assert all(s["tgt"] is None and not s["nota"] and not s["avisos"] for s in ch["segmentos"])
    assert api.clear_translation(0)["borrados"] == 0  # nada más que borrar

    # Si después se traduce un párrafo a mano, recuperar no lo pisa.
    api.save_segment(0, 3, "Mi versión.")
    r = api.restore_translation(0)
    assert r["recuperados"] == 3
    ch = api.chapter(0)
    assert ch["hechos"] == 4 and not ch["copia_borrada"]
    assert ch["segmentos"][3]["tgt"] == "Mi versión." and ch["segmentos"][1]["tgt"].startswith("ES MIRELA")
    with pytest.raises(ValueError):
        api.restore_translation(0)


def test_review_pass_through_the_api(api):
    api.translate("capitulo", 0)
    assert wait(api)["error"] is None
    assert api.review_status(0) == {"por_revisar": 4, "revisados": 0, "sugerencias": 0}
    api.review_start(0)
    st = wait(api)
    assert st["error"] is None and st["resultado"] == {"bloques": 1, "sugerencias": 1}
    segs = api.chapter(0)["segmentos"]
    assert segs[1]["sugerencia"]["texto"].startswith("ES MIRELA WALKED TO PUERTOARADO") and segs[1]["revisado_ia"]
    r = api.review_resolve(0, None, True)
    assert r["resueltas"] == 1 and r["sugerencias"] == 0
    assert "PUERTOARADO" in api.chapter(0)["segmentos"][1]["tgt"]
    assert api.review_reset(0)["por_revisar"] == 4


def test_manual_chat_model_and_plan(api):
    info = api.app_info()
    claude = next(c for c in info["chats"] if c["id"] == "claude")
    assert [m["id"] for m in claude["modelos"]] == ["opus", "sonnet", "haiku"]
    assert [p["id"] for p in info["planes"]] == ["pago", "gratis"]

    s = api.set_settings({"chat_manual": "claude"})
    assert (s["modelo_manual"], s["plan_manual"], s["bloque_manual"], s["bloque_recomendado"]) == ("opus", "pago", 15000, 15000)
    s = api.set_settings({"plan_manual": "gratis"})
    assert s["bloque_manual"] == s["bloque_recomendado"] == 6000
    s = api.set_settings({"modelo_manual": "haiku"})
    assert s["bloque_manual"] == 4000
    s = api.set_settings({"bloque_manual": 12000})  # elegido a mano: se respeta
    assert (s["bloque_manual"], s["bloque_recomendado"]) == (12000, 4000)
    s = api.set_settings({"chat_manual": "gemini"})  # otro chat: su modelo más capaz
    assert (s["modelo_manual"], s["bloque_manual"]) == ("pro", 6000)
    with pytest.raises(ValueError):
        api.set_settings({"modelo_manual": "opus"})  # no es un modelo de Gemini
    with pytest.raises(ValueError):
        api.set_settings({"plan_manual": "vip"})

    est = api.manual_book_estimate()
    assert est["bloques"] >= 2 and est["parrafos"] > 0 and est["bloque"] == 6000


def test_rename_project_and_recent_list(api, tmp_path):
    folder = str(tmp_path / "proyecto")
    s = api.rename_project("  Mi   traducción  ")
    assert s["nombre"] == "Mi traducción" and s["titulo"] == "A Test Book"  # el título del libro no cambia
    assert api.app_info()["recientes"][0] == {"carpeta": folder, "nombre": "Mi traducción", "existe": True}
    with pytest.raises(ValueError):
        api.rename_project("   ")
    with pytest.raises(ValueError):
        api.rename_project("x" * 121)

    # Un segundo proyecto queda primero; quitar el primero no borra nada y «Deshacer» lo devuelve a su lugar.
    api.create_project(str(tmp_path / "book.epub"), str(tmp_path / "otro"))
    assert [r["carpeta"] for r in api.app_info()["recientes"]] == [str(tmp_path / "otro"), folder]
    res = api.remove_recent(folder)
    assert res["posicion"] == 1 and res["quitado"]["nombre"] == "Mi traducción"
    assert [r["carpeta"] for r in res["recientes"]] == [str(tmp_path / "otro")]
    assert (tmp_path / "proyecto" / "proyecto.json").exists()
    assert [r["carpeta"] for r in api.restore_recent(res["quitado"], res["posicion"])] == [str(tmp_path / "otro"), folder]
    with pytest.raises(ValueError):
        api.remove_recent(str(tmp_path / "no-existe"))

    # Abrir un proyecto quitado lo vuelve a poner primero, con su nombre nuevo.
    api.remove_recent(folder)
    api.open_project(folder)
    assert api.app_info()["recientes"][0]["nombre"] == "Mi traducción"


def test_update_check_does_not_overwrite_other_settings(api, monkeypatch):
    """La consulta de versión nueva tarda; lo que otra llamada guarda mientras tanto no se pierde."""
    from traductor import updates

    def slow_latest(*_a, **_k):
        api.rename_project("Cambiado mientras se consultaba")  # otra llamada que guarda ajustes en el medio
        return {"version": "0.0.1", "url": "", "notas": "", "fecha": "", "descarga": "", "tamano": 0, "sha256": ""}

    monkeypatch.setattr(updates, "latest_release", slow_latest)
    assert api.check_update(force=True) is None
    info = api.app_info()
    assert info["recientes"][0]["nombre"] == "Cambiado mientras se consultaba"
    assert api._settings()["actualizacion"]["ultima"]["version"] == "0.0.1"


def test_first_steps_guide_can_be_hidden(api):
    assert api.project_summary()["guia_inicial"] is True
    assert api.set_settings({"guia_inicial": False})["guia_inicial"] is False
    assert api.project_summary()["guia_inicial"] is False


def test_final_review_through_the_api(api):
    api.translate("capitulo", 0)
    assert wait(api)["error"] is None
    st = api.final_status()
    assert (st["parrafos"], st["revisados"], st["capitulos_sin_traducir"]) == (4, 0, 1)
    api.final_start()
    done = wait(api)
    assert done["error"] is None and done["clave"] == "final"
    result = done["resultado"]
    assert result["completa"] and result["sugerencias"] == 1 and result["mensaje"]
    st = api.final_status()
    assert (st["revisados"], st["sugerencias"], len(st["observaciones"])) == (4, 1, 1)
    assert {"final", "dudas"} <= {p["tipo"] for p in api.quality()["problemas"]}
    assert api.chapter(0)["segmentos"][1]["sugerencia"]["origen"] == "final"
    assert api.final_dismiss(st["observaciones"][0]["id"]) == 0
    with pytest.raises(ValueError):
        api.final_start()  # ya leyó todo lo traducido
    assert api.final_reset()["revisados"] == 0

    # En modo manual, parte por parte con cualquier chat.
    api.set_provider({"tipo": "manual"})
    p = api.final_manual_prompt()
    assert p["parrafos"] == 4 and api.final_status()["copiada"]
    r = api.final_manual_import(FakeAI().complete("", p["texto"]).text)
    assert r["revisados"] == 4 and r["estado"]["pendientes"] == 0 and not r["estado"]["copiada"]
    assert api.final_manual_prompt() is None
