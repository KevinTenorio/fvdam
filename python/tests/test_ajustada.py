"""Malhas ajustadas ao contorno (fvdam.ajustada).

Referências externas: casos 1 e 2 do Micromechanics Simulation Challenge (Sertse et al.,
2017, J. Compos. Mater. 52(1), Tabelas 2 e 6): MEF 3D periódico e FVDAM do grupo de Pindera.
"""

import math

import numpy as np
import pytest

from fvdam.ajustada import Ladrilho, celula_hexagonal, celula_quadrada, fracoes, montar, para_fvt
from fvdam.malha import Material, ler_fvt_texto
from fvdam.material import rigidez_ortotropica
from fvdam.nucleo import homogeneizar

CH = ["E1", "E2", "E3", "nu12", "nu13", "nu23", "G12", "G13", "G23"]
o = lambda *v: dict(zip(CH, v))  # noqa: E731
SET1_F = o(276, 19.5, 19.5, 0.28, 0.28, 0.70, 70, 70, 5.74)
SET1_M = o(4.76, 4.76, 4.76, 0.37, 0.37, 0.37, 1.74, 1.74, 1.74)
SET3_F = o(450, 450, 450, 0.17, 0.17, 0.17, 171, 171, 171)
SET3_I = o(5, 5, 5, 0.22, 0.22, 0.22, 2, 2, 2)
SET3_M = o(350, 350, 350, 0.18, 0.18, 0.18, 148, 148, 148)


def mats(*fases):
    return [Material(id=i + 1, ortotropicas=f, rotulo=f"Fase {i + 1}") for i, f in enumerate(fases)]


def props(m):
    p = homogeneizar(m).propriedades
    return {k: p[k] for k in ["E11", "E22", "E33", "G12", "G13", "G23", "v12", "v13", "v23"]}


R_HEX = math.sqrt(0.6 * math.sqrt(3) / (2 * math.pi))  # Vf = 0,60 na célula 1 × √3
RF, RO = math.sqrt(0.6 / math.pi), math.sqrt(0.61 / math.pi)  # fibra 0,60 e interfase 0,01


@pytest.mark.parametrize("celula", ["quadrada", "hexagonal"])
def test_celula_homogenea_devolve_a_propria_C(celula):
    m = (
        celula_quadrada(1.0, [(0.4, 0), (0.42, 1)], 2, mats(SET1_F, SET1_F, SET1_F), n=8)
        if celula == "quadrada"
        else celula_hexagonal(1.0, [(0.4, 0)], 1, mats(SET1_F, SET1_F), n=8)
    )
    C = rigidez_ortotropica(**SET1_F)
    np.testing.assert_allclose(homogeneizar(m).C, C, rtol=1e-12, atol=1e-10 * C.max())


def test_fracoes_de_area_exatas():
    m = celula_quadrada(1.0, [(RF, 0), (RO, 1)], 2, mats(SET3_F, SET3_I, SET3_M), n=8)
    np.testing.assert_allclose(fracoes(m), [0.60, 0.01, 0.39], atol=1e-12)
    m = celula_hexagonal(1.0, [(R_HEX, 0)], 1, mats(SET1_F, SET1_M), n=8)
    np.testing.assert_allclose(fracoes(m), [0.60, 0.40], atol=1e-12)


def test_sem_correcao_de_area_o_poligono_fica_dentro_do_circulo():
    m = celula_quadrada(1.0, [(0.4, 0)], 1, mats(SET1_F, SET1_M), n=8, area_exata=False)
    assert fracoes(m)[0] < math.pi * 0.4**2


def test_translacao_da_celula_nao_muda_o_resultado():
    a = montar([Ladrilho(0, 0, 1, 1, [(0.35, 0)], 1, 12)], 1, 1, mats(SET1_F, SET1_M))
    b = montar([Ladrilho(0.3, -0.2, 1, 1, [(0.35, 0)], 1, 12)], 1, 1, mats(SET1_F, SET1_M))
    Ca, Cb = homogeneizar(a).C, homogeneizar(b).C
    np.testing.assert_allclose(Ca, Cb, rtol=1e-10, atol=1e-12 * np.abs(Ca).max())


