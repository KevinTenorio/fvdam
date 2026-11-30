"""Regressão do núcleo Python e do tradutor .json -> .fvt.

1. C* e propriedades de cada malha de casos/regressao/ contra a referência do próprio
   núcleo Python (casos/regressao/referencia_python/, gerada por
   scripts/regressao/gerar_referencia_python.py). Uma falha aqui é uma mudança de
   resultado que precisa ser explicada antes de regenerar a referência.
2. O .fvt gerado de cada .json é byte a byte o do gerador do app (o modelador continua
   sendo o do app TypeScript).

O núcleo TypeScript antigo não é mais referência (decisão de 2026-11-29). Quando a
referência Python foi criada, ela coincidia com a do TypeScript (referencia_ts/, com as
linhas e colunas 13 e 12 permutadas, ver nucleo.py) a menos de 1e-6 em 36 das 38 malhas;
as duas diferenças são correções da A06: `frcm_alvenaria_2mm` (face repetida no mesmo
subvolume, agora somada: até 0,65% em C*) e `alvenaria_6` (acoplamento C2223 de 0,55,
resíduo da malha, com o sinal do espelhamento de y3 corrigido).
"""

import hashlib
import json
from pathlib import Path

import numpy as np
import pytest

from fvdam.malha import gerar_fvt, ler
from fvdam.nucleo import homogeneizar

REG = Path(__file__).resolve().parents[1] / "casos" / "regressao"
REFS = sorted((REG / "referencia_python").glob("*.json"))
TOL = 1e-9  # diferença relativa máxima em C*


def _entrada(nome: str) -> Path:
    j = REG / "malhas_json" / f"{nome}.json"
    return j if j.exists() else REG / "malhas_fvt" / f"{nome}.fvt"


def test_ha_referencia_para_todas_as_malhas():
    entradas = {p.stem for p in (REG / "malhas_json").glob("*.json")} | {p.stem for p in (REG / "malhas_fvt").glob("*.fvt")}
    assert {r.stem for r in REFS} == entradas


@pytest.mark.parametrize("ref", REFS, ids=[r.stem for r in REFS])
def test_C_e_propriedades_iguais_a_referencia(ref):
    dados = json.loads(ref.read_text(encoding="utf-8"))
    res = homogeneizar(ler(_entrada(ref.stem)))
    assert res.n_subvolumes == dados["n_subvolumes"]
    assert res.n_faces == dados["n_faces"]
    C_ref = np.array(dados["C"])
    erro = np.abs(res.C - C_ref).max() / np.abs(C_ref).max()
    assert erro < TOL, f"{ref.stem}: diferença relativa {erro:.2e}"
    for k, v in dados["propriedades"].items():
        assert res.propriedades[k] == pytest.approx(v, rel=TOL, abs=1e-9), k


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
