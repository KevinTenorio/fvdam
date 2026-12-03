var x=`"""FVDAM 2D homogenization (Python port of the TypeScript core in ../src/app/Home)."""

__version__ = "0.1.0.dev0"
`,y=`"""Uso: python -m fvdam <malha.json|malha.fvt> [--saida resultado.json] [--faces-repetidas ts|somar]"""

import argparse
import json
from pathlib import Path

from .malha import ler
from .nucleo import homogeneizar


def main() -> None:
    ap = argparse.ArgumentParser(prog="fvdam", description="Homogeneização FVDAM 2D de uma célula unitária.")
    ap.add_argument("malha", type=Path, help="projeto do gerador (.json) ou arquivo .fvt")
    ap.add_argument("--saida", type=Path, help="grava C* e as propriedades em JSON")
    ap.add_argument("--faces-repetidas", choices=("somar", "ts"), default="somar")
    args = ap.parse_args()

    res = homogeneizar(ler(args.malha), faces_repetidas=args.faces_repetidas)
    print(f"{args.malha.name}: {res.n_subvolumes} subvolumes, {res.n_faces} faces, {res.tempo_s:.3f} s")
    for k, v in res.propriedades.items():
        print(f"  {k} = {v:.6g}")
    if args.saida:
        args.saida.write_text(
            json.dumps(
                {
                    "malha": str(args.malha),
                    "n_subvolumes": res.n_subvolumes,
                    "n_faces": res.n_faces,
                    "tempo_s": res.tempo_s,
                    "C": res.C.tolist(),
                    "propriedades": {k: float(v) for k, v in res.propriedades.items()},
                },
                indent=2,
            )
            + "\\n",
            encoding="utf-8",
        )


if __name__ == "__main__":
    main()
`,b=`"""Malhas ajustadas ao contorno: quadriláteros que acompanham inclusões circulares.\r
\r
A FVDAM paramétrica (Gattu et al., 2008) aceita subvolumes quadrilaterais quaisquer. Com\r
eles, o contorno de uma fibra deixa de ser uma escada, e camadas finas (interfases)\r
viram anéis contínuos. Este módulo monta essas malhas direto como \`Malha\` do núcleo.\r
\r
Como a célula é montada\r
-----------------------\r
A célula periódica W × H é coberta por **ladrilhos** retangulares. Cada ladrilho tem, no\r
seu centro, zero ou mais círculos concêntricos (fibra, interfase, ...), e é malhado em\r
"O": um bloco central n × n, anéis de quadriláteros ao longo de raios até cada círculo e,\r
por fim, até a borda do ladrilho, com n subvolumes em cada lado. Ladrilho sem círculo\r
vira uma grade n × n.\r
\r
Os ladrilhos não precisam caber em [0, W] × [0, H]: um ladrilho que atravessa a borda\r
periódica é aceito, desde que a união deles seja um domínio fundamental da célula\r
(ex.: o arranjo hexagonal, em que a segunda fileira está deslocada de meia célula).\r
Faces e continuidade entre ladrilhos vêm das coordenadas "dobradas" na célula: arestas\r
que coincidem depois de dobrar recebem o mesmo id. Por isso os lados vizinhos precisam\r
ter os mesmos nós (mesmo n em ladrilhos de mesmo tamanho); a montagem confere que cada\r
face é usada exatamente duas vezes e que a área total é W·H.\r
\r
Uma face fica presa nos três graus de liberdade, só para tirar a translação de corpo\r
rígido (as flutuações são periódicas).\r
"""\r
\r
from __future__ import annotations\r
\r
import math\r
from dataclasses import dataclass, field\r
\r
import numpy as np\r
\r
from .malha import Malha, Material, _js_num\r
\r
\r
@dataclass\r
class Ladrilho:\r
    """Retângulo [x0, x0 + largura] × [y0, y0 + altura] com círculos concêntricos no centro.\r
\r
    aneis: [(raio, material), ...] com raios crescentes; \`material\` é o índice na lista de\r
        materiais da célula e vale de dentro do círculo anterior até este raio.\r
    material_fora: material entre o último círculo e a borda do ladrilho.\r
    n: subvolumes em cada lado do ladrilho (e no bloco central, n × n).\r
    camadas: subdivisões radiais por zona (bloco central → 1º círculo, entre círculos, último\r
        círculo → borda); sem isso, cada zona ganha camadas de espessura parecida com o\r
        espaçamento ao longo do círculo (pelo menos 1).\r
    area_exata: o círculo vira um polígono de 4n lados, de área menor; com True (padrão), os\r
        nós de cada círculo ficam num raio um pouco maior, de modo que a área do polígono\r
        seja πr² (as frações de volume saem exatas em qualquer n).\r
    centro: (x, y) dos círculos; sem isso, o centro do ladrilho. Fora do centro, os raios\r
        partem do centro dos círculos até a borda do ladrilho, e o bloco central é o\r
        ladrilho encolhido em torno desse ponto.\r
    """\r
\r
    x0: float\r
    y0: float\r
    largura: float\r
    altura: float\r
    aneis: list = field(default_factory=list)\r
    material_fora: int = 0\r
    n: int = 16\r
    camadas: list | None = None\r
    area_exata: bool = True\r
    centro: tuple | None = None\r
\r
    def malhar(self):\r
        """Devolve (nós (k, 2), subvolumes (m, 4), material por subvolume (m,))."""\r
        n = int(self.n)\r
        if n < 1:\r
            raise ValueError("n deve ser pelo menos 1.")\r
        x0, x1 = self.x0, self.x0 + self.largura\r
        y0, y1 = self.y0, self.y0 + self.altura\r
        c = np.array(self.centro if self.centro is not None else ((x0 + x1) / 2, (y0 + y1) / 2), float)\r
        raios = [float(r) for r, _ in self.aneis]\r
        if any(r2 <= r1 for r1, r2 in zip(raios, raios[1:])):\r
            raise ValueError("Os raios dos anéis devem ser crescentes.")\r
        folga = min(c[0] - x0, x1 - c[0], c[1] - y0, y1 - c[1])\r
        if raios and raios[-1] >= folga:\r
            raise ValueError(\r
                f"O círculo de raio {raios[-1]} não cabe no ladrilho {self.largura} × {self.altura} "\r
                f"em torno de ({c[0]}, {c[1]}): a distância até a borda mais próxima é {folga:.6g}."\r
            )\r
\r
        # pontos da borda do ladrilho (relativos a c), 4n, anti-horário a partir do canto\r
        # inferior esquerdo; mesma ordem do contorno do bloco central\r
        t = np.linspace(0.0, 1.0, n + 1)[:-1]\r
        bx0, bx1, by0, by1 = x0 - c[0], x1 - c[0], y0 - c[1], y1 - c[1]\r
        borda = np.vstack(\r
            [\r
                np.c_[bx0 + (bx1 - bx0) * t, np.full(n, by0)],\r
                np.c_[np.full(n, bx1), by0 + (by1 - by0) * t],\r
                np.c_[bx1 - (bx1 - bx0) * t, np.full(n, by1)],\r
                np.c_[np.full(n, bx0), by1 - (by1 - by0) * t],\r
            ]\r
        )\r
\r
        if not raios:  # sem inclusão: grade n × n\r
            xs = np.linspace(bx0, bx1, n + 1)\r
            ys = np.linspace(by0, by1, n + 1)\r
            X, Y = np.meshgrid(xs, ys)\r
            nos = np.c_[X.ravel(), Y.ravel()] + c\r
            gid = lambda i, j: j * (n + 1) + i\r
            el = [[gid(i, j + 1), gid(i + 1, j + 1), gid(i + 1, j), gid(i, j)] for j in range(n) for i in range(n)]\r
            return nos, np.array(el), np.full(len(el), self.material_fora)\r
\r
        # bloco central: o ladrilho encolhido em torno de c, com os cantos dentro do 1º círculo\r
        s = 0.6 * raios[0] / float(np.max(np.linalg.norm(borda, axis=1)))\r
        xs = np.linspace(s * bx0, s * bx1, n + 1)\r
        ys = np.linspace(s * by0, s * by1, n + 1)\r
        X, Y = np.meshgrid(xs, ys)\r
        nos = [np.c_[X.ravel(), Y.ravel()]]\r
        gid = lambda i, j: j * (n + 1) + i\r
        el = [[gid(i, j + 1), gid(i + 1, j + 1), gid(i + 1, j), gid(i, j)] for j in range(n) for i in range(n)]\r
        mat = [self.aneis[0][1]] * len(el)\r
        anel_ids = (\r
            [gid(i, 0) for i in range(n)]\r
            + [gid(n, j) for j in range(n)]\r
            + [gid(i, n) for i in range(n, 0, -1)]\r
            + [gid(0, j) for j in range(n, 0, -1)]\r
        )\r
\r
        # níveis ao longo dos raios que passam pelos pontos da borda\r
        direcao = borda / np.linalg.norm(borda, axis=1)[:, None]\r
        fator = 1.0\r
        if self.area_exata:\r
            # área do polígono de raio 1 com vértices nessas direções: ½ Σ sen(Δθ)\r
            ang = np.arctan2(direcao[:, 1], direcao[:, 0])\r
            dang = np.mod(np.roll(ang, -1) - ang, 2 * math.pi)\r
            fator = math.sqrt(math.pi / (0.5 * np.sum(np.sin(dang))))\r
            if raios[-1] * fator >= folga:\r
                raise ValueError(\r
                    f"Com a correção de área, o círculo de raio {raios[-1]} não cabe no ladrilho; "\r
                    "aumente n ou use area_exata=False."\r
                )\r
        niveis = [s * borda] + [r * fator * direcao for r in raios] + [borda]\r
        mats_zona = [m for _, m in self.aneis] + [self.material_fora]\r
        espac = [2 * math.pi * r / (4 * n) for r in raios] + [2 * math.pi * raios[-1] / (4 * n)]\r
        if self.camadas is None:\r
            camadas = []\r
            for z in range(len(niveis) - 1):\r
                esp = float(np.mean(np.linalg.norm(niveis[z + 1] - niveis[z], axis=1)))\r
                camadas.append(max(1, math.ceil(esp / espac[min(z, len(espac) - 1)])))\r
        else:\r
            camadas = [int(k) for k in self.camadas]\r
            if len(camadas) != len(niveis) - 1 or min(camadas) < 1:\r
                raise ValueError(f"camadas deve ter {len(niveis) - 1} inteiros ≥ 1.")\r
\r
        total = (n + 1) ** 2\r
        ids_ant = anel_ids\r
        N = 4 * n\r
        for z, nz in enumerate(camadas):\r
            for k in range(1, nz + 1):\r
                f = k / nz\r
                pts = (1 - f) * niveis[z] + f * niveis[z + 1]\r
                ids = list(range(total, total + N))\r
                nos.append(pts)\r
                total += N\r
                for q in range(N):\r
                    el.append([ids_ant[q], ids_ant[(q + 1) % N], ids[(q + 1) % N], ids[q]])\r
                    mat.append(mats_zona[z])\r
                ids_ant = ids\r
        return np.vstack(nos) + c, np.array(el), np.array(mat)\r
\r
\r
def montar(ladrilhos, largura: float, altura: float, materiais: list[Material], origem: str = "",\r
           periodica=(True, True), apoio: str = "primeira") -> Malha:\r
    """Junta os ladrilhos numa \`Malha\` e confere que ela fecha.\r
\r
    periodica: (em x2, em x3). Numa direção periódica, as arestas das bordas opostas que\r
    coincidem depois de dobrar viram a mesma face; numa direção não periódica, as bordas\r
    ficam livres (faces usadas por um só subvolume).\r
    apoio: "primeira" prende a face 0 (como antes); "central" prende a face da borda\r
    inferior mais perto de x2 = W/2. Com uma face só, o C* não depende de qual (A06, A45).\r
    """\r
    W, H = float(largura), float(altura)\r
    per = (bool(periodica[0]), bool(periodica[1]))\r
    nos, el, mat = [], [], []\r
    base = 0\r
    for lad in ladrilhos:\r
        p, e, m = lad.malhar()\r
        nos.append(p)\r
        el.append(e + base)\r
        mat.append(m)\r
        base += len(p)\r
    xy = np.vstack(nos)\r
    elems = np.vstack(el)\r
    mats = np.concatenate(mat).astype(int)\r
    if mats.min() < 0 or mats.max() >= len(materiais):\r
        raise ValueError("Índice de material fora da lista de materiais.")\r
\r
    # orientação horária no plano físico (a do gerador do app) e área de cada subvolume\r
    p = xy[elems]\r
    area = 0.5 * np.sum(p[:, :, 0] * np.roll(p[:, :, 1], -1, 1) - np.roll(p[:, :, 0], -1, 1) * p[:, :, 1], axis=1)\r
    if np.any(area == 0):\r
        raise ValueError("Há subvolume de área nula.")\r
    elems = np.where((area > 0)[:, None], elems[:, ::-1], elems)\r
    if not math.isclose(np.abs(area).sum(), W * H, rel_tol=1e-9):\r
        raise ValueError(f"Os ladrilhos cobrem área {np.abs(area).sum():.12g}, e a célula tem {W * H:.12g}.")\r
\r
    # cada subvolume é transladado (de múltiplos de W e H) para o centro dele cair em\r
    # [0, W) × [0, H): a malha fica desenhada dentro da célula; os nós são unificados\r
    p = xy[elems]\r
    cen = p.mean(axis=1)\r
    desloc = np.c_[-np.floor(cen[:, 0] / W) * W * per[0], -np.floor(cen[:, 1] / H) * H * per[1]]\r
    p = p + desloc[:, None, :]\r
    escala = max(W, H)\r
    chave_no = {}\r
    novos, elems2 = [], np.empty_like(elems)\r
    for j in range(len(elems)):\r
        for q in range(4):\r
            k = (round(p[j, q, 0] / escala * 1e10), round(p[j, q, 1] / escala * 1e10))\r
            if k not in chave_no:\r
                chave_no[k] = len(novos)\r
                novos.append(p[j, q])\r
            elems2[j, q] = chave_no[k]\r
    xy, elems = np.array(novos), elems2\r
\r
    # chaves dos nós com as coordenadas dobradas na célula\r
    def dobra(v, L, periodico=True):\r
        u = (np.mod(v, L) if periodico else np.asarray(v, float)) / L\r
        if periodico:\r
            u = np.where(np.isclose(u, 1.0, rtol=0, atol=1e-9), 0.0, u)\r
        return np.round(u * 1e9).astype(np.int64)\r
\r
    kx, ky = dobra(xy[:, 0], W, per[0]), dobra(xy[:, 1], H, per[1])\r
    faces: dict = {}\r
    usos: dict = {}\r
    pontos_medios: list = []\r
    ef = np.empty_like(elems)\r
    for j, e in enumerate(elems):\r
        for q in range(4):\r
            a, b = (kx[e[q]], ky[e[q]]), (kx[e[(q + 1) % 4]], ky[e[(q + 1) % 4]])\r
            # o ponto médio dobrado desfaz a ambiguidade de uma borda com só 2 subvolumes\r
            # (as duas metades dobram para as mesmas extremidades, mas não para o mesmo meio)\r
            pm = 0.5 * (xy[e[q]] + xy[e[(q + 1) % 4]])\r
            meio = (int(dobra(pm[0], W, per[0])), int(dobra(pm[1], H, per[1])))\r
            chave = ((a, b) if a < b else (b, a)) + (meio,)\r
            if chave not in faces:\r
                faces[chave] = len(faces)\r
                pontos_medios.append(pm)\r
            ef[j, q] = faces[chave]\r
            usos[chave] = usos.get(chave, 0) + 1\r
\r
    def na_borda_livre(pm):\r
        tol = 1e-9 * max(W, H)\r
        return ((not per[0]) and (abs(pm[0]) < tol or abs(pm[0] - W) < tol)) or (\r
            (not per[1]) and (abs(pm[1]) < tol or abs(pm[1] - H) < tol))\r
\r
    soltas = sum(1 for k, u in usos.items() if u != 2 and not (u == 1 and na_borda_livre(pontos_medios[faces[k]])))\r
    if soltas:\r
        raise ValueError(\r
            f"{soltas} face(s) não ligam exatamente dois subvolumes: os lados vizinhos dos ladrilhos "\r
            "não têm os mesmos nós, ou os ladrilhos não formam um domínio fundamental da célula."\r
        )\r
    nf = len(faces)\r
    restricoes = np.zeros((nf, 3), dtype=int)\r
    if apoio == "central":\r
        tol = 1e-9 * max(W, H)\r
        # face horizontal na borda inferior (y = 0; com periodicidade em x3, o topo é a mesma\r
        # borda) mais perto do meio da largura\r
        melhor = None\r
        for j in range(len(elems)):\r
            for q in range(4):\r
                a, b = xy[elems[j, q]], xy[elems[j, (q + 1) % 4]]\r
                if abs(a[1] - b[1]) > tol:\r
                    continue\r
                if abs(a[1]) < tol or (per[1] and abs(a[1] - H) < tol):\r
                    xm = 0.5 * (a[0] + b[0])\r
                    k = (abs(xm - W / 2), xm)\r
                    if melhor is None or k < melhor[0]:\r
                        melhor = (k, int(ef[j, q]))\r
        if melhor is None:\r
            raise ValueError("No face on the bottom border to fix.")\r
        restricoes[melhor[1], :] = 1\r
    elif apoio == "primeira":\r
        restricoes[0, :] = 1\r
    else:\r
        raise ValueError(f"Apoio desconhecido: {apoio!r} (use 'central' ou 'primeira').")\r
    malha = Malha(\r
        nos_id=np.arange(1, len(xy) + 1),\r
        nos_xy=xy,\r
        materiais=materiais,\r
        elem_material=mats,\r
        elem_nos=elems,\r
        elem_faces=ef,\r
        n_faces=nf,\r
        restricoes=restricoes,\r
        origem=origem,\r
    )\r
    malha.extras["largura"], malha.extras["altura"] = W, H\r
    return malha\r
\r
\r
def fracoes(malha: Malha) -> np.ndarray:\r
    """Fração de área de cada material (índice na lista de materiais)."""\r
    p = malha.nos_xy[malha.elem_nos]\r
    a = 0.5 * np.abs(np.sum(p[:, :, 0] * np.roll(p[:, :, 1], -1, 1) - np.roll(p[:, :, 0], -1, 1) * p[:, :, 1], axis=1))\r
    return np.bincount(malha.elem_material, weights=a, minlength=len(malha.materiais)) / a.sum()\r
\r
\r
# --------------------------------------------------------------------------- células prontas\r
\r
\r
def celula_quadrada(lado: float, aneis, material_fora: int, materiais, n: int = 16, camadas=None, area_exata=True) -> Malha:\r
    """Arranjo quadrado: célula lado × lado com a inclusão (e seus anéis) no centro."""\r
    lad = Ladrilho(0.0, 0.0, lado, lado, list(aneis), material_fora, n, camadas, area_exata)\r
    return montar([lad], lado, lado, materiais, origem="celula_quadrada")\r
\r
\r
def celula_hexagonal(espacamento: float, aneis, material_fora: int, materiais, n: int = 16, camadas=None, area_exata=True) -> Malha:\r
    """Arranjo hexagonal: célula a × √3a (a = distância entre centros de fibras vizinhas).\r
\r
    Montada com dois ladrilhos a × √3a/2, cada um com uma fibra no centro; o de cima está\r
    deslocado de a/2 e atravessa a borda periódica. É o mesmo arranjo da célula com uma fibra\r
    no centro e quartos de fibra nos cantos, transladado (as propriedades efetivas não mudam).\r
    \`n\` precisa ser par, para os nós dos dois ladrilhos coincidirem na fronteira entre eles.\r
    """\r
    if n % 2:\r
        raise ValueError("Na célula hexagonal, n precisa ser par.")\r
    a, h = float(espacamento), math.sqrt(3) * espacamento / 2\r
    ladrilhos = [\r
        Ladrilho(0.0, 0.0, a, h, list(aneis), material_fora, n, camadas, area_exata),\r
        Ladrilho(-a / 2, h, a, h, list(aneis), material_fora, n, camadas, area_exata),\r
    ]\r
    return montar(ladrilhos, a, 2 * h, materiais, origem="celula_hexagonal")\r
\r
\r
def celula_de_inclusoes(largura: float, altura: float, inclusoes, material_fora: int, materiais,\r
                        n: int = 16, area_exata: bool = True) -> Malha:\r
    """Malha ajustada a partir de uma lista de inclusões circulares inteiras, como no editor do app.\r
\r
    inclusoes: [{"cx", "cy", "raio", "material"}, ...]. Inclusões com o mesmo centro (na célula\r
    periódica) formam anéis; onde se sobrepõem, vale a que vem depois na lista (a regra do\r
    editor). Arranjos aceitos:\r
    - um centro: um ladrilho do tamanho da célula, centrado nele;\r
    - dois centros deslocados de (W/2, H/2): dois ladrilhos W × H/2 (arranjo hexagonal e,\r
      em geral, retangular centrado); n precisa ser par.\r
    Outros arranjos dão erro com a explicação (para eles, use a grade ou as fatias do editor).\r
    """\r
    W, H = float(largura), float(altura)\r
    tol = 1e-9 * max(W, H)\r
    grupos: list = []  # [(cx, cy, [(raio, material, ordem), ...])]\r
    for ordem, inc in enumerate(inclusoes):\r
        cx, cy, r = float(inc["cx"]) % W, float(inc["cy"]) % H, float(inc["raio"])\r
        if not r > 0:\r
            raise ValueError("Toda inclusão precisa de raio maior que zero.")\r
        for g in grupos:\r
            dx = (cx - g[0] + W / 2) % W - W / 2\r
            dy = (cy - g[1] + H / 2) % H - H / 2\r
            if abs(dx) < tol and abs(dy) < tol:\r
                g[2].append((r, int(inc["material"]), ordem))\r
                break\r
        else:\r
            grupos.append((cx, cy, [(r, int(inc["material"]), ordem)]))\r
\r
    def aneis_do(grupo):\r
        # zonas entre raios consecutivos; vale a última inclusão da lista que cobre a zona\r
        raios = sorted({r for r, _, _ in grupo[2]})\r
        aneis = []\r
        for r in raios:\r
            cobrem = [(o, m) for rr, m, o in grupo[2] if rr >= r - tol]\r
            mat = max(cobrem)[1]\r
            if aneis and aneis[-1][1] == mat:\r
                aneis[-1] = (r, mat)  # zona com o mesmo material da anterior: junta\r
            else:\r
                aneis.append((r, mat))\r
        return aneis\r
\r
    if len(grupos) == 1:\r
        cx, cy, _ = grupos[0]\r
        aneis = aneis_do(grupos[0])\r
        if aneis[-1][0] < min(cx, W - cx, cy, H - cy):\r
            # o círculo cabe na célula: o ladrilho é a própria célula, com os raios partindo do\r
            # centro da inclusão (a malha fica toda dentro de [0, W] × [0, H])\r
            lads = [Ladrilho(0.0, 0.0, W, H, aneis, material_fora, n, None, area_exata, centro=(cx, cy))]\r
        else:\r
            # atravessa a borda periódica: ladrilho = célula transladada, centrado na inclusão\r
            lads = [Ladrilho(cx - W / 2, cy - H / 2, W, H, aneis, material_fora, n, None, area_exata)]\r
    elif len(grupos) == 2:\r
        (ax, ay, _), (bx, by, _) = grupos\r
        dx = (bx - ax) % W\r
        dy = (by - ay) % H\r
        if not (abs(dx - W / 2) < tol and abs(dy - H / 2) < tol):\r
            raise ValueError(\r
                "Malha ajustada com duas inclusões: os centros precisam estar deslocados de meia "\r
                "célula nas duas direções (arranjo hexagonal ou retangular centrado)."\r
            )\r
        if n % 2:\r
            raise ValueError("Com duas inclusões, n precisa ser par.")\r
        lads = [\r
            Ladrilho(ax - W / 2, ay - H / 4, W, H / 2, aneis_do(grupos[0]), material_fora, n, None, area_exata),\r
            Ladrilho(ax, ay + H / 4, W, H / 2, aneis_do(grupos[1]), material_fora, n, None, area_exata,\r
                     centro=(ax + W / 2, ay + H / 2)),\r
        ]\r
    else:\r
        raise ValueError(\r
            "A malha ajustada aceita uma inclusão (com anéis concêntricos) ou duas no arranjo "\r
            "hexagonal/retangular centrado. Para outros arranjos, use a grade ou as fatias."\r
        )\r
    return montar(lads, W, H, materiais, origem="celula_de_inclusoes")\r
\r
\r
def celula_de_regioes(largura: float, altura: float, regioes, circulos, materiais, n: int = 8,\r
                      periodica=(True, True), material_fundo: int | None = None,\r
                      area_exata: bool = True) -> Malha:\r
    """Malha ajustada de uma célula com retângulos e círculos, como no modelador do app.\r
\r
    regioes: [{"x", "y", "largura", "altura", "material"}, ...]; onde se sobrepõem, vale a que\r
        vem depois. O que nenhuma região cobre recebe \`material_fundo\` (sem ele, é erro).\r
    circulos: [{"cx", "cy", "raio", "material"}, ...]; círculos com o mesmo centro formam\r
        anéis (vale o que vem depois onde se sobrepõem, como em \`celula_de_inclusoes\`).\r
\r
    As bordas dos retângulos cortam a célula inteira numa grade de ladrilhos. Cada círculo fica\r
    no ladrilho que contém o seu centro (malha em "O"); se dois círculos caem no mesmo\r
    ladrilho, ele é dividido no meio entre os centros. Todo ladrilho tem n subvolumes em cada\r
    lado (com só retângulos, é a malha de regiões do app com n divisões por região). Um\r
    círculo cortado por uma borda de região (ou pela divisão entre dois círculos) é erro.\r
\r
    Sem retângulos internos (a célula é de um material só, fora os círculos), os arranjos de\r
    \`celula_de_inclusoes\` (círculos atravessando a borda periódica, hexagonal) continuam\r
    aceitos e dão a mesma malha de antes, mas o apoio é sempre o da face central.\r
    """\r
    W, H = float(largura), float(altura)\r
    tol = 1e-9 * max(W, H)\r
    n = int(n)\r
    if n < 1:\r
        raise ValueError("n deve ser pelo menos 1.")\r
    regs = [dict(x=float(r["x"]), y=float(r["y"]), w=float(r["largura"]), h=float(r["altura"]),\r
                 m=int(r["material"])) for r in regioes]\r
    for r in regs:\r
        if not (r["w"] > 0 and r["h"] > 0):\r
            raise ValueError("Every rectangle needs a width and height greater than zero.")\r
\r
    def material_em(x, y):\r
        m = material_fundo\r
        for r in regs:\r
            if r["x"] - tol <= x <= r["x"] + r["w"] + tol and r["y"] - tol <= y <= r["y"] + r["h"] + tol:\r
                m = r["m"]\r
        if m is None:\r
            raise ValueError(f"The point ({x:.6g}, {y:.6g}) is not in any rectangle: cover the whole cell or choose a matrix material.")\r
        return m\r
\r
    def cortes(vals, L):\r
        v = sorted({0.0, L} | {min(max(c, 0.0), L) for c in vals})\r
        out = [v[0]]\r
        for c in v[1:]:\r
            if c - out[-1] > tol:\r
                out.append(c)\r
        out[-1] = L\r
        return out\r
\r
    xs = cortes([c for r in regs for c in (r["x"], r["x"] + r["w"])], W)\r
    ys = cortes([c for r in regs for c in (r["y"], r["y"] + r["h"])], H)\r
\r
    # grupos de círculos concêntricos\r
    grupos: list = []\r
    for ordem, c in enumerate(circulos):\r
        cx, cy, r = float(c["cx"]), float(c["cy"]), float(c["raio"])\r
        if not r > 0:\r
            raise ValueError("Every circle needs a radius greater than zero.")\r
        for g in grupos:\r
            if abs(cx - g[0]) < tol and abs(cy - g[1]) < tol:\r
                g[2].append((r, int(c["material"]), ordem))\r
                break\r
        else:\r
            grupos.append((cx, cy, [(r, int(c["material"]), ordem)]))\r
\r
    def aneis_do(grupo):\r
        raios = sorted({r for r, _, _ in grupo[2]})\r
        aneis = []\r
        for r in raios:\r
            mat = max((o, m) for rr, m, o in grupo[2] if rr >= r - tol)[1]\r
            if aneis and aneis[-1][1] == mat:\r
                aneis[-1] = (r, mat)\r
            else:\r
                aneis.append((r, mat))\r
        return aneis\r
\r
    fundo_unico = len(xs) == 2 and len(ys) == 2\r
    atravessa = any(max(r for r, _, _ in g[2]) >= min(g[0], W - g[0], g[1], H - g[1]) for g in grupos)\r
    if grupos and fundo_unico and atravessa and all(per for per in periodica):\r
        # célula de um material com círculos: os arranjos (e as malhas) de celula_de_inclusoes\r
        fora = material_em(W / 2, H / 2)\r
        inc = [dict(cx=float(c["cx"]), cy=float(c["cy"]), raio=float(c["raio"]), material=int(c["material"]))\r
               for c in circulos]\r
        malha = celula_de_inclusoes(W, H, inc, fora, materiais, n=n, area_exata=area_exata)\r
        return _reapoiar(malha, W, H)\r
\r
    def idx(vals, v):\r
        for i in range(len(vals) - 1):\r
            if vals[i] - tol <= v <= vals[i + 1] + tol:\r
                return i\r
        raise ValueError(f"A circle center ({v:.6g}) is outside the cell; with rectangles, every circle must be inside the cell.")\r
\r
    # divide os ladrilhos com mais de um círculo no meio entre os centros\r
    for _ in range(4 * len(grupos) + 1):\r
        por_lad: dict = {}\r
        for g in grupos:\r
            por_lad.setdefault((idx(xs, g[0]), idx(ys, g[1])), []).append(g)\r
        cheio = next((v for v in por_lad.values() if len(v) > 1), None)\r
        if cheio is None:\r
            break\r
        a, b = cheio[0], cheio[1]\r
        if abs(a[0] - b[0]) >= abs(a[1] - b[1]):\r
            xs = sorted(xs + [(a[0] + b[0]) / 2])\r
        else:\r
            ys = sorted(ys + [(a[1] + b[1]) / 2])\r
\r
    circ_do: dict = {}\r
    for g in grupos:\r
        i, j = idx(xs, g[0]), idx(ys, g[1])\r
        aneis = aneis_do(g)\r
        R = aneis[-1][0]\r
        folga = min(g[0] - xs[i], xs[i + 1] - g[0], g[1] - ys[j], ys[j + 1] - g[1])\r
        if folga <= tol:\r
            raise ValueError(\r
                f"The circle at ({g[0]:.6g}, {g[1]:.6g}) has its center on a rectangle edge: "\r
                "a circle must lie entirely inside one rectangle."\r
            )\r
        if R >= folga:\r
            raise ValueError(\r
                f"The circle of radius {R:.6g} at ({g[0]:.6g}, {g[1]:.6g}) crosses a rectangle edge or is "\r
                f"too close to another circle (radius must be below {folga:.6g})."\r
            )\r
        circ_do[(i, j)] = (g, aneis)\r
\r
    lads = []\r
    for j in range(len(ys) - 1):\r
        for i in range(len(xs) - 1):\r
            x0, x1, y0, y1 = xs[i], xs[i + 1], ys[j], ys[j + 1]\r
            if (i, j) in circ_do:\r
                g, aneis = circ_do[(i, j)]\r
                # material em volta: o da região no ponto do ladrilho mais longe do círculo\r
                fora = material_em(x0 + tol * 10 if g[0] - x0 > x1 - g[0] else x1 - tol * 10,\r
                                   y0 + tol * 10 if g[1] - y0 > y1 - g[1] else y1 - tol * 10)\r
                lads.append(Ladrilho(x0, y0, x1 - x0, y1 - y0, aneis, fora, n, None, area_exata, centro=(g[0], g[1])))\r
            else:\r
                lads.append(Ladrilho(x0, y0, x1 - x0, y1 - y0, [], material_em((x0 + x1) / 2, (y0 + y1) / 2), n))\r
    return montar(lads, W, H, materiais, origem="celula_de_regioes", periodica=periodica, apoio="central")\r
\r
\r
def _reapoiar(malha: Malha, W, H) -> Malha:\r
    """A malha de \`celula_de_inclusoes\` com o apoio na face central da borda inferior."""\r
    nova = malha\r
    nf = malha.n_faces\r
    p = malha.nos_xy[malha.elem_nos]\r
    tol = 1e-9 * max(W, H)\r
    melhor = None\r
    for j in range(malha.n_subvolumes):\r
        for q in range(4):\r
            a, b = p[j, q], p[j, (q + 1) % 4]\r
            if abs(a[1]) < tol and abs(b[1]) < tol:\r
                xm = 0.5 * (a[0] + b[0])\r
                k = (abs(xm - W / 2), xm)\r
                if melhor is None or k < melhor[0]:\r
                    melhor = (k, int(malha.elem_faces[j, q]))\r
    if melhor is None:\r
        return nova\r
    r = np.zeros((nf, 3), dtype=int)\r
    r[melhor[1], :] = 1\r
    nova.restricoes = r\r
    return nova\r
\r
\r
def para_json(malha: Malha, ids_materiais: list[str]) -> dict:\r
    """Chaves de malha do .json do modelador do app, com o material de cada subvolume.\r
\r
    Devolve nodes, faces (pares de nós de cada aresta), elements, elementsFaces,\r
    correctedFacesIds (id da face periódica de cada aresta), supportedFaces e\r
    elementMaterials (id do material de cada subvolume, de \`ids_materiais\`).\r
    """\r
    arestas: dict = {}\r
    faces, corrigidas = [], []\r
    ef = np.empty_like(malha.elem_nos)\r
    for j, (e, fids) in enumerate(zip(malha.elem_nos, malha.elem_faces)):\r
        for q in range(4):\r
            a, b = int(e[q]), int(e[(q + 1) % 4])\r
            k = (a, b) if a < b else (b, a)\r
            if k not in arestas:\r
                arestas[k] = len(faces)\r
                faces.append([a, b])\r
                corrigidas.append(int(fids[q]))\r
            ef[j, q] = arestas[k]\r
    presas = set(np.flatnonzero(malha.restricoes[:, :2].any(axis=1)).tolist())\r
    return {\r
        "nodes": malha.nos_xy.tolist(),\r
        "faces": faces,\r
        "elements": malha.elem_nos.tolist(),\r
        "elementsFaces": ef.tolist(),\r
        "correctedFacesIds": corrigidas,\r
        "supportedFaces": [i for i, f in enumerate(corrigidas) if f in presas],\r
        "elementMaterials": [ids_materiais[m] for m in malha.elem_material],\r
    }\r
\r
\r
# --------------------------------------------------------------------------- exportação\r
\r
\r
def para_fvt(malha: Malha) -> str:\r
    """Texto .fvt da malha, no formato que \`ler_fvt_texto\` e o app leem.\r
\r
    Fases ortotrópicas vão em %MATERIAL.ORTHOTROPIC. Faces com os três graus presos vão em\r
    %LOAD.CASE.FACE.PRESCRIBED.DISPLACEMENT (graus 1 e 2; o leitor prende também o\r
    antiplano); faces com só o antiplano preso, em ...DISPLACEMENT.OUT.\r
    """\r
    from .material import CONSTANTES_ORTOTROPICAS\r
\r
    L = ["", "%NODE", str(len(malha.nos_xy)), "", "%NODE.COORD", str(len(malha.nos_xy))]\r
    for i, (x, y) in enumerate(malha.nos_xy, start=1):\r
        L.append(f"{i}\\t{_js_num(float(x))}\\t{_js_num(float(y))}\\t0")\r
\r
    mats = malha.materiais\r
    L += ["", "%MATERIAL", str(len(mats)), "", "%MATERIAL.LABEL", str(len(mats))]\r
    for i, m in enumerate(mats, start=1):\r
        L.append(f"{i}\\t'{m.rotulo or f'Material {i}'}'")\r
    iso = [i for i, m in enumerate(mats, start=1) if m.isotropico]\r
    orto = [i for i, m in enumerate(mats, start=1) if not m.isotropico]\r
    if iso or not orto:\r
        L += ["", "%MATERIAL.ISOTROPIC", str(len(iso))]\r
        for i in iso:\r
            L.append(f"{i}\\t{_js_num(float(mats[i - 1].E))}\\t{_js_num(float(mats[i - 1].nu))}")\r
    if orto:\r
        L += ["", "%MATERIAL.ORTHOTROPIC", str(len(orto))]\r
        for i in orto:\r
            m = mats[i - 1]\r
            if m.ortotropicas is None:\r
                raise ValueError(f"Material {i}: para exportar, dê as constantes E1..G23 (não só a matriz C).")\r
            L.append(f"{i}\\t" + "\\t".join(_js_num(float(m.ortotropicas[k])) for k in CONSTANTES_ORTOTROPICAS))\r
\r
    ne = malha.n_subvolumes\r
    L += ["", "%ELEMENT", str(ne), "", "%ELEMENT.C4", str(ne)]\r
    for i, (e, m) in enumerate(zip(malha.elem_nos, malha.elem_material), start=1):\r
        L.append(f"{i}\\t{m + 1}\\t0\\t3\\t" + "\\t".join(str(v + 1) for v in e))\r
    L += ["", "%ELEMENT.C4.FACES", str(ne)]\r
    for i, f in enumerate(malha.elem_faces, start=1):\r
        L.append(f"{i}\\t" + "\\t".join(str(v + 1) for v in f))\r
\r
    r = malha.restricoes\r
    plano, fora = [], []\r
    for f, (u2, u3, u1) in enumerate(r, start=1):\r
        if (u2 or u3) and not u1:\r
            raise ValueError(f"Face {f}: o .fvt não representa grau no plano preso sem o antiplano.")\r
        if u2 or u3:\r
            plano += [(f, 1)] * u2 + [(f, 2)] * u3\r
        elif u1:\r
            fora.append((f, 3))\r
    L += ["", "%LOAD.CASE.PRESCRIBED.DISPLACEMENT", str(len(plano))]\r
    L += ["", "%LOAD.CASE.FACE.PRESCRIBED.DISPLACEMENT", str(len(plano))]\r
    L += [f"{k}\\t{f}\\t{g}\\t0" for k, (f, g) in enumerate(plano, start=1)]\r
    if fora:\r
        L += ["", "%LOAD.CASE.FACE.PRESCRIBED.DISPLACEMENT.OUT", str(len(fora))]\r
        L += [f"{k}\\t{f}\\t{g}\\t0" for k, (f, g) in enumerate(fora, start=1)]\r
    L += ["", "%END"]\r
    return "\\n".join(L)\r
`,C=`"""Estudo de convergência de malha: análise de uma sequência de malhas refinadas.

Recebe as constantes de engenharia de malhas cada vez mais finas (cada uma com o
parâmetro de refinamento multiplicado por \`razao\`, em geral 2: n, 2n, 4n...) e devolve,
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

# ordem de exibição; nomes das chaves de \`Resultado.propriedades\`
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
`,E=`"""Leitura de malhas FVDAM 2D: arquivos .fvt e projetos .json do gerador de malhas.\r
\r
O leitor de .fvt reproduz o \`parseFile\` do app TypeScript (src/app/Home), inclusive\r
nos detalhes que afetam o resultado:\r
\r
- a coordenada y é lida como está, e o sinal é trocado só na geometria (ver nucleo.py);\r
- o material do subvolume é procurado pelo id (cai no primeiro material se não achar),\r
  mas a área entra no material da posição \`id - 1\`;\r
- o número de faces é o maior id de face citado em %ELEMENT.C4.FACES;\r
- %LOAD.CASE.FACE.PRESCRIBED.DISPLACEMENT prende o grau de liberdade no plano indicado\r
  e também o grau antiplano da face; ...DISPLACEMENT.OUT prende só o grau indicado.\r
\r
Um .json do gerador é convertido no texto .fvt por \`gerar_fvt\`, que é a tradução de\r
\`generateFvtFile\` (src/app/Home/MeshGenerator/MeshGenerator.controller.tsx).\r
\r
Fases ortotrópicas (extensão do núcleo Python; o app TypeScript ainda não lê):\r
\r
- no .fvt, a seção \`%MATERIAL.ORTHOTROPIC\`, uma linha por material com\r
  \`id  E1  E2  E3  nu12  nu13  nu23  G12  G13  G23\` (eixos do material = eixos da célula,\r
  x1 contínuo). Pode conviver com \`%MATERIAL.ISOTROPIC\`, com ids distintos;\r
- no .json, um material com a chave \`"orthotropic": {"E1": ..., ..., "G23": ...}\` vai para\r
  essa seção (sem a chave, o material continua isotrópico com \`young\` e \`poisson\`);\r
- em Python, \`Material(..., C=matriz_6x6)\` dá a rigidez direto.\r
"""\r
\r
from __future__ import annotations\r
\r
import json\r
import math\r
from dataclasses import dataclass, field\r
from pathlib import Path\r
\r
import numpy as np\r
\r
from .material import CONSTANTES_ORTOTROPICAS, rigidez_isotropica, rigidez_ortotropica, verificar_ortotropia_alinhada\r
\r
\r
@dataclass\r
class Material:\r
    """Fase da célula.\r
\r
    Isotrópica: E e nu. Ortotrópica: \`ortotropicas\` com E1..G23 (ver\r
    CONSTANTES_ORTOTROPICAS) ou \`C\` 6x6 em Voigt [11, 22, 33, 23, 13, 12]. Se houver C,\r
    ela prevalece. Para material não isotrópico, E e nu ficam NaN.\r
    """\r
\r
    id: int\r
    E: float = float("nan")\r
    nu: float = float("nan")\r
    rotulo: str = ""\r
    area: float = 0.0\r
    ortotropicas: dict | None = None\r
    C: np.ndarray | None = None\r
\r
    @property\r
    def isotropico(self) -> bool:\r
        return self.C is None and self.ortotropicas is None\r
\r
    def rigidez(self) -> np.ndarray:\r
        """Matriz C 6x6 da fase, conferida contra o que a formulação 2D admite."""\r
        if self.C is not None:\r
            return verificar_ortotropia_alinhada(self.C, self.rotulo or f"material {self.id}")\r
        if self.ortotropicas is not None:\r
            faltam = [k for k in CONSTANTES_ORTOTROPICAS if k not in self.ortotropicas]\r
            if faltam:\r
                raise ValueError(f"Material {self.id}: faltam as constantes {faltam}.")\r
            return rigidez_ortotropica(*(float(self.ortotropicas[k]) for k in CONSTANTES_ORTOTROPICAS))\r
        return rigidez_isotropica(self.E, self.nu)\r
\r
\r
@dataclass\r
class Malha:\r
    """Malha lida, com índices base 0 nos arrays."""\r
\r
    nos_id: np.ndarray  # (nn,) ids dos nós como no arquivo\r
    nos_xy: np.ndarray  # (nn, 2) coordenadas como no arquivo\r
    materiais: list[Material]\r
    elem_material: np.ndarray  # (ne,) índice em \`materiais\` usado no cálculo\r
    elem_nos: np.ndarray  # (ne, 4) índices em nos_xy\r
    elem_faces: np.ndarray  # (ne, 4) índices de face (base 0)\r
    n_faces: int\r
    restricoes: np.ndarray  # (n_faces, 3) 1 = preso: [u2, u3, u1 antiplano]\r
    origem: str = ""\r
    extras: dict = field(default_factory=dict)\r
\r
    @property\r
    def n_subvolumes(self) -> int:\r
        return len(self.elem_nos)\r
\r
\r
# --------------------------------------------------------------------------- .fvt\r
\r
\r
def _num(s: str) -> float:\r
    """Como o Number() do JavaScript: texto vazio vira 0, texto inválido vira NaN."""\r
    s = s.strip()\r
    if s == "":\r
        return 0.0\r
    try:\r
        return float(s)\r
    except ValueError:\r
        return float("nan")\r
\r
\r
def _int(s: str) -> int:\r
    return int(_num(s))\r
\r
\r
def _campos(linha: str) -> list[str]:\r
    # Mesmo tratamento do app: tira espaços e separa por tabulação.\r
    return linha.replace(" ", "").split("\\t")\r
\r
\r
def ler_fvt_texto(texto: str, origem: str = "") -> Malha:\r
    linhas = texto.replace("\\r\\n", "\\n").replace("\\r", "\\n").split("\\n")\r
    nos_id: list[int] = []\r
    nos_xy: list[tuple[float, float]] = []\r
    materiais: list[Material] = []\r
    materiais_orto: list[Material] = []\r
    rotulos: list[str] = []\r
    elem_mat_id: list[int] = []\r
    elem_mat_pos: list[int] = []\r
    elem_nos_id: list[list[int]] = []\r
    faces_linhas: list[list[int]] = []\r
    desloc: list[tuple[int, int]] = []\r
    desloc_out: list[tuple[int, int]] = []\r
\r
    for i, bruta in enumerate(linhas):\r
        linha = bruta.replace("\\r", "")\r
        if linha == "%NODE.COORD":\r
            n = int(linhas[i + 1])\r
            for j in range(n):\r
                c = _campos(linhas[i + 2 + j])\r
                nos_id.append(_int(c[0]))\r
                nos_xy.append((_num(c[1]), _num(c[2])))\r
        elif linha == "%MATERIAL.LABEL":\r
            n = int(linhas[i + 1])\r
            for j in range(n):\r
                l = linhas[i + 2 + j]\r
                # mesmo recorte do app: tira o primeiro e o último caractere depois do tab\r
                rotulos.append(l[l.index("\\t") + 2 : len(l) - 1] if "\\t" in l else "")\r
        elif linha == "%MATERIAL.ISOTROPIC":\r
            n = int(linhas[i + 1])\r
            for j in range(n):\r
                c = _campos(linhas[i + 2 + j])\r
                materiais.append(Material(id=_int(c[0]), E=_num(c[1]), nu=_num(c[2])))\r
        elif linha == "%MATERIAL.ORTHOTROPIC":\r
            n = int(linhas[i + 1])\r
            for j in range(n):\r
                c = _campos(linhas[i + 2 + j])\r
                if len(c) < 10:\r
                    raise ValueError(\r
                        "%MATERIAL.ORTHOTROPIC: cada linha precisa de id e 9 constantes "\r
                        "(E1 E2 E3 nu12 nu13 nu23 G12 G13 G23)."\r
                    )\r
                valores = dict(zip(CONSTANTES_ORTOTROPICAS, (_num(v) for v in c[1:10])))\r
                materiais_orto.append(Material(id=_int(c[0]), ortotropicas=valores))\r
        elif linha == "%ELEMENT.C4":\r
            n = int(linhas[i + 1])\r
            for j in range(n):\r
                c = _campos(linhas[i + 2 + j])\r
                elem_mat_id.append(_int(c[1]))\r
                elem_nos_id.append([_int(c[k]) for k in (4, 5, 6, 7)])\r
        elif linha == "%ELEMENT.C4.FACES":\r
            n = int(linhas[i + 1])\r
            for j in range(n):\r
                c = _campos(linhas[i + 2 + j])\r
                faces_linhas.append([_int(c[k]) for k in (1, 2, 3, 4)])\r
        elif linha == "%LOAD.CASE.FACE.PRESCRIBED.DISPLACEMENT":\r
            n = int(linhas[i + 1])\r
            for j in range(n):\r
                c = _campos(linhas[i + 2 + j])\r
                desloc.append((_int(c[1]), _int(c[2])))\r
        elif linha == "%LOAD.CASE.FACE.PRESCRIBED.DISPLACEMENT.OUT":\r
            n = int(linhas[i + 1])\r
            for j in range(n):\r
                c = _campos(linhas[i + 2 + j])\r
                desloc_out.append((_int(c[1]), _int(c[2])))\r
\r
    if materiais_orto:\r
        # Com fases ortotrópicas, os materiais ficam em ordem de id (as duas seções juntas),\r
        # para que a posição \`id - 1\` usada na área continue apontando o material certo.\r
        # Sem elas, a ordem é a do arquivo, como no app.\r
        materiais = sorted(materiais + materiais_orto, key=lambda m: m.id)\r
        ids = [m.id for m in materiais]\r
        if len(set(ids)) != len(ids):\r
            raise ValueError("Id de material repetido entre %MATERIAL.ISOTROPIC e %MATERIAL.ORTHOTROPIC.")\r
    if not materiais or not nos_id:\r
        raise ValueError("Formato de arquivo inválido: sem nós ou sem materiais.")\r
    for k, r in enumerate(rotulos[: len(materiais)]):\r
        materiais[k].rotulo = r\r
\r
    # nós por id (o app usa o primeiro nó se o id não existir)\r
    pos_no = {}\r
    for k, nid in enumerate(nos_id):\r
        pos_no.setdefault(nid, k)\r
    elem_nos = np.array([[pos_no.get(nid, 0) for nid in ids] for ids in elem_nos_id], dtype=int)\r
\r
    # material por id (cai no primeiro); área acumulada no material da posição id - 1\r
    pos_mat = {}\r
    for k, m in enumerate(materiais):\r
        pos_mat.setdefault(m.id, k)\r
    elem_material = np.array([pos_mat.get(mid, 0) for mid in elem_mat_id], dtype=int)\r
    for mid in elem_mat_id:\r
        elem_mat_pos.append(mid - 1)\r
        if not (0 <= mid - 1 < len(materiais)):\r
            raise ValueError(f"Subvolume com material {mid} inexistente (o app também falha).")\r
\r
    n_faces = max(max(f) for f in faces_linhas)\r
    elem_faces = np.array(faces_linhas, dtype=int) - 1\r
\r
    restricoes = np.zeros((n_faces, 3), dtype=int)\r
    # Um índice de grau de liberdade fora de 1..3 não prende nada no app (o JS grava numa\r
    # posição do array que ninguém lê). Acontece em matriz_fibra_orig.fvt: a linha\r
    # "1<tab>5<tab>1   0" vira "1<tab>5<tab>10" depois de tirar os espaços.\r
    ignorados = []\r
    for face, gl in desloc:\r
        if 1 <= gl <= 3:\r
            restricoes[face - 1, gl - 1] = 1\r
        else:\r
            ignorados.append((face, gl))\r
        restricoes[face - 1, 2] = 1\r
    for face, gl in desloc_out:\r
        if 1 <= gl <= 3:\r
            restricoes[face - 1, gl - 1] = 1\r
        else:\r
            ignorados.append((face, gl))\r
\r
    malha = Malha(\r
        nos_id=np.array(nos_id, dtype=int),\r
        nos_xy=np.array(nos_xy, dtype=float),\r
        materiais=materiais,\r
        elem_material=elem_material,\r
        elem_nos=elem_nos,\r
        elem_faces=elem_faces,\r
        n_faces=n_faces,\r
        restricoes=restricoes,\r
        origem=origem,\r
    )\r
    malha.extras["elem_material_area"] = np.array(elem_mat_pos, dtype=int)\r
    if ignorados:\r
        malha.extras["restricoes_ignoradas"] = ignorados\r
    return malha\r
\r
\r
def ler_fvt(caminho: str | Path) -> Malha:\r
    p = Path(caminho)\r
    return ler_fvt_texto(p.read_text(encoding="utf-8"), origem=str(p))\r
\r
\r
# --------------------------------------------------------------------------- .json\r
\r
\r
def _js_num(x: float | int) -> str:\r
    """Formata um número como o \`toString()\` do JavaScript."""\r
    if isinstance(x, bool):\r
        raise TypeError("booleano inesperado")\r
    if isinstance(x, int):\r
        return str(x)\r
    if math.isnan(x):\r
        return "NaN"\r
    if math.isinf(x):\r
        return "Infinity" if x > 0 else "-Infinity"\r
    if x == int(x) and abs(x) < 1e21:\r
        return str(int(x))\r
    # Os dois usam a menor representação que volta ao mesmo double; muda só a notação.\r
    # O JS usa notação decimal para 1e-7 <= |x| < 1e21 e exponencial fora disso.\r
    if 1e-7 <= abs(x) < 1e21:\r
        return np.format_float_positional(x, unique=True, trim="-")\r
    mant, exp = repr(x).split("e")\r
    exp_i = int(exp)\r
    return f"{mant}e{'+' if exp_i > 0 else '-'}{abs(exp_i)}"\r
\r
\r
def gerar_fvt(dados: dict) -> str:\r
    """Tradução literal de generateFvtFile (MeshGenerator.controller.tsx)."""\r
    nodes = dados["nodes"]\r
    materials = dados["materials"]\r
    elements = dados["elements"]\r
    regions = dados["regions"]\r
    faces = dados["faces"]\r
    corrected = dados["correctedFacesIds"]\r
    supported = dados["supportedFaces"]\r
\r
    lines: list[str] = []\r
    lines += ["", "%NODE", str(len(nodes)), "", "%NODE.COORD", str(len(nodes))]\r
    for i, node in enumerate(nodes, start=1):\r
        lines.append(f"{i}\\t{_js_num(node[0])}\\t{_js_num(node[1])}\\t0")\r
\r
    lines += ["", "%MATERIAL", str(len(materials)), "", "%MATERIAL.LABEL", str(len(materials))]\r
    for i, m in enumerate(materials, start=1):\r
        lines.append(f"{i}\\t'{m['label']}'")\r
    orto = [i for i, m in enumerate(materials, start=1) if m.get("orthotropic")]\r
    if not orto:\r
        lines += ["", "%MATERIAL.ISOTROPIC", str(len(materials))]\r
        for i, m in enumerate(materials, start=1):\r
            lines.append(f"{i}\\t{_js_num(m['young'])}\\t{_js_num(m['poisson'])}")\r
    else:\r
        # Extensão do núcleo Python (o gerador TS não escreve esta seção).\r
        iso = [i for i in range(1, len(materials) + 1) if i not in orto]\r
        if iso:\r
            lines += ["", "%MATERIAL.ISOTROPIC", str(len(iso))]\r
            for i in iso:\r
                m = materials[i - 1]\r
                lines.append(f"{i}\\t{_js_num(m['young'])}\\t{_js_num(m['poisson'])}")\r
        lines += ["", "%MATERIAL.ORTHOTROPIC", str(len(orto))]\r
        for i in orto:\r
            o = materials[i - 1]["orthotropic"]\r
            faltam = [k for k in CONSTANTES_ORTOTROPICAS if k not in o]\r
            if faltam:\r
                raise ValueError(f"Material {materials[i - 1].get('label', i)}: faltam {faltam}.")\r
            lines.append(f"{i}\\t" + "\\t".join(_js_num(o[k]) for k in CONSTANTES_ORTOTROPICAS))\r
\r
    lines += ["", "%ELEMENT", str(len(elements)), "", "%ELEMENT.C4", str(len(elements))]\r
    tol = 9 * 10.0 ** -9\r
    # malha ajustada ao contorno (fvdam.ajustada): material de cada subvolume no próprio .json\r
    por_subvolume = dados.get("elementMaterials")\r
    for i, el in enumerate(elements, start=1):\r
        if por_subvolume is not None:\r
            numero = next((k for k, m in enumerate(materials) if m["id"] == por_subvolume[i - 1]), -1) + 1\r
            lines.append(f"{i}\\t{numero}\\t0\\t3\\t{el[0] + 1}\\t{el[1] + 1}\\t{el[2] + 1}\\t{el[3] + 1}")\r
            continue\r
        cx = (nodes[el[0]][0] + nodes[el[1]][0] + nodes[el[2]][0] + nodes[el[3]][0]) / 4\r
        cy = (nodes[el[0]][1] + nodes[el[1]][1] + nodes[el[2]][1] + nodes[el[3]][1]) / 4\r
        region = next(\r
            (\r
                r\r
                for r in regions\r
                if cx >= r["x"] - tol\r
                and cx < r["x"] + r["width"]\r
                and cy >= r["y"] - tol\r
                and cy < r["y"] + r["height"]\r
            ),\r
            None,\r
        )\r
        mat_id = region["materialId"] if region is not None else None\r
        numero = next((k for k, m in enumerate(materials) if m["id"] == mat_id), -1) + 1\r
        lines.append(f"{i}\\t{numero}\\t0\\t3\\t{el[0] + 1}\\t{el[1] + 1}\\t{el[2] + 1}\\t{el[3] + 1}")\r
\r
    # primeira face com esses dois nós (a mesma escolha do \`find\` do gerador), por dicionário:\r
    # a busca linear por aresta deixava a tradução quadrática no número de faces\r
    indice_face: dict = {}\r
    for k, f in enumerate(faces):\r
        indice_face.setdefault((f[0], f[1]), k)\r
        indice_face.setdefault((f[1], f[0]), k)\r
\r
    def face_de(a: int, b: int) -> int:\r
        return indice_face.get((a, b), -1)\r
\r
    lines += ["", "%ELEMENT.C4.FACES", str(len(elements))]\r
    for i, el in enumerate(elements, start=1):\r
        ids = []\r
        for a, b in ((el[0], el[1]), (el[1], el[2]), (el[2], el[3]), (el[3], el[0])):\r
            k = face_de(a, b)\r
            # correctedFacesIds[-1] é undefined no JS e vira NaN; não ocorre em malhas válidas\r
            ids.append(str(corrected[k] + 1) if k >= 0 else "NaN")\r
        lines.append(f"{i}\\t" + "\\t".join(ids))\r
\r
    unicos = len({corrected[f] for f in supported})\r
    lines += ["", "%LOAD.CASE.PRESCRIBED.DISPLACEMENT", str(unicos * 2)]\r
    lines += ["", "%LOAD.CASE.FACE.PRESCRIBED.DISPLACEMENT", str(unicos * 2)]\r
    vistos: list[int] = []\r
    for i, face in enumerate(supported, start=1):\r
        cf = corrected[face] + 1\r
        if cf in vistos:\r
            continue\r
        vistos.append(cf)\r
        lines.append(f"{i * 2 - 1}\\t{cf}\\t1\\t0")\r
        lines.append(f"{i * 2}\\t{cf}\\t2\\t0")\r
    lines += ["", "%END"]\r
    return "\\n".join(lines)\r
\r
\r
def ler_json(caminho: str | Path) -> Malha:\r
    p = Path(caminho)\r
    dados = json.loads(p.read_text(encoding="utf-8"))\r
    malha = ler_fvt_texto(gerar_fvt(dados), origem=str(p))\r
    malha.extras["json"] = {k: dados.get(k) for k in ("unitCellWidth", "unitCellHeight", "supportType", "periodicity")}\r
    return malha\r
\r
\r
def ler(caminho: str | Path) -> Malha:\r
    """Lê .json (projeto do gerador) ou .fvt pela extensão."""\r
    p = Path(caminho)\r
    if p.suffix.lower() == ".json":\r
        return ler_json(p)\r
    if p.suffix.lower() == ".fvt":\r
        return ler_fvt(p)\r
    raise ValueError(f"Extensão não suportada: {p.suffix}")\r
`,O=`"""Leis constitutivas das fases: matriz de rigidez C 6x6 em notação de Voigt.\r
\r
Ordem de Voigt (a mesma do resto do pacote): [11, 22, 33, 23, 13, 12], com\r
deformações de cisalhamento de engenharia (γ = 2ε). x1 é a direção contínua e a\r
célula está no plano x2–x3.\r
\r
A formulação 2D (Gattu et al., 2008, eq. 26) admite fases **ortotrópicas com eixos\r
principais alinhados aos eixos da célula**: o problema no plano usa C22, C23, C33 e\r
C44 (cisalhamento 23), o antiplano usa C55 (13) e C66 (12), e o acoplamento com a\r
deformação ε11 imposta entra por C12 e C13. Qualquer outro termo (acoplamento\r
normal–cisalhamento ou entre cisalhamentos, como numa fase girada) não cabe na\r
formulação e é recusado por \`verificar_ortotropia_alinhada\`.\r
"""\r
\r
from __future__ import annotations\r
\r
import numpy as np\r
\r
# Posições de C que podem ser não nulas numa fase ortotrópica alinhada (Voigt, base 0).\r
_PERMITIDOS = np.zeros((6, 6), dtype=bool)\r
_PERMITIDOS[:3, :3] = True\r
_PERMITIDOS[3, 3] = _PERMITIDOS[4, 4] = _PERMITIDOS[5, 5] = True\r
\r
CONSTANTES_ORTOTROPICAS = ("E1", "E2", "E3", "nu12", "nu13", "nu23", "G12", "G13", "G23")\r
\r
\r
def rigidez_isotropica(E: float, nu: float) -> np.ndarray:\r
    """Matriz C 6x6 de material isotrópico (como buildMaterialMatrices do app)."""\r
    C = np.array(\r
        [\r
            [1 - nu, nu, nu, 0, 0, 0],\r
            [nu, 1 - nu, nu, 0, 0, 0],\r
            [nu, nu, 1 - nu, 0, 0, 0],\r
            [0, 0, 0, (1 - 2 * nu) / 2, 0, 0],\r
            [0, 0, 0, 0, (1 - 2 * nu) / 2, 0],\r
            [0, 0, 0, 0, 0, (1 - 2 * nu) / 2],\r
        ],\r
        float,\r
    )\r
    return E / ((1 + nu) * (1 - 2 * nu)) * C\r
\r
\r
def flexibilidade_ortotropica(E1, E2, E3, nu12, nu13, nu23, G12, G13, G23) -> np.ndarray:\r
    """Matriz S 6x6 (ε = S σ) de material ortotrópico nos eixos principais.\r
\r
    nu_ij é a contração em j sob tração em i (nu_ij / E_i = nu_ji / E_j).\r
    """\r
    S = np.zeros((6, 6))\r
    S[0, 0], S[1, 1], S[2, 2] = 1 / E1, 1 / E2, 1 / E3\r
    S[0, 1] = S[1, 0] = -nu12 / E1\r
    S[0, 2] = S[2, 0] = -nu13 / E1\r
    S[1, 2] = S[2, 1] = -nu23 / E2\r
    S[3, 3], S[4, 4], S[5, 5] = 1 / G23, 1 / G13, 1 / G12\r
    return S\r
\r
\r
def rigidez_ortotropica(E1, E2, E3, nu12, nu13, nu23, G12, G13, G23) -> np.ndarray:\r
    """Matriz C 6x6 de material ortotrópico com eixos principais nos eixos da célula."""\r
    S = flexibilidade_ortotropica(E1, E2, E3, nu12, nu13, nu23, G12, G13, G23)\r
    if np.any(np.diag(S) <= 0) or np.any(np.linalg.eigvalsh(S) <= 0):\r
        raise ValueError(\r
            "Constantes ortotrópicas fisicamente inválidas (S não é positiva definida): "\r
            f"E=({E1}, {E2}, {E3}), nu=({nu12}, {nu13}, {nu23}), G=({G12}, {G13}, {G23})"\r
        )\r
    C = np.linalg.inv(S)\r
    return 0.5 * (C + C.T)\r
\r
\r
def verificar_ortotropia_alinhada(C, rotulo: str = "", rtol: float = 1e-10) -> np.ndarray:\r
    """Confere que C é 6x6, simétrica, positiva definida e ortotrópica alinhada.\r
\r
    Devolve C como array float. Termos fora do padrão ortotrópico menores que\r
    rtol·max|C| são tolerados (e zerados), para aceitar C vinda de inversão numérica.\r
    """\r
    C = np.array(C, dtype=float)\r
    nome = f" ({rotulo})" if rotulo else ""\r
    if C.shape != (6, 6):\r
        raise ValueError(f"Matriz de rigidez{nome} deve ser 6x6, recebi {C.shape}.")\r
    escala = np.abs(C).max()\r
    if not np.isfinite(escala) or escala == 0:\r
        raise ValueError(f"Matriz de rigidez{nome} nula ou não finita.")\r
    if np.abs(C - C.T).max() > rtol * escala:\r
        raise ValueError(f"Matriz de rigidez{nome} não é simétrica.")\r
    fora = np.abs(C[~_PERMITIDOS]).max()\r
    if fora > rtol * escala:\r
        raise ValueError(\r
            f"Matriz de rigidez{nome} não é ortotrópica com eixos alinhados aos da célula "\r
            f"(termo fora do padrão de até {fora:.3g}). A formulação 2D (Gattu et al., 2008, "\r
            "eq. 26) só admite esse caso."\r
        )\r
    C = 0.5 * (C + C.T)\r
    C[~_PERMITIDOS] = 0.0\r
    if np.linalg.eigvalsh(C).min() <= 0:\r
        raise ValueError(f"Matriz de rigidez{nome} não é positiva definida.")\r
    return C\r
`,I=`"""Núcleo FVDAM 2D (teoria de volumes finitos paramétrica, subvolumes quadrilaterais).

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

1. \`phiIn[0,0]\` usa C2323 (cisalhamento no plano) no termo em ∂²u2/∂y3², como na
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
    detalhe: dict | None = None  # passo a passo de um subvolume (ver \`homogeneizar(detalhe=q)\`)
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
# é sempre o \`splu\` padrão, para que os resultados de antes não mudem.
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
    consistente e o C* não depende da componente da solução nesse modo, mas o \`splu\` pode
    encontrar um pivô quase nulo e devolver a solução somada a ~10¹⁷ vezes o modo, o que
    destrói a parte útil no arredondamento (resíduo da ordem de 10 a 100; caso de duas
    faixas com n = 2 na A10). Isso depende da plataforma e do arredondamento.

    1. \`splu\` padrão (o mesmo de antes: quando passa, nada muda).
    2. Se o resíduo passar de TOL_RESIDUO, outras ordenações do SuperLU.
    3. Em último caso, a solução de norma mínima (densa, sem componente no modo), se o
       sistema for pequeno; senão, \`SistemaSingular\`.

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
        desse subvolume e os dados globais da solução em \`Resultado.detalhe\` (passo a
        passo da formulação; ver \`_detalhar\`). Não muda nenhuma conta.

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

    Tudo como o núcleo calcula, inclusive o y3 espelhado (\`y = -y_arquivo\`): por isso
    A4, A6, A7 e a área podem sair com o sinal trocado em relação ao artigo, e C, A e CA
    estão no referencial espelhado (R C R; ver o docstring do módulo). Só \`Cstar\` e
    \`Sstar\` vêm no referencial do arquivo, iguais ao resultado; \`Cstar_nucleo\` é o C*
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
`,A=`"""Ponto de entrada para rodar o núcleo fora do disco (ex.: no navegador, via Pyodide).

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
    """Homogeneíza uma célula dada como texto de \`.fvt\` ou de \`.json\` do gerador.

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
    \`Resultado.detalhe\` (ver \`nucleo._detalhar\`) em tipos simples, mais o tempo.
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
    Devolve as chaves de malha do .json do modelador (ver \`ajustada.para_json\`), mais
    \`n_subvolumes\` e \`fracoes\` (fração de área por id de material).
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
    Devolve as chaves de malha do .json do modelador (ver \`ajustada.para_json\`), mais
    \`n_subvolumes\` e \`fracoes\` (fração de área por id de material).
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
    """Análise de um estudo de convergência de malha (ver \`convergencia.analisar\`).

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
`;const c="314.0.8",d=`https://cdn.jsdelivr.net/pyodide/v${c}/full/`,t="/home/pyodide",T=Object.assign({"/python/src/fvdam/__init__.py":x,"/python/src/fvdam/__main__.py":y,"/python/src/fvdam/ajustada.py":b,"/python/src/fvdam/convergencia.py":C,"/python/src/fvdam/malha.py":E,"/python/src/fvdam/material.py":O,"/python/src/fvdam/nucleo.py":I,"/python/src/fvdam/web.py":A}),e=self;let l=null,h=!1,m=0,f=!1;async function N(){const{loadPyodide:o}=await import(`${d}pyodide.mjs`),n=await o({indexURL:d});await n.loadPackage(["numpy","scipy"]),n.FS.mkdirTree(`${t}/fvdam`);for(const[a,r]of Object.entries(T))n.FS.writeFile(`${t}/fvdam/${a.split("/").pop()}`,r);return n.runPython(`import sys
if "${t}" not in sys.path: sys.path.insert(0, "${t}")`),{web:n.pyimport("fvdam.web")}}function _(){if(l===null){const o=performance.now();l=N().then(n=>(h=!0,m=performance.now()-o,n)).catch(n=>{throw l=null,new Error(`Could not load Python (Pyodide ${c}) from ${d}. Check the internet connection or use the TypeScript core. Details: ${n}`)})}return l}const v=o=>o instanceof Error?o.message:String(o);e.onmessage=async o=>{const n=o.data,{id:a}=n;if(n.tipo==="preparar"){try{await _(),e.postMessage({id:a,tipo:"pronto",tempo_carga_ms:m})}catch(r){e.postMessage({id:a,tipo:"erro",erro:v(r)})}return}try{h||e.postMessage({id:a,tipo:"etapa",etapa:"carregando"});const{web:r}=await _();e.postMessage({id:a,tipo:"etapa",etapa:"executando"});const u=performance.now();if(n.tipo==="malha"||n.tipo==="malhaRegioes"){const s=n.tipo==="malha"?r.malha_ajustada(n.especificacao):r.malha_regioes(n.especificacao),i=s.toJs({dict_converter:Object.fromEntries});s.destroy(),e.postMessage({id:a,tipo:"resultado",resultado:{...i,tempo_ms:performance.now()-u}});return}if(n.tipo==="convergencia"){const s=r.convergencia_texto(n.texto),i=s.toJs({dict_converter:Object.fromEntries});s.destroy(),e.postMessage({id:a,tipo:"resultado",resultado:i});return}if(n.tipo==="passos"){const s=r.passo_a_passo_texto(n.texto,n.subvolume),i=s.toJs({dict_converter:Object.fromEntries});s.destroy(),e.postMessage({id:a,tipo:"resultado",resultado:i});return}const p=r.homogeneizar_texto(n.texto,n.formato),g=p.toJs({dict_converter:Object.fromEntries});p.destroy(),e.postMessage({id:a,tipo:"resultado",resultado:{...g,tempo_total_ms:performance.now()-u,tempo_carga_ms:f?0:m,pyodide:c}}),f=!0}catch(r){e.postMessage({id:a,tipo:"erro",erro:v(r)})}};
