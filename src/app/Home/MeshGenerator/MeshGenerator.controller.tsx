// No controller fica a lógica do componente
// Importa o view e o context (se precisar) e é exportado para o index
import {
  IMeshGeneratorControllerProps,
  IMeshRegion,
  IStuffToShow,
  IMeshMaterial,
  IModelSnapshot,
  IAutosave
} from './MeshGenerator.model';
import MeshGeneratorView from './MeshGenerator.view';
import { useAppContext, readStoredRuns, RUNS_KEY, storableRun } from '../../App.context';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { gerarMalha, cancelarGeracaoMalha, GeracaoCancelada } from './meshGeneratorClient';
import { AppContext } from '../../App.model';
import { TemplateModel } from './templates';
import { buildInclusions, emptySetup, IInclusionSetup, isFull, radiusOf } from './inclusions';
import { gerarMalhaRegioes } from '../python/fvdamPython';
import { BorderDirections, borderFaces, DEFAULT_BORDER, normalizeSupport } from './supports';
import { typing } from './typing';
import { regionLocator } from './regionIndex';
import { validateOrthotropic } from './orthotropic';
import { buildFvtText } from './fvtWriter';
import { MeshRefiner } from '../runs/runs.model';
import generateUuid from '/src/commons/generateUuid';
import generateColor from '/src/commons/generateColor';

const AUTOSAVE_KEY = 'fvdam.autosave';
const HISTORY_LIMIT = 100;
// digitação em sequência mais rápida que isto vira um passo só de desfazer (ex.: digitar um número)
const COALESCE_MS = 600;

