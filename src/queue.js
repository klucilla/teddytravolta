// Fila sequencial de agradecimentos: um por vez (áudio nunca sobrepõe).
// Cada item: monta a frase -> gera/reusa TTS -> avisa (OBS/overlay) -> toca o áudio.
import fs from 'node:fs';
import path from 'node:path';
import { AUDIO_CACHE_DIR, config, log } from './config.js';
import { generateEngagement, generatePhrase, respondToComment } from './llm.js';
import { audioDurationSeconds, ffprobeFunciona, play } from './player.js';
import { prepararComentario, textoBloqueado } from './moderation.js';
import { audioDeReserva, sanitizeName, synthesize, synthesizeChant } from './tts.js';

const SHORT_PHRASES = [
  'Valeu, {nome}!',
  'Obrigado, {nome}, você é demais!',
  'Aê, {nome}! Tamo junto!',
  '{nome}, você é show de bola!',
  'Brigadão, {nome}! Segue o baile!',
  'É isso aí, {nome}! Valeu demais!',
];

const BIG_PHRASES = [
  'Uau! {nome} mandou um {presente}! Você é uma lenda da pista!',
  'Caraca, {nome}! Um {presente}! O Teddy tá maluco com você!',
  'Segura a pista! {nome} mandou um {presente}! Você é gigante!',
  'Que isso, {nome}! Um {presente}! Brilhou mais que o globo de espelhos!',
];

const FOLLOW_PHRASES = [
  'Bem-vindo à pista, {nome}!',
  'Valeu por seguir, {nome}!',
  '{nome} entrou pro time do Teddy!',
];

const LIKES_PHRASES = [
  'Chuva de likes do {nome}! Bora de moonwalk!',
  'Tá chovendo coração, {nome}! Olha esse moonwalk!',
  '{nome} mandou likes! Segura o passinho do Teddy!',
];

const SHARE_PHRASES = [
  'Saúde, {nome}! Essa dose é sua!',
  '{nome} compartilhou! Tim-tim, esse martini é pra você!',
  'Valeu por espalhar a festa, {nome}! Um brinde!',
];

const WELCOME_PHRASES = [
  'E aí, {nome}! Chegou na pista certa!',
  'Bem-vindo, {nome}! Senta que o baile tá rolando!',
  'Salve, {nome}! Cola aqui que a festa é sua!',
  'Olha quem chegou: {nome}! Seja muito bem-vindo!',
];

// Frases de engajamento no ocioso (fallback da IA): puxam interação do chat.
const IDLE_PHRASES = [
  'Manda um oi no chat que eu respondo na hora!',
  'De onde vocês tão assistindo? Comenta aí!',
  'Quem tá curtindo o baile? Deixa um like!',
  'Comenta alguma coisa que eu converso com você!',
  'Bora animar essa pista! Manda uma rosa pro Teddy!',
  'Tá afim de ver o moonwalk? Capricha nos likes!',
];

// Prioridade na fila: presente é o mais importante; boas-vindas o menos.
// Presente grande (100+ coins) fica acima de tudo: antes todo presente valia 100, e uma
// Galáxia de 1000 coins empatava com uma rosa e podia perder a vaga na fila cheia.
const PRIORIDADE_PRESENTE_GRANDE = 110;
const QUEUE_PRIORITY = {
  gift: 100,
  challenge_win: 96, // vencedor do desafio: anunciar rápido, senão perde a graça
  meta: 92, // meta da live batida
  milestone: 90,
  comment: 80,
  share: 60,
  challenge: 55, // anúncio do desafio
  likes: 50,
  idle: 45,
  follow: 40,
  join: 20,
};

// Validade de cada tipo na fila, em segundos. Com o chat ativo (comentário tem prioridade
// 80), um "bem-vindo" ou um "valeu por seguir" saía minutos depois, fora de contexto.
// Presente, meta e desafio não vencem: presente é o que mais importa, e o desafio só é
// lançado com a fila vazia.
const QUEUE_TTL = {
  join: 30,
  idle: 20,
  likes: 60,
  milestone: 60,
  challenge_win: 60,
  comment: 90,
  share: 120,
  follow: 180,
};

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
 * @returns {{ entra: boolean, removidos: object[], vencidos: object[] }}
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

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

// Preenche {nome} e {presente}. A função de troca evita que um "$&" no texto vire padrão
// especial do String.replace.
const preencher = (template, vars) => template.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Remove da fila os itens vencidos (ver QUEUE_TTL) e devolve os removidos. */
export function retirarVencidos(items, agora = Date.now()) {
  const vencidos = [];
  for (let i = items.length - 1; i >= 0; i--) {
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

/**
 * Nome do presente pronto para voz e card: vem do TikTok, mas é texto de terceiros como
 * qualquer outro — sem emoji, símbolo ou link, curto e moderado.
 */
export function nomeDoPresente(raw) {
  if (!raw || textoBloqueado(String(raw))) return 'presente';
  const limpo = String(raw)
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N} ]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const curto = Array.from(limpo).slice(0, 30).join('').trim();
  return curto || 'presente';
}

