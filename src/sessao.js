// Estado de UMA live: meta, desafio-relâmpago, "já agradecidos" e contadores.
// Só decide; quem age (fila, overlay, OBS) é o orquestrador (index.js). Separado para poder
// ser testado com relógio controlado — antes essa lógica vivia solta no index.js, sem teste.
import { config, log } from './config.js';
import { venceuDesafio } from './desafio.js';
import { proximaMeta, quantidadeValida } from './meta.js';

// Follow: agradece uma vez por live. Share: de novo só depois de 10 minutos.
const REPETE_APOS_MS = { follow: Infinity, share: 10 * 60 * 1000 };
// Teto de memória por lista (live de horas com muita gente nova): sai o mais antigo.
const MAX_AGRADECIDOS = 50000;
// Anúncio de desafio que nunca aconteceu (fila travada) não pode bloquear os próximos.
const DESAFIO_PENDENTE_MAX_MS = 120000;

export class SessaoLive {
  /**
   * @param {{ agora?: () => number, cfg?: any }} [opcoes]
   *   agora: relógio (os testes passam um controlado). cfg: configuração (padrão: a do .env).
   */
  constructor({ agora = () => Date.now(), cfg = config } = {}) {
    this.agora = agora;
    this.cfg = cfg;
    this.roomId = null;
    this.#zerar();
  }

