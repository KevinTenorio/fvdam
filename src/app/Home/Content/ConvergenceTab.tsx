// Aba "Convergence": resultado de um estudo de convergência de malha (tabela por malha,
// malha convergida em verde, Richardson, gráficos e indicadores de simetria).
import { useMemo, useState } from 'react';
import {
  CONSTANT_KEYS,
  CONSTANT_LABELS,
  ConstantKey,
  ConvergenceStudy,
  FvdamRun
} from '../runs/runs.model';
import ConvergenceChart from './ConvergenceChart';
import { downloadText } from './exportResults';
import { storableRun } from '/src/app/App.context';
import { columnFormatter, percent, timeFormatter } from './tableFormat';

const pct = (x: number, digits = 2) => `${x >= 0 ? '+' : '−'}${Math.abs(100 * x).toFixed(digits)}%`;
const absPct = (x: number) => {
  const v = Math.abs(100 * x);
  return `${v < 0.01 ? v.toFixed(3) : v.toFixed(2)}%`;
};
const seconds = (ms: number) =>
  ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;

export const PARAM_LABEL = { fitted: 'n', regions: 'divisions' } as const;

export function studyCsv(study: ConvergenceStudy, runs: FvdamRun[]) {
  const a = study.analysis;
  const p = PARAM_LABEL[study.settings.refinement];
  const rows: (string | number)[][] = [
    ['Study', study.name],
    ['Refinement', `${study.settings.refinement} mesh, ${p} x ${study.settings.ratio}`],
    ['Criterion', `max relative change between successive meshes < ${study.settings.criterion}`],
    ['Status', study.status],
    ['Converged mesh', a?.convergida != null ? `${p} = ${a.niveis[a.convergida]}` : ''],
    ['Core', runs[0]?.coreDetails ?? ''],
    ['Support', runs[0]?.support ?? ''],
    [],
    ['Run', p, 'Subvolumes', 'Time (ms)', 'Input hash', ...CONSTANT_KEYS, 'Max change', 'At']
  ];
  runs.forEach((run, i) => {
    const m = a?.maior_variacao[i];
    rows.push([
      run.id,
      run.mesh.level ?? '',
      run.mesh.subvolumes,
      Math.round(run.timeMs),
      run.inputHash,
      ...CONSTANT_KEYS.map((k) => run.constants[k]),
      m ? m.valor : '',
      m ? m.constante : ''
    ]);
  });
  if (a?.extrapolado && a.trio) {
    rows.push([
      'Richardson',
      a.trio.map((i) => a.niveis[i]).join('-'),
      '',
      '',
      '',
      ...CONSTANT_KEYS.map((k) => a.extrapolado?.[k] ?? '')
    ]);
    rows.push(['Observed order p', '', '', '', '', ...CONSTANT_KEYS.map((k) => a.ordem[k] ?? '')]);
  }
  return rows.map((r) => r.join(',')).join('\n') + '\n';
}

