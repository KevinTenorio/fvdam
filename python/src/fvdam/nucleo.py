"""Núcleo FVDAM 2D (teoria de volumes finitos paramétrica, subvolumes quadrilaterais).

Tradução do núcleo TypeScript (src/app/Home: calcConsts, getElements/calcDB,
calcPhiTheta, calcStiffness, calcConc, homogenize), com a mesma formulação e a mesma
ordem de operações por subvolume. Muda a implementação:

- as contas por subvolume são vetorizadas (NumPy, um lote com todos os subvolumes);
- a rigidez global é montada esparsa (SciPy) e fatorada uma vez por problema
  (no plano e antiplano), servindo aos 4 + 2 casos de deformação média.

Convenção de eixos (a mesma do núcleo TypeScript): a célula está no plano x2–x3 e x1 é a
direção contínua. Em notação de Voigt, a ordem é [11, 22, 33, 23, 13, 12]. A geometria
dos subvolumes usa y3 com o sentido trocado (y3 = -y do arquivo), como o núcleo
TypeScript. Com isso, as malhas do gerador do app e a malha ajustada seguem a numeração
anti-horária do artigo, e A4, A6, A7 (Gattu et al., 2008, eqs. 10-12), as normais e as
áreas com sinal saem como no artigo; malhas numeradas no sentido oposto dão esses termos
com o sinal trocado. As frações volumétricas não mudam.

O espelhamento é desfeito nas entradas e saídas: a C de cada fase entra como R C R e o
C* e as matrizes de concentração saem como R C* R e R A R, com R = diag(1, 1, 1, -1, -1, 1)
(troca o sinal dos termos com um índice 3 a mais, 23 e 13). Assim o C* é o da célula como
está no arquivo, com y3 para cima. Em célula simétrica em relação a x2 nada muda; em
célula sem essa simetria (camadas ou inclusões inclinadas) os acoplamentos C1123, C2223,
C3323 e C1213 saíam com o sinal trocado antes desta correção.

Fases ortotrópicas: cada fase entra com sua C 6x6 (ver material.py), desde que
ortotrópica com eixos alinhados aos da célula (Gattu et al., 2008, eq. 26). Para isso,
duas diferenças em relação ao código TypeScript, inócuas ou de rótulo para fases
isotrópicas:

1. `phiIn[0,0]` usa C2323 (cisalhamento no plano) no termo em ∂²u2/∂y3², como na
   formulação (eq. 16; o Apêndice do artigo imprime C55 nesse termo); o núcleo TypeScript
   usa C1313, igual a C2323 só em material isotrópico.
2. No problema antiplano, a derivada de u1 em y2 é γ12 (Voigt 5) e em y3 é γ13
   (Voigt 4). O núcleo TypeScript grava as duas trocadas nas linhas e colunas de
   concentração, de modo que C*[4,4] saía com o valor de G12 e C*[5,5] com o de G13
   (G12 e G13 trocados nas propriedades). Para fases isotrópicas, o C* deste núcleo é o
   do TypeScript com as linhas e colunas 4 e 5 permutadas; com fases ortotrópicas, o
   TypeScript mistura
   C1313 e C1212 e não tem conserto por permutação.
"""

from __future__ import annotations

import time
from dataclasses import dataclass

import numpy as np
import scipy.sparse as sp
import scipy.sparse.linalg as spla

from .malha import Malha
from .material import rigidez_isotropica  # noqa: F401  (reexportada; antes era definida aqui)

# ------------------------------------------------------------------ constantes (calcConsts)

# Espelhamento de y3 (ver o docstring): R = diag(1, 1, 1, -1, -1, 1) em Voigt [11, 22, 33, 23, 13, 12].
R_ESPELHO = np.diag([1.0, 1.0, 1.0, -1.0, -1.0, 1.0])


def _espelhar(M: np.ndarray) -> np.ndarray:
    """R M R para uma matriz 6x6 ou um lote (..., 6, 6)."""
    r = np.diagonal(R_ESPELHO)
    return M * r[..., :, None] * r[..., None, :]


