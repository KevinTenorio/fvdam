import { ConvergenceAnalysis } from '../runs/runs.model';

// Cliente do worker Python: um único worker por aba, reaproveitado entre execuções.
// O app chama prepararFvdamPython() ao abrir, então o Pyodide, o NumPy e o SciPy
// já estão baixando (ou prontos) quando o usuário executa.

export interface ResultadoPython {
  C: number[][];
  propriedades: Record<
    'E11' | 'E22' | 'E33' | 'v12' | 'v13' | 'v23' | 'G12' | 'G13' | 'G23',
    number
  >;
  n_subvolumes: number;
  n_faces: number;
  tempo_s: number; // só o núcleo (homogeneizar)
  tempo_total_ms: number; // leitura da malha + núcleo, dentro do worker
  tempo_carga_ms: number; // carga do Pyodide (só no primeiro resultado; 0 nos seguintes)
  pyodide: string;
  versoes: Record<string, string>;
  // resíduo e tentativas dos sistemas no plano e antiplano (A52); ausente em pacotes antigos
  solucao?: Record<'plano' | 'antiplano', { residuo: number; tentativas: number; metodo: string }>;
}

export type EtapaPython = 'carregando' | 'executando';

interface Pendente {
  resolve: (r: any) => void;
  reject: (e: Error) => void;
  onEtapa?: (etapa: EtapaPython) => void;
}

let worker: Worker | null = null;
let proximoId = 0;
let preparo: Promise<void> | null = null;
let runtimePronto = false;
const pendentes = new Map<number, Pendente>();

function obterWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./fvdamPython.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (ev) => {
    const { id, tipo } = ev.data;
    const p = pendentes.get(id);
    if (!p) return;
    if (tipo === 'etapa') {
      p.onEtapa?.(ev.data.etapa);
    } else {
      pendentes.delete(id);
      if (tipo === 'resultado' || tipo === 'pronto') runtimePronto = true;
      if (tipo === 'resultado') p.resolve(ev.data.resultado);
      else if (tipo === 'pronto') p.resolve(undefined);
      else p.reject(new Error(ev.data.erro));
    }
  };
  worker.onerror = (ev) => {
    const erro = new Error(`Python worker failed: ${ev.message || 'unknown error'}`);
    pendentes.forEach((p) => p.reject(erro));
    pendentes.clear();
    worker?.terminate();
    worker = null;
    preparo = null;
    runtimePronto = false;
  };
  return worker;
}

export function executarFvdamPython(
  texto: string,
  formato: 'fvt' | 'json' = 'fvt',
  onEtapa?: (etapa: EtapaPython) => void
): Promise<ResultadoPython> {
  const id = ++proximoId;
  // o worker fica ocupado enquanto inicia o Pyodide e só lê este pedido depois;
  // por isso o aviso de "ainda baixando" sai daqui, na hora do clique
  if (!runtimePronto) onEtapa?.('carregando');
  return new Promise((resolve, reject) => {
    pendentes.set(id, { resolve, reject, onEtapa });
    obterWorker().postMessage({ id, tipo: 'executar', texto, formato });
  });
}

// Malha ajustada ao contorno (fvdam.ajustada) para o modelador: quadriláteros que
// acompanham inclusões circulares. Roda no mesmo worker do núcleo.
export interface EspecificacaoMalhaAjustada {
  largura: number;
  altura: number;
  n: number;
  idsMateriais: string[];
  materialFora: string;
  inclusoes: { cx: number; cy: number; raio: number; material: string }[];
}
export interface MalhaAjustada {
  nodes: number[][];
  faces: number[][];
  elements: number[][];
  elementsFaces: number[][];
  correctedFacesIds: number[];
  supportedFaces: number[];
  elementMaterials: string[];
  n_subvolumes: number;
  fracoes: Record<string, number>;
  tempo_ms: number;
}

export function gerarMalhaAjustada(
  especificacao: EspecificacaoMalhaAjustada,
  onEtapa?: (etapa: EtapaPython) => void
): Promise<MalhaAjustada> {
  const id = ++proximoId;
  if (!runtimePronto) onEtapa?.('carregando');
  return new Promise((resolve, reject) => {
    pendentes.set(id, { resolve, reject, onEtapa });
    obterWorker().postMessage({ id, tipo: 'malha', especificacao: JSON.stringify(especificacao) });
  });
}

