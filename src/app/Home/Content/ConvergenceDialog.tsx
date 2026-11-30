// Diálogo do estudo de convergência: configura, acompanha e leva aos resultados.
import { useEffect, useRef, useState } from 'react';
import {
  ConvergenceStudy,
  FvdamRun,
  MeshRefiner,
  StudyProgress,
  StudySettings
} from '../runs/runs.model';
import { PARAM_LABEL } from './ConvergenceTab';
import { timeFormatter } from './tableFormat';

export default function ConvergenceDialog({
  refiner,
  progress,
  study,
  runs,
  onRun,
  onCancel,
  onClose,
  onShowResults
}: {
  refiner: MeshRefiner;
  progress: StudyProgress | null;
  study: ConvergenceStudy | undefined; // o estudo iniciado por este diálogo
  runs: FvdamRun[];
  onRun: (settings: StudySettings) => void;
  onCancel: () => void;
  onClose: () => void;
  onShowResults: () => void;
}) {
  const p = PARAM_LABEL[refiner.refinement];
  const [start, setStart] = useState(String(refiner.level));
  const [criterion, setCriterion] = useState('0.1');
  const [maxMeshes, setMaxMeshes] = useState('5');
  const [maxSubvolumes, setMaxSubvolumes] = useState('30000');
  const [maxTime, setMaxTime] = useState('120');
  const [stopWhenConverged, setStopWhenConverged] = useState(true);
  const dialogRef = useRef<HTMLDivElement>(null);
  const running = progress !== null;
  useEffect(() => dialogRef.current?.focus(), []);

  const num = (s: string) => Number(s.replace(/[\s,]/g, ''));
  const errors: string[] = [];
  if (!(Number.isInteger(num(start)) && num(start) >= 1))
    errors.push(`Start ${p} must be a whole number ≥ 1.`);
  if (!(num(criterion) > 0 && num(criterion) < 100))
    errors.push('The criterion must be between 0 and 100%.');
  if (!(Number.isInteger(num(maxMeshes)) && num(maxMeshes) >= 2 && num(maxMeshes) <= 8))
    errors.push('Use 2 to 8 meshes.');
  if (!(num(maxSubvolumes) >= 1)) errors.push('Set a subvolume limit.');
  if (!(num(maxTime) > 0)) errors.push('Set a time limit.');
  const periodicBoth = refiner.periodicity.horizontal && refiner.periodicity.vertical;
  const supportWarning =
    refiner.refinement === 'regions' &&
    periodicBoth &&
    (refiner.support === 'edges' || refiner.support === 'border');

  const studyRuns = study
    ? (study.runIds.map((id) => runs.find((r) => r.id === id)).filter(Boolean) as FvdamRun[])
    : [];
  const a = study?.analysis;
  const fmtTime = timeFormatter(studyRuns.map((r) => r.timeMs));
  const finished = study && study.status !== 'running' && !running;

  return (
    <div
      className="fv-modal-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && !running && onClose()}
    >
      <div
        className="fv-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="fv-conv-dialog-title"
        tabIndex={-1}
        ref={dialogRef}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !running) onClose();
        }}
      >
        <div className="fv-modal-head">
          <h3 id="fv-conv-dialog-title">Convergence study</h3>
          <span className="fv-conv-meta">
            {refiner.refinement === 'fitted' ? 'Fitted mesh' : 'Region mesh'} · current {p} ={' '}
            {refiner.level}
          </span>
        </div>
        <div className="fv-modal-body">
          <form
            className="fv-modal-form"
            onSubmit={(e) => {
              e.preventDefault();
              if (errors.length === 0 && !running)
                onRun({
                  refinement: refiner.refinement,
                  start: num(start),
                  ratio: 2,
                  criterion: num(criterion) / 100,
                  maxMeshes: num(maxMeshes),
                  maxSubvolumes: num(maxSubvolumes),
                  maxTimeS: num(maxTime),
                  stopWhenConverged
                });
            }}
          >
            <p className="fv-conv-meta">
              Each mesh doubles {p === 'n' ? 'n' : 'the divisions per region'} and is solved with
              the Python core. Every mesh is kept as a run.
            </p>
            <div className="fv-modal-grid">
              <label className="field">
                <span className="field-label">Start {p}</span>
                <input
                  value={start}
                  onChange={(e) => setStart(e.target.value)}
                  disabled={running}
                  inputMode="numeric"
                />
              </label>
              <label className="field">
                <span className="field-label">Criterion (%)</span>
                <input
                  value={criterion}
                  onChange={(e) => setCriterion(e.target.value)}
                  disabled={running}
                  inputMode="decimal"
                />
              </label>
              <label className="field">
                <span className="field-label">Max meshes</span>
                <input
                  value={maxMeshes}
                  onChange={(e) => setMaxMeshes(e.target.value)}
                  disabled={running}
                  inputMode="numeric"
                />
              </label>
              <label className="field">
                <span className="field-label">Max subvolumes</span>
                <input
                  value={maxSubvolumes}
                  onChange={(e) => setMaxSubvolumes(e.target.value)}
                  disabled={running}
                  inputMode="numeric"
                />
              </label>
              <label className="field">
                <span className="field-label">Max time (s)</span>
                <input
                  value={maxTime}
                  onChange={(e) => setMaxTime(e.target.value)}
                  disabled={running}
                  inputMode="decimal"
                />
              </label>
            </div>
            <label className="check">
              <input
                type="checkbox"
                checked={stopWhenConverged}
                onChange={(e) => setStopWhenConverged(e.target.checked)}
                disabled={running}
              />
              Stop at the first mesh that passes, plus one to confirm it
            </label>
            <p className="fv-conv-meta">
              Criterion: the largest relative change of any constant between successive meshes. A
              mesh has converged when the next one changes every constant by less than this.
            </p>
            {supportWarning && (
              <p className="notice notice-warn">
                This cell is periodic in x₂ and x₃ but restrained at the {refiner.support}: that
                support changes the result. Restraining one face (Central) gives the periodic
                solution.
              </p>
            )}
            {errors.length > 0 && <p className="notice notice-error">{errors.join(' ')}</p>}
            <button
              type="submit"
              className="btn btn-primary"
              disabled={running || errors.length > 0}
            >
              {study ? 'Run another study' : 'Run study'}
            </button>
          </form>
          <div className="fv-modal-progress">
            <strong>Progress</strong>
            {!study && <p className="fv-conv-meta">The meshes appear here as they are solved.</p>}
            {study && (
              <ol className="fv-progress-list mono">
                {studyRuns.map((run, i) => {
                  const m = a?.maior_variacao[i];
                  const passed = a?.convergida === i;
                  return (
                    <li key={run.id} data-ok={passed}>
                      <span>
                        {p} = {run.mesh.level}
                      </span>
                      <span>{run.mesh.subvolumes.toLocaleString('en-US')}</span>
                      <span>{fmtTime(run.timeMs)}</span>
                      <span>
                        {m ? `${Math.abs(100 * m.valor).toFixed(2)}%` : '—'}
                        {passed ? ' ✓' : ''}
                      </span>
                    </li>
                  );
                })}
                {progress && (
                  <li data-running="true">
                    <span>
                      {p} = {progress.level}
                    </span>
                    <span>{progress.subvolumes?.toLocaleString('en-US') ?? '…'}</span>
                    <span>{progress.phase === 'meshing' ? 'meshing…' : 'solving…'}</span>
                    <span />
                  </li>
                )}
              </ol>
            )}
            {study && (
              <p className="fv-conv-meta">
                Last column: largest change from the previous mesh. ✓ marks the converged mesh.
              </p>
            )}
            {finished && (
              <p
                className={
                  study.status === 'converged' ? 'fv-conv-verdict-sm' : 'notice notice-warn'
                }
              >
                {study.status === 'converged' && a?.convergida != null
                  ? `Converged at ${p} = ${a.niveis[a.convergida]}.`
                  : `${study.status === 'cancelled' ? 'Cancelled' : 'Not converged'}${
                      study.stopReason ? `: ${study.stopReason}` : ''
                    }.`}
              </p>
            )}
          </div>
        </div>
        <div className="fv-modal-foot">
          {running ? (
            <button type="button" className="btn btn-danger-outline" onClick={onCancel}>
              Cancel after this mesh
            </button>
          ) : (
            <button type="button" className="btn" onClick={onClose}>
              Close
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            disabled={!finished || studyRuns.length === 0}
            onClick={onShowResults}
          >
            Show results
          </button>
        </div>
      </div>
    </div>
  );
}