def _blocos(*linhas):
    return np.block([list(l) for l in linhas])


def _constantes():
    A1 = np.array([[1, 0, 3, 0], [0, 1, 0, 0]], float)
    A2 = np.array([[1, 0, -3, 0], [0, 1, 0, 0]], float)
    A3 = np.array([[1, 0, 0, 0], [0, 1, 0, 3]], float)
    A4 = np.array([[1, 0, 0, 0], [0, 1, 0, -3]], float)
    z24 = np.zeros((2, 4))
    AIn = _blocos(
        (A4, z24), (z24, A4), (A1, z24), (z24, A1), (A3, z24), (z24, A3), (A2, z24), (z24, A2)
    )  # 16 x 8

    e = np.array([[1, 0, 0, 0], [0, 0, 0, 1], [0, 1, 1, 0]], float)
    EIn = np.kron(np.eye(4), e)  # 12 x 16

    v1, v2, v3, v4 = (np.eye(4)[k : k + 1] for k in range(4))
    MIn = _blocos((v3, v3), (v1, v1), (v4, v4), (v2, v2))  # 4 x 8
    s = (v3 + v4).T
    z41 = np.zeros((4, 1))
    NIn = _blocos((s, z41), (z41, s))  # 8 x 2
    PIn = 0.5 * _blocos(
        (v3, -v3), (-v1, v1), (v3, v3), (v1, v1), (v4, -v4), (-v2, v2), (v4, v4), (v2, v2)
    )  # 8 x 8

    AOut = np.vstack([A4, A1, A3, A2])  # 8 x 4
    v1o, v2o = np.array([[1.0, 0.0]]), np.array([[0.0, 1.0]])
    MOut = _blocos((v2o, v2o), (v1o, v1o))  # 2 x 4
    NOut = np.array([[0.0], [0.0], [1.0], [1.0]])  # 4 x 1
    POut = 0.5 * _blocos((v2o, -v2o), (-v1o, v1o), (v2o, v2o), (v1o, v1o))  # 4 x 4
    return AIn, EIn, MIn, NIn, PIn, AOut, MOut, NOut, POut


_AIn, _EIn, _MIn, _NIn, _PIn, _AOut, _MOut, _NOut, _POut = _constantes()


# ------------------------------------------------------------------ resultado


@dataclass
class Resultado:
    C: np.ndarray  # C* 6x6
    propriedades: dict
    n_subvolumes: int
    n_faces: int
    tempo_s: float
    concentracao: np.ndarray  # (ne, 6, 6) matrizes de concentração por subvolume
    detalhe: dict | None = None  # passo a passo de um subvolume (ver `homogeneizar(detalhe=q)`)
    solucao: dict | None = None  # resíduo e tentativas dos sistemas no plano e antiplano (A52)


def constantes_engenharia(C: np.ndarray) -> dict:
    """Mesmas fórmulas de handleEffectiveStiffness (Home.controller.tsx)."""
    S = np.linalg.inv(C)
    E11, E22, E33 = 1 / S[0, 0], 1 / S[1, 1], 1 / S[2, 2]
    return {
        "E11": E11,
        "E22": E22,
        "E33": E33,
        "v23": -S[2, 1] * E22,
        "v13": -S[2, 0] * E11,
        "v12": -S[1, 0] * E11,
        "G23": 1 / S[3, 3],
        "G13": 1 / S[4, 4],
        "G12": 1 / S[5, 5],
    }


# ------------------------------------------------------------------ núcleo


def _ultima_ocorrencia(LM: np.ndarray) -> np.ndarray:
    """Máscara (ne, k): True na última posição de cada índice repetido dentro da linha."""
    ne, k = LM.shape
    manter = np.ones((ne, k), dtype=bool)
    for a in range(k):
        for b in range(a + 1, k):
            manter[:, a] &= LM[:, a] != LM[:, b]
    return manter


