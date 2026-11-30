// No view fica o que é renderizado pelo componente
// Importa o styles (se tiver) e outros componentes filhos
// É exportado para o controller
import { IMeshGeneratorViewProps, IMeshRegion } from './MeshGenerator.model';
import './MeshGenerator.styles.css';
import Icon from '/src/components/atoms/Icon';
import generateUuid from '/src/commons/generateUuid';
import generateColor from '/src/commons/generateColor';
import NumberField from '/src/components/atoms/NumberField';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useAppContext } from '/src/app/App.context';
import { AppContext } from '/src/app/App.model';
import { unitSuffix } from '/src/commons/units';
import Viewport, { gridStep, Tool, ViewportHandle } from './Viewport';
import { ConsolePanel, Step, StepBar } from './Workbench';
import { CELL_TEMPLATES, paramError, TemplateParam } from './templates';
import { markTyping } from './typing';
import {
  IInclusion,
  isFull,
  meshEstimate,
  newInclusion,
  previewShapes,
  radiusOf
} from './inclusions';
import { CircleDialog, ConvertDialog, MaterialDialog, RegionDialog } from './EditDialogs';
import { restrainedGroups, SUPPORT_MODES } from './supports';
import { IMeshMaterial } from './MeshGenerator.model';

const SHORTCUTS: [string, string][] = [
  ['Ctrl+Z / Ctrl+Shift+Z (Ctrl+Y)', 'Undo / redo'],
  ['V · S · H', 'Select · Supports · Pan tool'],
  ['Space + drag, middle button', 'Pan'],
  ['Mouse wheel · + · −', 'Zoom'],
  ['F', 'Fit the cell to the view'],
  ['Arrow keys (Shift ×10)', 'Nudge the selected region'],
  ['Alt while dragging', 'Drag without snapping to edges'],
  ['Delete', 'Delete the selected region'],
  ['Ctrl+D', 'Duplicate the selected region'],
  ['Esc', 'Cancel the drag / clear the selection'],
  ['G', 'Generate the mesh'],
  ['Ctrl+S', 'Save the model (.json)'],
  ['?', 'Show this list']
];

const GENERATING = 'Generating mesh...';
const SUPPORT_SHORT: Record<string, string> = { central: 'auto', border: 'border', none: 'manual' };

// número curto para resumos (ex.: 4000, 0.15, 12.5)
function short(value: number | null | undefined, digits = 6) {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return Number(value.toPrecision(digits)).toString();
}

function Section({
  id,
  title,
  count,
  children,
  open,
  onToggle
}: {
  id: string;
  title: string;
  count?: number;
  children: React.ReactNode;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <section className="mg-section" id={`mg-section-${id}`}>
      <button type="button" className="mg-section-head" aria-expanded={open} onClick={onToggle}>
        <span className="mg-chevron" data-open={open}>
          <Icon icon="chevron" color="currentColor" size="14px" />
        </span>
        <span className="eyebrow">{title}</span>
        {count !== undefined && <span className="mg-count mono">{count}</span>}
      </button>
      {open && <div className="mg-section-body">{children}</div>}
    </section>
  );
}

