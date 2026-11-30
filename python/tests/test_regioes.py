"""Malha ajustada de retângulos e círculos (fvdam.ajustada.celula_de_regioes, A45)."""

import json
import math
from pathlib import Path

import numpy as np
import pytest

from fvdam.ajustada import celula_de_inclusoes, celula_de_regioes, celula_hexagonal, fracoes
from fvdam.malha import Material, ler_json
from fvdam.nucleo import homogeneizar
from fvdam.web import malha_regioes
from solucoes_exatas import laminado_exato

FIBRA = [Material(id=1, E=7000, nu=0.3), Material(id=2, E=70000, nu=0.22)]
REG = Path(__file__).resolve().parents[1] / "casos" / "regressao" / "malhas_json"


def erro(C, ref):
    return float(np.abs(C - ref).max() / np.abs(ref).max())


def rect(x, y, w, h, m):
    return dict(x=x, y=y, largura=w, altura=h, material=m)


@pytest.mark.parametrize("n", [1, 3])
@pytest.mark.parametrize("normal", [1, 2])
def test_laminado_de_retangulos_exato(n, normal):
    mats = [Material(id=1, E=1000, nu=0.3), Material(id=2, E=10, nu=0.35)]
    if normal == 2:  # camadas empilhadas em x3
        regs = [rect(0, 0, 1, 0.3, 0), rect(0, 0.3, 1, 0.7, 1)]
    else:
        regs = [rect(0, 0, 0.3, 1, 0), rect(0.3, 0, 0.7, 1, 1)]
    C = homogeneizar(celula_de_regioes(1, 1, regs, [], mats, n=n)).C
    ex = laminado_exato([m.rigidez() for m in mats], [0.3, 0.7], normal)
    assert erro(C, ex) < 1e-12


@pytest.mark.parametrize("nome", ["alvenaria_1", "alvenaria_6"])
def test_so_retangulos_igual_a_malha_de_regioes(nome):
    """Com só retângulos e n = divisões por região, é a malha de regiões do app."""
    d = json.loads((REG / f"{nome}.json").read_text(encoding="utf-8"))
    ref = ler_json(REG / f"{nome}.json")
    ids = [m["id"] for m in d["materials"]]
    regs = [rect(r["x"], r["y"], r["width"], r["height"], ids.index(r["materialId"])) for r in d["regions"]]
    per = (d["periodicity"]["horizontal"], d["periodicity"]["vertical"])
    m = celula_de_regioes(d["unitCellWidth"], d["unitCellHeight"], regs, [], ref.materiais,
                          n=int(d["divisionsByRegion"]), periodica=per)
    assert m.n_subvolumes == ref.n_subvolumes
    if all(per):  # o apoio (edges no arquivo) só não importa com as duas direções periódicas
        ref.restricoes[:] = 0
        ref.restricoes[0, :] = 1
        assert erro(homogeneizar(m).C, homogeneizar(ref).C) < 1e-10


def test_um_circulo_igual_a_celula_de_inclusoes():
    r = math.sqrt(0.35 / math.pi)
    novo = celula_de_regioes(1, 1, [rect(0, 0, 1, 1, 0)], [dict(cx=0.5, cy=0.5, raio=r, material=1)], FIBRA, n=16)
    velho = celula_de_inclusoes(1, 1, [dict(cx=0.5, cy=0.5, raio=r, material=1)], 0, FIBRA, n=16)
    assert novo.n_subvolumes == velho.n_subvolumes
    assert erro(homogeneizar(novo).C, homogeneizar(velho).C) < 1e-9


def test_dois_circulos_no_mesmo_retangulo():
    """Dois círculos na célula 2 × 1: o ladrilho é dividido entre eles; C* = o da célula 1 × 1."""
    circ = [dict(cx=0.5, cy=0.5, raio=0.2, material=1), dict(cx=1.5, cy=0.5, raio=0.2, material=1)]
    m = celula_de_regioes(2, 1, [rect(0, 0, 2, 1, 0)], circ, FIBRA, n=12)
    um = celula_de_inclusoes(1, 1, [circ[0]], 0, FIBRA, n=12)
    assert erro(homogeneizar(m).C, homogeneizar(um).C) < 1e-12