def _montar_matriz(LM, Ke, n, manter):
    ne, k = LM.shape
    linhas = np.broadcast_to(LM[:, :, None], (ne, k, k))
    colunas = np.broadcast_to(LM[:, None, :], (ne, k, k))
    m = manter[:, :, None] & manter[:, None, :]
    return sp.coo_matrix((Ke[m], (linhas[m], colunas[m])), shape=(n, n)).tocsc()


def _montar_vetor(LM, fe, n, manter):
    """fe: (ne, k, ncasos) -> (n, ncasos)."""
    out = np.zeros((n, fe.shape[2]))
    for c in range(fe.shape[2]):
        np.add.at(out[:, c], LM[manter], fe[:, :, c][manter])
    return out


# ------------------------------------------------------------------ solução dos sistemas globais

# Resíduo aceito: ‖K·u − f‖∞ / ‖f‖∞ (A52).
TOL_RESIDUO = 1e-10

# Ordenações tentadas se a primeira solução não passar no resíduo (A52). A primeira tentativa
# é sempre o `splu` padrão, para que os resultados de antes não mudem.
_ORDENACOES_ALTERNATIVAS = (
    {"permc_spec": "MMD_AT_PLUS_A"},
    {"permc_spec": "NATURAL", "diag_pivot_thresh": 1.0},
)

# Acima disto o último recurso (norma mínima, denso) fica caro demais e o núcleo para com erro.
_MAX_GL_DENSO = 4000


class SistemaSingular(RuntimeError):
    """O sistema global não foi resolvido com precisão por nenhuma das tentativas."""


def _residuo(K, u: np.ndarray, f: np.ndarray) -> float:
    """‖K·u − f‖∞ / ‖f‖∞ (com f nula, ‖K·u‖∞; zero se u também é nula)."""
    r = np.abs(K @ u - f).max(initial=0.0)
    nf = np.abs(f).max(initial=0.0)
    return float(r / nf) if nf > 0 else float(r)


def _resolver(K, f: np.ndarray, problema: str):
    """Resolve K·u = f e confere a solução pelo resíduo (A52).

    Com número par de subvolumes por direção periódica, a rigidez no plano tem um modo
    nulo além do corpo rígido (uma rotação alternada dos subvolumes). O sistema continua
    consistente e o C* não depende da componente da solução nesse modo, mas o `splu` pode
    encontrar um pivô quase nulo e devolver a solução somada a ~10¹⁷ vezes o modo, o que
    destrói a parte útil no arredondamento (resíduo da ordem de 10 a 100; caso de duas
    faixas com n = 2 na A10). Isso depende da plataforma e do arredondamento.

    1. `splu` padrão (o mesmo de antes: quando passa, nada muda).
    2. Se o resíduo passar de TOL_RESIDUO, outras ordenações do SuperLU.
    3. Em último caso, a solução de norma mínima (densa, sem componente no modo), se o
       sistema for pequeno; senão, `SistemaSingular`.

    Devolve (u, info), com info = {"residuo", "tentativas", "metodo"}.
    """
    tentativas = 0
    for opcoes in ({},) + _ORDENACOES_ALTERNATIVAS:
        tentativas += 1
        try:
            u = spla.splu(K, **opcoes).solve(f)
        except RuntimeError:  # pivô exatamente nulo ("Factor is exactly singular")
            continue
        r = _residuo(K, u, f)
        if r <= TOL_RESIDUO:
            metodo = "splu" if not opcoes else "splu " + ", ".join(f"{k}={v}" for k, v in opcoes.items())
            return u, {"residuo": r, "tentativas": tentativas, "metodo": metodo}
    if K.shape[0] <= _MAX_GL_DENSO:
        tentativas += 1
        u = np.linalg.lstsq(K.toarray(), f, rcond=None)[0]
        r = _residuo(K, u, f)
        if r <= TOL_RESIDUO:
            return u, {"residuo": r, "tentativas": tentativas, "metodo": "norma mínima (lstsq)"}
    raise SistemaSingular(
        f"The {problema} system could not be solved accurately after {tentativas} attempts "
        "(singular stiffness matrix). With an even number of subvolumes per periodic direction "
        "the in-plane matrix has a spurious zero-energy mode; try an odd number of subvolumes."
    )


