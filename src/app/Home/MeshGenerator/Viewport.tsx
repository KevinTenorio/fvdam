// Viewport da célula unitária em SVG.
// - Eixos da FVDAM: célula no plano x₂–x₃ (x₂ para a direita, x₃ para cima) e x₁, a direção
//   contínua, saindo do plano (antes o desenho tinha y para baixo).
// - Geometria e malha num grupo com a transformação do modelo: o traçado da malha é um
//   único <path> calculado uma vez por malha; zoom e pan só mudam a transformação.
// - Rótulos (ids de subvolume, nós e faces) em coordenadas de tela, com nível de detalhe:
//   só aparecem quando cabem e quando estão na área visível.
// - Ferramentas: selecionar/mover/redimensionar região, marcar faces de apoio, mover a vista.
import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState
} from 'react';
import { IMeshMaterial, IMeshRegion, IStuffToShow } from './MeshGenerator.model';
import { IState } from '/src/index.model';
import { UnitSystem } from '/src/commons/units';
import Icon from '/src/components/atoms/Icon';

export type Tool = 'select' | 'supports' | 'pan';

export interface ViewportHandle {
  fit: () => void;
  zoomBy: (factor: number) => void;
}

interface ViewportProps {
  cellW: number | null;
  cellH: number | null;
  regions: IMeshRegion[];
  materialById: Record<string, IMeshMaterial>;
  nodes: number[][];
  faces: number[][];
  elements: number[][];
  elementsFaces: number[][];
  correctedFacesIds: number[];
  supportedFaces: number[];
  // malha ajustada ao contorno: material de cada subvolume (as regiões não descrevem a célula)
  elementMaterials?: string[] | null;
  stuffToShow: IState<IStuffToShow>;
  selectedRegionId: string | null;
  onSelectRegion: (id: string | null) => void;
  onCommitRegion: (id: string, changes: Partial<IMeshRegion>) => void;
  onToggleFace: (faceIndex: number) => void;
  tool: Tool;
  setTool: (tool: Tool) => void;
  meshStale: boolean;
  onRegenerate: () => void;
  units: UnitSystem;
  empty: React.ReactNode;
  // pré-visualização das inclusões (contornos em coordenadas do modelo)
  overlay?: IOverlayShape[];
  // modo "escolher ponto": o próximo clique no desenho chama esta função
  onPickPoint?: ((x: number, y: number) => void) | null;
  pickHint?: string;
}

export interface IOverlayShape {
  key: string;
  d: string;
  color: string;
  cx: number;
  cy: number;
  copy: boolean;
  active: boolean;
}

// Camadas que o usuário liga e desliga no viewport (mesmos campos de stuffToShow)
const LAYERS: { key: keyof IStuffToShow; label: string }[] = [
  { key: 'elements', label: 'Subvolumes' },
  { key: 'elementsIds', label: 'Subvolume IDs' },
  { key: 'regionsMaterials', label: 'Materials' },
  { key: 'regionsLabels', label: 'Regions' },
  { key: 'inclusions', label: 'Inclusions' },
  { key: 'nodesIds', label: 'Nodes' },
  { key: 'facesIds', label: 'Faces' },
  { key: 'borderFacesIds', label: 'Border faces' },
  { key: 'supports', label: 'Supports' }
];

const TOOLS: { id: Tool; label: string; key: string; hint: string }[] = [
  {
    id: 'select',
    label: 'Select',
    key: 'V',
    hint: 'Click a region to select it; drag to move, drag the handles to resize'
  },
  { id: 'supports', label: 'Supports', key: 'S', hint: 'Click a face to restrain or release it' },
  {
    id: 'pan',
    label: 'Pan',
    key: 'H',
    hint: 'Drag to move the view (also: middle button or Space + drag)'
  }
];

const MAX_LABELS = 2500;
const HANDLE = 8;
type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
const HANDLES: Handle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const HANDLE_CURSOR: Record<Handle, string> = {
  n: 'ns-resize',
  s: 'ns-resize',
  e: 'ew-resize',
  w: 'ew-resize',
  ne: 'nesw-resize',
  sw: 'nesw-resize',
  nw: 'nwse-resize',
  se: 'nwse-resize'
};

// passo "redondo" para arrastar e para as setas: 1/1000 do tamanho da célula, em potência de 10
export function gridStep(cellW: number | null, cellH: number | null) {
  const size = Math.max(cellW || 1, cellH || 1);
  return Math.pow(10, Math.floor(Math.log10(size)) - 3);
}

function roundTo(value: number, step: number) {
  const digits = Math.max(0, -Math.floor(Math.log10(step)));
  return Number((Math.round(value / step) * step).toFixed(digits));
}

function fmt(value: number, step: number) {
  const digits = Math.max(0, -Math.floor(Math.log10(step)) - 1);
  return Number(value.toFixed(digits)).toString();
}

