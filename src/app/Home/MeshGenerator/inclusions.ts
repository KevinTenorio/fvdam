// Inclusões circulares (e setores de círculo) aproximadas por retângulos.
// Cada inclusão tem centro, raio e arco (ângulo inicial e final, medidos a partir de +x₂,
// no sentido anti-horário, em graus). Várias inclusões podem ser combinadas; onde se
// sobrepõem, vale a que vem depois na lista. Em direções periódicas, a parte que sai da
// célula volta pelo lado oposto (cópias deslocadas de uma largura ou altura).
//
// Dois métodos, os mesmos do formulário antigo "Circle…":
// - grid: a célula é dividida em n × n retângulos; cada um recebe o material da inclusão
//   que contém o seu centro (com uma inclusão inteira e centrada, dá as mesmas regiões de antes);
// - slices: cada inclusão é cortada em faixas horizontais (2n faixas no diâmetro, mais
//   finas perto dos polos); em cada faixa, a largura do círculo é a média das cordas nas
//   bordas da faixa, como no método "radial" antigo. As faixas são cortadas no centro (x₂ = cx).
import { IMeshRegion } from './MeshGenerator.model';
import generateUuid from '/src/commons/generateUuid';

export type InclusionSize = 'radius' | 'diameter' | 'fraction';

export interface IInclusion {
  id: string;
  label: string;
  materialId: string;
  cx: number | null;
  cy: number | null;
  // valor do tamanho no modo escolhido (raio, diâmetro ou fração volumétrica da célula)
  sizeMode: InclusionSize;
  size: number | null;
  // graus, a partir de +x₂ no sentido anti-horário; 0 → 360 é o círculo inteiro
  startAngle: number | null;
  endAngle: number | null;
}

export interface IInclusionSetup {
  matrixMaterialId: string;
  // grid e slices geram regiões retangulares; fitted gera direto a malha ajustada ao
  // contorno (quadriláteros, pacote Python fvdam.ajustada), sem regiões
  method: 'grid' | 'slices' | 'fitted';
  // grid: divisões por lado da célula; slices: arestas por quarto de círculo;
  // fitted: subvolumes em cada lado do ladrilho de cada inclusão
  n: number | null;
  inclusions: IInclusion[];
}

export function newInclusion(
  index: number,
  cellW: number,
  cellH: number,
  materialId = ''
): IInclusion {
  return {
    id: generateUuid(),
    label: `Inclusion ${index}`,
    materialId,
    cx: cellW / 2,
    cy: cellH / 2,
    sizeMode: 'fraction',
    size: 0.2,
    startAngle: 0,
    endAngle: 360
  };
}

export function emptySetup(): IInclusionSetup {
  return { matrixMaterialId: '', method: 'grid', n: 20, inclusions: [] };
}

const TAU = 2 * Math.PI;

// abertura do arco em radianos (0 < Δ ≤ 2π)
export function sweepOf(inclusion: IInclusion) {
  const a0 = inclusion.startAngle ?? 0;
  const a1 = inclusion.endAngle ?? 360;
  const raw = a1 - a0;
  if (raw === 0 || Math.abs(raw) >= 360) return TAU;
  const deg = ((raw % 360) + 360) % 360;
  return deg === 0 ? TAU : (deg * Math.PI) / 180;
}

export function isFull(inclusion: IInclusion) {
  return sweepOf(inclusion) >= TAU - 1e-12;
}

// raio a partir do modo de tamanho; fração = área do setor / área da célula
export function radiusOf(inclusion: IInclusion, cellW: number, cellH: number) {
  const size = inclusion.size ?? 0;
  if (inclusion.sizeMode === 'radius') return size;
  if (inclusion.sizeMode === 'diameter') return size / 2;
  return Math.sqrt((2 * size * cellW * cellH) / sweepOf(inclusion));
}

export function nominalArea(inclusion: IInclusion, cellW: number, cellH: number) {
  const r = radiusOf(inclusion, cellW, cellH);
  return (sweepOf(inclusion) / 2) * r * r;
}

