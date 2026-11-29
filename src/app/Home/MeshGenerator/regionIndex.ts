// Busca rápida de "a primeira região (na ordem da lista) que contém o ponto", com o mesmo
// critério de antes (x ≥ x₀ − 9·10⁻⁹ e x < x₀ + largura; idem em y). As regiões são
// distribuídas numa grade de baldes pelo retângulo de cada uma; a consulta só testa as
// regiões do balde do ponto, na ordem original. Antes cada consulta percorria todas as regiões.
import { IMeshRegion } from './MeshGenerator.model';

const TOL = 9 * Math.pow(10, -9);

function inside(region: IMeshRegion, x: number, y: number) {
  return (
    x >= region.x - TOL &&
    x < region.x + region.width &&
    y >= region.y - TOL &&
    y < region.y + region.height
  );
}

export function regionLocator(regions: IMeshRegion[]) {
  if (regions.length < 64) {
    return (x: number, y: number) => regions.find((region) => inside(region, x, y));
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  regions.forEach((r) => {
    minX = Math.min(minX, r.x);
    minY = Math.min(minY, r.y);
    maxX = Math.max(maxX, r.x + r.width);
    maxY = Math.max(maxY, r.y + r.height);
  });
  const k = Math.max(1, Math.ceil(Math.sqrt(regions.length)));
  const spanX = maxX - minX || 1;
  const spanY = maxY - minY || 1;
  // folga maior que a tolerância do teste, para nenhuma região ficar fora de um balde que a toca
  const margin = 1e-6 * Math.max(spanX, spanY) + 2 * TOL;
  const col = (x: number) => Math.min(k - 1, Math.max(0, Math.floor(((x - minX) / spanX) * k)));
  const row = (y: number) => Math.min(k - 1, Math.max(0, Math.floor(((y - minY) / spanY) * k)));
  const buckets: number[][] = Array.from({ length: k * k }, () => []);
  regions.forEach((r, index) => {
    const c0 = col(r.x - margin);
    const c1 = col(r.x + r.width + margin);
    const r0 = row(r.y - margin);
    const r1 = row(r.y + r.height + margin);
    for (let rr = r0; rr <= r1; rr++)
      for (let cc = c0; cc <= c1; cc++) buckets[rr * k + cc].push(index);
  });
  return (x: number, y: number) => {
    // fora da caixa de todas as regiões: nenhuma contém o ponto (salvo a tolerância, tratada pela margem)
    if (x < minX - margin || x > maxX + margin || y < minY - margin || y > maxY + margin)
      return undefined;
    for (const index of buckets[row(y) * k + col(x)]) {
      if (inside(regions[index], x, y)) return regions[index];
    }
    return undefined;
  };
}
