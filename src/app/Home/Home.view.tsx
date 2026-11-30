// No view fica o que é renderizado pelo componente
// Importa o styles (se tiver) e outros componentes filhos
// É exportado para o controller
import { useAppContext } from '../App.context';
import { AppContext } from '../App.model';
import { MutableRefObject, useEffect, useState } from 'react';
import { LENGTH_UNITS, STRESS_UNITS } from '/src/commons/units';
import { IState } from '/src/index.model';
import {
  Node,
  NodesInfo,
  Material,
  IElement,
  Face,
  Results,
  FvdamCore,
  PythonRuntimeStatus
} from './Home.model';
import './Home.style.css';
import MeshGenerator from './MeshGenerator';
import { IImportedMaterial } from './MeshGenerator/MeshGenerator.model';
import FvdamContent from './Content';
import { FvdamRun, MeshRefiner } from './runs/runs.model';
import { ConvergenceControls } from './Content/Content.model';

interface HomeViewProps {
  handleFileRead: (file: any) => void;
  nodes: IState<Node[]>;
  materials: IState<Material[]>;
  nodesInfo: IState<NodesInfo>;
  elements: IState<IElement[]>;
  faces: IState<Face[]>;
  results: IState<Results | undefined>;
  handleExecuteFvdam: (core: FvdamCore) => void;
  page: IState<string>;
  parseFile: (fileStr: string) => void;
  elapsedTime: IState<number>;
  pythonStatus: PythonRuntimeStatus;
  importMaterial: IState<IImportedMaterial | null>;
  onRefiner: (refiner: MeshRefiner | null) => void;
  onInputStale: (stale: boolean) => void;
  modelDataRef: MutableRefObject<(() => any) | null>;
  onSessionOpen: (runId: number | null, runs: FvdamRun[]) => void;
  convergence: ConvergenceControls;
}
function HomeView({
  handleFileRead,
  nodes,
  materials,
  nodesInfo,
  elements,
  faces,
  results,
  handleExecuteFvdam,
  page,
  parseFile,
  elapsedTime,
  pythonStatus,
  importMaterial,
  onRefiner,
  onInputStale,
  modelDataRef,
  onSessionOpen,
  convergence
}: HomeViewProps) {
  const {
    fvdamFile,
    setFvdamFile,
    unitIds,
    setUnitIds,
    setError,
    log,
    loadingMessages
  }: AppContext = useAppContext();
  const [dragging, setDragging] = useState(false);
  // o modelo mudou depois de enviado: a seção da FVDAM mostra a entrada antiga
  const [solveStale, setSolveStale] = useState(false);
  // área do workbench: modelo ou análise (célula, fases, solver e resultados)
  const [workspace, setWorkspace] = useState<'model' | 'analysis'>('model');
  // malha nova na FVDAM (enviada pelo modelador ou .fvt aberto) abre a análise;
  // voltar a editar o modelo (página 'mesh') fecha
  useEffect(() => {
    setWorkspace(page.state === 'fvdam' && nodes.state.length > 0 ? 'analysis' : 'model');
  }, [page.state, nodes.state]);
  const solve = {
    loaded: page.state === 'fvdam' && nodes.state.length > 0,
    hasResults: !!results.state,
    running: loadingMessages.some(
      (message) =>
        message.startsWith('Executing FVDAM') || message.startsWith('Finishing the Python')
    )
  };

  // escolher (ou soltar) um arquivo já abre o modelo; antes era escolher e depois clicar em Load
  function openFile(file: File | undefined) {
    if (!file) return;
    const extension = file.name.split('.').pop()?.toLowerCase();
    if (extension !== 'json' && extension !== 'fvt') {
      setError(`"${file.name}" is not a .json model or a .fvt mesh.`);
      return;
    }
    setFvdamFile(file);
    log('info', `Opened ${file.name}`);
    handleFileRead(file);
  }

  return (
    <div
      className="home"
      onDragOver={(event) => {
        if (event.dataTransfer.types.includes('Files')) {
          event.preventDefault();
          setDragging(true);
        }
      }}
      onDragLeave={(event) => {
        if (event.currentTarget === event.target) setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        openFile(event.dataTransfer.files?.[0]);
      }}
    >
      <header className="home-header">
        <div className="home-brand">
          <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
            <rect
              x="1"
              y="1"
              width="20"
              height="20"
              fill="none"
              stroke="#7fb2ff"
              strokeWidth="1.5"
            />
            <path d="M1 11H21M11 1V21M6 1V11M16 11V21" stroke="#7fb2ff" strokeWidth="1" />
          </svg>
          <span className="home-title">FVDAM</span>
          <span className="home-subtitle">Finite-volume homogenization</span>
        </div>
        <span className="home-sep" aria-hidden="true" />
        <label className="btn btn-dark home-open">
          <input
            type="file"
            accept=".json,.fvt"
            className="sr-only"
            onChange={(event) => {
              openFile(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
          Open model…
        </label>
        {fvdamFile?.name && (
          <span className="home-file mono" title={fvdamFile.name}>
            {fvdamFile.name}
          </span>
        )}
        <span style={{ flex: 1 }} />
        <div
          className="home-units"
          role="group"
          aria-label="Display units"
          title="Labels only. FVDAM is unit-free: C* comes out in the same stress unit as the material moduli, and lengths only label the geometry."
        >
          <span>Units</span>
          <label>
            <span className="sr-only">Length unit</span>
            <span aria-hidden="true">length</span>
            <select
              value={unitIds.length}
              onChange={(event) => setUnitIds({ ...unitIds, length: event.target.value })}
            >
              {LENGTH_UNITS.map((unit) => (
                <option key={unit.id} value={unit.id}>
                  {unit.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span className="sr-only">Stress unit</span>
            <span aria-hidden="true">stress</span>
            <select
              value={unitIds.stress}
              onChange={(event) => setUnitIds({ ...unitIds, stress: event.target.value })}
            >
              {STRESS_UNITS.map((unit) => (
                <option key={unit.id} value={unit.id}>
                  {unit.label}
                </option>
              ))}
            </select>
          </label>
        </div>
      </header>
      {dragging && (
        <div className="home-drop" aria-hidden="true">
          Drop a .json model or .fvt mesh to open it
        </div>
      )}
      <MeshGenerator
        page={page}
        importMaterial={importMaterial}
        handleFileRead={handleFileRead}
        parseFile={parseFile}
        solve={solve}
        onSolveStale={(stale) => {
          setSolveStale(stale);
          onInputStale(stale);
        }}
        onRefiner={onRefiner}
        modelDataRef={modelDataRef}
        onSessionOpen={onSessionOpen}
        workspace={{
          mode: solve.loaded ? workspace : 'model',
          set: setWorkspace,
          analysis: solve.loaded && (
            <FvdamContent
              materials={materials}
              nodes={nodes}
              elements={elements}
              faces={faces}
              nodesInfo={nodesInfo}
              results={results}
              elapsedTime={elapsedTime}
              handleExecuteFvdam={handleExecuteFvdam}
              pythonStatus={pythonStatus}
              inputStale={solveStale}
              convergence={convergence}
              onUseAsMaterial={(material) => {
                importMaterial.set(material);
                setWorkspace('model');
              }}
              onShowModel={() => setWorkspace('model')}
            />
          )
        }}
      />
    </div>
  );
}

export default HomeView;
