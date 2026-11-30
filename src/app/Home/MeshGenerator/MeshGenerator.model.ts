import { FvdamRun, MeshRefiner } from '../runs/runs.model';
import { MutableRefObject, ReactNode } from 'react';
// No model ficam as definições de types e interfaces do componente
import { IState } from '/src/index.model';
import { TemplateModel } from './templates';
import { IInclusionSetup } from './inclusions';
import { IOrthotropic } from './orthotropic';
import { BorderDirections } from './supports';

export interface IMeshGeneratorViewProps {
  unitCellWidth: IState<number | null>;
  unitCellHeight: IState<number | null>;
  materials: IState<IMeshMaterial[]>;
  regions: IState<IMeshRegion[]>;
  nodes: IState<number[][]>;
  faces: IState<number[][]>;
  elements: IState<number[][]>;
  generateMesh: () => Promise<null>;
  stuffToShow: IState<IStuffToShow>;
  divisionsByRegion: IState<number>;
  generateFvtFile: (isDownload?: boolean) => void;
  generateJsonFile: (isDownload?: boolean) => void;
  supportType: IState<string>;
  elementsFaces: IState<number[][]>;
  supportedFaces: IState<number[]>;
  periodicity: IState<{
    horizontal: boolean;
    vertical: boolean;
  }>;
  correctedFacesIds: IState<number[]>;
  maxElemSize: IState<number>;
  minElemSize: IState<number>;
  page: IState<string>;
  inclusionSetup: IState<IInclusionSetup>;
  // círculos → retângulos em escada (substitui as regiões; os círculos saem)
  generateInclusions: (method?: 'grid' | 'slices', n?: number | null) => void;
  borderDirections: IState<BorderDirections>;
  meshMethod: IState<'structured' | 'fitted'>;
  fittedN: IState<number>;
  // malha ajustada ao contorno: material de cada subvolume (null = malha das regiões)
  elementMaterials: string[] | null;
  meshStale: boolean;
  validation: IMeshValidation;
  sendToFvdam: () => void;
  applyTemplate: (model: TemplateModel, label: string) => void;
  // apaga regiões, inclusões e malha (mantém célula, materiais e contorno; Ctrl+Z desfaz)
  clearCell: () => void;
  history: { undo: boolean; redo: boolean; undoAction: () => void; redoAction: () => void };
  autosave: {
    pending: IAutosave | null;
    note: string | null;
    restore: () => void;
    discard: () => void;
  };
  // fromFile: a FVDAM tem um .fvt aberto direto, não a malha deste editor
  solve: ISolveStatus & { stale: boolean; fromFile: boolean };
  workspace: IWorkspace;
}

// estado da FVDAM visto pelo editor (vem do Home)
export interface ISolveStatus {
  // há uma malha carregada na seção da FVDAM
  loaded: boolean;
  hasResults: boolean;
  running: boolean;
}

// tudo o que o desfazer/refazer e o salvamento automático guardam
export interface IModelSnapshot {
  unitCellWidth: number | null;
  unitCellHeight: number | null;
  materials: IMeshMaterial[];
  regions: IMeshRegion[];
  nodes: number[][];
  faces: number[][];
  elements: number[][];
  supportedFaces: number[];
  elementsFaces: number[][];
  correctedFacesIds: number[];
  divisionsByRegion: number;
  supportType: string;
  // opcionais: estados salvos antes da A45 não têm
  borderDirections?: BorderDirections;
  meshMethod?: 'structured' | 'fitted';
  fittedN?: number;
  periodicity: { horizontal: boolean; vertical: boolean };
  maxElemSize: number;
  minElemSize: number;
  meshSignature: string | null;
  meshVersion: number;
  inclusionSetup: IInclusionSetup;
  // malha ajustada ao contorno: material de cada subvolume (null = malha das regiões)
  elementMaterials: string[] | null;
}

