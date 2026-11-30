"""Soluções exatas e construtores de malha usados na verificação do núcleo (A06).

- laminado_exato: C* de um laminado periódico de fases quaisquer (camadas normais a y2 ou y3).
- girar_x1: C de um material girado em torno de x1 (para laminados inclinados).
- hill_mesmo_G: C* exato de duas fases isotrópicas com o mesmo G, em qualquer geometria
  (Hill, 1963): isotrópico, G* = G e K* = [Σ f/(K + 4G/3)]^-1 - 4G/3.
- Inclinado, Grade: "ladrilhos" para fvdam.ajustada.montar (camadas inclinadas e grade
  retangular com material por subvolume).
"""

from __future__ import annotations

import dataclasses

import numpy as np

_V = [(0, 0), (1, 1), (2, 2), (1, 2), (0, 2), (0, 1)]  # Voigt [11, 22, 33, 23, 13, 12]


def laminado_exato(Cs, fracoes, normal):
    """C* exato de laminado periódico com camadas normais a `normal` (1 = y2, 2 = y3)."""
    t = [normal, 3, 5] if normal == 1 else [normal, 3, 4]  # σ contínuas: nn, 23, n1
    s = [i for i in range(6) if i not in t]  # ε contínuas no plano das camadas
    inv = lambda M: np.linalg.inv(M)  # noqa: E731
    Ctt = inv(sum(f * inv(C[np.ix_(t, t)]) for C, f in zip(Cs, fracoes)))
    a = sum(f * inv(C[np.ix_(t, t)]) @ C[np.ix_(t, s)] for C, f in zip(Cs, fracoes))
    c = sum(f * (C[np.ix_(s, s)] - C[np.ix_(s, t)] @ inv(C[np.ix_(t, t)]) @ C[np.ix_(t, s)]) for C, f in zip(Cs, fracoes))
    Cstar = np.zeros((6, 6))
    Cstar[np.ix_(t, t)] = Ctt
    Cstar[np.ix_(t, s)] = Ctt @ a
    Cstar[np.ix_(s, t)] = (Ctt @ a).T
    Cstar[np.ix_(s, s)] = c + a.T @ Ctt @ a
    return Cstar


def _tensor(C):
    T = np.zeros((3, 3, 3, 3))
    for a, (i, j) in enumerate(_V):
        for b, (k, l) in enumerate(_V):
            for p, q in {(i, j), (j, i)}:
                for r, u in {(k, l), (l, k)}:
                    T[p, q, r, u] = C[a, b]
    return T


def girar_x1(C_local, theta):
    """C global de um material cujos eixos 2' e 3' estão girados de theta (anti-horário) em torno de x1."""
    c, s = np.cos(theta), np.sin(theta)
    Q = np.array([[1, 0, 0], [0, c, s], [0, -s, c]])
    T = np.einsum("ai,bj,ck,dl,abcd->ijkl", Q, Q, Q, Q, _tensor(C_local))
    return np.array([[T[i, j, k, l] for (k, l) in _V] for (i, j) in _V])


def iso_KG(K, G):
    C = np.zeros((6, 6))
    C[:3, :3] = K - 2 * G / 3
    C[range(3), range(3)] += 2 * G
    C[3, 3] = C[4, 4] = C[5, 5] = G
    return C


def E_nu(K, G):
    return 9 * K * G / (3 * K + G), (3 * K - 2 * G) / (2 * (3 * K + G))


def hill_mesmo_G(K1, K2, G, f1):
    Ks = 1 / (f1 / (K1 + 4 * G / 3) + (1 - f1) / (K2 + 4 * G / 3)) - 4 * G / 3
    return iso_KG(Ks, G)


def fracao(malha, material=0):
    p = malha.nos_xy[malha.elem_nos]
    a = 0.5 * np.abs(np.sum(p[:, :, 0] * np.roll(p[:, :, 1], -1, 1) - np.roll(p[:, :, 0], -1, 1) * p[:, :, 1], axis=1))
    return float(a[malha.elem_material == material].sum() / a.sum())


class Inclinado:
    """Camadas inclinadas numa célula W x H: faixas entre as retas y = s·x + j·H/ny, s = sinal·H/W.

    Malha de paralelogramos que acompanha as camadas; materiais 0 e 1 alternados (frações 0,5).
    """

    def __init__(self, W, H, nx, ny, sinal):
        self.W, self.H, self.nx, self.ny, self.sinal = W, H, nx, ny, sinal

    def malhar(self):
        inc = self.sinal * self.H / self.W
        xs, ys = np.linspace(0, self.W, self.nx + 1), np.linspace(0, self.H, self.ny + 1)
        nos = np.array([[x, y + inc * x] for y in ys for x in xs])
        g = lambda i, j: j * (self.nx + 1) + i  # noqa: E731
        el = [[g(i, j + 1), g(i + 1, j + 1), g(i + 1, j), g(i, j)] for j in range(self.ny) for i in range(self.nx)]
        return nos, np.array(el), np.array([j % 2 for j in range(self.ny) for i in range(self.nx)])


class Grade:
    """Grade retangular com cortes em xs e ys (listas crescentes) e material(x, y) pelo centro."""

    def __init__(self, xs, ys, material):
        self.xs, self.ys, self.material = np.asarray(xs, float), np.asarray(ys, float), material

    def malhar(self):
        nx, ny = len(self.xs) - 1, len(self.ys) - 1
        X, Y = np.meshgrid(self.xs, self.ys)
        nos = np.c_[X.ravel(), Y.ravel()]
        g = lambda i, j: j * (nx + 1) + i  # noqa: E731
        el = [[g(i, j + 1), g(i + 1, j + 1), g(i + 1, j), g(i, j)] for j in range(ny) for i in range(nx)]
        mat = [self.material((self.xs[i] + self.xs[i + 1]) / 2, (self.ys[j] + self.ys[j + 1]) / 2) for j in range(ny) for i in range(nx)]
        return nos, np.array(el), np.array(mat)


def refinar(cortes, h):
    """Subdivide cada intervalo de `cortes` em partes de tamanho <= h."""
    pts = [cortes[0]]
    for a, b in zip(cortes, cortes[1:]):
        k = max(1, int(round((b - a) / h)))
        pts += list(np.linspace(a, b, k + 1)[1:])
    return pts


def inverter_orientacao(malha):
    """Mesma malha com cada subvolume numerado no sentido oposto (nós e faces)."""
    return dataclasses.replace(malha, elem_nos=malha.elem_nos[:, ::-1].copy(), elem_faces=malha.elem_faces[:, [2, 1, 0, 3]].copy())
