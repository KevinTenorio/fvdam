"""Verificação do núcleo contra soluções exatas e casos publicados (A06).

Os mesmos casos da tabela de verificação do artigo, em versão rápida. Todos com as
opções padrão do núcleo: uma face presa (só tira o corpo rígido), faces repetidas
somadas e C* no referencial do arquivo (espelhamento de y3 desfeito).
"""

import math

import numpy as np
import pytest

from fvdam.ajustada import Ladrilho, celula_quadrada, montar
from fvdam.malha import Material
from fvdam.material import rigidez_isotropica, rigidez_ortotropica
from fvdam.nucleo import homogeneizar
from solucoes_exatas import (
    E_nu,
    Grade,
    Inclinado,
    fracao,
    girar_x1,
    hill_mesmo_G,
    inverter_orientacao,
    laminado_exato,
    refinar,
)

RAZOES = [1, 10, 100]


def _erro(C, ex):
    return np.abs(C - ex).max() / np.abs(ex).max()


def _iso(E, nu):
    return [Material(id=1, E=E[0], nu=nu[0]), Material(id=2, E=E[1], nu=nu[1])]


def _laminado(mats, fr, normal, n=3):
    if normal == 2:  # camadas horizontais (normal y3)
        lads = [Ladrilho(0, 0, 1, fr, [], 0, n=n), Ladrilho(0, fr, 1, 1 - fr, [], 1, n=n)]
    else:  # camadas verticais (normal y2)
        lads = [Ladrilho(0, 0, fr, 1, [], 0, n=n), Ladrilho(fr, 0, 1 - fr, 1, [], 1, n=n)]
    return montar(lads, 1, 1, mats)


# ---------------------------------------------------------------- exatos em qualquer malha


@pytest.mark.parametrize("razao", RAZOES)
@pytest.mark.parametrize("normal", [1, 2])
@pytest.mark.parametrize("fr", [0.5, 0.2])
def test_laminado_isotropico_exato(razao, normal, fr):
    E, nu = (1000.0, 1000.0 / razao), (0.2, 0.35)
    res = homogeneizar(_laminado(_iso(E, nu), fr, normal))
    ex = laminado_exato([rigidez_isotropica(E[0], nu[0]), rigidez_isotropica(E[1], nu[1])], [fr, 1 - fr], normal)
    assert _erro(res.C, ex) < 1e-12


A = dict(E1=276.0, E2=19.5, E3=15.0, nu12=0.28, nu13=0.25, nu23=0.4, G12=70.0, G13=50.0, G23=5.74)
B = dict(E1=10.0, E2=6.0, E3=4.0, nu12=0.3, nu13=0.25, nu23=0.35, G12=3.0, G13=2.0, G23=1.5)


@pytest.mark.parametrize("razao", RAZOES)
@pytest.mark.parametrize("normal", [1, 2])
def test_laminado_ortotropico_exato(razao, normal):
    Bz = {k: (v * 27.6 / razao if k[0] in "EG" else v) for k, v in B.items()}  # E1(A)/E1(B) = razão
    mats = [Material(id=1, ortotropicas=A), Material(id=2, ortotropicas=Bz)]
    res = homogeneizar(_laminado(mats, 0.5, normal))
    ex = laminado_exato([rigidez_ortotropica(**A), rigidez_ortotropica(**Bz)], [0.5, 0.5], normal)
    assert _erro(res.C, ex) < 1e-12


