"""Gera a referência de regressão do núcleo Python (casos/regressao/referencia_python/).

Roda o núcleo em cada malha de casos/regressao (malhas_json/*.json e malhas_fvt/*.fvt)
com as opções padrão e grava C*, as propriedades e o tamanho da malha. Os testes de
tests/test_regressao.py comparam o núcleo com estes arquivos: qualquer mudança no
resultado de uma malha aparece como falha e precisa ser explicada antes de regenerar.

Uso (na pasta python/):
    python scripts/regressao/gerar_referencia_python.py
"""

from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

RAIZ = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(RAIZ / "src"))

from fvdam import __version__  # noqa: E402
from fvdam.malha import ler  # noqa: E402
from fvdam.nucleo import homogeneizar  # noqa: E402

REG = RAIZ / "casos" / "regressao"
SAIDA = REG / "referencia_python"


def main() -> None:
    SAIDA.mkdir(exist_ok=True)
    entradas = sorted((REG / "malhas_json").glob("*.json")) + sorted((REG / "malhas_fvt").glob("*.fvt"))
    for e in entradas:
        res = homogeneizar(ler(e))
        dados = {
            "arquivo": e.name,
            "sha256": hashlib.sha256(e.read_bytes().replace(b"\r\n", b"\n")).hexdigest(),
            "gerado_por": f"fvdam {__version__} (núcleo Python, opções padrão)",
            "n_subvolumes": int(res.n_subvolumes),
            "n_faces": int(res.n_faces),
            "C": res.C.tolist(),
            "propriedades": {k: float(v) for k, v in res.propriedades.items()},
        }
        (SAIDA / f"{e.stem}.json").write_text(json.dumps(dados, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"{e.name}: {res.n_subvolumes} subvolumes")


if __name__ == "__main__":
    main()