export interface IAutosave {
  version: 1;
  savedAt: number;
  meshOmitted: boolean;
  data: Omit<IModelSnapshot, 'meshVersion'>;
}

export interface IMeshValidation {
  // por material: erro por campo (young, poisson, E1..G23) e 'orthotropic' para o conjunto
  materialErrors: Record<string, Record<string, string>>;
  regionErrors: Record<string, string>;
  blockers: string[];
}

export interface IMeshGeneratorContext {
  unitCellWidth: number | null;
  unitCellHeight: number | null;
  materials: IMeshMaterial[];
  regions: IMeshRegion[];
  nodes: number[][];
  faces: number[][];
  elements: number[][];
  stuffToShow: IStuffToShow;
  divisionsByRegion: number;
  supportType: string;
  elementsFaces: number[][];
  supportedFaces: number[];
  periodicity: {
    horizontal: boolean;
    vertical: boolean;
  };
  correctedFacesIds: number[];
  setUnitCellWidth: (value: number | null) => void;
  setUnitCellHeight: (value: number | null) => void;
  setMaterials: (value: IMeshMaterial[]) => void;
  setRegions: (value: IMeshRegion[]) => void;
  setNodes: (value: number[][]) => void;
  setFaces: (value: number[][]) => void;
  setElements: (value: number[][]) => void;
  setStuffToShow: (value: IStuffToShow) => void;
  setDivisionsByRegion: (value: number) => void;
  setSupportType: (value: string) => void;
  setElementsFaces: (value: number[][]) => void;
  setSupportedFaces: (value: number[]) => void;
  setPeriodicity: (value: { horizontal: boolean; vertical: boolean }) => void;
  setCorrectedFacesIds: (value: number[]) => void;
}

export interface IMeshGeneratorControllerProps {
  page: IState<string>;
  // fase ortotrópica vinda de uma homogeneização, a acrescentar à lista de materiais
  importMaterial: IState<IImportedMaterial | null>;
  handleFileRead: (file: any, textMode?: boolean) => void;
  parseFile: (fileStr: string) => void;
  solve: ISolveStatus;
  onSolveStale: (stale: boolean) => void;
  workspace: IWorkspace;
  // refinamento da malha do modelo para o estudo de convergência (null: não dá para refinar)
  onRefiner?: (refiner: MeshRefiner | null) => void;
  // o Home lê o estado do modelo (como no .json) para o arquivo de modelo + resultados
  modelDataRef?: MutableRefObject<(() => any) | null>;
  // arquivo de modelo + resultados aberto: qual execução mostrar quando a malha chegar à análise
  onSessionOpen?: (runId: number | null, runs: FvdamRun[]) => void;
}

// área de trabalho do workbench: o modelo (barra lateral + viewport) ou a análise
// (célula, fases, solver e resultados), trocadas pela barra de etapas
export interface IWorkspace {
  mode: 'model' | 'analysis';
  set: (mode: 'model' | 'analysis') => void;
  analysis: ReactNode;
}

export interface IMeshMaterial {
  id: string;
  label: string;
  poisson: number | null;
  young: number | null;
  // presente só em fase ortotrópica (aí young e poisson não são usados)
  orthotropic?: IOrthotropic;
  color: string;
  collapsed: boolean;
}

export interface IImportedMaterial {
  label: string;
  orthotropic: IOrthotropic;
}

export interface IMeshRegion {
  id: string;
  label: string;
  materialId: string;
  width: number;
  height: number;
  x: number;
  y: number;
  collapsed: boolean;
  showMaterialsDropdown: boolean;
}

export interface IStuffToShow {
  elements: boolean;
  elementsIds: boolean;
  regionsLabels: boolean;
  nodesIds: boolean;
  facesIds: boolean;
  borderFacesIds: boolean;
  regionsMaterials: boolean;
  supports: boolean;
  // contornos das inclusões definidas no editor "Circles…" (opcional: estados antigos não têm)
  inclusions?: boolean;
}
