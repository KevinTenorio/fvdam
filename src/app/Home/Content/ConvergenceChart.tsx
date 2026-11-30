// Gráfico de uma constante contra o número de subvolumes (escala log), com o valor
// extrapolado (Richardson) e a malha convergida marcados.
const W = 240;
const H = 120;
const PAD = { left: 8, right: 8, top: 10, bottom: 18 };

export default function ConvergenceChart({
  label,
  subvolumes,
  values,
  extrapolated,
  convergedIndex,
  format
}: {
  label: string;
  subvolumes: number[];
  values: number[];
  extrapolated: number | null | undefined;
  convergedIndex: number | null | undefined;
  format: (x: number) => string;
}) {
  const lx = subvolumes.map((n) => Math.log10(Math.max(n, 1)));
  const xmin = Math.min(...lx);
  const xmax = Math.max(...lx);
  const ys = [...values, ...(extrapolated != null ? [extrapolated] : [])];
  let ymin = Math.min(...ys);
  let ymax = Math.max(...ys);
  const span = ymax - ymin || Math.abs(ymax) * 1e-6 || 1;
  ymin -= 0.08 * span;
  ymax += 0.08 * span;
  const X = (i: number) =>
    PAD.left + (xmax > xmin ? (lx[i] - xmin) / (xmax - xmin) : 0.5) * (W - PAD.left - PAD.right);
  const Y = (v: number) => PAD.top + ((ymax - v) / (ymax - ymin)) * (H - PAD.top - PAD.bottom);
  const points = values.map((v, i) => `${X(i)},${Y(v)}`).join(' ');
  const last = values[values.length - 1];
  return (
    <figure className="fv-cchart">
      <figcaption>
        <span className="fv-cchart-label">{label}</span>
        <span className="mono">{format(last)}</span>
      </figcaption>
      <svg
        width={W}
        height={H}
        viewBox={`0 0 ${W} ${H}`}
        role="img"
        aria-label={`${label} against the number of subvolumes (log scale): ${values
          .map((v, i) => `${subvolumes[i]} subvolumes, ${format(v)}`)
          .join('; ')}${extrapolated != null ? `; extrapolated ${format(extrapolated)}` : ''}`}
      >
        <line
          x1={PAD.left}
          x2={W - PAD.right}
          y1={H - PAD.bottom}
          y2={H - PAD.bottom}
          stroke="var(--border)"
        />
        {convergedIndex != null && convergedIndex < values.length && (
          <line
            x1={X(convergedIndex)}
            x2={X(convergedIndex)}
            y1={PAD.top - 4}
            y2={H - PAD.bottom}
            stroke="var(--ok)"
            strokeDasharray="3 3"
          />
        )}
        {extrapolated != null && (
          <line
            x1={PAD.left}
            x2={W - PAD.right}
            y1={Y(extrapolated)}
            y2={Y(extrapolated)}
            stroke="#a35a00"
            strokeDasharray="5 4"
          >
            <title>Extrapolated (Richardson): {format(extrapolated)}</title>
          </line>
        )}
        <polyline points={points} fill="none" stroke="var(--accent)" strokeWidth={2} />
        {values.map((v, i) => (
          <g key={i}>
            <circle cx={X(i)} cy={Y(v)} r={4} fill="var(--accent)" />
            {/* alvo de hover maior que o ponto */}
            <circle cx={X(i)} cy={Y(v)} r={10} fill="transparent">
              <title>
                {subvolumes[i].toLocaleString('en-US')} subvolumes: {format(v)}
              </title>
            </circle>
          </g>
        ))}
        {subvolumes.map((n, i) => (
          <text
            key={i}
            x={X(i)}
            y={H - 4}
            fontSize="9"
            fill="var(--muted)"
            textAnchor={i === 0 ? 'start' : i === subvolumes.length - 1 ? 'end' : 'middle'}
          >
            {n >= 1000 ? `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k` : n}
          </text>
        ))}
      </svg>
    </figure>
  );
}
