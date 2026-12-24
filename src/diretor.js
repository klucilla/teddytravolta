// Diretor automático (DIRETOR_ENABLED): no lugar dos timers fixos de ocioso e desafio, olha
// o ritmo da live e escolhe o que o Teddy faz quando ninguém está pedindo nada.
//
//   chat agitado            → não faz nada (o Teddy já tem o que responder)
//   muita gente entrando    → boas-vindas coletivas (sem nomes)
//   chat morno              → desafio-relâmpago (tem gente digitando, mas sem enxurrada)
//   chat parado             → puxa papo (IDLE_PROMPT_SECONDS sem interação, como sem o diretor)
//
// É o DONO ÚNICO do ocioso e do desafio: com ele ligado, os timers fixos não são criados
// (teddy.js). Só age com a live no ar, a fila vazia, sem pausa do operador e depois de um
// respiro desde a última fala — nunca empilha fala sobre fala.
import { config, log } from './config.js';

// Limiares (por minuto) e respiros. Valores de partida, ajustáveis depois de ver lives reais.
export const RITMO = Object.freeze({
  AGITADO_COMENTARIOS: 6, // comentários no último minuto
  AGITADO_PRESENTES: 3, // presentes no último minuto
  RAJADA_ENTRADAS: 5, // entradas nos últimos 2 minutos
  COLETIVA_INTERVALO_MS: 3 * 60 * 1000, // entre duas boas-vindas coletivas
  RESPIRO_APOS_FALA_MS: 8 * 1000, // silêncio mínimo desde o fim da última fala
  RESPIRO_APOS_DECISAO_MS: 20 * 1000, // entre duas decisões do diretor
});

const JANELA_MS = 2 * 60 * 1000;
const MINUTO_MS = 60 * 1000;

/**
 * @param {{ orq: any, cfg?: any, agora?: () => number }} pecas
 */
export function criarDiretor({ orq, cfg = config, agora = () => Date.now() }) {
  /** @type {Record<string, number[]>} instantes recentes por tipo de evento */
  const recentes = { comment: [], join: [], gift: [] };
  let fimDaUltimaFala = 0;
  let ultimaDecisao = { acao: 'nenhuma', em: 0 };
  let ultimaColetiva = 0;
  let ultimoDesafio = agora(); // o primeiro desafio só depois de CHALLENGE_EVERY_MIN

  // Limpa a cada evento, e não só ao consultar o ritmo: com a fila sempre ocupada ninguém
  // consulta, e a lista crescia a live inteira
  const limpar = (lista) => {
    while (lista.length && lista[0] < agora() - JANELA_MS) lista.shift();
  };
  const aoEvento = ({ tipo }) => {
    const lista = recentes[tipo];
    if (!lista) return;
    lista.push(agora());
    limpar(lista);
  };
  const aoFim = () => {
    fimDaUltimaFala = agora();
  };
  orq.eventos.on('evento', aoEvento);
  orq.eventos.on('fim', aoFim);

  const contar = (tipo, janelaMs) => {
    const limite = agora() - janelaMs;
    const lista = recentes[tipo];
    limpar(lista);
    return lista.filter((t) => t >= limite).length;
  };

  /** Ritmo atual: 'agitado', 'morno' ou 'parado' (com os números que levaram a ele). */
  function ritmo() {
    const comentarios = contar('comment', MINUTO_MS);
    const presentes = contar('gift', MINUTO_MS);
    const entradas = contar('join', JANELA_MS);
    const nivel =
      comentarios >= RITMO.AGITADO_COMENTARIOS || presentes >= RITMO.AGITADO_PRESENTES
        ? 'agitado'
        : comentarios > 0
          ? 'morno'
          : 'parado';
    return { nivel, comentarios, presentes, entradas };
  }

  const decidiu = (acao) => {
    ultimaDecisao = { acao, em: agora() };
    log('diretor', `ritmo ${ritmo().nivel}: ${acao}`);
    return acao;
  };

  /**
   * Um passo do diretor (a cada 5 s). Devolve a ação tomada ou null.
   * @param {() => any} [sortear] só para testes (qual desafio)
   */
  function tick(sortear) {
    const fila = orq.queue;
    if (!orq.liveNoAr || fila.pausada || fila.size > 0 || fila.busy) return null;
    const t = agora();
    if (t - fimDaUltimaFala < RITMO.RESPIRO_APOS_FALA_MS) return null;
    if (ultimaDecisao.em && t - ultimaDecisao.em < RITMO.RESPIRO_APOS_DECISAO_MS) return null;

    const r = ritmo();
    if (r.nivel === 'agitado') return null;

    if (r.entradas >= RITMO.RAJADA_ENTRADAS && t - ultimaColetiva >= RITMO.COLETIVA_INTERVALO_MS && cfg.welcomeEvery > 0) {
      ultimaColetiva = t;
      recentes.join.length = 0; // quem já foi saudado em grupo não conta para a próxima
      orq.enfileirar({ type: 'coletiva', count: r.entradas });
      return decidiu('boas-vindas coletivas');
    }

    const intervaloDesafio = cfg.challenge.everyMin * MINUTO_MS;
    if (r.nivel === 'morno' && cfg.challenge.everyMin > 0 && t - ultimoDesafio >= intervaloDesafio) {
      if (orq.tickDesafio(sortear)) {
        ultimoDesafio = t;
        return decidiu('desafio-relâmpago');
      }
    }

    // Morno sem desafio na vez, ou parado: puxa papo se já deu IDLE_PROMPT_SECONDS sem
    // interação (a mesma regra de sempre; o tickOcioso confere o tempo)
    if (orq.tickOcioso()) return decidiu('puxar papo');
    return null;
  }

  return {
    tick,
    ritmo,
    /** Estado para o painel. */
    estado() {
      const r = ritmo();
      return {
        ritmo: r.nivel,
        comentariosMin: r.comentarios,
        presentesMin: r.presentes,
        entradas2min: r.entradas,
        ultimaDecisao: ultimaDecisao.acao,
        haSeg: ultimaDecisao.em ? Math.round((agora() - ultimaDecisao.em) / 1000) : null,
      };
    },
    parar() {
      orq.eventos.off('evento', aoEvento);
      orq.eventos.off('fim', aoFim);
    },
  };
}
