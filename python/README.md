# fvdam (Python)

Homogeneização FVDAM 2D (Finite-Volume Direct Averaging Micromechanics) de células unitárias com subvolumes quadrilaterais e número qualquer de fases **isotrópicas ou ortotrópicas** (eixos alinhados aos da célula), com álgebra esparsa (NumPy/SciPy).

Nasceu como tradução do núcleo TypeScript da raiz do repositório (`src/app/Home`), com a mesma formulação. O app TypeScript continua sendo o gerador de malhas (`.json`/`.fvt`); o núcleo TypeScript não é mais mantido nem usado como referência. As correções em relação a ele estão em [Diferenças em relação ao núcleo TypeScript](#diferenças-em-relação-ao-núcleo-typescript), e a verificação contra soluções exatas e casos publicados, em [Verificação](#verificação).

## Uso

```bash
cd python
python -m venv .venv
source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -e ".[dev]"
pytest

python -m fvdam casos/regressao/malhas_json/nfrcm2019b_serrilhado.json
python -m fvdam minha_celula.fvt --saida resultado.json
```

Em Python:

```python
from fvdam.malha import ler
from fvdam.nucleo import homogeneizar

res = homogeneizar(ler("celula.json"))   # .json do gerador ou .fvt
res.C              # C* 6x6 (Voigt: 11, 22, 33, 23, 13, 12)
res.propriedades   # E11, E22, E33, v12, v13, v23, G12, G13, G23
```

**Eixos:** os mesmos do núcleo TypeScript. A célula fica no plano x2–x3 e x1 é a direção contínua.

## Fases ortotrópicas

A formulação 2D (Gattu et al., 2008, eq. 26) admite fases ortotrópicas com eixos principais alinhados aos da célula (1 = x1, contínua; 2 e 3 no plano). Fases giradas (acoplamento entre tensões normais e de cisalhamento, ou entre cisalhamentos) não cabem na formulação e são recusadas com erro.

Três formas de entrada:

```text
# .fvt: seção nova, pode conviver com %MATERIAL.ISOTROPIC (ids distintos)
%MATERIAL.ORTHOTROPIC
1
1	12000	3000	5000	0.30	0.25	0.35	1500	2200	900
#  id   E1     E2    E3   nu12  nu13  nu23  G12   G13  G23
```

```json
// .json do gerador: chave "orthotropic" no material (sem ela, valem young e poisson)
{"id": "...", "label": "NFRCM", "orthotropic": {"E1": 12000, "E2": 3000, "E3": 5000,
  "nu12": 0.30, "nu13": 0.25, "nu23": 0.35, "G12": 1500, "G13": 2200, "G23": 900}}
```

```python
# Python: C 6x6 direta (Voigt 11, 22, 33, 23, 13, 12; cisalhamento de engenharia)
malha.materiais[0].C = minha_C
```

`nu_ij` é a contração em j sob tração em i (`nu_ij/E_i = nu_ji/E_j`), a mesma convenção das propriedades que o núcleo devolve. Assim, as propriedades de uma etapa podem entrar diretamente como fase da etapa seguinte, sem isotropizar. O modelador do app escreve fases ortotrópicas no mesmo formato (com troca de eixos e um botão que leva o resultado de uma homogeneização para a etapa seguinte); o núcleo TypeScript do app é mantido como está, só com fases isotrópicas.

## Malha ajustada ao contorno

O modelador do app gera só subvolumes retangulares: um círculo vira escada. `fvdam.ajustada` monta malhas de quadriláteros que acompanham inclusões circulares e seus anéis (interfases), que é o caso de uso da FVDAM paramétrica.

```python
from fvdam.ajustada import celula_quadrada, celula_hexagonal, Ladrilho, montar, para_fvt
from fvdam.malha import Material
from fvdam.nucleo import homogeneizar

fibra = Material(id=1, ortotropicas=dict(E1=276, E2=19.5, E3=19.5, nu12=0.28, nu13=0.28,
                                         nu23=0.70, G12=70, G13=70, G23=5.74), rotulo="Fibra")
matriz = Material(id=2, E=4.76, nu=0.37, rotulo="Matriz")

# arranjo hexagonal, Vf = 0,60: célula 1 × √3 com fibras de raio r
m = celula_hexagonal(1.0, [(0.4067, 0)], 1, [fibra, matriz], n=16)
homogeneizar(m).propriedades
open("hexagonal.fvt", "w").write(para_fvt(m))   # abre no app (núcleo Python)

# arranjo quadrado com interfase: [(raio, material), ...] de dentro para fora
celula_quadrada(1.0, [(0.437, 0), (0.4407, 1)], 2, [fibra, interfase, matriz], n=16)
```

- A célula é coberta por **ladrilhos** (`Ladrilho`): retângulos com círculos concêntricos no centro, malhados em "O" (bloco central n × n, anéis ao longo de raios até cada círculo e até a borda, n subvolumes por lado). Ladrilho sem círculo vira grade n × n.
- Ladrilhos podem atravessar a borda periódica (o hexagonal usa dois, o de cima deslocado de meia célula). As faces vêm das coordenadas dobradas na célula; a montagem confere que cada face liga exatamente dois subvolumes e que a área total é a da célula.
- Com `area_exata=True` (padrão), o raio dos nós de cada círculo é corrigido para que o polígono tenha área πr²: as frações de volume saem exatas em qualquer n.
- `camadas` controla as subdivisões radiais por zona; sem ele, cada zona ganha camadas de espessura parecida com o espaçamento ao longo do círculo.
- **Inclusões em posição qualquer** (`celula_de_inclusoes(W, H, inclusoes, material_fora, materiais, n)`, com `inclusoes=[{cx, cy, raio, material}]`): inclusões de mesmo centro viram anéis concêntricos; um centro só (dentro da célula, fora do centro ou atravessando a borda periódica) ou dois centros afastados de (W/2, H/2) (arranjo hexagonal/centrado). Outros arranjos dão erro com a indicação de usar a grade ou as fatias. Só círculos completos e célula periódica nas duas direções.
- **No modelador:** em *Circles…*, método *Fitted mesh (quadrilaterals)*. O app chama `web.malha_ajustada` (Pyodide), que devolve a malha no formato do `.json` do gerador (`para_json`) com o material de cada subvolume em `elementMaterials`; o viewport pinta por subvolume, e o `.json` salvo e o `.fvt` exportado guardam a malha (o `gerar_fvt` deste pacote lê `elementMaterials`). Desfazer, salvamento automático e o aviso de malha desatualizada valem para ela.
- Verificação (`tests/test_ajustada.py`): célula homogênea devolve a própria C; frações exatas; translação não muda o resultado; ida e volta pelo `.fvt`; casos 1 e 2 de Sertse et al. (2017). Com n = 16, o caso 1 (hexagonal) fica a 0,5% do MEF 3D e o caso 2 (interfase fina) reproduz a FVDAM publicada a 0,2%. Em escada, o caso 2 não converge. Comparação completa: `scripts/sertse2017/reproduzir.py`.

## Diferenças em relação ao núcleo TypeScript

1. **`phiIn[0,0]`:** o termo em ∂²u2/∂y3² usa C2323 (cisalhamento no plano), como na formulação; o TS usava C1313. Para fases isotrópicas os dois são iguais e o resultado não muda.
2. **G12 e G13 trocados no TS.** No problema antiplano, a derivada de u1 em y2 é γ12 (Voigt 12) e em y3 é γ13 (Voigt 13). O TS grava as duas nas posições trocadas da matriz de concentração; por isso o C* do TS tem em [13,13] o valor que é de G12 e vice-versa. Confirmado num laminado periódico de duas fases isotrópicas com camadas normais a y2: o TS devolve G12 = limite de Voigt e G13 = limite de Reuss, quando o exato é o contrário. Para fases isotrópicas, o C* do Python é o do TS com linhas e colunas 13 e 12 permutadas; para fases ortotrópicas, o TS mistura C1313 e C1212 e o resultado não tem conserto por permutação.
3. **Faces repetidas somadas.** Numa célula com um subvolume de largura (ou de altura) e periodicidade, a face esquerda e a direita do subvolume são a mesma. O TS sobrescrevia a contribuição em vez de somar; num laminado de uma coluna, C44 saía até 290% acima do exato. O padrão agora é `faces_repetidas="somar"`; `"ts"` reproduz o comportamento antigo.
4. **Espelhamento de y3 desfeito.** Como o TS, o núcleo calcula a geometria com y3 trocado de sinal (`y = -y` do arquivo). Antes, isso fazia o C* ser o da célula espelhada: em células sem simetria em relação a x2 (camadas inclinadas, por exemplo), os acoplamentos C1123, C2223, C3323 e C1213 saíam com o sinal trocado. Agora a C das fases entra como R C R e o C* e as concentrações saem como R C* R e R A R, R = diag(1, 1, 1, -1, -1, 1): o resultado é o da célula como está no arquivo, com y3 para cima, nas duas orientações de numeração dos subvolumes.

## Verificação

`tests/test_verificacao.py` (soluções exatas em `tests/solucoes_exatas.py`), com as opções padrão (uma face presa, faces repetidas somadas):

| Caso | Resultado |
|---|---|
| Laminado de duas fases isotrópicas e ortotrópicas, camadas normais a y2 e a y3, razão de rigidez 1 a 100 | exato (1e-15) |
| Laminado inclinado (±45°, ±26,6°), nas duas orientações de numeração | exato, com os acoplamentos no sinal certo |
| Fases com o mesmo G (Hill, 1963), fibra em malha ajustada | converge; G* = G exato em qualquer malha |
| Tabuleiro no antiplano, G* = √(G1G2) (Keller, 1964) | converge por baixo, devagar (cantos singulares); extrapolação de Richardson a 0,5% |
| Alvenaria *running bond* de Almeida & Lourenço (2019) / Mistler et al. (2007) | 0,03% do MSG e do MEF em estado plano generalizado |
| Fibra circular de Drago & Pindera (2007), Vf = 0,35 | ≤ 0,2% do MEF periódico |
| Laminado de uma coluna (face repetida) e independência da face presa | exatos |

**Apoio.** Com periodicidade nas duas direções, basta prender uma face (só tira o corpo rígido); o resultado não depende de qual. Prender mais faces (como os apoios *edges* e *border* do gerador) restringe a solução e afasta o C* do periódico. Sem periodicidade numa direção, as faces dessa borda ficam livres e as constantes que envolvem a direção normal a ela passam a depender do apoio escolhido.

## Estrutura

| Caminho | Conteúdo |
|---|---|
| `src/fvdam/malha.py` | Leitura de `.fvt` (como o `parseFile` do app) e de `.json` do gerador (`gerar_fvt`, tradução de `generateFvtFile`) |
| `src/fvdam/ajustada.py` | Malhas ajustadas ao contorno (inclusões circulares e anéis) e exportação para `.fvt` |
| `src/fvdam/material.py` | Rigidez das fases: isotrópica, ortotrópica (E1..G23) e verificação de C 6x6 ortotrópica alinhada |
| `src/fvdam/nucleo.py` | Núcleo: geometria, matrizes locais, montagem esparsa, 6 casos de deformação, concentração, C* e constantes de engenharia |
| `src/fvdam/web.py` | `homogeneizar_texto` e `malha_ajustada`: entrada e saída só com texto e tipos simples (usada pelo app no navegador) |
| `tests/test_regressao.py` | C* e propriedades contra a referência do próprio núcleo Python (38 malhas, `casos/regressao/referencia_python/`) e `.fvt` gerado byte a byte igual ao do gerador TS (35 `.json`) |
| `tests/test_verificacao.py` | Verificação contra soluções exatas e casos publicados (ver [Verificação](#verificação)) |
| `tests/test_ajustada.py` | Malha ajustada: célula homogênea, frações, translação, `.fvt`, casos 1 e 2 de Sertse et al. (2017) |
| `scripts/e2e/malha_ajustada.py` | Teste de ponta a ponta do modelador com a malha ajustada (Playwright; Pyodide trocado por `fakepyodide.mjs`, que repassa as chamadas ao pacote) |
| `scripts/sertse2017/` | Reprodução dos casos 1 e 2 de Sertse et al. (2017), em escada e ajustada; `.fvt` em `casos/sertse2017/` |
| `tests/test_ortotropia.py` | Fases ortotrópicas: leitura, recusa de fase girada, célula homogênea devolve a própria C, laminado ortotrópico igual à solução exata nas duas direções, G12 e G13 nos lugares certos |
| `tests/test_nucleo.py` | Testes independentes do TS: material homogêneo, limites de Voigt e Reuss, constantes de material isotrópico |
| `tests/test_web.py` | `homogeneizar_texto` igual à leitura de arquivo |
| `casos/regressao/` | Malhas, referência do núcleo Python e a referência histórica do núcleo TS (ver o README dali) |
| `scripts/regressao/gerar_referencia_python.py` | Regenera a referência do núcleo Python |
| `scripts/regressao_ts/` | Scripts que geraram a referência histórica com o núcleo TS |
| `scripts/benchmark.py` | Tempo Python × TypeScript; grava `resultados/benchmark.csv` |
| `scripts/pyodide/regressao_pyodide.mjs` | Regressão das 38 malhas rodando o núcleo dentro do Pyodide (Node) |

## No navegador (Pyodide)

O app da raiz do repositório roda este mesmo núcleo no navegador. No botão **Execute FVDAM**, escolha o núcleo **Python (in browser)** ou **TypeScript**. O núcleo Python roda num Web Worker com [Pyodide](https://pyodide.org) 314.0.8 (Python 3.14, NumPy 2.4, SciPy 1.18), baixado do CDN jsDelivr em segundo plano assim que o app abre (alguns segundos na primeira visita; depois fica em cache). O estado do download aparece abaixo do seletor de núcleo; quem executar antes de terminar espera o mesmo download. O código Python é embutido no build a partir de `python/src/fvdam/`, então o app e o pacote usam sempre a mesma versão do núcleo. A tela de resultados mostra qual núcleo e quais versões foram usados.

Arquivos: `src/app/Home/python/fvdamPython.worker.ts` (worker) e `src/app/Home/python/fvdamPython.ts` (cliente).

Regressão no Pyodide (Node), com a distribuição do Pyodide baixada em `<pasta>`:

```bash
cd python/scripts/pyodide
npm install
node regressao_pyodide.mjs <pasta>/pyodide/ ../..
```

Nas 38 malhas, a maior diferença relativa em C* contra a referência do Python nativo é da ordem de 1e-13. Com 576 subvolumes, o núcleo leva cerca de 0,1 s no navegador.

## Regressão e tempo

Quando a referência Python foi criada, ela coincidia com a do TypeScript (permutada) a menos de 1e-6 em 36 das 38 malhas; as duas diferenças são as correções 3 e 4 acima (`frcm_alvenaria_2mm`, face repetida; `alvenaria_6`, acoplamento residual de malha com o sinal corrigido). Com 1600 subvolumes, o núcleo Python leva menos de 0,1 s, contra 12 a 33 min do TypeScript (aceleração de 10⁴ vezes). Tabela completa: `python scripts/benchmark.py`.

O tempo do Python inclui a geometria dos subvolumes; o do TypeScript não (lá ela é feita na leitura do arquivo). A comparação favorece o TypeScript.

## Licença

MIT — ver `../LICENSE`.
