// Verificação do C* contra os limites de Voigt e Reuss das fases.
//
// Com as frações volumétricas v_k e as rigidezes C_k das fases (notação de Voigt do núcleo,
// [11, 22, 33, 23, 13, 12], cisalhamento de engenharia), os limites são
//   C_V = Σ v_k C_k   (deformação uniforme)   e   C_R = (Σ v_k S_k)⁻¹   (tensão uniforme),
// e o C* exato de qualquer microestrutura com aderência perfeita fica entre eles no sentido
// das formas quadráticas: C_R ≤ C* ≤ C_V (Hill, 1952). Daí saem limites por componente:
// a diagonal de C* entre as diagonais de C_R e C_V, e a diagonal da flexibilidade S* entre
// as de S_V = C_V⁻¹ e S_R, o que limita E₁, E₂, E₃, G₂₃, G₁₃ e G₁₂. Os termos fora da
// diagonal (e os coeficientes de Poisson) não têm limite por componente.
//
// A FVDAM não é um método variacional, então os limites não são garantidos para o valor
// discreto; um resultado fora deles aponta problema de modelo (apoio em direção não
// periódica, malha grosseira) ou do núcleo.

export type Matrix = number[][];

export type BoundStatus = 'inside' | 'on-bound' | 'outside';

export interface BoundRow {
  key: string; // ex.: 'C11', 'E1', 'G23'
  label: string; // ex.: 'C*₁₁', 'E₁'
  lower: number;
  value: number;
  upper: number;
  // posição relativa no intervalo (0 = limite inferior, 1 = superior); NaN se o intervalo é nulo
  position: number;
  status: BoundStatus;
  // quanto passa do limite, relativo a ele (0 se dentro)
  excess: number;
}

export interface BoundsCheck {
  fractions: number[];
  CV: Matrix;
  CR: Matrix;
  stiffness: BoundRow[]; // diagonal de C*
  moduli: BoundRow[]; // E e G
  // menor autovalor de C_V − C* e de C* − C_R, relativo ao maior |C*|; ≥ −tol ⇒ dentro
  minEigUpper: number;
  minEigLower: number;
  // tocar um limite é normal (ver BOUND_TOL), então no sentido matricial só há dentro ou fora
  matrixStatus: 'inside' | 'outside';
  singlePhase: boolean;
}

const VOIGT = ['11', '22', '33', '23', '13', '12'];
const SUB: Record<string, string> = { '1': '₁', '2': '₂', '3': '₃' };
const sub = (s: string) => s.replace(/[123]/g, (c) => SUB[c]);

// tolerância relativa para "no limite" (laminados exatos caem no limite de Reuss ou Voigt;
// numa célula 2D de duas fases isotrópicas o C* sempre toca o limite de Voigt num estado de deformação
// com ε₁₁ e ε₂₂ = ε₃₃, porque ali a deformação uniforme já equilibra as fases)
export const BOUND_TOL = 1e-6;

function zeros(n: number): Matrix {
  return Array.from({ length: n }, () => new Array(n).fill(0));
}

export function invert(A: Matrix): Matrix {
  const n = A.length;
  const M = A.map((row, i) => [...row, ...row.map((_, j) => (i === j ? 1 : 0))]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (M[p][c] === 0) throw new Error('Singular matrix');
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c];
    for (let j = 0; j < 2 * n; j++) M[c][j] /= d;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c];
      if (f !== 0) for (let j = 0; j < 2 * n; j++) M[r][j] -= f * M[c][j];
    }
  }
  return M.map((row) => row.slice(n));
}

// autovalores de matriz simétrica (Jacobi cíclico; 6×6 converge em poucas varreduras)
export function symmetricEigenvalues(A: Matrix): number[] {
  const n = A.length;
  const a = A.map((row, i) => row.map((_, j) => (A[i][j] + A[j][i]) / 2));
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += a[i][j] * a[i][j];
    if (
      off <
      1e-30 *
        Math.max(
          1e-300,
          a.reduce((s, r, i) => s + r[i] * r[i], 0)
        )
    )
      break;
    for (let p = 0; p < n; p++) {
      for (let q = p + 1; q < n; q++) {
        if (a[p][q] === 0) continue;
        const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < n; k++) {
          const akp = a[k][p];
          const akq = a[k][q];
          a[k][p] = c * akp - s * akq;
          a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < n; k++) {
          const apk = a[p][k];
          const aqk = a[q][k];
          a[p][k] = c * apk - s * aqk;
          a[q][k] = s * apk + c * aqk;
        }
      }
    }
  }
  return a.map((row, i) => row[i]).sort((x, y) => x - y);
}