def test_circulo_dentro_de_grade_de_retangulos():
    regs = [rect(x, y, 1 / 3, 1 / 3, 0) for x in (0, 1 / 3, 2 / 3) for y in (0, 1 / 3, 2 / 3)]
    m = celula_de_regioes(1, 1, regs, [dict(cx=0.5, cy=0.5, raio=0.12, material=1)], FIBRA, n=16)
    assert fracoes(m)[1] == pytest.approx(math.pi * 0.12**2, rel=1e-9)
    ref = celula_de_inclusoes(1, 1, [dict(cx=0.5, cy=0.5, raio=0.12, material=1)], 0, FIBRA, n=32)
    assert erro(homogeneizar(m).C, homogeneizar(ref).C) < 1e-4


def test_circulos_atravessando_a_borda_hexagonal():
    h = math.sqrt(3)
    circ = [dict(cx=0.5, cy=h / 2, raio=0.3, material=1), dict(cx=0, cy=0, raio=0.3, material=1)]
    m = celula_de_regioes(1, h, [], circ, FIBRA, n=12, material_fundo=0)
    assert erro(homogeneizar(m).C, homogeneizar(celula_hexagonal(1, [(0.3, 1)], 0, FIBRA, n=12)).C) < 1e-12


def test_material_homogeneo_com_circulo_e_retangulos():
    mats = [Material(id=1, E=2000, nu=0.25), Material(id=2, E=2000, nu=0.25)]
    regs = [rect(0, 0, 0.6, 1, 0), rect(0.6, 0, 0.4, 1, 1)]
    m = celula_de_regioes(1, 1, regs, [dict(cx=0.3, cy=0.5, raio=0.2, material=1)], mats, n=6)
    assert erro(homogeneizar(m).C, mats[0].rigidez()) < 1e-12


def test_circulo_cortado_por_borda_de_regiao():
    regs = [rect(0, 0, 0.45, 1, 0), rect(0.45, 0, 0.55, 1, 0)]
    with pytest.raises(ValueError, match="crosses a rectangle edge"):
        celula_de_regioes(1, 1, regs, [dict(cx=0.5, cy=0.5, raio=0.2, material=1)], FIBRA, n=8)
    regs = [rect(0, 0, 0.5, 1, 0), rect(0.5, 0, 0.5, 1, 0)]
    with pytest.raises(ValueError, match="center on a rectangle edge"):
        celula_de_regioes(1, 1, regs, [dict(cx=0.5, cy=0.5, raio=0.2, material=1)], FIBRA, n=8)


def test_celula_nao_coberta():
    with pytest.raises(ValueError, match="not in any rectangle"):
        celula_de_regioes(1, 1, [rect(0, 0, 0.5, 1, 0)], [], FIBRA, n=2)


def test_sem_periodicidade_vertical_camada_livre():
    """Sem periodicidade em x3, topo e fundo ficam livres: E33, G13 e G23 saem zero."""
    m = celula_de_regioes(1, 1, [rect(0, 0, 1, 1, 0)], [dict(cx=0.5, cy=0.5, raio=0.2, material=1)],
                          FIBRA, n=8, periodica=(True, False))
    p = homogeneizar(m).propriedades
    assert abs(p["E33"]) < 1e-6 * p["E22"] and abs(p["G13"]) < 1e-6 * p["G12"] and abs(p["G23"]) < 1e-6 * p["G12"]


def test_apoio_na_face_central_da_borda_inferior():
    m = celula_de_regioes(2, 1, [rect(0, 0, 2, 1, 0)], [], FIBRA, n=4)
    presas = np.flatnonzero(m.restricoes.any(axis=1))
    assert len(presas) == 1
    p = m.nos_xy[m.elem_nos]
    pm = [0.5 * (p[j, q] + p[j, (q + 1) % 4]) for j in range(m.n_subvolumes) for q in range(4)
          if m.elem_faces[j, q] == presas[0]]
    assert abs(pm[0][1]) < 1e-12 and abs(pm[0][0] - 1.0) <= 0.25 + 1e-12


def test_web_malha_regioes():
    e = {"largura": 10, "altura": 10, "n": 4, "idsMateriais": ["m", "f"],
         "regioes": [{"x": 0, "y": 0, "largura": 10, "altura": 10, "material": "m"}],
         "circulos": [{"cx": 5, "cy": 5, "raio": 1.5, "material": "f"}],
         "materialFundo": None, "periodica": [True, True]}
    s = malha_regioes(json.dumps(e))
    assert set(s) >= {"nodes", "faces", "elements", "elementsFaces", "correctedFacesIds", "supportedFaces",
                      "elementMaterials", "n_subvolumes", "fracoes"}
    assert len(s["supportedFaces"]) >= 1
    assert s["fracoes"]["f"] == pytest.approx(math.pi * 1.5**2 / 100, rel=1e-9)
