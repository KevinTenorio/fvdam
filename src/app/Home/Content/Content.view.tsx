// No view fica o que é renderizado pelo componente
// Importa o styles (se tiver) e outros componentes filhos
// É exportado para o controller
import { IContentViewProps } from './Content.model';
import './Content.styles.css';
import { useAppContext } from '/src/app/App.context';
import { AppContext } from '/src/app/App.model';
import { FvdamCore, IElement, Material, PythonRuntimeStatus } from '/src/app/Home/Home.model';
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import materialColor from '/src/commons/materialColor';
import { unitSuffix } from '/src/commons/units';
import { orthotropicFromResults } from '/src/app/Home/MeshGenerator/orthotropic';
import { checkVoigtReuss } from './verification';
import VerificationPanel from './VerificationPanel';
import { buildCsv, buildLatex, downloadText, ExportConstant } from './exportResults';
import ConvergenceDialog from './ConvergenceDialog';
import ConvergenceTab from './ConvergenceTab';
import RunsTab from './RunsTab';
import { FvdamRun } from '/src/app/Home/runs/runs.model';
// carregado só quando a aba abre (traz o KaTeX, ~270 kB)
const StepByStep = lazy(() => import('./StepByStep'));

const CORE_LABELS: Record<FvdamCore, string> = {
  python: 'Python (in browser)',
  typescript: 'TypeScript'
};

const PYTHON_STATUS_TEXT: Record<PythonRuntimeStatus, string> = {
  loading: 'Downloading the Python runtime in the background…',
  ready: 'Python runtime ready',
  error: 'Python runtime unavailable (will retry when you run)'
};

// Notação de Voigt usada pelo núcleo: 1=11, 2=22, 3=33, 4=23, 5=13, 6=12
const VOIGT = ['11', '22', '33', '23', '13', '12'];

// entradas e resumos: até 6 algarismos significativos
const fmtStiffness = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 6 });
const fmtRatio = new Intl.NumberFormat('en-US', { maximumSignificantDigits: 4 });
// coeficientes de Poisson do resultado: sempre 4 casas
const fmtNu = new Intl.NumberFormat('en-US', {
  minimumFractionDigits: 4,
  maximumFractionDigits: 4
});

// Resultados com o mesmo número de casas em toda a tabela, escolhido pela ordem de grandeza
// do maior termo (6 algarismos nele). Funciona em MPa, GPa ou Pa sem perder precisão.
function fixedFormatter(maxAbs: number) {
  const magnitude = maxAbs > 0 ? Math.floor(Math.log10(maxAbs)) : 0;
  const decimals = Math.min(8, Math.max(0, 5 - magnitude));
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
}

function toMatrix(Ch: any): number[][] {
  const data = typeof Ch?.toArray === 'function' ? Ch.toArray() : Ch?.data ?? Ch;
  return (data as any[][]).map((row) => row.map(Number));
}

function copyText(text: string) {
  if (navigator.clipboard) navigator.clipboard.writeText(text).catch(() => undefined);
}

