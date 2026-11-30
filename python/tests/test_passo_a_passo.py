"""Passo a passo da formulação (homogeneizar(detalhe=q) e web.passo_a_passo_texto)."""

import json
from pathlib import Path

import numpy as np
import pytest

from fvdam.malha import ler
from fvdam.nucleo import homogeneizar
from fvdam.web import passo_a_passo_texto

REG = Path(__file__).resolve().parents[1] / "casos" / "regressao"
FIBRA = REG / "malhas_fvt" / "matriz_fibra_orig.fvt"  # 3 x 3, fibra no centro


def test_detalhe_nao_muda_o_resultado():
    m = ler(FIBRA)
    base = homogeneizar(m)
    com = homogeneizar(m, detalhe=4)
    np.testing.assert_array_equal(base.C, com.C)
    np.testing.assert_array_equal(base.concentracao, com.concentracao)
    assert base.detalhe is None and com.detalhe["q"] == 5


def test_relacoes_entre_os_passos():
    m = ler(FIBRA)
    for q in range(m.n_subvolumes):
        d = homogeneizar(m, detalhe=q).detalhe
        # eq. (12): J̄⁻¹ = (1/A7) [[A6, −A4], [−A3, A1]]
        Jr = np.array([[d["A6"], -d["A4"]], [-d["A3"], d["A1"]]]) / d["A7"]
        np.testing.assert_allclose(d["Jinv"], Jr)
        # Apêndice, com C44 (= C2323) no segundo termo de Φ11, como pede a eq. (16)
        J = d["Jinv"]
        C = d["C"]
        phi11 = C[1, 1] * (J[0, 0] ** 2 + J[0, 1] ** 2) + C[3, 3] * (J[1, 0] ** 2 + J[1, 1] ** 2)
        assert d["Phi_in"][0, 0] == pytest.approx(phi11)
        # eq. (31): K = Ā B̄
        np.testing.assert_allclose(d["K_in"], d["Abar_in"] @ d["Bbar_in"])
        np.testing.assert_allclose(d["K_out"], d["Abar_out"] @ d["Bbar_out"])


def test_soma_dos_termos_da_eq_36_da_c_estrela():
    m = ler(FIBRA)
    soma = np.zeros((6, 6))
    pesos = 0.0
    for q in range(m.n_subvolumes):
        d = homogeneizar(m, detalhe=q).detalhe
        soma += d["peso"] * d["CA"]
        pesos += d["peso"]
    assert pesos == pytest.approx(1.0)
    np.testing.assert_allclose(soma, d["Cstar_nucleo"], rtol=1e-12, atol=1e-12)
    # o C* final é a soma com o espelhamento de y3 desfeito (R C*_nucleo R)
    R = np.diag([1.0, 1.0, 1.0, -1.0, -1.0, 1.0])
    np.testing.assert_allclose(R @ soma @ R, homogeneizar(m).C, rtol=1e-12, atol=1e-12)
    np.testing.assert_allclose(d["Cstar"], homogeneizar(m).C, rtol=1e-12, atol=1e-12)


def test_texto_serializavel_e_base_1():
    out = passo_a_passo_texto(FIBRA.read_text(encoding="utf-8"), subvolume=5)
    json.dumps(out)
    assert out["q"] == 5 and out["rotulo"] == "Fiber"
    assert len(out["A_diag"]) == 9 and len(out["K_in"]) == 8
    assert min(min(f) for f in [out["faces"]]) >= 1


def test_subvolume_fora_da_malha():
    with pytest.raises(ValueError):
        passo_a_passo_texto(FIBRA.read_text(encoding="utf-8"), subvolume=10)


def test_dados_das_figuras():
    m = ler(FIBRA)
    d = homogeneizar(m, detalhe=0).detalhe
    C = homogeneizar(m).C
    # a soma das contribuições das fases é a diagonal de C*
    np.testing.assert_allclose(d["contrib_fases"].sum(axis=0), np.diag(C), rtol=1e-12)
    assert d["poligonos"].shape == (m.n_subvolumes, 4, 2)
    e = d["esparsidade"]
    assert e["n"] == d["global"]["gl_in"] and len(e["celulas"]) > 0
    assert e["celulas"].max() < e["B"]

def test_espelhamento_desfeito_em_celula_sem_simetria():
    """Camadas inclinadas: a soma da eq. (36) fica no referencial do núcleo (y3 espelhado) e o
    C* final, no do arquivo; os acoplamentos com um índice 3 trocam de sinal entre os dois."""
    from fvdam.ajustada import montar
    from fvdam.malha import Material
    from solucoes_exatas import Inclinado

    mats = [Material(id=1, E=1000.0, nu=0.2), Material(id=2, E=10.0, nu=0.35)]
    d = homogeneizar(montar([Inclinado(1.0, 1.0, 4, 4, 1)], 1, 1, mats), detalhe=0).detalhe
    R = np.diag([1.0, 1.0, 1.0, -1.0, -1.0, 1.0])
    np.testing.assert_allclose(d["Cstar"], R @ d["Cstar_nucleo"] @ R, rtol=1e-12, atol=1e-12)
    assert d["Cstar"][1, 3] > 0 > d["Cstar_nucleo"][1, 3]  # camadas subindo para a direita: C2223 > 0