/**
 * Monta o anúncio (frase + metadados de exibição) para um evento.
 */
export function buildAnnouncement(event) {
  const nome = sanitizeName(event.user);

  if (event.type === 'gift') {
    const big = event.coins >= config.bigGiftCoins;
    const template = big ? pick(BIG_PHRASES) : pick(SHORT_PHRASES);
    const presente = nomeDoPresente(event.giftName);
    return {
      type: 'gift',
      big,
      nome,
      giftName: presente,
      coins: event.coins,
      phrase: preencher(template, { nome, presente }),
      celebrationSeconds: big ? 8 : 3,
      overlaySeconds: big ? 10 : 5,
    };
  }

  if (event.type === 'follow') {
    return {
      type: 'follow',
      big: false,
      nome,
      phrase: preencher(pick(FOLLOW_PHRASES), { nome }),
      celebrationSeconds: 0,
      talkSeconds: 3, // cena "fala" (se configurada); estendida até o fim do áudio
      overlaySeconds: 4,
    };
  }

  if (event.type === 'join') {
    return {
      type: 'join',
      big: false,
      nome,
      phrase: preencher(pick(WELCOME_PHRASES), { nome }),
      celebrationSeconds: 0,
      welcomeSeconds: 4, // cena "boasvindas" (se configurada); estendida até o fim do áudio
      overlaySeconds: 5,
    };
  }

  if (event.type === 'share') {
    return {
      type: 'share',
      big: false,
      nome,
      phrase: preencher(pick(SHARE_PHRASES), { nome }),
      celebrationSeconds: 0,
      shareSeconds: 8, // duração do vídeo do bar; estendida até o fim do áudio
      overlaySeconds: 6,
    };
  }

  if (event.type === 'comment') {
    return {
      type: 'comment',
      big: false,
      nome,
      // A mesma forma que a moderação e a IA analisam: o card nunca mostra texto não moderado
      commentText: prepararComentario(event.text),
      phrase: '', // preenchida pela IA em #process; vazia => comentário ignorado
      celebrationSeconds: 0,
      talkSeconds: 3, // cena "fala" (urso conversando)
      overlaySeconds: 6,
    };
  }

  if (event.type === 'meta') {
    const alvoTxt = event.metaTipo === 'coins' ? `${event.alvo} coins` : `${event.alvo} novos seguidores`;
    return {
      type: 'meta',
      big: true,
      count: event.alvo,
      phrase: `Batemos a meta de ${alvoTxt}! Vocês são demais, valeu pista!`,
      celebrationSeconds: 6,
      overlaySeconds: 8,
    };
  }

  if (event.type === 'challenge') {
    return {
      type: 'challenge',
      big: false,
      trigger: event.trigger,
      phrase: event.anuncio,
      celebrationSeconds: 0,
      talkSeconds: 4, // cena "fala": Teddy anunciando o desafio
      overlaySeconds: event.windowSec || 60, // card fica na tela enquanto o desafio vale
    };
  }

  if (event.type === 'challenge_win') {
    return {
      type: 'challenge_win',
      big: true,
      nome,
      phrase: `Temos um campeão! ${nome} foi o mais rápido da pista! Salve especial pra você!`,
      celebrationSeconds: 5,
      overlaySeconds: 8,
    };
  }

  if (event.type === 'milestone') {
    return {
      type: 'milestone',
      big: false,
      count: event.count,
      phrase: `Uhul! Já somos ${event.count} na pista! Bora animar esse baile!`,
      celebrationSeconds: 5, // cena de comemoração
      overlaySeconds: 6,
    };
  }

  if (event.type === 'idle') {
    return {
      type: 'idle',
      big: false,
      phrase: pick(IDLE_PHRASES), // pode ser trocada pela IA em #process
      celebrationSeconds: 0,
      talkSeconds: 3, // cena "fala" (urso puxando papo)
      overlaySeconds: 0, // sem card; é só o Teddy falando
    };
  }

  if (event.type === 'likes') {
    return {
      type: 'likes',
      big: false,
      nome,
      count: event.count,
      phrase: preencher(pick(LIKES_PHRASES), { nome }),
      celebrationSeconds: 0,
      moonwalkSeconds: 8, // cena "moonwalk" (se configurada); estendida até o fim do áudio
      overlaySeconds: 5,
    };
  }

  // Tipo desconhecido: melhor calar do que anunciar a coisa errada. Antes o ramo de likes
  // era o fim da função sem guarda, então um tipo novo virava "Chuva de likes!" no overlay
  // — sem erro no console e sem nada que denunciasse a troca.
  log('fila', `tipo de evento desconhecido: "${event.type}" (ignorado)`);
  return null;
}

export class ThankQueue {
  /**
   * @param {{ onAnnounce?: (announcement) => void, onDone?: (announcement) => void }} hooks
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
