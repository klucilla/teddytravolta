// Fila sequencial de agradecimentos: um por vez (áudio nunca sobrepõe).
// Cada item: monta a frase -> gera/reusa TTS -> avisa (OBS/overlay) -> toca o áudio.
// As frases ficam em frases.js e as regras de prioridade/admissão em fila-politica.js.
import fs from 'node:fs';
import path from 'node:path';
import { AUDIO_CACHE_DIR, config, log } from './config.js';
import { admitir, indiceDoProximo, prioridadeDe, retirarVencidos } from './fila-politica.js';
import { buildAnnouncement, TIPOS_PRIVADOS } from './frases.js';
import { controleIA, generateEngagement, generatePhrase, respondToComment } from './llm.js';
import { audioDurationSeconds, ffprobeFunciona, play } from './player.js';
import { apagarVozTemporaria, audioDeReserva, sintetizarTemporario, synthesize, synthesizeChant } from './tts.js';

// Compatibilidade: quem importava estas funções de queue.js continua funcionando
export { buildAnnouncement, nomeDoPresente } from './frases.js';
export { admitir, indiceDoProximo, prioridadeDe, protegido, retirarVencidos } from './fila-politica.js';

// Quem gerou o evento, para o log. Falas pessoais (memória de espectadores) não citam o nome.
const quem = (event) => (TIPOS_PRIVADOS.has(event.type) ? '(pessoal)' : event.user || '');

// Espera `ms` ou até o sinal abortar (o que vier primeiro).
const esperarOuAbortar = (ms, signal) =>
  new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => {
      clearTimeout(t);
      resolve(undefined);
    }, { once: true });
  });

// Vinheta cantada (MP3 do Suno) para presentes grandes, se o arquivo existir.
let jingleChecked = null;
function jingleFile() {
  if (!config.jingleFile) return null;
  if (jingleChecked === null) {
    jingleChecked = fs.existsSync(config.jingleFile);
    if (!jingleChecked) log('fila', `vinheta não encontrada em ${config.jingleFile} (seguindo sem ela)`);
  }
  return jingleChecked ? config.jingleFile : null;
}

export class ThankQueue {
  /**
   * @param {{
   *   onAnnounce?: (announcement: any) => void,
   *   onDone?: (announcement: any) => void,
   *   onInterrompido?: (announcement: any) => void,
   *   _preparar?: (event: any) => Promise<any>,
   *   _tocar?: (announcement: any, audioFiles: string[], duracoes: number[], signal: AbortSignal) => Promise<void>,
   * }} [hooks]
   *   onAnnounce é chamado no INÍCIO de cada agradecimento (para OBS/overlay).
   *   onDone é chamado quando o áudio TERMINA (inclusive se falhar no meio).
   */
  constructor({ onAnnounce, onDone, onInterrompido, _preparar, _tocar } = {}) {
    this.items = [];
    this.running = false;
    this.stopped = false;
    this.seq = 0;
    this.onAnnounce = onAnnounce || (() => {});
    this.onDone = onDone || (() => {});
    this.onInterrompido = onInterrompido || (() => {});
    // Preparação adiantada: seq do item -> promessa do anúncio pronto (frase + áudios).
    this.adiantados = new Map();
    // Só para testes: troca a preparação e a reprodução por versões em memória.
    this._preparar = _preparar || null;
    this._tocar = _tocar || null;
    // Pausa do operador (painel): a fala atual termina, nada novo começa. NÃO é o stop() —
    // aquele é definitivo (encerramento); esta volta com retomar().
    this.pausada = false;
    this.#acordar = null;
    this.preparando = false;
    // Item que já saiu da fila e ainda não começou a ser falado (em preparo, ou pronto
    // esperando a retomada da pausa): { item, pronto, cancelado }. Sem guardá-lo, um
    // !esquecer nesse intervalo não alcançava a saudação e o nome era falado assim mesmo.
    this.daVez = null;
    // Apresentação em andamento: { id, announcement, controle } (interromper usa o id)
    this.apresentacao = null;
    this.idApresentacao = 0;
  }

  #acordar;

  /** Pausa: termina a fala atual e não começa outra até retomar(). Eventos continuam entrando. */
  pausar() {
    if (this.stopped || this.pausada) return false;
    this.pausada = true;
    log('fila', '⏸ pausada pelo operador (a fala atual termina; nada novo começa)');
    return true;
  }

  /** Retoma depois de pausar(). */
  retomar() {
    if (!this.pausada) return false;
    this.pausada = false;
    log('fila', '▶ retomada pelo operador');
    const acordar = this.#acordar;
    this.#acordar = null;
    acordar?.();
    this.#drain();
    return true;
  }

