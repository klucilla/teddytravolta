// Sorteio sem repetição: cada item da lista sai uma vez antes de algum voltar, e nunca o mesmo
// duas vezes seguidas. Frase repetida em pouco tempo faz a live parecer gravada.

/** @type {WeakMap<object, { saidos: Set<any>, ultimo: any }>} */
const estados = new WeakMap();

/**
 * @template T
 * @param {T[]} lista a mesma lista (mesma referência) em todas as chamadas: é ela que guarda o que já saiu
 * @param {(item: T) => boolean} [vale] itens que podem sair agora
 * @returns {T | undefined} undefined se nada vale agora
 */
export function sortear(lista, vale = () => true) {
  const validos = lista.filter(vale);
  const estado = estados.get(lista) ?? { saidos: new Set(), ultimo: undefined };
  estados.set(lista, estado);
  let livres = validos.filter((x) => !estado.saidos.has(x));
  if (livres.length === 0) {
    estado.saidos.clear();
    livres = validos.length > 1 ? validos.filter((x) => x !== estado.ultimo) : validos;
  }
  const item = livres[Math.floor(Math.random() * livres.length)];
  if (item !== undefined) {
    estado.saidos.add(item);
    estado.ultimo = item;
  }
  return item;
}
