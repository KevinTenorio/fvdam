// Figuras do passo a passo da formulação, desenhadas em SVG a partir dos dados da execução
// (fvdam.web.passo_a_passo_texto). Coordenadas do arquivo de malha, com y₃ para cima.
import { useMemo, useState } from 'react';

type M = number[][];
type Poly = number[][]; // 4 vértices (y₂, y₃)

// ---------------------------------------------------------------- cores

const VIRIDIS = [
  '#440154',
  '#482878',
  '#3e4989',
  '#31688e',
  '#26828e',
  '#1f9e89',
  '#35b779',
  '#6ece58',
  '#b5de2b',
  '#fde725'
];
const DIVERGING = ['#2166ac', '#67a9cf', '#d1e5f0', '#f7f7f7', '#fddbc7', '#ef8a62', '#b2182b'];

function hexToRgb(h: string) {
  const n = parseInt(h.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
function ramp(stops: string[], t: number) {
  const x = Math.min(1, Math.max(0, t)) * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  const f = x - i;
  const a = hexToRgb(stops[i]);
  const b = hexToRgb(stops[i + 1]);
  const c = a.map((v, k) => Math.round(v + (b[k] - v) * f));
  return `rgb(${c[0]},${c[1]},${c[2]})`;
}
export const viridis = (t: number) => ramp(VIRIDIS, t);
// v em [-1, 1]
export const diverging = (v: number) => ramp(DIVERGING, (v + 1) / 2);
// texto legível sobre a cor de fundo (para valores do mapa divergente)
const inkOn = (v: number) => (Math.abs(v) > 0.6 ? '#ffffff' : '#15181d');

const fmt = (x: number) => {
  if (!Number.isFinite(x)) return String(x);
  return Number(x.toPrecision(5)).toString();
};

// área com sinal (positiva no sentido anti-horário, com y₃ para cima)
function signedArea(p: Poly) {
  let a = 0;
  for (let i = 0; i < p.length; i++) {
    const [x1, y1] = p[i];
    const [x2, y2] = p[(i + 1) % p.length];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}
const centroid = (p: Poly) => [
  p.reduce((s, v) => s + v[0], 0) / p.length,
  p.reduce((s, v) => s + v[1], 0) / p.length
];

function Figure({ caption, children }: { caption: string; children: React.ReactNode }) {
  return (
    <figure className="sbs-fig">
      {children}
      <figcaption>{caption}</figcaption>
    </figure>
  );
}

// ---------------------------------------------------------------- visão geral

export function Overview({ cells }: { cells: { n: number; label: string }[] }) {
  return (
    <nav className="sbs-overview" aria-label="Steps of the method">
      {cells.map((c, i) => (
        <span key={c.n} className="sbs-overview-item">
          {i > 0 && (
            <span className="sbs-overview-arrow" aria-hidden="true">
              →
            </span>
          )}
          <a
            href={`#sbs-cell-${c.n}`}
            onClick={(e) => {
              e.preventDefault();
              document
                .getElementById(`sbs-cell-${c.n}`)
                ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
          >
            <span className="sbs-overview-n">{c.n}</span> {c.label}
          </a>
        </span>
      ))}
    </nav>
  );
}

// ---------------------------------------------------------------- 1 · tensões

export function StressFigure() {
  const t = { fontFamily: 'STIX Two Text, Cambria Math, serif', fontStyle: 'italic', fontSize: 15 };
  return (
    <Figure caption="Stress components on a subvolume. y₁ is normal to the cell: σ₁₂ and σ₁₃ act on the faces with the out-of-plane displacement u₁ (generalized plane strain).">
      <svg
        viewBox="0 0 380 230"
        width="380"
        height="230"
        role="img"
        aria-label="Square subvolume with in-plane stresses sigma22, sigma33, sigma23 and out-of-plane shear stresses sigma12, sigma13"
      >
        <defs>
          <marker
            id="sbs-arr"
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M0 0 L10 5 L0 10 Z" fill="#c2410c" />
          </marker>
        </defs>
        <rect
          x="140"
          y="65"
          width="100"
          height="100"
          fill="#eef2fa"
          stroke="#15181d"
          strokeWidth="1.5"
        />
        <g stroke="#c2410c" strokeWidth="2" markerEnd="url(#sbs-arr)">
          <line x1="240" y1="115" x2="295" y2="115" />
          <line x1="140" y1="115" x2="85" y2="115" />
          <line x1="190" y1="65" x2="190" y2="18" />
          <line x1="190" y1="165" x2="190" y2="212" />
          <line x1="248" y1="150" x2="248" y2="85" />
          <line x1="132" y1="80" x2="132" y2="145" />
          <line x1="160" y1="57" x2="222" y2="57" />
          <line x1="220" y1="173" x2="158" y2="173" />
        </g>
        <g fill="#15181d" style={t}>
          <text x="300" y="112">
            σ₂₂
          </text>
          <text x="40" y="112">
            σ₂₂
          </text>
          <text x="198" y="22">
            σ₃₃
          </text>
          <text x="198" y="218">
            σ₃₃
          </text>
          <text x="254" y="100">
            σ₂₃
          </text>
          <text x="96" y="150">
            σ₂₃
          </text>
          <text x="226" y="50">
            σ₂₃
          </text>
          <text x="120" y="190">
            σ₂₃
          </text>
        </g>
        <circle cx="190" cy="105" r="10" fill="none" stroke="#1f5bd0" strokeWidth="1.5" />
        <circle cx="190" cy="105" r="3" fill="#1f5bd0" />
        <text x="190" y="140" textAnchor="middle" fill="#1f5bd0" style={{ ...t, fontSize: 13 }}>
          σ₁₂, σ₁₃ (y₁)
        </text>
        <g stroke="#5b6270" strokeWidth="1" markerEnd="url(#sbs-arr)">
          <line x1="20" y1="210" x2="58" y2="210" />
          <line x1="20" y1="210" x2="20" y2="172" />
        </g>
        <g fill="#5b6270" style={{ ...t, fontSize: 13 }}>
          <text x="62" y="214">
            y₂
          </text>
          <text x="10" y="166">
            y₃
          </text>
        </g>
      </svg>
    </Figure>
  );
}

// ---------------------------------------------------------------- 2–3 · mapeamento

export function MappingFigure({
  q,
  area,
  polys,
  faces,
  phaseOf,
  colors,
  onFocus
}: {
  q: number;
  /** Área com sinal do subvolume no referencial do núcleo (y₃ → −y₃). */
  area: number;
  polys: Poly[];
  faces: number[];
  phaseOf: number[];
  colors: string[];
  onFocus: (q: number) => void;
}) {
  const P = polys[q - 1];
  const view = useMemo(() => {
    const [cx, cy] = centroid(P);
    const xs = P.map((v) => v[0]);
    const ys = P.map((v) => v[1]);
    const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
    const half = size * 1.7;
    const W = 300;
    const s = W / (2 * half);
    const X = (x: number) => (x - (cx - half)) * s;
    const Y = (y: number) => (cy + half - y) * s;
    const near = polys
      .map((p, k) => ({ p, k }))
      .filter(({ p, k }) => {
        if (k === q - 1) return false;
        const [x, y] = centroid(p);
        return Math.abs(x - cx) < half * 1.4 && Math.abs(y - cy) < half * 1.4;
      });
    return { cx, cy, size, s, X, Y, near, W };
  }, [P, polys, q]);
  const { X, Y, size, s, near, W } = view;
  // Desenho nas coordenadas do arquivo (y₃ para cima); o núcleo usa y₃ → −y₃, que inverte o sentido.
  const ccwDrawn = signedArea(P) > 0;
  const ccwCore = area > 0;
  const pts = (p: Poly) => p.map((v) => `${X(v[0])},${Y(v[1])}`).join(' ');
  const [cx, cy] = centroid(P);
  const normalLen = size * 0.45;

  return (
    <Figure
      caption={`Reference square (left) and subvolume ${q} in the cell (right, file coordinates with y₃ up), with outward face normals. As drawn, the vertices run ${
        ccwDrawn ? 'counterclockwise' : 'clockwise'
      }; in the core's frame (y₃ → −y₃) they run ${
        ccwCore
          ? 'counterclockwise, as in the paper'
          : 'clockwise, opposite to the paper (signed area and normals change sign)'
      }. Click a neighbour to focus it.`}
    >
      <div className="sbs-fig-row">
        <svg
          viewBox="-40 -40 300 300"
          width="220"
          height="220"
          role="img"
          aria-label="Reference square with vertices 1 to 4 and faces F1 to F4"
        >
          <rect
            x="20"
            y="20"
            width="180"
            height="180"
            fill="#eef2fa"
            stroke="#15181d"
            strokeWidth="1.5"
          />
          <g fontWeight="700" fontSize="15" fill="#15181d" textAnchor="middle">
            <text x="2" y="222">
              1
            </text>
            <text x="218" y="222">
              2
            </text>
            <text x="218" y="12">
              3
            </text>
            <text x="2" y="12">
              4
            </text>
          </g>
          <g fill="#1f5bd0" fontSize="14" textAnchor="middle" fontStyle="italic">
            <text x="110" y="190">
              F₁
            </text>
            <text x="186" y="115">
              F₂
            </text>
            <text x="110" y="42">
              F₃
            </text>
            <text x="36" y="115">
              F₄
            </text>
          </g>
          <g stroke="#15181d" strokeWidth="1.3" markerEnd="url(#sbs-arr2)">
            <line x1="110" y1="110" x2="160" y2="110" />
            <line x1="110" y1="110" x2="110" y2="60" />
          </g>
          <defs>
            <marker
              id="sbs-arr2"
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <path d="M0 0 L10 5 L0 10 Z" fill="#15181d" />
            </marker>
          </defs>
          <g fontStyle="italic" fontSize="16" fontFamily="STIX Two Text, serif">
            <text x="164" y="106">
              η
            </text>
            <text x="116" y="62">
              ξ
            </text>
          </g>
        </svg>
        <span className="sbs-fig-arrow" aria-hidden="true">
          ⟶
        </span>
        <svg
          viewBox={`0 0 ${W} ${W}`}
          width={W}
          height={W}
          role="img"
          aria-label={`Subvolume ${q} with its neighbours, vertex numbers, faces and outward normals`}
          className="sbs-fig-frame"
        >
          <defs>
            <marker
              id="sbs-arr3"
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="6"
              markerHeight="6"
              orient="auto-start-reverse"
            >
              <path d="M0 0 L10 5 L0 10 Z" fill="#c2410c" />
            </marker>
          </defs>
          {near.map(({ p, k }) => (
            <polygon
              key={k}
              points={pts(p)}
              fill={colors[phaseOf[k]] ?? '#ccc'}
              fillOpacity={0.28}
              stroke="#9aa1ad"
              strokeWidth={0.8}
              className="sbs-clickable"
              onClick={() => onFocus(k + 1)}
            >
              <title>{`Subvolume ${k + 1}`}</title>
            </polygon>
          ))}
          <polygon
            points={pts(P)}
            fill={colors[phaseOf[q - 1]] ?? '#ccc'}
            fillOpacity={0.85}
            stroke="#15181d"
            strokeWidth={2}
          />
          {P.map((v, i) => {
            const a = P[i];
            const b = P[(i + 1) % 4];
            const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
            const sg = ccwDrawn ? 1 : -1;
            const n = [(sg * (b[1] - a[1])) / L, (sg * -(b[0] - a[0])) / L];
            const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
            const tip = [m[0] + n[0] * normalLen, m[1] + n[1] * normalLen];
            const lab = [m[0] + n[0] * normalLen * 1.45, m[1] + n[1] * normalLen * 1.45];
            return (
              <g key={i}>
                <line
                  x1={X(m[0])}
                  y1={Y(m[1])}
                  x2={X(tip[0])}
                  y2={Y(tip[1])}
                  stroke="#c2410c"
                  strokeWidth={1.6}
                  markerEnd="url(#sbs-arr3)"
                />
                <text
                  x={X(lab[0])}
                  y={Y(lab[1])}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fill="#1f5bd0"
                  fontSize="13"
                  fontStyle="italic"
                >
                  {`F${'₁₂₃₄'[i]}`}
                  <title>{`Face F${i + 1}: global face ${faces[i]}`}</title>
                </text>
              </g>
            );
          })}
          {P.map((v, i) => {
            const d = [v[0] - cx, v[1] - cy];
            const k = 0.32 / Math.max(1e-12, (Math.hypot(d[0], d[1]) * s) / 100);
            return (
              <g key={`v${i}`}>
                <circle cx={X(v[0])} cy={Y(v[1])} r={3} fill="#15181d" />
                <text
                  x={X(v[0] + d[0] * k)}
                  y={Y(v[1] + d[1] * k)}
                  textAnchor="middle"
                  dominantBaseline="middle"
                  fontWeight="700"
                  fontSize="14"
                  fill="#15181d"
                >
                  {i + 1}
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </Figure>
  );
}

// ---------------------------------------------------------------- 4 · modos de Legendre

const MODES: [string, (e: number, x: number) => number][] = [
  ['W(00): 1', () => 1],
  ['W(10): η', (e) => e],
  ['W(01): ξ', (_, x) => x],
  ['W(20): ½(3η² − 1)', (e) => 0.5 * (3 * e * e - 1)],
  ['W(02): ½(3ξ² − 1)', (_, x) => 0.5 * (3 * x * x - 1)]
];

export function LegendreModes() {
  const N = 16;
  const cells = useMemo(() => {
    const c: { i: number; j: number; e: number; x: number }[] = [];
    for (let i = 0; i < N; i++)
      for (let j = 0; j < N; j++)
        c.push({ i, j, e: -1 + (2 * (i + 0.5)) / N, x: 1 - (2 * (j + 0.5)) / N });
    return c;
  }, []);
  return (
    <Figure caption="The five terms of the displacement polynomial, Eq. (4), on the reference square (η to the right, ξ up; blue −1, red +1). W(00) is the subvolume average.">
      <div className="sbs-fig-row sbs-fig-wrap">
        {MODES.map(([label, f]) => (
          <div key={label} className="sbs-mode">
            <svg
              viewBox={`0 0 ${N} ${N}`}
              width="96"
              height="96"
              role="img"
              aria-label={label}
              shapeRendering="crispEdges"
            >
              {cells.map((c) => (
                <rect
                  key={`${c.i}-${c.j}`}
                  x={c.i}
                  y={c.j}
                  width="1.02"
                  height="1.02"
                  fill={diverging(f(c.e, c.x))}
                />
              ))}
            </svg>
            <span>{label}</span>
          </div>
        ))}
      </div>
    </Figure>
  );
}

// ---------------------------------------------------------------- 5 · mapa de cores de uma matriz

export function MatrixHeatmap({ m, labels, caption }: { m: M; labels: string[]; caption: string }) {
  const max = Math.max(...m.flat().map(Math.abs)) || 1;
  const c = 38;
  const pad = 64;
  const n = m.length;
  return (
    <Figure caption={caption}>
      <svg
        viewBox={`0 0 ${pad + n * c} ${pad + n * c}`}
        width={pad + n * c}
        height={pad + n * c}
        role="img"
        aria-label="Matrix heat map; hover a cell for its value"
      >
        {labels.map((l, i) => (
          <g key={l} fontSize="11" fill="#4a5160">
            <text x={pad - 6} y={pad + i * c + c / 2} textAnchor="end" dominantBaseline="middle">
              {l}
            </text>
            <text
              transform={`translate(${pad + i * c + c / 2},${pad - 6}) rotate(-60)`}
              textAnchor="start"
            >
              {l}
            </text>
          </g>
        ))}
        {m.map((row, i) =>
          row.map((v, j) => {
            const t = v / max;
            return (
              <g key={`${i}-${j}`}>
                <rect
                  x={pad + j * c}
                  y={pad + i * c}
                  width={c}
                  height={c}
                  fill={diverging(t)}
                  stroke="#ffffff"
                  strokeWidth={1}
                >
                  <title>{`${labels[i]} / ${labels[j]}: ${fmt(v)}`}</title>
                </rect>
                {Math.abs(t) > 1e-9 && (
                  <text
                    x={pad + j * c + c / 2}
                    y={pad + i * c + c / 2}
                    textAnchor="middle"
                    dominantBaseline="middle"
                    fontSize="9"
                    fill={inkOn(t)}
                    pointerEvents="none"
                  >
                    {Number(v.toPrecision(3))}
                  </text>
                )}
              </g>
            );
          })
        )}
      </svg>
    </Figure>
  );
}

// ---------------------------------------------------------------- 6 · esparsidade da matriz global

export function SparsityFigure({
  esp,
  faces
}: {
  esp: { n: number; B: number; celulas: number[][] };
  faces: number[];
}) {
  const S = 280;
  const k = S / esp.B;
  const dofs = faces.flatMap((f) => [2 * (f - 1), 2 * (f - 1) + 1]);
  return (
    <Figure
      caption={`Where the non-zero terms of the global in-plane matrix are (${esp.n} × ${esp.n}, shown on a ${esp.B} × ${esp.B} grid). Orange: rows and columns of the subvolume in focus. Terms far from the diagonal couple faces joined by periodicity or numbered far apart.`}
    >
      <svg
        viewBox={`0 0 ${S} ${S}`}
        width={S}
        height={S}
        role="img"
        aria-label="Sparsity pattern of the global in-plane stiffness matrix"
        shapeRendering="crispEdges"
        className="sbs-fig-frame"
      >
        <rect x="0" y="0" width={S} height={S} fill="#ffffff" />
        {esp.celulas.map(([i, j]) => (
          <rect key={`${i}-${j}`} x={j * k} y={i * k} width={k} height={k} fill="#2b3038" />
        ))}
        {dofs.map((g) => {
          const p = (g / esp.n) * S;
          return (
            <g key={g} stroke="#ff6b2c" strokeOpacity={0.75} strokeWidth={1}>
              <line x1={0} y1={p} x2={S} y2={p} />
              <line x1={p} y1={0} x2={p} y2={S} />
            </g>
          );
        })}
      </svg>
    </Figure>
  );
}

// ---------------------------------------------------------------- 7 · casos de deformação

export function CasesFigure({ P, uIn, uOut, color }: { P: Poly; uIn: M; uOut: M; color: string }) {
  const [cx, cy] = centroid(P);
  const xs = P.map((v) => v[0]);
  const ys = P.map((v) => v[1]);
  const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const half = size * 1.1;
  const W = 140;
  const s = W / (2 * half);
  const X = (x: number) => (x - (cx - half)) * s;
  const Y = (y: number) => (cy + half - y) * s;
  const pts = P.map((v) => `${X(v[0])},${Y(v[1])}`).join(' ');
  // û′₃ é calculado com y₃ no sentido do núcleo (oposto ao do arquivo): troca o sinal para desenhar
  const vec = (i: number, c: number) => [uIn[2 * i][c], -uIn[2 * i + 1][c]];
  const maxIn = Math.max(
    1e-30,
    ...[0, 1, 2, 3].flatMap((c) => [0, 1, 2, 3].map((i) => Math.hypot(...vec(i, c))))
  );
  const scale = (size * 0.55) / maxIn;
  const maxOut = Math.max(1e-30, ...uOut.flat().map(Math.abs));
  const inNames = ['ε̄₁₁ = 1', 'ε̄₂₂ = 1', 'ε̄₃₃ = 1', 'ε̄₂₃ = 1'];
  const outNames = ['ε̄₁₂ = 1', 'ε̄₁₃ = 1'];
  return (
    <Figure caption="Surface-averaged face displacements of the subvolume in each unit average-strain case. In-plane cases: arrows (û′₂, û′₃) at the face centres, same scale in all panels. Out-of-plane cases: faces coloured by û′₁ (blue negative, red positive).">
      <div className="sbs-fig-row sbs-fig-wrap">
        {inNames.map((name, c) => (
          <div key={name} className="sbs-mode">
            <svg
              viewBox={`0 0 ${W} ${W}`}
              width={W}
              height={W}
              role="img"
              aria-label={`Face displacements for ${name}`}
            >
              <defs>
                <marker
                  id={`sbs-arr-c${c}`}
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="6"
                  markerHeight="6"
                  orient="auto-start-reverse"
                >
                  <path d="M0 0 L10 5 L0 10 Z" fill="#c2410c" />
                </marker>
              </defs>
              <polygon
                points={pts}
                fill={color}
                fillOpacity={0.35}
                stroke="#15181d"
                strokeWidth={1.2}
              />
              {[0, 1, 2, 3].map((i) => {
                const a = P[i];
                const b = P[(i + 1) % 4];
                const m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
                const v = vec(i, c);
                if (Math.hypot(v[0], v[1]) < maxIn * 1e-6) return null;
                return (
                  <line
                    key={i}
                    x1={X(m[0])}
                    y1={Y(m[1])}
                    x2={X(m[0] + v[0] * scale)}
                    y2={Y(m[1] + v[1] * scale)}
                    stroke="#c2410c"
                    strokeWidth={1.6}
                    markerEnd={`url(#sbs-arr-c${c})`}
                  >
                    <title>{`F${i + 1}: û′₂ = ${fmt(uIn[2 * i][c])}, û′₃ = ${fmt(
                      uIn[2 * i + 1][c]
                    )}`}</title>
                  </line>
                );
              })}
            </svg>
            <span>{name}</span>
          </div>
        ))}
        {outNames.map((name, c) => (
          <div key={name} className="sbs-mode">
            <svg
              viewBox={`0 0 ${W} ${W}`}
              width={W}
              height={W}
              role="img"
              aria-label={`Out-of-plane face displacements for ${name}`}
            >
              <polygon points={pts} fill="#f4f5f7" stroke="none" />
              {[0, 1, 2, 3].map((i) => {
                const a = P[i];
                const b = P[(i + 1) % 4];
                const t = uOut[i][c] / maxOut;
                return (
                  <line
                    key={i}
                    x1={X(a[0])}
                    y1={Y(a[1])}
                    x2={X(b[0])}
                    y2={Y(b[1])}
                    stroke={diverging(t)}
                    strokeWidth={7}
                    strokeLinecap="round"
                  >
                    <title>{`F${i + 1}: û′₁ = ${fmt(uOut[i][c])}`}</title>
                  </line>
                );
              })}
            </svg>
            <span>{name}</span>
          </div>
        ))}
      </div>
    </Figure>
  );
}

// ---------------------------------------------------------------- 8 · mapa da concentração

const VOIGT = ['11', '22', '33', '23', '13', '12'];
const sub = (s: string) => s.replace(/\d/g, (c) => '₀₁₂₃₄₅₆₇₈₉'[Number(c)]);

export function ConcentrationMap({
  q,
  polys,
  aDiag,
  onFocus
}: {
  q: number;
  polys: Poly[];
  aDiag: M;
  onFocus: (q: number) => void;
}) {
  const [comp, setComp] = useState(1);
  const geo = useMemo(() => {
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    polys.forEach((p) =>
      p.forEach(([x, y]) => {
        x0 = Math.min(x0, x);
        x1 = Math.max(x1, x);
        y0 = Math.min(y0, y);
        y1 = Math.max(y1, y);
      })
    );
    const W = 380;
    const s = W / Math.max(x1 - x0, y1 - y0);
    const pts = polys.map((p) => p.map(([x, y]) => `${(x - x0) * s},${(y1 - y) * s}`).join(' '));
    return { pts, w: (x1 - x0) * s, h: (y1 - y0) * s };
  }, [polys]);
  const vals = aDiag.map((r) => r[comp]);
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const t = (v: number) => (hi > lo ? (v - lo) / (hi - lo) : 0.5);
  const name = `𝔸${sub(VOIGT[comp] + VOIGT[comp])}`;
  return (
    <Figure
      caption={`The cell coloured by ${name} of each subvolume (${fmt(lo)} to ${fmt(
        hi
      )}); the subvolume in focus is outlined. Click a subvolume to focus it.`}
    >
      <div
        className="segmented sbs-fig-tabs"
        role="group"
        aria-label="Term of the concentration matrix"
      >
        {VOIGT.map((ij, c) => (
          <button key={ij} type="button" aria-pressed={comp === c} onClick={() => setComp(c)}>
            {`𝔸${sub(ij + ij)}`}
          </button>
        ))}
      </div>
      <div className="sbs-fig-row">
        <svg
          viewBox={`-2 -2 ${geo.w + 4} ${geo.h + 4}`}
          width={geo.w + 4}
          height={geo.h + 4}
          role="img"
          aria-label={`Cell coloured by ${name}`}
        >
          {geo.pts.map((p, k) => (
            <polygon
              key={k}
              points={p}
              fill={viridis(t(vals[k]))}
              stroke={viridis(t(vals[k]))}
              strokeWidth={0.4}
              className="sbs-clickable"
              onClick={() => onFocus(k + 1)}
            >
              <title>{`Subvolume ${k + 1}: ${name} = ${fmt(vals[k])}`}</title>
            </polygon>
          ))}
          <polygon
            points={geo.pts[q - 1]}
            fill="none"
            stroke="#ff6b2c"
            strokeWidth={2.5}
            pointerEvents="none"
          />
        </svg>
        <div className="sbs-colorbar" aria-hidden="true">
          <span className="mono">{fmt(hi)}</span>
          <span
            className="sbs-colorbar-ramp"
            style={{ background: `linear-gradient(to top, ${VIRIDIS.join(', ')})` }}
          />
          <span className="mono">{fmt(lo)}</span>
        </div>
      </div>
    </Figure>
  );
}

// ---------------------------------------------------------------- 9 · contribuição das fases

export function ContributionBars({
  contrib,
  names,
  colors
}: {
  contrib: M;
  names: string[];
  colors: string[];
}) {
  const W = 420;
  const rowH = 26;
  const left = 46;
  const terms = VOIGT.map((ij, c) => ({
    label: `C*${sub(ij + ij)}`,
    total: contrib.reduce((s, r) => s + r[c], 0),
    c
  }));
  return (
    <Figure caption="Share of each phase in each diagonal term of C*: the sum of Eq. (36) over the subvolumes of that phase. Hover a bar for its value.">
      <svg
        viewBox={`0 0 ${left + W + 26} ${terms.length * rowH + 30}`}
        width={left + W + 26}
        height={terms.length * rowH + 30}
        role="img"
        aria-label="Stacked bars of the contribution of each phase to the diagonal of C star"
      >
        {terms.map(({ label, total, c }, r) => {
          let x = left;
          return (
            <g key={label}>
              <text
                x={left - 8}
                y={r * rowH + rowH / 2}
                textAnchor="end"
                dominantBaseline="middle"
                fontSize="12"
                fill="#2b3038"
              >
                {label}
              </text>
              {contrib.map((row, f) => {
                const share = total !== 0 ? row[c] / total : 0;
                const w = Math.max(0, share) * W;
                const el = (
                  <rect
                    key={f}
                    x={x}
                    y={r * rowH + 3}
                    width={w}
                    height={rowH - 6}
                    fill={colors[f] ?? '#999'}
                  >
                    <title>{`${names[f]}: ${fmt(row[c])} (${(share * 100).toFixed(
                      1
                    )}% of ${label})`}</title>
                  </rect>
                );
                x += w;
                return el;
              })}
            </g>
          );
        })}
        <g fontSize="10" fill="#5b6270">
          {[0, 25, 50, 75, 100].map((p) => (
            <text key={p} x={left + (p / 100) * W} y={terms.length * rowH + 14} textAnchor="middle">
              {p}%
            </text>
          ))}
        </g>
      </svg>
      <div className="sbs-legend">
        {names.map((n, f) => (
          <span key={n + f}>
            <span className="swatch" style={{ backgroundColor: colors[f] }} /> {n}
          </span>
        ))}
      </div>
    </Figure>
  );
}
