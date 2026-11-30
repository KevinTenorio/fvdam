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
}
