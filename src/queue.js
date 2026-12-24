// Fila sequencial de agradecimentos: um por vez (áudio nunca sobrepõe).
// Cada item: monta a frase -> gera/reusa TTS -> avisa (OBS/overlay) -> toca o áudio.
// As frases ficam em frases.js e as regras de prioridade/admissão em fila-politica.js.
import fs from 'node:fs';
import path from 'node:path';
import { AUDIO_CACHE_DIR, config, log } from './config.js';
import { admitir, indiceDoProximo, prioridadeDe, retirarVencidos } from './fila-politica.js';
import { buildAnnouncement } from './frases.js';
import { generateEngagement, generatePhrase, respondToComment } from './llm.js';
import { audioDurationSeconds, ffprobeFunciona, play } from './player.js';
import { audioDeReserva, synthesize, synthesizeChant } from './tts.js';

// Compatibilidade: quem importava estas funções de queue.js continua funcionando
export { buildAnnouncement, nomeDoPresente } from './frases.js';
export { admitir, indiceDoProximo, prioridadeDe, protegido, retirarVencidos } from './fila-politica.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
   *   _preparar?: (event: any) => Promise<any>,
   *   _tocar?: (announcement: any, audioFiles: string[], duracoes: number[]) => Promise<void>,
   * }} [hooks]
   *   onAnnounce é chamado no INÍCIO de cada agradecimento (para OBS/overlay).
   *   onDone é chamado quando o áudio TERMINA (inclusive se falhar no meio).
   */
  constructor({ onAnnounce, onDone, _preparar, _tocar } = {}) {
    this.items = [];
    this.running = false;
    this.stopped = false;
    this.seq = 0;
    this.onAnnounce = onAnnounce || (() => {});
    this.onDone = onDone || (() => {});
    // Preparação adiantada: seq do item -> promessa do anúncio pronto (frase + áudios).
    this.adiantados = new Map();
    // Só para testes: troca a preparação e a reprodução por versões em memória.
    this._preparar = _preparar || null;
    this._tocar = _tocar || null;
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
      log('fila', `descarta boas-vindas de ${event.user} (fila cheia: ${this.items.length})`);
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
    for (const v of vencidos) log('fila', `vencido, descartado: ${v.event.type} de ${v.event.user || ''}`);
    for (const r of removidos) log('fila', `cheia: ${r.event.type} de ${r.event.user || ''} sai para ${event.type} entrar`);
    if (!entra) {
      log('fila', `cheia (${this.items.length}): descartando ${event.type} de ${event.user || ''}`);
      return false;
    }
    this.items.push({ event, priority, seq: this.seq++, at: Date.now() });
    log('fila', `+ ${event.type} de ${event.user || ''} (${this.items.length} na fila)`);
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
    this.adiantados.clear();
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
      log('fila', `vencido, descartado: ${v.event.type} de ${v.event.user || ''}`);
    }
    // Preparos adiantados de itens que saíram da fila (vencidos, substituídos) não servem mais
    for (const seq of this.adiantados.keys()) {
      if (!this.items.some((it) => it.seq === seq)) this.adiantados.delete(seq);
    }
    if (this.items.length === 0) return null;
    return this.items.splice(indiceDoProximo(this.items), 1)[0];
  }

  // Enquanto uma fala toca, já prepara a próxima (IA + voz + duração). Antes tudo era em
  // série: cada item esperava a IA e o Edge TTS só depois da fala anterior acabar, e esse
  // tempo morto somava a cada evento. A REPRODUÇÃO continua estritamente uma por vez, e a
  // escolha do próximo continua sendo na hora (se chegar algo mais importante, ele passa
  // na frente e o preparo adiantado só fica guardado para quando a vez dele chegar).
  #adiantarProximo() {
    if (this.stopped || this.adiantados.size > 0 || this.items.length === 0) return;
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
      const item = this.#takeNext();
      if (!item) break;
      const { event } = item;
      try {
        const adiantado = this.adiantados.get(item.seq);
        this.adiantados.delete(item.seq);
        const pronto = await (adiantado || this.#preparar(event));
        if (pronto && !this.stopped) await this.#apresentar(pronto);
      } catch (e) {
        log('fila', `erro ao processar ${event.type} de ${event.user}: ${e.message}`);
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

    if (announcement.type === 'comment') {
      // Comentário: a resposta vem da IA (com moderação). Sem resposta => ignora.
      const resposta = await respondToComment({ user: announcement.nome, text: announcement.commentText });
      if (!resposta) {
        log('fila', `comentário ignorado: ${announcement.nome}`);
        return null;
      }
      announcement.phrase = resposta;
    } else if (announcement.type === 'idle') {
      // Fala de engajamento: IA puxa papo (fallback na frase fixa já sorteada)
      try {
        const linha = await generateEngagement();
        if (linha) announcement.phrase = linha;
      } catch {
        // mantém a frase fixa
      }
    } else {
      // Demais eventos: frase variada pela IA (fallback nas listas fixas)
      try {
        const llmPhrase = await generatePhrase(announcement);
        if (llmPhrase) announcement.phrase = llmPhrase;
      } catch (e) {
        log('fila', `IA de frases falhou (${e.message}); usando frase fixa`);
      }
    }

    log('fila', `preparado: "${announcement.phrase}"`);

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
      audioFiles.push(await synthesize(announcement.phrase));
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

  // Mostra (overlay/OBS) e toca um anúncio já preparado. Enquanto toca, adianta o próximo.
  async #apresentar({ announcement, audioFiles, duracoes }) {
    if (this.stopped) return;
    log('fila', `▶ "${announcement.phrase}"`);
    this.onAnnounce(announcement);
    this.#adiantarProximo();
    try {
      if (this._tocar) {
        await this._tocar(announcement, audioFiles, duracoes);
      } else {
        // Prazo por arquivo: a duração medida + folga (sem medida, o padrão do player)
        for (let i = 0; i < audioFiles.length; i++) {
          if (this.stopped) break;
          const r = await play(audioFiles[i], duracoes[i] > 0 ? { maxSeconds: duracoes[i] + 5, esperadoSeg: duracoes[i] } : {});
          if (!r.ok) log('fila', `⚠ áudio não tocou (${r.via}: ${r.motivo}) — anúncio de ${announcement.nome || announcement.type} saiu sem voz`);
        }
        // Sem nenhum áudio, segura um instante para o card não ser atropelado pelo próximo
        if (audioFiles.length === 0) await sleep(Math.min(announcement.overlaySeconds || 3, 4) * 1000);
      }
    } finally {
      this.onDone(announcement); // marca o FIM da fala; ver o bump() do index.js
    }
    log('fila', `✔ concluído: ${announcement.nome || announcement.type}`);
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