  // Espera a retomada (ou o encerramento).
  async #esperarRetomada() {
    while (this.pausada && !this.stopped) {
      await new Promise((r) => (this.#acordar = r));
    }
  }

  /**
   * Interrompe a fala em andamento (só a atual; a fila segue). Com `id`, só interrompe se
   * ainda for aquela apresentação — o painel atualiza a cada 1s e não pode cortar a próxima.
   */
  interromper(id) {
    const ap = this.apresentacao;
    if (!ap || (id !== undefined && id !== ap.id)) return false;
    log('fila', `⏹ fala interrompida: ${ap.announcement.type} ${ap.announcement.privado ? '(pessoal)' : ap.announcement.nome || ''}`);
    ap.controle.abort();
    // Quem interrompe por conteúdo ruim não quer o card nem a cena ainda no ar
    try {
      this.onInterrompido(ap.announcement);
    } catch (e) {
      log('fila', `erro ao tirar o anúncio interrompido do ar: ${e.message}`);
    }
    return true;
  }

  /** Estado para o painel: encerrada, pausada, reproduzindo, preparando ou ociosa. */
  get estado() {
    if (this.stopped) return 'encerrada';
    if (this.pausada) return 'pausada';
    if (this.apresentacao) return 'reproduzindo';
    if (this.preparando) return 'preparando';
    return 'ociosa';
  }

  /**
   * Põe um evento na fila. Devolve true se ele entrou, false se foi descartado (o motivo
   * vai para o log) — nenhum evento some sem deixar rastro.
   */
  push(event) {
    if (this.stopped) return false;
    // Boas-vindas (entrada) são as menos importantes: descarta se a fila já está cheia,
    // para o Teddy não falar "fulano entrou" minutos atrasado quando entra muita gente.
    if (
      event.type === 'join' &&
      config.queueDropWelcomeAfter > 0 &&
      this.items.length >= config.queueDropWelcomeAfter
    ) {
      log('fila', `descarta boas-vindas de ${quem(event)} (fila cheia: ${this.items.length})`);
      return false;
    }
    // Um comentário pendente por pessoa: o novo substitui o antigo. Sem isso, quem manda
    // uma mensagem por segundo monopolizava a fila (comentário tem prioridade alta).
    if (event.type === 'comment') {
      const quem = event.id || event.user;
      const i = this.items.findIndex((it) => it.event.type === 'comment' && (it.event.id || it.event.user) === quem);
      if (i >= 0) {
        this.items.splice(i, 1);
        log('fila', `comentário anterior de ${event.user} substituído pelo novo`);
      }
    }
    const priority = prioridadeDe(event);
    // Teto de segurança: a fila nunca cresce sem limite (enxurrada de eventos).
    const { entra, removidos, vencidos } = admitir(this.items, event, priority);
    for (const v of vencidos) log('fila', `vencido, descartado: ${v.event.type} de ${quem(v.event)}`);
    for (const r of removidos) log('fila', `cheia: ${r.event.type} de ${quem(r.event)} sai para ${event.type} entrar`);
    if (!entra) {
      log('fila', `cheia (${this.items.length}): descartando ${event.type} de ${quem(event)}`);
      return false;
    }
    this.items.push({ event, priority, seq: this.seq++, at: Date.now() });
    log('fila', `+ ${event.type} de ${quem(event)} (${this.items.length} na fila)`);
    // Chegou durante uma fala: já começa a preparar (antes só adiantava o que estava na fila
    // no instante em que a fala começou)
    if (this.running) this.#adiantarProximo();
    this.#drain();
    return true;
  }

  /**
   * Encerramento: esvazia a fila e não aceita mais nada. Antes o Ctrl+C calava o áudio
   * atual, mas a fila seguia para o próximo item enquanto o OBS desconectava, e o Teddy
   * começava outra fala no meio do encerramento.
   */
  stop() {
    this.stopped = true;
    this.items.length = 0;
    for (const seq of [...this.adiantados.keys()]) this.#descartarAdiantado(seq);
    this.apresentacao?.controle.abort();
    const acordar = this.#acordar;
    this.#acordar = null;
    acordar?.();
  }

  get size() {
    return this.items.length;
  }

  get busy() {
    return this.running;
  }

  // Escolhe o próximo item válido (descarta os vencidos); null se a fila esvaziou.
  #takeNext() {
    for (const v of retirarVencidos(this.items)) {
      log('fila', `vencido, descartado: ${v.event.type} de ${quem(v.event)}`);
    }
    // Preparos adiantados de itens que saíram da fila (vencidos, substituídos) não servem mais
    for (const seq of [...this.adiantados.keys()]) {
      if (!this.items.some((it) => it.seq === seq)) this.#descartarAdiantado(seq);
    }
    if (this.items.length === 0) return null;
    return this.items.splice(indiceDoProximo(this.items), 1)[0];
  }

