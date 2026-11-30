// Passo a passo da formulação FVDAM: células só de leitura, como num notebook,
// com a equação de cada passo (KaTeX), os valores parciais do núcleo Python para o
// subvolume em foco e a origem de cada passo no artigo e no código. Os termos das
// equações mostram nome e explicação ao passar o mouse (glossário em stepGlossary.ts).
// Fonte das equações: Gattu, Khatam, Drago & Pindera (2008), J. Eng. Mater. Technol.
// 130, 031015 (doi:10.1115/1.2931157).
import { MouseEvent, ReactNode, useEffect, useMemo, useState } from 'react';
import katex from 'katex';
import 'katex/dist/katex.min.css';
import './StepByStep.css';
import { PassoAPasso, passoAPassoFvdam } from '/src/app/Home/python/fvdamPython';
import { GLOSSARY, sym as S } from './stepGlossary';
import {
  CasesFigure,
  ConcentrationMap,
  ContributionBars,
  LegendreModes,
  MappingFigure,
  MatrixHeatmap,
  Overview,
  SparsityFigure,
  StressFigure
} from './stepFigures';

// incógnitas da matriz local no plano, na ordem do núcleo
const DOF_LABELS = [1, 2, 3, 4].flatMap((f) => [`F${'₁₂₃₄'[f - 1]} û′₂`, `F${'₁₂₃₄'[f - 1]} û′₃`]);
const OVERVIEW = [
  { n: 1, label: 'Phases' },
  { n: 2, label: 'Mapping' },
  { n: 3, label: 'Jacobian' },
  { n: 4, label: 'Displacement field' },
  { n: 5, label: 'Local K' },
  { n: 6, label: 'Global assembly' },
  { n: 7, label: 'Unit-strain cases' },
  { n: 8, label: 'Concentration 𝔸' },
  { n: 9, label: 'C*' },
  { n: 10, label: 'Constants' }
];

const PAPER = 'Gattu et al. (2008)';
const DOI = 'https://doi.org/10.1115/1.2931157';
const CODE_URL = 'https://github.com/KevinTenorio/fvdam/blob/master/python/src/fvdam/';
const VOIGT = ['11', '22', '33', '23', '13', '12'];

type M = number[][];

// ---------------------------------------------------------------- formatação

function scaleOf(values: number[]) {
  return values.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
}

function num(x: number, scale = Math.abs(x), digits = 5) {
  if (!Number.isFinite(x)) return String(x);
  if (Math.abs(x) <= 1e-10 * (scale || 1)) return '0';
  const s = Number(x.toPrecision(digits)).toString();
  // notação científica do JS (1e-7) → TeX
  return s.includes('e') ? s.replace(/e([+-]?\d+)/, (_, e) => `\\times 10^{${Number(e)}}`) : s;
}

function texMatrix(m: M) {
  const scale = scaleOf(m.flat());
  const rows = m.map((row) => row.map((v) => num(v, scale)).join(' & ')).join(' \\\\ ');
  return `\\begin{bmatrix*}[r] ${rows} \\end{bmatrix*}`;
}

// texto simples (tabelas): mesmos algarismos, sem TeX
function fmt(x: number, scale = Math.abs(x)) {
  if (!Number.isFinite(x)) return String(x);
  if (Math.abs(x) <= 1e-10 * (scale || 1)) return '0';
  return Number(x.toPrecision(5)).toString();
}

// índices em subscrito para texto simples (𝔸₂₂₂₂)
const sub = (s: string) => s.replace(/\d/g, (c) => '₀₁₂₃₄₅₆₇₈₉'[Number(c)]);

// \htmlData só é aceito para marcar termos do glossário
const KATEX_TRUST = (ctx: { command: string }) => ctx.command === '\\htmlData';