function classify(lower: number, value: number, upper: number, scale: number) {
  const tol = BOUND_TOL * scale;
  const width = upper - lower;
  const position = width > tol ? (value - lower) / width : NaN;
  let status: BoundStatus;
  if (value < lower - tol || value > upper + tol) status = 'outside';
  else if (Math.abs(value - lower) <= tol || Math.abs(value - upper) <= tol) status = 'on-bound';
  else status = 'inside';
  const excess =
    status !== 'outside'
      ? 0
      : value < lower
      ? (value - lower) / Math.abs(lower)
      : (value - upper) / Math.abs(upper);
  return { position, status, excess };
}

/**
 * phases: rigidez 6×6 de cada fase (mesma ordem de Voigt do C*) e área (com ou sem sinal).
 * Cstar: rigidez efetiva do núcleo.
 */
export function checkVoigtReuss(
  phases: { C: Matrix; area: number }[],
  Cstar: Matrix
): BoundsCheck | null {
  const used = phases.filter((p) => Math.abs(p.area) > 0);
  const total = used.reduce((s, p) => s + Math.abs(p.area), 0);
  if (used.length === 0 || !(total > 0)) return null;
  const fractions = phases.map((p) => Math.abs(p.area) / total);

  const CV = zeros(6);
  const SR = zeros(6);
  phases.forEach((p, k) => {
    const v = fractions[k];
    if (v === 0) return;
    const S = invert(p.C);
    for (let i = 0; i < 6; i++)
      for (let j = 0; j < 6; j++) {
        CV[i][j] += v * p.C[i][j];
        SR[i][j] += v * S[i][j];
      }
  });
  const CR = invert(SR);
  const SV = invert(CV);
  const Sstar = invert(Cstar);

  const scaleC = Math.max(...Cstar.flat().map(Math.abs));

  const stiffness: BoundRow[] = VOIGT.map((idx, i) => {
    const lower = CR[i][i];
    const upper = CV[i][i];
    const value = Cstar[i][i];
    return {
      key: `C${idx}${idx}`,
      label: `C*${sub(idx)}${sub(idx)}`,
      lower,
      value,
      upper,
      ...classify(lower, value, upper, scaleC)
    };
  });

  // módulos: E_i = 1/S_ii (i = 1..3), G = 1/S_ii (i = 4..6, cisalhamento de engenharia)
  const MODULI = ['E1', 'E2', 'E3', 'G23', 'G13', 'G12'];
  const moduli: BoundRow[] = MODULI.map((key, i) => {
    const lower = 1 / SR[i][i];
    const upper = 1 / SV[i][i];
    const value = 1 / Sstar[i][i];
    return {
      key,
      label: `${key.charAt(0)}${sub(key.slice(1))}`,
      lower,
      value,
      upper,
      ...classify(lower, value, upper, Math.max(Math.abs(upper), Math.abs(value)))
    };
  });

  const diff = (A: Matrix, B: Matrix) => A.map((row, i) => row.map((x, j) => x - B[i][j]));
  const minEigUpper = symmetricEigenvalues(diff(CV, Cstar))[0] / scaleC;
  const minEigLower = symmetricEigenvalues(diff(Cstar, CR))[0] / scaleC;
  const minEig = Math.min(minEigUpper, minEigLower);
  const matrixStatus = minEig < -BOUND_TOL ? 'outside' : 'inside';

  return {
    fractions,
    CV,
    CR,
    stiffness,
    moduli,
    minEigUpper,
    minEigLower,
    matrixStatus,
    singlePhase: used.length === 1
  };
}
