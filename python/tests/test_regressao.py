"""Regressão contra o núcleo TypeScript.

Para cada resultado em casos/regressao/referencia_ts/, roda o núcleo Python na mesma
malha (.json do gerador ou, se não houver, .fvt) e compara C*.

Desde a A05, o núcleo Python corrige a troca de γ12 e γ13 do código TS no problema
antiplano (ver o docstring de nucleo.py). Como todas as malhas de regressão têm fases
isotrópicas, o C* correto é o do TS com as linhas e colunas 4 e 5 (Voigt 13 e 12)
permutadas, e G12 e G13 trocam de lugar. A comparação aplica essa permutação à
referência; o resto continua exato.
"""

import hashlib
import json
from pathlib import Path

import numpy as np
import pytest

from fvdam.malha import gerar_fvt, ler
from fvdam.nucleo import homogeneizar

REG = Path(__file__).resolve().parents[1] / "casos" / "regressao"
REFS = sorted((REG / "referencia_ts").glob("*.json"))
TOL = 1e-6  # diferença relativa máxima em C*
_P = [0, 1, 2, 3, 5, 4]  # permuta Voigt 13 ↔ 12
_TROCA = {"G12": "G13", "G13": "G12"}


def _C_ts_corrigida(Ch) -> np.ndarray:
    return np.array(Ch)[np.ix_(_P, _P)]


def _entrada(nome: str) -> Path:
    j = REG / "malhas_json" / f"{nome}.json"
    return j if j.exists() else REG / "malhas_fvt" / f"{nome}.fvt"


@pytest.mark.parametrize("ref", REFS, ids=[r.stem for r in REFS])
def test_C_igual_ao_typescript(ref):
    dados = json.loads(ref.read_text(encoding="utf-8"))
    C_ts = _C_ts_corrigida(dados["Ch"])
    res = homogeneizar(ler(_entrada(ref.stem)))
    assert res.n_subvolumes == dados["n_subvolumes"]
    assert res.n_faces == dados["n_faces"]
    erro = np.abs(res.C - C_ts).max() / np.abs(C_ts).max()
    assert erro < TOL, f"{ref.stem}: diferença relativa {erro:.2e}"


@pytest.mark.parametrize("ref", REFS, ids=[r.stem for r in REFS])
def test_propriedades_iguais_ao_typescript(ref):
    dados = json.loads(ref.read_text(encoding="utf-8"))
    res = homogeneizar(ler(_entrada(ref.stem)))
    for k, v in dados["propriedades"].items():
        k_novo = _TROCA.get(k, k)
        assert res.propriedades[k_novo] == pytest.approx(v, rel=TOL, abs=1e-9), k


def _hashes_ts():
    linhas = (REG / "fvt_gerado_ts.sha256").read_text().splitlines()
    return dict(reversed(l.split("  ", 1)) for l in linhas if l.strip())


@pytest.mark.parametrize("nome,h", sorted(_hashes_ts().items()))
def test_gerar_fvt_igual_ao_gerador_typescript(nome, h):
    """O .fvt gerado do .json é byte a byte o que o gerador TS produz."""
    j = REG / "malhas_json" / nome.replace(".fvt", ".json")
    texto = gerar_fvt(json.loads(j.read_text(encoding="utf-8")))
    assert hashlib.sha256(texto.encode("utf-8")).hexdigest() == h


def test_json_e_fvt_dao_o_mesmo_resultado():
    """Um .json e o .fvt gerado dele precisam dar exatamente o mesmo C*."""
    j = REG / "malhas_json" / "matriz_fibra_7.json"
    from fvdam.malha import ler_fvt_texto

    texto = gerar_fvt(json.loads(j.read_text(encoding="utf-8")))
    a = homogeneizar(ler(j)).C
    b = homogeneizar(ler_fvt_texto(texto)).C
    assert np.array_equal(a, b)
