import * as math from 'mathjs';
import { Material } from './Home.model';

// C 6x6 de fase ortotrópica (eixos da célula), pela inversa da flexibilidade.
// constants: E1 E2 E3 nu12 nu13 nu23 G12 G13 G23 (nu_ij / E_i = nu_ji / E_j).
function orthotropicStiffness(constants: number[]): math.Matrix {
  const [E1, E2, E3, nu12, nu13, nu23, G12, G13, G23] = constants;
  const S = math.matrix([
    [1 / E1, -nu12 / E1, -nu13 / E1, 0, 0, 0],
    [-nu12 / E1, 1 / E2, -nu23 / E2, 0, 0, 0],
    [-nu13 / E1, -nu23 / E2, 1 / E3, 0, 0, 0],
    [0, 0, 0, 1 / G23, 0, 0],
    [0, 0, 0, 0, 1 / G13, 0],
    [0, 0, 0, 0, 0, 1 / G12]
  ]);
  return math.inv(S) as math.Matrix;
}

function buildMaterialMatrices({ E, v, C: givenC }: { E: number; v: number; C?: math.Matrix }) {
  let C = math.matrix([
    [1 - v, v, v, 0, 0, 0],
    [v, 1 - v, v, 0, 0, 0],
    [v, v, 1 - v, 0, 0, 0],
    [0, 0, 0, (1 - 2 * v) / 2, 0, 0],
    [0, 0, 0, 0, (1 - 2 * v) / 2, 0],
    [0, 0, 0, 0, 0, (1 - 2 * v) / 2]
  ]);
  C = givenC ?? math.multiply(E / ((1 + v) * (1 - 2 * v)), C); // check this

  const sparse3x3 = math.zeros(3, 3, 'sparse');

  const CInRed = math.matrix([
    [C.get([1, 1]), C.get([1, 2]), 0],
    [C.get([2, 1]), C.get([2, 2]), 0],
    [0, 0, C.get([3, 3])]
  ]);

  const CIn = math.concat(
    math.concat(CInRed, sparse3x3, sparse3x3, sparse3x3, 1),
    math.concat(sparse3x3, CInRed, sparse3x3, sparse3x3, 1),
    math.concat(sparse3x3, sparse3x3, CInRed, sparse3x3, 1),
    math.concat(sparse3x3, sparse3x3, sparse3x3, CInRed, 1),
    0
  );

  const sparse2x2 = math.zeros(2, 2, 'sparse');

  const COutRed = math.matrix([
    [C.get([5, 5]), 0],
    [0, C.get([4, 4])]
  ]);

  const COut = math.concat(
    math.concat(COutRed, sparse2x2, sparse2x2, sparse2x2, 1),
    math.concat(sparse2x2, COutRed, sparse2x2, sparse2x2, 1),
    math.concat(sparse2x2, sparse2x2, COutRed, sparse2x2, 1),
    math.concat(sparse2x2, sparse2x2, sparse2x2, COutRed, 1),
    0
  );

  return { C, CIn, COut };
}

function getMaterials(materials: Material[], line: string, lines: string[], i: number) {
  const formattedLine = line.replaceAll('\r', '');
  if (formattedLine === '%MATERIAL') {
    for (let j = 0; j < Number(lines[i + 1]); j++) {
      materials.push({
        label: '',
        poisson: 0,
        young: 0,
        color: '',
        C: math.matrix([]),
        area: 0,
        id: 0,
        CIn: math.matrix([]),
        COut: math.matrix([])
      });
    }
  } else if (formattedLine === '%MATERIAL.LABEL') {
    for (let j = 0; j < materials.length; j++) {
      materials[j].label = lines[i + j + 2].slice(
        lines[i + j + 2].indexOf('\t') + 2,
        lines[i + j + 2].length - 1
      );
    }
  } else if (formattedLine === '%MATERIAL.ORTHOTROPIC') {
    // Fases ortotrópicas: só para mostrar a célula (o núcleo TS não as resolve).
    // Cada linha: id E1 E2 E3 nu12 nu13 nu23 G12 G13 G23; o id é a posição na lista.
    for (let j = 0; j < Number(lines[i + 1]); j++) {
      const props = lines[i + j + 2].replaceAll(' ', '').split('\t');
      const material = materials[Number(props[0]) - 1];
      if (!material) continue;
      material.id = Number(props[0]);
      material.orthotropic = props.slice(1, 10).map(Number);
      material.young = NaN;
      material.poisson = NaN;
      // C, CIn e COut da fase: a leitura da célula (getElements) usa a C de cada subvolume
      const { C, CIn, COut } = buildMaterialMatrices({
        E: NaN,
        v: NaN,
        C: orthotropicStiffness(material.orthotropic)
      });
      material.C = C;
      material.CIn = CIn;
      material.COut = COut;
    }
  } else if (formattedLine === '%MATERIAL.ISOTROPIC') {
    // Com fases ortotrópicas no arquivo, esta seção traz só as isotrópicas, com o
    // número da posição de cada uma; sem elas, traz todas, em ordem.
    const mixed = lines.some((l) => l.replaceAll('\r', '') === '%MATERIAL.ORTHOTROPIC');
    const count = mixed ? Number(lines[i + 1]) : materials.length;
    for (let k = 0; k < count; k++) {
      const isotropicProps = lines[i + k + 2].replaceAll(' ', '').split('\t');
      const j = mixed ? Number(isotropicProps[0]) - 1 : k;
      if (!materials[j]) continue;
      materials[j].id = Number(isotropicProps[0]);
      materials[j].poisson = Number(isotropicProps[2]);
      materials[j].young = Number(isotropicProps[1]);
      const { C, CIn, COut } = buildMaterialMatrices({
        E: materials[j].young,
        v: materials[j].poisson
      });
      materials[j].C = C;
      materials[j].CIn = CIn;
      materials[j].COut = COut;
      let color = '';
      while (color.length < 6) {
        color = `${Math.floor(Math.random() * 16777215).toString(16)}`;
      }
      materials[j].color = `#${color}`;
    }
  }
}

export default getMaterials;
