// Diálogos de edição do modelador: material, retângulo, círculo e a conversão dos círculos em
// retângulos. Cada diálogo edita um rascunho (o modelo só muda no Apply, num passo de desfazer).
import { ReactNode, useEffect, useMemo, useRef } from 'react';
import { IMeshMaterial, IMeshRegion } from './MeshGenerator.model';
import NumberField from '/src/components/atoms/NumberField';
import Icon from '/src/components/atoms/Icon';
import generateColor from '/src/commons/generateColor';
import {
  ORTHO_ROWS,
  orthoSymbol,
  orthotropicFromIsotropic,
  swapOrthotropicAxes,
  validateOrthotropic
} from './orthotropic';
import {
  buildInclusions,
  IInclusion,
  IInclusionSetup,
  InclusionSize,
  meshEstimate,
  radiusOf,
  sweepOf
} from './inclusions';

function short(value: number, digits = 4) {
  return Number.isFinite(value) ? Number(value.toPrecision(digits)).toString() : '—';
}

export function Modal({
  title,
  onClose,
  children,
  footer,
  wide
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer: ReactNode;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const titleId = useMemo(() => `dlg-${Math.random().toString(36).slice(2)}`, []);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('input, select, button:not([data-close])')?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  return (
    <div
      className="mg-dialog-backdrop"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        ref={ref}
        className="mg-dialog"
        data-wide={wide || undefined}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="mg-editor-head">
          <h3 id={titleId} className="panel-title">
            {title}
          </h3>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close"
            data-close
            onClick={onClose}
          >
            <Icon icon="close" color="currentColor" size="14px" />
          </button>
        </div>
        {children}
        <div className="mg-dialog-foot">{footer}</div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- material

export function materialErrors(material: IMeshMaterial): Record<string, string> {
  if (material.orthotropic) return validateOrthotropic(material.orthotropic);
  const errors: Record<string, string> = {};
  if (material.young === null || material.young === undefined || !(material.young > 0))
    errors.young = 'Young must be greater than 0.';
  if (
    material.poisson === null ||
    material.poisson === undefined ||
    !(material.poisson > -1 && material.poisson < 0.5)
  )
    errors.poisson = 'Poisson must be between -1 and 0.5.';
  return errors;
}

export function MaterialDialog({
  draft,
  setDraft,
  isNew,
  stress,
  usage,
  onApply,
  onDelete,
  onCancel
}: {
  draft: IMeshMaterial;
  setDraft: (material: IMeshMaterial) => void;
  isNew: boolean;
  stress: string;
  usage: string;
  onApply: () => void;
  onDelete: () => void;
  onCancel: () => void;
}) {
  const errors = materialErrors(draft);
  const update = (changes: Partial<IMeshMaterial>) => setDraft({ ...draft, ...changes });
  const id = (field: string) => `material-dlg-${field}`;
  return (
    <Modal
      title={isNew ? 'New material' : `Material · ${draft.label}`}
      onClose={onCancel}
      footer={
        <>
          {!isNew && (
            <button type="button" className="btn" onClick={onDelete}>
              <Icon icon="trash" color="currentColor" size="14px" />
              Delete
            </button>
          )}
          <span style={{ flex: 1 }} />
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={Object.keys(errors).length > 0 || !draft.label.trim()}
            onClick={onApply}
          >
            {isNew ? 'Add material' : 'Apply'}
          </button>
        </>
      }
    >
      <div className="field">
        <label htmlFor={id('label')}>Name</label>
        <input
          type="text"
          id={id('label')}
          value={draft.label}
          onChange={(event) => update({ label: event.target.value })}
        />
      </div>
      <div className="field">
        <span className="field-label" id={id('type')}>
          Type
        </span>
        <div className="segmented" role="group" aria-labelledby={id('type')}>
          <button
            type="button"
            aria-pressed={!draft.orthotropic}
            onClick={() =>
              draft.orthotropic &&
              update({
                orthotropic: undefined,
                young: draft.young ?? draft.orthotropic.E2,
                poisson: draft.poisson ?? draft.orthotropic.nu23
              })
            }
          >
            Isotropic
          </button>
          <button
            type="button"
            aria-pressed={!!draft.orthotropic}
            title="Principal axes aligned with the cell. Python core only."
            onClick={() =>
              !draft.orthotropic &&
              update({ orthotropic: orthotropicFromIsotropic(draft.young, draft.poisson) })
            }
          >
            Orthotropic
          </button>
        </div>
      </div>
      {draft.orthotropic ? (
        <>
          <p className="muted mg-hint">
            Axes: 1 = out of plane (continuous direction), 2 = horizontal, 3 = vertical. ν
            <sub>ij</sub> is the contraction along j under tension along i. Solved by the Python
            core only.
          </p>
          {ORTHO_ROWS.map((row) => (
            <div key={row.kind} className="mg-ortho-row">
              {row.keys.map((key) => {
                const [symbol, index] = orthoSymbol(key);
                const orthotropic = draft.orthotropic;
                if (!orthotropic) return null;
                return (
                  <div className="field" key={key}>
                    <label htmlFor={id(key)}>
                      <span className="sym">{symbol}</span>
                      <sub>{index}</sub>
                      {row.kind !== 'nu' && stress}
                    </label>
                    <NumberField
                      id={id(key)}
                      value={orthotropic[key]}
                      error={errors[key]}
                      onChange={(value) =>
                        update({ orthotropic: { ...orthotropic, [key]: value } })
                      }
                    />
                  </div>
                );
              })}
            </div>
          ))}
          {errors.orthotropic && <p className="field-error">{errors.orthotropic}</p>}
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
                  draft.orthotropic &&
                  update({ orthotropic: swapOrthotropicAxes(draft.orthotropic, i, j) })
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
            <label htmlFor={id('young')}>
              Young <span className="sym">E</span>
              {stress}
            </label>
            <NumberField
              id={id('young')}
              value={draft.young}
              error={errors.young}
              onChange={(value) => update({ young: value })}
            />
          </div>
          <div className="field">
            <label htmlFor={id('poisson')}>
              Poisson <span className="sym">ν</span>
            </label>
            <NumberField
              id={id('poisson')}
              value={draft.poisson}
              error={errors.poisson}
              onChange={(value) => update({ poisson: value })}
            />
          </div>
        </div>
      )}
      <div className="field">
        <label htmlFor={id('color')}>Color</label>
        <div className="mg-inline">
          <input
            type="color"
            id={id('color')}
            value={draft.color}
            onChange={(event) => update({ color: event.target.value })}
          />
          <button
            type="button"
            className="icon-btn"
            aria-label="Random color"
            title="Random color"
            onClick={() => update({ color: generateColor() })}
          >
            <Icon icon="refresh" color="currentColor" size="14px" />
          </button>
          {usage && <span className="muted mg-hint">{usage}</span>}
        </div>
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- retângulo

export function RegionDialog({
  draft,
  setDraft,
  isNew,
  materials,
  cellW,
  cellH,
  len,
  onApply,
  onDelete,
  onDuplicate,
  onCancel
}: {
  draft: IMeshRegion;
  setDraft: (region: IMeshRegion) => void;
  isNew: boolean;
  materials: IMeshMaterial[];
  cellW: number;
  cellH: number;
  len: string;
  onApply: () => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onCancel: () => void;
}) {
  const update = (changes: Partial<IMeshRegion>) => setDraft({ ...draft, ...changes });
  const id = (field: string) => `region-dlg-${field}`;
  const errors: string[] = [];
  if (!draft.materialId) errors.push('Choose a material.');
  if (!(draft.width > 0 && draft.height > 0))
    errors.push('Width and height must be greater than 0.');
  const tol = 1e-9 * Math.max(cellW, cellH);
  if (
    draft.x < -tol ||
    draft.y < -tol ||
    draft.x + draft.width > cellW + tol ||
    draft.y + draft.height > cellH + tol
  )
    errors.push('The rectangle must stay inside the cell.');
  return (
    <Modal
      title={isNew ? 'New rectangle' : `Rectangle · ${draft.label}`}
      onClose={onCancel}
      footer={
        <>
          {!isNew && (
            <>
              <button type="button" className="btn" onClick={onDelete}>
                <Icon icon="trash" color="currentColor" size="14px" />
                Delete
              </button>
              <button type="button" className="btn" onClick={onDuplicate}>
                <Icon icon="copy" color="currentColor" size="14px" />
                Duplicate
              </button>
            </>
          )}
          <span style={{ flex: 1 }} />
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={errors.length > 0}
            title={errors.join('\n')}
            onClick={onApply}
          >
            {isNew ? 'Add rectangle' : 'Apply'}
          </button>
        </>
      }
    >
      <div className="field-row">
        <div className="field">
          <label htmlFor={id('label')}>Name</label>
          <input
            type="text"
            id={id('label')}
            value={draft.label}
            onChange={(event) => update({ label: event.target.value })}
          />
        </div>
        <div className="field">
          <label htmlFor={id('material')}>Material</label>
          <select
            id={id('material')}
            value={draft.materialId}
            aria-invalid={!draft.materialId || undefined}
            onChange={(event) => update({ materialId: event.target.value })}
          >
            <option value="">Choose…</option>
            {materials.map((material) => (
              <option key={material.id} value={material.id}>
                {material.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="field-row">
        <div className="field">
          <label htmlFor={id('x')}>x₀{len}</label>
          <NumberField
            id={id('x')}
            emptyValue={0}
            value={draft.x}
            onChange={(v) => update({ x: v ?? 0 })}
          />
        </div>
        <div className="field">
          <label htmlFor={id('y')}>y₀{len}</label>
          <NumberField
            id={id('y')}
            emptyValue={0}
            value={draft.y}
            onChange={(v) => update({ y: v ?? 0 })}
          />
        </div>
        <div className="field">
          <label htmlFor={id('w')}>Width{len}</label>
          <NumberField
            id={id('w')}
            emptyValue={0}
            value={draft.width}
            onChange={(v) => update({ width: v ?? 0 })}
          />
        </div>
        <div className="field">
          <label htmlFor={id('h')}>Height{len}</label>
          <NumberField
            id={id('h')}
            emptyValue={0}
            value={draft.height}
            onChange={(v) => update({ height: v ?? 0 })}
          />
        </div>
      </div>
      <div className="mg-inline">
        <button
          type="button"
          className="btn"
          onClick={() => update({ x: 0, y: 0, width: cellW, height: cellH })}
        >
          Whole cell
        </button>
        {errors.length > 0 && (
          <span role="alert" className="field-error">
            {errors[0]}
          </span>
        )}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- círculo

const SIZE_MODES: { id: InclusionSize; label: string; title: string }[] = [
  { id: 'radius', label: 'Radius', title: 'Radius r' },
  { id: 'diameter', label: 'Diameter', title: 'Diameter d = 2r' },
  {
    id: 'fraction',
    label: 'Vf',
    title: 'Volume fraction: area of the circle (or sector) / area of the cell'
  }
];

const ARCS: { label: string; start: number; end: number }[] = [
  { label: 'Full', start: 0, end: 360 },
  { label: 'Half', start: 0, end: 180 },
  { label: 'Quarter', start: 0, end: 90 }
];

export function CircleDialog({
  draft,
  setDraft,
  isNew,
  materials,
  cellW,
  cellH,
  len,
  lengthUnit,
  onPick,
  onApply,
  onDelete,
  onDuplicate,
  onCancel
}: {
  draft: IInclusion;
  setDraft: (inclusion: IInclusion) => void;
  isNew: boolean;
  materials: IMeshMaterial[];
  cellW: number;
  cellH: number;
  len: string;
  lengthUnit: string;
  onPick: () => void;
  onApply: () => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onCancel: () => void;
}) {
  const update = (changes: Partial<IInclusion>) => setDraft({ ...draft, ...changes });
  const id = (field: string) => `circle-dlg-${field}`;
  const r = radiusOf(draft, cellW, cellH);
  const full = sweepOf(draft) >= 2 * Math.PI - 1e-12;
  const errors: string[] = [];
  if (!draft.materialId) errors.push('Choose a material.');
  if (draft.cx === null || draft.cy === null) errors.push('Set the center.');
  if (!(draft.size && draft.size > 0)) errors.push('The size must be greater than 0.');
  if (draft.sizeMode === 'fraction' && (draft.size ?? 0) >= 1)
    errors.push('The fraction must be below 1.');
  if (draft.startAngle === null || draft.endAngle === null) errors.push('Set both angles.');

  function changeSizeMode(mode: InclusionSize) {
    if (mode === draft.sizeMode) return;
    const size = !(r > 0)
      ? draft.size
      : mode === 'radius'
      ? r
      : mode === 'diameter'
      ? 2 * r
      : ((sweepOf(draft) / 2) * r * r) / (cellW * cellH);
    update({ sizeMode: mode, size: size === null ? null : Number(size.toPrecision(10)) });
  }

  return (
    <Modal
      title={isNew ? 'New circle' : `Circle · ${draft.label}`}
      onClose={onCancel}
      footer={
        <>
          {!isNew && (
            <>
              <button type="button" className="btn" onClick={onDelete}>
                <Icon icon="trash" color="currentColor" size="14px" />
                Delete
              </button>
              <button type="button" className="btn" onClick={onDuplicate}>
                <Icon icon="copy" color="currentColor" size="14px" />
                Duplicate
              </button>
            </>
          )}
          <span style={{ flex: 1 }} />
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={errors.length > 0}
            title={errors.join('\n')}
            onClick={onApply}
          >
            {isNew ? 'Add circle' : 'Apply'}
          </button>
        </>
      }
    >
      <div className="field-row">
        <div className="field">
          <label htmlFor={id('label')}>Name</label>
          <input
            type="text"
            id={id('label')}
            value={draft.label}
            onChange={(event) => update({ label: event.target.value })}
          />
        </div>
        <div className="field">
          <label htmlFor={id('material')}>Material</label>
          <select
            id={id('material')}
            value={draft.materialId}
            onChange={(event) => update({ materialId: event.target.value })}
          >
            <option value="">Choose…</option>
            {materials.map((material) => (
              <option key={material.id} value={material.id}>
                {material.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      <fieldset className="mg-fieldset">
        <legend className="field-label">Center{len}</legend>
        <div className="field-row">
          <div className="field">
            <label htmlFor={id('cx')}>x₂</label>
            <NumberField id={id('cx')} value={draft.cx} onChange={(v) => update({ cx: v })} />
          </div>
          <div className="field">
            <label htmlFor={id('cy')}>x₃</label>
            <NumberField id={id('cy')} value={draft.cy} onChange={(v) => update({ cy: v })} />
          </div>
        </div>
        <div className="mg-inline">
          <button
            type="button"
            className="btn"
            onClick={onPick}
            title="Click in the view to place the center"
          >
            Pick in the view
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => update({ cx: cellW / 2, cy: cellH / 2 })}
          >
            Cell center
          </button>
        </div>
      </fieldset>
      <fieldset className="mg-fieldset">
        <legend className="field-label">Size</legend>
        <div className="segmented" role="group" aria-label="Size given by">
          {SIZE_MODES.map((mode) => (
            <button
              key={mode.id}
              type="button"
              aria-pressed={draft.sizeMode === mode.id}
              title={mode.title}
              onClick={() => changeSizeMode(mode.id)}
            >
              {mode.label}
            </button>
          ))}
        </div>
        <div className="field">
          <label htmlFor={id('size')} className="sr-only">
            {SIZE_MODES.find((m) => m.id === draft.sizeMode)?.title}
          </label>
          <NumberField id={id('size')} value={draft.size} onChange={(v) => update({ size: v })} />
          <div className="muted mg-hint">
            {draft.sizeMode === 'fraction'
              ? `Area of the ${full ? 'circle' : 'sector'} / cell area → r = ${short(r)}${
                  lengthUnit ? ' ' + lengthUnit : ''
                }`
              : `${draft.sizeMode === 'radius' ? 'r' : 'd'}${len} → Vf = ${short(
                  ((sweepOf(draft) / 2) * r * r) / (cellW * cellH)
                )}`}
          </div>
        </div>
      </fieldset>
      <fieldset className="mg-fieldset">
        <legend className="field-label">Arc (degrees, from +x₂ counterclockwise)</legend>
        <div className="field-row">
          <div className="field">
            <label htmlFor={id('a0')}>Start</label>
            <NumberField
              id={id('a0')}
              value={draft.startAngle}
              onChange={(v) => update({ startAngle: v })}
            />
          </div>
          <div className="field">
            <label htmlFor={id('a1')}>End</label>
            <NumberField
              id={id('a1')}
              value={draft.endAngle}
              onChange={(v) => update({ endAngle: v })}
            />
          </div>
        </div>
        <div className="mg-inline">
          {ARCS.map((arc) => (
            <button
              key={arc.label}
              type="button"
              className="mg-chip-light"
              onClick={() => update({ startAngle: arc.start, endAngle: arc.end })}
            >
              {arc.label}
            </button>
          ))}
        </div>
        {!full && (
          <p className="muted mg-hint">
            The fitted mesh takes full circles only; a sector needs Structured, after converting the
            circles to rectangles.
          </p>
        )}
      </fieldset>
      {errors.length > 0 && (
        <div role="alert" className="field-error">
          {errors[0]}
        </div>
      )}
    </Modal>
  );
}

// ---------------------------------------------------------------- círculos → retângulos

export function ConvertDialog({
  setup,
  cellW,
  cellH,
  periodicity,
  divisionsByRegion,
  method,
  setMethod,
  n,
  setN,
  onConvert,
  onCancel
}: {
  setup: IInclusionSetup;
  cellW: number;
  cellH: number;
  periodicity: { horizontal: boolean; vertical: boolean };
  divisionsByRegion: number;
  method: 'grid' | 'slices';
  setMethod: (method: 'grid' | 'slices') => void;
  n: number | null;
  setN: (n: number | null) => void;
  onConvert: () => void;
  onCancel: () => void;
}) {
  const trial = { ...setup, method, n };
  const result = useMemo(
    () =>
      n && n >= 1 && Number.isInteger(n) && setup.matrixMaterialId
        ? buildInclusions(trial, cellW, cellH, periodicity)
        : null,
    [setup, method, n, cellW, cellH, periodicity]
  );
  const errors = !setup.matrixMaterialId
    ? ['Choose the matrix material first (Geometry).']
    : !(n && n >= 1 && Number.isInteger(n))
    ? ['n must be a whole number ≥ 1.']
    : result?.errors ?? [];
  const estimate = result && result.errors.length === 0 ? meshEstimate(result.regions) : null;
  return (
    <Modal
      title="Convert circles to rectangles"
      onClose={onCancel}
      wide
      footer={
        <>
          <span style={{ flex: 1 }} />
          <button type="button" className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            disabled={errors.length > 0}
            title={errors.join('\n')}
            onClick={onConvert}
          >
            Convert
          </button>
        </>
      }
    >
      <div className="notice notice-warn">
        Replaces all rectangles with a staircase of the circles over the matrix, and removes the
        circles (Ctrl+Z undoes it). Needed only for the Structured mesh: the Fitted mesh follows the
        circles directly.
      </div>
      <div className="field-row">
        <div className="field">
          <label htmlFor="convert-method">Rectangles</label>
          <select
            id="convert-method"
            value={method}
            onChange={(event) => setMethod(event.target.value as 'grid' | 'slices')}
          >
            <option value="grid">Grid of n × n</option>
            <option value="slices">Horizontal slices</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="convert-n">
            {method === 'grid' ? 'n (per side)' : 'n (edges per quarter)'}
          </label>
          <NumberField id="convert-n" step="1" min={1} value={n} onChange={setN} />
        </div>
      </div>
      {estimate && result && (
        <>
          <div className="muted mg-hint" role="status">
            {result.regions.length} rectangles; every edge becomes a mesh line across the whole cell
            ({estimate.nx} × {estimate.ny} lines): ≈ {estimate.subvolumes.toLocaleString('en-US')}{' '}
            subvolumes
            {divisionsByRegion > 1
              ? `, ≈ ${(estimate.subvolumes * divisionsByRegion * divisionsByRegion).toLocaleString(
                  'en-US'
                )} with ${divisionsByRegion} divisions per region`
              : ''}
            .
          </div>
          <table
            className="data-table mg-inc-report"
            aria-label="Area of each circle: target and rectangles"
          >
            <thead>
              <tr>
                <th>Circle</th>
                <th className="num">Target</th>
                <th className="num">Rectangles</th>
                <th className="num">Δ</th>
              </tr>
            </thead>
            <tbody>
              {result.report.map((item) => {
                const deviation = item.target > 0 ? item.achieved / item.target - 1 : 0;
                return (
                  <tr
                    key={item.id}
                    data-warn={item.outside || Math.abs(deviation) > 0.05 || undefined}
                  >
                    <td>{item.label}</td>
                    <td className="num">{short(item.target)}</td>
                    <td className="num">{short(item.achieved)}</td>
                    <td className="num">
                      {(100 * deviation).toFixed(1)}%{item.outside ? ' ✂' : ''}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </>
      )}
      {errors.length > 0 && (
        <div role="alert" className="field-error">
          {errors[0]}
        </div>
      )}
    </Modal>
  );
}