// ponto dentro do setor (o centro conta como dentro)
function inSector(
  x: number,
  y: number,
  cx: number,
  cy: number,
  r: number,
  a0: number,
  sweep: number
) {
  const dx = x - cx;
  const dy = y - cy;
  const distance = Math.sqrt(Math.pow(dx, 2) + Math.pow(dy, 2));
  if (distance > r) return false;
  if (sweep >= TAU - 1e-12 || distance === 0) return true;
  const angle = (((Math.atan2(dy, dx) - a0) % TAU) + TAU) % TAU;
  return angle <= sweep + 1e-12;
}

interface Shape {
  index: number; // posição da inclusão na lista
  cx: number;
  cy: number;
  r: number;
  a0: number;
  sweep: number;
}

// a inclusão e as cópias periódicas que tocam a célula
function shapesOf(
  inclusion: IInclusion,
  index: number,
  cellW: number,
  cellH: number,
  periodicity: { horizontal: boolean; vertical: boolean }
): Shape[] {
  const r = radiusOf(inclusion, cellW, cellH);
  const cx = inclusion.cx ?? 0;
  const cy = inclusion.cy ?? 0;
  const a0 = (((inclusion.startAngle ?? 0) * Math.PI) / 180) % TAU;
  const sweep = sweepOf(inclusion);
  const shifts = (period: number, on: boolean, c: number) =>
    on ? [0, -period, period].filter((s) => c + s + r > 0 && c + s - r < period) : [0];
  const shapes: Shape[] = [];
  for (const sx of shifts(cellW, periodicity.horizontal, cx)) {
    for (const sy of shifts(cellH, periodicity.vertical, cy)) {
      shapes.push({ index, cx: cx + sx, cy: cy + sy, r, a0, sweep });
    }
  }
  return shapes;
}

export interface InclusionReport {
  id: string;
  label: string;
  radius: number;
  target: number;
  achieved: number;
  // parte do círculo fora da célula, em direção não periódica (não entra no modelo)
  outside: boolean;
}

export interface InclusionResult {
  regions: IMeshRegion[];
  report: InclusionReport[];
  errors: string[];
}

function region(
  label: string,
  materialId: string,
  x: number,
  y: number,
  w: number,
  h: number
): IMeshRegion {
  return {
    id: generateUuid(),
    label,
    materialId,
    x,
    y,
    width: w,
    height: h,
    collapsed: true,
    showMaterialsDropdown: false
  };
}

// malha ajustada: só com periodicidade nas duas direções (os ladrilhos fecham a célula periódica)
export function checkFitted(periodicity: { horizontal: boolean; vertical: boolean }) {
  return periodicity.horizontal && periodicity.vertical
    ? []
    : ['The fitted mesh needs periodicity in both directions.'];
}

// verifica as entradas; lista vazia = pode gerar
export function checkSetup(setup: IInclusionSetup, cellW: number, cellH: number) {
  const errors: string[] = [];
  if (!setup.matrixMaterialId) errors.push('Choose the matrix material.');
  if (!(setup.n && setup.n >= 1 && Number.isInteger(setup.n)))
    errors.push(
      setup.method === 'grid'
        ? 'Divisions must be a whole number ≥ 1.'
        : 'Edges must be a whole number ≥ 1.'
    );
  if (setup.inclusions.length === 0) errors.push('Add at least one inclusion.');
  if (setup.method === 'fitted') {
    setup.inclusions.forEach((inclusion) => {
      if (!isFull(inclusion))
        errors.push(
          `${inclusion.label || 'An inclusion'}: the fitted mesh takes full circles only.`
        );
    });
  }
  setup.inclusions.forEach((inclusion) => {
    const name = inclusion.label || 'An inclusion';
    if (!inclusion.materialId) errors.push(`${name}: choose a material.`);
    if (inclusion.cx === null || inclusion.cy === null) errors.push(`${name}: set the center.`);
    if (!(inclusion.size && inclusion.size > 0))
      errors.push(`${name}: the size must be greater than 0.`);
    if (inclusion.sizeMode === 'fraction' && (inclusion.size ?? 0) >= 1)
      errors.push(`${name}: the fraction must be below 1.`);
    if (inclusion.startAngle === null || inclusion.endAngle === null)
      errors.push(`${name}: set both angles.`);
    if (radiusOf(inclusion, cellW, cellH) > Math.max(cellW, cellH) * 4)
      errors.push(`${name}: the radius is much larger than the cell.`);
  });
  return errors;
}