def homogeneizar(malha: Malha, faces_repetidas: str = "somar", detalhe: int | None = None) -> Resultado:
    """Calcula C* da célula unitária.

    detalhe:
        None (padrão) — só o resultado.
        q (índice base 0 de um subvolume) — guarda também os valores intermediários
        desse subvolume e os dados globais da solução em `Resultado.detalhe` (passo a
        passo da formulação; ver `_detalhar`). Não muda nenhuma conta.

    faces_repetidas:
        "somar" (padrão) — soma todas as contribuições (montagem usual de elementos).
        "ts"    — reproduz o código TypeScript antigo: se um subvolume cita a mesma face
                  duas vezes (célula com um subvolume de largura e periodicidade), só a
                  última contribuição dele àquela face entra na montagem (a atribuição
                  com índices repetidos do mathjs sobrescreve em vez de somar). Errado:
                  num laminado de uma coluna, C44 sai até 290% acima do exato.
                  Mantido só para reproduzir resultados antigos.
    """
    if faces_repetidas not in ("ts", "somar"):
        raise ValueError("faces_repetidas deve ser 'ts' ou 'somar'")
    t0 = time.perf_counter()

    ne = malha.n_subvolumes
    if detalhe is not None and not 0 <= detalhe < ne:
        raise ValueError(f"subvolume {detalhe} fora da malha (0 a {ne - 1})")
    nf = malha.n_faces

    # ---- materiais por subvolume
    Cmat = np.array([m.rigidez() for m in malha.materiais])
    C = _espelhar(Cmat[malha.elem_material])  # (ne, 6, 6), no referencial espelhado do núcleo

    # ---- geometria (calcDB): y com sinal trocado
    xy = malha.nos_xy[malha.elem_nos]  # (ne, 4, 2)
    x = xy[:, :, 0]
    y = -xy[:, :, 1]
    x1, x2, x3, x4 = x.T
    y1, y2, y3, y4 = y.T
    a1 = 0.25 * (-x1 + x2 + x3 - x4)
    a3 = 0.25 * (-x1 - x2 + x3 + x4)
    a4 = 0.25 * (-y1 + y2 + y3 - y4)
    a6 = 0.25 * (-y1 - y2 + y3 + y4)
    a7 = a1 * a6 - a3 * a4
    JInv = np.empty((ne, 2, 2))
    JInv[:, 0, 0] = a6 / a7
    JInv[:, 0, 1] = -a4 / a7
    JInv[:, 1, 0] = -a3 / a7
    JInv[:, 1, 1] = a1 / a7
    area = (x1 * y2 + x2 * y3 + x3 * y4 + x4 * y1 - (x1 * y4 + x4 * y3 + x3 * y2 + x2 * y1)) / 2

    xn = np.roll(x, -1, axis=1)  # x_{k+1}
    yn = np.roll(y, -1, axis=1)
    L = np.sqrt((xn - x) ** 2 + (yn - y) ** 2)
    nx = (yn - y) / L  # (ne, 4)
    ny = -(xn - x) / L

    # DIn (8x12), BIn (16x16), nIn (8x3); DOut (4x8), BOut (8x8), nOut (4x2)
    nk = np.zeros((ne, 4, 2, 3))
    nk[:, :, 0, 0] = nx
    nk[:, :, 0, 2] = ny
    nk[:, :, 1, 1] = ny
    nk[:, :, 1, 2] = nx
    DIn = np.zeros((ne, 8, 12))
    for k in range(4):
        DIn[:, 2 * k : 2 * k + 2, 3 * k : 3 * k + 3] = nk[:, k]
    nIn = nk.reshape(ne, 8, 3)
    BIn = np.zeros((ne, 16, 16))
    for k in range(8):
        BIn[:, 2 * k : 2 * k + 2, 2 * k : 2 * k + 2] = JInv
    DOut = np.zeros((ne, 4, 8))
    for k in range(4):
        DOut[:, k, 2 * k] = nx[:, k]
        DOut[:, k, 2 * k + 1] = ny[:, k]
    nOut = np.stack([nx, ny], axis=2)  # (ne, 4, 2)
    BOut = np.zeros((ne, 8, 8))
    for k in range(4):
        BOut[:, 2 * k : 2 * k + 2, 2 * k : 2 * k + 2] = JInv

    # ---- calcPhiTheta
    # Nomes locais (herdados do TS) em índices de Voigt base 0 do plano x2–x3:
    # C11 = C2222, C12 = C2233, C21 = C3322, C22 = C3333, C33 = C2323, C44 = C1313,
    # C55 = C1212. Em Gattu et al. (2008): C22, C23, C23, C33, C44, C55, C66.
    J22, J23, J32, J33 = JInv[:, 0, 0], JInv[:, 0, 1], JInv[:, 1, 0], JInv[:, 1, 1]
    C11, C12, C21, C22 = C[:, 1, 1], C[:, 1, 2], C[:, 2, 1], C[:, 2, 2]
    C33, C44, C55 = C[:, 3, 3], C[:, 4, 4], C[:, 5, 5]
    phiIn = np.empty((ne, 2, 2))
    # Termo em ∂²u2/∂y3²: C2323 (o código TS usava C1313; ver o docstring do módulo).
    phiIn[:, 0, 0] = C11 * (J22**2 + J23**2) + C33 * (J32**2 + J33**2)
    phiIn[:, 0, 1] = (C12 + C33) * (J22 * J32 + J23 * J33)
    phiIn[:, 1, 0] = phiIn[:, 0, 1]
    phiIn[:, 1, 1] = C22 * (J32**2 + J33**2) + C33 * (J22**2 + J23**2)
    thetaIn = np.empty((ne, 2, 4))
    thetaIn[:, 0, 0] = (C11 * J22**2 + C33 * J32**2) / 2
    thetaIn[:, 0, 1] = (C11 * J23**2 + C33 * J33**2) / 2
    thetaIn[:, 0, 2] = J22 * J32 * (C12 + C33) / 2
    thetaIn[:, 0, 3] = J23 * J33 * (C12 + C33) / 2
    thetaIn[:, 1, 0] = J22 * J32 * (C21 + C33) / 2
    thetaIn[:, 1, 1] = J23 * J33 * (C21 + C33) / 2
    thetaIn[:, 1, 2] = (C22 * J32**2 + C33 * J22**2) / 2
    thetaIn[:, 1, 3] = (C22 * J33**2 + C33 * J23**2) / 2
    phiOut = C55 * (J22**2 + J23**2) + C44 * (J32**2 + J33**2)
    thetaOut = np.empty((ne, 1, 2))
    thetaOut[:, 0, 0] = (C55 * J22**2 + C44 * J32**2) / 2
    thetaOut[:, 0, 1] = (C55 * J23**2 + C44 * J33**2) / 2

    # ---- matrizes do material (CIn 12x12, COut 8x8)
    CInRed = np.zeros((ne, 3, 3))
    CInRed[:, 0, 0], CInRed[:, 0, 1] = C[:, 1, 1], C[:, 1, 2]
    CInRed[:, 1, 0], CInRed[:, 1, 1] = C[:, 2, 1], C[:, 2, 2]
    CInRed[:, 2, 2] = C[:, 3, 3]
    CIn = np.zeros((ne, 12, 12))
    for k in range(4):
        CIn[:, 3 * k : 3 * k + 3, 3 * k : 3 * k + 3] = CInRed
    COut = np.zeros((ne, 8, 8))
    for k in range(4):
        COut[:, 2 * k, 2 * k] = C55
        COut[:, 2 * k + 1, 2 * k + 1] = C44

    # ---- calcLocal
    AbIn = DIn @ CIn @ _EIn @ BIn @ _AIn  # (ne, 8, 8)
    BbIn = _PIn - _NIn @ np.linalg.inv(phiIn) @ thetaIn @ _MIn  # (ne, 8, 8)
    KeIn = AbIn @ BbIn
    AbOut = DOut @ COut @ BOut @ _AOut  # (ne, 4, 4)
    BbOut = _POut - (_NOut @ thetaOut @ _MOut) / phiOut[:, None, None]
    KeOut = AbOut @ BbOut

    # ---- calcForces
    CAuxIn = np.zeros((ne, 3, 4))
    CAuxIn[:, 0, 0], CAuxIn[:, 0, 1], CAuxIn[:, 0, 2] = C[:, 0, 1], C[:, 1, 1], C[:, 1, 2]
    CAuxIn[:, 1, 0], CAuxIn[:, 1, 1], CAuxIn[:, 1, 2] = C[:, 0, 2], C[:, 1, 2], C[:, 2, 2]
    CAuxIn[:, 2, 3] = C[:, 3, 3]
    t0In = -nIn @ CAuxIn  # (ne, 8, 4)
    CAuxOut = np.zeros((ne, 2, 2))
    CAuxOut[:, 0, 0], CAuxOut[:, 1, 1] = C55, C44
    t0Out = -nOut @ CAuxOut  # (ne, 4, 2)

    # ---- graus de liberdade (calcDof) e mapas de montagem
    F = malha.elem_faces  # (ne, 4), base 0
    LMIn = np.stack([2 * F[:, k] + d for k in range(4) for d in (0, 1)], axis=1)  # (ne, 8)
    LMOut = F
    if faces_repetidas == "ts":
        manterIn, manterOut = _ultima_ocorrencia(LMIn), _ultima_ocorrencia(LMOut)
    else:
        manterIn = np.ones(LMIn.shape, bool)
        manterOut = np.ones(LMOut.shape, bool)

    r = malha.restricoes
    livresIn = np.flatnonzero(np.stack([r[:, 0] == 0, r[:, 1] == 0], axis=1).reshape(-1))
    livresOut = np.flatnonzero(r[:, 2] == 0)

    KgIn = _montar_matriz(LMIn, KeIn, 2 * nf, manterIn)
    KgOut = _montar_matriz(LMOut, KeOut, nf, manterOut)

    # ---- casos de deformação média (calcConc)
    epIn = np.array([[1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 2]], float).T  # (4, 4) colunas
    epOut = np.array([[2, 0], [0, 2]], float).T

    fIn = _montar_vetor(LMIn, t0In @ epIn, 2 * nf, manterIn)[livresIn]  # (nlivres, 4)
    fOut = _montar_vetor(LMOut, t0Out @ epOut, nf, manterOut)[livresOut]  # (nlivres, 2)

    UIn = np.zeros((2 * nf, 4))
    UOut = np.zeros((nf, 2))
    UIn[livresIn], solucaoIn = _resolver(KgIn[livresIn][:, livresIn], fIn, "in-plane")
    UOut[livresOut], solucaoOut = _resolver(KgOut[livresOut][:, livresOut], fOut, "out-of-plane")

    uIn = UIn[LMIn]  # (ne, 8, 4): deslocamentos das faces do subvolume (zero nos presos)
    uOut = UOut[LMOut]  # (ne, 4, 2)
    W = BbIn @ uIn  # (ne, 8, 4)
    W2, W3 = W[:, 0:4], W[:, 4:8]
    W1 = BbOut @ uOut  # (ne, 4, 2)

    J = JInv
    Conc = np.zeros((ne, 6, 6))
    for m in range(4):
        ep = epIn[:, m]
        media = np.stack(
            [
                np.full(ne, ep[0]),
                ep[1] + J[:, 0, 0] * W2[:, 0, m] + J[:, 0, 1] * W2[:, 1, m],
                ep[2] + J[:, 1, 0] * W3[:, 0, m] + J[:, 1, 1] * W3[:, 1, m],
                ep[3]
                + J[:, 1, 0] * W2[:, 0, m]
                + J[:, 1, 1] * W2[:, 1, m]
                + J[:, 0, 0] * W3[:, 0, m]
                + J[:, 0, 1] * W3[:, 1, m],
            ],
            axis=1,
        )
        Conc[:, 0:4, m] = media / ep[m]
    # Antiplano: caso 0 impõe γ12 (Voigt 5), caso 1 impõe γ13 (Voigt 4). A derivada de
    # u1 em y2 é γ12 (linha 5) e em y3 é γ13 (linha 4). O código TS usava as posições
    # 4 e 5 trocadas (ver o docstring do módulo).
    for m, coluna in ((0, 5), (1, 4)):
        ep = epOut[:, m]
        Conc[:, 5, coluna] = (ep[0] + J[:, 0, 0] * W1[:, 0, m] + J[:, 0, 1] * W1[:, 1, m]) / ep[m]
        Conc[:, 4, coluna] = (ep[1] + J[:, 1, 0] * W1[:, 0, m] + J[:, 1, 1] * W1[:, 1, m]) / ep[m]

    # ---- homogenize: média ponderada pela área
    area_total = area.sum()
    Cstar_nucleo = np.einsum("e,eij,ejk->ik", area / area_total, C, Conc)
    Cstar = _espelhar(Cstar_nucleo)  # de volta ao referencial do arquivo (y3 para cima)

    tempo = time.perf_counter() - t0
    det = None
    if detalhe is not None:
        q = detalhe
        det = _detalhar(
            q=q, malha=malha, C=C, xy=xy, y=y, a=(a1[q], a3[q], a4[q], a6[q], a7[q]), JInv=JInv[q],
            area=area, L=L[q], nx=nx[q], ny=ny[q], phiIn=phiIn[q], thetaIn=thetaIn[q],
            phiOut=phiOut[q], thetaOut=thetaOut[q], CInRed=CInRed[q], C55=C55[q], C44=C44[q],
            BbIn=BbIn[q], BbOut=BbOut[q], AbIn=AbIn[q], AbOut=AbOut[q], KeIn=KeIn[q], KeOut=KeOut[q],
            t0In=t0In[q], t0Out=t0Out[q], F=F[q], uIn=uIn[q], uOut=uOut[q], W=W[q], W1=W1[q],
            Conc=Conc, KgIn=KgIn, KgOut=KgOut, livresIn=livresIn, livresOut=livresOut,
            Cstar=Cstar, Cstar_nucleo=Cstar_nucleo,
        )
    return Resultado(
        C=Cstar,
        propriedades=constantes_engenharia(Cstar),
        n_subvolumes=ne,
        n_faces=nf,
        tempo_s=tempo,
        concentracao=_espelhar(Conc),
        detalhe=det,
        solucao={"plano": solucaoIn, "antiplano": solucaoOut},
    )


