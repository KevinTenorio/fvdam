"""Fases ortotrópicas: entrada, verificação da rigidez e soluções exatas.

Os testes de laminado usam a solução exata de um laminado periódico (camadas planas,
interface normal a y2 ou a y3): na direção normal n, as trações σnn, σn1 e σn(t) são
contínuas; as deformações no plano das camadas também. Com fases ortotrópicas de
C1313 ≠ C1212 ≠ C2323, esses testes pegam os dois erros do núcleo TypeScript (`phiIn[0,0]`
e a troca de γ12/γ13 no antiplano).
"""

import copy
import json
from pathlib import Path

import numpy as np
import pytest

from fvdam.malha import Material, gerar_fvt, ler_fvt_texto
from fvdam.material import (
    CONSTANTES_ORTOTROPICAS,
    flexibilidade_ortotropica,
    rigidez_isotropica,
    rigidez_ortotropica,
    verificar_ortotropia_alinhada,
)
from fvdam.nucleo import constantes_engenharia, homogeneizar

REG = Path(__file__).resolve().parents[1] / "casos" / "regressao" / "malhas_json"

FASE_A = dict(E1=12000.0, E2=3000.0, E3=5000.0, nu12=0.30, nu13=0.25, nu23=0.35, G12=1500.0, G13=2200.0, G23=900.0)
FASE_B = dict(E1=40000.0, E2=8000.0, E3=11000.0, nu12=0.20, nu13=0.22, nu23=0.30, G12=4000.0, G13=3100.0, G23=2600.0)


def _json(nome):
    return json.loads((REG / f"{nome}.json").read_text(encoding="utf-8"))


def _com_fases(dados, fase_por_regiao, fases):
    """Troca os materiais do .json por `fases` (dicts ortotrópicos ou (E, nu))."""
    d = copy.deepcopy(dados)
    base = d["materials"][0]
    d["materials"] = []
    for k, f in enumerate(fases):
        m = dict(base, id=f"fase{k}", label=f"Fase {k}")
        if isinstance(f, dict):
            m["orthotropic"] = f
        else:
            m["young"], m["poisson"] = f
        d["materials"].append(m)
    for r in d["regions"]:
        r["materialId"] = f"fase{fase_por_regiao(r)}"
    return d


def _laminado_exato(Cs, fracoes, normal):
    """C* exato de laminado periódico com camadas normais a `normal` (1 = y2, 2 = y3)."""
    t = [normal, 3, 5] if normal == 1 else [normal, 3, 4]  # σ contínuas: nn, 23, n1
    s = [i for i in range(6) if i not in t]  # ε contínuas no plano das camadas
    inv_tt = sum(f * np.linalg.inv(C[np.ix_(t, t)]) for C, f in zip(Cs, fracoes))
    Ctt = np.linalg.inv(inv_tt)
    a = sum(f * np.linalg.inv(C[np.ix_(t, t)]) @ C[np.ix_(t, s)] for C, f in zip(Cs, fracoes))
    b = sum(f * C[np.ix_(s, t)] @ np.linalg.inv(C[np.ix_(t, t)]) for C, f in zip(Cs, fracoes))
    c = sum(
        f * (C[np.ix_(s, s)] - C[np.ix_(s, t)] @ np.linalg.inv(C[np.ix_(t, t)]) @ C[np.ix_(t, s)])
        for C, f in zip(Cs, fracoes)
    )
    Cstar = np.zeros((6, 6))
    Cstar[np.ix_(t, t)] = Ctt
    Cstar[np.ix_(t, s)] = Ctt @ a
    Cstar[np.ix_(s, t)] = (Ctt @ a).T
    Cstar[np.ix_(s, s)] = c + b @ Ctt @ a
    return Cstar


def _fracao_fase0(malha):
    xy = malha.nos_xy[malha.elem_nos]
    x, y = xy[:, :, 0], xy[:, :, 1]
    area = 0.5 * np.abs(np.sum(x * np.roll(y, -1, 1) - np.roll(x, -1, 1) * y, axis=1))
    return area[malha.elem_material == 0].sum() / area.sum()


# ------------------------------------------------------------------ material


def test_rigidez_ortotropica_inverte_a_flexibilidade_e_reproduz_as_constantes():
    C = rigidez_ortotropica(**FASE_A)
    np.testing.assert_allclose(C @ flexibilidade_ortotropica(**FASE_A), np.eye(6), atol=1e-12)
    p = constantes_engenharia(C)
    for k_eng, k_mat in (("E11", "E1"), ("E22", "E2"), ("E33", "E3"), ("v12", "nu12"), ("v13", "nu13"),
                         ("v23", "nu23"), ("G12", "G12"), ("G13", "G13"), ("G23", "G23")):
        assert p[k_eng] == pytest.approx(FASE_A[k_mat], rel=1e-12), k_eng


def test_ortotropica_com_constantes_isotropicas_e_a_isotropica():
    E, nu = 2000.0, 0.2
    G = E / (2 * (1 + nu))
    C = rigidez_ortotropica(E, E, E, nu, nu, nu, G, G, G)
    np.testing.assert_allclose(C, rigidez_isotropica(E, nu), rtol=1e-12)


