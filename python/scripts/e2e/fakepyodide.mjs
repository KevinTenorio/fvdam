// Pyodide falso para o teste: cada chamada a fvdam.web vai, por XHR síncrono (permitido em
// workers), para o pacote Python real que o Playwright roda fora do navegador.
const chamar = (fn, args) => {
  const x = new XMLHttpRequest();
  x.open('POST', 'http://fakepy.local/' + fn, false);
  x.send(JSON.stringify(args));
  const r = JSON.parse(x.responseText);
  if (r.__erro) throw new Error(r.__erro);
  return { toJs: () => r, destroy() {} };
};
const web = {
  malha_ajustada: (e) => chamar('malha_ajustada', [e]),
  homogeneizar_texto: (t, f) => chamar('homogeneizar_texto', [t, f]),
  passo_a_passo_texto: (t, q) => chamar('passo_a_passo_texto', [t, q])
};
export async function loadPyodide() {
  return {
    loadPackage: async () => {},
    runPython: () => {},
    FS: { mkdirTree() {}, writeFile() {} },
    pyimport: () => web
  };
}
