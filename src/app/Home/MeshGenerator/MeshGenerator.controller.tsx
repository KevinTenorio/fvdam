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
import { useAppContext } from '../../App.context';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { gerarMalha, cancelarGeracaoMalha, GeracaoCancelada } from './meshGeneratorClient';
import { AppContext } from '../../App.model';
import { TemplateModel } from './templates';
import { buildInclusions, emptySetup, IInclusionSetup, radiusOf } from './inclusions';
import { gerarMalhaAjustada } from '../python/fvdamPython';
import { typing } from './typing';
import { regionLocator } from './regionIndex';
import { orthotropicFvtLine, validateOrthotropic } from './orthotropic';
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
  workspace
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
    supports: true,
    inclusions: false
  });
  const [divisionsByRegion, setDivisionsByRegion] = useState<number>(2);
  const [supportType, setSupportType] = useState<string>('none');
  const [elementsFaces, setElementsFaces] = useState<number[][]>([]);
  const [supportedFaces, setSupportedFaces] = useState<number[]>([]);
  const [periodicity, setPeriodicity] = useState<{ horizontal: boolean; vertical: boolean }>({
    horizontal: true,
    vertical: true
  });
  const [correctedFacesIds, setCorrectedFacesIds] = useState<number[]>([]);
  const { meshData, setMeshData, setError, setLoading, setCancelLoading, log }: AppContext =
    useAppContext();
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
  const signatureOf = (regionsList: IMeshRegion[]) =>
    JSON.stringify([
      unitCellWidth,
      unitCellHeight,
      regionsList.map((r) => [r.x, r.y, r.width, r.height, r.materialId]),
      divisionsByRegion,
      maxElemSize,
      minElemSize,
      supportType,
      periodicity.horizontal,
      periodicity.vertical
    ]);
  // malha ajustada: vem das inclusões (não das regiões)
  const fittedSignature = (setup: IInclusionSetup) =>
    JSON.stringify(['fitted', unitCellWidth, unitCellHeight, setup]);
  // regiões desenhadas depois da malha ajustada: o modelo passa a ser o das regiões
  const currentSignature =
    elementMaterials && regions.length === 0
      ? fittedSignature(inclusionSetup)
      : signatureOf(regions);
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
      setSupportType(meshData.supportType);
      setPeriodicity(meshData.periodicity);
      // definição das inclusões (opcional; .json antigos não têm)
      setInclusionSetup(meshData.inclusions ?? emptySetup());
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
      setSupportType('none');
      setPeriodicity({ horizontal: true, vertical: true });
      setInclusionSetup(emptySetup());
      setMeshSignature(null);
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
          if (parsed[4] !== maxElemSize) return prev;
          parsed[4] = newMax;
          return JSON.stringify(parsed);
        });
      }
    }
  }, [unitCellHeight, unitCellWidth]);

  // Inclusões → regiões (substitui todas as regiões atuais; Ctrl+Z desfaz)
  function generateInclusions() {
    if (unitCellWidth === null || unitCellHeight === null) return;
    if (inclusionSetup.method === 'fitted') {
      generateFittedMesh();
      return;
    }
    // regiões novas: a malha volta a ser a das regiões (a ajustada, se houver, fica desatualizada)
    setElementMaterials(null);
    const result = buildInclusions(inclusionSetup, unitCellWidth, unitCellHeight, periodicity);
    if (result.errors.length > 0) {
      setError(result.errors.join(' '));
      return;
    }
    setRegions(result.regions);
    log(
      'info',
      `Inclusions: ${inclusionSetup.inclusions.length} → ${result.regions.length} regions (${inclusionSetup.method}, n = ${inclusionSetup.n}).`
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

  // Geração da malha num Web Worker (meshAlgorithm.ts): a interface não trava e dá para cancelar.
  // O algoritmo é o mesmo de antes; aqui só se aplica o resultado ao estado.
  const GENERATING = 'Generating mesh...';
  // Malha ajustada ao contorno (método "fitted" das inclusões): gerada pelo pacote Python
  // (fvdam.ajustada) no mesmo worker do núcleo. Substitui as regiões e a malha; o material
  // vai com cada subvolume.
  const GENERATING_FITTED = 'Generating the fitted mesh (Python)...';
  async function generateFittedMesh() {
    if (unitCellWidth === null || unitCellHeight === null) return;
    const setup = inclusionSetup;
    setLoading(GENERATING_FITTED);
    try {
      const mesh = await gerarMalhaAjustada({
        largura: unitCellWidth,
        altura: unitCellHeight,
        n: setup.n ?? 16,
        idsMateriais: materials.map((m) => m.id),
        materialFora: setup.matrixMaterialId,
        inclusoes: setup.inclusions.map((inc) => ({
          cx: inc.cx ?? 0,
          cy: inc.cy ?? 0,
          raio: radiusOf(inc, unitCellWidth, unitCellHeight),
          material: inc.materialId
        }))
      });
      setMeshVersion((v) => v + 1);
      setRegions([]);
      setElementMaterials(mesh.elementMaterials);
      setNodes(mesh.nodes);
      setFaces(mesh.faces);
      setElements(mesh.elements);
      setSupportedFaces(mesh.supportedFaces);
      setElementsFaces(mesh.elementsFaces);
      setCorrectedFacesIds(mesh.correctedFacesIds);
      setMeshSignature(fittedSignature(setup));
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
          'Part of the fitted mesh is drawn past the cell edge (an inclusion crosses a periodic boundary); the cell is still periodic.'
        );
    } catch (error) {
      setError(error instanceof Error ? error.message : String(error));
    } finally {
      setLoading(GENERATING_FITTED, false);
    }
  }

  async function generateMesh() {
    if (unitCellWidth === null || unitCellHeight === null) return null;
    if (elementMaterials) {
      // malha ajustada: regera a partir das inclusões, enquanto o modelo ainda for o das
      // inclusões (método ajustado, alguma inclusão e nenhuma região nova). Se o usuário
      // apagou as inclusões ou desenhou regiões depois, a malha volta a ser a das regiões.
      const fittedModel =
        inclusionSetup.method === 'fitted' &&
        inclusionSetup.inclusions.length > 0 &&
        regions.length === 0;
      if (fittedModel) {
        await generateFittedMesh();
        return null;
      }
      setElementMaterials(null);
      log(
        'info',
        'The model now uses regions: generating a region mesh (the fitted mesh is discarded).'
      );
    }
    const input = {
      unitCellWidth,
      unitCellHeight,
      regions,
      divisionsByRegion,
      maxElemSize,
      minElemSize,
      supportType,
      periodicity
    };
    setLoading(GENERATING);
    setCancelLoading(() => () => cancelarGeracaoMalha());
    try {
      const { mesh, tempo_ms } = await gerarMalha(input);
      if (!mesh) return null;
      setMeshVersion((v) => v + 1);
      log(
        'ok',
        `Mesh generated: ${mesh.elements.length} subvolumes, ${mesh.nodes.length} nodes, ${
          mesh.supportedFaces.length
        } restrained faces (${
          tempo_ms < 1000 ? `${Math.round(tempo_ms)} ms` : `${(tempo_ms / 1000).toFixed(2)} s`
        }).`
      );
      setRegions(mesh.regions);
      // a geração divide as regiões nas linhas da malha: a assinatura vale para as regiões divididas
      setMeshSignature(signatureOf(mesh.regions));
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
    setSupportType(model.supportType);
    setPeriodicity(model.periodicity);
    setDivisionsByRegion(model.divisionsByRegion);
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
      blockers.push('Choose a support (Central, Border or Edges).');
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
    setSupportType(s.supportType);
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
    const lines: string[] = [];

    // Write nodes
    lines.push('');
    lines.push('%NODE');
    lines.push(nodes.length.toString());
    lines.push('');
    lines.push('%NODE.COORD');
    lines.push(nodes.length.toString());
    for (let i = 1; i < nodes.length + 1; i++) {
      const node = nodes[i - 1];
      lines.push(i.toString() + '\t' + node[0].toString() + '\t' + node[1].toString() + '\t' + '0');
    }

    // Write materials
    lines.push('');
    lines.push('%MATERIAL');
    lines.push(materials.length.toString());
    lines.push('');
    lines.push('%MATERIAL.LABEL');
    lines.push(materials.length.toString());
    for (let i = 1; i < materials.length + 1; i++) {
      const material = materials[i - 1];
      lines.push(i.toString() + '\t' + "'" + material.label + "'");
    }
    // Sem fase ortotrópica, a saída é a de sempre. Com alguma, as isotrópicas vão para
    // %MATERIAL.ISOTROPIC e as ortotrópicas para %MATERIAL.ORTHOTROPIC, cada uma com o
    // número da sua posição na lista (o mesmo formato do gerar_fvt do núcleo Python).
    const isotropicIds: number[] = [];
    const orthotropicIds: number[] = [];
    materials.forEach((material, index) =>
      (material.orthotropic ? orthotropicIds : isotropicIds).push(index + 1)
    );
    if (isotropicIds.length > 0 || orthotropicIds.length === 0) {
      lines.push('');
      lines.push('%MATERIAL.ISOTROPIC');
      lines.push(isotropicIds.length.toString());
      for (const i of isotropicIds) {
        const material = materials[i - 1];
        lines.push(i.toString() + '\t' + String(material.young) + '\t' + String(material.poisson));
      }
    }
    if (orthotropicIds.length > 0) {
      lines.push('');
      lines.push('%MATERIAL.ORTHOTROPIC');
      lines.push(orthotropicIds.length.toString());
      for (const i of orthotropicIds) {
        const orthotropic = materials[i - 1].orthotropic;
        if (orthotropic) lines.push(orthotropicFvtLine(i, orthotropic));
      }
    }

    // Write elements
    const regionAt = regionLocator(regions);
    // material de cada região, pela posição na lista (antes um findIndex por subvolume)
    const materialIndex = new Map<string, number>();
    materials.forEach((material, index) => {
      if (!materialIndex.has(material.id)) materialIndex.set(material.id, index);
    });
    lines.push('');
    lines.push('%ELEMENT');
    lines.push(elements.length.toString());
    lines.push('');
    lines.push('%ELEMENT.C4');
    lines.push(elements.length.toString());
    for (let i = 1; i < elements.length + 1; i++) {
      const element = elements[i - 1];
      const elementCenter = [
        (nodes[element[0]][0] +
          nodes[element[1]][0] +
          nodes[element[2]][0] +
          nodes[element[3]][0]) /
          4,
        (nodes[element[0]][1] +
          nodes[element[1]][1] +
          nodes[element[2]][1] +
          nodes[element[3]][1]) /
          4
      ];
      // primeira região que contém o centro (mesmo critério do find de antes, com índice)
      // malha ajustada: material do próprio subvolume; senão, o da região que contém o centro
      const region = elementMaterials ? null : regionAt(elementCenter[0], elementCenter[1]);
      const materialId = elementMaterials ? elementMaterials[i - 1] : region?.materialId;
      const materialNumber =
        (materialId !== undefined ? materialIndex.get(materialId) ?? -1 : -1) + 1;
      lines.push(
        i.toString() +
          '\t' +
          materialNumber +
          '\t' +
          '0' +
          '\t' +
          '3' +
          '\t' +
          (element[0] + 1).toString() +
          '\t' +
          (element[1] + 1).toString() +
          '\t' +
          (element[2] + 1).toString() +
          '\t' +
          (element[3] + 1).toString()
      );
    }

    // Write faces
    // primeira face com os dois nós, em qualquer ordem (antes um findIndex por face de subvolume)
    const faceIndexByNodes = new Map<string, number>();
    faces.forEach((face, index) => {
      const direct = face[0] + ',' + face[1];
      const reverse = face[1] + ',' + face[0];
      if (!faceIndexByNodes.has(direct)) faceIndexByNodes.set(direct, index);
      if (!faceIndexByNodes.has(reverse)) faceIndexByNodes.set(reverse, index);
    });
    const faceOf = (a: number, b: number) => faceIndexByNodes.get(a + ',' + b) ?? -1;
    lines.push('');
    lines.push('%ELEMENT.C4.FACES');
    lines.push(elements.length.toString());
    for (let i = 1; i < elements.length + 1; i++) {
      const element = elements[i - 1];
      const correctedFace1 = correctedFacesIds[faceOf(element[0], element[1])] + 1;
      const correctedFace2 = correctedFacesIds[faceOf(element[1], element[2])] + 1;
      const correctedFace3 = correctedFacesIds[faceOf(element[2], element[3])] + 1;
      const correctedFace4 = correctedFacesIds[faceOf(element[3], element[0])] + 1;
      lines.push(
        i.toString() +
          '\t' +
          correctedFace1.toString() +
          '\t' +
          correctedFace2.toString() +
          '\t' +
          correctedFace3.toString() +
          '\t' +
          correctedFace4.toString()
      );
    }

    // Write faces supports
    lines.push('');
    lines.push('%LOAD.CASE.PRESCRIBED.DISPLACEMENT');
    lines.push(
      ([...new Set(supportedFaces.map((face) => correctedFacesIds[face]))].length * 2).toString()
    );
    lines.push('');
    lines.push('%LOAD.CASE.FACE.PRESCRIBED.DISPLACEMENT');
    lines.push(
      ([...new Set(supportedFaces.map((face) => correctedFacesIds[face]))].length * 2).toString()
    );
    const faceSupports: number[] = [];
    for (let i = 1; i < supportedFaces.length + 1; i++) {
      const face = supportedFaces[i - 1];
      const correctedFace = correctedFacesIds[face] + 1;
      if (faceSupports.includes(correctedFace)) continue;
      faceSupports.push(correctedFace);
      lines.push(
        (i * 2 - 1).toString() + '\t' + correctedFace.toString() + '\t' + '1' + '\t' + '0'
      );
      lines.push((i * 2).toString() + '\t' + correctedFace.toString() + '\t' + '2' + '\t' + '0');
    }
    lines.push('');
    lines.push('%END');

    const text = lines.join('\n');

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

  function generateJsonFile(isDownload = true) {
    const data = {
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
      periodicity: periodicity,
      // só quando há inclusões definidas; o núcleo Python e os scripts de regressão ignoram
      ...(inclusionSetup.inclusions.length > 0 ? { inclusions: inclusionSetup } : {}),
      // malha ajustada: material de cada subvolume (o gerar_fvt do Python também lê)
      ...(elementMaterials ? { elementMaterials } : {})
    };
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
      generateMesh={generateMesh}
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
