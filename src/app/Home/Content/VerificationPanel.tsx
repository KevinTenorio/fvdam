// Cartão de verificação dos resultados: C* contra os limites de Voigt e Reuss das fases.
import { BoundRow, BoundsCheck } from './verification';

const STATUS_TEXT: Record<BoundRow['status'], string> = {
  inside: 'within',
  'on-bound': 'on bound',
  outside: 'outside'
};

function fmtExcess(x: number) {
  const pct = Math.abs(x) * 100;
  if (pct >= 1e4) return x < 0 ? 'far below' : 'far above';
  const s = pct >= 1 ? pct.toFixed(1) : pct >= 0.01 ? pct.toFixed(2) : pct.toExponential(1);
  return `${x < 0 ? '−' : '+'}${s}%`;
}

function Position({ row }: { row: BoundRow }) {
  // barra de 0 (Reuss) a 1 (Voigt); fora dela, o marcador fica preso na ponta
  const p = Number.isNaN(row.position) ? 0.5 : Math.min(1, Math.max(0, row.position));
  return (
    <span className="fv-bound-bar" aria-hidden="true">
      <span
        className="fv-bound-mark"
        data-status={row.status}
        style={{ left: `calc(${(p * 100).toFixed(1)}% - 4px)` }}
      />
    </span>
  );
}

function Rows({
  title,
  rows,
  format
}: {
  title: string;
  rows: BoundRow[];
  format: (x: number) => string;
}) {
  return (
    <>
      <tr className="fv-bound-group">
        <th scope="rowgroup" colSpan={6}>
          {title}
        </th>
      </tr>
      {rows.map((row) => (
        <tr key={row.key} data-status={row.status}>
          <th scope="row">{row.label}</th>
          <td className="mono">{format(row.lower)}</td>
          <td className="mono fv-bound-value">{format(row.value)}</td>
          <td className="mono">{format(row.upper)}</td>
          <td>
            <Position row={row} />
          </td>
          <td className="fv-bound-status" data-status={row.status}>
            {row.status === 'outside' ? fmtExcess(row.excess) : STATUS_TEXT[row.status]}
          </td>
        </tr>
      ))}
    </>
  );
}

export default function VerificationPanel({
  check,
  format,
  unitLabel,
  swappedShear
}: {
  check: BoundsCheck;
  format: (x: number) => string;
  unitLabel: string;
  // núcleo TypeScript: devolve G12 e G13 trocados
  swappedShear: boolean;
}) {
  const outside = [...check.stiffness, ...check.moduli].filter((r) => r.status === 'outside');
  const ok = check.matrixStatus === 'inside' && outside.length === 0;
  return (
    <section className="panel fv-verify" aria-labelledby="fv-verify-title">
      <h3 className="panel-title" id="fv-verify-title">
        Verification
        <small>Voigt–Reuss bounds{unitLabel ? `, ${unitLabel}` : ''}</small>
        <span style={{ flex: 1 }} />
        <span className="fv-verify-badge" data-ok={ok}>
          {ok ? '✓ Within bounds' : '! Outside bounds'}
        </span>
      </h3>
      <p className="fv-verify-text">
        {check.singlePhase
          ? 'The cell has one phase: both bounds equal its stiffness, so C* must reproduce it.'
          : 'With the phase volume fractions of this mesh, the exact C* of any perfectly bonded microstructure lies between the Reuss (uniform stress) and Voigt (uniform strain) estimates.'}{' '}
        {ok
          ? 'This result satisfies the bounds in the matrix sense (C_R ≤ C* ≤ C_V) and component by component.'
          : 'This result does not. FVDAM is not a variational method, but a converged result of a periodic cell should satisfy them: check supports placed on a non-periodic direction (they set the stiffness in that direction) and mesh refinement.'}
      </p>
      {swappedShear && (
        <p className="notice notice-warn">
          This run used the TypeScript core, which reports G₁₂ and G₁₃ swapped: the 13 and 12 rows
          below inherit that swap. Run the Python core for a reliable check.
        </p>
      )}
      <div className="fv-table-wrap">
        <table className="data-table fv-bound-table">
          <thead>
            <tr>
              <th scope="col">Quantity</th>
              <th scope="col">Reuss (lower)</th>
              <th scope="col">FVDAM</th>
              <th scope="col">Voigt (upper)</th>
              <th scope="col">Position</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            <Rows title="Diagonal of C*" rows={check.stiffness} format={format} />
            <Rows title="Moduli (from S* = C*⁻¹)" rows={check.moduli} format={format} />
          </tbody>
        </table>
      </div>
      <p className="fv-verify-note">
        Matrix check: smallest eigenvalue of C_V − C* is {check.minEigUpper.toExponential(2)} and of
        C* − C_R is {check.minEigLower.toExponential(2)} (relative to max |C*ᵢⱼ|; tolerance −1e−6).
        A value at a bound is expected in some cases: laminates in the stacking direction, and cells
        with two isotropic phases, which always meet the Voigt bound in one combined normal strain
        (ε₁₁ with ε₂₂ = ε₃₃, where uniform strain already balances the phases). Off-diagonal terms
        and Poisson&apos;s ratios have no bounds component by component. Hashin–Shtrikman bounds are
        not shown: they assume an isotropic or transversely isotropic arrangement of the phases,
        which cells such as masonry or layered reinforcement are not.
      </p>
    </section>
  );
}
