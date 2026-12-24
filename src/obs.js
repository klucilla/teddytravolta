// Controle do OBS via obs-websocket-js v5.
// Tolerante a falhas: se o OBS estiver fechado, o resto do sistema continua;
// reconecta automaticamente a cada 5s.
import OBSWebSocket from 'obs-websocket-js';
import { config, log } from './config.js';

const RECONNECT_MS = 5000;
// Prazo de cada operação no OBS. Sem ele, um OBS que aceitava a conexão mas não respondia
// travava a inicialização inteira: o overlay subia, mas o TikTok nunca era monitorado.
const OBS_TIMEOUT_MS = 5000;

function comPrazo(promessa, ms, oque) {
  let timer;
  const limite = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${oque}: sem resposta em ${ms / 1000}s`)), ms);
  });
  return Promise.race([promessa.finally(() => clearTimeout(timer)), limite]);
}

export class ObsController {
  /**
   * @param {{ obs?: any }} [opcoes] obs: só para testes (conexão falsa no lugar do OBS).
   */
  constructor({ obs } = {}) {
    this.obs = obs || new OBSWebSocket();
    this.connected = false;
    this.reconnectTimer = null;
    this.celebrationTimer = null;
    this.idleTimer = null;
    this.currentDance = null;
    this.stopped = false;
    // Cena escolhida à mão no OBS (fora das cenas do Teddy): a automação de cenas pausa.
    this.manual = false;
    // Gravação em andamento no OBS, ou null: { id, inicioMs, duracaoMs, vistaAte }
    this.gravacao = null;

    this.obs.on('ConnectionClosed', () => {
      if (this.connected) log('obs', 'conexão perdida, tentando reconectar...');
      // Sem conexão, uma troca de gravação passaria despercebida (ver #acompanharGravacao)
      if (this.gravacao && this.connected) this.gravacao.vistaAte = Date.now();
      this.connected = false;
      this.#scheduleReconnect();
    });
    // Acompanha a cena real do OBS, inclusive quando o operador troca à mão
    this.obs.on('CurrentProgramSceneChanged', (ev) => this.#cenaMudou(ev?.sceneName));
    // Só o começo e o fim trocam a gravação. Pausar e retomar também chegam por aqui, então
    // vale o outputState (qual foi a mudança), não o outputActive.
    this.obs.on('RecordStateChanged', (ev) => {
      const estado = String(ev?.outputState || '');
      if (estado.endsWith('_STARTED')) this.#novaGravacao('inicio', Date.now());
      else if (estado.endsWith('_STOPPED')) this.gravacao = null;
    });
  }

  // origem 'inicio': vimos a gravação começar. 'deduzida': já estava em andamento, e o início
  // é uma conta (o npm run cortes não toma esse id como prova de que é outra gravação).
  #novaGravacao(origem, inicioMs) {
    this.gravacao = { id: `${origem}-${inicioMs}`, inicioMs, duracaoMs: 0, vistaAte: null };
  }

  // Mantém o identificador da gravação a partir do status do OBS. Cobre o que o evento de
  // início não viu: Teddy ligado no meio da gravação, ou gravação trocada durante uma queda.
  #acompanharGravacao({ ativa, pausada, duracaoMs }) {
    if (!ativa) {
      if (!pausada) this.gravacao = null; // "não ativa, mas pausada" ainda é a mesma gravação
      return;
    }
    const comecouNoMaximoEm = Date.now() - duracaoMs; // a pausa só faria ter começado antes
    const g = this.gravacao;
    const outra = !g || duracaoMs < g.duracaoMs || (g.vistaAte !== null && comecouNoMaximoEm > g.vistaAte);
    if (outra) this.#novaGravacao('deduzida', comecouNoMaximoEm);
    Object.assign(this.gravacao, { duracaoMs, vistaAte: null });
  }

  /** true enquanto o operador estiver numa cena que não é do Teddy (intervalo, pausa...). */
  get modoManual() {
    return this.manual;
  }

  async connect() {
    if (this.stopped) return;
    const url = `ws://${config.obs.host}:${config.obs.port}`;
    try {
      await comPrazo(this.obs.connect(url, config.obs.password || undefined), OBS_TIMEOUT_MS, 'conexão com o OBS');
      const { currentProgramSceneName } = await comPrazo(
        this.obs.call('GetCurrentProgramScene'),
        OBS_TIMEOUT_MS,
        'GetCurrentProgramScene'
      );
      if (this.stopped) return; // o stop() veio no meio: ligar o rodízio agora prenderia o programa
      this.connected = true;
      log('obs', `conectado em ${url}`);
      log('obs', `cena atual: ${currentProgramSceneName}`);
      this.#cenaMudou(currentProgramSceneName);
      this.#startIdleRotation();
      // Se a conexão caiu no meio de uma comemoração, o timer de volta disparou com o OBS
      // fora e a cena ficou presa (com uma cena de dança só, nem o rodízio a tirava de lá).
      // Só mexe em cena que é nossa: se o OBS estiver numa cena de abertura/pausa, respeita.
      if (!this.celebrationTimer && this.#cenasTemporarias().includes(currentProgramSceneName)) {
        log('obs', `reconectou na cena temporária "${currentProgramSceneName}"; voltando para a dança`);
        await this.#goToDance();
      }
    } catch (e) {
      this.connected = false;
      // Uma conexão que estourou o prazo pode completar depois: fecha para não ficar meia-aberta
      Promise.resolve()
        .then(() => this.obs.disconnect())
        .catch(() => {});
      log('obs', `OBS indisponível (${e.message || e.code}). Sistema segue sem OBS; nova tentativa em ${RECONNECT_MS / 1000}s`);
      this.#scheduleReconnect();
    }
  }

  #scheduleReconnect() {
    if (this.stopped || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, RECONNECT_MS);
  }

  // Cenas que pertencem ao Teddy: as de dança e as temporárias configuradas.
  #cenasDoTeddy() {
    return new Set([...config.obs.danceScenes, ...this.#cenasTemporarias()]);
  }

  // A cena do programa mudou (por nós ou pelo operador). Se é uma cena que não é do Teddy,
  // o operador assumiu: nada de rodízio, de cena temporária nem de "voltar para a dança"
  // até ele escolher de novo uma cena do Teddy. Antes o rodízio passava por cima da cena de
  // intervalo em 25s. A voz e o overlay continuam funcionando no modo manual.
  #cenaMudou(nome) {
    if (!nome) return;
    const manual = !this.#cenasDoTeddy().has(nome);
    if (manual && !this.manual) {
      log('obs', `cena "${nome}" escolhida à mão: troca automática de cenas em pausa (voz e overlay seguem)`);
      if (this.celebrationTimer) {
        clearTimeout(this.celebrationTimer);
        this.celebrationTimer = null;
      }
    } else if (!manual && this.manual) {
      log('obs', `cena "${nome}" é do Teddy: troca automática de cenas retomada`);
    }
    this.manual = manual;
    if (!manual && config.obs.danceScenes.includes(nome)) this.currentDance = nome;
  }

  async #setScene(name) {
    if (!this.connected) {
      log('obs', `(desconectado) ignorando troca para "${name}"`);
      return false;
    }
    try {
      await comPrazo(this.obs.call('SetCurrentProgramScene', { sceneName: name }), OBS_TIMEOUT_MS, `trocar para "${name}"`);
      log('obs', `cena -> ${name}`);
      return true;
    } catch (e) {
      log('obs', `falha ao trocar para "${name}": ${e.message}`);
      return false;
    }
  }

  // Escolhe uma cena de dança aleatória, evitando repetir a atual quando possível.
  #pickDance() {
    const opcoes = config.obs.danceScenes;
    if (opcoes.length <= 1) return opcoes[0];
    const outras = opcoes.filter((s) => s !== this.currentDance);
    return outras[Math.floor(Math.random() * outras.length)];
  }

  async #goToDance() {
    if (this.manual) return; // o operador está no comando
    const cena = this.#pickDance();
    this.currentDance = cena;
    await this.#setScene(cena);
  }

  // Rotação ociosa: troca de dança a cada N segundos quando nada está acontecendo.
  #startIdleRotation() {
    if (this.idleTimer || config.danceRotateSeconds <= 0 || config.obs.danceScenes.length <= 1) return;
    this.idleTimer = setInterval(() => {
      if (this.connected && !this.celebrationTimer && !this.manual) this.#goToDance();
    }, config.danceRotateSeconds * 1000);
  }

  /**
   * Troca para uma cena temporária e volta sozinho para a dança após `seconds`.
   * Trocas em sequência apenas estendem/substituem o timer (não empilham).
   */
  async showTemporary(sceneName, seconds) {
    if (!sceneName || seconds <= 0) return;
    if (!this.connected) return; // sem OBS não há cena nem rodízio para segurar
    if (this.manual) return; // cena escolhida à mão: não sobrescreve
    // A troca pode falhar (cena renomeada/apagada no OBS), mas o timer é armado do mesmo
    // jeito: é ele que segura o rodízio de danças (#startIdleRotation). Sem isso o urso
    // trocava de coreografia no meio da fala justamente quando a cena não existia.
    // Arma ANTES de trocar: se o timer anterior vencesse durante o await, a volta para a
    // dança chegava ao OBS depois da cena nova e o urso falava dançando.
    if (this.celebrationTimer) clearTimeout(this.celebrationTimer);
    this.celebrationTimer = setTimeout(() => {
      this.celebrationTimer = null;
      this.#goToDance(); // volta para uma dança (sorteada entre as variações)
    }, seconds * 1000);
    await this.#setScene(sceneName);
  }

  // Cenas que o sistema usa só de passagem (as que não estão no rodízio de dança).
  #cenasTemporarias() {
    const { sceneCelebration, sceneTalk, sceneShare, sceneWelcome, sceneMoonwalk, danceScenes } = config.obs;
    return [sceneCelebration, sceneTalk, sceneShare, sceneWelcome, sceneMoonwalk]
      .filter(Boolean)
      .filter((s) => !danceScenes.includes(s));
  }

  /** Próxima dança agora (painel). Respeita o modo manual e o OBS desconectado. */
  async proximaDanca() {
    if (!this.connected || this.manual || this.celebrationTimer) return false;
    await this.#goToDance();
    return true;
  }

  /** Encerra já a cena temporária (fala interrompida no painel) e volta para a dança. */
  async encerrarCenaTemporaria() {
    if (!this.celebrationTimer) return false;
    clearTimeout(this.celebrationTimer);
    this.celebrationTimer = null;
    if (!this.connected || this.manual) return false;
    await this.#goToDance();
    return true;
  }

  /**
   * Recarrega as fontes Navegador que apontam para o overlay. Com o OBS aberto ANTES do Teddy,
   * a página não carrega e a fonte fica em branco a live inteira: ela não tenta de novo sozinha.
   * @returns {Promise<number>} quantas fontes foram recarregadas
   */
  async recarregarOverlay() {
    if (!this.connected) return 0;
    let n = 0;
    try {
      const { inputs } = await comPrazo(this.obs.call('GetInputList', { inputKind: 'browser_source' }), OBS_TIMEOUT_MS, 'listar as fontes');
      for (const { inputName } of inputs) {
        const { inputSettings } = await comPrazo(this.obs.call('GetInputSettings', { inputName }), OBS_TIMEOUT_MS, 'ler a fonte');
        // Só a nossa: outras fontes Navegador (alertas, chat) não são assunto do Teddy
        if (!new RegExp(`^https?://[^/]+:${config.overlayPort}(/|$)`).test(String(inputSettings?.url || ''))) continue;
        await comPrazo(
          this.obs.call('PressInputPropertiesButton', { inputName, propertyName: 'refreshnocache' }),
          OBS_TIMEOUT_MS,
          'recarregar o overlay'
        );
        n++;
      }
    } catch (e) {
      log('obs', `não consegui recarregar o overlay: ${e.message}`);
    }
    return n;
  }

  /**
   * A gravação do OBS está ativa? Só LÊ o status (central de cortes): o Teddy nunca inicia
   * nem para a gravação. null se o OBS não respondeu.
   * gravacao e inicioMs identificam a gravação e não mudam com a pausa (null sem gravação).
   * @returns {Promise<{ ativa: boolean, pausada: boolean, duracaoMs: number, gravacao: string | null, inicioMs: number | null } | null>}
   */
  async statusGravacao() {
    if (!this.connected) return null;
    try {
      const r = await comPrazo(this.obs.call('GetRecordStatus'), OBS_TIMEOUT_MS, 'status da gravação');
      const status = { ativa: !!r.outputActive, pausada: !!r.outputPaused, duracaoMs: Number(r.outputDuration) || 0 };
      this.#acompanharGravacao(status);
      return { ...status, gravacao: this.gravacao?.id ?? null, inicioMs: this.gravacao?.inicioMs ?? null };
    } catch {
      return null;
    }
  }

  /** Marca um capítulo na gravação (só Hybrid MP4, OBS 30.2+). false se não deu. */
  async marcarCapitulo(nome) {
    if (!this.connected) return false;
    try {
      await comPrazo(this.obs.call('CreateRecordChapter', { chapterName: nome }), OBS_TIMEOUT_MS, 'capítulo da gravação');
      return true;
    } catch {
      return false; // formato sem capítulos ou OBS antigo: o arquivo de destaques basta
    }
  }

  /** Atalho: cena de comemoração (presentes). */
  celebrate(seconds) {
    return this.showTemporary(config.obs.sceneCelebration, seconds);
  }

  async stop() {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.celebrationTimer) clearTimeout(this.celebrationTimer);
    if (this.idleTimer) clearInterval(this.idleTimer);
    try {
      await comPrazo(Promise.resolve().then(() => this.obs.disconnect()), OBS_TIMEOUT_MS, 'desconectar do OBS');
    } catch {
      // já desconectado ou sem resposta: o processo vai encerrar de qualquer forma
    }
  }
}

// Execução direta: node src/obs.js — valida conexão/reconexão e troca de cenas
if (process.argv[1] && /obs\.js$/.test(process.argv[1].replace(/\\/g, '/'))) {
  const controller = new ObsController();
  await controller.connect();
  if (controller.connected) {
    log('obs', 'testando comemoração de 3s...');
    await controller.celebrate(3);
    setTimeout(async () => {
      await controller.stop();
      process.exit(0);
    }, 5000);
  } else {
    log('obs', 'teste de reconexão: aguardando 12s (abra o OBS para ver reconectar)...');
    setTimeout(async () => {
      await controller.stop();
      process.exit(0);
    }, 12000);
  }
}