def _esparsidade(K, celulas: int = 160) -> dict:
    """Posições não nulas de K agrupadas numa grade celulas x celulas (para desenhar)."""
    n = K.shape[0]
    B = min(celulas, n)
    coo = K.tocoo()
    ij = np.unique(np.stack([coo.row * B // n, coo.col * B // n], axis=1), axis=0)
    return {"n": int(n), "B": int(B), "celulas": ij}


def _contribuicao_por_fase(C, Conc, peso, mat, nmat) -> np.ndarray:
    """(nmat, 6): diagonal de sum_k v(k) C(k) A(k) somada só nos subvolumes de cada fase."""
    termo = peso[:, None] * np.einsum("eij,eji->ei", C, Conc)
    out = np.zeros((nmat, 6))
    np.add.at(out, mat, termo)
    return out


def _detalhar(*, q, malha, C, xy, y, a, JInv, area, L, nx, ny, phiIn, thetaIn, phiOut, thetaOut,
              CInRed, C55, C44, BbIn, BbOut, AbIn, AbOut, KeIn, KeOut, t0In, t0Out, F, uIn, uOut,
              W, W1, Conc, KgIn, KgOut, livresIn, livresOut, Cstar, Cstar_nucleo) -> dict:
    """Valores intermediários para o passo a passo da formulação (Gattu et al., 2008).

    Tudo como o núcleo calcula, inclusive o y3 espelhado (`y = -y_arquivo`): por isso
    A4, A6, A7 e a área podem sair com o sinal trocado em relação ao artigo, e C, A e CA
    estão no referencial espelhado (R C R; ver o docstring do módulo). Só `Cstar` e
    `Sstar` vêm no referencial do arquivo, iguais ao resultado; `Cstar_nucleo` é o C*
    antes de desfazer o espelhamento (soma das contribuições CA). Matrizes
    de rigidez na notação de Voigt do núcleo [11, 22, 33, 23, 13, 12]. Índices de
    subvolume e de face devolvidos em base 1, como no .fvt.
    """
    a1, a3, a4, a6, a7 = (float(v) for v in a)
    ne = len(area)
    area_total = float(area.sum())
    mat = malha.elem_material
    fr = np.zeros(len(malha.materiais))
    np.add.at(fr, mat, area / area_total)
    rotulo = lambda k: (getattr(malha.materiais[k], "rotulo", "") or f"Material {k + 1}")  # noqa: E731
    return {
        "q": q + 1,
        "material": int(mat[q]),
        "rotulo": rotulo(int(mat[q])),
        "materiais": [
            {"rotulo": rotulo(k), "C": malha.materiais[k].rigidez(), "fracao": float(fr[k])}
            for k in range(len(malha.materiais))
        ],
        # geometria (calcDB)
        "vertices": xy[q],  # (4, 2) como no arquivo: y2, y3
        "vertices_nucleo": np.stack([xy[q, :, 0], y[q]], axis=1),  # y3 espelhado
        "A1": a1, "A3": a3, "A4": a4, "A6": a6, "A7": a7,
        "Jinv": JInv,
        "area": float(area[q]),
        "area_total": area_total,
        "peso": float(area[q] / area_total),
        "L": L, "n2": nx, "n3": ny,
        "faces": F + 1,
        # material
        "C": C[q], "Cin": CInRed, "Cout": np.array([[C55, 0.0], [0.0, C44]]),
        # Φ, Θ, B̄, Ā, K (calcPhiTheta, calcLocal)
        "Phi_in": phiIn, "Theta_in": thetaIn, "Phi_out": float(phiOut), "Theta_out": thetaOut,
        "Bbar_in": BbIn, "Bbar_out": BbOut, "Abar_in": AbIn, "Abar_out": AbOut,
        "K_in": KeIn, "K_out": KeOut,
        # forças dos casos de deformação (calcForces): t̂ = NCε̄ + Kû
        "NC_in": t0In, "NC_out": t0Out,
        # montagem e solução (calcDof, calcConc)
        "global": {
            "n_subvolumes": ne,
            "n_faces": int(malha.n_faces),
            "gl_in": int(KgIn.shape[0]), "gl_out": int(KgOut.shape[0]),
            "livres_in": int(len(livresIn)), "livres_out": int(len(livresOut)),
            "nnz_in": int(KgIn.nnz), "nnz_out": int(KgOut.nnz),
        },
        "u_in": uIn, "u_out": uOut, "W_in": W, "W_out": W1,
        # concentração e homogeneização (calcConc, homogenize)
        "A": Conc[q],
        "CA": C[q] @ Conc[q],
        "A_diag": np.diagonal(Conc, axis1=1, axis2=2),  # (ne, 6): todos os subvolumes
        "areas": area,
        "materiais_sv": mat,
        # figuras: polígonos de todos os subvolumes (coordenadas do arquivo), padrão de
        # esparsidade da matriz global no plano (em grade) e contribuição de cada fase
        # para a diagonal de C* (soma da eq. 36 por fase)
        "poligonos": xy,
        "esparsidade": _esparsidade(KgIn),
        "contrib_fases": _contribuicao_por_fase(C, Conc, area / area_total, mat, len(malha.materiais)),
        "Cstar": Cstar,
        "Cstar_nucleo": Cstar_nucleo,
        "Sstar": np.linalg.inv(Cstar),
    }
