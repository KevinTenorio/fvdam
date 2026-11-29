// Editor das inclusões circulares: matriz, método, e uma lista de inclusões com centro,
// tamanho (raio, diâmetro ou fração volumétrica) e arco (ângulo inicial e final).
import { IMeshMaterial } from './MeshGenerator.model';
import { useMemo } from 'react';
import {
  buildInclusions,
  checkFitted,
  checkSetup,
  meshEstimate,
  IInclusion,
  IInclusionSetup,
  InclusionSize,
  newInclusion,
  radiusOf,
  sweepOf
} from './inclusions';
import { IState } from '/src/index.model';
import NumberField from '/src/components/atoms/NumberField';
import Icon from '/src/components/atoms/Icon';
import generateUuid from '/src/commons/generateUuid';

interface Props {
  setup: IState<IInclusionSetup>;
  periodicity: { horizontal: boolean; vertical: boolean };
  divisionsByRegion: number;
  materials: IMeshMaterial[];
  cellW: number;
  cellH: number;
  len: string;
  lengthUnit: string;
  activeId: string | null;
  setActiveId: (id: string | null) => void;
  pickingId: string | null;
  setPickingId: (id: string | null) => void;
  onGenerate: () => void;
  onClose: () => void;
}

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

function short(value: number, digits = 4) {
  return Number.isFinite(value) ? Number(value.toPrecision(digits)).toString() : '—';
}

