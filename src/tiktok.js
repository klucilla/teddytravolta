// Conexão com o TikTok Live (a normalização fica em tiktok-normalizar.js e o simulador em
// simulador.js).
// Emite eventos normalizados: 'gift', 'follow', 'share', 'join', 'likes', 'comment',
// 'milestone', 'connected', 'disconnected'.
import { EventEmitter } from 'node:events';
import { config, log } from './config.js';
import { iniciarSimulador } from './simulador.js';
import {
  OPCOES_CONEXAO,
  PRAZO_ASSINATURA_MS,
  criarConexaoReal,
  erroDeConfiguracao,
  idDe,
  motivoIncompleto,
  nomeDe,
  normalizarComentario,
  normalizarEspectadores,
  normalizarLikes,
  normalizarPessoa,
  normalizarPresente,
} from './tiktok-normalizar.js';

// Compatibilidade: quem importava a normalização de tiktok.js continua funcionando
export {
  OPCOES_CONEXAO,
  PRAZO_ASSINATURA_MS,
  criarConexaoReal,
  erroDeConfiguracao,
  idDe,
  motivoIncompleto,
  nomeDe,
  normalizarComentario,
  normalizarEspectadores,
  normalizarLikes,
  normalizarPessoa,
  normalizarPresente,
};

// Likes acumulados por pessoa zeram depois deste tempo sem curtir: o moonwalk é para
// rajada, não para a soma da noite inteira.
const LIKES_JANELA_MS = 5 * 60 * 1000;

// Reconexão: espera crescente (10s, 20s, 40s...) até este teto, e tenta até conseguir.
const RECONEXAO_INICIAL_MS = 10000;
const RECONEXAO_MAX_MS = 60000;

// Prazo total de uma tentativa de conexão. A biblioteca faz vários pedidos em sequência e não
// limita o conjunto: um servidor que aceitasse e não respondesse calava o Teddy até o fim.
const PRAZO_CONEXAO_MS = 45000;

// Fecha e esquece uma conexão, sem deixar erro escapar (nem síncrono, nem promessa solta).
function descartarConexao(conexao) {
  conexao.removeAllListeners?.();
  Promise.resolve()
    .then(() => conexao.disconnect?.())
    .catch(() => {});
}

export class TikTokSource extends EventEmitter {
  /**
   * @param {{ criarConexao?: (usuario: string) => any, prazoConexaoMs?: number }} [opcoes]
   *   criarConexao: só para testes (conexão falsa no lugar da TikTokLiveConnection).
   *   prazoConexaoMs: tempo máximo de uma tentativa de conexão.
   */
  constructor({ criarConexao, prazoConexaoMs = PRAZO_CONEXAO_MS } = {}) {
    super();
    this.connection = null;
    this.simulador = null; // { parar } quando em modo simulador
    this.criarConexao = criarConexao || null;
    this.prazoConexaoMs = prazoConexaoMs;
    this.desistirDeConectar = null; // encerra a espera da conexão em andamento (usado no stop)
    this.likeAccumulator = new Map(); // pessoa -> { total, ultimo } (dispara aos LIKES_THRESHOLD por pessoa)
    this.likeEventos = 0;
    this.currentViewers = 0; // espectadores na sala (vem do ROOM_USER)
    this.lastMilestone = 0; // maior marco de espectadores já comemorado
    this.stopped = false;
    this.reconnectTimer = null;
    this.reconnectAttempt = 0;
    this.vistos = new Set(); // msgId já processados (a reconexão reenvia o lote inicial)
    this.formatosVistos = new Set(); // tipos cujo formato já foi logado
    this.ultimoErroLog = 0;
    this.incompletos = new Map(); // tipo -> quantos eventos incompletos foram ignorados
    this.roomId = null; // sala da live atual (separa o estado de lives diferentes)
    this.geracao = 0; // cada tentativa de conexão tem um número; respostas antigas são ignoradas
    this.segurando = null; // eventos que chegam durante a conexão (lote inicial), ou null
  }

