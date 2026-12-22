"""Corre todas las pruebas de pantalla, varias a la vez, y dice cuáles fallaron.

Uso:  python tools/ui/correr_todas.py [CUÁNTAS_A_LA_VEZ]      (4 si no se dice)

Cada prueba tiene su servidor, su carpeta y su navegador (con portapapeles propio), así que no
se pisan. Las que sirven en los tres idiomas se corren en los tres. Las que fallan se repiten
de a una al final: con la PC cargada, a una espera le puede faltar tiempo, y el resumen avisa
cuáles anduvieron recién en el segundo intento. Lo que escribió cada una queda en
pruebas-ui/salidas/ (el segundo intento, aparte: terminado en «-2»)."""

from __future__ import annotations

import re
import shutil
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
OUT = HERE.parents[1] / "pruebas-ui" / "salidas"
FIRST_PORT = 8800

# Las pruebas más viejas no terminan con error cuando algo sale mal: solo lo escriben.
PROBLEMS = re.compile(r"^✗.*|^errores[^:\n]*: (?!ninguno).*|^textos a revisar: [1-9].*|^.*\bfalse\b.*", re.M)


def jobs() -> list[tuple[Path, str]]:
    scripts = sorted(HERE.glob("ui_*_test.mjs"), key=lambda p: -p.stat().st_size)  # las largas primero
    scripts.append(HERE / "ui_test.mjs")
    return [(s, lang) for s in scripts
            for lang in (("es", "en", "pt") if "UI_IDIOMA" in s.read_text("utf-8") else ("es",))]


def run(job: tuple[Path, str], port: int, suffix: str = "") -> tuple[list[str], float]:
    """Corre una prueba y devuelve lo que salió mal (nada, si anduvo) y cuánto tardó."""
    script, lang = job
    start = time.monotonic()
    done = subprocess.run([sys.executable, "-X", "utf8", str(HERE / "correr.py"), script.name, str(port), lang],
                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding="utf-8", errors="replace")
    (OUT / f"{script.stem}-{lang}{suffix}.txt").write_text(done.stdout, encoding="utf-8")
    bad = [m.group(0).strip() for m in PROBLEMS.finditer(done.stdout)]
    if done.returncode:
        bad.append(f"terminó con código {done.returncode}")
    return bad, time.monotonic() - start


def main() -> int:
    workers = int(sys.argv[1]) if len(sys.argv) > 1 else 4
    shutil.rmtree(OUT, ignore_errors=True)
    OUT.mkdir(parents=True)
    start = time.monotonic()
    todo = jobs()
    with ThreadPoolExecutor(workers) as pool:
        results = list(pool.map(run, todo, range(FIRST_PORT, FIRST_PORT + len(todo))))
    failed = 0
    for i, (job, (bad, seconds)) in enumerate(zip(todo, results)):
        name = f"{job[0].stem} ({job[1]})"
        if not bad:
            print(f"  bien    {name}, {seconds:.0f} s")
            continue
        again, _ = run(job, FIRST_PORT + len(todo) + i, "-2")
        failed += bool(again)
        print(f"  {'FALLA ' if again else 'dudosa'}  {name}: {' · '.join(again or bad)[:300]}"
              + ("" if again else "  → sola, anduvo"))
    print(f"{len(todo) - failed} de {len(todo)} bien, en {time.monotonic() - start:.0f} s")
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
