// Exportação dos resultados: CSV (precisão total) e tabela LaTeX (casas da tela).
import { BoundsCheck } from './verification';

const VOIGT = ['11', '22', '33', '23', '13', '12'];

export interface ExportConstant {
  symbol: string; // ex.: 'E₁', 'ν₂₃'
  key: string; // ex.: 'E1', 'nu23'
  value: number;
  unit: string; // '' para adimensional
}

function csvCell(x: string | number) {
  const s = String(x);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function csvLine(cells: (string | number)[]) {
  return cells.map(csvCell).join(',');
}

export function buildCsv({
  C,
  constants,
  check,
  stressUnit,
  meta
}: {
  C: number[][];
  constants: ExportConstant[];
  check: BoundsCheck | null;
  stressUnit: string;
  meta: [string, string][];
}) {
  const lines: string[] = [];
  meta.forEach(([k, v]) => lines.push(csvLine([k, v])));
  lines.push('');
  lines.push(csvLine([`C* (${stressUnit || 'no unit'}; Voigt order 11 22 33 23 13 12)`]));
  lines.push(csvLine(['', ...VOIGT]));
  C.forEach((row, i) => lines.push(csvLine([VOIGT[i], ...row])));
  lines.push('');
  lines.push(csvLine(['Constant', 'Value', 'Unit']));
  constants.forEach((c) => lines.push(csvLine([c.key, c.value, c.unit])));
  if (check) {
    lines.push('');
    lines.push(csvLine(['Bounds check', 'Reuss (lower)', 'FVDAM', 'Voigt (upper)', 'Status']));
    [...check.stiffness, ...check.moduli].forEach((r) =>
      lines.push(csvLine([r.key, r.lower, r.value, r.upper, r.status]))
    );
    lines.push(csvLine(['min eig(C_V - C*) / max|C*|', check.minEigUpper]));
    lines.push(csvLine(['min eig(C* - C_R) / max|C*|', check.minEigLower]));
  }
  return lines.join('\n') + '\n';
}

// símbolos com índice em Unicode → LaTeX (E₁ → E_{1}, ν₂₃ → \nu_{23}, G₁₂ → G_{12})
const SUBS: Record<string, string> = { '₁': '1', '₂': '2', '₃': '3' };
function texSymbol(symbol: string) {
  const head = symbol.charAt(0) === 'ν' ? '\\nu' : symbol.charAt(0);
  const idx = symbol
    .slice(1)
    .split('')
    .map((c) => SUBS[c] ?? c)
    .join('');
  return `$${head}_{${idx}}$`;
}

function texNumber(text: string) {
  // tira os separadores de milhar da formatação en-US (em modo matemático o "-" já é menos)
  return `$${text.replace(/,/g, '')}$`;
}

export function buildLatex({
  C,
  constants,
  formatC,
  formatConstant,
  isZero,
  stressUnit
}: {
  C: number[][];
  constants: ExportConstant[];
  formatC: (x: number) => string;
  formatConstant: (c: ExportConstant) => string;
  isZero: (x: number) => boolean;
  stressUnit: string;
}) {
  const unit = stressUnit ? ` (${stressUnit})` : '';
  const head = VOIGT.map((v) => `$${v}$`).join(' & ');
  const body = C.map(
    (row, i) =>
      `$${VOIGT[i]}$ & ` + row.map((x) => (isZero(x) ? '$0$' : texNumber(formatC(x)))).join(' & ')
  ).join(' \\\\\n');
  const matrix = [
    '% requires \\usepackage{booktabs}',
    '\\begin{table}[htbp]',
    '  \\centering',
    `  \\caption{Effective stiffness $\\mathbf{C}^*$${unit}, Voigt notation.}`,
    '  \\begin{tabular}{l' + 'r'.repeat(6) + '}',
    '    \\toprule',
    `     & ${head} \\\\`,
    '    \\midrule',
    body
      .split('\n')
      .map((l) => `    ${l}`)
      .join('\n') + ' \\\\',
    '    \\bottomrule',
    '  \\end{tabular}',
    '\\end{table}'
  ].join('\n');
  const consts = [
    '\\begin{table}[htbp]',
    '  \\centering',
    '  \\caption{Effective engineering constants.}',
    '  \\begin{tabular}{lrl}',
    '    \\toprule',
    '    Constant & Value & Unit \\\\',
    '    \\midrule',
    ...constants.map(
      (c) => `    ${texSymbol(c.symbol)} & ${texNumber(formatConstant(c))} & ${c.unit || '--'} \\\\`
    ),
    '    \\bottomrule',
    '  \\end{tabular}',
    '\\end{table}'
  ].join('\n');
  return `${matrix}\n\n${consts}\n`;
}

export function downloadText(filename: string, text: string, mime: string) {
  const blob = new Blob([text], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