  // Atualiza a contagem de espectadores e comemora ao bater um novo múltiplo de MILESTONE_EVERY.
  #updateViewers(v) {
    if (!(v > 0)) return; // contagem ausente não zera a audiência conhecida
    this.currentViewers = v;
    if (config.milestoneEvery > 0 && v > 0) {
      const marco = Math.floor(v / config.milestoneEvery) * config.milestoneEvery;
      if (marco >= config.milestoneEvery && marco > this.lastMilestone) {
        this.lastMilestone = marco;
        this.emit('milestone', { count: marco });
      }
    }
  }

  async start() {
    if (config.simulator) {
      this.#startSimulator();
      return;
    }
    try {
      await this.#connectLive();
    } catch (e) {
      // Live ainda fechada (ou rede instável) não precisa encerrar o programa: espera abrir.
      // Só erro de configuração (usuário vazio ou inválido) continua fatal.
      if (!config.tiktokWaitForLive || erroDeConfiguracao(e)) throw e;
      // Sem resposta não é o mesmo que live fechada: dizer "não está no ar" mandaria o
      // operador procurar o problema no lugar errado.
      const situacao = e.semResposta ? 'não respondeu' : 'ainda não está no ar';
      log('tiktok', `a live de @${config.tiktokUsername} ${situacao} (${e.message}). Vou tentar de novo até conectar.`);
      this.#agendarReconexao();
    }
  }

  stop() {
    this.stopped = true;
    this.simulador?.parar();
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    if (this.connection) descartarConexao(this.connection);
    this.connection = null;
    this.desistirDeConectar?.();
  }

  // ---------- Modo simulador ----------
  #startSimulator() {
    log('tiktok', 'MODO SIMULADOR ativo — eventos variados: presentes, comentários, entradas, marcos, momentos calmos e rajadas');
    this.roomId = 'simulador';
    this.emit('connected', { mode: 'simulator', roomId: 'simulador', novaSala: true, primeira: true });
    this.simulador = iniciarSimulador({
      emitir: (tipo, dados) => this.emit(tipo, dados),
      atualizarEspectadores: (n) => this.#updateViewers(n),
      espectadoresAtuais: () => this.currentViewers,
    });
  }

  // ---------- Live real ----------

  // Mensagem já vista? A reconexão reprocessa o lote inicial da sala, e sem isso os mesmos
  // presentes eram agradecidos (e somados na meta) de novo.
  #jaVisto(data) {
    const id = data?.common?.msgId ?? data?.msgId;
    if (id === undefined || id === null || String(id) === '0') return false;
    const chave = String(id);
    if (this.vistos.has(chave)) return true;
    this.vistos.add(chave);
    if (this.vistos.size > 5000) this.vistos.delete(this.vistos.values().next().value);
    return false;
  }

  // Loga uma vez as chaves do 1º evento de cada tipo: se a biblioteca mudar o formato de
  // novo, o log mostra na hora em vez de o Teddy ficar mudo em silêncio.
  #registrarFormato(tipo, data) {
    if (this.formatosVistos.has(tipo)) return;
    this.formatosVistos.add(tipo);
    log('tiktok', `formato do 1º evento "${tipo}": ${Object.keys(data || {}).join(', ')}`);
  }

  // Conta e loga (com moderação) os eventos incompletos ignorados.
  #ignorarIncompleto(tipo, motivo) {
    const n = (this.incompletos.get(tipo) || 0) + 1;
    this.incompletos.set(tipo, n);
    if (n === 1 || n % 100 === 0) log('tiktok', `evento "${tipo}" incompleto ignorado (${motivo}) — ${n} até agora`);
  }

  #processar(tipo, data, handler) {
    try {
      if (this.#jaVisto(data)) return;
      this.#registrarFormato(tipo, data);
      const motivo = motivoIncompleto(tipo, data);
      if (motivo) return this.#ignorarIncompleto(tipo, motivo);
      handler(data);
    } catch (e) {
      log('tiktok', `erro ao tratar evento "${tipo}": ${e.message}`);
    }
  }

  // Envolve um handler: descarta repetidos e incompletos, loga o formato e nunca deixa uma
  // exceção escapar. Durante a conexão, segura os eventos: a biblioteca entrega o lote
  // inicial da sala ANTES de dizer qual sala é, e eles precisam cair na sessão certa.
  #ouvir(evento, tipo, handler) {
    const conexao = this.connection;
    conexao.on(evento, (data) => {
      if (conexao !== this.connection) return; // conexão antiga
      if (this.segurando) this.segurando.push(() => this.#processar(tipo, data, handler));
      else this.#processar(tipo, data, handler);
    });
  }

  // Nova sala (outra live): zera o que é da live anterior. A mesma sala (reconexão) mantém.
  #entrarNaSala(roomId) {
    const primeira = this.roomId === null;
    // Sem a identificação da sala, não dá para afirmar que é outra live: trata como a mesma.
    // Zerar a meta e os agradecimentos no meio da live por causa disso seria pior.
    if (roomId === undefined || roomId === null || String(roomId).trim() === '') {
      return { novaSala: primeira, primeira };
    }
    const novaSala = String(roomId) !== String(this.roomId ?? '');
    if (novaSala && !primeira) {
      log('tiktok', `nova live (sala ${roomId}): marcos de audiência e likes acumulados zerados`);
      this.lastMilestone = 0;
      this.currentViewers = 0;
      this.likeAccumulator.clear();
    }
    this.roomId = roomId ?? null;
    return { novaSala, primeira };
  }

  #onLike(data) {
    // Por pessoa: quando alguém acumula LIKES_THRESHOLD likes (dentro da janela), dispara o moonwalk.
    const { user, id, count } = normalizarLikes(data);
    const key = id || user; // chave estável p/ acumular
    const agora = Date.now();
    const anterior = this.likeAccumulator.get(key);
    const base = anterior && agora - anterior.ultimo <= LIKES_JANELA_MS ? anterior.total : 0;
    const total = base + count;
    if (config.likesDebug) {
      log('tiktok', `[debug like] ${user}: +${count} (acumulado ${total}/${config.likesThreshold}) | count=${data.count} total=${data.total}`);
    }
    if (total >= config.likesThreshold) {
      this.likeAccumulator.delete(key);
      log('tiktok', `❤️ ${user} acumulou ${total} likes -> moonwalk`);
      this.emit('likes', { user, id, count: total });
    } else {
      this.likeAccumulator.set(key, { total, ultimo: agora });
    }
    // Faxina de quem parou de curtir (o Map crescia a noite toda numa live longa)
    if (++this.likeEventos % 200 === 0) {
      for (const [k, v] of this.likeAccumulator) {
        if (agora - v.ultimo > LIKES_JANELA_MS) this.likeAccumulator.delete(k);
      }
    }
  }

  // connect() com prazo. Devolve o estado da conexão, ou null se o stop() encerrou a espera.
  // Desistir não aborta o connect() da biblioteca: se ele completar depois, abre o WebSocket
  // assim mesmo. Por isso a conexão abandonada é fechada de novo quando ele termina.
  async #conectarComPrazo(conexao) {
    let desistiu = false;
    const conectando = (async () => conexao.connect())();
    conectando.then(() => desistiu && descartarConexao(conexao)).catch(() => {});
    let timer;
    const prazo = new Promise((resolve, reject) => {
      this.desistirDeConectar = () => {
        desistiu = true;
        resolve(null);
      };
      timer = setTimeout(() => {
        desistiu = true;
        const e = new Error(`o TikTok não respondeu em ${Math.round(this.prazoConexaoMs / 1000)}s`);
        reject(Object.assign(e, { semResposta: true }));
      }, this.prazoConexaoMs);
    });
    try {
      return await Promise.race([conectando, prazo]);
    } finally {
      clearTimeout(timer);
    }
  }

  async #connectLive({ reconexao = false } = {}) {
    if (!config.tiktokUsername) {
      throw new Error('TIKTOK_USERNAME não definido no .env (ou use SIMULATOR=true)');
    }
    const { WebcastEvent, ControlEvent } = await import('tiktok-live-connector');
    const geracao = ++this.geracao;
    const conexao = this.criarConexao
      ? this.criarConexao(config.tiktokUsername)
      : await criarConexaoReal(config.tiktokUsername);
    if (this.stopped) return; // o stop() veio enquanto a biblioteca carregava
    // A conexão anterior (se houver) não pode mais disparar nada, nem continuar tentando
    this.desistirDeConectar?.();
    if (this.connection) descartarConexao(this.connection);
    this.connection = conexao;
    this.segurando = [];

    this.#ouvir(WebcastEvent.GIFT, 'gift', (data) => {
      const presente = normalizarPresente(data);
      if (presente) this.emit('gift', presente);
    });
    this.#ouvir(WebcastEvent.FOLLOW, 'follow', (data) => this.emit('follow', normalizarPessoa(data)));
    this.#ouvir(WebcastEvent.SHARE, 'share', (data) => this.emit('share', normalizarPessoa(data)));
    this.#ouvir(WebcastEvent.MEMBER, 'member', (data) => this.emit('join', normalizarPessoa(data)));
    this.#ouvir(WebcastEvent.ROOM_USER, 'roomUser', (data) => this.#updateViewers(normalizarEspectadores(data)));
    this.#ouvir(WebcastEvent.LIKE, 'like', (data) => this.#onLike(data));
    this.#ouvir(WebcastEvent.CHAT, 'chat', (data) => this.emit('comment', normalizarComentario(data)));
    // TikTok Shop (produto fixado na live): por enquanto só registra o formato do 1º evento,
    // para uma live real já trazer dados para planejar a integração com a loja.
    this.#ouvir(WebcastEvent.OEC_LIVE_SHOPPING, 'loja', (data) => this.emit('loja', data));

    conexao.on(WebcastEvent.STREAM_END, () => {
      log('tiktok', 'a live terminou ou foi suspensa pelo TikTok');
    });
    // A biblioteca só emite erro se houver ouvinte; sem ele, falhas (inclusive de decodificação,
    // que denunciariam mudança de formato) sumiam sem rastro. Loga no máximo 1 a cada 30s.
    conexao.on(ControlEvent.ERROR, (err) => {
      if (Date.now() - this.ultimoErroLog < 30000) return;
      this.ultimoErroLog = Date.now();
      log('tiktok', `erro na conexão: ${err?.info || ''} ${err?.exception?.message || ''}`.trim());
    });
    conexao.on(ControlEvent.DISCONNECTED, () => {
      if (this.stopped || conexao !== this.connection) return;
      log('tiktok', 'Desconectado da live.');
      this.emit('disconnected');
      this.#agendarReconexao();
    });

    let state;
    try {
      state = await this.#conectarComPrazo(conexao);
    } catch (e) {
      // Falhou, mas já há uma tentativa mais nova: repassar o erro agendaria uma reconexão
      // por cima dela e derrubaria a conexão boa.
      if (geracao !== this.geracao) return;
      descartarConexao(conexao);
      this.connection = null;
      this.segurando = null; // o lote de uma conexão falha não vale
      throw e;
    }
    // Uma conexão que terminou depois do stop() (ou de outra tentativa mais nova) não pode
    // "ressuscitar" o bot: antes ela emitia connected mesmo com o programa encerrando.
    if (this.stopped || geracao !== this.geracao) {
      if (state) descartarConexao(conexao);
      return;
    }
    this.reconnectAttempt = 0;
    const { novaSala, primeira } = this.#entrarNaSala(state?.roomId);
    log('tiktok', `${reconexao ? 'Reconectado' : 'Conectado'} à live de @${config.tiktokUsername} (roomId ${state?.roomId})`);
    this.emit('connected', { mode: 'live', roomId: state?.roomId, novaSala, primeira });
    // Só agora o lote inicial é liberado, já na sessão certa
    const segurados = this.segurando || [];
    this.segurando = null;
    for (const processar of segurados) processar();
  }

  // Tenta de novo até conseguir (ou até stop()). Antes era uma tentativa só: se a live ainda
  // estivesse fora do ar 10s depois da queda, o bot ficava surdo pelo resto da noite enquanto
  // o OBS seguia transmitindo.
  #agendarReconexao() {
    if (this.stopped || this.reconnectTimer) return;
    const espera = Math.min(RECONEXAO_INICIAL_MS * 2 ** this.reconnectAttempt, RECONEXAO_MAX_MS);
    this.reconnectAttempt++;
    log('tiktok', `tentando reconectar em ${espera / 1000}s (tentativa ${this.reconnectAttempt})`);
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      if (this.stopped) return;
      try {
        await this.#connectLive({ reconexao: true });
      } catch (e) {
        log('tiktok', `reconexão falhou: ${e.message}`);
        this.#agendarReconexao();
      }
    }, espera);
  }
}

// Execução direta: node src/tiktok.js (loga eventos no console)
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  const source = new TikTokSource();
  source.on('gift', (g) => log('evento', `🎁 ${g.user} mandou ${g.repeatCount}x ${g.giftName} (${g.coins} coins)`));
  source.on('follow', (f) => log('evento', `➕ ${f.user} seguiu o canal`));
  source.on('likes', (l) => log('evento', `❤️ ${l.user} mandou ${l.count} likes`));
  source.on('comment', (c) => log('evento', `💬 ${c.user}: ${c.text}`));
  source.start().catch((e) => {
    console.error('Erro ao iniciar:', e.message);
    process.exit(1);
  });
}