function RunControls({
  onExecute,
  pythonStatus,
  label,
  hasOrthotropic,
  onStudy,
  studyBlocked
}: {
  onExecute: (core: FvdamCore) => void;
  pythonStatus: PythonRuntimeStatus;
  label: string;
  // a célula tem fase ortotrópica: só o núcleo Python resolve
  hasOrthotropic: boolean;
  onStudy: () => void;
  // por que o estudo de convergência não está disponível (null: disponível)
  studyBlocked: string | null;
}) {
  const { setLoading }: AppContext = useAppContext();
  const [core, setCore] = useState<FvdamCore>('python');
  const [menuOpen, setMenuOpen] = useState(false);
  const runOnce = () => {
    setMenuOpen(false);
    setLoading('Executing FVDAM algorithm. This may take a while...');
    onExecute(core);
  };
  useEffect(() => {
    if (hasOrthotropic) setCore('python');
  }, [hasOrthotropic]);
  return (
    <div className="fv-run">
      <div className="field">
        <span className="field-label" id="core-label">
          Solver core
        </span>
        <div className="segmented" role="group" aria-labelledby="core-label">
          {(Object.keys(CORE_LABELS) as FvdamCore[]).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={core === option}
              disabled={option === 'typescript' && hasOrthotropic}
              title={
                option === 'python'
                  ? 'NumPy/SciPy core running in the browser (Pyodide). The first run downloads the Python runtime.'
                  : hasOrthotropic
                  ? 'The TypeScript core reads only isotropic phases.'
                  : 'TypeScript core (mathjs): isotropic phases only, slow for large meshes, and it reports G12 and G13 swapped. Prefer the Python core.'
              }
              onClick={() => setCore(option)}
            >
              {CORE_LABELS[option]}
            </button>
          ))}
        </div>
        {core === 'python' && (
          <span className="fv-status" data-status={pythonStatus}>
            {PYTHON_STATUS_TEXT[pythonStatus]}
          </span>
        )}
        {core === 'typescript' && (
          <span className="fv-status">
            This core reports G12 and G13 swapped; prefer the Python core. It runs in a background
            worker and can be cancelled.
          </span>
        )}
        {hasOrthotropic && (
          <span className="fv-status">The cell has orthotropic phases: Python core only.</span>
        )}
      </div>
      <div className="fv-split">
        <button type="button" className="btn btn-primary btn-lg fv-split-main" onClick={runOnce}>
          {label}
        </button>
        <button
          type="button"
          className="btn btn-primary btn-lg fv-split-toggle"
          aria-label="More run options"
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((open) => !open)}
        >
          ▾
        </button>
        {menuOpen && (
          <div className="fv-split-menu" role="menu">
            <button type="button" role="menuitem" onClick={runOnce}>
              Run once
            </button>
            <button
              type="button"
              role="menuitem"
              disabled={!!studyBlocked}
              title={
                studyBlocked ?? 'Refine the mesh step by step until the constants stop changing'
              }
              onClick={() => {
                setMenuOpen(false);
                onStudy();
              }}
            >
              Convergence study…
            </button>
            {studyBlocked && <span className="fv-split-note">{studyBlocked}</span>}
          </div>
        )}
      </div>
    </div>
  );
}

