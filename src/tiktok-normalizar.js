// Normalização dos eventos da live real: do protobuf da tiktok-live-connector para os
// eventos simples que o resto do sistema usa. Puro (sem conexão nem log): testável.
import { config } from './config.js';

// A tiktok-live-connector 2.x entrega o protobuf cru do TikTok, e os nomes dos campos mudam
// entre versões do esquema. Na 2.1.0 era `comment`/`viewerCount`/`likeCount` e o presente
// vinha achatado; na 2.4.2 (tiktok-live-proto v3) virou `content`/`total`/`count` e o
// presente foi para `data.gift`. Ler o campo errado não dá erro — dá undefined em silêncio,
// e o simulador (que já emite eventos normalizados) não percebe. Por isso cada campo tenta
// o nome novo e cai no antigo, e test/tiktok-mapeamento.test.js confere contra o esquema
// instalado.

// Inteiro dentro de [1, max]; ausente, não finito ou fora da faixa => 1 ou max.
const faixa = (n, min, max) => (Number.isFinite(n) && n >= min ? Math.min(Math.floor(n), max) : min);

/** Nome de exibição de quem gerou o evento. */
export function nomeDe(user) {
  return user?.nickname || user?.displayId || user?.uniqueId || 'amigo';
}

/**
 * Identificador estável da pessoa (o apelido muda; o id não), ou null. Usa o primeiro
 * candidato VÁLIDO: o esquema novo manda id ausente como a string "0", e antes esse "0"
 * era escolhido e descartado, deixando de lado o displayId que estava preenchido — e o
 * "agradecer uma vez por pessoa" parava de funcionar.
 */
export function idDe(user) {
  for (const c of [user?.idStr, user?.id, user?.displayId, user?.uniqueId]) {
    if (c === undefined || c === null) continue;
    const v = String(c).trim();
    if (v && v !== '0') return v;
  }
  return null;
}

/**
 * Id NUMÉRICO estável do TikTok (idStr/id), ou null. Diferente de idDe(): sem cair no
 * displayId/uniqueId, que a pessoa pode trocar — a memória de espectadores só usa este.
 */
export function idNumericoDe(user) {
  for (const c of [user?.idStr, user?.id]) {
    const v = String(c ?? '').trim();
    if (/^\d{1,25}$/.test(v) && !/^0+$/.test(v)) return v;
  }
  return null;
}

// Opções da conexão real. A tiktok-live-connector 2.4 lê `options.processInitialData` sem
// valor padrão: criar a conexão sem este objeto quebrava com TypeError na hora de conectar
// (desde a atualização para a 2.4.2, em 21/07/2026). Nenhum teste pegava porque todos usavam
// uma conexão falsa — agora test/tiktok-mapeamento.test.js constrói a real.
export const OPCOES_CONEXAO = Object.freeze({
  processInitialData: true, // o lote inicial vem (e é segurado até a sessão ser definida)
  fetchRoomInfoOnConnect: true, // falha cedo com UserOfflineError se a live estiver fechada
  enableExtendedGiftInfo: false,
});

// O pedido ao servidor de assinatura é o único da biblioteca sem prazo. Com este, o pedido
// parado morre de verdade em vez de ficar aberto depois que o Teddy desiste dele.
export const PRAZO_ASSINATURA_MS = 20000;

/** Cria a conexão real com a biblioteca (não conecta; só monta o objeto). */
export async function criarConexaoReal(usuario) {
  const { TikTokLiveConnection, SignConfig } = await import('tiktok-live-connector');
  // Antes de criar a conexão: a biblioteca copia estas opções uma vez só, na primeira
  SignConfig.baseOptions = { ...SignConfig.baseOptions, timeout: PRAZO_ASSINATURA_MS };
  return new TikTokLiveConnection(usuario, { ...OPCOES_CONEXAO });
}

/** Erro que esperar não resolve: usuário vazio ou inválido. */
export function erroDeConfiguracao(e) {
  return !config.tiktokUsername || e?.name === 'InvalidUniqueIdError' || e?.constructor?.name === 'InvalidUniqueIdError';
}

