"""Reproduz os casos 1 e 2 do Micromechanics Simulation Challenge (Sertse et al., 2017).

Uso (da pasta python/):  python scripts/sertse2017/reproduzir.py [--fvt PASTA]
Com --fvt, grava também os .fvt das malhas ajustadas (abrem no app, com o núcleo Python).
Referências: Sertse et al. (2017), Tabelas 2 e 6.
"""
import argparse
import sys
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "src"))
sys.path.insert(0, str(Path(__file__).resolve().parent))
from fvdam.malha import Material  # noqa: E402
from fvdam.nucleo import homogeneizar  # noqa: E402
from fvdam.ajustada import celula_hexagonal, celula_quadrada, para_fvt  # noqa: E402
from malhas import grade  # noqa: E402


def orto(E1, E2, E3, n12, n13, n23, G12, G13, G23):
    return dict(E1=E1, E2=E2, E3=E3, nu12=n12, nu13=n13, nu23=n23, G12=G12, G13=G13, G23=G23)


def iso(E, n):
    G = E / 2 / (1 + n)
    return orto(E, E, E, n, n, n, G, G, G)


SET1_M = orto(4.76, 4.76, 4.76, .37, .37, .37, 1.74, 1.74, 1.74)
SET1_F = orto(276, 19.5, 19.5, .28, .28, .70, 70, 70, 5.74)
SET3_M = orto(350, 350, 350, .18, .18, .18, 148, 148, 148)
SET3_F = orto(450, 450, 450, .17, .17, .17, 171, 171, 171)
SET3_I = orto(5, 5, 5, .22, .22, .22, 2, 2, 2)
# leitura alternativa: fibra transversalmente isotrópica (G23 = E/2(1+ν)) e interfase isotrópica
SET3_F_TI = orto(450, 450, 450, .17, .17, .17, 171, 171, 450 / 2 / 1.17)
SET3_I_ISO = iso(5, .22)

CHAVES = ["E11", "E22", "E33", "G12", "G13", "G23", "v12", "v13", "v23"]


ap = argparse.ArgumentParser()
ap.add_argument("--fvt", type=Path, help="pasta onde gravar os .fvt das malhas ajustadas")
args = ap.parse_args()


def mostrar(nome, malha):
    p = homogeneizar(malha).propriedades
    print(f"{nome:58s} {malha.n_subvolumes:7d}  " + "  ".join(f"{p[k]:9.4f}" for k in CHAVES))


def mat(*fases):
    nomes = ["Fibra", "Interfase", "Matriz"] if len(fases) == 3 else ["Fibra", "Matriz"]
    return [Material(id=i + 1, ortotropicas=f, rotulo=nomes[i]) for i, f in enumerate(fases)]


print(f"{'caso / malha':58s} {'subvol':>7s}  " + "  ".join(f"{k:>9s}" for k in CHAVES))

# Caso 1: hexagonal, h × √3h, fibra central e quartos nos cantos, Vf = 0,60
H = np.sqrt(3)
R = np.sqrt(0.6 * H / (2 * np.pi))


def hexagonal(x, y):
    centros = [(.5, H / 2), (0, 0), (1, 0), (0, H), (1, H)]
    return 0 if any((x - cx) ** 2 + (y - cy) ** 2 < R ** 2 for cx, cy in centros) else 1


for nx in (38, 76, 152):
    mostrar(f"caso 1 · grade {nx}×{round(nx * H)} (escada)",
            grade(nx, round(nx * H), 1, H, hexagonal, mat(SET1_F, SET1_M)))
for n in (8, 16, 32):
    m = celula_hexagonal(1.0, [(R, 0)], 1, mat(SET1_F, SET1_M), n=n)
    mostrar(f"caso 1 · ajustada n = {n}", m)
    if args.fvt and n == 16:
        args.fvt.mkdir(parents=True, exist_ok=True)
        (args.fvt / "sertse2017_caso1_hexagonal.fvt").write_text(para_fvt(m), encoding="utf-8")

# Caso 2: quadrado com interfase fina, fibra 0,60 e interfase 0,01
rf, ro = np.sqrt(0.6 / np.pi), np.sqrt(0.61 / np.pi)


def anel(x, y):
    r = np.hypot(x - .5, y - .5)
    return 0 if r < rf else (1 if r < ro else 2)


mostrar("caso 2 · escada 56×56", grade(56, 56, 1, 1, anel, mat(SET3_F, SET3_I, SET3_M)))
for n in (8, 16, 32, 64):
    m = celula_quadrada(1.0, [(rf, 0), (ro, 1)], 2, mat(SET3_F, SET3_I, SET3_M), n=n)
    mostrar(f"caso 2 · ajustada n = {n}, propriedades do artigo", m)
    if args.fvt and n == 16:
        (args.fvt / "sertse2017_caso2_interfase.fvt").write_text(para_fvt(m), encoding="utf-8")
mostrar("caso 2 · ajustada n = 64, fibra TI e interfase iso.",
        celula_quadrada(1.0, [(rf, 0), (ro, 1)], 2, mat(SET3_F_TI, SET3_I_ISO, SET3_M), n=64))