@pytest.mark.parametrize("razao", RAZOES)
@pytest.mark.parametrize("sinal", [1, -1])
@pytest.mark.parametrize("W,H", [(1.0, 1.0), (1.0, 0.5)])
@pytest.mark.parametrize("orientacao", ["horaria", "anti-horaria"])
def test_laminado_inclinado_exato_com_acoplamentos_no_sinal_certo(razao, sinal, W, H, orientacao):
    """Camadas que sobem para a direita (sinal +1) dão C2223 > 0, com y3 para cima.

    Testa o espelhamento de y3 do núcleo nas duas orientações de numeração dos subvolumes
    (o gerador do app numera no sentido horário; as malhas `*_orig` antigas, no anti-horário).
    """
    E, nu = (1000.0, 1000.0 / razao), (0.2, 0.35)
    malha = montar([Inclinado(W, H, 4, 4, sinal)], W, H, _iso(E, nu))
    if orientacao == "anti-horaria":
        malha = inverter_orientacao(malha)
    res = homogeneizar(malha)
    Cl = laminado_exato([rigidez_isotropica(E[0], nu[0]), rigidez_isotropica(E[1], nu[1])], [0.5, 0.5], 2)
    ex = girar_x1(Cl, sinal * math.atan2(H, W))
    assert _erro(res.C, ex) < 1e-12
    if razao > 1:
        assert np.sign(res.C[1, 3]) == sinal


def test_concentracao_no_referencial_do_arquivo():
    """C* = média de C·A com as matrizes de concentração devolvidas (espelhamento desfeito)."""
    malha = montar([Inclinado(1.0, 1.0, 4, 4, 1)], 1, 1, _iso((1000.0, 10.0), (0.2, 0.35)))
    res = homogeneizar(malha)
    p = malha.nos_xy[malha.elem_nos]
    a = 0.5 * np.abs(np.sum(p[:, :, 0] * np.roll(p[:, :, 1], -1, 1) - np.roll(p[:, :, 0], -1, 1) * p[:, :, 1], axis=1))
    C = np.array([m.rigidez() for m in malha.materiais])[malha.elem_material]
    np.testing.assert_allclose(np.einsum("e,eij,ejk->ik", a / a.sum(), C, res.concentracao), res.C, atol=1e-9 * np.abs(res.C).max())


# ---------------------------------------------------------------- montagem e apoio


@pytest.mark.parametrize("normal", [1, 2])
def test_face_repetida_no_mesmo_subvolume_e_somada(normal):
    """Laminado de uma coluna (ou uma linha): a face esquerda e a direita do subvolume são a mesma."""
    E, nu = (1000.0, 10.0), (0.3, 0.3)
    mats = _iso(E, nu)
    h = 0.25
    if normal == 2:
        lads = [Ladrilho(0, j * h, 1, h, [], j % 2, n=1) for j in range(4)]
    else:
        lads = [Ladrilho(j * h, 0, h, 1, [], j % 2, n=1) for j in range(4)]
    malha = montar(lads, 1, 1, mats)
    assert any(len(set(f)) < 4 for f in malha.elem_faces)
    ex = laminado_exato([rigidez_isotropica(E[0], nu[0]), rigidez_isotropica(E[1], nu[1])], [0.5, 0.5], normal)
    assert _erro(homogeneizar(malha).C, ex) < 1e-12
    assert _erro(homogeneizar(malha, faces_repetidas="ts").C, ex) > 0.1  # o modo antigo erra


