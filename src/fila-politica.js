// Política da fila: prioridade de cada evento, validade, quem nunca é descartado e quem
// entra quando a fila está cheia. Puro (sem áudio, rede ou log): testável isoladamente.
import { config } from './config.js';

// Prioridade na fila: presente é o mais importante; boas-vindas o menos.
// Presente grande (100+ coins) fica acima de tudo: antes todo presente valia 100, e uma
// Galáxia de 1000 coins empatava com uma rosa e podia perder a vaga na fila cheia.
const PRIORIDADE_PRESENTE_GRANDE = 110;
// Vencedor do desafio e meta batida ficam ACIMA do presente pequeno: são raros e só têm graça
// na hora. Com 96 e 92 (abaixo das rosas), uma rajada de 50 rosas deixava o card da meta para
// minutos depois e o vencedor do desafio vencia o prazo na fila sem nunca ser anunciado.
const QUEUE_PRIORITY = {
  challenge_win: 106, // vencedor do desafio: anunciar rápido, senão perde a graça
  meta: 104, // meta da live batida
  gift: 100,
  milestone: 90,
  comment: 80,
  memoria: 75, // confirmação de !lembrar / !esquecer (resposta a um pedido de quem está no chat)
  share: 60,
  challenge: 55, // anúncio do desafio
  likes: 50,
  idle: 45,
  coletiva: 45, // boas-vindas coletivas do diretor (mesmo peso do puxar papo)
  follow: 40,
  retorno: 35, // "olha quem voltou" (memória de espectadores): acima da entrada comum
  join: 20,
};

// Validade de cada tipo na fila, em segundos. Com o chat ativo (comentário tem prioridade
// 80), um "bem-vindo" ou um "valeu por seguir" saía minutos depois, fora de contexto.
// Presente, meta e desafio não vencem: presente é o que mais importa, e o desafio só é
// lançado com a fila vazia.
const QUEUE_TTL = {
  join: 30,
  coletiva: 30,
  retorno: 60,
  memoria: 90,
  idle: 20,
  likes: 60,
  milestone: 60,
  challenge_win: 60,
  comment: 90,
  share: 120,
  follow: 180,
};

/** @typedef {{ event: any, priority: number, seq: number, at: number }} ItemFila */

const MAX_QUEUE = 50;
// Teto absoluto, só alcançável por eventos protegidos (ver protegido()).
const MAX_QUEUE_PROTEGIDOS = 100;

/** Prioridade de um evento na fila. */
export function prioridadeDe(event) {
  if (event.type === 'gift' && event.coins >= config.bigGiftCoins) return PRIORIDADE_PRESENTE_GRANDE;
  return QUEUE_PRIORITY[event.type] ?? 30;
}

/**
 * Eventos que nunca são descartados por falta de espaço: presente grande, meta batida e
 * vencedor do desafio. Perder um deles é perder justamente o reconhecimento de quem mais
 * contribuiu — e antes a fila cheia de rosas descartava o presentão e o card da meta.
 */
export function protegido(event) {
  return (
    event.type === 'meta' ||
    event.type === 'challenge_win' ||
    (event.type === 'gift' && event.coins >= config.bigGiftCoins)
  );
}

/**
 * Decide se um evento entra na fila cheia (pura: não loga nem mexe em nada além de items).
 * Primeiro saem os vencidos — antes eles ocupavam vaga até a hora de pegar o próximo, e uma
 * fila de comentários já vencidos recusava um compartilhamento válido. Cheia mesmo: sai o
 * menos importante (entre iguais, o mais antigo) que não seja protegido, se o novo for mais
 * importante ou protegido. Protegido sempre entra (até MAX_QUEUE_PROTEGIDOS).
 * @param {ItemFila[]} items
 * @param {any} event
 * @param {number} priority
 * @param {number} [agora]
 * @returns {{ entra: boolean, removidos: ItemFila[], vencidos: ItemFila[] }}
 */
export function admitir(items, event, priority, agora = Date.now()) {
  const vencidos = retirarVencidos(items, agora);
  const removidos = [];
  if (items.length < MAX_QUEUE) return { entra: true, removidos, vencidos };
  const novoProtegido = protegido(event);
  let vitima = -1;
  for (let i = 0; i < items.length; i++) {
    if (protegido(items[i].event)) continue;
    if (
      vitima === -1 ||
      items[i].priority < items[vitima].priority ||
      (items[i].priority === items[vitima].priority && items[i].seq < items[vitima].seq)
    ) {
      vitima = i;
    }
  }
  if (vitima !== -1 && (items[vitima].priority < priority || novoProtegido)) {
    removidos.push(...items.splice(vitima, 1));
    return { entra: true, removidos, vencidos };
  }
  if (novoProtegido && items.length < MAX_QUEUE_PROTEGIDOS) return { entra: true, removidos, vencidos };
  return { entra: false, removidos, vencidos };
}

/** Remove da fila os itens vencidos (ver QUEUE_TTL) e devolve os removidos. */
export function retirarVencidos(items, agora = Date.now()) {
  const vencidos = [];
  for (let i = items.length - 1; i >= 0; i--) {
    // Protegido (presentão, meta, vencedor do desafio) não vence: atrasado ainda vale mais
    // do que sumir sem ser anunciado
    if (protegido(items[i].event)) continue;
    const ttl = QUEUE_TTL[items[i].event.type];
    if (ttl && agora - items[i].at > ttl * 1000) vencidos.push(...items.splice(i, 1));
  }
  return vencidos.reverse();
}

/** Índice do próximo item: maior prioridade primeiro; entre iguais, o mais antigo. */
export function indiceDoProximo(items) {
  let best = 0;
  for (let i = 1; i < items.length; i++) {
    const a = items[i];
    const b = items[best];
    if (a.priority > b.priority || (a.priority === b.priority && a.seq < b.seq)) best = i;
  }
  return best;
}
