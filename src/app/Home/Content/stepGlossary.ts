// Glossário dos símbolos do passo a passo. Cada termo marcado nas equações com
// sym(chave, tex) mostra, ao passar o mouse, o nome e a explicação daqui; cada célula
// também lista os seus em "Symbols in this step". Notação de Gattu et al. (2008).

export interface GlossaryEntry {
  tex: string; // símbolo em TeX (para a lista)
  name: string;
  text: string;
}

export const GLOSSARY: Record<string, GlossaryEntry> = {
  // ---- fases
  sigma: {
    tex: '\\boldsymbol{\\sigma}^{(k)}',
    name: 'Stress in subvolume k',
    text: 'Cauchy stress of the phase in subvolume k, in Voigt notation [σ₁₁, σ₂₂, σ₃₃, σ₂₃, σ₁₃, σ₁₂].'
  },
  eps: {
    tex: '\\boldsymbol{\\varepsilon}^{(k)}',
    name: 'Strain in subvolume k',
    text: 'Small-strain tensor in subvolume k. In Voigt notation the shear terms enter as engineering strains 2ε₂₃, 2ε₁₃, 2ε₁₂.'
  },
  C: {
    tex: '\\mathbf{C}^{(k)}',
    name: 'Stiffness of subvolume k',
    text: '6 × 6 stiffness of the phase that fills subvolume k (Voigt notation). Orthotropic phases must have their axes aligned with the cell axes.'
  },
  Cin: {
    tex: '\\mathbf{C}_{\\mathrm{in}}',
    name: 'In-plane stiffness block',
    text: 'Terms of C that relate the in-plane strains ε₂₂, ε₃₃, 2ε₂₃ to the in-plane stresses (Eq. 29). They govern the displacements u₂, u₃.'
  },
  Cout: {
    tex: '\\mathbf{C}_{\\mathrm{out}}',
    name: 'Out-of-plane stiffness block',
    text: 'Shear terms C₆₆ and C₅₅ that govern the antiplane displacement u₁ (Eq. 29).'
  },
  C22: { tex: 'C_{22}', name: 'C₂₂ = C₂₂₂₂', text: 'Normal stiffness along y₂.' },
  C23: {
    tex: 'C_{23}',
    name: 'C₂₃ = C₂₂₃₃',
    text: 'Coupling between the normal strains along y₂ and y₃.'
  },
  C33: { tex: 'C_{33}', name: 'C₃₃ = C₃₃₃₃', text: 'Normal stiffness along y₃.' },
  C44: {
    tex: 'C_{44}',
    name: 'C₄₄ = C₂₃₂₃',
    text: 'In-plane shear stiffness (the shear modulus G₂₃ of the phase).'
  },
  C55: {
    tex: 'C_{55}',
    name: 'C₅₅ = C₁₃₁₃',
    text: 'Out-of-plane shear stiffness in the y₁–y₃ plane (shear modulus G₁₃ of the phase).'
  },
  C66: {
    tex: 'C_{66}',
    name: 'C₆₆ = C₁₂₁₂',
    text: 'Out-of-plane shear stiffness in the y₁–y₂ plane (shear modulus G₁₂ of the phase).'
  },

  // ---- geometria
  y: {
    tex: 'y_j',
    name: 'Cell coordinates',
    text: 'Position in the unit cell: y₂ horizontal, y₃ vertical. y₁ is the continuous direction, normal to the cell.'
  },
  yp: {
    tex: 'y_j^{(p)}',
    name: 'Vertex coordinates',
    text: 'Coordinates (y₂, y₃) of vertex p of the subvolume, p = 1…4, numbered counterclockwise.'
  },
  Np: {
    tex: 'N_p',
    name: 'Shape functions',
    text: 'Bilinear functions of (η, ξ) that interpolate the vertex coordinates (Eq. 2). N_p equals 1 at vertex p and 0 at the other three.'
  },
  etaxi: {
    tex: '(\\eta,\\xi)',
    name: 'Reference coordinates',
    text: 'Coordinates of the reference square [−1, 1]² onto which every quadrilateral subvolume is mapped.'
  },
  n: {
    tex: 'n_2^{(i)},\\,n_3^{(i)}',
    name: 'Face normal',
    text: 'Components of the outward unit normal of face Fᵢ.'
  },
  L: { tex: 'L_i', name: 'Face length', text: 'Length of face Fᵢ, between vertices i and i + 1.' },
  J: {
    tex: '\\mathbf{J}',
    name: 'Jacobian of the mapping',
    text: 'Derivatives of (y₂, y₃) with respect to (η, ξ). It varies inside a general quadrilateral and is constant for a parallelogram (A₂ = A₅ = 0).'
  },
  Acoef: {
    tex: 'A_1,\\ldots,A_6',
    name: 'Geometric coefficients',
    text: 'Combinations of the vertex coordinates that define the Jacobian (Eq. 10). Only A₁, A₃, A₄ and A₆ enter the volume-averaged Jacobian.'
  },
  A7: {
    tex: 'A_7',
    name: 'Determinant of the averaged Jacobian',
    text: 'A₇ = A₁A₆ − A₃A₄. The area of the subvolume is 4A₇.'
  },
  Jhat: {
    tex: '\\hat{\\mathbf{J}}',
    name: 'Inverse of the volume-averaged Jacobian',
    text: 'Ĵ = J̄⁻¹ converts derivatives with respect to (η, ξ) into derivatives with respect to (y₂, y₃) (Eqs. 11–12).'
  },
  v: {
    tex: 'v^{(k)}',
    name: 'Volume fraction of subvolume k',
    text: 'v⁽ᵏ⁾ = V⁽ᵏ⁾/V: the weight of the subvolume in the cell averages of Eqs. (34) and (36).'
  },
  Vk: {
    tex: 'V^{(k)}',
    name: 'Subvolume area',
    text: 'Area of subvolume k (its volume per unit length along y₁).'
  },
  Vcell: {
    tex: 'V',
    name: 'Cell area',
    text: 'Area of the unit cell: the sum of the subvolume areas.'
  },

  // ---- campo de deslocamento
  u: {
    tex: 'u_i^{(k)}',
    name: 'Displacement',
    text: 'Total displacement in subvolume k: the part imposed by the average strain plus a periodic fluctuation (Eq. 3).'
  },
  x: { tex: 'x_j', name: 'Position', text: 'Coordinate of the material point.' },
  epsbar: {
    tex: '\\bar{\\boldsymbol{\\varepsilon}}',
    name: 'Average (macroscopic) strain',
    text: 'Strain applied to the whole unit cell. The homogenized response is built from one unit component at a time.'
  },
  uprime: {
    tex: "u_i'^{(k)}",
    name: 'Fluctuating displacement',
    text: 'Periodic part of the displacement, approximated in each subvolume by a second-order Legendre-type polynomial in (η, ξ) (Eq. 4).'
  },
  W: {
    tex: 'W_{i(mn)}',
    name: 'Displacement coefficients',
    text: 'Coefficients of the polynomial in Eq. (4): (00) is the subvolume average, (10) and (01) are first order, (20) and (02) second order.'
  },
  uhat: {
    tex: "\\hat{\\mathbf{u}}'^{(i)}",
    name: 'Surface-averaged face displacement',
    text: 'Average of the fluctuating displacement over face Fᵢ. These are the unknowns of the method, shared by the two subvolumes that meet at the face.'
  },
  Bbar: {
    tex: '\\bar{\\mathbf{B}}',
    name: 'Matrix B̄',
    text: 'Expresses the coefficients W in terms of the face displacements û′ once local equilibrium is imposed (Eq. 18).'
  },
  PNM: {
    tex: '\\mathbf{P},\\,\\mathbf{N},\\,\\mathbf{M}',
    name: 'Constant matrices of Eq. (18)',
    text: 'Fixed matrices that come from averaging the displacement field over the four faces (Appendix). They do not depend on the material or the geometry.'
  },
  Phi: {
    tex: '\\boldsymbol{\\Phi}',
    name: 'Equilibrium matrix Φ',
    text: 'Built from the phase stiffness and Ĵ by imposing the equilibrium equations (16) in the volume-averaged sense (Eq. 17, Appendix).'
  },
  Theta: {
    tex: '\\boldsymbol{\\Theta}',
    name: 'Equilibrium matrix Θ',
    text: 'Companion of Φ in Eq. (17): the zeroth-order coefficients are W(00) = Φ⁻¹Θ times sums of opposite face displacements.'
  },

  // ---- rigidez local
  that: {
    tex: '\\hat{\\mathbf{t}}',
    name: 'Surface-averaged tractions',
    text: 'Average traction on each face, obtained from the stresses with the face normals (Cauchy relations, Eqs. 24–25).'
  },
  Nn: {
    tex: '\\mathbf{N}',
    name: 'Matrix of face normals',
    text: 'Collects the normals of the four faces, N = [n⁽¹⁾ n⁽²⁾ n⁽³⁾ n⁽⁴⁾]ᵀ (Eq. 30). Not the same N as in Eq. (18).'
  },
  Cmat: {
    tex: '\\mathbf{C}',
    name: 'Stiffness for the loading type',
    text: 'C_out for out-of-plane loading; for in-plane loading, C_in extended with C₁₂ and C₁₃, the coupling with ε̄₁₁ (Eq. 30).'
  },
  Abar: {
    tex: '\\bar{\\mathbf{A}}',
    name: 'Matrix Ā',
    text: 'Product Ā = DCEBA of normals, stiffness, strain–displacement, Jacobian and face-derivative matrices (Appendix). It turns W into face tractions.'
  },
  K: {
    tex: '\\mathbf{K}',
    name: 'Local stiffness matrix',
    text: 'Relates the face tractions to the face displacements of one subvolume (Eq. 31): 8 × 8 in-plane, 4 × 4 out-of-plane.'
  },

  // ---- montagem
  Kglob: {
    tex: '\\mathbf{K}^{\\mathrm{global}}',
    name: 'Global stiffness matrix',
    text: 'Assembled from the local K of all subvolumes through the common face numbers, periodic faces included (Eq. 32).'
  },
  Uglob: {
    tex: "\\hat{\\mathbf{U}}'",
    name: 'Global face displacements',
    text: 'All surface-averaged face displacements of the cell: the unknowns of the global system.'
  },
  DeltaC: {
    tex: '\\Delta\\mathbf{C}',
    name: 'Load matrix ΔC',
    text: 'Differences between the stiffness terms of adjacent subvolumes: the load that the average strain produces at the interfaces (Eq. 32).'
  },

  // ---- concentração e homogeneização
  epskbar: {
    tex: '\\bar{\\boldsymbol{\\varepsilon}}^{(k)}',
    name: 'Average strain of subvolume k',
    text: 'Strain averaged over subvolume k.'
  },
  Abb: {
    tex: '\\mathbb{A}^{(k)}',
    name: 'Strain concentration matrix',
    text: 'Hill concentration matrix of subvolume k: maps the average strain of the cell to the average strain of the subvolume (Eq. 33).'
  },
  sigbar: {
    tex: '\\bar{\\boldsymbol{\\sigma}}',
    name: 'Average stress of the cell',
    text: 'Stress averaged over the whole unit cell (Eq. 34).'
  },
  sigbark: {
    tex: '\\bar{\\boldsymbol{\\sigma}}^{(k)}',
    name: 'Average stress of subvolume k',
    text: 'Stress averaged over subvolume k.'
  },
  Nk: { tex: 'N_k', name: 'Number of subvolumes', text: 'Number of subvolumes in the cell.' },
  Cstar: {
    tex: '\\mathbf{C}^*',
    name: 'Effective stiffness',
    text: 'Homogenized 6 × 6 stiffness of the unit cell (Eqs. 35–36).'
  },
  CstarCore: {
    tex: '\\mathbf{C}^*_{\\mathrm{core}}',
    name: 'Effective stiffness in the core frame',
    text: 'Sum of Eq. (36) as the core computes it, with y₃ measured downward (y₃ → −y₃). The mirror is undone in the next line.'
  },
  Rm: {
    tex: '\\mathbf{R}',
    name: 'Mirror matrix',
    text: 'R = diag(1, 1, 1, −1, −1, 1) in Voigt order 11, 22, 33, 23, 13, 12. It flips the sign of the components with a single index 3 (23 and 13), which undoes y₃ → −y₃.'
  },
  Sstar: {
    tex: '\\mathbf{S}^*',
    name: 'Effective compliance',
    text: 'S* = [C*]⁻¹. Voigt indices 4, 5, 6 stand for 23, 13, 12 (Eq. 37).'
  },
  Estar: {
    tex: 'E_{ii}^*',
    name: 'Effective Young moduli',
    text: 'Stiffness of the homogenized material under uniaxial stress along yᵢ.'
  },
  nustar: {
    tex: '\\nu_{ij}^*',
    name: 'Effective Poisson ratios',
    text: 'Contraction along yⱼ per unit extension along yᵢ, from ν*ᵢⱼ/E*ᵢᵢ = −S*ⱼᵢ.'
  },
  Gstar: {
    tex: 'G_{ij}^*',
    name: 'Effective shear moduli',
    text: 'G*₂₃ = 1/S*₄₄, G*₁₃ = 1/S*₅₅, G*₁₂ = 1/S*₆₆.'
  }
};

// marca um termo da equação: o KaTeX gera <span data-sym="chave">…</span>
export function sym(key: string, tex: string) {
  return `\\htmlData{sym=${key}}{${tex}}`;
}
