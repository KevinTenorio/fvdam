// No model ficam as definições de types e interfaces do componente
import { IState } from '/src/index.model';

export interface HomeProps {
  module: IState<string>;
}

export interface Model {
  nodes: Node[];
  materials: Material[];
  nodesInfo: NodesInfo;
  elements: Element[];
}

export interface Material {
  id: number;
  label: string;
  poisson: number;
  young: number;
  // fase ortotrópica (%MATERIAL.ORTHOTROPIC): E1 E2 E3 nu12 nu13 nu23 G12 G13 G23.
  // Só o núcleo Python a usa; young e poisson ficam NaN.
  orthotropic?: number[];
  C: math.Matrix;
  CIn: math.Matrix | math.MathCollection;
  COut: math.Matrix | math.MathCollection;
  area: number;
  color: string;
}

export interface Node {
  id: number;
  x: number;
  y: number;
}

export interface Results {
  E11: number;
  E22: number;
  E33: number;
  v23: number;
  v13: number;
  v12: number;
  G23: number;
  G13: number;
  G12: number;
  Ch: math.MathCollection;
  core?: FvdamCore;
  coreDetails?: string;
  // texto .fvt resolvido pelo núcleo Python (para o passo a passo)
  fvtText?: string;
  // execução do histórico que este resultado mostra
  runId?: number;
}

export type FvdamCore = 'typescript' | 'python';

// estado do runtime Python no navegador (baixado ao abrir o app)
export type PythonRuntimeStatus = 'loading' | 'ready' | 'error';

export interface NodesInfo {
  nodesX: number;
  nodesY: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface IElement {
  id: number;
  nodes: Node[];
  material: Material;
  area: number;
  maxX: number;
  minX: number;
  maxY: number;
  minY: number;
  width: number;
  height: number;
  JInv: math.Matrix;
  faces: Face[];
  DIn: math.MathCollection;
  DOut: math.MathCollection;
  BIn: math.MathCollection;
  BOut: math.MathCollection;
  phiIn: math.Matrix;
  thetaIn: math.Matrix;
  phiOut: number;
  thetaOut: math.Matrix;
  t0In: math.Matrix;
  t0Out: math.Matrix;
  nIn: math.MathCollection;
  nOut: math.MathCollection;
  KeIn: math.Matrix;
  KeOut: math.Matrix;
  BbIn: math.MathType;
  BbOut: math.MathType;
  Conc: math.MathCollection;
  W: math.MathCollection;
}

export interface Face {
  id: number;
  nodes: Node[];
  constraints: number[];
  strain: number[];
  force: number[];
  dof: number[];
}
