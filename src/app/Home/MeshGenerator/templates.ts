// Inclusão circular (extraída do generateCircle do controller, sem mudar a conta) e
// modelos prontos de célula unitária. Os valores padrão vêm das malhas de regressão
// (python/casos/regressao: alvenaria_1, matriz_fibra_7, frcm_alvenaria_1mm); todos são editáveis.
import { IMeshMaterial, IMeshRegion } from './MeshGenerator.model';
import generateUuid from '/src/commons/generateUuid';
import { IInclusionSetup } from './inclusions';

export interface CircleParams {
  radius: number;
  edges: number;
  circleMaterialId: string;
  rectangleMaterialId: string;
  fraction: number;
  type: 'grid' | 'radial';
  circleDivisions: number;
}

// Regiões de uma inclusão circular no centro da célula (grade ou fatias horizontais).
// `error` avisa quando a área obtida difere mais de 5% da fração pedida.
export function circleRegions(
  unitCellWidth: number,
  unitCellHeight: number,
  circle: CircleParams
): { regions: IMeshRegion[]; error?: string } {
  let error: string | undefined;
  if (circle.type === 'radial') {
    const regionsList = [];
    const measuresList = [];
    let y = unitCellHeight / 2 - circle.radius;
    const angle = Math.PI / 2 / circle.edges;
    for (let i = 0; i <= 2 * circle.edges; i++) {
      const x = Math.sqrt(Math.pow(circle.radius, 2) - Math.pow(y - unitCellHeight / 2, 2)) || 0;
      measuresList.push({ x: x, y: unitCellHeight - y });
      y = unitCellHeight / 2 - circle.radius * Math.sin(Math.PI / 2 - angle * (i + 1));
    }
    measuresList.reverse();
    let area = 0;
    for (let i = 0; i < measuresList.length - 1; i++) {
      const measure = measuresList[i];
      const nextMeasure = measuresList[i + 1];
      area = area + (measure.x + nextMeasure.x) * (nextMeasure.y - measure.y);
    }
    if (
      Math.abs((area / (unitCellHeight * unitCellWidth) - circle.fraction) / circle.fraction) > 0.05
    ) {
      error = `The mesh to be generated has an area too different from the fraction provided (${Math.abs(
        (100 * (area / (unitCellHeight * unitCellWidth) - circle.fraction)) / circle.fraction
      ).toFixed(1)}% difference). Try increasing the number of edges in the circle.`;
    }
    const region0 = {
      id: generateUuid(),
      label: `Row 0 Rectangle 0`,
      materialId: circle.rectangleMaterialId,
      x: 0,
      y: 0,
      height: unitCellHeight / 2 - circle.radius,
      width: unitCellWidth,
      collapsed: true,
      showMaterialsDropdown: false
    };
    regionsList.push(region0);
    for (let i = 0; i < measuresList.length - 1; i++) {
      const measure = measuresList[i];
      const nextMeasure = measuresList[i + 1];
      const width = (nextMeasure.x + measure.x) / 2;
      const height = nextMeasure.y - measure.y;
      if (width < unitCellWidth / 2) {
        const region1 = {
          id: generateUuid(),
          label: `Row ${i + 1} Rectangle 1`,
          materialId: circle.rectangleMaterialId,
          x: 0,
          y: measure.y,
          height: height,
          width: 0.5 * unitCellWidth - width,
          collapsed: true,
          showMaterialsDropdown: false
        };
        regionsList.push(region1);
        const region4 = {
          id: generateUuid(),
          label: `Row ${i + 1} Rectangle 1`,
          materialId: circle.rectangleMaterialId,
          x: 0.5 * unitCellWidth + width,
          y: measure.y,
          height: height,
          width: 0.5 * unitCellWidth - width,
          collapsed: true,
          showMaterialsDropdown: false
        };
        regionsList.push(region4);
      }
      if (width > 0) {
        const region2 = {
          id: generateUuid(),
          label: `Row ${i + 1} Circle 1`,
          materialId: circle.circleMaterialId,
          x: 0.5 * unitCellWidth - width,
          y: measure.y,
          height: height,
          width: width,
          collapsed: true,
          showMaterialsDropdown: false
        };
        regionsList.push(region2);
        const region3 = {
          id: generateUuid(),
          label: `Row ${i + 1} Circle 2`,
          materialId: circle.circleMaterialId,
          x: 0.5 * unitCellWidth,
          y: measure.y,
          height: height,
          width: width,
          collapsed: true,
          showMaterialsDropdown: false
        };
        regionsList.push(region3);
      }
    }
    const regionN = {
      id: generateUuid(),
      label: `Row N Rectangle 0`,
      materialId: circle.rectangleMaterialId,
      x: 0,
      y: unitCellHeight / 2 + circle.radius,
      height: unitCellHeight / 2 - circle.radius,
      width: unitCellWidth,
      collapsed: true,
      showMaterialsDropdown: false
    };
    regionsList.push(regionN);
    return { regions: regionsList, error };
  }
  const regionsList = [];
  const regionWidth = unitCellWidth / circle.circleDivisions;
  const regionHeight = unitCellHeight / circle.circleDivisions;
  const numberOfRegions = Math.pow(circle.circleDivisions, 2);
  const circleCenter = [unitCellWidth / 2, unitCellHeight / 2];
  let circleArea = 0;
  for (let i = 0; i < numberOfRegions; i++) {
    const regionX = (i % circle.circleDivisions) * regionWidth;
    const regionY = Math.floor(i / circle.circleDivisions) * regionHeight;
    const regionCenter = [regionX + regionWidth / 2, regionY + regionHeight / 2];
    const distance = Math.sqrt(
      Math.pow(regionCenter[0] - circleCenter[0], 2) +
        Math.pow(regionCenter[1] - circleCenter[1], 2)
    );
    const region = {
      id: generateUuid(),
      label: `Region ${i}`,
      materialId: distance <= circle.radius ? circle.circleMaterialId : circle.rectangleMaterialId,
      x: regionX,
      y: regionY,
      height: regionHeight,
      width: regionWidth,
      collapsed: true,
      showMaterialsDropdown: false
    };
    regionsList.push(region);
    if (distance <= circle.radius) {
      circleArea = circleArea + regionHeight * regionWidth;
    }
  }
  if (
    Math.abs((circleArea / (unitCellHeight * unitCellWidth) - circle.fraction) / circle.fraction) >
    0.05
  ) {
    error = `The mesh to be generated has an area too different from the fraction provided (${Math.abs(
      (100 * (circleArea / (unitCellHeight * unitCellWidth) - circle.fraction)) / circle.fraction
    ).toFixed(1)}% difference). Try increasing the number of divisions.`;
  }
  return { regions: regionsList, error };
}

