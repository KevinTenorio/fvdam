// Momento da última digitação num campo (ou do último ajuste fino com as setas).
// O desfazer junta num passo só as mudanças em sequência que vêm de digitação;
// ações discretas (arrastar, apagar, duplicar, gerar malha, modelo) sempre viram um passo.
export const typing = { last: 0 };

export function markTyping() {
  typing.last = Date.now();
}

if (typeof window !== 'undefined') {
  window.addEventListener('input', markTyping, true);
}
