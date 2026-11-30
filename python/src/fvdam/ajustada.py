"""Malhas ajustadas ao contorno: quadriláteros que acompanham inclusões circulares.

A FVDAM paramétrica (Gattu et al., 2008) aceita subvolumes quadrilaterais quaisquer. Com
eles, o contorno de uma fibra deixa de ser uma escada, e camadas finas (interfases)
viram anéis contínuos. Este módulo monta essas malhas direto como `Malha` do núcleo.

Como a célula é montada
-----------------------
A célula periódica W × H é coberta por **ladrilhos** retangulares. Cada ladrilho tem, no
seu centro, zero ou mais círculos concêntricos (fibra, interfase, ...), e é malhado em
"O": um bloco central n × n, anéis de quadriláteros ao longo de raios até cada círculo e,
por fim, até a borda do ladrilho, com n subvolumes em cada lado. Ladrilho sem círculo
vira uma grade n × n.

Os ladrilhos não precisam caber em [0, W] × [0, H]: um ladrilho que atravessa a borda
periódica é aceito, desde que a união deles seja um domínio fundamental da célula
(ex.: o arranjo hexagonal, em que a segunda fileira está deslocada de meia célula).
Faces e continuidade entre ladrilhos vêm das coordenadas "dobradas" na célula: arestas
que coincidem depois de dobrar recebem o mesmo id. Por isso os lados vizinhos precisam
ter os mesmos nós (mesmo n em ladrilhos de mesmo tamanho); a montagem confere que cada
face é usada exatamente duas vezes e que a área total é W·H.

Uma face fica presa nos três graus de liberdade, só para tirar a translação de corpo
rígido (as flutuações são periódicas).
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field

import numpy as np

from .malha import Malha, Material, _js_num


@dataclass
class Ladrilho:
    """Retângulo [x0, x0 + largura] × [y0, y0 + altura] com círculos concêntricos no centro.

    aneis: [(raio, material), ...] com raios crescentes; `material` é o índice na lista de
        materiais da célula e vale de dentro do círculo anterior até este raio.
    material_fora: material entre o último círculo e a borda do ladrilho.
    n: subvolumes em cada lado do ladrilho (e no bloco central, n × n).
    camadas: subdivisões radiais por zona (bloco central → 1º círculo, entre círculos, último
        círculo → borda); sem isso, cada zona ganha camadas de espessura parecida com o
        espaçamento ao longo do círculo (pelo menos 1).
    area_exata: o círculo vira um polígono de 4n lados, de área menor; com True (padrão), os
        nós de cada círculo ficam num raio um pouco maior, de modo que a área do polígono
        seja πr² (as frações de volume saem exatas em qualquer n).
    centro: (x, y) dos círculos; sem isso, o centro do ladrilho. Fora do centro, os raios
        partem do centro dos círculos até a borda do ladrilho, e o bloco central é o
        ladrilho encolhido em torno desse ponto.
    """

    x0: float
    y0: float
    largura: float
    altura: float
    aneis: list = field(default_factory=list)
    material_fora: int = 0
    n: int = 16
    camadas: list | None = None
    area_exata: bool = True
    centro: tuple | None = None

    def malhar(self):
        """Devolve (nós (k, 2), subvolumes (m, 4), material por subvolume (m,))."""
        n = int(self.n)
        if n < 1:
            raise ValueError("n deve ser pelo menos 1.")
        x0, x1 = self.x0, self.x0 + self.largura
        y0, y1 = self.y0, self.y0 + self.altura
        c = np.array(self.centro if self.centro is not None else ((x0 + x1) / 2, (y0 + y1) / 2), float)
        raios = [float(r) for r, _ in self.aneis]
        if any(r2 <= r1 for r1, r2 in zip(raios, raios[1:])):
            raise ValueError("Os raios dos anéis devem ser crescentes.")
        folga = min(c[0] - x0, x1 - c[0], c[1] - y0, y1 - c[1])
        if raios and raios[-1] >= folga:
            raise ValueError(
                f"O círculo de raio {raios[-1]} não cabe no ladrilho {self.largura} × {self.altura} "
                f"em torno de ({c[0]}, {c[1]}): a distância até a borda mais próxima é {folga:.6g}."
            )

        # pontos da borda do ladrilho (relativos a c), 4n, anti-horário a partir do canto
        # inferior esquerdo; mesma ordem do contorno do bloco central
        t = np.linspace(0.0, 1.0, n + 1)[:-1]
        bx0, bx1, by0, by1 = x0 - c[0], x1 - c[0], y0 - c[1], y1 - c[1]
        borda = np.vstack(
            [
                np.c_[bx0 + (bx1 - bx0) * t, np.full(n, by0)],
                np.c_[np.full(n, bx1), by0 + (by1 - by0) * t],
                np.c_[bx1 - (bx1 - bx0) * t, np.full(n, by1)],
                np.c_[np.full(n, bx0), by1 - (by1 - by0) * t],
            ]
        )

        if not raios:  # sem inclusão: grade n × n
            xs = np.linspace(bx0, bx1, n + 1)
            ys = np.linspace(by0, by1, n + 1)
            X, Y = np.meshgrid(xs, ys)
            nos = np.c_[X.ravel(), Y.ravel()] + c
            gid = lambda i, j: j * (n + 1) + i
            el = [[gid(i, j + 1), gid(i + 1, j + 1), gid(i + 1, j), gid(i, j)] for j in range(n) for i in range(n)]
            return nos, np.array(el), np.full(len(el), self.material_fora)

        # bloco central: o ladrilho encolhido em torno de c, com os cantos dentro do 1º círculo
        s = 0.6 * raios[0] / float(np.max(np.linalg.norm(borda, axis=1)))
        xs = np.linspace(s * bx0, s * bx1, n + 1)
        ys = np.linspace(s * by0, s * by1, n + 1)
        X, Y = np.meshgrid(xs, ys)
        nos = [np.c_[X.ravel(), Y.ravel()]]
        gid = lambda i, j: j * (n + 1) + i
        el = [[gid(i, j + 1), gid(i + 1, j + 1), gid(i + 1, j), gid(i, j)] for j in range(n) for i in range(n)]
        mat = [self.aneis[0][1]] * len(el)
        anel_ids = (
            [gid(i, 0) for i in range(n)]
            + [gid(n, j) for j in range(n)]
            + [gid(i, n) for i in range(n, 0, -1)]
            + [gid(0, j) for j in range(n, 0, -1)]
        )

        # níveis ao longo dos raios que passam pelos pontos da borda
        direcao = borda / np.linalg.norm(borda, axis=1)[:, None]
        fator = 1.0
        if self.area_exata:
            # área do polígono de raio 1 com vértices nessas direções: ½ Σ sen(Δθ)
            ang = np.arctan2(direcao[:, 1], direcao[:, 0])
            dang = np.mod(np.roll(ang, -1) - ang, 2 * math.pi)
            fator = math.sqrt(math.pi / (0.5 * np.sum(np.sin(dang))))
            if raios[-1] * fator >= folga:
                raise ValueError(
                    f"Com a correção de área, o círculo de raio {raios[-1]} não cabe no ladrilho; "
                    "aumente n ou use area_exata=False."
                )
        niveis = [s * borda] + [r * fator * direcao for r in raios] + [borda]
        mats_zona = [m for _, m in self.aneis] + [self.material_fora]
        espac = [2 * math.pi * r / (4 * n) for r in raios] + [2 * math.pi * raios[-1] / (4 * n)]
        if self.camadas is None:
            camadas = []
            for z in range(len(niveis) - 1):
                esp = float(np.mean(np.linalg.norm(niveis[z + 1] - niveis[z], axis=1)))
                camadas.append(max(1, math.ceil(esp / espac[min(z, len(espac) - 1)])))
        else:
            camadas = [int(k) for k in self.camadas]
            if len(camadas) != len(niveis) - 1 or min(camadas) < 1:
                raise ValueError(f"camadas deve ter {len(niveis) - 1} inteiros ≥ 1.")

        total = (n + 1) ** 2
        ids_ant = anel_ids
        N = 4 * n
        for z, nz in enumerate(camadas):
            for k in range(1, nz + 1):
                f = k / nz
                pts = (1 - f) * niveis[z] + f * niveis[z + 1]
                ids = list(range(total, total + N))
                nos.append(pts)
                total += N
                for q in range(N):
                    el.append([ids_ant[q], ids_ant[(q + 1) % N], ids[(q + 1) % N], ids[q]])
                    mat.append(mats_zona[z])
                ids_ant = ids
        return np.vstack(nos) + c, np.array(el), np.array(mat)


def montar(ladrilhos, largura: float, altura: float, materiais: list[Material], origem: str = "",
           periodica=(True, True), apoio: str = "primeira") -> Malha:
    """Junta os ladrilhos numa `Malha` e confere que ela fecha.

    periodica: (em x2, em x3). Numa direção periódica, as arestas das bordas opostas que
    coincidem depois de dobrar viram a mesma face; numa direção não periódica, as bordas
    ficam livres (faces usadas por um só subvolume).
    apoio: "primeira" prende a face 0 (como antes); "central" prende a face da borda
    inferior mais perto de x2 = W/2. Com uma face só, o C* não depende de qual (A06, A45).
    """
    W, H = float(largura), float(altura)
    per = (bool(periodica[0]), bool(periodica[1]))
    nos, el, mat = [], [], []
    base = 0
    for lad in ladrilhos:
        p, e, m = lad.malhar()
        nos.append(p)
        el.append(e + base)
        mat.append(m)
        base += len(p)
    xy = np.vstack(nos)
    elems = np.vstack(el)
    mats = np.concatenate(mat).astype(int)
    if mats.min() < 0 or mats.max() >= len(materiais):
        raise ValueError("Índice de material fora da lista de materiais.")

    # orientação horária no plano físico (a do gerador do app) e área de cada subvolume
    p = xy[elems]
    area = 0.5 * np.sum(p[:, :, 0] * np.roll(p[:, :, 1], -1, 1) - np.roll(p[:, :, 0], -1, 1) * p[:, :, 1], axis=1)
    if np.any(area == 0):
        raise ValueError("Há subvolume de área nula.")
    elems = np.where((area > 0)[:, None], elems[:, ::-1], elems)
    if not math.isclose(np.abs(area).sum(), W * H, rel_tol=1e-9):
        raise ValueError(f"Os ladrilhos cobrem área {np.abs(area).sum():.12g}, e a célula tem {W * H:.12g}.")

    # cada subvolume é transladado (de múltiplos de W e H) para o centro dele cair em
    # [0, W) × [0, H): a malha fica desenhada dentro da célula; os nós são unificados
    p = xy[elems]
    cen = p.mean(axis=1)
    desloc = np.c_[-np.floor(cen[:, 0] / W) * W * per[0], -np.floor(cen[:, 1] / H) * H * per[1]]
    p = p + desloc[:, None, :]
    escala = max(W, H)
    chave_no = {}
    novos, elems2 = [], np.empty_like(elems)
    for j in range(len(elems)):
        for q in range(4):
            k = (round(p[j, q, 0] / escala * 1e10), round(p[j, q, 1] / escala * 1e10))
            if k not in chave_no:
                chave_no[k] = len(novos)
                novos.append(p[j, q])
            elems2[j, q] = chave_no[k]
    xy, elems = np.array(novos), elems2

    # chaves dos nós com as coordenadas dobradas na célula
    def dobra(v, L, periodico=True):
        u = (np.mod(v, L) if periodico else np.asarray(v, float)) / L
        if periodico:
            u = np.where(np.isclose(u, 1.0, rtol=0, atol=1e-9), 0.0, u)
        return np.round(u * 1e9).astype(np.int64)

    kx, ky = dobra(xy[:, 0], W, per[0]), dobra(xy[:, 1], H, per[1])
    faces: dict = {}
    usos: dict = {}
    pontos_medios: list = []
    ef = np.empty_like(elems)
    for j, e in enumerate(elems):
        for q in range(4):
            a, b = (kx[e[q]], ky[e[q]]), (kx[e[(q + 1) % 4]], ky[e[(q + 1) % 4]])
            # o ponto médio dobrado desfaz a ambiguidade de uma borda com só 2 subvolumes
            # (as duas metades dobram para as mesmas extremidades, mas não para o mesmo meio)
            pm = 0.5 * (xy[e[q]] + xy[e[(q + 1) % 4]])
            meio = (int(dobra(pm[0], W, per[0])), int(dobra(pm[1], H, per[1])))
            chave = ((a, b) if a < b else (b, a)) + (meio,)
            if chave not in faces:
                faces[chave] = len(faces)
                pontos_medios.append(pm)
            ef[j, q] = faces[chave]
            usos[chave] = usos.get(chave, 0) + 1

    def na_borda_livre(pm):
        tol = 1e-9 * max(W, H)
        return ((not per[0]) and (abs(pm[0]) < tol or abs(pm[0] - W) < tol)) or (
            (not per[1]) and (abs(pm[1]) < tol or abs(pm[1] - H) < tol))

    soltas = sum(1 for k, u in usos.items() if u != 2 and not (u == 1 and na_borda_livre(pontos_medios[faces[k]])))
    if soltas:
        raise ValueError(
            f"{soltas} face(s) não ligam exatamente dois subvolumes: os lados vizinhos dos ladrilhos "
            "não têm os mesmos nós, ou os ladrilhos não formam um domínio fundamental da célula."
        )
    nf = len(faces)
    restricoes = np.zeros((nf, 3), dtype=int)
    if apoio == "central":
        tol = 1e-9 * max(W, H)
        # face horizontal na borda inferior (y = 0; com periodicidade em x3, o topo é a mesma
        # borda) mais perto do meio da largura
        melhor = None
        for j in range(len(elems)):
            for q in range(4):
                a, b = xy[elems[j, q]], xy[elems[j, (q + 1) % 4]]
                if abs(a[1] - b[1]) > tol:
                    continue
                if abs(a[1]) < tol or (per[1] and abs(a[1] - H) < tol):
                    xm = 0.5 * (a[0] + b[0])
                    k = (abs(xm - W / 2), xm)
                    if melhor is None or k < melhor[0]:
                        melhor = (k, int(ef[j, q]))
        if melhor is None:
            raise ValueError("No face on the bottom border to fix.")
        restricoes[melhor[1], :] = 1
    elif apoio == "primeira":
        restricoes[0, :] = 1
    else:
        raise ValueError(f"Apoio desconhecido: {apoio!r} (use 'central' ou 'primeira').")
    malha = Malha(
        nos_id=np.arange(1, len(xy) + 1),
        nos_xy=xy,
        materiais=materiais,
        elem_material=mats,
        elem_nos=elems,
        elem_faces=ef,
        n_faces=nf,
        restricoes=restricoes,
        origem=origem,
    )
    malha.extras["largura"], malha.extras["altura"] = W, H
    return malha


def fracoes(malha: Malha) -> np.ndarray:
    """Fração de área de cada material (índice na lista de materiais)."""
    p = malha.nos_xy[malha.elem_nos]
    a = 0.5 * np.abs(np.sum(p[:, :, 0] * np.roll(p[:, :, 1], -1, 1) - np.roll(p[:, :, 0], -1, 1) * p[:, :, 1], axis=1))
    return np.bincount(malha.elem_material, weights=a, minlength=len(malha.materiais)) / a.sum()


# --------------------------------------------------------------------------- células prontas


def celula_quadrada(lado: float, aneis, material_fora: int, materiais, n: int = 16, camadas=None, area_exata=True) -> Malha:
    """Arranjo quadrado: célula lado × lado com a inclusão (e seus anéis) no centro."""
    lad = Ladrilho(0.0, 0.0, lado, lado, list(aneis), material_fora, n, camadas, area_exata)
    return montar([lad], lado, lado, materiais, origem="celula_quadrada")


def celula_hexagonal(espacamento: float, aneis, material_fora: int, materiais, n: int = 16, camadas=None, area_exata=True) -> Malha:
    """Arranjo hexagonal: célula a × √3a (a = distância entre centros de fibras vizinhas).

    Montada com dois ladrilhos a × √3a/2, cada um com uma fibra no centro; o de cima está
    deslocado de a/2 e atravessa a borda periódica. É o mesmo arranjo da célula com uma fibra
    no centro e quartos de fibra nos cantos, transladado (as propriedades efetivas não mudam).
    `n` precisa ser par, para os nós dos dois ladrilhos coincidirem na fronteira entre eles.
    """
    if n % 2:
        raise ValueError("Na célula hexagonal, n precisa ser par.")
    a, h = float(espacamento), math.sqrt(3) * espacamento / 2
    ladrilhos = [
        Ladrilho(0.0, 0.0, a, h, list(aneis), material_fora, n, camadas, area_exata),
        Ladrilho(-a / 2, h, a, h, list(aneis), material_fora, n, camadas, area_exata),
    ]
    return montar(ladrilhos, a, 2 * h, materiais, origem="celula_hexagonal")


def celula_de_inclusoes(largura: float, altura: float, inclusoes, material_fora: int, materiais,
                        n: int = 16, area_exata: bool = True) -> Malha:
    """Malha ajustada a partir de uma lista de inclusões circulares inteiras, como no editor do app.

    inclusoes: [{"cx", "cy", "raio", "material"}, ...]. Inclusões com o mesmo centro (na célula
    periódica) formam anéis; onde se sobrepõem, vale a que vem depois na lista (a regra do
    editor). Arranjos aceitos:
    - um centro: um ladrilho do tamanho da célula, centrado nele;
    - dois centros deslocados de (W/2, H/2): dois ladrilhos W × H/2 (arranjo hexagonal e,
      em geral, retangular centrado); n precisa ser par.
    Outros arranjos dão erro com a explicação (para eles, use a grade ou as fatias do editor).
    """
    W, H = float(largura), float(altura)
    tol = 1e-9 * max(W, H)
    grupos: list = []  # [(cx, cy, [(raio, material, ordem), ...])]
    for ordem, inc in enumerate(inclusoes):
        cx, cy, r = float(inc["cx"]) % W, float(inc["cy"]) % H, float(inc["raio"])
        if not r > 0:
            raise ValueError("Toda inclusão precisa de raio maior que zero.")
        for g in grupos:
            dx = (cx - g[0] + W / 2) % W - W / 2
            dy = (cy - g[1] + H / 2) % H - H / 2
            if abs(dx) < tol and abs(dy) < tol:
                g[2].append((r, int(inc["material"]), ordem))
                break
        else:
            grupos.append((cx, cy, [(r, int(inc["material"]), ordem)]))

    def aneis_do(grupo):
        # zonas entre raios consecutivos; vale a última inclusão da lista que cobre a zona
        raios = sorted({r for r, _, _ in grupo[2]})
        aneis = []
        for r in raios:
            cobrem = [(o, m) for rr, m, o in grupo[2] if rr >= r - tol]
            mat = max(cobrem)[1]
            if aneis and aneis[-1][1] == mat:
                aneis[-1] = (r, mat)  # zona com o mesmo material da anterior: junta
            else:
                aneis.append((r, mat))
        return aneis

    if len(grupos) == 1:
        cx, cy, _ = grupos[0]
        aneis = aneis_do(grupos[0])
        if aneis[-1][0] < min(cx, W - cx, cy, H - cy):
            # o círculo cabe na célula: o ladrilho é a própria célula, com os raios partindo do
            # centro da inclusão (a malha fica toda dentro de [0, W] × [0, H])
            lads = [Ladrilho(0.0, 0.0, W, H, aneis, material_fora, n, None, area_exata, centro=(cx, cy))]
        else:
            # atravessa a borda periódica: ladrilho = célula transladada, centrado na inclusão
            lads = [Ladrilho(cx - W / 2, cy - H / 2, W, H, aneis, material_fora, n, None, area_exata)]
    elif len(grupos) == 2:
        (ax, ay, _), (bx, by, _) = grupos
        dx = (bx - ax) % W
        dy = (by - ay) % H
        if not (abs(dx - W / 2) < tol and abs(dy - H / 2) < tol):
            raise ValueError(
                "Malha ajustada com duas inclusões: os centros precisam estar deslocados de meia "
                "célula nas duas direções (arranjo hexagonal ou retangular centrado)."
            )
        if n % 2:
            raise ValueError("Com duas inclusões, n precisa ser par.")
        lads = [
            Ladrilho(ax - W / 2, ay - H / 4, W, H / 2, aneis_do(grupos[0]), material_fora, n, None, area_exata),
            Ladrilho(ax, ay + H / 4, W, H / 2, aneis_do(grupos[1]), material_fora, n, None, area_exata,
                     centro=(ax + W / 2, ay + H / 2)),
        ]
    else:
        raise ValueError(
            "A malha ajustada aceita uma inclusão (com anéis concêntricos) ou duas no arranjo "
            "hexagonal/retangular centrado. Para outros arranjos, use a grade ou as fatias."
        )
    return montar(lads, W, H, materiais, origem="celula_de_inclusoes")


def celula_de_regioes(largura: float, altura: float, regioes, circulos, materiais, n: int = 8,
                      periodica=(True, True), material_fundo: int | None = None,
                      area_exata: bool = True) -> Malha:
    """Malha ajustada de uma célula com retângulos e círculos, como no modelador do app.

    regioes: [{"x", "y", "largura", "altura", "material"}, ...]; onde se sobrepõem, vale a que
        vem depois. O que nenhuma região cobre recebe `material_fundo` (sem ele, é erro).
    circulos: [{"cx", "cy", "raio", "material"}, ...]; círculos com o mesmo centro formam
        anéis (vale o que vem depois onde se sobrepõem, como em `celula_de_inclusoes`).

    As bordas dos retângulos cortam a célula inteira numa grade de ladrilhos. Cada círculo fica
    no ladrilho que contém o seu centro (malha em "O"); se dois círculos caem no mesmo
    ladrilho, ele é dividido no meio entre os centros. Todo ladrilho tem n subvolumes em cada
    lado (com só retângulos, é a malha de regiões do app com n divisões por região). Um
    círculo cortado por uma borda de região (ou pela divisão entre dois círculos) é erro.

    Sem retângulos internos (a célula é de um material só, fora os círculos), os arranjos de
    `celula_de_inclusoes` (círculos atravessando a borda periódica, hexagonal) continuam
    aceitos e dão a mesma malha de antes, mas o apoio é sempre o da face central.
    """
    W, H = float(largura), float(altura)
    tol = 1e-9 * max(W, H)
    n = int(n)
    if n < 1:
        raise ValueError("n deve ser pelo menos 1.")
    regs = [dict(x=float(r["x"]), y=float(r["y"]), w=float(r["largura"]), h=float(r["altura"]),
                 m=int(r["material"])) for r in regioes]
    for r in regs:
        if not (r["w"] > 0 and r["h"] > 0):
            raise ValueError("Every rectangle needs a width and height greater than zero.")

    def material_em(x, y):
        m = material_fundo
        for r in regs:
            if r["x"] - tol <= x <= r["x"] + r["w"] + tol and r["y"] - tol <= y <= r["y"] + r["h"] + tol:
                m = r["m"]
        if m is None:
            raise ValueError(f"The point ({x:.6g}, {y:.6g}) is not in any rectangle: cover the whole cell or choose a matrix material.")
        return m

    def cortes(vals, L):
        v = sorted({0.0, L} | {min(max(c, 0.0), L) for c in vals})
        out = [v[0]]
        for c in v[1:]:
            if c - out[-1] > tol:
                out.append(c)
        out[-1] = L
        return out

    xs = cortes([c for r in regs for c in (r["x"], r["x"] + r["w"])], W)
    ys = cortes([c for r in regs for c in (r["y"], r["y"] + r["h"])], H)

    # grupos de círculos concêntricos
    grupos: list = []
    for ordem, c in enumerate(circulos):
        cx, cy, r = float(c["cx"]), float(c["cy"]), float(c["raio"])
        if not r > 0:
            raise ValueError("Every circle needs a radius greater than zero.")
        for g in grupos:
            if abs(cx - g[0]) < tol and abs(cy - g[1]) < tol:
                g[2].append((r, int(c["material"]), ordem))
                break
        else:
            grupos.append((cx, cy, [(r, int(c["material"]), ordem)]))

    def aneis_do(grupo):
        raios = sorted({r for r, _, _ in grupo[2]})
        aneis = []
        for r in raios:
            mat = max((o, m) for rr, m, o in grupo[2] if rr >= r - tol)[1]
            if aneis and aneis[-1][1] == mat:
                aneis[-1] = (r, mat)
            else:
                aneis.append((r, mat))
        return aneis

    fundo_unico = len(xs) == 2 and len(ys) == 2
    atravessa = any(max(r for r, _, _ in g[2]) >= min(g[0], W - g[0], g[1], H - g[1]) for g in grupos)
    if grupos and fundo_unico and atravessa and all(per for per in periodica):
        # célula de um material com círculos: os arranjos (e as malhas) de celula_de_inclusoes
        fora = material_em(W / 2, H / 2)
        inc = [dict(cx=float(c["cx"]), cy=float(c["cy"]), raio=float(c["raio"]), material=int(c["material"]))
               for c in circulos]
        malha = celula_de_inclusoes(W, H, inc, fora, materiais, n=n, area_exata=area_exata)
        return _reapoiar(malha, W, H)

    def idx(vals, v):
        for i in range(len(vals) - 1):
            if vals[i] - tol <= v <= vals[i + 1] + tol:
                return i
        raise ValueError(f"A circle center ({v:.6g}) is outside the cell; with rectangles, every circle must be inside the cell.")

    # divide os ladrilhos com mais de um círculo no meio entre os centros
    for _ in range(4 * len(grupos) + 1):
        por_lad: dict = {}
        for g in grupos:
            por_lad.setdefault((idx(xs, g[0]), idx(ys, g[1])), []).append(g)
        cheio = next((v for v in por_lad.values() if len(v) > 1), None)
        if cheio is None:
            break
        a, b = cheio[0], cheio[1]
        if abs(a[0] - b[0]) >= abs(a[1] - b[1]):
            xs = sorted(xs + [(a[0] + b[0]) / 2])
        else:
            ys = sorted(ys + [(a[1] + b[1]) / 2])

    circ_do: dict = {}
    for g in grupos:
        i, j = idx(xs, g[0]), idx(ys, g[1])
        aneis = aneis_do(g)
        R = aneis[-1][0]
        folga = min(g[0] - xs[i], xs[i + 1] - g[0], g[1] - ys[j], ys[j + 1] - g[1])
        if folga <= tol:
            raise ValueError(
                f"The circle at ({g[0]:.6g}, {g[1]:.6g}) has its center on a rectangle edge: "
                "a circle must lie entirely inside one rectangle."
            )
        if R >= folga:
            raise ValueError(
                f"The circle of radius {R:.6g} at ({g[0]:.6g}, {g[1]:.6g}) crosses a rectangle edge or is "
                f"too close to another circle (radius must be below {folga:.6g})."
            )
        circ_do[(i, j)] = (g, aneis)

    lads = []
    for j in range(len(ys) - 1):
        for i in range(len(xs) - 1):
            x0, x1, y0, y1 = xs[i], xs[i + 1], ys[j], ys[j + 1]
            if (i, j) in circ_do:
                g, aneis = circ_do[(i, j)]
                # material em volta: o da região no ponto do ladrilho mais longe do círculo
                fora = material_em(x0 + tol * 10 if g[0] - x0 > x1 - g[0] else x1 - tol * 10,
                                   y0 + tol * 10 if g[1] - y0 > y1 - g[1] else y1 - tol * 10)
                lads.append(Ladrilho(x0, y0, x1 - x0, y1 - y0, aneis, fora, n, None, area_exata, centro=(g[0], g[1])))
            else:
                lads.append(Ladrilho(x0, y0, x1 - x0, y1 - y0, [], material_em((x0 + x1) / 2, (y0 + y1) / 2), n))
    return montar(lads, W, H, materiais, origem="celula_de_regioes", periodica=periodica, apoio="central")


def _reapoiar(malha: Malha, W, H) -> Malha:
    """A malha de `celula_de_inclusoes` com o apoio na face central da borda inferior."""
    nova = malha
    nf = malha.n_faces
    p = malha.nos_xy[malha.elem_nos]
    tol = 1e-9 * max(W, H)
    melhor = None
    for j in range(malha.n_subvolumes):
        for q in range(4):
            a, b = p[j, q], p[j, (q + 1) % 4]
            if abs(a[1]) < tol and abs(b[1]) < tol:
                xm = 0.5 * (a[0] + b[0])
                k = (abs(xm - W / 2), xm)
                if melhor is None or k < melhor[0]:
                    melhor = (k, int(malha.elem_faces[j, q]))
    if melhor is None:
        return nova
    r = np.zeros((nf, 3), dtype=int)
    r[melhor[1], :] = 1
    nova.restricoes = r
    return nova


def para_json(malha: Malha, ids_materiais: list[str]) -> dict:
    """Chaves de malha do .json do modelador do app, com o material de cada subvolume.

    Devolve nodes, faces (pares de nós de cada aresta), elements, elementsFaces,
    correctedFacesIds (id da face periódica de cada aresta), supportedFaces e
    elementMaterials (id do material de cada subvolume, de `ids_materiais`).
    """
    arestas: dict = {}
    faces, corrigidas = [], []
    ef = np.empty_like(malha.elem_nos)
    for j, (e, fids) in enumerate(zip(malha.elem_nos, malha.elem_faces)):
        for q in range(4):
            a, b = int(e[q]), int(e[(q + 1) % 4])
            k = (a, b) if a < b else (b, a)
            if k not in arestas:
                arestas[k] = len(faces)
                faces.append([a, b])
                corrigidas.append(int(fids[q]))
            ef[j, q] = arestas[k]
    presas = set(np.flatnonzero(malha.restricoes[:, :2].any(axis=1)).tolist())
    return {
        "nodes": malha.nos_xy.tolist(),
        "faces": faces,
        "elements": malha.elem_nos.tolist(),
        "elementsFaces": ef.tolist(),
        "correctedFacesIds": corrigidas,
        "supportedFaces": [i for i, f in enumerate(corrigidas) if f in presas],
        "elementMaterials": [ids_materiais[m] for m in malha.elem_material],
    }


# --------------------------------------------------------------------------- exportação


def para_fvt(malha: Malha) -> str:
    """Texto .fvt da malha, no formato que `ler_fvt_texto` e o app leem.

    Fases ortotrópicas vão em %MATERIAL.ORTHOTROPIC. Faces com os três graus presos vão em
    %LOAD.CASE.FACE.PRESCRIBED.DISPLACEMENT (graus 1 e 2; o leitor prende também o
    antiplano); faces com só o antiplano preso, em ...DISPLACEMENT.OUT.
    """
    from .material import CONSTANTES_ORTOTROPICAS

    L = ["", "%NODE", str(len(malha.nos_xy)), "", "%NODE.COORD", str(len(malha.nos_xy))]
    for i, (x, y) in enumerate(malha.nos_xy, start=1):
        L.append(f"{i}\t{_js_num(float(x))}\t{_js_num(float(y))}\t0")

    mats = malha.materiais
    L += ["", "%MATERIAL", str(len(mats)), "", "%MATERIAL.LABEL", str(len(mats))]
    for i, m in enumerate(mats, start=1):
        L.append(f"{i}\t'{m.rotulo or f'Material {i}'}'")
    iso = [i for i, m in enumerate(mats, start=1) if m.isotropico]
    orto = [i for i, m in enumerate(mats, start=1) if not m.isotropico]
    if iso or not orto:
        L += ["", "%MATERIAL.ISOTROPIC", str(len(iso))]
        for i in iso:
            L.append(f"{i}\t{_js_num(float(mats[i - 1].E))}\t{_js_num(float(mats[i - 1].nu))}")
    if orto:
        L += ["", "%MATERIAL.ORTHOTROPIC", str(len(orto))]
        for i in orto:
            m = mats[i - 1]
            if m.ortotropicas is None:
                raise ValueError(f"Material {i}: para exportar, dê as constantes E1..G23 (não só a matriz C).")
            L.append(f"{i}\t" + "\t".join(_js_num(float(m.ortotropicas[k])) for k in CONSTANTES_ORTOTROPICAS))

    ne = malha.n_subvolumes
    L += ["", "%ELEMENT", str(ne), "", "%ELEMENT.C4", str(ne)]
    for i, (e, m) in enumerate(zip(malha.elem_nos, malha.elem_material), start=1):
        L.append(f"{i}\t{m + 1}\t0\t3\t" + "\t".join(str(v + 1) for v in e))
    L += ["", "%ELEMENT.C4.FACES", str(ne)]
    for i, f in enumerate(malha.elem_faces, start=1):
        L.append(f"{i}\t" + "\t".join(str(v + 1) for v in f))

    r = malha.restricoes
    plano, fora = [], []
    for f, (u2, u3, u1) in enumerate(r, start=1):
        if (u2 or u3) and not u1:
            raise ValueError(f"Face {f}: o .fvt não representa grau no plano preso sem o antiplano.")
        if u2 or u3:
            plano += [(f, 1)] * u2 + [(f, 2)] * u3
        elif u1:
            fora.append((f, 3))
    L += ["", "%LOAD.CASE.PRESCRIBED.DISPLACEMENT", str(len(plano))]
    L += ["", "%LOAD.CASE.FACE.PRESCRIBED.DISPLACEMENT", str(len(plano))]
    L += [f"{k}\t{f}\t{g}\t0" for k, (f, g) in enumerate(plano, start=1)]
    if fora:
        L += ["", "%LOAD.CASE.FACE.PRESCRIBED.DISPLACEMENT.OUT", str(len(fora))]
        L += [f"{k}\t{f}\t{g}\t0" for k, (f, g) in enumerate(fora, start=1)]
    L += ["", "%END"]
    return "\n".join(L)