function ContentView({
  materials,
  nodes,
  elements,
  faces,
  nodesInfo,
  results,
  handleExecuteFvdam,
  elapsedTime,
  meshData,
  pythonStatus,
  inputStale,
  onUseAsMaterial,
  onShowModel,
  convergence
}: IContentViewProps) {
  const { units }: AppContext = useAppContext();
  const len = unitSuffix(units.length);
  const stress = unitSuffix(units.stress);
  const unitSp = units.stress ? ` ${units.stress}` : '';

  const [copied, setCopied] = useState<string | null>(null);
  function copy(what: string, text: string) {
    copyText(text);
    setCopied(what);
    window.setTimeout(() => setCopied(null), 1500);
  }

  const width = nodesInfo.state?.maxX - nodesInfo.state?.minX;
  const height = nodesInfo.state?.maxY - nodesInfo.state?.minY;
  const totalArea = materials.state.reduce((sum, material) => sum + Math.abs(material.area), 0);
  const restrained = faces.state.filter((face) =>
    face.constraints.some((constraint) => constraint === 1)
  ).length;

  const hasOrthotropic = materials.state.some((material) => material.orthotropic);
  // número da próxima fase homogeneizada levada ao modelador (só para o nome)
  const importedCount = useRef(0);

  const res = results.state;
  // resultados resumidos ou passo a passo da formulação
  const [view, setView] = useState<'summary' | 'steps' | 'convergence' | 'runs'>('summary');
  const { runs, studies }: AppContext = useAppContext();
  const hasTabs = !!res || runs.length > 0 || studies.length > 0;
  // diálogo do estudo de convergência; mostra o estudo iniciado nele (id acima deste)
  const [dialog, setDialog] = useState<{ after: number } | null>(null);
  const dialogStudy = dialog
    ? studies.filter((st) => st.id > dialog.after).slice(-1)[0]
    : undefined;
  async function openRun(run: FvdamRun) {
    await convergence.openRun(run);
    setView('summary');
  }
  const C = res ? toMatrix(res.Ch) : null;
  const maxAbs = C ? Math.max(...C.flat().map(Math.abs)) : 0;
  const isZero = (value: number) => Math.abs(value) <= 1e-9 * maxAbs;
  const fmtC = fixedFormatter(maxAbs);

  const constants = res
    ? [
        {
          name: "Young's modulus",
          unit: stress,
          fmt: fmtC,
          items: [
            ['E₁', res.E11],
            ['E₂', res.E22],
            ['E₃', res.E33]
          ]
        },
        {
          name: 'Shear modulus',
          unit: stress,
          fmt: fmtC,
          items: [
            ['G₂₃', res.G23],
            ['G₁₃', res.G13],
            ['G₁₂', res.G12]
          ]
        },
        {
          name: "Poisson's ratio",
          unit: '',
          symbol: 'ν',
          fmt: fmtNu,
          items: [
            ['ν₂₃', res.v23],
            ['ν₁₃', res.v13],
            ['ν₁₂', res.v12]
          ]
        }
      ]
    : [];

  // limites de Voigt e Reuss com as fases e frações desta malha
  const boundsCheck = useMemo(() => {
    if (!res) return null;
    try {
      return checkVoigtReuss(
        materials.state.map((material) => ({ C: toMatrix(material.C), area: material.area })),
        toMatrix(res.Ch)
      );
    } catch {
      return null;
    }
  }, [res, materials.state]);

  // constantes para exportar: símbolo da tela e chave ASCII (E1, nu23, G12...)
  const exportConstants: ExportConstant[] = constants.flatMap((group) =>
    group.items.map(([symbol, value]) => ({
      symbol: symbol as string,
      key: (symbol as string)
        .replace('ν', 'nu')
        .replace(/[₁₂₃]/g, (c) => String('₁₂₃'.indexOf(c) + 1)),
      value: value as number,
      unit: units.stress && group.unit ? units.stress : ''
    }))
  );

  function exportCsv() {
    if (!res || !C) return;
    const csv = buildCsv({
      C,
      constants: exportConstants,
      check: boundsCheck,
      stressUnit: units.stress,
      meta: [
        ['Exported', new Date().toISOString()],
        ['Core', CORE_LABELS[res.core ?? 'typescript']],
        ['Core details', res.coreDetails ?? ''],
        ['Subvolumes', String(elements.state.length)],
        ['Solver time (ms)', elapsedTime.state.toFixed(0)]
      ]
    });
    downloadText('fvdam-results.csv', csv, 'text/csv');
  }

  function copyLatex() {
    if (!C) return;
    const groupFmt = new Map(
      constants.flatMap((group) => group.items.map(([symbol]) => [symbol as string, group.fmt]))
    );
    copy(
      'tex',
      buildLatex({
        C,
        constants: exportConstants,
        formatC: (x) => fmtC.format(x),
        formatConstant: (c) => (groupFmt.get(c.symbol) ?? fmtC).format(c.value),
        isZero,
        stressUnit: units.stress
      })
    );
  }

  return (
    <div id="fvdam-section" className="fv-ws">
      <aside className="fv-rail" aria-label="Analysis inputs">
        <section className="fv-rail-sec" aria-labelledby="fv-cell-title">
          <div className="fv-cell-head">
            <CellThumb elements={elements.state} materials={materials.state} meshData={meshData} />
            <div className="fv-cell-info">
              <h3 className="panel-title" id="fv-cell-title">
                Unit cell
              </h3>
              <dl className="fv-kv fv-kv-tight">
                <dt>Size{len}</dt>
                <dd className="mono">
                  {fmtStiffness.format(width)} × {fmtStiffness.format(height)}
                </dd>
                <dt>Subvolumes</dt>
                <dd className="mono">{elements.state.length}</dd>
                <dt>Nodes</dt>
                <dd className="mono">{nodes.state.length}</dd>
                <dt>Faces</dt>
                <dd className="mono">{faces.state.length}</dd>
                <dt>Restrained</dt>
                <dd className="mono">{restrained}</dd>
              </dl>
            </div>
          </div>
          <button type="button" className="btn btn-block" onClick={onShowModel}>
            ← Back to the model
          </button>
        </section>

        <section className="fv-rail-sec" aria-labelledby="fv-mat-title">
          <h3 className="panel-title" id="fv-mat-title">
            Phases
          </h3>
          <div
            className="fv-bar"
            role="img"
            aria-label={`Volume fractions: ${materials.state
              .map(
                (material) =>
                  `${material.label} ${((Math.abs(material.area) * 100) / totalArea).toFixed(1)}%`
              )
              .join(', ')}`}
          >
            {materials.state.map((material, index) => (
              <span
                key={material.label + index}
                style={{
                  width: `${(Math.abs(material.area) * 100) / totalArea}%`,
                  backgroundColor: materialColor(meshData, index)
                }}
              />
            ))}
          </div>
          <ul className="fv-phase-list">
            {materials.state.map((material, index) => (
              <li key={material.label + index}>
                <span className="fv-phase">
                  <span
                    className="swatch"
                    style={{ backgroundColor: materialColor(meshData, index) }}
                  />
                  {material.label}
                </span>
                <span className="mono">
                  {((Math.abs(material.area) * 100) / totalArea).toFixed(2)}%
                </span>
                <span
                  className="fv-phase-props mono"
                  title={
                    material.orthotropic
                      ? ['E1', 'E2', 'E3', 'ν12', 'ν13', 'ν23', 'G12', 'G13', 'G23']
                          .map(
                            (k, i) =>
                              `${k} = ${fmtStiffness.format(material.orthotropic?.[i] ?? NaN)}`
                          )
                          .join(', ')
                      : undefined
                  }
                >
                  {material.orthotropic
                    ? `orthotropic · E₂ ${fmtStiffness.format(
                        material.orthotropic[1]
                      )}${unitSp} · ν₂₃ ${fmtRatio.format(material.orthotropic[5])}`
                    : `E ${fmtStiffness.format(material.young)}${unitSp} · ν ${fmtRatio.format(
                        material.poisson
                      )}`}
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section className="fv-rail-sec" aria-labelledby="fv-run-title">
          <h3 className="panel-title" id="fv-run-title">
            Solve
          </h3>
          <RunControls
            onExecute={handleExecuteFvdam}
            pythonStatus={pythonStatus}
            label={res ? 'Run again' : 'Run FVDAM'}
            hasOrthotropic={hasOrthotropic}
            onStudy={() => setDialog({ after: studies.reduce((m, st) => Math.max(m, st.id), 0) })}
            studyBlocked={
              convergence.progress
                ? 'A study is running.'
                : convergence.refiner
                ? null
                : inputStale
                ? 'The model changed after it was sent: send it again first.'
                : 'Needs a mesh from the modeler (an opened .fvt cannot be refined).'
            }
          />
        </section>

        {res && (
          <section className="fv-rail-sec" aria-labelledby="fv-runinfo-title">
            <h3 className="panel-title" id="fv-runinfo-title">
              Run
            </h3>
            <dl className="fv-kv">
              <dt>Core</dt>
              <dd>{CORE_LABELS[res.core ?? 'typescript']}</dd>
              {res.coreDetails && (
                <>
                  <dt>Details</dt>
                  <dd className="fv-details">{res.coreDetails}</dd>
                </>
              )}
              <dt>Solver time</dt>
              <dd className="mono">{elapsedTime.state.toFixed(0)} ms</dd>
            </dl>
            {res.core === 'python' && (
              <button
                type="button"
                className="btn btn-block"
                title="Adds these effective properties to the modeler as an orthotropic material, to use in the next homogenization step."
                onClick={() => {
                  importedCount.current += 1;
                  onUseAsMaterial({
                    label: `Homogenized phase ${importedCount.current}`,
                    orthotropic: orthotropicFromResults(res)
                  });
                }}
              >
                Use as orthotropic material
              </button>
            )}
            <button
              type="button"
              className="btn btn-block"
              title="The model, every run and the run shown here, in one .json. Open it to come back straight to these results."
              onClick={convergence.downloadSession}
            >
              Download model and results (.json)
            </button>
            <button
              type="button"
              className="btn btn-block"
              title="C*, engineering constants and the bounds check in full precision"
              onClick={exportCsv}
            >
              Download table (.csv)
            </button>
            <button
              type="button"
              className="btn btn-block"
              title="C* and the engineering constants as booktabs tables, with the decimals shown on screen"
              onClick={copyLatex}
            >
              {copied === 'tex' ? 'LaTeX copied' : 'Copy LaTeX tables'}
            </button>
          </section>
        )}
      </aside>

      <main className="fv-main" aria-label="FVDAM results">
        <h2 className="sr-only">FVDAM homogenization</h2>
        {inputStale && (
          <div role="status" className="notice notice-warn">
            The model changed after it was sent. This workspace still shows the mesh that was sent
            {res ? ' and its results' : ''}: use <strong>Send to FVDAM</strong> again to solve the
            current model.
          </div>
        )}

        {!hasTabs ? (
          <div className="fv-empty">
            <p>
              Choose the solver core and run FVDAM to compute the effective stiffness C* of this
              cell.
            </p>
          </div>
        ) : (
          <>
            <div className="segmented fv-view-tabs" role="tablist" aria-label="Results view">
              <button
                type="button"
                role="tab"
                aria-selected={view === 'summary'}
                aria-pressed={view === 'summary'}
                disabled={!res}
                onClick={() => setView('summary')}
              >
                Results
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={view === 'steps'}
                aria-pressed={view === 'steps'}
                disabled={res?.core !== 'python'}
                title={
                  res?.core === 'python'
                    ? 'Walk through the formulation with the intermediate values of each step'
                    : 'Available for runs with the Python core'
                }
                onClick={() => setView('steps')}
              >
                Step by step
              </button>
              {studies.length > 0 && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={view === 'convergence'}
                  aria-pressed={view === 'convergence'}
                  onClick={() => setView('convergence')}
                >
                  Convergence
                </button>
              )}
              <button
                type="button"
                role="tab"
                aria-selected={view === 'runs'}
                aria-pressed={view === 'runs'}
                onClick={() => setView('runs')}
              >
                Runs ({runs.length})
              </button>
            </div>

            {view === 'convergence' && studies.length > 0 ? (
              <ConvergenceTab
                studies={studies}
                runs={runs}
                running={convergence.progress !== null}
                onOpenRun={openRun}
              />
            ) : view === 'runs' ? (
              <RunsTab
                runs={runs}
                studies={studies}
                currentRunId={res?.runId}
                onOpenRun={openRun}
              />
            ) : !res || !C ? (
              <div className="fv-empty">
                <p>Run FVDAM, or open a run from the Runs tab, to see its results here.</p>
              </div>
            ) : view === 'steps' && res.core === 'python' ? (
              <div id="fvdam-steps">
                <Suspense fallback={<p className="fv-status">Loading the step-by-step view…</p>}>
                  <StepByStep
                    fvtText={res.fvtText}
                    nSubvolumes={elements.state.length}
                    stressUnit={units.stress}
                    phaseColors={materials.state.map((_, index) => materialColor(meshData, index))}
                  />
                </Suspense>
              </div>
            ) : (
              <div id="fvdam-results" className="fv-results-grid">
                <section className="panel" aria-labelledby="fv-c-title">
                  <h3 className="panel-title" id="fv-c-title">
                    Effective stiffness C*
                    <small>{units.stress ? `${units.stress}, ` : ''}Voigt notation</small>
                    <span style={{ flex: 1 }} />
                    <button
                      type="button"
                      className="btn"
                      onClick={() => copy('C', C.map((row) => row.join('\t')).join('\n'))}
                      title="Copy the 6×6 matrix (tab-separated, full precision)"
                    >
                      {copied === 'C' ? 'Copied' : 'Copy matrix'}
                    </button>
                  </h3>
                  <div className="fv-table-wrap">
                    <table className="fv-matrix mono">
                      <thead>
                        <tr>
                          <th aria-label="Row" />
                          {VOIGT.map((index) => (
                            <th key={index} scope="col">
                              {index}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {C.map((row, i) => (
                          <tr key={i}>
                            <th scope="row">{VOIGT[i]}</th>
                            {row.map((value, j) => (
                              <td
                                key={j}
                                data-diag={i === j}
                                data-zero={isZero(value)}
                                title={`C*${VOIGT[i]}${VOIGT[j]} = ${value}`}
                              >
                                {isZero(value) ? '0' : fmtC.format(value)}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>

                <section className="panel" aria-labelledby="fv-eng-title">
                  <h3 className="panel-title" id="fv-eng-title">
                    Engineering constants
                    <span style={{ flex: 1 }} />
                    <button
                      type="button"
                      className="btn"
                      title="Copy the constants (tab-separated, full precision)"
                      onClick={() =>
                        copy(
                          'eng',
                          constants
                            .flatMap((group) =>
                              group.items.map(([symbol, value]) => `${symbol}\t${value}`)
                            )
                            .join('\n')
                        )
                      }
                    >
                      {copied === 'eng' ? 'Copied' : 'Copy'}
                    </button>
                  </h3>
                  <div className="fv-constants">
                    {constants.map((group) => (
                      <div key={group.name} className="fv-const-group">
                        <div className="field-label">
                          {group.name}
                          <span className="unit">{group.unit}</span>
                        </div>
                        <dl className="fv-kv">
                          {group.items.map(([symbol, value]) => (
                            <div key={symbol as string} style={{ display: 'contents' }}>
                              <dt>
                                <span className="sym">{(symbol as string).charAt(0)}</span>
                                <sub>{(symbol as string).slice(1)}</sub>
                              </dt>
                              <dd className="mono">{group.fmt.format(value as number)}</dd>
                            </div>
                          ))}
                        </dl>
                      </div>
                    ))}
                  </div>
                </section>

                {boundsCheck && (
                  <VerificationPanel
                    check={boundsCheck}
                    format={(x) => (isZero(x) ? '0' : fmtC.format(x))}
                    unitLabel={units.stress}
                    swappedShear={res.core !== 'python'}
                  />
                )}
              </div>
            )}
          </>
        )}
      </main>
      {dialog && convergence.refiner && (
        <ConvergenceDialog
          refiner={convergence.refiner}
          progress={convergence.progress}
          study={dialogStudy}
          runs={runs}
          onRun={(settings) => {
            setDialog({ after: studies.reduce((m, st) => Math.max(m, st.id), 0) });
            convergence.run(settings);
          }}
          onCancel={convergence.cancel}
          onClose={() => setDialog(null)}
          onShowResults={() => {
            setDialog(null);
            setView('convergence');
          }}
        />
      )}
    </div>
  );
}

// miniatura da célula: subvolumes pintados pela fase, x₃ para cima
function CellThumb({
  elements,
  materials,
  meshData
}: {
  elements: IElement[];
  materials: Material[];
  meshData: any;
}) {
  const polys = useMemo(() => {
    if (elements.length === 0) return null;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    elements.forEach((element) =>
      element.nodes.forEach((node) => {
        minX = Math.min(minX, node.x);
        maxX = Math.max(maxX, node.x);
        minY = Math.min(minY, node.y);
        maxY = Math.max(maxY, node.y);
      })
    );
    const w = maxX - minX || 1;
    const h = maxY - minY || 1;
    const indexById = new Map(materials.map((material, index) => [material.id, index]));
    return {
      w,
      h,
      items: elements.map((element) => ({
        id: element.id,
        points: element.nodes.map((node) => `${node.x - minX},${maxY - node.y}`).join(' '),
        color: materialColor(meshData, indexById.get(element.material?.id) ?? 0)
      }))
    };
  }, [elements, materials, meshData]);
  if (!polys) return null;
  const size = 96;
  const scale = size / Math.max(polys.w, polys.h);
  return (
    <svg
      className="fv-thumb"
      width={polys.w * scale}
      height={polys.h * scale}
      viewBox={`0 0 ${polys.w} ${polys.h}`}
      role="img"
      aria-label="Unit cell, subvolumes colored by phase"
    >
      {polys.items.map((p) => (
        <polygon key={p.id} points={p.points} fill={p.color} />
      ))}
    </svg>
  );
}

export default ContentView;