function MeshGeneratorView({
  unitCellHeight,
  unitCellWidth,
  materials,
  regions,
  nodes,
  faces,
  elementsFaces,
  elements,
  generateMesh,
  stuffToShow,
  divisionsByRegion,
  generateFvtFile,
  generateJsonFile,
  supportType,
  borderDirections,
  meshMethod,
  fittedN,
  supportedFaces,
  periodicity,
  correctedFacesIds,
  maxElemSize,
  minElemSize,
  inclusionSetup,
  generateInclusions,
  elementMaterials,
  meshStale,
  validation,
  sendToFvdam,
  applyTemplate,
  clearCell,
  history,
  autosave,
  solve,
  workspace
}: IMeshGeneratorViewProps) {
  const { units, messages, clearMessages, loadingMessages, log }: AppContext = useAppContext();
  const len = unitSuffix(units.length);
  const stress = unitSuffix(units.stress);
  const hasCell = (unitCellWidth.state || 0) > 0 && (unitCellHeight.state || 0) > 0;
  const generating = loadingMessages.includes(GENERATING);
  // malha ajustada: retângulos e círculos pelo pacote Python
  const fitted = meshMethod.state === 'fitted';
  const circles = inclusionSetup.state.inclusions;
  const canGenerate =
    hasCell && (regions.state.length > 0 || (fitted && circles.length > 0)) && !generating;

  const hasMesh = elements.state.length > 0;
  const blockersText = validation.blockers.join('\n');

  // seleção só da interface: não altera o modelo salvo no .json
  // diálogo de edição aberto (material, retângulo ou círculo), com o rascunho; id null = novo
  type Editing =
    | { kind: 'material'; id: string | null; draft: IMeshMaterial }
    | { kind: 'region'; id: string | null; draft: IMeshRegion }
    | { kind: 'circle'; id: string | null; draft: IInclusion };
  const [editing, setEditing] = useState<Editing | null>(null);
  // escolhendo o centro do círculo no desenho (o diálogo some até o clique)
  const [pickingCenter, setPickingCenter] = useState(false);
  const [convert, setConvert] = useState<{ method: 'grid' | 'slices'; n: number | null } | null>(
    null
  );
  const [selectedRegionId, setSelectedRegionId] = useState<string | null>(null);
  const [regionQuery, setRegionQuery] = useState('');
  const [regionMaterialFilter, setRegionMaterialFilter] = useState('');
  const viewportApi = useRef<ViewportHandle>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const sendRef = useRef<HTMLButtonElement>(null);
  const [tool, setTool] = useState<Tool>('select');
  const [showShortcuts, setShowShortcuts] = useState(false);

  // seções da barra lateral: abertas por padrão; os modelos de célula só quando não há célula
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    template: !hasCell,
    cell: true,
    materials: true,
    geometry: true,
    mesh: true,
    supports: true
  });
  const toggleSection = (id: string) => setOpenSections((prev) => ({ ...prev, [id]: !prev[id] }));
  function focusSection(id: string) {
    // as etapas do modelo trazem de volta a área do modelo, se a análise estiver aberta
    workspace.set('model');
    setOpenSections((prev) => ({ ...prev, [id]: true }));
    window.setTimeout(() => {
      const section = document.getElementById(`mg-section-${id}`);
      const sidebar = sidebarRef.current;
      if (section && sidebar) {
        sidebar.scrollTo({ top: section.offsetTop - sidebar.offsetTop - 4, behavior: 'smooth' });
        section.querySelector<HTMLElement>('input, select, button:not(.mg-section-head)')?.focus({
          preventScroll: true
        });
      }
    }, 0);
  }

  const selectedRegion = regions.state.find((region) => region.id === selectedRegionId);
  const materialById = useMemo(() => {
    const map: Record<string, (typeof materials.state)[number]> = {};
    materials.state.forEach((material) => (map[material.id] = material));
    return map;
  }, [materials.state]);

  const filteredRegions = useMemo(() => {
    const query = regionQuery.trim().toLowerCase();
    return regions.state.filter(
      (region) =>
        (!query || region.label.toLowerCase().includes(query)) &&
        (!regionMaterialFilter || region.materialId === regionMaterialFilter)
    );
  }, [regions.state, regionQuery, regionMaterialFilter]);

  function updateRegion(id: string, changes: Partial<IMeshRegion>) {
    regions.set(regions.state.map((reg) => (reg.id === id ? { ...reg, ...changes } : reg)));
  }

  function addRegion() {
    if (!unitCellWidth.state || !unitCellHeight.state) return;
    const last = regions.state[regions.state.length - 1];
    const W = unitCellWidth.state;
    const H = unitCellHeight.state;
    // logo depois do último retângulo (ou a célula inteira, no primeiro)
    const draft: IMeshRegion = last
      ? {
          id: generateUuid(),
          label: 'Region ' + (regions.state.length + 1),
          collapsed: true,
          showMaterialsDropdown: false,
          x: last.x + last.width >= W ? 0 : last.x + last.width,
          y: last.x + last.width >= W ? Math.min(last.y + last.height, H) : last.y,
          width: last.x + last.width >= W ? W : Math.max(0, W - last.x - last.width),
          height: last.x + last.width >= W ? Math.max(0, H - last.y - last.height) : last.height,
          materialId: last.materialId
        }
      : {
          id: generateUuid(),
          label: 'Region 1',
          collapsed: true,
          showMaterialsDropdown: false,
          x: 0,
          y: 0,
          width: W,
          height: H,
          materialId: materials.state[0]?.id ?? ''
        };
    setEditing({ kind: 'region', id: null, draft });
  }

  function duplicateRegion(region: IMeshRegion) {
    if (!unitCellWidth.state || !unitCellHeight.state) return;
    const newRegions = [...regions.state];
    const last = newRegions[newRegions.length - 1];
    const id = generateUuid();
    newRegions.push({
      id,
      label: 'Region ' + (newRegions.length + 1),
      collapsed: true,
      showMaterialsDropdown: false,
      width: region.width || 0,
      height: region.height || 0,
      x: (last?.x + last?.width >= unitCellWidth.state ? 0 : last?.x + last?.width) || 0,
      y: (last?.x + last?.width >= unitCellWidth.state ? last?.y + last?.height : last?.y) || 0,
      materialId: region.materialId || ''
    });
    regions.set(newRegions);
    setSelectedRegionId(id);
  }

  function addMaterial() {
    setEditing({
      kind: 'material',
      id: null,
      draft: {
        id: generateUuid(),
        label: 'Material ' + (materials.state.length + 1),
        color: generateColor(),
        poisson: null,
        young: null,
        collapsed: true
      }
    });
  }

  function addCircle() {
    if (!hasCell) return;
    const s = inclusionSetup.state;
    // material sugerido: um que nenhum retângulo usa (a fibra); senão, o último
    const used = new Set([s.matrixMaterialId, ...regions.state.map((r) => r.materialId)]);
    const material =
      materials.state.find((m) => !used.has(m.id)) ?? materials.state[materials.state.length - 1];
    setEditing({
      kind: 'circle',
      id: null,
      draft: newInclusion(
        s.inclusions.length + 1,
        unitCellWidth.state as number,
        unitCellHeight.state as number,
        material?.id ?? ''
      )
    });
  }

  // aplica o rascunho do diálogo aberto (um passo de desfazer)
  function applyEditing() {
    if (!editing) return;
    if (editing.kind === 'material') {
      const d = editing.draft;
      materials.set(
        editing.id
          ? materials.state.map((m) => (m.id === editing.id ? d : m))
          : [...materials.state, d]
      );
    } else if (editing.kind === 'region') {
      const d = editing.draft;
      regions.set(
        editing.id ? regions.state.map((r) => (r.id === editing.id ? d : r)) : [...regions.state, d]
      );
      setSelectedRegionId(d.id);
    } else {
      const d = editing.draft;
      const s = inclusionSetup.state;
      inclusionSetup.set({
        ...s,
        // primeiro círculo: a matriz é o material do primeiro retângulo (ou outro material)
        matrixMaterialId:
          s.matrixMaterialId ||
          regions.state[0]?.materialId ||
          materials.state.find((m) => m.id !== d.materialId)?.id ||
          '',
        inclusions: editing.id
          ? s.inclusions.map((inc) => (inc.id === editing.id ? d : inc))
          : [...s.inclusions, d]
      });
    }
    setEditing(null);
  }

  function deleteEditing() {
    if (!editing?.id) return;
    if (editing.kind === 'material') {
      materials.set(materials.state.filter((m) => m.id !== editing.id));
    } else if (editing.kind === 'region') {
      regions.set(regions.state.filter((r) => r.id !== editing.id));
      setSelectedRegionId(null);
    } else {
      inclusionSetup.set({
        ...inclusionSetup.state,
        inclusions: inclusionSetup.state.inclusions.filter((inc) => inc.id !== editing.id)
      });
    }
    setEditing(null);
  }

  const materialOptions = materials.state.map((material) => (
    <option key={material.id} value={material.id}>
      {material.label}
    </option>
  ));

  // ---------- modelos de célula ----------
  const [templateId, setTemplateId] = useState(CELL_TEMPLATES[0].id);
  const [templateValues, setTemplateValues] = useState<
    Record<string, Record<string, number | null>>
  >(() =>
    Object.fromEntries(
      CELL_TEMPLATES.map((t) => [t.id, Object.fromEntries(t.params.map((p) => [p.key, p.default]))])
    )
  );
  const [templateWarning, setTemplateWarning] = useState<string | null>(null);
  const template = CELL_TEMPLATES.find((t) => t.id === templateId) ?? CELL_TEMPLATES[0];
  const values = templateValues[template.id];
  const templateErrors = Object.fromEntries(
    template.params.map((p) => [p.key, paramError(p, values[p.key])])
  );
  const templateBlocker =
    Object.values(templateErrors).find(Boolean) ||
    (Object.values(templateErrors).every((e) => !e)
      ? template.check?.(values as Record<string, number>)
      : undefined);
  const paramUnit = (param: TemplateParam) =>
    param.kind === 'length' ? len : param.kind === 'stress' ? stress : '';
  function createFromTemplate() {
    if (templateBlocker) return;
    const { model, warning } = template.build(values as Record<string, number>);
    applyTemplate(model, template.label);
    setSelectedRegionId(null);
    setEditing(null);
    setTemplateWarning(warning ?? null);
    if (warning) log('warn', warning);
    setOpenSections((prev) => ({ ...prev, template: false, cell: true, geometry: true }));
  }

  // ---------- etapas ----------
  const uncovered = validation.blockers.find((b) => b.includes('not inside any region'));
  const periodicText =
    [periodicity.state.horizontal && 'x₂', periodicity.state.vertical && 'x₃']
      .filter(Boolean)
      .join(', ') || 'none';
  const groups = restrainedGroups(supportedFaces.state, correctedFacesIds.state);
  const steps: Step[] = [
    {
      id: 'cell',
      label: 'Cell',
      state: !unitCellWidth.state && !unitCellHeight.state ? 'pending' : !hasCell ? 'error' : 'ok',
      detail: !hasCell
        ? 'set the cell size'
        : `${short(unitCellWidth.state, 4)} × ${short(unitCellHeight.state, 4)}${
            units.length ? ' ' + units.length : ''
          }${periodicText === 'x₂, x₃' ? '' : ` · periodic ${periodicText}`}`,
      onClick: () => focusSection('cell')
    },
    {
      id: 'materials',
      label: 'Materials',
      state:
        materials.state.length === 0
          ? 'pending'
          : Object.keys(validation.materialErrors).length > 0
          ? 'error'
          : 'ok',
      detail:
        materials.state.length === 0
          ? 'add materials'
          : Object.keys(validation.materialErrors).length > 0
          ? 'check E and ν'
          : `${materials.state.length} phases`,
      onClick: () => focusSection('materials')
    },
    {
      id: 'geometry',
      label: 'Geometry',
      state: !hasCell
        ? 'pending'
        : regions.state.length === 0 && circles.length === 0
        ? 'pending'
        : Object.keys(validation.regionErrors).length > 0
        ? 'error'
        : 'ok',
      detail:
        regions.state.length === 0 && circles.length === 0
          ? 'add rectangles or circles'
          : Object.keys(validation.regionErrors).length > 0
          ? `${Object.keys(validation.regionErrors).length} rectangles without material`
          : [
              regions.state.length > 0 && `${regions.state.length} rect.`,
              circles.length > 0 && `${circles.length} circle${circles.length === 1 ? '' : 's'}`
            ]
              .filter(Boolean)
              .join(' · '),
      onClick: () => focusSection('geometry')
    },
    {
      id: 'mesh',
      label: 'Mesh',
      state: generating
        ? 'running'
        : !hasMesh
        ? 'pending'
        : meshStale
        ? 'stale'
        : uncovered
        ? 'error'
        : 'ok',
      detail: generating
        ? 'generating…'
        : !hasMesh
        ? 'generate'
        : meshStale
        ? 'out of date'
        : uncovered
        ? 'subvolumes outside regions'
        : `${fitted ? 'fitted' : 'structured'} · ${elements.state.length}`,
      onClick: () => focusSection('mesh')
    },
    {
      id: 'supports',
      label: 'Supports',
      state: !hasMesh ? 'pending' : supportedFaces.state.length === 0 ? 'error' : 'ok',
      detail: !hasMesh
        ? SUPPORT_SHORT[supportType.state] ?? ''
        : supportedFaces.state.length === 0
        ? 'no face fixed'
        : `${SUPPORT_SHORT[supportType.state] ?? ''} · ${groups} face${groups === 1 ? '' : 's'}`,
      onClick: () => focusSection('supports')
    },
    {
      id: 'solve',
      label: 'Solve',
      state: solve.running ? 'running' : !solve.loaded ? 'pending' : solve.stale ? 'stale' : 'ok',
      detail: solve.running
        ? 'running…'
        : !solve.loaded
        ? 'send to FVDAM'
        : solve.fromFile
        ? 'opened .fvt (not this model)'
        : solve.stale
        ? 'model changed since sent'
        : 'mesh sent',
      current: workspace.mode === 'analysis' && !solve.hasResults,
      onClick: () => (solve.loaded ? workspace.set('analysis') : sendRef.current?.focus())
    },
    {
      id: 'results',
      label: 'Results',
      state: !solve.hasResults ? 'pending' : solve.stale ? 'stale' : 'ok',
      detail: !solve.hasResults ? 'run FVDAM' : solve.stale ? 'for the previous model' : 'C* ready',
      current: workspace.mode === 'analysis' && solve.hasResults,
      onClick: () => (solve.loaded ? workspace.set('analysis') : sendRef.current?.focus())
    }
  ];

  // ---------- atalhos de teclado ----------
  const latest = useRef<any>({});
  latest.current = {
    selectedRegion,
    hasCell,
    canGenerate,
    unitCellWidth: unitCellWidth.state,
    unitCellHeight: unitCellHeight.state,
    history,
    generateMesh,
    generateJsonFile,
    updateRegion,
    duplicateRegion,
    regions
  };
  useEffect(() => {
    const editable = (target: EventTarget | null) =>
      target instanceof HTMLElement &&
      (target.isContentEditable || ['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName));
    const onKey = (event: KeyboardEvent) => {
      const l = latest.current;
      const mod = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      if (editable(event.target)) return;
      if (mod && key === 'z') {
        event.preventDefault();
        if (event.shiftKey) l.history.redoAction();
        else l.history.undoAction();
        return;
      }
      if (mod && key === 'y') {
        event.preventDefault();
        l.history.redoAction();
        return;
      }
      if (mod && key === 's') {
        event.preventDefault();
        if (l.hasCell) l.generateJsonFile();
        return;
      }
      if (mod && key === 'd') {
        if (l.selectedRegion) {
          event.preventDefault();
          l.duplicateRegion(l.selectedRegion);
        }
        return;
      }
      if (mod || event.altKey) return;
      if (event.key === '?') {
        setShowShortcuts((v) => !v);
        return;
      }
      if (event.key === 'Escape') {
        setShowShortcuts(false);
        setPickingCenter(false);
        setSelectedRegionId(null);
        return;
      }
      if (!l.hasCell) return;
      if (key === 'v') setTool('select');
      else if (key === 's') setTool('supports');
      else if (key === 'h') setTool('pan');
      else if (key === 'f') viewportApi.current?.fit();
      else if (event.key === '+' || event.key === '=') viewportApi.current?.zoomBy(1.25);
      else if (event.key === '-' || event.key === '_') viewportApi.current?.zoomBy(1 / 1.25);
      else if (key === 'g') {
        if (l.canGenerate) l.generateMesh();
      } else if ((event.key === 'Delete' || event.key === 'Backspace') && l.selectedRegion) {
        event.preventDefault();
        l.regions.set(l.regions.state.filter((r: IMeshRegion) => r.id !== l.selectedRegion.id));
        setSelectedRegionId(null);
      } else if (event.key.startsWith('Arrow') && l.selectedRegion) {
        event.preventDefault();
        const r = l.selectedRegion as IMeshRegion;
        const delta = gridStep(l.unitCellWidth, l.unitCellHeight) * (event.shiftKey ? 100 : 10);
        const clampX = (x: number) =>
          Math.min(Math.max(0, x), Math.max(0, l.unitCellWidth - r.width));
        const clampY = (y: number) =>
          Math.min(Math.max(0, y), Math.max(0, l.unitCellHeight - r.height));
        const round = (v: number) => Number(v.toPrecision(12));
        // setas seguidas = um passo de desfazer, como digitar
        markTyping();
        if (event.key === 'ArrowLeft') l.updateRegion(r.id, { x: round(clampX(r.x - delta)) });
        if (event.key === 'ArrowRight') l.updateRegion(r.id, { x: round(clampX(r.x + delta)) });
        if (event.key === 'ArrowUp') l.updateRegion(r.id, { y: round(clampY(r.y + delta)) });
        if (event.key === 'ArrowDown') l.updateRegion(r.id, { y: round(clampY(r.y - delta)) });
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // modelo aberto ou criado: os modelos de célula saem da frente
  useEffect(() => {
    if (hasCell) setOpenSections((prev) => (prev.template ? { ...prev, template: false } : prev));
  }, [hasCell]);

  // região escolhida no desenho: abre a lista e mostra a linha dela
  useEffect(() => {
    if (!selectedRegionId) return;
    setOpenSections((prev) => (prev.geometry ? prev : { ...prev, geometry: true }));
    window.setTimeout(() => {
      document
        .getElementById(`region-row-${selectedRegionId}`)
        ?.scrollIntoView({ block: 'nearest' });
    }, 0);
  }, [selectedRegionId]);

  function toggleFace(faceIndex: number) {
    const list = [...supportedFaces.state];
    const at = list.indexOf(faceIndex);
    if (at >= 0) list.splice(at, 1);
    else list.push(faceIndex);
    supportedFaces.set(list);
  }

  const templateSection = (
    <Section
      id="template"
      title="Start from a template"
      open={openSections.template}
      onToggle={() => toggleSection('template')}
    >
      <div className="field">
        <label htmlFor="templateKind">Cell</label>
        <select
          id="templateKind"
          value={template.id}
          onChange={(event) => {
            setTemplateId(event.target.value);
            setTemplateWarning(null);
          }}
        >
          {CELL_TEMPLATES.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
        <div className="muted mg-hint">{template.description}</div>
      </div>
      <div className="mg-template-grid">
        {template.params.map((param, index) => {
          const groupStart = param.group && template.params[index - 1]?.group !== param.group;
          const id = `template-${template.id}-${param.key}`;
          return (
            <div
              key={param.key}
              className="field"
              data-wide={param.kind === 'choice' || undefined}
              data-group-start={groupStart || undefined}
            >
              <label htmlFor={id}>
                {param.label}
                {paramUnit(param)}
              </label>
              {param.kind === 'choice' ? (
                <select
                  id={id}
                  value={String(values[param.key])}
                  onChange={(event) =>
                    setTemplateValues({
                      ...templateValues,
                      [template.id]: { ...values, [param.key]: Number(event.target.value) }
                    })
                  }
                >
                  {param.options?.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              ) : (
                <NumberField
                  id={id}
                  value={values[param.key]}
                  step={param.kind === 'count' ? '1' : 'any'}
                  error={templateErrors[param.key]}
                  onChange={(value) =>
                    setTemplateValues({
                      ...templateValues,
                      [template.id]: { ...values, [param.key]: value }
                    })
                  }
                />
              )}
            </div>
          );
        })}
      </div>
      {templateBlocker && !Object.values(templateErrors).some(Boolean) && (
        <div role="alert" className="field-error">
          {templateBlocker}
        </div>
      )}
      {templateWarning && <div className="notice notice-warn">{templateWarning}</div>}
      <div className="mg-item-actions">
        {(hasCell || materials.state.length > 0) && (
          <span className="muted mg-hint" style={{ marginRight: 'auto' }}>
            Replaces the current model (Ctrl+Z undoes it).
          </span>
        )}
        <button
          type="button"
          className="btn btn-primary"
          disabled={!!templateBlocker}
          onClick={createFromTemplate}
        >
          Create cell
        </button>
      </div>
    </Section>
  );

  // círculos no desenho (o rascunho do círculo em edição no lugar do original)
  const circleDraft = editing?.kind === 'circle' ? editing : null;
  const shownSetup = useMemo(() => {
    if (!circleDraft) return inclusionSetup.state;
    const s = inclusionSetup.state;
    return {
      ...s,
      inclusions: circleDraft.id
        ? s.inclusions.map((inc) => (inc.id === circleDraft.id ? circleDraft.draft : inc))
        : [...s.inclusions, circleDraft.draft]
    };
  }, [inclusionSetup.state, circleDraft]);
  const inclusionOverlay = useMemo(
    () =>
      (stuffToShow.state.inclusions !== false || circleDraft) && hasCell
        ? previewShapes(
            shownSetup,
            unitCellWidth.state as number,
            unitCellHeight.state as number,
            periodicity.state
          ).map((shape) => ({
            ...shape,
            color: materialById[shape.materialId]?.color ?? '#9aa3b2',
            active: !!circleDraft && shape.inclusionId === circleDraft.draft.id
          }))
        : [],
    [
      stuffToShow.state.inclusions,
      hasCell,
      shownSetup,
      unitCellWidth.state,
      unitCellHeight.state,
      periodicity.state,
      materialById,
      circleDraft
    ]
  );

  // estimativa do tamanho da malha antes de gerar
  const estimate = useMemo(() => {
    if (!hasCell) return null;
    if (fitted) {
      // ladrilhos: a grade das bordas dos retângulos; cada círculo, ~2 ladrilhos
      const e = meshEstimate(
        regions.state.length > 0
          ? regions.state
          : [
              {
                id: 'cell',
                label: '',
                materialId: '',
                x: 0,
                y: 0,
                width: unitCellWidth.state as number,
                height: unitCellHeight.state as number,
                collapsed: true,
                showMaterialsDropdown: false
              }
            ]
      );
      // ladrilho de círculo: bloco central n² mais os anéis (~4n por camada, ~n camadas)
      return (e.subvolumes + 4 * circles.length) * fittedN.state * fittedN.state;
    }
    if (regions.state.length === 0) return null;
    return meshEstimate(regions.state).subvolumes * divisionsByRegion.state ** 2;
  }, [hasCell, fitted, regions.state, circles.length, fittedN.state, divisionsByRegion.state]);

  const meshStats = hasMesh
    ? `${elements.state.length} subvolumes · ${nodes.state.length} nodes · ${faces.state.length} faces · ${groups} restrained`
    : 'No mesh yet';

  return (
    <div className="mg-wrap">
      <StepBar steps={steps} />
      {autosave.pending && (
        <div role="status" className="mg-restore">
          <span>
            There is a model autosaved in this browser on{' '}
            <strong>{new Date(autosave.pending.savedAt).toLocaleString()}</strong>
            {autosave.pending.data.unitCellWidth
              ? ` (${short(autosave.pending.data.unitCellWidth, 4)} × ${short(
                  autosave.pending.data.unitCellHeight,
                  4
                )}, ${autosave.pending.data.regions.length} regions${
                  autosave.pending.meshOmitted ? ', without the mesh' : ''
                })`
              : ''}
            .
          </span>
          <button type="button" className="btn btn-primary" onClick={autosave.restore}>
            Restore
          </button>
          <button type="button" className="btn" onClick={autosave.discard}>
            Discard
          </button>
        </div>
      )}
      {workspace.mode === 'analysis' && workspace.analysis}
      <div className="mg" style={workspace.mode === 'analysis' ? { display: 'none' } : undefined}>
        <aside ref={sidebarRef} className="mg-sidebar" aria-label="Model inputs">
          {templateSection}
          <Section
            id="cell"
            title="1 · Cell"
            open={openSections.cell}
            onToggle={() => toggleSection('cell')}
          >
            <div className="field-row">
              <div className="field">
                <label htmlFor="unitCellWidth">Width{len}</label>
                <NumberField
                  id="unitCellWidth"
                  min={0}
                  value={unitCellWidth.state}
                  onChange={(value) => unitCellWidth.set(value)}
                  error={
                    unitCellWidth.state !== null && unitCellWidth.state <= 0
                      ? 'Must be greater than 0.'
                      : undefined
                  }
                />
              </div>
              <div className="field">
                <label htmlFor="unitCellHeight">Height{len}</label>
                <NumberField
                  id="unitCellHeight"
                  min={0}
                  value={unitCellHeight.state}
                  onChange={(value) => unitCellHeight.set(value)}
                  error={
                    unitCellHeight.state !== null && unitCellHeight.state <= 0
                      ? 'Must be greater than 0.'
                      : undefined
                  }
                />
              </div>
            </div>
            <fieldset className="mg-fieldset">
              <legend className="field-label">Periodic in</legend>
              <div className="mg-inline">
                <label className="check">
                  <input
                    type="checkbox"
                    id="horizontal"
                    checked={periodicity.state.horizontal}
                    onChange={() =>
                      periodicity.set({
                        ...periodicity.state,
                        horizontal: !periodicity.state.horizontal
                      })
                    }
                  />
                  x₂ (horizontal)
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    id="vertical"
                    checked={periodicity.state.vertical}
                    onChange={() =>
                      periodicity.set({
                        ...periodicity.state,
                        vertical: !periodicity.state.vertical
                      })
                    }
                  />
                  x₃ (vertical)
                </label>
              </div>
            </fieldset>
            {(!periodicity.state.horizontal || !periodicity.state.vertical) && (
              <div className="notice notice-warn">
                Not periodic in {!periodicity.state.vertical ? 'x₃' : 'x₂'}
                {!periodicity.state.vertical && !periodicity.state.horizontal ? ' and x₂' : ''}:
                those faces are free, so the cell behaves as a layer. The constants that involve
                that direction will not be material properties (they change with the mesh).
              </div>
            )}
          </Section>

          <Section
            id="materials"
            title="2 · Materials"
            count={materials.state.length}
            open={openSections.materials}
            onToggle={() => toggleSection('materials')}
          >
            <ul className="mg-region-list" aria-label="Materials">
              {materials.state.map((material) => {
                const errors = validation.materialErrors[material.id];
                return (
                  <li key={material.id}>
                    <button
                      type="button"
                      className="mg-region-row"
                      title={`Edit ${material.label}`}
                      onClick={() =>
                        setEditing({ kind: 'material', id: material.id, draft: { ...material } })
                      }
                    >
                      <span className="swatch" style={{ backgroundColor: material.color }} />
                      <span className="mg-item-label">{material.label}</span>
                      <span className="mg-item-meta mono">
                        {errors ? (
                          <span className="field-error">check values</span>
                        ) : material.orthotropic ? (
                          <>
                            ortho · <span className="sym">E</span>
                            <sub>2</sub> {short(material.orthotropic.E2)}
                          </>
                        ) : (
                          <>
                            <span className="sym">E</span> {short(material.young)} ·{' '}
                            <span className="sym">ν</span> {short(material.poisson)}
                          </>
                        )}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
            <button type="button" className="btn btn-block" onClick={addMaterial}>
              + Add material
            </button>
          </Section>

          <Section
            id="geometry"
            title="3 · Geometry"
            count={regions.state.length + circles.length}
            open={openSections.geometry}
            onToggle={() => toggleSection('geometry')}
          >
            <div className="mg-subhead">
              <span className="field-label">Rectangles</span>
              <span className="mg-count mono">{regions.state.length}</span>
            </div>
            {regions.state.length > 6 && (
              <div className="field-row">
                <input
                  type="text"
                  aria-label="Filter rectangles by name"
                  placeholder="Filter by name…"
                  value={regionQuery}
                  onChange={(event) => setRegionQuery(event.target.value)}
                />
                <select
                  aria-label="Filter rectangles by material"
                  value={regionMaterialFilter}
                  onChange={(event) => setRegionMaterialFilter(event.target.value)}
                >
                  <option value="">All materials</option>
                  {materialOptions}
                </select>
              </div>
            )}
            {regions.state.length > 0 && (
              <ul className="mg-region-list" aria-label="Rectangles">
                {filteredRegions.map((region) => {
                  const material = materialById[region.materialId];
                  const selected = region.id === selectedRegionId;
                  return (
                    <li key={region.id} id={`region-row-${region.id}`}>
                      <button
                        type="button"
                        className="mg-region-row"
                        aria-pressed={selected}
                        title={`${region.label}: click to select, double-click to edit`}
                        onClick={() => setSelectedRegionId(selected ? null : region.id)}
                        onDoubleClick={() =>
                          setEditing({ kind: 'region', id: region.id, draft: { ...region } })
                        }
                      >
                        <span
                          className="swatch"
                          style={{ backgroundColor: material?.color ?? 'transparent' }}
                        />
                        <span className="mg-item-label">{region.label}</span>
                        {validation.regionErrors[region.id] ? (
                          <span className="field-error">no material</span>
                        ) : (
                          <span className="mg-item-meta mono">
                            {short(region.width, 4)}×{short(region.height, 4)}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
                {filteredRegions.length === 0 && (
                  <li className="muted" style={{ padding: '6px 8px' }}>
                    No rectangle matches the filter.
                  </li>
                )}
              </ul>
            )}
            {selectedRegion && (
              <div
                className="mg-inline mg-selected"
                aria-label={`Selected: ${selectedRegion.label}`}
              >
                <span className="muted mg-hint" style={{ marginRight: 'auto' }}>
                  {selectedRegion.label}
                </span>
                <button
                  type="button"
                  className="btn"
                  onClick={() =>
                    setEditing({
                      kind: 'region',
                      id: selectedRegion.id,
                      draft: { ...selectedRegion }
                    })
                  }
                >
                  Edit…
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Duplicate ${selectedRegion.label}`}
                  title="Duplicate (Ctrl+D)"
                  onClick={() => duplicateRegion(selectedRegion)}
                >
                  <Icon icon="copy" color="currentColor" size="14px" />
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  aria-label={`Delete ${selectedRegion.label}`}
                  title="Delete (Del)"
                  onClick={() => {
                    regions.set(regions.state.filter((reg) => reg.id !== selectedRegion.id));
                    setSelectedRegionId(null);
                  }}
                >
                  <Icon icon="trash" color="currentColor" size="14px" />
                </button>
              </div>
            )}
            <button type="button" className="btn btn-block" onClick={addRegion} disabled={!hasCell}>
              + Rectangle
            </button>

            <div className="mg-subhead">
              <span className="field-label">Circles</span>
              <span className="mg-count mono">{circles.length}</span>
            </div>
            {circles.length > 0 && (
              <ul className="mg-region-list" aria-label="Circles">
                {circles.map((inclusion, index) => {
                  const material = materialById[inclusion.materialId];
                  const r = hasCell
                    ? radiusOf(
                        inclusion,
                        unitCellWidth.state as number,
                        unitCellHeight.state as number
                      )
                    : NaN;
                  return (
                    <li key={inclusion.id}>
                      <button
                        type="button"
                        className="mg-region-row"
                        title={`Edit ${inclusion.label}`}
                        onClick={() =>
                          setEditing({ kind: 'circle', id: inclusion.id, draft: { ...inclusion } })
                        }
                      >
                        <span
                          className="swatch swatch-round"
                          style={{ backgroundColor: material?.color ?? 'transparent' }}
                        />
                        <span className="mg-item-label">
                          {inclusion.label || `Circle ${index + 1}`}
                        </span>
                        <span className="mg-item-meta mono">
                          r {short(r, 4)}
                          {isFull(inclusion)
                            ? ''
                            : ` · ${inclusion.startAngle}°→${inclusion.endAngle}°`}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            <button
              type="button"
              className="btn btn-block"
              onClick={addCircle}
              disabled={!hasCell || materials.state.length === 0}
            >
              + Circle
            </button>
            {(circles.length > 0 || regions.state.length === 0) && (
              <div className="field">
                <label htmlFor="matrixMaterial">Matrix (where no rectangle covers the cell)</label>
                <select
                  id="matrixMaterial"
                  value={inclusionSetup.state.matrixMaterialId}
                  onChange={(event) =>
                    inclusionSetup.set({
                      ...inclusionSetup.state,
                      matrixMaterialId: event.target.value
                    })
                  }
                >
                  <option value="">None (rectangles cover the cell)</option>
                  {materialOptions}
                </select>
              </div>
            )}
            {circles.length > 0 && (
              <button
                type="button"
                className="btn btn-block"
                title="Replace the rectangles with a staircase of the circles (for the Structured mesh)"
                onClick={() =>
                  setConvert({
                    method: inclusionSetup.state.method === 'slices' ? 'slices' : 'grid',
                    n: inclusionSetup.state.n ?? 20
                  })
                }
              >
                Convert circles to rectangles…
              </button>
            )}
          </Section>

          <Section
            id="mesh"
            title="4 · Mesh"
            open={openSections.mesh}
            onToggle={() => toggleSection('mesh')}
          >
            <div className="field">
              <span className="field-label" id="mesh-method-label">
                Method
              </span>
              <div className="segmented" role="group" aria-labelledby="mesh-method-label">
                <button
                  type="button"
                  aria-pressed={!fitted}
                  title="Rectangles only, by the TypeScript generator (the original FVDAM mesh)."
                  onClick={() => meshMethod.set('structured')}
                >
                  Structured
                </button>
                <button
                  type="button"
                  aria-pressed={fitted}
                  title="Rectangles and circles, by the Python package: quadrilaterals that follow each circle."
                  onClick={() => meshMethod.set('fitted')}
                >
                  Fitted
                </button>
              </div>
              <div className="muted mg-hint">
                {fitted
                  ? 'Rectangle edges cut the cell into tiles; each circle sits in its own tile, meshed in an "O" that follows it. Every tile gets n subvolumes per side. A circle cannot cross a rectangle edge.'
                  : 'Each rectangle is divided n times along its sides (the edges of all rectangles cross the whole cell). Circles are not meshed: convert them to rectangles or use Fitted.'}
              </div>
            </div>
            <div className="field">
              <label htmlFor="meshN">
                {fitted ? 'n · subvolumes per tile side' : 'n · divisions per rectangle'}
              </label>
              <div className="mg-inline">
                <NumberField
                  id="meshN"
                  step="1"
                  min={1}
                  emptyValue={1}
                  value={fitted ? fittedN.state : divisionsByRegion.state}
                  onChange={(value) =>
                    fitted
                      ? fittedN.set(Math.max(1, value || 1))
                      : divisionsByRegion.set(value || 1)
                  }
                  style={{ width: 80 }}
                />
                <button
                  type="button"
                  className="btn"
                  title="Double n (the step of the convergence study)"
                  onClick={() =>
                    fitted
                      ? fittedN.set(fittedN.state * 2)
                      : divisionsByRegion.set(divisionsByRegion.state * 2)
                  }
                >
                  ×2
                </button>
                {estimate !== null && (
                  <span className="muted mono mg-hint" style={{ marginLeft: 'auto' }}>
                    ≈ {Math.round(estimate).toLocaleString('en-US')} subvolumes
                  </span>
                )}
              </div>
            </div>
            {!fitted && (
              <details className="mg-details">
                <summary className="muted">Size limits (saved with the model)</summary>
                <div className="field-row">
                  <div className="field">
                    <label htmlFor="maxElemSize">Max size{len}</label>
                    <NumberField
                      id="maxElemSize"
                      emptyValue={0}
                      value={maxElemSize.state}
                      onChange={(value) => maxElemSize.set(value ?? 0)}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="minElemSize">Min size{len}</label>
                    <NumberField
                      id="minElemSize"
                      emptyValue={0}
                      value={minElemSize.state}
                      onChange={(value) => minElemSize.set(value ?? 0)}
                    />
                  </div>
                </div>
                <div className="muted mg-hint">
                  Subvolumes larger than the max size are split further; the min size stops the
                  splitting.
                </div>
              </details>
            )}
            <button
              type="button"
              className={meshStale || !hasMesh ? 'btn btn-primary btn-block' : 'btn btn-block'}
              onClick={() => generateMesh()}
              disabled={!canGenerate}
              title="Generate the mesh (G)"
            >
              {hasMesh ? 'Regenerate mesh' : 'Generate mesh'}
            </button>
            <div className="muted mono" style={{ fontSize: 'var(--text-sm)' }}>
              {meshStale ? 'Out of date · ' : ''}
              {meshStats}
            </div>
            <button
              type="button"
              className="btn btn-block"
              onClick={() => {
                if (
                  window.confirm(
                    'Remove all rectangles, circles and the mesh? Materials, cell size and boundary settings are kept (Ctrl+Z undoes).'
                  )
                )
                  clearCell();
              }}
              disabled={
                regions.state.length === 0 && circles.length === 0 && elements.state.length === 0
              }
              title="Remove rectangles, circles and mesh; keep materials, cell size and boundary"
            >
              Clear geometry and mesh
            </button>
          </Section>

          <Section
            id="supports"
            title="5 · Supports"
            open={openSections.supports}
            onToggle={() => toggleSection('supports')}
          >
            <fieldset className="mg-fieldset">
              <legend className="sr-only">Support</legend>
              {SUPPORT_MODES.map((mode) => (
                <label key={mode.value} className="check mg-radio-block">
                  <input
                    type="radio"
                    id={`${mode.value}Support`}
                    name="support"
                    value={mode.value}
                    checked={supportType.state === mode.value}
                    onChange={() => {
                      supportType.set(mode.value);
                      if (mode.value !== 'central')
                        stuffToShow.set({ ...stuffToShow.state, supports: true });
                    }}
                  />
                  <span>
                    <strong>{mode.label}</strong>
                    <span className="muted mg-hint" style={{ display: 'block' }}>
                      {mode.hint}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
            {supportType.state === 'border' && (
              <div className="mg-inline" style={{ paddingLeft: 24 }}>
                <span className="muted mg-hint">Borders</span>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={borderDirections.state.x2}
                    onChange={() =>
                      borderDirections.set({
                        ...borderDirections.state,
                        x2: !borderDirections.state.x2
                      })
                    }
                  />
                  normal to x₂
                </label>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={borderDirections.state.x3}
                    onChange={() =>
                      borderDirections.set({
                        ...borderDirections.state,
                        x3: !borderDirections.state.x3
                      })
                    }
                  />
                  normal to x₃
                </label>
              </div>
            )}
            <div className="mg-support-info">
              <span className="muted">
                {hasMesh
                  ? `${groups} face${
                      groups === 1 ? '' : 's'
                    } fixed. The mode applies when the mesh is generated; then click faces in the view to add or remove supports.`
                  : 'The mode applies when the mesh is generated.'}
              </span>
              <button
                type="button"
                className="btn"
                disabled={!hasMesh}
                aria-pressed={tool === 'supports'}
                onClick={() => {
                  setTool(tool === 'supports' ? 'select' : 'supports');
                  stuffToShow.set({ ...stuffToShow.state, supports: true });
                }}
              >
                {tool === 'supports' ? 'Done picking faces' : 'Pick faces in the view (S)'}
              </button>
            </div>
            {hasMesh &&
              supportType.state !== 'border' &&
              groups > 1 &&
              periodicity.state.horizontal &&
              periodicity.state.vertical && (
                <div className="notice notice-warn">
                  {groups} faces are fixed. In a periodic cell one face removes the rigid-body
                  motion; each extra face restrains the solution, and C* is no longer the periodic
                  one.
                </div>
              )}
          </Section>
        </aside>

        <section className="mg-view" aria-label="Unit cell view">
          <Viewport
            ref={viewportApi}
            cellW={unitCellWidth.state}
            cellH={unitCellHeight.state}
            regions={regions.state}
            materialById={materialById}
            nodes={nodes.state}
            faces={faces.state}
            elements={elements.state}
            elementsFaces={elementsFaces.state}
            correctedFacesIds={correctedFacesIds.state}
            supportedFaces={supportedFaces.state}
            elementMaterials={meshStale ? null : elementMaterials}
            stuffToShow={stuffToShow}
            selectedRegionId={selectedRegionId}
            onSelectRegion={setSelectedRegionId}
            onCommitRegion={updateRegion}
            onToggleFace={toggleFace}
            tool={tool}
            setTool={setTool}
            meshStale={meshStale}
            onRegenerate={() => generateMesh()}
            units={units}
            overlay={inclusionOverlay}
            onPickPoint={
              pickingCenter && circleDraft
                ? (x, y) => {
                    setEditing({ ...circleDraft, draft: { ...circleDraft.draft, cx: x, cy: y } });
                    setPickingCenter(false);
                  }
                : null
            }
            pickHint={
              pickingCenter && circleDraft
                ? `Click to place the center of ${circleDraft.draft.label}. Esc cancels.`
                : undefined
            }
            empty={
              <>
                <strong>No unit cell yet</strong>
                <span>
                  Start from a template, open a .json model or .fvt mesh, or set the cell width and
                  height.
                </span>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => focusSection('template')}
                >
                  Start from a template…
                </button>
              </>
            }
          />

          <div className="mg-actionbar">
            <div className="mg-inline">
              <button
                type="button"
                className="icon-btn icon-btn-dark"
                aria-label="Undo"
                title="Undo (Ctrl+Z)"
                disabled={!history.undo}
                onClick={history.undoAction}
              >
                <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M6 3L2 7l4 4" stroke="currentColor" strokeWidth="1.6" fill="none" />
                  <path
                    d="M2.5 7H10a4 4 0 0 1 0 8H7"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    fill="none"
                  />
                </svg>
              </button>
              <button
                type="button"
                className="icon-btn icon-btn-dark"
                aria-label="Redo"
                title="Redo (Ctrl+Shift+Z)"
                disabled={!history.redo}
                onClick={history.redoAction}
              >
                <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M10 3l4 4-4 4" stroke="currentColor" strokeWidth="1.6" fill="none" />
                  <path
                    d="M13.5 7H6a4 4 0 0 0 0 8h3"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    fill="none"
                  />
                </svg>
              </button>
              <button
                type="button"
                className="icon-btn icon-btn-dark"
                aria-label="Keyboard shortcuts"
                title="Keyboard shortcuts (?)"
                onClick={() => setShowShortcuts(true)}
              >
                <span aria-hidden="true" style={{ fontWeight: 700 }}>
                  ?
                </span>
              </button>
              {autosave.note && <span className="mg-toolbar-label">{autosave.note}</span>}
            </div>
            <span style={{ flex: 1 }} />
            {validation.blockers.length > 0 && (unitCellWidth.state || hasMesh) && (
              <span role="status" className="mg-blocker">
                {validation.blockers[0]}
              </span>
            )}
            <button
              type="button"
              className="btn btn-dark"
              disabled={!unitCellWidth.state || !unitCellHeight.state}
              title="Save the whole model (.json) to open it again later (Ctrl+S)"
              onClick={() => generateJsonFile()}
            >
              Save model (.json)
            </button>
            <button
              type="button"
              className="btn btn-dark"
              disabled={validation.blockers.length > 0}
              title={blockersText || 'Download the mesh as a .fvt file (FVDAM input)'}
              onClick={() => generateFvtFile()}
            >
              Export .fvt
            </button>
            <button
              ref={sendRef}
              type="button"
              className="btn btn-primary"
              disabled={validation.blockers.length > 0}
              title={blockersText || 'Send this mesh to the FVDAM solver'}
              onClick={() => sendToFvdam()}
            >
              Send to FVDAM ▸
            </button>
          </div>
          <ConsolePanel messages={messages} onClear={clearMessages} />
        </section>
      </div>

      {editing?.kind === 'material' && (
        <MaterialDialog
          draft={editing.draft}
          setDraft={(draft) => setEditing({ ...editing, draft })}
          isNew={!editing.id}
          stress={stress}
          usage={(() => {
            const n = regions.state.filter((r) => r.materialId === editing.draft.id).length;
            const c = circles.filter((inc) => inc.materialId === editing.draft.id).length;
            return editing.id && (n || c)
              ? `Used by ${[n && `${n} rectangles`, c && `${c} circles`]
                  .filter(Boolean)
                  .join(' and ')}.`
              : '';
          })()}
          onApply={applyEditing}
          onDelete={deleteEditing}
          onCancel={() => setEditing(null)}
        />
      )}
      {editing?.kind === 'region' && hasCell && (
        <RegionDialog
          draft={editing.draft}
          setDraft={(draft) => setEditing({ ...editing, draft })}
          isNew={!editing.id}
          materials={materials.state}
          cellW={unitCellWidth.state as number}
          cellH={unitCellHeight.state as number}
          len={len}
          onApply={applyEditing}
          onDelete={deleteEditing}
          onDuplicate={() => {
            const source = editing.draft;
            setEditing(null);
            duplicateRegion(source);
          }}
          onCancel={() => setEditing(null)}
        />
      )}
      {editing?.kind === 'circle' && hasCell && !pickingCenter && (
        <CircleDialog
          draft={editing.draft}
          setDraft={(draft) => setEditing({ ...editing, draft })}
          isNew={!editing.id}
          materials={materials.state}
          cellW={unitCellWidth.state as number}
          cellH={unitCellHeight.state as number}
          len={len}
          lengthUnit={units.length}
          onPick={() => {
            setPickingCenter(true);
            setTool('select');
          }}
          onApply={applyEditing}
          onDelete={deleteEditing}
          onDuplicate={() =>
            setEditing({
              kind: 'circle',
              id: null,
              draft: {
                ...editing.draft,
                id: generateUuid(),
                label: `Circle ${circles.length + 1}`
              }
            })
          }
          onCancel={() => setEditing(null)}
        />
      )}
      {convert && hasCell && (
        <ConvertDialog
          setup={inclusionSetup.state}
          cellW={unitCellWidth.state as number}
          cellH={unitCellHeight.state as number}
          periodicity={periodicity.state}
          divisionsByRegion={divisionsByRegion.state}
          method={convert.method}
          setMethod={(method) => setConvert({ ...convert, method })}
          n={convert.n}
          setN={(n) => setConvert({ ...convert, n })}
          onConvert={() => {
            generateInclusions(convert.method, convert.n);
            setConvert(null);
            setSelectedRegionId(null);
            meshMethod.set('structured');
          }}
          onCancel={() => setConvert(null)}
        />
      )}
      {showShortcuts && (
        <div
          className="mg-dialog-backdrop"
          onClick={(event) => event.target === event.currentTarget && setShowShortcuts(false)}
        >
          <div
            className="mg-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="shortcuts-title"
          >
            <div className="mg-editor-head">
              <h3 id="shortcuts-title" className="panel-title">
                Keyboard shortcuts
              </h3>
              <button
                type="button"
                className="icon-btn"
                aria-label="Close"
                autoFocus
                onClick={() => setShowShortcuts(false)}
              >
                <Icon icon="close" color="currentColor" size="14px" />
              </button>
            </div>
            <table className="data-table">
              <tbody>
                {SHORTCUTS.map(([keys, action]) => (
                  <tr key={keys}>
                    <td className="mono">{keys}</td>
                    <td>{action}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="muted mg-hint">
              Shortcuts do not fire while typing in a field. The model is autosaved in this browser
              as you edit.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

export default MeshGeneratorView;
