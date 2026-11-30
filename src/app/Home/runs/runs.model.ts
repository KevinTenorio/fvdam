// Execuções do núcleo (histórico) e estudos de convergência de malha.
//
// Cada vez que o núcleo resolve uma célula (Run once ou uma malha de um estudo), o app
// guarda uma execução: constantes, C*, malha, apoio, núcleo e um hash da entrada. Elas
// vão no .json salvo (chaves opcionais "runs" e "studies") e no navegador; o texto .fvt
// de cada execução fica só na memória da sessão (pode ter vários MB).
import { FvdamCore } from '../Home.model';

export const CONSTANT_KEYS = [
  'E11',
  'E22',
  'E33',
  'G23',
  'G13',
  'G12',
  'v23',
  'v13',
  'v12'
] as const;
export type ConstantKey = (typeof CONSTANT_KEYS)[number];
export type Constants = Record<ConstantKey, number>;

export const CONSTANT_LABELS: Record<ConstantKey, string> = {
  E11: 'E₁',
  E22: 'E₂',
  E33: 'E₃',
  G23: 'G₂₃',
  G13: 'G₁₃',
  G12: 'G₁₂',
  v23: 'ν₂₃',
  v13: 'ν₁₃',
  v12: 'ν₁₂'
};

// como a malha foi feita: ajustada (parâmetro n), de regiões (divisões por região) ou
// um .fvt aberto direto (sem modelo, não dá para refinar)
export type RefinementKind = 'fitted' | 'regions' | 'file';

export interface RunMesh {
  refinement: RefinementKind;
  level: number | null; // n da ajustada ou divisões por região
  subvolumes: number;
  faces: number;
}

export interface FvdamRun {
  id: number;
  createdAt: string; // ISO
  origin: { kind: 'single' } | { kind: 'study'; studyId: number };
  core: FvdamCore;
  coreDetails: string;
  mesh: RunMesh;
  support: string; // tipo de apoio do modelo ('' para .fvt aberto)
  periodicity: { horizontal: boolean; vertical: boolean } | null;
  timeMs: number;
  constants: Constants;
  C: number[][];
  inputHash: string; // SHA-256 do .fvt (12 primeiros hex)
  materialsHash: string; // SHA-256 da seção de materiais do .fvt
  phaseAreas: number[]; // área de cada material do .fvt (frações da verificação)
  // só na memória: o .fvt resolvido (abre a célula e o passo a passo)
  fvtText?: string;
}

export interface StudySettings {
  refinement: Exclude<RefinementKind, 'file'>;
  start: number; // n ou divisões da primeira malha
  ratio: number; // 2: cada malha dobra o parâmetro
  criterion: number; // fração: 0.001 = 0,1%
  maxMeshes: number;
  maxSubvolumes: number;
  maxTimeS: number;
  stopWhenConverged: boolean;
}

// saída de fvdam.convergencia.analisar (pacote Python)
export interface ConvergenceAnalysis {
  constantes: ConstantKey[];
  criterio: number;
  razao: number;
  niveis: (number | null)[];
  n_subvolumes: number[];
  variacao: (Record<ConstantKey, number> | null)[];
  maior_variacao: ({ constante: ConstantKey; valor: number } | null)[];
  convergida: number | null;
  trio: number[] | null;
  ordem: Partial<Record<ConstantKey, number | null>>;
  ordem_faixa: [number, number] | null;
  ordem_relevantes: ConstantKey[];
  extrapolado: Record<ConstantKey, number> | null;
  dif_extrapolado: Record<ConstantKey, number>[] | null;
  simetria: Record<string, number>[];
}

export type StudyStatus = 'running' | 'converged' | 'not-converged' | 'cancelled' | 'failed';

export interface ConvergenceStudy {
  id: number;
  name: string;
  createdAt: string;
  settings: StudySettings;
  runIds: number[];
  status: StudyStatus;
  // por que parou, quando não convergiu (limite de malhas, de subvolumes, de tempo...)
  stopReason: string | null;
  analysis: ConvergenceAnalysis | null;
  totalMs: number;
}

// andamento do estudo em curso
export interface StudyProgress {
  studyId: number;
  index: number;
  level: number;
  phase: 'meshing' | 'solving';
  subvolumes?: number;
}

// O que o modelador oferece para um estudo: refinar a malha do modelo enviado.
export interface MeshRefiner {
  refinement: Exclude<RefinementKind, 'file'>;
  level: number; // parâmetro da malha atual
  support: string;
  periodicity: { horizontal: boolean; vertical: boolean };
  // gera a malha com o parâmetro dado e devolve o .fvt (o modelo não muda)
  mesh: (level: number) => Promise<{ fvt: string; subvolumes: number }>;
  // gera a malha com o parâmetro dado e devolve o .fvt; commit() passa o modelo para essa
  // malha e a marca como enviada à FVDAM (para abrir uma execução no sistema todo);
  // `refinement` pede o outro método (execução feita com a malha estruturada ou a ajustada)
  prepare: (
    level: number,
    refinement?: 'fitted' | 'regions'
  ) => Promise<{ fvt: string; commit: () => void }>;
}