function Tex({ tex, block = false }: { tex: string; block?: boolean }) {
  const html = useMemo(
    () =>
      katex.renderToString(tex, {
        displayMode: block,
        throwOnError: false,
        strict: 'ignore',
        trust: KATEX_TRUST
      }),
    [tex, block]
  );
  return (
    <span
      className={block ? 'sbs-tex-block' : 'sbs-tex'}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

// ---------------------------------------------------------------- blocos da célula

function Eq({ tex, n }: { tex: string; n?: string }) {
  return (
    <div className="sbs-eq">
      <div className="sbs-scroll">
        <Tex tex={tex} block />
      </div>
      {n && <span className="sbs-eqn">({n})</span>}
    </div>
  );
}

function Out({ children }: { children: ReactNode }) {
  return (
    <div className="sbs-out">
      <span className="sbs-out-label" aria-hidden="true">
        Out
      </span>
      <div className="sbs-out-body">{children}</div>
    </div>
  );
}

function Value({ tex }: { tex: string }) {
  return (
    <div className="sbs-scroll sbs-value">
      <Tex tex={tex} />
    </div>
  );
}

function More({ label, children }: { label: string; children: ReactNode }) {
  return (
    <details className="sbs-more">
      <summary>{label}</summary>
      <div className="sbs-more-body">{children}</div>
    </details>
  );
}

function Symbols({ keys }: { keys: string[] }) {
  return (
    <More label="Symbols in this step">
      <dl className="sbs-gloss">
        {keys.map((k) => {
          const g = GLOSSARY[k];
          if (!g) return null;
          return (
            <div key={k} className="sbs-gloss-row">
              <dt>
                <Tex tex={g.tex} />
              </dt>
              <dd>
                <strong>{g.name}.</strong> {g.text}
              </dd>
            </div>
          );
        })}
      </dl>
    </More>
  );
}

function Source({ paper, code }: { paper: string; code: [string, string][] }) {
  return (
    <p className="sbs-src">
      <span className="sbs-src-tag">Paper</span>
      <a href={DOI} target="_blank" rel="noreferrer">
        {PAPER}
      </a>
      , {paper}
      <span className="sbs-src-tag">Code</span>
      {code.map(([file, where], i) => (
        <span key={file + where}>
          {i > 0 && ', '}
          <a href={CODE_URL + file} target="_blank" rel="noreferrer">
            <code>{file}</code>
          </a>{' '}
          › <code>{where}</code>
        </span>
      ))}
    </p>
  );
}

function Cell({
  n,
  title,
  symbols,
  children,
  source
}: {
  n: number;
  title: string;
  symbols: string[];
  children: ReactNode;
  source: ReactNode;
}) {
  return (
    <section id={`sbs-cell-${n}`} className="sbs-cell" aria-labelledby={`sbs-${n}`}>
      <div className="sbs-gutter mono" aria-hidden="true">
        [{n}]
      </div>
      <details className="sbs-card" open>
        <summary>
          <h4 id={`sbs-${n}`}>
            {n} · {title}
          </h4>
        </summary>
        <div className="sbs-card-body">
          {children}
          <Symbols keys={symbols} />
          {source}
        </div>
      </details>
    </section>
  );
}

// tabela com bordas; colunas numéricas (todas menos a primeira) alinhadas à direita
function Table({ head, rows }: { head: ReactNode[]; rows: ReactNode[][] }) {
  return (
    <div className="sbs-table-wrap">
      <table className="sbs-table">
        <thead>
          <tr>
            {head.map((h, i) => (
              <th key={i} scope="col" className={i > 0 ? 'num' : undefined}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i}>
              {r.map((c, j) =>
                j === 0 ? (
                  <th key={j} scope="row">
                    {c}
                  </th>
                ) : (
                  <td key={j} className="num">
                    {c}
                  </td>
                )
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------- tooltip dos símbolos

interface Tip {
  key: string;
  left: number;
  top: number;
}

function SymbolTip({ tip }: { tip: Tip }) {
  const g = GLOSSARY[tip.key];
  if (!g) return null;
  return (
    <div className="sbs-tip" role="tooltip" style={{ left: tip.left, top: tip.top }}>
      <div className="sbs-tip-head">
        <Tex tex={g.tex} />
        <strong>{g.name}</strong>
      </div>
      <p>{g.text}</p>
    </div>
  );
}

// ---------------------------------------------------------------- símbolos das equações

const s = {
  sigma: S('sigma', '\\boldsymbol{\\sigma}^{(k)}'),
  eps: S('eps', '\\boldsymbol{\\varepsilon}^{(k)}'),
  C: S('C', '\\mathbf{C}^{(k)}'),
  Cin: S('Cin', '\\mathbf{C}_{\\mathrm{in}}'),
  Cout: S('Cout', '\\mathbf{C}_{\\mathrm{out}}'),
  C22: S('C22', 'C_{22}'),
  C23: S('C23', 'C_{23}'),
  C33: S('C33', 'C_{33}'),
  C44: S('C44', 'C_{44}'),
  C55: S('C55', 'C_{55}'),
  C66: S('C66', 'C_{66}'),
  eta: S('etaxi', '\\eta'),
  xi: S('etaxi', '\\xi'),
  Jhat: S('Jhat', '\\hat{\\mathbf{J}}'),
  J22: S('Jhat', '\\hat J_{22}'),
  J23: S('Jhat', '\\hat J_{23}'),
  J32: S('Jhat', '\\hat J_{32}'),
  J33: S('Jhat', '\\hat J_{33}'),
  epsbar: S('epsbar', '\\bar{\\boldsymbol{\\varepsilon}}'),
  uhat: S('uhat', "\\hat{\\mathbf{u}}'"),
  W: S('W', '\\mathbf{W}'),
  Bbar: S('Bbar', '\\bar{\\mathbf{B}}'),
  Abar: S('Abar', '\\bar{\\mathbf{A}}'),
  K: S('K', '\\mathbf{K}'),
  that: S('that', '\\hat{\\mathbf{t}}'),
  N: S('Nn', '\\mathbf{N}'),
  Cm: S('Cmat', '\\mathbf{C}'),
  Abb: S('Abb', '\\mathbb{A}^{(k)}'),
  v: S('v', 'v^{(k)}'),
  Nk: S('Nk', 'N_k'),
  sigbar: S('sigbar', '\\bar{\\boldsymbol{\\sigma}}'),
  Cstar: S('Cstar', '\\mathbf{C}^*'),
  CstarCore: S('CstarCore', '\\mathbf{C}^*_{\\mathrm{core}}'),
  Rm: S('Rm', '\\mathbf{R}'),
  Sstar: S('Sstar', '\\mathbf{S}^*')
};
const A = (i: number) => S('Acoef', `A_${i}`);

// o espelhamento muda algum termo de C*? (só os acoplamentos com um índice 3 trocam de sinal)
function mirrorChanges(C: number[][], Ccore: number[][]) {
  const escala = Math.max(...C.flat().map(Math.abs));
  return C.some((linha, i) => linha.some((x, j) => Math.abs(x - Ccore[i][j]) > 1e-9 * escala));
}
const A7 = S('A7', 'A_7');
const yv = (j: number, p: number | string) => S('yp', `y_${j}^{(${p})}`);
const W_ = (mn: string) => S('W', `W_{i(${mn})}`);
const uh = (i: number) => S('uhat', `\\hat{\\mathbf{u}}'^{(${i})}`);

// ---------------------------------------------------------------- componente

export default function StepByStep({
  fvtText,
  nSubvolumes,
  stressUnit,
  phaseColors = []
}: {
  fvtText: string | undefined;
  nSubvolumes: number;
  stressUnit: string;
  // cor de cada fase, na ordem dos materiais do .fvt (a mesma do modelador)
  phaseColors?: string[];
}) {
  const [q, setQ] = useState(1);
  const [draft, setDraft] = useState('1');
  const [data, setData] = useState<PassoAPasso | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tip, setTip] = useState<Tip | null>(null);

  useEffect(() => {
    if (!fvtText) return;
    let vivo = true;
    setBusy(true);
    setError(null);
    passoAPassoFvdam(fvtText, q)
      .then((d) => vivo && setData(d))
      .catch((e) => vivo && setError(e instanceof Error ? e.message : String(e)))
      .finally(() => vivo && setBusy(false));
    return () => {
      vivo = false;
    };
  }, [fvtText, q]);

  // outra célula com menos subvolumes: volta ao primeiro
  useEffect(() => {
    if (q > nSubvolumes) {
      setQ(1);
      setDraft('1');
    }
  }, [nSubvolumes, q]);

  // o tooltip some ao rolar (a posição é fixa na janela)
  useEffect(() => {
    if (!tip) return;
    const fechar = () => setTip(null);
    window.addEventListener('scroll', fechar, true);
    return () => window.removeEventListener('scroll', fechar, true);
  }, [tip]);

  // um subvolume de cada fase, para pular direto
  const firstOfPhase = useMemo(() => {
    if (!data) return [];
    return data.materiais.map((m, k) => ({
      label: m.rotulo,
      q: data.materiais_sv.indexOf(k) + 1
    }));
  }, [data]);

  function go(value: number) {
    const v = Math.min(Math.max(1, Math.round(value)), nSubvolumes);
    setDraft(String(v));
    setQ(v);
  }

  // tooltip: o KaTeX marca os termos com data-sym (ver stepGlossary.sym)
  function onOver(e: MouseEvent<HTMLDivElement>) {
    const el = (e.target as HTMLElement).closest('[data-sym]') as HTMLElement | null;
    if (!el || el.closest('.sbs-tip')) {
      if (tip && !el) setTip(null);
      return;
    }
    const key = el.dataset.sym ?? '';
    if (tip?.key === key) return;
    const r = el.getBoundingClientRect();
    const largura = 352; // = max-width do tooltip (22rem)
    setTip({
      key,
      left: Math.max(8, Math.min(r.left, window.innerWidth - largura - 8)),
      top: r.bottom + 6
    });
  }

  if (!fvtText)
    return <p className="sbs-empty">Run the Python core to see the step-by-step formulation.</p>;

  const unit = stressUnit ? ` (${stressUnit})` : '';
  const d = data;

  return (
    <div className="sbs" aria-busy={busy} onMouseOver={onOver} onMouseLeave={() => setTip(null)}>
      <div className="sbs-toolbar">
        <form
          className="sbs-focus"
          onSubmit={(e) => {
            e.preventDefault();
            go(Number(draft));
          }}
        >
          <label htmlFor="sbs-q">Subvolume in focus</label>
          <input
            id="sbs-q"
            type="number"
            min={1}
            max={nSubvolumes}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => go(Number(draft))}
            className="mono"
          />
          <span className="sbs-muted">
            of {nSubvolumes}
            {d && d.q === q ? ` · ${d.rotulo}` : ''}
          </span>
        </form>
        {firstOfPhase.length > 1 && (
          <div className="sbs-jump" role="group" aria-label="First subvolume of each phase">
            {firstOfPhase
              .filter((p) => p.q > 0)
              .map((p) => (
                <button
                  key={p.label + p.q}
                  type="button"
                  className="btn"
                  aria-pressed={q === p.q}
                  onClick={() => go(p.q)}
                >
                  {p.label} (q = {p.q})
                </button>
              ))}
          </div>
        )}
        <span className="sbs-muted sbs-status" role="status">
          {busy ? 'Computing…' : d ? `Python core · ${(d.tempo_s * 1000).toFixed(0)} ms` : ''}
        </span>
      </div>

      <p className="sbs-intro">
        Read-only walkthrough of the parametric FVDAM formulation for the cell that was solved,
        following {PAPER}. Stiffness components use the notation of the paper: C₂₂ = C₂₂₂₂, C₂₃ =
        C₂₂₃₃, C₃₃ = C₃₃₃₃, C₄₄ = C₂₃₂₃, C₅₅ = C₁₃₁₃, C₆₆ = C₁₂₁₂. The cell lies in the y₂–y₃ plane
        and y₁ is the continuous direction. Stresses and stiffnesses are in the model units{unit}.
        Hover over a term of an equation to see what it is; each step also lists its symbols.
      </p>

      {data && <Overview cells={OVERVIEW} />}

      {error && (
        <div role="alert" className="notice notice-warn">
          {error}
        </div>
      )}

      {d && (
        <div className="sbs-cells">
          {/* 1 ------------------------------------------------------------ fases */}
          <Cell
            n={1}
            title="Phases and stiffness"
            symbols={['sigma', 'eps', 'C', 'Cin', 'Cout', 'C22', 'C23', 'C33', 'C44', 'C55', 'C66']}
            source={
              <Source
                paper="Eqs. (7), (26) and (29)"
                code={[
                  ['malha.py', 'Material.rigidez'],
                  ['material.py', 'rigidez_isotropica, rigidez_ortotropica']
                ]}
              />
            }
          >
            <p>
              Each phase enters through its 6 × 6 stiffness in Voigt notation, order [11, 22, 33,
              23, 13, 12]. Because y₁ is continuous, the problem splits into an out-of-plane
              (antiplane) part and an in-plane part, each with its own stiffness block.
            </p>
            <Eq tex={`${s.sigma} = ${s.C}\\,${s.eps}`} n="7" />
            <Eq
              tex={`${s.Cin}=\\begin{bmatrix}${s.C22}&${s.C23}&0\\\\${s.C23}&${s.C33}&0\\\\0&0&${s.C44}\\end{bmatrix},\\qquad ${s.Cout}=\\begin{bmatrix}${s.C66}&0\\\\0&${s.C55}\\end{bmatrix}`}
              n="29"
            />
            <StressFigure />
            <Out>
              <Table
                head={['Phase', 'Volume fraction v']}
                rows={d.materiais.map((m) => [m.rotulo, fmt(m.fracao)])}
              />
              <Value tex={`${S('C', `\\mathbf{C}^{(${d.q})}`)} = ${texMatrix(d.C)}`} />
              <Value
                tex={`${s.Cin} = ${texMatrix(d.Cin)},\\quad ${s.Cout} = ${texMatrix(d.Cout)}`}
              />
            </Out>
          </Cell>

          {/* 2 ------------------------------------------------------------ mapeamento */}
          <Cell
            n={2}
            title={`Parametric mapping of subvolume ${d.q}`}
            symbols={['y', 'yp', 'Np', 'etaxi', 'n', 'L']}
            source={
              <Source
                paper="Eqs. (1)–(2) and Sec. 2 (face normals)"
                code={[['nucleo.py', 'calcDB']]}
              />
            }
          >
            <p>
              The subvolume is the image of the reference square (η, ξ) ∈ [−1, 1]² under bilinear
              shape functions of its four vertices, numbered counterclockwise. Face Fᵢ joins
              vertices i and i + 1; its unit normal comes from the vertex coordinates.
            </p>
            <Eq
              tex={`${S('y', 'y_j')}(${s.eta},${s.xi})=\\sum_{p=1}^{4} ${S('Np', 'N_p')}(${s.eta},${
                s.xi
              })\\,${S('yp', 'y_j^{(p)}')},\\qquad j=2,3`}
              n="1"
            />
            <Eq
              tex={[1, 2, 3, 4]
                .map(
                  (p) =>
                    `${S('Np', `N_${p}`)}=\\tfrac14(1${p === 2 || p === 3 ? '+' : '-'}${s.eta})(1${
                      p >= 3 ? '+' : '-'
                    }${s.xi})`
                )
                .join(',\\quad ')}
              n="2"
            />
            <Eq
              tex={`${S('n', 'n_2^{(i)}')}=\\frac{${yv(3, 'i+1')}-${yv(3, 'i')}}{${S(
                'L',
                'L_i'
              )}},\\qquad ${S('n', 'n_3^{(i)}')}=-\\frac{${yv(2, 'i+1')}-${yv(2, 'i')}}{${S(
                'L',
                'L_i'
              )}}`}
            />
            <Out>
              <MappingFigure
                q={d.q}
                area={d.area}
                polys={d.poligonos}
                faces={d.faces}
                phaseOf={d.materiais_sv}
                colors={phaseColors}
                onFocus={go}
              />
              <Table
                head={['Vertex p', 'y₂', 'y₃']}
                rows={d.vertices.map((v, p) => [`${p + 1}`, fmt(v[0]), fmt(v[1])])}
              />
              <Table
                head={['Face', 'Global face', 'Lᵢ', 'n₂ (core)', 'n₃ (core)']}
                rows={d.faces.map((f, i) => [
                  `F${sub(String(i + 1))}`,
                  `${f}`,
                  fmt(d.L[i]),
                  fmt(d.n2[i]),
                  fmt(d.n3[i])
                ])}
              />
            </Out>
          </Cell>

          {/* 3 ------------------------------------------------------------ jacobiano */}
          <Cell
            n={3}
            title="Jacobian and volume fraction"
            symbols={['J', 'Acoef', 'A7', 'Jhat', 'yp', 'etaxi', 'v', 'Vk', 'Vcell']}
            source={<Source paper="Eqs. (10)–(12) and (34)" code={[['nucleo.py', 'calcDB']]} />}
          >
            <p>
              Derivatives in (y₂, y₃) are obtained from those in (η, ξ) through the inverse of the
              volume-averaged Jacobian, which depends only on A₁, A₃, A₄ and A₆.
            </p>
            <Eq
              tex={`${S('J', '\\mathbf{J}')}=\\begin{bmatrix}${A(1)}+${A(2)}${s.xi} & ${A(4)}+${A(
                5
              )}${s.xi}\\\\ ${A(3)}+${A(2)}${s.eta} & ${A(6)}+${A(5)}${s.eta}\\end{bmatrix}`}
              n="10"
            />
            <Eq
              tex={`${A(1)}=\\tfrac14\\left(-${yv(2, 1)}+${yv(2, 2)}+${yv(2, 3)}-${yv(
                2,
                4
              )}\\right),\\quad ${A(3)}=\\tfrac14\\left(-${yv(2, 1)}-${yv(2, 2)}+${yv(2, 3)}+${yv(
                2,
                4
              )}\\right)`}
            />
            <Eq
              tex={`${A(4)}=\\tfrac14\\left(-${yv(3, 1)}+${yv(3, 2)}+${yv(3, 3)}-${yv(
                3,
                4
              )}\\right),\\quad ${A(6)}=\\tfrac14\\left(-${yv(3, 1)}-${yv(3, 2)}+${yv(3, 3)}+${yv(
                3,
                4
              )}\\right)`}
            />
            <Eq
              tex={`${S('Jhat', '\\bar{\\mathbf{J}}^{-1}')}=${
                s.Jhat
              }=\\frac{1}{${A7}}\\begin{bmatrix}${A(6)}&-${A(4)}\\\\-${A(3)}&${A(
                1
              )}\\end{bmatrix}=\\begin{bmatrix}${s.J22}&${s.J23}\\\\ ${s.J32}&${
                s.J33
              }\\end{bmatrix},\\qquad ${A7}=${A(1)}${A(6)}-${A(3)}${A(4)}`}
              n="12"
            />
            <Eq tex={`${s.v}=\\frac{${S('Vk', 'V^{(k)}')}}{${S('Vcell', 'V')}}`} />
            <Out>
              <Value
                tex={`${A(1)} = ${num(d.A1)},\\; ${A(3)} = ${num(d.A3, Math.abs(d.A1))},\\; ${A(
                  4
                )} = ${num(d.A4, Math.abs(d.A6))},\\; ${A(6)} = ${num(d.A6)},\\; ${A7} = ${num(
                  d.A7
                )}`}
              />
              <Value tex={`${s.Jhat} = ${texMatrix(d.Jinv)}`} />
              <Value
                tex={`${S('Vk', `V^{(${d.q})}`)} = ${num(Math.abs(d.area))},\\quad ${S(
                  'Vcell',
                  'V'
                )} = ${num(Math.abs(d.area_total))},\\quad ${S('v', `v^{(${d.q})}`)} = ${num(
                  d.peso
                )}`}
              />
              <p className="sbs-note">
                The core measures y₃ in the opposite direction to the file (y₃ → −y₃). With this,
                meshes from the app&apos;s generator and the fitted mesh follow the counterclockwise
                numbering of the paper, and A₄, A₆, A₇, the face normals and the signed area come
                out as in the paper; meshes numbered the other way give them with the opposite sign.
                {d.area >= 0
                  ? ' In this mesh the signed area is positive, as in the paper.'
                  : ' This mesh is numbered the other way: its signed area is negative.'}{' '}
                The volume fractions v⁽ᵏ⁾ are not affected. Steps 3 to 9 work in this mirrored cell;
                the effective stiffness is mapped back to the cell as drawn at the end of step 9.
              </p>
            </Out>
          </Cell>

          {/* 4 ------------------------------------------------------------ campo de deslocamento */}
          <Cell
            n={4}
            title="Displacement field and local equilibrium"
            symbols={[
              'u',
              'x',
              'epsbar',
              'uprime',
              'etaxi',
              'W',
              'uhat',
              'Bbar',
              'PNM',
              'Phi',
              'Theta',
              'Jhat'
            ]}
            source={
              <Source
                paper="Eqs. (3)–(4), (14)–(18) and Appendix"
                code={[['nucleo.py', 'calcPhiTheta, calcLocal']]}
              />
            }
          >
            <p>
              Inside each subvolume, the fluctuating displacement is a second-order Legendre-type
              polynomial in (η, ξ). Averaging it over the faces and satisfying equilibrium in the
              volume-averaged sense expresses all coefficients W through the four surface-averaged
              face displacements û′.
            </p>
            <Eq
              tex={`${S('u', 'u_i^{(k)}')}=${S('epsbar', '\\bar\\varepsilon_{ij}')}\\,${S(
                'x',
                'x_j'
              )}+${S('uprime', "u_i'^{(k)}")}`}
              n="3"
            />
            <Eq
              tex={`${S('uprime', "u_i'^{(k)}")}=${W_('00')}+${s.eta}\\,${W_('10')}+${s.xi}\\,${W_(
                '01'
              )}+\\tfrac12(3${s.eta}^2-1)\\,${W_('20')}+\\tfrac12(3${s.xi}^2-1)\\,${W_('02')}`}
              n="4"
            />
            <Eq
              tex={`${s.W}=${s.Bbar}\\left[${uh(1)}\\;${uh(2)}\\;${uh(3)}\\;${uh(
                4
              )}\\right]^{T},\\qquad ${s.Bbar}=${S('PNM', '\\mathbf{P}')}-${S(
                'PNM',
                '\\mathbf{N}'
              )}\\,${S('Phi', '\\boldsymbol{\\Phi}')}^{-1}${S(
                'Theta',
                '\\boldsymbol{\\Theta}'
              )}\\,${S('PNM', '\\mathbf{M}')}`}
              n="18"
            />
            <Eq
              tex={`${S('Phi', '\\Phi_{11}^{\\mathrm{in}}')}=${s.C22}\\left(${s.J22}^2+${
                s.J23
              }^2\\right)+${s.C44}\\left(${s.J32}^2+${s.J33}^2\\right),\\qquad ${S(
                'Phi',
                '\\Phi^{\\mathrm{out}}'
              )}=${s.C66}\\left(${s.J22}^2+${s.J23}^2\\right)+${s.C55}\\left(${s.J32}^2+${
                s.J33
              }^2\\right)`}
            />
            <LegendreModes />
            <Out>
              <Value
                tex={`${S('Phi', '\\boldsymbol{\\Phi}_{\\mathrm{in}}')} = ${texMatrix(
                  d.Phi_in
                )},\\quad ${S('Theta', '\\boldsymbol{\\Theta}_{\\mathrm{in}}')} = ${texMatrix(
                  d.Theta_in
                )}`}
              />
              <Value
                tex={`${S('Phi', '\\Phi_{\\mathrm{out}}')} = ${num(d.Phi_out)},\\quad ${S(
                  'Theta',
                  '\\boldsymbol{\\Theta}_{\\mathrm{out}}'
                )} = ${texMatrix(d.Theta_out)}`}
              />
              <More label="B̄ in-plane (8 × 8) and out-of-plane (4 × 4)">
                <Value
                  tex={`${S('Bbar', '\\bar{\\mathbf{B}}_{\\mathrm{in}}')} = ${texMatrix(
                    d.Bbar_in
                  )}`}
                />
                <Value
                  tex={`${S('Bbar', '\\bar{\\mathbf{B}}_{\\mathrm{out}}')} = ${texMatrix(
                    d.Bbar_out
                  )}`}
                />
              </More>
              <p className="sbs-note">
                The Appendix of {PAPER} prints C₅₅ in the second term of the in-plane Φ₁₁; the
                equilibrium equations, Eq. (16), require C₄₄, which is what the core uses. The two
                coincide only for isotropic phases.
              </p>
            </Out>
          </Cell>

          {/* 5 ------------------------------------------------------------ rigidez local */}
          <Cell
            n={5}
            title="Local stiffness matrix"
            symbols={['that', 'Nn', 'Cmat', 'epsbar', 'Abar', 'W', 'Bbar', 'uhat', 'K']}
            source={
              <Source
                paper="Eqs. (30)–(31) and Appendix (Ā = DCEBA)"
                code={[['nucleo.py', 'calcLocal, calcForces']]}
              />
            }
          >
            <p>
              Surface-averaged tractions on the four faces follow from the stresses through the
              Cauchy relations. Replacing W by B̄û′ gives the local stiffness matrix K that relates
              face tractions to face displacements. Unknowns are ordered by face: (û′₂, û′₃) on
              F₁…F₄ in-plane, û′₁ on F₁…F₄ out-of-plane.
            </p>
            <Eq tex={`${s.that}=${s.N}${s.Cm}\\,${s.epsbar}+${s.Abar}\\,${s.W}`} n="30" />
            <Eq
              tex={`${s.that}=${s.N}${s.Cm}\\,${s.epsbar}+${s.Abar}${s.Bbar}\\,${s.uhat}=${s.N}${s.Cm}\\,${s.epsbar}+${s.K}\\,${s.uhat}`}
              n="31"
            />
            <Out>
              <Value
                tex={`${S('K', `\\mathbf{K}^{(${d.q})}_{\\mathrm{in}}`)} = ${texMatrix(d.K_in)}`}
              />
              <Value
                tex={`${S('K', `\\mathbf{K}^{(${d.q})}_{\\mathrm{out}}`)} = ${texMatrix(d.K_out)}`}
              />
              <MatrixHeatmap
                m={d.K_in}
                labels={DOF_LABELS}
                caption={`K⁽${d.q}⁾ in-plane as a colour map (blue negative, red positive); rows and columns are the face unknowns. Hover a cell for its value.`}
              />
              <More label="Ā and the load term −NC">
                <Value
                  tex={`${S('Abar', '\\bar{\\mathbf{A}}_{\\mathrm{in}}')} = ${texMatrix(
                    d.Abar_in
                  )}`}
                />
                <Value
                  tex={`${S('Abar', '\\bar{\\mathbf{A}}_{\\mathrm{out}}')} = ${texMatrix(
                    d.Abar_out
                  )}`}
                />
                <Value
                  tex={`-${s.N}${S('Cmat', '\\mathbf{C}_{\\mathrm{in}}')} = ${texMatrix(
                    d.NC_in
                  )}\\quad\\text{columns: } \\bar\\varepsilon_{11},\\ \\bar\\varepsilon_{22},\\ \\bar\\varepsilon_{33},\\ 2\\bar\\varepsilon_{23}`}
                />
                <Value
                  tex={`-${s.N}${S('Cmat', '\\mathbf{C}_{\\mathrm{out}}')} = ${texMatrix(
                    d.NC_out
                  )}\\quad\\text{columns: } 2\\bar\\varepsilon_{12},\\ 2\\bar\\varepsilon_{13}`}
                />
              </More>
            </Out>
          </Cell>

          {/* 6 ------------------------------------------------------------ montagem */}
          <Cell
            n={6}
            title="Global assembly and periodicity"
            symbols={['Kglob', 'Uglob', 'DeltaC', 'epsbar']}
            source={
              <Source
                paper="Eq. (32) and Sec. 2.4"
                code={[['nucleo.py', 'calcDof, _montar_matriz, splu']]}
              />
            }
          >
            <p>
              A face shared by two subvolumes, or two opposite faces on the cell boundary
              (periodicity), gets one global number, which enforces traction and displacement
              continuity. Restrained faces remove the rigid-body motion. The core assembles sparse
              matrices and factors each one once (sparse LU) for all average-strain cases.
            </p>
            <Eq
              tex={['out', 'in']
                .map(
                  (t) =>
                    `${S('Kglob', `\\mathbf{K}^{\\mathrm{global}}_{\\mathrm{${t}}}`)}\\,${S(
                      'Uglob',
                      `\\hat{\\mathbf{U}}'_{\\mathrm{${t}}}`
                    )}=${S('DeltaC', `\\Delta\\mathbf{C}_{\\mathrm{${t}}}`)}\\,${S(
                      'epsbar',
                      `\\bar{\\boldsymbol{\\varepsilon}}_{\\mathrm{${t}}}`
                    )}`
                )
                .join(',\\qquad ')}
              n="32"
            />
            <Out>
              <SparsityFigure esp={d.esparsidade} faces={d.faces} />
              <Table
                head={['Problem', 'Unknowns', 'Free', 'Non-zeros', 'Cases']}
                rows={[
                  [
                    'In-plane',
                    `${d.global.gl_in}`,
                    `${d.global.livres_in}`,
                    `${d.global.nnz_in}`,
                    '4'
                  ],
                  [
                    'Out-of-plane',
                    `${d.global.gl_out}`,
                    `${d.global.livres_out}`,
                    `${d.global.nnz_out}`,
                    '2'
                  ]
                ]}
              />
              <p className="sbs-muted">
                Subvolume {d.q}: faces F₁…F₄ are global faces {d.faces.join(', ')}.
              </p>
            </Out>
          </Cell>

          {/* 7 ------------------------------------------------------------ casos */}
          <Cell
            n={7}
            title="Average-strain cases and local solution"
            symbols={['eps', 'epsbar', 'uprime', 'y', 'uhat', 'W']}
            source={
              <Source paper="Eqs. (8), (19)–(23) and Sec. 2.5" code={[['nucleo.py', 'calcConc']]} />
            }
          >
            <p>
              The global systems are solved once per unit average strain: four in-plane cases (ε̄₁₁,
              ε̄₂₂, ε̄₃₃, ε̄₂₃) and two out-of-plane cases (ε̄₁₂, ε̄₁₃). The face displacements of the
              subvolume give back W, and from W its average strains.
            </p>
            <Eq
              tex={`${S('eps', '\\varepsilon_{ij}^{(k)}')}=${S(
                'epsbar',
                '\\bar\\varepsilon_{ij}'
              )}+\\frac12\\left(\\frac{\\partial ${S('uprime', "u_i'^{(k)}")}}{\\partial ${S(
                'y',
                'y_j'
              )}}+\\frac{\\partial ${S('uprime', "u_j'^{(k)}")}}{\\partial ${S(
                'y',
                'y_i'
              )}}\\right)`}
              n="8"
            />
            <Out>
              <CasesFigure
                P={d.poligonos[d.q - 1]}
                uIn={d.u_in}
                uOut={d.u_out}
                color={phaseColors[d.material] ?? '#9aa1ad'}
              />
              <Value
                tex={`${S('uhat', `\\hat{\\mathbf{u}}'^{(${d.q})}_{\\mathrm{in}}`)} = ${texMatrix(
                  d.u_in
                )}\\quad\\text{rows: } (\\hat u'_2, \\hat u'_3) \\text{ on } F_1\\ldots F_4;\\ \\text{columns: cases } \\bar\\varepsilon_{11}, \\bar\\varepsilon_{22}, \\bar\\varepsilon_{33}, \\bar\\varepsilon_{23}`}
              />
              <Value
                tex={`${S('uhat', `\\hat{\\mathbf{u}}'^{(${d.q})}_{\\mathrm{out}}`)} = ${texMatrix(
                  d.u_out
                )}\\quad\\text{rows: } \\hat u'_1 \\text{ on } F_1\\ldots F_4;\\ \\text{columns: } \\bar\\varepsilon_{12}, \\bar\\varepsilon_{13}`}
              />
              <More label="Coefficients W">
                <Value
                  tex={`\\begin{bmatrix}${S('W', '\\mathbf{W}_2')}\\\\ ${S(
                    'W',
                    '\\mathbf{W}_3'
                  )}\\end{bmatrix} = ${texMatrix(
                    d.W_in
                  )}\\quad\\text{rows: } W_{i(10)}, W_{i(01)}, W_{i(20)}, W_{i(02)}`}
                />
                <Value tex={`${S('W', '\\mathbf{W}_1')} = ${texMatrix(d.W_out)}`} />
              </More>
            </Out>
          </Cell>

          {/* 8 ------------------------------------------------------------ concentração */}
          <Cell
            n={8}
            title="Strain concentration"
            symbols={['epskbar', 'Abb', 'epsbar', 'v']}
            source={<Source paper="Eq. (33)" code={[['nucleo.py', 'calcConc']]} />}
          >
            <p>
              Each column of the Hill strain concentration matrix 𝔸⁽ᵏ⁾ is the average strain of the
              subvolume under one unit average strain of the cell.
            </p>
            <Eq
              tex={`${S('epskbar', '\\bar{\\boldsymbol{\\varepsilon}}^{(k)}')}=${s.Abb}\\,${
                s.epsbar
              }`}
              n="33"
            />
            <Out>
              <ConcentrationMap q={d.q} polys={d.poligonos} aDiag={d.A_diag} onFocus={go} />
              <Value tex={`${S('Abb', `\\mathbb{A}^{(${d.q})}`)} = ${texMatrix(d.A)}`} />
              <Table
                head={['Diagonal term', 'min', 'max', 'Σ v⁽ᵏ⁾ 𝔸⁽ᵏ⁾']}
                rows={VOIGT.map((ij, c) => {
                  const col = d.A_diag.map((r) => r[c]);
                  const mean = col.reduce((acc, v, k) => acc + (v * d.areas[k]) / d.area_total, 0);
                  return [
                    `𝔸${sub(ij + ij)}`,
                    fmt(Math.min(...col)),
                    fmt(Math.max(...col)),
                    fmt(mean)
                  ];
                })}
              />
              <p className="sbs-muted">
                The volume average of 𝔸⁽ᵏ⁾ over all subvolumes is the identity: the subvolume
                strains average back to the applied strain.
              </p>
            </Out>
          </Cell>

          {/* 9 ------------------------------------------------------------ C* */}
          <Cell
            n={9}
            title="Homogenized stiffness"
            symbols={[
              'sigbar',
              'sigbark',
              'v',
              'Nk',
              'Cstar',
              'epsbar',
              'C',
              'Abb',
              'CstarCore',
              'Rm'
            ]}
            source={<Source paper="Eqs. (34)–(36)" code={[['nucleo.py', 'homogenize']]} />}
          >
            <p>
              The average stress is the volume-weighted sum of the subvolume stresses; with the
              localization relations it gives the effective stiffness as a sum of one term per
              subvolume.
            </p>
            <Eq
              tex={`${s.sigbar}=\\sum_{k=1}^{${s.Nk}} ${s.v}\\,${S(
                'sigbark',
                '\\bar{\\boldsymbol{\\sigma}}^{(k)}'
              )},\\qquad ${s.sigbar}=${s.Cstar}\\,${s.epsbar}`}
              n="34–35"
            />
            <Eq tex={`${s.CstarCore}=\\sum_{k=1}^{${s.Nk}} ${s.v}\\,${s.C}\\,${s.Abb}`} n="36" />
            <p>
              The sum is taken in the mirrored cell used by the core (y₃ → −y₃). Mirroring the
              result back gives the stiffness of the cell as drawn, with y₃ pointing up:
            </p>
            <Eq
              tex={`${s.Cstar}=${s.Rm}\\,${s.CstarCore}\\,${s.Rm},\\qquad ${s.Rm}=\\mathrm{diag}(1,1,1,-1,-1,1)`}
            />
            <Out>
              <ContributionBars
                contrib={d.contrib_fases}
                names={d.materiais.map((m) => m.rotulo)}
                colors={phaseColors}
              />
              <Value
                tex={`${S('v', `v^{(${d.q})}`)}\\,${S('C', `\\mathbf{C}^{(${d.q})}`)}${S(
                  'Abb',
                  `\\mathbb{A}^{(${d.q})}`
                )} = ${texMatrix(d.CA.map((r) => r.map((x) => x * d.peso)))}`}
              />
              <Value tex={`${s.CstarCore} = ${texMatrix(d.Cstar_nucleo)}`} />
              <Value tex={`${s.Cstar} = ${texMatrix(d.Cstar)}`} />
              <p className="sbs-muted">
                {mirrorChanges(d.Cstar, d.Cstar_nucleo)
                  ? 'The coupling terms with a single index 3 (C₁₁₂₃, C₂₂₂₃, C₃₃₂₃, C₁₂₁₃) change sign: the cell is not symmetric about the y₂ axis.'
                  : 'Nothing changes here: the cell is symmetric about the y₂ axis, so the terms that flip sign are zero.'}
              </p>
            </Out>
          </Cell>

          {/* 10 ----------------------------------------------------------- constantes */}
          <Cell
            n={10}
            title="Engineering constants"
            symbols={['Sstar', 'Cstar', 'Estar', 'nustar', 'Gstar']}
            source={<Source paper="Eq. (37)" code={[['nucleo.py', 'constantes_engenharia']]} />}
          >
            <p>The engineering moduli follow from the effective compliance S* = [C*]⁻¹.</p>
            <Eq
              tex={[
                `${S('Estar', 'E_{11}^*')}=\\frac{1}{${S('Sstar', 'S_{11}^*')}}`,
                `${S('Estar', 'E_{22}^*')}=\\frac{1}{${S('Sstar', 'S_{22}^*')}}`,
                `${S('Estar', 'E_{33}^*')}=\\frac{1}{${S('Sstar', 'S_{33}^*')}}`,
                `\\frac{${S('nustar', '\\nu_{23}^*')}}{${S('Estar', 'E_{22}^*')}}=-${S(
                  'Sstar',
                  'S_{32}^*'
                )}`,
                `${S('Gstar', 'G_{23}^*')}=\\frac{1}{${S('Sstar', 'S_{44}^*')}}`,
                `${S('Gstar', 'G_{13}^*')}=\\frac{1}{${S('Sstar', 'S_{55}^*')}}`,
                `${S('Gstar', 'G_{12}^*')}=\\frac{1}{${S('Sstar', 'S_{66}^*')}}`
              ].join(',\\quad ')}
              n="37"
            />
            <Out>
              <Value tex={`${s.Sstar} = ${texMatrix(d.Sstar)}`} />
              <Value
                tex={(() => {
                  const Sm = d.Sstar;
                  const E = [1 / Sm[0][0], 1 / Sm[1][1], 1 / Sm[2][2]];
                  return [
                    `${S('Estar', 'E_{11}^*')} = ${num(E[0])}`,
                    `${S('Estar', 'E_{22}^*')} = ${num(E[1])}`,
                    `${S('Estar', 'E_{33}^*')} = ${num(E[2])}`,
                    `${S('nustar', '\\nu_{23}^*')} = ${num(-Sm[2][1] * E[1])}`,
                    `${S('Gstar', 'G_{23}^*')} = ${num(1 / Sm[3][3])}`,
                    `${S('Gstar', 'G_{13}^*')} = ${num(1 / Sm[4][4])}`,
                    `${S('Gstar', 'G_{12}^*')} = ${num(1 / Sm[5][5])}`
                  ].join(',\\; ');
                })()}
              />
            </Out>
          </Cell>
        </div>
      )}
      {tip && <SymbolTip tip={tip} />}
    </div>
  );
}
