// Formatação de colunas de tabela com o mesmo número de casas decimais em todas as linhas.

// Casas escolhidas pela ordem de grandeza do maior valor da coluna (6 algarismos nele),
// como na matriz C*: serve para MPa, GPa ou Pa e para os coeficientes de Poisson.
export function columnFormatter(values: number[]) {
  const finite = values.filter((v) => Number.isFinite(v));
  const maxAbs = finite.length ? Math.max(...finite.map(Math.abs)) : 0;
  const magnitude = maxAbs > 0 ? Math.floor(Math.log10(maxAbs)) : 0;
  const decimals = Math.min(8, Math.max(0, 5 - magnitude));
  const nf = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
  return (x: number) => (Number.isFinite(x) ? nf.format(x) : '—');
}

// Tempos de uma coluna na mesma unidade: ms inteiros se todos ficam abaixo de 1 s, senão
// segundos com 3 casas.
export function timeFormatter(valuesMs: number[]) {
  const max = valuesMs.length ? Math.max(...valuesMs) : 0;
  if (max < 1000) return (ms: number) => `${Math.round(ms)} ms`;
  return (ms: number) => `${(ms / 1000).toFixed(3)} s`;
}

// Porcentagem com casas fixas (sinal opcional)
export function percent(x: number, decimals: number, signed = false) {
  const v = 100 * x;
  const text = Math.abs(v).toFixed(decimals);
  if (!signed) return `${text}%`;
  return `${v < 0 && Number(text) !== 0 ? '−' : '+'}${text}%`;
}