def test_qualquer_face_presa_da_o_mesmo_resultado():
    """Com periodicidade nas duas direções, prender uma face só tira o corpo rígido."""
    mats = _iso((70000.0, 7000.0), (0.22, 0.30))
    malha = celula_quadrada(1.0, [(math.sqrt(0.35 / math.pi), 0)], 1, mats, n=8)
    C0 = homogeneizar(malha).C
    for f in (7, malha.n_faces // 2, malha.n_faces - 1):
        r = np.zeros_like(malha.restricoes)
        r[f, :] = 1
        malha.restricoes = r
        np.testing.assert_allclose(homogeneizar(malha).C, C0, rtol=0, atol=1e-10 * np.abs(C0).max())


def test_montar_aceita_dois_subvolumes_numa_direcao_periodica():
    """Antes, as duas metades de uma borda dobravam para a mesma face (A06)."""
    malha = montar([Ladrilho(0, 0, 1, 1, [], 0, n=2)], 1, 1, [Material(id=1, E=1000.0, nu=0.3)])
    assert malha.n_faces == 8
    np.testing.assert_allclose(homogeneizar(malha).C, rigidez_isotropica(1000.0, 0.3), atol=1e-9)


# ---------------------------------------------------------------- exatos com convergência


def test_fases_com_o_mesmo_G_convergem_para_hill():
    G, K1, K2 = 400.0, 10000.0, 600.0
    (E1, n1), (E2, n2) = E_nu(K1, G), E_nu(K2, G)
    mats = [Material(id=1, E=E1, nu=n1), Material(id=2, E=E2, nu=n2)]
    erros = []
    for n in (4, 8, 16):
        malha = celula_quadrada(1.0, [(math.sqrt(0.4 / math.pi), 0)], 1, mats, n=n)
        res = homogeneizar(malha)
        ex = hill_mesmo_G(K1, K2, G, fracao(malha))
        assert res.C[3, 3] == pytest.approx(G, rel=1e-12)  # G* = G exato em qualquer malha
        erros.append(_erro(res.C, ex))
    assert erros[0] > erros[1] > erros[2]
    assert erros[2] < 1e-3


def test_tabuleiro_antiplano_converge_para_keller():
    """G12* = G13* = sqrt(G1 G2) (Keller, 1964); converge por baixo, devagar (cantos singulares)."""
    Ga, Gb, nu = 1000.0, 100.0, 0.3
    mats = [Material(id=1, E=2 * Ga * (1 + nu), nu=nu), Material(id=2, E=2 * Gb * (1 + nu), nu=nu)]
    exato = math.sqrt(Ga * Gb)
    g = []
    for n in (8, 16, 32):
        lads = [Ladrilho(0.5 * i, 0.5 * j, 0.5, 0.5, [], (i + j) % 2, n=n) for i in (0, 1) for j in (0, 1)]
        res = homogeneizar(montar(lads, 1, 1, mats))
        assert res.C[5, 5] == pytest.approx(res.C[4, 4], rel=1e-10)
        g.append(res.C[5, 5])
    assert g[0] < g[1] < g[2] < exato
    r = (g[2] - g[1]) / (g[1] - g[0])
    assert g[2] + (g[2] - g[1]) * r / (1 - r) == pytest.approx(exato, rel=5e-3)  # Richardson


# ---------------------------------------------------------------- casos publicados


def test_alvenaria_almeida_lourenco_2019():
    """Almeida & Lourenço (2019), exemplo 1 (dados de Mistler et al., 2007): MSG e MEF em
    estado plano generalizado dão E1 = 7971, E2 = 6810, ν12 = 0,165, G12 = 2584 MPa."""

    def material(x, y):
        if y < 5 or 40 < y < 45:
            return 1
        if 5 < y < 40:
            return 1 if 110 < x < 115 else 0
        return 1 if 52.5 < x < 57.5 else 0

    grade = Grade(refinar([0, 52.5, 57.5, 110, 115], 2.5), refinar([0, 5, 40, 45, 80], 2.5), material)
    res = homogeneizar(montar([grade], 115.0, 80.0, _iso((10000.0, 2000.0), (0.15, 0.25))))
    p = res.propriedades  # direção 1 do artigo = y2, direção 2 = y3
    assert p["E22"] == pytest.approx(7971, rel=2e-3)
    assert p["E33"] == pytest.approx(6810, rel=2e-3)
    assert p["v23"] == pytest.approx(0.165, abs=1e-3)
    assert p["G23"] == pytest.approx(2584, rel=2e-3)


@pytest.mark.parametrize("vf,tol", [(0.35, 3e-3), (0.3491, 1e-3)])
def test_fibra_drago_pindera_2007(vf, tol):
    """Drago & Pindera (2007), Tabela 2 (MEF periódico, Vf = 0,35). Com Vf = 0,3491, a
    fração que reproduz o E11 da referência, todas caem a ≤ 0,05% (≤ 0,02% com n = 48)."""
    ref = dict(E11=29005, E22=13167, G12=4892, G23=4172, v12=0.2666, v23=0.3116)
    malha = celula_quadrada(1.0, [(math.sqrt(vf / math.pi), 0)], 1, _iso((70000.0, 7000.0), (0.22, 0.30)), n=32)
    p = homogeneizar(malha).propriedades
    for k, v in ref.items():
        assert p[k] == pytest.approx(v, rel=tol), k