  #zerar() {
    this.metaAtual = 0;
    this.metaAlvo = this.cfg.meta.target;
    this.agradecidos = { follow: new Map(), share: new Map() };
    this.entradas = 0;
    this.comentarios = 0;
    /** @type {{ trigger: string, until: number } | null} */
    this.desafioAtivo = null;
    this.desafioPendenteDesde = 0;
  }

  // ---------- sala ----------

  /**
   * A conexão com o TikTok voltou (ou começou). Outra sala = outra live: o que pertence à
   * anterior não pode vazar para esta. Mesma sala (queda e volta) mantém tudo.
   * @returns {boolean} true se a sessão foi zerada
   */
  conectou({ roomId, novaSala, primeira }) {
    const zerar = novaSala && !primeira && this.roomId !== null;
    if (zerar) {
      this.#zerar();
      log('teddy', `nova live (sala ${roomId}): meta, agradecimentos e contadores zerados`);
    }
    this.roomId = roomId ?? this.roomId;
    return zerar;
  }

  /** A live caiu: desafio em andamento (ou ainda por anunciar) não vale mais. */
  desconectou() {
    this.cancelarDesafio('a live caiu');
  }

  cancelarDesafio(motivo) {
    this.desafioPendenteDesde = 0;
    if (!this.desafioAtivo) return;
    log('desafio', `cancelado: ${motivo} ("${this.desafioAtivo.trigger}")`);
    this.desafioAtivo = null;
  }

  // ---------- meta ----------

  get metaAtiva() {
    return this.cfg.meta.type === 'followers' || this.cfg.meta.type === 'coins';
  }

  /**
   * Soma na meta. Devolve a meta batida (para o anúncio) ou null.
   * @returns {{ alvo: number, valor: number } | null}
   */
  somarMeta(valor) {
    const n = quantidadeValida(valor);
    if (!this.metaAtiva || n === 0) return null;
    this.metaAtual += n;
    if (this.metaAtual < this.metaAlvo) return null;
    const batida = { alvo: this.metaAlvo, valor: this.metaAtual };
    // Próxima meta sempre à frente do acumulado (um presentão pode pular várias)
    this.metaAlvo = proximaMeta(this.metaAlvo, this.metaAtual, this.cfg.meta.step);
    log('meta', `meta batida! próxima: ${this.metaAlvo}`);
    return batida;
  }

  /** Mensagem da barra de meta para o overlay (null se a meta estiver desligada). */
  progressoMeta() {
    if (!this.metaAtiva) return null;
    const label =
      this.cfg.meta.type === 'coins'
        ? `🪙 Meta de coins da live: ${this.metaAtual}/${this.metaAlvo}`
        : `➕ Meta de novos seguidores: ${this.metaAtual}/${this.metaAlvo}`;
    return { type: 'meta_progress', current: this.metaAtual, target: this.metaAlvo, label };
  }

  // ---------- agradecimentos únicos ----------

  /**
   * É a primeira vez desta pessoa neste tipo (follow/share) dentro da janela? Seguir e
   * deixar de seguir em sequência virava uma metralhadora de "valeu" — e inflava a meta.
   * Sem id (simulador) sempre vale.
   */
  primeiraVez(tipo, ev) {
    if (!ev?.id) return true;
    const mapa = this.agradecidos[tipo];
    const agora = this.agora();
    const ultimo = mapa.get(ev.id);
    if (ultimo !== undefined && agora - ultimo < REPETE_APOS_MS[tipo]) return false;
    mapa.delete(ev.id); // reinsere no fim: a ordem do Map vira "do mais antigo ao mais novo"
    mapa.set(ev.id, agora);
    if (tipo === 'share' && mapa.size > 500) {
      for (const [id, quando] of mapa) {
        if (agora - quando < REPETE_APOS_MS.share) break; // daqui em diante são mais novos
        mapa.delete(id);
      }
    }
    while (mapa.size > MAX_AGRADECIDOS) mapa.delete(mapa.keys().next().value);
    return true;
  }

  // ---------- boas-vindas e comentários ----------

  /** Boas-vindas só 1 a cada WELCOME_EVERY entradas (0 desliga). */
  deveDarBoasVindas() {
    if (this.cfg.welcomeEvery <= 0) return false;
    this.entradas++;
    return this.entradas % this.cfg.welcomeEvery === 0;
  }

  /**
   * Responder este comentário por voz? Público pequeno: todos. Público grande: 1 a cada
   * LLM_COMMENT_EVERY (o chat fica intenso demais para uma voz só).
   */
  deveResponderComentario(espectadores) {
    if (!this.cfg.llm.enabled || !this.cfg.llm.comments) return false;
    this.comentarios++;
    const cada = (espectadores || 0) > this.cfg.llm.commentBusyViewers ? this.cfg.llm.commentEvery : 1;
    return this.comentarios % cada === 0;
  }

  // ---------- desafio-relâmpago ----------

  #expirarDesafio() {
    if (this.desafioAtivo && this.agora() > this.desafioAtivo.until) {
      log('desafio', `expirou sem vencedor ("${this.desafioAtivo.trigger}")`);
      this.desafioAtivo = null;
    }
  }

  /** Pode lançar um desafio agora? Só com a live no ar, a fila vazia e nenhum em andamento. */
  podeLancarDesafio({ liveNoAr, filaOcupada }) {
    this.#expirarDesafio();
    if (this.desafioPendenteDesde && this.agora() - this.desafioPendenteDesde > DESAFIO_PENDENTE_MAX_MS) {
      this.desafioPendenteDesde = 0;
    }
    return liveNoAr && !filaOcupada && !this.desafioAtivo && !this.desafioPendenteDesde;
  }

  /** O desafio entrou na fila (a janela ainda NÃO está aberta). */
  desafioLancado() {
    this.desafioPendenteDesde = this.agora();
  }

  /**
   * O Teddy anunciou o desafio: agora a janela abre. Antes abria ao entrar na fila, e quem
   * comentasse o gatilho antes do anúncio vencia sem ter ouvido.
   */
  desafioAnunciado(trigger) {
    this.desafioPendenteDesde = 0;
    this.desafioAtivo = { trigger, until: this.agora() + this.cfg.challenge.windowSec * 1000 };
    log('desafio', `valendo: "${trigger}" por ${this.cfg.challenge.windowSec}s`);
  }

  /** O anúncio terminou (ou falhou): libera o próximo lançamento. */
  desafioTerminouDeAnunciar() {
    this.desafioPendenteDesde = 0;
  }

  /** Este comentário vence o desafio em andamento? (true = vencedor; fecha o desafio) */
  comentarioVenceDesafio(texto) {
    this.#expirarDesafio();
    if (!this.desafioAtivo || !venceuDesafio(texto, this.desafioAtivo.trigger)) return false;
    this.desafioAtivo = null;
    return true;
  }

  /** Card do desafio em andamento para um overlay que acabou de conectar (ou null). */
  desafioParaOverlay() {
    if (!this.desafioAtivo || this.agora() >= this.desafioAtivo.until) return null;
    return {
      type: 'challenge',
      trigger: this.desafioAtivo.trigger,
      overlaySeconds: Math.max(1, Math.round((this.desafioAtivo.until - this.agora()) / 1000)),
      reapresentado: true,
    };
  }
}
