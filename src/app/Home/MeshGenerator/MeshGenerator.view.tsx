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
import InclusionsEditor from './InclusionsEditor';
import { newInclusion, previewShapes } from './inclusions';
import {
  ORTHO_ROWS,
  orthoSymbol,
  orthotropicFromIsotropic,
  swapOrthotropicAxes
} from './orthotropic';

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

// número curto para resumos (ex.: 4000, 0.15, 12.5)
function short(value: number | null | undefined, digits = 6) {
  if (value === null || value === undefined || Number.isNaN(value)) return '—';
  return Number(value.toPrecision(digits)).toString();
}

const SUPPORTS: { value: string; label: string; hint: string }[] = [
  { value: 'none', label: 'None', hint: 'No restrained face (FVDAM needs at least one)' },
  { value: 'central', label: 'Central', hint: 'Restrain a face near the center of the cell' },
  { value: 'border', label: 'Border', hint: 'Restrain faces on the cell border' },
  { value: 'edges', label: 'Edges', hint: 'Restrain faces at the cell edges' }
];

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
  // malha ajustada ao contorno: a célula é descrita pelas inclusões, sem regiões
  const fitted = elementMaterials !== null;
  const canGenerate = hasCell && (regions.state.length > 0 || fitted) && !generating;

  const hasMesh = elements.state.length > 0;
  const blockersText = validation.blockers.join('\n');

  // seleção só da interface: não altera o modelo salvo no .json
  const [openMaterialId, setOpenMaterialId] = useState<string | null>(null);
  const [selectedRegionId, setSelectedRegionId] = useState<string | null>(null);
  const [regionQuery, setRegionQuery] = useState('');
  const [regionMaterialFilter, setRegionMaterialFilter] = useState('');
  const viewportApi = useRef<ViewportHandle>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const sendRef = useRef<HTMLButtonElement>(null);
  const [tool, setTool] = useState<Tool>('select');
  const [showShortcuts, setShowShortcuts] = useState(false);
  // editor de inclusões aberto, inclusão em edição e escolha do centro no desenho
  const [showInclusions, setShowInclusions] = useState(false);
  const [activeInclusionId, setActiveInclusionId] = useState<string | null>(null);
  const [pickingInclusionId, setPickingInclusionId] = useState<string | null>(null);

  // seções da barra lateral: abertas por padrão; os modelos de célula só quando não há célula
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    template: !hasCell,
    cell: true,
    materials: true,
    regions: true,
    boundary: true,
    mesh: true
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
    const newRegions = [...regions.state];
    const id = generateUuid();
    newRegions.push({
      id,
      label: 'Region ' + (newRegions.length + 1),
      collapsed: false,
      showMaterialsDropdown: false,
      width: 0,
      height:
        (newRegions[newRegions.length - 1]?.x + newRegions[newRegions.length - 1]?.width >=
          unitCellWidth.state &&
        2 * newRegions[newRegions.length - 1]?.height + newRegions[newRegions.length - 1]?.y >=
          unitCellHeight.state
          ? unitCellHeight.state -
            newRegions[newRegions.length - 1]?.y -
            newRegions[newRegions.length - 1]?.height
          : newRegions[newRegions.length - 1]?.height) || 0,
      x:
        (newRegions[newRegions.length - 1]?.x + newRegions[newRegions.length - 1]?.width >=
        unitCellWidth.state
          ? 0
          : newRegions[newRegions.length - 1]?.x + newRegions[newRegions.length - 1]?.width) || 0,
      y:
        (newRegions[newRegions.length - 1]?.x + newRegions[newRegions.length - 1]?.width >=
        unitCellWidth.state
          ? newRegions[newRegions.length - 1]?.y + newRegions[newRegions.length - 1]?.height
          : newRegions[newRegions.length - 1]?.y) || 0,
      materialId: ''
    });
    regions.set(newRegions);
    setSelectedRegionId(id);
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
    const newMaterials = [...materials.state];
    const id = generateUuid();
    newMaterials.push({
      id,
      label: 'Material ' + (newMaterials.length + 1),
      color: generateColor(),
      poisson: null,
      young: null,
      collapsed: false
    });
    materials.set(newMaterials);
    setOpenMaterialId(id);
  }

  function updateMaterial(id: string, changes: Partial<(typeof materials.state)[number]>) {
    materials.set(materials.state.map((mat) => (mat.id === id ? { ...mat, ...changes } : mat)));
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
    setOpenMaterialId(null);
    setTemplateWarning(warning ?? null);
    if (warning) log('warn', warning);
    setOpenSections((prev) => ({ ...prev, template: false, cell: true, regions: true }));
  }

  // ---------- etapas ----------
  const uncovered = validation.blockers.find((b) => b.includes('not inside any region'));
  const steps: Step[] = [
    {
      id: 'geometry',
      label: 'Geometry',
      state:
        !unitCellWidth.state && !unitCellHeight.state
          ? 'pending'
          : !hasCell || (regions.state.length === 0 && !fitted)
          ? 'error'
          : 'ok',
      detail: !hasCell
        ? 'set the cell size'
        : fitted
        ? `${short(unitCellWidth.state, 4)} × ${short(unitCellHeight.state, 4)}${
            units.length ? ' ' + units.length : ''
          } · fitted mesh`
        : regions.state.length === 0
        ? 'add regions'
        : `${short(unitCellWidth.state, 4)} × ${short(unitCellHeight.state, 4)}${
            units.length ? ' ' + units.length : ''
          } · ${regions.state.length} regions`,
      onClick: () => focusSection(hasCell ? 'regions' : 'cell')
    },
    {
      id: 'materials',
      label: 'Materials',
      state:
        materials.state.length === 0
          ? 'pending'
          : Object.keys(validation.materialErrors).length > 0 ||
            Object.keys(validation.regionErrors).length > 0
          ? 'error'
          : 'ok',
      detail:
        materials.state.length === 0
          ? 'add materials'
          : Object.keys(validation.materialErrors).length > 0
          ? 'check E and ν'
          : Object.keys(validation.regionErrors).length > 0
          ? `${Object.keys(validation.regionErrors).length} regions without material`
          : `${materials.state.length} phases`,
      onClick: () =>
        focusSection(
          Object.keys(validation.regionErrors).length > 0 &&
            Object.keys(validation.materialErrors).length === 0
            ? 'regions'
            : 'materials'
        )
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
        : `${elements.state.length} subvolumes`,
      onClick: () => focusSection('mesh')
    },
    {
      id: 'boundary',
      label: 'Boundary',
      state: !hasMesh ? 'pending' : supportedFaces.state.length === 0 ? 'error' : 'ok',
      detail: !hasMesh
        ? `${SUPPORTS.find((x) => x.value === supportType.state)?.label ?? ''} support`
        : supportedFaces.state.length === 0
        ? 'no restrained face'
        : `${supportedFaces.state.length} restrained · periodic ${
            [periodicity.state.horizontal && 'x₂', periodicity.state.vertical && 'x₃']
              .filter(Boolean)
              .join(', ') || 'none'
          }`,
      onClick: () => {
        focusSection('boundary');
        if (hasMesh) setTool('supports');
      }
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
        setPickingInclusionId(null);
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
    setOpenSections((prev) => (prev.regions ? prev : { ...prev, regions: true }));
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

  // pré-visualização das inclusões no desenho, enquanto o editor está aberto
  const inclusionOverlay = useMemo(
    () =>
      (showInclusions || stuffToShow.state.inclusions) && hasCell
        ? previewShapes(
            inclusionSetup.state,
            unitCellWidth.state as number,
            unitCellHeight.state as number,
            periodicity.state
          ).map((shape) => ({
            ...shape,
            color: materialById[shape.materialId]?.color ?? '#9aa3b2',
            active: shape.inclusionId === activeInclusionId
          }))
        : [],
    [
      showInclusions,
      stuffToShow.state.inclusions,
      hasCell,
      inclusionSetup.state,
      unitCellWidth.state,
      unitCellHeight.state,
      periodicity.state,
      materialById,
      activeInclusionId
    ]
  );
  const pickingInclusion = inclusionSetup.state.inclusions.find(
    (inc) => inc.id === pickingInclusionId
  );

  const meshStats = hasMesh
    ? `${elements.state.length} subvolumes · ${nodes.state.length} nodes · ${faces.state.length} faces · ${supportedFaces.state.length} restrained`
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
            title="Unit cell"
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
          </Section>

          <Section
            id="materials"
            title="Materials"
            count={materials.state.length}
            open={openSections.materials}
            onToggle={() => toggleSection('materials')}
          >
            <div className="mg-list">
              {materials.state.map((material) => {
                const open = openMaterialId === material.id;
                const errors = validation.materialErrors[material.id];
                return (
                  <div key={material.id} className="mg-item" data-open={open}>
                    <button
                      type="button"
                      className="mg-item-head"
                      aria-expanded={open}
                      onClick={() => setOpenMaterialId(open ? null : material.id)}
                    >
                      <span className="swatch" style={{ backgroundColor: material.color }} />
                      <span className="mg-item-label">{material.label}</span>
                      <span className="mg-item-meta mono">
                        {errors ? (
                          <span className="field-error">check values</span>
                        ) : material.orthotropic ? (
                          <>
                            ortho · <span className="sym">E</span>
                            <sub>2</sub> {short(material.orthotropic.E2)} ·{' '}
                            <span className="sym">E</span>
                            <sub>3</sub> {short(material.orthotropic.E3)}
                          </>
                        ) : (
                          <>
                            <span className="sym">E</span> {short(material.young)} ·{' '}
                            <span className="sym">ν</span> {short(material.poisson)}
                          </>
                        )}
                      </span>
                    </button>
                    {open && (
                      <div className="mg-item-body">
                        <div className="field">
                          <label htmlFor={`material-${material.id}-label`}>Name</label>
                          <input
                            type="text"
                            id={`material-${material.id}-label`}
                            value={material.label}
                            onChange={(event) =>
                              updateMaterial(material.id, { label: event.target.value })
                            }
                          />
                        </div>
                        <div className="field">
                          <span className="field-label" id={`material-${material.id}-type`}>
                            Type
                          </span>
                          <div
                            className="segmented"
                            role="group"
                            aria-labelledby={`material-${material.id}-type`}
                          >
                            <button
                              type="button"
                              aria-pressed={!material.orthotropic}
                              onClick={() =>
                                material.orthotropic &&
                                updateMaterial(material.id, {
                                  orthotropic: undefined,
                                  young: material.young ?? material.orthotropic.E2,
                                  poisson: material.poisson ?? material.orthotropic.nu23
                                })
                              }
                            >
                              Isotropic
                            </button>
                            <button
                              type="button"
                              aria-pressed={!!material.orthotropic}
                              title="Principal axes aligned with the cell. Python core only."
                              onClick={() =>
                                !material.orthotropic &&
                                updateMaterial(material.id, {
                                  orthotropic: orthotropicFromIsotropic(
                                    material.young,
                                    material.poisson
                                  )
                                })
                              }
                            >
                              Orthotropic
                            </button>
                          </div>
                        </div>
                        {material.orthotropic ? (
                          <>
                            <p className="muted mg-hint">
                              Axes: 1 = out of plane (continuous direction), 2 = horizontal, 3 =
                              vertical. ν<sub>ij</sub> is the contraction along j under tension
                              along i. Solved by the Python core only.
                            </p>
                            {ORTHO_ROWS.map((row) => (
                              <div key={row.kind} className="mg-ortho-row">
                                {row.keys.map((key) => {
                                  const [symbol, index] = orthoSymbol(key);
                                  const orthotropic = material.orthotropic;
                                  if (!orthotropic) return null;
                                  return (
                                    <div className="field" key={key}>
                                      <label htmlFor={`material-${material.id}-${key}`}>
                                        <span className="sym">{symbol}</span>
                                        <sub>{index}</sub>
                                        {row.kind !== 'nu' && stress}
                                      </label>
                                      <NumberField
                                        id={`material-${material.id}-${key}`}
                                        value={orthotropic[key]}
                                        error={errors?.[key]}
                                        onChange={(value) =>
                                          updateMaterial(material.id, {
                                            orthotropic: { ...orthotropic, [key]: value }
                                          })
                                        }
                                      />
                                    </div>
                                  );
                                })}
                              </div>
                            ))}
                            {errors?.orthotropic && (
                              <p className="field-error">{errors.orthotropic}</p>
                            )}
                            <div className="mg-inline">
                              <span className="muted mg-hint">Swap axes (90° rotation):</span>
                              {(
                                [
                                  [1, 2],
                                  [1, 3],
                                  [2, 3]
                                ] as [1 | 2 | 3, 1 | 2 | 3][]
                              ).map(([i, j]) => (
                                <button
                                  key={`${i}${j}`}
                                  type="button"
                                  className="btn"
                                  title={`Exchange axes ${i} and ${j} (E, ν and G are remapped).`}
                                  onClick={() =>
                                    material.orthotropic &&
                                    updateMaterial(material.id, {
                                      orthotropic: swapOrthotropicAxes(material.orthotropic, i, j)
                                    })
                                  }
                                >
                                  {i}↔{j}
                                </button>
                              ))}
                            </div>
                          </>
                        ) : (
                          <div className="field-row">
                            <div className="field">
                              <label htmlFor={`material-${material.id}-young`}>
                                Young <span className="sym">E</span>
                                {stress}
                              </label>
                              <NumberField
                                id={`material-${material.id}-young`}
                                value={material.young}
                                error={errors?.young}
                                onChange={(value) => updateMaterial(material.id, { young: value })}
                              />
                            </div>
                            <div className="field">
                              <label htmlFor={`material-${material.id}-poisson`}>
                                Poisson <span className="sym">ν</span>
                              </label>
                              <NumberField
                                id={`material-${material.id}-poisson`}
                                value={material.poisson}
                                error={errors?.poisson}
                                onChange={(value) =>
                                  updateMaterial(material.id, { poisson: value })
                                }
                              />
                            </div>
                          </div>
                        )}
                        <div className="field">
                          <label htmlFor={`material-${material.id}-color`}>Color</label>
                          <div className="mg-inline">
                            <input
                              type="color"
                              id={`material-${material.id}-color`}
                              value={material.color}
                              onChange={(event) =>
                                updateMaterial(material.id, { color: event.target.value })
                              }
                            />
                            <button
                              type="button"
                              className="icon-btn"
                              aria-label="Random color"
                              title="Random color"
                              onClick={() =>
                                updateMaterial(material.id, { color: generateColor() })
                              }
                            >
                              <Icon icon="refresh" color="currentColor" size="14px" />
                            </button>
                          </div>
                        </div>
                        <div className="mg-item-actions">
                          <button
                            type="button"
                            className="btn"
                            onClick={() => {
                              materials.set(
                                materials.state.filter((mat) => mat.id !== material.id)
                              );
                              setOpenMaterialId(null);
                            }}
                          >
                            <Icon icon="trash" color="currentColor" size="14px" />
                            Delete material
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
            <button type="button" className="btn btn-block" onClick={addMaterial}>
              + Add material
            </button>
          </Section>

          <Section
            id="regions"
            title="Regions"
            count={regions.state.length}
            open={openSections.regions}
            onToggle={() => toggleSection('regions')}
          >
            {regions.state.length > 6 && (
              <div className="field-row">
                <input
                  type="text"
                  aria-label="Filter regions by name"
                  placeholder="Filter by name…"
                  value={regionQuery}
                  onChange={(event) => setRegionQuery(event.target.value)}
                />
                <select
                  aria-label="Filter regions by material"
                  value={regionMaterialFilter}
                  onChange={(event) => setRegionMaterialFilter(event.target.value)}
                >
                  <option value="">All materials</option>
                  {materialOptions}
                </select>
              </div>
            )}
            {fitted && (
              <p className="muted mg-hint">
                Fitted mesh: the circles come from the inclusions (Circles…), and each subvolume
                carries its own material. Generate regions in Circles… to go back to rectangles.
              </p>
            )}
            {regions.state.length > 0 && (
              <ul className="mg-region-list" aria-label="Regions">
                {filteredRegions.map((region) => {
                  const material = materialById[region.materialId];
                  const selected = region.id === selectedRegionId;
                  return (
                    <li key={region.id} id={`region-row-${region.id}`}>
                      <button
                        type="button"
                        className="mg-region-row"
                        aria-pressed={selected}
                        title={region.label}
                        onClick={() => setSelectedRegionId(selected ? null : region.id)}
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
                    No region matches the filter.
                  </li>
                )}
              </ul>
            )}

            {selectedRegion && !showInclusions && (
              <div className="mg-editor" aria-label={`Edit ${selectedRegion.label}`}>
                <div className="mg-editor-head">
                  <span className="eyebrow">Selected region</span>
                  <div className="mg-inline">
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Duplicate ${selectedRegion.label}`}
                      title="Duplicate region"
                      onClick={() => duplicateRegion(selectedRegion)}
                    >
                      <Icon icon="copy" color="currentColor" size="14px" />
                    </button>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Delete ${selectedRegion.label}`}
                      title="Delete region"
                      onClick={() => {
                        regions.set(regions.state.filter((reg) => reg.id !== selectedRegion.id));
                        setSelectedRegionId(null);
                      }}
                    >
                      <Icon icon="trash" color="currentColor" size="14px" />
                    </button>
                  </div>
                </div>
                <div className="field">
                  <label htmlFor={`region-${selectedRegion.id}-label`}>Name</label>
                  <input
                    type="text"
                    id={`region-${selectedRegion.id}-label`}
                    value={selectedRegion.label}
                    onChange={(event) =>
                      updateRegion(selectedRegion.id, { label: event.target.value })
                    }
                  />
                </div>
                <div className="field">
                  <label htmlFor={`region-${selectedRegion.id}-material`}>Material</label>
                  <select
                    id={`region-${selectedRegion.id}-material`}
                    value={selectedRegion.materialId}
                    aria-invalid={validation.regionErrors[selectedRegion.id] ? true : undefined}
                    onChange={(event) =>
                      updateRegion(selectedRegion.id, { materialId: event.target.value })
                    }
                  >
                    <option value="">Choose…</option>
                    {materialOptions}
                  </select>
                  {validation.regionErrors[selectedRegion.id] && (
                    <div role="alert" className="field-error">
                      {validation.regionErrors[selectedRegion.id]}
                    </div>
                  )}
                </div>
                <div className="field-row">
                  <div className="field">
                    <label htmlFor={`region-${selectedRegion.id}-x`}>x₀{len}</label>
                    <NumberField
                      id={`region-${selectedRegion.id}-x`}
                      emptyValue={0}
                      value={selectedRegion.x}
                      onChange={(value) => updateRegion(selectedRegion.id, { x: value ?? 0 })}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor={`region-${selectedRegion.id}-y`}>y₀{len}</label>
                    <NumberField
                      id={`region-${selectedRegion.id}-y`}
                      emptyValue={0}
                      value={selectedRegion.y}
                      onChange={(value) => updateRegion(selectedRegion.id, { y: value ?? 0 })}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor={`region-${selectedRegion.id}-width`}>Width{len}</label>
                    <NumberField
                      id={`region-${selectedRegion.id}-width`}
                      emptyValue={0}
                      value={selectedRegion.width}
                      onChange={(newValue) => {
                        let value = newValue ?? 0;
                        if (unitCellWidth.state && selectedRegion.x + value > unitCellWidth.state) {
                          value = unitCellWidth.state - selectedRegion.x;
                        }
                        updateRegion(selectedRegion.id, { width: value });
                      }}
                    />
                  </div>
                  <div className="field">
                    <label htmlFor={`region-${selectedRegion.id}-height`}>Height{len}</label>
                    <NumberField
                      id={`region-${selectedRegion.id}-height`}
                      emptyValue={0}
                      value={selectedRegion.height}
                      onChange={(value) => updateRegion(selectedRegion.id, { height: value ?? 0 })}
                    />
                  </div>
                </div>
              </div>
            )}

            {showInclusions && hasCell ? (
              <InclusionsEditor
                setup={inclusionSetup}
                periodicity={periodicity.state}
                divisionsByRegion={divisionsByRegion.state}
                materials={materials.state}
                cellW={unitCellWidth.state as number}
                cellH={unitCellHeight.state as number}
                len={len}
                lengthUnit={units.length}
                activeId={activeInclusionId}
                setActiveId={setActiveInclusionId}
                pickingId={pickingInclusionId}
                setPickingId={(id) => {
                  setPickingInclusionId(id);
                  if (id) setTool('select');
                }}
                onGenerate={() => {
                  generateInclusions();
                  setSelectedRegionId(null);
                  setPickingInclusionId(null);
                }}
                onClose={() => {
                  setShowInclusions(false);
                  setPickingInclusionId(null);
                }}
              />
            ) : (
              <div className="field-row">
                <button
                  type="button"
                  className="btn"
                  onClick={addRegion}
                  disabled={!unitCellWidth.state || !unitCellHeight.state}
                >
                  + Rectangle
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={
                    !unitCellWidth.state || !unitCellHeight.state || materials.state.length === 0
                  }
                  onClick={() => {
                    setShowInclusions(true);
                    setSelectedRegionId(null);
                    if (inclusionSetup.state.inclusions.length === 0 && hasCell) {
                      // primeira inclusão já posta no centro, com a matriz e o reforço sugeridos
                      const [first, second] = materials.state;
                      const inclusion = newInclusion(
                        1,
                        unitCellWidth.state as number,
                        unitCellHeight.state as number,
                        (second ?? first)?.id ?? ''
                      );
                      inclusionSetup.set({
                        ...inclusionSetup.state,
                        matrixMaterialId: inclusionSetup.state.matrixMaterialId || first?.id || '',
                        inclusions: [inclusion]
                      });
                      setActiveInclusionId(inclusion.id);
                    }
                  }}
                >
                  + Circles…
                </button>
              </div>
            )}
          </Section>

          <Section
            id="boundary"
            title="Boundary conditions"
            open={openSections.boundary}
            onToggle={() => toggleSection('boundary')}
          >
            <fieldset className="mg-fieldset">
              <legend className="field-label">Support</legend>
              {SUPPORTS.map((support) => (
                <label key={support.value} className="check" title={support.hint}>
                  <input
                    type="radio"
                    id={`${support.value}Support`}
                    name="support"
                    value={support.value}
                    checked={supportType.state === support.value}
                    onChange={() => {
                      supportType.set(support.value);
                      if (support.value !== 'none') {
                        stuffToShow.set({ ...stuffToShow.state, supports: true });
                      }
                    }}
                  />
                  {support.label}
                </label>
              ))}
            </fieldset>
            <fieldset className="mg-fieldset">
              <legend className="field-label">Periodicity</legend>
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
                Horizontal (x₂)
              </label>
              <label className="check">
                <input
                  type="checkbox"
                  id="vertical"
                  checked={periodicity.state.vertical}
                  onChange={() =>
                    periodicity.set({ ...periodicity.state, vertical: !periodicity.state.vertical })
                  }
                />
                Vertical (x₃)
              </label>
            </fieldset>
            <div className="mg-support-info">
              <span className="muted">
                {hasMesh
                  ? `${supportedFaces.state.length} restrained face${
                      supportedFaces.state.length === 1 ? '' : 's'
                    }. The support type applies when the mesh is generated; then click faces in the view to add or remove supports.`
                  : 'The support type applies when the mesh is generated.'}
              </span>
              <button
                type="button"
                className="btn"
                disabled={!hasMesh}
                aria-pressed={tool === 'supports'}
                onClick={() => setTool(tool === 'supports' ? 'select' : 'supports')}
              >
                {tool === 'supports' ? 'Done picking faces' : 'Pick faces in the view (S)'}
              </button>
            </div>
          </Section>

          <Section
            id="mesh"
            title="Mesh"
            open={openSections.mesh}
            onToggle={() => toggleSection('mesh')}
          >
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
            <div className="field">
              <label htmlFor="divisionsByRegion">Divisions per region</label>
              <NumberField
                id="divisionsByRegion"
                emptyValue={1}
                step="1"
                min={1}
                value={divisionsByRegion.state}
                onChange={(value) => divisionsByRegion.set(value || 1)}
              />
            </div>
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
                    'Remove all regions, inclusions and the mesh? Materials, cell size and boundary settings are kept (Ctrl+Z undoes).'
                  )
                )
                  clearCell();
              }}
              disabled={
                regions.state.length === 0 &&
                inclusionSetup.state.inclusions.length === 0 &&
                elements.state.length === 0
              }
              title="Remove regions, inclusions and mesh; keep materials, cell size and boundary"
            >
              Clear regions, inclusions and mesh
            </button>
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
            elementMaterials={elementMaterials}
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
              pickingInclusion
                ? (x, y) => {
                    inclusionSetup.set({
                      ...inclusionSetup.state,
                      inclusions: inclusionSetup.state.inclusions.map((inc) =>
                        inc.id === pickingInclusion.id ? { ...inc, cx: x, cy: y } : inc
                      )
                    });
                    setPickingInclusionId(null);
                  }
                : null
            }
            pickHint={
              pickingInclusion
                ? `Click to place the center of ${pickingInclusion.label}.`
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