// comprimento "bonito" (1, 2 ou 5 × 10ⁿ) perto do alvo
function niceLength(target: number) {
  const power = Math.pow(10, Math.floor(Math.log10(target)));
  const candidates = [1, 2, 5, 10].map((m) => m * power);
  return candidates.reduce((best, c) =>
    Math.abs(c - target) < Math.abs(best - target) ? c : best
  );
}

function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  let t = len2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / len2 : 0;
  t = Math.max(0, Math.min(1, t));
  const cx = ax + t * dx - px;
  const cy = ay + t * dy - py;
  return Math.sqrt(cx * cx + cy * cy);
}

type Drag =
  | { kind: 'pan'; startX: number; startY: number; panX: number; panY: number; moved: boolean }
  | {
      kind: 'background';
      startX: number;
      startY: number;
      panX: number;
      panY: number;
      moved: boolean;
    }
  | {
      kind: 'move' | 'resize';
      handle?: Handle;
      id: string;
      startX: number;
      startY: number;
      origin: { x: number; y: number; width: number; height: number };
      moved: boolean;
    };

const Viewport = forwardRef<ViewportHandle, ViewportProps>(function Viewport(
  {
    cellW,
    cellH,
    regions,
    materialById,
    nodes,
    faces,
    elements,
    elementsFaces,
    correctedFacesIds,
    supportedFaces,
    elementMaterials = null,
    stuffToShow,
    selectedRegionId,
    onSelectRegion,
    onCommitRegion,
    onToggleFace,
    tool,
    setTool,
    meshStale,
    onRegenerate,
    units,
    empty,
    overlay = [],
    onPickPoint,
    pickHint
  },
  ref
) {
  const show = stuffToShow.state;
  const W = cellW && cellW > 0 ? cellW : 0;
  const H = cellH && cellH > 0 ? cellH : 0;
  const hasCell = W > 0 && H > 0;
  const step = gridStep(cellW, cellH);
  const unitLabel = units.length ? ` ${units.length}` : '';

  // ---------- tamanho e transformação ----------
  const boxRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [size, setSize] = useState({ width: 600, height: 500 });
  useEffect(() => {
    const element = boxRef.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const [view, setView] = useState({ k: 1, panX: 0, panY: 0 });
  const fit = useCallback(() => setView({ k: 1, panX: 0, panY: 0 }), []);
  // célula nova (abrir modelo, outro tamanho): volta ao enquadramento
  useEffect(fit, [W, H]);

  const base = hasCell ? 0.85 * Math.min(size.width / W, size.height / H) : 1;
  const scale = base * view.k;
  const ox = (size.width - W * scale) / 2 + view.panX;
  const oyTop = (size.height - H * scale) / 2 + view.panY;
  const sx = (x: number) => ox + x * scale;
  const sy = (y: number) => oyTop + (H - y) * scale;
  const toModel = (X: number, Y: number) => ({ x: (X - ox) / scale, y: H - (Y - oyTop) / scale });
  const latest = useRef({ base, scale, ox, oyTop, W, H, size, view });
  latest.current = { base, scale, ox, oyTop, W, H, size, view };

  // zoom em torno de um ponto da tela (o ponto do modelo sob o cursor fica parado)
  const zoomAt = useCallback((factor: number, X?: number, Y?: number) => {
    const l = latest.current;
    const cx = X ?? l.size.width / 2;
    const cy = Y ?? l.size.height / 2;
    const k = Math.min(400, Math.max(0.2, l.view.k * factor));
    const s2 = l.base * k;
    const mx = (cx - l.ox) / l.scale;
    const myFromTop = (cy - l.oyTop) / l.scale; // = H - y
    setView({
      k,
      panX: cx - mx * s2 - (l.size.width - l.W * s2) / 2,
      panY: cy - myFromTop * s2 - (l.size.height - l.H * s2) / 2
    });
  }, []);
  useImperativeHandle(ref, () => ({ fit, zoomBy: (factor) => zoomAt(factor) }), [fit, zoomAt]);

  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = svg.getBoundingClientRect();
      const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
      zoomAt(Math.exp(-delta * 0.0015), event.clientX - rect.left, event.clientY - rect.top);
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [zoomAt, hasCell]);

  // Espaço segurado = mover a vista
  const [spaceHeld, setSpaceHeld] = useState(false);
  useEffect(() => {
    const editable = (target: EventTarget | null) =>
      target instanceof HTMLElement &&
      (target.isContentEditable ||
        // Espaço num botão ou link continua acionando o controle
        ['INPUT', 'SELECT', 'TEXTAREA', 'BUTTON', 'A', 'SUMMARY'].includes(target.tagName));
    const down = (event: KeyboardEvent) => {
      if (event.code === 'Space' && !editable(event.target)) {
        if (!event.repeat) setSpaceHeld(true);
        event.preventDefault();
      }
    };
    const up = (event: KeyboardEvent) => {
      if (event.code === 'Space') setSpaceHeld(false);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  // ---------- geometria derivada (calculada uma vez por malha) ----------
  const meshPath = useMemo(() => {
    const parts: string[] = [];
    for (const element of elements) {
      const a = nodes[element[0]];
      const b = nodes[element[1]];
      const c = nodes[element[2]];
      const d = nodes[element[3]];
      if (!a || !b || !c || !d) continue;
      parts.push(`M${a[0]} ${a[1]}L${b[0]} ${b[1]}L${c[0]} ${c[1]}L${d[0]} ${d[1]}Z`);
    }
    return parts.join('');
  }, [nodes, elements]);

  const faceLengths = useMemo(
    () =>
      faces.map((face) => {
        const a = nodes[face[0]];
        const b = nodes[face[1]];
        return a && b ? Math.hypot(a[0] - b[0], a[1] - b[1]) : 0;
      }),
    [faces, nodes]
  );

  // menor face que chega a cada nó: o rótulo do nó só aparece se houver espaço em volta
  const nodeSpacing = useMemo(() => {
    const spacing = new Array(nodes.length).fill(Infinity);
    faces.forEach((face, index) => {
      const length = faceLengths[index];
      if (length < spacing[face[0]]) spacing[face[0]] = length;
      if (length < spacing[face[1]]) spacing[face[1]] = length;
    });
    return spacing;
  }, [faces, nodes, faceLengths]);

  // faces que pertencem a um só subvolume = bordas da célula (antes era O(faces × subvolumes) a cada desenho)
  const borderFace = useMemo(() => {
    const count = new Array(faces.length).fill(0);
    elementsFaces.forEach((list) => list.forEach((faceIndex) => count[faceIndex]++));
    return count.map((n) => n === 1);
  }, [faces, elementsFaces]);

  const supportedSet = useMemo(() => new Set(supportedFaces), [supportedFaces]);

  // ---------- arrastar regiões ----------
  const drag = useRef<Drag | null>(null);
  const [draft, setDraft] = useState<{
    id: string;
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);
  const [dragging, setDragging] = useState<Drag['kind'] | null>(null);
  const [pointer, setPointer] = useState<{ X: number; Y: number } | null>(null);
  const [hoverFace, setHoverFace] = useState<number | null>(null);

  const shownRegions = useMemo(
    () =>
      draft
        ? regions.map((region) => (region.id === draft.id ? { ...region, ...draft } : region))
        : regions,
    [regions, draft]
  );
  const selected = shownRegions.find((region) => region.id === selectedRegionId);

  // alvos de encaixe: bordas da célula e das outras regiões
  const snapTargets = useCallback(
    (id: string) => {
      const xs = new Set<number>([0, W]);
      const ys = new Set<number>([0, H]);
      regions.forEach((region) => {
        if (region.id === id) return;
        xs.add(region.x);
        xs.add(region.x + region.width);
        ys.add(region.y);
        ys.add(region.y + region.height);
      });
      return { xs: [...xs], ys: [...ys] };
    },
    [regions, W, H]
  );

  function snap(value: number, targets: number[], threshold: number, enabled: boolean) {
    if (enabled) {
      let best: number | null = null;
      for (const t of targets) {
        if (
          Math.abs(t - value) <= threshold &&
          (best === null || Math.abs(t - value) < Math.abs(best - value))
        ) {
          best = t;
        }
      }
      if (best !== null) return { value: best, snapped: true };
    }
    return { value: roundTo(value, step), snapped: false };
  }

  function regionAt(x: number, y: number) {
    for (let i = regions.length - 1; i >= 0; i--) {
      const r = regions[i];
      if (x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height) return r;
    }
    return null;
  }

  function faceAt(x: number, y: number) {
    const threshold = 8 / scale;
    let best = -1;
    let bestDist = threshold;
    for (let i = 0; i < faces.length; i++) {
      const a = nodes[faces[i][0]];
      const b = nodes[faces[i][1]];
      if (!a || !b) continue;
      if (
        x < Math.min(a[0], b[0]) - threshold ||
        x > Math.max(a[0], b[0]) + threshold ||
        y < Math.min(a[1], b[1]) - threshold ||
        y > Math.max(a[1], b[1]) + threshold
      )
        continue;
      const d = distToSegment(x, y, a[0], a[1], b[0], b[1]);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    }
    return best >= 0 ? best : null;
  }

  function localPoint(event: React.PointerEvent) {
    const rect = (svgRef.current as SVGSVGElement).getBoundingClientRect();
    return { X: event.clientX - rect.left, Y: event.clientY - rect.top };
  }

  function onPointerDown(event: React.PointerEvent<SVGSVGElement>) {
    if (!hasCell) return;
    const { X, Y } = localPoint(event);
    const m = toModel(X, Y);
    (event.currentTarget as Element).setPointerCapture(event.pointerId);
    const panStart = { startX: X, startY: Y, panX: view.panX, panY: view.panY, moved: false };
    if (event.button === 1 || tool === 'pan' || spaceHeld) {
      event.preventDefault();
      drag.current = { kind: 'pan', ...panStart };
      setDragging('pan');
      return;
    }
    if (event.button !== 0) return;
    if (onPickPoint) {
      onPickPoint(roundTo(m.x, step), roundTo(m.y, step));
      return;
    }
    if (tool === 'supports') {
      const face = faceAt(m.x, m.y);
      if (face !== null) {
        onToggleFace(face);
        return;
      }
      drag.current = { kind: 'background', ...panStart };
      return;
    }
    // ferramenta de seleção
    const handle = (event.target as Element).getAttribute?.('data-handle') as Handle | null;
    if (handle && selected) {
      drag.current = {
        kind: 'resize',
        handle,
        id: selected.id,
        startX: X,
        startY: Y,
        origin: { x: selected.x, y: selected.y, width: selected.width, height: selected.height },
        moved: false
      };
      setDragging('resize');
      return;
    }
    const hit = regionAt(m.x, m.y);
    if (hit) {
      if (hit.id !== selectedRegionId) onSelectRegion(hit.id);
      drag.current = {
        kind: 'move',
        id: hit.id,
        startX: X,
        startY: Y,
        origin: { x: hit.x, y: hit.y, width: hit.width, height: hit.height },
        moved: false
      };
      return;
    }
    drag.current = { kind: 'background', ...panStart };
  }

  function onPointerMove(event: React.PointerEvent<SVGSVGElement>) {
    if (!hasCell) return;
    const { X, Y } = localPoint(event);
    setPointer({ X, Y });
    const d = drag.current;
    if (!d) {
      if (tool === 'supports' && !spaceHeld) {
        const m = toModel(X, Y);
        setHoverFace(faceAt(m.x, m.y));
      } else if (hoverFace !== null) setHoverFace(null);
      return;
    }
    const dx = X - d.startX;
    const dy = Y - d.startY;
    if (!d.moved && Math.hypot(dx, dy) < 3) return;
    d.moved = true;
    if (d.kind === 'pan' || d.kind === 'background') {
      if (d.kind === 'background') setDragging('pan');
      setView((v) => ({ ...v, panX: d.panX + dx, panY: d.panY + dy }));
      return;
    }
    setDragging(d.kind);
    const snapOn = !event.altKey;
    const threshold = 6 / scale;
    const { xs, ys } = snapTargets(d.id);
    const o = d.origin;
    const mdx = dx / scale;
    const mdy = -dy / scale;
    if (d.kind === 'move') {
      // encaixa a borda (esquerda ou direita, baixo ou cima) mais próxima de um alvo
      const left = snap(o.x + mdx, xs, threshold, snapOn);
      const right = snap(o.x + o.width + mdx, xs, threshold, snapOn);
      let x = left.snapped || !right.snapped ? left.value : right.value - o.width;
      const bottom = snap(o.y + mdy, ys, threshold, snapOn);
      const top = snap(o.y + o.height + mdy, ys, threshold, snapOn);
      let y = bottom.snapped || !top.snapped ? bottom.value : top.value - o.height;
      x = Math.min(Math.max(0, x), Math.max(0, W - o.width));
      y = Math.min(Math.max(0, y), Math.max(0, H - o.height));
      setDraft({ id: d.id, x, y, width: o.width, height: o.height });
      return;
    }
    const h = d.handle || 'se';
    let x0 = o.x;
    let x1 = o.x + o.width;
    let y0 = o.y;
    let y1 = o.y + o.height;
    if (h.includes('w'))
      x0 = Math.min(Math.max(0, snap(o.x + mdx, xs, threshold, snapOn).value), x1 - step);
    if (h.includes('e'))
      x1 = Math.max(Math.min(W, snap(x1 + mdx, xs, threshold, snapOn).value), x0 + step);
    if (h.includes('s'))
      y0 = Math.min(Math.max(0, snap(o.y + mdy, ys, threshold, snapOn).value), y1 - step);
    if (h.includes('n'))
      y1 = Math.max(Math.min(H, snap(y1 + mdy, ys, threshold, snapOn).value), y0 + step);
    setDraft({ id: d.id, x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
  }

  function endDrag(commit: boolean) {
    const d = drag.current;
    drag.current = null;
    setDragging(null);
    if (!d) return;
    if ((d.kind === 'move' || d.kind === 'resize') && d.moved && draft && commit) {
      const o = d.origin;
      if (
        draft.x !== o.x ||
        draft.y !== o.y ||
        draft.width !== o.width ||
        draft.height !== o.height
      ) {
        onCommitRegion(d.id, { x: draft.x, y: draft.y, width: draft.width, height: draft.height });
      }
    }
    if (d.kind === 'background' && !d.moved && tool === 'select') onSelectRegion(null);
    setDraft(null);
  }

  // Esc durante o arrasto cancela
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && drag.current) {
        drag.current = null;
        setDragging(null);
        setDraft(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ---------- regiões por material (um <path> por cor) ----------
  // Malha ajustada: a cor vem do material de cada subvolume (quadriláteros quaisquer).
  const regionPaths = useMemo(() => {
    const groups: Record<string, string[]> = {};
    if (elementMaterials) {
      elements.forEach((element, index) => {
        const ps = element.map((n) => nodes[n]);
        if (ps.some((pt) => !pt)) return;
        const id = elementMaterials[index];
        const key = materialById[id] ? id : '';
        (groups[key] ||= []).push(
          `M${ps[0][0]} ${ps[0][1]}L${ps[1][0]} ${ps[1][1]}L${ps[2][0]} ${ps[2][1]}L${ps[3][0]} ${ps[3][1]}Z`
        );
      });
      return Object.entries(groups).map(([materialId, list]) => ({ materialId, d: list.join('') }));
    }
    shownRegions.forEach((r) => {
      const key = materialById[r.materialId] ? r.materialId : '';
      (groups[key] ||= []).push(`M${r.x} ${r.y}h${r.width}v${r.height}h${-r.width}Z`);
    });
    return Object.entries(groups).map(([materialId, list]) => ({
      materialId,
      d: list.join('')
    }));
  }, [shownRegions, materialById, elementMaterials, elements, nodes]);

  // ---------- rótulos com nível de detalhe ----------
  const inView = (X: number, Y: number) =>
    X > -20 && Y > -20 && X < size.width + 20 && Y < size.height + 20;

  const labels = useMemo(() => {
    const out: { key: string; X: number; Y: number; text: string; kind: string }[] = [];
    let hidden = 0;
    const push = (label: { key: string; X: number; Y: number; text: string; kind: string }) => {
      if (out.length < MAX_LABELS) out.push(label);
      else hidden++;
    };
    if (!hasCell) return { out, hidden, tooSmall: false };
    let tooSmall = false;
    if (show.elements && show.elementsIds) {
      elements.forEach((element, index) => {
        const ns = element.map((n) => nodes[n]).filter(Boolean);
        if (ns.length < 4) return;
        const xs = ns.map((n) => n[0]);
        const ys = ns.map((n) => n[1]);
        const w = (Math.max(...xs) - Math.min(...xs)) * scale;
        const h = (Math.max(...ys) - Math.min(...ys)) * scale;
        const text = String(index + 1);
        const X = sx(xs.reduce((a, b) => a + b, 0) / 4);
        const Y = sy(ys.reduce((a, b) => a + b, 0) / 4);
        if (!inView(X, Y)) return;
        if (w >= text.length * 6 + 4 && h >= 11) push({ key: `e${index}`, X, Y, text, kind: 'id' });
        else tooSmall = true;
      });
    }
    if (show.nodesIds) {
      nodes.forEach((node, index) => {
        const X = sx(node[0]);
        const Y = sy(node[1]);
        if (!inView(X, Y)) return;
        if (nodeSpacing[index] * scale >= 24)
          push({ key: `n${index}`, X, Y, text: String(index + 1), kind: 'node' });
        else tooSmall = true;
      });
    }
    const faceLabel = (index: number, kind: string) => {
      const face = faces[index];
      const a = nodes[face[0]];
      const b = nodes[face[1]];
      if (!a || !b) return;
      const text = String((correctedFacesIds[index] ?? index) + 1);
      const X = sx((a[0] + b[0]) / 2);
      const Y = sy((a[1] + b[1]) / 2);
      if (!inView(X, Y)) return;
      if (faceLengths[index] * scale < text.length * 6 + 10) {
        tooSmall = true;
        return;
      }
      // ao lado da face: acima das horizontais, à esquerda das verticais
      const vertical = Math.abs(a[0] - b[0]) < Math.abs(a[1] - b[1]);
      push({
        key: `${kind}${index}`,
        X: vertical ? X - 8 : X,
        Y: vertical ? Y : Y - 7,
        text,
        kind
      });
    };
    if (show.facesIds) faces.forEach((_, index) => faceLabel(index, 'f'));
    else if (show.borderFacesIds)
      faces.forEach((_, index) => borderFace[index] && faceLabel(index, 'b'));
    if (show.regionsLabels || show.regionsMaterials) {
      shownRegions.forEach((r) => {
        const text = [
          show.regionsMaterials ? materialById[r.materialId]?.label ?? '(no material)' : '',
          show.regionsLabels ? r.label : ''
        ]
          .filter(Boolean)
          .join(' · ');
        const X = sx(r.x + r.width / 2);
        const Y = sy(r.y + r.height / 2);
        if (!inView(X, Y)) return;
        if (r.width * scale >= Math.min(text.length, 18) * 6.5 + 6 && r.height * scale >= 14) {
          push({ key: `r${r.id}`, X, Y, text, kind: 'region' });
        } else tooSmall = true;
      });
    }
    return { out, hidden, tooSmall };
  }, [
    hasCell,
    show,
    elements,
    nodes,
    faces,
    correctedFacesIds,
    faceLengths,
    nodeSpacing,
    borderFace,
    shownRegions,
    materialById,
    scale,
    ox,
    oyTop,
    size
  ]);

  // ---------- apoios ----------
  const tol = 1e-9 * Math.max(W || 1, H || 1);
  const supports = show.supports
    ? supportedFaces
        .map((faceIndex) => {
          const a = nodes[faces[faceIndex]?.[0]];
          const b = nodes[faces[faceIndex]?.[1]];
          if (!a || !b) return null;
          const vertical = Math.abs(a[0] - b[0]) < Math.abs(a[1] - b[1]);
          // símbolo sempre para fora da célula (faces internas: para baixo ou para a esquerda)
          let rotation = 0;
          if (vertical) rotation = Math.abs(a[0] - W) <= tol ? -90 : 90;
          else rotation = Math.abs(a[1] - H) <= tol ? 180 : 0;
          return {
            faceIndex,
            X1: sx(a[0]),
            Y1: sy(a[1]),
            X2: sx(b[0]),
            Y2: sy(b[1]),
            mx: sx((a[0] + b[0]) / 2),
            my: sy((a[1] + b[1]) / 2),
            rotation,
            // símbolo só quando a face tem espaço na tela; senão, só a faixa da face
            pin: faceLengths[faceIndex] * scale >= 26
          };
        })
        .filter(Boolean)
    : [];

  const hover = hoverFace !== null ? faces[hoverFace] : null;
  const hoverA = hover ? nodes[hover[0]] : null;
  const hoverB = hover ? nodes[hover[1]] : null;
  const pointerModel = pointer && hasCell ? toModel(pointer.X, pointer.Y) : null;

  // escala gráfica: ~100 px
  const barLength = hasCell ? niceLength(100 / scale) : 0;

  const cursor = onPickPoint
    ? 'crosshair'
    : dragging === 'pan'
    ? 'grabbing'
    : tool === 'pan' || spaceHeld
    ? 'grab'
    : tool === 'supports'
    ? hoverFace !== null
      ? 'pointer'
      : 'crosshair'
    : dragging === 'move'
    ? 'move'
    : 'default';

  const draftInfo =
    draft && dragging && dragging !== 'pan'
      ? `x₀ ${fmt(draft.x, step)} · y₀ ${fmt(draft.y, step)} · ${fmt(draft.width, step)} × ${fmt(
          draft.height,
          step
        )}${unitLabel}`
      : null;

  return (
    <>
      <div className="mg-toolbar" role="toolbar" aria-label="View tools">
        <div className="mg-tools" role="group" aria-label="Tool">
          {TOOLS.map((t) => (
            <button
              key={t.id}
              type="button"
              aria-pressed={tool === t.id}
              title={`${t.hint} (${t.key})`}
              onClick={() => setTool(t.id)}
              disabled={!hasCell}
            >
              {t.label}
              <kbd>{t.key}</kbd>
            </button>
          ))}
        </div>
        <span className="mg-toolbar-sep" aria-hidden="true" />
        <span className="mg-toolbar-label">Show</span>
        {LAYERS.map((layer) => {
          const on = !!show[layer.key];
          return (
            <button
              key={layer.key}
              type="button"
              className="mg-chip"
              aria-pressed={on}
              onClick={() => stuffToShow.set({ ...show, [layer.key]: !on })}
            >
              {layer.label}
            </button>
          );
        })}
      </div>

      <div ref={boxRef} className="mg-canvas">
        {meshStale && (
          <div role="status" className="mg-stale">
            The inputs changed after the last mesh. The mesh is out of date.
            <button type="button" className="btn" onClick={onRegenerate}>
              Regenerate mesh
            </button>
          </div>
        )}
        {hasCell && (
          <div className="mg-zoom" role="group" aria-label="Zoom">
            <button
              type="button"
              className="icon-btn icon-btn-dark"
              aria-label="Zoom out"
              title="Zoom out (−)"
              onClick={() => zoomAt(1 / 1.25)}
            >
              <Icon icon="zoom-out" size="16px" color="currentColor" />
            </button>
            <button
              type="button"
              className="icon-btn icon-btn-dark"
              aria-label="Zoom in"
              title="Zoom in (+, or the mouse wheel)"
              onClick={() => zoomAt(1.25)}
            >
              <Icon icon="zoom-in" size="16px" color="currentColor" />
            </button>
            <button
              type="button"
              className="icon-btn icon-btn-dark"
              aria-label="Fit to view"
              title="Fit to view (F)"
              onClick={fit}
            >
              <Icon icon="refresh" size="16px" color="currentColor" />
            </button>
          </div>
        )}
        {!hasCell ? (
          <div className="mg-empty">{empty}</div>
        ) : (
          <svg
            ref={svgRef}
            className="mg-svg"
            width={size.width}
            height={size.height}
            style={{ cursor }}
            role="img"
            aria-label={`Unit cell ${fmt(W, step)} × ${fmt(H, step)}${unitLabel}, ${
              regions.length
            } regions, ${elements.length} subvolumes`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={() => endDrag(true)}
            onPointerCancel={() => endDrag(false)}
            onPointerLeave={() => {
              if (!drag.current) {
                setPointer(null);
                setHoverFace(null);
              }
            }}
            onContextMenu={(event) => event.preventDefault()}
          >
            <defs>
              <pattern
                id="mg-hatch"
                width="8"
                height="8"
                patternUnits="userSpaceOnUse"
                patternTransform="rotate(45)"
              >
                <rect width="8" height="8" fill="#3a3f47" />
                <path d="M0 0V8" stroke="#e8756a" strokeWidth="2" />
              </pattern>
            </defs>
            <g transform={`matrix(${scale},0,0,${-scale},${ox},${oyTop + H * scale})`}>
              <rect x={0} y={0} width={W} height={H} fill="#2a3038" />
              {regionPaths.map((group) => (
                <path
                  key={group.materialId || 'none'}
                  d={group.d}
                  fill={materialById[group.materialId]?.color || 'url(#mg-hatch)'}
                  stroke={elementMaterials ? 'none' : 'rgba(0,0,0,0.25)'}
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              {show.elements && meshPath && (
                <path
                  d={meshPath}
                  fill="none"
                  stroke="var(--viewport-line)"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                  style={{ opacity: meshStale ? 0.45 : 1 }}
                />
              )}
              <rect
                x={0}
                y={0}
                width={W}
                height={H}
                fill="none"
                stroke="var(--viewport-ink)"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
              />
              {overlay.map((shape) => (
                <path
                  key={shape.key}
                  d={shape.d}
                  fill={shape.color}
                  fillOpacity={shape.copy ? 0.18 : 0.35}
                  stroke={shape.active ? '#7fb2ff' : '#ffffff'}
                  strokeWidth={shape.active ? 2 : 1.25}
                  strokeDasharray="5 4"
                  vectorEffect="non-scaling-stroke"
                  pointerEvents="none"
                />
              ))}
            </g>

            {supports.map(
              (s) =>
                s && (
                  <g key={s.faceIndex} className="mg-support" aria-hidden="true">
                    <line
                      x1={s.X1}
                      y1={s.Y1}
                      x2={s.X2}
                      y2={s.Y2}
                      stroke="#14181f"
                      strokeWidth={6}
                      strokeLinecap="round"
                    />
                    <line
                      x1={s.X1}
                      y1={s.Y1}
                      x2={s.X2}
                      y2={s.Y2}
                      stroke="#f0b35a"
                      strokeWidth={4}
                      strokeLinecap="round"
                    />
                    {s.pin && (
                      <g
                        transform={`translate(${s.mx},${s.my}) rotate(${s.rotation}) translate(-11,0)`}
                      >
                        <path
                          d="M11 1 L3 15 H19 Z"
                          fill="#f0b35a"
                          stroke="#14181f"
                          strokeWidth="1.5"
                        />
                        <path
                          d="M2 18 H20 M4 18 L2 21 M8 18 L6 21 M12 18 L10 21 M16 18 L14 21 M20 18 L18 21"
                          stroke="#f0b35a"
                          strokeWidth="1.5"
                          fill="none"
                        />
                      </g>
                    )}
                  </g>
                )
            )}

            {overlay
              .filter((shape) => !shape.copy)
              .map((shape) => (
                <g key={`c-${shape.key}`} pointerEvents="none">
                  <path
                    d={`M${sx(shape.cx) - 6} ${sy(shape.cy)}h12M${sx(shape.cx)} ${
                      sy(shape.cy) - 6
                    }v12`}
                    stroke="#14181f"
                    strokeWidth={3.5}
                  />
                  <path
                    d={`M${sx(shape.cx) - 6} ${sy(shape.cy)}h12M${sx(shape.cx)} ${
                      sy(shape.cy) - 6
                    }v12`}
                    stroke={shape.active ? '#7fb2ff' : '#fff'}
                    strokeWidth={1.5}
                  />
                </g>
              ))}

            {tool === 'supports' && hoverA && hoverB && (
              <line
                x1={sx(hoverA[0])}
                y1={sy(hoverA[1])}
                x2={sx(hoverB[0])}
                y2={sy(hoverB[1])}
                stroke="#7fb2ff"
                strokeWidth={5}
                strokeLinecap="round"
                pointerEvents="none"
              />
            )}

            {labels.out.map((label) =>
              label.kind === 'node' ? (
                <g key={label.key} pointerEvents="none">
                  <circle cx={label.X} cy={label.Y} r={2} fill="#fff" />
                  <text x={label.X - 4} y={label.Y - 5} className="mg-svg-id" textAnchor="end">
                    {label.text}
                  </text>
                </g>
              ) : (
                <text
                  key={label.key}
                  x={label.X}
                  y={label.Y}
                  className={label.kind === 'region' ? 'mg-svg-tag' : 'mg-svg-id'}
                  textAnchor="middle"
                  dominantBaseline="central"
                  pointerEvents="none"
                >
                  {label.text}
                </text>
              )
            )}

            {selected && tool === 'select' && (
              <g>
                <rect
                  x={sx(selected.x)}
                  y={sy(selected.y + selected.height)}
                  width={selected.width * scale}
                  height={selected.height * scale}
                  fill="rgba(127,178,255,0.12)"
                  stroke="#7fb2ff"
                  strokeWidth={2}
                  strokeDasharray="6 4"
                  pointerEvents="none"
                />
                {HANDLES.map((h) => {
                  const X = h.includes('w')
                    ? sx(selected.x)
                    : h.includes('e')
                    ? sx(selected.x + selected.width)
                    : sx(selected.x + selected.width / 2);
                  const Y = h.includes('n')
                    ? sy(selected.y + selected.height)
                    : h.includes('s')
                    ? sy(selected.y)
                    : sy(selected.y + selected.height / 2);
                  // em regiões pequenas na tela, só os cantos
                  if (h.length === 1 && Math.min(selected.width, selected.height) * scale < 28)
                    return null;
                  return (
                    <rect
                      key={h}
                      data-handle={h}
                      x={X - HANDLE / 2}
                      y={Y - HANDLE / 2}
                      width={HANDLE}
                      height={HANDLE}
                      fill="#fff"
                      stroke="#1f5fbf"
                      strokeWidth={1.5}
                      style={{ cursor: HANDLE_CURSOR[h] }}
                    />
                  );
                })}
              </g>
            )}
          </svg>
        )}

        {hasCell && (
          <>
            <svg
              className="mg-axes"
              width="72"
              height="72"
              viewBox="0 0 72 72"
              role="img"
              aria-label="Axes: x₂ to the right, x₃ up, x₁ out of the plane"
            >
              <title>x₂ to the right, x₃ up, x₁ out of the plane (continuous direction)</title>
              <path d="M24 52H60M24 52V14" stroke="#c9d0da" strokeWidth="1.5" fill="none" />
              <path d="M60 52l-6-3.5v7z M24 14l-3.5 6h7z" fill="#c9d0da" />
              {/* x₁ saindo do plano: círculo com ponto (ponta da seta vindo para o leitor) */}
              <circle cx="24" cy="52" r="6" fill="#1e2329" stroke="#c9d0da" strokeWidth="1.5" />
              <circle cx="24" cy="52" r="1.8" fill="#c9d0da" />
              <text x="62" y="46" className="mg-axes-label">
                x₂
              </text>
              <text x="30" y="16" className="mg-axes-label">
                x₃
              </text>
              <text x="4" y="68" className="mg-axes-label">
                x₁
              </text>
            </svg>
            <div className="mg-readout mono" aria-live="off">
              {pointerModel
                ? `x₂ ${fmt(pointerModel.x, step)}   x₃ ${fmt(pointerModel.y, step)}${unitLabel}`
                : `${fmt(W, step)} × ${fmt(H, step)}${unitLabel}`}
              {draftInfo && <span className="mg-readout-draft"> · {draftInfo}</span>}
              {tool === 'supports' && hoverFace !== null && (
                <span className="mg-readout-draft">
                  {' '}
                  · face {(correctedFacesIds[hoverFace] ?? hoverFace) + 1}:{' '}
                  {supportedSet.has(hoverFace) ? 'click to release' : 'click to restrain'}
                </span>
              )}
            </div>
            <div className="mg-scale" aria-hidden="true">
              <span className="mg-scale-bar" style={{ width: barLength * scale }} />
              <span className="mono">
                {Number(barLength.toPrecision(3))}
                {unitLabel}
              </span>
            </div>
            {(labels.tooSmall || labels.hidden > 0) && (
              <div className="mg-lod" role="note">
                Some labels are hidden because they do not fit. Zoom in to see them.
              </div>
            )}
            {onPickPoint && (
              <div className="mg-lod mg-pick" role="status">
                {pickHint || 'Click in the view to pick the point.'} Esc cancels.
              </div>
            )}
            {tool === 'supports' && faces.length === 0 && (
              <div className="mg-lod" role="note">
                Generate the mesh to pick support faces.
              </div>
            )}
          </>
        )}
      </div>
    </>
  );
});

export default Viewport;