def test_ladrilhos_que_nao_fecham_a_celula_sao_recusados():
    h = math.sqrt(3) / 2
    with pytest.raises(ValueError, match="área"):
        montar([Ladrilho(0, 0, 1, h, [(0.3, 0)], 1, 8)], 1, 2 * h, mats(SET1_F, SET1_M))
    with pytest.raises(ValueError, match="face"):  # lados vizinhos com nós diferentes
        montar([Ladrilho(0, 0, 1, h, [(0.3, 0)], 1, 8), Ladrilho(-0.5, h, 1, h, [(0.3, 0)], 1, 6)],
               1, 2 * h, mats(SET1_F, SET1_M))


def test_entradas_invalidas():
    with pytest.raises(ValueError, match="não cabe"):
        celula_quadrada(1.0, [(0.5, 0)], 1, mats(SET1_F, SET1_M))
    with pytest.raises(ValueError, match="crescentes"):
        celula_quadrada(1.0, [(0.3, 0), (0.2, 1)], 1, mats(SET1_F, SET1_M, SET1_M))
    with pytest.raises(ValueError, match="par"):
        celula_hexagonal(1.0, [(0.3, 0)], 1, mats(SET1_F, SET1_M), n=7)


def test_ida_e_volta_pelo_fvt():
    materiais = [Material(id=1, ortotropicas=SET1_F, rotulo="Fibra"), Material(id=2, E=4.76, nu=0.37, rotulo="Matriz")]
    m = celula_hexagonal(1.0, [(R_HEX, 0)], 1, materiais, n=8)
    lida = ler_fvt_texto(para_fvt(m))
    assert [mm.rotulo for mm in lida.materiais] == ["Fibra", "Matriz"]
    np.testing.assert_array_equal(homogeneizar(lida).C, homogeneizar(m).C)


def test_caso1_sertse2017_contra_mef_3d():
    """Hexagonal, Set 1, Vf = 0,60 (Tabela 2). E1 fica fora: a referência (167,33) corresponde a
    uma fração um pouco abaixo de 0,60; com 0,60 exata a regra das misturas já dá 167,50."""
    p = props(celula_hexagonal(1.0, [(R_HEX, 0)], 1, mats(SET1_F, SET1_M), n=16))
    ref = dict(E22=10.67, E33=10.67, G12=6.38, G13=6.39, G23=3.33, v12=0.312, v13=0.312, v23=0.600)
    for k, v in ref.items():  # ν publicados com três casas
        assert p[k] == pytest.approx(v, rel=5e-3, abs=6e-4 if k.startswith("v") else 0), k
    assert p["E11"] == pytest.approx(0.6 * 276 + 0.4 * 4.76, rel=1e-3)
    assert p["G12"] == pytest.approx(p["G13"], rel=2e-3)  # hexagonal: transversalmente isotrópico


def test_caso2_sertse2017_reproduz_a_fvdam_publicada():
    """Quadrado com interfase fina, Set 3 (Tabela 6): FVDAM de Pindera e MEF 3D."""
    p = props(celula_quadrada(1.0, [(RF, 0), (RO, 1)], 2, mats(SET3_F, SET3_I, SET3_M), n=16))
    fvdam = dict(E11=406.54, E22=276.64, G12=116.77, G23=110.36, v12=0.175, v23=0.203)
    for k, v in fvdam.items():  # ν publicados com três casas
        assert p[k] == pytest.approx(v, rel=2e-3, abs=6e-4 if k.startswith("v") else 0), k
    assert p["E11"] == pytest.approx(406.55, rel=1e-4)  # MEF 3D


# ------------------------------------------------------------------ a partir das inclusões do editor

from fvdam.ajustada import celula_de_inclusoes, para_json  # noqa: E402


def test_inclusoes_do_editor_no_arranjo_hexagonal():
    """Duas inclusões (centro e canto, fração 0,3 cada), como um modelo montado no editor de inclusões do app."""
    H = math.sqrt(3)
    r = math.sqrt(0.3 * H / math.pi)
    m = celula_de_inclusoes(1, H, [dict(cx=0.5, cy=H / 2, raio=r, material=0), dict(cx=0, cy=0, raio=r, material=0)],
                            1, mats(SET1_F, SET1_M), n=16)
    ref = celula_hexagonal(1.0, [(r, 0)], 1, mats(SET1_F, SET1_M), n=16)
    Ca, Cb = homogeneizar(m).C, homogeneizar(ref).C
    np.testing.assert_allclose(Ca, Cb, rtol=1e-10, atol=1e-12 * Cb.max())
    assert m.nos_xy.min() >= -1e-12 and m.nos_xy[:, 0].max() <= 1 + 1e-12 and m.nos_xy[:, 1].max() <= H + 1e-12