  // Joga fora um preparo adiantado; se era fala pessoal, apaga o áudio temporário
  #descartarAdiantado(seq) {
    const promessa = this.adiantados.get(seq);
    this.adiantados.delete(seq);
    promessa?.then((pronto) => this.#apagarAudios(pronto));
  }

  // Apaga os áudios de fala pessoal de um anúncio pronto (os do cache e a vinheta ficam)
  #apagarAudios(pronto) {
    for (const f of pronto?.audioFiles || []) apagarVozTemporaria(f);
  }

  /**
   * Cancela os eventos que casarem com `deveSair` e ainda não começaram a ser falados: os da
   * fila, o que está em preparo e o que está pronto esperando a retomada da pausa.
   * Usado quando alguém pede !esquecer: o "olha quem voltou" pendente não pode sair depois.
   * @param {(event: any) => boolean} deveSair
   * @returns {number} quantos saíram
   */
  descartar(deveSair) {
    let n = 0;
    for (let i = this.items.length - 1; i >= 0; i--) {
      if (!deveSair(this.items[i].event)) continue;
      this.#descartarAdiantado(this.items[i].seq);
      this.items.splice(i, 1);
      n++;
    }
    const vez = this.daVez;
    if (vez && !vez.cancelado && deveSair(vez.item.event)) {
      vez.cancelado = true; // quem está preparando confere isto antes de apresentar
      this.#apagarAudios(vez.pronto);
      n++;
    }
    return n;
  }

  // Enquanto uma fala toca, já prepara a próxima (IA + voz + duração). Antes tudo era em
  // série: cada item esperava a IA e o Edge TTS só depois da fala anterior acabar, e esse
  // tempo morto somava a cada evento. A REPRODUÇÃO continua estritamente uma por vez, e a
  // escolha do próximo continua sendo na hora (se chegar algo mais importante, ele passa
  // na frente e o preparo adiantado só fica guardado para quando a vez dele chegar).
  #adiantarProximo() {
    if (this.stopped || this.pausada || this.adiantados.size > 0 || this.items.length === 0) return;
    const proximo = this.items[indiceDoProximo(this.items)];
    const promessa = this.#preparar(proximo.event).catch((e) => {
      log('fila', `erro ao preparar ${proximo.event.type} adiantado: ${e.message}`);
      return null;
    });
    this.adiantados.set(proximo.seq, promessa);
  }

  async #drain() {
    if (this.running) return;
    this.running = true;
    while (!this.stopped && this.items.length > 0) {
      if (this.pausada) {
        await this.#esperarRetomada();
        continue;
      }
      const item = this.#takeNext();
      if (!item) break;
      const { event } = item;
      const vez = (this.daVez = { item, pronto: null, cancelado: false });
      try {
        const adiantado = this.adiantados.get(item.seq);
        this.adiantados.delete(item.seq);
        this.preparando = true;
        vez.pronto = await (adiantado || this.#preparar(event)).finally(() => (this.preparando = false));
        if (vez.pronto && this.pausada && !vez.cancelado) {
          // Pausou enquanto preparava: o anúncio pronto espera a retomada (não se perde)...
          await this.#esperarRetomada();
          // ...a não ser que a pausa tenha passado da validade dele, como os que ficaram na fila
          if (!vez.cancelado && retirarVencidos([item]).length > 0) {
            log('fila', `vencido durante a pausa, descartado: ${event.type} de ${quem(event)}`);
            vez.cancelado = true;
          }
        }
        await this.#apresentar(vez);
      } catch (e) {
        log('fila', `erro ao processar ${event.type} de ${quem(event)}: ${e.message}`);
      } finally {
        this.daVez = null;
      }
    }
    this.running = false;
  }

  // Monta o anúncio completo de um evento: frase (IA ou fixa), áudios e durações. Não
  // mostra nem toca nada — por isso pode rodar adiantado. null = não há o que anunciar.
  async #preparar(event) {
    if (this._preparar) return this._preparar(event);
    const announcement = buildAnnouncement(event);
    if (!announcement) return null; // tipo desconhecido: já foi logado

    announcement.fraseFixa = announcement.phrase; // para voltar a ela se a IA for silenciada
    if (announcement.privado) {
      // Fala pessoal (memória de espectadores): frase fixa, sem IA
    } else if (announcement.type === 'comment') {
      // Comentário: a resposta vem da IA (com moderação). Sem resposta => ignora.
      const resposta = await respondToComment({ user: announcement.nome, text: announcement.commentText });
      if (!resposta) {
        log('fila', `comentário ignorado: ${announcement.nome}`);
        return null;
      }
      announcement.phrase = resposta;
      announcement.geradoPorIA = true;
    } else if (announcement.type === 'idle') {
      // Fala de engajamento: IA puxa papo (fallback na frase fixa já sorteada)
      try {
        const linha = await generateEngagement();
        if (linha) Object.assign(announcement, { phrase: linha, geradoPorIA: true });
      } catch {
        // mantém a frase fixa
      }
    } else {
      // Demais eventos: frase variada pela IA (fallback nas listas fixas)
      try {
        const llmPhrase = await generatePhrase(announcement);
        if (llmPhrase) Object.assign(announcement, { phrase: llmPhrase, geradoPorIA: true });
      } catch (e) {
        log('fila', `IA de frases falhou (${e.message}); usando frase fixa`);
      }
    }

    log('fila', announcement.privado ? `preparado: ${announcement.type} (fala pessoal; texto fora do log)` : `preparado: "${announcement.phrase}"`);

    // Gera os áudios ANTES de anunciar, para overlay/cena ficarem sincronizados com a voz.
    const audioFiles = [];
    if (announcement.type === 'gift' && announcement.big) {
      const jingle = jingleFile();
      if (jingle) {
        audioFiles.push(jingle); // vinheta cantada (Suno)
      } else if (config.chant) {
        try {
          audioFiles.push(await synthesizeChant(announcement.nome)); // "á á á stayin {nome}!"
        } catch (e) {
          log('fila', `bordão falhou (${e.message}), seguindo só com a frase`);
        }
      }
    }
    try {
      audioFiles.push(await (announcement.privado ? sintetizarTemporario(announcement.phrase) : synthesize(announcement.phrase)));
    } catch (e) {
      // Sem voz (Edge TTS fora do ar) o anúncio segue: card, cena e vinheta local ainda
      // funcionam, e uma fala genérica de reserva (já no cache) entra no lugar da frase.
      const reserva = await audioDeReserva(announcement.type);
      if (reserva) {
        audioFiles.push(reserva);
        log('fila', `TTS falhou (${e.message}); usando fala de reserva`);
      } else {
        log('fila', `TTS falhou (${e.message}); anunciando sem a fala`);
      }
    }

    // A cena temporária (comemoração ou fala) dura pelo menos o tempo dos áudios:
    // o Teddy só volta a dançar quando termina de "falar" (boca do vídeo junto com a voz).
    // O card do overlay entra na mesma conta: a duração dele era só um chute do
    // buildAnnouncement, então uma frase longa da IA terminava com o card já fora da tela.
    const duracoes = [];
    for (let i = 0; i < audioFiles.length; i++) {
      const dur = await audioDurationSeconds(audioFiles[i]);
      // ffprobe funcionando e sem conseguir ler o arquivo = áudio corrompido. Pula em vez de
      // "tocar" em 0,1s; se veio do cache de voz, apaga para ser gerado de novo na próxima vez.
      if (dur === null && (await ffprobeFunciona())) {
        const arq = audioFiles[i];
        log('fila', `⚠ arquivo de áudio inválido, pulando: ${path.basename(arq)}`);
        if (path.dirname(path.resolve(arq)) === path.resolve(AUDIO_CACHE_DIR)) {
          fs.promises.unlink(arq).catch(() => {});
        }
        audioFiles.splice(i, 1);
        i--;
        continue;
      }
      duracoes.push(dur || 0);
    }
    const total = duracoes.reduce((soma, d) => soma + d, 0);
    if (total > 0) {
      const camposDuracao = [
        'celebrationSeconds', 'talkSeconds', 'shareSeconds', 'welcomeSeconds', 'moonwalkSeconds',
        'overlaySeconds',
      ];
      const min = Math.ceil(total + 0.5);
      for (const campo of camposDuracao) {
        if (announcement[campo] > 0) announcement[campo] = Math.max(announcement[campo], min);
      }
    }

    return { announcement, audioFiles, duracoes };
  }

  // A IA foi silenciada (ou o chat suspenso) depois que este anúncio foi preparado: uma
  // resposta ao chat não sai; nos demais, volta para a frase fixa (com voz nova, se der).
  async #respeitarControleIA(pronto) {
    const { announcement } = pronto;
    if (!announcement.geradoPorIA) return pronto;
    if (announcement.type === 'comment' && (controleIA.silenciada || controleIA.chatSuspenso)) {
      log('fila', `resposta ao chat de ${announcement.nome} não sai: IA/chat suspensos pelo operador`);
      return null;
    }
    if (!controleIA.silenciada || this._tocar) return pronto;
    announcement.phrase = announcement.fraseFixa;
    announcement.geradoPorIA = false;
    const audioFiles = pronto.audioFiles.slice(0, -1); // a vinheta (se houver) continua
    try {
      audioFiles.push(await synthesize(announcement.phrase));
    } catch {
      const reserva = await audioDeReserva(announcement.type);
      if (reserva) audioFiles.push(reserva);
    }
    const duracoes = [];
    for (const f of audioFiles) duracoes.push((await audioDurationSeconds(f)) || 0);
    return { announcement, audioFiles, duracoes };
  }

  // Mostra (overlay/OBS) e toca um anúncio já preparado. Enquanto toca, adianta o próximo.
  async #apresentar(vez) {
    const desistiu = () => this.stopped || vez.cancelado;
    const pronto = vez.pronto && !desistiu() ? await this.#respeitarControleIA(vez.pronto) : null;
    if (!pronto || desistiu()) return this.#apagarAudios(vez.pronto);
    const { announcement, audioFiles, duracoes } = pronto;
    const controle = new AbortController();
    this.daVez = null; // daqui em diante, quem corta é o interromper()
    this.apresentacao = { id: ++this.idApresentacao, announcement, controle };
    log('fila', announcement.privado ? `▶ ${announcement.type} (fala pessoal)` : `▶ "${announcement.phrase}"`);
    // Um erro no overlay ou no OBS não pode calar o Teddy, nem deixar a apresentação aberta
    // para sempre (o painel mostrava "reproduzindo" sem nada tocar).
    try {
      this.onAnnounce(announcement);
    } catch (e) {
      log('fila', `erro ao mostrar o anúncio: ${e.message}`);
    }
    this.#adiantarProximo();
    try {
      if (this._tocar) {
        await this._tocar(announcement, audioFiles, duracoes, controle.signal);
      } else {
        // Prazo por arquivo: a duração medida + folga (sem medida, o padrão do player).
        // Interrompida: nenhum arquivo seguinte daquele anúncio (ex.: a frase depois da vinheta).
        for (let i = 0; i < audioFiles.length; i++) {
          if (this.stopped || controle.signal.aborted) break;
          const opcoes = duracoes[i] > 0 ? { maxSeconds: duracoes[i] + 5, esperadoSeg: duracoes[i] } : {};
          const r = await play(audioFiles[i], { ...opcoes, signal: controle.signal });
          if (!r.ok && r.motivo !== 'interrompido') {
            log('fila', `⚠ áudio não tocou (${r.via}: ${r.motivo}) — anúncio de ${announcement.privado ? announcement.type : announcement.nome || announcement.type} saiu sem voz`);
          }
        }
        // Sem nenhum áudio, segura um instante para o card não ser atropelado pelo próximo
        if (audioFiles.length === 0 && !controle.signal.aborted) {
          await esperarOuAbortar(Math.min(announcement.overlaySeconds || 3, 4) * 1000, controle.signal);
        }
      }
    } finally {
      this.apresentacao = null;
      this.#apagarAudios(pronto); // fala pessoal: não fica no disco
      this.onDone(announcement); // marca o FIM da fala (uma vez, mesmo interrompida)
    }
    log('fila', `✔ concluído: ${announcement.privado ? announcement.type : announcement.nome || announcement.type}${controle.signal.aborted ? ' (interrompido)' : ''}`);
  }
}

// Execução direta: node src/queue.js — testa fila com presentes simultâneos do simulador
if (process.argv[1] && /queue\.js$/.test(process.argv[1].replace(/\\/g, '/'))) {
  const { TikTokSource } = await import('./tiktok.js');
  process.env.SIMULATOR = 'true';
  config.simulator = true;

  const queue = new ThankQueue({
    onAnnounce: (a) => log('anuncio', JSON.stringify({ tipo: a.type, nome: a.nome, big: a.big })),
  });
  const source = new TikTokSource();
  source.on('gift', (g) => queue.push({ type: 'gift', ...g }));
  source.on('follow', (f) => {
    if (config.thankFollows) queue.push({ type: 'follow', ...f });
  });
  source.on('likes', (l) => {
    if (config.thankLikes) queue.push({ type: 'likes', ...l });
  });
  await source.start();
}
