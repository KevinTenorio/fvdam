// No model ficam as definições de types e interfaces do componente
import { IState } from '/src/index.model';
import {
  Material,
  NodesInfo,
  IElement,
  Face,
  Results,
  Node,
  FvdamCore,
  PythonRuntimeStatus
} from '/src/app/Home/Home.model';
import { IImportedMaterial } from '/src/app/Home/MeshGenerator/MeshGenerator.model';
import { FvdamRun, MeshRefiner, StudyProgress, StudySettings } from '/src/app/Home/runs/runs.model';

// estudo de convergência e histórico de execuções (vêm do Home)
export interface ConvergenceControls {
  // null: a malha não pode ser refinada (.fvt aberto direto ou modelo mudado depois do envio)
  refiner: MeshRefiner | null;
  progress: StudyProgress | null;
  run: (settings: StudySettings) => Promise<void>;
  cancel: () => void;
  openRun: (run: FvdamRun) => Promise<void>;
  // baixa o .json com o modelo, as execuções e a execução mostrada
  downloadSession: () => void;
}

export interface IContentControllerProps {
  nodes: IState<Node[]>;
  materials: IState<Material[]>;
  nodesInfo: IState<NodesInfo>;
  elements: IState<IElement[]>;
  faces: IState<Face[]>;
  results: IState<Results | undefined>;
  handleExecuteFvdam: (core: FvdamCore) => void;
  elapsedTime: IState<number>;
  pythonStatus: PythonRuntimeStatus;
  inputStale: boolean;
  onUseAsMaterial: (material: IImportedMaterial) => void;
  onShowModel: () => void;
  convergence: ConvergenceControls;
}
export interface IContentViewProps {
  nodes: IState<Node[]>;
  materials: IState<Material[]>;
  nodesInfo: IState<NodesInfo>;
  elements: IState<IElement[]>;
  faces: IState<Face[]>;
  results: IState<Results | undefined>;
  handleExecuteFvdam: (core: FvdamCore) => void;
  elapsedTime: IState<number>;
  meshData: any;
  pythonStatus: PythonRuntimeStatus;
  inputStale: boolean;
  onUseAsMaterial: (material: IImportedMaterial) => void;
  onShowModel: () => void;
  convergence: ConvergenceControls;
}