export function buildInclusions(
  setup: IInclusionSetup,
  cellW: number,
  cellH: number,
  periodicity: { horizontal: boolean; vertical: boolean }
): InclusionResult {
  const errors = checkSetup(setup, cellW, cellH);
  if (errors.length > 0) return { regions: [], report: [], errors };
  const n = setup.n as number;
  const shapes = setup.inclusions.flatMap((inclusion, index) =>
    shapesOf(inclusion, index, cellW, cellH, periodicity)
  );
  const regions =
    setup.method === 'grid'
      ? gridRegions(setup, shapes, n, cellW, cellH)
      : sliceRegions(setup, shapes, n, cellW, cellH);

  // área obtida por inclusão
  const achieved = new Array(setup.inclusions.length).fill(0);
  regions.forEach((r) => {
    const owner = (r as any).__owner as number;
    if (owner >= 0) achieved[owner] += r.width * r.height;
    delete (r as any).__owner;
  });
  const report = setup.inclusions.map((inclusion, index) => {
    const r = radiusOf(inclusion, cellW, cellH);
    const cx = inclusion.cx ?? 0;
    const cy = inclusion.cy ?? 0;
    const outside =
      (!periodicity.horizontal && (cx - r < 0 || cx + r > cellW)) ||
      (!periodicity.vertical && (cy - r < 0 || cy + r > cellH));
    return {
      id: inclusion.id,
      label: inclusion.label,
      radius: r,
      target: nominalArea(inclusion, cellW, cellH),
      achieved: achieved[index],
      outside
    };
  });
  return { regions, report, errors: [] };
}

// ---------- grade n × n (mesmo laço e mesmo teste do método antigo) ----------
function gridRegions(
  setup: IInclusionSetup,
  shapes: Shape[],
  n: number,
  cellW: number,
  cellH: number
) {
  const regionsList: IMeshRegion[] = [];
  const regionWidth = cellW / n;
  const regionHeight = cellH / n;
  const numberOfRegions = Math.pow(n, 2);
  for (let i = 0; i < numberOfRegions; i++) {
    const regionX = (i % n) * regionWidth;
    const regionY = Math.floor(i / n) * regionHeight;
    const centerX = regionX + regionWidth / 2;
    const centerY = regionY + regionHeight / 2;
    let owner = -1;
    for (const s of shapes) {
      // a última inclusão da lista fica por cima
      if (s.index > owner && inSector(centerX, centerY, s.cx, s.cy, s.r, s.a0, s.sweep))
        owner = s.index;
    }
    const r = region(
      `Region ${i}`,
      owner >= 0 ? setup.inclusions[owner].materialId : setup.matrixMaterialId,
      regionX,
      regionY,
      regionWidth,
      regionHeight
    );
    (r as any).__owner = owner;
    regionsList.push(r);
  }
  return regionsList;
}

// ---------- faixas horizontais ----------
interface Band {
  y0: number;
  y1: number;
  // intervalos [x0, x1] ocupados pela forma nesta faixa
  intervals: [number, number][];
}

// meia corda do disco na altura y
function halfChord(r: number, dy: number) {
  return Math.sqrt(Math.pow(r, 2) - Math.pow(dy, 2)) || 0;
}

// cruzamentos da reta y = yc com os dois raios do setor (retornam x ou nada)
function rayCrossings(s: Shape, yc: number) {
  const xs: number[] = [];
  for (const angle of [s.a0, s.a0 + s.sweep]) {
    const dy = Math.sin(angle);
    const dx = Math.cos(angle);
    if (Math.abs(dy) < 1e-12) continue;
    const t = (yc - s.cy) / dy;
    if (t > 0) xs.push(s.cx + t * dx);
  }
  return xs;
}