function readAutosave(): IAutosave | null {
  try {
    const raw = window.localStorage.getItem(AUTOSAVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed?.version === 1 && parsed.data ? parsed : null;
  } catch {
    return null;
  }
}

function MeshGeneratorController({
  page,
  importMaterial,
  handleFileRead,
  solve,
  onSolveStale,
  workspace,
  onRefiner,
  modelDataRef,
  onSessionOpen
}: IMeshGeneratorControllerProps) {
  const [unitCellWidth, setUnitCellWidth] = useState<number | null>(null);
  const [unitCellHeight, setUnitCellHeight] = useState<number | null>(null);
  const [materials, setMaterials] = useState<IMeshMaterial[]>([]);
  const [regions, setRegions] = useState<IMeshRegion[]>([]);
  const [nodes, setNodes] = useState<number[][]>([]);
  const [elements, setElements] = useState<number[][]>([]);
  const [faces, setFaces] = useState<number[][]>([]);
  const [stuffToShow, setStuffToShow] = useState<IStuffToShow>({
    elements: true,
    elementsIds: false,
    regionsLabels: false,
    nodesIds: false,
    facesIds: false,
    borderFacesIds: false,
    regionsMaterials: false,
    supports: false,
    inclusions: true
  });
  const [divisionsByRegion, setDivisionsByRegion] = useState<number>(2);
  // apoio: 'central' (automático, uma face), 'border' (bordas escolhidas) ou 'none' (manual)
  const [supportType, setSupportType] = useState<string>('central');
  const [borderDirections, setBorderDirections] = useState<BorderDirections>(DEFAULT_BORDER);
  // método da malha: 'structured' (regiões, gerador TypeScript) ou 'fitted' (retângulos e
  // círculos, pacote Python); n da malha ajustada (subvolumes em cada lado de cada ladrilho)
  const [meshMethod, setMeshMethod] = useState<'structured' | 'fitted'>('structured');
  const [fittedN, setFittedN] = useState<number>(8);
  const [elementsFaces, setElementsFaces] = useState<number[][]>([]);
  const [supportedFaces, setSupportedFaces] = useState<number[]>([]);
  const [periodicity, setPeriodicity] = useState<{ horizontal: boolean; vertical: boolean }>({
    horizontal: true,
    vertical: true
  });
  const [correctedFacesIds, setCorrectedFacesIds] = useState<number[]>([]);
  const {
    meshData,
    setMeshData,
    setError,
    setLoading,
    setCancelLoading,
    log,
    runs,
    setRuns,
    studies,
    setStudies
  }: AppContext = useAppContext();
  const [maxElemSize, setMaxElemSize] = useState<number>(1);
  const [minElemSize, setMinElemSize] = useState<number>(0);
  // muda a cada malha nova (gerada, aberta ou restaurada): parte da assinatura do que foi enviado à FVDAM
  const [meshVersion, setMeshVersion] = useState(0);
  // inclusões circulares (definição editável; as regiões geradas ficam em `regions`)
  const [inclusionSetup, setInclusionSetup] = useState<IInclusionSetup>(emptySetup);
  // malha ajustada ao contorno: material de cada subvolume (null = malha das regiões)
  const [elementMaterials, setElementMaterials] = useState<string[] | null>(null);

  // Assinatura das entradas que definem a malha. Se mudar depois de gerar a malha,
  // a malha fica desatualizada e não pode ser enviada à FVDAM sem regerar.
  const LOADED = '__loaded__';
  const [meshSignature, setMeshSignature] = useState<string | null>(null);
  const circlesSignature = (setup: IInclusionSetup) => [
    setup.matrixMaterialId,
    setup.inclusions.map((inc) => [
      inc.cx,
      inc.cy,
      inc.sizeMode,
      inc.size,
      inc.startAngle,
      inc.endAngle,
      inc.materialId
    ])
  ];
  const signatureOf = (
    regionsList: IMeshRegion[],
    method: 'structured' | 'fitted' = meshMethod,
    level = method === 'fitted' ? fittedN : divisionsByRegion,
    setup: IInclusionSetup = inclusionSetup
  ) =>
    JSON.stringify([
      unitCellWidth,
      unitCellHeight,
      regionsList.map((r) => [r.x, r.y, r.width, r.height, r.materialId]),
      method,
      level,
      // a malha estruturada não usa os círculos; a ajustada não usa os limites de tamanho
      method === 'fitted' ? circlesSignature(setup) : [maxElemSize, minElemSize],
      supportType,
      supportType === 'border' ? [borderDirections.x2, borderDirections.x3] : null,
      periodicity.horizontal,
      periodicity.vertical
    ]);
  const currentSignature = signatureOf(regions);
  // modelo aberto de arquivo: a malha dele vale para as entradas carregadas
  useEffect(() => {
    if (meshSignature === LOADED) setMeshSignature(currentSignature);
  });

  // .json gerado pelo próprio editor (Send to FVDAM, Save model): o estado já é esse
  const ownMeshData = useRef<any>(null);
  useEffect(() => {
    if (meshData && meshData === ownMeshData.current) return;
    resetHistory();
    setMeshVersion((v) => v + 1);
    if (meshData) {
      setPendingRestore(null);
      setMeshSignature(meshData.elements?.length > 0 ? LOADED : null);
      setNodes(meshData.nodes);
      setFaces(meshData.faces);
      setElements(meshData.elements);
      setSupportedFaces(meshData.supportedFaces);
      setElementsFaces(meshData.elementsFaces);
      setCorrectedFacesIds(meshData.correctedFacesIds);
      setRegions(meshData.regions);
      setElementMaterials(meshData.elementMaterials ?? null);
      setMaterials(meshData.materials);
      setUnitCellWidth(meshData.unitCellWidth);
      setUnitCellHeight(meshData.unitCellHeight);
      setDivisionsByRegion(meshData.divisionsByRegion);
      const support = normalizeSupport(meshData.supportType);
      if (meshData.supportType === 'edges')
        log(
          'info',
          'This model used the "Edges" support (four corner faces); it now uses Automatic (one face). Generate the mesh again to apply it.'
        );
      setSupportType(support);
      setBorderDirections(meshData.borderDirections ?? DEFAULT_BORDER);
      setPeriodicity(meshData.periodicity);
      // método da malha: .json antigos com malha ajustada (elementMaterials) são 'fitted'
      const fittedFile = meshData.meshMethod
        ? meshData.meshMethod === 'fitted'
        : !!meshData.elementMaterials;
      setMeshMethod(fittedFile ? 'fitted' : 'structured');
      setFittedN(meshData.fittedN ?? meshData.inclusions?.n ?? 8);
      // limites de tamanho da malha estruturada (.json antigos não têm: ajuste automático)
      if (typeof meshData.maxElemSize === 'number') setMaxElemSize(meshData.maxElemSize);
      if (typeof meshData.minElemSize === 'number') setMinElemSize(meshData.minElemSize);
      // definição das inclusões (opcional; .json antigos não têm)
      setInclusionSetup(meshData.inclusions ?? emptySetup());
      // histórico de execuções e estudos de convergência (opcionais)
      setRuns(Array.isArray(meshData.runs) ? meshData.runs : []);
      setStudies(Array.isArray(meshData.studies) ? meshData.studies : []);
      // arquivo de modelo + resultados: abre direto na análise, com a execução escolhida
      if (meshData.open && meshData.elements?.length > 0) {
        onSessionOpen?.(
          typeof meshData.open.runId === 'number' ? meshData.open.runId : null,
          Array.isArray(meshData.runs) ? meshData.runs : []
        );
        const text = buildFvtText({
          nodes: meshData.nodes,
          materials: meshData.materials,
          elements: meshData.elements,
          faces: meshData.faces,
          regions: meshData.regions ?? [],
          elementMaterials: meshData.elementMaterials ?? null,
          correctedFacesIds: meshData.correctedFacesIds,
          supportedFaces: meshData.supportedFaces
        });
        markSent.current = meshData.elements;
        handleFileRead(text, true);
        page.set('fvdam');
        workspace.set('analysis');
      }
    } else {
      setNodes([]);
      setFaces([]);
      setElements([]);
      setSupportedFaces([]);
      setElementsFaces([]);
      setCorrectedFacesIds([]);
      setRegions([]);
      setElementMaterials(null);
      setMaterials([]);
      setUnitCellWidth(null);
      setUnitCellHeight(null);
      setDivisionsByRegion(2);
      setSupportType('central');
      setBorderDirections(DEFAULT_BORDER);
      setMeshMethod('structured');
      setFittedN(8);
      setPeriodicity({ horizontal: true, vertical: true });
      setInclusionSetup(emptySetup());
      setMeshSignature(null);
      setRuns((prev) => (prev.length > 0 ? [] : prev));
      setStudies((prev) => (prev.length > 0 ? [] : prev));
      page.set('mesh');
    }
  }, [meshData]);

  useEffect(() => {
    if (unitCellWidth !== null && unitCellHeight !== null) {
      if (Math.max(unitCellWidth, unitCellHeight) / divisionsByRegion > maxElemSize) {
        const newMax = Math.max(unitCellWidth, unitCellHeight) / divisionsByRegion;
        setMaxElemSize(newMax);
        // ajuste automático, não edição do usuário: não deixa a malha desatualizada
        setMeshSignature((prev) => {
          if (prev === null || prev === LOADED) return prev;
          const parsed = JSON.parse(prev);
          if (parsed[3] !== 'structured' || parsed[5]?.[0] !== maxElemSize) return prev;
          parsed[5][0] = newMax;
          return JSON.stringify(parsed);
        });
      }
    }
  }, [unitCellHeight, unitCellWidth]);

  // Círculos → retângulos em escada (grade ou fatias): substitui as regiões e tira os
  // círculos, que viram parte das regiões (Ctrl+Z desfaz). É o caminho da malha estruturada
  // para células com círculos; a malha ajustada usa os círculos direto.
  function generateInclusions(
    method: 'grid' | 'slices' = inclusionSetup.method === 'slices' ? 'slices' : 'grid',
    n = inclusionSetup.n
  ) {
    if (unitCellWidth === null || unitCellHeight === null) return;
    const setup = { ...inclusionSetup, method, n };
    const result = buildInclusions(setup, unitCellWidth, unitCellHeight, periodicity);
    if (result.errors.length > 0) {
      setError(result.errors.join(' '));
      return;
    }
    setElementMaterials(null);
    setRegions(result.regions);
    setInclusionSetup({ ...setup, inclusions: [] });
    log(
      'info',
      `Circles: ${inclusionSetup.inclusions.length} → ${result.regions.length} rectangles (${method}, n = ${n}). Ctrl+Z undoes.`
    );
    result.report.forEach((item) => {
      const deviation = item.target > 0 ? item.achieved / item.target - 1 : 0;
      if (item.outside) {
        log(
          'warn',
          `${item.label}: part of it is outside the cell in a non-periodic direction and was cut off.`
        );
      } else if (Math.abs(deviation) > 0.05) {
        log(
          'warn',
          `${item.label}: area ${(100 * deviation).toFixed(
            1
          )}% off the target. Increase n to follow the circle more closely.`
        );
      }
    });
  }

  // apoio pedido aplicado a uma malha pronta: 'none' tira as faces presas; 'border' prende
  // as bordas escolhidas; 'central' mantém a face escolhida pelo gerador
  function withSupport<
    T extends { nodes: number[][]; faces: number[][]; supportedFaces: number[] }
  >(mesh: T, width: number, height: number): T {
    if (supportType === 'none') return { ...mesh, supportedFaces: [] };
    if (supportType === 'border')
      return {
        ...mesh,
        supportedFaces: borderFaces(mesh.nodes, mesh.faces, width, height, borderDirections)
      };
    return mesh;
  }

  // Geração da malha estruturada num Web Worker (meshAlgorithm.ts): a interface não trava e
  // dá para cancelar.
  const GENERATING = 'Generating mesh...';
  // Malha ajustada (método "Fitted"): retângulos e círculos, gerada pelo pacote Python
  // (fvdam.ajustada.celula_de_regioes) no mesmo worker do núcleo. O material vai com cada
  // subvolume; as regiões e os círculos continuam como a geometria do modelo.
  const GENERATING_FITTED = 'Generating the fitted mesh (Python)...';
  async function buildFitted(level: number) {
    if (unitCellWidth === null || unitCellHeight === null) throw new Error('Set the cell size.');
    const width = unitCellWidth;
    const height = unitCellHeight;
    const partial = inclusionSetup.inclusions.find((inc) => !isFull(inc));
    if (partial)
      throw new Error(
        `${
          partial.label || 'A circle'
        }: the fitted mesh takes full circles only (use Structured after converting it to rectangles).`
      );
    if (regions.length === 0 && !inclusionSetup.matrixMaterialId)
      throw new Error(
        'Choose the matrix material (Geometry) or add rectangles that cover the cell.'
      );
    const mesh = await gerarMalhaRegioes({
      largura: width,
      altura: height,
      n: level,
      idsMateriais: materials.map((m) => m.id),
      regioes: regions.map((r) => ({
        x: r.x,
        y: r.y,
        largura: r.width,
        altura: r.height,
        material: r.materialId
      })),
      circulos: inclusionSetup.inclusions.map((inc) => ({
        cx: inc.cx ?? 0,
        cy: inc.cy ?? 0,
        raio: radiusOf(inc, width, height),
        material: inc.materialId
      })),
      materialFundo: inclusionSetup.matrixMaterialId || null,
      periodica: [periodicity.horizontal, periodicity.vertical]
    });
    return withSupport(mesh, width, height);
  }

  async function generateFittedMesh(level = fittedN) {
    if (unitCellWidth === null || unitCellHeight === null) return;
    setLoading(GENERATING_FITTED);
    try {
      const mesh = await buildFitted(level);
      setMeshVersion((v) => v + 1);
      setElementMaterials(mesh.elementMaterials);
      setNodes(mesh.nodes);
      setFaces(mesh.faces);
      setElements(mesh.elements);
      setSupportedFaces(mesh.supportedFaces);
      setElementsFaces(mesh.elementsFaces);
      setCorrectedFacesIds(mesh.correctedFacesIds);
      setMeshSignature(signatureOf(regions, 'fitted', level));
      setStuffToShow({ ...stuffToShow, elements: true });
      const fractions = materials
        .filter((m) => (mesh.fracoes[m.id] ?? 0) > 0)
        .map((m) => `${m.label} ${(100 * mesh.fracoes[m.id]).toFixed(2)}%`)
        .join(', ');
      log(
        'ok',
        `Fitted mesh: ${mesh.n_subvolumes} subvolumes (${fractions}) in ${Math.round(
          mesh.tempo_ms
        )} ms.`
      );
      const outside = mesh.nodes.some(
        ([x, y]) =>
          x < -1e-9 * unitCellWidth ||
          y < -1e-9 * unitCellHeight ||
          x > unitCellWidth * (1 + 1e-9) ||
          y > unitCellHeight * (1 + 1e-9)
      );
      if (outside)
        log(
          'info',
          'Part of the fitted mesh is drawn past the cell edge (a circle crosses a periodic boundary); the cell is still periodic.'
        );
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(GENERATING_FITTED, false);
    }
  }

  async function generateMesh(divisions = divisionsByRegion) {
    if (unitCellWidth === null || unitCellHeight === null) return null;
    if (meshMethod === 'fitted') {
      await generateFittedMesh();
      return null;
    }
    if (inclusionSetup.inclusions.length > 0)
      log(
        'warn',
        'Structured mesh: the circles are not meshed. Convert them to rectangles (Geometry) or use the Fitted method.'
      );
    const input = {
      unitCellWidth,
      unitCellHeight,
      regions,
      divisionsByRegion: divisions,
      maxElemSize,
      minElemSize,
      supportType: supportType === 'border' ? 'none' : supportType,
      periodicity
    };
    setLoading(GENERATING);
    setCancelLoading(() => () => cancelarGeracaoMalha());
    try {
      const { mesh: raw, tempo_ms } = await gerarMalha(input);
      if (!raw) return null;
      const mesh = withSupport(raw, unitCellWidth, unitCellHeight);
      setMeshVersion((v) => v + 1);
      log(
        'ok',
        `Mesh generated: ${mesh.elements.length} subvolumes, ${mesh.nodes.length} nodes, ${
          mesh.supportedFaces.length
        } restrained faces (${
          tempo_ms < 1000 ? `${Math.round(tempo_ms)} ms` : `${(tempo_ms / 1000).toFixed(2)} s`
        }).`
      );
      setElementMaterials(null);
      setRegions(mesh.regions);
      // a geração divide as regiões nas linhas da malha: a assinatura vale para as regiões divididas
      setMeshSignature(signatureOf(mesh.regions, 'structured', divisions));
      setNodes(mesh.nodes);
      setFaces(mesh.faces);
      setElements(mesh.elements);
      setSupportedFaces(mesh.supportedFaces);
      setElementsFaces(mesh.elementsFaces);
      setCorrectedFacesIds(mesh.correctedFacesIds);
      setStuffToShow({ ...stuffToShow, elements: true });
    } catch (error) {
      if (!(error instanceof GeracaoCancelada)) {
        setError(error instanceof Error ? error.message : String(error));
      } else {
        log('warn', 'Mesh generation cancelled; the previous mesh was kept.');
      }
    } finally {
      setCancelLoading(undefined);
      setLoading(GENERATING, false);
    }
    return null;
  }

  // ---------- limpar a célula ----------
  // Apaga regiões, inclusões e malha (ajustada ou de regiões). Mantém o tamanho da célula,
  // os materiais, a periodicidade e o tipo de apoio, para montar outra célula com os mesmos
  // materiais (ex.: etapa seguinte da estratégia particionada). Vira um passo do desfazer.
  function clearCell() {
    setRegions([]);
    setInclusionSetup(emptySetup());
    setElementMaterials(null);
    setNodes([]);
    setFaces([]);
    setElements([]);
    setSupportedFaces([]);
    setElementsFaces([]);
    setCorrectedFacesIds([]);
    setMeshSignature(null);
    setMeshVersion((v) => v + 1);
    log(
      'info',
      'Cell cleared: regions, inclusions and mesh removed (materials kept). Ctrl+Z undoes.'
    );
  }

  // ---------- modelos de célula ----------
  function applyTemplate(model: TemplateModel, label: string) {
    setUnitCellWidth(model.unitCellWidth);
    setUnitCellHeight(model.unitCellHeight);
    setMaterials(model.materials);
    setRegions(model.regions);
    setElementMaterials(null);
    setSupportType(normalizeSupport(model.supportType));
    setBorderDirections(DEFAULT_BORDER);
    setPeriodicity(model.periodicity);
    setDivisionsByRegion(model.divisionsByRegion);
    setMeshMethod(model.meshMethod ?? 'structured');
    if (model.fittedN) setFittedN(model.fittedN);
    setMaxElemSize(Math.max(model.unitCellWidth, model.unitCellHeight) / model.divisionsByRegion);
    setMinElemSize(0);
    setNodes([]);
    setFaces([]);
    setElements([]);
    setSupportedFaces([]);
    setElementsFaces([]);
    setCorrectedFacesIds([]);
    setMeshSignature(null);
    setMeshVersion((v) => v + 1);
    setInclusionSetup(model.inclusions ?? emptySetup());
    page.set('mesh');
    log(
      'info',
      `New cell from template "${label}": ${model.regions.length} regions, ${model.materials.length} materials.`
    );
  }

  const meshStale =
    elements.length > 0 &&
    meshSignature !== null &&
    meshSignature !== LOADED &&
    meshSignature !== currentSignature;

  // Validação das entradas. Os bloqueios impedem gerar um .fvt inválido
  // (antes o app gerava material 0 ou quebrava ao enviar sem modelo).
  const validation = useMemo(() => {
    const materialErrors: Record<string, Record<string, string>> = {};
    const known = new Set(materials.map((m) => m.id));
    materials.forEach((material) => {
      if (material.orthotropic) {
        const errors = validateOrthotropic(material.orthotropic);
        if (Object.keys(errors).length > 0) materialErrors[material.id] = errors;
        return;
      }
      const errors: Record<string, string> = {};
      if (material.young === null || material.young === undefined || !(material.young > 0)) {
        errors.young = 'Young must be greater than 0.';
      }
      if (
        material.poisson === null ||
        material.poisson === undefined ||
        !(material.poisson > -1 && material.poisson < 0.5)
      ) {
        errors.poisson = 'Poisson must be between -1 and 0.5.';
      }
      if (errors.young || errors.poisson) materialErrors[material.id] = errors;
    });
    const regionErrors: Record<string, string> = {};
    regions.forEach((region) => {
      if (!materials.find((material) => material.id === region.materialId)) {
        regionErrors[region.id] = 'Choose a material.';
      }
    });
    // subvolumes fora de qualquer região (mesmo critério do generateFvtFile)
    let uncovered = 0;
    const regionAt = regionLocator(regions);
    // malha ajustada: o material vem de cada subvolume, não das regiões
    const fittedMissing = elementMaterials
      ? elementMaterials.filter((id) => !known.has(id)).length
      : 0;
    (elementMaterials ? [] : elements).forEach((element) => {
      if (!nodes[element[0]] || !nodes[element[2]]) return;
      const cx =
        (nodes[element[0]][0] +
          nodes[element[1]][0] +
          nodes[element[2]][0] +
          nodes[element[3]][0]) /
        4;
      const cy =
        (nodes[element[0]][1] +
          nodes[element[1]][1] +
          nodes[element[2]][1] +
          nodes[element[3]][1]) /
        4;
      if (!regionAt(cx, cy)) uncovered++;
    });
    const blockers: string[] = [];
    if (elements.length === 0) blockers.push('Generate the mesh first.');
    if (meshStale) blockers.push('The mesh is out of date: click Generate Mesh.');
    if (materials.length === 0) blockers.push('Add at least one material.');
    if (Object.keys(materialErrors).length > 0) blockers.push('Fix the material properties.');
    if (Object.keys(regionErrors).length > 0) blockers.push('Every region needs a material.');
    if (uncovered > 0) blockers.push(`${uncovered} subvolume(s) are not inside any region.`);
    if (fittedMissing > 0)
      blockers.push(
        `${fittedMissing} subvolume(s) of the fitted mesh use a deleted material: generate the mesh again.`
      );
    if (elements.length > 0 && supportedFaces.length === 0)
      blockers.push('No face is fixed: pick at least one face in the view (Supports).');
    return { materialErrors, regionErrors, blockers };
  }, [materials, regions, elements, nodes, supportedFaces, meshStale, elementMaterials]);

  // ---------- o que foi enviado à FVDAM ----------
  // assinatura de tudo o que entra no .fvt; se mudar depois do envio, a entrada da FVDAM fica desatualizada
  const inputSignature = JSON.stringify([
    currentSignature,
    meshVersion,
    materials.map((m) => [m.id, m.label, m.young, m.poisson, m.orthotropic ?? null]),
    supportedFaces
  ]);
  const [sentSignature, setSentSignature] = useState<string | null>(null);
  // malha trocada ao abrir uma execução: vale como enviada assim que o estado assentar
  // (espera o render em que a malha nova já está no estado: mesmo array de subvolumes)
  const markSent = useRef<number[][] | null>(null);
  useEffect(() => {
    if (
      markSent.current &&
      elements === markSent.current &&
      !meshStale &&
      meshSignature !== LOADED
    ) {
      markSent.current = null;
      setSentSignature(inputSignature);
    }
  });
  const solveStale = solve.loaded && sentSignature !== null && sentSignature !== inputSignature;
  useEffect(() => onSolveStale(solveStale), [solveStale]);

  // fase ortotrópica vinda de uma homogeneização (botão na tela de resultados):
  // entra no fim da lista de materiais, e o usuário volta ao modelador para usá-la
  useEffect(() => {
    const incoming = importMaterial.state;
    if (!incoming) return;
    importMaterial.set(null);
    setMaterials((current) => [
      ...current,
      {
        id: generateUuid(),
        label: incoming.label,
        color: generateColor(),
        young: null,
        poisson: null,
        orthotropic: { ...incoming.orthotropic },
        collapsed: false
      }
    ]);
    page.set('mesh');
    log('info', `Added "${incoming.label}" as an orthotropic material.`);
  }, [importMaterial.state]);
  // .fvt aberto direto: não veio deste editor
  useEffect(() => {
    if (!solve.loaded) setSentSignature(null);
  }, [solve.loaded]);

  // avisa no console quando a malha fica desatualizada (uma vez por mudança)
  useEffect(() => {
    if (meshStale) log('warn', 'The inputs changed after the last mesh: the mesh is out of date.');
  }, [meshStale]);

  // ---------- desfazer / refazer ----------
  const snapshot: IModelSnapshot = useMemo(
    () => ({
      unitCellWidth,
      unitCellHeight,
      materials,
      regions,
      nodes,
      faces,
      elements,
      supportedFaces,
      elementsFaces,
      correctedFacesIds,
      divisionsByRegion,
      supportType,
      borderDirections,
      meshMethod,
      fittedN,
      periodicity,
      maxElemSize,
      minElemSize,
      meshSignature,
      meshVersion,
      inclusionSetup,
      elementMaterials
    }),
    [
      unitCellWidth,
      unitCellHeight,
      materials,
      regions,
      nodes,
      faces,
      elements,
      supportedFaces,
      elementsFaces,
      correctedFacesIds,
      divisionsByRegion,
      supportType,
      borderDirections,
      meshMethod,
      fittedN,
      periodicity,
      maxElemSize,
      minElemSize,
      meshSignature,
      meshVersion,
      inclusionSetup,
      elementMaterials
    ]
  );
  const history = useRef({
    past: [] as IModelSnapshot[],
    future: [] as IModelSnapshot[],
    present: snapshot,
    lastChange: 0,
    resetUntil: 0,
    applyUntil: 0,
    lastWasTyping: false
  });
  const [canUndoRedo, setCanUndoRedo] = useState({ undo: false, redo: false });
  const refreshUndoRedo = () => {
    const h = history.current;
    const next = { undo: h.past.length > 0, redo: h.future.length > 0 };
    setCanUndoRedo((prev) => (prev.undo === next.undo && prev.redo === next.redo ? prev : next));
  };
  function resetHistory() {
    const h = history.current;
    h.past = [];
    h.future = [];
    // ajustes automáticos logo depois de abrir (assinatura, tamanho máximo) não viram passo
    h.resetUntil = Date.now() + 300;
    refreshUndoRedo();
  }
  const sameSnapshot = (a: IModelSnapshot, b: IModelSnapshot) =>
    (Object.keys(a) as (keyof IModelSnapshot)[]).every((key) => a[key] === b[key]);
  useEffect(() => {
    const h = history.current;
    if (sameSnapshot(h.present, snapshot)) return;
    const now = Date.now();
    if (now < h.resetUntil || now < h.applyUntil || h.present.meshSignature === LOADED) {
      h.present = snapshot;
      return;
    }
    // digitação seguida (a anterior também foi digitação, há pouco) vira um passo só
    const isTyping = now - typing.last < 50;
    const merge = isTyping && h.lastWasTyping && now - h.lastChange < COALESCE_MS;
    if (!merge) {
      h.past.push(h.present);
      if (h.past.length > HISTORY_LIMIT) h.past.shift();
    }
    h.lastWasTyping = isTyping;
    h.future = [];
    h.present = snapshot;
    h.lastChange = now;
    refreshUndoRedo();
  }, [snapshot]);

  function applySnapshot(s: IModelSnapshot) {
    setUnitCellWidth(s.unitCellWidth);
    setUnitCellHeight(s.unitCellHeight);
    setMaterials(s.materials);
    setRegions(s.regions);
    setNodes(s.nodes);
    setFaces(s.faces);
    setElements(s.elements);
    setSupportedFaces(s.supportedFaces);
    setElementsFaces(s.elementsFaces);
    setCorrectedFacesIds(s.correctedFacesIds);
    setDivisionsByRegion(s.divisionsByRegion);
    setSupportType(normalizeSupport(s.supportType));
    setBorderDirections(s.borderDirections ?? DEFAULT_BORDER);
    setMeshMethod(s.meshMethod ?? (s.elementMaterials ? 'fitted' : 'structured'));
    setFittedN(s.fittedN ?? s.inclusionSetup?.n ?? 8);
    setPeriodicity(s.periodicity);
    setMaxElemSize(s.maxElemSize);
    setMinElemSize(s.minElemSize);
    setMeshSignature(s.meshSignature);
    setMeshVersion(s.meshVersion);
    setInclusionSetup(s.inclusionSetup ?? emptySetup());
    setElementMaterials(s.elementMaterials ?? null);
  }
  const undo = useCallback(() => {
    const h = history.current;
    const previous = h.past.pop();
    if (!previous) return;
    h.future.push(h.present);
    h.present = previous;
    h.lastChange = 0;
    h.applyUntil = Date.now() + 100;
    applySnapshot(previous);
    refreshUndoRedo();
  }, []);
  const redo = useCallback(() => {
    const h = history.current;
    const next = h.future.pop();
    if (!next) return;
    h.past.push(h.present);
    h.present = next;
    h.lastChange = 0;
    h.applyUntil = Date.now() + 100;
    applySnapshot(next);
    refreshUndoRedo();
  }, []);

  // ---------- salvamento automático no navegador ----------
  const [pendingRestore, setPendingRestore] = useState<IAutosave | null>(readAutosave);
  const [autosaveNote, setAutosaveNote] = useState<string | null>(null);
  useEffect(() => {
    const hasModel =
      (unitCellWidth !== null && unitCellWidth > 0) || materials.length > 0 || regions.length > 0;
    if (!hasModel) return;
    const timer = window.setTimeout(() => {
      // meshVersion fica fora: vale só nesta sessão
      const data: Partial<IModelSnapshot> = { ...snapshot };
      delete data.meshVersion;
      const save = (payload: any, meshOmitted: boolean) =>
        window.localStorage.setItem(
          AUTOSAVE_KEY,
          JSON.stringify({ version: 1, savedAt: Date.now(), meshOmitted, data: payload })
        );
      try {
        save(data, false);
        setAutosaveNote(null);
      } catch {
        // malha grande demais para o localStorage (~5 MB): guarda só as entradas
        try {
          save(
            {
              ...data,
              nodes: [],
              faces: [],
              elements: [],
              supportedFaces: [],
              elementsFaces: [],
              correctedFacesIds: [],
              elementMaterials: null,
              meshSignature: null
            },
            true
          );
          setAutosaveNote(
            'Autosave keeps the inputs only (the mesh is too large for the browser).'
          );
        } catch {
          setAutosaveNote('Autosave is unavailable in this browser.');
        }
      }
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [snapshot]);

  function restoreAutosave() {
    if (!pendingRestore) return;
    const d = pendingRestore.data;
    resetHistory();
    applySnapshot({ ...d, meshVersion: meshVersion + 1 });
    const stored = readStoredRuns();
    if (stored) {
      setRuns(stored.runs);
      setStudies(stored.studies);
    }
    setPendingRestore(null);
    page.set('mesh');
    log(
      'info',
      `Restored the model autosaved at ${new Date(pendingRestore.savedAt).toLocaleString()}` +
        (pendingRestore.meshOmitted ? ' (inputs only: generate the mesh again).' : '.')
    );
  }
  function discardAutosave() {
    setPendingRestore(null);
    try {
      window.localStorage.removeItem(AUTOSAVE_KEY);
      window.localStorage.removeItem(RUNS_KEY);
    } catch {
      // nada a fazer
    }
  }

  function sendToFvdam() {
    if (validation.blockers.length > 0) {
      setError(validation.blockers.join(' '));
      return;
    }
    page.set('mesh');
    generateJsonFile(false);
    generateFvtFile(false);
    setSentSignature(inputSignature);
    log('info', `Sent to FVDAM: ${elements.length} subvolumes, ${materials.length} materials.`);
  }

  function generateFvtFile(isDownload = true) {
    const text = buildFvtText({
      nodes,
      materials,
      elements,
      faces,
      regions,
      elementMaterials,
      correctedFacesIds,
      supportedFaces
    });

    if (isDownload) {
      const blob = new Blob([text], { type: 'text/plain' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'model.fvt';
      a.click();
    } else {
      handleFileRead(text, true);
      page.set('fvdam');
      workspace.set('analysis');
    }
  }

  // estado do modelo como no .json salvo (também para o arquivo de modelo + resultados)
  function modelData() {
    return {
      nodes: nodes,
      faces: faces,
      elements: elements,
      supportedFaces: supportedFaces,
      elementsFaces: elementsFaces,
      correctedFacesIds: correctedFacesIds,
      regions: regions,
      materials: materials,
      unitCellWidth: unitCellWidth,
      unitCellHeight: unitCellHeight,
      divisionsByRegion: divisionsByRegion,
      supportType: supportType,
      ...(supportType === 'border' ? { borderDirections } : {}),
      periodicity: periodicity,
      // método da malha, n da ajustada e limites de tamanho da estruturada (para regerar a
      // mesma malha ao abrir uma execução); o núcleo Python e a regressão ignoram
      meshMethod,
      fittedN,
      maxElemSize,
      minElemSize,
      // só quando há inclusões definidas; o núcleo Python e os scripts de regressão ignoram
      ...(inclusionSetup.inclusions.length > 0 ? { inclusions: inclusionSetup } : {}),
      // malha ajustada: material de cada subvolume (o gerar_fvt do Python também lê)
      ...(elementMaterials ? { elementMaterials } : {}),
      // histórico de execuções e estudos de convergência (sem o .fvt de cada execução);
      // o núcleo Python e os scripts de regressão ignoram estas chaves
      ...(runs.length > 0 || studies.length > 0 ? { runs: runs.map(storableRun), studies } : {})
    };
  }
  if (modelDataRef) modelDataRef.current = modelData;

  function generateJsonFile(isDownload = true) {
    const data = modelData();
    ownMeshData.current = data;
    setMeshData(data);

    if (isDownload) {
      const jsonData = JSON.stringify(data, null, 2);

      const blob = new Blob([jsonData], { type: 'application/json' });
      const url = URL.createObjectURL(blob);

      const a = document.createElement('a');
      a.href = url;
      a.download = 'model.json';
      a.click();
    }
  }

  // ---------- refinamento para o estudo de convergência ----------
  // O estudo (na área de análise) pede malhas do modelo com o parâmetro de refinamento
  // dobrado: n da malha ajustada ou divisões por região. As malhas saem como .fvt sem
  // mudar o modelo; "apply" passa a usar um parâmetro no modelo e gera a malha.
  const refiner = useMemo<MeshRefiner | null>(() => {
    if (unitCellWidth === null || unitCellHeight === null || elements.length === 0 || meshStale)
      return null;
    const width = unitCellWidth;
    const height = unitCellHeight;
    const fittedModel = meshMethod === 'fitted';
    if (!fittedModel && regions.length === 0) return null;
    const baseRegions = regions;
    // malha do modelo com o parâmetro dado, sem mexer no estado; devolve o .fvt e os dados
    const build = async (level: number, fitted = fittedModel) => {
      if (fitted) {
        const m = await buildFitted(level);
        const data = {
          nodes: m.nodes,
          faces: m.faces,
          elements: m.elements,
          supportedFaces: m.supportedFaces,
          elementsFaces: m.elementsFaces,
          correctedFacesIds: m.correctedFacesIds,
          regions: baseRegions,
          elementMaterials: m.elementMaterials as string[] | null
        };
        return { fvt: buildFvtText({ ...data, materials }), subvolumes: m.elements.length, data };
      }
      const { mesh: raw } = await gerarMalha({
        unitCellWidth: width,
        unitCellHeight: height,
        regions: baseRegions,
        divisionsByRegion: level,
        maxElemSize,
        minElemSize,
        supportType: supportType === 'border' ? 'none' : supportType,
        periodicity
      });
      if (!raw) throw new Error('The mesh generator returned no mesh.');
      const mesh = withSupport(raw, width, height);
      const data = {
        nodes: mesh.nodes,
        faces: mesh.faces,
        elements: mesh.elements,
        supportedFaces: mesh.supportedFaces,
        elementsFaces: mesh.elementsFaces,
        correctedFacesIds: mesh.correctedFacesIds,
        regions: mesh.regions,
        elementMaterials: null as string[] | null
      };
      return {
        fvt: buildFvtText({ ...data, materials }),
        subvolumes: mesh.elements.length,
        data
      };
    };
    return {
      refinement: fittedModel ? 'fitted' : 'regions',
      level: fittedModel ? fittedN : divisionsByRegion,
      support: supportType,
      periodicity,
      mesh: async (level: number) => {
        const { fvt, subvolumes } = await build(level);
        return { fvt, subvolumes };
      },
      prepare: async (level: number, refinement?: 'fitted' | 'regions') => {
        const fitted = refinement ? refinement === 'fitted' : fittedModel;
        const built = await build(level, fitted);
        return {
          fvt: built.fvt,
          commit: () => {
            // undo pega a troca como um passo; a malha nova vale como enviada
            setMeshVersion((v) => v + 1);
            setNodes(built.data.nodes);
            setFaces(built.data.faces);
            setElements(built.data.elements);
            setSupportedFaces(built.data.supportedFaces);
            setElementsFaces(built.data.elementsFaces);
            setCorrectedFacesIds(built.data.correctedFacesIds);
            setRegions(built.data.regions);
            setElementMaterials(built.data.elementMaterials);
            setMeshMethod(fitted ? 'fitted' : 'structured');
            if (fitted) {
              setFittedN(level);
              setMeshSignature(signatureOf(built.data.regions, 'fitted', level));
            } else {
              setDivisionsByRegion(level);
              setMeshSignature(signatureOf(built.data.regions, 'structured', level));
            }
            markSent.current = built.data.elements;
          }
        };
      }
    };
  }, [
    unitCellWidth,
    unitCellHeight,
    elements,
    meshStale,
    elementMaterials,
    regions,
    inclusionSetup,
    divisionsByRegion,
    fittedN,
    meshMethod,
    maxElemSize,
    minElemSize,
    supportType,
    borderDirections,
    periodicity,
    materials
  ]);
  useEffect(() => onRefiner?.(refiner), [refiner]);

  return (
    <MeshGeneratorView
      unitCellWidth={{
        state: unitCellWidth,
        set: setUnitCellWidth
      }}
      unitCellHeight={{
        state: unitCellHeight,
        set: setUnitCellHeight
      }}
      materials={{
        state: materials,
        set: setMaterials
      }}
      regions={{
        state: regions,
        set: setRegions
      }}
      nodes={{
        state: nodes,
        set: setNodes
      }}
      elements={{
        state: elements,
        set: setElements
      }}
      faces={{
        state: faces,
        set: setFaces
      }}
      generateMesh={() => generateMesh()}
      stuffToShow={{
        state: stuffToShow,
        set: setStuffToShow
      }}
      divisionsByRegion={{
        state: divisionsByRegion,
        set: setDivisionsByRegion
      }}
      generateFvtFile={generateFvtFile}
      generateJsonFile={generateJsonFile}
      supportType={{
        state: supportType,
        set: setSupportType
      }}
      borderDirections={{ state: borderDirections, set: setBorderDirections }}
      meshMethod={{ state: meshMethod, set: setMeshMethod }}
      fittedN={{ state: fittedN, set: setFittedN }}
      elementsFaces={{
        state: elementsFaces,
        set: setElementsFaces
      }}
      supportedFaces={{
        state: supportedFaces,
        set: setSupportedFaces
      }}
      periodicity={{
        state: periodicity,
        set: setPeriodicity
      }}
      correctedFacesIds={{
        state: correctedFacesIds,
        set: setCorrectedFacesIds
      }}
      maxElemSize={{
        state: maxElemSize,
        set: setMaxElemSize
      }}
      minElemSize={{
        state: minElemSize,
        set: setMinElemSize
      }}
      page={page}
      inclusionSetup={{ state: inclusionSetup, set: setInclusionSetup }}
      generateInclusions={generateInclusions}
      elementMaterials={elementMaterials}
      meshStale={meshStale}
      validation={validation}
      sendToFvdam={sendToFvdam}
      applyTemplate={applyTemplate}
      clearCell={clearCell}
      history={{ ...canUndoRedo, undoAction: undo, redoAction: redo }}
      autosave={{
        pending: pendingRestore,
        note: autosaveNote,
        restore: restoreAutosave,
        discard: discardAutosave
      }}
      solve={{ ...solve, stale: solveStale, fromFile: solve.loaded && sentSignature === null }}
      workspace={workspace}
    />
  );
}

export default MeshGeneratorController;
