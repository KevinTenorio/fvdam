"""Leis constitutivas das fases: matriz de rigidez C 6x6 em notação de Voigt.

Ordem de Voigt (a mesma do resto do pacote): [11, 22, 33, 23, 13, 12], com
deformações de cisalhamento de engenharia (γ = 2ε). x1 é a direção contínua e a
célula está no plano x2–x3.

A formulação 2D (Gattu et al., 2008, eq. 26) admite fases **ortotrópicas com eixos
principais alinhados aos eixos da célula**: o problema no plano usa C22, C23, C33 e
C44 (cisalhamento 23), o antiplano usa C55 (13) e C66 (12), e o acoplamento com a
deformação ε11 imposta entra por C12 e C13. Qualquer outro termo (acoplamento
normal–cisalhamento ou entre cisalhamentos, como numa fase girada) não cabe na
formulação e é recusado por `verificar_ortotropia_alinhada`.
"""

from __future__ import annotations

import numpy as np

# Posições de C que podem ser não nulas numa fase ortotrópica alinhada (Voigt, base 0).
_PERMITIDOS = np.zeros((6, 6), dtype=bool)
_PERMITIDOS[:3, :3] = True
_PERMITIDOS[3, 3] = _PERMITIDOS[4, 4] = _PERMITIDOS[5, 5] = True

CONSTANTES_ORTOTROPICAS = ("E1", "E2", "E3", "nu12", "nu13", "nu23", "G12", "G13", "G23")


def rigidez_isotropica(E: float, nu: float) -> np.ndarray:
    """Matriz C 6x6 de material isotrópico (como buildMaterialMatrices do app)."""
    C = np.array(
        [
            [1 - nu, nu, nu, 0, 0, 0],
            [nu, 1 - nu, nu, 0, 0, 0],
            [nu, nu, 1 - nu, 0, 0, 0],
            [0, 0, 0, (1 - 2 * nu) / 2, 0, 0],
            [0, 0, 0, 0, (1 - 2 * nu) / 2, 0],
            [0, 0, 0, 0, 0, (1 - 2 * nu) / 2],
        ],
        float,
    )
    return E / ((1 + nu) * (1 - 2 * nu)) * C


def flexibilidade_ortotropica(E1, E2, E3, nu12, nu13, nu23, G12, G13, G23) -> np.ndarray:
    """Matriz S 6x6 (ε = S σ) de material ortotrópico nos eixos principais.

    nu_ij é a contração em j sob tração em i (nu_ij / E_i = nu_ji / E_j).
    """
    S = np.zeros((6, 6))
    S[0, 0], S[1, 1], S[2, 2] = 1 / E1, 1 / E2, 1 / E3
    S[0, 1] = S[1, 0] = -nu12 / E1
    S[0, 2] = S[2, 0] = -nu13 / E1
    S[1, 2] = S[2, 1] = -nu23 / E2
    S[3, 3], S[4, 4], S[5, 5] = 1 / G23, 1 / G13, 1 / G12
    return S


def rigidez_ortotropica(E1, E2, E3, nu12, nu13, nu23, G12, G13, G23) -> np.ndarray:
    """Matriz C 6x6 de material ortotrópico com eixos principais nos eixos da célula."""
    S = flexibilidade_ortotropica(E1, E2, E3, nu12, nu13, nu23, G12, G13, G23)
    if np.any(np.diag(S) <= 0) or np.any(np.linalg.eigvalsh(S) <= 0):
        raise ValueError(
            "Constantes ortotrópicas fisicamente inválidas (S não é positiva definida): "
            f"E=({E1}, {E2}, {E3}), nu=({nu12}, {nu13}, {nu23}), G=({G12}, {G13}, {G23})"
        )
    C = np.linalg.inv(S)
    return 0.5 * (C + C.T)


def verificar_ortotropia_alinhada(C, rotulo: str = "", rtol: float = 1e-10) -> np.ndarray:
    """Confere que C é 6x6, simétrica, positiva definida e ortotrópica alinhada.

    Devolve C como array float. Termos fora do padrão ortotrópico menores que
    rtol·max|C| são tolerados (e zerados), para aceitar C vinda de inversão numérica.
    """
    C = np.array(C, dtype=float)
    nome = f" ({rotulo})" if rotulo else ""
    if C.shape != (6, 6):
        raise ValueError(f"Matriz de rigidez{nome} deve ser 6x6, recebi {C.shape}.")
    escala = np.abs(C).max()
    if not np.isfinite(escala) or escala == 0:
        raise ValueError(f"Matriz de rigidez{nome} nula ou não finita.")
    if np.abs(C - C.T).max() > rtol * escala:
        raise ValueError(f"Matriz de rigidez{nome} não é simétrica.")
    fora = np.abs(C[~_PERMITIDOS]).max()
    if fora > rtol * escala:
        raise ValueError(
            f"Matriz de rigidez{nome} não é ortotrópica com eixos alinhados aos da célula "
            f"(termo fora do padrão de até {fora:.3g}). A formulação 2D (Gattu et al., 2008, "
            "eq. 26) só admite esse caso."
        )
    C = 0.5 * (C + C.T)
    C[~_PERMITIDOS] = 0.0
    if np.linalg.eigvalsh(C).min() <= 0:
        raise ValueError(f"Matriz de rigidez{nome} não é positiva definida.")
    return C
