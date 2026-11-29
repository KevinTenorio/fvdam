"""Teste de ponta a ponta do modelador com a malha ajustada ao contorno (A42).

Abre o app (build do Vite) num Chrome headless, carrega um modelo hexagonal (duas inclusões,
método "fitted"), gera a malha ajustada, salva o .json, exporta o .fvt, envia à FVDAM e roda
o núcleo Python. O Pyodide é trocado por `fakepyodide.mjs`, que repassa cada chamada de
`fvdam.web` ao pacote Python deste repositório rodando fora do navegador: a interface inteira
é exercitada com o mesmo código Python, sem depender da CDN do Pyodide.

Uso (na raiz do repositório):
    npm ci && npx vite build --base=./ --outDir build
    pip install playwright && python -m playwright install chromium
    python scripts/e2e/malha_ajustada.py [--chrome /caminho/do/chrome]
"""
import argparse
import functools
import http.server
import json
import math
import re
import sys
import tempfile
import threading
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(RAIZ / "python" / "src"))
from fvdam import web  # noqa: E402
from fvdam.malha import ler, ler_fvt_texto  # noqa: E402
from fvdam.nucleo import homogeneizar  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument("--chrome", help="executável do Chrome (padrão: o do Playwright)")
ap.add_argument("--build", type=Path, default=RAIZ / "build")
args = ap.parse_args()

H = math.sqrt(3)
r = math.sqrt(0.3 * H / math.pi)
CH = ["E1", "E2", "E3", "nu12", "nu13", "nu23", "G12", "G13", "G23"]
modelo = {
    "nodes": [], "faces": [], "elements": [], "supportedFaces": [], "elementsFaces": [], "correctedFacesIds": [],
    "regions": [], "unitCellWidth": 1, "unitCellHeight": H, "divisionsByRegion": 1, "supportType": "edges",
    "periodicity": {"horizontal": True, "vertical": True},
    "materials": [
        {"id": "m", "label": "Matrix", "color": "#6cf24a", "young": None, "poisson": None, "collapsed": True,
         "orthotropic": dict(zip(CH, [4.76, 4.76, 4.76, .37, .37, .37, 1.74, 1.74, 1.74]))},
        {"id": "f", "label": "Fiber", "color": "#8a5cf0", "young": None, "poisson": None, "collapsed": True,
         "orthotropic": dict(zip(CH, [276, 19.5, 19.5, .28, .28, .70, 70, 70, 5.74]))},
    ],
    "inclusions": {"matrixMaterialId": "m", "method": "fitted", "n": 16, "inclusions": [
        {"id": "a", "label": "Center", "materialId": "f", "cx": 0.5, "cy": H / 2, "sizeMode": "radius", "size": r,
         "startAngle": 0, "endAngle": 360},
        {"id": "b", "label": "Corner", "materialId": "f", "cx": 0, "cy": 0, "sizeMode": "radius", "size": r,
         "startAngle": 0, "endAngle": 360}]},
}
tmp = Path(tempfile.mkdtemp())
(tmp / "modelo.json").write_text(json.dumps(modelo))
FAKE = (Path(__file__).parent / "fakepyodide.mjs").read_text()


def python(route):
    fn = route.request.url.rsplit("/", 1)[-1]
    try:
        out = getattr(web, fn)(*json.loads(route.request.post_data))
        if "versoes" in out:
            out["versoes"] = {k: str(v) for k, v in out["versoes"].items()}
    except Exception as e:  # o worker mostra a mensagem como erro do Python
        out = {"__erro": str(e)}
    route.fulfill(status=200, headers={"Access-Control-Allow-Origin": "*", "Content-Type": "application/json"},
                  body=json.dumps(out))


srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(
    http.server.SimpleHTTPRequestHandler, directory=str(args.build)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
url = f"http://127.0.0.1:{srv.server_address[1]}/"
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=args.chrome, args=["--no-sandbox"]) if args.chrome else p.chromium.launch()
    ctx = b.new_context(viewport={"width": 1440, "height": 900}, accept_downloads=True)
    ctx.route("**/pyodide.mjs", lambda rt: rt.fulfill(status=200, headers={
        "Access-Control-Allow-Origin": "*", "Content-Type": "text/javascript"}, body=FAKE))
    ctx.route("http://fakepy.local/**", python)
    pg = ctx.new_page()
    erros = []
    pg.on("pageerror", lambda e: erros.append(str(e)))
    pg.goto(url)
    pg.wait_for_timeout(1500)
    pg.set_input_files("input[type=file]", str(tmp / "modelo.json"))
    pg.wait_for_timeout(1500)
    pg.get_by_role("button", name=re.compile("Circles")).first.click()
    pg.get_by_role("button", name="Generate fitted mesh").click()
    pg.wait_for_timeout(2500)
    pg.screenshot(path=str(tmp / "malha.png"))
    with pg.expect_download() as dl:
        pg.get_by_role("button", name=re.compile("Save model")).click()
    dl.value.save_as(tmp / "salvo.json")
    with pg.expect_download() as dl:
        pg.get_by_role("button", name=re.compile(r"Export \.fvt")).click()
    dl.value.save_as(tmp / "exportado.fvt")
    pg.get_by_role("button", name=re.compile("Send to FVDAM")).click()
    pg.wait_for_timeout(2000)
    pg.get_by_role("button", name=re.compile("Run FVDAM")).click()
    pg.wait_for_timeout(3000)
    texto = pg.locator("body").inner_text()
    b.close()
srv.shutdown()

salvo = json.loads((tmp / "salvo.json").read_text())
assert not erros, erros
assert len(salvo["elements"]) == 1792 and len(salvo["elementMaterials"]) == 1792, "malha ajustada no .json"
a = homogeneizar(ler(tmp / "salvo.json"))
c = homogeneizar(ler_fvt_texto((tmp / "exportado.fvt").read_text()))
assert abs(a.C - c.C).max() == 0, ".json e .fvt exportado dão o mesmo C*"
E2 = re.search(r"E₂\s*\n\s*([\d.]+)", texto)
assert E2 and abs(float(E2.group(1)) - a.propriedades["E22"]) < 1e-3, "E2 da tela = núcleo Python"
print(f"OK: 1792 subvolumes; E2 na tela {E2.group(1)} = {a.propriedades['E22']:.3f}; telas em {tmp}")