// ---------------------------------------------------------------------------
// Modelos de célula
// ---------------------------------------------------------------------------
export type ParamKind = 'length' | 'stress' | 'ratio' | 'count' | 'fraction' | 'choice';

export interface TemplateParam {
  key: string;
  label: string;
  kind: ParamKind;
  default: number;
  // validação simples: valor mínimo (exclusivo quando strict)
  min?: number;
  max?: number;
  strict?: boolean;
  group?: string;
  options?: { value: number; label: string }[];
}

export interface TemplateModel {
  unitCellWidth: number;
  unitCellHeight: number;
  materials: IMeshMaterial[];
  regions: IMeshRegion[];
  supportType: string;
  periodicity: { horizontal: boolean; vertical: boolean };
  divisionsByRegion: number;
  // método da malha (padrão: structured) e n da malha ajustada
  meshMethod?: 'structured' | 'fitted';
  fittedN?: number;
  // definição editável das inclusões (modelo de fibra circular)
  inclusions?: IInclusionSetup;
}

export interface CellTemplate {
  id: string;
  label: string;
  description: string;
  params: TemplateParam[];
  // retorna um erro (texto) quando os parâmetros não formam uma célula válida
  check?: (p: Record<string, number>) => string | undefined;
  build: (p: Record<string, number>) => { model: TemplateModel; warning?: string };
}

