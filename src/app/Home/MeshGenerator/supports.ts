// Apoios da célula. Com periodicidade, o apoio só tira o movimento de corpo rígido: uma face
// presa basta, e o C* não depende de qual (testado: qualquer face, interna ou de borda, dá o
// mesmo C* até 1e-16). Mais de uma face distinta já restringe a solução periódica.
//
// Modos (supportType no .json):
// - 'central' (Automatic): uma face, a da borda inferior mais perto do meio da largura;
// - 'border' (Border, kinematic): todas as faces das bordas escolhidas (normais a x₂, a x₃);
// - 'none' (Manual): nenhuma face ao gerar; o usuário escolhe as faces no desenho.
// 'edges' (quatro faces de canto) é de modelos antigos: ao abrir, vira 'central'.

export type SupportMode = 'central' | 'border' | 'none';

export interface BorderDirections {
  // bordas normais a x₂ (esquerda e direita) e normais a x₃ (fundo e topo)
  x2: boolean;
  x3: boolean;
}

export const DEFAULT_BORDER: BorderDirections = { x2: true, x3: true };

export const SUPPORT_MODES: { value: SupportMode; label: string; hint: string }[] = [
  {
    value: 'central',
    label: 'Automatic',
    hint: 'One face fixed, only to remove rigid-body motion. Exact for a periodic cell; which face does not change the result.'
  },
  {
    value: 'border',
    label: 'Border (kinematic)',
    hint: 'Fixes every face on the chosen borders: a different boundary condition, stiffer than periodic.'
  },
  {
    value: 'none',
    label: 'Manual',
    hint: 'No face is fixed when the mesh is generated: pick the faces in the view.'
  }
];

// modo de apoio de um .json (inclusive os antigos); 'edges' vira 'central'
export function normalizeSupport(value: string | undefined | null): SupportMode {
  if (value === 'border' || value === 'none') return value;
  return 'central';
}

// faces nas bordas da célula escolhidas (índices de `faces`)
export function borderFaces(
  nodes: number[][],
  faces: number[][],
  width: number,
  height: number,
  directions: BorderDirections
): number[] {
  const tol = 1e-9 * Math.max(width, height);
  const out: number[] = [];
  faces.forEach(([a, b], index) => {
    const p = nodes[a];
    const q = nodes[b];
    if (!p || !q) return;
    const vertical = Math.abs(p[0] - q[0]) <= tol;
    const horizontal = Math.abs(p[1] - q[1]) <= tol;
    const onX =
      vertical && (Math.abs(p[0]) <= tol || Math.abs(p[0] - width) <= tol) && directions.x2;
    const onY =
      horizontal && (Math.abs(p[1]) <= tol || Math.abs(p[1] - height) <= tol) && directions.x3;
    if (onX || onY) out.push(index);
  });
  return out;
}

// quantas faces distintas estão presas (faces periódicas pareadas contam uma vez)
export function restrainedGroups(supportedFaces: number[], correctedFacesIds: number[]): number {
  return new Set(supportedFaces.map((face) => correctedFacesIds[face] ?? face)).size;
}

// constantes que deixam de ser propriedades do material quando uma direção não é periódica
// (faces livres: a célula vira uma camada; ver o estudo de convergência das células 2D)
export function freeDirectionConstants(periodicity: {
  horizontal: boolean;
  vertical: boolean;
}): string[] {
  const out: string[] = [];
  if (!periodicity.vertical) out.push('E33', 'G13', 'G23', 'v23');
  if (!periodicity.horizontal) out.push('E22', 'G12', 'G23', 'v23');
  return Array.from(new Set(out));
}