def test_constantes_invalidas_sao_recusadas():
    ruim = dict(FASE_A, nu23=2.0)
    with pytest.raises(ValueError, match="positiva definida"):
        rigidez_ortotropica(**ruim)


def test_fase_girada_e_recusada():
    C = rigidez_ortotropica(**FASE_A)
    C[1, 3] = C[3, 1] = 100.0  # acoplamento 22–23: fase girada em torno de x1
    with pytest.raises(ValueError, match="alinhados"):
        verificar_ortotropia_alinhada(C)
    with pytest.raises(ValueError, match="alinhados"):
        Material(id=1, C=C).rigidez()


# ------------------------------------------------------------------ leitura


def test_fvt_com_secoes_isotropica_e_ortotropica():
    d = _com_fases(_json("alvenaria_1"), lambda r: 0 if r["x"] < 65 else 1, [FASE_A, (3000.0, 0.2)])
    texto = gerar_fvt(d)
    assert "%MATERIAL.ORTHOTROPIC" in texto and "%MATERIAL.ISOTROPIC" in texto
    m = ler_fvt_texto(texto)
    assert [mat.id for mat in m.materiais] == [1, 2]
    assert not m.materiais[0].isotropico and m.materiais[1].isotropico
    np.testing.assert_allclose(m.materiais[0].rigidez(), rigidez_ortotropica(**FASE_A))
    assert m.materiais[0].rotulo == "Fase 0"


def test_json_so_isotropico_continua_gerando_o_fvt_do_app():
    d = _json("alvenaria_1")
    assert "%MATERIAL.ORTHOTROPIC" not in gerar_fvt(d)


def test_material_com_C_direta():
    d = _com_fases(_json("alvenaria_1"), lambda r: 0 if r["x"] < 65 else 1, [(1.0, 0.2), (1.0, 0.2)])
    m = ler_fvt_texto(gerar_fvt(d))
    CA, CB = rigidez_ortotropica(**FASE_A), rigidez_ortotropica(**FASE_B)
    m.materiais[0].C, m.materiais[1].C = CA, CB
    f = _fracao_fase0(m)
    np.testing.assert_allclose(homogeneizar(m).C, _laminado_exato([CA, CB], [f, 1 - f], 1), rtol=1e-9, atol=1e-6)


# ------------------------------------------------------------------ homogeneização


# Só malhas com periodicidade nas duas direções: com a periodicidade vertical desligada
# (células do NFRCM), nem um material isotrópico homogêneo devolve a própria C, porque as
# faces de cima e de baixo ficam livres (a condição de apoio ainda está em estudo).
@pytest.mark.parametrize("nome", ["alvenaria_1", "alvenaria_3", "alvenaria_4", "matriz_fibra_8", "convergencia_serrilhado"])
def test_celula_homogenea_ortotropica_devolve_a_propria_C(nome):
    d = _com_fases(_json(nome), lambda r: 0, [FASE_A])
    res = homogeneizar(ler_fvt_texto(gerar_fvt(d)))
    np.testing.assert_allclose(res.C, rigidez_ortotropica(**FASE_A), rtol=1e-9, atol=1e-6)


@pytest.mark.parametrize("nome,corte", [("alvenaria_1", 65.0), ("convergencia_serrilhado", 0.5)])
@pytest.mark.parametrize("normal,eixo", [(1, "x"), (2, "y")])
def test_laminado_ortotropico_igual_a_solucao_exata(nome, corte, normal, eixo):
    """Duas camadas ortotrópicas; periodicidade nas duas direções e apoio central."""
    d = _com_fases(_json(nome), lambda r: 0 if r[eixo] < corte else 1, [FASE_A, FASE_B])
    m = ler_fvt_texto(gerar_fvt(d))
    f = _fracao_fase0(m)
    assert 0.2 < f < 0.8
    exato = _laminado_exato([rigidez_ortotropica(**FASE_A), rigidez_ortotropica(**FASE_B)], [f, 1 - f], normal)
    np.testing.assert_allclose(homogeneizar(m).C, exato, rtol=1e-9, atol=1e-6)


@pytest.mark.parametrize("normal,eixo", [(1, "x"), (2, "y")])
def test_laminado_isotropico_tem_G12_e_G13_nos_lugares_certos(normal, eixo):
    """Com camadas normais a y2, G12 é o de Reuss e G13 o de Voigt (e o contrário para y3)."""
    d = _com_fases(_json("alvenaria_1"), lambda r: 0 if r[eixo] < 65 else 1, [(1000.0, 0.25), (10000.0, 0.25)])
    m = ler_fvt_texto(gerar_fvt(d))
    f = _fracao_fase0(m)
    G = np.array([1000.0, 10000.0]) / 2.5
    voigt, reuss = f * G[0] + (1 - f) * G[1], 1 / (f / G[0] + (1 - f) / G[1])
    p = homogeneizar(m).propriedades
    G_normal, G_paralelo = ("G12", "G13") if normal == 1 else ("G13", "G12")
    assert p[G_normal] == pytest.approx(reuss, rel=1e-9)
    assert p[G_paralelo] == pytest.approx(voigt, rel=1e-9)
    assert p["G23"] == pytest.approx(reuss, rel=1e-9)
