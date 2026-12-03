// No controller fica a lógica do componente
// Importa o view e o context (se precisar) e é exportado para o index
import { useAppContext } from '../App.context';
import { AppContext } from '../App.model';
import HomeView from './Home.view';
import { useEffect, useRef, useState } from 'react';
import {
  NodesInfo,
  Node,
  Material,
  IElement,
  Face,
  Results,
  FvdamCore,
  PythonRuntimeStatus
} from './Home.model';
import getNodes from './getNodes';
import getMaterials from './getMaterials';
import getElements from './getElements';
import getFaces from './getFaces';
import * as math from 'mathjs';
import {
  analisarConvergencia,
  executarFvdamPython,
  prepararFvdamPython
} from './python/fvdamPython';
import {
  CONSTANT_KEYS,
  Constants,
  ConvergenceStudy,
  FvdamRun,
  MeshRefiner,
  RunMesh,
  StudySettings,
  StudyProgress
} from './runs/runs.model';
import { fvtInfo } from './runs/fvtInfo';
import { downloadText } from './Content/exportResults';
import { IImportedMaterial } from './MeshGenerator/MeshGenerator.model';
import { executarFvdamTs, cancelarFvdamTs, ExecucaoCancelada } from './typescript/fvdamTs';

function HomeController() {
  const {
    setError,
    setLoading,
    setCancelLoading,
    fvdamFile,
    setMeshData,
    log,
    runs,
    setRuns,
    studies,
    setStudies
  }: AppContext = useAppContext();
  // refinamento da malha do modelo, oferecido pelo modelador (null: .fvt aberto direto,
  // malha desatualizada ou sem malha)
  const [refiner, setRefiner] = useState<MeshRefiner | null>(null);
  // o modelo mudou depois de enviado (o refinamento não corresponde mais à malha resolvida)
  const [inputStale, setInputStale] = useState(false);
  // andamento do estudo de convergência em curso
  const [studyProgress, setStudyProgress] = useState<StudyProgress | null>(null);
  const cancelStudyRef = useRef(false);
  // estado do modelo (como no .json), lido do modelador para o arquivo de modelo + resultados
  const modelDataRef = useRef<(() => any) | null>(null);
  // arquivo de modelo + resultados aberto: execução a mostrar quando a malha chegar
  const pendingSession = useRef<{ runId: number | null; runs: FvdamRun[] } | null>(null);
  const [nodes, setNodes] = useState<Node[]>([]);
  const [nodesInfo, setNodesInfo] = useState<NodesInfo>({
    nodesX: 0,
    nodesY: 0,
    minX: 0,
    maxX: 0,
    minY: 0,
    maxY: 0
  });
  const [materials, setMaterials] = useState<Material[]>([]);
  const [elements, setElements] = useState<IElement[]>([]);
  const [faces, setFaces] = useState<Face[]>([]);
  const [results, setResults] = useState<Results>();
  const [page, setPage] = useState<string>('mesh');
  const [elapsedTime, setElapsedTime] = useState<number>(0);
  // texto .fvt da célula carregada (entrada do núcleo Python)
  const [inputText, setInputText] = useState<string>();
  const [pythonStatus, setPythonStatus] = useState<PythonRuntimeStatus>('loading');
  // resultado de uma homogeneização levado ao modelador como fase ortotrópica
  const [importMaterial, setImportMaterial] = useState<IImportedMaterial | null>(null);

  // baixa o runtime Python em segundo plano assim que o app abre
  useEffect(() => {
    prepararFvdamPython()
      .then(() => setPythonStatus('ready'))
      .catch(() => setPythonStatus('error'));
  }, []);

  useEffect(() => {
    // if (!fvdamFile || page === 'mesh') {
    if (!fvdamFile) {
      setNodes([]);
      setNodesInfo({
        nodesX: 0,
        nodesY: 0,
        minX: 0,
        maxX: 0,
        minY: 0,
        maxY: 0
      });
      setMaterials([]);
      setElements([]);
      setFaces([]);
      setResults(undefined);
      setInputText(undefined);
      setMeshData(undefined);
    }
  }, [fvdamFile]);

  async function parseFile(fileStr: string) {
    const lines = fileStr.replaceAll('\r\n', '\n').replaceAll('\r', '\n').split('\n');
    const nodes: Node[] = [];
    const nodesInfo: NodesInfo = {
      nodesX: 0,
      nodesY: 0,
      minX: 0,
      maxX: 0,
      minY: 0,
      maxY: 0
    };
    const materials: Material[] = [];
    const elements: IElement[] = [];
    const faces: Face[] = [];

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      getNodes(nodes, nodesInfo, line, lines, i);
      getMaterials(materials, line, lines, i);
      getElements(elements, faces, nodes, materials, line, lines, i);
      getFaces(faces, line, lines, i);
    }
    if (materials.length === 0 || nodes.length === 0) {
      setError('Invalid file format.');
    }
    return { nodes, nodesInfo, materials, elements, faces };
  }

  const nextRunId = () => runsRef.current.reduce((m, r) => Math.max(m, r.id), 0) + 1;
  const runsRef = useRef(runs);
  runsRef.current = runs;
  const studiesRef = useRef(studies);
  studiesRef.current = studies;

  // malha da execução: a do modelo enviado (refinamento e parâmetro) ou um .fvt aberto
  function meshOf(subvolumes: number, faces: number, level?: number): RunMesh {
    const model = refiner && !inputStale;
    return {
      refinement: model ? refiner.refinement : 'file',
      level: model ? level ?? refiner.level : null,
      subvolumes,
      faces
    };
  }

  async function makeRun(
    fvt: string,
    data: {
      core: FvdamRun['core'];
      coreDetails: string;
      mesh: RunMesh;
      timeMs: number;
      constants: Constants;
      C: number[][];
      origin: FvdamRun['origin'];
    }
  ): Promise<FvdamRun> {
    const info = await fvtInfo(fvt);
    const model = refiner && !inputStale;
    return {
      id: nextRunId(),
      createdAt: new Date().toISOString(),
      support: model ? refiner.support : '',
      periodicity: model ? refiner.periodicity : null,
      ...data,
      ...info,
      fvtText: fvt
    };
  }

  function addRun(run: FvdamRun) {
    runsRef.current = [...runsRef.current, run];
    setRuns(runsRef.current);
  }

  const constantsOf = (props: Record<string, number>) =>
    Object.fromEntries(CONSTANT_KEYS.map((k) => [k, Number(props[k])])) as Constants;

  const pythonDetails = (res: Awaited<ReturnType<typeof executarFvdamPython>>) => {
    const v = res.versoes;
    const base = `fvdam ${v.fvdam} · Python ${v.python} · NumPy ${v.numpy} · SciPy ${v.scipy} · Pyodide ${res.pyodide}`;
    const s = res.solucao;
    if (!s) return base;
    // A52: resíduo ‖K·u − f‖/‖f‖ dos dois sistemas e aviso quando o núcleo precisou resolver de novo
    const residuo = Math.max(s.plano.residuo, s.antiplano.residuo).toExponential(1);
    const refeitos = (['plano', 'antiplano'] as const)
      .filter((k) => s[k].tentativas > 1)
      .map((k) => `${k === 'plano' ? 'in-plane' : 'out-of-plane'} system re-solved (${s[k].metodo})`);
    return [base, `residual ${residuo}`, ...refeitos].join(' · ');
  };

  // ---------- estudo de convergência de malha ----------
  // Gera as malhas pedindo ao modelador (parâmetro × razão a cada passo), resolve cada uma
  // com o núcleo Python, guarda cada malha como uma execução e analisa a sequência no
  // pacote Python (fvdam.convergencia). Para na primeira malha confirmada (se pedido) ou
  // num limite. Cancelar para depois da malha em curso.
  async function runConvergenceStudy(settings: StudySettings) {
    if (!refiner) {
      setError('This mesh cannot be refined: send a model from the modeler first.');
      return;
    }
    const meshRefiner = refiner;
    const studyId = studiesRef.current.reduce((m, st) => Math.max(m, st.id), 0) + 1;
    let study: ConvergenceStudy = {
      id: studyId,
      name: `Convergence ${studyId}`,
      createdAt: new Date().toISOString(),
      settings,
      runIds: [],
      status: 'running',
      stopReason: null,
      analysis: null,
      totalMs: 0
    };
    const save = (next: ConvergenceStudy) => {
      study = next;
      studiesRef.current = [...studiesRef.current.filter((st) => st.id !== next.id), next];
      setStudies(studiesRef.current);
    };
    save(study);
    cancelStudyRef.current = false;
    log('info', `${study.name}: started (${settings.refinement}, start ${settings.start}).`);
    const t0 = performance.now();
    const meshes: { nivel: number; n_subvolumes: number; propriedades: Constants }[] = [];
    let stopReason: string | null = null;
    try {
      for (let i = 0; i < settings.maxMeshes; i++) {
        if (cancelStudyRef.current) break;
        const level = Math.round(settings.start * Math.pow(settings.ratio, i));
        setStudyProgress({ studyId, index: i, level, phase: 'meshing' });
        const { fvt, subvolumes } = await meshRefiner.mesh(level);
        if (subvolumes > settings.maxSubvolumes) {
          stopReason = `the next mesh (${level}) has ${subvolumes.toLocaleString(
            'en-US'
          )} subvolumes, above the limit of ${settings.maxSubvolumes.toLocaleString('en-US')}`;
          break;
        }
        const previous = meshes[meshes.length - 1];
        if (previous && subvolumes <= previous.n_subvolumes) {
          stopReason = `refining to ${level} did not add subvolumes (check the minimum subvolume size)`;
          break;
        }
        if (cancelStudyRef.current) break;
        setStudyProgress({ studyId, index: i, level, phase: 'solving', subvolumes });
        const res = await executarFvdamPython(fvt, 'fvt');
        const run = await makeRun(fvt, {
          core: 'python',
          coreDetails: pythonDetails(res),
          mesh: {
            refinement: meshRefiner.refinement,
            level,
            subvolumes: res.n_subvolumes,
            faces: res.n_faces
          },
          timeMs: res.tempo_total_ms,
          constants: constantsOf(res.propriedades),
          C: res.C,
          origin: { kind: 'study', studyId }
        });
        addRun(run);
        meshes.push({ nivel: level, n_subvolumes: res.n_subvolumes, propriedades: run.constants });
        const analysis = await analisarConvergencia(meshes, settings.criterion, settings.ratio);
        save({
          ...study,
          runIds: [...study.runIds, run.id],
          analysis,
          totalMs: performance.now() - t0
        });
        log(
          'info',
          `${study.name}: ${level} → ${res.n_subvolumes.toLocaleString('en-US')} subvolumes in ${(
            res.tempo_total_ms / 1000
          ).toFixed(2)} s.`
        );
        if (settings.stopWhenConverged && analysis.convergida != null) break;
        if ((performance.now() - t0) / 1000 > settings.maxTimeS && i < settings.maxMeshes - 1) {
          stopReason = `the time limit of ${settings.maxTimeS} s was reached`;
          break;
        }
      }
      const a = study.analysis;
      const converged = a?.convergida != null;
      const status = cancelStudyRef.current
        ? 'cancelled'
        : converged
        ? 'converged'
        : 'not-converged';
      if (!converged && !stopReason && status === 'not-converged')
        stopReason = `${settings.maxMeshes} meshes were not enough for the criterion`;
      save({ ...study, status, stopReason, totalMs: performance.now() - t0 });
      if (status === 'converged' && a) {
        const k = a.convergida as number;
        log(
          'ok',
          `${study.name}: converged at ${a.niveis[k]} (${a.n_subvolumes[k].toLocaleString(
            'en-US'
          )} subvolumes).`
        );
      } else if (status === 'cancelled') log('warn', `${study.name}: cancelled.`);
      else log('warn', `${study.name}: not converged — ${stopReason}.`);
    } catch (error) {
      save({
        ...study,
        status: 'failed',
        stopReason: error instanceof Error ? error.message : String(error),
        totalMs: performance.now() - t0
      });
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setStudyProgress(null);
    }
  }

  // Abre uma execução no sistema todo: o modelo passa para a malha dela (o parâmetro de
  // refinamento é regerado e conferido pelo hash da entrada), a célula da análise e os
  // resultados também. Se o modelo mudou desde a execução (outro hash) ou não há modelo
  // (.fvt aberto direto), o modelo fica como está e só a análise muda.
  const OPENING = 'Opening the run...';
  async function openRun(run: FvdamRun) {
    let fvt = run.fvtText;
    setLoading(OPENING);
    try {
      if (run.mesh.refinement !== 'file' && run.mesh.level != null) {
        if (refiner) {
          const prepared = await refiner.prepare(run.mesh.level, run.mesh.refinement);
          const info = await fvtInfo(prepared.fvt);
          if (info.inputHash === run.inputHash) {
            prepared.commit();
            fvt = prepared.fvt;
            log('info', `Run #${run.id} opened: the model now uses its mesh.`);
          } else {
            log(
              'warn',
              `Run #${run.id}: the model changed since this run (different input), so the model was kept; only the analysis shows the run.`
            );
          }
        } else {
          log(
            'warn',
            `Run #${run.id}: the model's mesh cannot be regenerated now (the mesh is out of date); only the analysis shows the run.`
          );
        }
      }
      if (fvt) {
        const parsed = await parseFile(fvt);
        setNodes(parsed.nodes);
        setMaterials(parsed.materials);
        setNodesInfo(parsed.nodesInfo);
        setElements(parsed.elements);
        setFaces(parsed.faces);
        setInputText(fvt);
      }
      setResults({
        ...run.constants,
        Ch: math.matrix(run.C),
        core: run.core,
        coreDetails: run.coreDetails,
        fvtText: fvt,
        runId: run.id
      });
      setElapsedTime(run.timeMs);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(OPENING, false);
    }
  }

  // Arquivo de modelo + resultados: o .json do modelo (com execuções e estudos) e a
  // execução mostrada. Ao abrir, o app vai direto para a análise com ela.
  function downloadSession() {
    const getModel = modelDataRef.current;
    if (!getModel) {
      setError('There is no model to save.');
      return;
    }
    const runId = results?.runId ?? null;
    const data = { ...getModel(), open: { runId } };
    const name = (fvdamFile?.name ?? 'model')
      .replace(/\.(json|fvt)$/i, '')
      .replace(/ - results$/, '');
    downloadText(`${name} - results.json`, JSON.stringify(data, null, 2), 'application/json');
    log('info', `Saved the model and ${runs.length} run(s) to "${name} - results.json".`);
  }

  // depois que a malha de um arquivo de modelo + resultados chega à análise: mostra a
  // execução escolhida, se ela é desta malha (mesmo hash da entrada)
  async function showPendingRun(text: string) {
    const pending = pendingSession.current;
    pendingSession.current = null;
    if (!pending || pending.runId === null) return;
    const run = pending.runs.find((r) => r.id === pending.runId);
    if (!run) return;
    const info = await fvtInfo(text);
    if (info.inputHash !== run.inputHash) {
      log('warn', `Run #${run.id} is not the mesh saved in this file; open it from the Runs tab.`);
      return;
    }
    // a execução mostrada ganha o .fvt (célula e passo a passo)
    setRuns((prev) => prev.map((r) => (r.id === run.id ? { ...r, fvtText: text } : r)));
    setResults({
      ...run.constants,
      Ch: math.matrix(run.C),
      core: run.core,
      coreDetails: run.coreDetails,
      fvtText: text,
      runId: run.id
    });
    setElapsedTime(run.timeMs);
    log('info', `Opened with the results of run #${run.id}.`);
  }

  function handleEffectiveStiffness(Ch: math.MathCollection, core: FvdamCore = 'typescript') {
    const S = math.inv(Ch);
    // @ts-ignore
    const E11 = 1 / S.get([0, 0]);
    // @ts-ignore
    const E22 = 1 / S.get([1, 1]);
    // @ts-ignore
    const E33 = 1 / S.get([2, 2]);
    // @ts-ignore
    const v23 = -1 * S.get([2, 1]) * E22;
    // @ts-ignore
    const v13 = -1 * S.get([2, 0]) * E11;
    // @ts-ignore
    const v12 = -1 * S.get([1, 0]) * E11;
    // @ts-ignore
    const G23 = 1 / S.get([3, 3]);
    // @ts-ignore
    const G13 = 1 / S.get([4, 4]);
    // @ts-ignore
    const G12 = 1 / S.get([5, 5]);

    setResults({
      E11,
      E22,
      E33,
      v23,
      v13,
      v12,
      G23,
      G13,
      G12,
      Ch,
      core,
      coreDetails: 'mathjs (dense algebra)'
    });
    return { E11, E22, E33, v23, v13, v12, G23, G13, G12 };
  }

  const PYTHON_LOADING = 'Finishing the Python download (first time only)...';
  const EXECUTING = 'Executing FVDAM algorithm. This may take a while...';

  async function handleExecuteFvdamPython() {
    if (!inputText) {
      setError('No unit cell loaded.');
      setLoading(EXECUTING, false);
      return;
    }
    // a tela de carga mostra só a primeira mensagem da fila: enquanto o runtime
    // termina de baixar, troca "Executing..." pela mensagem de download
    let mostrandoDownload = false;
    try {
      const res = await executarFvdamPython(inputText, 'fvt', (etapa) => {
        if (etapa === 'carregando') {
          setPythonStatus('loading');
          if (!mostrandoDownload) {
            mostrandoDownload = true;
            setLoading(PYTHON_LOADING);
            setLoading(EXECUTING, false);
          }
        } else {
          setPythonStatus('ready');
          if (mostrandoDownload) {
            mostrandoDownload = false;
            setLoading(EXECUTING);
            setLoading(PYTHON_LOADING, false);
          }
        }
      });
      const run = await makeRun(inputText, {
        core: 'python',
        coreDetails: pythonDetails(res),
        mesh: meshOf(res.n_subvolumes, res.n_faces),
        timeMs: res.tempo_total_ms,
        constants: constantsOf(res.propriedades),
        C: res.C,
        origin: { kind: 'single' }
      });
      addRun(run);
      setResults({
        ...res.propriedades,
        Ch: math.matrix(res.C),
        core: 'python',
        fvtText: inputText,
        runId: run.id,
        coreDetails:
          pythonDetails(res) +
          (res.tempo_carga_ms > 0
            ? ` · runtime loaded in ${(res.tempo_carga_ms / 1000).toFixed(1)} s`
            : '')
      });
      setElapsedTime(res.tempo_total_ms);
      log('ok', `FVDAM (Python) finished in ${(res.tempo_total_ms / 1000).toFixed(2)} s.`);
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
      if (String(error).includes('Could not load Python')) setPythonStatus('error');
    } finally {
      setLoading(mostrandoDownload ? PYTHON_LOADING : EXECUTING, false);
    }
  }

  async function handleExecuteFvdam(core: FvdamCore = 'typescript') {
    setResults(undefined);
    if (core === 'python') {
      handleExecuteFvdamPython();
      return;
    }
    if (!inputText) {
      setError('No unit cell loaded.');
      setLoading(EXECUTING, false);
      return;
    }
    if (inputText.includes('%MATERIAL.ORTHOTROPIC')) {
      setError('The TypeScript core reads only isotropic phases. Use the Python core.');
      setLoading(EXECUTING, false);
      return;
    }
    // núcleo TypeScript num Web Worker: a interface continua respondendo e dá para cancelar
    setCancelLoading(() => () => cancelarFvdamTs());
    try {
      const res = await executarFvdamTs(inputText);
      const constants = handleEffectiveStiffness(math.matrix(res.C));
      setElapsedTime(res.tempo_ms);
      const run = await makeRun(inputText, {
        core: 'typescript',
        coreDetails: 'mathjs (dense algebra)',
        mesh: meshOf(elements.length, faces.length),
        timeMs: res.tempo_ms,
        constants: constantsOf(constants),
        C: res.C,
        origin: { kind: 'single' }
      });
      addRun(run);
      setResults((prev) => (prev ? { ...prev, runId: run.id } : prev));
      log('ok', `FVDAM (TypeScript) finished in ${(res.tempo_ms / 1000).toFixed(2)} s.`);
    } catch (error) {
      if (!(error instanceof ExecucaoCancelada)) {
        setError(error instanceof Error ? error.message : String(error));
      } else {
        log('warn', 'FVDAM run cancelled.');
      }
    } finally {
      setCancelLoading(undefined);
      setLoading(EXECUTING, false);
    }
  }

  function readJsonFile(file: any) {
    const reader = new FileReader();
    reader.onload = (e) => {
      const text = e.target?.result;
      const data = JSON.parse(text as string);
      setMeshData(data);
    };
    reader.readAsText(file);
  }

  async function handleFileRead(file: any, textMode = false) {
    setLoading('Reading file...');
    if (!textMode) {
      if (file.name.split('.').pop() === 'fvt') {
        const fr = new FileReader();
        fr.onload = (e) => {
          const text = e.target?.result;
          if (typeof text !== 'string') {
            setError('Error reading file');
            setLoading('Reading file...', false);
          } else {
            parseFile(text)
              .then((res) => {
                const { nodes, nodesInfo, materials, elements, faces } = res;
                setNodes(nodes);
                setMaterials(materials);
                setNodesInfo(nodesInfo);
                setElements(elements);
                setFaces(faces);
                setResults(undefined);
                setInputText(text);
                // outro arquivo: o histórico era do modelo anterior
                setRuns((prev) => (prev.length > 0 ? [] : prev));
                setStudies((prev) => (prev.length > 0 ? [] : prev));
                // .fvt aberto direto: vai para a FVDAM (antes a seção nunca aparecia)
                if (materials.length > 0 && nodes.length > 0) setPage('fvdam');
              })
              .catch((error) => setError(error))
              .finally(() => {
                setLoading('Reading file...', false);
              });
          }
        };
        fr.readAsText(file);
      } else if (file.name.split('.').pop() === 'json') {
        readJsonFile(file);
        setLoading('Reading file...', false);
      }
    } else {
      parseFile(file)
        .then((res) => {
          const { nodes, nodesInfo, materials, elements, faces } = res;
          setNodes(nodes);
          setMaterials(materials);
          setNodesInfo(nodesInfo);
          setElements(elements);
          setFaces(faces);
          setResults(undefined);
          setInputText(file);
          showPendingRun(file);
        })
        .catch((error) => setError(error))
        .finally(() => {
          setLoading('Reading file...', false);
        });
    }
  }

  return (
    <HomeView
      handleFileRead={handleFileRead}
      nodes={{ state: nodes, set: setNodes }}
      materials={{ state: materials, set: setMaterials }}
      nodesInfo={{ state: nodesInfo, set: setNodesInfo }}
      elements={{ state: elements, set: setElements }}
      faces={{ state: faces, set: setFaces }}
      results={{ state: results, set: setResults }}
      handleExecuteFvdam={handleExecuteFvdam}
      page={{ state: page, set: setPage }}
      parseFile={parseFile}
      elapsedTime={{ state: elapsedTime, set: setElapsedTime }}
      pythonStatus={pythonStatus}
      importMaterial={{ state: importMaterial, set: setImportMaterial }}
      onRefiner={setRefiner}
      modelDataRef={modelDataRef}
      onSessionOpen={(runId, sessionRuns) => {
        pendingSession.current = { runId, runs: sessionRuns };
      }}
      onInputStale={setInputStale}
      convergence={{
        refiner: inputStale ? null : refiner,
        progress: studyProgress,
        run: runConvergenceStudy,
        cancel: () => {
          cancelStudyRef.current = true;
        },
        openRun,
        downloadSession
      }}
    />
  );
}

export default HomeController;