function shapeBands(s: Shape, n: number): Band[] {
  // 2n faixas no diâmetro, com bordas em y = cy + r·cos(kπ/2n), calculadas com as mesmas
  // operações do método antigo (y de baixo para cima espelhado no centro; corda na altura original)
  const edges: { y: number; c: number }[] = [];
  const angle = Math.PI / 2 / n;
  let yy = s.cy - s.r;
  for (let i = 0; i <= 2 * n; i++) {
    edges.push({ y: 2 * s.cy - yy, c: halfChord(s.r, yy - s.cy) });
    yy = s.cy - s.r * Math.sin(Math.PI / 2 - angle * (i + 1));
  }
  edges.reverse();
  const bands: Band[] = [];
  for (let k = 0; k < 2 * n; k++) {
    const y0 = edges[k].y;
    const y1 = edges[k + 1].y;
    if (!(y1 > y0)) continue;
    // largura do disco na faixa: média das cordas nas bordas
    const w = (edges[k].c + edges[k + 1].c) / 2;
    if (!(w > 0)) continue;
    const ym = (y0 + y1) / 2;
    let intervals: [number, number][];
    if (s.sweep >= TAU - 1e-12) {
      intervals = [[s.cx - w, s.cx + w]];
    } else {
      // setor: o disco da faixa, cortado pelos raios do arco na altura média
      const cuts = [s.cx - w, s.cx + w, s.cx, ...rayCrossings(s, ym)]
        .filter((x) => x >= s.cx - w && x <= s.cx + w)
        .sort((a, b) => a - b);
      intervals = [];
      for (let i = 0; i < cuts.length - 1; i++) {
        const a = cuts[i];
        const b = cuts[i + 1];
        if (b - a <= 1e-12) continue;
        // o meio do pedaço está dentro do arco? (o raio não importa: já está dentro da largura w)
        const mx = (a + b) / 2;
        if (inSector(mx, ym, s.cx, s.cy, Infinity, s.a0, s.sweep)) {
          intervals.push([a, b]);
        }
      }
    }
    // pedaços separados no centro, como as duas metades do método antigo
    const split: [number, number][] = [];
    intervals.forEach(([a, b]) => {
      if (a < s.cx && b > s.cx) split.push([a, s.cx], [s.cx, b]);
      else split.push([a, b]);
    });
    bands.push({ y0, y1, intervals: split });
  }
  return bands;
}

