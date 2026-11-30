// Texto .fvt de uma malha do modelador. Extraído de generateFvtFile sem mudar o texto do
// algoritmo, para gerar também as malhas de um estudo de convergência sem mexer no modelo.
import { IMeshMaterial, IMeshRegion } from './MeshGenerator.model';
import { regionLocator } from './regionIndex';
import { orthotropicFvtLine } from './orthotropic';

export interface IFvtInput {
  nodes: number[][];
  materials: IMeshMaterial[];
  elements: number[][];
  faces: number[][];
  regions: IMeshRegion[];
  elementMaterials: string[] | null;
  correctedFacesIds: number[];
  supportedFaces: number[];
}

export function buildFvtText({
  nodes,
  materials,
  elements,
  faces,
  regions,
  elementMaterials,
  correctedFacesIds,
  supportedFaces
}: IFvtInput): string {
  const lines: string[] = [];

  // Write nodes
  lines.push('');
  lines.push('%NODE');
  lines.push(nodes.length.toString());
  lines.push('');
  lines.push('%NODE.COORD');
  lines.push(nodes.length.toString());
  for (let i = 1; i < nodes.length + 1; i++) {
    const node = nodes[i - 1];
    lines.push(i.toString() + '\t' + node[0].toString() + '\t' + node[1].toString() + '\t' + '0');
  }

  // Write materials
  lines.push('');
  lines.push('%MATERIAL');
  lines.push(materials.length.toString());
  lines.push('');
  lines.push('%MATERIAL.LABEL');
  lines.push(materials.length.toString());
  for (let i = 1; i < materials.length + 1; i++) {
    const material = materials[i - 1];
    lines.push(i.toString() + '\t' + "'" + material.label + "'");
  }
  // Sem fase ortotrópica, a saída é a de sempre. Com alguma, as isotrópicas vão para
  // %MATERIAL.ISOTROPIC e as ortotrópicas para %MATERIAL.ORTHOTROPIC, cada uma com o
  // número da sua posição na lista (o mesmo formato do gerar_fvt do núcleo Python).
  const isotropicIds: number[] = [];
  const orthotropicIds: number[] = [];
  materials.forEach((material, index) =>
    (material.orthotropic ? orthotropicIds : isotropicIds).push(index + 1)
  );
  if (isotropicIds.length > 0 || orthotropicIds.length === 0) {
    lines.push('');
    lines.push('%MATERIAL.ISOTROPIC');
    lines.push(isotropicIds.length.toString());
    for (const i of isotropicIds) {
      const material = materials[i - 1];
      lines.push(i.toString() + '\t' + String(material.young) + '\t' + String(material.poisson));
    }
  }
  if (orthotropicIds.length > 0) {
    lines.push('');
    lines.push('%MATERIAL.ORTHOTROPIC');
    lines.push(orthotropicIds.length.toString());
    for (const i of orthotropicIds) {
      const orthotropic = materials[i - 1].orthotropic;
      if (orthotropic) lines.push(orthotropicFvtLine(i, orthotropic));
    }
  }

  // Write elements
  const regionAt = regionLocator(regions);
  // material de cada região, pela posição na lista (antes um findIndex por subvolume)
  const materialIndex = new Map<string, number>();
  materials.forEach((material, index) => {
    if (!materialIndex.has(material.id)) materialIndex.set(material.id, index);
  });
  lines.push('');
  lines.push('%ELEMENT');
  lines.push(elements.length.toString());
  lines.push('');
  lines.push('%ELEMENT.C4');
  lines.push(elements.length.toString());
  for (let i = 1; i < elements.length + 1; i++) {
    const element = elements[i - 1];
    const elementCenter = [
      (nodes[element[0]][0] + nodes[element[1]][0] + nodes[element[2]][0] + nodes[element[3]][0]) /
        4,
      (nodes[element[0]][1] + nodes[element[1]][1] + nodes[element[2]][1] + nodes[element[3]][1]) /
        4
    ];
    // primeira região que contém o centro (mesmo critério do find de antes, com índice)
    // malha ajustada: material do próprio subvolume; senão, o da região que contém o centro
    const region = elementMaterials ? null : regionAt(elementCenter[0], elementCenter[1]);
    const materialId = elementMaterials ? elementMaterials[i - 1] : region?.materialId;
    const materialNumber =
      (materialId !== undefined ? materialIndex.get(materialId) ?? -1 : -1) + 1;
    lines.push(
      i.toString() +
        '\t' +
        materialNumber +
        '\t' +
        '0' +
        '\t' +
        '3' +
        '\t' +
        (element[0] + 1).toString() +
        '\t' +
        (element[1] + 1).toString() +
        '\t' +
        (element[2] + 1).toString() +
        '\t' +
        (element[3] + 1).toString()
    );
  }

  // Write faces
  // primeira face com os dois nós, em qualquer ordem (antes um findIndex por face de subvolume)
  const faceIndexByNodes = new Map<string, number>();
  faces.forEach((face, index) => {
    const direct = face[0] + ',' + face[1];
    const reverse = face[1] + ',' + face[0];
    if (!faceIndexByNodes.has(direct)) faceIndexByNodes.set(direct, index);
    if (!faceIndexByNodes.has(reverse)) faceIndexByNodes.set(reverse, index);
  });
  const faceOf = (a: number, b: number) => faceIndexByNodes.get(a + ',' + b) ?? -1;
  lines.push('');
  lines.push('%ELEMENT.C4.FACES');
  lines.push(elements.length.toString());
  for (let i = 1; i < elements.length + 1; i++) {
    const element = elements[i - 1];
    const correctedFace1 = correctedFacesIds[faceOf(element[0], element[1])] + 1;
    const correctedFace2 = correctedFacesIds[faceOf(element[1], element[2])] + 1;
    const correctedFace3 = correctedFacesIds[faceOf(element[2], element[3])] + 1;
    const correctedFace4 = correctedFacesIds[faceOf(element[3], element[0])] + 1;
    lines.push(
      i.toString() +
        '\t' +
        correctedFace1.toString() +
        '\t' +
        correctedFace2.toString() +
        '\t' +
        correctedFace3.toString() +
        '\t' +
        correctedFace4.toString()
    );
  }

  // Write faces supports
  lines.push('');
  lines.push('%LOAD.CASE.PRESCRIBED.DISPLACEMENT');
  lines.push(
    ([...new Set(supportedFaces.map((face) => correctedFacesIds[face]))].length * 2).toString()
  );
  lines.push('');
  lines.push('%LOAD.CASE.FACE.PRESCRIBED.DISPLACEMENT');
  lines.push(
    ([...new Set(supportedFaces.map((face) => correctedFacesIds[face]))].length * 2).toString()
  );
  const faceSupports: number[] = [];
  for (let i = 1; i < supportedFaces.length + 1; i++) {
    const face = supportedFaces[i - 1];
    const correctedFace = correctedFacesIds[face] + 1;
    if (faceSupports.includes(correctedFace)) continue;
    faceSupports.push(correctedFace);
    lines.push((i * 2 - 1).toString() + '\t' + correctedFace.toString() + '\t' + '1' + '\t' + '0');
    lines.push((i * 2).toString() + '\t' + correctedFace.toString() + '\t' + '2' + '\t' + '0');
  }
  lines.push('');
  lines.push('%END');

  return lines.join('\n');
}
