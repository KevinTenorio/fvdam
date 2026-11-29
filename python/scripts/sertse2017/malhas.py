"""Construtores de malha para os casos do Micromechanics Simulation Challenge (Sertse et al., 2017).

Monta um `Malha` do núcleo direto em Python, sem o modelador do app:
- `grade`: grade retangular nx × ny; o material de cada subvolume sai do centro (contorno em escada),
  para comparar com a malha ajustada ao contorno do pacote (`fvdam.ajustada`).

Faces periódicas: arestas com as mesmas coordenadas "dobradas" na célula recebem o mesmo id.
Uma face fica presa nos três graus para tirar a translação de corpo rígido.
Conferido: célula homogênea e laminado exato (1e-15); resultado independente do nó inicial.
"""
import numpy as np
from fvdam.malha import Malha, Material

def montar(xy, elems, mats_elem, materiais, W, H, dec=9):
    """xy (nn,2); elems (ne,4) em qualquer ordem cíclica; faces periódicas pelas coordenadas
    'dobradas' na célula [0,W)x[0,H)."""
    xy = np.asarray(xy, float); elems = np.asarray(elems, int)
    # orientação: horária no plano físico (como o gerador: TL, TR, BR, BL)
    out = []
    for e in elems:
        p = xy[e]
        a = 0.5*np.sum(p[:,0]*np.roll(p[:,1],-1) - np.roll(p[:,0],-1)*p[:,1])
        e = e if a < 0 else e[::-1]
        # começa no nó "de cima à esquerda" (menor x - y), como o TL do gerador
        p = xy[e]; k = int(np.argmin(p[:,0] - p[:,1]))
        out.append(np.roll(e, -k))
    elems = np.array(out)
    def chave(i):
        x, y = xy[i]
        if abs(x - W) < 1e-9*W: x = 0.0
        if abs(y - H) < 1e-9*H: y = 0.0
        return (round(x, dec), round(y, dec))
    keys = [chave(i) for i in range(len(xy))]
    faces = {}; ef = np.zeros_like(elems)
    for j, e in enumerate(elems):
        for k in range(4):
            a, b = keys[e[k]], keys[e[(k+1)%4]]
            kk = (min(a,b), max(a,b))
            ef[j,k] = faces.setdefault(kk, len(faces))
    nf = len(faces)
    rest = np.zeros((nf,3), int); rest[0,:] = 1   # tira a translação de corpo rígido
    return Malha(nos_id=np.arange(1,len(xy)+1), nos_xy=xy, materiais=materiais,
                 elem_material=np.asarray(mats_elem,int), elem_nos=elems, elem_faces=ef,
                 n_faces=nf, restricoes=rest)

def grade(nx, ny, W, H, fase_no_ponto, materiais):
    """Grade retangular nx x ny; material pelo centro de cada subvolume (escada)."""
    xs = np.linspace(0, W, nx+1); ys = np.linspace(0, H, ny+1)
    X, Y = np.meshgrid(xs, ys); xy = np.c_[X.ravel(), Y.ravel()]
    idx = lambda i, j: j*(nx+1) + i
    el, me = [], []
    for j in range(ny):
        for i in range(nx):
            el.append([idx(i,j+1), idx(i+1,j+1), idx(i+1,j), idx(i,j)])
            me.append(fase_no_ponto((xs[i]+xs[i+1])/2, (ys[j]+ys[j+1])/2))
    return montar(xy, el, me, materiais, W, H)