const temPessoa = (user) => !!(user && (idDe(user) || user.nickname || user.uniqueId));

/**
 * Por que este evento está incompleto demais para virar reação (ou null se está ok).
 * Antes valores ausentes viravam 1 em silêncio: uma mensagem vazia virava "amigo mandou
 * presente de 1 coin" — somava na meta e escondia uma mudança de formato da biblioteca.
 */
export function motivoIncompleto(tipo, data) {
  if (!data || typeof data !== 'object') return 'evento vazio';
  switch (tipo) {
    case 'gift': {
      // Presente é o evento mais importante: só é descartado se não tiver NADA (nem quem
      // mandou, nem o código do presente, nem os dados dele). Um presente que chegue só com
      // o código e o remetente ainda é agradecido, como "presente", sem somar na meta.
      const g = data.gift || data.giftDetails || {};
      const temDados = g.name || g.giftName || data.giftName || Number(g.diamondCount ?? data.diamondCount) > 0;
      const temCodigo = String(data.giftId ?? '0') !== '0';
      return temDados || temCodigo || temPessoa(data.user) ? null : 'presente sem remetente nem dados';
    }
    case 'chat':
      return String(data.content ?? data.comment ?? '').trim() ? null : 'comentário sem texto';
    case 'like':
      return Number(data.count ?? data.likeCount) > 0 ? null : 'like sem quantidade';
    case 'follow':
    case 'share':
    case 'member':
      return temPessoa(data.user) ? null : 'sem dados de quem fez';
    case 'roomUser':
      return Number(data.total ?? data.viewerCount) > 0 ? null : 'sem contagem de espectadores';
    default:
      return null;
  }
}

/** Presente -> { user, id, giftName, coins, repeatCount }, ou null se ainda não é para agradecer. */
export function normalizarPresente(data) {
  const g = data.gift || data.giftDetails || {};
  const tipo = g.type ?? g.giftType ?? data.giftType;
  // Presente em sequência (streak) gera um evento a cada repetição; só vale o último
  // (repeatEnd). Sem isso, um combo de 10 rosas virava uns 11 agradecimentos.
  const emSequencia = tipo === 1 || g.combo === true;
  if (emSequencia && !data.repeatEnd) return null;
  // Faixa de segurança: um valor não finito ou absurdo vindo do protocolo não pode chegar
  // à meta (que soma coins) nem ao card.
  const repeat = faixa(Number(data.repeatCount), 1, 10000);
  const bruto = Number(g.diamondCount ?? data.diamondCount);
  // Valor desconhecido (o protocolo não mandou): coins 0 — agradece, mas não soma na meta,
  // não vira "presentão" e o card não inventa "1 coin".
  const valorConhecido = bruto > 0;
  const valor = valorConhecido ? faixa(bruto, 1, 1000000) : 0;
  return {
    user: nomeDe(data.user),
    id: idDe(data.user),
    idNum: idNumericoDe(data.user),
    giftName: g.name || g.giftName || data.giftName || 'presente',
    coins: valor * repeat,
    repeatCount: repeat,
    valorConhecido,
  };
}

/** Comentário -> { user, id, idNum, text, criadoEm, msgId }. */
export function normalizarComentario(data) {
  return {
    user: nomeDe(data.user),
    id: idDe(data.user),
    idNum: idNumericoDe(data.user),
    text: String(data.content ?? data.comment ?? ''),
    criadoEm: data.common?.createTime, // texto: ms (13 dígitos) ou s (10)
    msgId: data.common?.msgId,
  };
}

/** Espectadores na sala (o esquema novo manda como texto). */
export function normalizarEspectadores(data) {
  const n = Number(data.total ?? data.viewerCount ?? 0);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Lote de likes -> { user, id, count }. */
export function normalizarLikes(data) {
  return { user: nomeDe(data.user), id: idDe(data.user), count: faixa(Number(data.count ?? data.likeCount), 1, 100000) };
}

/** Follow, share e entrada na sala -> { user, id, idNum }. */
export function normalizarPessoa(data) {
  return { user: nomeDe(data.user), id: idDe(data.user), idNum: idNumericoDe(data.user) };
}