function InclusionsEditor({
  setup,
  periodicity,
  divisionsByRegion,
  materials,
  cellW,
  cellH,
  len,
  lengthUnit,
  activeId,
  setActiveId,
  pickingId,
  setPickingId,
  onGenerate,
  onClose
}: Props) {
  const s = setup.state;
  const fitted = s.method === 'fitted';
  const errors = [...checkSetup(s, cellW, cellH), ...(fitted ? checkFitted(periodicity) : [])];
  // prévia do resultado (rápido): áreas e tamanho mínimo da malha (só para os retângulos)
  const preview = useMemo(() => {
    if (errors.length > 0 || fitted) return null;
    const result = buildInclusions(s, cellW, cellH, periodicity);
    return {
      ...meshEstimate(result.regions),
      regions: result.regions.length,
      report: result.report
    };
  }, [s, cellW, cellH, periodicity, errors.length, fitted]);
  const heavy = preview ? preview.subvolumes * Math.pow(divisionsByRegion, 2) > 3000 : false;
  const materialById = Object.fromEntries(materials.map((m) => [m.id, m]));
  const options = materials.map((material) => (
    <option key={material.id} value={material.id}>
      {material.label}
    </option>
  ));

  const update = (changes: Partial<IInclusionSetup>) => setup.set({ ...s, ...changes });
  const updateInclusion = (id: string, changes: Partial<IInclusion>) =>
    update({
      inclusions: s.inclusions.map((inc) => (inc.id === id ? { ...inc, ...changes } : inc))
    });

  function add() {
    const material = materials.find((m) => m.id !== s.matrixMaterialId);
    const inclusion = newInclusion(s.inclusions.length + 1, cellW, cellH, material?.id ?? '');
    update({ inclusions: [...s.inclusions, inclusion] });
    setActiveId(inclusion.id);
  }

  // troca o modo de tamanho mantendo o mesmo círculo
  function changeSizeMode(inclusion: IInclusion, mode: InclusionSize) {
    if (mode === inclusion.sizeMode) return;
    const r = radiusOf(inclusion, cellW, cellH);
    const size = !(r > 0)
      ? inclusion.size
      : mode === 'radius'
      ? r
      : mode === 'diameter'
      ? 2 * r
      : ((sweepOf(inclusion) / 2) * r * r) / (cellW * cellH);
    updateInclusion(inclusion.id, {
      sizeMode: mode,
      size: size === null ? null : Number(size.toPrecision(10))
    });
  }

  return (
    <div className="mg-editor" aria-label="Circular inclusions">
      <div className="mg-editor-head">
        <span className="eyebrow">Circular inclusions</span>
        <button
          type="button"
          className="icon-btn"
          aria-label="Close"
          title="Close"
          onClick={onClose}
        >
          <Icon icon="close" color="currentColor" size="14px" />
        </button>
      </div>
      <div className="notice notice-warn">
        Generating replaces all current regions (Ctrl+Z undoes it).
      </div>

      <div className="field">
        <label htmlFor="incMatrix">Matrix material</label>
        <select
          id="incMatrix"
          value={s.matrixMaterialId}
          onChange={(event) => update({ matrixMaterialId: event.target.value })}
        >
          <option value="">Choose…</option>
          {options}
        </select>
      </div>
      <div className="field-row">
        <div className="field">
          <label htmlFor="incMethod">Method</label>
          <select
            id="incMethod"
            value={s.method}
            onChange={(event) =>
              update({ method: event.target.value as 'grid' | 'slices' | 'fitted' })
            }
            title="Grid: the whole cell in n × n rectangles. Slices: each inclusion in horizontal strips, finer near the poles. Fitted: quadrilaterals that follow each circle (no regions)."
          >
            <option value="grid">Rectangles · grid n × n</option>
            <option value="slices">Rectangles · slices</option>
            <option value="fitted">Fitted mesh (quadrilaterals)</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="incN">
            {s.method === 'grid'
              ? 'n (per side)'
              : s.method === 'slices'
              ? 'n (edges per quarter)'
              : 'n (subvolumes per side)'}
          </label>
          <NumberField
            id="incN"
            step="1"
            min={1}
            value={s.n}
            onChange={(value) => update({ n: value })}
          />
        </div>
      </div>

      <div className="mg-list">
        {s.inclusions.map((inclusion, index) => {
          const open = inclusion.id === activeId;
          const r = radiusOf(inclusion, cellW, cellH);
          const full = sweepOf(inclusion) >= 2 * Math.PI - 1e-12;
          const material = materialById[inclusion.materialId];
          const id = (field: string) => `inclusion-${inclusion.id}-${field}`;
          return (
            <div key={inclusion.id} className="mg-item" data-open={open}>
              <button
                type="button"
                className="mg-item-head"
                aria-expanded={open}
                onClick={() => setActiveId(open ? null : inclusion.id)}
              >
                <span
                  className="swatch"
                  style={{ backgroundColor: material?.color ?? 'transparent' }}
                />
                <span className="mg-item-label">{inclusion.label || `Inclusion ${index + 1}`}</span>
                <span className="mg-item-meta mono">
                  r {short(r)}
                  {full ? '' : ` · ${inclusion.startAngle}°→${inclusion.endAngle}°`}
                </span>
              </button>
              {open && (
                <div className="mg-item-body">
                  <div className="field-row">
                    <div className="field">
                      <label htmlFor={id('label')}>Name</label>
                      <input
                        type="text"
                        id={id('label')}
                        value={inclusion.label}
                        onChange={(event) =>
                          updateInclusion(inclusion.id, { label: event.target.value })
                        }
                      />
                    </div>
                    <div className="field">
                      <label htmlFor={id('material')}>Material</label>
                      <select
                        id={id('material')}
                        value={inclusion.materialId}
                        onChange={(event) =>
                          updateInclusion(inclusion.id, { materialId: event.target.value })
                        }
                      >
                        <option value="">Choose…</option>
                        {options}
                      </select>
                    </div>
                  </div>

                  <fieldset className="mg-fieldset">
                    <legend className="field-label">Center{len}</legend>
                    <div className="field-row">
                      <div className="field">
                        <label htmlFor={id('cx')}>x₂</label>
                        <NumberField
                          id={id('cx')}
                          value={inclusion.cx}
                          onChange={(value) => updateInclusion(inclusion.id, { cx: value })}
                        />
                      </div>
                      <div className="field">
                        <label htmlFor={id('cy')}>x₃</label>
                        <NumberField
                          id={id('cy')}
                          value={inclusion.cy}
                          onChange={(value) => updateInclusion(inclusion.id, { cy: value })}
                        />
                      </div>
                    </div>
                    <div className="mg-inline">
                      <button
                        type="button"
                        className="btn"
                        aria-pressed={pickingId === inclusion.id}
                        onClick={() =>
                          setPickingId(pickingId === inclusion.id ? null : inclusion.id)
                        }
                        title="Then click in the view to place the center"
                      >
                        {pickingId === inclusion.id ? 'Click in the view…' : 'Pick in the view'}
                      </button>
                      <button
                        type="button"
                        className="btn"
                        onClick={() =>
                          updateInclusion(inclusion.id, { cx: cellW / 2, cy: cellH / 2 })
                        }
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
                          aria-pressed={inclusion.sizeMode === mode.id}
                          title={mode.title}
                          onClick={() => changeSizeMode(inclusion, mode.id)}
                        >
                          {mode.label}
                        </button>
                      ))}
                    </div>
                    <div className="field">
                      <label htmlFor={id('size')} className="sr-only">
                        {SIZE_MODES.find((m) => m.id === inclusion.sizeMode)?.title}
                      </label>
                      <NumberField
                        id={id('size')}
                        value={inclusion.size}
                        onChange={(value) => updateInclusion(inclusion.id, { size: value })}
                      />
                      <div className="muted mg-hint">
                        {inclusion.sizeMode === 'fraction'
                          ? `Area of the ${full ? 'circle' : 'sector'} / cell area → r = ${short(
                              r
                            )}${lengthUnit ? ' ' + lengthUnit : ''}`
                          : `${inclusion.sizeMode === 'radius' ? 'r' : 'd'}${len} → Vf = ${short(
                              ((sweepOf(inclusion) / 2) * r * r) / (cellW * cellH)
                            )}`}
                      </div>
                    </div>
                  </fieldset>

                  <fieldset className="mg-fieldset">
                    <legend className="field-label">
                      Arc (degrees, from +x₂ counterclockwise)
                    </legend>
                    <div className="field-row">
                      <div className="field">
                        <label htmlFor={id('a0')}>Start</label>
                        <NumberField
                          id={id('a0')}
                          value={inclusion.startAngle}
                          onChange={(value) => updateInclusion(inclusion.id, { startAngle: value })}
                        />
                      </div>
                      <div className="field">
                        <label htmlFor={id('a1')}>End</label>
                        <NumberField
                          id={id('a1')}
                          value={inclusion.endAngle}
                          onChange={(value) => updateInclusion(inclusion.id, { endAngle: value })}
                        />
                      </div>
                    </div>
                    <div className="mg-inline">
                      {ARCS.map((arc) => (
                        <button
                          key={arc.label}
                          type="button"
                          className="mg-chip-light"
                          onClick={() =>
                            updateInclusion(inclusion.id, {
                              startAngle: arc.start,
                              endAngle: arc.end
                            })
                          }
                        >
                          {arc.label}
                        </button>
                      ))}
                    </div>
                  </fieldset>

                  <div className="mg-item-actions">
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        const copy = {
                          ...inclusion,
                          id: generateUuid(),
                          label: `Inclusion ${s.inclusions.length + 1}`
                        };
                        update({ inclusions: [...s.inclusions, copy] });
                        setActiveId(copy.id);
                      }}
                    >
                      <Icon icon="copy" color="currentColor" size="14px" />
                      Duplicate
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        update({
                          inclusions: s.inclusions.filter((inc) => inc.id !== inclusion.id)
                        });
                        setActiveId(null);
                        if (pickingId === inclusion.id) setPickingId(null);
                      }}
                    >
                      <Icon icon="trash" color="currentColor" size="14px" />
                      Delete
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
      <button type="button" className="btn btn-block" onClick={add}>
        + Add inclusion
      </button>
      {s.inclusions.length > 1 && (
        <div className="muted mg-hint">
          Where inclusions overlap, the one lower in the list wins.
        </div>
      )}

      {preview && (
        <div className={heavy ? 'notice notice-warn' : 'muted mg-hint'} role="status">
          {preview.regions} regions; every region edge becomes a mesh line across the whole cell (
          {preview.nx} × {preview.ny} lines): ≈ {preview.subvolumes.toLocaleString('en-US')}{' '}
          subvolumes
          {divisionsByRegion > 1
            ? `, ≈ ${(preview.subvolumes * divisionsByRegion * divisionsByRegion).toLocaleString(
                'en-US'
              )} with ${divisionsByRegion} divisions per region`
            : ''}
          .
          {heavy
            ? ' That is a heavy mesh: a smaller n, the grid, or 1 division per region makes it lighter.'
            : ''}
        </div>
      )}

      {preview && (
        <table
          className="data-table mg-inc-report"
          aria-label="Area of each inclusion: exact target and the rectangles that will be generated"
        >
          <thead>
            <tr>
              <th>Inclusion</th>
              <th className="num">Target</th>
              <th className="num">Rectangles</th>
              <th className="num">Δ</th>
            </tr>
          </thead>
          <tbody>
            {preview.report.map((item) => {
              const deviation = item.target > 0 ? item.achieved / item.target - 1 : 0;
              return (
                <tr
                  key={item.id}
                  data-warn={item.outside || Math.abs(deviation) > 0.05 || undefined}
                >
                  <td>{item.label}</td>
                  <td className="num">{short(item.target)}</td>
                  <td className="num">{short(item.achieved)}</td>
                  <td
                    className="num"
                    title={item.outside ? 'Partly outside the cell (non-periodic direction)' : ''}
                  >
                    {(100 * deviation).toFixed(1)}%{item.outside ? ' ✂' : ''}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {fitted && (
        <p className="muted mg-hint">
          Quadrilaterals that follow each circle, made by the Python package in the browser
          (fvdam.ajustada). Takes one inclusion, with concentric inclusions as rings (e.g. an
          interphase), or two in the hexagonal / centered arrangement (centers half a cell apart in
          both directions, n even). Volume fractions come out exact. Replaces the regions: materials
          go with each subvolume. Python core only for orthotropic phases.
        </p>
      )}
      {errors.length > 0 && s.inclusions.length > 0 && (
        <div role="alert" className="field-error">
          {errors[0]}
        </div>
      )}
      <div className="mg-item-actions">
        <button type="button" className="btn" onClick={onClose}>
          Close
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={errors.length > 0}
          title={
            errors.join('\n') ||
            (fitted
              ? 'Generate the fitted mesh (replaces the regions and the mesh)'
              : 'Replace the regions with the inclusions and the matrix')
          }
          onClick={onGenerate}
        >
          {fitted ? 'Generate fitted mesh' : 'Generate regions'}
        </button>
      </div>
    </div>
  );
}

export default InclusionsEditor;
