// Informações tiradas do texto .fvt de uma execução: hash da entrada, hash da seção de
// materiais e área de cada material (para as frações da verificação Voigt/Reuss).

async function sha256Hex(text: string) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

// linhas de uma seção (%NOME seguido da contagem e das linhas)
function section(lines: string[], name: string): string[] {
  const start = lines.findIndex((line) => line.trim() === name);
  if (start < 0) return [];
  const count = Number(lines[start + 1]);
  return Number.isFinite(count) ? lines.slice(start + 2, start + 2 + count) : [];
}

const fields = (line: string) => line.replace(/ /g, '').split('\t');

export async function fvtInfo(text: string) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const coords = new Map<number, [number, number]>();
  section(lines, '%NODE.COORD').forEach((line) => {
    const [id, x, y] = fields(line).map(Number);
    coords.set(id, [x, y]);
  });
  const materialCount = Number(lines[lines.findIndex((l) => l.trim() === '%MATERIAL') + 1]) || 0;
  const areas = new Array(materialCount).fill(0);
  section(lines, '%ELEMENT.C4').forEach((line) => {
    const f = fields(line).map(Number);
    const material = f[1];
    const pts = f.slice(4, 8).map((id) => coords.get(id));
    if (pts.some((p) => !p) || !(material >= 1 && material <= materialCount)) return;
    let a = 0;
    for (let i = 0; i < 4; i++) {
      const [x1, y1] = pts[i] as [number, number];
      const [x2, y2] = pts[(i + 1) % 4] as [number, number];
      a += x1 * y2 - x2 * y1;
    }
    areas[material - 1] += Math.abs(a) / 2;
  });
  // seção de materiais inteira (rótulos e propriedades), para dizer se dois runs usam os mesmos
  const first = lines.findIndex((l) => l.trim() === '%MATERIAL');
  const last = lines.findIndex((l) => l.trim() === '%ELEMENT');
  const materialsText = first >= 0 && last > first ? lines.slice(first, last).join('\n') : '';
  const [inputHash, materialsHash] = await Promise.all([sha256Hex(text), sha256Hex(materialsText)]);
  return {
    inputHash: inputHash.slice(0, 12),
    materialsHash: materialsHash.slice(0, 12),
    phaseAreas: areas
  };
}
