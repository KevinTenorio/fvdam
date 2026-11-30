"""Teste de ponta a ponta da aba "Step by step" dos resultados.

Abre o app (build do Vite) num Chrome headless, carrega `matriz_fibra_orig.fvt` (3 x 3
subvolumes, fibra no centro; ou --fvt), roda o núcleo Python, abre a aba Step by step e confere: as dez
células, nenhuma equação com erro do KaTeX, valores na tela iguais aos de
`fvdam.web.passo_a_passo_texto` para o subvolume 1 e, depois do botão da fibra, para o 5.
O Pyodide é trocado por `fakepyodide.mjs` (ver `malha_ajustada.py`).

Uso (na raiz do repositório):
    npx vite build --base=./ --outDir build
    pip install playwright && python -m playwright install chromium
    python python/scripts/e2e/passo_a_passo.py [--chrome /caminho/do/chrome] [--saida pasta]
"""
import argparse
import functools
import http.server
import json
import sys
import tempfile
import threading
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(RAIZ / "python" / "src"))
from fvdam import web  # noqa: E402
from playwright.sync_api import sync_playwright  # noqa: E402

ap = argparse.ArgumentParser()
ap.add_argument("--chrome", help="executável do Chrome (padrão: o do Playwright)")
ap.add_argument("--build", type=Path, default=RAIZ / "build")
ap.add_argument("--saida", type=Path, default=Path(tempfile.mkdtemp()))
ap.add_argument("--fvt", type=Path, help="célula (padrão: matriz_fibra_orig.fvt, 3 x 3)")
args = ap.parse_args()
args.saida.mkdir(parents=True, exist_ok=True)

FVT = args.fvt or RAIZ / "python" / "casos" / "regressao" / "malhas_fvt" / "matriz_fibra_orig.fvt"
FAKE = (Path(__file__).parent / "fakepyodide.mjs").read_text()
TEXTO = FVT.read_text(encoding="utf-8")


