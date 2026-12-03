"""Ponto de entrada para rodar o núcleo fora do disco (ex.: no navegador, via Pyodide).

Recebe a malha como texto e devolve só tipos simples (dict, list, float, int, str),
que atravessam a fronteira Python ↔ JavaScript sem conversão especial.
"""

from __future__ import annotations

import json
import platform
import sys

import numpy as np
import scipy

from . import __version__
from .malha import gerar_fvt, ler_fvt_texto
from .nucleo import homogeneizar


def homogeneizar_texto(texto: str, formato: str = "fvt", faces_repetidas: str = "somar") -> dict:
    """Homogeneíza uma célula dada como texto de `.fvt` ou de `.json` do gerador.

    Devolve um dict com C* (6×6, Voigt 11, 22, 33, 23, 13, 12), as constantes de
    engenharia, o tamanho da malha, o tempo do núcleo e as versões usadas.
    """
    if formato == "fvt":
        malha = ler_fvt_texto(texto)
    elif formato == "json":
        malha = ler_fvt_texto(gerar_fvt(json.loads(texto)))
    else:
        raise ValueError("formato deve ser 'fvt' ou 'json'")
    res = homogeneizar(malha, faces_repetidas=faces_repetidas)
    return {
        "C": res.C.tolist(),
        "propriedades": {k: float(v) for k, v in res.propriedades.items()},
        "n_subvolumes": int(res.n_subvolumes),
        "n_faces": int(res.n_faces),
        "tempo_s": float(res.tempo_s),
        "solucao": res.solucao,
        "versoes": versoes(),
    }


def _simples(x):
    """numpy → tipos simples (listas, float, int), recursivo."""
    if isinstance(x, dict):
        return {k: _simples(v) for k, v in x.items()}
    if isinstance(x, (list, tuple)):
        return [_simples(v) for v in x]
    if isinstance(x, np.ndarray):
        return x.tolist()
    if isinstance(x, np.integer):
        return int(x)
    if isinstance(x, np.floating):
        return float(x)
    return x


def passo_a_passo_texto(texto: str, subvolume: int = 1, formato: str = "fvt", faces_repetidas: str = "somar") -> dict:
    """Valores intermediários da formulação para o passo a passo do app.

    subvolume: número do subvolume em foco, base 1 (como no .fvt). Devolve o dict de
    `Resultado.detalhe` (ver `nucleo._detalhar`) em tipos simples, mais o tempo.
    """
    malha = _ler(texto, formato)
    res = homogeneizar(malha, faces_repetidas=faces_repetidas, detalhe=int(subvolume) - 1)
    saida = _simples(res.detalhe)
    saida["tempo_s"] = float(res.tempo_s)
    return saida


def _ler(texto: str, formato: str):
    if formato == "fvt":
        return ler_fvt_texto(texto)
    if formato == "json":
        return ler_fvt_texto(gerar_fvt(json.loads(texto)))
    raise ValueError("formato deve ser 'fvt' ou 'json'")


def malha_ajustada(especificacao: str) -> dict:
    """Malha ajustada ao contorno para o modelador do app (método "fitted" das inclusões).

    especificacao (JSON): {"largura", "altura", "n", "idsMateriais": [...],
    "materialFora": id, "inclusoes": [{"cx", "cy", "raio", "material": id}, ...]}.
    Devolve as chaves de malha do .json do modelador (ver `ajustada.para_json`), mais
    `n_subvolumes` e `fracoes` (fração de área por id de material).
    """
    from .ajustada import celula_de_inclusoes, fracoes, para_json
    from .malha import Material

    e = json.loads(especificacao)
    ids = list(e["idsMateriais"])
    indice = {m: k for k, m in enumerate(ids)}
    if e["materialFora"] not in indice or any(i["material"] not in indice for i in e["inclusoes"]):
        raise ValueError("Escolha o material da matriz e de cada inclusão.")
    materiais = [Material(id=k + 1, E=1.0, nu=0.0) for k in range(len(ids))]  # só a malha importa aqui
    inclusoes = [dict(cx=i["cx"], cy=i["cy"], raio=i["raio"], material=indice[i["material"]]) for i in e["inclusoes"]]
    malha = celula_de_inclusoes(e["largura"], e["altura"], inclusoes, indice[e["materialFora"]], materiais, n=int(e["n"]))
    saida = para_json(malha, ids)
    saida["n_subvolumes"] = int(malha.n_subvolumes)
    saida["fracoes"] = {ids[k]: float(f) for k, f in enumerate(fracoes(malha))}
    return saida


def malha_regioes(especificacao: str) -> dict:
    """Malha ajustada de retângulos e círculos para o modelador do app (método "Fitted").

    especificacao (JSON): {"largura", "altura", "n", "idsMateriais": [...],
    "regioes": [{"x", "y", "largura", "altura", "material": id}, ...],
    "circulos": [{"cx", "cy", "raio", "material": id}, ...],
    "materialFundo": id ou null, "periodica": [em x2, em x3]}.
    Devolve as chaves de malha do .json do modelador (ver `ajustada.para_json`), mais
    `n_subvolumes` e `fracoes` (fração de área por id de material).
    """
    from .ajustada import celula_de_regioes, fracoes, para_json
    from .malha import Material

    e = json.loads(especificacao)
    ids = list(e["idsMateriais"])
    indice = {m: k for k, m in enumerate(ids)}
    usados = [r["material"] for r in e["regioes"]] + [c["material"] for c in e["circulos"]]
    if e.get("materialFundo") is not None:
        usados.append(e["materialFundo"])
    if any(m not in indice for m in usados):
        raise ValueError("Choose the material of every rectangle and circle.")
    materiais = [Material(id=k + 1, E=1.0, nu=0.0) for k in range(len(ids))]  # só a malha importa aqui
    regioes = [dict(x=r["x"], y=r["y"], largura=r["largura"], altura=r["altura"], material=indice[r["material"]])
               for r in e["regioes"]]
    circulos = [dict(cx=c["cx"], cy=c["cy"], raio=c["raio"], material=indice[c["material"]]) for c in e["circulos"]]
    fundo = e.get("materialFundo")
    malha = celula_de_regioes(
        e["largura"], e["altura"], regioes, circulos, materiais, n=int(e["n"]),
        periodica=tuple(e.get("periodica", (True, True))),
        material_fundo=None if fundo is None else indice[fundo],
    )
    saida = para_json(malha, ids)
    saida["n_subvolumes"] = int(malha.n_subvolumes)
    saida["fracoes"] = {ids[k]: float(f) for k, f in enumerate(fracoes(malha))}
    return saida


def convergencia_texto(texto: str) -> dict:
    """Análise de um estudo de convergência de malha (ver `convergencia.analisar`).

    texto (JSON): {"malhas": [{"nivel", "n_subvolumes", "propriedades"}, ...],
    "criterio": 1e-3, "razao": 2}.
    """
    from .convergencia import analisar

    e = json.loads(texto)
    return analisar(e["malhas"], criterio=float(e.get("criterio", 1e-3)), razao=float(e.get("razao", 2.0)))


def versoes() -> dict:
    return {
        "fvdam": __version__,
        "python": platform.python_version(),
        "numpy": np.__version__,
        "scipy": scipy.__version__,
        "plataforma": sys.platform,
    }