function material(label: string, young: number, poisson: number, color: string): IMeshMaterial {
  return { id: generateUuid(), label, young, poisson, color, collapsed: true };
}

function region(
  label: string,
  materialId: string,
  x: number,
  y: number,
  width: number,
  height: number
): IMeshRegion {
  return {
    id: generateUuid(),
    label,
    materialId,
    x,
    y,
    width,
    height,
    collapsed: true,
    showMaterialsDropdown: false
  };
}

// propriedades de duas fases (matriz e reforço) — mesmo bloco em vários modelos
const phaseParams = (a: string, b: string, ea: number, va: number, eb: number, vb: number) =>
  [
    { key: 'Ea', label: `${a} E`, kind: 'stress', default: ea, min: 0, strict: true, group: a },
    { key: 'va', label: `${a} ν`, kind: 'ratio', default: va, min: -1, max: 0.5, group: a },
    { key: 'Eb', label: `${b} E`, kind: 'stress', default: eb, min: 0, strict: true, group: b },
    { key: 'vb', label: `${b} ν`, kind: 'ratio', default: vb, min: -1, max: 0.5, group: b }
  ] as TemplateParam[];

export const CELL_TEMPLATES: CellTemplate[] = [
  {
    id: 'masonry',
    label: 'Masonry (running bond)',
    description:
      'Bricks with bed and head joints, half-brick offset between courses. Cell = (L + t) × 2(h + t).',
    params: [
      { key: 'L', label: 'Brick length L', kind: 'length', default: 120, min: 0, strict: true },
      { key: 'h', label: 'Brick height h', kind: 'length', default: 55, min: 0, strict: true },
      { key: 't', label: 'Joint thickness t', kind: 'length', default: 10, min: 0, strict: true },
      ...phaseParams('Brick', 'Mortar', 4000, 0.15, 2350, 0.2)
    ],
    build: (p) => {
      const { L, h, t } = p;
      const W = L + t;
      const H = 2 * (h + t);
      const brick = material('Brick', p.Ea, p.va, '#c8553d');
      const mortar = material('Mortar', p.Eb, p.vb, '#d9d2c3');
      const y1 = h / 2;
      const y2 = h / 2 + t;
      const y3 = (3 * h) / 2 + t;
      const y4 = (3 * h) / 2 + 2 * t;
      const regions = [
        // meia fiada de baixo: junta vertical nas bordas da célula
        region('Head joint 1', mortar.id, 0, 0, t / 2, h / 2),
        region('Brick 1', brick.id, t / 2, 0, L, h / 2),
        region('Head joint 2', mortar.id, W - t / 2, 0, t / 2, h / 2),
        region('Bed joint 1', mortar.id, 0, y1, W, t),
        // fiada inteira: junta vertical no meio
        region('Brick 2', brick.id, 0, y2, W / 2 - t / 2, h),
        region('Head joint 3', mortar.id, W / 2 - t / 2, y2, t, h),
        region('Brick 3', brick.id, W / 2 + t / 2, y2, W / 2 - t / 2, h),
        region('Bed joint 2', mortar.id, 0, y3, W, t),
        // meia fiada de cima
        region('Head joint 4', mortar.id, 0, y4, t / 2, H - y4),
        region('Brick 4', brick.id, t / 2, y4, L, H - y4),
        region('Head joint 5', mortar.id, W - t / 2, y4, t / 2, H - y4)
      ];
      return {
        model: {
          unitCellWidth: W,
          unitCellHeight: H,
          materials: [brick, mortar],
          regions,
          supportType: 'central',
          periodicity: { horizontal: true, vertical: true },
          divisionsByRegion: 1
        }
      };
    }
  },
  {
    id: 'square-fiber',
    label: 'Square fiber',
    description: 'Square fiber centered in a square matrix cell, side a·√Vf.',
    params: [
      { key: 'a', label: 'Cell side a', kind: 'length', default: 1, min: 0, strict: true },
      {
        key: 'vf',
        label: 'Fiber volume fraction',
        kind: 'fraction',
        default: 0.3,
        min: 0,
        max: 1,
        strict: true
      },
      ...phaseParams('Matrix', 'Fiber', 52, 0, 100, 0)
    ],
    check: (p) => (p.vf >= 1 ? 'The fiber fraction must be below 1.' : undefined),
    build: (p) => {
      const a = p.a;
      const s = a * Math.sqrt(p.vf);
      const c = (a - s) / 2;
      const matrix = material('Matrix', p.Ea, p.va, '#7a8aa6');
      const fiber = material('Fiber', p.Eb, p.vb, '#e0a43a');
      return {
        model: {
          unitCellWidth: a,
          unitCellHeight: a,
          materials: [matrix, fiber],
          regions: [
            region('Matrix bottom', matrix.id, 0, 0, a, c),
            region('Matrix left', matrix.id, 0, c, c, s),
            region('Fiber', fiber.id, c, c, s, s),
            region('Matrix right', matrix.id, c + s, c, a - c - s, s),
            region('Matrix top', matrix.id, 0, c + s, a, a - c - s)
          ],
          supportType: 'central',
          periodicity: { horizontal: true, vertical: true },
          divisionsByRegion: 2
        }
      };
    }
  },
  {
    id: 'circular-fiber',
    label: 'Circular fiber',
    description:
      'Circular fiber centered in a square cell: fitted mesh (quadrilaterals that follow the circle) or rectangles (grid of n × n or horizontal slices).',
    params: [
      { key: 'a', label: 'Cell side a', kind: 'length', default: 1, min: 0, strict: true },
      {
        key: 'vf',
        label: 'Fiber volume fraction',
        kind: 'fraction',
        default: 0.3,
        min: 0,
        max: Math.PI / 4,
        strict: true
      },
      {
        key: 'radial',
        label: 'Approximation',
        kind: 'choice',
        default: 0,
        options: [
          { value: 0, label: 'Fitted mesh (n subvolumes per side)' },
          { value: 1, label: 'Grid of n × n rectangles' },
          { value: 2, label: 'Horizontal slices (n edges per quarter)' }
        ]
      },
      {
        key: 'n',
        label: 'n',
        kind: 'count',
        default: 16,
        min: 1
      },
      ...phaseParams('Matrix', 'Fiber', 52, 0, 100, 0)
    ],
    check: (p) =>
      p.vf > Math.PI / 4
        ? 'A circle inscribed in the cell holds at most π/4 ≈ 0.785.'
        : !Number.isInteger(p.n)
        ? 'Divisions must be a whole number.'
        : undefined,
    build: (p) => {
      const a = p.a;
      const matrix = material('Matrix', p.Ea, p.va, '#7a8aa6');
      const fiber = material('Fiber', p.Eb, p.vb, '#e0a43a');
      const kind = Math.round(p.radial);
      const radius = Math.sqrt(p.vf / Math.PI) * a;
      if (kind === 0) {
        // malha ajustada: a célula é um retângulo da matriz e a fibra é um círculo
        return {
          model: {
            unitCellWidth: a,
            unitCellHeight: a,
            materials: [matrix, fiber],
            regions: [region('Matrix', matrix.id, 0, 0, a, a)],
            supportType: 'central',
            periodicity: { horizontal: true, vertical: true },
            divisionsByRegion: 1,
            meshMethod: 'fitted',
            fittedN: p.n,
            inclusions: {
              matrixMaterialId: matrix.id,
              method: 'grid',
              n: 20,
              inclusions: [
                {
                  id: generateUuid(),
                  label: 'Fiber',
                  materialId: fiber.id,
                  cx: a / 2,
                  cy: a / 2,
                  sizeMode: 'fraction',
                  size: p.vf,
                  startAngle: 0,
                  endAngle: 360
                }
              ]
            }
          }
        };
      }
      const radial = kind === 2;
      // mesma conta do formulário "Circle…": raio = √(Vf/π)·a
      const { regions, error } = circleRegions(a, a, {
        radius,
        edges: radial ? p.n : 0,
        circleDivisions: radial ? 0 : p.n,
        circleMaterialId: fiber.id,
        rectangleMaterialId: matrix.id,
        fraction: p.vf,
        type: radial ? 'radial' : 'grid'
      });
      return {
        model: {
          unitCellWidth: a,
          unitCellHeight: a,
          materials: [matrix, fiber],
          regions,
          supportType: 'central',
          periodicity: { horizontal: true, vertical: true },
          divisionsByRegion: 1
        },
        warning: error
      };
    }
  },
  {
    id: 'nfrcm',
    label: 'NFRCM-reinforced wall',
    description:
      'Masonry core with an NFRCM layer on each face: mortar, textile, mortar. Periodic along the wall (x₂) only.',
    params: [
      { key: 'W', label: 'Cell width', kind: 'length', default: 270, min: 0, strict: true },
      { key: 'tw', label: 'Masonry thickness', kind: 'length', default: 250, min: 0, strict: true },
      {
        key: 'tm',
        label: 'Mortar layer (each side of the textile)',
        kind: 'length',
        default: 4.5,
        min: 0,
        strict: true
      },
      { key: 'tf', label: 'Textile thickness', kind: 'length', default: 1, min: 0, strict: true },
      {
        key: 'Ew',
        label: 'Masonry E',
        kind: 'stress',
        default: 3570,
        min: 0,
        strict: true,
        group: 'Masonry'
      },
      {
        key: 'vw',
        label: 'Masonry ν',
        kind: 'ratio',
        default: 0.15,
        min: -1,
        max: 0.5,
        group: 'Masonry'
      },
      ...phaseParams('Mortar', 'Textile', 13000, 0.2, 3145, 0.2)
    ],
    build: (p) => {
      const { W, tw, tm, tf } = p;
      const wall = material('Masonry', p.Ew, p.vw, '#b9825f');
      const mortar = material('Mortar', p.Ea, p.va, '#d9d2c3');
      const textile = material('Textile', p.Eb, p.vb, '#4f9d69');
      const layer = 2 * tm + tf;
      const H = tw + 2 * layer;
      const top = layer + tw;
      return {
        model: {
          unitCellWidth: W,
          unitCellHeight: H,
          materials: [wall, mortar, textile],
          regions: [
            region('Mortar 1', mortar.id, 0, 0, W, tm),
            region('Textile 1', textile.id, 0, tm, W, tf),
            region('Mortar 2', mortar.id, 0, tm + tf, W, tm),
            region('Masonry', wall.id, 0, layer, W, tw),
            region('Mortar 3', mortar.id, 0, top, W, tm),
            region('Textile 2', textile.id, 0, top + tm, W, tf),
            region('Mortar 4', mortar.id, 0, top + tm + tf, W, tm)
          ],
          supportType: 'central',
          periodicity: { horizontal: true, vertical: false },
          divisionsByRegion: 2
        }
      };
    }
  }
];

// mensagem de erro de um parâmetro (ou undefined)
export function paramError(param: TemplateParam, value: number | null | undefined) {
  if (value === null || value === undefined || Number.isNaN(value)) return 'Required.';
  if (param.kind === 'choice') return undefined;
  if (param.min !== undefined && (param.strict ? value <= param.min : value < param.min)) {
    return param.strict ? `Must be greater than ${param.min}.` : `Must be at least ${param.min}.`;
  }
  if (param.max !== undefined && value > param.max)
    return `Must be at most ${+param.max.toFixed(3)}.`;
  if (param.kind === 'count' && !Number.isInteger(value)) return 'Whole number.';
  return undefined;
}
