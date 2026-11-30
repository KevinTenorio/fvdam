// Aba "Runs": todas as execuções do núcleo deste modelo (Run once e malhas de estudos),
// com comparação lado a lado de duas ou mais.
import { useMemo, useState } from 'react';
import { CONSTANT_KEYS, CONSTANT_LABELS, ConvergenceStudy, FvdamRun } from '../runs/runs.model';
import { downloadText } from './exportResults';
import { storableRun } from '/src/app/App.context';
import { columnFormatter, percent, timeFormatter } from './tableFormat';

const SUPPORT_LABEL: Record<string, string> = {
  central: 'one face',
  edges: 'edges',
  border: 'border',
  none: 'none',
  '': '—'
};
const meshLabel = (run: FvdamRun) =>
  run.mesh.refinement === 'fitted'
    ? `fitted n = ${run.mesh.level}`
    : run.mesh.refinement === 'regions'
    ? `regions, ${run.mesh.level} div.`
    : 'opened .fvt';
const coreLabel = (run: FvdamRun) => (run.core === 'python' ? 'Python' : 'TypeScript');
const periodicityLabel = (run: FvdamRun) =>
  run.periodicity
    ? [run.periodicity.horizontal && 'x₂', run.periodicity.vertical && 'x₃']
        .filter(Boolean)
        .join(', ') || 'none'
    : '—';

