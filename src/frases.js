// Frases do Teddy e montagem do anúncio de cada evento (texto, card e durações-base).
// Puro: não toca áudio, não chama a IA. A fila (queue.js) troca a frase pela da IA quando houver.
import { config, log } from './config.js';
import { controleIA, iaDisponivel } from './llm.js';
import { prepararComentario, textoBloqueado } from './moderation.js';
import { sortear } from './sorteio.js';
import { sanitizeName } from './tts.js';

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
// `se`: a frase promete algo, então só vale com o recurso ligado. Elas saem justamente quando
// a IA está fora, e o Teddy dizia "eu respondo na hora" para depois ignorar o chat.
const IDLE_PHRASES = [
  { texto: 'De onde vocês tão assistindo? Comenta aí!' },
  { texto: 'Quem tá curtindo o baile? Deixa um like!' },
  { texto: 'Bora animar essa pista! Manda uma rosa pro Teddy!' },
  { texto: 'Chama a galera pra pista! Compartilha a live que hoje tem baile!' },
  { texto: 'Manda um oi no chat que eu respondo na hora!', se: respondeChat },
  { texto: 'Comenta alguma coisa que eu converso com você!', se: respondeChat },
  { texto: 'Tá afim de ver o moonwalk? Capricha nos likes!', se: () => config.thankLikes },
];

/** O Teddy está respondendo comentários agora? (a fala e o banner do overlay só prometem se sim) */
export function respondeChat() {
  return config.llm.comments && iaDisponivel() && !controleIA.chatSuspenso;
}

const MILESTONE_PHRASES = [
  'Uhul! Já somos {total} na pista! Bora animar esse baile!',
  '{total} pessoas no baile! Aumenta o brilho desse globo!',
  'Olha isso: {total} na pista! O Teddy tá emocionado!',
  'A pista tá enchendo! Já são {total} com a gente!',
  '{total} na festa! Hoje ninguém fica parado!',
];

// Boas-vindas coletivas (diretor automático): para quem chegou em rajada, sem nomes.
const COLETIVA_PHRASES = [
  'Chegou muita gente nova na pista! Sejam bem-vindos ao baile do Teddy! Comenta aí de onde você tá vendo!',
  'A pista encheu! Boas-vindas pra todo mundo que acabou de chegar! Manda um oi no chat!',
  'Olha quanta gente chegando! Bem-vindos à festa! Quem é novo por aqui? Comenta aí!',
];

// Memória de espectadores. Nomes e títulos neutros de gênero ("noite" é que concorda).
const RETORNO_PHRASES = [
  'Olha quem voltou: {nome}! Já é a {noite} noite na pista!',
  '{nome} de volta ao baile! É a {noite} noite com o Teddy!',
  'Ei, {nome}, você voltou! Essa já é a {noite} noite!',
];
const MEMORIA_PHRASES = {
  aderiu: 'Anotado, {nome}! Na próxima live eu lembro de você. Mudou de ideia? Manda !esquecer.',
  ja_aderido: 'Já tá anotado, {nome}! O Teddy não esquece quem dança com ele.',
  esqueceu: 'Pronto, {nome}! Apaguei tudo, pista limpa.',
};
const ORDINAIS = ['', 'primeira', 'segunda', 'terceira', 'quarta', 'quinta', 'sexta', 'sétima', 'oitava', 'nona', 'décima'];

/** "terceira", "décima", "12ª" (concorda com "noite"). */
export function ordinalDaNoite(n) {
  return ORDINAIS[n] || `${n}ª`;
}

/** Título por frequência (3+ lives: cadeira cativa; 10+: lenda do globo). */
export function tituloDaPista(vezes) {
  if (vezes >= 10) return 'Lenda do Globo de Espelhos!';
  if (vezes >= 3) return 'Já tem cadeira cativa na pista!';
  return '';
}

/** Tipos de fala pessoal: sem IA, sem cache de voz, sem nome nem frase no log. */
export const TIPOS_PRIVADOS = new Set(['retorno', 'memoria']);

const pick = sortear;

// Preenche {nome} e {presente}. A função de troca evita que um "$&" no texto vire padrão
// especial do String.replace.
const preencher = (template, vars) => template.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));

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
      phrase: preencher(pick(MILESTONE_PHRASES), { total: event.count }),
      celebrationSeconds: 5, // cena de comemoração
      overlaySeconds: 6,
    };
  }

  if (event.type === 'idle') {
    return {
      type: 'idle',
      big: false,
      phrase: pick(IDLE_PHRASES, (f) => !f.se || f.se()).texto, // pode ser trocada pela IA em #process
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

  if (event.type === 'coletiva') {
    return {
      type: 'coletiva',
      big: false,
      nome: 'galera',
      count: event.count,
      phrase: pick(COLETIVA_PHRASES), // pode ser trocada pela IA (sem nomes)
      celebrationSeconds: 0,
      welcomeSeconds: 4, // cena "boasvindas"; estendida até o fim do áudio
      overlaySeconds: 5,
    };
  }

  if (event.type === 'retorno') {
    const vezes = Math.max(2, Math.floor(Number(event.vezes) || 2));
    const titulo = tituloDaPista(vezes);
    return {
      type: 'retorno',
      big: false,
      privado: true,
      nome,
      chaveMemoria: event.chaveMemoria,
      detalhe: `${vezes}ª noite na pista`,
      phrase: preencher(pick(RETORNO_PHRASES), { nome, noite: ordinalDaNoite(vezes) }) + (titulo ? ` ${titulo}` : ''),
      celebrationSeconds: 0,
      welcomeSeconds: 4, // cena "boasvindas"; estendida até o fim do áudio
      overlaySeconds: 5,
    };
  }

  if (event.type === 'memoria') {
    const modelo = MEMORIA_PHRASES[event.resultado];
    if (!modelo) return null;
    return {
      type: 'memoria',
      big: false,
      privado: true,
      nome,
      chaveMemoria: event.chaveMemoria,
      phrase: preencher(modelo, { nome }),
      celebrationSeconds: 0,
      talkSeconds: 3, // cena "fala"
      overlaySeconds: 0, // sem card: é só a confirmação falada
    };
  }

  // Tipo desconhecido: melhor calar do que anunciar a coisa errada. Antes o ramo de likes
  // era o fim da função sem guarda, então um tipo novo virava "Chuva de likes!" no overlay
  // — sem erro no console e sem nada que denunciasse a troca.
  log('fila', `tipo de evento desconhecido: "${event.type}" (ignorado)`);
  return null;
}
