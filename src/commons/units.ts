// Unidades só de exibição. A FVDAM não tem unidade: basta que as entradas sejam
// consistentes. O comprimento e a tensão são escolhidos separadamente (ex.: mm e GPa):
// C* sai na mesma unidade de tensão dos módulos dos materiais, e o comprimento só
// aparece nas dimensões. A escolha fica guardada no navegador e não vai para o .fvt nem para o .json.
export interface UnitOption {
  id: string;
  label: string;
  // texto do rótulo ("" quando sem unidade)
  symbol: string;
}

export interface UnitSystem {
  length: string;
  stress: string;
}

export const LENGTH_UNITS: UnitOption[] = [
  { id: 'mm', label: 'mm', symbol: 'mm' },
  { id: 'cm', label: 'cm', symbol: 'cm' },
  { id: 'm', label: 'm', symbol: 'm' },
  { id: 'µm', label: 'µm', symbol: 'µm' },
  { id: 'in', label: 'in', symbol: 'in' },
  { id: 'none', label: 'no unit', symbol: '' }
];

export const STRESS_UNITS: UnitOption[] = [
  { id: 'MPa', label: 'MPa', symbol: 'MPa' },
  { id: 'GPa', label: 'GPa', symbol: 'GPa' },
  { id: 'kPa', label: 'kPa', symbol: 'kPa' },
  { id: 'Pa', label: 'Pa', symbol: 'Pa' },
  { id: 'psi', label: 'psi', symbol: 'psi' },
  { id: 'ksi', label: 'ksi', symbol: 'ksi' },
  { id: 'none', label: 'no unit', symbol: '' }
];

const LENGTH_KEY = 'fvdam.units.length';
const STRESS_KEY = 'fvdam.units.stress';
// chave da fase 2 (um sistema só, ex.: "m-GPa"): lida uma vez para não perder a escolha antiga
const LEGACY_KEY = 'fvdam.units';
const LEGACY: Record<string, [string, string]> = {
  'mm-MPa': ['mm', 'MPa'],
  'm-GPa': ['m', 'GPa'],
  'm-Pa': ['m', 'Pa'],
  'in-psi': ['in', 'psi'],
  none: ['none', 'none']
};

function find(options: UnitOption[], id: string | null | undefined) {
  return options.find((option) => option.id === id);
}

function read(key: string) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

// ids escolhidos (para os <select>)
export function loadUnitIds(): { length: string; stress: string } {
  let length = read(LENGTH_KEY);
  let stress = read(STRESS_KEY);
  if (!length || !stress) {
    const legacy = LEGACY[read(LEGACY_KEY) ?? ''];
    if (legacy) {
      length = length ?? legacy[0];
      stress = stress ?? legacy[1];
    }
  }
  return {
    length: find(LENGTH_UNITS, length)?.id ?? 'mm',
    stress: find(STRESS_UNITS, stress)?.id ?? 'MPa'
  };
}

export function saveUnitIds(ids: { length: string; stress: string }) {
  try {
    window.localStorage.setItem(LENGTH_KEY, ids.length);
    window.localStorage.setItem(STRESS_KEY, ids.stress);
  } catch {
    // sem localStorage (modo privado, iframe): a escolha vale só nesta sessão
  }
}

// símbolos para os rótulos
export function unitSystemOf(ids: { length: string; stress: string }): UnitSystem {
  return {
    length: find(LENGTH_UNITS, ids.length)?.symbol ?? '',
    stress: find(STRESS_UNITS, ids.stress)?.symbol ?? ''
  };
}

// "(mm)" ou "" quando o sistema não tem unidade
export function unitSuffix(unit: string) {
  return unit ? ` (${unit})` : '';
}