export default function RunsTab({
  runs,
  studies,
  currentRunId,
  onOpenRun
}: {
  runs: FvdamRun[];
  studies: ConvergenceStudy[];
  currentRunId: number | undefined;
  onOpenRun: (run: FvdamRun) => void;
}) {
  const [filter, setFilter] = useState<string>('all');
  const [selected, setSelected] = useState<number[]>([]);
  const [deltaMode, setDeltaMode] = useState<'pct' | 'abs'>('pct');
  const studyName = (id: number) => studies.find((s) => s.id === id)?.name ?? `Study ${id}`;
  const shown = runs.filter((run) =>
    filter === 'all'
      ? true
      : filter === 'single'
      ? run.origin.kind === 'single'
      : run.origin.kind === 'study' && String(run.origin.studyId) === filter
  );
  const compared = useMemo(
    () => selected.map((id) => runs.find((r) => r.id === id)).filter(Boolean) as FvdamRun[],
    [selected, runs]
  );
  const toggle = (id: number) =>
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  const base = compared[0];
  // colunas e linhas com as mesmas casas decimais em todas as células
  const fmtTime = timeFormatter(shown.map((r) => r.timeMs));
  const fmtE22 = columnFormatter(shown.map((r) => r.constants.E22));
  const fmtG13 = columnFormatter(shown.map((r) => r.constants.G13));
  const rowFmt = (c: (typeof CONSTANT_KEYS)[number]) =>
    columnFormatter(compared.map((r) => r.constants[c]));

  const differs: { label: string; values: string[] }[] = compared.length
    ? [
        { label: 'Mesh', values: compared.map(meshLabel) },
        {
          label: 'Subvolumes',
          values: compared.map((r) => r.mesh.subvolumes.toLocaleString('en-US'))
        },
        { label: 'Input (hash)', values: compared.map((r) => r.inputHash) },
        { label: 'Materials (hash)', values: compared.map((r) => r.materialsHash) },
        { label: 'Support', values: compared.map((r) => SUPPORT_LABEL[r.support] ?? r.support) },
        { label: 'Periodicity', values: compared.map(periodicityLabel) },
        { label: 'Core', values: compared.map(coreLabel) },
        { label: 'Core details', values: compared.map((r) => r.coreDetails) }
      ]
    : [];

  if (runs.length === 0) {
    return (
      <div className="fv-empty">
        <p>
          No runs yet. Every run of the solver, and every mesh of a convergence study, is listed
          here.
        </p>
      </div>
    );
  }

  return (
    <div className="fv-runs">
      <div className="fv-conv-head">
        <label className="fv-inline-field">
          <span>Show</span>
          <select value={filter} onChange={(event) => setFilter(event.target.value)}>
            <option value="all">All runs ({runs.length})</option>
            {studies.map((s) => (
              <option key={s.id} value={String(s.id)}>
                {s.name} ({s.runIds.length})
              </option>
            ))}
            <option value="single">
              Single runs ({runs.filter((r) => r.origin.kind === 'single').length})
            </option>
          </select>
        </label>
        <span className="fv-conv-meta">
          Tick two or more runs to compare them. Runs are saved with the model (.json).
        </span>
        <span style={{ flex: 1 }} />
        <button
          type="button"
          className="btn"
          onClick={() =>
            downloadText(
              'fvdam-runs.json',
              JSON.stringify({ runs: runs.map(storableRun), studies }, null, 2),
              'application/json'
            )
          }
        >
          Export JSON
        </button>
      </div>

      <section className="panel">
        <div className="fv-table-wrap">
          <table className="data-table fv-runs-table">
            <thead>
              <tr>
                <th scope="col">Compare</th>
                <th scope="col">Run</th>
                <th scope="col">Origin</th>
                <th scope="col">Mesh</th>
                <th scope="col">Subvolumes</th>
                <th scope="col">Core</th>
                <th scope="col">Support</th>
                <th scope="col">Time</th>
                <th scope="col">E₂</th>
                <th scope="col">G₁₃</th>
                <th scope="col">
                  <span className="sr-only">Open</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((run) => (
                <tr
                  key={run.id}
                  data-selected={selected.includes(run.id)}
                  data-current={run.id === currentRunId}
                >
                  <td>
                    <input
                      type="checkbox"
                      checked={selected.includes(run.id)}
                      onChange={() => toggle(run.id)}
                      aria-label={`Compare run ${run.id}`}
                    />
                  </td>
                  <th scope="row">
                    #{run.id}
                    {run.id === currentRunId && <span className="fv-runs-current"> shown</span>}
                  </th>
                  <td>
                    {run.origin.kind === 'study' ? studyName(run.origin.studyId) : 'Run once'}
                  </td>
                  <td>{meshLabel(run)}</td>
                  <td className="mono">{run.mesh.subvolumes.toLocaleString('en-US')}</td>
                  <td>{coreLabel(run)}</td>
                  <td>{SUPPORT_LABEL[run.support] ?? run.support}</td>
                  <td className="mono">{fmtTime(run.timeMs)}</td>
                  <td className="mono">{fmtE22(run.constants.E22)}</td>
                  <td className="mono">{fmtG13(run.constants.G13)}</td>
                  <td>
                    <button type="button" className="link-button" onClick={() => onOpenRun(run)}>
                      Open
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {compared.length >= 2 && base && (
        <section className="panel" aria-labelledby="fv-compare-title">
          <h3 className="panel-title" id="fv-compare-title">
            Compare {compared.map((r) => `#${r.id}`).join(', ')}
            <small>baseline #{base.id}</small>
            <span style={{ flex: 1 }} />
            <label className="fv-inline-field">
              <span>Difference</span>
              <select
                value={deltaMode}
                onChange={(event) => setDeltaMode(event.target.value as 'pct' | 'abs')}
              >
                <option value="pct">%</option>
                <option value="abs">absolute</option>
              </select>
            </label>
            <button type="button" className="btn" onClick={() => setSelected([])}>
              Clear
            </button>
          </h3>
          <div className="fv-compare">
            <div className="fv-table-wrap">
              <table className="data-table fv-conv-table mono">
                <thead>
                  <tr>
                    <th scope="col">Constant</th>
                    {compared.map((r, i) => (
                      <th key={r.id} scope="col">
                        #{r.id}
                        {i > 0 ? '' : ' (base)'}
                      </th>
                    ))}
                    {compared.slice(1).map((r) => (
                      <th key={`d${r.id}`} scope="col">
                        Δ #{r.id}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {CONSTANT_KEYS.map((c) => {
                    const fmt = rowFmt(c);
                    return (
                      <tr key={c}>
                        <th scope="row">{CONSTANT_LABELS[c]}</th>
                        {compared.map((r) => (
                          <td key={r.id}>{fmt(r.constants[c])}</td>
                        ))}
                        {compared.slice(1).map((r) => {
                          const d = r.constants[c] - base.constants[c];
                          const rel = base.constants[c] !== 0 ? d / Math.abs(base.constants[c]) : d;
                          return (
                            <td key={`d${r.id}`}>
                              {deltaMode === 'pct'
                                ? percent(rel, 4, true)
                                : `${d < 0 ? '−' : '+'}${fmt(Math.abs(d))}`}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="fv-differs">
              <strong>What differs between the runs</strong>
              <table className="data-table">
                <tbody>
                  {differs.map((row) => {
                    const same = row.values.every((v) => v === row.values[0]);
                    return (
                      <tr key={row.label} data-differs={!same}>
                        <th scope="row">{row.label}</th>
                        {same ? (
                          <td colSpan={row.values.length}>
                            {row.label === 'Core details'
                              ? row.values[0]
                              : `same · ${row.values[0]}`}
                          </td>
                        ) : (
                          row.values.map((v, i) => <td key={i}>{v}</td>)
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <span className="fv-conv-meta">Rows that differ are highlighted.</span>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
