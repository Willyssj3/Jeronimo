"""Guardar mientras otro lee el mismo archivo. En Windows, reemplazar un archivo abierto da
«Acceso denegado»: la pantalla lee el capítulo mientras la traducción lo guarda, y también
pueden tenerlo abierto un antivirus o una copia de seguridad."""

import os
import threading
import time

import pytest

from traductor import project
from traductor.project import read_json, write_json


def test_saving_and_reading_at_the_same_time(tmp_path):
    path = tmp_path / "000.json"
    write_json(path, {"vuelta": 0, "parrafos": ["texto inventado " * 8] * 200})
    problems, end = [], time.monotonic() + 1

    def reader():
        while time.monotonic() < end:
            try:
                assert len(read_json(path)["parrafos"]) == 200
            except Exception as e:  # cualquier error cuenta
                problems.append(f"al leer: {e!r}")

    def writer():
        turn = 0
        while time.monotonic() < end:
            turn += 1
            try:
                write_json(path, {"vuelta": turn, "parrafos": ["texto inventado " * 8] * 200})
            except Exception as e:
                problems.append(f"al guardar: {e!r}")

    # Dos que leen y dos que guardan: tampoco se tienen que pisar los que guardan.
    threads = [threading.Thread(target=t) for t in (reader, reader, writer, writer)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert problems == []
    assert read_json(path)["vuelta"] > 0


def test_saving_waits_for_another_program(tmp_path):
    path = tmp_path / "000.json"
    write_json(path, {"a": 1})
    other = open(path, encoding="utf-8")  # como un antivirus que lo está revisando
    threading.Timer(0.3, other.close).start()
    write_json(path, {"a": 2})
    assert read_json(path) == {"a": 2}


def test_gives_up_if_the_file_is_never_free(tmp_path, monkeypatch):
    path = tmp_path / "000.json"
    write_json(path, {"a": 1})
    waits = []

    def denied(*args):
        raise PermissionError(13, "Acceso denegado")

    monkeypatch.setattr(project.time, "sleep", waits.append)
    monkeypatch.setattr(project.os, "replace", denied)
    with pytest.raises(PermissionError):
        write_json(path, {"a": 2})
    monkeypatch.undo()
    assert 1 < sum(waits) < 6  # espera un rato razonable y avisa, no se queda colgado
    assert read_json(path) == {"a": 1}  # lo que había sigue entero


def test_missing_file_answers_at_once(tmp_path, monkeypatch):
    monkeypatch.setattr(project.time, "sleep", lambda s: pytest.fail("no hay nada que esperar"))
    assert read_json(tmp_path / "no-existe.json", {"por": "defecto"}) == {"por": "defecto"}
    assert os.listdir(tmp_path) == []
