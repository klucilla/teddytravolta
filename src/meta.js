// Meta da live: cálculo da próxima meta.

/**
 * Próxima meta depois de bater a atual: sempre estritamente acima do acumulado (um presentão
 * pode pular várias metas de uma vez). Conta direta em vez do antigo laço
 * `while (alvo <= atual) alvo += passo`, que com um passo inválido nunca terminava e
 * congelava o processo inteiro (fila, overlay, reconexão).
 */
export function proximaMeta(alvo, atual, passo) {
  const p = Number.isSafeInteger(passo) && passo > 0 ? passo : 1;
  if (!(atual >= alvo)) return alvo;
  const passos = Math.floor((atual - alvo) / p) + 1;
  return alvo + passos * p;
}

/** Quantidade válida para somar na meta: inteiro positivo e seguro; senão 0 (ignora). */
export function quantidadeValida(n) {
  return Number.isSafeInteger(n) && n > 0 ? n : 0;
}