def cinco(x):  # mesmo arredondamento da tela (5 algarismos significativos)
    return f"{float(f'{x:.5g}'):g}".replace("-", "−")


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
textos = {}
with sync_playwright() as p:
    b = p.chromium.launch(executable_path=args.chrome, args=["--no-sandbox"]) if args.chrome else p.chromium.launch()
    ctx = b.new_context(viewport={"width": 1440, "height": 900})
    ctx.route("**/pyodide.mjs", lambda rt: rt.fulfill(status=200, headers={
        "Access-Control-Allow-Origin": "*", "Content-Type": "text/javascript"}, body=FAKE))
    ctx.route("http://fakepy.local/**", python)
    pg = ctx.new_page()
    erros = []
    pg.on("pageerror", lambda e: erros.append(str(e)))
    pg.on("console", lambda m: m.type == "error" and erros.append(m.text))
    pg.goto(url)
    pg.wait_for_timeout(1500)
    pg.set_input_files("input[type=file]", str(FVT))
    pg.wait_for_timeout(1500)
    # área de análise no lugar do modelo, sem nada abaixo da dobra
    area_antes = pg.evaluate("""() => ({ analise: !!document.querySelector('.fv-ws'),
        modelo: getComputedStyle(document.querySelector('.mg')).display !== 'none',
        sobra: document.documentElement.scrollHeight - window.innerHeight })""")
    pg.get_by_role("button", name="Run FVDAM", exact=True).click()
    pg.wait_for_selector("#fvdam-results", timeout=15000)
    pg.wait_for_timeout(500)
    pg.screenshot(path=str(args.saida / "analise.png"))
    # etapa do modelo volta ao modelo; Results volta à análise
    pg.locator(".wb-step", has_text="Mesh").click()
    pg.wait_for_timeout(300)
    no_modelo = pg.evaluate("""() => ({ analise: !!document.querySelector('.fv-ws'),
        modelo: getComputedStyle(document.querySelector('.mg')).display !== 'none' })""")
    pg.locator(".wb-step", has_text="Results").click()
    pg.wait_for_selector("#fvdam-results", timeout=5000)
    atual = pg.locator(".wb-step[aria-current='step']").inner_text()
    pg.get_by_role("tab", name="Step by step").click()
    pg.wait_for_selector("text=Python core ·", timeout=15000)
    pg.wait_for_timeout(800)
    textos[1] = pg.locator(".sbs").inner_text()
    n_celulas = pg.locator(".sbs-cell").count()
    n_erros_tex = pg.locator(".katex-error").count()
    # equações e valores: nada cortado na vertical (a rolagem é só horizontal)
    cortados = pg.evaluate(
        "[...document.querySelectorAll('.sbs-scroll')].filter(e => e.scrollHeight > e.clientHeight + 1).length")
    # tabelas com grade
    borda = pg.evaluate("getComputedStyle(document.querySelector('.sbs-table td')).borderLeftWidth")
    # todo termo marcado recebe o mouse no seu centro (camadas do KaTeX não podem cobri-lo)
    alvo = pg.evaluate("""() => {
        const falhas = [];
        let total = 0;
        for (const el of document.querySelectorAll('.sbs [data-sym]')) {
            if (el.parentElement.closest('[data-sym]')) continue;  // termo dentro de termo
            if (el.closest('details:not([open])')) continue;  // bloco recolhido
            el.scrollIntoView({ block: 'center', inline: 'center' });
            const r = el.getBoundingClientRect();
            if (r.width < 1 || r.height < 1) continue;  // dentro de <details> fechado
            const x = r.left + r.width / 2, y = r.top + r.height / 2;
            const caixa = el.closest('.sbs-scroll')?.getBoundingClientRect();
            if (caixa && (x < caixa.left || x > caixa.right)) continue;  // fora da rolagem horizontal
            total++;
            const hit = document.elementFromPoint(x, y);
            if (!hit || !el.contains(hit)) falhas.push(el.dataset.sym + ' -> ' + (hit ? hit.className : 'null'));
        }
        return { total, falhas };
    }""")
    # C44 na última linha de C_in (eq. 29): o caso relatado
    pg.locator(".sbs-cell").first.locator("[data-sym='C44']").first.hover(timeout=3000)
    pg.wait_for_selector(".sbs-tip", timeout=3000)
    dica_c44 = pg.locator(".sbs-tip").inner_text()
    pg.mouse.move(5, 5)
    # tooltip de um termo e lista de símbolos da célula
    pg.locator(".sbs-cell").nth(4).locator("[data-sym='K']").first.hover()
    pg.wait_for_selector(".sbs-tip", timeout=3000)
    dica = pg.locator(".sbs-tip").inner_text()
    pg.locator(".sbs-cell").nth(4).locator("[data-sym='K']").first.screenshot(path=str(args.saida / "termo_K.png"))
    pg.screenshot(path=str(args.saida / "tooltip.png"))
    pg.mouse.move(5, 5)
    pg.locator(".sbs-cell").first.get_by_text("Symbols in this step").click()
    n_simbolos = pg.locator(".sbs-cell").first.locator(".sbs-gloss-row").count()
    pg.locator(".sbs-cell").first.screenshot(path=str(args.saida / "celula1.png"))
    pg.locator(".sbs").screenshot(path=str(args.saida / "passo_a_passo_q1.png"))
    botao = pg.locator(".sbs-jump button").last
    q2 = int(botao.inner_text().rsplit("=", 1)[1].strip(" )"))
    botao.click()
    pg.wait_for_function(f"document.querySelector('#sbs-2')?.textContent.includes('subvolume {q2}')", timeout=15000)
    pg.wait_for_timeout(800)
    textos[q2] = pg.locator(".sbs").inner_text()
    pg.locator(".sbs").screenshot(path=str(args.saida / f"passo_a_passo_q{q2}.png"))
    pg.locator(".fv-view-tabs").scroll_into_view_if_needed()
    pg.evaluate("window.scrollBy(0, -80)")
    pg.screenshot(path=str(args.saida / "passo_a_passo_janela.png"))
    pg.get_by_role("tab", name="Results").click()
    pg.wait_for_selector("#fvdam-results", timeout=5000)
    b.close()
srv.shutdown()

assert not erros, erros
assert n_celulas == 10, n_celulas
assert area_antes["analise"] and not area_antes["modelo"], area_antes
assert area_antes["sobra"] <= 2, f"conteúdo abaixo da dobra: {area_antes['sobra']} px"
assert no_modelo["modelo"] and not no_modelo["analise"], no_modelo
assert "Results" in atual, atual
assert n_erros_tex == 0, f"{n_erros_tex} equações com erro do KaTeX"
assert cortados == 0, f"{cortados} equações cortadas na vertical"
assert borda == "1px", borda
assert "Local stiffness matrix" in dica, dica
assert "C₂₃₂₃" in dica_c44, dica_c44
assert not alvo["falhas"], f"{len(alvo['falhas'])} de {alvo['total']} termos não recebem o mouse: {alvo['falhas'][:10]}"
assert n_simbolos == 11, n_simbolos
for q, texto in textos.items():
    d = web.passo_a_passo_texto(TEXTO, q)
    esperado = [cinco(d["K_in"][0][0]), cinco(d["A"][1][1]), cinco(d["Jinv"][0][0]), cinco(d["Cstar"][1][1])]
    faltam = [v for v in esperado if v not in texto]
    assert not faltam, f"q = {q}: não achei {faltam} na tela"
    assert "Gattu et al. (2008)" in texto and "nucleo.py" in texto
print(f"OK ({FVT.name}): análise no lugar do modelo (sem rolagem da página) e troca pelas etapas; 10 células, sem erro do KaTeX nem equação cortada, tabelas com grade, "
      f"{alvo['total']} termos com tooltip alcançável (C44 incluído), "
      f"lista de símbolos; valores de q = {sorted(textos)} iguais ao pacote; telas em {args.saida}")
