// Fases ortotrópicas no modelador.
//
// Eixos do material = eixos da célula: 1 = x1 (direção contínua, fora do plano),
// 2 = horizontal do desenho, 3 = vertical do desenho. nu_ij é a contração em j sob
// tração em i (nu_ij / E_i = nu_ji / E_j), a mesma convenção das propriedades que o
// núcleo devolve. Só o núcleo Python lê fases ortotrópicas (seção
// %MATERIAL.ORTHOTROPIC do .fvt, chave "orthotropic" do .json).

export const ORTHO_KEYS = ['E1', 'E2', 'E3', 'nu12', 'nu13', 'nu23', 'G12', 'G13', 'G23'] as const;
export type OrthoKey = (typeof ORTHO_KEYS)[number];
export type IOrthotropic = Record<OrthoKey, number | null>;

export const ORTHO_ROWS: { kind: 'E' | 'nu' | 'G'; keys: OrthoKey[] }[] = [
  { kind: 'E', keys: ['E1', 'E2', 'E3'] },
  { kind: 'nu', keys: ['nu12', 'nu13', 'nu23'] },
  { kind: 'G', keys: ['G12', 'G13', 'G23'] }
];

// rótulo curto: símbolo e índice (ex.: ['ν', '12'])
export function orthoSymbol(key: OrthoKey): [string, string] {
  if (key.startsWith('nu')) return ['ν', key.slice(2)];
  return [key.charAt(0), key.slice(1)];
}

// constantes ortotrópicas equivalentes a um material isotrópico (ponto de partida ao trocar o tipo)
export function orthotropicFromIsotropic(E: number | null, nu: number | null): IOrthotropic {
  const G = E !== null && nu !== null && nu > -1 ? E / (2 * (1 + nu)) : null;
  return { E1: E, E2: E, E3: E, nu12: nu, nu13: nu, nu23: nu, G12: G, G13: G, G23: G };
}

// propriedades efetivas de uma homogeneização (núcleo Python) como fase ortotrópica
export function orthotropicFromResults(res: {
  E11: number;
  E22: number;
  E33: number;
  v12: number;
  v13: number;
  v23: number;
  G12: number;
  G13: number;
  G23: number;
}): IOrthotropic {
  return {
    E1: res.E11,
    E2: res.E22,
    E3: res.E33,
    nu12: res.v12,
    nu13: res.v13,
    nu23: res.v23,
    G12: res.G12,
    G13: res.G13,
    G23: res.G23
  };
}

// erros por campo; a chave 'orthotropic' traz o erro de admissibilidade do conjunto
export function validateOrthotropic(o: IOrthotropic): Record<string, string> {
  const errors: Record<string, string> = {};
  const ok = (v: number | null | undefined): v is number =>
    v !== null && v !== undefined && Number.isFinite(v);
  for (const key of ORTHO_KEYS) {
    const v = o[key];
    if (!ok(v)) errors[key] = 'Required.';
    else if (!key.startsWith('nu') && !(v > 0)) errors[key] = 'Must be greater than 0.';
  }
  if (Object.keys(errors).length > 0) return errors;
  const { E1, E2, E3, nu12, nu13, nu23 } = o as Record<OrthoKey, number>;
  // bloco normal da flexibilidade positivo definido (os cisalhamentos já são > 0)
  const s11 = 1 / E1;
  const s22 = 1 / E2;
  const s33 = 1 / E3;
  const s12 = -nu12 / E1;
  const s13 = -nu13 / E1;
  const s23 = -nu23 / E2;
  const minor2 = s11 * s22 - s12 * s12;
  const det =
    s11 * (s22 * s33 - s23 * s23) - s12 * (s12 * s33 - s23 * s13) + s13 * (s12 * s23 - s22 * s13);
  if (!(minor2 > 0) || !(det > 0)) {
    errors.orthotropic =
      'These constants are not physically admissible (the compliance matrix is not positive definite).';
  }
  return errors;
}

// número como o String() do JavaScript (mesma saída que o gerar_fvt do Python)
export function orthotropicFvtLine(id: number, o: IOrthotropic): string {
  return id.toString() + '\t' + ORTHO_KEYS.map((key) => String(o[key])).join('\t');
}

// Troca dois eixos do material (rotação de 90°): continua ortotrópico alinhado à célula.
// Serve para levar a saída de uma etapa à etapa seguinte quando a direção de cada eixo muda.
// E e G só mudam de lugar; nu_ij também, convertendo nu_ji = nu_ij · E_j / E_i quando a
// troca inverte a ordem dos índices.
export function swapOrthotropicAxes(o: IOrthotropic, a: 1 | 2 | 3, b: 1 | 2 | 3): IOrthotropic {
  const p = (i: number) => (i === a ? b : i === b ? a : i);
  const E = [o.E1, o.E2, o.E3];
  const nu = (i: number, j: number): number | null => {
    if (i < j) return o[`nu${i}${j}` as OrthoKey];
    const nij = o[`nu${j}${i}` as OrthoKey];
    const Ei = E[i - 1];
    const Ej = E[j - 1];
    return nij === null || Ei === null || Ej === null ? null : (nij * Ei) / Ej;
  };
  const G = (i: number, j: number) => o[`G${Math.min(i, j)}${Math.max(i, j)}` as OrthoKey];
  const inv = p; // a troca é a própria inversa
  const out = {} as IOrthotropic;
  for (const i of [1, 2, 3]) out[`E${i}` as OrthoKey] = E[inv(i) - 1];
  for (const [i, j] of [
    [1, 2],
    [1, 3],
    [2, 3]
  ]) {
    out[`nu${i}${j}` as OrthoKey] = nu(inv(i), inv(j));
    out[`G${i}${j}` as OrthoKey] = G(inv(i), inv(j));
  }
  return out;
}