function sliceRegions(
  setup: IInclusionSetup,
  shapes: Shape[],
  n: number,
  cellW: number,
  cellH: number
) {
  const perShape = shapes.map((s) => ({ shape: s, bands: shapeBands(s, n) }));
  // bordas de todas as faixas, recortadas na célula
  const ySet = new Set<number>([0, cellH]);
  perShape.forEach(({ bands }) =>
    bands.forEach((b) => {
      if (b.y0 > 0 && b.y0 < cellH) ySet.add(b.y0);
      if (b.y1 > 0 && b.y1 < cellH) ySet.add(b.y1);
    })
  );
  const ys = [...ySet].sort((a, b) => a - b);

  // segmentos de cada faixa global: [x0, x1, dono] (dono −1 = matriz)
  type Segment = [number, number, number];
  const rows: { y0: number; y1: number; segments: Segment[] }[] = [];
  for (let k = 0; k < ys.length - 1; k++) {
    const y0 = ys[k];
    const y1 = ys[k + 1];
    if (y1 - y0 <= 1e-12 * cellH) continue;
    const ym = (y0 + y1) / 2;
    let segments: Segment[] = [[0, cellW, -1]];
    // pinta na ordem da lista: a inclusão de depois fica por cima
    const ordered = [...perShape].sort((a, b) => a.shape.index - b.shape.index);
    for (const { shape, bands } of ordered) {
      const band = bands.find((b) => ym > b.y0 && ym < b.y1);
      if (!band) continue;
      for (const [a0, b0] of band.intervals) {
        const a = Math.max(0, a0);
        const b = Math.min(cellW, b0);
        if (b - a <= 1e-12 * cellW) continue;
        const next: Segment[] = [];
        for (const [s0, s1, owner] of segments) {
          if (s1 <= a || s0 >= b) {
            next.push([s0, s1, owner]);
            continue;
          }
          if (s0 < a) next.push([s0, a, owner]);
          next.push([Math.max(s0, a), Math.min(s1, b), shape.index]);
          if (s1 > b) next.push([b, s1, owner]);
        }
        segments = next;
      }
    }
    rows.push({ y0, y1, segments: segments.filter(([s0, s1]) => s1 - s0 > 1e-12 * cellW) });
  }

  // um retângulo por segmento de cada faixa (sem juntar faixas: as linhas das faixas são
  // linhas da malha de qualquer forma, e assim um círculo centrado dá as regiões do método antigo)
  const regionsList: IMeshRegion[] = [];
  rows.forEach((row) =>
    row.segments.forEach(([x0, x1, owner]) => {
      const label =
        owner >= 0
          ? `${setup.inclusions[owner].label} · ${regionsList.length + 1}`
          : `Matrix · ${regionsList.length + 1}`;
      const r = region(
        label,
        owner >= 0 ? setup.inclusions[owner].materialId : setup.matrixMaterialId,
        x0,
        row.y0,
        x1 - x0,
        row.y1 - row.y0
      );
      (r as any).__owner = owner;
      regionsList.push(r);
    })
  );
  return regionsList;
}

// contorno do setor em coordenadas do modelo (para a pré-visualização no viewport)
export function sectorPath(cx: number, cy: number, r: number, startDeg: number, sweep: number) {
  if (sweep >= TAU - 1e-12) {
    return `M${cx - r} ${cy}A${r} ${r} 0 1 1 ${cx + r} ${cy}A${r} ${r} 0 1 1 ${cx - r} ${cy}Z`;
  }
  const a0 = (startDeg * Math.PI) / 180;
  const a1 = a0 + sweep;
  const x0 = cx + r * Math.cos(a0);
  const y0 = cy + r * Math.sin(a0);
  const x1 = cx + r * Math.cos(a1);
  const y1 = cy + r * Math.sin(a1);
  return `M${cx} ${cy}L${x0} ${y0}A${r} ${r} 0 ${sweep > Math.PI ? 1 : 0} 1 ${x1} ${y1}Z`;
}

// formas da pré-visualização: a inclusão e as cópias periódicas
export function previewShapes(
  setup: IInclusionSetup,
  cellW: number,
  cellH: number,
  periodicity: { horizontal: boolean; vertical: boolean }
) {
  return setup.inclusions.flatMap((inclusion, index) => {
    if (inclusion.cx === null || inclusion.cy === null || !(inclusion.size && inclusion.size > 0))
      return [];
    return shapesOf(inclusion, index, cellW, cellH, periodicity).map((s, copy) => ({
      key: `${inclusion.id}-${copy}`,
      inclusionId: inclusion.id,
      materialId: inclusion.materialId,
      copy: copy > 0,
      cx: s.cx,
      cy: s.cy,
      d: sectorPath(s.cx, s.cy, s.r, inclusion.startAngle ?? 0, s.sweep)
    }));
  });
}

// linhas distintas de borda de região: o gerador estende cada uma pela célula inteira,
// então a malha tem pelo menos (nx − 1)(ny − 1) subvolumes (antes das divisões por região)
export function meshEstimate(regions: IMeshRegion[]) {
  const xs = new Set<string>();
  const ys = new Set<string>();
  regions.forEach((r) => {
    xs.add(r.x.toPrecision(12));
    xs.add((r.x + r.width).toPrecision(12));
    ys.add(r.y.toPrecision(12));
    ys.add((r.y + r.height).toPrecision(12));
  });
  return { nx: xs.size, ny: ys.size, subvolumes: Math.max(0, (xs.size - 1) * (ys.size - 1)) };
}