// Malha ajustada de retângulos e círculos (fvdam.web.malha_regioes): o método "Fitted"
// da seção Mesh. Regiões retangulares viram ladrilhos em grade; cada círculo, um ladrilho
// em "O"; n subvolumes em cada lado de cada ladrilho.
export interface EspecificacaoMalhaRegioes {
  largura: number;
  altura: number;
  n: number;
  idsMateriais: string[];
  regioes: { x: number; y: number; largura: number; altura: number; material: string }[];
  circulos: { cx: number; cy: number; raio: number; material: string }[];
  materialFundo: string | null;
  periodica: [boolean, boolean];
}

export function gerarMalhaRegioes(
  especificacao: EspecificacaoMalhaRegioes,
  onEtapa?: (etapa: EtapaPython) => void
): Promise<MalhaAjustada> {
  const id = ++proximoId;
  if (!runtimePronto) onEtapa?.('carregando');
  return new Promise((resolve, reject) => {
    pendentes.set(id, { resolve, reject, onEtapa });
    obterWorker().postMessage({
      id,
      tipo: 'malhaRegioes',
      especificacao: JSON.stringify(especificacao)
    });
  });
}

// Passo a passo da formulação (fvdam.web.passo_a_passo_texto): valores intermediários
// do subvolume em foco (base 1) e dados globais. Roda o núcleo de novo (milissegundos
// depois que o runtime está carregado), então trocar de subvolume é só pedir outra vez.
type M = number[][];
export interface PassoAPasso {
  q: number;
  material: number;
  rotulo: string;
  materiais: { rotulo: string; C: M; fracao: number }[];
  vertices: M;
  vertices_nucleo: M;
  A1: number;
  A3: number;
  A4: number;
  A6: number;
  A7: number;
  Jinv: M;
  area: number;
  area_total: number;
  peso: number;
  L: number[];
  n2: number[];
  n3: number[];
  faces: number[];
  C: M;
  Cin: M;
  Cout: M;
  Phi_in: M;
  Theta_in: M;
  Phi_out: number;
  Theta_out: M;
  Bbar_in: M;
  Bbar_out: M;
  Abar_in: M;
  Abar_out: M;
  K_in: M;
  K_out: M;
  NC_in: M;
  NC_out: M;
  global: {
    n_subvolumes: number;
    n_faces: number;
    gl_in: number;
    gl_out: number;
    livres_in: number;
    livres_out: number;
    nnz_in: number;
    nnz_out: number;
  };
  u_in: M;
  u_out: M;
  W_in: M;
  W_out: M;
  A: M;
  CA: M;
  A_diag: M;
  areas: number[];
  materiais_sv: number[];
  // C* no referencial do arquivo (y3 para cima), igual ao resultado; Cstar_nucleo é a soma
  // da eq. (36) no referencial espelhado do núcleo (C* = R Cstar_nucleo R)
  Cstar: M;
  Cstar_nucleo: M;
  Sstar: M;
  // figuras: polígonos (coordenadas do arquivo), esparsidade da matriz global no plano
  // (células não nulas numa grade B x B) e contribuição de cada fase para a diagonal de C*
  poligonos: number[][][];
  esparsidade: { n: number; B: number; celulas: number[][] };
  contrib_fases: M;
  tempo_s: number;
}

export function passoAPassoFvdam(texto: string, subvolume: number): Promise<PassoAPasso> {
  const id = ++proximoId;
  return new Promise((resolve, reject) => {
    pendentes.set(id, { resolve, reject });
    obterWorker().postMessage({ id, tipo: 'passos', texto, subvolume });
  });
}

// Estudo de convergência de malha (fvdam.convergencia.analisar): variações entre malhas,
// malha convergida, ordem observada e extrapolação de Richardson.
export function analisarConvergencia(
  malhas: { nivel: number | null; n_subvolumes: number; propriedades: Record<string, number> }[],
  criterio: number,
  razao: number
): Promise<ConvergenceAnalysis> {
  const id = ++proximoId;
  return new Promise((resolve, reject) => {
    pendentes.set(id, { resolve, reject });
    obterWorker().postMessage({
      id,
      tipo: 'convergencia',
      texto: JSON.stringify({ malhas, criterio, razao })
    });
  });
}

// Baixa e inicia o runtime Python em segundo plano. Idempotente: chamadas seguintes
// devolvem a mesma promessa. Se falhar (ex.: sem internet), a próxima chamada ou a
// próxima execução tenta de novo.
export function prepararFvdamPython(): Promise<void> {
  if (!preparo) {
    const id = ++proximoId;
    preparo = new Promise<void>((resolve, reject) => {
      pendentes.set(id, { resolve, reject });
      obterWorker().postMessage({ id, tipo: 'preparar' });
    }).catch((erro) => {
      preparo = null;
      throw erro;
    });
  }
  return preparo;
}