def test_inclusoes_concentricas_viram_aneis():
    """Interfase descrita como no editor: disco maior antes, fibra depois (a última vence)."""
    m = celula_de_inclusoes(1, 1, [dict(cx=0.5, cy=0.5, raio=RO, material=1), dict(cx=0.5, cy=0.5, raio=RF, material=0)],
                            2, mats(SET3_F, SET3_I, SET3_M), n=16)
    np.testing.assert_allclose(fracoes(m), [0.60, 0.01, 0.39], atol=1e-12)
    ref = celula_quadrada(1.0, [(RF, 0), (RO, 1)], 2, mats(SET3_F, SET3_I, SET3_M), n=16)
    np.testing.assert_allclose(homogeneizar(m).C, homogeneizar(ref).C, rtol=1e-10, atol=1e-10)


def test_inclusao_fora_do_centro_fica_dentro_da_celula():
    ref = homogeneizar(celula_de_inclusoes(1, 1, [dict(cx=0.5, cy=0.5, raio=0.25, material=0)], 1,
                                           mats(SET1_F, SET1_M), n=24)).C
    m = celula_de_inclusoes(1, 1, [dict(cx=0.3, cy=0.6, raio=0.25, material=0)], 1, mats(SET1_F, SET1_M), n=24)
    assert m.nos_xy.min() >= -1e-12 and m.nos_xy.max() <= 1 + 1e-12
    np.testing.assert_allclose(homogeneizar(m).C, ref, rtol=1e-4, atol=1e-4 * ref.max())  # mesma rede, outra malha


def test_arranjo_nao_aceito_explica_o_motivo():
    incs = [dict(cx=x, cy=0.5, raio=0.1, material=0) for x in (0.2, 0.5, 0.8)]
    with pytest.raises(ValueError, match="grade ou as fatias"):
        celula_de_inclusoes(1, 1, incs, 1, mats(SET1_F, SET1_M))
    with pytest.raises(ValueError, match="meia"):
        celula_de_inclusoes(1, 1, incs[:2], 1, mats(SET1_F, SET1_M))


def test_json_do_modelador_da_o_mesmo_resultado():
    """Chaves do .json do app (elementMaterials) → gerar_fvt → núcleo."""
    import json

    from fvdam.malha import gerar_fvt
    from fvdam.web import malha_ajustada

    H = math.sqrt(3)
    r = math.sqrt(0.3 * H / math.pi)
    spec = dict(largura=1, altura=H, n=8, idsMateriais=["fib", "mat"], materialFora="mat",
                inclusoes=[dict(cx=0.5, cy=H / 2, raio=r, material="fib"), dict(cx=0, cy=0, raio=r, material="fib")])
    j = malha_ajustada(json.dumps(spec))
    assert j["fracoes"]["fib"] == pytest.approx(0.6, abs=1e-12)
    dados = dict(j, regions=[], materials=[
        dict(id="fib", label="Fibra", young=1, poisson=0, orthotropic=SET1_F),
        dict(id="mat", label="Matriz", young=4.76, poisson=0.37)])
    via_json = homogeneizar(ler_fvt_texto(gerar_fvt(dados))).C
    materiais = [Material(id=1, ortotropicas=SET1_F), Material(id=2, E=4.76, nu=0.37)]
    direto = homogeneizar(celula_de_inclusoes(1, H, [dict(cx=0.5, cy=H / 2, raio=r, material=0),
                                                     dict(cx=0, cy=0, raio=r, material=0)], 1, materiais, n=8)).C
    np.testing.assert_allclose(via_json, direto, rtol=1e-12, atol=1e-12 * direto.max())
    m = para_json(celula_quadrada(1.0, [(0.3, 0)], 1, mats(SET1_F, SET1_M), n=4), ["a", "b"])
    assert set(m["elementMaterials"]) == {"a", "b"} and len(m["supportedFaces"]) >= 1