export default function ConvergenceTab({
  studies,
  runs,
  running,
  onOpenRun
}: {
  studies: ConvergenceStudy[];
  runs: FvdamRun[];
  running: boolean;
  onOpenRun: (run: FvdamRun) => void;
}) {
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [allCharts, setAllCharts] = useState(false);
  const study = studies.find((s) => s.id === selectedId) ?? studies[studies.length - 1];
  const studyRuns = useMemo(
    () =>
      study
        ? (study.runIds.map((id) => runs.find((r) => r.id === id)).filter(Boolean) as FvdamRun[])
        : [],
    [study, runs]
  );
  if (!study) return null;
  const a = study.analysis;
  const p = PARAM_LABEL[study.settings.refinement];
  const k = a?.convergida;
  const converged = k != null && study.status !== 'running';

  // constantes que mais demoraram (maior variação no último passo) primeiro
  const order: ConstantKey[] = (() => {
    const lastVar = a?.variacao[a.variacao.length - 1];
    if (!lastVar) return [...CONSTANT_KEYS];
    return [...CONSTANT_KEYS].sort((x, y) => Math.abs(lastVar[y]) - Math.abs(lastVar[x]));
  })();
  const charted = allCharts ? order : order.slice(0, 3);
  const pRange = a?.ordem_faixa;
  // cada coluna com as mesmas casas em todas as linhas (Richardson incluído)
  const columnFmt = Object.fromEntries(
    CONSTANT_KEYS.map((c) => [
      c,
      columnFormatter([
        ...studyRuns.map((r) => r.constants[c]),
        ...(a?.extrapolado ? [a.extrapolado[c]] : [])
      ])
    ])
  ) as Record<ConstantKey, (x: number) => string>;
  const fmtTime = timeFormatter(studyRuns.map((r) => r.timeMs));
  const maxDevExtrap =
    converged && a?.dif_extrapolado
      ? Math.max(...Object.values(a.dif_extrapolado[k as number]).map(Math.abs))
      : null;

  return (
    <div className="fv-conv">
      <div className="fv-conv-head">
        {studies.length > 1 && (
          <label className="fv-inline-field">
            <span>Study</span>
            <select
              value={study.id}
              onChange={(event) => setSelectedId(Number(event.target.value))}
            >
              {studies.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <span className="fv-conv-meta">
          {study.settings.refinement === 'fitted' ? 'Fitted mesh' : 'Region mesh'}, {p} ×{' '}
          {study.settings.ratio} · criterion {absPct(study.settings.criterion)} between successive
          meshes · {seconds(study.totalMs)}
        </span>
        <span style={{ flex: 1 }} />
        {converged && studyRuns[k as number] && (
          <button
            type="button"
            className="btn"
            onClick={() => onOpenRun(studyRuns[k as number])}
            title="Makes the converged mesh the model's mesh and shows its results"
          >
            Open the converged mesh ({p} = {a?.niveis[k as number]})
          </button>
        )}
        <button
          type="button"
          className="btn"
          onClick={() =>
            downloadText(
              `${study.name.replace(/\s+/g, '-').toLowerCase()}.csv`,
              studyCsv(study, studyRuns),
              'text/csv'
            )
          }
        >
          Export CSV
        </button>
        <button
          type="button"
          className="btn"
          onClick={() =>
            downloadText(
              `${study.name.replace(/\s+/g, '-').toLowerCase()}.json`,
              JSON.stringify({ study, runs: studyRuns.map(storableRun) }, null, 2),
              'application/json'
            )
          }
        >
          Export JSON
        </button>
      </div>

      {study.status === 'running' || running ? (
        <div role="status" className="notice notice-info">
          Running… {studyRuns.length} mesh{studyRuns.length === 1 ? '' : 'es'} solved so far.
        </div>
      ) : converged ? (
        <div role="status" className="fv-conv-verdict">
          <strong>
            Converged at {p} = {a?.niveis[k as number]} (
            {a?.n_subvolumes[k as number].toLocaleString('en-US')} subvolumes)
          </strong>
          <span>
            {p} = {a?.niveis[(k as number) + 1]} changes every constant by less than{' '}
            {absPct(study.settings.criterion)}
            {pRange ? ` · observed order p ≈ ${pRange[0].toFixed(1)}–${pRange[1].toFixed(1)}` : ''}
            {maxDevExtrap != null
              ? ` · within ${absPct(maxDevExtrap)} of the extrapolated value`
              : ''}
          </span>
        </div>
      ) : (
        <div role="status" className="notice notice-warn">
          <strong>
            {study.status === 'cancelled'
              ? 'Cancelled'
              : study.status === 'failed'
              ? 'Failed'
              : 'Not converged'}
          </strong>
          {study.stopReason ? `: ${study.stopReason}.` : '.'}
          {studyRuns.length >= 3 && ' The extrapolated values use the last three meshes.'}
        </div>
      )}

      <section className="panel">
        <div className="fv-table-wrap">
          <table className="data-table fv-conv-table mono">
            <thead>
              <tr>
                <th scope="col">Run</th>
                <th scope="col">{p}</th>
                <th scope="col">Subvolumes</th>
                <th scope="col">Time</th>
                {CONSTANT_KEYS.map((c) => (
                  <th key={c} scope="col">
                    {CONSTANT_LABELS[c]}
                  </th>
                ))}
                <th scope="col">Max change</th>
              </tr>
            </thead>
            <tbody>
              {studyRuns.map((run, i) => {
                const m = a?.maior_variacao[i];
                const isConverged = converged && i === k;
                return (
                  <tr key={run.id} data-converged={isConverged}>
                    <th scope="row">
                      <button
                        type="button"
                        className="link-button"
                        onClick={() => onOpenRun(run)}
                        title="Open this run in Results"
                      >
                        #{run.id}
                      </button>
                      {isConverged && <span className="fv-conv-check"> ✓</span>}
                    </th>
                    <td>{run.mesh.level}</td>
                    <td>{run.mesh.subvolumes.toLocaleString('en-US')}</td>
                    <td>{fmtTime(run.timeMs)}</td>
                    {CONSTANT_KEYS.map((c) => (
                      <td key={c}>{columnFmt[c](run.constants[c])}</td>
                    ))}
                    <td>{m ? `${percent(m.valor, 2)} ${CONSTANT_LABELS[m.constante]}` : '—'}</td>
                  </tr>
                );
              })}
              {a?.extrapolado && a.trio && (
                <tr className="fv-conv-richardson">
                  <th scope="row">Richardson</th>
                  <td colSpan={3}>{a.trio.map((i) => a.niveis[i]).join('-')}</td>
                  {CONSTANT_KEYS.map((c) => (
                    <td
                      key={c}
                      title={
                        a.ordem[c] != null
                          ? `observed order p = ${(a.ordem[c] as number).toFixed(2)}`
                          : 'no order: the value does not change or oscillates'
                      }
                    >
                      {columnFmt[c](a.extrapolado?.[c] as number)}
                    </td>
                  ))}
                  <td>{pRange ? `p ${pRange[0].toFixed(1)}–${pRange[1].toFixed(1)}` : ''}</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {studyRuns.length >= 2 && (
        <>
          <div className="fv-conv-charts-head">
            <strong>Constant vs subvolumes (log)</strong>
            <span className="fv-conv-legend">
              <span className="fv-key fv-key-line" /> FVDAM
              <span className="fv-key fv-key-dash" /> extrapolated
              <span className="fv-key fv-key-ok" /> converged mesh
            </span>
            <span style={{ flex: 1 }} />
            <label className="fv-inline-field">
              <span>Show</span>
              <select
                value={allCharts ? 'all' : 'slowest'}
                onChange={(event) => setAllCharts(event.target.value === 'all')}
              >
                <option value="slowest">Slowest to converge (3)</option>
                <option value="all">All constants (9)</option>
              </select>
            </label>
          </div>
          <div className="fv-conv-charts">
            {charted.map((c) => (
              <ConvergenceChart
                key={c}
                label={CONSTANT_LABELS[c]}
                subvolumes={studyRuns.map((r) => r.mesh.subvolumes)}
                values={studyRuns.map((r) => r.constants[c])}
                extrapolated={a?.extrapolado?.[c]}
                convergedIndex={converged ? k : null}
                format={columnFmt[c]}
              />
            ))}
            {a && a.simetria.length > 0 && (
              <div className="fv-conv-sym">
                <strong>Symmetry indicators</strong>
                <span className="fv-conv-sym-note">
                  Should tend to zero only if the cell has that symmetry.
                </span>
                {Object.keys(a.simetria[0]).map((key) => (
                  <span key={key} className="mono">
                    {key
                      .replace('E22/E33', 'E₂/E₃ − 1')
                      .replace('G12/G13', 'G₁₂/G₁₃ − 1')
                      .replace('G23 isotropia transversal', 'G₂₃/[E₂/2(1+ν₂₃)] − 1')}
                    : {pct(a.simetria[0][key], 3)} →{' '}
                    {pct(a.simetria[a.simetria.length - 1][key], 3)}
                  </span>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
