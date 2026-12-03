"""Modo nulo do sistema no plano e conferência da solução pelo resíduo (A52).

Com número par de subvolumes por direção periódica, KgIn tem um modo nulo além do corpo
rígido (rotação alternada dos subvolumes). O sistema é consistente e o C* não depende da
componente nesse modo, mas o `splu` pode devolver uma solução com resíduo grande (caso de
duas faixas desiguais com n = 2, que falhava em x86-64). O núcleo confere o resíduo e, se
preciso, resolve de novo. Como a falha depende da plataforma, os testes de recuperação
forçam a falha substituindo o `splu`.
"""

import numpy as np
import pytest
import scipy.sparse.linalg as spla

from fvdam import nucleo
from fvdam.ajustada import celula_de_regioes
from fvdam.malha import Material
from fvdam.material import rigidez_isotropica
from fvdam.nucleo import TOL_RESIDUO, SistemaSingular, homogeneizar
from solucoes_exatas import laminado_exato

EA, NUA, EB, NUB = 11000.0, 0.20, 2200.0, 0.25


def faixas(n, fb=0.2, L=10.0):
    """Faixa B (fração fb) embaixo e A em cima, periódica H+V, malha ajustada com n por ladrilho."""
    regs = [dict(x=0, y=0, largura=L, altura=fb * L, material=1),
            dict(x=0, y=fb * L, largura=L, altura=(1 - fb) * L, material=0)]
    mats = [Material(id=1, E=EA, nu=NUA), Material(id=2, E=EB, nu=NUB)]
    return celula_de_regioes(L, L, regs, [], mats, n=n, periodica=(True, True))


def exato(fb=0.2):
    return laminado_exato([rigidez_isotropica(EA, NUA), rigidez_isotropica(EB, NUB)], [1 - fb, fb], 2)


@pytest.mark.parametrize("n", [1, 2, 3, 4, 5, 6])
@pytest.mark.parametrize("fb", [0.1, 0.2, 0.3])
def test_faixas_com_n_par_e_impar_dao_a_laminacao_exata(n, fb):
    res = homogeneizar(faixas(n, fb))
    np.testing.assert_allclose(res.C, exato(fb), rtol=1e-9, atol=1e-6)
    assert res.solucao["plano"]["residuo"] <= TOL_RESIDUO
    assert res.solucao["antiplano"]["residuo"] <= TOL_RESIDUO


def _matriz_no_plano(malha):
    capturadas = []
    original = spla.splu

    def captura(A, *a, **k):
        capturadas.append(A)
        return original(A, *a, **k)

    nucleo.spla.splu = captura
    try:
        homogeneizar(malha)
    finally:
        nucleo.spla.splu = original
    return capturadas[0].toarray()


@pytest.mark.parametrize("n,modos", [(2, 1), (3, 0), (4, 1)])
def test_modo_nulo_so_com_n_par(n, modos):
    s = np.linalg.svd(_matriz_no_plano(faixas(n)), compute_uv=False)
    assert int(np.sum(s / s[0] < 1e-12)) == modos


def test_componente_no_modo_nulo_nao_muda_o_C(monkeypatch):
    """Soma α·v (v = modo nulo) à solução do plano: o C* não muda."""
    m = faixas(2)
    v = np.linalg.svd(_matriz_no_plano(m))[2][-1]
    original = spla.splu
    ref = homogeneizar(m).C

    class ComModo:
        def __init__(self, A, **k):
            self.lu, self.n = original(A, **k), A.shape[0]

        def solve(self, b):
            x = self.lu.solve(b)
            return x + 100.0 * v[:, None] if self.n == v.size else x

    monkeypatch.setattr(nucleo.spla, "splu", ComModo)
    np.testing.assert_allclose(homogeneizar(m).C, ref, rtol=1e-12, atol=1e-8)


def _splu_que_falha(vezes, modo):
    """splu que falha nas `vezes` primeiras chamadas de cada sistema (lixo ou pivô nulo)."""
    original = spla.splu
    chamadas = {}

    def splu(A, **k):
        chave = A.shape[0]
        chamadas[chave] = chamadas.get(chave, 0) + 1
        if chamadas[chave] <= vezes:
            if modo == "singular":
                raise RuntimeError("Factor is exactly singular")
            lu = original(A, **k)

            class Lixo:
                def solve(self, b):
                    return lu.solve(b) + 1e3

            return Lixo()
        return original(A, **k)

    return splu


@pytest.mark.parametrize("modo", ["lixo", "singular"])
def test_solucao_ruim_e_refeita_com_outra_ordenacao(monkeypatch, modo):
    monkeypatch.setattr(nucleo.spla, "splu", _splu_que_falha(1, modo))
    res = homogeneizar(faixas(2))
    np.testing.assert_allclose(res.C, exato(), rtol=1e-9, atol=1e-6)
    assert res.solucao["plano"]["tentativas"] == 2
    assert res.solucao["plano"]["metodo"].startswith("splu permc_spec=")


def test_ultimo_recurso_norma_minima(monkeypatch):
    monkeypatch.setattr(nucleo.spla, "splu", _splu_que_falha(99, "lixo"))
    res = homogeneizar(faixas(2))
    np.testing.assert_allclose(res.C, exato(), rtol=1e-9, atol=1e-6)
    assert res.solucao["plano"]["metodo"] == "norma mínima (lstsq)"


def test_sem_solucao_precisa_o_nucleo_para_com_erro(monkeypatch):
    monkeypatch.setattr(nucleo.spla, "splu", _splu_que_falha(99, "lixo"))
    monkeypatch.setattr(nucleo, "_MAX_GL_DENSO", 0)
    with pytest.raises(SistemaSingular, match="odd number of subvolumes"):
        homogeneizar(faixas(2))


def test_caminho_padrao_nao_muda_o_resultado():
    """Quando a 1ª tentativa passa, o resultado é bit a bit o do splu direto (como antes da A52)."""
    m = faixas(3)
    res = homogeneizar(m)
    assert res.solucao["plano"]["tentativas"] == 1 and res.solucao["plano"]["metodo"] == "splu"
