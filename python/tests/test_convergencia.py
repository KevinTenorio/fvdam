"""Estudo de convergência de malha (fvdam.convergencia)."""

import math

import pytest

from fvdam.convergencia import CONSTANTES, analisar
from fvdam.web import convergencia_texto


def _malhas(valores_por_nivel):
    return [
        {"nivel": n, "n_subvolumes": 7 * n * n, "propriedades": dict(zip(CONSTANTES, v))}
        for n, v in valores_por_nivel
    ]


def test_ordem_e_extrapolado_exatos_numa_sequencia_sintetica():
    # v(h) = v0 + C h^p, h = 1/n: Richardson recupera p e v0 exatamente
    v0 = [10.0, 2.0, 3.0, 1.0, 1.5, 1.6, 0.3, 0.25, 0.2]
    C = [5.0, -3.0, 2.0, 1.0, -4.0, 0.5, 0.2, -0.1, 0.05]
    for p_exato in (1.0, 2.0, 3.0):
        seq = [(n, [a + c * (1 / n) ** p_exato for a, c in zip(v0, C)]) for n in (8, 16, 32)]
        r = analisar(_malhas(seq), criterio=1e-12)
        for j, c in enumerate(CONSTANTES):
            assert r["ordem"][c] == pytest.approx(p_exato, rel=1e-9)
            assert r["extrapolado"][c] == pytest.approx(v0[j], rel=1e-12)


def test_razao_diferente_de_dois():
    seq = [(n, [1 + 1 / n**2] * 9) for n in (4, 12, 36)]
    r = analisar(_malhas(seq), criterio=1e-12, razao=3)
    assert r["ordem"]["E11"] == pytest.approx(2.0, rel=1e-9)
    assert r["extrapolado"]["E11"] == pytest.approx(1.0, rel=1e-12)


def test_constante_que_nao_muda_e_oscilacao_nao_tem_ordem():
    base = [1.0] * 9
    seq = [(8, base), (16, base), (32, [1.0] * 8 + [1.0 + 1e-3])]
    r = analisar(_malhas(seq), criterio=1e-2)
    assert r["ordem"]["E11"] is None
    assert r["extrapolado"]["E11"] == 1.0
    osc = [(8, [1.0] * 9), (16, [1.01] * 9), (32, [1.005] * 9)]
    r = analisar(_malhas(osc), criterio=1e-6)
    assert all(p is None for p in r["ordem"].values())
    assert r["extrapolado"]["E22"] == 1.005


def test_convergida_e_a_primeira_confirmada_pela_seguinte():
    seq = [(n, [1 + 1 / n**2] * 9) for n in (2, 4, 8, 16, 32)]
    # variações: 2→4 ≈ 15%, 4→8 ≈ 4,4%, 8→16 ≈ 1,2%, 16→32 ≈ 0,29%
    r = analisar(_malhas(seq), criterio=5e-3)
    assert r["convergida"] == 3
    assert r["trio"] == [1, 2, 3]
    r = analisar(_malhas(seq), criterio=1e-4)
    assert r["convergida"] is None
    assert r["trio"] == [2, 3, 4]


def test_menos_de_tres_malhas():
    r = analisar(_malhas([(8, [1.0] * 9), (16, [1.0] * 9)]))
    assert r["convergida"] == 0
    assert r["trio"] is None and r["extrapolado"] is None and r["ordem"] == {}
    assert r["variacao"][0] is None and r["maior_variacao"][1]["valor"] == 0


def test_criterio_invalido():
    with pytest.raises(ValueError):
        analisar(_malhas([(8, [1.0] * 9)]), criterio=0)


# Caso 1 de Sertse et al. (2017), malha ajustada, apoio de uma face: valores do app
# (n = 8, 16, 32, 64), como na análise manual de 2026-11-29.
SERTSE_CASO1 = [
    (8, [167.515, 10.6330, 10.6242, 3.32326, 6.34711, 6.35723, 0.60304, 0.312138, 0.312225]),
    (16, [167.516, 10.6689, 10.6673, 3.33575, 6.39049, 6.39314, 0.60102, 0.312138, 0.312157]),
    (32, [167.516, 10.6761, 10.6756, 3.33874, 6.39999, 6.40120, 0.60066, 0.312137, 0.312146]),
    (64, [167.516, 10.6784, 10.6784, 3.33969, 6.40327, 6.40366, 0.60053, 0.312136, 0.312141]),
]


def test_reproduz_a_analise_manual_do_caso_1_de_sertse():
    r = analisar(_malhas(SERTSE_CASO1), criterio=1e-3)
    assert [round(100 * m["valor"], 2) for m in r["maior_variacao"][1:]] == [0.68, 0.15, 0.05]
    assert [m["constante"] for m in r["maior_variacao"][1:]] == ["G13"] * 3
    assert r["convergida"] == 2  # n = 32
    assert r["trio"] == [0, 1, 2]  # 8-16-32
    esperado = {"E22": 10.6779, "E33": 10.6776, "G23": 3.33969, "G13": 6.40265, "G12": 6.40354, "v23": 0.60057}
    for c, v in esperado.items():
        assert r["extrapolado"][c] == pytest.approx(v, abs=6e-5 * abs(v))
    # segunda ordem nos módulos (os ν daqui têm só 6 algarismos: p mais ruidoso)
    for c in ("E22", "E33", "G23", "G13", "G12"):
        assert 2.0 < r["ordem"][c] < 2.5
    assert r["ordem"]["E11"] is None  # E1 não muda
    lo, hi = r["ordem_faixa"]
    assert 2.0 < lo and hi < 2.5
    assert "v13" not in r["ordem_relevantes"]
    # n = 32 a menos de 0,05% do extrapolado
    assert max(abs(x) for x in r["dif_extrapolado"][2].values()) < 5e-4
    assert r["simetria"][0]["E22/E33"] == pytest.approx(10.6330 / 10.6242 - 1)


def test_ponto_de_entrada_do_navegador():
    import json

    texto = json.dumps({"malhas": _malhas(SERTSE_CASO1), "criterio": 1e-3, "razao": 2})
    r = convergencia_texto(texto)
    assert r["convergida"] == 2
    assert isinstance(r["extrapolado"]["G13"], float)
    assert math.isnan(r["extrapolado"]["G13"]) is False
