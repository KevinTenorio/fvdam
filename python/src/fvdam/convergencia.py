"""Estudo de convergência de malha: análise de uma sequência de malhas refinadas.

Recebe as constantes de engenharia de malhas cada vez mais finas (cada uma com o
parâmetro de refinamento multiplicado por `razao`, em geral 2: n, 2n, 4n...) e devolve,
por constante:

- a variação relativa em relação à malha anterior;
- a malha convergida: a primeira cuja passagem para a seguinte muda todas as constantes
  menos que o critério (a seguinte só confirma);
- a ordem observada p e o valor extrapolado de Richardson, pelo trio de malhas que
  termina na convergida (ou pelas três últimas, se nenhuma convergiu); a faixa de p
  resumida usa só as constantes que ainda mudam de forma relevante (≥ critério/10);
- a diferença de cada malha para o valor extrapolado;
- indicadores de simetria (E2/E3, G12/G13 e isotropia transversal no plano), que só
  têm sentido quando a célula tem essa simetria.

Com três malhas de razão r e erro ≈ C·h^p:
    p = ln(|v2 − v1| / |v3 − v2|) / ln r,    v_ext = v3 + (v3 − v2) / (r^p − 1).
Se a constante quase não muda (diferenças abaixo do ruído numérico) ou oscila (as duas
diferenças com sinais opostos), p não é definido e o extrapolado é o valor da malha
mais fina do trio.
"""

from __future__ import annotations

import math

# ordem de exibição; nomes das chaves de `Resultado.propriedades`
CONSTANTES = ["E11", "E22", "E33", "G23", "G13", "G12", "v23", "v13", "v12"]

# diferenças abaixo disto (relativas ao valor) são ruído de arredondamento
_RUIDO = 1e-10


def _rel(novo: float, antigo: float) -> float:
    base = abs(antigo)
    return (novo - antigo) / base if base > 0 else (novo - antigo)


def _richardson(v1: float, v2: float, v3: float, razao: float):
    """(p, extrapolado) por três valores sucessivos; p = None quando não se aplica."""
    escala = max(abs(v1), abs(v2), abs(v3), 1e-300)
    d1, d2 = v2 - v1, v3 - v2
    if abs(d1) <= _RUIDO * escala or abs(d2) <= _RUIDO * escala or d1 * d2 < 0:
        return None, v3
    p = math.log(abs(d1) / abs(d2)) / math.log(razao)
    if not (p > 0) or not math.isfinite(p):
        return None, v3
    return p, v3 + d2 / (razao**p - 1)


def analisar(malhas: list[dict], criterio: float = 1e-3, razao: float = 2.0) -> dict:
    """Analisa uma sequência de malhas.

    malhas: em ordem de refinamento, cada uma {"nivel": n, "n_subvolumes": int,
    "propriedades": {"E11": ..., ...}} (as chaves extras são ignoradas).
    criterio: variação relativa máxima entre malhas sucessivas (1e-3 = 0,1%).
    """
    if criterio <= 0:
        raise ValueError("O critério deve ser positivo.")
    if razao <= 1:
        raise ValueError("A razão de refinamento deve ser maior que 1.")
    valores = [[float(m["propriedades"][c]) for c in CONSTANTES] for m in malhas]
    k = len(valores)

    variacao: list[dict | None] = [None]
    maior: list[dict | None] = [None]
    for i in range(1, k):
        d = {c: _rel(valores[i][j], valores[i - 1][j]) for j, c in enumerate(CONSTANTES)}
        variacao.append(d)
        pior = max(CONSTANTES, key=lambda c: abs(d[c]))
        maior.append({"constante": pior, "valor": d[pior]})

    convergida = None
    for i in range(k - 1):
        if abs(maior[i + 1]["valor"]) < criterio:
            convergida = i
            break

    trio = None
    if k >= 3:
        fim = convergida if convergida is not None and convergida >= 2 else k - 1
        trio = [fim - 2, fim - 1, fim]

    ordem: dict[str, float | None] = {}
    extrapolado: dict[str, float] | None = None
    if trio is not None:
        extrapolado = {}
        for j, c in enumerate(CONSTANTES):
            p, ext = _richardson(*(valores[i][j] for i in trio), razao)
            ordem[c] = p
            extrapolado[c] = ext

    dif_extrapolado = None
    if extrapolado is not None:
        dif_extrapolado = [
            {c: _rel(valores[i][j], extrapolado[c]) for j, c in enumerate(CONSTANTES)} for i in range(k)
        ]

    simetria = []
    for m in malhas:
        p = m["propriedades"]
        g23_ti = p["E22"] / (2 * (1 + p["v23"]))
        simetria.append(
            {
                "E22/E33": p["E22"] / p["E33"] - 1,
                "G12/G13": p["G12"] / p["G13"] - 1,
                "G23 isotropia transversal": p["G23"] / g23_ti - 1,
            }
        )

    # faixa de p só nas constantes que ainda mudam de forma relevante no trio (variação no
    # último passo ≥ critério/10): nas que quase não mudam, p vem do arredondamento
    relevantes = []
    if trio is not None:
        ultima = variacao[trio[2]]
        relevantes = [c for c in CONSTANTES if ordem.get(c) is not None and abs(ultima[c]) >= criterio / 10]
    ps = [ordem[c] for c in relevantes]
    return {
        "constantes": CONSTANTES,
        "criterio": criterio,
        "razao": razao,
        "niveis": [m.get("nivel") for m in malhas],
        "n_subvolumes": [int(m.get("n_subvolumes", 0)) for m in malhas],
        "variacao": variacao,
        "maior_variacao": maior,
        "convergida": convergida,
        "trio": trio,
        "ordem": ordem,
        "ordem_faixa": [min(ps), max(ps)] if ps else None,
        "ordem_relevantes": relevantes,
        "extrapolado": extrapolado,
        "dif_extrapolado": dif_extrapolado,
        "simetria": simetria,
    }
